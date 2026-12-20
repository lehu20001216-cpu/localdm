// REQ-0307（试玩 D9）：连接页 IP 输错/不可达时，不得在首次握手确认前就切到大厅，应原地保留在 connect 页供修改。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const APP_STATE_PATH = path.resolve('apps/tablet-rn/src/data/appState.ts')

test('REQ-0307 appState.connect 在首次服务端响应确认前不得调用 recomputeStage 离开连接页', () => {
  const src = fs.readFileSync(APP_STATE_PATH, 'utf8')
  const start = src.indexOf('const api = new TabletApi(')
  assert.ok(start >= 0, '未找到 connect() 中的 new TabletApi(...)')
  const joinIdx = src.indexOf("'/tablet/join'", start)
  const pollIdx = src.indexOf('await this.poll()', start)
  const firstHandshakeIdx = Math.min(
    joinIdx >= 0 ? joinIdx : Infinity,
    pollIdx >= 0 ? pollIdx : Infinity,
  )
  assert.ok(Number.isFinite(firstHandshakeIdx), '未找到 connect() 中的首次握手 (/tablet/join 或 poll)')

  const beforeHandshake = src.slice(start, firstHandshakeIdx)
  assert.ok(
    !beforeHandshake.includes('this.recomputeStage()'),
    'connect() 在首次握手 (/tablet/join 或 poll) 完成前就调用了 this.recomputeStage()，导致错误 IP 直接跳进大厅',
  )
})

test('REQ-0307 appState.connect 在首次握手前不得提前暴露连接成功状态', () => {
  const src = fs.readFileSync(APP_STATE_PATH, 'utf8')
  const start = src.indexOf('const api = new TabletApi(')
  assert.ok(start >= 0, '未找到 connect() 中的 new TabletApi(...)')
  const joinIdx = src.indexOf("'/tablet/join'", start)
  const pollIdx = src.indexOf('await this.poll()', start)
  const firstHandshakeIdx = Math.min(
    joinIdx >= 0 ? joinIdx : Infinity,
    pollIdx >= 0 ? pollIdx : Infinity,
  )
  const beforeHandshake = src.slice(start, firstHandshakeIdx)
  // 如果仍然在握手前赋 this.api = api，routeFor 会凭 api !== null 判定 connected=true 离开 connect 页
  assert.ok(
    !/this\.api\s*=\s*api\s*;/.test(beforeHandshake),
    'connect() 在首次握手确认前就执行了 this.api = api，会导致 routeFor 立即离开 connect 页',
  )
})
