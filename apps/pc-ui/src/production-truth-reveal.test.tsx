import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('真相揭秘复盘时序', () => {
  it('由真实揭晓状态触发熄灯、逐行正文与七个复盘节点', async () => {
    vi.useFakeTimers()
    const phases = ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘'].map((title, index) => ({
      number: index + 2, title, isCurrent: index === 6, isPast: index < 6, status: index < 6 ? '已完成' : '进行中',
    }))
    let snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Revealed', label: '3:48',
        title: '示例剧目一', phaseTitle: '真相', guidance: '', status: '', statusIsSuccess: true,
        phases, conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: null, restartWarning: null,
        actions: [
          { command: 'session.reveal', label: '揭示真相', enabled: true },
          { command: 'session.complete', label: '结束本局', enabled: true },
        ],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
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
    const commands: string[] = []
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        if (request.command === 'session.reveal') {
          snapshot = { ...snapshot, session: { ...snapshot.session, revealedText: '第一行真相\n第二行真相', revision: snapshot.session.revision + 1 } }
          listeners.forEach(listener => listener())
        }
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    expect(screen.queryByTestId('truth-reveal')).toBeNull()
    expect(screen.queryByTestId('truth-line-1')).toBeNull()
    expect(screen.queryByRole('group', { name: '复盘环节' })).toBeNull()

    await act(async () => { await adapter.command({ command: 'session.reveal', payload: {} }) })

    const reveal = screen.getByTestId('truth-reveal')
    const recap = screen.getByTestId('truth-recap')
    const firstLine = screen.getByTestId('truth-line-1')
    const secondLine = screen.getByTestId('truth-line-2')
    expect(screen.getByTestId('phase-title').textContent).toBe('终章揭晓')
    expect(firstLine.getAttribute('data-page-number')).toBe('1')
    expect(secondLine.getAttribute('data-page-number')).toBe('2')
    expect(reveal.getAttribute('data-lit')).toBe('true')
    expect(firstLine.getAttribute('aria-hidden')).toBe('true')
    expect(recap.getAttribute('aria-hidden')).toBe('true')

    await act(async () => { vi.advanceTimersByTime(800) })
    expect(reveal.getAttribute('data-title-formed')).toBe('true')
    await act(async () => { vi.advanceTimersByTime(1700) })
    expect(reveal.getAttribute('data-beam-open')).toBe('true')
    await act(async () => { vi.advanceTimersByTime(700) })
    expect(firstLine.getAttribute('aria-hidden')).toBe('false')
    expect(firstLine.textContent).toContain('第一行真相')
    expect(secondLine.getAttribute('aria-hidden')).toBe('true')
    await act(async () => { vi.advanceTimersByTime(1100) })
    expect(secondLine.getAttribute('aria-hidden')).toBe('false')
    expect(secondLine.textContent).toContain('第二行真相')
    await act(async () => { vi.advanceTimersByTime(1300) })
    expect(recap.getAttribute('aria-hidden')).toBe('false')
    expect(within(recap).getAllByRole('button', { name: /回顾环节/ }).length).toBeGreaterThanOrEqual(1)
    expect(within(recap).getAllByRole('button', { name: /回顾环节/ }).filter(btn => btn.getAttribute('data-lit') === 'true')).toHaveLength(0)
    expect(screen.getByRole('button', { name: '结束本局' })).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(6200) })
    expect(within(recap).getAllByRole('button', { name: /回顾环节/ }).filter(btn => btn.getAttribute('data-lit') === 'true')).toHaveLength(1)
    fireEvent.click(within(recap).getAllByRole('button', { name: /回顾环节/ })[0])
    expect(screen.getByRole('region', { name: '全部环节目录' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: '全部环节目录' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '结束本局' }))
    expect(commands).toContain('session.complete')
  })

  it('PC 08 真相揭秘默认收起本局记录抽屉且可开关，继续按钮绑定真实逐段揭晓与复盘进度', async () => {
    vi.useFakeTimers()
    const phases = ['序章 · 醒来', '上篇 · 调查', '下篇 · 对质', '终幕 · 真相'].map((title, index) => ({
      number: index + 1, title, isCurrent: index === 3, isPast: index < 3, status: index < 3 ? '已完成' : '进行中',
    }))
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-truth', revision: 1, state: 'Revealed', label: '12:40',
        title: '示例剧目一', phaseTitle: '真相揭秘', guidance: '', status: '', statusIsSuccess: true,
        phases, conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: '第一段真相\n第二段真相\n第三段真相', restartWarning: null,
        actions: [{ command: 'session.complete', label: '复盘', enabled: true }],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '',
        pendingCorrection: null,
        messages: [{ id: 'm1', author: 'DM', text: '测试记录条目', speechState: 'Done', speechNote: '', canReplay: false }],
        actions: [],
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: null,
    }
    const commands: string[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    const { container } = render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    const truthScene = container.querySelector('[data-live-scene="truth"]')
    expect(truthScene).not.toBeNull()

    // 默认收起 .fy-log，不遮挡顶栏与竖排「终章揭晓」标题
    const logPane = screen.getByTestId('log-pane')
    const logBackdrop = screen.getByTestId('log-backdrop')
    expect(logPane.getAttribute('aria-hidden')).toBe('true')
    expect(logPane.classList.contains('is-open')).toBe(false)
    expect(logBackdrop.classList.contains('is-open')).toBe(false)

    // 点击「本局记录」按钮可正常展开与收起
    const logToggle = screen.getByRole('button', { name: '本局记录' })
    fireEvent.click(logToggle)
    expect(logPane.getAttribute('aria-hidden')).toBe('false')
    expect(logPane.classList.contains('is-open')).toBe(true)
    expect(logBackdrop.classList.contains('is-open')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '关闭本局记录' }))
    expect(logPane.getAttribute('aria-hidden')).toBe('true')
    expect(logPane.classList.contains('is-open')).toBe(false)

    // 点击圆形「继续」按钮按真实段落逐段揭晓，并在末段解锁复盘进度条与真实结束按钮
    const recap = screen.getByTestId('truth-recap')
    expect(recap.getAttribute('aria-hidden')).toBe('true')
    const continueBtn = screen.getByTestId('truth-continue')
    expect(continueBtn.classList.contains('cta')).toBe(true)
    expect(continueBtn.classList.contains('go1')).toBe(true)

    fireEvent.click(continueBtn)
    expect(screen.getByTestId('truth-line-1').getAttribute('aria-hidden')).toBe('false')
    expect(screen.getByTestId('truth-line-2').getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(screen.getByTestId('truth-continue'))
    expect(screen.getByTestId('truth-line-2').getAttribute('aria-hidden')).toBe('false')
    expect(screen.getByTestId('truth-line-3').getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(screen.getByTestId('truth-continue'))
    expect(screen.getByTestId('truth-line-3').getAttribute('aria-hidden')).toBe('false')
    expect(screen.queryByTestId('truth-continue')).toBeNull()
    expect(recap.getAttribute('aria-hidden')).toBe('false')

    const endCta = screen.getByTestId('end-cta')
    expect(endCta.classList.contains('cta')).toBe(true)
    expect(endCta.classList.contains('go1')).toBe(true)
    fireEvent.click(endCta)
    expect(commands).toContain('session.complete')
  })
})
