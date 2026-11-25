import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
test('五类页面双主题实测截图及隔离资源清单', async ({page}, info) => {
  const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  expect(execFileSync('git',['status','--porcelain','--untracked-files=normal','--','.'],{encoding:'utf8'}).trim(), '截图必须来自干净的原型工作区').toBe('')
  const dir=info.outputPath('visual-'+sha)
  mkdirSync(dir,{recursive:true})
  const external:string[]=[]
  await page.route('**/*', async route => {
    if(new URL(route.request().url()).origin==='http://127.0.0.1:4173') await route.continue()
    else {external.push(route.request().url());await route.abort()}
  })
  const shots:string[]=[]
  const capture=async (name:string)=>{
    await expect(page.locator('select:visible,input[type=checkbox]:visible')).toHaveCount(0)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    const file=name+'.png'
    await page.screenshot({path:join(dir,file),animations:'disabled'})
    shots.push(file)
  }
  await page.goto('/')
  for(const theme of ['dark','light']){
    if(theme==='light')await page.getByRole('button',{name:'切换主题'}).click()
    await page.getByRole('button',{name:'重置预览'}).click()
    await expect(page.getByRole('heading',{name:'准备开始这一局'})).toBeVisible()
    await capture(theme+'-01-ready')
    await page.getByRole('button',{name:'开始这一局',exact:true}).click()
    await page.getByRole('textbox',{name:'主持输入'}).fill('请概括当前会话状态。')
    await page.getByRole('button',{name:'发送',exact:true}).click()
    await expect(page.getByRole('button',{name:'停止',exact:true})).not.toBeVisible({timeout:10000})
    await expect(page.locator('.assistant-message p')).toContainText('不调用任何真实模型')
    await capture(theme+'-02-chat')
    await page.getByRole('button',{name:'设置',exact:true}).click()
    await capture(theme+'-03-settings')
    await page.getByRole('button',{name:'剧本库',exact:true}).click()
    await expect(page.getByTestId('library-preview').getByRole('tab',{name:'概览'})).toBeVisible()
    await capture(theme+'-04-library')
    await page.getByTestId('library-preview').getByRole('tab',{name:'角色'}).click()
    await expect(page.getByTestId('preview-role')).toHaveCount(6)
    await capture(theme+'-04a-library-roles')
    await page.getByRole('button',{name:'完整预览'}).click()
    await page.getByRole('dialog',{name:'完整预览'}).getByTestId('preview-role').first().click()
    await expect(page.getByTestId('role-detail')).toBeVisible()
    await capture(theme+'-04b-library-role-detail')
    await page.keyboard.press('Escape')
    await page.getByTestId('library-preview').getByRole('tab',{name:'流程'}).click()
    await expect(page.getByTestId('preview-phase')).toHaveCount(4)
    await capture(theme+'-04c-library-flow')
    await page.getByRole('button',{name:'导入',exact:true}).click()
    await capture(theme+'-05-wizard')
    await page.getByRole('button',{name:'取消导入'}).click()
  }
  expect(external).toEqual([])
  expect(shots).toHaveLength(16)
  writeFileSync(join(dir,'manifest.json'),JSON.stringify({sha,viewport:page.viewportSize(),browser:info.project.use.browserName,shots,external,kind:'browser prototype; not Windows DPI evidence'},null,2))
})
