// REQ-0303（Stitch S4-24）：PC 主持台高频推送全量快照时，前端适配器需对未变顶层切片做结构共享（保持引用 ===）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import esbuild from 'esbuild'

const ADAPTER_ENTRY = path.resolve('apps/pc-ui/src/webview2-adapter.ts')

async function loadAdapterModule() {
  const result = await esbuild.build({
    entryPoints: [ADAPTER_ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  })
  const encoded = Buffer.from(result.outputFiles[0].text, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

test('REQ-0303 WebView2Adapter.applyShellState 连续应用仅局部变化的快照时保留未变顶层切片引用 ===', async () => {
  const mod = await loadAdapterModule()
  assert.equal(typeof mod.WebView2Adapter, 'function', '未导出 WebView2Adapter')

  let listener = null
  const transport = {
    send() {},
    subscribe(fn) {
      listener = fn
      return () => { listener = null }
    },
  }

  const adapter = new mod.WebView2Adapter(transport, { epoch: '00000000-0000-4000-8000-000000000001', revision: 1 })
  const snapshots = []
  const unsub = adapter.subscribeState?.(() => {
    const snap = adapter.getSnapshot?.() ?? adapter.shellState
    if (snap) snapshots.push(snap)
  })

  const snap1 = {
    route: 'host',
    session: { hasSession: true, sessionId: 's1', title: '剧' },
    host: { messages: [{ id: 'm1', text: 'a' }] },
    settings: { zoom: 1 },
    tablet: { running: true, devices: [] },
  }
  const snap2 = {
    route: 'host',
    session: { hasSession: true, sessionId: 's1', title: '剧' },
    host: { messages: [{ id: 'm1', text: 'a' }, { id: 'm2', text: 'b' }] },
    settings: { zoom: 1 },
    tablet: { running: true, devices: [] },
  }

  try {
    // 直接通过真实方法 applyShellState 驱动两份连续快照（绕过严苛的外部信封字段，直测结构共享）
    adapter.applyShellState(snap1, 2)
    adapter.applyShellState(snap2, 3)

    const current = adapter.shellState
    assert.ok(current, 'applyShellState 后 shellState 应存在')
    assert.strictEqual(
      current.session,
      snap1.session,
      '未变化的 session 切片应保持 === 引用相等（结构共享）',
    )
    assert.strictEqual(
      current.settings,
      snap1.settings,
      '未变化的 settings 切片应保持 === 引用相等（结构共享）',
    )
    assert.strictEqual(
      current.tablet,
      snap1.tablet,
      '未变化的 tablet 切片应保持 === 引用相等（结构共享）',
    )
    assert.notStrictEqual(
      current.host,
      snap1.host,
      '发生变化的 host 切片应更新为新引用',
    )
  } finally {
    unsub?.()
    adapter.dispose?.()
    void listener
    void fs
  }
})
