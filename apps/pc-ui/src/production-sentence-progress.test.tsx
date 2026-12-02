import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { PcTransport } from './webview2-adapter'

function makeSnapshot(withCursor: boolean): PcShellSnapshot {
  const host: PcShellSnapshot['host'] = {
    isBusy: true,
    isGenerating: false,
    isSpeaking: true,
    canSend: false,
    dictationAvailable: false,
    isListening: false,
    dictationHint: '',
    inputText: '',
    status: '',
    contextUsage: '',
    pendingCorrection: null,
    messages: [{
      id: 'host-1',
      author: 'DM',
      text: '欢迎来到剧本。请翻开角色本。',
      speechState: 'Speaking',
      speechNote: '',
      canReplay: false
    }],
    actions: [],
    ...(withCursor ? {
      currentSpeechSentenceIndex: 1,
      currentSpeechSentenceText: '请翻开角色本。',
      currentSpeechSentenceStart: 7
    } : {})
  }
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'synthetic',
      revision: 1,
      state: 'Running',
      label: '进行中',
      title: '合成剧本',
      phaseTitle: '开场',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '开场', isCurrent: true, isPast: false, status: '' }],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: []
    },
    host,
    setup: {
      modelId: 'model',
      voiceId: 'voice',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [],
      voices: []
    },
    wizard: null,
    tablet: null
  }
}

function mount(snapshot: PcShellSnapshot) {
  let receive: (data: unknown) => void = () => {}
  const transport: PcTransport = {
    send: message => {
      queueMicrotask(() => {
        receive({
          version: 1,
          requestId: message.requestId,
          epoch: message.epoch,
          revision: message.revision,
          ok: true,
          data: message.command === 'state.get' ? snapshot : null
        })
      })
    },
    subscribe: listener => {
      receive = listener
      return () => { receive = () => {} }
    }
  }
  const adapter = new WebView2Adapter(transport, {
    epoch: '11111111-1111-4111-8111-111111111111',
    revision: 1
  })
  return render(<ProductionShell adapter={adapter} />)
}

afterEach(cleanup)

describe('放映厅句级字幕同步', () => {
  it('按当前朗读句推进高亮', async () => {
    mount(makeSnapshot(true))

    const active = await screen.findByTestId('current-speech-sentence')
    await waitFor(() => expect(active.textContent).toBe('请翻开角色本。'))
    expect(active.className).toContain('is-current')
    expect(screen.getByText('欢迎来到剧本。').className).not.toContain('is-current')
  })

  it('没有播放游标的旧快照仍按原样展示', async () => {
    mount(makeSnapshot(false))

    const subtitle = await screen.findByTestId('current-subtitle')
    expect(subtitle.textContent).toContain('欢迎来到剧本。请翻开角色本。')
    expect(subtitle.querySelector('.is-current')).toBeNull()
  })
})
