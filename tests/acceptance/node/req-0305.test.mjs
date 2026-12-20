// REQ-0305（试玩 D4）：免 @主持人 触发回复 + 多玩家同时发言排队（防空壳绕过）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const CHAT_CORE_PATH = path.resolve('apps/tablet-rn/src/v2-pages/ChatCore.tsx')
const SPEECH_SVC_PATH = path.resolve('src/LocalDm.Tablet/TabletSpeechService.cs')

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0305 ChatCore 不再把公聊提示写死为必须 @主持人', () => {
  const src = stripComments(fs.readFileSync(CHAT_CORE_PATH, 'utf8'))
  assert.ok(
    !src.includes('聊点什么，@主持人 才会回应'),
    'ChatCore 输入框占位提示仍要求「@主持人 才会回应」',
  )
})

test('REQ-0305 TabletSpeechService 遇并发发言不再直接拒绝为 Busy，而是具备真实排队机制', () => {
  const src = stripComments(fs.readFileSync(SPEECH_SVC_PATH, 'utf8'))

  // 无论条件顺序与花括号写法，都不允许在 speech.IsBusy 时直接 return Busy()
  const directBusyReject = /if\s*\([^)]*speech\.IsBusy[^)]*\)\s*(?:\{[^}]*)?return\s+Busy\s*\(/.test(src)
  assert.ok(
    !directBusyReject,
    'TabletSpeechService.SayAsync 仍在主持忙碌时直接 return Busy() 拒绝发言',
  )

  // 必须具备真实队列结构与入队/出队处理（防仅删 return Busy() 的空壳作弊）
  const hasQueueStructure = /\b(?:ConcurrentQueue|Queue|Channel)<[^>]+>|\bSemaphoreSlim\b/.test(src)
  const hasQueueOps = /\.(?:Enqueue|TryDequeue|Writer\.TryWrite|WriteAsync|WaitAsync)\s*\(/.test(src)
  assert.ok(
    hasQueueStructure && hasQueueOps,
    'TabletSpeechService.cs 缺少真实的并发发言排队结构（如 Queue/Channel/SemaphoreSlim 及入队/等待处理）',
  )
})
