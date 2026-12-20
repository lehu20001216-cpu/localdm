// REQ-0312（Stitch S1-05）：共享黑板失败后界面必须显示错误并提供重试，删除失败也不能静默丢弃。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const BOARD_SCREEN_PATH = path.resolve('apps/tablet-rn/src/screens/BoardScreen.tsx')

test('REQ-0312 BoardScreen 必须读取并展示 sharedBoard.lastError 并提供重试按钮', () => {
  const src = fs.readFileSync(BOARD_SCREEN_PATH, 'utf8')
  assert.ok(
    src.includes('lastError'),
    'BoardScreen.tsx 未读取 app.sharedBoard.lastError，同步被拒后界面不显示错误',
  )
  const hasRetry = /重试/.test(src) && /flush|retry|sync/i.test(src)
  assert.ok(
    hasRetry,
    'BoardScreen.tsx 缺少共享黑板失败后的「重试」入口',
  )
})

test('REQ-0312 BoardScreen 调用 deleteElement 时必须检查返回错误而不是静默丢弃', () => {
  const src = fs.readFileSync(BOARD_SCREEN_PATH, 'utf8')
  const directDiscard = /onDeleteElement=\{\(id\)\s*=>\s*app\.sharedBoard\.deleteElement\(id\)\}/.test(src)
  assert.ok(
    !directDiscard,
    'BoardScreen.tsx 仍直接透传 app.sharedBoard.deleteElement(id) 丢弃返回错误',
  )
  const idx = src.indexOf('deleteElement(')
  assert.ok(idx >= 0, '未找到 deleteElement( 调用')
  const snippet = src.slice(Math.max(0, idx - 80), idx + 320)
  assert.ok(
    /\.error\b|\.ok\b/.test(snippet),
    'BoardScreen.tsx 调用 deleteElement 后必须检查返回值的 ok/error 并提示用户',
  )
})
