#!/usr/bin/env node
// 外部设计真值与多代理独立验收硬门禁（External Test Oracle & Legacy-Zero Gate）
//
// 用法：
//   1) 实跑电脑端实时真值比对（左：第三版设计稿 HTML｜右：当前构建或真实 WebView2 CDP）并出并排印样：
//      node scripts/verify-design-oracle.mjs --live [--out .dev-data/design-oracle/latest] [--cdp http://127.0.0.1:9222]
//   2) 对已有并排截图矩阵目录做跨目标感知与布局结构复核（替代原只查宽高的空心 checks.cjs）：
//      node scripts/verify-design-oracle.mjs --matrix-dir "<dir>" [--out .dev-data/design-oracle/matrix-audit]
//   3) 硬锁阶段门禁（检查当前分支/工作区是否越界修改了未获授权的页面）：
//      node scripts/verify-design-oracle.mjs --stage-gate --allow-pages pc/library,pc/settings [--since main]
//   4) 部署前核查当前 UI 代码指纹是否已通过机器门禁并登记用户看图签字：
//      node scripts/verify-design-oracle.mjs --check-signoff
//   5) 在机器门禁 0 未豁免失败且用户亲眼看过 proof-sheet 批准后，登记签字凭据：
//      node scripts/verify-design-oracle.mjs --record-human-signoff --platform pc --review "<盲审通过记录>" --quote "<用户批准原话>"
//
// 铁律：任何未在 scripts/design-waivers.json 中登记用户批准日期与原话的旧构件残留、新地标缺失或跨目标布局失配，一律返回非 0 退出码。

import { DESIGN_DIR, DESIGN_FILES, inspectParity, openDesign, showDesign } from './design-parity.mjs'
import { saveRun, requiredChecks, verifiedRuns, assertSignoff, digest } from './design-evidence.mjs'
import { connectHost, assertScene, captureBooks, endpoint } from './design-webview.mjs'
import {
  assertActiveCandidate,
  buildCompareReportHtml,
  buildVersionedEvidenceFilename,
  getGitProvenance,
  stampPngProvenance,
  verifyArtifactProvenance,
  writeProvenanceManifest,
} from './provenance.mjs'
import {
  FALLBACK_MARKER_BLACKLIST,
  SYNTHETIC_CHARACTER_BLACKLIST,
  SYNTHETIC_SCRIPT_BLACKLIST,
  validateRealBookPackage,
  validateTabletRealBookCatalog,
} from './real-book-guard.mjs'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const pcRequire = createRequire(path.join(repoRoot, 'apps/pc-ui/package.json'))
const PNG = (process.argv.includes('--stage-gate') || process.argv.includes('--verify-provenance')) ? null : pcRequire('pngjs').PNG

const argv = process.argv.slice(2)
const hasFlag = name => argv.includes(`--${name}`)
const argValue = (name, fallback = '') => {
  const idx = argv.indexOf(`--${name}`)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
}

// ---------- 1. UI 指纹、豁免账本与阶段门禁映射 ----------

export function computeUiHash(platform = 'pc') {
  const h = crypto.createHash('sha256')
  const ls = spawnSync(
    'git',
    ['ls-files', '-z', '-co', '--exclude-standard', '--', 'apps/pc-ui/src', 'apps/pc-ui/public', 'apps/pc-ui/index.html',
      'apps/pc-ui/e2e/visual-matrix-bridge.ts', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx',
      'src/LocalDm.App', 'src/LocalDm.Core', 'src/LocalDm.Tablet', 'src/LocalDm.Infrastructure',
      'scripts/design-*.mjs', 'scripts/design-waivers.json', 'scripts/verify-design-oracle.mjs', 'scripts/provenance.mjs', 'scripts/real-book-guard.mjs', 'pnpm-lock.yaml'],
    { cwd: repoRoot, encoding: 'utf8' },
  )
  if (ls.status !== 0 || !ls.stdout) throw Error('无法枚举验收源文件')
  const files = ls.stdout.split('\0')
    .filter(f => f && !f.includes('.test.') && !f.includes('__tests__/'))
    .sort()
  for (const rel of files) {
    const abs = path.join(repoRoot, rel)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      h.update(rel).update('\0').update(fs.readFileSync(abs))
    }
  }
  for (const rel of DESIGN_FILES) {
    const file = path.join(repoRoot, DESIGN_DIR, rel)
    h.update(rel).update(fs.existsSync(file) ? fs.readFileSync(file) : 'missing')
  }
  if (platform === 'pc') {
    const dist = path.join(repoRoot, 'apps/pc-ui/dist')
    if (!fs.existsSync(path.join(dist, 'index.html'))) throw Error('请先构建 PC 前端')
    for (const rel of fs.readdirSync(dist, { recursive: true }).sort()) {
      const file = path.join(dist, rel)
      if (fs.statSync(file).isFile()) h.update(rel.replaceAll('\\', '/')).update(fs.readFileSync(file))
    }
  }
  return h.digest('hex')
}

function loadApprovedWaivers() {
  const waiverPath = path.join(here, 'design-waivers.json')
  if (!fs.existsSync(waiverPath)) return []
  const parsed = JSON.parse(fs.readFileSync(waiverPath, 'utf8'))
  const list = Array.isArray(parsed.approvedWaivers) ? parsed.approvedWaivers : []
  return list.filter(
    w =>
      w &&
      typeof w.page === 'string' &&
      typeof w.ruleId === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(w.approvedByUserOn || '') &&
      typeof w.userQuote === 'string' &&
      w.userQuote.trim().length >= 4,
  )
}

// 页面文件归属映射（兼容 v2 电脑端与平板端文件结构）
const PAGE_FILE_RULES = [
  { pattern: /^apps\/pc-ui\/src\/components\/PrivateClueCards\./, pages: ['pc/send'] },
  { pattern: /^apps\/pc-ui\/src\/components\/HostDial\./, pages: ['pc/host'] },
  { pattern: /^apps\/pc-ui\/src\/generated\/v2-pc\.css$/, pages: ['pc/library', 'pc/all', 'pc/detail', 'pc/settings', 'pc/voice', 'pc/startup', 'pc/host', 'pc/prep', 'pc/send', 'pc/truth', 'pc/wizard'] },
  { pattern: /^apps\/pc-ui\/src\/(ProductionLibraryScreen|LibraryCoverPicker|shelf-layout)\./, pages: ['pc/library', 'pc/all', 'pc/detail'] },
  { pattern: /^apps\/pc-ui\/src\/ProductionWizardP2\./, pages: ['pc/wizard'] },
  { pattern: /^apps\/pc-ui\/src\/(seat-images|v3\/Lobby)\./, pages: ['pc/prep'] },
  { pattern: /^apps\/pc-ui\/src\/(ProductionShell|HostBackdrop|HostModelMark|AudioProgressPill|phase-groups)\./, pages: ['pc/startup', 'pc/library', 'pc/settings', 'pc/host', 'pc/prep', 'pc/send', 'pc/truth'] },
  { pattern: /^apps\/pc-ui\/src\/P5Settings\./, pages: ['pc/settings', 'pc/voice'] },
  { pattern: /^apps\/pc-ui\/src\/(v3\/|styles\/v3\.css$)/, pages: ['pc/library', 'pc/all', 'pc/detail', 'pc/wizard', 'pc/prep', 'pc/host', 'pc/send', 'pc/truth', 'pc/settings', 'pc/voice'] },
  { pattern: /^apps\/tablet-rn\/src\/v3\//, pages: ['rn/connect', 'rn/lobby', 'rn/pick', 'rn/wait', 'rn/download', 'rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/ConnectScreen|v2-pages\/ConnectView)\./, pages: ['rn/connect'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/LobbyScreen|v2-pages\/LobbyView|v2-pages\/StoryPickerModal)\./, pages: ['rn/lobby'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/RolePickScreen|v2-pages\/RoleSeatModal)\./, pages: ['rn/pick'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/WaitingScreen|v2-pages\/WaitingView)\./, pages: ['rn/wait'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/DownloadScreen|v2-pages\/DownloadView)\./, pages: ['rn/download'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/ReaderScreen|screens\/BookView|v2-pages\/ReaderView|v2-pages\/PenToolbar|v2-pages\/ReadingSettingsModal|components\/PensBar)\./, pages: ['rn/book', 'rn/manual'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/CardsScreen|screens\/CardStage|screens\/CardScene|v2-pages\/ClueFanGallery)\./, pages: ['rn/cards'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/TalkScreen|v2-pages\/TalkView|v2-pages\/ChatCore|v2-pages\/SecretSubmissionOverlay|components\/ChatMessageBlocks|components\/SecretSubmissionCard|components\/ChatFanGalleryOverlay|components\/ChatFollow)\./, pages: ['rn/talk'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/WhisperScreen|v2-pages\/WhisperView)\./, pages: ['rn/whisper'] },
  { pattern: /^apps\/tablet-rn\/src\/(screens\/Shell|v2-pages\/PhaseDrawer|v2-pages\/DevicesModal)\./, pages: ['rn/shell'] },
]

function runStageGate() {
  const allowRaw = argValue('allow-pages', '')
  if (!allowRaw) {
    console.error('用法错误：--stage-gate 必须配合 --allow-pages <页面列表，如 pc/library,pc/detail>')
    process.exit(2)
  }
  const allowed = new Set(allowRaw.split(',').map(s => s.trim()).filter(Boolean))
  const known = new Set([...PC_SCENES, ...RN_SCENES].map(s => s.id).concat('pc/startup', 'rn/shell'))
  if (!allowed.size || [...allowed].some(p => !known.has(p))) throw Error('未知授权场景')
  const paths = ['apps/pc-ui/src', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx']
  function names(args) {
    const result = spawnSync('git', [...args, '-z', '--', ...paths], { cwd: repoRoot, encoding: 'utf8' })
    if (result.status !== 0) throw Error('无法核对阶段范围，请检查 Git 基线')
    return result.stdout.split('\0').filter(Boolean)
  }
  const staged = hasFlag('staged')
  const touched = new Set(names(['diff', '--name-only', '--no-renames', ...(staged ? ['--cached'] : [argValue('since', 'HEAD')])]))
  if (!staged) for (const f of names(['ls-files', '--others', '--exclude-standard'])) touched.add(f)

  const violations = []
  for (const file of touched) {
    if (/\.(test|spec)\.[jt]sx?$/.test(file) || file.includes('__tests__/')) continue
    const matched = PAGE_FILE_RULES.filter(r => r.pattern.test(file))
    if (!matched.length) continue
    const ownedPages = matched.flatMap(m => m.pages)
    const permitted = ownedPages.some(p => allowed.has(p))
    if (!permitted) {
      violations.push(`${file}（归属页面：${ownedPages.join('/')}，不在当前授权切片 [${[...allowed].join(', ')}] 内）`)
    }
  }

  if (violations.length) {
    console.error(`❌ 触发硬锁阶段门禁（Stage-Gate Violation）：未获样板页签字前严禁越界修改其他页面（共 ${violations.length} 个越界文件）：`)
    for (const v of violations) console.error(`  - ${v}`)
    process.exit(2)
  }
  console.log(`✅ 阶段门禁检查通过：当前改动严格收敛在授权切片 [${[...allowed].join(', ')}] 内（涉及 ${touched.size} 个前端文件）。`)
}

// ---------- 2. 跨目标感知与空间布局结构比对（OkLab + 24×14 空间能量网格） ----------

function srgbToLinear(c) {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function rgbToOklab(r, g, b) {
  const lr = srgbToLinear(r)
  const lg = srgbToLinear(g)
  const lb = srgbToLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

const GRID_W = 24
const GRID_H = 14
const REGION_NAMES = [
  ['左上区', '中上区', '右上区'],
  ['左中区', '中心舞台区', '右栏区'],
  ['左下区', '底中区', '右下主操作区'],
]

function extractSpatialGrid(png) {
  const { width, height, data } = png
  // 避开外层极窄适配留边（如 1600x860 等比缩进 1920x1080 产生的上下 24px 边）
  const padX = Math.round(width * 0.025)
  const padY = Math.round(height * 0.03)
  const innerW = Math.max(GRID_W, width - padX * 2)
  const innerH = Math.max(GRID_H, height - padY * 2)

  const L = new Float64Array(GRID_W * GRID_H)
  const A = new Float64Array(GRID_W * GRID_H)
  const B = new Float64Array(GRID_W * GRID_H)
  const E = new Float64Array(GRID_W * GRID_H) // 局部梯度与前景结构能量
  const H = new Float64Array(GRID_W * GRID_H) // 暖强调色 / 高亮圆印热点密度

  const allL = []
  for (let gy = 0; gy < GRID_H; gy++) {
    const y0 = padY + Math.floor((gy * innerH) / GRID_H)
    const y1 = padY + Math.floor(((gy + 1) * innerH) / GRID_H)
    for (let gx = 0; gx < GRID_W; gx++) {
      const x0 = padX + Math.floor((gx * innerW) / GRID_W)
      const x1 = padX + Math.floor(((gx + 1) * innerW) / GRID_W)
      let sumL = 0
      let sumA = 0
      let sumB = 0
      let sumGrad = 0
      let sumHot = 0
      let count = 0
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const idx = (y * width + x) * 4
          const [okL, okA, okB] = rgbToOklab(data[idx], data[idx + 1], data[idx + 2])
          sumL += okL
          sumA += okA
          sumB += okB
          const rx = Math.min(width - 1, x + 2)
          const dy = Math.min(height - 1, y + 2)
          const idxR = (y * width + rx) * 4
          const idxD = (dy * width + x) * 4
          const [rL] = rgbToOklab(data[idxR], data[idxR + 1], data[idxR + 2])
          const [dL] = rgbToOklab(data[idxD], data[idxD + 1], data[idxD + 2])
          sumGrad += Math.abs(okL - rL) + Math.abs(okL - dL)
          const chroma = Math.hypot(okA, okB)
          if (chroma > 0.045 && okB > 0.02 && okL > 0.55) sumHot += 1
          count++
        }
      }
      const cell = gy * GRID_W + gx
      const inv = count ? 1 / count : 0
      L[cell] = sumL * inv
      A[cell] = sumA * inv
      B[cell] = sumB * inv
      E[cell] = sumGrad * inv
      H[cell] = sumHot * inv
      allL.push(L[cell])
    }
  }

  const sortedL = [...allL].sort((x, y) => x - y)
  const bgL = sortedL[Math.floor(sortedL.length * 0.25)] ?? 0
  // 前景显著性 = 偏离主背景的明暗对比 + 边缘结构能量（抹平单字字形差异，凸显封面、卡片墙、声波、侧栏与圆印）
  const S = new Float64Array(GRID_W * GRID_H)
  for (let i = 0; i < S.length; i++) {
    S[i] = Math.abs(L[i] - bgL) * 0.65 + E[i] * 2.4
  }
  return { L, A, B, E, H, S, bgL }
}

function pearsonCorr(xs, ys) {
  const n = xs.length
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    mx += xs[i]
    my += ys[i]
  }
  mx /= n
  my /= n
  let num = 0
  let dx2 = 0
  let dy2 = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    num += dx * dy
    dx2 += dx * dx
    dy2 += dy * dy
  }
  if (dx2 < 1e-9 && dy2 < 1e-9) return 1
  if (dx2 < 1e-9 || dy2 < 1e-9) return 0
  return Math.max(-1, Math.min(1, num / Math.sqrt(dx2 * dy2)))
}

function cosineSim(xs, ys) {
  let dot = 0
  let nx = 0
  let ny = 0
  for (let i = 0; i < xs.length; i++) {
    dot += xs[i] * ys[i]
    nx += xs[i] * xs[i]
    ny += ys[i] * ys[i]
  }
  if (nx < 1e-9 && ny < 1e-9) return 1
  if (nx < 1e-9 || ny < 1e-9) return 0
  return dot / Math.sqrt(nx * ny)
}

export function compareReferenceToProductPng(leftBuf, rightBuf) {
  const leftPng = PNG.sync.read(leftBuf)
  const rightPng = PNG.sync.read(rightBuf)
  const gL = extractSpatialGrid(leftPng)
  const gR = extractSpatialGrid(rightPng)

  const layoutCorr = pearsonCorr(gL.S, gR.S)
  const layoutCosine = cosineSim(gL.S, gR.S)
  const lightnessCorr = pearsonCorr(gL.L, gR.L)
  const hotspotCosine = cosineSim(gL.H, gR.H)

  // 计算 3×3 九宫格分区的视觉质量偏离，直接指出「哪块区域跟设计稿长得不一样」
  const regionDiffs = []
  for (let ry = 0; ry < 3; ry++) {
    for (let rx = 0; rx < 3; rx++) {
      let diffS = 0
      let diffL = 0
      let cells = 0
      for (let gy = Math.floor((ry * GRID_H) / 3); gy < Math.floor(((ry + 1) * GRID_H) / 3); gy++) {
        for (let gx = Math.floor((rx * GRID_W) / 3); gx < Math.floor(((rx + 1) * GRID_W) / 3); gx++) {
          const i = gy * GRID_W + gx
          diffS += Math.abs(gL.S[i] - gR.S[i])
          diffL += Math.abs(gL.L[i] - gR.L[i])
          cells++
        }
      }
      regionDiffs.push({
        region: REGION_NAMES[ry][rx],
        delta: +((diffS / cells) * 0.7 + (diffL / cells) * 0.3).toFixed(4),
      })
    }
  }
  regionDiffs.sort((a, b) => b.delta - a.delta)

  // 综合跨目标视觉结构分（0..100）：布局能量分布占 55%，明暗空间层次占 30%，主动作高光锚点占 15%
  const normLayout = Math.max(0, layoutCorr * 0.6 + layoutCosine * 0.4)
  const normLight = Math.max(0, (lightnessCorr + 1) * 0.5)
  const score = Math.round((normLayout * 0.55 + normLight * 0.3 + hotspotCosine * 0.15) * 1000) / 10

  return {
    score,
    layoutCorr: +layoutCorr.toFixed(3),
    lightnessCorr: +lightnessCorr.toFixed(3),
    hotspotCosine: +hotspotCosine.toFixed(3),
    worstRegions: regionDiffs.slice(0, 2).map(r => r.region),
  }
}

// 场景名 → 规范页面 ID 映射
function normalizeSceneToPage(side, scene) {
  if (side === 'rn') {
    return `rn/${scene}`
  }
  if (scene.startsWith('host')) return 'pc/host'
  return `pc/${scene}`
}

// 跨目标视觉结构最低及格线：真正按设计稿重构布局（即使文案/封面图片是不同样本）空间结构分稳定 >= 68 且 layoutCorr >= 0.48
const VISUAL_SCORE_MIN = 68
const LAYOUT_CORR_MIN = 0.48

// ---------- 3. 实时 DOM 几何地标与「旧版废弃构件清零」契约（Playwright 页面内运行） ----------

async function inspectRenderedPageContract(page, pageId) {
  return page.evaluate(({ id, scriptTerms, charTerms, fallbackTerms }) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const visible = el => {
      if (!el || !(el instanceof HTMLElement || el instanceof SVGElement)) return false
      if (el.closest('[inert],[aria-hidden="true"]')) return false
      const st = getComputedStyle(el)
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false
      const r = el.getBoundingClientRect()
      return r.width > 2 && r.height > 2 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw
    }
    const q = sel => [...document.querySelectorAll(sel)].filter(visible)
    const legacyResidue = []
    const missingLandmarks = []
    const syntheticViolations = []
    const fallbackViolations = []

    // 实本防伪与占位回退硬扫描（不可豁免，覆盖全部 PC 与平板页面）
    const bodyText = (document.body?.innerText || '').toLowerCase()
    for (const term of scriptTerms) {
      if (bodyText.includes(term.toLowerCase())) {
        syntheticViolations.push({ ruleId: 'real-book-synthetic-script', detail: `页面文本命中合成剧本黑名单「${term}」` })
      }
    }
    for (const term of charTerms) {
      if (bodyText.includes(term.toLowerCase())) {
        syntheticViolations.push({ ruleId: 'real-book-synthetic-character', detail: `页面文本命中合成角色黑名单「${term}」` })
      }
    }
    for (const term of fallbackTerms) {
      if (bodyText.includes(term.toLowerCase())) {
        fallbackViolations.push({ ruleId: 'real-book-fallback-text', detail: `页面文本命中占位回退标记「${term}」` })
      }
    }

    const fallbackSelectors = [
      { sel: '[data-fallback="true"]', detail: '检出 data-fallback="true" 纯色封面/背景降级表面' },
      { sel: '.av-fallback, .avatar-fallback, .letter-circle', detail: '检出字母圆圈占位头像（.av-fallback / .letter-circle）' },
      { sel: '.pg-placeholder, .placeholder-block, .cover-fallback, [data-placeholder="true"]', detail: '检出纯色块/占位封面回退节点' },
    ]
    for (const check of fallbackSelectors) {
      const hits = q(check.sel)
      if (hits.length) {
        fallbackViolations.push({ ruleId: 'real-book-placeholder-dom', detail: `${check.detail}（命中 ${hits.length} 处）` })
      }
    }
    const brokenImgs = q('img').filter(img => img.complete && img.naturalWidth === 0)
    if (brokenImgs.length) {
      fallbackViolations.push({ ruleId: 'real-book-broken-image', detail: `检出 ${brokenImgs.length} 张真实素材图片加载失败（naturalWidth === 0）` })
    }
    const syntheticImgs = q('img').filter(img => /synthetic:\/\/|fixtures\/synthetic/i.test(img.getAttribute('src') || ''))
    if (syntheticImgs.length) {
      syntheticViolations.push({ ruleId: 'real-book-synthetic-image', detail: `检出 ${syntheticImgs.length} 张合成夹具图片引用` })
    }
    if (window.__tabletShowcase || window.__tabletParity) {
      syntheticViolations.push({
        ruleId: 'real-book-tablet-parity-showcase',
        detail: '平板页面处于合成 parityShowcase 模式（window.__tabletShowcase / __tabletParity 非空），禁止用于 real-books 验收',
      })
    }

    // 第三版外壳：电脑根节点带 .v3，平板局内页有左侧（竖屏在底部）的 读/查/说 主导航
    if (id.startsWith('pc/')) {
      if (!q('.v3').length) missingLandmarks.push({ ruleId: 'landmark-v3-root', detail: '页面没有套上第三版外壳（缺少可见的 .v3 根节点）' })
      const old = q('[class]').filter(el => [...el.classList].some(c => c.startsWith('v2-')))
      if (old.length) legacyResidue.push({ ruleId: 'legacy-v2-shell', detail: `仍有 ${old.length} 个可见的第二版构件（v2-*）` })
    } else if (['rn/book', 'rn/manual', 'rn/cards', 'rn/talk', 'rn/whisper'].includes(id)) {
      if (!q('[data-testid="v3-rail"]').length) missingLandmarks.push({ ruleId: 'landmark-v3-rail', detail: '缺少 读/查/说 主导航（v3-rail）' })
      if (q('[data-testid="frame-nav"]').length) legacyResidue.push({ ruleId: 'legacy-rn-seven-tabs', detail: '仍显示第二版的七个标签' })
    }

    return { legacyResidue, missingLandmarks, syntheticViolations, fallbackViolations }
  }, {
    id: pageId,
    scriptTerms: [...SYNTHETIC_SCRIPT_BLACKLIST],
    charTerms: [...SYNTHETIC_CHARACTER_BLACKLIST],
    fallbackTerms: [...FALLBACK_MARKER_BLACKLIST],
  })
}

// ---------- 4. 拼装带红绿裁决色带的并排印样图（Proof Sheet） ----------

function buildProofSheetPng(tiles, outFile, provenance = null) {
  if (!tiles.length) return null
  const cols = 1
  const pad = 16
  const headerH = 26
  const thumbW = 1280
  const firstPng = PNG.sync.read(tiles[0].pairBuf)
  const scale = thumbW / firstPng.width
  const thumbH = Math.round(firstPng.height * scale)
  const rows = Math.ceil(tiles.length / cols)
  const outW = pad * 2 + thumbW
  const outH = pad + rows * (headerH + thumbH + pad)
  const canvas = new PNG({ width: outW, height: outH })

  // 深灰底
  for (let i = 0; i < canvas.data.length; i += 4) {
    canvas.data[i] = 15
    canvas.data[i + 1] = 16
    canvas.data[i + 2] = 18
    canvas.data[i + 3] = 255
  }

  tiles.forEach((tile, idx) => {
    const src = PNG.sync.read(tile.pairBuf)
    const x0 = pad
    const y0 = pad + idx * (headerH + thumbH + pad)
    // 顶部状态色条：未通过为醒目朱红，已通过为翠绿
    const barColor = tile.passed ? [26, 138, 82] : [204, 46, 46]
    for (let y = y0; y < y0 + headerH - 4; y++) {
      for (let x = x0; x < x0 + thumbW; x++) {
        const o = (y * outW + x) * 4
        canvas.data[o] = barColor[0]
        canvas.data[o + 1] = barColor[1]
        canvas.data[o + 2] = barColor[2]
        canvas.data[o + 3] = 255
      }
    }
    // 双线性/最近邻缩略绘制左右并排图，中缝画 2px 分隔线
    const curScaleX = src.width / thumbW
    const curScaleY = src.height / thumbH
    for (let ty = 0; ty < thumbH; ty++) {
      const sy = Math.min(src.height - 1, Math.floor(ty * curScaleY))
      for (let tx = 0; tx < thumbW; tx++) {
        const o = ((y0 + headerH + ty) * outW + (x0 + tx)) * 4
        if (Math.abs(tx - Math.floor(thumbW / 2)) <= 1) {
          canvas.data[o] = barColor[0]
          canvas.data[o + 1] = barColor[1]
          canvas.data[o + 2] = barColor[2]
          canvas.data[o + 3] = 255
          continue
        }
        const sx = Math.min(src.width - 1, Math.floor(tx * curScaleX))
        const si = (sy * src.width + sx) * 4
        canvas.data[o] = src.data[si]
        canvas.data[o + 1] = src.data[si + 1]
        canvas.data[o + 2] = src.data[si + 2]
        canvas.data[o + 3] = 255
      }
    }
  })

  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  const rawBuf = PNG.sync.write(canvas)
  fs.writeFileSync(outFile, provenance ? stampPngProvenance(rawBuf, provenance) : rawBuf)
  return outFile
}

export function stitchPairPng(leftBuf, rightBuf) {
  const l = PNG.sync.read(leftBuf)
  const r = PNG.sync.read(rightBuf)
  const h = Math.max(l.height, r.height)
  const out = new PNG({ width: l.width + r.width, height: h })
  PNG.bitblt(l, out, 0, 0, l.width, l.height, 0, 0)
  PNG.bitblt(r, out, 0, 0, r.width, r.height, l.width, 0)
  return PNG.sync.write(out)
}

// ---------- 5. 模式 A：复核已有并排图片目录（--matrix-dir） ----------

function auditExistingMatrixDir(matrixDir, outDir) {
  const absDir = path.resolve(matrixDir)
  if (!fs.existsSync(absDir)) {
    console.error(`找不到矩阵目录：${absDir}`)
    process.exit(2)
  }
  if (!hasFlag('skip-ssot')) {
    assertActiveCandidate(repoRoot, {
      allowDirty: hasFlag('allow-dirty') ? true : undefined,
      requireSsot: hasFlag('require-ssot'),
    })
  }
  verifyArtifactProvenance(repoRoot, absDir, { allowDirty: hasFlag('allow-dirty'), requireRealBook: true })
  const provenance = { ...getGitProvenance(repoRoot), tool: 'verify-design-oracle:matrix-dir' }
  const waivers = loadApprovedWaivers()
  const subdirs = fs
    .readdirSync(absDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => path.join(absDir, d.name))
  const targets = subdirs.length ? subdirs : [absDir]

  const records = []
  const proofTilesByGroup = new Map()

  for (const dir of targets) {
    const groupName = path.basename(dir)
    const side = groupName.startsWith('rn-') ? 'rn' : 'pc'
    const files = fs.readdirSync(dir).filter(f => f.endsWith('-left-reference.png'))
    for (const lf of files.sort()) {
      const scene = lf.slice(0, -'-left-reference.png'.length)
      const rf = `${scene}-right-product.png`
      const pf = `${scene}-pair.png`
      const rPath = path.join(dir, rf)
      if (!fs.existsSync(rPath)) continue
      const leftBuf = fs.readFileSync(path.join(dir, lf))
      const rightBuf = fs.readFileSync(rPath)
      const cmp = compareReferenceToProductPng(leftBuf, rightBuf)
      const pageId = normalizeSceneToPage(side, scene)
      const waived = waivers.find(w => w.page === pageId && w.ruleId === 'visual-layout-similarity')
      const rawPass = cmp.score >= VISUAL_SCORE_MIN && cmp.layoutCorr >= LAYOUT_CORR_MIN
      const passed = rawPass || !!waived

      records.push({
        group: groupName,
        scene,
        pageId,
        ...cmp,
        rawPass,
        waivedBy: waived ? `${waived.approvedByUserOn}: ${waived.userQuote}` : null,
        passed,
      })

      if (groupName === 'pc-1920x1080-night' || groupName === 'rn-1194x834-night' || targets.length === 1) {
        const pairBuf = fs.existsSync(path.join(dir, pf)) ? fs.readFileSync(path.join(dir, pf)) : stitchPairPng(leftBuf, rightBuf)
        if (!proofTilesByGroup.has(groupName)) proofTilesByGroup.set(groupName, [])
        proofTilesByGroup.get(groupName).push({ scene, pageId, passed, pairBuf })
      }
    }
  }

  if (!records.length) {
    console.error(`❌ 目录 ${absDir} 内未找到任何 *-left-reference.png / *-right-product.png 对照图。`)
    process.exit(2)
  }

  fs.mkdirSync(outDir, { recursive: true })
  const proofFiles = []
  for (const [grp, tiles] of proofTilesByGroup) {
    const outPng = path.join(outDir, `proof-sheet-${grp}.png`)
    buildProofSheetPng(tiles, outPng, provenance)
    proofFiles.push(outPng)
  }

  const failed = records.filter(r => !r.passed)
  const failedPages = [...new Set(failed.map(r => r.pageId))]
  const byPageWorst = Object.values(
    records.reduce((acc, r) => {
      if (!acc[r.pageId] || r.score < acc[r.pageId].score) acc[r.pageId] = r
      return acc
    }, {}),
  ).sort((a, b) => a.score - b.score)

  const verdict = {
    mode: 'matrix-dir',
    uiHash: computeUiHash(),
    provenance,
    timestamp: new Date().toISOString(),
    totalPairs: records.length,
    failedPairs: failed.length,
    failedPages,
    activeWaivers: waivers,
    proofSheets: proofFiles,
    worstByPage: byPageWorst,
    records,
  }
  fs.writeFileSync(path.join(outDir, 'verdict.json'), JSON.stringify(verdict, null, 2))
  writeProvenanceManifest(outDir, provenance, proofFiles.map(f => path.relative(outDir, f)))

  const md = [
    failed.length
      ? `# ❌ 外部设计真值核验未通过（${failed.length}/${records.length} 对画面失配，涉及 ${failedPages.length} 个页面）`
      : `# ✅ 跨目标视觉结构门禁通过（共 ${records.length} 对，待用户肉眼审阅印样签字）`,
    '',
    `- 代码指纹：\`${verdict.uiHash}\`｜生效豁免：**${waivers.length} 条**`,
    `- 并排印样图：${proofFiles.map(f => `\`${f}\``).join('、') || '无'}`,
    '',
    '## 各页面最差跨目标结构得分（满分 100，及格线 68 且布局相关 >= 0.48）',
    '',
    '| 页面 | 场景组 | 结构总分 | 布局能量相关 | 明暗相关 | 差异最大区域 | 判定 |',
    '|---|---|---:|---:|---:|---|---|',
    ...byPageWorst.map(
      r =>
        `| \`${r.pageId}\` | \`${r.group}/${r.scene}\` | **${r.score}** | ${r.layoutCorr} | ${r.lightnessCorr} | ${r.worstRegions.join('、')} | ${r.passed ? (r.waivedBy ? '豁免放行' : '通过') : '❌ 驳回'} |`,
    ),
    '',
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'verdict.md'), md)

  console.log(md)
  process.exit(failed.length ? 1 : 0)
}

// ---------- 6. 模式 B：实时渲染外部设计稿 HTML vs 当前产品，做 DOM 旧壳清零 + 跨目标视觉比对（--live） ----------

const PC_SCENES = [
  { id: 'pc/library', scene: 'library', design: 'p03', start: 'library' },
  { id: 'pc/all', scene: 'all', design: 'p04', start: 'library' },
  { id: 'pc/detail', scene: 'detail', design: 'p07', start: 'library' },
  { id: 'pc/wizard', scene: 'wizard', design: 'p16', start: 'wizard' },
  { id: 'pc/prep', scene: 'prep', design: 'p23', start: 'prep' },
  { id: 'pc/host', scene: 'host', design: 'p25', start: 'host' },
  { id: 'pc/send', scene: 'send', design: 'p39', start: 'send' },
  { id: 'pc/truth', scene: 'truth', design: 'p40', start: 'truth' },
  { id: 'pc/settings', scene: 'settings', design: 'p41', start: 'settings' },
  { id: 'pc/voice', scene: 'voice', design: 'p49', start: 'settings' },
]

const RN_SCENES = [
  { id: 'rn/connect', scene: 'connect', design: 't01' },
  { id: 'rn/lobby', scene: 'lobby', design: 't03' },
  { id: 'rn/pick', scene: 'pick', design: 't05' },
  { id: 'rn/wait', scene: 'wait', design: 't04' },
  { id: 'rn/download', scene: 'download', design: 't08' },
  { id: 'rn/book', scene: 'book', design: 't10' },
  { id: 'rn/manual', scene: 'manual', design: 't18' },
  { id: 'rn/cards', scene: 'cards', design: 't20' },
  { id: 'rn/talk', scene: 'talk', design: 't27' },
  { id: 'rn/whisper', scene: 'whisper', design: 't35' },
]

async function runLiveAudit(outDir) {
  const designHtml = path.join(repoRoot, DESIGN_DIR, DESIGN_FILES[0])
  const distDir = path.join(repoRoot, 'apps/pc-ui/dist')
  const rnWebDirRaw = argValue('rn-web-dir', '')
  const rnWebDir = rnWebDirRaw ? path.resolve(rnWebDirRaw) : ''

  const cdp = argValue('cdp')
  const tabletHostRaw = argValue('tablet-host', '')
  const booksRoot = argValue('books-root')
  if (!booksRoot) {
    throw Error(
      '实本硬门禁拒绝执行：缺少真实剧本包目录 --books-root <目录>（例如由 scripts/design-real-books.ps1 提供的真实剧本包）。禁止静默回退到 fixtures/synthetic 或合成种子数据。',
    )
  }
  const realBook = validateRealBookPackage(booksRoot, argValue('book'))
  const mode = 'real-books'
  const platform = rnWebDir ? 'rn' : 'pc'
  const runId = 'r' + crypto.randomBytes(4).toString('hex')
  const bookSource = {
    title: realBook.bookTitle,
    packageHash: realBook.packageHash,
    sourceType: 'real-book',
  }
  if (!hasFlag('skip-ssot')) {
    assertActiveCandidate(repoRoot, {
      platform,
      allowDirty: hasFlag('allow-dirty') ? true : undefined,
      requireSsot: hasFlag('require-ssot'),
    })
  }
  const uiHash = computeUiHash(platform)
  const provenance = {
    ...getGitProvenance(repoRoot),
    tool: `verify-design-oracle:${mode}`,
    mode,
    platform,
    uiHash,
    runId,
    bookSource,
  }
  if (fs.existsSync(path.join(outDir, 'verdict.json'))) throw Error('该目录已有验收记录，请用新目录避免覆盖印样')
  const filterPages = argValue('pages', '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  const pcToRun = filterPages.length ? PC_SCENES.filter(s => filterPages.includes(s.id)) : (rnWebDir && hasFlag('rn-only') ? [] : PC_SCENES)
  const rnToRun = rnWebDir
    ? (filterPages.length ? RN_SCENES.filter(s => filterPages.includes(s.id)) : RN_SCENES)
    : (filterPages.some(p => p.startsWith('rn/')) ? (() => { console.error('检查 rn/* 页面请提供 --rn-web-dir <Expo Web 导出目录>'); process.exit(2) })() : [])

  if ((hasFlag('cdp') && !cdp) || (hasFlag('books-root') && !booksRoot) ||
      (!pcToRun.length && !rnToRun.length) || (filterPages.length && pcToRun.length + rnToRun.length !== filterPages.length))
    throw Error('验收页面缺失、重复或未知，或运行参数为空')
  if (pcToRun.length && rnWebDir) throw Error('PC 和平板请分开验收，平板使用 --rn-only')
  if (pcToRun.length && !cdp) {
    throw Error('PC 端实本验收必须连接真实 WebView2 宿主（--cdp http://127.0.0.1:<端口>）与真实剧本目录（--books-root），禁止回退到合成模拟桥')
  }
  if (pcToRun.length && !fs.existsSync(designHtml)) {
    console.error(`找不到本机外部设计稿真值：${designHtml}`)
    process.exit(2)
  }
  if (pcToRun.length && !fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error(`找不到 PC 前端构建产物 ${distDir}\\index.html，请先运行 npm --prefix apps/pc-ui run build`)
    process.exit(2)
  }
  if (rnToRun.length && !tabletHostRaw) {
    throw Error('平板端实本验收必须连接真实剧本驱动的平板宿主接口（--tablet-host http://127.0.0.1:<端口>）并与 --books-root 匹配，禁止渲染合成 parityShowcase（?parity=）或将 real-books 水印盖到合成展示页')
  }
  let tabletHostOrigin = ''
  if (rnToRun.length) {
    tabletHostOrigin = endpoint(tabletHostRaw)
    let catalogRes
    try {
      catalogRes = await fetch(tabletHostOrigin + '/api/catalog', { redirect: 'error', signal: AbortSignal.timeout(4000) })
    } catch (e) {
      throw Error(`无法连接平板实本宿主接口 ${tabletHostOrigin}/api/catalog：${e.message}`)
    }
    if (!catalogRes.ok) {
      throw Error(`平板实本宿主接口 ${tabletHostOrigin}/api/catalog 返回 HTTP ${catalogRes.status}`)
    }
    const catalogJson = await catalogRes.json()
    validateTabletRealBookCatalog(catalogJson, realBook)
  }
  if (rnToRun.length && (!fs.existsSync(designHtml) || !fs.existsSync(path.join(rnWebDir, 'index.html')))) {
    console.error(`找不到平板设计稿或 Expo Web 导出产物：${rnWebDir}`)
    process.exit(2)
  }

  const { chromium } = pcRequire('@playwright/test')
  const ts = pcRequire('typescript')
  const bridgeExports = {}
  if (pcToRun.length && !cdp) {
    const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'apps/pc-ui/e2e/visual-matrix-bridge.ts'), 'utf8')
    new Function(
      'exports',
      ts.transpileModule(bridgeSrc, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    )(bridgeExports)
  }

  const waivers = loadApprovedWaivers()
  let viewport = { width: 1920, height: 1080 }
  let host
  let books = []
  const browser = await chromium.launch()
  const results = []
  const proofTiles = []
  const rnProofTiles = []
  fs.mkdirSync(outDir, { recursive: true })

  try {
    if (pcToRun.length) {
      if (cdp) {
        host = await connectHost(chromium, cdp, distDir)
        viewport = host.viewport
        if (booksRoot && pcToRun.some(s => s.scene === 'library' || s.scene === 'detail')) {
          books = await captureBooks(host.page, booksRoot, outDir, argValue('book') || realBook.bookTitle, provenance)
        }
      }
      const refPage = await openDesign(browser, repoRoot, viewport)

      for (const item of pcToRun) {
        await showDesign(refPage, item.design)
        const refGeom = await refPage.evaluate(() => ({
          bodyRect: document.body.getBoundingClientRect().toJSON(),
        }))
        if (refGeom.bodyRect.width <= 0 || refGeom.bodyRect.height <= 0) {
          throw Error(`设计参考页 ${item.id} 渲染边界盒为空`)
        }
        const leftBuf = await refPage.screenshot({ animations: 'disabled', caret: 'hide' })

        let prodCtx, prodPage
        if (host) {
          prodPage = host.page
          if (booksRoot && item.scene === 'detail') {
            await prodPage.getByTestId('shelf-detail-source').click()
            await prodPage.getByTestId('shelf-detail-title').waitFor()
            await prodPage.evaluate(async () => {
              await document.fonts.ready
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            })
          }
          await assertScene(prodPage, item.scene)
        } else {
          prodCtx = await browser.newContext({ viewport, locale: 'zh-CN', deviceScaleFactor: 1, reducedMotion: 'reduce' })
          await prodCtx.route('**/*', async route => {
            const u = new URL(route.request().url())
            if (u.origin !== 'https://paletale.local') return route.abort()
            const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '')
            const file = path.resolve(distDir, rel)
            const prodPrefix = (path.resolve(distDir) + path.sep).toLowerCase()
            if (!file.toLowerCase().startsWith(prodPrefix) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
              return route.fulfill({ status: 404, body: '' })
            }
            return route.fulfill({ path: file })
          })
          prodPage = await prodCtx.newPage()
          await bridgeExports.installMatrixBridge(prodPage, { start: item.start, day: false })
          await prodPage.goto('https://paletale.local/index.html')
          await prodPage.getByTestId('production-app').waitFor()

          if (item.scene === 'all') {
            const allBtn = prodPage.getByRole('button', { name: /全部/ }).first()
            if (await allBtn.count()) await allBtn.click()
          } else if (item.scene === 'detail') {
            const detailBtn = prodPage.getByTestId('shelf-detail-source')
            if (await detailBtn.count()) await detailBtn.click()
          } else if (item.scene === 'send') {
            const sendTrigger = prodPage.getByRole('button', { name: /私发线索/ })
            if (await sendTrigger.count()) await sendTrigger.first().click()
          } else if (item.scene === 'voice') {
            const voiceEntry = prodPage.getByText(/你的声音|声音进阶设置/).first()
            if (await voiceEntry.count()) await voiceEntry.click()
          }
        }
        await prodPage.evaluate(async () => {
          await document.fonts.ready
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        })
        const prodGeom = await prodPage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          bodyRect: document.body.getBoundingClientRect().toJSON(),
        }))
        if (prodGeom.bodyRect.width <= 0 || prodGeom.bodyRect.height <= 0) {
          throw Error(`页面 ${item.id} 渲染边界盒为空`)
        }
        if (prodGeom.scrollWidth > prodGeom.clientWidth + 1) {
          throw Error(`页面 ${item.id} 出现横向溢出: ${prodGeom.scrollWidth} > ${prodGeom.clientWidth}`)
        }
        const domAudit = await inspectRenderedPageContract(prodPage, item.id)
        const parity = await inspectParity(refPage, prodPage, item.scene)
        const rightBuf = await prodPage.screenshot(host ? { scale: 'css' } : { animations: 'disabled', caret: 'hide' })
        await prodCtx?.close()

        const cmp = compareReferenceToProductPng(leftBuf, rightBuf)
        const unwaivedResidue = domAudit.legacyResidue.filter(
          r => !waivers.some(w => w.page === item.id && w.ruleId === r.ruleId),
        )
        const unwaivedMissing = domAudit.missingLandmarks.filter(
          r => !waivers.some(w => w.page === item.id && w.ruleId === r.ruleId),
        )
        for (const detail of parity.differences) {
          const ruleId = 'source-' + detail.split(' ')[0]
          if (!waivers.some(w => w.page === item.id && w.ruleId === ruleId)) unwaivedMissing.push({ ruleId, detail })
        }
        const visualWaived = waivers.some(w => w.page === item.id && w.ruleId === 'visual-layout-similarity')
        const visualOk = (cmp.score >= VISUAL_SCORE_MIN && cmp.layoutCorr >= LAYOUT_CORR_MIN) || visualWaived
        const syntheticViolations = domAudit.syntheticViolations || []
        const fallbackViolations = domAudit.fallbackViolations || []
        if (syntheticViolations.length) {
          throw Error(`页面 ${item.id} 检出合成剧本/角色违规（拒绝写入 real-books 溯源水印）：${syntheticViolations.map(v => v.detail).join('；')}`)
        }
        const passed = unwaivedResidue.length === 0 &&
          unwaivedMissing.length === 0 &&
          syntheticViolations.length === 0 &&
          fallbackViolations.length === 0 &&
          visualOk

        const pairFile = buildVersionedEvidenceFilename(`pc-${item.scene}-pair.png`, provenance)
        const pairBuf = stampPngProvenance(stitchPairPng(leftBuf, rightBuf), provenance)
        fs.writeFileSync(path.join(outDir, pairFile), pairBuf)
        proofTiles.push({ scene: item.scene, pageId: item.id, passed, pairBuf })

        results.push({
          pageId: item.id,
          scene: item.scene,
          pairFile,
          passed,
          visual: cmp,
          parity,
          unwaivedResidue,
          unwaivedMissing,
          syntheticViolations,
          fallbackViolations,
        })
      }
      await refPage.context().close()
    }

    if (rnToRun.length) {
      const rnViewport = { width: 1194, height: 834 }
      const refRnPage = await openDesign(browser, repoRoot, rnViewport)

      for (const item of rnToRun) {
        await showDesign(refRnPage, item.design)
        const refRnGeom = await refRnPage.evaluate(() => ({
          bodyRect: document.body.getBoundingClientRect().toJSON(),
        }))
        if (refRnGeom.bodyRect.width <= 0 || refRnGeom.bodyRect.height <= 0) {
          throw Error(`平板设计参考页 ${item.id} 渲染边界盒为空`)
        }
        const leftBuf = await refRnPage.screenshot({ animations: 'disabled', caret: 'hide' })

        const rnCtx = await browser.newContext({ viewport: rnViewport, locale: 'zh-CN', deviceScaleFactor: 1, reducedMotion: 'reduce' })
        await rnCtx.route('**/*', async route => {
          const u = new URL(route.request().url())
          if (u.origin === tabletHostOrigin) return route.continue()
          if (u.origin !== 'http://127.0.0.1:39751') return route.abort()
          const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '')
          const file = path.resolve(rnWebDir, rel)
          const rnPrefix = (path.resolve(rnWebDir) + path.sep).toLowerCase()
          if (!file.toLowerCase().startsWith(rnPrefix) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            return route.fulfill({ status: 404, body: '' })
          }
          return route.fulfill({ path: file })
        })
        const rnPage = await rnCtx.newPage()
        await rnPage.goto(`http://127.0.0.1:39751/?server=${encodeURIComponent(tabletHostOrigin)}&theme=dark`, { waitUntil: 'domcontentloaded' })
        await rnPage.evaluate(async () => {
          await document.fonts.ready
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        })
        const rnGeom = await rnPage.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          bodyRect: document.body.getBoundingClientRect().toJSON(),
        }))
        if (rnGeom.bodyRect.width <= 0 || rnGeom.bodyRect.height <= 0) {
          throw Error(`平板页面 ${item.id} 渲染边界盒为空`)
        }
        if (rnGeom.scrollWidth > rnGeom.clientWidth + 1) {
          throw Error(`平板页面 ${item.id} 出现横向溢出: ${rnGeom.scrollWidth} > ${rnGeom.clientWidth}`)
        }
        const domAudit = await inspectRenderedPageContract(rnPage, item.id)
        const rightBuf = await rnPage.screenshot({ animations: 'disabled', caret: 'hide' })
        await rnCtx.close()

        const cmp = compareReferenceToProductPng(leftBuf, rightBuf)
        const unwaivedResidue = domAudit.legacyResidue.filter(
          r => !waivers.some(w => w.page === item.id && w.ruleId === r.ruleId),
        )
        const unwaivedMissing = domAudit.missingLandmarks.filter(
          r => !waivers.some(w => w.page === item.id && w.ruleId === r.ruleId),
        )
        const visualWaived = waivers.some(w => w.page === item.id && w.ruleId === 'visual-layout-similarity')
        const visualOk = (cmp.score >= VISUAL_SCORE_MIN && cmp.layoutCorr >= LAYOUT_CORR_MIN) || visualWaived
        const syntheticViolations = domAudit.syntheticViolations || []
        const fallbackViolations = domAudit.fallbackViolations || []
        if (syntheticViolations.length) {
          throw Error(`平板页面 ${item.id} 检出合成数据或 parityShowcase 违规（拒绝写入 real-books 溯源水印）：${syntheticViolations.map(v => v.detail).join('；')}`)
        }
        const passed = unwaivedResidue.length === 0 &&
          unwaivedMissing.length === 0 &&
          syntheticViolations.length === 0 &&
          fallbackViolations.length === 0 &&
          visualOk

        const pairFile = buildVersionedEvidenceFilename(`rn-${item.scene}-pair.png`, provenance)
        const pairBuf = stampPngProvenance(stitchPairPng(leftBuf, rightBuf), provenance)
        fs.writeFileSync(path.join(outDir, pairFile), pairBuf)
        rnProofTiles.push({ scene: item.scene, pageId: item.id, passed, pairBuf })

        results.push({
          pageId: item.id,
          scene: item.scene,
          pairFile,
          passed,
          visual: cmp,
          unwaivedResidue,
          unwaivedMissing,
          syntheticViolations,
          fallbackViolations,
        })
      }
      await refRnPage.context().close()
    }
  } finally {
    await host?.browser.close()
    await browser.close()
  }

  const proofSheets = []
  if (proofTiles.length) {
    const pcSheetName = buildVersionedEvidenceFilename('proof-sheet-pc-live.png', provenance)
    proofSheets.push(buildProofSheetPng(proofTiles, path.join(outDir, pcSheetName), provenance))
  }
  if (rnProofTiles.length) {
    const rnSheetName = buildVersionedEvidenceFilename('proof-sheet-rn-live.png', provenance)
    proofSheets.push(buildProofSheetPng(rnProofTiles, path.join(outDir, rnSheetName), provenance))
  }
  const proofSheet = proofSheets.join(', ')
  const failed = results.filter(r => !r.passed)
  if (computeUiHash(platform) !== uiHash) throw Error('采集期间源码已改变，不能登记该证据')
  const afterProv = getGitProvenance(repoRoot)
  if (afterProv.gitHead !== provenance.gitHead) throw Error('采集期间 git HEAD 已变更，不能登记该证据')

  // 为实本截图也补齐 PNG 溯源
  for (const b of books) {
    const bookPng = path.join(outDir, b.file)
    if (fs.existsSync(bookPng)) {
      fs.writeFileSync(bookPng, stampPngProvenance(fs.readFileSync(bookPng), provenance))
    }
  }

  const compareHtmlPath = path.join(outDir, 'compare-report.html')
  fs.writeFileSync(
    compareHtmlPath,
    buildCompareReportHtml({
      title: `LocalDm 设计对照报告 (${mode} · ${provenance.shortHead})`,
      provenance,
      results,
      outDir,
    }),
    'utf8',
  )

  const verdict = {
    mode, viewport, hostVersion: host?.version, books,
    realBook: bookSource,
    uiHash,
    provenance,
    compareReportHtml: compareHtmlPath,
    timestamp: new Date().toISOString(),
    totalPages: results.length,
    failedPagesCount: failed.length,
    failedPages: failed.map(f => f.pageId),
    activeWaivers: waivers,
    proofSheet,
    results,
  }
  fs.writeFileSync(path.join(outDir, 'verdict.json'), JSON.stringify(verdict, null, 2))
  const files = [...proofSheets, compareHtmlPath, ...results.map(r => path.join(outDir, r.pairFile)),
    ...books.map(b => path.join(outDir, b.file))]
  if (books.length) files.push(path.join(outDir, 'books.json'))
  writeProvenanceManifest(outDir, provenance, files.map(f => path.relative(outDir, f)))
  saveRun(evidenceRoot, verdict, files)

  const lines = [
    '采集模式 ' + mode + ' · 本次范围 ' + results.map(r => r.pageId).join(', '),
    failed.length
      ? `# ❌ 实时外部设计真值门禁驳回（${failed.length}/${results.length} 页未按第三版设计稿落地）`
      : `# ✅ 实时外部设计真值机器门禁通过（${results.length}/${results.length} 页，仅本次范围，仍需独立审查）`,
    '',
    `- 代码指纹：\`${uiHash}\`｜Git HEAD：\`${provenance.branch}@${provenance.shortHead}\`（${provenance.dirty ? `脏工作区 ${provenance.dirtyCount} 项` : 'clean'}）｜生效用户豁免：**${waivers.length} 条**`,
    `- 并排印样图（汇报第一屏必须贴出）：\`${proofSheet}\``,
    `- HTML 对照页：\`${compareHtmlPath}\``,
    '',
    '| 页面 | 结构总分 | 布局相关 | 旧壳残留项 | 缺失新地标 | 结论 |',
    '|---|---:|---:|---|---|---|',
    ...results.map(r => {
      const resTxt = r.unwaivedResidue.map(x => x.detail).join('；') || '0'
      const misTxt = r.unwaivedMissing.map(x => x.detail).join('；') || '0'
      return `| \`${r.pageId}\` | **${r.visual.score}** | ${r.visual.layoutCorr} | ${resTxt} | ${misTxt} | ${r.passed ? '通过' : '❌ 驳回'} |`
    }),
    '',
  ]
  const md = lines.join('\n')
  fs.writeFileSync(path.join(outDir, 'verdict.md'), md)
  console.log(md)
  process.exit(failed.length ? 1 : 0)
}

// ---------- 7. 部署签字锁（--check-signoff / --record-human-signoff） ----------

const evidenceRoot = path.join(repoRoot, '.dev-data/design-oracle/records-v2')

function signoff(write) {
  const platform = argValue('platform', 'pc')
  if (!['pc', 'rn'].includes(platform) || hasFlag('pages')) throw Error('签字仅接受完整平台 pc 或 rn')
  if (!hasFlag('skip-ssot')) {
    assertActiveCandidate(repoRoot, {
      platform,
      allowDirty: hasFlag('allow-dirty') ? true : undefined,
      requireSsot: hasFlag('require-ssot'),
    })
  }
  const uiHash = computeUiHash(platform)
  const pages = (platform === 'pc' ? PC_SCENES : RN_SCENES).map(s => s.id)
  const runs = verifiedRuns(evidenceRoot, uiHash, requiredChecks(platform, pages))
  for (const id of new Set(runs.map(r => r.id))) {
    const run = JSON.parse(fs.readFileSync(path.join(evidenceRoot, uiHash, id + '.json')))
    for (const f of run.files ?? []) {
      if (f.file.endsWith('.png') || f.file.endsWith('.html')) {
        verifyArtifactProvenance(repoRoot, f.file, {
          allowDirty: hasFlag('allow-dirty'),
          requireRealBook: true,
          requireVersionedNames: !hasFlag('allow-unversioned-names'),
        })
      }
    }
  }
  const file = path.join(evidenceRoot, uiHash, 'signoff-' + platform + '.json')
  if (hasFlag('review-packet')) {
    console.log('盲审证据编号 ' + digest(JSON.stringify(runs)))
    for (const id of new Set(runs.map(r => r.id))) {
      const run = JSON.parse(fs.readFileSync(path.join(evidenceRoot, uiHash, id + '.json')))
      console.log(run.mode, run.files.filter(f => f.file.endsWith('.png')).map(f => f.file))
    }
    return
  }
  if (write) {
    const userQuote = argValue('quote').trim()
    const review = path.resolve(argValue('review'))
    if (userQuote.length < 4 || !fs.statSync(review, { throwIfNoEntry: false })?.isFile())
      throw Error('必须附用户批准原话及独立盲审通过记录文件 --review')
    const report = fs.readFileSync(review, 'utf8')
    if (!/^盲审结论[：:]\s*通过\s*$/m.test(report) || !report.includes(digest(JSON.stringify(runs))))
      throw Error('盲审报告须明确通过并包含本轮证据编号，使用 --review-packet 生成审查清单')
    const reviewHash = digest(report)
    fs.writeFileSync(file, JSON.stringify({ uiHash, platform, runs, userQuote, review, reviewHash, signedAt: new Date().toISOString() }))
  }
  if (!fs.existsSync(file)) throw Error('缺少当前平台签字')
  const signed = JSON.parse(fs.readFileSync(file))
  assertSignoff(signed, uiHash, platform, runs)
  if (digest(fs.readFileSync(signed.review)) !== signed.reviewHash) throw Error('盲审报告已改变')
  console.log('已核实 ' + platform + ' 全部场景、印样与签字 ' + uiHash)
}

// ---------- 入口路由 ----------

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const defaultOut = path.join(repoRoot, '.dev-data/design-oracle', 'run-' + crypto.randomUUID())
  const outDir = path.resolve(argValue('out', defaultOut))

  if (['stage-gate','check-signoff','review-packet','record-human-signoff','matrix-dir','live','verify-provenance'].filter(hasFlag).length !== 1)
    throw Error('请指定且仅指定一种验收命令')
  if (hasFlag('stage-gate')) {
    runStageGate()
  } else if (hasFlag('verify-provenance')) {
    const target = argValue('verify-provenance', '')
    if (!target) throw Error('请指定 --verify-provenance <截图/HTML/目录>')
    const res = verifyArtifactProvenance(repoRoot, target, {
      allowDirty: hasFlag('allow-dirty'),
      requireRealBook: true,
      requireVersionedNames: !hasFlag('allow-unversioned-names'),
    })
    console.log(`✅ 验收产物溯源校验通过（共 ${res.checkedCount} 项，匹配 HEAD=${res.expectedHead.slice(0, 12)}）`)
  } else if (hasFlag('review-packet')) {
    signoff(false)
  } else if (hasFlag('check-signoff')) {
    signoff(false)
  } else if (hasFlag('record-human-signoff')) {
    signoff(true)
  } else if (argValue('matrix-dir', '')) {
    auditExistingMatrixDir(argValue('matrix-dir'), outDir)
  } else if (hasFlag('live')) {
    await runLiveAudit(outDir)
  } else {
    console.log('请指定运行模式：--live | --matrix-dir <dir> | --stage-gate --allow-pages <csv> | --check-signoff')
    process.exit(2)
  }
}
