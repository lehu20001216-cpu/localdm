// PR 界面前后对比截图共享库：路径→页面对照表、核心页回退、拼图水印、缓存校验与并排 HTML 生成。
//
// 复用现有脚本：
// - scripts/provenance.mjs（PNG tEXt 溯源水印、HTML meta 标签、真实剧本校验）
// - scripts/real-book-guard.mjs（黑名单与占位回退扫描）
// - scripts/verify-design-oracle.mjs（stitchPairPng 拼图函数）

import crypto from 'node:crypto'
import fs from 'node:fs'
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

export const DEFAULT_PC_VIEWPORTS = Object.freeze(['1920x1032', '1536x816'])
export const DEFAULT_TABLET_VIEWPORT = '1180x820'
export const CORE_PC_PAGES = Object.freeze(['pc/library', 'pc/host'])
export const CORE_RN_PAGES = Object.freeze(['rn/talk', 'rn/board'])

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

export function stitchAndStampPair({ leftPath, rightPath, outPath, provenance }) {
  const leftBuf = fs.readFileSync(leftPath)
  const rightBuf = fs.readFileSync(rightPath)
  const rawPair = stitchPairPng(leftBuf, rightBuf)
  const stamped = stampPngProvenance(rawPair, provenance)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, stamped)
  const samePixels = sha256Buffer(leftBuf) === sha256Buffer(rightBuf)
  return {
    outPath,
    samePixels,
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

export function buildSideBySideHtml({ pr = '', baseSha, headSha, bookSource, pairs, provenance, generatedAt = new Date().toISOString() }) {
  const title = pr ? `PR #${pr} 前后对比 (${baseSha.slice(0, 8)} vs ${headSha.slice(0, 8)})` : `前后对比 (${baseSha.slice(0, 8)} vs ${headSha.slice(0, 8)})`
  const cards = pairs.map(item => {
    const badge = item.samePixels
      ? '<span class="badge same">像素完全一致</span>'
      : '<span class="badge diff">检测到画面变化</span>'
    const label = `${item.pageId} · ${item.viewportTag}`
    return `<section class="card">
      <header>
        <h2>${escapeHtml(label)}</h2>
        ${badge}
      </header>
      <div class="cols"><span>左：改前 (${escapeHtml(baseSha.slice(0, 8))})</span><span>右：改后 (${escapeHtml(headSha.slice(0, 8))})</span></div>
      <img src="${escapeHtml(item.pairFile)}" alt="${escapeHtml(label)} 前后并排图" loading="lazy">
      <p class="hashes">base sha256: <code>${escapeHtml(item.leftHash.slice(0, 12))}</code> · head sha256: <code>${escapeHtml(item.rightHash.slice(0, 12))}</code></p>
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
    .badge{padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
    .badge.same{background:#183a28;color:#7ee2a8}
    .badge.diff{background:#463110;color:#f7c96e}
    .card{margin-bottom:24px;border:1px solid #2b2d31;border-radius:10px;padding:16px;background:#16181c}
    .card header{display:flex;gap:10px;align-items:center;margin-bottom:8px}
    .card h2{margin:0;font-size:16px}
    .cols{display:grid;grid-template-columns:1fr 1fr;gap:8px;color:#a8acb3;font-size:12px;margin-bottom:6px}
    .card img{width:100%;height:auto;border-radius:6px;border:1px solid #2b2d31;display:block}
    .hashes{color:#7d828a;font-size:12px;margin:8px 0 0}
  </style>
</head>
<body>
  <div class="bar">
    <strong>${escapeHtml(title)}</strong>
    <span>Base：<code>${escapeHtml(baseSha.slice(0, 12))}</code></span>
    <span>Head：<code>${escapeHtml(headSha.slice(0, 12))}</code></span>
    <span>实本：<code>${escapeHtml(bookSource.title)}</code> (<code>${escapeHtml(bookSource.packageHash.slice(0, 10))}</code>)</span>
    <span>生成时间：<code>${escapeHtml(generatedAt)}</code></span>
  </div>
  ${cards}
</body>
</html>
`
}

export function buildBaseProvenance({ gitHead, branch = 'detached', bookSource, tool, viewportTag, pageId }) {
  return {
    gitHead: String(gitHead).toLowerCase(),
    shortHead: String(gitHead).slice(0, 8).toLowerCase(),
    branch,
    dirty: false,
    dirtyCount: 0,
    capturedAt: new Date().toISOString(),
    mode: 'real-books',
    tool,
    bookSource,
    viewportTag,
    pageId,
    runId: 'prshot-' + crypto.randomBytes(3).toString('hex'),
  }
}
