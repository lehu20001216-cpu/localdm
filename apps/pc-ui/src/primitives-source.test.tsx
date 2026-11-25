import { describe, expect, it } from 'vitest'
const pages=import.meta.glob(['./App.tsx','./Host.tsx','./Settings.tsx','./Library.tsx','./Wizard.tsx','./components/ui.tsx'],{eager:true,query:'?raw',import:'default'}) as Record<string,string>
describe('原型组件迁移源码契约',()=>{
  it('所有应用页面无直接原生 select、checkbox 或 dialog',()=>{
    expect(Object.keys(pages)).toHaveLength(6)
    for(const [path,source] of Object.entries(pages)){
      expect(source,path).not.toMatch(/<select\b|<dialog\b|<input\b[^>]*type=["']checkbox["']/)
    }
  })
})
