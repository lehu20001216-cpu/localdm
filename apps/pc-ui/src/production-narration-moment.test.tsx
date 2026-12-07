import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('主持人朗读的逐字派发瞬间', () => {
  it('按每字节奏显示墨水字幕，并在关键短语到达时更新材料和座位反馈', async () => {
    vi.useFakeTimers()
    const text = '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。下一位想去哪里？'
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

    const snapshot: PcShellSnapshot = {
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
        actions: [], currentSpeechSentenceIndex: 1, currentSpeechSentenceText: text, currentSpeechSentenceStart: 0,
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
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    await act(async () => { await Promise.resolve() })

    const sentence = screen.getByTestId('current-speech-sentence')
    // 设计稿把每个字都包成 span，强调短语中的字逐个带 .hl。
    expect(sentence.textContent).toBe(text)
    const phraseText = '线索卡马上出现在你的平板上'
    const glyphs = [...sentence.querySelectorAll('span')]
    expect(glyphs.map(glyph => glyph.textContent).join('')).toBe(text)
    expect(glyphs.filter(glyph => glyph.classList.contains('hl')).map(glyph => glyph.textContent).join('')).toBe(phraseText)
    expect(glyphs.filter(glyph => !glyph.classList.contains('hl'))).toHaveLength([...text].length - [...phraseText].length)
    const wave = screen.getByTestId('host-speech-wave')
    expect(wave.classList.contains('is-active')).toBe(false)
    expect(screen.getByText('待发')).toBeTruthy()
    expect(screen.getByRole('button', { name: '发地点甲的卡' })).toBeTruthy()
    expect(screen.queryByText('+3')).toBeNull()

    const phrase = '线索卡马上出现在你的平板上'
    const end = text.indexOf(phrase) + [...phrase].length
    const deliveryAt = 500 + end * 62
    await act(async () => { vi.advanceTimersByTime(449) })
    expect(wave.classList.contains('is-active')).toBe(false)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(wave.classList.contains('is-active')).toBe(true)
    await act(async () => { vi.advanceTimersByTime(deliveryAt - 451) })
    expect(screen.getByText('待发')).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(screen.getByText('已发')).toBeTruthy()
    expect(screen.getByText('+3')).toBeTruthy()
    expect(screen.getByRole('button', { name: '发下一组' })).toBeTruthy()
    expect(oscillators.at(-1)?.frequency.setValueAtTime).toHaveBeenCalledWith(660, 2)
  })
})
