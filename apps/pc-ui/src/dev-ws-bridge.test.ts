import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { resolveDevBridgeUrl } from './dev-ws-bridge'

describe('PC SIL WebSocket Bridge URL 校验', () => {
  const originalUrl = window.location.href

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  it('未传 pcBridge 时返回 null，仅接受本机回环 ws:// 地址', () => {
    expect(resolveDevBridgeUrl()).toBeNull()

    window.history.replaceState(null, '', '/?pcBridge=ws://127.0.0.1:5189/pc-ws')
    expect(resolveDevBridgeUrl()).toBe('ws://127.0.0.1:5189/pc-ws')

    window.history.replaceState(null, '', '/?pcBridge=ws://192.168.1.10:5189/pc-ws')
    expect(resolveDevBridgeUrl()).toBeNull()

    window.history.replaceState(null, '', '/?pcBridge=wss://127.0.0.1:5189/pc-ws')
    expect(resolveDevBridgeUrl()).toBeNull()
  })
})
