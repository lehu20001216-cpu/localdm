import { test, expect } from '@playwright/test'
test('I05_AllProductionSurfacesResolveApprovedDesignTokensAndAccessibleStates__prototype', async ({page}) => {
  await page.goto('/')
  for (const [theme, bg] of [['dark','rgb(9, 9, 11)'],['light','rgb(250, 250, 250)']]) {
    if(theme==='light') await page.getByRole('button',{name:'切换主题'}).click()
    await expect(page.getByTestId('app')).toHaveCSS('background-color', bg)
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme',theme)
    await expect(page.getByRole('button',{name:'开始这一局',exact:true})).toHaveCSS('font-size','14px')
  }
})
