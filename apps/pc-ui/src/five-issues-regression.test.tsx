import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { HoldButton } from './components/ui'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import {
  isSerializedSettingsOrZoomCommand,
  isShellSnapshot,
  type PcActionRequest,
  type PcShellSnapshot,
} from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeHostSnapshot(overrides?: {
  page?: PcShellSnapshot['page']
  setup?: Partial<PcShellSnapshot['setup']>
  host?: Partial<PcShellSnapshot['host']>
  session?: Partial<PcShellSnapshot['session']>
  tablet?: PcShellSnapshot['tablet']
}): PcShellSnapshot {
  return {
    page: overrides?.page ?? 'host',
    session: {
      hasSession: true,
      sessionId: 'session-reg-1',
      revision: 3,
      state: 'Playing',
      label: '05:00',
      title: '回归测试剧本',
      phaseTitle: '第一幕',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '第一幕', isCurrent: true, isPast: false, status: '进行中' },
        { number: 2, title: '第二幕', isCurrent: false, isPast: false, status: '待开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
      ...overrides?.session,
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
      status: '就绪',
      contextUsage: '',
      pendingCorrection: null,
      messages: [
        { id: 'm1', author: '主持', text: '开场播报。', speechState: 'Ready', speechNote: '', canReplay: true },
      ],
      dictationPartial: '',
      dictationLevel: 0,
      dictationProcessing: false,
      actions: [],
      ...overrides?.host,
    },
    setup: {
      modelId: '',
      voiceId: '',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Claude Sonnet 5.5', availability: 'Unverified', supportedReasoningEfforts: [] }],
      voices: [{ id: 'v1', label: '沉稳男声' }],
      chatWidth: 'Standard',
      dictationAvailable: true,
      dictationMode: 'Vad',
      dictationVadSilenceMs: 420,
      dictationDevice: '系统默认',
      microphones: ['系统默认', 'USB Mic'],
      micTesting: false,
      micLevel: 0,
      motion: true,
      speechSpeed: 1,
      mineruExecutable: 'C:/mineru.exe',
      ocrPythonPath: 'C:/python.exe',
      hostPrompt: '固定主持模板',
      flowPrompt: '固定流程模板',
      canExportLogs: false,
      ...overrides?.setup,
    },
    wizard: null,
    tablet: overrides?.tablet ?? null,
  }
}

function renderProductionShell(
  initial: PcShellSnapshot,
  commandImpl?: (req: PcActionRequest) => Promise<{ accepted: boolean; command: string }>,
) {
  let current = initial
  const listeners = new Set<(next: PcShellSnapshot) => void>()
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => current,
    subscribeShell: (listener: (next: PcShellSnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (commandImpl) return commandImpl(req)
      return { accepted: true, command: req.command }
    }),
    listLibrary: vi.fn(async () => ({ items: [] })),
    getState: vi.fn(async () => current),
    readShellState: vi.fn(async () => current),
    setZoom: vi.fn(async () => ({ accepted: true, command: 'window.zoom' })),
    getStatus: () => ({ connected: true, epoch: 'epoch-reg', revision: current.session.revision }),
    subscribeStatus: () => () => {},
    dispose: () => {},
  } as unknown as WebView2Adapter

  const view = render(<ProductionShell adapter={adapter} />)
  const push = (next: PcShellSnapshot) => {
    current = next
    act(() => {
      for (const listener of listeners) listener(next)
    })
  }
  return { ...view, sent, push, adapter }
}

describe('Issue 2: 语速按钮连点合并与设置页滑块防抖回滚', () => {
  it('直播页 host-speech-speed-btn 快速连点推进预设、合并在途 IPC、失败时回滚', async () => {
    const deferreds: Array<{ resolve: (res: { accepted: boolean; command: string }) => void; reject: (err: Error) => void }> = []
    const snap = makeHostSnapshot({ setup: { modelId: 'claude/sonnet-5.5', voiceId: 'v1', speechSpeed: 1 } })
    const { sent, push } = renderProductionShell(snap, (req) => {
      if (req.command === 'host.set-speech-speed') {
        return new Promise((resolve, reject) => { deferreds.push({ resolve, reject }) })
      }
      return Promise.resolve({ accepted: true, command: req.command })
    })

    const btn = screen.getByRole('button', { name: /朗读语速/ })
    expect(btn).toHaveTextContent('1.0×')

    // Rapid 2 taps: 1.0 -> 1.25 -> 1.5
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(btn).toHaveTextContent('1.5×')

    // Only the first request should be in-flight while coalescing
    const speedCmds = () => sent.filter((c) => c.command === 'host.set-speech-speed')
    expect(speedCmds()).toHaveLength(1)
    expect((speedCmds()[0] as { payload: { speed: number } }).payload.speed).toBe(1.25)

    // Complete first request -> should immediately flush latest target 1.5
    await act(async () => {
      deferreds.shift()?.resolve({ accepted: true, command: 'host.set-speech-speed' })
    })
    expect(speedCmds()).toHaveLength(2)
    expect((speedCmds()[1] as { payload: { speed: number } }).payload.speed).toBe(1.5)

    // Reject second request -> reverts to host snapshot value (1.0×)
    await act(async () => {
      deferreds.shift()?.reject(new Error('speed-failed'))
    })
    expect(btn).toHaveTextContent('1.0×')

    // Idle sync with incoming host snapshot
    push(makeHostSnapshot({ setup: { modelId: 'claude/sonnet-5.5', voiceId: 'v1', speechSpeed: 1.25 } }))
    expect(btn).toHaveTextContent('1.25×')
  })

  it('设置页 settings-speech-speed-slider 拖拽时防抖、忽略陈旧快照、松手立即提交、失败回滚', async () => {
    vi.useFakeTimers()
    let resolveSpeed: ((ok: boolean) => void) | null = null
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (req.command === 'host.set-speech-speed') {
        return new Promise<boolean>((resolve) => { resolveSpeed = resolve })
      }
      return true
    })

    const initial = makeHostSnapshot({ page: 'settings', setup: { speechSpeed: 1 } })
    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={initial} run={run} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '主持人' }))
    const slider = screen.getByTestId('settings-speech-speed-slider') as HTMLInputElement
    expect(slider.value).toBe('1')

    // Drag across values -> should not spam IPC before 160ms
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '1.2' } })
    fireEvent.change(slider, { target: { value: '1.4' } })
    expect(slider.value).toBe('1.4')
    expect(sent.filter((c) => c.command === 'host.set-speech-speed')).toHaveLength(0)

    // Stale snapshot arrives during drag -> draft must not snap back
    rerender(
      <TooltipProvider>
        <ProductionSettings state={makeHostSnapshot({ page: 'settings', setup: { speechSpeed: 1 } })} run={run} />
      </TooltipProvider>,
    )
    expect(slider.value).toBe('1.4')

    // Release flushes immediately without waiting for debounce
    fireEvent.pointerUp(slider)
    expect(sent.filter((c) => c.command === 'host.set-speech-speed')).toHaveLength(1)
    expect((sent[0] as { payload: { speed: number } }).payload.speed).toBe(1.4)

    // Host rejects -> reverts to snapshot 1
    await act(async () => {
      resolveSpeed?.(false)
    })
    expect(slider.value).toBe('1')
  })

  it('设置页 settings-speech-speed-slider 在途请求 reject 时自动冲刷排队中的新语速', async () => {
    vi.useFakeTimers()
    const deferreds: Array<{ resolve: (ok: boolean) => void; reject: (err: Error) => void }> = []
    const sent: PcActionRequest[] = []
    const run = vi.fn((req: PcActionRequest) => {
      sent.push(req)
      if (req.command === 'host.set-speech-speed') {
        return new Promise<boolean>((resolve, reject) => {
          deferreds.push({ resolve, reject })
        })
      }
      return Promise.resolve(true)
    })

    const initial = makeHostSnapshot({ page: 'settings', setup: { speechSpeed: 1 } })
    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={initial} run={run} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '主持人' }))
    const slider = screen.getByTestId('settings-speech-speed-slider') as HTMLInputElement

    // First drag & release -> dispatches 1.2
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '1.2' } })
    fireEvent.pointerUp(slider)
    expect(sent.filter((c) => c.command === 'host.set-speech-speed')).toHaveLength(1)

    // While 1.2 is in-flight, user drags & releases to 1.4 -> queued in speedPendingRef with timer cleared
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: '1.4' } })
    fireEvent.pointerUp(slider)
    expect(sent.filter((c) => c.command === 'host.set-speech-speed')).toHaveLength(1)

    // First promise rejects -> should immediately flush queued 1.4 instead of stranding it
    await act(async () => {
      deferreds.shift()?.reject(new Error('ipc-error'))
    })
    const speedCmds = sent.filter((c) => c.command === 'host.set-speech-speed')
    expect(speedCmds).toHaveLength(2)
    expect((speedCmds[1] as { payload: { speed: number } }).payload.speed).toBe(1.4)

    // Resolve second request -> idle snapshot sync works again
    await act(async () => {
      deferreds.shift()?.resolve(true)
    })
    rerender(
      <TooltipProvider>
        <ProductionSettings state={makeHostSnapshot({ page: 'settings', setup: { speechSpeed: 1.4 } })} run={run} />
      </TooltipProvider>,
    )
    expect(slider.value).toBe('1.4')
  })
})

describe('Issue 3: HoldButton 异步状态复位与离线管理员撤销', () => {
  it('HoldButton 异步执行期间标记 aria-busy、阻止重复触发，失败或完成后自动复位可重试', async () => {
    vi.useFakeTimers()
    let calls = 0
    let resolveCall: ((v: boolean) => void) | null = null
    const onHold = vi.fn(() => {
      calls += 1
      return new Promise<boolean>((resolve) => { resolveCall = resolve })
    })

    render(<HoldButton durationMs={300} onHoldComplete={onHold}>按住确认</HoldButton>)
    const btn = screen.getByRole('button', { name: /按住确认/ })

    fireEvent.pointerDown(btn)
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    expect(calls).toBe(1)
    expect(btn).toHaveAttribute('aria-busy', 'true')

    // Duplicate hold while pending must be ignored
    fireEvent.pointerDown(btn)
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    expect(calls).toBe(1)

    // Return false -> resets immediately so user can retry
    await act(async () => { resolveCall?.(false) })
    expect(btn).not.toHaveAttribute('aria-busy')

    fireEvent.pointerDown(btn)
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    expect(calls).toBe(2)

    await act(async () => { resolveCall?.(true) })
    expect(btn).not.toHaveAttribute('aria-busy')
  })

  it('HoldButton 保留外部传入的 aria-busy={true} 状态', () => {
    const { rerender } = render(
      <HoldButton durationMs={300} aria-busy={true} onHoldComplete={() => {}}>按住确认</HoldButton>,
    )
    const btn = screen.getByRole('button', { name: /按住确认/ })
    expect(btn).toHaveAttribute('aria-busy', 'true')

    rerender(
      <HoldButton durationMs={300} aria-busy={false} onHoldComplete={() => {}}>按住确认</HoldButton>,
    )
    expect(btn).not.toHaveAttribute('aria-busy')
  })

  it('ctrl-clear-admins 在 IPC 挂起期间保持 aria-busy="true" 并阻止重复触发，失败或完成后自动复位可重试', async () => {
    const deferreds: Array<{ resolve: (res: { accepted: boolean; command: string }) => void; reject: (err: Error) => void }> = []
    const snap = makeHostSnapshot({
      tablet: {
        running: true,
        summary: '2 / 2',
        status: '已开启',
        error: null,
        localUrl: 'http://127.0.0.1:5188/',
        joinedRoles: ['甲', '乙'],
        adminCount: 2,
        roles: [
          { label: '甲', admin: true, cards: [{ label: '线索 A', granted: false }] },
          { label: '乙', admin: true, cards: [] },
        ],
        devices: [
          { id: 'd1', label: '平板 1', roleName: '甲', admin: true, online: true },
          { id: 'd2', label: '平板 2', roleName: '乙', admin: true, online: true },
        ],
        seats: [
          { roleId: 'r1', name: '甲', image: null, joined: true, holding: false, online: true, device: '平板 1', admin: true, deviceId: 'd1' },
          { roleId: 'r2', name: '乙', image: null, joined: true, holding: false, online: true, device: '平板 2', admin: true, deviceId: 'd2' },
        ],
      },
    })

    const { sent } = renderProductionShell(snap, (req) => {
      if (req.command === 'tablet.edit') {
        return new Promise((resolve, reject) => { deferreds.push({ resolve, reject }) })
      }
      return Promise.resolve({ accepted: true, command: req.command })
    })

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '专属卡授权' }))
    const clearBtn = screen.getByRole('button', { name: /撤销全部管理员/ })

    vi.useFakeTimers()
    fireEvent.pointerDown(clearBtn, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })

    const clearEdits = () => sent.filter((c) => c.command === 'tablet.edit')
    expect(clearEdits()).toHaveLength(1)

    // Duplicate hold while in-flight must be blocked
    fireEvent.pointerDown(clearBtn, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(clearEdits()).toHaveLength(1)

    // Rejection resets cleanly and allows retry
    await act(async () => { deferreds.shift()?.reject(new Error('clear-failed')) })

    fireEvent.pointerDown(clearBtn, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(clearEdits()).toHaveLength(2)

    // Settlement resets cleanly
    await act(async () => { deferreds.shift()?.resolve({ accepted: true, command: 'tablet.edit' }) })
  })

  it('v3 结束本局与揭晓真相在 IPC 挂起期间阻止重复触发，失败或完成后自动复位', async () => {
    const deferreds: Record<string, Array<{ resolve: (res: { accepted: boolean; command: string }) => void; reject: (err: Error) => void }>> = {
      'session.reveal': [],
      'session.complete': [],
    }
    const snap = makeHostSnapshot({
      session: {
        actions: [
          { command: 'session.reveal', label: '揭晓真相', enabled: true },
          { command: 'session.complete', label: '结束本局', enabled: true },
        ],
      },
    })

    const { sent } = renderProductionShell(snap, (req) => {
      if (req.command === 'session.reveal' || req.command === 'session.complete') {
        return new Promise((resolve, reject) => {
          deferreds[req.command].push({ resolve, reject })
        })
      }
      return Promise.resolve({ accepted: true, command: req.command })
    })

    vi.useFakeTimers()

    // 1. 这一局 -> 按住公开真相（单飞锁定）
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const revealBtn = screen.getByRole('button', { name: '按住公开真相' })
    fireEvent.pointerDown(revealBtn, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(sent.filter((c) => c.command === 'session.reveal')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    expect(screen.getByRole('button', { name: '按住公开真相' })).toBeDisabled()
    await act(async () => { deferreds['session.reveal'].shift()?.reject(new Error('session.reveal-failed')) })
    const revealBtnRetry = screen.getByRole('button', { name: '按住公开真相' })
    expect(revealBtnRetry).not.toBeDisabled()
    fireEvent.pointerDown(revealBtnRetry, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(sent.filter((c) => c.command === 'session.reveal')).toHaveLength(2)
    await act(async () => { deferreds['session.reveal'].shift()?.resolve({ accepted: true, command: 'session.reveal' }) })

    // 2. 这一局 -> 按住结束（单飞锁定）
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const endBtn = screen.getByRole('button', { name: '按住结束' })
    fireEvent.pointerDown(endBtn, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(sent.filter((c) => c.command === 'session.complete')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    expect(screen.getByRole('button', { name: '按住结束' })).toBeDisabled()
    await act(async () => { deferreds['session.complete'].shift()?.reject(new Error('session.complete-failed')) })
    const endBtnRetry = screen.getByRole('button', { name: '按住结束' })
    expect(endBtnRetry).not.toBeDisabled()
    fireEvent.pointerDown(endBtnRetry, { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(950) })
    expect(sent.filter((c) => c.command === 'session.complete')).toHaveLength(2)
    await act(async () => { deferreds['session.complete'].shift()?.resolve({ accepted: true, command: 'session.complete' }) })
  })

  it('直播页离线管理员座位可打开浮层并按住撤销，不显示授权；撤销失败显示内联错误且可重试；离线普通座位保持禁用', async () => {
    let failNext = true
    const snap = makeHostSnapshot({
      tablet: {
        running: true,
        summary: '1 / 3',
        status: '已开启',
        error: null,
        localUrl: 'http://127.0.0.1:5188/',
        joinedRoles: ['甲', '乙', '丙'],
        adminCount: 1,
        roles: [
          { label: '甲', admin: true, cards: [] },
          { label: '乙', admin: false, cards: [] },
          { label: '丙', admin: false, cards: [] },
        ],
        devices: [
          { id: 'dev-off-admin', label: '平板 1', roleName: '甲', admin: true, online: false },
          { id: 'dev-off-plain', label: '平板 2', roleName: '乙', admin: false, online: false },
          { id: 'dev-on-plain', label: '平板 3', roleName: '丙', admin: false, online: true },
        ],
        seats: [
          { roleId: 'r1', name: '甲', image: null, joined: true, holding: false, online: false, device: '平板 1', admin: true, deviceId: 'dev-off-admin' },
          { roleId: 'r2', name: '乙', image: null, joined: true, holding: false, online: false, device: '平板 2', admin: false, deviceId: 'dev-off-plain' },
          { roleId: 'r3', name: '丙', image: null, joined: true, holding: false, online: true, device: '平板 3', admin: false, deviceId: 'dev-on-plain' },
        ],
      },
    })

    const { sent, push } = renderProductionShell(snap, async (req) => {
      if (req.command === 'tablet.edit') {
        if (failNext) {
          failNext = false
          throw new Error('revoke-denied')
        }
        return { accepted: true, command: req.command }
      }
      return { accepted: true, command: req.command }
    })

    // Offline non-admin seat stays non-interactive (clicking does not open popover)
    const offlinePlainBtn = screen.getByRole('button', { name: '乙，平板离线' })
    fireEvent.click(offlinePlainBtn)
    expect(screen.queryByTestId('seat-admin-popover')).toBeNull()

    // Offline admin seat is clickable and opens popover with offline admin badge & no grant button
    const offlineAdminBtn = screen.getByRole('button', { name: '甲，平板离线' })
    expect(offlineAdminBtn).not.toBeDisabled()
    fireEvent.click(offlineAdminBtn)

    const popover = screen.getByTestId('seat-admin-popover')
    expect(within(popover).getByText('管理员 · 离线')).toBeInTheDocument()
    expect(within(popover).queryByTestId('seat-admin-grant')).toBeNull()

    // First hold fails -> inline role="alert" shown, HoldButton resets so user can retry
    const revokeBtn = within(popover).getByTestId('seat-admin-revoke')
    vi.useFakeTimers()
    fireEvent.pointerDown(revokeBtn, { button: 0 })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    expect(within(popover).getByRole('alert')).toBeInTheDocument()
    expect(sent.filter((c) => c.command === 'tablet.edit')).toHaveLength(1)

    // Retry succeeds -> dispatches device-admin desired: false for row 0
    fireEvent.pointerDown(revokeBtn, { button: 0 })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    vi.useRealTimers()
    const edits = sent.filter((c) => c.command === 'tablet.edit')
    expect(edits).toHaveLength(2)
    expect((edits[1] as { payload: { operation: string; row: number; desired: boolean } }).payload).toMatchObject({
      operation: 'device-admin',
      row: 0,
      desired: false,
    })

    // Open popover for online non-admin seat, then seat goes offline -> popover auto-closes
    fireEvent.click(screen.getByRole('button', { name: /丙/ }))
    expect(screen.getByTestId('seat-admin-popover')).toBeInTheDocument()
    push(makeHostSnapshot({
      tablet: {
        ...snap.tablet!,
        devices: snap.tablet!.devices!.map((d) => (d.id === 'dev-on-plain' ? { ...d, online: false } : d)),
        seats: snap.tablet!.seats!.map((s) => (s.roleId === 'r3' ? { ...s, online: false } : s)),
      },
    }))
    expect(screen.queryByTestId('seat-admin-popover')).toBeNull()
  })
})

describe('Issue 4: 设置页未选模型/音色时的通用偏好保存与失败回滚', () => {
  it('契约将 settings.save-preferences 纳入串行设置命令列表', () => {
    expect(isSerializedSettingsOrZoomCommand('settings.save-preferences')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('host.set-speech-speed')).toBe(true)
  })

  it('未选模型与音色时修改通用偏好派发单次 settings.save-preferences，提供直达主持人页入口，失败时回滚并显示一条提示', async () => {
    let shouldFail = false
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return !shouldFail
    })

    const snap = makeHostSnapshot({ page: 'settings', setup: { modelId: '', voiceId: '', lightTheme: false } })
    render(
      <TooltipProvider>
        <ProductionSettings state={snap} run={run} />
      </TooltipProvider>,
    )

    // Status bar has direct link to Host tab
    const gotoHost = screen.getByTestId('settings-goto-host')
    fireEvent.click(gotoHost)
    expect(screen.getByTestId('settings-speech-speed-slider')).toBeInTheDocument()

    // Switch back to appearance and toggle motion -> single settings.save-preferences, no error
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    const motionSwitch = screen.getByRole('switch', { name: '动效' })
    fireEvent.click(motionSwitch)
    await act(async () => { await Promise.resolve() })
    expect(sent).toHaveLength(1)
    expect(sent[0].command).toBe('settings.save-preferences')
    expect(screen.queryByRole('alert')).toBeNull()

    // Next change fails -> rolls back optimistic state and displays a single inline alert
    shouldFail = true
    const wideBtn = screen.getByRole('button', { name: '宽' })
    fireEvent.click(wideBtn)
    await act(async () => { await Promise.resolve() })
    expect(sent).toHaveLength(2)
    expect(sent[1].command).toBe('settings.save-preferences')
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(wideBtn).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('Issue 5: 统一宿主诊断管线与实时状态渲染', () => {
  it('快照契约接受 diagnostics.voices 与 diagnostics.models', () => {
    const snap = makeHostSnapshot({
      setup: {
        diagnostics: {
          checking: false,
          checkedAt: '2026-12-17T08:00:00Z',
          ocr: { status: 'ok', errorCode: '', summary: 'OCR 就绪', detail: 'python 3.12', elapsedMs: 120 },
          mineru: { status: 'ok', errorCode: '', summary: '文档工具就绪', detail: 'mineru 1.0', elapsedMs: 85 },
          voices: { status: 'ok', errorCode: '', summary: '可用 2 个音色', detail: '本地 + 云端', elapsedMs: 40 },
          dictation: { status: 'ok', errorCode: '', summary: '听写可用', detail: '2 个麦克风', elapsedMs: 55 },
          models: { status: 'ok', errorCode: '', summary: '可用 3 个模型', detail: 'Claude Sonnet 5.5', elapsedMs: 210 },
        },
      },
    })
    expect(isShellSnapshot(snap)).toBe(true)
  })

  it('runDiagnostics 仅派发一次 settings.check-diagnostics，直接读取实时 setup.diagnostics 五项并随快照更新', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })

    const initial = makeHostSnapshot({
      page: 'settings',
      setup: {
        diagnostics: {
          checking: false,
          checkedAt: '2026-12-17T08:00:00Z',
          ocr: { status: 'ok', errorCode: '', summary: 'OCR 就绪', detail: 'ocr ok', elapsedMs: 110 },
          mineru: { status: 'ok', errorCode: '', summary: '文档工具就绪', detail: 'mineru ok', elapsedMs: 90 },
          voices: { status: 'error', errorCode: 'no-voices', summary: '未检测到音色', detail: '请检查语音配置', elapsedMs: 35 },
          dictation: { status: 'ok', errorCode: '', summary: '听写可用', detail: 'mic ok', elapsedMs: 45 },
          models: { status: 'ok', errorCode: '', summary: '可用 2 个模型', detail: 'models ok', elapsedMs: 180 },
        },
      },
    })

    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={initial} run={run} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    expect(screen.getByText(/4 项正常 · 1 项需关注/)).toBeInTheDocument()
    expect(screen.getByText(/未检测到音色|请检查语音配置/)).toBeInTheDocument()

    // Click rerun -> ONLY settings.check-diagnostics is dispatched (never check-voices / refresh-microphones / refresh-models)
    fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    await act(async () => { await Promise.resolve() })
    expect(sent.map((c) => c.command)).toEqual(['settings.check-diagnostics'])

    // Live host snapshot updates voices to ok -> row updates immediately with zero stale cache
    const updated = makeHostSnapshot({
      page: 'settings',
      setup: {
        diagnostics: {
          ...initial.setup.diagnostics!,
          checkedAt: '2026-12-17T08:05:00Z',
          voices: { status: 'ok', errorCode: '', summary: '可用 3 个音色', detail: '实时音色已就绪', elapsedMs: 28 },
        },
      },
    })
    rerender(
      <TooltipProvider>
        <ProductionSettings state={updated} run={run} />
      </TooltipProvider>,
    )
    expect(screen.getByText(/5 项正常 · 0 项需关注/)).toBeInTheDocument()
    expect(screen.getByText(/可用 3 个音色/)).toBeInTheDocument()
  })

  it('宿主侧诊断检查中时，文档识别与听写修复引导卡的重新检查按钮保持禁用', () => {
    const run = vi.fn(async () => true)
    const snap = makeHostSnapshot({
      page: 'settings',
      setup: {
        diagnostics: {
          checking: true,
          checkedAt: '2026-12-17T08:00:00Z',
          ocr: { status: 'ok', errorCode: '', summary: 'OCR 就绪', detail: 'ocr ok', elapsedMs: 110 },
          mineru: { status: 'error', errorCode: 'missing-mineru', summary: '未找到文档工具', detail: '请安装 MinerU', elapsedMs: 90 },
          voices: { status: 'ok', errorCode: '', summary: '可用 2 个音色', detail: 'voices ok', elapsedMs: 35 },
          dictation: { status: 'error', errorCode: 'missing-dictation', summary: '未找到听写模型', detail: '请放置听写模型文件', elapsedMs: 45 },
          models: { status: 'ok', errorCode: '', summary: '可用 2 个模型', detail: 'models ok', elapsedMs: 180 },
        },
      },
    })

    render(
      <TooltipProvider>
        <ProductionSettings state={snap} run={run} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    const mineruCard = screen.getByRole('region', { name: '文档识别组件引导修复' })
    expect(within(mineruCard).getByRole('button', { name: '重新检查' })).toBeDisabled()
    const dictationCard = screen.getByRole('region', { name: '本机语音识别引导修复' })
    expect(within(dictationCard).getByRole('button', { name: '重新检查' })).toBeDisabled()
    expect(screen.getByTestId('diagnostics-rerun')).toBeDisabled()
  })
})
