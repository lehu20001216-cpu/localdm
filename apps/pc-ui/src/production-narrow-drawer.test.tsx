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

describe('窄窗场控抽屉（<=1100px）对齐第二版原稿', () => {
  it('1040px 与 1100px 收进右侧抽屉，1101px 保持宽窗常驻右栏', async () => {
    setViewportWidth(1040)
    const first = mountHost(createHostSnapshot())
    const edge1040 = await screen.findByRole('button', { name: '展开场控抽屉' })
    expect(edge1040.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('host-control-drawer')).toBeNull()
    first.adapter.dispose()
    cleanup()

    setViewportWidth(1100)
    const second = mountHost(createHostSnapshot())
    expect(await screen.findByRole('button', { name: '展开场控抽屉' })).toBeTruthy()
    second.adapter.dispose()
    cleanup()

    setViewportWidth(1101)
    const third = mountHost(createHostSnapshot())
    await screen.findByTestId('stage-inspector')
    expect(screen.queryByRole('button', { name: '展开场控抽屉' })).toBeNull()
    third.adapter.dispose()
  })

  it('窄窗抽屉支持展开、收起、Esc 关闭归还焦点、子面板不重复关闭键且换环自动收起', async () => {
    setViewportWidth(1040)
    const { adapter, publish } = mountHost(createHostSnapshot(1))

    const edge = await screen.findByRole('button', { name: '展开场控抽屉' })
    fireEvent.click(edge)

    const drawer = screen.getByTestId('host-control-drawer')
    expect(drawer.classList.contains('ans')).toBe(true)
    expect(drawer.classList.contains('sb')).toBe(true)
    expect(drawer.classList.contains('open')).toBe(true)
    expect(drawer.classList.contains('in')).toBe(true)
    expect(within(drawer).getByText('本环主持指引')).toBeTruthy()
    expect(within(drawer).getAllByRole('button', { name: '收起' })).toHaveLength(1)

    // 打开子面板「指引」时，不出现重复的收起按钮
    fireEvent.click(screen.getByRole('button', { name: '指引' }))
    expect(within(drawer).getAllByRole('button', { name: '收起' })).toHaveLength(1)

    // Esc 退出抽屉并将焦点归还给边缘把手
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('host-control-drawer')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '展开场控抽屉' }))

    // 重新展开后推进到下一环，抽屉应自动收起
    fireEvent.click(screen.getByRole('button', { name: '展开场控抽屉' }))
    expect(screen.getByTestId('host-control-drawer')).toBeTruthy()
    publish(createHostSnapshot(2))
    await waitFor(() => expect(screen.queryByTestId('host-control-drawer')).toBeNull())

    adapter.dispose()
  })

  it('窄窗抽屉收起时以兜底横幅展示会话与平板错误，展开后改为抽屉内联提示且不重复 alert', async () => {
    setViewportWidth(1040)
    const snap = createHostSnapshot(1)
    snap.session.status = '本环写入失败'
    snap.session.statusIsSuccess = false
    snap.tablet = { ...snap.tablet!, error: '平板端口占用' }
    const { adapter } = mountHost(snap)

    const edge = await screen.findByRole('button', { name: '展开场控抽屉' })
    const fallback = screen.getByTestId('stage-error-toast')
    expect(fallback.getAttribute('role')).toBe('alert')
    expect(fallback.textContent).toContain('本环写入失败')
    expect(fallback.textContent).toContain('平板端口占用')
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    fireEvent.click(edge)
    const drawer = screen.getByTestId('host-control-drawer')
    expect(screen.queryByTestId('stage-error-toast')).toBeNull()
    const drawerAlerts = within(drawer).getAllByRole('alert')
    expect(drawerAlerts).toHaveLength(2)
    expect(drawerAlerts[0].textContent).toBe('本环写入失败')
    expect(drawerAlerts[1].textContent).toBe('平板端口占用')

    adapter.dispose()
  })
})
