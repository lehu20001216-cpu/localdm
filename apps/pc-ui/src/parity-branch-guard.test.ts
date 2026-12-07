import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// ROUND2 规则 1/2：演示只能注入数据，组件内不得读 `_parity*`，也不得有 `?scene=` / parity 分支。
// 例外：单元测试文件与独立预览页（p2-production-preview.tsx 只被 p2-production-preview.html 引用）。
const SRC = resolve(process.cwd(), 'src')
const PREVIEW_PAGES = new Set(['p2-production-preview.tsx'])
const CODE_EXTENSIONS = ['.ts', '.tsx', '.css']

function collect(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return collect(path)
    return CODE_EXTENSIONS.some(extension => name.endsWith(extension)) ? [path] : []
  })
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

describe('演示分支守卫', () => {
  it('src 非测试文件里不出现 _parity 字段、parity 分支或 ?scene= 参数', () => {
    const offenders: string[] = []
    for (const path of collect(SRC)) {
      const name = path.slice(path.lastIndexOf('\\') + 1)
      if (name.includes('.test.')) continue
      if (PREVIEW_PAGES.has(name)) continue
      const code = stripComments(readFileSync(path, 'utf8'))
      const rules: Array<[string, RegExp]> = [
        ['_parity', /_parity/i],
        ['parity', /parity/i],
        ['?scene=', /[?&]scene=/],
      ]
      for (const [label, pattern] of rules) {
        if (pattern.test(code)) offenders.push(`${relative(process.cwd(), path)}: ${label}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('预览页自身只被 html 入口引用，不进生产包', () => {
    const entry = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8')
    expect(entry).not.toContain('p2-production-preview')
  })
})
