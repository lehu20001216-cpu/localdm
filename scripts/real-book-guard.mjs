// 实本来源强校验、合成剧本/占位符黑名单扫描与 PR 附图防伪门禁共享模块。
//
// 零第三方依赖（仅使用 Node 内置模块），供 design-evidence.mjs、verify-design-oracle.mjs、
// prepare-blind-review.mjs、provenance.mjs 与 merge-gate.mjs 共同调用。

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

// 1. 显式自动化扫描黑名单（合成剧本名、合成角色名、纯色块/字母圆圈占位标记）

export const SYNTHETIC_SCRIPT_BLACKLIST = Object.freeze([
  'fixtures/synthetic',
  'fixtures\\synthetic',
  'synthetic://',
  'synthetic-fixture',
  'synthetic_fixture',
  '灯塔回声',
  '合成测试剧本',
  '合成测试剧目',
  '合成演示剧目',
  '合成材料',
  '合成简介',
  '雨停之前',
  '示例剧目一',
  '示例剧目二',
  '示例剧目三',
  '示例剧目四',
  '雾夜钟楼',
  'session-spike',
  'fixture-text-pdf',
  'fixture-scan-pdf',
])

// 仅作为精确书名/包标题拦截的合成书架标题（来自 visual-matrix-bridge.ts）
export const SYNTHETIC_BOOK_TITLES = Object.freeze([
  '晨光',
  '远山',
  '夏日来信',
  '拾光小记',
  '寻声',
  '晴窗',
  '秋色',
  '灯塔回声',
  '合成测试剧本《灯塔回声》',
  '雨停之前',
  '示例剧目一',
  '示例剧目二',
  '示例剧目三',
  '示例剧目四',
])

export const SYNTHETIC_CHARACTER_BLACKLIST = Object.freeze([
  '矢泽理惠',
  '神谷修',
  '合成角色 1',
  '合成角色 2',
  '合成角色 3',
  '合成角色 4',
  '合成角色 5',
  '合成角色 6',
  '合成角色',
  '灯塔看守人唐',
  '机械师杰',
  '船务代理海',
  '记者玉',
  '护士安',
  '一号位',
  '二号位',
  '三号位',
  '四号位',
  '五号位',
  '六号位',
])

export const FALLBACK_MARKER_BLACKLIST = Object.freeze([
  'av-fallback',
  'pg-placeholder',
  'data-fallback="true"',
  'data-fallback=true',
  'letter-circle',
  'letter_circle',
  'solid-color-block',
  'solid_color_block',
  'color-block-fallback',
  'placeholder-avatar',
  'placeholder-cover',
  'avatar-fallback',
  'cover-fallback',
  '纯色占位',
  '字母圆圈',
  '色块占位',
  '占位色块',
  '兜底色块',
])

const IMAGE_ASSET_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function isSyntheticBookTitle(title) {
  const clean = String(title || '').trim()
  if (!clean) return false
  if (SYNTHETIC_BOOK_TITLES.includes(clean)) return true
  const scan = scanForSyntheticContent(clean, { includeFallbackMarkers: false })
  return !scan.ok
}

export function scanForSyntheticContent(input, options = {}) {
  const {
    includeScripts = true,
    includeCharacters = true,
    includeFallbackMarkers = true,
  } = options
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? '')
  const lower = text.toLowerCase()
  const hits = []

  const checkList = (category, list) => {
    for (const term of list) {
      if (lower.includes(term.toLowerCase())) {
        hits.push({ category, term, detail: `命中${category}黑名单「${term}」` })
      }
    }
  }

  if (includeScripts) checkList('合成剧本', SYNTHETIC_SCRIPT_BLACKLIST)
  if (includeCharacters) checkList('合成角色', SYNTHETIC_CHARACTER_BLACKLIST)
  if (includeFallbackMarkers) checkList('占位/回退标记', FALLBACK_MARKER_BLACKLIST)

  return { ok: hits.length === 0, hits }
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/**
 * 强校验真实剧本包目录（零静默回退）：
 * - 禁止空路径、不存在路径或指向 fixtures/synthetic
 * - 必须存在 packages/*.json（排除 *.flow.json），标题非空且唯一
 * - 剧本标题与正文元数据不得命中任何合成剧本/角色黑名单
 * - 必须存在至少一个非空真实图片素材（assets/ 或 public-covers/ 下）
 */
export function validateRealBookPackage(booksRoot, preferredBook = '') {
  if (!booksRoot || typeof booksRoot !== 'string' || !booksRoot.trim()) {
    throw Error('缺少真实剧本包目录（--books-root）：禁止静默回退到 fixtures/synthetic 或合成种子数据')
  }
  const absRoot = path.resolve(booksRoot)
  const normRoot = absRoot.replaceAll('\\', '/').toLowerCase()
  if (normRoot.includes('/fixtures/synthetic') || normRoot.endsWith('/synthetic')) {
    throw Error(`拒绝使用合成夹具目录作为实本来源：${absRoot}`)
  }
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw Error(`真实剧本包目录不存在或不可访问：${absRoot}（禁止静默回退）`)
  }

  const packagesDir = path.join(absRoot, 'packages')
  if (!fs.existsSync(packagesDir) || !fs.statSync(packagesDir).isDirectory()) {
    throw Error(`真实剧本包缺少 packages 目录：${packagesDir}（禁止静默回退）`)
  }

  const pkgFiles = fs.readdirSync(packagesDir)
    .filter(n => n.endsWith('.json') && !n.endsWith('.flow.json'))
    .sort()
  if (!pkgFiles.length) {
    throw Error(`真实剧本包 packages 目录为空：${packagesDir}（请导入真实剧本包，禁止静默回退）`)
  }

  const books = []
  for (const name of pkgFiles) {
    const full = path.join(packagesDir, name)
    const bytes = fs.readFileSync(full)
    let parsed
    try {
      parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
    } catch (e) {
      throw Error(`真实剧本包 JSON 解析失败 (${name})：${e.message}`)
    }
    const title = typeof parsed?.Title === 'string' ? parsed.Title.trim() : (typeof parsed?.title === 'string' ? parsed.title.trim() : '')
    if (!title) {
      throw Error(`真实剧本包缺少 Title 字段：${name}`)
    }
    if (isSyntheticBookTitle(title)) {
      throw Error(`拦截到合成剧本包「${title}」(${name})：验收严禁使用合成剧本`)
    }
    const scan = scanForSyntheticContent(parsed)
    if (!scan.ok) {
      throw Error(`真实剧本包 ${name} 命中合成/占位黑名单：${scan.hits.map(h => h.detail).join('；')}`)
    }
    books.push({
      title,
      hash: sha256(bytes),
      file: name,
    })
  }

  if (new Set(books.map(b => b.title)).size !== books.length) {
    throw Error('真实剧本包存在同名冲突，无法唯一核对')
  }

  const chosen = preferredBook
    ? books.find(b => b.title === preferredBook)
    : books[0]
  if (!chosen) {
    throw Error(`在 ${packagesDir} 中找不到指定真实剧本「${preferredBook}」（现有：${books.map(b => b.title).join('、')}）`)
  }

  // 校验必需的真实视觉素材目录（assets/ 或 public-covers/），防止缺图时静默降级为纯色块/字母圆圈
  const assetCandidates = [
    ...walkFiles(path.join(absRoot, 'assets')),
    ...walkFiles(path.join(absRoot, 'public-covers')),
  ].filter(f => {
    const ext = path.extname(f).toLowerCase()
    if (!IMAGE_ASSET_EXTS.has(ext)) return false
    const st = fs.statSync(f)
    return st.size > 0
  })

  if (!assetCandidates.length) {
    throw Error(`真实剧本包缺少必需图片素材（${absRoot} 下 assets/ 与 public-covers/ 均无有效图片）：禁止静默降级为纯色块或字母圆圈占位`)
  }

  for (const assetPath of assetCandidates) {
    const rel = path.relative(absRoot, assetPath).replaceAll('\\', '/')
    const assetScan = scanForSyntheticContent(rel)
    if (!assetScan.ok) {
      throw Error(`素材路径命中合成/占位黑名单 (${rel})：${assetScan.hits.map(h => h.detail).join('；')}`)
    }
  }

  return {
    booksRoot: absRoot,
    bookTitle: chosen.title,
    packageHash: chosen.hash,
    packageFile: chosen.file,
    assetCount: assetCandidates.length,
    books,
  }
}

/**
 * 校验缓存穿透版本号文件名：
 * - 仅校验文件名本身（baseName），禁止用 URL 路径前缀中的当前 SHA 伪造版本化文件名
 * - 文件名本身必须包含当前提交的短 SHA（至少 7 位十六进制前缀，不区分大小写）
 * - 拒绝文件名中包含其他不匹配的十六进制 SHA（判定为过期旧提交截图）
 * - 拒绝无版本号文件名（如 pc-library-pair.png）
 */
export function validateVersionedFilename(nameOrUrl, expectedHead) {
  const sha = String(expectedHead || '').trim().toLowerCase()
  if (!/^[a-f0-9]{7,40}$/.test(sha)) {
    throw Error(`无效的期望 commit SHA：${expectedHead}`)
  }
  const short7 = sha.slice(0, 7)
  let target = String(nameOrUrl || '').trim()
  if (!target) {
    return { ok: false, reason: '文件名或 URL 为空' }
  }
  let pathname = target
  try {
    if (/^https?:\/\//i.test(target)) {
      pathname = new URL(target).pathname
    }
  } catch {
    return { ok: false, reason: `无法解析 URL：${target}` }
  }
  const baseName = path.posix.basename(pathname.replaceAll('\\', '/'))
  const lowerBase = baseName.toLowerCase()

  // 仅检查 baseName 中的独立十六进制 SHA 片段（排除纯数字日期，捕获含 a-f 的 hex SHA 如 deadbeef / 9a8b7c6d）
  const hexTokens = lowerBase.match(/(?<![a-z0-9])[a-f0-9]{7,40}(?![a-z0-9])/g) || []
  const isCurrentShaToken = tok => sha.startsWith(tok) || tok.startsWith(short7)
  const staleToken = hexTokens.find(tok => /[a-f]/.test(tok) && !isCurrentShaToken(tok))
  if (staleToken) {
    return {
      ok: false,
      reason: `图片链接「${baseName}」包含过期旧提交 SHA (${staleToken.slice(0, 12)})，与当前提交 (${short7}) 不一致`,
    }
  }

  if (lowerBase.includes(short7)) {
    return { ok: true, baseName, matchedSha: short7 }
  }

  return {
    ok: false,
    reason: `图片链接「${baseName}」缺少当前提交版本号 (${short7}) 或批次标识，禁止同名覆盖触发 CDN 缓存`,
  }
}

function normalizeMarkdownRefLabel(label) {
  return String(label || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

const TRUSTED_RAW_GITHUB_HOSTS = new Set([
  'raw.githubusercontent.com',
])

const TRUSTED_USER_IMAGE_GITHUB_HOSTS = new Set([
  'user-images.githubusercontent.com',
  'private-user-images.githubusercontent.com',
])

const PLACEHOLDER_HOST_RE = /^(?:(?:.+\.)?(?:example\.(?:com|org|net)|example|invalid|test|localhost|local)|placehold\.co|via\.placeholder\.com|dummyimage\.com|picsum\.photos)$/i
const PRIVATE_OR_IP_HOST_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-f:]+\]?)$/i
const PLACEHOLDER_PATH_SEGMENT_RE = /^(?:placeholder|fake|dummy|todo|tbd|mock|lorem)(?:[._-].*)?$/i

function validateTrustedEvidenceUrl(parsedUrl, label, expectedRepo = '') {
  if (parsedUrl.username || parsedUrl.password) {
    return `拒收携带凭据的图片链接：${label}`
  }
  if (parsedUrl.port) {
    return `拒收携带非标准端口的图片链接：${label}`
  }

  const host = parsedUrl.hostname.toLowerCase()
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(host)) {
    return `拒收本机回环图片链接：${label}`
  }
  if (PRIVATE_OR_IP_HOST_RE.test(host) && (/^\d/.test(host) || host.includes(':'))) {
    return `拒收裸 IP 地址图片链接：${label}（必须使用受信任 GitHub 实证图床域名）`
  }
  if (PLACEHOLDER_HOST_RE.test(host)) {
    return `拒收占位/示例域名图片链接：${label}（禁止使用 example/invalid/test/placeholder 假链接）`
  }

  let decodedPath
  try {
    decodedPath = decodeURIComponent(parsedUrl.pathname)
  } catch {
    return `拒收包含非法百分号编码的图片链接：${label}`
  }
  if (decodedPath.includes('\\') || decodedPath.split('/').some(seg => seg === '..')) {
    return `拒收包含路径穿越的图片链接：${label}`
  }

  const segments = decodedPath.split('/').filter(Boolean)
  const ext = path.posix.extname(segments[segments.length - 1] || '').toLowerCase()

  if (TRUSTED_RAW_GITHUB_HOSTS.has(host)) {
    if (segments.length < 4) {
      return `拒收结构不完整的 raw.githubusercontent.com 链接：${label}（需包含 /<owner>/<repo>/<ref>/<path>）`
    }
    if (!IMAGE_ASSET_EXTS.has(ext)) {
      return `拒收非图片扩展名的证据链接：${label}（仅允许真实图片文件）`
    }
    if (expectedRepo) {
      const actualRepo = `${segments[0]}/${segments[1]}`.toLowerCase()
      if (actualRepo !== expectedRepo.toLowerCase()) {
        return `拒收跨仓库/伪造仓库的图片链接：${label}（期望仓库 ${expectedRepo}，实际 ${actualRepo}）`
      }
    }
    const contentSegments = segments.slice(2)
    if (contentSegments.some(seg => PLACEHOLDER_PATH_SEGMENT_RE.test(seg))) {
      return `拒收包含占位/伪造路径段的图片链接：${label}`
    }
    return null
  }

  if (TRUSTED_USER_IMAGE_GITHUB_HOSTS.has(host)) {
    if (segments.length < 2 || !IMAGE_ASSET_EXTS.has(ext)) {
      return `拒收无效的 GitHub 图床链接：${label}`
    }
    if (segments.some(seg => PLACEHOLDER_PATH_SEGMENT_RE.test(seg))) {
      return `拒收包含占位/伪造路径段的图片链接：${label}`
    }
    return null
  }

  if (host === 'github.com') {
    const isRepoRaw = segments.length >= 5 && segments[2] === 'raw' && IMAGE_ASSET_EXTS.has(ext)
    const isRepoAssets = segments.length >= 4 && segments[2] === 'assets' && IMAGE_ASSET_EXTS.has(ext)
    if (!isRepoRaw && !isRepoAssets) {
      return `拒收非实证资产路径的 github.com 链接：${label}（仅允许 raw/assets 真实图片链接，禁止 blob 网页或任意路径）`
    }
    if (expectedRepo) {
      const actualRepo = `${segments[0]}/${segments[1]}`.toLowerCase()
      if (actualRepo !== expectedRepo.toLowerCase()) {
        return `拒收跨仓库/伪造仓库的图片链接：${label}（期望仓库 ${expectedRepo}，实际 ${actualRepo}）`
      }
    }
    const contentSegments = segments.slice(3)
    if (contentSegments.some(seg => PLACEHOLDER_PATH_SEGMENT_RE.test(seg))) {
      return `拒收包含占位/伪造路径段的图片链接：${label}`
    }
    return null
  }

  return `拒收未受信任或伪造的外部图片域名：${label}（仅允许 GitHub 仓库/PR 实证图床链接，禁止任意外部或占位 URL）`
}

/**
 * 解析并强校验 PR 正文中的所有图片引用：
 * 1) 必须是合法受信任远程 https:// GitHub 实证图片 URL（显式拒收 /tmp/...、file://、盘符路径、相对路径、data:、localhost、任意外部/占位域名、非图片扩展名）
 * 2) 文件名本身必须包含当前提交 SHA（拒收无版本同名图、路径前缀伪造与过期旧 SHA 图；缺少 expectedHead 直接失败关闭）
 * 3) PR 图片说明、文件名、URL 与证据段落不得包含合成剧本/角色/占位符黑名单
 */
export function validatePrEvidenceBody(markdownBody, options = {}) {
  const {
    expectedHead = '',
    expectedRepo = '',
    requireImages = true,
  } = options

  const body = String(markdownBody ?? '')
  const errors = []
  const images = []

  const cleanExpectedHead = String(expectedHead || '').trim().toLowerCase()
  if (!/^[a-f0-9]{7,40}$/.test(cleanExpectedHead)) {
    errors.push('缺少有效的期望 commit SHA（expectedHead），禁止跳过 PR 附图版本化校验')
  }

  // 解析 Markdown 链接引用定义 [ref]: url / <url> ["title" | 'title' | (title)]
  const refDefs = new Map()
  const refDefRe = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(?:\r?\n[ \t]*)?(?:<([^>\r\n]+)>|([^\s]+))(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*$/gm
  let m
  while ((m = refDefRe.exec(body)) !== null) {
    const key = normalizeMarkdownRefLabel(m[1])
    const url = (m[2] ?? m[3] ?? '').trim()
    if (key && !refDefs.has(key)) {
      refDefs.set(key, url)
    }
  }

  // 提取行内 Markdown 图片：支持空链接、双引号、单引号、圆括号标题与尖括号 URL
  const mdInlineRe = /!\[([^\]]*)\]\(\s*(?:<([^>\r\n]*)>|([^)\s]*))(?:\s+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?\s*\)/g
  while ((m = mdInlineRe.exec(body)) !== null) {
    images.push({ kind: 'markdown', alt: m[1] || '', url: m[2] ?? m[3] ?? '' })
  }

  // 提取引用式 Markdown 图片：![alt][ref] / ![alt][]
  const mdRefRe = /!\[([^\]]*)\]\[([^\]]*)\]/g
  while ((m = mdRefRe.exec(body)) !== null) {
    const alt = m[1] || ''
    const refKey = normalizeMarkdownRefLabel(m[2] || alt)
    const url = refDefs.get(refKey) ?? ''
    images.push({ kind: 'markdown-ref', alt, url })
  }

  // 提取简写引用式 Markdown 图片：![ref]（后不跟 ( 或 [，且在 refDefs 中存在定义）
  const mdShortcutRe = /!\[([^\]]+)\](?![(\[])/g
  while ((m = mdShortcutRe.exec(body)) !== null) {
    const alt = m[1] || ''
    const refKey = normalizeMarkdownRefLabel(alt)
    if (refDefs.has(refKey)) {
      images.push({ kind: 'markdown-ref', alt, url: refDefs.get(refKey) || '' })
    }
  }

  // 提取 HTML <img ... src="...">
  const htmlRe = /<img\b[^>]*>/gi
  while ((m = htmlRe.exec(body)) !== null) {
    const tag = m[0]
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const altMatch = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const url = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '') : ''
    const alt = altMatch ? (altMatch[1] ?? altMatch[2] ?? altMatch[3] ?? '') : ''
    images.push({ kind: 'html', alt, url })
  }

  if (requireImages && images.length === 0) {
    errors.push('PR 正文未包含任何验收截图链接（要求附带含当前 commit SHA 的远程 HTTPS 实本截图）')
  }

  const seenUrls = new Set()
  for (const img of images) {
    const raw = img.url.trim()
    const label = img.alt ? `${img.alt} (${raw})` : raw

    // 1) 拒收本地路径、相对路径、file://、data:、localhost
    if (
      !raw ||
      raw.startsWith('/tmp/') ||
      raw.startsWith('/') ||
      raw.startsWith('./') ||
      raw.startsWith('../') ||
      /^[a-zA-Z]:[\\/]/.test(raw) ||
      /^file:/i.test(raw) ||
      /^data:/i.test(raw)
    ) {
      errors.push(`拒收本地/相对/失效图片路径：${label}（必须使用远程 HTTPS 图床链接）`)
      continue
    }

    let parsedUrl
    try {
      parsedUrl = new URL(raw)
    } catch {
      errors.push(`拒收非法图片 URL：${label}`)
      continue
    }

    if (parsedUrl.protocol !== 'https:') {
      errors.push(`拒收非 HTTPS 图片链接：${label}（仅允许远程 HTTPS URL）`)
      continue
    }

    const urlErr = validateTrustedEvidenceUrl(parsedUrl, label, expectedRepo)
    if (urlErr) {
      errors.push(urlErr)
      continue
    }

    // 2) 校验版本号（当前 commit SHA）与禁止同名覆盖
    if (/^[a-f0-9]{7,40}$/.test(cleanExpectedHead)) {
      const ver = validateVersionedFilename(raw, cleanExpectedHead)
      if (!ver.ok) {
        errors.push(`${ver.reason}（链接：${raw}）`)
      }
    }

    let normalizedPath = parsedUrl.pathname
    try {
      normalizedPath = decodeURIComponent(parsedUrl.pathname)
    } catch {
      normalizedPath = parsedUrl.pathname
    }
    const dedupKey = `${parsedUrl.origin.toLowerCase()}${normalizedPath.replace(/\/{2,}/g, '/').toLowerCase()}`
    if (seenUrls.has(dedupKey)) {
      errors.push(`检测到重复截图 URL（忽略查询参数与锚点后指向同一资源，禁止用 ?v=1/?v=2 凑数）：${raw}`)
    }
    seenUrls.add(dedupKey)

    // 3) 扫描图片说明与 URL 是否命中合成黑名单或占位标记
    const imgScan = scanForSyntheticContent(`${img.alt} ${raw}`)
    if (!imgScan.ok) {
      errors.push(`PR 截图说明/文件名命中合成或占位黑名单 (${label})：${imgScan.hits.map(h => h.detail).join('；')}`)
    }
  }

  // 扫描 PR 正文中的合成黑名单与占位标记
  const bodyScan = scanForSyntheticContent(body)
  if (!bodyScan.ok) {
    errors.push(`PR 正文证据元数据命中合成或占位黑名单：${bodyScan.hits.map(h => h.detail).join('；')}`)
  }

  return {
    ok: errors.length === 0,
    images,
    errors,
  }
}

export function assertRealBookMetadata(bookSource, label = '证据') {
  if (!bookSource || typeof bookSource !== 'object') {
    throw Error(`${label} 缺少真实剧本来源元数据 bookSource（必须记录真实剧本标题与 packageHash）`)
  }
  const title = typeof bookSource.title === 'string' ? bookSource.title.trim() : ''
  const packageHash = typeof bookSource.packageHash === 'string' ? bookSource.packageHash.trim() : ''
  if (!title) {
    throw Error(`${label} 的 bookSource 缺少真实剧本标题 title`)
  }
  if (!/^[a-f0-9]{16,64}$/i.test(packageHash)) {
    throw Error(`${label} 的 bookSource 缺少有效的真实剧本包哈希 packageHash`)
  }
  if (bookSource.sourceType !== 'real-book') {
    throw Error(`${label} 的 bookSource.sourceType 缺失或非法（${bookSource.sourceType || '缺失'}，仅允许 real-book）`)
  }
  if (isSyntheticBookTitle(title)) {
    throw Error(`${label} 拦截到合成剧本标题「${title}」`)
  }
  const scan = scanForSyntheticContent(bookSource)
  if (!scan.ok) {
    throw Error(`${label} 的 bookSource 命中合成/占位黑名单：${scan.hits.map(h => h.detail).join('；')}`)
  }
}

/**
 * 校验平板宿主实时 /api/catalog 返回的剧本数据是否真实匹配 --books-root 实本，
 * 拦截 parityShowcase 合成数据（雨停之前 / 合成角色 1..6）或未开实本的宿主。
 */
export function validateTabletRealBookCatalog(catalogJson, realBook) {
  if (!catalogJson || typeof catalogJson !== 'object') {
    throw Error('平板宿主 /api/catalog 响应非法（禁止回退到合成 parityShowcase）')
  }
  const storyTitle = String(catalogJson.storyTitle || '').trim()
  if (!storyTitle) {
    throw Error('平板宿主尚未载入真实剧本（storyTitle 为空）：请先在 PC 宿主打开 --books-root 对应的真实剧本')
  }
  if (isSyntheticBookTitle(storyTitle)) {
    throw Error(`平板宿主返回了合成剧本「${storyTitle}」：禁止对合成数据写入 real-books 溯源水印`)
  }
  const expectedTitle = String(realBook?.bookTitle || '').trim()
  if (expectedTitle && storyTitle !== expectedTitle) {
    throw Error(`平板宿主当前剧本「${storyTitle}」与 --books-root 校验实本「${expectedTitle}」不一致`)
  }
  const scan = scanForSyntheticContent(catalogJson)
  if (!scan.ok) {
    throw Error(`平板宿主 /api/catalog 命中合成/占位黑名单：${scan.hits.map(h => h.detail).join('；')}`)
  }
  const roles = Array.isArray(catalogJson.roles) ? catalogJson.roles : []
  if (!roles.length) {
    throw Error(`平板宿主真实剧本「${storyTitle}」缺少角色列表（roles 为空）`)
  }
  return { storyTitle, roleCount: roles.length }
}
