import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import postcss from 'postcss'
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

// 只有历史 CSS 沿用文件末尾的存量清单，其余文件仍走统一守卫。
const files = walk('src').filter(file =>
  !/[\\/]styles[\\/]ported[\\/].*\.css$/.test(file) && path.basename(file) !== 'design.generated.css')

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

// 历史样式只允许存量收缩。按选择器单独记账，删除其中一项、调整声明顺序或
// 改用生成变量都不算新增；移出 @media、扩大选择器、换属性或复增都算新增。
type Budget = Record<string, number>
const compact = (value: string) => value.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',')
const namedColor = document.createElement('span').style
const colorWords = new Map<string, boolean>()
function portedStock(css: string) {
  const counts: Budget = {}
  postcss.parse(css).walkDecls(decl => {
    const scopes: string[][] = []
    for (let node = decl.parent; node && node.type !== 'root'; node = node.parent) {
      if (node.type === 'atrule') scopes.unshift(['@' + node.name + ' ' + compact(node.params)])
      if (node.type === 'rule') scopes.unshift(node.selectors.map(compact))
    }
    const selectors = scopes.reduce<string[]>((parents, names) =>
      parents.flatMap(parent => names.map(name => parent ? parent + ' / ' + name : name)), [''])
    const prop = decl.prop.startsWith('--') ? decl.prop : decl.prop.toLowerCase()
    const value = decl.value.replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase()
    function add(kind: string, token: string) {
      for (const selector of selectors) {
        const key = [selector, prop + (decl.important ? ' !important' : ''), kind, compact(token)].join(' | ')
        counts[key] = (counts[key] ?? 0) + 1
      }
    }
    for (const [token] of value.matchAll(/#[a-f\d]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/g)) {
      add('color', token)
    }
    for (const [word] of value.matchAll(/(?<![\w-])[a-z]+(?![\w(-])/g)) {
      // 在 transition / animation 中 background 是属性名，不是旧系统色。
      if (/^(transition|animation)(?:-|$)/.test(prop)) break
      if (['transparent', 'currentcolor', 'inherit', 'unset', 'initial', 'revert'].includes(word)) continue
      if (!colorWords.has(word)) {
        namedColor.color = ''
        namedColor.color = word
        colorWords.set(word, !!namedColor.color)
      }
      if (colorWords.get(word)) add('color', word)
    }
    for (const [, number, unit] of value.matchAll(/(?<![\w.])([+-]?\d*\.?\d+(?:e[+-]?\d+)?)(ms|s)\b/g)) {
      add('time', Number(number) * (unit === 's' ? 1000 : 1) + 'ms')
    }
    for (const [token] of value.matchAll(/(?:cubic-bezier|steps|linear)\([^)]*\)|(?<![\w-])(?:ease-in-out|ease-in|ease-out|ease|step-start|step-end|linear)(?![\w-])/g)) {
      add('easing', token)
    }
    if (prop === 'font-size' || prop === 'font') {
      for (const [size] of value.matchAll(/(?<![\w.-])\d*\.?\d+(?:px|pt|r?em|vw|vh|%)/g)) add('font', size)
    }
  })
  return counts
}

function excess(current: Budget, ceiling: Budget, previous: Budget = ceiling) {
  return Object.entries(current).flatMap(([key, count]) => {
    const allowed = Math.min(ceiling[key] ?? 0, previous[key] ?? 0)
    return count > allowed ? [key + ' (' + count + ' > ' + allowed + ')'] : []
  })
}

describe('ported 历史字面量迁移契约', () => {
  it('本地清单是上限，已迁走的条目不可借旧额度复增', () => {
    const cap = JSON.parse(readFileSync('src/ported-literals.v1.json', 'utf8')) as Record<string, Budget>
    const dir = 'src/styles/ported'
    // 源码压缩包不依赖 Git；有工作树时再与本次修改前已存在的用量取交集。
    const tracked = existsSync('../../.git') ? new Set(execFileSync('git',
      ['ls-tree', '-r', '--name-only', 'HEAD', '--', dir], { encoding: 'utf8' }).trim().split(/\r?\n/)) : null
    const problems: string[] = []
    const paths = existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }) : []
    for (const name of paths.filter(name => name.endsWith('.css'))) {
      const file = dir + '/' + name.replaceAll('\\', '/')
      const previous = !tracked ? undefined : tracked.has(file)
        ? portedStock(execFileSync('git', ['show', 'HEAD:./' + file], { encoding: 'utf8' })) : {}
      const current = portedStock(readFileSync(file, 'utf8'))
      for (const issue of excess(current, cap[file] ?? {}, previous)) problems.push(file + ': ' + issue)
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('格式调整、删除重复用量、减少适用范围、换生成变量均可', () => {
    const before = portedStock('.a,.b{color:#ABC;transition:.3s ease, .3s ease}')
    const after = portedStock('/* #000 */ .b { transition: 300ms ease; color: var(--ink) }')
    expect(Object.keys(after)).toHaveLength(2)
    expect(excess(after, before)).toEqual([])
    expect(excess(before, before, after)).not.toEqual([])
  })

  it('同值复制、改色、换属性、扩大选择器或去掉媒体限制也须被拦截', () => {
    const css = '@media (min-width: 90em) { .a { color: #abc } }'
    const before = portedStock(css)
    for (const changed of [css + css, css.replace('#abc', '#aac'), css.replace('color', 'background'),
      css.replace('.a', '.a, .b'), '.a { color: #abc }']) {
      expect(excess(portedStock(changed), before), changed).not.toEqual([])
    }
  })

  it('覆盖多行、变量回落、渐变、长短写时长和缓动，不把 linear-gradient 当成 linear', () => {
    for (const value of ['#ffbbdd', 'rgb(20 30 40)', 'hsl(20 20% 30%)', 'red', 'var(--fg, #fff)',
      'linear-gradient(#fff, transparent)', '-20ms', '.4s', 'ease-in-out', 'linear', 'linear(0, 1)',
      'steps(2)', 'cubic-bezier(\n.2,.3,.5,1)']) {
      expect(excess(portedStock('.a { --test: ' + value + ' }'), {}), value).not.toEqual([])
    }
    expect(portedStock('.a { background: linear-gradient(var(--ink), transparent); transition: background var(--dur-fade) }')).toEqual({})
  })
})
