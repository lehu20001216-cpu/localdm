import { expect, test } from '@playwright/test'
import { installMatrixBridge } from './visual-matrix-bridge'

// 固定长文仅用于复现浏览器裁切，不读剧本，也不作为视觉交付证据。
const truthBody = Array.from({ length: 18 }, (_, index) =>
  '测试段落 ' + (index + 1) + '。' + '这一段用来核对复盘读到文末的时候，字句不会被滚动边界或播控条压住。'.repeat(3),
).join('\n')

test.use({ trace: 'off', locale: 'zh-CN' })

for (const viewport of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test('复盘全文滚至文末时末段完整露出且避让播控 / ' + viewport.width, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize(viewport)
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://paletale.local') return route.abort()
      const response = await page.request.get('http://127.0.0.1:4173' + url.pathname + url.search)
      await route.fulfill({ response })
    })
    await installMatrixBridge(page, { start: 'recap', day: viewport.width === 1366, truthBody })
    await page.goto('https://paletale.local/index.html')
    const reveal = page.getByTestId('truth-reveal')
    await expect(reveal.getByRole('group', { name: '复盘环节' })).toBeVisible()
    const reading = reveal.getByTestId('truth-line-18').locator('..')
    await reading.focus()
    await page.evaluate(() => document.fonts.ready)
    await reading.press('End')
    await expect.poll(async () => reading.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1)
    const gap = await reading.evaluate(node => {
      const last = node.lastElementChild
      const controls = node.parentElement?.querySelector('.ctl')
      if (!last || !controls || node.scrollHeight <= node.clientHeight) throw new Error('未进入可滚动的复盘正文')
      const range = document.createRange()
      range.selectNodeContents(last)
      const glyphs = Array.from(range.getClientRects()).filter(rect => rect.height > 0 && rect.width > 0)
      if (!glyphs.length) throw new Error('末段没有渲染')
      const clip = node.getBoundingClientRect()
      const safeBottom = Math.min(clip.bottom, controls.getBoundingClientRect().top)
      return {
        gapBelow: safeBottom - Math.max(...glyphs.map(rect => rect.bottom)),
        gapAbove: Math.min(...glyphs.map(rect => rect.top)) - clip.top,
      }
    })
    expect(gap.gapAbove).toBeGreaterThanOrEqual(0)
    expect(gap.gapBelow).toBeGreaterThanOrEqual(8)
  })
}
