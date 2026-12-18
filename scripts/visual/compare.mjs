import { createServer } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(resolve('apps/pc-ui/package.json'))
const { default: pixelmatch } = await import(pathToFileURL(resolve('apps/pc-ui/node_modules/pixelmatch/index.js')).href)
const { chromium } = await import(pathToFileURL(resolve('apps/pc-ui/node_modules/playwright/index.mjs')).href)
const { PNG } = require('pngjs')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k.startsWith('--')) {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) {
        args[k.slice(2)] = 'true'
      } else {
        args[k.slice(2)] = next
        i++
      }
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const actualDir = resolve(args['actual-dir'] ?? 'artifacts/visual-actual')
const baselineDir = resolve(args['baseline-dir'] ?? 'apps/pc-ui/visual-baselines/real')
const diffDir = resolve(args['diff-dir'] ?? 'artifacts/visual-diff')
const threshold = Number(args.threshold ?? 0.1)
const maxDiffPct = Number(args['max-diff-pct'] ?? 0.5)
const ratiosOnly = args['ratios-only'] === 'true'
const verifyOnly = args['verify-only'] === 'true'

const matrixThemes = ['dark', 'light']
const matrixSizes = ['1200x800', '1440x900', 'max']
const matrixZooms = ['100', '125']
const matrixPages = ['library', 'host']
const expectedFiles = []
for (const theme of matrixThemes) {
  for (const size of matrixSizes) {
    for (const zoom of matrixZooms) {
      for (const page of matrixPages) {
        expectedFiles.push(`${theme}-${size}-z${zoom}-${page}.png`)
      }
    }
  }
}
expectedFiles.sort()

let failed = 0

// 1. 真 WebView2 24 场景矩阵完整性与像素比对
if (!ratiosOnly) {
  if (!existsSync(actualDir)) {
    console.error(`Actual directory not found: ${actualDir}`)
    process.exit(1)
  }
  if (!verifyOnly && !existsSync(baselineDir)) {
    console.error(`Baseline directory not found: ${baselineDir}`)
    process.exit(1)
  }

  mkdirSync(diffDir, { recursive: true })

  const actualFiles = readdirSync(actualDir).filter(f => f.toLowerCase().endsWith('.png')).sort()
  const actualSet = new Set(actualFiles)
  for (const expected of expectedFiles) {
    if (!actualSet.has(expected)) {
      console.error(`[FAIL] missing actual screenshot: ${expected}`)
      failed++
    }
  }
  const expectedSet = new Set(expectedFiles)
  for (const extra of actualFiles) {
    if (!expectedSet.has(extra)) {
      console.error(`[FAIL] unexpected actual screenshot: ${extra}`)
      failed++
    }
  }

  if (verifyOnly) {
    const sizeDims = new Map()
    for (const file of expectedFiles) {
      const actualPath = join(actualDir, file)
      if (!existsSync(actualPath)) continue
      const png = PNG.sync.read(readFileSync(actualPath))
      if (png.width <= 0 || png.height <= 0) {
        console.error(`[FAIL] ${file}: invalid dimensions ${png.width}x${png.height}`)
        failed++
        continue
      }
      const pairKey = file.replace(/^(dark|light)-/, '')
      const prev = sizeDims.get(pairKey)
      if (prev && (prev.width !== png.width || prev.height !== png.height)) {
        console.error(`[FAIL] ${file}: dark/light dimension mismatch ${png.width}x${png.height} vs ${prev.width}x${prev.height}`)
        failed++
      } else if (!prev) {
        sizeDims.set(pairKey, { width: png.width, height: png.height })
      }
      console.log(`[PASS] ${file}: verified ${png.width}x${png.height}`)
    }
  } else {
    const baselineFiles = readdirSync(baselineDir).filter(f => f.toLowerCase().endsWith('.png')).sort()
    const baselineSet = new Set(baselineFiles)
    for (const expected of expectedFiles) {
      if (!baselineSet.has(expected)) {
        console.error(`[FAIL] missing baseline screenshot: ${expected}`)
        failed++
      }
    }
    for (const extra of baselineFiles) {
      if (!expectedSet.has(extra)) {
        console.error(`[FAIL] unexpected baseline screenshot: ${extra}`)
        failed++
      }
    }

    for (const file of expectedFiles) {
      const actualPath = join(actualDir, file)
      const baselinePath = join(baselineDir, file)
      if (!existsSync(actualPath) || !existsSync(baselinePath)) continue

      const actualPng = PNG.sync.read(readFileSync(actualPath))
      const baselinePng = PNG.sync.read(readFileSync(baselinePath))

      if (actualPng.width !== baselinePng.width || actualPng.height !== baselinePng.height) {
        console.error(
          `[FAIL] ${file}: size mismatch actual=${actualPng.width}x${actualPng.height} baseline=${baselinePng.width}x${baselinePng.height}`
        )
        failed++
        continue
      }

      const { width, height } = actualPng
      const diffPng = new PNG({ width, height })
      const diffPixels = pixelmatch(actualPng.data, baselinePng.data, diffPng.data, width, height, {
        threshold
      })
      const totalPixels = width * height
      const diffPct = (diffPixels / totalPixels) * 100

      if (diffPixels > 0) {
        writeFileSync(join(diffDir, `${basename(file, '.png')}.diff.png`), PNG.sync.write(diffPng))
      }

      if (diffPct > maxDiffPct) {
        console.error(`[FAIL] ${file}: diff=${diffPixels}/${totalPixels} (${diffPct.toFixed(3)}% > ${maxDiffPct}%)`)
        failed++
      } else {
        console.log(`[PASS] ${file}: diff=${diffPixels}/${totalPixels} (${diffPct.toFixed(3)}%)`)
      }
    }
  }
}

// 2. Playwright mock：3 种视口下 5 个比例 + 剧本库大海报占比 + 窄屏 9 环章节条防截断
const distDir = resolve('apps/pc-ui/dist')
if (!existsSync(join(distDir, 'index.html'))) {
  console.error(`Dist index.html not found: ${join(distDir, 'index.html')}. Run npm run build first.`)
  process.exit(1)
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
}

const server = createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0]
  const safeRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
  const filePath = resolve(distDir, safeRel)
  if (!filePath.startsWith(distDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404)
    res.end('Not found')
    return
  }
  const ext = extname(filePath).toLowerCase()
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] ?? 'application/octet-stream' })
  res.end(readFileSync(filePath))
})

await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const address = server.address()
const baseUrl = `http://127.0.0.1:${address.port}`

const ratioTargets = [
  { key: 'subtitleFontRatio', label: '主字幕字号/高', target: 0.040 },
  { key: 'chapterTitleRatio', label: '章节标题/高', target: 0.051 },
  { key: 'subtitleMaxWidthRatio', label: '字幕最大宽/宽', target: 0.54 },
  { key: 'callBtnRatio', label: '呼叫键直径/高', target: 0.093 },
  { key: 'reelHeightRatio', label: '章节条高/高', target: 0.080 }
]
const tolerance = 0.08

const viewports = [
  { name: '1200x800', width: 1200, height: 800 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1032', width: 1920, height: 1032 }
]

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      const res = await page.request.get(baseUrl + u.pathname + u.search)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === baseUrl) {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  await page.addInitScript(() => {
    const epoch = '11111111-1111-4111-8111-111111111111'
    let revision = 1
    const libraryRows = [
      { key: { packageId: 'script-01', packageVersion: '1.0', identity: 'h1' }, title: '示例剧目一', playerCount: 6, canStart: true },
      { key: { packageId: 'script-02', packageVersion: '1.0', identity: 'h2' }, title: '示例剧目二', playerCount: 5, canStart: true },
      { key: { packageId: 'script-03', packageVersion: '1.0', identity: 'h3' }, title: '示例剧目三', playerCount: 4, canStart: false },
      { key: { packageId: 'script-04', packageVersion: '1.0', identity: 'h4' }, title: '示例剧目四', playerCount: 6, canStart: true }
    ]
    const state = {
      page: 'host',
      session: {
        hasSession: true,
        sessionId: 'sess-1',
        revision: 1,
        state: 'Running',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
          { number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '46%' },
          { number: 4, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' },
          { number: 5, title: '第二轮搜证', isCurrent: false, isPast: false, status: '未开始' },
          { number: 6, title: '投票', isCurrent: false, isPast: false, status: '未开始' },
          { number: 7, title: '揭秘', isCurrent: false, isPast: false, status: '未开始' }
        ],
        conditions: [],
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '进入公开讨论', enabled: true },
          { command: 'session.release', label: '发地点甲的卡', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true }
        ]
      },
      host: {
        isBusy: false,
        isGenerating: false,
        isSpeaking: false,
        canSend: true,
        dictationAvailable: true,
        isListening: false,
        dictationHint: '',
        inputText: '',
        status: '就绪',
        contextUsage: '上下文 41%',
        pendingCorrection: null,
        messages: [
          { id: 'm1', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '', canReplay: true },
          { id: 'm2', author: '玩家', text: '我先搜地点甲和地点乙可以吗？', speechState: 'None', speechNote: '', canReplay: false },
          { id: 'm3', author: 'DM', text: '可以，地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。', speechState: 'Done', speechNote: '', canReplay: true }
        ],
        actions: [],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false
      },
      setup: {
        modelId: 'claude/sonnet-5.5',
        voiceId: 'zh-CN-XiaoxiaoNeural',
        autoRead: false,
        lightTheme: false,
        zoom: 1,
        contextTokens: 32768,
        busy: false,
        discovering: false,
        status: '已保存',
        models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] }],
        voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' }],
        chatWidth: 'Wide',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '',
        flowPrompt: '',
        canExportLogs: true
      },
      wizard: null,
      tablet: {
        running: true,
        summary: '已加入 5 / 6：一号位、二号位、三号位、四号位、六号位',
        status: '已开',
        error: null,
        localUrl: 'http://192.168.1.20:5180',
        joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
        addresses: ['http://192.168.1.20:5180'],
        selectedAddress: 'http://192.168.1.20:5180',
        roles: [],
        grantStatus: ''
      }
    }

    const defaultPhases = structuredClone(state.session.phases)
    const defaultActions = structuredClone(state.session.actions)
    const worstPhases = [
      { number: 1, title: '序幕开场背景宣读', isCurrent: false, isPast: true, status: '已完成' },
      { number: 2, title: '全员领本安静阅读', isCurrent: false, isPast: true, status: '已完成' },
      { number: 3, title: '首轮自我介绍陈述', isCurrent: false, isPast: true, status: '已完成' },
      { number: 4, title: '第一轮现场搜证期', isCurrent: true, isPast: false, status: '46%' },
      { number: 5, title: '公开情报集中讨论', isCurrent: false, isPast: false, status: '未开始' },
      { number: 6, title: '第二轮深入搜证期', isCurrent: false, isPast: false, status: '未开始' },
      { number: 7, title: '终局推理对质辩论', isCurrent: false, isPast: false, status: '未开始' },
      { number: 8, title: '全员纸笔匿名投票', isCurrent: false, isPast: false, status: '未开始' },
      { number: 9, title: '真相揭秘与复盘页', isCurrent: false, isPast: false, status: '未开始' }
    ]

    const listeners = new Set()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__setWorstPhases', {
      value: on => {
        state.session.phases = on ? structuredClone(worstPhases) : structuredClone(defaultPhases)
        state.session.phaseTitle = on ? '第一轮现场搜证期' : '第一轮搜证'
        emitSnapshot()
      }
    })
    Object.defineProperty(window, '__setNoAdvance', {
      value: on => {
        state.session.actions = on
          ? defaultActions.filter(a => a.command !== 'session.advance')
          : structuredClone(defaultActions)
        emitSnapshot()
      }
    })
    Object.defineProperty(window, '__setLongLibraryTitle', {
      value: title => {
        libraryRows[0].title = title
        emitSnapshot()
      }
    })
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type, fn) => listeners.add(fn),
          removeEventListener: (_type, fn) => listeners.delete(fn),
          postMessage: req => {
            const reply = (data, pushSnapshot = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data }
                })
                listeners.forEach(fn => fn(msg))
                if (pushSnapshot) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') return reply(structuredClone(state))
            if (req.command === 'library.list') return reply(libraryRows)
            if (req.command === 'library.preview') {
              return reply({ key: req.payload, title: '示例剧目一', playerCount: 6, canStart: true, materialCount: 48, synopsis: '合成简介', roles: [], phases: [] })
            }
            if (req.command === 'nav.library') state.page = 'library'
            else if (req.command === 'nav.host') state.page = 'host'
            reply({ accepted: true, command: req.command }, true)
          }
        }
      },
      writable: false
    })
  })

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.fy-now').waitFor({ state: 'visible' })

  const waitForFrameSettle = async () => {
    await page.evaluate(async () => {
      if (document.fonts) await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
  }

  console.log('\n--- 比例实测（Playwright mock，允许 ±8%）---')
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await page.waitForFunction(w => window.innerWidth === w, vp.width)
    await waitForFrameSettle()
    const m = await page.evaluate(() => {
      const now = document.querySelector('.fy-now')
      const stack = document.querySelector('.fy-now-stack')
      const ch = document.querySelector('.fy-chapter h1')
      const btn = document.querySelector('.fy-call-btn')
      const reel = document.querySelector('.fy-reel')
      return {
        subtitleFontRatio: parseFloat(getComputedStyle(now).fontSize) / window.innerHeight,
        chapterTitleRatio: parseFloat(getComputedStyle(ch).fontSize) / window.innerHeight,
        subtitleMaxWidthRatio: stack.getBoundingClientRect().width / window.innerWidth,
        callBtnRatio: btn.getBoundingClientRect().width / window.innerHeight,
        reelHeightRatio: reel.getBoundingClientRect().height / window.innerHeight
      }
    })
    console.log(`[${vp.name}]`)
    for (const r of ratioTargets) {
      const actual = m[r.key]
      const relErr = Math.abs(actual - r.target) / r.target
      const ok = relErr <= tolerance
      if (!ok) failed++
      const tag = ok ? 'PASS' : 'FAIL'
      console.log(`  [${tag}] ${r.label}: actual=${actual.toFixed(4)} target=${r.target.toFixed(3)} diff=${((actual - r.target) / r.target * 100).toFixed(2)}%`)
    }
  }

  // 检查最大化 1920x1032 剧本库大海报占比 >= 72% 与 18 字长标题不截断
  await page.setViewportSize({ width: 1920, height: 1032 })
  await page.evaluate(() => window.__setLongLibraryTitle('合成演示剧目：雾夜钟楼长标题排版验证'))
  await page.getByRole('button', { name: '剧本库', exact: true }).click()
  await page.locator('.fy-poster.big').waitFor({ state: 'visible' })
  await waitForFrameSettle()
  const libCheck = await page.evaluate(() => {
    const wall = document.querySelector('.fy-posters')
    const big = document.querySelector('.fy-poster.big')
    const title = big.querySelector('.fy-poster-t')
    const wallH = wall.getBoundingClientRect().height
    const bigH = big.getBoundingClientRect().height
    const titleClipped = title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1
    return { wallH, bigH, ratio: bigH / wallH, titleClipped, titleText: title.textContent?.trim() ?? '' }
  })
  const libOk = libCheck.ratio >= 0.72 && !libCheck.titleClipped
  if (!libOk) failed++
  console.log(`[${libOk ? 'PASS' : 'FAIL'}] 1920x1032 剧本库大海报/可用高: ${libCheck.bigH.toFixed(1)}/${libCheck.wallH.toFixed(1)} = ${(libCheck.ratio * 100).toFixed(1)}% (要求 >= 72%), 长标题截断=${libCheck.titleClipped}`)

  // 检查 960x640 (1200@1.25x) 下 9 环章节条、祖先裁切、呼叫区防重叠、场控入口、无 advance 保护
  await page.getByRole('button', { name: '主持', exact: true }).click()
  await page.setViewportSize({ width: 960, height: 640 })
  await page.evaluate(() => {
    window.__setWorstPhases(true)
    window.__setNoAdvance(false)
  })
  await page.locator('.fy-fr.done.is-compact').first().waitFor({ state: 'visible' })
  await waitForFrameSettle()
  const reelCheck = await page.evaluate(() => {
    const checkClippedByAncestors = el => {
      if (!el) return { missing: true, clipped: true }
      const rect = el.getBoundingClientRect()
      if (rect.left < -1 || rect.top < -1 || rect.right > window.innerWidth + 1 || rect.bottom > window.innerHeight + 1) {
        return { missing: false, clipped: true, reason: 'viewport' }
      }
      let parent = el.parentElement
      while (parent && parent !== document.documentElement) {
        const cs = getComputedStyle(parent)
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const pr = parent.getBoundingClientRect()
          if (rect.left < pr.left - 1 || rect.right > pr.right + 1 || rect.top < pr.top - 1 || rect.bottom > pr.bottom + 1) {
            return { missing: false, clipped: true, reason: parent.className || parent.tagName }
          }
        }
        parent = parent.parentElement
      }
      return { missing: false, clipped: false }
    }

    const compact = [...document.querySelectorAll('.fy-fr.done.is-compact')].map(el => el.getBoundingClientRect().width)
    const curTitle = document.querySelector('.fy-fr.cur .fy-fr-title')
    const nextTitle = document.querySelector('.fy-fr.next .fy-fr-title')
    const curSelfClipped = curTitle.scrollWidth > curTitle.clientWidth + 1 || curTitle.scrollHeight > curTitle.clientHeight + 1
    const nextSelfClipped = nextTitle.scrollWidth > nextTitle.clientWidth + 1 || nextTitle.scrollHeight > nextTitle.clientHeight + 1
    const curAncestor = checkClippedByAncestors(curTitle)
    const nextAncestor = checkClippedByAncestors(nextTitle)
    const nowAncestor = checkClippedByAncestors(document.querySelector('.fy-now'))
    const callBtnAncestor = checkClippedByAncestors(document.querySelector('.fy-call-btn'))

    const callDockRect = document.querySelector('.fy-call-dock').getBoundingClientRect()
    const reelRect = document.querySelector('.fy-reel').getBoundingClientRect()
    const stageScrollRect = document.querySelector('.fy-stage-scroll').getBoundingClientRect()
    const chapterRect = document.querySelector('.fy-chapter').getBoundingClientRect()
    const navRect = document.querySelector('.app-nav').getBoundingClientRect()
    const actionsBtns = [...document.querySelectorAll('.app-actions button')].filter(b => b.offsetParent !== null)
    const firstActionLeft = actionsBtns.length > 0 ? Math.min(...actionsBtns.map(b => b.getBoundingClientRect().left)) : window.innerWidth
    const topbarOverlaps = navRect.right > firstActionLeft + 1
    const callOverlapsReel = callDockRect.bottom > reelRect.top + 1
    const stageOverlapsCall = stageScrollRect.bottom > callDockRect.top + 1
    const chapterOverlapsStage = chapterRect.bottom > stageScrollRect.top + 1

    return {
      compactCount: compact.length,
      maxCompactWidth: Math.max(...compact),
      curSelfClipped,
      nextSelfClipped,
      curAncestorClipped: curAncestor.clipped,
      nextAncestorClipped: nextAncestor.clipped,
      nowAncestorClipped: nowAncestor.clipped,
      callBtnAncestorClipped: callBtnAncestor.clipped,
      topbarOverlaps,
      callOverlapsReel,
      stageOverlapsCall,
      chapterOverlapsStage
    }
  })
  const reelOk = reelCheck.compactCount === 3 &&
    reelCheck.maxCompactWidth <= 53 &&
    !reelCheck.curSelfClipped &&
    !reelCheck.nextSelfClipped &&
    !reelCheck.curAncestorClipped &&
    !reelCheck.nextAncestorClipped &&
    !reelCheck.nowAncestorClipped &&
    !reelCheck.callBtnAncestorClipped &&
    !reelCheck.topbarOverlaps &&
    !reelCheck.callOverlapsReel &&
    !reelCheck.stageOverlapsCall &&
    !reelCheck.chapterOverlapsStage
  if (!reelOk) failed++
  console.log(`[${reelOk ? 'PASS' : 'FAIL'}] 960x640(1200@1.25x) 9环章节条与防重叠: 窄格=${reelCheck.compactCount}个(最大宽${reelCheck.maxCompactWidth.toFixed(1)}px), 自截断(cur/next)=${reelCheck.curSelfClipped}/${reelCheck.nextSelfClipped}, 祖先裁切(cur/next/now/call)=${reelCheck.curAncestorClipped}/${reelCheck.nextAncestorClipped}/${reelCheck.nowAncestorClipped}/${reelCheck.callBtnAncestorClipped}, 重叠(topbar/call-reel/stage-call/ch-stage)=${reelCheck.topbarOverlaps}/${reelCheck.callOverlapsReel}/${reelCheck.stageOverlapsCall}/${reelCheck.chapterOverlapsStage}`)

  // 窄屏下「场控」入口可见可点并能展开 Sheet
  const stageBtn = page.getByRole('button', { name: /场控/ })
  const stageBtnVisible = await stageBtn.isVisible()
  const stageBtnEnabled = await stageBtn.isEnabled()
  let sheetWorks = false
  if (stageBtnVisible && stageBtnEnabled) {
    await stageBtn.click()
    const sheet = page.getByRole('dialog', { name: '场控' })
    await sheet.waitFor({ state: 'visible', timeout: 5000 })
    const releaseVisible = await sheet.getByRole('button', { name: '发地点甲的卡' }).isVisible()
    sheetWorks = releaseVisible
    await page.getByRole('button', { name: '关闭场控' }).click()
    await sheet.waitFor({ state: 'hidden', timeout: 5000 })
  }
  const narrowControlOk = stageBtnVisible && stageBtnEnabled && sheetWorks
  if (!narrowControlOk) failed++
  console.log(`[${narrowControlOk ? 'PASS' : 'FAIL'}] 960x640 窄屏「场控」入口: visible=${stageBtnVisible}, enabled=${stageBtnEnabled}, sheetWorks=${sheetWorks}`)

  // 无 advance 时下一环仍保留 .next 且不截断
  await page.evaluate(() => window.__setNoAdvance(true))
  await page.waitForFunction(() => document.querySelectorAll('.fy-enter-pill').length === 0)
  await waitForFrameSettle()
  const noAdvCheck = await page.evaluate(() => {
    const enterCount = document.querySelectorAll('.fy-enter-pill').length
    const nextTitle = document.querySelector('.fy-fr.next .fy-fr-title')
    if (!nextTitle) return { enterCount, hasNext: false, clipped: true }
    const clipped = nextTitle.scrollWidth > nextTitle.clientWidth + 1 || nextTitle.scrollHeight > nextTitle.clientHeight + 1
    return { enterCount, hasNext: true, clipped }
  })
  const noAdvOk = noAdvCheck.enterCount === 0 && noAdvCheck.hasNext && !noAdvCheck.clipped
  if (!noAdvOk) failed++
  console.log(`[${noAdvOk ? 'PASS' : 'FAIL'}] 无 advance 时下一环标题保护: enterCount=${noAdvCheck.enterCount}, hasNext=${noAdvCheck.hasNext}, clipped=${noAdvCheck.clipped}`)
} finally {
  await browser.close()
  server.close()
}

// 3. 文字抗锯齿诊断指标（真窗口 1440x900 缩放 1.0 夜场与日场主字幕区彩色边像素；仅诊断，不当失败条件）
console.log('\n--- 文字抗锯齿诊断指标（1440x900 z100 主字幕区彩色边像素）---')
for (const name of ['dark-1440x900-z100-host.png', 'light-1440x900-z100-host.png']) {
  const candidate = existsSync(join(actualDir, name)) ? join(actualDir, name) : join(baselineDir, name)
  if (!existsSync(candidate)) {
    console.log(`[DIAG] ${name}: 未找到截图，跳过`)
    continue
  }
  const png = PNG.sync.read(readFileSync(candidate))
  const x0 = Math.round(png.width * 0.14)
  const x1 = Math.round(png.width * 0.72)
  const y0 = Math.round(png.height * 0.34)
  const y1 = Math.round(png.height * 0.68)
  let colorFringePixels = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * png.width + x) * 4
      const r = png.data[idx]
      const g = png.data[idx + 1]
      const b = png.data[idx + 2]
      const maxC = Math.max(r, g, b)
      const minC = Math.min(r, g, b)
      if (maxC - minC > 40 && maxC > 120) colorFringePixels++
    }
  }
  const note = colorFringePixels === 0 ? ' (警告：为 0，若系统关闭 ClearType 属预期)' : ''
  console.log(`[DIAG] ${name}: 彩色边像素=${colorFringePixels} (扫描区域 x=${x0}..${x1}, y=${y0}..${y1})${note}`)
}

if (failed > 0) {
  console.error(`\nVisual comparison/ratio checks failed: ${failed} issue(s).`)
  process.exit(1)
}

console.log('\nVisual comparison and ratio checks passed.')
