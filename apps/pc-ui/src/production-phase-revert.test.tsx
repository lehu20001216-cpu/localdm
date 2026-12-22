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

describe('退回上一环按住确认', () => {
  it('松手时取消，按满 0.9 秒才发送退回命令', async () => {
    vi.useFakeTimers()
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '进行中',
        title: '合成剧本', phaseTitle: '第一轮搜证', guidance: '', status: '', statusIsSuccess: true,
        phases: [
          { number: 1, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
          { number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        ],
        conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [
          { command: 'session.revert', label: '退回上一环', enabled: true },
          { command: 'session.advance', label: '进入公开讨论', enabled: true },
        ],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
        pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: null,
    }
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: PcActionRequest) => {
        sent.push(request)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    fireEvent.click(screen.getByTestId('flow-revert-btn'))
    const hold = screen.getByRole('button', { name: '按住退回' })

    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(899))
    expect(sent.some(request => request.command === 'session.revert')).toBe(false)
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(250))
    expect(sent.some(request => request.command === 'session.revert')).toBe(false)

    fireEvent.pointerDown(hold, { button: 0, pointerId: 2 })
    await act(async () => {
      vi.advanceTimersByTime(900)
      await Promise.resolve()
    })
    expect(sent.some(request => request.command === 'session.revert')).toBe(true)
  })

  it('全部环节目录提供肉眼可见的「退回上一环」按钮，点击即可打开防误触确认弹窗', () => {
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '1:00',
        title: '合成剧本', phaseTitle: '第一轮搜证', guidance: '', status: '', statusIsSuccess: true,
        phases: [
          { number: 1, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        ],
        conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [
          { command: 'session.revert', label: '退回上一环', enabled: true },
          { command: 'session.advance', label: '进入公开讨论', enabled: true },
        ],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
        pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: null,
    }
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const revertBtn = screen.getByTestId('flow-revert-btn')
    expect(revertBtn).toBeEnabled()
    expect(revertBtn).toHaveAccessibleName(/退回上一环/)
    fireEvent.click(revertBtn)
    expect(screen.getByTestId('revert-title')).toHaveTextContent('退回上一环')
    expect(screen.getByRole('button', { name: '按住退回' })).toBeTruthy()
  })
})
