import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

function mount(onCommand: (request: PcActionRequest) => Promise<void>) {
  let state: PcShellSnapshot = {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'local', revision: 1, state: 'Playing', label: '0:20',
      title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [{ number: 1, title: '', isCurrent: true, isPast: false, status: '' }],
      conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [{ command: 'session.advance', label: '进入下一环', enabled: true }],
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
    wizard: null, tablet: null,
  }
  const listeners = new Set<() => void>()
  const list = vi.fn(async () => [])
  const adapter = {
    getShellState: () => state,
    subscribeShell: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    readShellState: async () => state,
    listLibrary: list,
    command: async (request: PcActionRequest) => {
      await onCommand(request)
      return { accepted: true, command: request.command }
    },
    dispose: () => {},
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return {
    list,
    publishLibrary: () => act(() => {
      state = { ...state, page: 'library' }
      listeners.forEach(listener => listener())
    }),
  }
}

it('回到书库前等待宿主确认页面，再读取一次书单', async () => {
  const sent = vi.fn(async () => {})
  const ui = mount(sent)
  fireEvent.click(screen.getByRole('button', { name: '剧本库' }))
  expect(sent).toHaveBeenCalledWith({ command: 'nav.library', payload: {} })
  expect(ui.list).not.toHaveBeenCalled()
  ui.publishLibrary()
  await waitFor(() => expect(ui.list).toHaveBeenCalledTimes(1))
})

it('推进得到结果之前，用户连点不会送出第二次推进', async () => {
  let finish!: () => void
  const done = new Promise<void>(resolve => { finish = resolve })
  const sent = vi.fn(() => done)
  mount(sent)
  const next = screen.getByRole('button', { name: '进入下一环' })
  fireEvent.click(next)
  fireEvent.click(next)
  expect(sent).toHaveBeenCalledTimes(1)
  await act(async () => { finish(); await done })
  expect(next).toBeEnabled()
})

it('推进遇到状态切换只提醒核对，不自动再走一环', async () => {
  const sent = vi.fn(async () => { throw new Error('context-changed') })
  mount(sent)
  fireEvent.click(screen.getByRole('button', { name: '进入下一环' }))
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
  expect(sent).toHaveBeenCalledTimes(1)
})
it('窄窗抽屉和窄窗指引都可用退出键关闭，并把焦点还给各自入口', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    addEventListener() {},
    removeEventListener() {},
  }))
  try {
    mount(async () => {})
    for (const label of ['展开场控抽屉', '指引']) {
      const opener = screen.getByRole('button', { name: label })
      opener.focus()
      fireEvent.click(opener)
      const panel = screen.getByRole('complementary', { name: '场控抽屉' })
      expect(panel).toBeVisible()
      expect(panel).toHaveTextContent('本环暂无指引')
      fireEvent.keyDown(window, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('complementary', { name: '场控抽屉' })).toBeNull())
      expect(screen.getByRole('button', { name: label })).toHaveFocus()
    }
  } finally {
    vi.unstubAllGlobals()
  }
})
