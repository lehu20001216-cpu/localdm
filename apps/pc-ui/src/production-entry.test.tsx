import { describe,it,expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
describe('生产入口不回退合成数据',()=>{
  it('宿主来源独立加载真实适配器且无桥时不回退原型',()=>{
    const source=readFileSync(resolve(process.cwd(),'src/main.tsx'),'utf8')
    expect(source).toContain('https://paletale.local')
    expect(source).toContain("import('./ProductionApp')")
    expect(source).not.toContain("import('./App')")
    expect(source).toContain('ProductionBoot error="请从桌面端打开，或在地址里带上调试桥参数。"')
    const production=readFileSync(resolve(process.cwd(),'src/ProductionApp.tsx'),'utf8')
    expect(production).toContain('WebView2Adapter')
    expect(production).not.toContain('MockAdapter')
  })
})
