#!/usr/bin/env node
// 架构合并门禁（Merge Gate）：合入 main 前执行无损冲突预演、已淘汰旧壳清零检查、实本证据溯源与 PR 附图防伪校验。
//
// 用法：
//   node scripts/merge-gate.mjs --branch <待合入分支> [--base main] [--oracle-dir <dir>] [--pr-body <file>] [--require-oracle-dir] [--require-pr-evidence] [--require-review-signoff] [--review-approved | --review-signoff-file <file>] [--hotfix-override <reason>] [--skip-ssot] [--allow-dirty] [--json]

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
  const requireOracleDir = Boolean(options.requireOracleDir)
  const requirePrEvidence = Boolean(options.requirePrEvidence)
  const requireReviewSignoff = Boolean(options.requireReviewSignoff)
  const reviewApproved = Boolean(options.reviewApproved)
  const reviewSignoffFile = options.reviewSignoffFile || ''

  const hotfixReason = options.hotfixOverride === undefined || options.hotfixOverride === null
    ? ''
    : String(options.hotfixOverride).trim()
  if (options.hotfixOverride !== undefined && options.hotfixOverride !== null && options.hotfixOverride !== '' && hotfixReason.length < 4) {
    throw Error('--hotfix-override 必须提供明确的紧急修复原因（至少 4 个字符）')
  }
  const hotfixOverride = hotfixReason
    ? {
        active: true,
        reason: hotfixReason,
        recordedAt: new Date().toISOString(),
        enforcedChecks: ['merge-tree', 'retired-shells'],
        bypassedChecks: [],
      }
    : null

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
    if (!ok && hotfixOverride?.active) {
      hotfixOverride.bypassedChecks.push('ssot')
      checks.push({
        id: 'ssot',
        passed: true,
        overridden: true,
        detail: `紧急修复豁免（--hotfix-override）：已登记原因「${hotfixOverride.reason}」，豁免 SSOT 不匹配（待合入 ${branchRef}@${branchSha.slice(0, 12)} vs 指针 ${candidate.branch}@${candidate.commitSha.slice(0, 12)}）`,
      })
    } else {
      checks.push({
        id: 'ssot',
        passed: ok,
        detail: ok
          ? `匹配单一真相指针 ${candidate.branch}@${candidate.commitSha.slice(0, 12)}`
          : `待合入目标 (${branchRef}@${branchSha.slice(0, 12)}) 与单一真相指针 (${candidate.branch}@${candidate.commitSha.slice(0, 12)}) 不一致，防止误合非活跃/淘汰分支`,
      })
      if (!ok) failures.push(checks[checks.length - 1].detail)
    }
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

  // 4. 核验验收产物实本溯源与待合入分支 commit 一致（--require-oracle-dir 时禁止静默跳过）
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
      if (hotfixOverride?.active) {
        hotfixOverride.bypassedChecks.push('artifact-provenance')
        checks.push({
          id: 'artifact-provenance',
          passed: true,
          overridden: true,
          detail: `紧急修复豁免（--hotfix-override）：已登记原因「${hotfixOverride.reason}」，豁免产物溯源失败（原错误：${e.message}）`,
        })
      } else {
        checks.push({ id: 'artifact-provenance', passed: false, detail: e.message })
        failures.push(e.message)
      }
    }
  } else if (requireOracleDir) {
    if (hotfixOverride?.active) {
      hotfixOverride.bypassedChecks.push('artifact-provenance')
      checks.push({
        id: 'artifact-provenance',
        passed: true,
        overridden: true,
        detail: `紧急修复豁免（--hotfix-override）：已登记原因「${hotfixOverride.reason}」，跳过缺失的 --oracle-dir 产物溯源校验`,
      })
    } else {
      const msg = '已开启 --require-oracle-dir 严格模式，但未提供验收产物目录（--oracle-dir），拒绝静默跳过'
      checks.push({ id: 'artifact-provenance', passed: false, detail: msg })
      failures.push(msg)
    }
  }

  // 5. 核验 PR 正文附图链接（--require-pr-evidence 时禁止静默跳过）
  if (prBody !== null) {
    const expectedRepo = options.expectedRepo !== undefined
      ? String(options.expectedRepo)
      : inferGithubRepoSlug(repoRoot)
    const prRes = validatePrEvidenceBody(prBody, {
      expectedHead: branchSha,
      expectedRepo,
      requireImages: options.requirePrImages ?? true,
    })
    if (!prRes.ok && hotfixOverride?.active) {
      hotfixOverride.bypassedChecks.push('pr-evidence')
      checks.push({
        id: 'pr-evidence',
        passed: true,
        overridden: true,
        detail: `紧急修复豁免（--hotfix-override）：已登记原因「${hotfixOverride.reason}」，豁免 PR 附图校验失败（${prRes.errors.join('；')}）`,
        errors: prRes.errors,
      })
    } else {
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
  } else if (requirePrEvidence) {
    if (hotfixOverride?.active) {
      hotfixOverride.bypassedChecks.push('pr-evidence')
      checks.push({
        id: 'pr-evidence',
        passed: true,
        overridden: true,
        detail: `紧急修复豁免（--hotfix-override）：已登记原因「${hotfixOverride.reason}」，跳过缺失的 --pr-body PR 证据校验`,
      })
    } else {
      const msg = '已开启 --require-pr-evidence 严格模式，但未提供 PR 正文证据（--pr-body），拒绝静默跳过'
      checks.push({ id: 'pr-evidence', passed: false, detail: msg })
      failures.push(msg)
    }
  }

  // 6. 可选：合入前独立审查签字校验（--require-review-signoff）
  if (requireReviewSignoff) {
    let signoffValid = reviewApproved
    let signoffSource = reviewApproved ? '--review-approved' : ''
    let signoffErr = ''

    if (!signoffValid && reviewSignoffFile) {
      const absSignoff = path.resolve(reviewSignoffFile)
      if (!fs.existsSync(absSignoff)) {
        signoffErr = `审查签字文件不存在：${absSignoff}`
      } else {
        try {
          const parsed = JSON.parse(fs.readFileSync(absSignoff, 'utf8'))
          if (parsed && parsed.approved !== false && (parsed.approved === true || String(parsed.verdict || '').toLowerCase() === 'approved')) {
            signoffValid = true
            signoffSource = path.basename(absSignoff)
          } else {
            signoffErr = `审查签字文件未标记为批准（approved !== true）：${absSignoff}`
          }
        } catch (e) {
          signoffErr = `审查签字文件 JSON 解析失败：${e.message}`
        }
      }
    }

    if (signoffValid) {
      checks.push({
        id: 'review-signoff',
        passed: true,
        detail: `合入前审查签字校验通过（来源：${signoffSource}）`,
      })
    } else if (hotfixOverride?.active) {
      hotfixOverride.bypassedChecks.push('review-signoff')
      checks.push({
        id: 'review-signoff',
        passed: true,
        overridden: true,
        detail: `紧急修复豁免（--hotfix-override）：已登记审计原因「${hotfixOverride.reason}」，豁免合入前审查签字（事后须补审计）`,
      })
    } else {
      const msg = signoffErr || '已开启 --require-review-signoff，但未提供审查批准（--review-approved / --review-signoff-file）或合规紧急修复豁免（--hotfix-override <reason>）'
      checks.push({ id: 'review-signoff', passed: false, detail: msg })
      failures.push(msg)
    }
  }

  return {
    passed: failures.length === 0,
    baseRef,
    baseSha,
    branchRef,
    branchSha,
    mergedTreeOid,
    conflictFiles,
    hotfixOverride,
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
  const hotfixOverride = hasFlag('hotfix-override') ? requireArgValue('hotfix-override') : ''
  const reviewSignoffFile = hasFlag('review-signoff-file') ? requireArgValue('review-signoff-file') : ''

  const result = runMergeGate(repoRoot, {
    base: hasFlag('base') ? requireArgValue('base') : 'main',
    branch: hasFlag('branch') ? requireArgValue('branch') : '',
    oracleDir,
    prBodyFile,
    requireOracleDir: hasFlag('require-oracle-dir'),
    requirePrEvidence: hasFlag('require-pr-evidence'),
    requireReviewSignoff: hasFlag('require-review-signoff'),
    reviewApproved: hasFlag('review-approved'),
    reviewSignoffFile,
    hotfixOverride,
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
    if (result.hotfixOverride?.active) {
      console.log(
        `⚠️ 紧急修复豁免已启用（--hotfix-override）：原因「${result.hotfixOverride.reason}」（仍强制校验 merge-tree 与 retired-shells，事后须补审计）`,
      )
    }
    for (const c of result.checks) {
      const badge = c.overridden ? 'OVERRIDE' : (c.passed ? 'PASS' : 'FAIL')
      console.log(`  [${badge}] ${c.id}: ${c.detail}`)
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
