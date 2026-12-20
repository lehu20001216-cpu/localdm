// REQ-0412（Stitch S4-16）：小游戏每秒定时器传出新回调和耗时，导致棋盘格和手势重建。
// 要求：
// 1. MiniGameHost 的 1 秒 setInterval 不得直接更新顶层耗时 state（displayElapsedMs）并作为 prop 传给 activeReg.Component；
// 2. 传给 activeReg.Component 的回调函数（onSaveState / onResetSavedState / onReportFatalError 等）必须引用稳定（useCallback），不能每次渲染新建箭头函数。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const HOST_FILE = 'apps/tablet-rn/src/features/minigames/host/MiniGameHost.tsx'
const source = fs.readFileSync(HOST_FILE, 'utf8')
const sf = ts.createSourceFile(HOST_FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

function findGameJsxElement() {
  let found = null
  const visit = (node) => {
    if (found) return
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (node.tagName.getText(sf) === 'activeReg.Component') {
        found = node
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

test('REQ-0412 1Hz 定时器不在顶层 MiniGameHost 调用 setDisplayElapsedMs 刷新耗时 state', () => {
  let tickCallsSetDisplay = false
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'setInterval'
    ) {
      const text = node.getText(sf)
      if (text.includes('setDisplayElapsedMs(')) {
        tickCallsSetDisplay = true
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  assert.equal(
    tickCallsSetDisplay,
    false,
    `${HOST_FILE} 的 setInterval 仍在顶层调用 setDisplayElapsedMs(...)，会导致每秒重渲染整个游戏树`,
  )
})

test('REQ-0412 传给 activeReg.Component 的回调引用必须稳定（无内联新建箭头函数，且用 useCallback 包裹）', () => {
  const el = findGameJsxElement()
  assert.ok(el, `${HOST_FILE} 中未找到 <activeReg.Component>`)

  const callbackProps = [
    'onSaveState',
    'onResetSavedState',
    'onResetTimer',
    'onSetTimerPaused',
    'onExitToLobby',
    'onReturnToMain',
    'onReportFatalError',
  ]

  const decls = new Map()
  const collectDecls = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      decls.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, collectDecls)
  }
  collectDecls(sf)

  const unstable = []
  for (const prop of el.attributes.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name)) continue
    const name = prop.name.text
    if (!callbackProps.includes(name)) continue
    const init = prop.initializer
    if (!init || !ts.isJsxExpression(init) || !init.expression) continue
    const expr = init.expression
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
      unstable.push(`${name}: 内联函数`)
      continue
    }
    if (ts.isIdentifier(expr)) {
      const rhs = decls.get(expr.text)
      if (rhs && (ts.isArrowFunction(rhs) || ts.isFunctionExpression(rhs))) {
        unstable.push(`${name}: ${expr.text} 未使用 useCallback`)
      }
    }
  }
  assert.deepEqual(unstable, [], `传给子游戏的回调引用不稳定：${unstable.join(', ')}`)
})
