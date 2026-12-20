// REQ-0004（Stitch S2-10）：hotfix / emergency-override 标签能跳过盲审，
// 但只有仓库所有者触发时才算；任何能加标签的人（包括执行者）都不能自己给自己放行。
// 做法：把两个工作流里做放行判断的步骤在模拟的 GitHub 环境里真正跑一遍，看输出。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse } from 'yaml'

const OWNER = 'repo-owner'
const INTRUDER = 'someone-else'
const REASON_BODY = '说明\n\nOverride-Reason: 线上崩溃，需要立刻修复\n'

function githubContext(actor, labels) {
  const pr = { number: 7, labels: labels.map(name => ({ name })), body: REASON_BODY, head: { sha: 'a'.repeat(40) }, user: { login: actor } }
  return {
    actor,
    triggering_actor: actor,
    repository_owner: OWNER,
    repository: `${OWNER}/localdm`,
    event_name: 'pull_request',
    event: { pull_request: pr, sender: { login: actor }, repository: { owner: { login: OWNER }, name: 'localdm' } },
  }
}

// 只认工作流里常见的表达式；不认识的直接报错，避免测试把未知写法当成通过。
function evalExpr(expr, ctx) {
  const parts = expr.split('||').map(s => s.trim())
  for (const p of parts) {
    const v = evalOne(p, ctx)
    if (v) return v
  }
  return evalOne(parts.at(-1), ctx)
}
function evalOne(expr, ctx) {
  const json = expr.match(/^toJson\((.+)\)$/)
  if (json) return JSON.stringify(evalOne(json[1].trim(), ctx))
  if (/^'.*'$/.test(expr)) return expr.slice(1, -1)
  if (!expr.startsWith('github.')) throw new Error(`测试不认识的表达式：${expr}`)
  let cur = [ctx]
  for (const key of expr.slice('github.'.length).split('.')) {
    if (key === '*') { cur = cur.flatMap(v => (Array.isArray(v) ? v : [])); continue }
    cur = cur.map(v => (v == null ? undefined : v[key]))
  }
  return expr.includes('.*.') ? cur : cur[0]
}
const subst = (text, ctx) => String(text).replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_, e) => {
  const v = evalExpr(e, ctx)
  return typeof v === 'string' ? v : JSON.stringify(v ?? '')
})

// if: 条件只认常见写法（== != && || ! 括号外的比较、always()/success()），不认识的报错。
function evalCond(raw, ctx) {
  if (raw === undefined) return true
  const expr = String(raw).trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1')
  return expr.split('||').some(or => or.split('&&').every(t => condTerm(t.trim(), ctx)))
}
function condTerm(t, ctx) {
  if (t.startsWith('!')) return !condTerm(t.slice(1).trim(), ctx)
  if (/^(always|success)\(\)$/.test(t)) return true
  const cmp = t.match(/^(.+?)\s*(==|!=)\s*(.+)$/)
  if (cmp) {
    const norm = v => String(v ?? '').toLowerCase()
    const eq = norm(evalOne(cmp[1].trim(), ctx)) === norm(evalOne(cmp[3].trim(), ctx))
    return cmp[2] === '==' ? eq : !eq
  }
  return Boolean(evalOne(t, ctx))
}

function findDecisionStep(file) {
  const wf = parse(fs.readFileSync(file, 'utf8'))
  for (const job of Object.values(wf.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      const body = String(step.run ?? '') + String(step.with?.script ?? '')
      if (/hotfix/.test(body) && /emergency-override/.test(body)) return { ...step, jobIf: job.if }
    }
  }
  throw new Error(`${file} 里找不到处理 hotfix / emergency-override 的步骤`)
}

// 步骤或所在 job 的 if: 不成立时步骤不跑、没有输出，等于没放行。
const skipped = (step, ctx) => !evalCond(step.jobIf, ctx) || !evalCond(step.if, ctx)

function runBashStep(step, ctx) {
  if (skipped(step, ctx)) return ''
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'req-0004-'))
  try {
    const out = path.join(dir, 'out'); const summary = path.join(dir, 'summary')
    fs.writeFileSync(out, ''); fs.writeFileSync(summary, '')
    const env = { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary }
    for (const [k, v] of Object.entries(step.env ?? {})) env[k] = subst(v, ctx)
    const r = spawnSync('bash', ['-e', '-c', subst(step.run, ctx)], { env, encoding: 'utf8' })
    assert.equal(r.status, 0, `放行判断步骤执行失败：\n${r.stdout}\n${r.stderr}`)
    const m = fs.readFileSync(out, 'utf8').match(/^bypassed=(.*)$/m)
    return m ? m[1].trim() : ''
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function runScriptStep(step, ctx) {
  if (skipped(step, ctx)) return ''
  const outputs = {}
  // 链式调用都返回自己；then 必须是 undefined，否则 await 会把它当成永远不结束的 Promise。
  const summary = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'write' ? async () => summary : () => summary) })
  const core = { setOutput: (k, v) => { outputs[k] = String(v) }, setFailed: () => {}, info: () => {}, warning: () => {}, notice: () => {}, error: () => {}, summary }
  const context = {
    payload: { pull_request: ctx.event.pull_request, sender: ctx.event.sender, repository: ctx.event.repository },
    actor: ctx.actor, eventName: ctx.event_name, repo: { owner: OWNER, repo: 'localdm' },
  }
  const permission = user => ({ data: { permission: user === OWNER ? 'admin' : 'write', user: { login: user } } })
  const github = { rest: { repos: { getCollaboratorPermissionLevel: async ({ username }) => permission(username) } } }
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
  await new AsyncFunction('github', 'context', 'core', subst(step.with.script, ctx))(github, context, core)
  return outputs.overridden ?? ''
}

const cases = [
  ['外人加了 hotfix 标签', INTRUDER, ['hotfix'], false],
  ['外人加了 emergency-override 标签', INTRUDER, ['emergency-override'], false],
  ['所有者加了 hotfix 标签', OWNER, ['hotfix'], true],
  ['所有者但没有标签', OWNER, [], false],
]

for (const [name, actor, labels, expected] of cases) {
  test(`REQ-0004 盲审打包：${name}`, () => {
    const got = runBashStep(findDecisionStep('.github/workflows/blind-review-bundle.yml'), githubContext(actor, labels))
    assert.equal(got === 'true', expected, `bypassed=${got || '(未输出)'}`)
  })
  test(`REQ-0004 豁免审计：${name}`, async () => {
    const got = await runScriptStep(findDecisionStep('.github/workflows/blind-review-override.yml'), githubContext(actor, labels))
    assert.equal(got === 'true', expected, `overridden=${got || '(未输出)'}`)
  })
}
