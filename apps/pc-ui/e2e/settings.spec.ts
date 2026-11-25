import { test, expect } from '@playwright/test'
test('I11_SettingsRowsPreserve400_220_36GeometryAndResponsiveStacking', async ({page}) => {
  await page.goto('/')
  await page.getByRole('button',{name:'设置',exact:true}).click()
  for(const row of await page.getByTestId('setting-row').all()) {
    expect((await row.getByTestId('setting-label').boundingBox())!.width).toBe(400)
    const c=await row.getByTestId('setting-control').boundingBox()
    expect(c!.width).toBe(220); expect(c!.height).toBe(36)
  }
  await page.setViewportSize({width:640,height:540})
  for(const row of await page.getByTestId('setting-row').all()) {
    const a=await row.getByTestId('setting-label').boundingBox(), b=await row.getByTestId('setting-control').boundingBox()
    expect(b!.y).toBeGreaterThanOrEqual(a!.y+a!.height)
  }
  await page.getByRole('combobox',{name:'模型通道'}).click()
  await page.getByRole('option',{name:'Codex CLI',exact:true}).click()
  await expect(page.getByRole('combobox',{name:'模型通道'})).toHaveText('Codex CLI')
  await page.getByRole('button',{name:'保存设置'}).click()
  await expect(page.getByText('原型设置已保存')).toBeVisible()
})
