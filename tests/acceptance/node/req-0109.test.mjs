// REQ-0109（E4）：global.json 的 sdk.rollForward 应允许同大版本新功能段（latestFeature），
// 而不是锁定在 10.0.4xx（latestPatch）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('REQ-0109 global.json 使用 latestFeature 允许跨功能段滚动升级', () => {
  const raw = fs.readFileSync('global.json', 'utf8')
  const parsed = JSON.parse(raw)
  assert.ok(parsed.sdk, 'global.json 缺少 sdk 段')
  assert.match(parsed.sdk.version ?? '', /^\d+\.\d+\.\d+$/, 'sdk.version 必须是合法版本号')
  assert.equal(parsed.sdk.allowPrerelease, false, 'sdk.allowPrerelease 应保持 false')
  assert.equal(
    parsed.sdk.rollForward,
    'latestFeature',
    `预期 sdk.rollForward === 'latestFeature'，实际为 ${JSON.stringify(parsed.sdk.rollForward)}`
  )
})
