import { expect, test, type Page } from '@playwright/test'
import { installMatrixBridge } from './visual-matrix-bridge'
import { assertNoHorizontalOverflow, waitForLayoutSettle } from './helpers/geometry'

// 每一屏在常见窗口里都不横向溢出，看得见的按钮都能滚到、不被别的东西盖住。
// 点了以后做什么由 vitest 管；长得像不像设计稿由并排图管。
test.use({ trace: 'off', locale: 'zh-CN' })
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

const SIZES = [[1920, 1032], [1536, 816], [1366, 768], [1180, 820], [768, 1024], [640, 480]] as const

async function open(page: Page, [width, height]: readonly [number, number], start: 'library' | 'wizard' | 'prep' | 'host' | 'truth', truthBody?: string) {
  await page.setViewportSize({ width, height })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://paletale.local') return route.abort()
    const got = await page.request.get('http://127.0.0.1:4173' + url.pathname + url.search)
    await route.fulfill({ status: got.status(), headers: got.headers(), body: await got.body() })
  })
  await installMatrixBridge(page, { start, day: start === 'library', truthBody })
  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  return errors
}

/** 用滚轮把每个能点的东西滚出来，看它中心点上是不是它自己。 */
async function check(page: Page, where: string) {
  await waitForLayoutSettle(page)
  await assertNoHorizontalOverflow(page)
  const left = () => page.evaluate(() => {
    const seen = ((window as unknown as { __seen?: WeakSet<Element> }).__seen ??= new WeakSet())
    const root = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].at(-1) ?? document.body
    const missing: { name: string; x: number; y: number; dx: number; dy: number }[] = []
    for (const el of root.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, [role=slider]')) {
      if (seen.has(el) || el.closest('[aria-hidden=true], [inert]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const box = el.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      const hit = document.elementFromPoint(x, y)
      if (hit && (el.closest('label') ?? el).contains(hit)) { seen.add(el); continue }
      let scroller = el.parentElement
      while (scroller && !(/auto|scroll/.test(getComputedStyle(scroller).overflow) && (scroller.scrollHeight > scroller.clientHeight + 1 || scroller.scrollWidth > scroller.clientWidth + 1))) scroller = scroller.parentElement
      const view = (scroller ?? document.documentElement).getBoundingClientRect()
      const cx = view.left + view.width / 2, cy = view.top + view.height / 2
      missing.push({ name: `${el.getAttribute('aria-label') ?? (el.textContent?.trim() || el.id || el.tagName)}，那里是 ${hit?.className || hit?.tagName || '窗口外'}`, x: cx, y: cy, dx: x - cx, dy: y - cy })
    }
    return missing
  })
  let missing = await left()
  for (let step = 0; missing.length && step < 40; step++) {
    const { x, y, dx, dy } = missing[0]
    await page.mouse.move(x, y)
    await page.mouse.wheel(dx, dy)
    await waitForLayoutSettle(page)
    const next = await left()
    if (next.length === missing.length && step > 6 && next[0].dy === missing[0].dy && next[0].dx === missing[0].dx) break
    missing = next
  }
  expect(missing.map(item => item.name), where).toEqual([])
}

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true }).click()

for (const size of SIZES) {
  const at = size.join('x')

  test(`书架、铺开、原件各分区、设置各分区都够得着 / ${at}`, async ({ page }) => {
    const errors = await open(page, size, 'library')
    await expect(page.getByRole('listbox', { name: '剧本架' })).toBeVisible()
    await assertNoHorizontalOverflow(page)

    await page.getByRole('button', { name: '看原件' }).click()
    const tabs = page.getByRole('tab')
    await expect(tabs.first()).toBeVisible()
    for (let k = 0; k < await tabs.count(); k++) {
      await tabs.nth(k).click()
      await expect(tabs.nth(k)).toHaveAttribute('aria-selected', 'true')
      await check(page, `原件 ${await tabs.nth(k).textContent()}`)
    }

    // 开着原件直接点顶栏，一下就走
    await nav(page, '设置')
    await expect(page.getByTestId('v3-settings')).toBeVisible()
    for (const section of ['preset', 'host', 'dictation', 'appearance', 'tablet', 'prompts', 'diagnostics']) {
      await page.getByTestId(`settings-nav-${section}`).click()
      await check(page, `设置 ${section}`)
    }
    await nav(page, '剧本')
    await expect(page.getByRole('listbox', { name: '剧本架' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test(`主持台和它的弹层都够得着 / ${at}`, async ({ page }) => {
    const errors = await open(page, size, 'host')
    const stage = page.getByTestId('v3-host')
    await expect(stage).toContainText('请大家先看看')
    await expect(page.getByPlaceholder('叫主持人')).toBeInViewport({ ratio: 1 })
    await check(page, '主持台')

    await page.getByRole('button', { name: '这一局' }).click()
    await check(page, '这一局')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /主持模型/ }).first().click()
    await check(page, '主持模型')
    await page.keyboard.press('Escape')
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
  })

  test(`导入第一步都够得着 / ${at}`, async ({ page }) => {
    const errors = await open(page, size, 'wizard')
    await expect(page.getByRole('button', { name: /选文件夹|选择文件夹/ }).first()).toBeVisible()
    await check(page, '导入')
    expect(errors).toEqual([])
  })

  test(`入座页都够得着 / ${at}`, async ({ page }) => {
    const errors = await open(page, size, 'prep')
    await expect(page.getByTestId('v3-lobby')).toBeVisible()
    await check(page, '入座页')
    expect(errors).toEqual([])
  })

  test(`真相一段段翻到底，最后一句不被底栏盖住 / ${at}`, async ({ page }) => {
    const last = '最后一句说完了。'
    const errors = await open(page, size, 'truth', Array.from({ length: 40 }, (_, k) => `第 ${k + 1} 段，用来占地方的长文字，读到这里还没有结束。`).join('\n\n') + `\n\n${last}`)
    await expect(page.getByRole('region', { name: '真相', exact: true })).toBeVisible()
    await check(page, '真相')
    for (let k = 0; k < 40; k++) await page.keyboard.press('ArrowRight')
    const end = page.getByText(last)
    await expect(end).toBeInViewport({ ratio: 1 })
    await waitForLayoutSettle(page)
    expect(await end.evaluate(el => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.left + 8, box.top + box.height / 2)) })).toBe(true)
    await expect(page.getByRole('button', { name: '下一段' })).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
