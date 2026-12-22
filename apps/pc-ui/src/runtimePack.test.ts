import { describe, expect, it } from 'vitest'
import { readPack, applyPack } from './runtimePack'
import { readFileSync } from 'node:fs'

const list = JSON.parse(readFileSync('../../design/tokens/runtime-presets.json','utf8'))
describe('runtime pack', () => {
  it('uses the production presets, keeps the two palettes independent and restores existing variables', () => {
    const root = document.createElement('div')
    root.style.setProperty('--ink','currentColor','important')
    expect(list).toHaveLength(3)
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
  it('selects the public palette in both modes and leaves the original theme intact on exit or revocation', () => {
    const { dark, light } = list[1].themes
    const root = document.createElement('main')
    for (const day of [false, true]) {
      const undo = applyPack(root, null, day, { dark, light })
      const expected = day ? light : dark
      expect(root.style.getPropertyValue('--bg')).toBe(expected.bg)
      expect(root.style.getPropertyValue('--ink2')).toBe(expected.ink2)
      expect(root.style.getPropertyValue('--on-brass')).toBe(expected.onBrass)
      expect(root.style.getPropertyValue('--token-font-display')).toBe('')
      undo?.()
      for (const invalid of [undefined, { dark }, { dark, light: { ...light, bg: 'url(no)' } },
        { dark: { ...dark, ink: dark.bg }, light }, { dark, light, hint: 'ignored' }]) {
        expect(applyPack(root, null, day, invalid)).toBeUndefined()
        expect(root.style.length).toBe(0)
      }
      const user = applyPack(root, JSON.stringify(list[0]), day, { dark, light })
      expect(root.style.getPropertyValue('--bg')).toBe((day ? list[0].themes.light : list[0].themes.dark).bg)
      user?.()
      expect(root.style.length).toBe(0)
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
