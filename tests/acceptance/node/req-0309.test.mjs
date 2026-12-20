// REQ-0309（试玩 N1）：私聊发给主持人的消息在服务端受理/确认后不应长期停留在「等待发送」并锁死下次发送。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const APP_STATE_PATH = path.resolve('apps/tablet-rn/src/data/appState.ts')
const WHISPER_SCREEN_PATH = path.resolve('apps/tablet-rn/src/screens/WhisperScreen.tsx')

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0309 appState.refreshWhispers 在收到有效响应或 409 时不能把 pendingWhisper 永久挂起', () => {
  const src = stripComments(fs.readFileSync(APP_STATE_PATH, 'utf8'))
  const start = src.indexOf('private async refreshWhispers(')
  assert.ok(start >= 0, '未找到 refreshWhispers')
  const end = src.indexOf('private syncSessionId(', start)
  assert.ok(end > start, '未找到 refreshWhispers 结束边界')
  const body = src.slice(start, end)

  // 不能在 status !== 'ok' 时直接空 return，必须包含校准/清 pendingWhisper/409 或退避恢复逻辑
  const bareEarlyReturn = /if\s*\([^)]*whisperRes\.status\s*!==\s*['"]ok['"][^)]*\)\s*(?:\{\s*)?return\s*;/.test(body)
  assert.ok(
    !bareEarlyReturn,
    'refreshWhispers 遇非 ok 响应仍直接空 return，未处理 pendingWhisper 校准/退避/409 恢复',
  )
})

test('REQ-0309 WhisperScreen 不再仅凭未确认的 pendingWhisper 无上限锁死发送', () => {
  const src = stripComments(fs.readFileSync(WHISPER_SCREEN_PATH, 'utf8'))
  const start = src.indexOf('const isPendingReply =')
  assert.ok(start >= 0, '未找到 isPendingReply')
  const handleSendEnd = src.indexOf('const requestId = makeRequestId()', start)
  const block = src.slice(start, handleSendEnd > start ? handleSendEnd : start + 700)

  // 不写死单行格式：检查不再因为 app.pendingWhisper 直接拦截发送并给出「等待回复，请稍候」硬阻断
  const hardBlock = /if\s*\([^)]*app\.pendingWhisper[^)]*\)\s*\{[^}]*return\s*;[^}]*\}/.test(block)
  assert.ok(
    !hardBlock,
    'WhisperScreen 仍因 app.pendingWhisper 未清而硬阻断下一次私聊发送',
  )
})
