import { test, expect } from '@playwright/test'
test('I07_CurrentGuidanceHasExactlyOneVisibleAuthoritativeInstanceAcrossSessionStates', async ({page}) => {
  await page.goto('/')
  for (const phase of ['开局前','进行中','暂停','等待确认','结束']) {
    await page.getByLabel('模拟会话状态').selectOption(phase)
    await expect(page.getByTestId('guidance')).toHaveCount(1)
    await expect(page.getByTestId('guidance')).toContainText(phase)
  }
})
test('I08_ReadOnlyTabletMonitorPreservesConnectionTruthAndResponsiveReadability', async ({page}) => {
  await page.goto('/')
  for(const [state, label] of [['zero','暂无设备接入'],['multi','2 台设备接入'],['unknown','接入情况未知'],['offline','服务失联'],['reconnecting','正在重连']]) {
    await page.getByLabel('模拟平板状态').selectOption(state)
    await expect(page.getByTestId('tablet-status')).toContainText(label)
  }
  await page.setViewportSize({width:640,height:540})
  await page.getByRole('button',{name:'实时监看',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'实时监看'})).toBeVisible()
  await expect(page.getByRole('dialog',{name:'实时监看'}).getByTestId('tablet-status')).toContainText('正在重连')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog',{name:'实时监看'})).not.toBeVisible()
})
test('I10_PreGameStageShowsAuthoritativeReadinessAndOneValidStartAction', async ({page}) => {
  await page.goto('/')
  await expect(page.getByRole('button',{name:'开始这一局',exact:true})).toHaveCount(1)
  await page.getByLabel('模拟开局阻塞').check()
  await expect(page.getByRole('button',{name:'开始这一局',exact:true})).toBeDisabled()
  await expect(page.getByText('模型通道尚未就绪')).toBeVisible()
  await page.getByLabel('模拟开局阻塞').uncheck()
  await page.getByRole('button',{name:'开始这一局',exact:true}).click()
  await expect(page.getByRole('textbox',{name:'主持输入'})).toBeVisible()
})
