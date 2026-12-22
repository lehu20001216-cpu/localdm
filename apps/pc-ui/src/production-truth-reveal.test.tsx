import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('真相揭秘复盘时序（v3 TruthScene）', () => {
  it('由真实揭晓状态进入 TruthScene，逐段展开并在末段按住结束本局', async () => {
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

    expect(screen.queryByRole('region', { name: '真相' })).toBeNull()

    await act(async () => { await adapter.command({ command: 'session.reveal', payload: {} }) })

    const scene = screen.getByRole('region', { name: '真相' })
    expect(scene).toHaveTextContent('第一行真相')
    expect(scene).not.toHaveTextContent('第二行真相')
    expect(within(scene).queryByRole('button', { name: /按住结束/ })).toBeNull()

    // 点「下一段」展开第二段并出现按住结束按钮
    fireEvent.click(within(scene).getByRole('button', { name: '下一段' }))
    expect(scene).toHaveTextContent('第二行真相')
    expect(within(scene).queryByRole('button', { name: '下一段' })).toBeNull()

    // 顶栏仍可打开全部环节目录
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    expect(screen.getByRole('dialog', { name: '全部环节' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '全部环节' })).toBeNull()

    // 末段按住 900ms 发送 session.complete
    const completeBtn = within(scene).getByRole('button', { name: /按住结束/ })
    fireEvent.pointerDown(completeBtn, { button: 0, pointerId: 1 })
    await act(async () => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(completeBtn, { pointerId: 1 })
    expect(commands).toContain('session.complete')
  })

  it('真相揭晓默认收起本局记录抽屉且可开关，逐段展开至末段后按住结束', async () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    vi.useFakeTimers()
    try {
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

      render(<ProductionShell adapter={adapter} />)
      await act(async () => { await Promise.resolve() })

      const scene = screen.getByRole('region', { name: '真相' })
      expect(scene).toBeTruthy()
      expect(screen.queryByRole('dialog', { name: '本局记录' })).toBeNull()

      // 宽窗顶栏点击「本局记录」可打开与关闭
      fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
      const logDialog = screen.getByRole('dialog', { name: '本局记录' })
      expect(logDialog).toHaveTextContent('测试记录条目')
      fireEvent.click(within(logDialog).getByRole('button', { name: '关闭本局记录' }))
      expect(screen.queryByRole('dialog', { name: '本局记录' })).toBeNull()

      // 逐段点击「下一段」
      expect(scene).toHaveTextContent('第一段真相')
      expect(scene).not.toHaveTextContent('第二段真相')
      fireEvent.click(within(scene).getByRole('button', { name: '下一段' }))
      expect(scene).toHaveTextContent('第二段真相')
      expect(scene).not.toHaveTextContent('第三段真相')
      fireEvent.click(within(scene).getByRole('button', { name: '下一段' }))
      expect(scene).toHaveTextContent('第三段真相')
      expect(within(scene).queryByRole('button', { name: '下一段' })).toBeNull()

      const endCta = within(scene).getByRole('button', { name: /按住结束/ })
      fireEvent.pointerDown(endCta, { button: 0, pointerId: 1 })
      await act(async () => { vi.advanceTimersByTime(950) })
      fireEvent.pointerUp(endCta, { pointerId: 1 })
      expect(commands).toContain('session.complete')
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true, writable: true })
    }
  })

  it('真相揭晓支持「回主持台」与「回到揭晓」双向切换，且保留已展开段数', async () => {
    const phases = ['序章 · 醒来', '上篇 · 调查', '下篇 · 对质', '终幕 · 终局', '终幕 · 真相'].map((title, index) => ({
      number: index + 1, title, isCurrent: index === 4, isPast: index < 4, status: index < 4 ? '已完成' : '进行中',
    }))
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-truth-r2', revision: 1, state: 'Revealed', label: '12:40',
        title: '请将我深埋', phaseTitle: '真相揭秘', guidance: '', status: '', statusIsSuccess: true,
        phases, conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: '深夜零点半，六个人在走廊里醒来。\n他们都忘了自己是谁。\n请翻到最后一页。', restartWarning: null,
        actions: [{ command: 'session.complete', label: '复盘', enabled: true }],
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
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => ({ accepted: true, command: request.command }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    const scene = screen.getByRole('region', { name: '真相' })
    expect(scene).toHaveTextContent('深夜零点半，六个人在走廊里醒来。')
    expect(scene).not.toHaveTextContent('他们都忘了自己是谁。')

    fireEvent.click(within(scene).getByRole('button', { name: '下一段' }))
    expect(scene).toHaveTextContent('他们都忘了自己是谁。')
    expect(scene).not.toHaveTextContent('请翻到最后一页。')

    // 回主持台 -> 回到揭晓，段数保持在 2
    fireEvent.click(within(scene).getByRole('button', { name: '回主持台' }))
    expect(screen.queryByRole('region', { name: '真相' })).toBeNull()
    expect(screen.getByRole('textbox', { name: '对主持人说' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '回到揭晓' }))
    const restored = screen.getByRole('region', { name: '真相' })
    expect(restored).toHaveTextContent('他们都忘了自己是谁。')
    expect(restored).not.toHaveTextContent('请翻到最后一页。')
  })

  it('五段剧本在真相揭晓态可通过顶栏全部环节目录查看无重复分段', async () => {
    const phases = [
      '序章 · 醒来',
      '上篇 · 阅本',
      '下篇 · 搜证',
      '终局 · 核对',
      '终局 · 还原',
      '终章 · 揭晓',
      '终章 · 复盘',
    ].map((title, index) => ({
      number: index + 1,
      title,
      isCurrent: index === 5,
      isPast: index < 5,
      status: index < 5 ? '已完成' : index === 5 ? '进行中' : '未开始',
    }))
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-truth-5act', revision: 1, state: 'Revealed', label: '12:40',
        title: '请将我深埋', phaseTitle: '终章揭晓', guidance: '', status: '', statusIsSuccess: true,
        phases, conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: '第一段真相\n第二段真相', restartWarning: null,
        actions: [{ command: 'session.complete', label: '复盘', enabled: true }],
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
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => ({ accepted: true, command: request.command }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const catalog = screen.getByRole('dialog', { name: '全部环节' })
    for (const actLabel of ['序章', '上篇', '下篇', '终局', '终章']) {
      expect(catalog).toHaveTextContent(actLabel)
    }
  })
})
