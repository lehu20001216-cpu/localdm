import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

describe('生产主持台倒计时', () => {
  it('把倒计时显示在环内', () => {
    const base: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '进行中',
        title: '合成剧本', phaseTitle: '搜证', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [],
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
    const snapshot = {
      ...base,
      host: { ...base.host, countdownStatus: '倒计时 04:59' },
    } as PcShellSnapshot
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    expect(screen.getByTestId('countdown-ring')).toBeVisible()
    expect(screen.getByTestId('countdown-timer')).toHaveTextContent('04:59')
  })
})
