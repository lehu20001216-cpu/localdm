#!/usr/bin/env node
// PR 界面前后对比截图采集与拼图入口脚本。
// 子命令：
//   resolve-pages --files-file <path> [--pages <csv>]
//   validate-books --books-root <dir> [--book <title>]
//   check-cache --dir <dir> --commit <sha> --pages <csv> --pc-viewports <csv> --tablet-viewport <wxh>
//   capture-pc --cdp <url> --books-root <dir> --book <title> --pages <csv> --viewports <csv> --out <dir> --commit <sha> [--branch <name>]
//   capture-rn --rn-web-dir <dir> --tablet-host <url> --books-root <dir> --book <title> --pages <csv> --viewport <wxh> --out <dir> --commit <sha> [--branch <name>]
//   compose --base-dir <dir> --head-dir <dir> --base-sha <sha> --head-sha <sha> --pages <csv> --pc-viewports <csv> --tablet-viewport <wxh> --out <dir> --books-root <dir> [--book <title>] [--pr <num>]

import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectHost } from './design-webview.mjs'
import { stampPngProvenance } from './provenance.mjs'
import {
  FALLBACK_MARKER_BLACKLIST,
  SYNTHETIC_CHARACTER_BLACKLIST,
  SYNTHETIC_SCRIPT_BLACKLIST,
  validateRealBookPackage,
  validateTabletRealBookCatalog,
} from './real-book-guard.mjs'
import {
  DEFAULT_PC_VIEWPORTS,
  DEFAULT_TABLET_VIEWPORT,
  DEMO_BOOK_SOURCE,
  buildBaseProvenance,
  buildSideBySideHtml,
  isCacheComplete,
  isRnDemoPage,
  normalizeViewport,
  pairFilename,
  resolvePagesFromFiles,
  shotFilename,
  stitchAndStampPair,
  verifyShotFile,
} from './pr-shots-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const pcRequire = createRequire(path.join(repoRoot, 'apps/pc-ui/package.json'))

const argv = process.argv.slice(2)
const cmd = argv[0] || ''
const argValue = (name, fallback = '') => {
  const idx = argv.indexOf(`--${name}`)
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback
}
const parseCsv = raw => String(raw || '').split(',').map(s => s.trim()).filter(Boolean)

function expandSpecs(pages, pcViewports, tabletViewport) {
  const specs = []
  for (const pageId of pages) {
    if (pageId.startsWith('pc/')) {
      for (const vp of pcViewports) specs.push({ pageId, viewportTag: vp.tag, width: vp.width, height: vp.height })
    } else if (pageId.startsWith('rn/')) {
      specs.push({ pageId, viewportTag: tabletViewport.tag, width: tabletViewport.width, height: tabletViewport.height })
    }
  }
  return specs
}

function startStaticServer(rootDir) {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.wasm': 'application/wasm',
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath)
      const rootPrefix = (path.resolve(rootDir) + path.sep).toLowerCase()
      if (!path.resolve(filePath).toLowerCase().startsWith(rootPrefix) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html')
      }
      const ext = path.extname(filePath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(filePath).pipe(res)
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, url: `http://127.0.0.1:${addr.port}` })
    })
  })
}

async function scanDomForGuard(page, pageId) {
  const violations = await page.evaluate(({ scriptTerms, charTerms, fallbackTerms }) => {
    const hits = []
    const text = (document.body?.innerText || '').toLowerCase()
    for (const term of scriptTerms) {
      if (text.includes(term.toLowerCase())) hits.push(`命中合成剧本黑名单「${term}」`)
    }
    for (const term of charTerms) {
      if (text.includes(term.toLowerCase())) hits.push(`命中合成角色黑名单「${term}」`)
    }
    for (const term of fallbackTerms) {
      if (text.includes(term.toLowerCase())) hits.push(`命中占位回退黑名单「${term}」`)
    }
    const fallbackDom = document.querySelectorAll('[data-fallback="true"], .av-fallback, .avatar-fallback, .letter-circle, .pg-placeholder, .cover-fallback')
    if (fallbackDom.length) hits.push(`检出占位回退 DOM 节点 ${fallbackDom.length} 处`)
    if (window.__tabletShowcase || window.__tabletParity) {
      hits.push('检测到合成展示模式（__tabletShowcase / __tabletParity）')
    }
    const bodyRect = document.body?.getBoundingClientRect()
    if (!bodyRect || bodyRect.width <= 0 || bodyRect.height <= 0) {
      hits.push('页面渲染区域为空')
    }
    return hits
  }, {
    scriptTerms: [...SYNTHETIC_SCRIPT_BLACKLIST],
    charTerms: [...SYNTHETIC_CHARACTER_BLACKLIST],
    fallbackTerms: [...FALLBACK_MARKER_BLACKLIST],
  })
  if (violations.length) {
    throw Error(`页面 ${pageId} 实本门禁拦截：${violations.join('；')}`)
  }
}

async function waitForStableRender(page) {
  await page.evaluate(async () => {
    if (document.fonts) await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function navigatePcPage(page, pageId) {
  // Always return to clean state when possible
  if (pageId === 'pc/library') {
    await page.keyboard.press('Escape').catch(() => {})
    await waitForStableRender(page)
    return
  }
  if (pageId === 'pc/detail') {
    const detailBtn = page.getByTestId('shelf-detail-source')
    if (await detailBtn.count()) {
      await detailBtn.first().click({ timeout: 5000 })
      await page.getByTestId('shelf-detail-title').waitFor({ timeout: 10000 })
    }
    return
  }
  if (pageId === 'pc/all') {
    const allBtn = page.getByRole('button', { name: /全部/ }).first()
    if (await allBtn.count()) await allBtn.click({ timeout: 5000 })
    return
  }
  if (pageId === 'pc/settings') {
    const btn = page.getByRole('button', { name: /设置/ }).first()
    if (await btn.count()) await btn.click({ timeout: 5000 })
    return
  }
  if (pageId === 'pc/voice') {
    const btn = page.getByRole('button', { name: /设置/ }).first()
    if (await btn.count()) await btn.click({ timeout: 5000 })
    const voiceEntry = page.getByText(/你的声音|声音进阶设置/).first()
    if (await voiceEntry.count()) await voiceEntry.click({ timeout: 5000 })
    return
  }
  // 其他 PC 页若当前不在对应视图，直接等待渲染并如实记录当前宿主画面
  await waitForStableRender(page)
}

async function navigateRnPage(page, pageId) {
  if (pageId === 'rn/lobby') {
    await page.locator('[data-testid="lobby-view"]').first().waitFor({ timeout: 20000 })
    return
  }
  const navMap = {
    'rn/book': '[data-testid="nav-book"]',
    'rn/cards': '[data-testid="nav-cards"]',
    'rn/talk': '[data-testid="nav-talk"]',
    'rn/whisper': '[data-testid="nav-whisper"]',
    'rn/board': '[data-testid="nav-board"]',
    'rn/timeline': '[data-testid="nav-timeline"]',
  }
  const selector = navMap[pageId]
  if (selector) {
    const loc = page.locator(selector).first()
    if (await loc.count()) {
      await loc.click({ timeout: 10000 })
      await waitForStableRender(page)
    } else {
      throw Error(`平板页面 ${pageId} 找不到导航按钮 ${selector}（请确认已连接到真实剧本宿主并进入对应阶段）`)
    }
    return
  }
  await waitForStableRender(page)
}

async function cmdCapturePc() {
  const cdp = argValue('cdp')
  const booksRoot = argValue('books-root')
  const preferredBook = argValue('book', '请将我深埋')
  const pages = parseCsv(argValue('pages'))
  const viewports = parseCsv(argValue('viewports', DEFAULT_PC_VIEWPORTS.join(','))).map(normalizeViewport)
  const outDir = path.resolve(argValue('out'))
  const commit = argValue('commit')
  const branch = argValue('branch', 'detached')
  const distDir = path.resolve(argValue('dist-dir', path.join(repoRoot, 'apps/pc-ui/dist')))

  if (!cdp || !booksRoot || !pages.length || !outDir || !commit) {
    throw Error('capture-pc 缺少必需参数：--cdp --books-root --pages --out --commit')
  }
  const realBook = validateRealBookPackage(booksRoot, preferredBook)
  const bookSource = { title: realBook.bookTitle, packageHash: realBook.packageHash, sourceType: 'real-book' }
  fs.mkdirSync(outDir, { recursive: true })

  const { chromium, expect } = pcRequire('@playwright/test')
  const host = await connectHost(chromium, cdp, distDir)
  try {
    for (const vp of viewports) {
      await host.page.setViewportSize({ width: vp.width, height: vp.height })
      for (const pageId of pages) {
        await navigatePcPage(host.page, pageId)
        await waitForStableRender(host.page)
        await scanDomForGuard(host.page, pageId)
        await expect(host.page.locator('#root > *').first()).toBeVisible()
        const buf = await host.page.screenshot({ scale: 'css', animations: 'disabled', caret: 'hide' })
        const prov = buildBaseProvenance({
          gitHead: commit,
          branch,
          bookSource,
          tool: 'pr-shots:pc',
          viewportTag: vp.tag,
          pageId,
        })
        const outPath = path.join(outDir, shotFilename(pageId, vp.tag))
        fs.writeFileSync(outPath, stampPngProvenance(buf, prov))
        const check = verifyShotFile(outPath, commit)
        if (!check.ok) throw Error(`PC 截图校验失败：${check.reason}`)
        console.log(`PC_SHOT ${pageId} ${vp.tag} ${outPath} sha256=${check.sha256.slice(0, 12)}`)
      }
    }
  } finally {
    await host.browser.close()
  }
}

async function cmdCaptureRn() {
  const rnWebDir = path.resolve(argValue('rn-web-dir'))
  const tabletHostRaw = argValue('tablet-host')
  const booksRoot = argValue('books-root')
  const preferredBook = argValue('book', '请将我深埋')
  const pages = parseCsv(argValue('pages'))
  const vp = normalizeViewport(argValue('viewport', DEFAULT_TABLET_VIEWPORT))
  const outDir = path.resolve(argValue('out'))
  const commit = argValue('commit')
  const branch = argValue('branch', 'detached')
  const forceDemo = argv.includes('--demo')
  const isDemo = forceDemo || (!tabletHostRaw && pages.length > 0 && pages.every(isRnDemoPage))

  if (!rnWebDir || !pages.length || !outDir || !commit) {
    throw Error('capture-rn 缺少必需参数：--rn-web-dir --pages --out --commit')
  }
  if (!fs.existsSync(path.join(rnWebDir, 'index.html'))) {
    throw Error(`平板 Web 导出包缺失：${path.join(rnWebDir, 'index.html')}`)
  }

  let bookSource = DEMO_BOOK_SOURCE
  let tabletOrigin = ''
  if (!isDemo) {
    if (!tabletHostRaw || !booksRoot) {
      throw Error('capture-rn 实本模式缺少必需参数：--tablet-host --books-root')
    }
    const realBook = validateRealBookPackage(booksRoot, preferredBook)
    bookSource = { title: realBook.bookTitle, packageHash: realBook.packageHash, sourceType: 'real-book' }
    tabletOrigin = new URL(tabletHostRaw).origin
    const catalogRes = await fetch(`${tabletOrigin}/tablet/catalog`, {
      headers: { 'X-LocalDm-Device': 'prshots0000000001' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!catalogRes.ok) {
      throw Error(`平板实本宿主 /tablet/catalog 返回 HTTP ${catalogRes.status}`)
    }
    const catalogJson = await catalogRes.json()
    validateTabletRealBookCatalog(catalogJson, realBook)
  }

  fs.mkdirSync(outDir, { recursive: true })
  const srv = await startStaticServer(rnWebDir)
  const { chromium, expect } = pcRequire('@playwright/test')
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      locale: 'zh-CN',
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    const page = await ctx.newPage()
    if (isDemo) {
      const firstSection = pages.find(p => ['rn/book', 'rn/cards', 'rn/talk', 'rn/whisper'].includes(p))?.replace('rn/', '') || 'talk'
      await page.goto(`${srv.url}/?demo=1&stage=inGame&section=${encodeURIComponent(firstSection)}&theme=dark`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="frame-nav"], [data-testid="nav-talk"], [data-testid="nav-board"]').first().waitFor({ timeout: 20000 })
      await waitForStableRender(page)
    } else {
      const serverHostPort = new URL(tabletOrigin).host
      await page.goto(`${srv.url}/?server=${encodeURIComponent(serverHostPort)}&theme=dark`, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('load')
      await waitForStableRender(page)

      // 如果处于选角/大厅且需要进入游戏页，通过真实 UI 点击选择角色或进入大厅
      const needsInGame = pages.some(p => ['rn/book', 'rn/cards', 'rn/talk', 'rn/whisper', 'rn/board', 'rn/timeline'].includes(p))
      if (needsInGame) {
        const hasNav = await page.locator('[data-testid="nav-talk"], [data-testid="nav-board"]').count()
        if (!hasNav) {
          const lobbyView = page.locator('[data-testid="lobby-view"]')
          if (await lobbyView.count()) {
            // 实本大厅保持原样，不伪造状态；若无法自动进入局内页，直接明确报错
            console.warn('提示：当前平板连接到独立实本服务且停留在初始页。')
          }
        }
      }
    }

    for (const pageId of pages) {
      await navigateRnPage(page, pageId)
      await waitForStableRender(page)
      if (!isDemo) {
        await scanDomForGuard(page, pageId)
      }
      await expect(page.locator('#root > *').first()).toBeVisible()
      const buf = await page.screenshot({ animations: 'disabled', caret: 'hide' })
      const prov = buildBaseProvenance({
        gitHead: commit,
        branch,
        bookSource,
        tool: isDemo ? 'pr-shots:rn-demo' : 'pr-shots:rn',
        viewportTag: vp.tag,
        pageId,
        mode: isDemo ? 'demo' : 'real-books',
      })
      const outPath = path.join(outDir, shotFilename(pageId, vp.tag))
      fs.writeFileSync(outPath, stampPngProvenance(buf, prov))
      const check = verifyShotFile(outPath, commit)
      if (!check.ok) throw Error(`平板截图校验失败：${check.reason}`)
      console.log(`RN_SHOT ${pageId} ${vp.tag} ${outPath} sourceType=${isDemo ? 'demo' : 'real-book'} sha256=${check.sha256.slice(0, 12)}`)
    }
    await ctx.close()
  } finally {
    await browser.close()
    srv.server.close()
  }
}

function cmdCompose() {
  const baseDir = path.resolve(argValue('base-dir'))
  const headDir = path.resolve(argValue('head-dir'))
  const baseSha = argValue('base-sha')
  const headSha = argValue('head-sha')
  const pages = parseCsv(argValue('pages'))
  const pcViewports = parseCsv(argValue('pc-viewports', DEFAULT_PC_VIEWPORTS.join(','))).map(normalizeViewport)
  const tabletViewport = normalizeViewport(argValue('tablet-viewport', DEFAULT_TABLET_VIEWPORT))
  const outDir = path.resolve(argValue('out'))
  const booksRoot = argValue('books-root')
  const preferredBook = argValue('book', '请将我深埋')
  const pr = argValue('pr', '')

  if (!baseDir || !headDir || !baseSha || !headSha || !pages.length || !outDir) {
    throw Error('compose 缺少必需参数')
  }
  fs.mkdirSync(outDir, { recursive: true })

  const specs = expandSpecs(pages, pcViewports, tabletViewport)
  const verified = specs.map(spec => {
    const fname = shotFilename(spec.pageId, spec.viewportTag)
    const leftPath = path.join(baseDir, fname)
    const rightPath = path.join(headDir, fname)
    const leftCheck = verifyShotFile(leftPath, baseSha)
    if (!leftCheck.ok) throw Error(`base 截图未通过校验：${leftCheck.reason}`)
    const rightCheck = verifyShotFile(rightPath, headSha)
    if (!rightCheck.ok) throw Error(`head 截图未通过校验：${rightCheck.reason}`)
    const isDemo = leftCheck.provenance.mode === 'demo' || rightCheck.provenance.mode === 'demo'
      || leftCheck.provenance.bookSource?.sourceType === 'demo' || rightCheck.provenance.bookSource?.sourceType === 'demo'
    return { spec, leftPath, rightPath, leftCheck, rightCheck, sourceType: isDemo ? 'demo' : 'real-book' }
  })

  const hasDemo = verified.some(v => v.sourceType === 'demo')
  const hasReal = verified.some(v => v.sourceType === 'real-book')
  const overallSourceType = hasDemo && hasReal ? 'mixed' : hasDemo ? 'demo' : 'real-book'

  let bookSource = DEMO_BOOK_SOURCE
  if (hasReal) {
    if (!booksRoot) throw Error('compose 含实本截图时必须传入 --books-root')
    const realBook = validateRealBookPackage(booksRoot, preferredBook)
    bookSource = { title: realBook.bookTitle, packageHash: realBook.packageHash, sourceType: 'real-book' }
  }

  const pairs = []
  for (const item of verified) {
    const { spec, leftPath, rightPath, sourceType } = item
    const pf = pairFilename(spec.pageId, spec.viewportTag, baseSha, headSha)
    const pairBookSource = sourceType === 'demo' ? DEMO_BOOK_SOURCE : bookSource
    const pairProv = buildBaseProvenance({
      gitHead: headSha,
      branch: pr ? `pr-${pr}` : 'compare',
      bookSource: pairBookSource,
      tool: sourceType === 'demo' ? 'pr-shots:pair-demo' : 'pr-shots:pair',
      viewportTag: spec.viewportTag,
      pageId: spec.pageId,
      mode: sourceType === 'demo' ? 'demo' : 'real-books',
    })
    pairProv.baseSha = baseSha.toLowerCase()
    pairProv.headSha = headSha.toLowerCase()
    const stitched = stitchAndStampPair({
      leftPath,
      rightPath,
      outPath: path.join(outDir, pf),
      provenance: pairProv,
    })
    pairs.push({
      pageId: spec.pageId,
      viewportTag: spec.viewportTag,
      pairFile: pf,
      sourceType,
      samePixels: stitched.samePixels,
      changedPixels: stitched.changedPixels,
      totalPixels: stitched.totalPixels,
      changedRatioPct: stitched.changedRatioPct,
      diffBox: stitched.diffBox,
      leftHash: stitched.leftHash,
      rightHash: stitched.rightHash,
      pairHash: stitched.pairHash,
    })
  }

  const htmlProv = buildBaseProvenance({
    gitHead: headSha,
    branch: pr ? `pr-${pr}` : 'compare',
    bookSource: overallSourceType === 'demo' ? DEMO_BOOK_SOURCE : bookSource,
    tool: overallSourceType === 'demo' ? 'pr-shots:html-demo' : 'pr-shots:html',
    viewportTag: 'multi',
    pageId: pages.join(','),
    mode: overallSourceType === 'demo' ? 'demo' : 'real-books',
  })
  htmlProv.baseSha = baseSha.toLowerCase()
  htmlProv.headSha = headSha.toLowerCase()
  htmlProv.sourceType = overallSourceType

  const htmlPath = path.join(outDir, 'compare.html')
  fs.writeFileSync(htmlPath, buildSideBySideHtml({
    pr,
    baseSha,
    headSha,
    bookSource,
    sourceType: overallSourceType,
    pairs,
    provenance: htmlProv,
  }), 'utf8')

  const summaryPath = path.join(outDir, 'summary.json')
  fs.writeFileSync(summaryPath, JSON.stringify({
    pr,
    baseSha,
    headSha,
    sourceType: overallSourceType,
    bookSource,
    htmlPath,
    pairs,
    generatedAt: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8')

  console.log(JSON.stringify({ htmlPath, summaryPath, sourceType: overallSourceType, pairCount: pairs.length }, null, 2))
}

try {
  if (cmd === 'resolve-pages') {
    const filesFile = argValue('files-file')
    const rawFiles = filesFile ? fs.readFileSync(filesFile, 'utf8').split(/\r?\n/) : []
    const explicitPages = parseCsv(argValue('pages'))
    console.log(JSON.stringify(resolvePagesFromFiles(rawFiles, { explicitPages })))
  } else if (cmd === 'validate-books') {
    const res = validateRealBookPackage(argValue('books-root'), argValue('book', '请将我深埋'))
    console.log(JSON.stringify(res))
  } else if (cmd === 'check-cache') {
    const pages = parseCsv(argValue('pages'))
    const pcViewports = parseCsv(argValue('pc-viewports', DEFAULT_PC_VIEWPORTS.join(','))).map(normalizeViewport)
    const tabletViewport = normalizeViewport(argValue('tablet-viewport', DEFAULT_TABLET_VIEWPORT))
    const specs = expandSpecs(pages, pcViewports, tabletViewport)
    const ok = isCacheComplete(argValue('dir'), argValue('commit'), specs)
    console.log(ok ? 'HIT' : 'MISS')
  } else if (cmd === 'capture-pc') {
    await cmdCapturePc()
  } else if (cmd === 'capture-rn') {
    await cmdCaptureRn()
  } else if (cmd === 'compose') {
    cmdCompose()
  } else {
    console.error('未知子命令：' + cmd)
    process.exit(2)
  }
} catch (err) {
  console.error(err?.message || String(err))
  process.exit(1)
}
