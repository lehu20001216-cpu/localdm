import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

  it('Running 时按秒递减倒计时，Paused/Expired 冻结', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    vi.useFakeTimers()
    const baseTime = new Date('2026-12-16T10:00:00.000Z')
    vi.setSystemTime(baseTime)

    const initial = makeSnapshot({ state: 'Playing' })
    initial.host = {
      ...initial.host,
      countdown: {
        status: 'Running',
        totalSeconds: 300,
        remainingSeconds: 300,
        targetUtc: new Date(baseTime.getTime() + 300_000).toISOString(),
        version: 1,
      },
    }
    const { adapter, push } = createControllableAdapter(initial)

    render(<ProductionShell adapter={adapter} />)

    expect(screen.getByRole('timer')).toHaveTextContent('5:00')

    // Running 期间每过 1 秒本地递减
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByRole('timer')).toHaveTextContent('4:55')

    // 暂停：立即冻结在 4:55，后续推进 30 秒不变
    const paused = makeSnapshot({ state: 'Playing' })
    paused.host = {
      ...paused.host,
      countdown: {
        status: 'Paused',
        totalSeconds: 300,
        remainingSeconds: 295,
        targetUtc: null,
        version: 2,
      },
    }
    act(() => { push(paused) })
    act(() => { vi.advanceTimersByTime(30000) })
    expect(screen.getByRole('timer')).toHaveTextContent('4:55')

    // 到期：显示时间到并保持冻结
    const expired = makeSnapshot({ state: 'Playing' })
    expired.host = {
      ...expired.host,
      countdown: {
        status: 'Expired',
        totalSeconds: 300,
        remainingSeconds: 0,
        targetUtc: null,
        version: 3,
      },
    }
    act(() => { push(expired) })
    act(() => { vi.advanceTimersByTime(15000) })
    expect(screen.getByRole('timer')).toHaveTextContent('时间到')
  })

  it('倒计时跳动时本局记录中的消息节点保持挂载不销毁重建', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    vi.useFakeTimers()
    const baseTime = new Date('2026-12-16T10:00:00.000Z')
    vi.setSystemTime(baseTime)

    const initial = makeSnapshot({ state: 'Playing' })
    initial.host = {
      ...initial.host,
      countdown: {
        status: 'Running',
        totalSeconds: 300,
        remainingSeconds: 300,
        targetUtc: new Date(baseTime.getTime() + 300_000).toISOString(),
        version: 1,
      },
    }
    const { adapter } = createControllableAdapter(initial)

    let profilerCommits = 0
    render(
      <Profiler id="shell" onRender={() => { profilerCommits++ }}>
        <ProductionShell adapter={adapter} />
      </Profiler>,
    )

    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logRegion = screen.getByRole('log', { name: '说过的话' })
    const logItemEl = within(logRegion).getByText('欢迎来到本局。')
    const commitsAfterOpen = profilerCommits

    // 推进 10 秒：倒计时更新，对话消息节点保持同一实例
    act(() => { vi.advanceTimersByTime(10000) })
    expect(screen.getByRole('timer')).toHaveTextContent('4:50')
    expect(within(logRegion).getByText('欢迎来到本局。')).toBe(logItemEl)
    expect(profilerCommits).toBeGreaterThan(commitsAfterOpen)
  })
})
