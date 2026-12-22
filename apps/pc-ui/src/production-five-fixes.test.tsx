import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcAction, PcActionRequest, PcShellSnapshot, PcSubmissionProgress } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function openSecretAction(label: string) {
  vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  const hold = screen.getByRole('button', { name: '按住打开' })
  fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(950) })
  fireEvent.pointerUp(hold, { pointerId: 1 })
  vi.useRealTimers()
  fireEvent.click(screen.getByRole('button', { name: label }))
}

function createSnapshot(options: {
  state?: string
  actions?: PcAction[]
  submissionProgress?: PcSubmissionProgress[]
}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-1',
      revision: 1,
      state: options.state ?? 'Playing',
      label: options.state === 'Completed' ? '已完结' : '进行中',
      title: '年轮',
      phaseTitle: '结局复盘',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '结局复盘', isCurrent: true, isPast: false, status: '' }],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: options.actions ?? [],
      ...(options.submissionProgress ? { submissionProgress: options.submissionProgress } : {}),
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
      messages: [],
      actions: [],
    },
    setup: {
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderHost(snapshot: PcShellSnapshot) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

describe('本幕音频按钮与文字作答揭晓', () => {
  it('完结状态下仍显示播放本幕音频按钮并支持播放/停止切换', () => {
    const { sent } = renderHost(createSnapshot({
      state: 'Completed',
      actions: [{ command: 'host.toggle-phase-audio', label: '播放本幕音频', enabled: true }],
    }))

    openSecretAction('主持指引')
    const playBtn = screen.getByRole('button', { name: '播放本幕音频' })
    expect(playBtn).toHaveTextContent('播放本幕音频')
    expect(playBtn).toBeEnabled()
    fireEvent.click(playBtn)
    expect(sent).toContainEqual({ command: 'host.toggle-phase-audio', payload: {} })

    cleanup()
    renderHost(createSnapshot({
      state: 'Completed',
      actions: [{ command: 'host.toggle-phase-audio', label: '停止本幕音频', enabled: true }],
    }))
    openSecretAction('主持指引')
    expect(screen.getByRole('button', { name: '停止本幕音频' })).toHaveTextContent('停止本幕音频')
  })

  it('没有本幕音频时不显示播放本幕音频按钮', () => {
    renderHost(createSnapshot({ state: 'Completed', actions: [] }))
    openSecretAction('主持指引')
    expect(screen.queryByRole('button', { name: /本幕音频/ })).toBeNull()
  })

  it('文字作答揭晓前不显示答案，揭晓后按角色逐条显示', () => {
    renderHost(createSnapshot({
      submissionProgress: [{
        submissionId: 'sub-text',
        title: '你的怀疑',
        submittedCount: 2,
        requiredCount: 2,
        allCollected: true,
        revealed: false,
        unlockMaterialIds: [],
        textAnswers: [
          { roleIndex: 0, answer: '我怀疑书房里的钟表被人为调慢了十分钟。' },
        ],
      }],
    }))
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密提交' }))
    expect(screen.queryByText('我怀疑书房里的钟表被人为调慢了十分钟。')).toBeNull()

    cleanup()
    renderHost(createSnapshot({
      submissionProgress: [{
        submissionId: 'sub-text',
        title: '你的怀疑',
        submittedCount: 2,
        requiredCount: 2,
        allCollected: true,
        revealed: true,
        unlockMaterialIds: [],
        textAnswers: [
          { roleIndex: 0, answer: '我怀疑书房里的钟表被人为调慢了十分钟。' },
          { roleIndex: 1, answer: '门锁从内侧反锁，说明当时还有第三人在场。' },
        ],
      }],
    }))
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密提交' }))
    const scene = screen.getByRole('region', { name: '收私密答案' })
    expect(scene.textContent).toContain('壹')
    expect(scene.textContent).toContain('我怀疑书房里的钟表被人为调慢了十分钟。')
    expect(scene.textContent).toContain('贰')
    expect(scene.textContent).toContain('门锁从内侧反锁，说明当时还有第三人在场。')
  })
})
