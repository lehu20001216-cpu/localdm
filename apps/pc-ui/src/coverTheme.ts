/**
 * 封面动态取色与自适应底色推导。
 * 从真实封面像素或后端提供的封面主色推导日夜两套表面底色与强调色，
 * 确保任意色相/明度/饱和度封面均满足 WCAG AA (>= 4.5:1) 可读性，无有效封面色时安全回退。
 */

export type CoverModeTheme = {
  bg: string
  pop: string
  veil: string
  glow: string
  acc: string
  on: string
  ink: string
  ink2: string
  ink3: string
}

export type CoverSurfaceTheme = {
  dark: CoverModeTheme
  light: CoverModeTheme
}

const DARK_INK = '#f4ece1'
const DARK_INK2 = '#bdb0a5'
const DARK_INK3 = '#a3958c'
const DARK_ON = '#1d0c04'

const LIGHT_INK = '#241815'
const LIGHT_INK2 = '#63534b'
const LIGHT_INK3 = '#695a51'
const LIGHT_ON = '#fff8ef'

const HEX6_RE = /^#([a-f0-9]{2})([a-f0-9]{2})([a-f0-9]{2})$/i
const MINIMUM_CHROMA = 0.075
const MINIMUM_COVERAGE = 0.035

export function parseHexRgb(hex: string): [number, number, number] | null {
  const match = HEX6_RE.exec(hex.trim())
  if (!match) return null
  return [
    parseInt(match[1], 16) / 255,
    parseInt(match[2], 16) / 255,
    parseInt(match[3], 16) / 255,
  ]
}

export function hexToRgbTuple(hex: string): string | null {
  const match = HEX6_RE.exec(hex.trim())
  if (!match) return null
  return `${parseInt(match[1], 16)},${parseInt(match[2], 16)},${parseInt(match[3], 16)}`
}

function toHex([r, g, b]: [number, number, number]): string {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
  return `#${ch(r)}${ch(g)}${ch(b)}`
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const l = (max + min) * 0.5
  if (delta === 0) return [0, 0, l]
  const s = delta / (1 - Math.abs(2 * l - 1))
  const h = (
    max === r
      ? (g - b) / delta + (g < b ? 6 : 0)
      : max === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4
  ) / 6
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t: number) => {
    const n = ((t % 1) + 1) % 1
    if (n < 1 / 6) return p + (q - p) * 6 * n
    if (n < 1 / 2) return q
    if (n < 2 / 3) return p + (q - p) * (2 / 3 - n) * 6
    return p
  }
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)]
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex)
  if (!rgb) return 0
  return relLuminanceRgb(rgb)
}

function relLuminanceRgb([r, g, b]: [number, number, number]): number {
  const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const a = relativeLuminance(fgHex)
  const b = relativeLuminance(bgHex)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function solveLightness(h: number, s: number, targetLum: number): string {
  let lo = 0
  let hi = 1
  for (let iter = 0; iter < 18; iter++) {
    const mid = (lo + hi) * 0.5
    if (relLuminanceRgb(hslToRgb(h, s, mid)) < targetLum) lo = mid
    else hi = mid
  }
  return toHex(hslToRgb(h, s, (lo + hi) * 0.5))
}

/**
 * 从 RGBA 像素数组提取封面主导色（#rrggbb）。
 * 第一轮高彩度色轮加权，第二轮兼容低彩度暗调封面（如《请将我深埋》深墨绿），
 * 纯灰/无主色或透明空图返回 null。
 */
export function sampleCoverHexFromPixels(rgba: ArrayLike<number>): string | null {
  const pixels = Math.floor(rgba.length / 4)
  if (pixels <= 0) return null

  type Bin = { weight: number; r: number; g: number; b: number; satSum: number }
  const makeBins = (): Bin[] => Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0, satSum: 0 }))
  const bins = makeBins()
  const subtleBins = makeBins()
  let active = 0
  let subtleActive = 0
  let subtleTotalWeight = 0

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]
    if (a < 16) continue
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    const hi = Math.max(r, g, b)
    const lo = Math.min(r, g, b)
    const d = hi - lo
    if (d <= 0) continue

    const sector = hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d
    const slot = (Math.round((sector + 6) * 4) % 24 + 24) % 24
    const l255 = (hi + lo) * 0.5
    const denom = 255 - Math.abs(2 * l255 - 255)
    const sat = denom > 0 ? d / denom : 0

    if (d >= 255 * MINIMUM_CHROMA) {
      const bin = bins[slot]
      bin.weight += d
      bin.r += r - lo
      bin.g += g - lo
      bin.b += b - lo
      bin.satSum += sat * d
      active++
    }
    if (d >= 6 && hi >= 16 && d / hi >= 0.08) {
      const sbin = subtleBins[slot]
      sbin.weight += d
      sbin.r += r - lo
      sbin.g += g - lo
      sbin.b += b - lo
      sbin.satSum += sat * d
      subtleTotalWeight += d
      subtleActive++
    }
  }

  let chosen: Bin | null = null
  let isSubtlePass = false
  if (active > 0 && active >= pixels * MINIMUM_COVERAGE) {
    chosen = bins.reduce((best, cur) => (cur.weight > best.weight ? cur : best), bins[0])
  } else if (subtleActive > 0 && subtleActive >= pixels * 0.12 && subtleTotalWeight > 0) {
    let peak = 0
    for (let i = 1; i < subtleBins.length; i++) {
      if (subtleBins[i].weight > subtleBins[peak].weight) peak = i
    }
    const prev = (peak + 23) % 24
    const next = (peak + 1) % 24
    const clusterWeight = subtleBins[prev].weight + subtleBins[peak].weight + subtleBins[next].weight
    if (clusterWeight < subtleTotalWeight * 0.5) return null
    chosen = subtleBins[peak]
    isSubtlePass = true
  } else {
    return null
  }

  if (!chosen || chosen.weight <= 0) return null
  const hr = chosen.r / chosen.weight
  const hg = chosen.g / chosen.weight
  const hb = chosen.b / chosen.weight
  const [h] = rgbToHsl([hr / 255, hg / 255, hb / 255])
  const meanSat = chosen.satSum / chosen.weight
  // 按真实封面彩度校准饱和度：低彩度暗调封面（如《请将我深埋》）保持沉静深墨色，
  // 较高彩度封面（如《年轮》《瑾园孤花》）保留可辨识的动态色相与氛围层次。
  const targetSat = isSubtlePass
    ? Math.min(0.16, Math.max(0.10, meanSat * 0.48))
    : Math.min(0.44, Math.max(0.16, meanSat * 0.72))
  return solveLightness(h, targetSat, 0.085)
}

/**
 * 浏览器端从已加载的封面 <img> 采样主色；跨域污染或不可用环境安全返回 null。
 */
export function sampleCoverHexFromImage(img: HTMLImageElement): string | null {
  try {
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) return null
    const scale = Math.min(1, 96 / Math.max(w, h))
    const cw = Math.max(1, Math.round(w * scale))
    const ch = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, cw, ch)
    const { data } = ctx.getImageData(0, 0, cw, ch)
    return sampleCoverHexFromPixels(data)
  } catch {
    return null
  }
}

const LIGHT_PAPER_BG = '#ebe8e1'
const LIGHT_PAPER_POP = '#faf8f3'

function mixHex(aHex: string, bHex: string, t: number): string {
  const a = parseHexRgb(aHex)
  const b = parseHexRgb(bHex)
  if (!a || !b) return aHex
  return toHex([
    a[0] * (1 - t) + b[0] * t,
    a[1] * (1 - t) + b[1] * t,
    a[2] * (1 - t) + b[2] * t,
  ])
}

/**
 * 根据封面主色派生日夜两套完整底色与强调色。
 * - 深墨绿系封面（如《请将我深埋》）在暗色下配暖金黄强调色 + 深墨绿底色，日场锚定第二版温润石纸色 #ebe8e1；
 * - 高彩度暗调封面（如《年轮》）保持克制的深锈红/红木底色与暖琥珀强调色，避免过亮或偏粉；
 * - 其余色相各自生成辨识度清晰、对比度均 >= 4.5:1 的日夜背景与弹层表面色。
 */
export function deriveCoverSurfaceTheme(accentHex: string): CoverSurfaceTheme | null {
  const rgb = parseHexRgb(accentHex)
  if (!rgb) return null
  const [r, g, b] = rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  if (delta < 0.035) return null

  const [h, s] = rgbToHsl(rgb)
  if (s < 0.08) return null

  const hueDeg = h * 360
  const isDeepInkGreen = hueDeg >= 115 && hueDeg <= 185 && s <= 0.55
  const isWarmRed = hueDeg <= 24 || hueDeg >= 332

  // 暗色表面：按封面真实彩度平滑缩放底色饱和度与明度。
  // 低彩度封面（如《请将我深埋》）落回第二版沉静深墨底（~#090c0b / #131816），
  // 高彩度封面（如《年轮》《瑾园孤花》）保持深沉克制的暗色氛围（bg 0.0034–0.0048, pop 0.0080–0.0112），
  // 并同步压稳暗色氛围光亮度，避免大面积过亮。
  const satNorm = Math.min(1, Math.max(0, (s - 0.10) / 0.35))
  const darkSurfaceSat = Math.min(0.42, Math.max(0.12, s * 0.85))
  const darkBg = solveLightness(h, darkSurfaceSat, 0.0034 + satNorm * 0.0014)
  const darkPop = solveLightness(h, Math.min(0.38, darkSurfaceSat * 0.88), 0.0080 + satNorm * 0.0032)
  const darkGlow = isDeepInkGreen
    ? accentHex
    : solveLightness(h, Math.min(0.44, s), 0.085 - satNorm * 0.068)
  // 暖红/朱红色相在暗色高亮度下直接求解会褪成淡粉色，改向暖陶金/琥珀方向收束以保持沉稳质感
  const darkAcc = isDeepInkGreen
    ? '#edd19a'
    : isWarmRed
      ? solveLightness(30 / 360, 0.68, 0.50)
      : solveLightness(h, Math.min(0.84, Math.max(s, 0.56)), 0.52)

  // 浅色表面：深墨绿封面锚定第二版温润石纸色 #ebe8e1 / #faf8f3（与外层壳体零冷暖接缝），
  // 其他封面在保持每本差异的同时轻度向温润石纸色靠拢，避免把浅色纸面拉偏成冷灰绿。
  const lightSurfaceSat = Math.min(0.22, Math.max(0.06, s * 0.36))
  const lightBg = isDeepInkGreen
    ? LIGHT_PAPER_BG
    : mixHex(solveLightness(h, lightSurfaceSat, 0.825), LIGHT_PAPER_BG, 0.45)
  const lightPop = isDeepInkGreen
    ? LIGHT_PAPER_POP
    : mixHex(solveLightness(h, Math.min(0.15, lightSurfaceSat * 0.65), 0.945), LIGHT_PAPER_POP, 0.45)
  const lightAcc = isDeepInkGreen
    ? '#7c5a1c'
    : solveLightness(h, Math.min(0.82, Math.max(s, 0.58)), 0.125)

  const dark: CoverModeTheme = {
    bg: darkBg,
    pop: darkPop,
    veil: hexToRgbTuple(darkBg) ?? '9,12,11',
    glow: darkGlow,
    acc: darkAcc,
    on: DARK_ON,
    ink: DARK_INK,
    ink2: DARK_INK2,
    ink3: DARK_INK3,
  }

  const light: CoverModeTheme = {
    bg: lightBg,
    pop: lightPop,
    veil: hexToRgbTuple(lightBg) ?? '235,232,225',
    glow: accentHex,
    acc: lightAcc,
    on: LIGHT_ON,
    ink: LIGHT_INK,
    ink2: LIGHT_INK2,
    ink3: LIGHT_INK3,
  }

  // 安全兜底校验：任一关键文本/按钮对比度不足 4.5:1 则拒绝应用
  const validMode = (m: CoverModeTheme) =>
    [m.bg, m.pop].every(surface =>
      [m.ink, m.ink2, m.ink3, m.acc].every(fg => contrastRatio(fg, surface) >= 4.5)
    ) && contrastRatio(m.on, m.acc) >= 4.5

  if (!validMode(dark) || !validMode(light)) return null
  return { dark, light }
}

export function coverThemeToCssVars(theme: CoverSurfaceTheme, light: boolean): Record<string, string> {
  const mode = light ? theme.light : theme.dark
  return {
    '--bg': mode.bg,
    '--pop': mode.pop,
    '--veil': mode.veil,
    '--glow': mode.glow,
    '--v2-cover-acc-night': theme.dark.acc,
    '--v2-cover-acc-day': theme.light.acc,
    '--on': mode.on,
  }
}
