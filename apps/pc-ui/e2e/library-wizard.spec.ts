import { test, expect } from '@playwright/test'
test('原型库搜索及五状态六区域向导真实交互', async ({page}) => {
  await page.goto('/')
  await page.getByRole('button',{name:'剧本库',exact:true}).click()
  await page.getByRole('searchbox',{name:'搜索项目'}).fill('不存在')
  await expect(page.getByText('没有匹配的项目')).toBeVisible()
  await page.getByRole('searchbox',{name:'搜索项目'}).clear()
  await page.getByRole('button',{name:'导入',exact:true}).click()
  await expect(page.getByRole('button',{name:'下一步'})).toBeDisabled()
  await page.getByRole('button',{name:'选择合成目录'}).click()
  for(let i=1;i<5;i++){
    await expect(page.getByTestId('wizard-area-'+i)).toBeVisible()
    await page.getByRole('checkbox',{name:'确认本步检查'}).click()
    await expect(page.getByRole('checkbox',{name:'确认本步检查'})).toHaveAttribute('aria-checked','true')
    await page.getByRole('button',{name:'下一步'}).click()
  }
  await expect(page.getByTestId('wizard-area-5')).toBeVisible()
  await expect(page.getByTestId('wizard-area-6')).toBeVisible()
  await page.getByRole('button',{name:'完成导入'}).click()
  await expect(page.getByRole('region',{name:'项目列表'}).getByRole('button',{name:/合成导入项目/})).toBeVisible()
})
