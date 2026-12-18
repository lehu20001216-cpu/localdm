// Signed text contrast in sRGB. SAPC 0.0.98G-4g W3, as documented by Myndex:
// https://github.com/Myndex/apca-w3/blob/master/src/apca-w3.js (apca-w3 0.1.9).
// This is an independent calculation, not a WCAG or legibility certification.
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { productColors, surfaces } from './semantic-roles.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const dtcg = JSON.parse(read('../../../design/tokens/paletale.tokens.json'))
const css = read('../src/generated/tokens.css').split('/* Product roles */')[1]
const styles = read('../src/styles.css')
const p5Css = read('../src/styles/p5.css')
const v2Tokens = read('../src/styles/v2-tokens.css')
const glass = read('../../tablet-rn/src/theme/appColors.ts')
assert(glass.includes('export const APP_GLASS = GLASS'))
const weights = [0.2126729, 0.7151522, 0.0721750]
const rgb = hex => hex.slice(1).match(/../g).map(pair => Number.parseInt(pair, 16))
const blend = (fore, back, opacity) => fore.map((channel, i) => channel * opacity + back[i] * (1 - opacity))
const linearY = (channels, transform) => channels.reduce((sum, channel, i) =>
  sum + weights[i] * transform(channel / 255), 0)

function lightness(channels) {
  // Adjacent subtle surfaces can be inside the text metric's low-contrast clip.
  const y = linearY(channels, c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return y > (6 / 29) ** 3 ? 116 * Math.cbrt(y) - 16 : y * 24389 / 27
}
function apcaY(channels) {
  const y = linearY(channels, c => c ** 2.4)
  return y + Math.max(0, 0.022 - y) ** 1.414
}
function wcagLuminance(channels) {
  return linearY(channels, c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
}
function wcagRatio(fore, back) {
  const l1 = wcagLuminance(fore), l2 = wcagLuminance(back)
  const lighter = Math.max(l1, l2), darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}
function lc(ink, surface) {
  const a = apcaY(ink), b = apcaY(surface)
  if (Math.abs(a - b) < 0.0005) return 0
  const p = b > a ? 1 : -1
  const gap = 1.14 * (b ** (p > 0 ? 0.56 : 0.65) - a ** (p > 0 ? 0.57 : 0.62))
  return p * gap < 0.1 ? 0 : 100 * (gap - p * 0.027)
}
assert.equal(lc(rgb('#000000'), rgb('#ffffff')).toFixed(2), '106.04')
assert.equal(lc(rgb('#ffffff'), rgb('#000000')).toFixed(2), '-107.88')
assert.equal(lc(rgb('#ACA096'), rgb('#090C0B')).toFixed(2), '-51.72')

function fraction(text, matcher, scale = 1) {
  const value = Number(matcher.exec(text)?.[1]) / scale
  assert(value > 0 && value <= 1, 'Expected current surface recipe: ' + matcher)
  return value
}
const disabledMix = fraction(styles, /--disabled: color-mix\(in srgb, var\(--high\) ([\d.]+)%, var\(--bg\)\)/, 100)
const disabledOpacity = fraction(styles, /\.ui-button:disabled\s*\{[^}]*opacity:\s*([\d.]+)/)
assert(styles.includes('--disabled-text: var(--ink3)'))
assert(styles.includes('--color-input: var(--control-border-strong);'))
assert(styles.includes('--control-border: var(--control-border-strong);'))
assert(
  /\.fy-qr-dialog\.is-address \.p5-nic \.rec,\s*#p5s1 \.nic \.rec\s*\{[^}]*background:\s*var\(--panel\)/.test(p5Css),
  'Expected .rec badge to use opaque var(--panel) background to avoid double-tinting over .nic.sel',
)

function extractHex(block, tokenName) {
  const match = new RegExp(`--${tokenName}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(block)
  assert(match, `Expected hex token --${tokenName}`)
  return match[1]
}
const v2DayBlock = v2Tokens.split('#dm-v2.day,')[1]
assert(v2DayBlock, 'Expected #dm-v2.day block in v2-tokens.css')
const v2DayBg = rgb(extractHex(v2DayBlock, 'bg'))
const v2DayPop = rgb(extractHex(v2DayBlock, 'pop'))
const v2DayClaude = rgb(extractHex(v2DayBlock, 'v2-brand-claude'))
for (const [surfaceName, surfaceRgb] of [['bg', v2DayBg], ['pop', v2DayPop]]) {
  const ratio = wcagRatio(v2DayClaude, surfaceRgb)
  assert(ratio >= 3.0, `WCAG 2.2 SC 1.4.11 failure: light --v2-brand-claude on ${surfaceName} = ${ratio.toFixed(2)}:1 < 3.0:1`)
}

const report = []
for (const theme of ['dark', 'light']) {
  const block = css.split(':root[data-theme=' + theme + '] {')[1].split('}')[0]
  const c = Object.fromEntries(productColors.map(key => {
    const hex = dtcg[theme][key].$value.hex
    assert(block.includes('--' + key + ': ' + hex + ';'), 'Stale product color ' + theme + '.' + key)
    return [key, rgb(hex)]
  }))
  const controlBorder = c['control-border-strong']
  assert(controlBorder, `Missing control-border-strong in ${theme}`)
  const brass = rgb(dtcg[theme].brass.$value.hex)
  const selNicRecRatio = wcagRatio(brass, c.panel)
  assert(selNicRecRatio >= 4.5, `WCAG 2.2 contrast failure: ${theme}.nic.sel .rec (--brass on --panel) = ${selNicRecRatio.toFixed(2)}:1 < 4.5:1`)
  if (theme === 'light') {
    const popRatio = wcagRatio(controlBorder, v2DayPop)
    assert(popRatio >= 3.0, `WCAG 2.2 SC 1.4.11 failure: light.control-border-strong on pop = ${popRatio.toFixed(2)}:1 < 3.0:1`)
  }
  const recipe = dtcg[theme === 'dark' ? 'nightGlass' : 'dayGlass']
  for (const [key, value] of Object.entries(recipe)) {
    const amount = value.$value
    assert(amount > 0 && amount < 1 && block.includes('--glass-' + key + '-pct: ' + Math.round(amount * 10000) / 100 + '%;'))
  }
  const fill = recipe.fill.$value, stroke = recipe.border.$value
  const disabled = blend(c.high, c.bg, disabledMix)
  let previous = null
  for (const role of surfaces) {
    const base = c[role], L = lightness(base)
    if (previous !== null) assert(L - previous >= 2.5 && L - previous <= 10, 'Irregular L* step at ' + theme + '.' + role)
    const borderRatio = wcagRatio(controlBorder, base)
    assert(borderRatio >= 3.0, `WCAG 2.2 SC 1.4.11 failure: ${theme}.control-border-strong on ${role} = ${borderRatio.toFixed(2)}:1 < 3.0:1`)
    const group = blend(disabled, base, disabledOpacity)
    const disabledText = blend(c.ink3, base, disabledOpacity)
    const disabledLine = blend(c.line, base, disabledOpacity)
    for (const [layer, surface] of [['solid', base], ['glass', blend(c.panel, base, fill)]]) {
      const row = { theme, role, layer, lightness: lightness(surface) }
      for (const [key, floor] of [['ink', 75], ['ink2', 60], ['ink3', 45]]) {
        const value = lc(c[key], surface)
        assert((theme === 'dark' ? -value : value) >= floor, [theme, role, layer, key, value].join(' '))
        row[key] = value
      }
      for (const fg of ['ink', 'ink2', 'ink3', 'warn', 'ok']) {
        const fgHex = dtcg[theme][fg]?.$value?.hex
        if (!fgHex) continue
        const ratio = wcagRatio(rgb(fgHex), surface)
        assert(ratio >= 4.5, `WCAG 2.2 contrast failure: ${theme}.${fg} on ${role} (${layer}) = ${ratio.toFixed(2)}:1 < 4.5:1`)
      }
      row.line = lc(layer === 'solid' ? c.line : blend(c.ink, surface, stroke), surface)
      assert(block.includes('--surface-hairline: color-mix(in srgb, var(--ink) var(--glass-border-pct), transparent)'))
      row.hairline = lc(blend(c.ink, surface, stroke), surface)
      if (layer === 'solid') {
        row.step = previous === null ? null : L - previous
        row.disabledFill = lc(group, base)
        row.disabledBorder = lc(disabledLine, group)
        row.disabledText = lc(disabledText, group)
      }
      report.push(row)
    }
    previous = L
  }
}
console.log(JSON.stringify(report, (_key, value) => typeof value === 'number' ? Number(value.toFixed(2)) : value, 2))
