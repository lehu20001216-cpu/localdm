import { test, expect } from '@playwright/test'
test('I09_ComposerHasSingleFocusBoundaryAndNonWrappingSendStopControls', async ({page}) => {
  await page.goto('/')
  await page.getByRole('button',{name:'开始这一局',exact:true}).click()
  for(const viewport of [{width:1440,height:900},{width:640,height:360}]) {
    await page.setViewportSize(viewport)
    const input=page.getByRole('textbox',{name:'主持输入'})
    await input.fill('合成测试输入')
    await input.focus()
    await expect(input).toHaveCSS('border-top-width','0px')
    await expect(page.getByTestId('composer')).toHaveCSS('border-top-width','1px')
    const toolbar=await page.getByTestId('composer-toolbar').boundingBox()
    const button=await page.getByRole('button',{name:'发送',exact:true}).boundingBox()
    expect(toolbar).not.toBeNull(); expect(button).not.toBeNull()
    expect(button!.y).toBeGreaterThanOrEqual(toolbar!.y)
    expect(button!.y+button!.height).toBeLessThanOrEqual(toolbar!.y+toolbar!.height+1)
    expect(button!.x+button!.width).toBeLessThanOrEqual(viewport.width)
    if(viewport.width===640) expect((await page.getByTestId('chat-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(140)
  }
  await page.getByRole('button',{name:'发送',exact:true}).click()
  await expect(page.getByRole('button',{name:'停止',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'停止',exact:true}).click()
  await expect(page.getByText('已停止生成', {exact:true})).toBeVisible()
})
