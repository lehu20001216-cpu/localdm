import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 设计数字只准来自 parity/spec 和 paletale.tokens.json 的生成结果。
// 非生成文件里出现设计用的颜色、px 字号、ms/s 动效时长、cubic-bezier 即失败。

type Provenance = {
  colors: Record<string, { night: { value: string }; day: { value: string } }>
  numeric: Record<string, unknown>
  pinned: Record<string, unknown>
}
const provenance = JSON.parse(readFileSync('src/styles/designSpec.provenance.json', 'utf8')) as Provenance
const GENERATED = 'designSpec.generated.css'


function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = statSync(file)
    if (info.isDirectory()) { if (name !== 'node_modules') walk(file, out); continue }
    if (/\.(css|ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx') && name !== GENERATED && !name.startsWith('designSpec.generated.') && !/^src[\\/]generated[\\/]/.test(file) && !name.endsWith('.d.ts')) out.push(file)
  }
  return out
}

// src/styles/ported/** 是从设计稿原文照搬的规则（见 PARITY.md 第七轮），
// 里面的设计值本来就该是字面量，不该来自 parity/spec 生成变量；
// 它们另有一条守卫（文件末尾「照搬文件里的设计值必须能在设计稿原文里找到」）。
const files = walk('src').filter(file =>
  !/[\\/]styles[\\/]ported[\\/]/.test(file) && path.basename(file) !== 'design.generated.css')

function normalizeColor(raw: string): string | null {
  const text = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)
  if (hex) {
    const h = hex[1]
    const to = (s: string) => parseInt(s.length === 1 ? s + s : s, 16)
    if (h.length === 3 || h.length === 4) return `${to(h[0])},${to(h[1])},${to(h[2])},${h.length === 4 ? to(h[3]) / 255 : 1}`
    if (h.length === 6 || h.length === 8) return `${to(h.slice(0, 2))},${to(h.slice(2, 4))},${to(h.slice(4, 6))},${h.length === 8 ? to(h.slice(6, 8)) / 255 : 1}`
    return null
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text)
  if (!rgb) return null
  const parts = rgb[1].split(/[,/]/).map(x => x.trim()).filter(Boolean)
  if (parts.length < 3) return null
  const channel = (s: string) => s.endsWith('%') ? Math.round(parseFloat(s) * 2.55) : parseFloat(s)
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])
  return `${channel(parts[0])},${channel(parts[1])},${channel(parts[2])},${alpha}`
}

const designColors = new Set<string>()
// Both the historical design and the effective product roles must stay tokenized.
const productCss = readFileSync('src/generated/tokens.css', 'utf8')
for (const match of productCss.matchAll(/--(?:bg|deep|panel|high|ink[23]?|line):\s*(#[\da-f]{6});/gi)) {
  const color = normalizeColor(match[1])
  if (color) designColors.add(color)
}
for (const per of Object.values(provenance.colors)) {
  for (const theme of ['night', 'day'] as const) {
    const value = normalizeColor(per[theme].value)
    if (value) designColors.add(value)
  }
}

function generatedFont(value: string) {
  const role = /^var\((--type-(?:display|title|section|body|meta|tabular))\)$/.exec(value.trim())
  return value.includes('var(--fs-') || (!!role && productCss.includes(role[1] + ':'))
}

type Violation = { file: string; line: number; rule: string; text: string }
const violations: Violation[] = []
const report = (file: string, line: number, rule: string, text: string) => violations.push({ file, line, rule, text: text.trim().slice(0, 120) })

for (const file of files) {
  const isCss = file.endsWith('.css')
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  let scope = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const match of line.matchAll(/(--[a-z0-9-]+)\s*:/g)) scope = match[1]

    // 1. 颜色字面量等于设计令牌值
    for (const match of line.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)/g)) {
      const normalized = normalizeColor(match[0])
      if (!normalized || !designColors.has(normalized)) continue
      report(file, i + 1, '设计令牌颜色写成了字面量', match[0])
    }

    // 2. px 字号 / 数值字号
    if (isCss) {
      for (const match of line.matchAll(/font-size\s*:\s*([^;]+)/g)) {
        if (!generatedFont(match[1])) report(file, i + 1, '字号不是生成变量', match[0])
      }
    } else {
      for (const match of line.matchAll(/fontSize\s*:\s*([^,}]+)/g)) {
        if (!generatedFont(match[1])) report(file, i + 1, '字号不是生成变量', match[0])
      }
    }

    // 3. 动效时长 / 缓动
    const motionDeclaration = isCss
      ? /^\s*(transition|animation|transition-duration|transition-delay|animation-duration|animation-delay)\s*:/.test(line)
      : false
    if (isCss && motionDeclaration) {
      for (const match of line.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g)) {
        if (parseFloat(match[1]) === 0) continue
        report(file, i + 1, '动效时长不是生成变量', match[0])
      }
      for (const match of line.matchAll(/cubic-bezier\([^)]*\)|(?<![-\w])(ease-in-out|ease-in|ease-out|ease|linear)(?![\w-])/g)) {
        if (match[0].includes('linear-gradient')) continue
        report(file, i + 1, '缓动不是生成变量', match[0])
      }
    }
    if (!isCss) {
      for (const match of line.matchAll(/cubic-bezier\([^)]*\)/g)) report(file, i + 1, '缓动不是生成变量', match[0])
      // JS 动画的时长同样只能来自 designSpec.generated.ts
      for (const match of line.matchAll(/\bduration\s*:\s*([1-9]\d*)/g)) report(file, i + 1, '动效时长不是生成变量', match[0])
      for (const match of line.matchAll(/\btransition\s*:\s*['"`]([^'"`]+)/g)) {
        if (/\d+(\.\d+)?m?s\b/.test(match[1]) && !match[1].includes('var(--dur-')) report(file, i + 1, '动效时长不是生成变量', match[0])
      }
    }
    void scope
  }
}

// 引用的自定义属性必须有定义（防止改样式时引用到不存在的设计变量）。
const DEFINITION_RE = /['"]?(--[a-z0-9-]+)['"]?\s*:/g
const USAGE_RE = /var\((--[a-z0-9-]+)/g

const definitionSources = ['src/styles/designSpec.generated.css', 'src/generated/tokens.css']
  .map(file => readFileSync(file, 'utf8'))
  .join('\n')
const defined = new Set<string>([
  ...[...definitionSources.matchAll(DEFINITION_RE)].map(match => match[1]),
  ...Object.keys(provenance.colors),
  ...Object.keys(provenance.numeric),
  ...Object.keys(provenance.pinned)
])
// radix 与键盘内衬由运行时注入，不在样式表里声明。
const RUNTIME_VARS = /^--(radix-|kb-inset-js)/
const usages: Violation[] = []
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    for (const match of lines[i].matchAll(DEFINITION_RE)) defined.add(match[1])
    for (const match of lines[i].matchAll(USAGE_RE)) usages.push({ file, line: i + 1, rule: '引用了未定义的设计变量', text: match[1] })
  }
}

describe('设计数字字面量守卫', () => {
  it('日夜四级表面及玻璃层都达到各自的正文、次级和辅助字对比度', () => {
    const rows = JSON.parse(execFileSync(process.execPath, ['scripts/check-contrast.mjs'], { encoding: 'utf8' }))
    expect(rows).toHaveLength(16)
    expect(generatedFont('var(--type-meta)')).toBe(true)
    expect(generatedFont('var(--type-fake)')).toBe(false)
    expect(generatedFont('var(--type-body) 16px')).toBe(false)
    expect(productCss).toContain('--day-ink:')
    const [fallback, product] = productCss.split('/* Product roles */')
    expect(fallback).toContain('@layer paletale-fallback')
    expect(product).not.toContain('--book-tone-')
    expect(product).not.toContain('--brass:')
    expect(readFileSync('src/styles/p5.css', 'utf8')).toContain('--ink:var(--day-ink);')
    const shell = readFileSync('src/styles/design.generated.css', 'utf8')
    expect(shell).not.toMatch(/(?:^|\n)(?:html\[data-theme="light"\] )?\.dg\{[^}]*--(?:bg|deep|panel|high|ink[23]?|line):/)
    const styles = readFileSync('src/styles.css', 'utf8')
    expect(styles).toMatch(/@import "\.\/styles\/designSpec\.generated\.css";[\s\S]*@import "\.\/generated\/tokens\.css";/)
  })

  it('非生成文件里没有设计用的颜色 / 字号 / 时长 / 缓动字面量', () => {
    expect(violations.map(v => `${v.file}:${v.line} [${v.rule}] ${v.text}`)).toEqual([])
  })

  it('引用的设计变量都有定义', () => {
    const dangling = usages.filter(usage => !defined.has(usage.text) && !RUNTIME_VARS.test(usage.text))
    expect(dangling.map(v => `${v.file}:${v.line} ${v.text}`)).toEqual([])
  })
})

// ---------- 照搬文件（src/styles/ported/**）专用守卫 ----------
import { readdirSync as readdirSyncPorted, statSync as statSyncPorted } from 'node:fs'
import { designSourcePath } from '../scripts/extract-design-css.mjs'
import { readDesignCss } from '../scripts/extract-design-css.mjs'

function portedFiles(dir = 'src/styles/ported', out: string[] = []): string[] {
  for (const name of readdirSyncPorted(dir)) {
    const file = path.join(dir, name)
    if (statSyncPorted(file).isDirectory()) { portedFiles(file, out); continue }
    if (name.endsWith('.css')) out.push(file)
  }
  return out
}

function designAvailable(): boolean {
  try { return statSyncPorted(designSourcePath()).isFile() } catch { return false }
}

const designHtml = designAvailable() ? readFileSync(designSourcePath(), 'utf8') : ''
const inlineDesignStyles = [...designHtml.matchAll(/\bstyle=(["'])([\s\S]*?)\1/g)].map(match => match[2]).join('\n')
const designText = designAvailable() ? `${readDesignCss().text}\n${inlineDesignStyles}`.replace(/\s+/g, ' ') : ''

describe.skipIf(!designAvailable())('照搬文件里的设计值必须能在设计稿原文里找到', () => {
  it('ported/** 里的颜色 / 时长 / 缓动都来自设计稿', () => {
    const problems: string[] = []
    for (const file of portedFiles()) {
      const text = readFileSync(file, 'utf8')
      const found = [
        ...text.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)/g),
        ...text.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g),
        ...text.matchAll(/cubic-bezier\([^)]*\)/g)
      ].map(match => match[0])
      for (const value of found) {
        const normalized = value.replace(/\s+/g, ' ')
        if (designText.includes(normalized)) continue
        // rgba 的写法设计稿可能带空格差异，归一后再比一次
        if (designText.replace(/, /g, ',') .includes(normalized.replace(/, /g, ','))) continue
        problems.push(`${file}: ${value} 在设计稿里找不到`)
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })
})
