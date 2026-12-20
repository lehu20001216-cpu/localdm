// REQ-0310（试玩 C10）：平板私聊与秘密提交轮询遇 409/404/失败必须退避，禁止固定周期高频空打。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const SECRET_CARD_PATH = path.resolve('apps/tablet-rn/src/components/SecretSubmissionCard.tsx')
const APP_STATE_PATH = path.resolve('apps/tablet-rn/src/data/appState.ts')

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('REQ-0310 SecretSubmissionCard 轮询遇失败/409/404 必须动态退避而不是固定 2 秒 setInterval 空撞', () => {
  const src = stripComments(fs.readFileSync(SECRET_CARD_PATH, 'utf8'))
  const start = src.indexOf('const refresh = async () =>')
  assert.ok(start >= 0, '未找到 SecretSubmissionCard 轮询函数 refresh')
  const end = src.indexOf('}, [api, demoMode', start)
  assert.ok(end > start, '未找到 SecretSubmissionCard useEffect 结束位置')
  const body = src.slice(start, end)

  assert.ok(
    !/setInterval\s*\(/.test(body),
    'SecretSubmissionCard 仍使用固定 setInterval 轮询，应改用动态 setTimeout 退避调度',
  )
  assert.ok(
    /\bsetTimeout\s*\(/.test(body) && /(?:Math\.min|Math\.pow|\*\s*2|<<)/.test(body),
    'SecretSubmissionCard 轮询缺少基于 setTimeout 的指数退避计算（Math.min / Math.pow / * 2）',
  )
})

test('REQ-0310 appState.refreshWhispers 遇 409/404/失败必须有退避计算与间隔递增', () => {
  const src = stripComments(fs.readFileSync(APP_STATE_PATH, 'utf8'))
  const start = src.indexOf('private async refreshWhispers(')
  assert.ok(start >= 0, '未找到 refreshWhispers')
  const end = src.indexOf('private syncSessionId(', start)
  assert.ok(end > start, '未找到 refreshWhispers 结束边界')
  const body = src.slice(start, end)

  const hasBackoffMath = /(?:Math\.min|Math\.pow|\*\s*2|<<|backoffMs|nextRetry|retryAfter)/i.test(body)
  assert.ok(
    hasBackoffMath,
    'appState.refreshWhispers 遇非 ok/异常缺少明确的退避间隔计算或重试时间戳控制',
  )
})
