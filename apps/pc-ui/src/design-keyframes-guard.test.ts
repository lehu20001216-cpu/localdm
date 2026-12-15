import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// 动效完整性守卫（适配第二版 HTML/CSS 直接移植）：
// 不再锁死第一代 docs/ui-redesign 的旧关键帧白名单（避免阻塞第二版 rise/say/up/fade/deal/land/dw/pl0 等原生动画），
// 仅检查源码中所有 animation / animation-name 引用的关键帧名称均能在本地或生成样式中解析，杜绝悬空动画名。

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    const info = statSync(file)
    if (info.isDirectory()) {
      if (name === 'node_modules') continue
      walk(file, out)
      continue
    }
    if (/\.(css|ts|tsx)$/.test(name) && !name.endsWith('.d.ts') && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(file)
    }
  }
  return out
}

function declaredKeyframes(text: string): Set<string> {
  const names = new Set<string>()
  for (const m of text.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)\s*\{/g)) {
    names.add(m[1])
  }
  return names
}

const CSS_KEYWORDS = new Set([
  'none', 'var', 'inherit', 'initial', 'unset', 'revert',
  'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'step-start', 'step-end',
  'infinite', 'alternate', 'alternate-reverse', 'normal', 'reverse',
  'forwards', 'backwards', 'both', 'running', 'paused',
])

const SRC_ROOT = path.resolve(import.meta.dirname)
const files = walk(SRC_ROOT)
const allDeclared = new Set<string>()
const referenced = new Map<string, string[]>()

const genCssPath = path.join(SRC_ROOT, 'styles/design.generated.css')
if (existsSync(genCssPath)) {
  for (const name of declaredKeyframes(readFileSync(genCssPath, 'utf8'))) {
    allDeclared.add(name)
  }
}

for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const name of declaredKeyframes(text)) {
    allDeclared.add(name)
  }
  if (path.basename(file) === 'design.generated.css' || path.basename(file).startsWith('designSpec.generated.')) continue
  for (const m of text.matchAll(/animation-name\s*:\s*([A-Za-z0-9_-]+)/g)) {
    if (CSS_KEYWORDS.has(m[1])) continue
    if (!referenced.has(m[1])) referenced.set(m[1], [])
    referenced.get(m[1])!.push(file)
  }
  for (const m of text.matchAll(/animation\s*:\s*([A-Za-z_][A-Za-z0-9_-]*)/g)) {
    if (CSS_KEYWORDS.has(m[1])) continue
    if (!referenced.has(m[1])) referenced.set(m[1], [])
    referenced.get(m[1])!.push(file)
  }
  for (const m of text.matchAll(/animationName\s*[:=]\s*['"]([A-Za-z0-9_-]+)['"]/g)) {
    if (CSS_KEYWORDS.has(m[1])) continue
    if (!referenced.has(m[1])) referenced.set(m[1], [])
    referenced.get(m[1])!.push(file)
  }
}

describe('CSS @keyframes 引用完整性守卫', () => {
  it('animation 引用的关键帧名字均已定义（生成样式或组件样式中可解析）', () => {
    const missing = [...referenced.entries()]
      .filter(([name]) => !allDeclared.has(name))
      .map(([name, locs]) => `${name}（${[...new Set(locs)].join('、')}）`)
    expect(missing, `这些 animation 名字未定义对应 @keyframes：${missing.join('、')}`).toEqual([])
  })
})
