import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync(file, 'utf8')

it('authored PC and tablet layout dimensions share the four-point rhythm', () => {
  const data = JSON.parse(execFileSync(process.execPath, ['../../scripts/audit-ui-spacing.mjs', '--json'], { encoding: 'utf8' }))
  expect(data.unit).toBe(4)
  const css = source('src/generated/tokens.css')
  const rn = source('../tablet-rn/src/theme/semantic.generated.ts').split('export const SPACE = {')[1].split('}')[0]
  for (let i = 1; i <= 8; i++) {
    expect(css).toContain('--space-' + i + ': ' + (data.unit * i) + 'px;')
    expect(rn).toContain('  ' + i + ': ' + (data.unit * i) + ',')
  }
  for (const app of ['pc-ui', 'tablet-rn']) {
    for (const bucket of ['spacing', 'size']) {
      const row = data.summary[app + '/' + bucket]
      expect(row.on4 + row.on8).toBeGreaterThan(150)
      expect(row.offGrid).toBe(0)
    }
  }
  expect(data.summary['pc-ui/optical'].offGrid).toBeGreaterThan(0)
  expect(data.summary['pc-ui/design-source'].offGrid).toBeGreaterThan(0)
})

it('the production drawer has one geometry owner, without the retired BGM and readout panels', () => {
  const wide = source('src/styles/global-widescreen.css')
  const host = source('src/styles/p3.css')
  expect(source('src/styles/ported/stage.css')).not.toMatch(/\.p3-round-table-rim\b|p3-rim-glow\b/)
  expect(wide.match(/\.dg-host \.ctrl\.fy-drawer\s*{/g)).toHaveLength(1)
  expect(wide).toMatch(/\.dg-host \.ctrl\.fy-drawer\s*\{[^}]*max-height:[^}]*overflow-y: auto/s)
  expect(wide).not.toMatch(/\.fy-bgm-(?:select|controls|btn|vol)\b|\.fy-msg-replay\b/)
  expect(wide).toContain('.fy-bgm-strip.fy-bgm-v5')
  expect(host).not.toMatch(/\.p3-(?:seats-reading|round-table)\b|\.fy-composer\.is-pill/)
  expect(source('src/styles.css')).not.toMatch(/border-(?:top|bottom): 1px solid var\(--line\)/)
  expect(source('src/generated/tokens.css')).toContain('--surface-hairline: color-mix(in srgb, var(--ink) var(--glass-border-pct), transparent)')
  for (const file of ['components/ReadingSheet', 'components/RoleSheet', 'screens/TalkScreen']) {
    expect(source('../../apps/tablet-rn/src/' + file + '.tsx')).toContain('borderTopColor: palette.glassBorder')
  }
})
