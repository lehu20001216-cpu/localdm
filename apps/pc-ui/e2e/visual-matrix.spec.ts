import { expect, test, type Page } from '@playwright/test'
import { installMatrixBridge } from './visual-matrix-bridge'

// 只冻结合成数据的本机 Chromium 画面。含真图的逐本对照留在忽略目录，不能写入基线。
test.use({ trace: 'off', locale: 'zh-CN', deviceScaleFactor: 1 })

const sizes = [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]

async function showProduct(
  page: Page, viewport: { width: number; height: number }, day: boolean, start: 'host' | 'library' | 'truth',
) {
  await page.setViewportSize(viewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.name))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://paletale.local') return route.abort()
    const response = await page.request.get('http://127.0.0.1:4173' + url.pathname + url.search)
    await route.fulfill({ response })
  })
  await installMatrixBridge(page, { start, day })
  await page.goto('https://paletale.local/index.html')
  await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', day ? 'light' : 'dark')
  return errors
}

for (const viewport of sizes) {
  for (const day of [false, true]) {
    const theme = day ? 'light' : 'dark'
    for (const start of ['library', 'host'] as const) {
      const key = [start, theme, viewport.width].join('-')
      test('生产界面静态视觉 / ' + key, async ({ page }) => {
        const errors = await showProduct(page, viewport, day, start)
        if (start === 'library') {
          await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/晨光/)
          await expect(page.getByRole('button', { name: '全部剧本', exact: true })).toBeVisible()
          await expect(page.getByTestId('shelf-detail-source')).toBeEnabled()
          await expect(page.getByTestId('shelf-scene-details')).toContainText('28 环')
        } else {
          await expect(page.getByTestId('current-subtitle')).toContainText('请大家先看看')
          await expect(page.getByTestId('composer')).toBeVisible()
          await expect(page.getByTestId('composer')).toBeInViewport({ ratio: 1 })
        }
        const overflow = await page.evaluate(async () => {
          await document.fonts.ready
          return [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]
        })
        expect(overflow).toEqual([0, 0])
        await expect(page).toHaveScreenshot(key + '.png', {
          animations: 'disabled', caret: 'hide', scale: 'css', maxDiffPixelRatio: 0.0005,
        })
        expect(errors).toEqual([])
      })
    }

    test('复盘横向滚动首中尾及再次进入可达 / ' + theme + '-' + viewport.width, async ({ page }) => {
      const errors = await showProduct(page, viewport, day, 'truth')
      const rail = page.getByRole('group', { name: '复盘环节' })
      const buttons = rail.getByRole('button', { name: /回顾环节/ })
      const directory = page.getByRole('region', { name: '全部环节目录' })
      const checkRail = async () => {
        await expect(buttons).toHaveCount(28)
        for (const index of [0, 13, 27, 0]) {
          const item = buttons.nth(index)
          await item.scrollIntoViewIfNeeded()
          await expect(item).toBeInViewport({ ratio: 0.98 })
          await item.click()
          await expect(directory).toBeVisible()
          await expect(directory.getByRole('button', { name: new RegExp('^第 ' + (index + 1) + ' 环，') })).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(directory).toBeHidden()
        }
      }
      await checkRail()
      const nav = page.getByRole('navigation', { name: '主导航' })
      await nav.getByRole('button', { name: '设置', exact: true }).click()
      await expect(page.getByTestId('settings-title')).toBeVisible()
      await nav.getByRole('button', { name: '主持', exact: true }).click()
      await checkRail()
      expect(errors).toEqual([])
    })
  }
}
