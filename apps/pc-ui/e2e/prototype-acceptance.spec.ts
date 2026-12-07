import { test, expect } from '@playwright/test'
test('I03_AllTenPrototypePageThemeCombinationsAreInteractiveAndMockOnly', async ({page}) => {
  const external: string[] = []
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4173/')) external.push(r.url()) })
  await page.goto('/')
  await expect(page.getByText('合成数据原型', {exact:true})).toBeVisible()
  for (const theme of ['dark','light']) {
    if (theme === 'light') await page.getByRole('button',{name:'切换主题'}).click()
    await expect(page.getByTestId('app')).toHaveAttribute('data-theme',theme)
    await page.getByRole('button',{name:'主持台',exact:true}).click()
    await page.getByRole('button',{name:'重置预览'}).click()
    await expect(page.getByRole('heading',{name:'准备开始这一局'})).toBeVisible()
    await page.getByRole('button',{name:'开始这一局',exact:true}).click()
    await expect(page.getByRole('textbox',{name:'主持输入'})).toBeVisible()
    await page.getByRole('button',{name:'设置',exact:true}).click()
    await expect(page.getByRole('heading',{name:'模型与 CLI'})).toBeVisible()
    await page.getByRole('button',{name:'剧本库',exact:true}).click()
    await expect(page.getByRole('heading',{name:'剧本库'})).toBeVisible()
    await page.getByRole('button',{name:'导入',exact:true}).click()
    await expect(page.getByRole('heading',{name:/选文件夹/})).toBeVisible()
    await page.getByRole('button',{name:'取消导入'}).click()
  }
  expect(external).toEqual([])
})
