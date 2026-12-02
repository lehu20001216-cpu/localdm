import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcAction, PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

function createHostSnapshot(actions: PcAction[], isBusy = false): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-1',
      revision: 1,
      state: 'Playing',
      label: '进行中',
      title: '合成剧本',
      phaseTitle: '搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '搜证', isCurrent: true, isPast: false, status: '' }],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
    },
    host: {
      isBusy,
      isGenerating: isBusy,
      isSpeaking: false,
      canSend: !isBusy,
      dictationAvailable: false,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '',
      pendingCorrection: null,
      messages: [],
      actions,
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: '',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderHost(snapshot: PcShellSnapshot) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent, adapter }
}

describe('生产主持台渐进提示按钮', () => {
  it('渲染「要一条提示」并在点击后发送 host.request-hint 指令', async () => {
    const { sent } = renderHost(createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ]))

    fireEvent.click(screen.getByRole('button', { name: '打字' }))
    const menuTrigger = screen.getByRole('button', { name: '快捷主持指令' })
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false })
    fireEvent.click(menuTrigger)

    const hintItem = await screen.findByRole('menuitem', { name: '要一条提示' })
    expect(hintItem.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(hintItem)

    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })
  })

  it('忙碌时「要一条提示」呈禁用状态且不触发发送', async () => {
    const { sent } = renderHost(createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: false },
    ], true))

    fireEvent.click(screen.getByRole('button', { name: '打字' }))
    const menuTrigger = screen.getByRole('button', { name: '快捷主持指令' })
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false })
    fireEvent.click(menuTrigger)

    const hintItem = await screen.findByRole('menuitem', { name: '要一条提示' })
    expect(hintItem.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(hintItem)

    expect(sent).toEqual([])
  })
})
