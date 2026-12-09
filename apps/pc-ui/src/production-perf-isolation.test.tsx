import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import * as phaseGroups from './phase-groups'
import type { PcActionRequest, PcHostMessage, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function buildLongGameSnapshot(): PcShellSnapshot {
  const phases = Array.from({ length: 28 }, (_, i) => ({
    number: i + 1,
    title: `第${i + 1}环`,
    isCurrent: i === 5,
    isPast: i < 5,
    status: '',
  }))
  const messages: PcHostMessage[] = Array.from({ length: 200 }, (_, i) => ({
    id: `m-${i + 1}`,
    author: i % 2 === 0 ? '主持' : '玩家',
    text: `第 ${i + 1} 条长局记录文本`,
    speechState: 'Idle',
    speechNote: '',
    canReplay: false,
  }))
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-pc-perf',
      revision: 1,
      state: 'Playing',
      label: '进行中',
      title: '大剧本性能测试',
      phaseTitle: '第6环',
      guidance: '请按顺序讨论',
      status: '',
      statusIsSuccess: true,
      phases,
      conditions: [],
      pendingMaterials: ['线索A'],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入下一环', enabled: true },
        { command: 'session.release', label: '发放材料', enabled: true },
      ],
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
      messages,
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'voice-1',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [{ id: 'voice-1', label: '默认音色' }],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '3 / 6',
      status: '运行中',
      error: null,
      localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['甲', '乙', '丙'],
      floorQueue: [],
    },
  }
}

describe('PC 端 ProductionShell 热点子树隔离与流畅度回归测试', () => {
  it('主持输入框连续打字 10 次期间，28 环时间轴、200 条记录、字幕区与座位抽屉重渲染次数等于 0', () => {
    const groupPhasesSpy = vi.spyOn(phaseGroups, 'groupPhases')
    const snapshot = buildLongGameSnapshot()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (req: PcActionRequest) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    fireEvent.click(screen.getByRole('button', { name: /场控/ }))
    const logPane = screen.getByTestId('log-pane')
    const flowRail = screen.getByTestId('flow-rail')
    const subtitleEl = screen.getByTestId('current-subtitle')
    const ctrlPane = screen.getByTestId('ctrl-drawer')

    const callsBeforeTyping = groupPhasesSpy.mock.calls.length
    const mutationsOutsideComposer: string[] = []
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        const target = r.target instanceof Element ? r.target : r.target.parentElement
        if (target && !target.closest('.composer')) {
          mutationsOutsideComposer.push(target.className || target.tagName)
        }
      }
    })
    observer.observe(logPane, { childList: true, subtree: true, characterData: true, attributes: true })
    observer.observe(flowRail, { childList: true, subtree: true, characterData: true, attributes: true })
    observer.observe(subtitleEl, { childList: true, subtree: true, characterData: true, attributes: true })
    observer.observe(ctrlPane, { childList: true, subtree: true, characterData: true, attributes: true })

    const textarea = screen.getByLabelText('主持输入') as HTMLTextAreaElement
    for (let i = 1; i <= 10; i++) {
      fireEvent.change(textarea, { target: { value: '主持连续打字隔离测试'.slice(0, i) } })
    }

    expect(textarea.value).toBe('主持连续打字隔离测试')
    expect(groupPhasesSpy.mock.calls.length - callsBeforeTyping).toBe(0)
    expect(screen.getByTestId('log-pane')).toBe(logPane)
    expect(screen.getByTestId('flow-rail')).toBe(flowRail)
    expect(screen.getByTestId('current-subtitle')).toBe(subtitleEl)
    expect(screen.getByTestId('ctrl-drawer')).toBe(ctrlPane)
    expect(mutationsOutsideComposer).toEqual([])
    observer.disconnect()
  })
})
