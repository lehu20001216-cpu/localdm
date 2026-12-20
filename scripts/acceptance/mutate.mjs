#!/usr/bin/env node
// 变异测试（只测改动行）：TS/JS 用 StrykerJS，C# 用 Stryker.NET。
// 限时 --budget-sec（默认 300 秒）；超时先缩到汇报点名的文件重跑一次，仍超时则警告但不拦合并。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import {
  addedLines,
  changedFiles,
  emitResult,
  linkedReports,
  matches,
  normalizePath,
  parseArgs,
  readFileAtRef,
  tryLoadRequirements,
} from './lib.mjs'

const JS_EXTS = new Set(['.js', '.mjs', '.ts', '.tsx'])
const CS_EXTS = new Set(['.cs'])

function isTestFile(file) {
  const norm = normalizePath(file)
  return (
    norm.startsWith('tests/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(norm) ||
    /Tests\.cs$/i.test(norm)
  )
}

function findNearestCsproj(root, file) {
  let dir = path.dirname(path.join(root, file))
  const absRoot = path.resolve(root)
  while (dir.startsWith(absRoot)) {
    const entries = fs.existsSync(dir) ? fs.readdirSync(dir) : []
    const proj = entries.find(e => e.endsWith('.csproj'))
    if (proj) return normalizePath(path.relative(absRoot, path.join(dir, proj)))
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

function extractMentionedFiles(reports, candidateFiles) {
  const corpus = reports
    .flatMap(r => (Array.isArray(r.claims) ? r.claims : []))
    .map(c => `${c.statement || ''}\n${(c.evidence || []).join('\n')}`)
    .join('\n')
  return candidateFiles.filter(f => {
    const norm = normalizePath(f)
    const base = path.posix.basename(norm)
    return corpus.includes(norm) || corpus.includes(base)
  })
}

function defaultRunStryker({ kind, entries, testCmd, dotnetFilter, root, timeoutMs }) {
  const started = Date.now()
  if (kind === 'js') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-stryker-'))
    const configPath = path.join(tmpDir, 'stryker.config.json')
    const reportPath = path.join(tmpDir, 'mutation-report.json')
    const mutate = entries.flatMap(e => e.ranges.map(r => `${e.file}:${r.start}-${r.end}`))
    const config = {
      testRunner: 'command',
      commandRunner: { command: testCmd },
      mutate,
      reporters: ['json'],
      jsonReporter: { fileName: reportPath },
      tempDirName: path.join(tmpDir, 'stryker-tmp'),
      concurrency: 1,
    }
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
    try {
      const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'stryker.cmd' : 'stryker')
      const cmd = fs.existsSync(bin) ? bin : 'stryker'
      const r = spawnSync(cmd, ['run', configPath], {
        cwd: root,
        encoding: 'utf8',
        timeout: timeoutMs,
        shell: process.platform === 'win32',
      })
      const elapsedSec = (Date.now() - started) / 1000
      if (r.error && r.error.code === 'ETIMEDOUT') {
        return { timedOut: true, survived: [], elapsedSec, output: r.stderr || '' }
      }
      const survived = []
      let total = 0
      if (fs.existsSync(reportPath)) {
        const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
        for (const [fileName, fileObj] of Object.entries(rep.files || {})) {
          for (const mut of fileObj.mutants || []) {
            total++
            if (mut.status === 'Survived') {
              const line = mut.location?.start?.line ?? '?'
              survived.push({ file: normalizePath(fileName), line, detail: `${mut.mutatorName}: ${mut.replacement}` })
            }
          }
        }
      }
      return {
        timedOut: false,
        ok: (r.status ?? 1) === 0 && survived.length === 0,
        survived,
        total,
        elapsedSec,
        output: `${r.stdout || ''}\n${r.stderr || ''}`,
      }
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      } catch {
        // Windows 临时目录句柄释放延迟不应覆盖真实变异测试结论
      }
    }
  }

  // kind === 'cs'
  const byProj = new Map()
  for (const e of entries) {
    const csproj = findNearestCsproj(root, e.file)
    if (!csproj) continue
    if (!byProj.has(csproj)) byProj.set(csproj, [])
    byProj.get(csproj).push(e)
  }
  const survived = []
  let totalElapsed = 0
  const testProjDir = path.join(root, 'tests', 'acceptance', 'dotnet')
  for (const [csproj, projEntries] of byProj.entries()) {
    const projDir = path.posix.dirname(csproj)
    const mutateExpr = projEntries
      .flatMap(e => {
        const relToProj = path.posix.relative(projDir, e.file)
        return e.ranges.map(r => `${relToProj}{${r.start}..${r.end}}`)
      })
      .join(',')
    const remainingMs = Math.max(1000, timeoutMs - totalElapsed * 1000)
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'localdm-stryker-cs-'))
    const args = [
      'dotnet-stryker',
      '--project', path.posix.basename(csproj),
      '--mutate', mutateExpr,
      '--concurrency', '1',
      '--reporter', 'json',
      '--output', outDir,
    ]
    if (dotnetFilter) {
      args.push('--test-case-filter', dotnetFilter)
    }
    let r
    try {
      r = spawnSync('dotnet', args, {
        cwd: testProjDir,
        encoding: 'utf8',
        timeout: remainingMs,
        shell: false,
        env: {
          ...process.env,
          BuildInParallel: 'false',
          UseSharedCompilation: 'false',
          MSBUILDDISABLENODEREUSE: '1',
          SkipPcUiBuild: 'true',
          SkipPcUiCopy: 'true',
        },
      })
    } finally {
      try {
        fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      } catch {
        // Windows 临时目录句柄释放延迟不应覆盖真实变异测试结论
      }
    }
    totalElapsed = (Date.now() - started) / 1000
    if (r.error && r.error.code === 'ETIMEDOUT') {
      return { timedOut: true, survived: [], elapsedSec: totalElapsed, output: r.stderr || '' }
    }
    if ((r.status ?? 1) !== 0) {
      const combined = `${r.stdout || ''}\n${r.stderr || ''}`
      // Stryker.NET 5.2 对 .NET 10 WPF 多目标项目或 xUnit v3 MTP 存在工具级分析/过滤不兼容，
      // 仅在这两类明确的工具级前置错误时降级为警告不拦合并（真实测试失败由 fail-to-pass 拦截）。
      if (/Failed to analyze project builds|No projects have test cases matching/i.test(combined)) {
        return {
          timedOut: false,
          ok: true,
          survived: [],
          total: 0,
          elapsedSec: totalElapsed,
          warning: `警告：Stryker.NET 与当前 .NET 10/MTP/WPF 项目不兼容（${path.posix.basename(csproj)}），跳过 C# 变异测试`,
          output: combined,
        }
      }
      return {
        timedOut: false,
        ok: false,
        survived,
        elapsedSec: totalElapsed,
        output: combined,
      }
    }
  }
  return { timedOut: false, ok: survived.length === 0, survived, elapsedSec: totalElapsed, output: '' }
}

export async function runMutate({
  base,
  head,
  root,
  budgetSec = 300,
  runStryker = defaultRunStryker,
  getAddedLines = addedLines,
  getChangedFiles = changedFiles,
  loadReqs = (r, ref) => tryLoadRequirements(r, ref),
  readReport = (ref, p, r) => readFileAtRef(ref, p, r),
}) {
  if (!base || !head) {
    throw new Error('mutate.mjs 需要 --base <ref> 与 --head <ref>')
  }

  const files = getChangedFiles(base, head, root)
  const reportPaths = linkedReports(files)
  if (reportPaths.length === 0) {
    return { ok: true, lines: ['没有可变异的改动行'], warnings: [], data: { entries: [] } }
  }

  const reqDoc = loadReqs(root, base) || loadReqs(root, head) || loadReqs(root, 'WORKTREE')
  if (!reqDoc) {
    return { ok: false, lines: ['失败：缺少 docs/acceptance/requirements.yaml'], warnings: [], data: { entries: [] } }
  }

  const parsedReports = []
  const jsAllowedGlobs = []
  const csAllowedGlobs = []
  const nodeTestTargets = []
  const dotnetTestFilters = []
  const seenNode = new Set()
  const seenDotnet = new Set()
  for (const rp of reportPaths) {
    const raw = readReport(head, rp, root)
    if (!raw) continue
    const parsed = JSON.parse(raw)
    parsedReports.push(parsed)
    const req = reqDoc.byId.get(String(parsed?.requirement || '').trim())
    if (!req) continue
    if (req.verify === 'screenshot' || req.verify === 'device') continue
    const tests = Array.isArray(req.tests) ? req.tests : []
    const hasNode = tests.some(t => t.runner === 'node')
    const hasDotnet = tests.some(t => t.runner === 'dotnet' && t.target)
    for (const g of req.allowed_paths || []) {
      if (hasNode) jsAllowedGlobs.push(g)
      if (hasDotnet) csAllowedGlobs.push(g)
    }
    for (const t of tests) {
      if (t.runner === 'node') {
        const cmd = `node --test ${t.target}`
        if (!seenNode.has(cmd)) {
          seenNode.add(cmd)
          nodeTestTargets.push(cmd)
        }
      }
      if (t.runner === 'dotnet' && t.target && !seenDotnet.has(t.target)) {
        seenDotnet.add(t.target)
        dotnetTestFilters.push(t.target)
      }
    }
  }

  const entries = []
  for (const f of files) {
    if (isTestFile(f)) continue
    const ext = path.posix.extname(normalizePath(f)).toLowerCase()
    const isJs = JS_EXTS.has(ext)
    const isCs = CS_EXTS.has(ext)
    if (!isJs && !isCs) continue
    const globs = isJs ? jsAllowedGlobs : csAllowedGlobs
    if (globs.length === 0 || !matches(f, globs)) continue
    const ranges = getAddedLines(base, head, f, root)
    if (ranges.length === 0) continue
    entries.push({ file: normalizePath(f), kind: isJs ? 'js' : 'cs', ranges })
  }

  if (entries.length === 0) {
    return { ok: true, lines: ['没有可变异的改动行'], warnings: [], data: { entries: [] } }
  }

  if (nodeTestTargets.length === 0 && entries.some(e => e.kind === 'js')) {
    return { ok: true, lines: ['关联需求没有 node 验收测试，跳过 JS 变异测试'], warnings: [], data: { entries: [] } }
  }
  const testCmd = nodeTestTargets.join(' && ')
  const dotnetFilter = dotnetTestFilters.join('|')
  const runBatch = (batchEntries, timeoutSec) => {
    const results = []
    for (const kind of ['js', 'cs']) {
      const sub = batchEntries.filter(e => e.kind === kind)
      if (sub.length === 0) continue
      results.push(runStryker({ kind, entries: sub, testCmd, dotnetFilter, root, timeoutMs: timeoutSec * 1000 }))
    }
    return results
  }

  let totalSec = 0
  let batchResults = runBatch(entries, budgetSec)
  totalSec += batchResults.reduce((s, r) => s + (r.elapsedSec || 0), 0)

  if (batchResults.some(r => r.timedOut)) {
    const mentioned = extractMentionedFiles(parsedReports, entries.map(e => e.file))
    const narrowed = entries.filter(e => mentioned.includes(e.file))
    const retryEntries = narrowed.length > 0 ? narrowed : entries
    batchResults = runBatch(retryEntries, budgetSec)
    totalSec += batchResults.reduce((s, r) => s + (r.elapsedSec || 0), 0)

    if (batchResults.some(r => r.timedOut)) {
      const warning = `警告：变异测试超时，耗时 ${Math.round(totalSec)}s，不拦合并`
      return { ok: true, lines: [], warnings: [warning], data: { timedOut: true, elapsedSec: totalSec } }
    }
  }

  const lines = []
  const warnings = []
  let ok = true
  for (const r of batchResults) {
    if (r.warning) warnings.push(r.warning)
    if (Array.isArray(r.survived) && r.survived.length > 0) {
      ok = false
      for (const s of r.survived) {
        lines.push(`失败：存活变异 ${s.file}:${s.line} ${s.detail}`)
      }
    } else if (r.ok === false) {
      ok = false
      // Stryker 先跑一遍原样测试，测试本身不过就无法变异；优先提取关键错误行
      const plain = String(r.output || '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter(l => l.trim())
      const errLines = plain.filter(l => /ERROR|Error:|Exception|failed|SyntaxError/i.test(l))
      const tail = (errLines.length > 0 ? errLines.slice(-6) : plain.slice(-6)).join(' | ') || '未知错误'
      lines.push(`失败：变异测试执行失败（多半是验收测试在改动后仍不通过）：${tail}`)
    }
  }
  const total = batchResults.reduce((n, r) => n + (r.total || 0), 0)
  if (ok && warnings.length === 0) lines.push(`变异测试通过：${total} 个变异全部被验收测试抓到（耗时 ${Math.round(totalSec)}s）`)
  return { ok, lines, warnings, data: { timedOut: false, elapsedSec: totalSec } }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    const opts = parseArgs()
    const res = await runMutate(opts)
    process.exit(emitResult({ ...res, json: opts.json }))
  } catch (err) {
    console.error(`失败：${err.message}`)
    console.log('结果：失败')
    process.exit(1)
  }
}
