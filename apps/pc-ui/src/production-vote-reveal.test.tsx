import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
})

describe('匿名投票揭晓', () => {
  it('从主持人汇总生成匿名票背，逐张翻面同步计票并只保留多数结果', async () => {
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
    fireEvent.change(screen.getByLabelText('投票汇总'), { target: { value: '合成角色 1=1, 合成角色 2=3, 合成角色 5=1' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '提交票数' }))
      await Promise.resolve()
      await Promise.resolve()
    })
    const board = document.querySelector('[data-testid="vote-reveal"]')
    expect(board).not.toBeNull()
    const voteBoard = board as HTMLElement
    expect(commands).toContain('session.vote')
    expect(voteBoard.querySelectorAll('.fy-vote-ballot')).toHaveLength(5)
    expect(voteBoard.querySelectorAll('.fy-vote-ballot.in')).toHaveLength(0)

    await act(async () => { vi.advanceTimersByTime(500) })
    expect(voteBoard.querySelectorAll('.fy-vote-ballot.in')).toHaveLength(1)
    await act(async () => { vi.advanceTimersByTime(500 + 4 * 600 + 620 - 500) })
    expect(screen.getByRole('button', { name: '揭晓票型' }).hasAttribute('disabled')).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '揭晓票型' }))
    await act(async () => { vi.advanceTimersByTime(4 * 700 + 700 + 900) })
    expect(voteBoard.querySelectorAll('.fy-vote-ballot.flip')).toHaveLength(5)
    expect(screen.getByText('多数指认')).toBeTruthy()
    expect(voteBoard.querySelectorAll('.fy-vote-tally-row.top')).toHaveLength(1)
    expect(voteBoard.querySelectorAll('.fy-vote-tally-row:not(.top)')).toHaveLength(2)
  })

  it('UI-12：四人满员投票面板按真实 4 席渲染且无写死第 5 席空位', async () => {
    vi.useFakeTimers()
    let snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '3:10',
        title: '示例剧目一', phaseTitle: '投票与指认', guidance: '', status: '', statusIsSuccess: true,
        phases: [{ number: 1, title: '投票', isCurrent: true, isPast: false, status: '进行中' }],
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
      tablet: {
        running: true, summary: '4 / 4', status: '', error: null, localUrl: '',
        joinedRoles: ['一号位', '二号位', '三号位', '四号位'],
        roles: ['一号位', '二号位', '三号位', '四号位'].map(label => ({ label, admin: false, cards: [] })),
      },
    }
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        if (request.command === 'session.vote') {
          snapshot = { ...snapshot, session: { ...snapshot.session, revision: 2, status: '票数汇总已生效。' } }
          listeners.forEach(listener => listener())
        }
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.change(screen.getByLabelText('投票汇总'), { target: { value: '一号位=2, 二号位=2' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '提交票数' }))
      await Promise.resolve()
      await Promise.resolve()
    })

    const seats = document.querySelectorAll('.fy-vote-control .fy-vote-seat')
    expect(seats).toHaveLength(4)
    expect(document.querySelectorAll('.fy-vote-control .fy-vote-seat.is-empty')).toHaveLength(0)
  })
})
