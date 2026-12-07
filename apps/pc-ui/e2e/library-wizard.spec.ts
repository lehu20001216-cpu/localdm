import { test, expect } from '@playwright/test'

test('原型库搜索及 p2 五步导入向导真实交互', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '剧本库', exact: true }).click()
  await page.getByRole('searchbox', { name: '搜索项目' }).fill('不存在')
  await expect(page.getByText('没有匹配的项目')).toBeVisible()
  await page.getByRole('searchbox', { name: '搜索项目' }).clear()
  await page.getByRole('button', { name: '导入', exact: true }).click()

  await expect(page.locator('#p2s1')).toBeVisible()
  await expect(page.getByRole('button', { name: '下一步 · 分清材料' })).toBeDisabled()
  await page.getByRole('button', { name: '选择示例文件夹' }).click()
  await expect(page.getByText('已扫描 4 组材料')).toBeVisible()
  await page.getByRole('button', { name: '下一步 · 分清材料' }).click()

  await expect(page.locator('#p2s2')).toBeVisible()
  await page.getByRole('button', { name: '未命名 07.pdf 分类' }).click()
  await page.getByRole('menuitem', { name: '归类为线索卡' }).click()
  await expect(page.getByText('都归好类了')).toBeVisible()
  await page.getByRole('button', { name: '下一步 · 提取文本' }).click()

  await expect(page.locator('#p2s3')).toBeVisible()
  await page.locator('#p2s3 .pcard[data-pid="4"]').dragTo(page.locator('#p2s3 .pcard[data-pid="3"]'))
  await page.getByRole('button', { name: '查看第一轮搜证依据' }).click()
  await page.getByRole('button', { name: '下一步 · 完成导入' }).click()

  await expect(page.locator('#p2s4')).toBeVisible()
  await page.getByRole('button', { name: '增加行数' }).click()
  await page.getByRole('button', { name: '左右镜像' }).click()
  await page.getByRole('button', { name: '下一步 · 分配领取者' }).click()

  await expect(page.locator('#p2s5')).toBeVisible()
  await page.getByRole('button', { name: '选择线索 01' }).click()
  await page.getByRole('button', { name: '分配到一号位' }).click()
  await page.getByRole('button', { name: '选择线索 02' }).click()
  await page.getByRole('button', { name: '分配到二号位' }).click()
  await page.getByRole('button', { name: '完成导入' }).click()
  await expect(page.locator('#p2s5')).toHaveClass(/done/)
  await page.getByRole('button', { name: '已收入剧本架' }).click()
  await expect(page.getByRole('region', { name: '项目列表' }).getByRole('button', { name: /合成导入项目/ })).toBeVisible()
})
