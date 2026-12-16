import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  coverThemeToCssVars,
  deriveCoverSurfaceTheme,
  hexToRgbTuple,
  parseHexRgb,
  sampleCoverHexFromPixels,
} from './coverTheme'

function makeSolidRgba(r: number, g: number, b: number, count = 400, a = 255): Uint8ClampedArray {
  const out = new Uint8ClampedArray(count * 4)
  for (let i = 0; i < count; i++) {
    out[i * 4] = r
    out[i * 4 + 1] = g
    out[i * 4 + 2] = b
    out[i * 4 + 3] = a
  }
  return out
}

function makeMixedRgba(segments: Array<{ rgb: [number, number, number]; count: number }>): Uint8ClampedArray {
  const total = segments.reduce((sum, seg) => sum + seg.count, 0)
  const out = new Uint8ClampedArray(total * 4)
  let offset = 0
  for (const { rgb: [r, g, b], count } of segments) {
    for (let i = 0; i < count; i++) {
      out[offset++] = r
      out[offset++] = g
      out[offset++] = b
      out[offset++] = 255
    }
  }
  return out
}

describe('封面动态取色与自适应底色', () => {
  it('《请将我深埋》低彩度深墨绿封面可提取深墨绿底色并搭配暖黄强调色', () => {
    // 还原 .local/design/第二版/图深/剧-深埋.webp 的像素分布：大量低彩度墨绿 + 深黑底 + 灰白标题
    const shenmaiPixels = makeMixedRgba([
      { rgb: [59, 68, 65], count: 240 },
      { rgb: [36, 46, 42], count: 160 },
      { rgb: [12, 16, 15], count: 120 },
      { rgb: [236, 234, 228], count: 40 },
    ])
    const hex = sampleCoverHexFromPixels(shenmaiPixels)
    expect(hex).toMatch(/^#[0-9a-f]{6}$/i)
    const theme = deriveCoverSurfaceTheme(hex!)
    expect(theme).not.toBeNull()

    // 深墨绿底色：绿通道高于红通道，且整体保持第二版沉静低彩度深墨绿（不偏亮/不刺眼）
    const [dr, dg, db] = parseHexRgb(theme!.dark.bg)!
    expect(dg).toBeGreaterThan(dr)
    expect(dg).toBeGreaterThanOrEqual(db)
    expect(dg * 255).toBeLessThanOrEqual(20)
    expect((dg - dr) * 255).toBeLessThanOrEqual(8)

    const [gr, gg, gb] = parseHexRgb(theme!.dark.glow)!
    expect(gg).toBeGreaterThan(gr)
    expect((gg - gr) / Math.max(gr, gg, gb)).toBeLessThan(0.32)

    // 暖金黄强调色（日夜均保持暖黄/琥珀调），日场底色锚定第二版温润石纸色 #ebe8e1（无冷灰绿接缝）
    expect(theme!.dark.acc).toBe('#edd19a')
    expect(theme!.light.acc).toBe('#7c5a1c')
    expect(theme!.light.bg).toBe('#ebe8e1')
    expect(theme!.light.pop).toBe('#faf8f3')
    expect(theme!.light.veil).toBe('235,232,225')
  })

  it('《年轮》高彩度暗红封面保持深沉克制的暗锈红底色与暖陶金强调色（不偏亮、不偏粉）', () => {
    const theme = deriveCoverSurfaceTheme('#8c3637')
    expect(theme).not.toBeNull()
    const [br, bg] = parseHexRgb(theme!.dark.bg)!
    expect(br).toBeGreaterThan(bg)
    expect(br * 255).toBeLessThanOrEqual(28)

    const [glr, glg] = parseHexRgb(theme!.dark.glow)!
    expect(glr).toBeGreaterThan(glg)
    expect(glr * 255).toBeLessThanOrEqual(84)

    // 暖红封面暗色主按钮收敛为暖陶金/琥珀（g 明显高于 b，不褪成淡粉色）
    const [ar, ag, ab] = parseHexRgb(theme!.dark.acc)!
    expect(ar).toBeGreaterThan(ag)
    expect((ag - ab) * 255).toBeGreaterThanOrEqual(35)
    expect(contrastRatio(theme!.dark.on, theme!.dark.acc)).toBeGreaterThanOrEqual(4.5)
  })

  it('不同风格真实封面生成互不相同的日夜自适应背景，不再全部写死深绿', () => {
    const covers = [
      {
        name: '请将我深埋（深墨绿）',
        pixels: makeMixedRgba([
          { rgb: [59, 68, 65], count: 260 },
          { rgb: [14, 18, 17], count: 140 },
        ]),
      },
      {
        name: '年轮（暗红锈色）',
        pixels: makeMixedRgba([
          { rgb: [142, 46, 48], count: 240 },
          { rgb: [40, 18, 20], count: 160 },
        ]),
      },
      {
        name: '瑾园孤花（暖赭金）',
        pixels: makeMixedRgba([
          { rgb: [208, 156, 98], count: 220 },
          { rgb: [236, 228, 214], count: 180 },
        ]),
      },
      {
        name: '海蓝悬疑（深海蓝）',
        pixels: makeSolidRgba(34, 92, 152),
      },
      {
        name: '紫雾推理（靛紫）',
        pixels: makeSolidRgba(108, 72, 158),
      },
    ]

    const darkBgs = new Set<string>()
    const lightBgs = new Set<string>()
    const glows = new Set<string>()

    for (const cover of covers) {
      const hex = sampleCoverHexFromPixels(cover.pixels)
      expect(hex, cover.name).not.toBeNull()
      const theme = deriveCoverSurfaceTheme(hex!)
      expect(theme, cover.name).not.toBeNull()
      darkBgs.add(theme!.dark.bg)
      lightBgs.add(theme!.light.bg)
      glows.add(theme!.dark.glow)
    }

    expect(darkBgs.size).toBe(covers.length)
    expect(lightBgs.size).toBe(covers.length)
    expect(glows.size).toBe(covers.length)
  })

  it('全色轮与明暗/高低饱和度封面在日夜双主题下均满足 WCAG AA (>= 4.5:1) 对比度', () => {
    const samples: string[] = [
      // 明亮、暗沉、暖色、冷色、高饱和、低饱和
      '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#5856d6', '#ff2d55',
      '#f7d6e0', '#d8f3dc', '#cfe2ff', '#fff1c1', // 明亮浅色
      '#2a1418', '#14261f', '#131d33', '#2b1b36', // 暗沉深色
      '#6b5d56', '#566962', '#576273', '#6b5e70', // 低饱和
    ]
    for (let i = 0; i < 36; i++) {
      const angle = (i / 36) * Math.PI * 2
      const ch = (shift: number) => Math.round(127.5 + 127.5 * Math.cos(angle + shift))
      const hex = `#${[ch(0), ch((2 * Math.PI) / 3), ch((4 * Math.PI) / 3)]
        .map(v => v.toString(16).padStart(2, '0'))
        .join('')}`
      samples.push(hex)
    }

    for (const hex of samples) {
      const theme = deriveCoverSurfaceTheme(hex)
      expect(theme, hex).not.toBeNull()
      for (const mode of [theme!.dark, theme!.light]) {
        for (const surface of [mode.bg, mode.pop]) {
          expect(contrastRatio(mode.ink, surface), `${hex} ink`).toBeGreaterThanOrEqual(4.5)
          expect(contrastRatio(mode.ink2, surface), `${hex} ink2`).toBeGreaterThanOrEqual(4.5)
          expect(contrastRatio(mode.ink3, surface), `${hex} ink3`).toBeGreaterThanOrEqual(4.5)
          expect(contrastRatio(mode.acc, surface), `${hex} acc`).toBeGreaterThanOrEqual(4.5)
        }
        expect(contrastRatio(mode.on, mode.acc), `${hex} on/acc`).toBeGreaterThanOrEqual(4.5)
        expect(hexToRgbTuple(mode.bg)).toBe(mode.veil)
      }
    }
  })

  it('无主色/纯灰/透明/空像素与非法颜色值安全回退为 null', () => {
    expect(sampleCoverHexFromPixels([])).toBeNull()
    expect(sampleCoverHexFromPixels(makeSolidRgba(0, 0, 0))).toBeNull()
    expect(sampleCoverHexFromPixels(makeSolidRgba(128, 128, 128))).toBeNull()
    expect(sampleCoverHexFromPixels(makeSolidRgba(255, 255, 255))).toBeNull()
    expect(sampleCoverHexFromPixels(makeSolidRgba(200, 40, 40, 200, 0))).toBeNull()

    // 均匀杂色（多色相均分且低于高彩度门槛）应拒绝而非随机猜色
    const noise = makeMixedRgba([
      { rgb: [68, 60, 60], count: 100 },
      { rgb: [60, 68, 60], count: 100 },
      { rgb: [60, 60, 68], count: 100 },
      { rgb: [68, 68, 60], count: 100 },
    ])
    expect(sampleCoverHexFromPixels(noise)).toBeNull()

    expect(deriveCoverSurfaceTheme('#808080')).toBeNull()
    expect(deriveCoverSurfaceTheme('#000000')).toBeNull()
    expect(deriveCoverSurfaceTheme('url(/private)')).toBeNull()
    expect(deriveCoverSurfaceTheme('')).toBeNull()
  })

  it('coverThemeToCssVars 输出完整的日夜 CSS 自定义属性', () => {
    const theme = deriveCoverSurfaceTheme('#8c3637')!
    const darkVars = coverThemeToCssVars(theme, false)
    const lightVars = coverThemeToCssVars(theme, true)
    expect(darkVars['--bg']).toBe(theme.dark.bg)
    expect(darkVars['--pop']).toBe(theme.dark.pop)
    expect(darkVars['--veil']).toBe(theme.dark.veil)
    expect(darkVars['--glow']).toBe(theme.dark.glow)
    expect(lightVars['--glow']).toBe(theme.light.glow)
    expect(lightVars['--bg']).toBe(theme.light.bg)
    expect(lightVars['--bg']).not.toBe(darkVars['--bg'])
  })
})
