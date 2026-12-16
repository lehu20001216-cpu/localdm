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

  type Bin = { weight: number; r: number; g: number; b: number }
  const makeBins = (): Bin[] => Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }))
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

    if (d >= 255 * MINIMUM_CHROMA) {
      const bin = bins[slot]
      bin.weight += d
      bin.r += r - lo
      bin.g += g - lo
      bin.b += b - lo
      active++
    }
    if (d >= 6 && hi >= 16 && d / hi >= 0.08) {
      const sbin = subtleBins[slot]
      sbin.weight += d
      sbin.r += r - lo
      sbin.g += g - lo
      sbin.b += b - lo
      subtleTotalWeight += d
      subtleActive++
    }
  }

  let chosen: Bin | null = null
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
  } else {
    return null
  }

  if (!chosen || chosen.weight <= 0) return null
  const hr = chosen.r / chosen.weight
  const hg = chosen.g / chosen.weight
  const hb = chosen.b / chosen.weight
  const [h] = rgbToHsl([hr / 255, hg / 255, hb / 255])
  // 归一化为稳定的中等明度氛围主色，保证作为 --glow 与后续表面派生时既有辨识度又不刺眼
  return solveLightness(h, 0.42, 0.085)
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

/**
 * 根据封面主色派生日夜两套完整底色与强调色。
 * - 深墨绿系封面（如《请将我深埋》）在暗色下配暖金黄强调色 + 深墨绿底色；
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

  // 暗色表面：保留封面色相的深邃底色与弹层色，严格控制亮度使 ink/ink2/ink3 均 >= 4.5:1
  const darkSurfaceSat = Math.min(0.52, Math.max(0.24, s * 0.72))
  const darkBg = solveLightness(h, darkSurfaceSat, 0.009)
  const darkPop = solveLightness(h, Math.min(0.48, darkSurfaceSat * 0.92), 0.022)
  const darkAcc = isDeepInkGreen
    ? '#edd19a'
    : solveLightness(h, Math.min(0.84, Math.max(s, 0.56)), 0.52)

  // 浅色表面：柔和纸面融入封面色相，确保所有浅色文字与控件均 >= 4.5:1
  const lightSurfaceSat = Math.min(0.32, Math.max(0.16, s * 0.44))
  const lightBg = solveLightness(h, lightSurfaceSat, 0.845)
  const lightPop = solveLightness(h, Math.min(0.24, lightSurfaceSat * 0.7), 0.945)
  const lightAcc = isDeepInkGreen
    ? '#7c5a1c'
    : solveLightness(h, Math.min(0.82, Math.max(s, 0.58)), 0.125)

  const dark: CoverModeTheme = {
    bg: darkBg,
    pop: darkPop,
    veil: hexToRgbTuple(darkBg) ?? '9,12,11',
    glow: accentHex,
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
