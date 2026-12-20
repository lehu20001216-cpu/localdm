// REQ-0413（Stitch S4-17）：降级手写画布每次移动都重新拼接当前页所有笔迹的 SVG 路径。
// 要求：已提交笔迹与当前草稿笔迹拆分为两层，已提交笔迹的 SVG 路径格式化必须缓存/记忆化，
// 不得在每次渲染时合并 [...fallbackStrokes, draft] 并重新遍历拼接全部 SVG d 字符串。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const FILE = 'apps/tablet-rn/src/components/NativePencilCanvas.tsx'
const source = fs.readFileSync(FILE, 'utf8')
const sf = ts.createSourceFile(FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

test('REQ-0413 降级画布不再将 draft 合并进 fallbackStrokes 数组统一重绘', () => {
  let mergesDraftIntoCommitted = false
  const visit = (node) => {
    if (ts.isArrayLiteralExpression(node)) {
      const text = node.getText(sf)
      if (text.includes('...fallbackStrokes') && text.includes('draft')) {
        mergesDraftIntoCommitted = true
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.equal(
    mergesDraftIntoCommitted,
    false,
    `${FILE} 仍使用 [...fallbackStrokes, draft] 合并已提交与草稿笔迹，草稿移动会重绘全部已提交笔迹`,
  )
})

test('REQ-0413 已提交笔迹的 SVG 路径拼接具备缓存/记忆化（React.memo / useMemo / Map 缓存）', () => {
  const hasMemoization =
    /\buseMemo\s*\(/.test(source) ||
    /\bReact\.memo\s*\(/.test(source) ||
    /\bmemo\s*\(/.test(source) ||
    /\bWeakMap\s*</.test(source) ||
    /\bpathCache\b|\bdCache\b|\bstrokePathCache\b/i.test(source)

  assert.equal(
    hasMemoization,
    true,
    `${FILE} 缺少对已提交笔迹 SVG 路径的缓存或记忆化（useMemo / memo / WeakMap 缓存）`,
  )
})
