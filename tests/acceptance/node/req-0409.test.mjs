// REQ-0409（Stitch S3-21）：黑板和时间线图片缺少替代文本。
// 要求：TimelineScreen.tsx 中每个 <Image> 标签都必须提供 alt 或 accessibilityLabel
// （装饰图显式标 accessible={false} 且 aria-hidden）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const FILE = 'apps/tablet-rn/src/screens/TimelineScreen.tsx'
const source = fs.readFileSync(FILE, 'utf8')
const sf = ts.createSourceFile(FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

test('REQ-0409 TimelineScreen.tsx 中所有 <Image> 均有 alt 或 accessibilityLabel', () => {
  const images = []
  const missing = []
  const visit = (node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (ts.isIdentifier(node.tagName) && node.tagName.text === 'Image') {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        images.push(line + 1)
        const attrs = new Map()
        for (const p of node.attributes.properties) {
          if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name)) {
            attrs.set(p.name.text, p.initializer ? p.initializer.getText(sf) : 'true')
          }
        }
        const hasAlt = attrs.has('alt') && attrs.get('alt') !== '""'
        const hasLabel = attrs.has('accessibilityLabel')
        const isDecorative = attrs.get('accessible') === '{false}' && (attrs.has('aria-hidden') || attrs.get('alt') === '""')
        if (!hasAlt && !hasLabel && !isDecorative) {
          missing.push(`${FILE}:${line + 1}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.ok(images.length > 0, `${FILE} 中未找到 <Image> 节点`)
  assert.deepEqual(missing, [], `以下 <Image> 缺少 alt 或 accessibilityLabel：${missing.join(', ')}`)
})
