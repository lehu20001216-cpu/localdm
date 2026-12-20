#!/usr/bin/env node
// 汇报溯源与抽样复现检查。
// 校验 docs/acceptance/reports/*.json 结构、环境/剧本来源规则、真实剧本元数据与白名单命令抽样重跑。

import crypto from 'node:crypto'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { assertRealBookMetadata } from '../real-book-guard.mjs'
import {
  commitAuthors,
  ALLOWED_BOOK_SOURCES,
  ALLOWED_ENVIRONMENTS,
  ALLOWED_STATUSES,
  IMAGE_EXTS,
  changedFiles,
  emitResult,
  expectedTestCommands,
  fileExistsAtRef,
  linkedReports,
  parseArgs,
  readFileAtRef,
  tryGit,
  tryLoadRequirements,
  withWorktree,
} from './lib.mjs'

const COMMIT_RE = /^[a-f0-9]{40}$/i
const FORBIDDEN_CHARS_RE = /[;|&$`><]/
const ALLOWED_CMD_PREFIXES = ['node --test ', 'dotnet test ', 'node scripts/']

export function validateCommandSafety(command) {
  const cmd = String(command || '')
  if (!cmd.trim()) return { ok: false, reason: '命令为空' }
  if (FORBIDDEN_CHARS_RE.test(cmd)) {
    return { ok: false, reason: `命令包含禁止的 shell 元字符：${cmd}` }
  }
  if (!ALLOWED_CMD_PREFIXES.some(p => cmd.startsWith(p))) {
    return { ok: false, reason: `命令不在白名单开头（仅允许 node --test / dotnet test / node scripts/）：${cmd}` }
  }
  return { ok: true }
}

export function splitCommandArgs(command) {
  const args = []
  let cur = ''
  let quote = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) { args.push(cur); cur = '' }
    } else {
      cur += ch
    }
  }
  if (cur) args.push(cur)
  return args
}

function defaultExecCommand(command, cwd) {
  const parts = splitCommandArgs(command)
  if (parts.length === 0) return { status: 1, output: '命令为空' }
  const r = spawnSync(parts[0], parts.slice(1), { cwd, encoding: 'utf8', shell: false })
  return { status: r.status ?? 1, output: `${r.stdout || ''}\n${r.stderr || ''}` }
}

function seededPick(items, count, seed) {
  if (items.length <= count) return items
  return [...items]
    .map((item, idx) => ({
      item,
      score: crypto.createHash('sha256').update(`${seed}:${idx}:${item.command}`).digest('hex'),
    }))
    .sort((a, b) => a.score.localeCompare(b.score))
    .slice(0, count)
    .map(x => x.item)
}

export async function runVerifyReport({
  base,
  head,
  root,
  sample = 2,
  execCommand = defaultExecCommand,
  useWorktree = withWorktree,
  prAuthor = null,
  platform = process.platform,
}) {
  if (!base || !head) {
    throw new Error('verify-report.mjs 需要 --base <ref> 与 --head <ref>')
  }

  const files = changedFiles(base, head, root)
  const reports = linkedReports(files)
  if (reports.length === 0) {
    return { ok: true, lines: ['本次未关联汇报文件，跳过汇报核查'], data: { sampled: 0 } }
  }

  const reqDoc = tryLoadRequirements(root, base) || tryLoadRequirements(root, head) || tryLoadRequirements(root, 'WORKTREE')
  if (!reqDoc) {
    return { ok: false, lines: ['失败：缺少 docs/acceptance/requirements.yaml'], data: { sampled: 0 } }
  }

  const failures = []
  const samplePool = []
  // 执行者在云端跑，手上没有真机：它写「真机」一定是假的。真机结论只由用户记在 device-acceptance.json。
  const byExecutor = commitAuthors(base, head, root, prAuthor).some(a => reqDoc.executors.includes(a))
  const headResolved = tryGit(['rev-parse', head], root)
  const headSha = headResolved.ok ? headResolved.stdout.trim() : head

  for (const reportPath of reports) {
    const raw = readFileAtRef(head, reportPath, root)
    if (raw === null) {
      failures.push(`失败：无法读取汇报文件 ${reportPath}`)
      continue
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      failures.push(`失败：汇报 ${reportPath} JSON 解析失败：${err.message}`)
      continue
    }

    const reqId = typeof parsed?.requirement === 'string' ? parsed.requirement.trim() : ''
    const req = reqDoc.byId.get(reqId)
    if (!req) {
      failures.push(`失败：汇报 ${reportPath} 引用了不存在的需求编号：${reqId || '(空)'}`)
      continue
    }

    if (!Array.isArray(parsed.claims) || parsed.claims.length === 0) {
      failures.push(`失败：汇报 ${reportPath} 缺少非空 claims 数组`)
      continue
    }

    const allowedAutoCommands = new Set(
      (Array.isArray(req.tests) ? req.tests : []).flatMap(expectedTestCommands)
    )

    parsed.claims.forEach((claim, idx) => {
      const label = `${reportPath}#claims[${idx}]`
      if (!claim || typeof claim !== 'object') {
        failures.push(`失败：${label} 必须是对象`)
        return
      }
      if (typeof claim.statement !== 'string' || !claim.statement.trim()) {
        failures.push(`失败：${label} 缺少非空 statement`)
      }
      if (!ALLOWED_STATUSES.has(claim.status)) {
        failures.push(`失败：${label}.status 非法：${String(claim.status)}`)
      }
      if (!ALLOWED_ENVIRONMENTS.has(claim.environment)) {
        failures.push(`失败：${label}.environment 非法：${String(claim.environment)}`)
      }
      if (!ALLOWED_BOOK_SOURCES.has(claim.book_source)) {
        failures.push(`失败：${label}.book_source 非法：${String(claim.book_source)}`)
      }
      if (!Array.isArray(claim.evidence)) {
        failures.push(`失败：${label}.evidence 必须是数组`)
      } else if (claim.status === '已证实修复' && claim.evidence.length === 0) {
        failures.push(`失败：${label} 标「已证实修复」但没有证据文件`)
      } else {
        for (const ev of claim.evidence) {
          if (typeof ev !== 'string' || !ev.trim()) {
            failures.push(`失败：${label}.evidence 包含空路径`)
            continue
          }
          if (!fileExistsAtRef(head, ev, root)) {
            failures.push(`失败：${label} 引用的证据文件在 head 中不存在：${ev}`)
            continue
          }
          if (claim.book_source === '真实' && IMAGE_EXTS.has(path.posix.extname(ev).toLowerCase())) {
            const sidecar = ev.replace(/\.[^./\\]+$/, '.json')
            const sidecarRaw = readFileAtRef(head, sidecar, root)
            if (sidecarRaw === null) {
              failures.push(`失败：${label} 的真实剧本图片证据缺少同名元数据文件：${sidecar}`)
            } else {
              try {
                const sidecarJson = JSON.parse(sidecarRaw)
                assertRealBookMetadata(sidecarJson.bookSource ?? sidecarJson, `${label} (${sidecar})`)
              } catch (err) {
                failures.push(`失败：${err.message}`)
              }
            }
          }
        }
      }

      // commit 校验：40 位 sha、存在且是 head 的祖先或 head 本身
      const sha = typeof claim.commit === 'string' ? claim.commit.trim() : ''
      if (!COMMIT_RE.test(sha)) {
        failures.push(`失败：${label}.commit 必须是 40 位十六进制 SHA：${String(claim.commit)}`)
      } else if (!tryGit(['cat-file', '-e', `${sha}^{commit}`], root).ok) {
        failures.push(`失败：${label}.commit 在仓库中不存在：${sha}`)
      } else if (!tryGit(['merge-base', '--is-ancestor', sha, head], root).ok) {
        failures.push(`失败：${label}.commit 不是 head 的祖先或 head 本身：${sha}`)
      }

      // 环境与 verify 规则
      if (byExecutor && claim.environment === '真机') {
        failures.push(`失败：${label} 执行者没有真机，不得写 environment=真机；真机项标「待真机」，由用户实测后记录`)
      }
      if ((claim.environment === '沙盒' || claim.environment === '模拟器') && claim.status === '已证实修复') {
        failures.push(`失败：${label} environment=${claim.environment} 不得标为「已证实修复」`)
      }
      if (claim.status === '已证实修复') {
        if ((req.verify === 'screenshot' || req.verify === 'device') && claim.environment !== '真机') {
          failures.push(`失败：${label} 需求 verify=${req.verify} 时，「已证实修复」只能来自 environment=真机（当前：${claim.environment}）`)
        }
        if (req.verify === 'auto') {
          if (claim.environment !== '自动测试') {
            failures.push(`失败：${label} 需求 verify=auto 时，「已证实修复」只能来自 environment=自动测试（当前：${claim.environment}）`)
          }
          if (typeof claim.command !== 'string' || !allowedAutoCommands.has(claim.command.trim())) {
            failures.push(`失败：${label} 的 command 不在需求 ${reqId} 的 tests 列表中：${String(claim.command)}`)
          }
        }
      }

      // 剧本来源规则
      if (claim.book_source === '合成' && claim.status === '已证实修复') {
        failures.push(`失败：${label} book_source=合成 不得标为「已证实修复」`)
      }

      // 命令白名单与抽样池
      if (typeof claim.command === 'string' && claim.command.trim()) {
        const safety = validateCommandSafety(claim.command.trim())
        if (!safety.ok) {
          failures.push(`失败：${label} ${safety.reason}`)
        } else if (!Number.isInteger(claim.expect_exit)) {
          failures.push(`失败：${label}.expect_exit 必须是整数`)
        } else if (claim.command.trim().startsWith('dotnet test ') && platform !== 'win32') {
          // 验收测试工程是 WPF（Windows 专用）；dotnet 命令由 Windows 任务的 fail-to-pass 在修前修后各跑一遍。
        } else {
          samplePool.push({ label, command: claim.command.trim(), expectExit: claim.expect_exit })
        }
      }
    })
  }

  // 抽样重跑
  const picked = sample > 0 ? seededPick(samplePool, sample, headSha) : []
  if (picked.length > 0 && failures.length === 0) {
    await useWorktree(head, async (wt) => {
      for (const item of picked) {
        const r = await execCommand(item.command, wt)
        if (r.status !== item.expectExit) {
          failures.push(`失败：${item.label} 重跑退出码不符（期望 ${item.expectExit}，实际 ${r.status}）：${item.command}`)
        }
      }
    }, root)
  }

  const ok = failures.length === 0
  return {
    ok,
    lines: ok ? [`汇报核查通过（共 ${reports.length} 份，抽样重跑 ${picked.length} 条）`] : failures,
    data: { reports: reports.length, sampled: picked.length },
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    const opts = parseArgs()
    const res = await runVerifyReport(opts)
    process.exit(emitResult({ ...res, json: opts.json }))
  } catch (err) {
    console.error(`失败：${err.message}`)
    console.log('结果：失败')
    process.exit(1)
  }
}
