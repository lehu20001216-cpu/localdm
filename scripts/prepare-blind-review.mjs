#!/usr/bin/env node
// 生成洁净室独立盲审（Clean-Room IV&V）数据包提示词：
// 物理剔除施工方的自评说明、README 与免责理由，只把「外部设计稿 HTML + 25 条行为不变量 + 真实渲染并排图」喂给只读审查子代理。
//
// 硬门禁：组装盲审包前强制校验每张截图均来自真实剧本包（非 synthetic 模式）、携带匹配当前 HEAD 的实本溯源水印，
// 且通过合成剧本/角色名及纯色块/字母圆圈占位符黑名单扫描；任一不符立即非 0 退出并拒绝生成盲审包。
//
// 用法：
//   视觉盲审：node scripts/prepare-blind-review.mjs --oracle-dir .dev-data/design-oracle/latest [--request "<用户原始要求>"]
//   代码盲审：node scripts/prepare-blind-review.mjs --code [--base main] [--head HEAD] [--request "<用户原始要求>"] [--out-dir <目录>]

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assertActiveCandidate, readPngProvenance, verifyArtifactProvenance } from './provenance.mjs'
import { assertRealBookMetadata, scanForSyntheticContent } from './real-book-guard.mjs'

export function validateBlindReviewOracleDir(repoRoot, oracleDir, options = {}) {
  const absDir = path.resolve(oracleDir)
  const verdictPath = path.join(absDir, 'verdict.json')
  if (!fs.existsSync(verdictPath)) {
    throw Error(`找不到机器真值核验输出：${verdictPath}（请先运行 node scripts/verify-design-oracle.mjs --live --books-root <实本目录>）`)
  }

  verifyArtifactProvenance(repoRoot, absDir, {
    expectedHead: options.expectedHead || '',
    allowDirty: Boolean(options.allowDirty),
    requireRealBook: true,
    requireVersionedNames: options.requireVersionedNames ?? true,
  })

  const verdict = JSON.parse(fs.readFileSync(verdictPath, 'utf8'))
  if (verdict.mode !== 'real-books') {
    throw Error(`盲审硬门禁驳回：verdict.mode 为「${verdict.mode || '缺失'}」，禁止对 synthetic 或非实本截图生成盲审包（仅接受 real-books）`)
  }

  const bookSource = verdict.realBook || verdict.provenance?.bookSource
  assertRealBookMetadata(bookSource, 'verdict.json')

  const verdictScan = scanForSyntheticContent(verdict)
  if (!verdictScan.ok) {
    throw Error(`盲审硬门禁驳回：verdict.json 命中合成剧本/角色或占位符黑名单：${verdictScan.hits.map(h => h.detail).join('；')}`)
  }

  const results = Array.isArray(verdict.results) ? verdict.results : []
  if (!results.length) {
    throw Error('盲审硬门禁驳回：verdict.json 缺少页面验收结果（results 为空）')
  }
  for (const r of results) {
    if (Array.isArray(r.syntheticViolations) && r.syntheticViolations.length) {
      throw Error(`盲审硬门禁驳回：页面 ${r.pageId} 检出合成剧本/角色违规：${r.syntheticViolations.map(v => v.detail || v).join('；')}`)
    }
    if (Array.isArray(r.fallbackViolations) && r.fallbackViolations.length) {
      throw Error(`盲审硬门禁驳回：页面 ${r.pageId} 检出纯色块/字母圆圈占位回退：${r.fallbackViolations.map(v => v.detail || v).join('；')}`)
    }
  }

  const allPngs = fs
    .readdirSync(absDir)
    .filter(f => f.toLowerCase().endsWith('.png'))
    .sort()
  const pairImages = allPngs
    .filter(f => f.includes('-pair') || f.startsWith('proof-sheet-'))
    .map(f => path.join(absDir, f))

  if (!pairImages.length) {
    throw Error(`盲审硬门禁驳回：目录 ${absDir} 缺少并排印样图（*-pair*.png / proof-sheet-*.png）`)
  }

  for (const pngName of allPngs) {
    const nameScan = scanForSyntheticContent(pngName)
    if (!nameScan.ok) {
      throw Error(`盲审硬门禁驳回：截图文件名 ${pngName} 命中黑名单：${nameScan.hits.map(h => h.detail).join('；')}`)
    }
    const pngPath = path.join(absDir, pngName)
    const prov = readPngProvenance(fs.readFileSync(pngPath))
    if (!prov || prov.mode !== 'real-books') {
      throw Error(`盲审硬门禁驳回：截图 ${pngName} 缺少 real-books 溯源水印（当前 mode=${prov?.mode || '缺失'}）`)
    }
    assertRealBookMetadata(prov.bookSource, `PNG[${pngName}]`)
  }

  return { verdict, bookSource, pairImages }
}

export function prepareBlindReview(repoRoot, options = {}) {
  const {
    oracleDir,
    request = '',
    skipSsot = false,
    allowDirty = false,
    requireSsot = false,
    expectedHead = '',
    requireVersionedNames = true,
  } = options

  if (!oracleDir) throw Error('请明确指定本次印样目录 --oracle-dir')
  if (!skipSsot) {
    assertActiveCandidate(repoRoot, {
      allowDirty: allowDirty ? true : undefined,
      requireSsot,
    })
  }

  const { verdict, bookSource, pairImages } = validateBlindReviewOracleDir(repoRoot, oracleDir, {
    expectedHead,
    allowDirty,
    requireVersionedNames,
  })

  const userRequest =
    request ||
    '按第二版设计稿还原界面布局架构、交互构件、主按钮圆印/拨盘形态、字体层级与动效，同时完整保留 docs/INVARIANTS.md 的行为底线。'

  const packet = [
    '# Clean-Room IV&V 独立盲审任务卡（只读对抗审查）',
    '',
    '你是独立验收盲审员（Clean-Room IV&V Reviewer）。你没有改过任何代码，也严禁读取施工方编写的任何自评总结、交接文档或「不能按稿硬套」解释。',
    '',
    '## 1. 用户原始指令',
    userRequest,
    `采集方式 ${verdict.mode}（实本来源：《${bookSource.title}》 / ${bookSource.packageHash.slice(0, 12)}，Git HEAD ${verdict.provenance?.shortHead || verdict.provenance?.gitHead?.slice(0, 8) || 'unknown'}），范围 ${verdict.results.map(r => r.pageId).join('、')}。所有截图均已通过实本来源校验与合成/占位黑名单扫描。`,
    '',
    '## 2. 唯一准许读取的客观证据（严禁读施工方 README / 解释文档）',
    `- 电脑端设计真值原件：\`${path.join(repoRoot, '.local/design/第二版/第二版-电脑全部.html')}\` 及 \`新页/电脑.js\``,
    `- 平板端设计真值原件：\`${path.join(repoRoot, '.local/design/第二版/第二版-平板全部.html')}\` 及 \`新页/平板.js\``,
    `- 行为安全不变量：\`${path.join(repoRoot, 'docs/INVARIANTS.md')}\``,
    `- 已批准偏离豁免账本（仅有用户日期与原话的才算数）：\`${path.join(repoRoot, 'scripts/design-waivers.json')}\`（当前生效 ${verdict.activeWaivers?.length ?? 0} 条）`,
    '- 机器生成的「左：第二版设计稿｜右：当前构建画面」并排实拍印样（逐张用 read_file 看图比对）：',
    ...pairImages.map(img => `  - \`${img}\``),
    '',
    '## 3. 你的审查职责（零豁免权）',
    '1. 逐张打开上面的 `*-pair*.png` 与 `proof-sheet-*.png`，直接用肉眼对比左栏设计稿与右栏当前构建画面：布局骨架、字号比重、留白位置、主按钮形态（圆印/拨盘 vs 旧药丸）、控件形态（声波画廊/封面轮播 vs 旧下拉框/多行小色块）是否真正同源。',
    '2. 对照 `docs/INVARIANTS.md` 检查相关页面的核心入口、手势与隐私/公开边界有无遗漏。',
    '3. 你拥有 **零偏离豁免权**：凡右栏与左栏存在未经 `scripts/design-waivers.json` 登记的结构、构件或明显视觉层级差异，一律列为「未获批偏离项（阻塞放行）」，严禁替施工方找借口放行。',
    '4. 输出结构：首行直接给出 `盲审结论：通过 / 驳回（未获批偏离 N 项）`，随后按页面逐条列出肉眼可见差异与是否建议呈交用户签字。',
  ].join('\n')

  return { packet, verdict, bookSource, pairImages }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function gitCode(repoRoot, ...args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 << 20 })
}

export function anonymizeCodeDiff(diffText, options = {}) {
  const {
    names = [],
    emails = [],
    branches = [],
    paths = [],
  } = options

  let out = String(diffText ?? '')

  // 1. 原地脱敏提交者/协作署名行（兼容行首 diff 前缀与常见注释前缀 //、#、*），保留 unified diff 行号计数
  out = out.replace(
    /^([+-]?[ \t]*(?:\/\/|#|\*|--)?[ \t]*)(Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Tested-by|Reported-by|Author|Committer|From)\s*:\s*.*$/gim,
    '$1$2: [REDACTED]',
  )

  // 2. 脱敏本地工作树路径（同时覆盖正斜杠与反斜杠）
  const pathVariants = new Set()
  for (const p of paths) {
    const clean = String(p || '').trim()
    if (!clean || clean.length < 3) continue
    pathVariants.add(clean)
    pathVariants.add(clean.replaceAll('\\', '/'))
    pathVariants.add(clean.replaceAll('/', '\\'))
  }
  const sortedPaths = [...pathVariants].sort((a, b) => b.length - a.length)
  for (const p of sortedPaths) {
    out = out.replace(new RegExp(escapeRegExp(p), 'gi'), '[REDACTED_WORKTREE]')
  }

  // 3. 脱敏收集到的邮箱与通用邮箱格式
  const uniqueEmails = [...new Set(emails.map(e => String(e || '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
  for (const email of uniqueEmails) {
    out = out.replace(new RegExp(escapeRegExp(email), 'gi'), '[REDACTED_EMAIL]')
  }
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')

  // 4. 脱敏具名分支标识（忽略通用 ref 名）
  const genericRefs = new Set(['HEAD', 'main', 'master', 'origin/main', 'origin/master'])
  const branchVariants = new Set()
  for (const b of branches) {
    const clean = String(b || '').trim()
    if (!clean || clean.length < 3 || genericRefs.has(clean) || /^[a-f0-9]{7,40}$/i.test(clean)) continue
    branchVariants.add(clean)
    if (clean.startsWith('origin/')) {
      const stripped = clean.slice('origin/'.length)
      if (stripped.length >= 3 && !genericRefs.has(stripped)) branchVariants.add(stripped)
    }
    if (clean.startsWith('refs/heads/')) {
      const stripped = clean.slice('refs/heads/'.length)
      if (stripped.length >= 3 && !genericRefs.has(stripped)) branchVariants.add(stripped)
    }
  }
  for (const b of [...branchVariants].sort((a, b2) => b2.length - a.length)) {
    out = out.replace(new RegExp(escapeRegExp(b), 'gi'), '[REDACTED_BRANCH]')
  }

  // 5. 脱敏作者/提交者姓名（长度 >= 2，避免误伤单字符代码标识）
  const uniqueNames = [...new Set(names.map(n => String(n || '').trim()).filter(n => n.length >= 2))]
    .sort((a, b) => b.length - a.length)
  for (const name of uniqueNames) {
    out = out.replace(new RegExp(escapeRegExp(name), 'gi'), '[REDACTED_AUTHOR]')
  }

  return out
}

export function prepareBlindCodeReview(repoRoot, options = {}) {
  const absRepoRoot = path.resolve(repoRoot)
  const baseRef = String(options.base || 'main').trim()
  const headRef = String(options.head || 'HEAD').trim()
  const request = String(options.request || '').trim()
  const outDir = options.outDir ? path.resolve(options.outDir) : ''

  try {
    gitCode(absRepoRoot, 'rev-parse', '--verify', `${baseRef}^{commit}`)
  } catch {
    throw Error(`无法解析代码盲审基线引用 --base：${baseRef}`)
  }
  try {
    gitCode(absRepoRoot, 'rev-parse', '--verify', `${headRef}^{commit}`)
  } catch {
    throw Error(`无法解析代码盲审目标引用 --head：${headRef}`)
  }

  const rawDiff = gitCode(absRepoRoot, 'diff', `${baseRef}...${headRef}`)
  const nameStatusRaw = gitCode(absRepoRoot, 'diff', '--name-status', `${baseRef}...${headRef}`).trim()
  const changedFiles = nameStatusRaw
    ? nameStatusRaw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    : []

  let logIdentityRaw = ''
  try {
    logIdentityRaw = gitCode(absRepoRoot, 'log', '--format=%an%n%ae%n%cn%n%ce', `${baseRef}..${headRef}`)
  } catch {
    logIdentityRaw = ''
  }
  const logLines = logIdentityRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const names = []
  const emails = []
  for (let i = 0; i < logLines.length; i++) {
    const val = logLines[i]
    if (val.includes('@')) emails.push(val)
    else names.push(val)
  }
  try {
    const logBodies = gitCode(absRepoRoot, 'log', '--format=%B', `${baseRef}..${headRef}`)
    const trailerRe = /^\s*(?:Co-authored-by|Signed-off-by|Reviewed-by|Acked-by)\s*:\s*([^<\r\n]+?)(?:\s*<([^>\r\n]+)>)?\s*$/gim
    let m
    while ((m = trailerRe.exec(logBodies)) !== null) {
      if (m[1]?.trim()) names.push(m[1].trim())
      if (m[2]?.trim()) emails.push(m[2].trim())
    }
  } catch { /* ignore */ }

  const branches = [baseRef, headRef]
  try {
    const curBranch = gitCode(absRepoRoot, 'rev-parse', '--abbrev-ref', 'HEAD').trim()
    if (curBranch) branches.push(curBranch)
  } catch { /* ignore */ }

  const paths = [absRepoRoot]
  try {
    const topLevel = gitCode(absRepoRoot, 'rev-parse', '--show-toplevel').trim()
    if (topLevel) paths.push(topLevel)
  } catch { /* ignore */ }
  const repoLeaf = path.basename(absRepoRoot)
  if (/^dm-review-/i.test(repoLeaf)) {
    paths.push(repoLeaf)
  }

  const redactOpts = { names, emails, branches, paths }
  const anonymizedDiff = anonymizeCodeDiff(rawDiff, redactOpts)
  const reviewToken = `BLIND-CODE-${crypto.createHash('sha256').update(anonymizedDiff).digest('hex').slice(0, 8).toUpperCase()}`

  const userRequest = anonymizeCodeDiff(
    request || '对照 docs/INVARIANTS.md 与 CODING_STANDARDS.md 对以下匿名代码差异执行独立盲审，指出正确性缺陷、安全/门禁绕过风险与行为回归。',
    redactOpts,
  )

  let diffPath = ''
  let promptPath = ''
  const fileSection = changedFiles.length
    ? changedFiles.map(f => `- \`${f}\``)
    : ['- （无文件差异）']

  const packetLines = [
    '# Clean-Room IV&V 匿名代码盲审任务卡（只读对抗审查）',
    '',
    '你是独立代码盲审员（Clean-Room IV&V Code Reviewer）。你没有编写本组改动，也严禁读取施工方自评总结、PR 说明、提交日志（`git log`）或推断作者身份。',
    '',
    `盲审令牌：\`${reviewToken}\``,
    '',
    '## 1. 审查目标与用户要求',
    userRequest,
    '',
    '## 2. 唯一准许读取的客观准则（严禁读取施工方自评/提交历史）',
    '- 行为安全不变量：`docs/INVARIANTS.md`',
    '- 编码与 UI/UX 审查规范：`CODING_STANDARDS.md`',
    ...(outDir ? ['- 匿名化统一补丁文件：`blind-diff.patch`'] : []),
    '',
    `## 3. 改动文件清单（共 ${changedFiles.length} 项）`,
    ...fileSection,
    '',
    '## 4. 你的审查职责（零豁免权）',
    '1. 仅依据下方去标识化代码差异、行为不变量与编码规范判断是否存在逻辑漏洞、回归、门禁绕过或未覆盖边界。',
    '2. 严禁引用或推测提交者姓名、邮箱、分支名或历史贡献者信息。',
    '3. 输出结构：首行直接给出 `代码盲审结论：通过 / 驳回（阻塞问题 N 项）`，随后按严重程度逐条列出文件位置、根因与修复要求。',
    '',
    '## 5. 去标识化统一代码差异（Anonymized Unified Diff）',
    '```diff',
    anonymizedDiff.trimEnd(),
    '```',
  ]

  const packet = packetLines.join('\n')

  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true })
    diffPath = path.join(outDir, 'blind-diff.patch')
    promptPath = path.join(outDir, 'blind-review-prompt.md')
    fs.writeFileSync(diffPath, anonymizedDiff, 'utf8')
    fs.writeFileSync(promptPath, packet + '\n', 'utf8')
  }

  return {
    reviewToken,
    diff: anonymizedDiff,
    changedFiles,
    packet,
    diffPath,
    promptPath,
  }
}

function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const argv = process.argv.slice(2)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }
  const repoRoot = argValue('repo-root', '') ? path.resolve(argValue('repo-root', '')) : path.resolve(here, '..')

  if (argv.includes('--code')) {
    const { packet } = prepareBlindCodeReview(repoRoot, {
      base: argValue('base', 'main'),
      head: argValue('head', 'HEAD'),
      request: argValue('request', ''),
      outDir: argValue('out-dir', ''),
    })
    console.log(packet)
    return
  }

  const { packet } = prepareBlindReview(repoRoot, {
    oracleDir: argValue('oracle-dir', ''),
    request: argValue('request', ''),
    skipSsot: argv.includes('--skip-ssot'),
    allowDirty: argv.includes('--allow-dirty'),
    requireSsot: argv.includes('--require-ssot'),
    expectedHead: argValue('expected-head', ''),
    requireVersionedNames: !argv.includes('--allow-unversioned-names'),
  })
  console.log(packet)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli()
  } catch (err) {
    console.error(`❌ ${err.message}`)
    process.exit(2)
  }
}
