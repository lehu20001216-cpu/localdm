import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = path.resolve(import.meta.dirname)

function readCss(rel: string): string {
  return readFileSync(path.join(SRC_ROOT, rel), 'utf8')
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('PC v2 统一主题令牌与防裁切容器守卫', () => {
  const tokensCss = stripComments(readCss('styles/v2-tokens.css'))
  const pcCss = stripComments(readCss('generated/v2-pc.css'))
  const bootCss = stripComments(readCss('styles/v2-boot.css'))
  const settingsCss = stripComments(readCss('styles/v2-settings.css'))
  const importCss = stripComments(readCss('styles/v2-import.css'))

  it('所有 PC v2 样式表均从单一共享 v2-tokens.css 继承，无冲突 --bg/--acc 覆盖块', () => {
    expect(pcCss).toContain("@import '../styles/v2-tokens.css'")
    expect(bootCss).toContain("@import './v2-tokens.css'")
    expect(settingsCss).toContain("@import './v2-tokens.css'")
    expect(importCss).toContain("@import './v2-tokens.css'")

    // Canonical night & day selectors live in v2-tokens.css
    for (const token of ['--bg:', '--ink:', '--ink2:', '--ink3:', '--hair:', '--soft:', '--acc:', '--on:', '--pop:', '--veil:', '--v2-danger:', '--v2-shadow:']) {
      expect(tokensCss).toContain(token)
    }
    // .v2-boot tokens must not shadow .v2-pc-viewport inside #dm-v2
    expect(tokensCss).toContain('.v2-boot:not(.v2-pc-viewport)')
    // Must not use !important on theme tokens so dynamic cover/pack inline styles win
    expect(tokensCss).not.toContain('!important')

    // No conflicting --bg or --acc token override blocks in sibling stylesheets
    expect(pcCss).not.toMatch(/#dm-v2(?:\.day|:not\(\.day\))?\s*\{[^}]*--(?:bg|acc)\s*:/)
    expect(bootCss).not.toMatch(/--(?:bg|acc)\s*:/)
    expect(settingsCss).not.toMatch(/--(?:bg|acc)\s*:/)
    expect(importCss).not.toMatch(/--(?:bg|acc)\s*:/)
  })

  it('PC v2 样式表中非令牌硬编码 hex 与 rgba 颜色字面量为 0', () => {
    const files = [
      ['generated/v2-pc.css', pcCss],
      ['styles/v2-boot.css', bootCss],
      ['styles/v2-settings.css', settingsCss],
      ['styles/v2-import.css', importCss],
    ] as const

    const violations: string[] = []
    for (const [name, css] of files) {
      // Remove custom property declarations (--foo: value) to audit property values
      const nonToken = css.replace(/--[a-z0-9-]+\s*:[^;}]+/gi, '')
      const hexes = nonToken.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
      const rgbas = (nonToken.match(/rgba?\([^)]*\)/gi) ?? []).filter(m => !/var\(/.test(m))
      if (hexes.length || rgbas.length) {
        violations.push(`${name}: hex=${JSON.stringify(hexes)} rgba=${JSON.stringify(rgbas)}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('#dm-v2 .say 使用细滚动条与透明遮罩底部渐隐提示，并为 comfort/theater 提高高度上限且不越过 .ctl (top: 500px)', () => {
    expect(pcCss).toMatch(/#dm-v2 \.say\{[^}]*scrollbar-width:thin/)
    expect(pcCss).not.toMatch(/#dm-v2 \.say\{[^}]*scrollbar-width:none/)
    expect(pcCss).toMatch(/#dm-v2 \.say\{[^}]*padding-bottom:22px[^}]*-webkit-mask-image:linear-gradient\(to bottom,var\(--v2-mask-solid\) calc\(100% - 22px\),transparent\);mask-image:linear-gradient\(to bottom,var\(--v2-mask-solid\) calc\(100% - 22px\),transparent\)/)
    expect(pcCss).not.toMatch(/#dm-v2 \.say::after/)
    expect(pcCss).toMatch(/#dm-v2 \[data-size=comfort\] \.say\{[^}]*top:230px;max-height:260px/)
    expect(pcCss).toMatch(/#dm-v2 \[data-size=theater\] \.say\{[^}]*top:210px;max-height:280px/)
    // 230 + 260 = 490 <= 500, 210 + 280 = 490 <= 500 -> preserves clearance above .ctl
    expect(pcCss).toMatch(/#dm-v2 \.ctl\{top:500px/)
  })

  it('#dm-v2 .ask 与 textarea 支持多行自适应高度，同时与 .tools (top: 676px) 保持净空', () => {
    expect(pcCss).toMatch(/#dm-v2 \.ask\{[^}]*bottom:206px;height:auto;min-height:64px;max-height:100px/)
    expect(pcCss).toMatch(/#dm-v2 \.ask textarea\{[^}]*field-sizing:content[^}]*max-height:84px/)
    expect(pcCss).toMatch(/#dm-v2 \.tools\{left:88px;top:676px\}/)
  })

  it('设置页 .p5-validation 移除 30px 裁切上限，.voices 使用可读最小列宽与横向滚动提示', () => {
    expect(settingsCss).not.toMatch(/\.p5-validation\{[^}]*max-height:\s*30px/)
    expect(settingsCss).toMatch(/\.p5-validation\{[^}]*max-height:120px[^}]*white-space:pre-wrap/)
    expect(settingsCss).not.toMatch(/\.voices\{[^}]*grid-auto-columns:\s*12\.5%/)
    expect(settingsCss).toMatch(/\.voices\{[^}]*grid-auto-columns:minmax\(184px,1fr\)[^}]*scrollbar-width:thin/)
  })

  it('导入向导 .wz .msg 预留右侧响应式净空，避免与 .ft1 按钮重叠', () => {
    expect(importCss).not.toMatch(/\.wz \.msg\s*\{[^}]*max-width:\s*1060px/)
    expect(importCss).toMatch(/\.wz \.msg\s*\{[^}]*left:96px;right:380px;max-width:calc\(100% - 476px\)/)
  })

  it('全视口 .v2-viewport-frame 承接连续氛围光，无封面回退与主持页均保留沉静深墨绿光晕', () => {
    expect(tokensCss).toContain('.v2-viewport-frame,')
    expect(tokensCss).toContain('.v2-viewport-frame.day,')
    expect(pcCss).toMatch(/\.v2-viewport-frame::before\{[^}]*radial-gradient\(58% 78% at 62% 34%/)
    expect(pcCss).toContain('.v2-viewport-frame>#dm-v2{background:transparent}')
    expect(pcCss).not.toMatch(/\[data-fallback=true\]\s*\.bd::before\s*\{[^}]*opacity\s*:\s*0/)
    expect(pcCss).not.toMatch(/\[data-live-scene=host\]\s*\.bd\s*\{[^}]*--glow\s*:\s*var\(--high/)
  })

  it('v2-pc.css 不含全局浮动 #dm-v2 .err 碰撞规则，并为详情页行内校验提供基于令牌的 #dm-v2 .dt .hint.err 样式', () => {
    expect(pcCss).not.toMatch(/#dm-v2 \.err\s*\{[^}]*(?:position:\s*absolute|translate:\s*-50% 0)/)
    expect(pcCss).toMatch(/#dm-v2 \.err-toast\s*\{[^}]*position:\s*absolute/)
    expect(pcCss).toMatch(/#dm-v2 \.dt \.hint\.err\s*\{[^}]*color:\s*var\(--v2-danger\)/)
    expect(pcCss).not.toMatch(/#dm-v2 \.dt \.hint\.err\s*\{[^}]*(?:position:\s*absolute|translate:\s*-50% 0)/)
  })
})
