// REQ-0406（Stitch S3-09）：平板生产包静态打包了废弃的对照演示代码。
// 要求：apps/tablet-rn/App.tsx 不得有顶层静态 import 引入 parityShowcase 或 parityDeepLink；
// 若保留开发期动态 import()，必须处于 __DEV__ 条件分支内。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const APP_FILE = 'apps/tablet-rn/App.tsx'
const source = fs.readFileSync(APP_FILE, 'utf8')
const sf = ts.createSourceFile(APP_FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

const TARGETS = ['./src/data/parityShowcase', './src/data/parityDeepLink']

test('REQ-0406 App.tsx 不再顶层静态导入 parityShowcase / parityDeepLink', () => {
  const bad = []
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const spec = stmt.moduleSpecifier.text
      if (TARGETS.some((t) => spec === t || spec.includes('parityShowcase') || spec.includes('parityDeepLink'))) {
        // 允许纯 import type（不会打进运行包）
        if (!stmt.importClause?.isTypeOnly) {
          bad.push(spec)
        }
      }
    }
  }
  assert.deepEqual(bad, [], `${APP_FILE} 仍存在顶层静态导入：${bad.join(', ')}`)
})

test('REQ-0406 若保留动态 import() 加载对照演示模块，必须位于 __DEV__ 守卫内', () => {
  const isInsideDevGuard = (node) => {
    let cur = node.parent
    while (cur) {
      if (ts.isIfStatement(cur) && cur.expression.getText(sf).includes('__DEV__')) {
        return true
      }
      if (ts.isConditionalExpression(cur) && cur.condition.getText(sf).includes('__DEV__')) {
        return true
      }
      if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && cur.left.getText(sf).includes('__DEV__')) {
        return true
      }
      cur = cur.parent
    }
    return false
  }

  const unguarded = []
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const spec = node.arguments[0].text
      if (TARGETS.some((t) => spec === t || spec.includes('parityShowcase') || spec.includes('parityDeepLink'))) {
        if (!isInsideDevGuard(node)) unguarded.push(spec)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.deepEqual(unguarded, [], `${APP_FILE} 存在未受 __DEV__ 保护的动态 import：${unguarded.join(', ')}`)
})
