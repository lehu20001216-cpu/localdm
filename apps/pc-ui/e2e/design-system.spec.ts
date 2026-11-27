import { test, expect } from '@playwright/test'

function parseRgb(color: string): [number, number, number] {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const rgb = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (!rgb) throw new Error(`Unsupported color format: ${color}`)
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
}

function luminance([r, g, b]: [number, number, number]): number {
  const ch = [r, g, b].map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(parseRgb(fg))
  const l2 = luminance(parseRgb(bg))
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

test('I05_AllProductionSurfacesResolveApprovedDesignTokensAndAccessibleStates__prototype', async ({ page }) => {
  await page.goto('/')
  const pairs = [
    ['--ink', '--bg'],
    ['--ink2', '--bg'],
    ['--ink2', '--panel'],
    ['--on-brass', '--brass'],
    ['--brass', '--bg']
  ] as const

  for (const [theme, bg] of [['dark', 'rgb(27, 10, 14)'], ['light', 'rgb(243, 236, 226)']] as const) {
    if (theme === 'light') await page.getByRole('button', { name: '切换主题' }).click()
    await expect(page.getByTestId('app')).toHaveCSS('background-color', bg)
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme', theme)
    await expect(page.getByRole('button', { name: '开始这一局', exact: true })).toHaveCSS('font-size', '16px')

    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      return {
        '--bg': style.getPropertyValue('--bg').trim(),
        '--panel': style.getPropertyValue('--panel').trim(),
        '--ink': style.getPropertyValue('--ink').trim(),
        '--ink2': style.getPropertyValue('--ink2').trim(),
        '--brass': style.getPropertyValue('--brass').trim(),
        '--on-brass': style.getPropertyValue('--on-brass').trim()
      }
    })

    for (const [fgVar, bgVar] of pairs) {
      const ratio = contrastRatio(tokens[fgVar], tokens[bgVar])
      expect(ratio, `${theme}: ${fgVar} (${tokens[fgVar]}) / ${bgVar} (${tokens[bgVar]})`).toBeGreaterThanOrEqual(4.5)
    }
  }
})
