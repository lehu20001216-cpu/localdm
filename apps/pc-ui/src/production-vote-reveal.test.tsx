import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
})

describe('线下投票', () => {
  it('即使旧快照含计票命令，主持台也不显示收票界面', async () => {
    vi.useFakeTimers()
    let snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '3:10',
        title: '示例剧目一', phaseTitle: '投票与指认', guidance: '', status: '', statusIsSuccess: true,
        phases: ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘'].map((title, index) => ({
          number: index + 1, title, isCurrent: index === 5, isPast: index < 5, status: index < 5 ? '已完成' : '进行中',
        })),
        conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [{ command: 'session.vote', label: '提交票数', enabled: true }],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '',
        pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: null,
    }
    const listeners = new Set<() => void>()
    const commands: string[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        if (request.command === 'session.vote') {
          snapshot = { ...snapshot, session: { ...snapshot.session, revision: 2, status: '票数汇总已生效。' } }
          listeners.forEach(listener => listener())
        }
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByLabelText('投票汇总')).toBeNull()
    expect(screen.queryByText('提交票数')).toBeNull()
    expect(document.querySelector('.fy-vote-board, .fy-vote-control')).toBeNull()
    expect(commands).not.toContain('session.vote')
  })
})
