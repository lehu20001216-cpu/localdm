// REQ-0306（试玩 D5）：线索卡大图与阅读器摘录除公开问主持人外，还要支持私聊问主持人（target: 'whisper'）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const APP_STATE_PATH = path.resolve('apps/tablet-rn/src/data/appState.ts')
const CAPTURE_PATH = path.resolve('apps/tablet-rn/src/data/readerCapture.ts')
const ACTION_BAR_PATH = path.resolve('apps/tablet-rn/src/components/CardActionBar.tsx')

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0306 appState.askHostWithCard 支持可选 target 参数并可预填 whisper', () => {
  const src = stripComments(fs.readFileSync(APP_STATE_PATH, 'utf8'))
  const start = src.indexOf('askHostWithCard(')
  assert.ok(start >= 0, '未找到 askHostWithCard')
  const body = src.slice(start, start + 650)
  // 允许 'talk' | 'whisper' 或 'whisper' | 'talk' 两种联合类型顺序
  assert.match(
    body,
    /target\??\s*:\s*(?:['"]talk['"]\s*\|\s*['"]whisper['"]|['"]whisper['"]\s*\|\s*['"]talk['"])/,
    'askHostWithCard 必须接受可选 target 参数（支持 talk 和 whisper）',
  )
  assert.ok(
    !/target:\s*['"]talk['"]\s*,/.test(body),
    'askHostWithCard 内部不得硬编码 target: \'talk\'',
  )
})

test('REQ-0306 CardActionBar 提供私聊问主持人入口', () => {
  const src = stripComments(fs.readFileSync(ACTION_BAR_PATH, 'utf8'))
  const hasWhisperAsk =
    src.includes('私聊问') ||
    src.includes('onAskHostWhisper') ||
    src.includes('ask-host-whisper')
  assert.ok(
    hasWhisperAsk,
    'CardActionBar.tsx 缺少私聊问主持人入口（如「私聊问」按钮 / onAskHostWhisper）',
  )
})

test('REQ-0306 readerCapture 支持把截取片段私聊问主持人', () => {
  const src = stripComments(fs.readFileSync(CAPTURE_PATH, 'utf8'))
  const hasWhisperAction =
    /target\s*:\s*['"]whisper['"]/.test(src) ||
    /['"]ask-host-whisper['"]/.test(src) ||
    /target\??\s*:\s*(?:['"]talk['"]\s*\|\s*['"]whisper['"]|['"]whisper['"]\s*\|\s*['"]talk['"])/.test(src)
  assert.ok(
    hasWhisperAction,
    'readerCapture.ts 仅硬编码了 target: \'talk\'，不支持私聊问主持人',
  )
})
