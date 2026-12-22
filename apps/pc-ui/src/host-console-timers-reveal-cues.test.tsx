import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AudioProgressPill } from './AudioProgressPill'
import { ProductionShell } from './ProductionShell'
import {
  isEmptyCommand,
  isSerializedSettingsOrZoomCommand,
  isShellSnapshot,
  type PcShellSnapshot,
} from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSnapshot(overrides?: {
  host?: Partial<PcShellSnapshot['host']>
  session?: Partial<PcShellSnapshot['session']>
  setup?: Partial<PcShellSnapshot['setup']>
  tablet?: PcShellSnapshot['tablet']
}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-1',
      revision: 2,
      state: 'Playing',
      label: '01:20',
      title: '测试剧本',
      phaseTitle: '第一轮搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' }],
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
        { id: 'm1', author: '主持', text: '欢迎来到第一轮搜证。', speechState: 'Ready', speechNote: '', canReplay: true },
      ],
      actions: [],
      ...overrides?.host,
    },
    setup: {
      modelId: 'm1',
      voiceId: 'v1',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [],
      voices: [],
      speechSpeed: 1,
      ...overrides?.setup,
    },
    wizard: null,
    tablet: overrides?.tablet ?? null,
  }
}

function makeAdapter(snapshot: PcShellSnapshot, commands: Array<{ command: string; payload?: unknown }>) {
  return {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: async (request: { command: string; payload?: unknown }) => {
      commands.push({ command: request.command, payload: request.payload })
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
}

describe('PC Shell IPC 合约扩展（倒计时 / 演出游标 / 席位提交 / 语速）', () => {
  it('校验新增空命令、序列化语速命令与严格快照字段', () => {
    expect(isEmptyCommand('host.resume-script')).toBe(true)
    expect(isEmptyCommand('host.skip-one-script')).toBe(true)
    expect(isEmptyCommand('host.pause-script')).toBe(true)
    expect(isEmptyCommand('host.countdown-pause')).toBe(true)
    expect(isEmptyCommand('host.countdown-resume')).toBe(true)
    expect(isEmptyCommand('host.countdown-cancel')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('host.set-speech-speed')).toBe(true)

    const valid = makeSnapshot({
      host: {
        countdown: {
          status: 'Running',
          totalSeconds: 600,
          remainingSeconds: 590,
          targetUtc: '2026-06-01T12:10:00.000Z',
          version: 3,
        },
        cuePlaybackCursor: {
          phaseId: 'p1',
          currentIndex: 1,
          playheadStatus: 'Paused',
          committedSpeechIndices: [0],
          lastError: null,
        },
        canResumeScript: true,
        canSkipOneScriptStep: true,
        canPauseScript: false,
      },
      session: {
        submissionProgress: [
          {
            submissionId: 'sub-1',
            title: '秘密投票',
            submittedCount: 1,
            requiredCount: 2,
            allCollected: false,
            revealed: false,
            unlockMaterialIds: [],
            seatStatuses: [
              { roleIndex: 0, roleId: 'role-1', submitted: true },
              { roleIndex: 1, roleId: 'role-2', submitted: false },
            ],
          },
        ],
      },
      setup: { speechSpeed: 1.25 },
    })
    expect(isShellSnapshot(valid)).toBe(true)

    const invalidSpeed = makeSnapshot({ setup: { speechSpeed: 2.5 } })
    expect(isShellSnapshot(invalidSpeed)).toBe(false)
  })
})

describe('主持台倒计时手动控制、部分揭晓、演出播控条与实时语速', () => {
  it('支持快捷预设启动倒计时，并在运行/暂停态下发送暂停、继续、延时与取消命令', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    let currentSnapshot = makeSnapshot()
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => currentSnapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => currentSnapshot,
      dispose: () => {},
      command: async (request: { command: string; payload?: unknown }) => {
        commands.push({ command: request.command, payload: request.payload })
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '倒计时' }))
    fireEvent.click(screen.getByRole('button', { name: '计时 10 分钟' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'host.countdown-start', payload: { minutes: 10 } })
    })

    currentSnapshot = makeSnapshot({
      host: {
        countdown: {
          status: 'Running',
          totalSeconds: 600,
          remainingSeconds: 360,
          targetUtc: new Date(Date.now() + 360_000).toISOString(),
          version: 1,
        },
      },
    })
    act(() => { listeners.forEach(listener => listener()) })
    await waitFor(() => expect(screen.getAllByRole('button', { name: '停一下' })[0]).toBeVisible())

    fireEvent.click(screen.getAllByRole('button', { name: '停一下' })[0])
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-pause', payload: {} }))
    fireEvent.click(screen.getAllByRole('button', { name: '加 5 分钟' })[0])
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-extend', payload: { minutes: 5 } }))
    fireEvent.click(screen.getAllByRole('button', { name: '减 5 分钟' })[0])
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-reduce', payload: { minutes: 5 } }))
    fireEvent.click(screen.getAllByRole('button', { name: '不计时了' })[0])
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-cancel', payload: {} }))
  })

  it('私密提交逐席展示已交/待交状态，未收齐时需二次确认才发送 allowPartial: true', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    const snapshot = makeSnapshot({
      session: {
        submissionProgress: [
          {
            submissionId: 'vote-1',
            title: '第一轮指认',
            submittedCount: 1,
            requiredCount: 2,
            allCollected: false,
            revealed: false,
            unlockMaterialIds: [],
            seatStatuses: [
              { roleIndex: 0, roleId: 'r1', submitted: true },
              { roleIndex: 1, roleId: 'r2', submitted: false },
            ],
          },
        ],
      },
      tablet: {
        running: true,
        summary: '2 / 2',
        status: '已开',
        error: null,
        localUrl: 'http://127.0.0.1:5189/',
        joinedRoles: ['林深', '沈晚'],
        seats: [
          { roleId: 'r1', name: '林深', image: null, joined: true, holding: false, device: 'iPad 1', admin: false, online: true },
          { roleId: 'r2', name: '沈晚', image: null, joined: true, holding: false, device: 'iPad 2', admin: false, online: true },
        ],
      },
    })
    render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    // 打开私密提交场景
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密提交' }))

    const scene = screen.getByRole('region', { name: '收私密答案' })
    expect(scene).toHaveTextContent('林深')
    expect(scene).toHaveTextContent('写好了')
    expect(scene).toHaveTextContent('沈晚')
    expect(scene).toHaveTextContent('还在写')

    vi.useFakeTimers()
    const partialBtn = screen.getByRole('button', { name: /等不及，先揭/ })
    // 短按不触发部分揭晓
    fireEvent.pointerDown(partialBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(300) })
    fireEvent.pointerUp(partialBtn, { pointerId: 1 })
    expect(commands).toHaveLength(0)

    // 长按 900ms 才发送 allowPartial: true
    fireEvent.pointerDown(partialBtn, { button: 0, pointerId: 2 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(partialBtn, { pointerId: 2 })
    vi.useRealTimers()

    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'session.reveal-submission',
        payload: { submissionId: 'vote-1', allowPartial: true },
      })
    })
  })

  it('演出播控条在暂停/故障态下展示并发送继续、单步跳过与重播命令，且忙碌时仍允许实时调节语速', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    const snapshot = makeSnapshot({
      host: {
        isBusy: true,
        scriptedPerformanceActive: false,
        canResumeScript: true,
        canSkipOneScriptStep: true,
        canPauseScript: true,
        canReplayScript: true,
        actions: [
          { command: 'host.resume-script', label: '继续演出', enabled: true },
          { command: 'host.skip-one-script', label: '跳过当前步', enabled: true },
          { command: 'host.pause-script', label: '暂停演出', enabled: true },
        ],
        cuePlaybackCursor: {
          phaseId: 'p1',
          currentIndex: 2,
          playheadStatus: 'Faulted',
          committedSpeechIndices: [0, 1],
          lastError: '云端合成超时',
        },
      },
      setup: { speechSpeed: 1 },
    })
    render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    expect(screen.getByTestId('cue-control-bar')).toBeVisible()
    expect(screen.getByTestId('cue-error')).toHaveTextContent('云端合成超时')
    fireEvent.click(screen.getByTestId('cue-resume'))
    fireEvent.click(screen.getByTestId('cue-skip-one'))
    fireEvent.click(screen.getByRole('button', { name: /朗读语速/ }))

    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'host.resume-script', payload: {} })
      expect(commands).toContainEqual({ command: 'host.skip-one-script', payload: {} })
      expect(commands).toContainEqual({ command: 'host.set-speech-speed', payload: { speed: 1.25 } })
    })

    // 演出播控命令已在 CueControlBar 展示，不应重复出现在「更多主持操作」菜单中
    const moreBtn = screen.queryByRole('button', { name: '更多主持操作' })
    if (moreBtn) {
      fireEvent.click(moreBtn)
      const menu = screen.getByRole('dialog', { name: '更多主持操作' })
      expect(menu).not.toHaveTextContent('继续演出')
      expect(menu).not.toHaveTextContent('跳过当前步')
      expect(menu).not.toHaveTextContent('暂停演出')
    }
  })
})

describe('AudioProgressPill 倍速切换与过期内联重试', () => {
  it('胶囊模式与条形模式均支持倍速循环并作用于 Audio.playbackRate，失败后显示重试按钮', async () => {
    const created: Array<{
      defaultPlaybackRate: number
      playbackRate: number
      paused: boolean
      currentTime: number
      duration: number
      preload: string
      listeners: Record<string, Array<() => void>>
      load: ReturnType<typeof vi.fn>
      play: ReturnType<typeof vi.fn>
      pause: ReturnType<typeof vi.fn>
      addEventListener: (ev: string, fn: () => void) => void
      removeEventListener: (ev: string, fn: () => void) => void
    }> = []

    vi.stubGlobal('Audio', class FakeAudio {
      defaultPlaybackRate = 1
      playbackRate = 1
      paused = true
      currentTime = 0
      duration = 12
      preload = ''
      listeners: Record<string, Array<() => void>> = {}
      load = vi.fn(() => {
        this.playbackRate = this.defaultPlaybackRate
      })
      play = vi.fn(() => {
        this.paused = false
        for (const fn of this.listeners.play ?? []) fn()
        return Promise.resolve()
      })
      pause = vi.fn(() => {
        this.paused = true
        for (const fn of this.listeners.pause ?? []) fn()
      })
      constructor() {
        created.push(this)
      }
      addEventListener(ev: string, fn: () => void) {
        ;(this.listeners[ev] ??= []).push(fn)
      }
      removeEventListener(ev: string, fn: () => void) {
        this.listeners[ev] = (this.listeners[ev] ?? []).filter(item => item !== fn)
      }
    })

    render(
      <AudioProgressPill
        title="玩家原声"
        url="/recording/rec-1"
        durationSeconds={12}
        presentation="capsule"
        testId="cap-pill"
        ariaLabel="玩家原声"
      />,
    )

    const rateBtn = screen.getByTestId('cap-pill-rate')
    expect(rateBtn).toHaveTextContent('1.0x')
    expect(created[0]?.defaultPlaybackRate).toBe(1)
    fireEvent.click(rateBtn)
    expect(rateBtn).toHaveTextContent('1.25x')
    expect(created[0]?.defaultPlaybackRate).toBe(1.25)
    expect(created[0]?.playbackRate).toBe(1.25)

    // 触发 error 进入过期态，应出现内联重试按钮
    for (const fn of created[0]?.listeners.error ?? []) fn()
    const retryBtn = await screen.findByTestId('cap-pill-retry')
    expect(retryBtn).toBeVisible()
    fireEvent.click(retryBtn)
    expect(created[0]?.load).toHaveBeenCalledTimes(1)
    expect(created[0]?.play).toHaveBeenCalledTimes(1)
    expect(created[0]?.defaultPlaybackRate).toBe(1.25)
    expect(created[0]?.playbackRate).toBe(1.25)
  })
})
