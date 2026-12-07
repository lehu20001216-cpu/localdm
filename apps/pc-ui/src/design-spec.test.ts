import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 设计变量表由 parity/tools/spec/gen-pc.mjs 从 parity/spec 生成。
// 这里只做两件事：生成物必须等于从其出处重渲染的结果；每条变量必须记明出处。
// 数字的唯一来源是 docs/ui-redesign/parity/spec/<id>.json，改数字要改映射表再重新生成。

type Source = {
  scene: string
  theme: string
  kind: string
  token?: string
  path?: string
  property?: string
  duration?: number
  easing?: string
  text?: string
}
type NumericEntry = { value: string; source: Source; group: 'sizes' | 'weights' | 'durations' | 'easings' }
type Provenance = {
  counts: { colors: number; numeric: number }
  colors: Record<string, { night: { value: string; source: Source }; day: { value: string; source: Source } }>
  numeric: Record<string, NumericEntry>
  pinned: Record<string, { value: string; source: Source }>
}

const css = readFileSync('src/styles/designSpec.generated.css', 'utf8').replace(/\r\n/g, '\n')
const provenance = JSON.parse(readFileSync('src/styles/designSpec.provenance.json', 'utf8')) as Provenance

function render(p: Provenance): string {
  const themeBlock = (theme: 'night' | 'day', selector: string) => {
    const lines = Object.entries(p.colors).map(([name, per]) => `  ${name}: ${per[theme].value};`)
    return `${selector} {\n${lines.join('\n')}\n}`
  }
  const groups: Record<string, string[]> = { sizes: [], weights: [], durations: [], easings: [] }
  for (const [name, entry] of Object.entries(p.numeric)) groups[entry.group].push(`  ${name}: ${entry.value};`)
  return [
    '/* 由 parity/tools/spec/gen-pc.mjs 从 parity/spec 生成，不要手改。',
    ' * 每一行的出处见 designSpec.provenance.json（场景 / 主题 / 元素路径 / 属性）。',
    ' * 非生成文件里不得再写设计用的颜色、px 字号、ms 时长、cubic-bezier。 */',
    themeBlock('night', ':root,\n:root[data-theme=dark]'),
    themeBlock('day', ':root[data-theme=light]'),
    Object.keys(p.pinned).length ? `:root {\n${Object.entries(p.pinned).map(([name, per]) => `  ${name}: ${per.value};`).join('\n')}\n}` : '',
    ':root {',
    ...groups.sizes,
    ...groups.weights,
    ...groups.durations,
    ...groups.easings,
    '}',
    ''
  ].join('\n').replace(/\n\n+/g, '\n')
}

describe('设计变量表（生成物）', () => {
  it('生成文件与出处重渲染的结果一致', () => {
    expect(css).toBe(render(provenance))
  })

  it('每条变量都记录了 spec 出处', () => {
    const kinds = new Set(['token', 'gradientStop', 'fontSize', 'fontWeight', 'duration', 'easing'])
    for (const [name, per] of Object.entries(provenance.colors)) {
      for (const theme of ['night', 'day'] as const) {
        const source = per[theme].source
        expect(kinds.has(source.kind), `${name}/${theme}`).toBe(true)
        expect(['token', 'gradientStop']).toContain(source.kind)
        expect(source.scene, `${name}/${theme}`).toMatch(/^[a-zA-Z0-9]+$/)
        if (source.kind === 'token') expect(source.token, `${name}/${theme}`).toBeTruthy()
        else expect(String(source.path), `${name}/${theme}`).toBeTruthy()
        expect(per[theme].value, `${name}/${theme}`).toMatch(/^#|^rgb/)
      }
    }
    for (const [name, per] of Object.entries(provenance.pinned)) {
      expect(per.source.kind, name).toBe('token')
      expect(name, name).toMatch(/^--[a-z0-9-]+$/)
    }
    for (const [name, entry] of Object.entries(provenance.numeric)) {
      expect(kinds.has(entry.source.kind), name).toBe(true)
      expect(entry.source.scene, name).toMatch(/^[a-zA-Z0-9]+$/)
      if (entry.group === 'sizes') {
        expect(name, name).toMatch(/^--fs-/)
        expect(entry.value, name).toMatch(/^\d+(\.\d+)?px$/)
        expect(entry.source.path, name).toBeTruthy()
      }
      if (entry.group === 'weights') {
        expect(name, name).toMatch(/^--weight-\d00$/)
        expect(entry.value, name).toMatch(/^\d00$/)
      }
      if (entry.group === 'durations') {
        expect(name, name).toMatch(/^--dur-\d+$/)
        expect(entry.value, name).toBe(name.replace('--dur-', '') + 'ms')
        expect(entry.source.property, name).toBeTruthy()
      }
      if (entry.group === 'easings') {
        expect(name, name).toMatch(/^--ease-/)
        expect(entry.value, name).toMatch(/^(linear|ease(-in|-out)?|cubic-bezier\(.+\))$/)
      }
    }
  })

  it('生成的变量都被样式实际用到（不留死变量）', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name)
        if (statSync(file).isDirectory()) { walk(file); continue }
        if (/\.(css|ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx') && name !== 'designSpec.generated.css' && !file.includes(`${path.sep}generated${path.sep}`)) files.push(file)
      }
    }
    walk('src')
    const sources = files.map(file => readFileSync(file, 'utf8')).join('\n')
    const unused = Object.keys({ ...provenance.numeric, ...provenance.colors, ...provenance.pinned }).filter(name => !sources.includes(`var(${name})`) && !sources.includes(`${name}:`) && !sources.includes(`'${name}'`))
    expect(unused).toEqual([])
  })
})
