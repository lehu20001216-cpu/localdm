import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (p: string) => readFileSync(p, 'utf8')
const css = source('src/generated/tokens.css')
const sizes = Object.fromEntries([...css.matchAll(/--shape-([\w-]+): (\d+)px;/g)].map(([, k, v]) => [k, Number(v)]))

it('nested host corners add the padding and rim to the inner radius', () => {
  expect(sizes.drawer).toBe(sizes.tile + sizes.inset + sizes.rim)
  expect(sizes.model).toBe(sizes.card + sizes.inset + sizes.rim)
  expect(sizes.menu).toBe(sizes.card + sizes.sm + sizes.rim)
  expect(sizes.audio).toBe(sizes.sm + 8 + sizes.rim)
  expect(css).toContain('--space-2: 8px;')
  expect(source('src/styles/global-widescreen.css')).toMatch(/\.bgm-popover\.glass\s*\{[^}]*padding:\s*var\(--space-2\)/)
  expect(sizes.pill * 2).toBe(sizes.touch)
  expect(sizes.capsule * 2).toBe(sizes.rail)
  const p3 = source('src/styles/p3.css')
  expect(p3).toMatch(/\.mdl-pop\.glass\s*\{[^}]*border-radius:\s*var\(--shape-model\)/)
  expect(p3).toMatch(/\.more-menu\.glass\s*\{[^}]*border-radius:\s*var\(--shape-menu\)/)
  expect(p3).toMatch(/\.mdl-list > \.mdl-opt\s*\{[^}]*border-radius:\s*var\(--shape-card\)/)
  expect(p3).toMatch(/\.more-menu \.m-item\s*\{[^}]*border-radius:\s*var\(--shape-card\)/)
  const wide = source('src/styles/global-widescreen.css')
  expect(wide).toMatch(/\.bgm-popover\.glass\s*\{[^}]*border-radius:\s*var\(--shape-audio\)/)
  const shell = source('src/styles/design.generated.css')
  expect(shell).toMatch(/\.dg \.ctrl\{[^}]*border-radius:var\(--shape-drawer\)/)
  expect(shell).toMatch(/\.dg \.seat\{[^}]*border-radius:var\(--shape-tile\)/)
})

it('glass light, shadow and border are theme roles, not a copied night recipe', () => {
  for (const role of ['fill', 'border', 'highlight', 'faint', 'shadow']) {
    const values = [...css.matchAll(new RegExp('--glass-' + role + '-pct: ([0-9.]+)%;', 'g'))].map(m => Number(m[1]))
    expect(values).toHaveLength(2)
    expect(values[0]).not.toBe(values[1])
    expect(values.every(v => v > 0 && v < 100)).toBe(true)
  }
  expect(source('src/styles/design.generated.css')).toMatch(/\.dg \.glass\{[^}]*var\(--glass-fill-pct\)[^}]*var\(--glass-border-pct\)/)
})

it('shared leading, numeric tracking and reduced press feedback use the product scale', () => {
  for (const [key, value] of Object.entries({ meta: 16, control: 20, body: 24, prose: 28 })) {
    expect(css).toContain('--lead-' + key + ': ' + value + 'px;')
  }
  expect(sizes.touch).toBeGreaterThanOrEqual(44)
  expect(sizes['android-touch']).toBeGreaterThanOrEqual(48)
  const style = source('src/styles.css')
  expect(style).toMatch(/\.status\s*\{[^}]*line-height: var\(--lead-control\)[^}]*tabular-nums/)
  expect(style).toMatch(/\.ui-button svg\s*\{[^}]*inline-size: var\(--lead-meta\)[^}]*block-size: var\(--lead-meta\)/)
  expect(style).toMatch(/@media \(prefers-reduced-motion: reduce\)[^@]*\*::after[^}]*animation-delay: 0ms !important[^}]*transition-delay: 0ms !important/)
  expect(source('src/styles/design.generated.css')).toMatch(/prefers-reduced-motion:no-preference\)\{\.dg \.press:active:not\(:disabled\)/)
  expect(source('src/styles/global-widescreen.css')).toContain('.composer[aria-busy=true]')
})
