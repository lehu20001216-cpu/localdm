#!/usr/bin/env node
// 架构合并门禁（Merge Gate）：合入 main 前执行无损冲突预演、已淘汰旧壳清零检查、实本证据溯源与 PR 附图防伪校验。
//
// 用法：
//   node scripts/merge-gate.mjs --branch <待合入分支> [--base main] [--oracle-dir <dir>] [--pr-body <file>] [--skip-ssot] [--allow-dirty] [--json]

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  CANDIDATE_REL_PATH,
  DEFAULT_RETIRED_PATTERNS,
  loadActiveCandidate,
  verifyArtifactProvenance,
} from './provenance.mjs'
import { validatePrEvidenceBody } from './real-book-guard.mjs'
import { validateBlindReviewOracleDir } from './prepare-blind-review.mjs'

function gitRun(repoRoot, args) {
  return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 })
}

function resolveCommit(repoRoot, ref) {
  const res = gitRun(repoRoot, ['rev-parse', '--verify', `${ref}^{commit}`])
  if (res.status !== 0) {
    throw Error(`无法解析 Git 引用：${ref}`)
  }
  return res.stdout.trim()
}

function matchRetired(filePath, patterns) {
  const norm = filePath.replaceAll('\\', '/')
  for (const pat of patterns) {
    const clean = pat.replaceAll('\\', '/').trim()
    if (!clean) continue
    if (norm === clean || norm.endsWith('/' + clean)) return clean
    if (clean.includes('*')) {
      const re = new RegExp('^' + clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*') + '$')
      if (re.test(norm)) return clean
    }
  }
  return null
}

function inferGithubRepoSlug(repoRoot) {
  const res = gitRun(repoRoot, ['remote', 'get-url', 'origin'])
  if (res.status !== 0) return ''
  const remoteUrl = res.stdout.trim()
  const match = remoteUrl.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i)
  return match ? match[1] : ''
}

export function runMergeGate(repoRoot, options = {}) {
  const baseRef = options.base || 'main'
  const branchRef = options.branch || gitRun(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()
  const skipSsot = Boolean(options.skipSsot)
  const allowDirty = Boolean(options.allowDirty)
  const oracleDir = options.oracleDir || ''
  const prBodyFile = options.prBodyFile || ''
  const prBody = options.prBody !== undefined
    ? String(options.prBody)
    : (prBodyFile ? fs.readFileSync(path.resolve(prBodyFile), 'utf8') : null)
  const requireRealBook = options.requireRealBook ?? true
  const requireVersionedNames = options.requireVersionedNames ?? true

  const failures = []
  const checks = []

  const baseSha = resolveCommit(repoRoot, baseRef)
  const branchSha = resolveCommit(repoRoot, branchRef)

  // 1. 加载可选单一真相指针与已淘汰旧壳规则（未配置 active-candidate.json 时默认跳过本地指针锁）
  let retiredPatterns = [...DEFAULT_RETIRED_PATTERNS]
  let candidate = null
  const candidateExists = fs.existsSync(path.join(repoRoot, CANDIDATE_REL_PATH))
  if (candidateExists || options.requireSsot) {
    try {
      const loaded = loadActiveCandidate(repoRoot)
      candidate = loaded.data
      if (Array.isArray(candidate.retiredPatterns) && candidate.retiredPatterns.length) {
        retiredPatterns = [...new Set([...DEFAULT_RETIRED_PATTERNS, ...candidate.retiredPatterns])]
      }
    } catch (e) {
      if (!skipSsot) failures.push(e.message)
    }
  }

  if (!skipSsot && candidate) {
    const branchMatch = branchRef === candidate.branch
    const shaMatch = branchSha.toLowerCase() === candidate.commitSha.toLowerCase()
    const ok = branchMatch && shaMatch
    checks.push({
      id: 'ssot',
      passed: ok,
      detail: ok
        ? `匹配单一真相指针 ${candidate.branch}@${candidate.commitSha.slice(0, 12)}`
        : `待合入目标 (${branchRef}@${branchSha.slice(0, 12)}) 与单一真相指针 (${candidate.branch}@${candidate.commitSha.slice(0, 12)}) 不一致，防止误合非活跃/淘汰分支`,
    })
    if (!ok) failures.push(checks[checks.length - 1].detail)
  }

  // 2. git merge-tree 无损冲突预演（不触碰工作区与索引）
  const mergeTree = gitRun(repoRoot, ['merge-tree', '--write-tree', '--name-only', baseSha, branchSha])
  let mergedTreeOid = ''
  let conflictFiles = []
  if (mergeTree.status === 0) {
    mergedTreeOid = mergeTree.stdout.split(/\r?\n/)[0]?.trim() || ''
    checks.push({
      id: 'merge-tree',
      passed: true,
      detail: `无损合并预演通过（tree=${mergedTreeOid.slice(0, 12)}，0 冲突）`,
    })
  } else {
    const lines = mergeTree.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    // merge-tree 失败时首行是 tree OID，随后是冲突路径与 CONFLICT 说明行
    mergedTreeOid = /^[a-f0-9]{40}$/i.test(lines[0] || '') ? lines[0] : ''
    conflictFiles = lines.slice(mergedTreeOid ? 1 : 0).filter(l => !l.startsWith('CONFLICT') && !l.startsWith('Auto-merging'))
    const msg = `git merge-tree 无损预演发现合并冲突（${conflictFiles.length || '若干'} 个文件）：${conflictFiles.slice(0, 10).join(', ') || mergeTree.stdout.trim()}`
    checks.push({ id: 'merge-tree', passed: false, detail: msg, conflictFiles })
    failures.push(msg)
  }

  // 3. 已淘汰旧仿写壳清零检查（检查目标分支树、预演合并树、以及源码引用）
  const retiredHits = []
  const inspectTree = (label, treeish) => {
    if (!treeish) return
    const ls = gitRun(repoRoot, ['ls-tree', '-r', '--name-only', treeish])
    if (ls.status !== 0) return
    for (const file of ls.stdout.split(/\r?\n/).filter(Boolean)) {
      const hit = matchRetired(file, retiredPatterns)
      if (hit) retiredHits.push(`${label}: 发现已淘汰文件 ${file}（命中规则 ${hit}）`)
    }
  }
  inspectTree(`分支(${branchRef})`, branchSha)
  if (mergedTreeOid && mergeTree.status === 0) {
    inspectTree('预演合并树', mergedTreeOid)
  }

  // 检查 apps/ 源码中是否引用了已淘汰壳文件名（如 import './styles/v2-stage.css'）
  for (const pat of retiredPatterns) {
    const baseName = path.basename(pat)
    if (!baseName || baseName.includes('*')) continue
    const grep = gitRun(repoRoot, ['grep', '-n', '-F', baseName, branchSha, '--', 'apps/'])
    if (grep.status === 0 && grep.stdout.trim()) {
      for (const line of grep.stdout.trim().split(/\r?\n/).slice(0, 10)) {
        retiredHits.push(`源码引用已淘汰壳 ${baseName}：${line}`)
      }
    }
  }

  const retiredOk = retiredHits.length === 0
  checks.push({
    id: 'retired-shells',
    passed: retiredOk,
    detail: retiredOk
      ? `已淘汰旧壳清零检查通过（检查规则：${retiredPatterns.join(', ')}）`
      : `检测到已淘汰旧仿写壳残留（${retiredHits.length} 处）：${retiredHits.join('；')}`,
    hits: retiredHits,
  })
  if (!retiredOk) failures.push(checks[checks.length - 1].detail)

  // 4. 可选：核验验收产物实本溯源与待合入分支 commit 一致
  if (oracleDir) {
    try {
      const verdictPath = path.join(path.resolve(oracleDir), 'verdict.json')
      if (requireRealBook && fs.existsSync(verdictPath)) {
        const bundle = validateBlindReviewOracleDir(repoRoot, oracleDir, {
          expectedHead: branchSha,
          allowDirty,
          requireVersionedNames,
        })
        checks.push({
          id: 'artifact-provenance',
          passed: true,
          detail: `实本验收证据溯源通过（《${bundle.bookSource.title}》，${bundle.pairImages.length} 张印样，均匹配 ${branchSha.slice(0, 12)}）`,
        })
      } else {
        const res = verifyArtifactProvenance(repoRoot, oracleDir, {
          expectedHead: branchSha,
          allowDirty,
          requireRealBook,
          requireVersionedNames,
        })
        checks.push({
          id: 'artifact-provenance',
          passed: true,
          detail: `验收证据溯源通过（共 ${res.checkedCount} 项，均匹配 ${branchSha.slice(0, 12)}）`,
        })
      }
    } catch (e) {
      checks.push({ id: 'artifact-provenance', passed: false, detail: e.message })
      failures.push(e.message)
    }
  }

  // 5. 可选：核验 PR 正文附图链接（远程 HTTPS URL + 当前 commit SHA 防缓存穿透 + 零合成/占位黑名单）
  if (prBody !== null) {
    const expectedRepo = options.expectedRepo !== undefined
      ? String(options.expectedRepo)
      : inferGithubRepoSlug(repoRoot)
    const prRes = validatePrEvidenceBody(prBody, {
      expectedHead: branchSha,
      expectedRepo,
      requireImages: options.requirePrImages ?? true,
    })
    checks.push({
      id: 'pr-evidence',
      passed: prRes.ok,
      detail: prRes.ok
        ? `PR 附图与证据校验通过（共 ${prRes.images.length} 张远程 HTTPS 版本化截图，均匹配 ${branchSha.slice(0, 12)}）`
        : `PR 附图与证据校验驳回（${prRes.errors.length} 项）：${prRes.errors.join('；')}`,
      errors: prRes.errors,
    })
    if (!prRes.ok) failures.push(...prRes.errors)
  }

  return {
    passed: failures.length === 0,
    baseRef,
    baseSha,
    branchRef,
    branchSha,
    mergedTreeOid,
    conflictFiles,
    checks,
    failures,
  }
}

function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const repoRoot = path.resolve(here, '..')
  const argv = process.argv.slice(2)
  const hasFlag = name => argv.includes(`--${name}`)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }

  const requireArgValue = name => {
    const val = argValue(name, '')
    if (!val || val.startsWith('--')) {
      throw Error(`--${name} 必须指定有效的参数值`)
    }
    return val
  }

  const oracleDir = hasFlag('oracle-dir') ? requireArgValue('oracle-dir') : ''
  const prBodyFile = hasFlag('pr-body') ? requireArgValue('pr-body') : ''

  const result = runMergeGate(repoRoot, {
    base: hasFlag('base') ? requireArgValue('base') : 'main',
    branch: hasFlag('branch') ? requireArgValue('branch') : '',
    oracleDir,
    prBodyFile,
    skipSsot: hasFlag('skip-ssot'),
    requireSsot: hasFlag('require-ssot'),
    allowDirty: hasFlag('allow-dirty'),
    requireVersionedNames: !hasFlag('allow-unversioned-names'),
  })

  if (hasFlag('json')) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(
      result.passed
        ? `✅ 架构合并门禁通过：${result.branchRef} (${result.branchSha.slice(0, 12)}) -> ${result.baseRef} (${result.baseSha.slice(0, 12)})`
        : `❌ 架构合并门禁驳回：${result.branchRef} (${result.branchSha.slice(0, 12)}) -> ${result.baseRef} (${result.baseSha.slice(0, 12)})`,
    )
    for (const c of result.checks) {
      console.log(`  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id}: ${c.detail}`)
    }
  }
  process.exit(result.passed ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli()
  } catch (err) {
    console.error(`❌ 合并门禁执行失败：${err.message}`)
    process.exit(2)
  }
}
