// REQ-0408（Stitch S3-16）：小游戏、共享黑板和时间线提示横幅缺少屏幕阅读器实时播报区。
// 要求：BoardScreen.tsx、TimelineScreen.tsx、MiniGameHost.tsx 均使用 LiveStatusRegion
// 或在真实 JSX 节点上声明有效的 accessibilityLiveRegion（"polite" / "assertive"）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const FILES = [
  'apps/tablet-rn/src/screens/BoardScreen.tsx',
  'apps/tablet-rn/src/screens/TimelineScreen.tsx',
  'apps/tablet-rn/src/features/minigames/host/MiniGameHost.tsx',
]

function hasLiveRegionInAst(file) {
  const text = fs.readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let found = false
  const visit = (node) => {
    if (found) return
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && node.tagName.text === 'LiveStatusRegion') {
        found = true
        return
      }
      for (const prop of node.attributes.properties) {
        if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'accessibilityLiveRegion') {
          const val = prop.initializer ? prop.initializer.getText(sf) : ''
          if (/polite|assertive/.test(val)) {
            found = true
            return
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

for (const file of FILES) {
  test(`REQ-0408 ${file} 的提示横幅具备实时播报区`, () => {
    assert.equal(
      hasLiveRegionInAst(file),
      true,
      `${file} 未使用 <LiveStatusRegion> 也未在 JSX 上设置 accessibilityLiveRegion="polite"|"assertive"`,
    )
  })
}
