import { describe, expect, it } from 'vitest'
import { readPack, applyPack } from './runtimePack'
import { readFileSync } from 'node:fs'

const list = JSON.parse(readFileSync('../../design/tokens/runtime-presets.json','utf8'))
describe('runtime pack', () => {
  it('uses the production presets, keeps the two palettes independent and restores existing variables', () => {
    const root = document.createElement('div')
    root.style.setProperty('--ink','currentColor','important')
    expect(list).toHaveLength(2)
    for (const p of list) {
      expect(readPack(JSON.stringify(p))).toEqual(p)
      for (const light of [false,true]) {
        const undo = applyPack(root,JSON.stringify(p),light)
        expect(root.style.getPropertyValue('--bg')).toBe((light ? p.themes.light : p.themes.dark).bg)
        undo?.()
        expect(root.style.getPropertyValue('--bg')).toBe('')
        expect(root.style.getPropertyValue('--ink')).toBe('currentColor')
        expect(root.style.getPropertyPriority('--ink')).toBe('important')
      }
    }
  })
  it('rejects invalid json, missing slots, CSS urls, unknown keys and low contrast', () => {
    const p = list[0]
    const themed = (dark:object) => ({...p,themes:{...p.themes,dark:{...p.themes.dark,...dark}}})
    for (const s of ['{',...[
      {...p,credentials:'unused'}, {...p,personas:undefined}, themed({title:p.themes.dark.bg}),
      themed({ink:p.themes.dark.high}), themed({line:undefined}), themed({ink:'url(test)'}),
      {...p,personas:{...p.personas,speed:5}}, {...p,themes:{...p.themes,font:'red;display:none'}},
    ].map(v=>JSON.stringify(v))]) {
      expect(readPack(s)).toBeNull()
      const root = document.createElement('div')
      expect(applyPack(root,s,false)).toBeUndefined()
      expect(root.style.length).toBe(0)
    }
  })
})
