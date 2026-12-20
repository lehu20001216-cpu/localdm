#!/usr/bin/env node
// 修前失败、修后通过检查：在 base 与 head 两个临时 worktree 上分别执行汇报关联需求的测试。
// 防 #46：零命中（# tests 0 / No test matches）判为无效。

import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import {
  changedFiles,
  emitResult,
  linkedReports,
  parseArgs,
  readFileAtRef,
  tryLoadRequirements,
  withWorktree,
} from './lib.mjs'

export function isZeroHit(runner, output) {
  const text = String(output || '')
  if (runner === 'node') {
    return /^#\s*tests\s+0\b/m.test(text) || text.includes('# tests 0')
  }
  if (runner === 'dotnet') {
    return (
      /No test matches/i.test(text) ||
      /Total tests:\s*0\b/i.test(text) ||
      /测试总数[:：]\s*0\b/.test(text) ||
      /总数[:：]\s*0\b/.test(text)
    )
  }
  return false
}

function defaultSpawnRunner(runner, target, cwd) {
  const started = Date.now()
  if (runner === 'node') {
    const r = spawnSync('node', ['--test', '--test-reporter=tap', target], { cwd, encoding: 'utf8', shell: false })
    return {
      status: r.status ?? 1,
      output: `${r.stdout || ''}\n${r.stderr || ''}`,
      ms: Date.now() - started,
    }
  }
  if (runner === 'dotnet') {
    const b = spawnSync(
      'dotnet',
      ['build', 'tests/acceptance/dotnet', '-v', 'q', '-p:SkipPcUiBuild=true', '-p:SkipPcUiCopy=true', '-m:1'],
      { cwd, encoding: 'utf8', shell: false },
    )
    if ((b.status ?? 1) !== 0) {
      return {
        status: b.status ?? 1,
        output: `dotnet build 失败：\n${b.stdout || ''}\n${b.stderr || ''}`,
        ms: Date.now() - started,
      }
    }
    const r = spawnSync('dotnet', ['test', 'tests/acceptance/dotnet', '--no-build', '--filter', target], {
      cwd,
      encoding: 'utf8',
      shell: false,
    })
    return {
      status: r.status ?? 1,
      output: `${r.stdout || ''}\n${r.stderr || ''}`,
      ms: Date.now() - started,
    }
  }
  return { status: 1, output: `不支持的 runner：${runner}`, ms: Date.now() - started }
}

export async function runFailToPass({ base, head, root, runTest = defaultSpawnRunner, useWorktree = withWorktree }) {
  if (!base || !head) {
    throw new Error('fail-to-pass.mjs 需要 --base <ref> 与 --head <ref>')
  }
  const files = changedFiles(base, head, root)
  const reports = linkedReports(files)
  if (reports.length === 0) {
    return { ok: true, lines: ['本次未关联需求，跳过修前失败/修后通过检查'], data: { tests: [] } }
  }

  const reqDoc = tryLoadRequirements(root, base) || tryLoadRequirements(root, head) || tryLoadRequirements(root, 'WORKTREE')
  if (!reqDoc) {
    return { ok: false, lines: ['失败：缺少 docs/acceptance/requirements.yaml'], data: { tests: [] } }
  }

  const reqIds = []
  const lines = []
  let ok = true
  for (const reportPath of reports) {
    const raw = readFileAtRef(head, reportPath, root)
    if (raw === null) {
      lines.push(`失败：无法读取汇报文件 ${reportPath}`)
      ok = false
      continue
    }
    const parsed = JSON.parse(raw)
    const id = String(parsed?.requirement || '').trim()
    if (!reqDoc.byId.has(id)) {
      lines.push(`失败：汇报 ${reportPath} 引用了不存在的需求编号：${id || '(空)'}`)
      ok = false
      continue
    }
    if (!reqIds.includes(id)) reqIds.push(id)
  }

  const testsToRun = []
  for (const id of reqIds) {
    const req = reqDoc.byId.get(id)
    const tests = Array.isArray(req.tests) ? req.tests : []
    for (const t of tests) {
      testsToRun.push({ reqId: id, runner: t.runner, target: t.target })
    }
  }

  if (testsToRun.length === 0) {
    lines.push('关联需求没有需要自动重跑的测试')
    return { ok, lines, data: { tests: [] } }
  }

  const results = []
  const runBatch = async (ref) => {
    const map = new Map()
    await useWorktree(ref, async (wt) => {
      for (const item of testsToRun) {
        const key = `${item.reqId}|${item.runner}|${item.target}`
        map.set(key, await runTest(item.runner, item.target, wt))
      }
    }, root)
    return map
  }

  const baseResults = await runBatch(base)
  const headResults = await runBatch(head)

  for (const item of testsToRun) {
    const key = `${item.reqId}|${item.runner}|${item.target}`
    const b = baseResults.get(key)
    const h = headResults.get(key)
    const bSec = (b.ms / 1000).toFixed(2)
    const hSec = (h.ms / 1000).toFixed(2)
    const label = `${item.reqId} [${item.runner}] ${item.target}`

    if (isZeroHit(item.runner, b.output) || isZeroHit(item.runner, h.output)) {
      ok = false
      const msg = `无效：零命中（${label}，base ${bSec}s / head ${hSec}s）`
      lines.push(msg)
      results.push({ ...item, verdict: '无效', reason: '零命中', base: b, head: h })
    } else if (b.status === 0) {
      ok = false
      const msg = `无效：基线上没失败（${label}，base ${bSec}s / head ${hSec}s）`
      lines.push(msg)
      results.push({ ...item, verdict: '无效', reason: '基线上没失败', base: b, head: h })
    } else if (h.status !== 0) {
      ok = false
      const msg = `失败：没修好（${label}，base ${bSec}s / head ${hSec}s）`
      lines.push(msg)
      results.push({ ...item, verdict: '失败', reason: '没修好', base: b, head: h })
    } else {
      const msg = `有效：修前失败、修后通过（${label}，base ${bSec}s / head ${hSec}s）`
      lines.push(msg)
      results.push({ ...item, verdict: '有效', reason: '', base: b, head: h })
    }
  }

  return { ok, lines, data: { tests: results } }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    const opts = parseArgs()
    const res = await runFailToPass(opts)
    process.exit(emitResult({ ...res, json: opts.json }))
  } catch (err) {
    console.error(`失败：${err.message}`)
    console.log('结果：失败')
    process.exit(1)
  }
}
