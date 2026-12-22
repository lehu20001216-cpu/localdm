import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSnapshot(overrides?: {
  page?: PcShellSnapshot['page']
  session?: Partial<PcShellSnapshot['session']>
  host?: Partial<PcShellSnapshot['host']>
}): PcShellSnapshot {
  const base: PcShellSnapshot = {
    page: overrides?.page ?? 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-restart-test',
      revision: 1,
      state: 'Playing',
      label: '02:10',
      title: '请将我深埋',
      phaseTitle: '开场交流',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '开场布置', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '开场交流', isCurrent: true, isPast: false, status: '进行中' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入下一环', enabled: true },
        { command: 'session.pause-resume', label: '暂停本局', enabled: true },
        { command: 'session.restart', label: '重新开始', enabled: true },
      ],
      phaseElapsedSeconds: 45,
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
      speakingMessageId: null,
      messages: [
        { id: 'm-1', author: 'DM', text: '各位玩家请入座。', speechState: 'Done', speechNote: '', canReplay: false },
      ],
      actions: [],
      ...overrides?.host,
    },
    setup: {
      modelId: 'gpt-6.2',
      voiceId: 'v1',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [
        { id: 'gpt-6.2', provider: 'OpenAI', label: 'GPT-6.2', availability: 'Available', supportedReasoningEfforts: ['medium'] },
      ],
      voices: [{ id: 'v1', label: '默认音色' }],
    },
    wizard: null,
    tablet: null,
  }
  return base
}

function renderWithInteractiveMock(initial: PcShellSnapshot) {
  let current = initial
  const listeners = new Set<(snapshot: PcShellSnapshot) => void>()
  const sent: PcActionRequest[] = []

  const emit = (next: PcShellSnapshot) => {
    current = next
    for (const listener of listeners) listener(next)
  }

  const adapter = {
    getShellState: () => current,
    subscribeShell: (listener: (snapshot: PcShellSnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => current,
    listLibrary: vi.fn(async () => []),
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (req.command === 'session.restart') {
        emit({
          ...current,
          session: {
            ...current.session,
            revision: current.session.revision + 1,
            restartWarning: '会清掉这一局的进度、对话和平板上的角色认领，回到开局前。不能撤销。',
            actions: [
              ...current.session.actions.filter(a => a.command !== 'session.restart'),
              { command: 'session.confirm-restart', label: '确认重新开始', enabled: true },
              { command: 'session.cancel-restart', label: '取消重新开始', enabled: true },
            ],
          },
        })
      } else if (req.command === 'session.cancel-restart') {
        emit({
          ...current,
          session: {
            ...current.session,
            revision: current.session.revision + 1,
            restartWarning: null,
            actions: [
              ...current.session.actions.filter(
                a => a.command !== 'session.confirm-restart' && a.command !== 'session.cancel-restart',
              ),
              { command: 'session.restart', label: '重新开始', enabled: true },
            ],
          },
        })
      }
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter

  render(<ProductionShell adapter={adapter} />)
  return { sent, getSnapshot: () => current }
}

describe('主持页「这一局」菜单中的「重启本局」按钮', () => {
  it.each(['Playing', 'Paused'])('%s 状态下重启先展示确认条，取消不重启', async state => {
    const { sent } = renderWithInteractiveMock(makeSnapshot({ session: { state } }))

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const restartBtn = screen.getByTestId('topbar-restart-pill')
    expect(restartBtn).toBeEnabled()

    await act(async () => {
      fireEvent.click(restartBtn)
    })

    expect(sent.map(r => r.command)).toEqual(['session.restart'])

    const alertBar = screen.getByRole('alert')
    expect(alertBar).toHaveClass('fy-restart-bar')
    expect(alertBar.closest('.world-live')).toBeNull()
    expect(alertBar).toBeVisible()
    expect(alertBar).toHaveTextContent('会清掉这一局的进度、对话和平板上的角色认领，回到开局前。不能撤销。')
    expect(within(alertBar).getByTestId('restart-live-counts')).toHaveTextContent(/已入座 \d+ 位 · 已解封 \d+ 页 · 对话 \d+ 条/)

    const cancelBtn = within(alertBar).getByRole('button', { name: '取消重新开始' })
    const holdBtn = within(alertBar).getByTestId('restart-confirm-hold')
    expect(cancelBtn).toBeVisible()
    expect(holdBtn).toBeVisible()

    // Single click / early release does not trigger confirm-restart
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
    fireEvent.pointerUp(holdBtn, { button: 0, pointerId: 1 })
    expect(sent.some(r => r.command === 'session.confirm-restart')).toBe(false)

    await act(async () => {
      fireEvent.click(cancelBtn)
    })

    expect(sent.map(r => r.command)).toEqual(['session.restart', 'session.cancel-restart'])
    expect(sent.some(r => r.command === 'session.confirm-restart')).toBe(false)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('按住 900ms 确认重开并支持保留座位重玩与完全重置模式', async () => {
    vi.useFakeTimers()
    try {
      const { sent } = renderWithInteractiveMock(makeSnapshot({
        session: { seatedCount: 3, unsealedPagesCount: 7, messageCount: 12 },
      }))
      fireEvent.click(screen.getByRole('button', { name: '这一局' }))
      await act(async () => {
        fireEvent.click(screen.getByTestId('topbar-restart-pill'))
      })
      const alertBar = screen.getByRole('alert')
      expect(within(alertBar).getByTestId('restart-live-counts')).toHaveTextContent('已入座 3 位 · 已解封 7 页 · 对话 12 条')
      // Seated > 0 defaults to keep-seats replay mode
      expect(within(alertBar).getByTestId('restart-mode-keep-seats')).toHaveAttribute('aria-pressed', 'true')
      const holdBtn = within(alertBar).getByTestId('restart-confirm-hold')
      fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
      act(() => { vi.advanceTimersByTime(500) })
      fireEvent.pointerUp(holdBtn, { button: 0, pointerId: 1 })
      expect(sent.some(r => r.command === 'session.confirm-restart')).toBe(false)

      // Hold for 900ms confirms with keepSeats: true
      fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 2 })
      await act(async () => { vi.advanceTimersByTime(920) })
      expect(sent).toContainEqual({ command: 'session.confirm-restart', payload: { keepSeats: true } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('由 session.restart 的存在性与 enabled 状态驱动', async () => {
    const { sent } = renderWithInteractiveMock(
      makeSnapshot({
        session: {
          actions: [
            { command: 'session.pause-resume', label: '暂停本局', enabled: true },
            { command: 'session.restart', label: '重新开始', enabled: false },
          ],
        },
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const restartBtn = screen.getByTestId('topbar-restart-pill')
    expect(restartBtn).toBeDisabled()
    await act(async () => {
      fireEvent.click(restartBtn)
    })
    expect(sent).toEqual([])
  })

  it('缺少 session.restart 或处于 Prepared / 开局准备屏 / 非主持页时不显示重启按钮', () => {
    const cases: Array<Parameters<typeof makeSnapshot>[0]> = [
      {
        session: {
          actions: [{ command: 'session.pause-resume', label: '暂停本局', enabled: true }],
        },
      },
      {
        session: {
          state: 'Prepared',
          label: '',
          actions: [{ command: 'session.restart', label: '重新开始', enabled: true }],
        },
      },
      {
        session: {
          state: 'Playing',
          label: '0:00',
          phases: [{ number: 1, title: '开场布置', isCurrent: true, isPast: false, status: '进行中' }],
          actions: [{ command: 'session.restart', label: '重新开始', enabled: true }],
        },
        host: { countdownStatus: undefined },
      },
      {
        page: 'library',
      },
      {
        page: 'settings',
      },
    ]

    for (const override of cases) {
      cleanup()
      renderWithInteractiveMock(makeSnapshot(override))
      const more = screen.queryByRole('button', { name: '这一局' })
      if (more) fireEvent.click(more)
      expect(screen.queryByTestId('topbar-restart-pill')).toBeNull()
    }
  })

  it('窄屏下重启入口保留在「这一局」菜单中，不挤压顶栏', () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true })
    try {
      renderWithInteractiveMock(makeSnapshot())
      fireEvent.click(screen.getByRole('button', { name: '这一局' }))
      const restartBtn = screen.getByTestId('topbar-restart-pill')
      expect(restartBtn).toBeEnabled()
      expect(restartBtn).toHaveTextContent('重新开始')
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true })
    }
  })
})
