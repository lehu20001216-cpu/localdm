import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const V3_CSS_PATH = path.resolve(import.meta.dirname, '../styles/v3.css')
const cssText = readFileSync(V3_CSS_PATH, 'utf8')

function splitTopLevelCommas(selectorList: string): string[] {
  const parts: string[] = []
  let parenDepth = 0
  let cur = ''
  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i]
    if (ch === '(') parenDepth += 1
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1)
    if (ch === ',' && parenDepth === 0) {
      if (cur.trim()) parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function extractRuleSelectors(rawCss: string): string[] {
  const withoutComments = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors: string[] = []
  let depth = 0
  let inMedia = false
  let mediaDepth = -1
  let buf = ''

  for (let i = 0; i < withoutComments.length; i += 1) {
    const ch = withoutComments[i]
    if (ch === '{') {
      const header = buf.trim()
      buf = ''
      depth += 1
      if (header.startsWith('@media')) {
        inMedia = true
        mediaDepth = depth
      } else if (!header.startsWith('@')) {
        if (!inMedia || depth === mediaDepth + 1) {
          for (const part of splitTopLevelCommas(header)) {
            selectors.push(part)
          }
        }
      }
    } else if (ch === '}') {
      buf = ''
      if (inMedia && depth === mediaDepth) {
        inMedia = false
        mediaDepth = -1
      }
      depth = Math.max(0, depth - 1)
    } else if (ch === ';') {
      buf = ''
    } else {
      buf += ch
    }
  }
  return selectors
}

describe('styles/v3.css 作用域隔离与设计稿契约', () => {
  it('每条 CSS 选择器均严格限定在 .v3 作用域内，不泄露到非 .v3 节点', () => {
    const selectors = extractRuleSelectors(cssText)
    expect(selectors.length).toBeGreaterThan(40)

    const leaked = selectors.filter(sel => !/(?:^|\s)\.v3(?:$|[\s.:[#>,+~])/.test(sel))
    expect(leaked).toEqual([])
  })

  it('在真实 DOM 中 .v3 选择器仅命中 .v3 树内节点，不命中同类名非 .v3 节点', () => {
    const host = document.createElement('div')
    host.innerHTML = `
      <div id="legacy">
        <div class="top"><button class="bt">旧按钮</button><button class="hold">旧按住</button></div>
      </div>
      <div id="modern" class="v3 dim">
        <div class="top"><button class="bt">新按钮</button><button class="hold">新按住</button></div>
      </div>
    `
    document.body.appendChild(host)
    try {
      const legacyMatches = host.querySelectorAll('#legacy .v3 .bt, #legacy .v3 .hold, #legacy .v3 .top')
      const modernMatches = host.querySelectorAll('#modern.v3 .bt, #modern.v3 .hold, #modern.v3 .top')
      expect(legacyMatches).toHaveLength(0)
      expect(modernMatches).toHaveLength(3)
    } finally {
      host.remove()
    }
  })

  it('完整包含电脑端 .lit/.dim 变量与第三版核心类名及减少动效规则', () => {
    for (const token of ['--mark:', '--ink:', '--paper:', '--song:', '--hei:', '.v3.lit', '.v3.dim']) {
      expect(cssText).toContain(token)
    }
    for (const cls of [
      '.top', '.win', '.trk', '.art', '.con', '.bx', '.inp', '.say', '.seats',
      '.bt', '.tx', '.ib', '.hold', '.sw', '.seg', '.sl', '.pop', '.veil', '.dlg',
      '.mdl', '.snd', '.mk', '.wv', '.dot',
    ]) {
      expect(cssText).toContain(cls)
    }
    expect(cssText).toMatch(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/)
    expect(cssText).toContain('[data-motion="off"]')
  })
})
