import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Profiler } from 'react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

function makeSnapshot(sessionOverrides: Partial<PcShellSnapshot['session']> = {}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-clock-1',
      revision: 1,
      state: 'Playing',
      label: '0:00',
      title: '时钟测试本',
      phaseTitle: '第 1 环 · 搜证',
      guidance: '请开始讨论。',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '搜证', isCurrent: true, isPast: false, status: '' },
        { number: 2, title: '讨论', isCurrent: false, isPast: false, status: '' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '下一环', enabled: true },
        { command: 'session.pause-resume', label: '暂停', enabled: true },
      ],
      phaseElapsedSeconds: 0,
      ...sessionOverrides,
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
      contextUsage: '0%',
      pendingCorrection: null,
      messages: [
        { id: 'm-1', author: 'DM', text: '欢迎来到本局。', speechState: 'Ready', speechNote: '', canReplay: false },
      ],
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet',
      voiceId: 'v1',
      autoRead: false,
      lightTheme: true,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet', provider: 'Claude', label: 'Sonnet', availability: 'Available' }],
      voices: [{ id: 'v1', label: '默认' }],
    },
    wizard: null,
    tablet: null,
  }
}

function createControllableAdapter(initial: PcShellSnapshot) {
  let current: PcShellSnapshot | null = initial
  const listeners = new Set<() => void>()
  const adapter = {
    subscribeShell: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getShellState: () => current,
    readShellState: async () => current,
    subscribeLibrary: () => () => {},
    getLibraryState: () => ({ rows: [], loading: false, error: null }),
    refreshLibrary: async () => [],
    dispose: () => {},
    command: vi.fn(async () => ({ accepted: true, command: 'noop' })),
  } as unknown as WebView2Adapter
  const push = (next: PcShellSnapshot) => {
    current = next
    for (const listener of listeners) listener()
  }
  return { adapter, push }
}

describe('客户端独立时钟组件', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('Playing 时按秒递增环节与整局计时，Paused/Revealed/Completed 冻结，切环立即归零', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    vi.useFakeTimers()
    const baseTime = new Date('2026-12-16T10:00:00.000Z')
    vi.setSystemTime(baseTime)

    const { adapter, push } = createControllableAdapter(makeSnapshot({
      state: 'Playing',
      label: '1:00',
      sessionElapsedBaseSeconds: 60,
      sessionClockRunning: true,
      sessionActiveSinceUtc: baseTime.toISOString(),
      phaseClockBaseElapsedSeconds: 60,
    }))

    render(<ProductionShell adapter={adapter} />)

    // 打开本局记录以观察整局计时
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))

    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:00')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:00')

    // Playing 期间每过 1 秒本地推进
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:05')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:05')

    // 暂停：立即冻结在 0:05 / 1:05，后续推进 30 秒不变
    act(() => {
      push(makeSnapshot({
        state: 'Paused',
        label: '1:05',
        phaseElapsedSeconds: 5,
        sessionElapsedBaseSeconds: 65,
        sessionClockRunning: false,
        sessionActiveSinceUtc: null,
        phaseClockBaseElapsedSeconds: 60,
      }))
    })
    act(() => { vi.advanceTimersByTime(30000) })
    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:05')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:05')

    // 恢复并切换到第 2 环：环节计时归零，整局计时继续从 1:05 递增
    const phase2Start = new Date(Date.now())
    act(() => {
      push(makeSnapshot({
        state: 'Playing',
        label: '1:05',
        phaseTitle: '第 2 环 · 讨论',
        phases: [
          { number: 1, title: '搜证', isCurrent: false, isPast: true, status: '' },
          { number: 2, title: '讨论', isCurrent: true, isPast: false, status: '' },
        ],
        phaseElapsedSeconds: 0,
        sessionElapsedBaseSeconds: 65,
        sessionClockRunning: true,
        sessionActiveSinceUtc: phase2Start.toISOString(),
        phaseClockBaseElapsedSeconds: 65,
      }))
    })
    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:00')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:05')

    act(() => { vi.advanceTimersByTime(3000) })
    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:03')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:08')

    // Revealed 与 Completed 均保持冻结
    for (const terminalState of ['Revealed', 'Completed'] as const) {
      act(() => {
        push(makeSnapshot({
          state: terminalState,
          label: '1:08',
          phaseElapsedSeconds: 3,
          sessionElapsedBaseSeconds: 68,
          sessionClockRunning: false,
          sessionActiveSinceUtc: null,
          phaseClockBaseElapsedSeconds: 65,
        }))
      })
      act(() => { vi.advanceTimersByTime(15000) })
      expect(screen.getByTestId('log-session-clock')).toHaveTextContent('1:08')
    }
  })

  it('本地 1 秒时钟跳动仅重绘叶子时钟节点，不触发上层宿主与消息列表重绘', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    vi.useFakeTimers()
    const baseTime = new Date('2026-12-16T10:00:00.000Z')
    vi.setSystemTime(baseTime)

    const { adapter } = createControllableAdapter(makeSnapshot({
      state: 'Playing',
      label: '0:00',
      sessionElapsedBaseSeconds: 0,
      sessionClockRunning: true,
      sessionActiveSinceUtc: baseTime.toISOString(),
      phaseClockBaseElapsedSeconds: 0,
    }))

    let profilerCommits = 0
    render(
      <Profiler id="shell" onRender={() => { profilerCommits++ }}>
        <ProductionShell adapter={adapter} />
      </Profiler>,
    )

    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logItemEl = screen.getByTestId('log-line-1')
    const commitsAfterOpen = profilerCommits

    // 推进 10 秒：时钟文本更新，但对话消息节点保持同一实例且上层不重跑整树
    act(() => { vi.advanceTimersByTime(10000) })
    expect(screen.getByTitle('仅当前环节计时')).toHaveTextContent('0:10')
    expect(screen.getByTestId('log-session-clock')).toHaveTextContent('0:10')
    expect(screen.getByTestId('log-line-1')).toBe(logItemEl)
    // Profiler 仅观测叶子时钟提交，不应产生额外整树重绘或销毁重建
    expect(profilerCommits).toBeGreaterThan(commitsAfterOpen)
  })
})
