// REQ-0402（Stitch S2-15）：阅读器个人黑板面板点线索/聊天摘录回跳失败。
// handleJumpToSource 必须像 BoardScreen 一样按来源分流：
// - 含线索卡 cardId -> 调用 jumpToCard
// - 含聊天摘录 sourceChannel ('talk' | 'whisper') -> 调用 jumpToMessage
// - 其余页码条目 -> 调用 validateSourceJumpBack 并跳转角色本
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const FILE = 'apps/tablet-rn/src/screens/ReaderPort.tsx'
const source = fs.readFileSync(FILE, 'utf8')
const sf = ts.createSourceFile(FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

function findHandleJumpToSourceNode() {
  let found = null
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'handleJumpToSource') {
      found = node
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

function extractJumpCallbackSource() {
  const decl = findHandleJumpToSourceNode()
  assert.ok(decl, `${FILE} 中找不到 handleJumpToSource 定义`)
  assert.ok(decl.initializer && ts.isCallExpression(decl.initializer), 'handleJumpToSource 应为 useCallback(...)')
  const arrow = decl.initializer.arguments[0]
  assert.ok(arrow && (ts.isArrowFunction(arrow) || ts.isFunctionExpression(arrow)), 'useCallback 第一个参数应为函数')
  return source.slice(arrow.pos, arrow.end)
}

function runJumpHandler(entry) {
  const fnCode = extractJumpCallbackSource()
  const { outputText } = ts.transpileModule(`const handler = ${fnCode};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const calls = []
  const app = {
    myRoleId: 'role-a',
    catalog: { mine: 'role-a' },
    jumpToCard: (cardId) => calls.push({ fn: 'jumpToCard', cardId }),
    jumpToMessage: (channel) => calls.push({ fn: 'jumpToMessage', channel }),
  }
  const b = {
    pageKind: 'role',
    pageCount: 10,
    onNavigate: (page) => calls.push({ fn: 'onNavigate', page }),
  }
  const validateSourceJumpBack = (args) => {
    calls.push({ fn: 'validateSourceJumpBack', page: args.entry.page })
    if (args.entry.page > 0 && args.entry.page <= args.openedPages) return { allowed: true }
    return { allowed: false, message: '无法跳转到该出处' }
  }
  const setBoardTip = (msg) => calls.push({ fn: 'setBoardTip', msg })
  const opened = 5
  const fn = new Function('app', 'b', 'validateSourceJumpBack', 'setBoardTip', 'opened', `${outputText}\nreturn handler;`)
  const handler = fn(app, b, validateSourceJumpBack, setBoardTip, opened)
  handler(entry)
  return calls
}

test('REQ-0402 线索卡摘录调用 jumpToCard 而非 validateSourceJumpBack', () => {
  const calls = runJumpHandler({
    id: 'n1',
    page: 0,
    cardId: 'clue-001',
    sourceRoleId: 'role-a',
    sourceLabel: '线索',
  })
  assert.ok(
    calls.some((c) => c.fn === 'jumpToCard' && c.cardId === 'clue-001'),
    `线索卡摘录未调用 jumpToCard，实际调用：${JSON.stringify(calls)}`,
  )
  assert.ok(
    !calls.some((c) => c.fn === 'validateSourceJumpBack'),
    `线索卡摘录不应走页码校验 validateSourceJumpBack，实际调用：${JSON.stringify(calls)}`,
  )
})

test('REQ-0402 聊天摘录（talk/whisper）调用 jumpToMessage 而非 validateSourceJumpBack', () => {
  for (const ch of ['talk', 'whisper']) {
    const calls = runJumpHandler({
      id: `n-${ch}`,
      page: 0,
      sourceChannel: ch,
      sourceRoleId: 'role-a',
      sourceLabel: '聊天摘录',
    })
    assert.ok(
      calls.some((c) => c.fn === 'jumpToMessage' && c.channel === ch),
      `${ch} 摘录未调用 jumpToMessage('${ch}')，实际调用：${JSON.stringify(calls)}`,
    )
    assert.ok(
      !calls.some((c) => c.fn === 'validateSourceJumpBack'),
      `${ch} 摘录不应走页码校验 validateSourceJumpBack，实际调用：${JSON.stringify(calls)}`,
    )
  }
})

test('REQ-0402 角色本页码条目仍走 validateSourceJumpBack 并跳转', () => {
  const calls = runJumpHandler({
    id: 'n-page',
    page: 3,
    sourceRoleId: 'role-a',
    sourceLabel: '第3页',
  })
  assert.ok(
    calls.some((c) => c.fn === 'validateSourceJumpBack' && c.page === 3),
    `页码条目未调用 validateSourceJumpBack，实际调用：${JSON.stringify(calls)}`,
  )
  assert.ok(
    calls.some((c) => c.fn === 'onNavigate' && c.page === 3),
    `页码条目未跳转 onNavigate(3)，实际调用：${JSON.stringify(calls)}`,
  )
})
