#!/usr/bin/env node
// 单一真相指针（SSOT）与验收产物溯源绑定（Artifact Provenance）共享模块。
//
// CLI 用法：
//   node scripts/provenance.mjs --check [--platform pc|rn] [--allow-dirty] [--skip-commit] [--require-ssot]
//   node scripts/provenance.mjs --set [--scope pc,rn] [--pages pc/library,pc/detail] [--allow-dirty]
//   node scripts/provenance.mjs --stamp-png <file.png> [--tool <name>] [--ui-hash <hash>]
//   node scripts/provenance.mjs --verify-artifacts <dir-or-file> [--expected-head <sha>] [--allow-dirty]

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  assertRealBookMetadata,
  scanForSyntheticContent,
  validateVersionedFilename,
} from './real-book-guard.mjs'

export { validateVersionedFilename }

export function buildVersionedEvidenceFilename(baseName, { gitHead = '', shortHead = '', runId = '' } = {}) {
  const sha = String(shortHead || gitHead || '').trim().toLowerCase()
  if (!/^[a-f0-9]{7,40}$/.test(sha)) {
    throw Error(`生成缓存穿透文件名需要有效 commit SHA：${shortHead || gitHead}`)
  }
  const tag = sha.slice(0, 8)
  let cleanRun = String(runId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
  // 若 runId 本身是 7 位以上十六进制串，加前缀 r 避免被 validateVersionedFilename 误判为过期提交 SHA
  if (cleanRun && /^[a-f0-9]{7,}$/i.test(cleanRun)) {
    cleanRun = `r${cleanRun}`.slice(0, 12)
  }
  const ext = path.extname(baseName)
  const stem = ext ? baseName.slice(0, -ext.length) : baseName
  const suffix = cleanRun ? `${tag}-${cleanRun}` : tag
  return `${stem}-${suffix}${ext}`
}

export const CANDIDATE_REL_PATH = 'scripts/active-candidate.json'
export const PNG_PROVENANCE_KEY = 'LocalDmProvenance'
export const HTML_PROVENANCE_META = 'localdm-provenance'
export const DEFAULT_RETIRED_PATTERNS = ['apps/pc-ui/src/styles/v2-stage.css']
export const MIN_EVIDENCE_PNG_WIDTH = 320
export const MIN_EVIDENCE_PNG_HEIGHT = 240

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

// ---------- CRC32（用于 PNG tEXt chunk 无损写入） ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function normalizeFsPath(p) {
  return path.resolve(p).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

// ---------- Git 状态采集 ----------

function git(repoRoot, ...args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
}

export function getGitProvenance(repoRoot) {
  const head = git(repoRoot, 'rev-parse', 'HEAD')
  const shortHead = git(repoRoot, 'rev-parse', '--short', 'HEAD')
  const branch = git(repoRoot, 'rev-parse', '--abbrev-ref', 'HEAD')
  const worktreeRoot = git(repoRoot, 'rev-parse', '--show-toplevel').replaceAll('\\', '/')
  const porcelain = execFileSync('git', ['status', '--porcelain=v1'], { cwd: repoRoot, encoding: 'utf8' })
  const dirtyLines = porcelain
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .filter(Boolean)
  return {
    gitHead: head,
    shortHead,
    branch,
    worktreeRoot,
    dirty: dirtyLines.length > 0,
    dirtyCount: dirtyLines.length,
    dirtySample: dirtyLines.slice(0, 10),
    capturedAt: new Date().toISOString(),
  }
}

// ---------- 单一真相指针（SSOT）校验 ----------

export function loadActiveCandidate(repoRoot) {
  const filePath = path.join(repoRoot, CANDIDATE_REL_PATH)
  if (!fs.existsSync(filePath)) {
    throw Error(`缺少单一真相指针文件 ${CANDIDATE_REL_PATH}，禁止验收或部署脚本自选工作树。`)
  }
  let data
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (e) {
    throw Error(`${CANDIDATE_REL_PATH} JSON 解析失败：${e.message}`)
  }
  validateCandidateSchema(data)
  return { filePath, data }
}

export function validateCandidateSchema(data) {
  if (!data || typeof data !== 'object') throw Error(`${CANDIDATE_REL_PATH} 必须为 JSON 对象`)
  if (data.schemaVersion !== 1) throw Error(`${CANDIDATE_REL_PATH} 的 schemaVersion 必须为 1`)
  if (typeof data.branch !== 'string' || !data.branch.trim() || data.branch === 'HEAD') {
    throw Error(`${CANDIDATE_REL_PATH} 的 branch 必须为非空分支名（不可为分离 HEAD）`)
  }
  if (typeof data.commitSha !== 'string' || !/^[a-f0-9]{40}$/i.test(data.commitSha)) {
    throw Error(`${CANDIDATE_REL_PATH} 的 commitSha 必须为 40 位完整 Git commit SHA`)
  }
  if (!Array.isArray(data.platformScope) || !data.platformScope.length || data.platformScope.some(p => !['pc', 'rn'].includes(p))) {
    throw Error(`${CANDIDATE_REL_PATH} 的 platformScope 必须为非空数组且仅包含 pc / rn`)
  }
  if (data.pages !== undefined && (!Array.isArray(data.pages) || data.pages.some(p => typeof p !== 'string'))) {
    throw Error(`${CANDIDATE_REL_PATH} 的 pages 必须为字符串数组`)
  }
  if (data.retiredPatterns !== undefined && (!Array.isArray(data.retiredPatterns) || data.retiredPatterns.some(p => typeof p !== 'string' || !p.trim()))) {
    throw Error(`${CANDIDATE_REL_PATH} 的 retiredPatterns 必须为非空字符串数组`)
  }
}

function isPointerOnlyCommit(repoRoot, baseSha, headSha) {
  try {
    const count = git(repoRoot, 'rev-list', '--count', `${baseSha}..${headSha}`)
    if (count !== '1') return false
    const changed = git(repoRoot, 'diff-tree', '--no-commit-id', '--name-only', '-r', headSha)
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean)
    return changed.length === 1 && changed[0] === CANDIDATE_REL_PATH
  } catch {
    return false
  }
}

export function assertActiveCandidate(repoRoot, options = {}) {
  const {
    platform = '',
    allowDirty = undefined,
    requireExactCommit = true,
    requireSsot = false,
  } = options

  const filePath = path.join(repoRoot, CANDIDATE_REL_PATH)
  const current = getGitProvenance(repoRoot)
  if (!fs.existsSync(filePath) && !requireSsot) {
    return { candidate: null, current, skipped: true }
  }

  const { data: candidate } = loadActiveCandidate(repoRoot)

  if (current.branch !== candidate.branch) {
    throw Error(
      `当前工作树分支 (${current.branch}) 与单一真相指针 ${CANDIDATE_REL_PATH} 指定的唯一待验收分支 (${candidate.branch}) 不一致，拒绝执行。`,
    )
  }

  if (candidate.worktreePath && normalizeFsPath(current.worktreeRoot) !== normalizeFsPath(candidate.worktreePath)) {
    throw Error(
      `当前工作树目录 (${current.worktreeRoot}) 与单一真相指针指定目录 (${candidate.worktreePath}) 不一致，禁止从散落工作树自选目录。`,
    )
  }

  if (
    requireExactCommit &&
    current.gitHead.toLowerCase() !== candidate.commitSha.toLowerCase() &&
    !isPointerOnlyCommit(repoRoot, candidate.commitSha, current.gitHead)
  ) {
    throw Error(
      `当前 HEAD (${current.gitHead.slice(0, 12)}) 与单一真相指针登记的目标 commit (${candidate.commitSha.slice(0, 12)}) 不一致。请确认检出正确提交，或运行 node scripts/provenance.mjs --set 更新指针。`,
    )
  }

  if (platform && !candidate.platformScope.includes(platform)) {
    throw Error(
      `目标平台 (${platform}) 不在单一真相指针允许范围 [${candidate.platformScope.join(', ')}] 内。`,
    )
  }

  const effectiveAllowDirty = allowDirty ?? Boolean(candidate.allowDirty)
  if (!effectiveAllowDirty && current.dirty) {
    throw Error(
      `当前工作区存在 ${current.dirtyCount} 项未提交改动（示例：${current.dirtySample.slice(0, 3).join('；')}），且策略不允许脏工作区验收/部署。请先提交或显式传 --allow-dirty。`,
    )
  }

  return { candidate, current, skipped: false }
}

export function setActiveCandidate(repoRoot, options = {}) {
  const current = getGitProvenance(repoRoot)
  if (current.branch === 'HEAD') {
    throw Error('当前处于分离 HEAD 状态，无法登记为单一真相指针，请先切到具名分支。')
  }
  const filePath = path.join(repoRoot, CANDIDATE_REL_PATH)
  const prior = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : {}
  const scope = options.platformScope?.length
    ? options.platformScope
    : (Array.isArray(prior.platformScope) && prior.platformScope.length ? prior.platformScope : ['pc', 'rn'])
  const pages = options.pages ?? (Array.isArray(prior.pages) ? prior.pages : [])
  const retiredPatterns = Array.isArray(prior.retiredPatterns) && prior.retiredPatterns.length
    ? prior.retiredPatterns
    : DEFAULT_RETIRED_PATTERNS

  const next = {
    schemaVersion: 1,
    branch: current.branch,
    commitSha: current.gitHead,
    platformScope: scope,
    pages,
    worktreePath: current.worktreeRoot,
    retiredPatterns,
    allowDirty: options.allowDirty ?? false,
    updatedAt: new Date().toISOString(),
  }
  validateCandidateSchema(next)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf8')
  return { filePath, data: next }
}

// ---------- PNG tEXt Chunk 无损溯源读写 ----------

function makePngChunk(type, dataBuf) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(dataBuf.length, 0)
  const crcInput = Buffer.concat([typeBuf, dataBuf])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf])
}

export function stampPngProvenance(pngBuf, provenance) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 24 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) {
    throw Error('目标内容不是有效的 PNG 文件')
  }
  const payload = Buffer.from(`${PNG_PROVENANCE_KEY}\0${JSON.stringify(provenance)}`, 'utf8')
  const textChunk = makePngChunk('tEXt', payload)

  const chunks = [PNG_SIG]
  let offset = 8
  let inserted = false
  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset)
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii')
    const total = 12 + length
    if (offset + total > pngBuf.length) throw Error('PNG chunk 截断损坏')
    const chunkBuf = pngBuf.subarray(offset, offset + total)

    // 替换已有同名溯源 chunk，避免重复堆叠
    if (type === 'tEXt') {
      const data = pngBuf.subarray(offset + 8, offset + 8 + length)
      const nul = data.indexOf(0)
      if (nul > 0 && data.subarray(0, nul).toString('latin1') === PNG_PROVENANCE_KEY) {
        offset += total
        continue
      }
    }

    if (type === 'IEND' && !inserted) {
      chunks.push(textChunk)
      inserted = true
    }
    chunks.push(chunkBuf)
    offset += total
  }
  if (!inserted) throw Error('PNG 缺少 IEND chunk')
  return Buffer.concat(chunks)
}

export function readPngDimensions(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 33 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) {
    return null
  }
  const length = pngBuf.readUInt32BE(8)
  const type = pngBuf.subarray(12, 16).toString('ascii')
  if (type !== 'IHDR' || length !== 13 || 8 + 12 + length > pngBuf.length) {
    return null
  }
  const width = pngBuf.readUInt32BE(16)
  const height = pngBuf.readUInt32BE(20)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }
  return { width, height }
}

export function readPngProvenance(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 24 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) {
    return null
  }
  let offset = 8
  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset)
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii')
    const total = 12 + length
    if (offset + total > pngBuf.length) break
    if (type === 'tEXt') {
      const data = pngBuf.subarray(offset + 8, offset + 8 + length)
      const nul = data.indexOf(0)
      if (nul > 0 && data.subarray(0, nul).toString('latin1') === PNG_PROVENANCE_KEY) {
        try {
          return JSON.parse(data.subarray(nul + 1).toString('utf8'))
        } catch {
          return null
        }
      }
    }
    offset += total
  }
  return null
}

// ---------- HTML 对照页溯源读写 ----------

function escapeHtmlAttr(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function unescapeHtmlAttr(str) {
  return String(str)
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

export function renderProvenanceMetaTag(provenance) {
  return `<meta name="${HTML_PROVENANCE_META}" content="${escapeHtmlAttr(JSON.stringify(provenance))}">`
}

export function readHtmlProvenance(htmlText) {
  const re = new RegExp(`<meta\\s+name=["']${HTML_PROVENANCE_META}["']\\s+content=["']([^"']+)["']\\s*/?>`, 'i')
  const match = htmlText.match(re)
  if (!match) return null
  try {
    return JSON.parse(unescapeHtmlAttr(match[1]))
  } catch {
    return null
  }
}

export function buildCompareReportHtml({ title, provenance, results, outDir }) {
  const dirtyBadge = provenance.dirty
    ? `<span class="badge warn">工作区未提交改动：${provenance.dirtyCount} 项</span>`
    : '<span class="badge ok">工作区干净 (clean)</span>'
  const cards = results.map(r => {
    const relImg = r.pairFile || `${r.pageId.replace('/', '-')}-pair.png`
    const imgExists = fs.existsSync(path.join(outDir, relImg))
    const statusCls = r.passed ? 'ok' : 'fail'
    const statusText = r.passed ? '通过' : '驳回'
    const residue = (r.unwaivedResidue || []).map(x => x.detail).join('；') || '0'
    const missing = (r.unwaivedMissing || []).map(x => x.detail).join('；') || '0'
    return `<section class="card">
      <header>
        <h2>${escapeHtmlAttr(r.pageId)}</h2>
        <span class="badge ${statusCls}">${statusText}</span>
        <span class="meta">结构总分 ${r.visual?.score ?? '-'} · 布局相关 ${r.visual?.layoutCorr ?? '-'}</span>
      </header>
      <p class="notes">旧壳残留：${escapeHtmlAttr(residue)} ｜ 缺失地标：${escapeHtmlAttr(missing)}</p>
      ${imgExists ? `<img src="${escapeHtmlAttr(relImg)}" alt="${escapeHtmlAttr(r.pageId)} 并排对照" loading="lazy">` : '<p class="notes">（无并排截图）</p>'}
    </section>`
  }).join('\n')

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${renderProvenanceMetaTag(provenance)}
  <title>${escapeHtmlAttr(title)}</title>
  <style>
    body{margin:0;padding:24px;background:#111214;color:#ecebe7;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .bar{padding:14px 18px;border:1px solid #2b2d31;border-radius:10px;background:#191b1f;margin-bottom:20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center}
    .bar code{background:#252830;padding:2px 6px;border-radius:4px;color:#f5c26b}
    .badge{padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
    .badge.ok{background:#183a28;color:#7ee2a8}
    .badge.warn{background:#463110;color:#f7c96e}
    .badge.fail{background:#4a1b1d;color:#ff9494}
    .card{margin-bottom:24px;border:1px solid #2b2d31;border-radius:10px;padding:16px;background:#16181c}
    .card header{display:flex;gap:10px;align-items:center;margin-bottom:8px}
    .card h2{margin:0;font-size:16px}
    .meta,.notes{color:#a8acb3;margin:4px 0 12px}
    .card img{width:100%;height:auto;border-radius:6px;border:1px solid #2b2d31;display:block}
  </style>
</head>
<body>
  <div class="bar">
    <strong>验收对照页</strong>
    <span>分支：<code>${escapeHtmlAttr(provenance.branch)}</code></span>
    <span>HEAD：<code>${escapeHtmlAttr(provenance.gitHead)}</code></span>
    ${provenance.bookSource?.title ? `<span>实本来源：<code>${escapeHtmlAttr(provenance.bookSource.title)}</code> (${escapeHtmlAttr((provenance.bookSource.packageHash || '').slice(0, 10))})</span>` : ''}
    ${dirtyBadge}
    <span>生成时间：<code>${escapeHtmlAttr(provenance.capturedAt)}</code></span>
    ${provenance.uiHash ? `<span>UI 指纹：<code>${escapeHtmlAttr(provenance.uiHash.slice(0, 12))}</code></span>` : ''}
  </div>
  ${cards}
</body>
</html>
`
}

// ---------- 产物溯源强校验（验收展示前调用，不匹配直接拒收） ----------

export function verifyArtifactProvenance(repoRoot, targetPath, options = {}) {
  const abs = path.resolve(targetPath)
  if (!fs.existsSync(abs)) {
    throw Error(`验收产物不存在：${abs}`)
  }
  const current = getGitProvenance(repoRoot)
  const expectedHead = (options.expectedHead || current.gitHead).toLowerCase()
  const allowDirty = options.allowDirty ?? false
  const requireRealBook = options.requireRealBook ?? false
  const requireVersionedNames = options.requireVersionedNames ?? false
  const minWidth = options.minWidth ?? MIN_EVIDENCE_PNG_WIDTH
  const minHeight = options.minHeight ?? MIN_EVIDENCE_PNG_HEIGHT

  const errors = []
  let checkedCount = 0

  function checkRecord(label, prov) {
    if (!prov || typeof prov.gitHead !== 'string' || !/^[a-f0-9]{40}$/i.test(prov.gitHead)) {
      errors.push(`${label} 缺少有效的 git HEAD 溯源信息`)
      return
    }
    if (prov.gitHead.toLowerCase() !== expectedHead) {
      errors.push(`${label} 的生成提交 (${prov.gitHead.slice(0, 12)}) 与当前分支 HEAD (${expectedHead.slice(0, 12)}) 不一致，疑似旧图误导，已拒收`)
    }
    if (!allowDirty && prov.dirty === true) {
      errors.push(`${label} 生成时工作区为脏状态（${prov.dirtyCount ?? '?'} 项未提交改动），当前策略拒收脏图`)
    }
    if (prov.mode === 'synthetic' || prov.tool?.includes(':synthetic')) {
      errors.push(`${label} 来源为 synthetic 合成模式，验收门禁严禁放行合成截图`)
    }
    const provScan = scanForSyntheticContent(prov)
    if (!provScan.ok) {
      errors.push(`${label} 溯源元数据命中合成/占位黑名单：${provScan.hits.map(h => h.detail).join('；')}`)
    }
    if (requireRealBook) {
      if (prov.mode !== 'real-books') {
        errors.push(`${label} 缺少或非法采集模式（mode=${prov.mode || '缺失'}），实本硬门禁仅接受 real-books`)
      }
      if (typeof prov.tool !== 'string' || !prov.tool.trim()) {
        errors.push(`${label} 缺少有效的采集工具标识 tool`)
      }
      try {
        assertRealBookMetadata(prov.bookSource, label)
      } catch (e) {
        errors.push(e.message)
      }
    }
  }

  function inspectFile(filePath) {
    const ext = path.extname(filePath).toLowerCase()
    const rel = (path.relative(abs, filePath) || path.basename(filePath)).replaceAll('\\', '/')
    if (ext === '.png') {
      checkedCount++
      const pngBuf = fs.readFileSync(filePath)
      const dims = readPngDimensions(pngBuf)
      if (!dims) {
        errors.push(`PNG[${rel}] PNG IHDR 头部无效或尺寸异常（疑似损坏或退化占位图）`)
      } else if (requireRealBook && (dims.width < minWidth || dims.height < minHeight)) {
        errors.push(
          `PNG[${rel}] 截图尺寸过小（${dims.width}x${dims.height}），实本 UI 证据要求至少 ${minWidth}x${minHeight}，拒收极小/1x1/占位 PNG`,
        )
      }
      const prov = readPngProvenance(pngBuf)
      checkRecord(`PNG[${rel}]`, prov)
      if (requireVersionedNames) {
        const ver = validateVersionedFilename(path.basename(filePath), expectedHead)
        if (!ver.ok) errors.push(`PNG[${rel}] ${ver.reason}`)
      }
    } else if (ext === '.html' || ext === '.htm') {
      checkedCount++
      const htmlText = fs.readFileSync(filePath, 'utf8')
      const prov = readHtmlProvenance(htmlText)
      checkRecord(`HTML[${rel}]`, prov)
      const htmlScan = scanForSyntheticContent(htmlText)
      if (!htmlScan.ok) {
        errors.push(`HTML[${rel}] 正文命中合成/占位黑名单：${htmlScan.hits.map(h => h.detail).join('；')}`)
      }
    }
  }

  function walkAndInspect(dirPath) {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        walkAndInspect(full)
      } else if (entry.isFile()) {
        inspectFile(full)
      }
    }
  }

  const stat = fs.statSync(abs)
  if (stat.isFile()) {
    inspectFile(abs)
  } else {
    const provFile = path.join(abs, 'provenance.json')
    if (fs.existsSync(provFile)) {
      checkedCount++
      const manifest = JSON.parse(fs.readFileSync(provFile, 'utf8'))
      checkRecord('provenance.json', manifest)
      if (Array.isArray(manifest.artifacts)) {
        for (const item of manifest.artifacts) {
          if (!item || typeof item.file !== 'string' || !item.file.trim()) {
            errors.push('provenance.json 包含无效或空路径的产物登记项')
            continue
          }
          const itemPath = path.resolve(abs, item.file)
          const relToAbs = path.relative(abs, itemPath)
          if (!relToAbs || relToAbs.startsWith('..') || path.isAbsolute(relToAbs)) {
            errors.push(`provenance.json 登记的产物路径越界：${item.file}`)
            continue
          }
          if (!fs.existsSync(itemPath) || !fs.statSync(itemPath).isFile()) {
            errors.push(`provenance.json 登记的产物缺失：${item.file}`)
            continue
          }
          if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)) {
            errors.push(`provenance.json 登记的产物缺少有效 sha256 校验值：${item.file}`)
            continue
          }
          if (sha256Buffer(fs.readFileSync(itemPath)) !== item.sha256.toLowerCase()) {
            errors.push(`产物 ${item.file} 内容已被篡改（sha256 不匹配）`)
          }
        }
      }
    }
    const verdictFile = path.join(abs, 'verdict.json')
    if (fs.existsSync(verdictFile)) {
      checkedCount++
      const verdict = JSON.parse(fs.readFileSync(verdictFile, 'utf8'))
      if (requireRealBook && verdict.mode !== 'real-books') {
        errors.push(`verdict.json 缺少或非法采集模式（mode=${verdict.mode || '缺失'}），实本硬门禁仅接受 real-books`)
      }
      checkRecord('verdict.json', verdict.provenance)
    }
    walkAndInspect(abs)
  }

  if (checkedCount === 0) {
    throw Error(`目录 ${abs} 中未找到任何可校验的 PNG / HTML / provenance.json 产物`)
  }
  if (errors.length) {
    throw Error(`❌ 验收证据溯源校验失败（共 ${errors.length} 项）：\n  - ${errors.join('\n  - ')}`)
  }
  return { expectedHead, checkedCount, current }
}

export function writeProvenanceManifest(outDir, provenance, artifactRelPaths) {
  const artifacts = artifactRelPaths.map(rel => {
    const full = path.join(outDir, rel)
    return {
      file: rel.replaceAll('\\', '/'),
      sha256: sha256Buffer(fs.readFileSync(full)),
    }
  })
  const manifest = { ...provenance, artifacts }
  const manifestPath = path.join(outDir, 'provenance.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  return manifestPath
}

// ---------- CLI 入口 ----------

function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const repoRoot = path.resolve(here, '..')
  const argv = process.argv.slice(2)
  const hasFlag = name => argv.includes(`--${name}`)
  const argValue = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }

  if (hasFlag('set')) {
    const scopeRaw = argValue('scope', '')
    const pagesRaw = argValue('pages', '')
    const { filePath, data } = setActiveCandidate(repoRoot, {
      platformScope: scopeRaw ? scopeRaw.split(',').map(s => s.trim()).filter(Boolean) : undefined,
      pages: pagesRaw ? pagesRaw.split(',').map(s => s.trim()).filter(Boolean) : undefined,
      allowDirty: hasFlag('allow-dirty'),
    })
    console.log(`✅ 已更新单一真相指针 ${filePath}：branch=${data.branch} commit=${data.commitSha.slice(0, 12)} scope=[${data.platformScope.join(',')}]`)
    return
  }

  if (hasFlag('check')) {
    const res = assertActiveCandidate(repoRoot, {
      platform: argValue('platform', ''),
      allowDirty: hasFlag('allow-dirty') ? true : undefined,
      requireExactCommit: !hasFlag('skip-commit'),
      requireSsot: hasFlag('require-ssot'),
    })
    if (res.skipped) {
      console.log(`ℹ️ 未配置 ${CANDIDATE_REL_PATH}，已跳过本地单一真相指针校验：branch=${res.current.branch} commit=${res.current.shortHead} dirty=${res.current.dirty}`)
    } else {
      console.log(`✅ 单一真相指针校验通过：branch=${res.current.branch} commit=${res.current.shortHead} dirty=${res.current.dirty}`)
    }
    return
  }

  if (hasFlag('stamp-png')) {
    const rawTarget = argValue('stamp-png', '')
    if (!rawTarget || rawTarget.startsWith('--')) throw Error('请指定 --stamp-png <file.png>')
    const file = path.resolve(rawTarget)
    if (!fs.existsSync(file)) throw Error(`找不到待写入溯源的 PNG：${file}`)
    let mode = 'real-books'
    if (hasFlag('mode')) {
      const explicitMode = argValue('mode', '')
      if (!explicitMode || explicitMode.startsWith('--')) {
        throw Error('--mode 缺少有效参数值（仅允许 --mode real-books）')
      }
      mode = explicitMode
    }
    if (mode !== 'real-books') {
      throw Error(`--stamp-png 仅允许 --mode real-books（拒绝非实本模式：${mode}）`)
    }
    const bookTitle = argValue('book-title', '')
    const bookHash = argValue('book-hash', '')
    const bookSource = { title: bookTitle, packageHash: bookHash, sourceType: 'real-book' }
    assertRealBookMetadata(bookSource, 'stamp-png')
    const prov = {
      ...getGitProvenance(repoRoot),
      tool: argValue('tool', 'manual'),
      mode,
      bookSource,
      ...(argValue('ui-hash', '') ? { uiHash: argValue('ui-hash') } : {}),
    }
    const stamped = stampPngProvenance(fs.readFileSync(file), prov)
    fs.writeFileSync(file, stamped)
    console.log(`✅ 已写入 PNG 溯源：${file} (HEAD=${prov.shortHead}, dirty=${prov.dirty}, book=${bookTitle})`)
    return
  }

  if (hasFlag('verify-artifacts')) {
    const target = argValue('verify-artifacts', '')
    if (!target || target.startsWith('--')) throw Error('请指定 --verify-artifacts <目录或文件>')
    const res = verifyArtifactProvenance(repoRoot, target, {
      expectedHead: argValue('expected-head', ''),
      allowDirty: hasFlag('allow-dirty'),
      requireRealBook: true,
      requireVersionedNames: !hasFlag('allow-unversioned-names'),
    })
    console.log(`✅ 产物溯源校验通过：共核验 ${res.checkedCount} 项，均匹配 HEAD=${res.expectedHead.slice(0, 12)}`)
    return
  }

  console.log('用法：node scripts/provenance.mjs --check | --set | --stamp-png <png> | --verify-artifacts <dir-or-file>')
  process.exit(2)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runCli()
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}
