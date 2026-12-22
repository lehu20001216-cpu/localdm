import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

const epoch = '33333333-3333-4333-8333-333333333333'

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const maxMatch = /\(max-width:\s*(\d+)px\)/.exec(query)
      const matches = maxMatch ? width <= Number(maxMatch[1]) : false
      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }
    },
  })
}

function createHostSnapshot(phaseNumber = 1): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-narrow-1',
      revision: phaseNumber,
      state: 'Playing',
      label: '03:12',
      title: '测试剧目',
      phaseTitle: `第 ${phaseNumber} 环`,
      guidance: '本环主持指引',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '序章 · 开场', isCurrent: phaseNumber === 1, isPast: phaseNumber > 1, status: phaseNumber === 1 ? '当前' : '已完成' },
        { number: 2, title: '上篇 · 搜证', isCurrent: phaseNumber === 2, isPast: false, status: phaseNumber === 2 ? '当前' : '待开始' },
      ],
      conditions: ['全员读完本幕'],
      pendingMaterials: [],
      releasedMaterials: ['地点甲 · 3 张'],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.advance', label: '进入下一环', enabled: true }],
      phaseElapsedSeconds: 192,
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: false,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '',
      contextUsage: '12%',
      pendingCorrection: null,
      messages: [
        { id: 'm1', author: '主持人', text: '欢迎来到本幕。', speechState: 'Idle', speechNote: '', canReplay: false },
      ],
      actions: [],
      bgmTracks: [{ id: 't1', title: '夜雨', phaseTitle: '序章' }],
      currentBgmId: 't1',
      currentBgmName: '夜雨',
      bgmPaused: false,
      bgmMuted: false,
      bgmVolume: 80,
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'local-kokoro',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [{ id: 'local-kokoro', label: '本地音色' }],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '2 / 2',
      status: '',
      error: null,
      localUrl: 'http://192.168.1.5:5188',
      joinedRoles: ['一号位', '二号位'],
      addresses: ['http://192.168.1.5:5188'],
      selectedAddress: 'http://192.168.1.5:5188',
      roles: [{ label: '二号位', admin: false, cards: [{ label: '专属卡', granted: false }] }],
      grantStatus: '',
      adminCount: 1,
      qrCodeDataUrl: null,
      devices: [
        { id: 'd1', label: '平板1', roleName: '一号位', admin: true, online: true },
        { id: 'd2', label: '平板2', roleName: '二号位', admin: false, online: true },
      ],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, online: true, device: '平板1', admin: true, deviceId: 'd1' },
        { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, online: true, device: '平板2', admin: false, deviceId: 'd2' },
      ],
    },
  }
}

function mountHost(initial: PcShellSnapshot) {
  let receive: (data: unknown) => void = () => {}
  let rev = 1
  const transport: PcTransport = {
    send(message: PcEnvelope) {
      if (message.command === 'state.get') {
        queueMicrotask(() => receive({ version: 1, requestId: message.requestId, epoch, revision: message.revision, ok: true, data: initial }))
      } else {
        queueMicrotask(() => receive({ version: 1, requestId: message.requestId, epoch, revision: message.revision, ok: true, data: { accepted: true, command: message.command } }))
      }
    },
    subscribe(listener) {
      receive = listener
      return () => { receive = () => {} }
    },
  }
  const adapter = new WebView2Adapter(transport, { epoch, revision: 1 })
  render(<ProductionShell adapter={adapter} />)
  const publish = (next: PcShellSnapshot) => {
    rev += 1
    act(() => {
      receive({ kind: 'snapshot', version: 1, epoch, revision: rev, data: next })
    })
  }
  return { adapter, publish }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('窄窗适配（<1180px）对齐 v3 HostStage', () => {
  it('1040px 与 1100px 切入窄窗（.nar）并将本局记录/连接平板收进「更多主持操作」面板，1280px 保持宽窗顶栏按钮', async () => {
    setViewportWidth(1040)
    const first = mountHost(createHostSnapshot())
    const stage1040 = await screen.findByTestId('v3-host')
    expect(stage1040.classList.contains('nar')).toBe(true)
    expect(screen.queryByRole('button', { name: '本局记录' })).toBeNull()
    expect(screen.queryByRole('button', { name: '连接平板' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    expect(screen.getByRole('button', { name: '本局记录' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '连接平板' })).toBeTruthy()
    first.adapter.dispose()
    cleanup()

    setViewportWidth(1100)
    const second = mountHost(createHostSnapshot())
    expect((await screen.findByTestId('v3-host')).classList.contains('nar')).toBe(true)
    second.adapter.dispose()
    cleanup()

    setViewportWidth(1280)
    const third = mountHost(createHostSnapshot())
    const stage1280 = await screen.findByTestId('v3-host')
    expect(stage1280.classList.contains('nar')).toBe(false)
    expect(screen.getByRole('button', { name: '本局记录' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '连接平板' })).toBeTruthy()
    third.adapter.dispose()
  })

  it('窄窗下主持指引弹窗支持打开、Esc 关闭且不阻断换环同步', async () => {
    setViewportWidth(1040)
    const { adapter, publish } = mountHost(createHostSnapshot(1))

    await screen.findByTestId('v3-host')
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const hold = screen.getByRole('button', { name: '按住打开' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(hold, { pointerId: 1 })
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: '主持指引' }))

    const dialog = screen.getByRole('dialog', { name: '只给带本的人看' })
    expect(within(dialog).queryByText('本环主持指引')).toBeNull()
    const peekBtn = within(dialog).getByRole('button', { name: '按住才显示，松手就藏' })
    fireEvent.pointerDown(peekBtn, { button: 0, pointerId: 1 })
    expect(within(dialog).getByText('本环主持指引')).toBeTruthy()
    fireEvent.pointerUp(peekBtn, { pointerId: 1 })
    expect(within(dialog).queryByText('本环主持指引')).toBeNull()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '只给带本的人看' })).toBeNull())

    publish(createHostSnapshot(2))
    await waitFor(() => expect(screen.getByRole('button', { name: '全部环节目录' }).textContent).toContain('搜证'))

    adapter.dispose()
  })

  it('窄窗下以 stage-error-toast 展示会话与平板错误且不重复 alert', async () => {
    setViewportWidth(1040)
    const snap = createHostSnapshot(1)
    snap.session.status = '本环写入失败'
    snap.session.statusIsSuccess = false
    snap.tablet = { ...snap.tablet!, error: '平板端口占用' }
    const { adapter } = mountHost(snap)

    const fallback = await screen.findByTestId('stage-error-toast')
    expect(fallback.getAttribute('role')).toBe('alert')
    expect(fallback.textContent).toContain('本环写入失败')
    expect(fallback.textContent).toContain('平板端口占用')
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    adapter.dispose()
  })
})
