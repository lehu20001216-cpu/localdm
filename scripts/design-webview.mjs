import fs from 'node:fs'
import path from 'node:path'
import { digest } from './design-evidence.mjs'
import { buildVersionedEvidenceFilename } from './provenance.mjs'
import { isSyntheticBookTitle, scanForSyntheticContent } from './real-book-guard.mjs'

const scenes = {
  library: '[data-testid="production-library"]',
  all: '[aria-label="全部剧本"][role="dialog"],.library-index',
  detail: '[data-testid="shelf-detail"]',
  prep: '[data-testid="prep-panel"],.v2-prep',
  wizard: '[data-testid="wizard-title"],.v2-wiz',
  settings: '[data-testid^="settings-nav-"]',
  voice: '.rec .read,[data-testid="voice-recording"]',
  host: '[data-testid="host-reading-column"],.v2-host',
  send: '[data-testid="private-clue-section"]',
  truth: '[data-testid="truth-reveal"],.v2-tru',
}

export function endpoint(value) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):[1-9]\d{0,4}\/?$/.test(value)) throw Error('CDP 仅接受本机 HTTP 端口')
  return new URL(value).origin
}

export async function connectHost(chromium, url, dist) {
  const local = endpoint(url)
  const version = await fetch(local + '/json/version', { redirect: 'error', signal: AbortSignal.timeout(4000) }).then(r => r.json())
  if (!/Edg|WebView/i.test(version.Browser)) throw Error('CDP 目标并非 Edge WebView2')
  const browser = await chromium.connectOverCDP(local, { timeout: 8000 })
  try {
    const deadline = Date.now() + 5000
    let allPages = []
    let pages = []
    while (true) {
      allPages = browser.contexts().flatMap(c => c.pages())
      pages = allPages.filter(p => p.url() === 'https://paletale.local/index.html')
      if (pages.length === 1 || Date.now() >= deadline) break
      await new Promise(r => setTimeout(r, 150))
    }
    if (pages.length !== 1) {
      const urls = allPages.map(p => p.url()).filter(Boolean).join(', ') || '无'
      throw Error(`需要唯一的 LocalDm WebView2 页面（匹配 ${pages.length} 个，全部页面：${urls}）`)
    }
    const page = pages[0]
    await page.waitForFunction(() => window.__paletaleMode === 'shell' && window.chrome?.webview?.postMessage &&
      window.__paletaleContext && document.querySelector('[data-testid="production-app"]'), null, { timeout: 20000 })
    const script = await page.evaluate(() => document.querySelector('script[type="module"][src]')?.getAttribute('src'))
    if (!script || !fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('src="' + script + '"'))
      throw Error('宿主加载的前端入口与当前 dist 不一致')
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    return { browser, page, viewport, version: version.Browser }
  } catch (error) {
    await browser.close()
    throw error
  }
}

export async function assertScene(page, scene) {
  const visible = k => page.locator(scenes[k]).evaluateAll(nodes => nodes.some(el =>
    !el.closest('[inert],[aria-hidden=true],[hidden]') && el.getBoundingClientRect().width > 0 &&
    el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== 'hidden'))
  if (!(await visible(scene))) throw Error('真实窗口未显示指定页面 ' + scene)
  const overlays = { library: ['detail', 'all'], host: ['prep', 'truth', 'send'], settings: ['voice'] }
  for (const k of overlays[scene] ?? []) if (await visible(k)) throw Error('当前窗口仍显示 ' + k)
}

export function catalog(root) {
  const normRoot = path.resolve(root).replaceAll('\\', '/').toLowerCase()
  if (normRoot.includes('/fixtures/synthetic') || normRoot.endsWith('/synthetic')) {
    throw Error(`拒绝读取合成夹具目录：${root}`)
  }
  const dir = path.join(root, 'packages')
  if (!fs.existsSync(dir)) throw Error(`真实剧本包目录缺少 packages：${root}`)
  const books = fs.readdirSync(dir).filter(n => n.endsWith('.json') && !n.endsWith('.flow.json')).map(n => {
    const bytes = fs.readFileSync(path.join(dir, n))
    const parsed = JSON.parse(bytes.toString().replace(/^\uFEFF/, ''))
    const title = parsed.Title
    if (isSyntheticBookTitle(title)) {
      throw Error(`拦截到合成剧本「${title}」(${n})，禁止用于实本验收`)
    }
    const scan = scanForSyntheticContent(parsed)
    if (!scan.ok) {
      throw Error(`剧本包 ${n} 命中合成/占位黑名单：${scan.hits.map(h => h.detail).join('；')}`)
    }
    return { title, hash: digest(bytes) }
  })
  if (!books.length || books.some(b => !b.title) || new Set(books.map(b => b.title)).size !== books.length)
    throw Error('真实包为空、缺标题或同名，无法唯一核对')
  return books
}

export function buildBookDetailFilename(book, index, provenance) {
  const shortTag = String(book?.hash || '').replace(/[^a-f0-9]/gi, '').slice(0, 6).toLowerCase()
  const baseName = `detail-book${index + 1}${shortTag ? `-k${shortTag}` : ''}.png`
  return buildVersionedEvidenceFilename(baseName, provenance)
}

// Only the isolated runner may change the selected book. Regular CDP capture is read-only.
export async function captureBooks(page, root, outDir, preferred, provenance) {
  const books = catalog(root)
  const chosen = books.find(b => b.title === preferred)
  if (!chosen) throw Error('未找到指定对照剧本')
  const cards = page.locator('[data-testid^="shelf-book-"]')
  await page.waitForFunction(n => document.querySelectorAll('[data-testid^="shelf-book-"]').length === n,
    books.length, { timeout: 30000 })
  const results = []
  const ordered = [...books.filter(b => b !== chosen), chosen]
  for (let idx = 0; idx < ordered.length; idx++) {
    const book = ordered[idx]
    const index = await cards.evaluateAll((els, title) => els.findIndex(el =>
      el.getAttribute('aria-label')?.startsWith(title + '，')), book.title)
    if (index < 0) throw Error('真实库缺少剧本 ' + book.hash.slice(0, 10))
    await cards.nth(index).click({ timeout: 5000 })
    await page.waitForFunction(i => document.querySelectorAll('[data-testid^="shelf-book-"]')[i]?.getAttribute('aria-selected') === 'true',
      index, { timeout: 5000 })
    await page.getByTestId('shelf-detail-source').click({ timeout: 5000 })
    await page.waitForFunction(title => document.querySelector('[data-testid="shelf-detail-title"]')?.textContent.trim() === title &&
      document.querySelector('[data-testid="shelf-detail"] [data-testid^="preview-intro-"]'), book.title, { timeout: 12000 })
    await page.evaluate(async () => {
      if (document.fonts) await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const detailPanel = page.getByTestId('shelf-detail')
    const detailBox = await detailPanel.boundingBox()
    if (!detailBox || detailBox.width <= 0 || detailBox.height <= 0) {
      throw Error('剧本详情面板边界盒为空或不可见')
    }
    const vpOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }))
    if (
      detailBox.x < -1 ||
      detailBox.y < -1 ||
      detailBox.x + detailBox.width > vpOverflow.innerWidth + 1 ||
      detailBox.y + detailBox.height > vpOverflow.innerHeight + 1
    ) {
      throw Error(`剧本详情面板超出视口边界: ${JSON.stringify(detailBox)} vs ${vpOverflow.innerWidth}x${vpOverflow.innerHeight}`)
    }
    if (vpOverflow.scrollWidth > vpOverflow.clientWidth + 1) {
      throw Error(`剧本详情页出现横向溢出: ${vpOverflow.scrollWidth} > ${vpOverflow.clientWidth}`)
    }
    const images = await detailPanel.locator('img').evaluateAll(async els =>
      Promise.all(els.map(img => img.decode().then(() => img.naturalWidth > 0, () => false))))
    const file = buildBookDetailFilename(book, idx, provenance)
    await page.screenshot({ path: path.join(outDir, file), scale: 'css' })
    results.push({ packageHash: book.hash, file, images: images.length, failed: images.filter(x => !x).length })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => {
      const detail = document.querySelector('[data-testid="shelf-detail"]')
      return !detail || detail.closest('[aria-hidden=true],[inert],[hidden]') || !detail.offsetWidth
    }, null, { timeout: 4000 })
  }
  fs.writeFileSync(path.join(outDir, 'books.json'), JSON.stringify(results, null, 2))
  if (results.some(b => b.failed)) throw Error('真实素材加载失败，见 books.json')
  return results
}
