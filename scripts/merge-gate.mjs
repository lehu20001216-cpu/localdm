#!/usr/bin/env node
// 架构合并门禁（Merge Gate）：合入 main 前执行无损冲突预演、已淘汰旧壳清零检查、盲审签字门禁与 SSOT/证据溯源校验。
//
// 用法：
//   node scripts/merge-gate.mjs [--repo-root <dir>] --branch <待合入分支> [--base main] [--oracle-dir <dir>] [--skip-ssot] [--allow-dirty] [--json]
//     [--pr <number>] [--repo <owner/repo>] [--review-signoff-file <json>] [--skip-review-signoff]
//     [--hotfix-override] [--override-reason "<reason>"]

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  evaluateReviewSignoff,
  fetchPaginatedGitHubJson,
  parseGitHubRepoSlug,
} from './blind-review-lib.mjs'
import {
  CANDIDATE_REL_PATH,
  DEFAULT_RETIRED_PATTERNS,
  loadActiveCandidate,
  verifyArtifactProvenance,
} from './provenance.mjs'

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

export function runMergeGate(repoRoot, options = {}) {
  const baseRef = options.base || 'main'
  const branchRef = options.branch || gitRun(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()
  const skipSsot = Boolean(options.skipSsot)
  const allowDirty = Boolean(options.allowDirty)
  const oracleDir = options.oracleDir || ''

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

  // 4. 可选：核验验收产物溯源与待合入分支 commit 一致
  if (oracleDir) {
    try {
      const res = verifyArtifactProvenance(repoRoot, oracleDir, {
        expectedHead: branchSha,
        allowDirty,
      })
      checks.push({
        id: 'artifact-provenance',
        passed: true,
        detail: `验收证据溯源通过（共 ${res.checkedCount} 项，均匹配 ${branchSha.slice(0, 12)}）`,
      })
    } catch (e) {
      checks.push({ id: 'artifact-provenance', passed: false, detail: e.message })
      failures.push(e.message)
    }
  }

  // 5. 盲审签字门禁（review-signoff）与紧急热修豁免（--hotfix-override）
  // 注意：--hotfix-override 仅豁免盲审签字门禁，永不跳过上方的 merge-tree 冲突预演与 retired-shells 清零检查。
  const hotfixOverride = Boolean(options.hotfixOverride)
  let overrideMetadata = null
  if (hotfixOverride) {
    const reason = String(options.overrideReason || '').trim()
    if (!reason) {
      const msg = '启用 --hotfix-override 紧急热修豁免时必须提供非空的 --override-reason "<原因>"（按 docs/BLIND_REVIEW_POLICY.md 拒绝空原因豁免）。'
      checks.push({
        id: 'review-signoff',
        passed: false,
        mode: 'override-invalid',
        detail: msg,
      })
      failures.push(msg)
    } else {
      overrideMetadata = {
        enabled: true,
        label: 'hotfix-override',
        reason,
        actor: String(options.overrideActor || process.env.GITHUB_ACTOR || process.env.USER || process.env.USERNAME || 'local'),
        timestamp: new Date().toISOString(),
        headSha: branchSha,
      }
      checks.push({
        id: 'review-signoff',
        passed: true,
        bypassed: true,
        detail: `盲审签字门禁已按紧急热修豁免放行（actor=${overrideMetadata.actor}，reason=${overrideMetadata.reason}；merge-tree 与 retired-shells 仍严格执行）`,
        override: overrideMetadata,
      })
    }
  } else if (options.reviewSignoff && typeof options.reviewSignoff === 'object') {
    const providedSha = String(options.reviewSignoff.headSha || '').trim()
    if (providedSha && providedSha.toLowerCase() !== branchSha.toLowerCase()) {
      const msg = `盲审签字提交 SHA 不匹配：评审记录 headSha (${providedSha.slice(0, 12)}) 与本地分支 ${branchRef} 当前提交 (${branchSha.slice(0, 12)}) 不一致，请针对最新提交重新盲审签字。`
      checks.push({
        id: 'review-signoff',
        passed: false,
        mode: 'sha-mismatch',
        detail: msg,
      })
      failures.push(msg)
    } else {
      const verdict = evaluateReviewSignoff({
        ...options.reviewSignoff,
        headSha: branchSha,
      })
      checks.push({
        id: 'review-signoff',
        passed: verdict.passed,
        mode: verdict.mode,
        detail: verdict.message,
        override: verdict.override?.valid ? verdict.override : undefined,
      })
      if (!verdict.passed) failures.push(verdict.message)
    }
  } else if (options.requireReviewSignoff) {
    const msg = `缺少针对当前提交 ${branchSha.slice(0, 12)} 的非作者盲审签字（review-signoff）；请通过 --pr <编号>（配合 GITHUB_TOKEN）或 --review-signoff-file <json> 提供评审记录，紧急故障请传 --hotfix-override --override-reason "<原因>"。`
    checks.push({ id: 'review-signoff', passed: false, mode: 'missing-context', detail: msg })
    failures.push(msg)
  }

  return {
    passed: failures.length === 0,
    baseRef,
    baseSha,
    branchRef,
    branchSha,
    mergedTreeOid,
    conflictFiles,
    hotfixOverride: overrideMetadata,
    checks,
    failures,
  }
}

async function fetchPrSignoffFromGitHub(repoRoot, prNumber, explicitRepo) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
  if (!token) {
    throw new Error('查询 GitHub PR 评审签字需要设置 GITHUB_TOKEN 或 GH_TOKEN')
  }
  let slug = explicitRepo || process.env.GITHUB_REPOSITORY || ''
  if (!slug) {
    const remote = gitRun(repoRoot, ['remote', 'get-url', 'origin'])
    if (remote.status === 0) slug = parseGitHubRepoSlug(remote.stdout.trim()) || ''
  }
  if (!slug) {
    throw new Error('无法解析 GitHub 仓库标识，请通过 --repo <owner/repo> 指定')
  }
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'localdm-merge-gate',
  }
  const baseUrl = `https://api.github.com/repos/${slug}/pulls/${prNumber}`
  const [prRes, reviews] = await Promise.all([
    fetch(baseUrl, { headers }),
    fetchPaginatedGitHubJson(`${baseUrl}/reviews?per_page=100`, { headers }),
  ])
  if (!prRes.ok) throw new Error(`读取 PR #${prNumber} 失败：HTTP ${prRes.status}`)
  const pr = await prRes.json()
  return {
    prAuthor: pr?.user?.login || '',
    headSha: pr?.head?.sha || '',
    labels: pr?.labels || [],
    body: pr?.body || '',
    reviews,
  }
}

async function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const argv = process.argv.slice(2)
  const hasFlag = name => argv.includes(`--${name}`)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    if (idx < 0 || idx + 1 >= argv.length) return fallback
    const val = argv[idx + 1]
    return val.startsWith('--') ? fallback : val
  }
  const repoRoot = path.resolve(argValue('repo-root', path.resolve(here, '..')))

  const hotfixOverride = hasFlag('hotfix-override')
  const skipReviewSignoff = hasFlag('skip-review-signoff')
  const reviewSignoffFile = argValue('review-signoff-file', '')
  const prNumber = argValue('pr', process.env.PR_NUMBER || '')

  let reviewSignoff = null
  if (!hotfixOverride && !skipReviewSignoff) {
    if (reviewSignoffFile) {
      reviewSignoff = JSON.parse(fs.readFileSync(path.resolve(reviewSignoffFile), 'utf8'))
    } else if (prNumber) {
      reviewSignoff = await fetchPrSignoffFromGitHub(repoRoot, prNumber, argValue('repo', ''))
    }
  }

  const result = runMergeGate(repoRoot, {
    base: argValue('base', 'main'),
    branch: argValue('branch', ''),
    oracleDir: argValue('oracle-dir', ''),
    skipSsot: hasFlag('skip-ssot'),
    requireSsot: hasFlag('require-ssot'),
    allowDirty: hasFlag('allow-dirty'),
    hotfixOverride,
    overrideReason: argValue('override-reason', ''),
    overrideActor: argValue('override-actor', ''),
    reviewSignoff,
    requireReviewSignoff: !skipReviewSignoff && !hotfixOverride && !reviewSignoff,
  })

  if (hasFlag('json')) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(
      result.passed
        ? `✅ 架构合并门禁通过：${result.branchRef} (${result.branchSha.slice(0, 12)}) -> ${result.baseRef} (${result.baseSha.slice(0, 12)})`
        : `❌ 架构合并门禁驳回：${result.branchRef} (${result.branchSha.slice(0, 12)}) -> ${result.baseRef} (${result.baseSha.slice(0, 12)})`,
    )
    if (result.hotfixOverride) {
      console.log(
        `  [OVERRIDE] hotfix-override active (actor=${result.hotfixOverride.actor}, time=${result.hotfixOverride.timestamp}, reason=${result.hotfixOverride.reason})`,
      )
    }
    for (const c of result.checks) {
      console.log(`  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id}: ${c.detail}`)
    }
  }
  process.exit(result.passed ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch(err => {
    console.error(`❌ 合并门禁执行失败：${err.message}`)
    process.exit(2)
  })
}
