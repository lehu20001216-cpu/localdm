import { readFileSync } from 'node:fs'
import path from 'node:path'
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
    expect(screen.getByRole('dialog', { name: '全部环节目录' })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog', { name: '全部环节目录' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '全部环节目录' })).toBeNull()
    const completeBtn = screen.getByRole('button', { name: '结束本局' })
    fireEvent.pointerDown(completeBtn, { button: 0, pointerId: 1 })
    await act(async () => { vi.advanceTimersByTime(900) })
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
    fireEvent.pointerDown(endCta, { button: 0, pointerId: 1 })
    await act(async () => { vi.advanceTimersByTime(900) })
    expect(commands).toContain('session.complete')
  })

  it('PC 08 保留未揭晓柔焦预览与底部复盘高亮，并将返回主持场控迁至顶栏图标支持双向切换', async () => {
    const v2Css = readFileSync(path.resolve(import.meta.dirname, 'generated/v2-pc.css'), 'utf8')
    expect(v2Css).not.toContain('#dm-v2 .tru .ln0 p:not(.on){visibility:hidden}')
    expect(v2Css).not.toContain('#dm-v2 .tru .rc0[aria-hidden="true"]{visibility:hidden}')
    expect(v2Css).toContain('#dm-v2 .tru .ln0 p{font:600 40px/1.7 var(--song);opacity:.14;filter:blur(3px);transition:1.2s}')
    expect(v2Css).toContain('#dm-v2 .tru .ln0 .on{opacity:1;filter:none}')
    expect(v2Css).toContain('#dm-v2 .tru .ln0 .on:not(.nw){opacity:.5}')

    vi.useFakeTimers()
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

    const { container } = render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    // 1. 逐段揭晓态：未揭晓段落仍渲染正文供柔焦预览，同时保留 aria-hidden="true"；当前段为 .on.nw，已读旧段为 .on
    const line1 = screen.getByTestId('truth-line-1')
    const line2 = screen.getByTestId('truth-line-2')
    const line3 = screen.getByTestId('truth-line-3')
    expect(line1.getAttribute('aria-hidden')).toBe('true')
    expect(line1.textContent).toContain('深夜零点半，六个人在走廊里醒来。')
    expect(line2.textContent).toContain('他们都忘了自己是谁。')
    expect(line3.textContent).toContain('请翻到最后一页。')

    fireEvent.click(screen.getByTestId('truth-continue'))
    expect(line1.getAttribute('aria-hidden')).toBe('false')
    expect(line1.className).toBe('on nw')
    expect(line2.getAttribute('aria-hidden')).toBe('true')
    expect(line2.className).toBe('')

    fireEvent.click(screen.getByTestId('truth-continue'))
    expect(line1.className).toBe('on')
    expect(line2.className).toBe('on nw')
    expect(line3.getAttribute('aria-hidden')).toBe('true')

    // 2. 逐段揭晓态底部 .rc0 保留 aria-hidden / inert，且相邻同幕前缀不重复渲染、当前终幕按钮已高亮 .on
    const recap = screen.getByTestId('truth-recap')
    expect(recap.getAttribute('aria-hidden')).toBe('true')
    const recapLabels = Array.from(recap.querySelectorAll('button')).map(btn => btn.textContent?.trim())
    expect(recapLabels).toEqual(['序章', '上篇', '下篇', '终幕'])
    const activeRecapBtn = recap.querySelector('button.on')
    expect(activeRecapBtn).not.toBeNull()
    expect(activeRecapBtn?.textContent?.trim()).toBe('终幕')

    // 3. .tru .ctl 中不再出现裸文字「场控」按钮，入口迁至顶栏 .top .cap 图标按钮
    const truthCtl = container.querySelector('.tru .ctl')
    expect(truthCtl).not.toBeNull()
    expect(truthCtl?.textContent).not.toContain('场控')

    const topbarCap = container.querySelector('header.top .cap')
    expect(topbarCap).not.toBeNull()
    const returnHostBtn = within(topbarCap as HTMLElement).getByRole('button', { name: '返回主持场控' })
    expect(returnHostBtn.classList.contains('ib')).toBe(true)
    expect(returnHostBtn.getAttribute('title')).toBe('返回主持场控')

    // 4. 真实双向切换：真相揭秘 -> 主持控台 -> 回到揭晓
    fireEvent.click(returnHostBtn)
    expect(container.querySelector('[data-live-scene="host"]')).not.toBeNull()
    expect(container.querySelector('[data-live-scene="truth"]')).toBeNull()
    expect(within(topbarCap as HTMLElement).queryByRole('button', { name: '返回主持场控' })).toBeNull()

    const backToRevealBtn = screen.getByRole('button', { name: '回到揭晓' })
    fireEvent.click(backToRevealBtn)
    expect(container.querySelector('[data-live-scene="truth"]')).not.toBeNull()
    expect(within(topbarCap as HTMLElement).getByRole('button', { name: '返回主持场控' })).toBeTruthy()
  })

  it('PC 08 五段剧本（序章/上篇/下篇/终局/终章）在逐段揭晓与复盘态均无重复且高亮终章', async () => {
    vi.useFakeTimers()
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

    const recap = screen.getByTestId('truth-recap')
    const assertFiveActs = () => {
      const labels = Array.from(recap.querySelectorAll('button')).map(btn => btn.textContent?.trim())
      expect(labels).toEqual(['序章', '上篇', '下篇', '终局', '终章'])
      for (let i = 1; i < labels.length; i++) {
        expect(labels[i]).not.toBe(labels[i - 1])
      }
      expect(recap.querySelector('button.on')?.textContent?.trim()).toBe('终章')
    }

    // 逐段揭晓态
    expect(recap.getAttribute('aria-hidden')).toBe('true')
    assertFiveActs()

    fireEvent.click(screen.getByTestId('truth-continue'))
    assertFiveActs()

    // 进入全部揭晓 / 复盘态
    fireEvent.click(screen.getByTestId('truth-continue'))
    expect(recap.getAttribute('aria-hidden')).toBe('false')
    expect(screen.queryByTestId('truth-continue')).toBeNull()
    expect(screen.getByTestId('end-cta')).toBeTruthy()
    assertFiveActs()
  })
})
