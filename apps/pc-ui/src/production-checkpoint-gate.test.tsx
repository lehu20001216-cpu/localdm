import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function makePhaseSnapshot(options: {
  checkpointGateBlocked?: boolean
  advanceEnabled?: boolean
}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-gate-1',
      revision: 2,
      state: 'Playing',
      label: '进行中',
      title: '测试剧本',
      phaseTitle: '第二幕 · 深入搜证',
      guidance: '请引导玩家整理线索',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '第一幕 · 开场', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '第二幕 · 深入搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 3, title: '第三幕 · 集中讨论', isCurrent: false, isPast: false, status: '待开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [
        {
          command: 'session.advance',
          label: '进入下一环',
          enabled: options.advanceEnabled ?? !options.checkpointGateBlocked,
        },
      ],
      ...(options.checkpointGateBlocked !== undefined
        ? { checkpointGateBlocked: options.checkpointGateBlocked }
        : {}),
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
        { id: 'm1', author: '主持', text: '请大家继续讨论。', speechState: 'Ready', speechNote: '', canReplay: true },
      ],
      actions: [],
      checkpointItems: [
        { index: 0, label: '隐藏节点 A', solved: false },
      ],
    },
    setup: {
      modelId: 'test-model',
      voiceId: '',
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
}

function makeAdapter(snapshot: PcShellSnapshot, commands: PcActionRequest[]): WebView2Adapter {
  return {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
}

describe('推理节点门禁阻断与确认强行推进', () => {
  it('节点未达标时显示阻断说明，提前松手不发送命令，按满 900ms 发送 overrideCheckpointGate=true 且不泄露暗表项', async () => {
    vi.useFakeTimers()
    const commands: PcActionRequest[] = []
    const snapshot = makePhaseSnapshot({ checkpointGateBlocked: true, advanceEnabled: false })

    const { container } = render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    // 明确显示门禁阻断原因，且不暴露隐藏的 checkpointItems
    const gateNote = container.querySelector('#v3-gate')
    expect(gateNote).not.toBeNull()
    expect(gateNote!.textContent).toContain('推理节点未达标')
    expect(screen.queryByText('隐藏节点 A')).toBeNull()

    const holdBtn = screen.getByRole('button', { name: /还没到时候，按住硬进/ }) as HTMLButtonElement
    expect(holdBtn.disabled).toBe(false)
    expect(holdBtn.getAttribute('aria-describedby')).toBe('v3-gate')

    // 单击或未按满松手不发送命令
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(500))
    fireEvent.pointerUp(holdBtn, { button: 0, pointerId: 1 })
    expect(commands).toHaveLength(0)

    // 按满 900ms 强行推进：发送 overrideCheckpointGate: true
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 2 })
    await act(async () => {
      vi.advanceTimersByTime(900)
      await Promise.resolve()
    })
    expect(commands).toContainEqual({
      command: 'session.advance',
      payload: { overrideCheckpointGate: true },
    })
  })

  it('节点未阻断时按住直接推进且不显示阻断原因', async () => {
    vi.useFakeTimers()
    const commands: PcActionRequest[] = []
    const snapshot = makePhaseSnapshot({ checkpointGateBlocked: false, advanceEnabled: true })

    const { container } = render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    expect(container.querySelector('#v3-gate')).toBeNull()
    const holdBtn = screen.getByRole('button', { name: /按住进入/ }) as HTMLButtonElement
    expect(holdBtn.disabled).toBe(false)

    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
    await act(async () => {
      vi.advanceTimersByTime(900)
      await Promise.resolve()
    })
    expect(commands).toContainEqual({
      command: 'session.advance',
      payload: {},
    })
  })
})
