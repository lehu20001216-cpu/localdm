import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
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
  it('节点未达标时显示阻断说明，取消确认不发送命令，确认后发送 overrideCheckpointGate=true 且不泄露暗表项', async () => {
    const commands: PcActionRequest[] = []
    const snapshot = makePhaseSnapshot({ checkpointGateBlocked: true, advanceEnabled: false })

    render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    // 明确显示门禁阻断原因，且不暴露隐藏的 checkpointItems
    expect(screen.getByTestId('checkpoint-gate-blocked-note')).toBeVisible()
    expect(screen.queryByText('隐藏节点 A')).toBeNull()

    const dial = screen.getByTestId('flow-cta') as HTMLButtonElement
    expect(dial.disabled).toBe(false)
    expect(dial).toHaveAttribute('data-checkpoint-blocked', 'true')

    // 点击推进按钮打开确认弹窗，此时尚未发送任何命令
    fireEvent.click(dial)
    expect(screen.getByTestId('checkpoint-override-dialog')).toBeVisible()
    expect(commands).toHaveLength(0)

    // 取消确认：关闭弹窗、不发送命令
    fireEvent.click(screen.getByTestId('checkpoint-override-cancel'))
    await waitFor(() => expect(screen.queryByTestId('checkpoint-override-dialog')).toBeNull())
    expect(commands).toHaveLength(0)

    // 再次打开并确认强行推进：发送 overrideCheckpointGate: true
    fireEvent.click(dial)
    expect(screen.getByTestId('checkpoint-override-dialog')).toBeVisible()
    fireEvent.click(screen.getByTestId('checkpoint-override-confirm'))
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'session.advance',
        payload: { overrideCheckpointGate: true },
      })
    })
  })

  it('节点未阻断时保持单击直接推进且不弹出确认框', async () => {
    const commands: PcActionRequest[] = []
    const snapshot = makePhaseSnapshot({ checkpointGateBlocked: false, advanceEnabled: true })

    render(<ProductionShell adapter={makeAdapter(snapshot, commands)} />)

    expect(screen.queryByTestId('checkpoint-gate-blocked-note')).toBeNull()
    const dial = screen.getByTestId('flow-cta') as HTMLButtonElement
    expect(dial.disabled).toBe(false)
    expect(dial).not.toHaveAttribute('data-checkpoint-blocked')

    fireEvent.click(dial)
    expect(screen.queryByTestId('checkpoint-override-dialog')).toBeNull()
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'session.advance',
        payload: {},
      })
    })
  })
})
