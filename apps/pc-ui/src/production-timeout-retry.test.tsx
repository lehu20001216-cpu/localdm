import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProductionShell } from './ProductionShell'
import { CATALOG_LOAD_TIMEOUT_MS, PREVIEW_LOAD_TIMEOUT_MS } from './ProductionLibraryScreen'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import { WebView2Adapter } from './webview2-adapter'
import type { PcLibraryPreview, PcLibraryRow, PcTransport } from './webview2-adapter'

function makeRow(id: string, title: string): PcLibraryRow {
  return {
    key: { packageId: id, packageVersion: '1.0', identity: `ident-${id}` },
    title,
    playerCount: 6,
    canStart: true,
  }
}

function makePreview(row: PcLibraryRow): PcLibraryPreview {
  return {
    ...row,
    materialCount: 8,
    synopsis: `${row.title} 简介`,
    roles: [{ name: '侦探', description: '核心调查角色' }],
    phases: [{ title: '开场' }, { title: '搜证' }, { title: '揭秘' }],
  }
}

function makeSnapshot(overrides: Partial<PcShellSnapshot> = {}): PcShellSnapshot {
  const base: PcShellSnapshot = {
    page: 'library',
    session: {
      hasSession: false,
      sessionId: null,
      revision: 1,
      state: 'Prepared',
      label: '',
      title: '',
      phaseTitle: '',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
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
      contextUsage: '',
      pendingCorrection: null,
      messages: [],
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
  return {
    ...base,
    ...overrides,
    session: { ...base.session, ...(overrides.session ?? {}) },
    host: { ...base.host, ...(overrides.host ?? {}) },
    setup: { ...base.setup, ...(overrides.setup ?? {}) },
  }
}

function makeHostSnapshot(hostStatus = ''): PcShellSnapshot {
  return makeSnapshot({
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-timeout-retry',
      revision: 2,
      state: 'Playing',
      label: '01:00',
      title: '迷雾庄园',
      phaseTitle: '搜证阶段',
      guidance: '请自由搜证。',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '搜证阶段', isCurrent: true, isPast: false, status: '' }],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.advance', label: '进入下一环', enabled: true }],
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
      status: hostStatus,
      contextUsage: '',
      pendingCorrection: null,
      messages: [{ id: 'm1', author: '主持', text: '欢迎来到迷雾庄园。', speechState: 'Done', speechNote: '', canReplay: true }],
      actions: [],
    },
  })
}

function createMockAdapter(
  initialState: PcShellSnapshot,
  overrides: Partial<{
    listLibrary: () => Promise<readonly PcLibraryRow[]>
    previewLibrary: (key: PcLibraryRow['key']) => Promise<PcLibraryPreview>
    command: (request: PcActionRequest) => Promise<{ accepted: boolean; command: string }>
  }> = {},
) {
  let current = initialState
  const listeners = new Set<() => void>()
  const adapter = {
    getShellState: () => current,
    subscribeShell: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => current,
    dispose: () => {},
    listLibrary: overrides.listLibrary ?? (async () => []),
    previewLibrary: overrides.previewLibrary ?? (async key => makePreview(makeRow(key.packageId, '默认剧本'))),
    getIntroReview: async () => { throw new Error('unsupported') },
    command: overrides.command ?? (async request => ({ accepted: true, command: request.command })),
  } as unknown as WebView2Adapter

  const updateState = (next: PcShellSnapshot) => {
    current = next
    listeners.forEach(listener => listener())
  }

  return { adapter, updateState }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('PC v2 timeout & retry recovery', () => {
  it('listLibrary 超时后展示可重试提示，点击重试禁用按钮并在成功后进入书架', async () => {
    vi.useFakeTimers()
    const row = makeRow('pkg-01', '雨夜回廊')
    let resolveFirst!: (rows: readonly PcLibraryRow[]) => void
    let resolveSecond!: (rows: readonly PcLibraryRow[]) => void
    const listLibrary = vi.fn<() => Promise<readonly PcLibraryRow[]>>()
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve }))

    const { adapter } = createMockAdapter(makeSnapshot({ page: 'library' }), {
      listLibrary,
      previewLibrary: async () => makePreview(row),
    })

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByRole('status')).toHaveTextContent('正在连接宿主服务')
    expect(screen.queryByRole('button', { name: '重新读取目录' })).toBeNull()

    act(() => { vi.advanceTimersByTime(CATALOG_LOAD_TIMEOUT_MS) })

    const bootAlert = screen.getByRole('alert')
    expect(bootAlert).toHaveTextContent('目录读取超时，请重试。')
    const retryBtn = screen.getByRole('button', { name: '重新读取目录' })
    expect(retryBtn).toBeEnabled()

    // Stale resolution from the timed-out first call must be ignored
    await act(async () => {
      resolveFirst([makeRow('pkg-stale', '过期目录')])
      await Promise.resolve()
    })
    expect(screen.queryByRole('option', { name: /过期目录/ })).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('目录读取超时，请重试。')

    // Clicking Retry clears the error, disables button while pending, and loads on resolve
    fireEvent.click(retryBtn)
    expect(listLibrary).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('目录读取超时，请重试。')).toBeNull()
    const pendingBtn = screen.getByRole('button', { name: '正在读取…' })
    expect(pendingBtn).toBeDisabled()

    await act(async () => {
      resolveSecond([row])
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: /雨夜回廊/ })).toBeInTheDocument()
  })

  it('previewLibrary 超时与失败时展示内联重试按钮，切换选书取消旧超时，重试后恢复', async () => {
    vi.useFakeTimers()
    const rowA = makeRow('pkg-a', '白夜馆')
    const rowB = makeRow('pkg-b', '红月旅店')
    let resolvePreviewRetry!: (preview: PcLibraryPreview) => void
    const previewLibrary = vi.fn<(key: PcLibraryRow['key']) => Promise<PcLibraryPreview>>()
      // 1st call (rowA): stalls until timeout
      .mockImplementationOnce(() => new Promise(() => {}))
      // 2nd call (rowA retry): pending then resolves
      .mockImplementationOnce(() => new Promise(resolve => { resolvePreviewRetry = resolve }))
      // 3rd call (rowB): rejects immediately
      .mockImplementationOnce(() => Promise.reject(new Error('host-error')))
      // 4th call (rowB retry): resolves
      .mockImplementationOnce(async () => makePreview(rowB))

    const { adapter } = createMockAdapter(makeSnapshot({ page: 'library' }), {
      listLibrary: async () => [rowA, rowB],
      previewLibrary,
    })

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('option', { name: /白夜馆/ })).toHaveAttribute('aria-selected', 'true')

    // Trigger preview timeout for rowA
    act(() => { vi.advanceTimersByTime(PREVIEW_LOAD_TIMEOUT_MS) })
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('预览读取超时，请重试。')
    const retryBtn = within(alert).getByRole('button', { name: '重试' })
    expect(retryBtn).toBeEnabled()

    // Click inline Retry -> button disables while pending, then recovers
    fireEvent.click(retryBtn)
    expect(previewLibrary).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '正在读取…' })).toBeDisabled()

    await act(async () => {
      resolvePreviewRetry(makePreview(rowA))
      await Promise.resolve()
    })
    expect(screen.queryByText('预览读取超时，请重试。')).toBeNull()
    expect(screen.getByTestId('shelf-scene-details')).toHaveTextContent('三环')

    // Select rowB -> immediate failure shows inline Retry -> clicking Retry recovers
    fireEvent.click(screen.getByRole('option', { name: /红月旅店/ }))
    await act(async () => { await Promise.resolve() })
    const failAlert = screen.getByRole('alert')
    expect(failAlert).toHaveTextContent('预览读取失败，请重试。')

    fireEvent.click(within(failAlert).getByRole('button', { name: '重试' }))
    await act(async () => { await Promise.resolve() })
    expect(previewLibrary).toHaveBeenCalledTimes(4)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('hostToast 警告消息超过 3 秒不自动消失且提供关闭按钮，普通提示仍 3 秒自动消失', () => {
    vi.useFakeTimers()
    const { adapter, updateState } = createMockAdapter(makeHostSnapshot('模型连接超时，请检查配置。'))
    render(<ProductionShell adapter={adapter} />)

    const warnToast = screen.getByTestId('host-toast')
    expect(warnToast).toHaveAttribute('role', 'alert')
    expect(warnToast).toHaveClass('is-warn')
    expect(warnToast).toHaveTextContent('模型连接超时，请检查配置。')

    // Persists well beyond 3 seconds
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(screen.getByTestId('host-toast')).toBeInTheDocument()
    expect(screen.getByTestId('host-toast')).not.toHaveClass('is-fading')

    // Dismisses on explicit close click
    fireEvent.click(within(screen.getByTestId('host-toast')).getByRole('button', { name: '关闭警告提示' }))
    expect(screen.queryByTestId('host-toast')).toBeNull()

    // Non-warning informational toast still auto-dismisses after 3s
    act(() => { updateState(makeHostSnapshot('已同步当前环节进度。')) })
    const infoToast = screen.getByTestId('host-toast')
    expect(infoToast).toHaveAttribute('role', 'status')
    expect(infoToast).not.toHaveClass('is-warn')
    expect(within(infoToast).queryByRole('button', { name: '关闭警告提示' })).toBeNull()

    act(() => { vi.advanceTimersByTime(2750) })
    expect(screen.getByTestId('host-toast')).toHaveClass('is-fading')
    act(() => { vi.advanceTimersByTime(300) })
    expect(screen.queryByTestId('host-toast')).toBeNull()
  })

  it('.production-error 超过 6 秒不自动消失，点击重试执行已附加的重试回调并恢复', async () => {
    vi.useFakeTimers()
    const command = vi.fn<(request: PcActionRequest) => Promise<{ accepted: boolean; command: string }>>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ accepted: true, command: 'session.advance' })

    const snapWithNext = makeHostSnapshot()
    snapWithNext.session.phases = [
      { number: 1, title: '搜证阶段', isCurrent: true, isPast: false, status: '' },
      { number: 2, title: '公开讨论', isCurrent: false, isPast: false, status: '' },
    ]
    const { adapter } = createMockAdapter(snapWithNext, { command })
    render(<ProductionShell adapter={adapter} />)

    const holdBtn = screen.getByRole('button', { name: /按住进入/ })
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
    await act(async () => {
      vi.advanceTimersByTime(900)
      await Promise.resolve()
    })

    const errBanner = screen.getByTestId('production-error')
    expect(errBanner).toHaveAttribute('role', 'alert')
    expect(errBanner).toHaveTextContent('宿主响应超时，请稍后再试。')

    // Persists well beyond 6 seconds
    act(() => { vi.advanceTimersByTime(15_000) })
    expect(screen.getByTestId('production-error')).toBeInTheDocument()

    // Clicking Retry executes the stored retry callback and clears the banner on success
    const retryBtn = within(errBanner).getByRole('button', { name: '重试' })
    expect(within(errBanner).getByRole('button', { name: '关闭错误提示' })).toBeInTheDocument()

    fireEvent.click(retryBtn)
    await act(async () => { await Promise.resolve() })

    expect(command).toHaveBeenCalledTimes(2)
    expect(command).toHaveBeenNthCalledWith(2, { command: 'session.advance', payload: {} })
    expect(screen.queryByTestId('production-error')).toBeNull()
  })

  it('非幂等命令遇到 context-changed 时外壳仅调用一次 adapter.command 并提示核对状态后重试', async () => {
    const command = vi.fn<(request: PcActionRequest) => Promise<{ accepted: boolean; command: string }>>()
      .mockRejectedValue(new Error('context-changed'))
    const snap = makeHostSnapshot()
    snap.host.dictationAvailable = true
    const { adapter } = createMockAdapter(snap, { command })
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '语音输入' }))
    await act(async () => { await Promise.resolve() })

    expect(command).toHaveBeenCalledTimes(1)
    expect(command).toHaveBeenCalledWith({ command: 'voice.toggle', payload: {} })
    const errBanner = screen.getByTestId('production-error')
    expect(errBanner).toHaveTextContent('状态已更新，请核对当前状态后再重试。')
    expect(within(errBanner).getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('幂等只读命令在 WebView2Adapter.command 内仍可在 context-changed 时自动重试最多三次', async () => {
    const epoch = '44444444-4444-4444-8444-444444444444'
    let receive: (data: unknown) => void = () => {}
    let attempts = 0
    const transport: PcTransport = {
      send(msg) {
        attempts += 1
        if (attempts < 3) {
          queueMicrotask(() => {
            adapter.updateContext({ epoch, revision: attempts + 1 })
          })
          return
        }
        queueMicrotask(() => {
          receive({
            version: 1,
            requestId: msg.requestId,
            epoch,
            revision: msg.revision,
            ok: true,
            data: { accepted: true, command: msg.command },
          })
        })
      },
      subscribe(listener) {
        receive = listener
        return () => { receive = () => {} }
      },
    }
    const adapter = new WebView2Adapter(transport, { epoch, revision: 1 })
    try {
      const receipt = await adapter.command({ command: 'settings.check-diagnostics', payload: {} })
      expect(receipt).toEqual({ accepted: true, command: 'settings.check-diagnostics' })
      expect(attempts).toBe(3)
    } finally {
      adapter.dispose()
    }
  })
})
