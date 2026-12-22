import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function mount(onCommand: (request: PcActionRequest) => Promise<void>) {
  let state: PcShellSnapshot = {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'local', revision: 1, state: 'Playing', label: '0:20',
      title: '', phaseTitle: '第一环', guidance: '', status: '', statusIsSuccess: true,
      phases: [
        { number: 1, title: '第一环', isCurrent: true, isPast: false, status: '' },
        { number: 2, title: '第二环', isCurrent: false, isPast: false, status: '' },
      ],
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
  vi.useFakeTimers()
  const sent = vi.fn(async () => {})
  const ui = mount(sent)
  fireEvent.click(screen.getByRole('button', { name: '这一局' }))
  const switchBtn = screen.getByRole('button', { name: /按住换本/ })
  fireEvent.pointerDown(switchBtn, { button: 0, pointerId: 1 })
  await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
  fireEvent.pointerUp(switchBtn, { pointerId: 1 })
  vi.useRealTimers()
  expect(sent).toHaveBeenCalledWith({ command: 'nav.library', payload: {} })
  expect(ui.list).not.toHaveBeenCalled()
  ui.publishLibrary()
  await waitFor(() => expect(ui.list).toHaveBeenCalledTimes(1))
})

it('推进得到结果之前，用户重复按住不会送出第二次推进', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  const done = new Promise<void>(resolve => { finish = resolve })
  const sent = vi.fn(() => done)
  mount(sent)
  const next = screen.getByRole('button', { name: /按住进入第二环/ })
  fireEvent.pointerDown(next, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(920) })
  fireEvent.pointerUp(next, { pointerId: 1 })
  expect(sent).toHaveBeenCalledTimes(1)
  expect(next).toBeDisabled()
  fireEvent.pointerDown(next, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(920) })
  expect(sent).toHaveBeenCalledTimes(1)
  await act(async () => { finish(); await done })
  expect(next).toBeEnabled()
})

it('推进遇到状态切换只提醒核对，不自动再走一环', async () => {
  vi.useFakeTimers()
  const sent = vi.fn(async () => { throw new Error('context-changed') })
  mount(sent)
  const next = screen.getByRole('button', { name: /按住进入第二环/ })
  fireEvent.pointerDown(next, { button: 0, pointerId: 1 })
  await act(async () => { vi.advanceTimersByTime(920); await Promise.resolve() })
  fireEvent.pointerUp(next, { pointerId: 1 })
  vi.useRealTimers()
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
  expect(sent).toHaveBeenCalledTimes(1)
})

it('窄窗下主持指引与本局记录均可在菜单中打开并用 Escape 关闭', async () => {
  const prevWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true })
  try {
    mount(async () => {})
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const hold = screen.getByRole('button', { name: '按住打开' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(hold, { pointerId: 1 })
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: '主持指引' }))
    const dialog = screen.getByRole('dialog', { name: '只给带本的人看' })
    expect(dialog).toBeVisible()
    expect(dialog).toHaveTextContent('这一环没有写指引')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '只给带本的人看' })).toBeNull())
  } finally {
    Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true })
  }
})
