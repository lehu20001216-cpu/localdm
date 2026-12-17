import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 第二版电脑端采用 Chromium 同内核直接移植设计稿 HTML/CSS/SVG 的路线：
// 不再强制非生成文件绕道第一代 designSpec.provenance.json 的字号/时长/曲线变量，
// 仅保留两项真正的跨主题安全底线：
// 1) 日夜表面与文字 WCAG 对比度达标（check-contrast.mjs）；
// 2) 所有引用的 CSS 自定义属性 var(--...) 均有定义（无拼写悬空变量）。

type Provenance = {
  colors: Record<string, { night: { value: string }; day: { value: string } }>
  numeric: Record<string, unknown>
  pinned: Record<string, unknown>
}
const SRC_ROOT = path.resolve(import.meta.dirname)
const APP_ROOT = path.resolve(SRC_ROOT, '..')

const provenance = JSON.parse(readFileSync(path.join(SRC_ROOT, 'styles/designSpec.provenance.json'), 'utf8')) as Provenance
const productCss = readFileSync(path.join(SRC_ROOT, 'generated/tokens.css'), 'utf8')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = statSync(file)
    if (info.isDirectory()) {
      if (name !== 'node_modules') walk(file, out)
      continue
    }
    if (
      /\.(css|ts|tsx)$/.test(name) &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.test.tsx') &&
      !name.endsWith('.d.ts')
    ) {
      out.push(file)
    }
  }
  return out
}

const allSourceFiles = walk(SRC_ROOT)
const DEFINITION_RE = /['"]?(--[a-z0-9-]+)['"]?\s*:/gi
const USAGE_RE = /var\(\s*(--[a-z0-9-]+)\s*(?:,([^)]+))?\)/gi
// radix、键盘内衬与设计稿运行时行内注入变量（如 --a/--k/--d/--n/--p/--q/--o/--h/--ov/--r/--sp/--pic/--c/--glow）允许运行时赋值
const RUNTIME_VARS = /^--(radix-|kb-inset-js|a$|k$|d$|n$|p$|q$|o$|h$|ov$|r$|sp$|pic$|c$|glow$|gs$|dur$|mh$|mlevel$|pct$|sx$|sy$)/

const defined = new Set<string>([
  ...Object.keys(provenance.colors),
  ...Object.keys(provenance.numeric),
  ...Object.keys(provenance.pinned),
])

type DanglingUsage = { file: string; line: number; name: string }
const usages: DanglingUsage[] = []

for (const file of allSourceFiles) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    for (const match of lines[i].matchAll(DEFINITION_RE)) {
      defined.add(match[1])
    }
    if (/[\\/]styles[\\/]ported[\\/]/.test(file) || path.basename(file) === 'design.generated.css') continue
    for (const match of lines[i].matchAll(USAGE_RE)) {
      const hasFallback = typeof match[2] === 'string' && match[2].trim().length > 0
      if (!hasFallback) {
        usages.push({ file, line: i + 1, name: match[1] })
      }
    }
  }
}

describe('主题对比度与 CSS 变量完整性守卫', () => {
  it('日夜四级表面及玻璃层都达到各自的正文、次级和辅助字对比度', () => {
    const rows = JSON.parse(execFileSync(process.execPath, [path.join(APP_ROOT, 'scripts/check-contrast.mjs')], { cwd: APP_ROOT, encoding: 'utf8' }))
    expect(rows).toHaveLength(16)
    expect(productCss).toContain('--day-ink:')
  })

  it('所有无默认值回退的 CSS 自定义属性 var(--...) 均有定义', () => {
    const dangling = usages.filter(u => !defined.has(u.name) && !RUNTIME_VARS.test(u.name))
    expect(dangling.map(v => `${path.relative(APP_ROOT, v.file)}:${v.line} ${v.name}`)).toEqual([])
  })

  it('v2-pc.css 与 p5.css 浅色文本对比度及 v2 focus-visible 规则符合 WCAG 2.2 AA', () => {
    const v2TokensCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-tokens.css'), 'utf8')
    const v2Css = readFileSync(path.join(SRC_ROOT, 'generated/v2-pc.css'), 'utf8')
    const v2ImportCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-import.css'), 'utf8')
    const p5Css = readFileSync(path.join(SRC_ROOT, 'styles/ported/p5.css'), 'utf8')
    // Light theme tokens darkened for >= 4.5:1 contrast
    expect(v2TokensCss).toContain('#dm-v2.day,')
    expect(v2TokensCss).toMatch(/--ink3:\s*#695A51/)
    expect(v2TokensCss).toMatch(/--v2-brand-claude:\s*#c45b3a/i)
    expect(v2Css).toContain('--v2-acc-d: #AC2468')
    expect(p5Css).toContain('#p5s3 .sc-layer[data-local="day"]{')
    expect(p5Css).toContain('--ink3:#695A51')
    expect(p5Css).toContain('--warn:#A63621')
    expect(p5Css).toContain('--ink3:#ACA096')
    // Zero-specificity reset & no unguarded outline:0 overrides on v2 inputs/textareas
    expect(v2Css).toContain('#dm-v2 :where(input:not([type=range]), textarea){outline:0}')
    expect(v2Css).not.toMatch(/#dm-v2 input:not\(\[type=range\]\)\s*\{[^}]*outline\s*:\s*0/)
    expect(v2Css).not.toMatch(/#dm-v2 \.syn-input\s*\{[^}]*outline\s*:\s*0/)
    expect(v2Css).not.toMatch(/#dm-v2 \.ask textarea\s*\{[^}]*outline\s*:\s*0/)
    expect(v2Css).not.toMatch(/#dm-v2 \.ml input\s*\{[^}]*outline\s*:\s*0/)
    expect(v2Css).not.toMatch(/#dm-v2 \.all \.hd input\s*\{[^}]*outline\s*:\s*0/)
    expect(v2ImportCss).not.toMatch(/#dm-v2 \.import-screen \.fe textarea\s*\{[^}]*outline\s*:\s*0/)
    expect(v2Css).toContain('@media (forced-colors: active)')
  })

  it('p2.css、v2-import.css 与 Checkbox 原语满足 WCAG 2.2 SC 2.5.8 24px 最小目标尺寸', () => {
    const p2Css = readFileSync(path.join(SRC_ROOT, 'styles/p2.css'), 'utf8')
    const v2ImportCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-import.css'), 'utf8')
    const stylesCss = readFileSync(path.join(SRC_ROOT, 'styles.css'), 'utf8')
    const checkboxTsx = readFileSync(path.join(SRC_ROOT, 'components/primitives/checkbox.tsx'), 'utf8')

    // Unscoped 24px minimum target floor on .p2-stage button
    expect(p2Css).toMatch(/\.p2-stage button\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    // Unscoped .import-screen target-size fallbacks for wizard controls
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen button\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen \.cols \.it\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen \.fe li button\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen \.fe \.tabs button,\s*\.import-screen \.assignment-groups button,\s*\.import-screen \.assignment-cards button\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen \.source-list\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    expect(v2ImportCss).toMatch(/(?:^|\n)\.import-screen \.tx\{[^}]*min-height:\s*24px[^}]*min-width:\s*24px/)
    // Checkbox keeps 16x16px visual box while expanding hit target to 24x24px via centered ::before
    expect(stylesCss).toMatch(/\[data-slot=checkbox\]\s*\{[^}]*position:\s*relative[^}]*width:\s*16px[^}]*height:\s*16px/)
    expect(stylesCss).toMatch(/\[data-slot=checkbox\]::before\s*\{[^}]*min-width:\s*24px[^}]*min-height:\s*24px/)
    expect(checkboxTsx).toContain('relative')
    expect(checkboxTsx).toContain('before:min-w-6')
    expect(checkboxTsx).toContain('before:min-h-6')
  })
})
