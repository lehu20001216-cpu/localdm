import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

function makeSnapshot(progress: string): PcShellSnapshot {
  const complete = progress === '100%'
  return {
    page: 'wizard',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'None', label: '',
      title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [],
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
    wizard: {
      step: 'Extracting', label: '提取文本', folderSelected: true, title: '示例剧目一', playerCount: 6,
      status: '正在提取文本', progress, readiness: '还有 1 组没归类', busy: !complete,
      groups: [
        { name: '角色本', pageCount: 24, kind: 'Role' },
        { name: '线索卡', pageCount: 12, kind: 'Clue' },
        { name: '流程手册', pageCount: 8, kind: 'Handbook' },
        { name: '真相', pageCount: 4, kind: 'Truth' },
      ],
      flow: [],
      actions: [
        { command: 'wizard.back', label: '上一步', enabled: true },
        { command: 'wizard.next', label: '下一步 · 核对流程', enabled: complete },
      ],
    },
    tablet: null,
  }
}

describe('导入向导文本提取', () => {
  it('按真实提取进度同步四类计数、封面进度和下一步状态', async () => {
    const oscillator = {
      type: '',
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(), start: vi.fn(), stop: vi.fn(),
    }
    const context = {
      currentTime: 3,
      destination: {},
      createOscillator: vi.fn(() => oscillator),
      createGain: vi.fn(() => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() })),
    }
    vi.stubGlobal('AudioContext', vi.fn(() => context))
    localStorage.setItem('paletale-ui-sound', 'on')
    let snapshot = makeSnapshot('50%')
    const listeners = new Set<() => void>()
    const commands: string[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByText('24 / 48 页')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: '文本提取进度' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('progressbar', { name: '角色本提取进度' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('progressbar', { name: '线索卡提取进度' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('progressbar', { name: '流程手册提取进度' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('progressbar', { name: '真相提取进度' }).getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByRole('button', { name: '下一步 · 核对流程' }).hasAttribute('disabled')).toBe(true)

    snapshot = makeSnapshot('100%')
    await act(async () => { listeners.forEach(listener => listener()); await Promise.resolve() })
    await waitFor(() => expect(screen.getByText('48 / 48 页')).toBeTruthy())
    expect(oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(1320, 3)
    expect(screen.getByRole('button', { name: '下一步 · 核对流程' }).hasAttribute('disabled')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '下一步 · 核对流程' }))
    await waitFor(() => expect(commands).toContain('wizard.next'))
  })
})
