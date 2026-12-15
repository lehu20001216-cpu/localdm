import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync(file, 'utf8')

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
