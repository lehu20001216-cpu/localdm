import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('主持人朗读的原位句级高亮与实时语音控制', () => {
  it('直接绑定真实 isSpeaking 状态，按稳定句 DOM 推进高亮且不依赖固定硬编码例句', async () => {
    vi.useFakeTimers()
    const text = '第一句已读完。第二句正在朗读中，地点甲和地点乙线索卡马上出现在你的平板上。第三句等待朗读？'
    const sent: PcActionRequest[] = []
    const listeners = new Set<() => void>()
    const oscillators: Array<{ frequency: { setValueAtTime: ReturnType<typeof vi.fn> } }> = []
    const context = {
      currentTime: 2,
      destination: {},
      createOscillator: vi.fn(() => {
        const oscillator = {
          type: '',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(), start: vi.fn(), stop: vi.fn(),
        }
        oscillators.push(oscillator)
        return oscillator
      }),
      createGain: vi.fn(() => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() })),
    }
    vi.stubGlobal('AudioContext', vi.fn(() => context))
    localStorage.setItem('paletale-ui-sound', 'on')

    let snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '1:12',
        title: '示例剧目一', phaseTitle: '第一轮搜证', guidance: '', status: '', statusIsSuccess: true,
        phases: [{ number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' }],
        conditions: [], pendingMaterials: ['地点甲 · 3 张'], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [{ command: 'session.release', label: '发地点甲的卡', enabled: true }],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: true, canSend: true, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '',
        pendingCorrection: null,
        messages: [{ id: 'm1', author: 'DM', text, speechState: 'Speaking', speechNote: '', canReplay: true }],
        actions: [],
        currentSpeechSentenceIndex: 0,
        currentSpeechSentenceText: '第一句已读完。',
        currentSpeechSentenceStart: 0,
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: {
        running: true, summary: '已加入 5 / 6', status: '已开', error: null,
        localUrl: 'http://192.168.1.20:5180',
        joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      },
    }
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: PcActionRequest) => {
        sent.push(request)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    // 1. 直接绑定后端 isSpeaking：首帧即呈现消息内声纹图标与「停止朗读」主控
    const wave = screen.getByTestId('host-speech-wave')
    expect(wave.classList.contains('speaking')).toBe(true)
    expect(wave.querySelector('.mini-bars')?.classList.contains('is-active')).toBe(true)
    const stopBtn = wave
    expect(stopBtn.getAttribute('aria-label')).toBe('停止朗读')

    // 2. 任意普通句子（非硬编码例句）也可原位高亮，且切换句游标不重挂载 DOM span
    const subtitle = screen.getByTestId('current-subtitle')
    const sentenceSpansBefore = [...subtitle.querySelectorAll('span.fy-sent')]
    expect(sentenceSpansBefore).toHaveLength(3)
    expect(sentenceSpansBefore[0].classList.contains('is-current')).toBe(true)
    expect(sentenceSpansBefore[1].classList.contains('is-current')).toBe(false)

    // 推进到第 2 句
    const secondSentence = '第二句正在朗读中，地点甲和地点乙线索卡马上出现在你的平板上。'
    snapshot = {
      ...snapshot,
      host: {
        ...snapshot.host,
        currentSpeechSentenceIndex: 1,
        currentSpeechSentenceText: secondSentence,
        currentSpeechSentenceStart: text.indexOf(secondSentence),
      },
    }
    await act(async () => {
      listeners.forEach(fn => fn())
      await Promise.resolve()
    })

    const sentenceSpansAfter = [...subtitle.querySelectorAll('span.fy-sent')]
    expect(sentenceSpansAfter).toHaveLength(3)
    expect(sentenceSpansAfter[0]).toBe(sentenceSpansBefore[0])
    expect(sentenceSpansAfter[1]).toBe(sentenceSpansBefore[1])
    expect(sentenceSpansAfter[2]).toBe(sentenceSpansBefore[2])
    expect(sentenceSpansAfter[0].classList.contains('is-current')).toBe(false)
    expect(sentenceSpansAfter[1].classList.contains('is-current')).toBe(true)

    fireEvent.click(stopBtn)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
  })
})
