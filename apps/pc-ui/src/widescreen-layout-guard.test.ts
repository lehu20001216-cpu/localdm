import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = path.resolve(__dirname)
const STYLES_ROOT = path.join(SRC_ROOT, 'styles')
const EXEMPT_GENERATED = new Set(['design.generated.css', 'designSpec.generated.css'])

function walkCssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = statSync(file)
    if (info.isDirectory()) {
      walkCssFiles(file, out)
      continue
    }
    if (name.endsWith('.css') && !EXEMPT_GENERATED.has(name)) {
      out.push(file)
    }
  }
  return out
}

function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '')
}

function extractLeafRuleBlocks(css: string): Array<{ selector: string; body: string }> {
  const blocks: Array<{ selector: string; body: string }> = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const match of css.matchAll(re)) {
    blocks.push({
      selector: match[1].trim(),
      body: match[2].trim(),
    })
  }
  return blocks
}

describe('宽屏布局与深色滚动条防回归守卫', () => {
  it('main.tsx 末尾引入 global-widescreen.css 且包含全局深色细滚动条与宽屏居中规则', () => {
    const mainSource = readFileSync(path.join(SRC_ROOT, 'main.tsx'), 'utf8')
    const cssImports = [...mainSource.matchAll(/import\s+['"](\.[^'"]+\.css)['"]/g)].map(m => m[1])
    expect(cssImports).toContain('./styles/global-widescreen.css')
    expect(cssImports.at(-1)).toBe('./styles/global-widescreen.css')

    const globalCss = stripCssComments(readFileSync(path.join(STYLES_ROOT, 'global-widescreen.css'), 'utf8'))
    expect(globalCss).toMatch(/scrollbar-width\s*:\s*thin/)
    expect(globalCss).toMatch(/scrollbar-color\s*:\s*color-mix\(in srgb,\s*var\(--ink\)\s+18%,\s*transparent\)\s+transparent/)
    expect(globalCss).toMatch(/::-webkit-scrollbar\s*\{[^}]*width\s*:\s*6px/s)
    expect(globalCss).toMatch(/::-webkit-scrollbar-track[\s\S]*?background\s*:\s*transparent/)
    expect(globalCss).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*color-mix\(in srgb,\s*var\(--ink\)\s+18%,\s*transparent\)[^}]*border-radius\s*:\s*999px/s)
    expect(globalCss).toMatch(/::-webkit-scrollbar-thumb:hover\s*\{[^}]*color-mix\(in srgb,\s*var\(--ink\)\s+32%,\s*transparent\)/s)

    expect(globalCss).toMatch(/\.is-reveal\s+\.recap\s*\{[^}]*left\s*:\s*50%[^}]*translateX\(-50%\)/s)
    expect(globalCss).toMatch(/\.fy-extract-bins\s*\{[^}]*position\s*:\s*static/s)
    expect(globalCss).toMatch(/\.fy-vote-tally\s*\{[^}]*left\s*:\s*50%[^}]*translateX\(-50%\)/s)

    expect(globalCss).toMatch(/--fy-drawer-width\s*:\s*clamp\(276px,\s*22vw,\s*316px\)/)
    expect(globalCss).toMatch(/--fy-drawer-clearance\s*:\s*calc\(var\(--fy-drawer-right\)\s*\+\s*var\(--fy-drawer-width\)\s*\+\s*var\(--fy-drawer-gap\)\)/)
    expect(globalCss).toMatch(/\.dg-host\s+\.ctrl\.fy-drawer\s*\{[^}]*right\s*:\s*var\(--fy-drawer-right\)[^}]*width\s*:\s*var\(--fy-drawer-width\)/s)
    expect(globalCss).toMatch(/\.dg-host\.fy-host\.has-drawer:not\(\.is-narrow-drawer\):not\(\.is-voting\):not\(\.is-prepared\)\s+\.fy-stage-wrap\s*\{[^}]*padding-right\s*:\s*var\(--fy-drawer-clearance\)/s)
    expect(globalCss).toMatch(/\.dg-host\s+\.dm-audio-ic\s*\{[^}]*display\s*:\s*inline-grid/s)
    expect(globalCss).toMatch(/\.dg-host\s+\.fy-stage-scroll\s+\.dm-text\s+\.dm-audio-ic\s+\.mini-bars\s*\{[^}]*display\s*:\s*inline-flex/s)
  })

  it('styles 目录下除受豁免生成文件外，滚动容器不再把 overflow-y: auto 与过约束窄宽写在同一规则块', () => {
    const violations: string[] = []
    for (const file of walkCssFiles(STYLES_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/')
      const css = stripCssComments(readFileSync(file, 'utf8'))
      for (const { selector, body } of extractLeafRuleBlocks(css)) {
        const hasScrollY = /\boverflow(?:-y)?\s*:\s*auto\b/.test(body)
        if (!hasScrollY) continue
        const hasZeroHorizontalEdges = /\bleft\s*:\s*0(?:px)?\b/.test(body) && /\bright\s*:\s*0(?:px)?\b/.test(body)
        const hasNarrowMinWidth = /\bwidth\s*:\s*min\(\s*\d+px\s*,/.test(body)
        if (hasZeroHorizontalEdges && hasNarrowMinWidth) {
          violations.push(`${rel} (${selector}): overflow-y: auto 与 left:0; right:0; width:min(...) 同块过约束`)
        }
        if (selector.includes('.fy-stage-scroll') && /\b(?:max-)?width\s*:\s*min\(\s*660px\b/.test(body)) {
          violations.push(`${rel} (${selector}): .fy-stage-scroll 滚动区不允许再锁死 min(660px, ...) 窄宽`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('已清理的 p2.css 等文件不再出现写死 1152x720 大屏左偏的固定像素坐标', () => {
    const p2Css = stripCssComments(readFileSync(path.join(STYLES_ROOT, 'p2.css'), 'utf8'))
    const mobileIdx = p2Css.indexOf('@media(max-width:760px)')
    const p2Desktop = mobileIdx >= 0 ? p2Css.slice(0, mobileIdx) : p2Css

    expect(p2Desktop).toContain('--p2-edge')
    expect(p2Desktop).not.toMatch(/left\s*:\s*(?:24|70|462|472)px/)
    expect(p2Desktop).not.toMatch(/right\s*:\s*(?:24|40|70)px/)
    expect(p2Desktop).not.toMatch(/#p2s[1-3]\s+\.work[^}]*width\s*:\s*(?:760|780)px/)

    const stageCss = stripCssComments(readFileSync(path.join(STYLES_ROOT, 'ported', 'stage.css'), 'utf8'))
    expect(stageCss).not.toMatch(/\bleft\s*:\s*120px\b/)

    const hostCss = stripCssComments(readFileSync(path.join(STYLES_ROOT, 'ported', 'host.css'), 'utf8'))
    expect(hostCss).not.toMatch(/\bleft\s*:\s*150px\b/)

    const p3Css = stripCssComments(readFileSync(path.join(STYLES_ROOT, 'p3.css'), 'utf8'))
    expect(p3Css).not.toMatch(/\.more-menu\s*\{[^}]*\bleft\s*:\s*368px\b/s)
  })

  it('prefers-reduced-motion: reduce 不得把关闭态浮层强行设为 opacity: 1', () => {
    const violations: string[] = []
    const closedOverlayRe = /\.(?:fy-phase-directory|p3-jump-confirm|p3-directory-tip)(?![.#\w-]*(?:open|show|is-show))/
    for (const file of walkCssFiles(STYLES_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, '/')
      const css = stripCssComments(readFileSync(file, 'utf8'))
      const mediaRe = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g
      for (const match of css.matchAll(mediaRe)) {
        const start = match.index! + match[0].length
        let depth = 1
        let end = start
        while (end < css.length && depth > 0) {
          if (css[end] === '{') depth++
          else if (css[end] === '}') depth--
          end++
        }
        const mediaBody = css.slice(start, end - 1)
        for (const { selector, body } of extractLeafRuleBlocks(mediaBody)) {
          if (!/\bopacity\s*:\s*1\b/.test(body)) continue
          const selectors = selector.split(',').map(s => s.trim())
          for (const sel of selectors) {
            if (closedOverlayRe.test(sel)) {
              violations.push(`${rel} (${sel}): prefers-reduced-motion 下禁止给关闭态浮层写 opacity: 1`)
            }
          }
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('剧本库不写死固定书本数量（如 === 4）来切换整页布局', () => {
    const libSrc = readFileSync(path.join(SRC_ROOT, 'ProductionLibraryScreen.tsx'), 'utf8')
    expect(libSrc).not.toMatch(/\bhasFilledShelf\s*=[^\n]*===\s*4\b/)
  })

  it('生产界面不出现写死无条件 disabled 且假装可操作的目录/弹窗主按钮（False Affordance）', () => {
    const files = ['ProductionShell.tsx', 'ProductionLibraryScreen.tsx']
    const violations: string[] = []
    const fakeDisabledCta = /<button\b[^>]*className=["'][^"']*(?:p3-jump-go|fy-step-next)[^"']*["'][^>]*\bdisabled(?:\s|>|\/)|<button\b[^>]*\bdisabled(?:\s|>|\/)[^>]*title=["'][^"']*(?:尚未提供|暂不支持)[^"']*["']/g
    for (const name of files) {
      const src = readFileSync(path.join(SRC_ROOT, name), 'utf8')
      for (const match of src.matchAll(fakeDisabledCta)) {
        violations.push(`${name}: 发现写死无条件 disabled 的伪主按钮 -> ${match[0].slice(0, 120)}`)
      }
    }
    expect(violations).toEqual([])
  })
})
