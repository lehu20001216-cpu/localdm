// PR 界面前后对比截图共享库：路径→页面对照表、核心页回退、拼图水印、缓存校验与并排 HTML 生成。
//
// 复用现有脚本：
// - scripts/provenance.mjs（PNG tEXt 溯源水印、HTML meta 标签、真实剧本校验）
// - scripts/real-book-guard.mjs（黑名单与占位回退扫描）
// - scripts/verify-design-oracle.mjs（stitchPairPng 拼图函数）

import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import {
  PNG_PROVENANCE_KEY,
  readPngDimensions,
  readPngProvenance,
  renderProvenanceMetaTag,
  sha256Buffer,
  stampPngProvenance,
} from './provenance.mjs'
import {
  assertRealBookMetadata,
  scanForSyntheticContent,
} from './real-book-guard.mjs'
import { stitchPairPng } from './verify-design-oracle.mjs'

const pcRequire = createRequire(new URL('../apps/pc-ui/package.json', import.meta.url))
const { PNG } = pcRequire('pngjs')

export const DEFAULT_PC_VIEWPORTS = Object.freeze(['1920x1032', '1536x816'])
export const DEFAULT_TABLET_VIEWPORT = '1180x820'
export const CORE_PC_PAGES = Object.freeze(['pc/library', 'pc/host'])
export const CORE_RN_PAGES = Object.freeze(['rn/talk', 'rn/board'])
export const RN_DEMO_IN_GAME_PAGES = Object.freeze(['rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper', 'rn/board', 'rn/timeline'])
export const DEMO_BOOK_SOURCE = Object.freeze({ title: '演示数据', packageHash: 'demo', sourceType: 'demo' })

export function isRnDemoPage(pageId) {
  return RN_DEMO_IN_GAME_PAGES.includes(pageId)
}

// 依据最近 10 个界面 PR（#149/#148/#141/#138/#137/#134/#133/#132/#131/#122）的实际改动路径整理的对照表。
export const PR_PAGE_FILE_RULES = Object.freeze([
  // PC 端页面
  { pattern: /^apps\/pc-ui\/src\/components\/PrivateClueCards\./, pages: ['pc/send'] },
  { pattern: /^apps\/pc-ui\/src\/components\/HostDial\./, pages: ['pc/host'] },
  { pattern: /^apps\/pc-ui\/src\/styles\/live-house\.css$/, pages: ['pc/host'] },
  { pattern: /^apps\/pc-ui\/src\/styles\/p5\.css$/, pages: ['pc/settings', 'pc/library'] },
  { pattern: /^apps\/pc-ui\/src\/styles\.css$/, pages: ['pc/library', 'pc/host'] },
  { pattern: /^apps\/pc-ui\/src\/generated\/v2-pc\.css$/, pages: ['pc/library', 'pc/detail', 'pc/host'] },
  { pattern: /^apps\/pc-ui\/src\/(ProductionLibraryScreen|LibraryCoverPicker|shelf-layout)\./, pages: ['pc/library', 'pc/detail'] },
  { pattern: /^apps\/pc-ui\/src\/ProductionWizardP2\./, pages: ['pc/wizard'] },
  { pattern: /^apps\/pc-ui\/src\/SeatArc\./, pages: ['pc/prep'] },
  { pattern: /^apps\/pc-ui\/src\/(ProductionShell|HostBackdrop|HostModelMark|AudioProgressPill|phase-groups)\./, pages: ['pc/host', 'pc/library'] },
  { pattern: /^apps\/pc-ui\/src\/P5Settings\./, pages: ['pc/settings', 'pc/voice'] },
  { pattern: /^apps\/pc-ui\/e2e\/library-bookshelf\.spec\.ts$/, pages: ['pc/library'] },
  { pattern: /^apps\/pc-ui\/e2e\/detail-signed-drafts\.spec\.ts$/, pages: ['pc/detail'] },
  { pattern: /^apps\/pc-ui\/e2e\/host-chat-viewport\.spec\.ts$/, pages: ['pc/host'] },

  // 平板端（RN）页面
  { pattern: /^apps\/tablet-rn\/src\/(screens\/ConnectScreen|v2-pages\/ConnectView)\./, pages: ['rn/connect'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/LobbyScreen|v2-pages\/LobbyView|v2-pages\/StoryPickerModal)\./, pages: ['rn/lobby'] },
  { pattern: /^apps\/tablet-rn\/src\/features\/minigames\/lobby\/MiniGameLobby\./, pages: ['rn/lobby'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/RolePickScreen|v2-pages\/RoleSeatModal)\./, pages: ['rn/pick'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/WaitingScreen|v2-pages\/WaitingView|v2-pages\/AdminTakeoverModal)\./, pages: ['rn/wait'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/DownloadScreen|v2-pages\/DownloadView)\./, pages: ['rn/download'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/ReaderScreen|screens\/BookView|screens\/ReaderPort|v2-pages\/ReaderView|v2-pages\/PenToolbar|v2-pages\/ReadingSettingsModal|components\/PensBar|components\/StylusInkOverlay|components\/ReaderCaptureOverlay|components\/PersonalBoardCanvas|components\/PersonalBoardPanel)\./, pages: ['rn/book'] },
  { pattern: /^apps\/tablet-rn\/src\/data\/(readerNotes|readerCapture|personalBoardStore)\./, pages: ['rn/book'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/CardsScreen|screens\/CardStage|screens\/CardScene|screens\/utils\/useClueZoomCardActions|v2-pages\/ClueFanGallery|v2\/ClueZoom|v2\/CluesView|components\/CardActionBar|components\/CardRelatedRecordsSheet|components\/FullscreenCardViewer)\./, pages: ['rn/cards'] },
  { pattern: /^apps\/tablet-rn\/src\/data\/clueBookmarks\./, pages: ['rn/cards'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/TalkScreen|screens\/ChatPort|v2-pages\/TalkView|v2-pages\/ChatCore|v2-pages\/SecretSubmissionOverlay|components\/ChatMessageBlocks|components\/SecretSubmissionCard|components\/ChatFanGalleryOverlay|components\/ChatFollow|components\/MessageBodyMenu)\./, pages: ['rn/talk'] },
  { pattern: /^apps\/tablet-rn\/src\/data\/(useVoiceRecorderController|useAndroidPcmRecorder)/, pages: ['rn/talk'] },
  { pattern: /^apps\/tablet-rn\/modules\/localdm-apple-speech\//, pages: ['rn/talk'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/WhisperScreen|v2-pages\/WhisperView)\./, pages: ['rn/whisper'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/BoardScreen|components\/SharedBoardCanvas|components\/NativePencilCanvas)\./, pages: ['rn/board'] },
  { pattern: /^apps\/tablet-rn\/src\/data\/(sharedBoardStore|sharedBoardQueue)\./, pages: ['rn/board'] },
  { pattern: /^apps\/tablet-rn\/modules\/localdm-pencil-kit\//, pages: ['rn/board'] },
  { pattern: /^apps\/tablet-rn\/src\/screens\/TimelineScreen\./, pages: ['rn/timeline'] },
  { pattern: /^apps\/tablet-rn\/src\/data\/personalTimelineStore\./, pages: ['rn/timeline'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/Shell|screens\/PhasePort|v2-pages\/PhaseDrawer|v2-pages\/DevicesModal|v2\/Frame|v2\/kit)\./, pages: ['rn/talk', 'rn/board'] },
  { pattern: /^apps\/tablet-rn\/src\/features\/minigames\/host\/MiniGameHost\./, pages: ['rn/talk'] },
  { pattern: /^apps\/tablet-rn\/src\/features\/minigames\/shared\/palette\./, pages: ['rn/lobby', 'rn/board'] },

  // 关联后端接口文件（仅在明确对应某个平板页时映射）
  { pattern: /^src\/LocalDm\.Tablet\/TabletWebHost\.AudioEndpoint\.cs$/, pages: ['rn/talk'] },
  { pattern: /^src\/LocalDm\.Tablet\/(TabletSharedBoardService|TabletWebHost\.SharedBoardEndpoints)\.cs$/, pages: ['rn/board'] },
])

export const ALL_SUPPORTED_PAGES = Object.freeze([
  'pc/library', 'pc/all', 'pc/detail', 'pc/wizard', 'pc/prep', 'pc/host', 'pc/send', 'pc/truth', 'pc/settings', 'pc/voice',
  'rn/connect', 'rn/lobby', 'rn/pick', 'rn/wait', 'rn/download', 'rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper', 'rn/board', 'rn/timeline',
])

const NON_UI_FILE_PATTERNS = Object.freeze([
  /^docs\//,
  /^\.github\//,
  /^tests\//,
  /(?:^|\/)__tests__\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /\.md$/i,
  /^scripts\/invariants\//,
  /^verification\//,
])

function isNonUiFile(filePath) {
  return NON_UI_FILE_PATTERNS.some(re => re.test(filePath))
}

export function normalizeViewport(raw) {
  const m = String(raw || '').trim().match(/^(\d{3,5})x(\d{3,5})$/i)
  if (!m) throw Error(`无效视口尺寸：${raw}（格式应为 宽x高，如 1920x1032）`)
  const width = Number(m[1])
  const height = Number(m[2])
  if (width < 320 || height < 240) throw Error(`视口尺寸过小：${raw}`)
  return { width, height, tag: `${width}x${height}` }
}

export function resolvePagesFromFiles(files, options = {}) {
  const explicitPages = (options.explicitPages || []).map(s => s.trim()).filter(Boolean)
  if (explicitPages.length) {
    const unknown = explicitPages.filter(p => !ALL_SUPPORTED_PAGES.includes(p))
    if (unknown.length) throw Error(`未知页面标识：${unknown.join(', ')}`)
    const unique = [...new Set(explicitPages)]
    return {
      pcPages: unique.filter(p => p.startsWith('pc/')),
      rnPages: unique.filter(p => p.startsWith('rn/')),
      pages: unique,
      mapped: unique,
      unmappedUiFiles: [],
      ignoredFiles: [],
      fallbackUsed: false,
    }
  }

  const normalized = [...new Set((files || []).map(f => String(f || '').replaceAll('\\', '/').trim()).filter(Boolean))]
  const mappedSet = new Set()
  const unmappedUiFiles = []
  const ignoredFiles = []

  for (const file of normalized) {
    if (isNonUiFile(file)) {
      ignoredFiles.push(file)
      continue
    }
    const matched = PR_PAGE_FILE_RULES.filter(r => r.pattern.test(file))
    if (matched.length) {
      for (const rule of matched) {
        for (const p of rule.pages) mappedSet.add(p)
      }
    } else if (/^(apps\/pc-ui\/|apps\/tablet-rn\/)/.test(file)) {
      unmappedUiFiles.push(file)
    } else {
      ignoredFiles.push(file)
    }
  }

  let fallbackUsed = false
  if (unmappedUiFiles.length) {
    const hasUnmappedPc = unmappedUiFiles.some(f => f.startsWith('apps/pc-ui/'))
    const hasUnmappedRn = unmappedUiFiles.some(f => f.startsWith('apps/tablet-rn/'))
    if (hasUnmappedPc && !([...mappedSet].some(p => p.startsWith('pc/')))) {
      CORE_PC_PAGES.forEach(p => mappedSet.add(p))
      fallbackUsed = true
    }
    if (hasUnmappedRn && !([...mappedSet].some(p => p.startsWith('rn/')))) {
      CORE_RN_PAGES.forEach(p => mappedSet.add(p))
      fallbackUsed = true
    }
  }

  if (!mappedSet.size) {
    CORE_PC_PAGES.forEach(p => mappedSet.add(p))
    CORE_RN_PAGES.forEach(p => mappedSet.add(p))
    fallbackUsed = true
  }

  const pages = [...mappedSet]
  return {
    pcPages: pages.filter(p => p.startsWith('pc/')),
    rnPages: pages.filter(p => p.startsWith('rn/')),
    pages,
    mapped: pages,
    unmappedUiFiles,
    ignoredFiles,
    fallbackUsed,
  }
}

export function shotFilename(pageId, viewportTag) {
  const safePage = pageId.replaceAll('/', '-')
  return `${safePage}-${viewportTag}.png`
}

export function pairFilename(pageId, viewportTag, baseSha, headSha) {
  const safePage = pageId.replaceAll('/', '-')
  const b = String(baseSha || '').slice(0, 8).toLowerCase()
  const h = String(headSha || '').slice(0, 8).toLowerCase()
  return `${safePage}-${viewportTag}-${b}-vs-${h}.png`
}

export function verifyShotFile(filePath, expectedSha) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, reason: `缺少截图文件：${filePath}` }
  }
  const buf = fs.readFileSync(filePath)
  const dims = readPngDimensions(buf)
  if (!dims || dims.width < 320 || dims.height < 240) {
    return { ok: false, reason: `截图尺寸无效或过小：${filePath}` }
  }
  const prov = readPngProvenance(buf)
  if (!prov || typeof prov.gitHead !== 'string') {
    return { ok: false, reason: `截图缺少 ${PNG_PROVENANCE_KEY} 溯源水印：${filePath}` }
  }
  if (expectedSha && !prov.gitHead.toLowerCase().startsWith(String(expectedSha).toLowerCase().slice(0, 8))) {
    return { ok: false, reason: `截图提交号 (${prov.gitHead.slice(0, 8)}) 与期望 (${String(expectedSha).slice(0, 8)}) 不匹配：${filePath}` }
  }
  const isDemo = prov.mode === 'demo' || prov.bookSource?.sourceType === 'demo'
  if (isDemo) {
    return { ok: true, dims, sha256: sha256Buffer(buf), provenance: prov }
  }
  if (prov.mode !== 'real-books') {
    return { ok: false, reason: `截图不是 real-books 模式：${filePath}` }
  }
  try {
    assertRealBookMetadata(prov.bookSource, path.basename(filePath))
  } catch (e) {
    return { ok: false, reason: e.message }
  }
  const scan = scanForSyntheticContent(prov)
  if (!scan.ok) {
    return { ok: false, reason: `截图水印命中合成黑名单：${scan.hits.map(h => h.detail).join('；')}` }
  }
  return { ok: true, dims, sha256: sha256Buffer(buf), provenance: prov }
}

export function isCacheComplete(cacheDir, expectedSha, specs) {
  if (!fs.existsSync(cacheDir) || !fs.statSync(cacheDir).isDirectory()) return false
  for (const spec of specs) {
    const file = path.join(cacheDir, shotFilename(spec.pageId, spec.viewportTag))
    const check = verifyShotFile(file, expectedSha)
    if (!check.ok) return false
  }
  return true
}

export function computeDiffAndTriplePng(leftBuf, rightBuf, threshold = 0) {
  const left = PNG.sync.read(leftBuf)
  const right = PNG.sync.read(rightBuf)
  const panelW = Math.max(left.width, right.width)
  const panelH = Math.max(left.height, right.height)
  const diffPanel = new PNG({ width: panelW, height: panelH })

  let changedPixels = 0
  let minX = panelW
  let minY = panelH
  let maxX = -1
  let maxY = -1
  const totalPixels = panelW * panelH

  for (let y = 0; y < panelH; y++) {
    for (let x = 0; x < panelW; x++) {
      const dstIdx = (y * panelW + x) * 4
      const inL = x < left.width && y < left.height
      const inR = x < right.width && y < right.height
      const lIdx = (y * left.width + x) * 4
      const rIdx = (y * right.width + x) * 4
      const lr = inL ? left.data[lIdx] : 0
      const lg = inL ? left.data[lIdx + 1] : 0
      const lb = inL ? left.data[lIdx + 2] : 0
      const la = inL ? left.data[lIdx + 3] : 0
      const rr = inR ? right.data[rIdx] : 0
      const rg = inR ? right.data[rIdx + 1] : 0
      const rb = inR ? right.data[rIdx + 2] : 0
      const ra = inR ? right.data[rIdx + 3] : 0
      const delta = Math.max(Math.abs(lr - rr), Math.abs(lg - rg), Math.abs(lb - rb), Math.abs(la - ra))
      if (delta > threshold) {
        changedPixels++
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
        // 高亮品红色标注变化像素
        diffPanel.data[dstIdx] = 255
        diffPanel.data[dstIdx + 1] = 0
        diffPanel.data[dstIdx + 2] = 204
        diffPanel.data[dstIdx + 3] = 255
      } else {
        // 未变化像素压暗至 25% 灰度
        const gray = Math.round((rr * 0.299 + rg * 0.587 + rb * 0.114) * 0.25)
        diffPanel.data[dstIdx] = gray
        diffPanel.data[dstIdx + 1] = gray
        diffPanel.data[dstIdx + 2] = gray
        diffPanel.data[dstIdx + 3] = 255
      }
    }
  }

  let diffBox = null
  if (changedPixels > 0) {
    diffBox = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    // 在差异栏上画 2px 亮青色外接矩形框
    const bx0 = Math.max(0, minX)
    const by0 = Math.max(0, minY)
    const bx1 = Math.min(panelW - 1, maxX)
    const by1 = Math.min(panelH - 1, maxY)
    const drawPixel = (px, py) => {
      const idx = (py * panelW + px) * 4
      diffPanel.data[idx] = 0
      diffPanel.data[idx + 1] = 240
      diffPanel.data[idx + 2] = 255
      diffPanel.data[idx + 3] = 255
    }
    for (let x = bx0; x <= bx1; x++) {
      for (let t = 0; t < 2; t++) {
        if (by0 + t < panelH) drawPixel(x, by0 + t)
        if (by1 - t >= 0) drawPixel(x, by1 - t)
      }
    }
    for (let y = by0; y <= by1; y++) {
      for (let t = 0; t < 2; t++) {
        if (bx0 + t < panelW) drawPixel(bx0 + t, y)
        if (bx1 - t >= 0) drawPixel(bx1 - t, y)
      }
    }
  }

  const pairBuf = stitchPairPng(leftBuf, rightBuf)
  const tripleBuf = stitchPairPng(pairBuf, PNG.sync.write(diffPanel))
  const changedRatioPct = totalPixels > 0 ? +((changedPixels / totalPixels) * 100).toFixed(4) : 0
  return {
    tripleBuf,
    changedPixels,
    totalPixels,
    changedRatioPct,
    diffBox,
  }
}

export function stitchAndStampPair({ leftPath, rightPath, outPath, provenance }) {
  const leftBuf = fs.readFileSync(leftPath)
  const rightBuf = fs.readFileSync(rightPath)
  const diff = computeDiffAndTriplePng(leftBuf, rightBuf)
  const stamped = stampPngProvenance(diff.tripleBuf, provenance)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, stamped)
  const samePixels = diff.changedPixels === 0
  return {
    outPath,
    samePixels,
    changedPixels: diff.changedPixels,
    totalPixels: diff.totalPixels,
    changedRatioPct: diff.changedRatioPct,
    diffBox: diff.diffBox,
    leftHash: sha256Buffer(leftBuf),
    rightHash: sha256Buffer(rightBuf),
    pairHash: sha256Buffer(stamped),
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function buildSideBySideHtml({ pr = '', baseSha, headSha, bookSource, sourceType = '', pairs, provenance, generatedAt = new Date().toISOString() }) {
  const effectiveSourceType = sourceType || (bookSource?.sourceType === 'demo' ? 'demo' : 'real-book')
  const title = pr ? `PR #${pr} 前后对比 (${baseSha.slice(0, 8)} vs ${headSha.slice(0, 8)})` : `前后对比 (${baseSha.slice(0, 8)} vs ${headSha.slice(0, 8)})`
  const sourceBanner = effectiveSourceType === 'demo'
    ? '<span>数据源：<code class="demo-code">演示数据</code></span>'
    : effectiveSourceType === 'mixed'
      ? `<span>数据源：<code>${escapeHtml(bookSource?.title || '实本')}</code> (<code>${escapeHtml(String(bookSource?.packageHash || '').slice(0, 10))}</code>) + <code class="demo-code">演示数据</code></span>`
      : `<span>实本：<code>${escapeHtml(bookSource?.title || '')}</code> (<code>${escapeHtml(String(bookSource?.packageHash || '').slice(0, 10))}</code>)</span>`
  const cards = pairs.map(item => {
    const ratio = item.changedRatioPct ?? 0
    const badge = item.samePixels
      ? '<span class="badge same">像素完全一致 (0%)</span>'
      : `<span class="badge diff">检测到画面变化 (${escapeHtml(ratio)}%)</span>`
    const itemSource = item.sourceType || effectiveSourceType
    const sourceBadge = itemSource === 'demo'
      ? '<span class="badge demo">演示数据</span>'
      : '<span class="badge real">实本</span>'
    const bboxText = item.diffBox
      ? `(${item.diffBox.x}, ${item.diffBox.y}) ${item.diffBox.width}×${item.diffBox.height}`
      : '无'
    const label = `${item.pageId} · ${item.viewportTag}`
    return `<section class="card">
      <header>
        <h2>${escapeHtml(label)}</h2>
        ${sourceBadge}
        ${badge}
      </header>
      <div class="cols"><span>左：改前 (${escapeHtml(baseSha.slice(0, 8))})</span><span>中：改后 (${escapeHtml(headSha.slice(0, 8))})</span><span>右：差异图（品红=变化，青框=外接矩形）</span></div>
      <img src="${escapeHtml(item.pairFile)}" alt="${escapeHtml(label)} 前后三栏对照图" loading="lazy">
      <p class="hashes">变化像素：<code>${escapeHtml(item.changedPixels ?? 0)} / ${escapeHtml(item.totalPixels ?? 0)} (${escapeHtml(ratio)}%)</code> · 外接矩形：<code>${escapeHtml(bboxText)}</code> · base: <code>${escapeHtml(item.leftHash.slice(0, 12))}</code> · head: <code>${escapeHtml(item.rightHash.slice(0, 12))}</code></p>
    </section>`
  }).join('\n')

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${renderProvenanceMetaTag(provenance)}
  <title>${escapeHtml(title)}</title>
  <style>
    body{margin:0;padding:24px;background:#111214;color:#ecebe7;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .bar{padding:14px 18px;border:1px solid #2b2d31;border-radius:10px;background:#191b1f;margin-bottom:20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center}
    .bar code{background:#252830;padding:2px 6px;border-radius:4px;color:#f5c26b}
    .bar code.demo-code{background:#22304c;color:#9cc4ff}
    .badge{padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
    .badge.same{background:#183a28;color:#7ee2a8}
    .badge.diff{background:#463110;color:#f7c96e}
    .badge.demo{background:#22304c;color:#9cc4ff}
    .badge.real{background:#1d352a;color:#8ee0b5}
    .card{margin-bottom:24px;border:1px solid #2b2d31;border-radius:10px;padding:16px;background:#16181c}
    .card header{display:flex;gap:10px;align-items:center;margin-bottom:8px}
    .card h2{margin:0;font-size:16px}
    .cols{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;color:#a8acb3;font-size:12px;margin-bottom:6px}
    .card img{width:100%;height:auto;border-radius:6px;border:1px solid #2b2d31;display:block}
    .hashes{color:#7d828a;font-size:12px;margin:8px 0 0}
  </style>
</head>
<body>
  <div class="bar">
    <strong>${escapeHtml(title)}</strong>
    <span>Base：<code>${escapeHtml(baseSha.slice(0, 12))}</code></span>
    <span>Head：<code>${escapeHtml(headSha.slice(0, 12))}</code></span>
    ${sourceBanner}
    <span>生成时间：<code>${escapeHtml(generatedAt)}</code></span>
  </div>
  ${cards}
</body>
</html>
`
}

export function buildBaseProvenance({ gitHead, branch = 'detached', bookSource, tool, viewportTag, pageId, mode = '' }) {
  const resolvedMode = mode || (bookSource?.sourceType === 'demo' ? 'demo' : 'real-books')
  return {
    gitHead: String(gitHead).toLowerCase(),
    shortHead: String(gitHead).slice(0, 8).toLowerCase(),
    branch,
    dirty: false,
    dirtyCount: 0,
    capturedAt: new Date().toISOString(),
    mode: resolvedMode,
    tool,
    bookSource,
    viewportTag,
    pageId,
    runId: 'prshot-' + crypto.randomBytes(3).toString('hex'),
  }
}
