import { test, expect } from '@playwright/test'

test('真实品牌资源与双主题材质层级在五类页面保持一致', async ({ page }) => {
  await page.goto('/')
  const logo = page.getByRole('img', { name: '绘合 Paletale', exact: true })
  await expect(logo).toBeVisible()
  await expect.poll(() => logo.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByTestId('brand-name')).toHaveText('绘合 Paletale')
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByRole('button', {name:'切换主题'}).click()
    await page.getByRole('button', {name:'主持台',exact:true}).click()
    await page.getByRole('button', {name:'重置预览'}).click()
    const main = page.locator('.host-center')
    const side = page.locator('.monitor-sidebar')
    expect(await main.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(await side.evaluate(el => getComputedStyle(el).backgroundColor))
    await expect(page.locator('.readiness')).toHaveCSS('border-top-width','1px')
    await page.getByRole('button', {name:'开始这一局',exact:true}).click()
    await page.getByRole('textbox', {name:'主持输入'}).focus()
    await expect(page.getByTestId('composer')).toHaveCSS('border-top-width','1px')
    await expect(page.getByRole('textbox', {name:'主持输入'})).toHaveCSS('border-top-width','0px')
    await page.getByRole('button', {name:'设置',exact:true}).click()
    await expect(page.locator('.settings-body')).toBeVisible()
    await page.getByRole('button', {name:'剧本库',exact:true}).click()
    await expect(page.locator('.project-list')).toHaveCSS('border-top-width','1px')
    await page.getByRole('button', {name:'导入',exact:true}).click()
    await expect(page.locator('[data-testid="p2-stage"] .work')).toBeVisible()
    await page.getByRole('button', {name:'取消导入'}).click()
  }
})
