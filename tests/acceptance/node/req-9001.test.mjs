// REQ-9001 验收测试（演示）：由需求作者编写，执行者不得改动。
import test from 'node:test'
import assert from 'node:assert/strict'
import { clampVolume } from '../../../samples/acceptance-demo/src/volume.mjs'

test('REQ-9001 超过 100 的音量压到 100', () => {
  assert.equal(clampVolume(150), 100)
  assert.equal(clampVolume(100.4), 100)
})

test('REQ-9001 低于 0 的音量抬到 0', () => {
  assert.equal(clampVolume(-5), 0)
})

test('REQ-9001 范围内四舍五入成整数', () => {
  assert.equal(clampVolume(42.4), 42)
  assert.equal(clampVolume(42.6), 43)
  assert.equal(clampVolume(0), 0)
})
