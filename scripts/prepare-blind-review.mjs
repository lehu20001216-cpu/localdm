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

function normalizePathVariants(paths = []) {
  const pathVariants = new Set()
  for (const p of paths) {
    const clean = String(p || '').trim()
    if (!clean || clean.length < 3) continue
    pathVariants.add(clean)
    pathVariants.add(clean.replaceAll('\\', '/'))
    pathVariants.add(clean.replaceAll('/', '\\'))
  }
  return [...pathVariants].sort((a, b) => b.length - a.length)
}

function normalizeBranchVariants(branches = []) {
  const genericRefs = new Set(['HEAD', 'main', 'master', 'origin/main', 'origin/master'])
  const branchVariants = new Set()
  for (const b of branches) {
    const clean = String(b || '').trim()
    if (!clean || clean.length < 3 || genericRefs.has(clean) || /^[a-f0-9]{7,40}$/i.test(clean)) continue
    branchVariants.add(clean)
    for (const prefix of ['refs/remotes/origin/', 'origin/', 'refs/heads/']) {
      if (clean.startsWith(prefix)) {
        const stripped = clean.slice(prefix.length)
        if (stripped.length >= 3 && !genericRefs.has(stripped)) branchVariants.add(stripped)
      }
    }
  }
  return [...branchVariants].sort((a, b) => b.length - a.length)
}

function normalizeNameVariants(names = []) {
  return [...new Set(names.map(n => String(n || '').trim()).filter(n => n.length >= 2))]
    .sort((a, b) => b.length - a.length)
}

function normalizeEmailVariants(emails = []) {
  return [...new Set(emails.map(e => String(e || '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
}

function buildAuthorNameRegExp(name, flags = 'gi') {
  const escaped = escapeRegExp(name)
  if (/^[A-Za-z0-9_]+$/.test(name)) {
    return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, flags)
  }
  return new RegExp(escaped, flags)
}

function extractGithubNoreplyUsername(email) {
  const clean = String(email || '').trim()
  const plusMatch = clean.match(/^\d+\+([A-Za-z0-9-]+)(?:\[bot\])?@users\.noreply\.github\.com$/i)
  if (plusMatch) return plusMatch[1]
  const plainMatch = clean.match(/^([A-Za-z0-9-]+)(?:\[bot\])?@users\.noreply\.github\.com$/i)
  if (plainMatch) return plainMatch[1]
  return ''
}

const TECHNICAL_AT_TAGS = new Set([
  // CSS at-rules / preprocessors / Tailwind
  'media', 'import', 'keyframes', '-webkit-keyframes', '-moz-keyframes', 'layer', 'supports',
  'font-face', 'charset', 'namespace', 'page', 'container', 'property', 'scope', 'starting-style',
  'counter-style', 'font-feature-values', 'font-palette-values', 'position-try', 'view-transition',
  'tailwind', 'apply', 'screen', 'config', 'plugin', 'theme', 'utility', 'variant', 'custom-variant',
  'source', 'reference', 'use', 'forward', 'mixin', 'include', 'extend', 'function', 'if', 'else',
  'each', 'for', 'while', 'debug', 'warn', 'error', 'at-root',
  // JSDoc / TSDoc / TypeScript / test runner / linter pragmas
  'param', 'returns', 'return', 'type', 'typedef', 'callback', 'template', 'augments', 'extends',
  'implements', 'interface', 'class', 'constructor', 'member', 'memberof', 'method', 'prop',
  'public', 'private', 'protected', 'readonly', 'static', 'abstract', 'override', 'virtual',
  'deprecated', 'example', 'see', 'link', 'throws', 'throw', 'exception', 'yields', 'yield',
  'async', 'generator', 'default', 'defaultvalue', 'enum', 'event', 'fires', 'emits', 'listens',
  'exports', 'module', 'package', 'internal', 'alpha', 'beta', 'experimental', 'remarks',
  'summary', 'description', 'desc', 'since', 'version', 'todo', 'fixme', 'note', 'warning',
  'caution', 'satisfies', 'overload', 'this', 'lends', 'borrows', 'constructs', 'mixes',
  'requires', 'file', 'fileoverview', 'overview', 'license', 'copyright', 'preserve', 'ignore',
  'hidden', 'ts-expect-error', 'ts-ignore', 'ts-nocheck', 'ts-check', 'jsx', 'jsxfrag',
  'jsximportsource', 'jsxruntime', 'jest-environment', 'vitest-environment', 'vitest-pool',
  'flow', 'noflow', 'format', 'prettier', 'generated', 'nolint', 'nofmt', 'cspell',
  // Common language decorators / annotations
  'component', 'injectable', 'controller', 'get', 'post', 'put', 'delete', 'patch', 'body',
  'query', 'headers', 'input', 'output', 'viewchild', 'hostlistener', 'hostbinding', 'pipe',
  'directive', 'ngmodule', 'test', 'beforeeach', 'aftereach', 'beforeall', 'afterall',
  'disabled', 'displayname', 'suppresswarnings', 'functionalinterface', 'nullable', 'nonnull',
  'notnull', 'jsonproperty', 'entity', 'column', 'table', 'id', 'autowired', 'service',
  'repository', 'bean', 'configuration', 'value', 'scheduled', 'transactional', 'cacheable',
  'valid', 'validated', 'data', 'builder', 'getter', 'setter', 'dataclass', 'staticmethod',
  'classmethod', 'abstractmethod', 'lru_cache', 'pytest', 'mock', 'fixture', 'wraps', 'final',
  'sealed', 'objc', 'mainactor', 'published', 'state', 'binding', 'observedobject', 'environment',
  'environmentobject', 'stateobject', 'viewbuilder', 'escaping', 'available', 'discardableresult',
  'frozen', 'inlinable', 'unchecked', 'sendable',
])

function isTechnicalAtTag(handleBody) {
  return TECHNICAL_AT_TAGS.has(String(handleBody || '').toLowerCase())
}

// 1. 显式 Git trailer 关键字（严格使用水平空白 [ \t]*，避免跨行吞噬代码）
const EXPLICIT_TRAILER_LINE_RE = /^([+-]?[ \t]*(?:\/\/|#|\*|--)?[ \t]*)(Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Tested-by|Reported-by)[ \t]*:[ \t]*[^\r\n]*$/gim
const UNREDACTED_EXPLICIT_TRAILER_LINE_RE = /^([+-]?[ \t]*(?:\/\/|#|\*|--)?[ \t]*)(Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Tested-by|Reported-by)[ \t]*:(?![ \t]*\[REDACTED\][ \t]*$)[ \t]*\S[^\r\n]*$/gim
// 2. 易与业务代码字段冲突的署名关键字（Author / Committer / From）：仅在注释前缀后或带邮箱/提交头格式时匹配
const COMMENT_ATTRIBUTION_LINE_RE = /^([+-]?[ \t]*(?:\/\/|#|\*|--)[ \t]*)(Author|Committer|From)[ \t]*:[ \t]*[^\r\n]*$/gim
const UNREDACTED_COMMENT_ATTRIBUTION_LINE_RE = /^([+-]?[ \t]*(?:\/\/|#|\*|--)[ \t]*)(Author|Committer|From)[ \t]*:(?![ \t]*\[REDACTED\][ \t]*$)[ \t]*\S[^\r\n]*$/gim
const HEADER_ATTRIBUTION_LINE_RE = /^([+-]?[ \t]*)(Author|Committer|From)[ \t]*:[ \t]*(?:[^\r\n]*<[^>\r\n@]+@[^>\r\n]+>[^\r\n]*|[^\r\n]*\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b[^\r\n]*)$/gim

const BOT_FOOTER_LINE_RE = /^([+-]?[ \t]*(?:\/\/|#|\*|--|<!--)?[ \t]*)(?:🤖[ \t]*)?(?:Generated\s+with\b|Automated\s+PR\s+from\b)[^\r\n]*$/gim
const INLINE_EMOJI_BOT_FOOTER_RE = /🤖[ \t]*Generated\s+(?:with|by)\b[^\r\n]*/gi
const BOT_ATTRIBUTION_RE = /\b[A-Za-z0-9][A-Za-z0-9._-]*\[bot\]/gi
const GENERIC_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
const AT_HANDLE_RE = /(?<![A-Za-z0-9._%+-])@([A-Za-z0-9][A-Za-z0-9_-]{1,38})(?![A-Za-z0-9_/-]|\.[A-Za-z0-9_-])/g
const GENERIC_AGENT_BRANCH_RE = /(?<![A-Za-z0-9._-])(?:(?:refs\/(?:heads|remotes\/origin)\/|origin\/))?(?:stitch|codex|claude|copilot|cursor|devin|aider|jules)\/(?:[A-Za-z0-9_-](?:[A-Za-z0-9._/-]*[A-Za-z0-9_-])?)/gi

export function anonymizeCodeDiff(diffText, options = {}) {
  const {
    names = [],
    emails = [],
    branches = [],
    paths = [],
  } = options

  let out = String(diffText ?? '')

  // 1. 原地脱敏提交者/协作署名行（仅匹配显式 Git trailer、注释中的 Author/Committer/From 或带邮箱/提交头格式），严格不跨行
  out = out.replace(EXPLICIT_TRAILER_LINE_RE, '$1$2: [REDACTED]')
  out = out.replace(COMMENT_ATTRIBUTION_LINE_RE, '$1$2: [REDACTED]')
  out = out.replace(HEADER_ATTRIBUTION_LINE_RE, '$1$2: [REDACTED]')

  // 2. 原地剥离常见 AI / Bot 脚注与 [bot] 署名（保留 unified diff 行前缀与行号计数）
  out = out.replace(BOT_FOOTER_LINE_RE, '$1[REDACTED_BOT_FOOTER]')
  out = out.replace(INLINE_EMOJI_BOT_FOOTER_RE, '[REDACTED_BOT_FOOTER]')
  out = out.replace(BOT_ATTRIBUTION_RE, '[REDACTED_BOT]')

  // 3. 脱敏本地工作树路径（同时覆盖正斜杠与反斜杠）
  for (const p of normalizePathVariants(paths)) {
    out = out.replace(new RegExp(escapeRegExp(p), 'gi'), '[REDACTED_WORKTREE]')
  }

  // 4. 脱敏收集到的邮箱与通用邮箱格式
  for (const email of normalizeEmailVariants(emails)) {
    out = out.replace(new RegExp(escapeRegExp(email), 'gi'), '[REDACTED_EMAIL]')
  }
  out = out.replace(GENERIC_EMAIL_RE, '[REDACTED_EMAIL]')

  // 5. 脱敏 @handle 提及（显式保留 @scope/pkg、邮箱域名以及 CSS/JSDoc/TS/装饰器技术标签）
  out = out.replace(AT_HANDLE_RE, (full, handleBody) => {
    if (!/[A-Za-z]/.test(handleBody) || isTechnicalAtTag(handleBody)) return full
    return '[REDACTED_HANDLE]'
  })

  // 6. 脱敏具名分支标识与通用 AI/Agent 分支前缀（忽略通用 ref 名）
  for (const b of normalizeBranchVariants(branches)) {
    out = out.replace(new RegExp(escapeRegExp(b), 'gi'), '[REDACTED_BRANCH]')
  }
  out = out.replace(GENERIC_AGENT_BRANCH_RE, '[REDACTED_BRANCH]')

  // 7. 脱敏作者/提交者姓名（纯 ASCII 标识使用非标识符边界断言，避免误伤 list/device 等代码标识）
  for (const name of normalizeNameVariants(names)) {
    out = out.replace(buildAuthorNameRegExp(name, 'gi'), '[REDACTED_AUTHOR]')
  }

  return out
}

export function scanBlindCodeReviewLeaks(text, options = {}) {
  const content = String(text ?? '')
  const {
    names = [],
    emails = [],
    branches = [],
    paths = [],
  } = options
  const hits = []

  const collectRegex = (category, re, detailPrefix) => {
    const cloned = new RegExp(re.source, re.flags)
    let m
    while ((m = cloned.exec(content)) !== null) {
      hits.push({ category, match: m[0], detail: `${detailPrefix}：${m[0].trim().slice(0, 120)}` })
      if (m[0].length === 0) cloned.lastIndex++
    }
  }

  collectRegex('email', GENERIC_EMAIL_RE, '残留邮箱地址')
  for (const email of normalizeEmailVariants(emails)) {
    if (new RegExp(escapeRegExp(email), 'i').test(content)) {
      hits.push({ category: 'email', match: email, detail: `残留已知邮箱：${email}` })
    }
  }
  collectRegex('trailer', UNREDACTED_EXPLICIT_TRAILER_LINE_RE, '残留作者/提交者署名行')
  collectRegex('trailer', UNREDACTED_COMMENT_ATTRIBUTION_LINE_RE, '残留作者/提交者署名行')
  collectRegex('trailer', HEADER_ATTRIBUTION_LINE_RE, '残留作者/提交者署名行')
  collectRegex('bot-footer', BOT_FOOTER_LINE_RE, '残留 Bot/AI 脚注')
  collectRegex('bot-footer', INLINE_EMOJI_BOT_FOOTER_RE, '残留 AI 表情脚注')
  collectRegex('bot-attribution', BOT_ATTRIBUTION_RE, '残留 [bot] 署名')

  const handleCloned = new RegExp(AT_HANDLE_RE.source, AT_HANDLE_RE.flags)
  let hm
  while ((hm = handleCloned.exec(content)) !== null) {
    if (/[A-Za-z]/.test(hm[1]) && !isTechnicalAtTag(hm[1])) {
      hits.push({ category: 'handle', match: hm[0], detail: `残留 @handle 标识：${hm[0]}` })
    }
    if (hm[0].length === 0) handleCloned.lastIndex++
  }

  for (const p of normalizePathVariants(paths)) {
    if (new RegExp(escapeRegExp(p), 'i').test(content)) {
      hits.push({ category: 'worktree-path', match: p, detail: `残留本地工作树路径：${p}` })
    }
  }
  for (const b of normalizeBranchVariants(branches)) {
    if (new RegExp(escapeRegExp(b), 'i').test(content)) {
      hits.push({ category: 'branch', match: b, detail: `残留分支名：${b}` })
    }
  }
  collectRegex('agent-branch', GENERIC_AGENT_BRANCH_RE, '残留 AI/Agent 分支标识')

  for (const name of normalizeNameVariants(names)) {
    if (buildAuthorNameRegExp(name, 'i').test(content)) {
      hits.push({ category: 'author-name', match: name, detail: `残留已知作者姓名：${name}` })
    }
  }

  return { ok: hits.length === 0, hits }
}

function parseBranchList(raw) {
  const items = Array.isArray(raw) ? raw : (raw ? [raw] : [])
  const out = []
  for (const item of items) {
    for (const part of String(item || '').split(',')) {
      const clean = part.trim()
      if (clean) out.push(clean)
    }
  }
  return out
}

export function prepareBlindCodeReview(repoRoot, options = {}) {
  const absRepoRoot = path.resolve(repoRoot)
  const baseRef = String(options.base || 'main').trim()
  const headRef = String(options.head || 'HEAD').trim()
  const request = String(options.request || '').trim()
  const outDir = options.outDir ? path.resolve(options.outDir) : ''
  const anonymize = typeof options.anonymize === 'function' ? options.anonymize : anonymizeCodeDiff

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
  const rawChangedFiles = nameStatusRaw
    ? nameStatusRaw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    : []

  let logIdentityRaw = ''
  try {
    logIdentityRaw = gitCode(absRepoRoot, 'log', '--format=%an%n%ae%n%cn%n%ce', `${baseRef}..${headRef}`)
  } catch (err) {
    throw Error(`收集代码盲审提交者身份信息失败（git log 异常，已失败关闭）：${err.message}`)
  }
  const logLines = logIdentityRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const names = []
  const emails = []
  for (let i = 0; i < logLines.length; i++) {
    const val = logLines[i]
    if (val.includes('@')) emails.push(val)
    else names.push(val)
  }

  let logBodies = ''
  try {
    logBodies = gitCode(absRepoRoot, 'log', '--format=%B', `${baseRef}..${headRef}`)
  } catch (err) {
    throw Error(`收集代码盲审提交说明署名信息失败（git log 异常，已失败关闭）：${err.message}`)
  }
  const trailerRe = /^\s*(?:Co-authored-by|Signed-off-by|Reviewed-by|Acked-by|Tested-by|Reported-by)[ \t]*:[ \t]*([^<\r\n]+?)(?:[ \t]*<([^>\r\n]+)>)?[ \t]*$/gim
  let m
  while ((m = trailerRe.exec(logBodies)) !== null) {
    if (m[1]?.trim()) names.push(m[1].trim())
    if (m[2]?.trim()) emails.push(m[2].trim())
  }
  for (const email of emails) {
    const ghUser = extractGithubNoreplyUsername(email)
    if (ghUser) names.push(ghUser)
  }

  const branches = [baseRef, headRef, ...parseBranchList(options.redactBranches)]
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
  const anonymizedDiff = anonymize(rawDiff, redactOpts)
  const changedFiles = rawChangedFiles.map(entry => anonymize(entry, redactOpts))
  const reviewToken = `BLIND-CODE-${crypto.createHash('sha256').update(anonymizedDiff).digest('hex').slice(0, 8).toUpperCase()}`

  const userRequest = anonymize(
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

  // 脱敏后泄露扫描（失败关闭：任何身份/路径/分支/Bot 脚注残留立即阻断写入与输出）
  const leakViolations = []
  for (const target of [
    { label: 'diff', text: anonymizedDiff },
    { label: 'changedFiles', text: changedFiles.join('\n') },
    { label: 'packet', text: packet },
  ]) {
    const scan = scanBlindCodeReviewLeaks(target.text, redactOpts)
    if (!scan.ok) {
      for (const hit of scan.hits) {
        leakViolations.push(`[${target.label}] ${hit.detail}`)
      }
    }
  }
  if (leakViolations.length) {
    throw Error(`代码盲审脱敏后泄露扫描失败（共 ${leakViolations.length} 项，已阻断输出）：${leakViolations.join('；')}`)
  }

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
  const argValues = name => {
    const flag = `--${name}`
    const prefix = `${flag}=`
    const values = []
    for (let i = 0; i < argv.length; i++) {
      const token = argv[i]
      if (token === flag) {
        const next = argv[i + 1]
        if (!next || next.startsWith('--')) {
          throw Error(`${flag} 必须指定有效的参数值`)
        }
        values.push(next)
        i++
      } else if (token.startsWith(prefix)) {
        const val = token.slice(prefix.length)
        if (!val) throw Error(`${flag} 必须指定有效的参数值`)
        values.push(val)
      }
    }
    return values
  }
  const repoRoot = argValue('repo-root', '') ? path.resolve(argValue('repo-root', '')) : path.resolve(here, '..')

  if (argv.includes('--code')) {
    const { packet } = prepareBlindCodeReview(repoRoot, {
      base: argValue('base', 'main'),
      head: argValue('head', 'HEAD'),
      request: argValue('request', ''),
      outDir: argValue('out-dir', ''),
      redactBranches: argValues('redact-branch'),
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
