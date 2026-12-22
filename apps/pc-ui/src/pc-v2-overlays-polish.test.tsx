import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcHostMessage, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSnapshot(overrides?: Partial<PcShellSnapshot>): PcShellSnapshot {
  return {
    page: 'host',
    theme: 'dark',
    error: '',
    setup: {
      modelId: 'claude/sonnet-4',
      voiceId: 'local-kokoro',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 200000,
      chatWidth: 'Standard',
      dictationMode: 'Vad',
      dictationVadSilenceMs: 420,
      dictationDevice: '系统默认',
      dictationDevices: ['系统默认', 'USB 麦克风', '桌面麦'],
      microphones: ['系统默认', 'USB 麦克风', '桌面麦'],
      dictationAvailable: true,
      dictationStatus: '离线听写就绪',
      dictationTesting: false,
      dictationLevel: 0,
      mineruAvailable: false,
      mineruStatus: '未安装 MinerU 4.0.1',
      ocrPythonPath: '',
      mineruExecutable: '',
      models: [
        { id: 'claude/sonnet-4', provider: 'Claude CLI', label: 'Sonnet 4', availability: 'Available', supportedReasoningEfforts: ['medium', 'high'] },
        { id: 'openai/gpt-5', provider: 'Codex CLI', label: 'GPT-5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
      ],
      voices: [
        { id: 'local-kokoro', label: '温润男声 · 本地' },
        { id: 'dashscope:own-1', label: '本机音色 · 云端' },
      ],
      ownVoice: true,
      voiceStep: '云端音色已就绪',
      feedback: false,
      busy: false,
      recordingVoice: false,
      prompts: [],
      presets: [],
      experienceJson: '',
      updateStatus: '',
      updateCheckBusy: false,
      motion: true,
    },
    session: {
      hasSession: true,
      sessionId: 'sess-overlay-polish',
      revision: 1,
      title: '迷雾山庄',
      phaseTitle: '第一轮搜证',
      state: 'Playing',
      label: '进行中',
      currentPhase: 1,
      totalPhases: 3,
      phases: [
        { number: 1, title: '开场读本', isCurrent: true, isPast: false, status: '' },
        { number: 2, title: '第一轮搜证', isCurrent: false, isPast: false, status: '' },
        { number: 3, title: '真相揭晓', isCurrent: false, isPast: false, status: '' },
      ],
      seats: [
        { roleId: 'r1', name: '林医生', joined: true, status: '已入座' },
        { roleId: 'r2', name: '陈管家', joined: true, status: '已入座' },
      ],
      actions: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      submissionProgress: [],
      privateClueCards: [],
      privateClueReceipts: [],
      roleIds: ['r1', 'r2'],
      paletteOverrides: null,
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      isListening: false,
      canSend: true,
      dictationAvailable: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      hasEarlierMessages: false,
      isLoadingEarlierMessages: false,
      messages: [],
      actions: [],
      contextUsage: '上下文 12%',
      countdownStatus: '',
      pendingCorrection: null,
    },
    wizard: null,
    tablet: null,
    ...overrides,
  } as unknown as PcShellSnapshot
}

function makeMutableAdapter(initial: PcShellSnapshot) {
  let current = initial
  const listeners = new Set<(snap: PcShellSnapshot) => void>()
  const commands: PcActionRequest[] = []
  const adapter = {
    getShellState: () => current,
    subscribeShell: (listener: (snap: PcShellSnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => current,
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      return { accepted: true, command: request.command }
    },
    listLibrary: async () => [
      {
        key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
        title: '迷雾山庄',
        playerCount: 6,
        canStart: true,
      },
      {
        key: { packageId: 'pkg-2', packageVersion: '1.0', identity: 'id-2' },
        title: '雪夜列车',
        playerCount: 5,
        canStart: true,
      },
    ],
    previewLibrary: async () => ({
      key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
      title: '迷雾山庄',
      playerCount: 6,
      canStart: true,
      materialCount: 2,
      synopsis: '暴雪封山后的庄园推理。',
      roles: [{ name: '林医生', description: '外科医生' }],
      phases: [
        { title: '开场读本' },
        { title: '第一轮搜证' },
        { title: '真相揭晓' },
      ],
    }),
    getIntroReview: async () => ({
      key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
      synopsisText: '暴雪封山后的庄园推理。',
      synopsisStatus: 'confirmed',
      synopsisSources: [],
      roles: [],
    }),
  } as unknown as WebView2Adapter

  const pushSnapshot = (next: PcShellSnapshot) => {
    current = next
    for (const listener of listeners) listener(next)
  }

  return { adapter, commands, pushSnapshot }
}

describe('PC v2 overlays & chat log polish', () => {
  it('HostChatLogPane preserves scroll position on prepend instead of jumping to bottom', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    const initialMessages: PcHostMessage[] = [
      { id: 'm-3', author: '主持', text: '第三条记录', speechState: 'Idle', speechNote: '', canReplay: false },
      { id: 'm-4', author: '玩家', text: '第四条记录', speechState: 'Idle', speechNote: '', canReplay: false },
    ]
    const base = makeSnapshot({
      host: {
        ...makeSnapshot().host,
        hasEarlierMessages: true,
        messages: initialMessages,
      },
    })
    const { adapter, commands, pushSnapshot } = makeMutableAdapter(base)
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const pane = screen.getByTestId('log-pane')
    expect(pane).toHaveClass('is-open')

    const viewport = screen.getByTestId('history-scroll')
    let mockScrollHeight = 400
    Object.defineProperty(viewport, 'scrollHeight', {
      configurable: true,
      get: () => mockScrollHeight,
    })
    Object.defineProperty(viewport, 'clientHeight', {
      configurable: true,
      get: () => 200,
    })
    viewport.scrollTop = 40
    fireEvent.scroll(viewport)

    fireEvent.click(within(pane).getByRole('button', { name: '读取更早记录' }))
    expect(commands).toContainEqual({ command: 'host.load-earlier-messages', payload: {} })

    // Simulate older messages prepended and scrollHeight growing by +250px
    mockScrollHeight = 650
    act(() => {
      pushSnapshot({
        ...base,
        host: {
          ...base.host,
          hasEarlierMessages: false,
          messages: [
            { id: 'm-1', author: '主持', text: '第一条更早记录', speechState: 'Idle', speechNote: '', canReplay: false },
            { id: 'm-2', author: '玩家', text: '第二条更早记录', speechState: 'Idle', speechNote: '', canReplay: false },
            ...initialMessages,
          ],
        },
      })
    })

    // scrollTop should anchor at 40 + (650 - 400) = 290, NOT jump to 650
    expect(viewport.scrollTop).toBe(290)
  })

  it('HostChatLogPane renders empty state, supports Escape & outside-click/backdrop dismiss, and returns focus to trigger', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })
    const base = makeSnapshot({
      host: {
        ...makeSnapshot().host,
        messages: [],
      },
    })
    const { adapter } = makeMutableAdapter(base)
    render(<ProductionShell adapter={adapter} />)

    const trigger = screen.getByRole('button', { name: '本局记录' })

    // Closed initially (mounted on demand inside Dialog so it does not intrude into HostStage grid)
    expect(screen.queryByTestId('log-pane')).not.toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-pressed', 'false')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    // Open and verify empty state
    trigger.focus()
    fireEvent.click(trigger)
    const pane = screen.getByTestId('log-pane')
    expect(pane).toHaveClass('is-open')
    expect(pane).toHaveAttribute('aria-hidden', 'false')
    expect(trigger).toHaveAttribute('aria-pressed', 'true')
    expect(within(pane).getByTestId('log-empty')).toHaveTextContent('本局还没有对话记录')

    // Escape dismisses and returns focus to trigger
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('log-pane')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)

    // Reopen and dismiss via backdrop click -> returns focus
    fireEvent.click(trigger)
    expect(screen.getByTestId('log-pane')).toHaveClass('is-open')
    fireEvent.click(screen.getByTestId('log-backdrop'))
    expect(screen.queryByTestId('log-pane')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)

    // Reopen and dismiss via outside pointerdown -> returns focus
    fireEvent.click(trigger)
    expect(screen.getByTestId('log-pane')).toHaveClass('is-open')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('log-pane')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
  })

  it('Library allOpen dialog dismisses on backdrop click, supports Escape, and restores focus; flow phase rows are native buttons', async () => {
    const snap = makeSnapshot({ page: 'library' })
    const { adapter } = makeMutableAdapter(snap)
    render(<ProductionShell adapter={adapter} />)

    const allTrigger = await screen.findByRole('button', { name: '全部剧本' })
    allTrigger.focus()
    fireEvent.click(allTrigger)

    const dialog = await screen.findByRole('dialog', { name: '全部剧本' })
    expect(dialog).toBeVisible()
    // Clicking inside search input should NOT dismiss
    const search = within(dialog).getByRole('searchbox', { name: '找剧本' })
    fireEvent.click(search)
    expect(screen.getByRole('dialog', { name: '全部剧本' })).toBeVisible()

    // Clicking backdrop area of .all (target === currentTarget) dismisses and restores focus
    fireEvent.click(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '全部剧本' })).toBeNull())
    expect(document.activeElement).toBe(allTrigger)

    // Open preview drawer -> flow tab -> verify native button phase rows with aria-current
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const detail = await screen.findByTestId('shelf-detail')
    fireEvent.click(within(detail).getByRole('tab', { name: '流程' }))

    const phaseItems = within(detail).getAllByTestId('preview-phase')
    expect(phaseItems).toHaveLength(3)
    const buttons = phaseItems.map(li => li.querySelector('button[type="button"]') as HTMLButtonElement | null)
    for (const btn of buttons) {
      expect(btn).not.toBeNull()
    }
    expect(buttons[0]).toHaveAttribute('aria-current', 'step')
    expect(buttons[1]).not.toHaveAttribute('aria-current')

    fireEvent.click(buttons[1]!)
    expect(buttons[0]).not.toHaveAttribute('aria-current')
    expect(buttons[1]).toHaveAttribute('aria-current', 'step')
  })

  it('Settings V2ModelPicker renders empty-search fallback and neither popup keeps global pointerdown listeners while closed', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const snap = makeSnapshot({ page: 'settings' })
    const { adapter } = makeMutableAdapter(snap)
    render(<ProductionShell adapter={adapter} />)

    // Verify no window pointerdown listener was attached while V2PopupSelect and V2ModelPicker are closed
    const closedPointerDownCalls = addSpy.mock.calls.filter(([eventName]) => eventName === 'pointerdown')
    expect(closedPointerDownCalls).toHaveLength(0)

    // Open V2ModelPicker and search for non-existent model -> clear empty-search fallback
    const modelTrigger = await screen.findByRole('button', { name: /模型选择/ })
    fireEvent.click(modelTrigger)
    const searchInput = await screen.findByRole('searchbox', { name: '搜索模型' })
    fireEvent.change(searchInput, { target: { value: '不存在的模型xyz' } })

    const emptyNotice = await screen.findByTestId('model-picker-empty')
    expect(emptyNotice).toHaveTextContent('没找到符合条件的模型')
    expect(emptyNotice).toHaveAttribute('role', 'status')

    // Escape closes picker and returns focus to trigger
    fireEvent.keyDown(searchInput, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('searchbox', { name: '搜索模型' })).toBeNull())
    expect(document.activeElement).toBe(modelTrigger)
  })

  it('Settings V2PopupSelect supports ArrowDown, ArrowUp, Home, End, and Escape focus return', async () => {
    // Polyfill scrollIntoView & pointer capture methods used by Radix Select in jsdom
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn()
    }
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false
    }

    const snap = makeSnapshot({ page: 'settings' })
    const { adapter } = makeMutableAdapter(snap)
    render(<ProductionShell adapter={adapter} />)

    // Switch to 语音听写 section where dictation device V2PopupSelect is rendered (3 options)
    fireEvent.click(await screen.findByTestId('settings-nav-dictation'))
    const deviceTrigger = await screen.findByRole('combobox', { name: '麦克风设备' })
    deviceTrigger.focus()

    // Open via ArrowDown
    fireEvent.keyDown(deviceTrigger, { key: 'ArrowDown' })
    const listbox = await screen.findByRole('listbox', { name: '麦克风设备' })
    const options = within(listbox).getAllByRole('option')
    expect(options).toHaveLength(3)

    // Navigate with End, Home, ArrowDown, ArrowUp on the active option
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'End' })
    await waitFor(() => expect(document.activeElement).toBe(options[2]))

    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'Home' })
    await waitFor(() => expect(document.activeElement).toBe(options[0]))

    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(options[1]))

    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'ArrowUp' })
    await waitFor(() => expect(document.activeElement).toBe(options[0]))

    // Escape closes and restores focus to trigger
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '麦克风设备' })).toBeNull())
    expect(document.activeElement).toBe(deviceTrigger)
  })

  it('v2-pc.css defines transitions for .v2-dt-backdrop, .fy-log, .pop and respects prefers-reduced-motion', () => {
    const v2Css = readFileSync(path.resolve(import.meta.dirname, 'generated/v2-pc.css'), 'utf8')
    expect(v2Css).toMatch(/\.v2-pc-viewport\s+\.v2-dt-backdrop\s*\{[^}]*transition\s*:/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=host\]\s+\.fy-log\s*\{[^}]*transition\s*:/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=host\]\s+\.fy-log\s*\{[^}]*left\s*:\s*auto/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=host\]\s+\.fy-log\s*\{[^}]*border-radius\s*:\s*0/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=host\]\s+\.fy-log\s*\{[^}]*animation\s*:\s*none/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=host\]\s+\.fy-log\.is-open\s*\{[^}]*transform\s*:\s*translateX\(0\)/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=truth\]\s+\.fy-log-backdrop\s*,[^{]*\{[^}]*visibility\s*:\s*hidden/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=truth\]\s+\.fy-log\s*,[^{]*\{[^}]*left\s*:\s*auto[^}]*visibility\s*:\s*hidden/)
    expect(v2Css).toMatch(/#dm-v2\s+\.sc\[data-live-scene=truth\]\s+\.fy-log\.is-open\s*,[^{]*\{[^}]*transform\s*:\s*translateX\(0\)/)
    expect(v2Css).toMatch(/#dm-v2\s+\.pop\s*\{[^}]*transition\s*:/)
    expect(v2Css).toMatch(/@media\s*\(prefers-reduced-motion\s*:\s*reduce\)\s*\{[^}]*\.v2-dt-backdrop[^}]*transition\s*:\s*none/)
    // 保真换皮：已删除 PC 06 遗留的 .tab b 数字角标样式、:has(.ring) .say 暗色底框补丁，以及 styles.css 中旧版左侧 .fy-log 冲突样式
    expect(v2Css).not.toMatch(/#dm-v2\s+\.tab\s+b\b/)
    expect(v2Css).not.toMatch(/#dm-v2\s+\[data-live-scene="host"\]:has\(\.ring\)\s+\.say\b/)
    const legacyStyles = readFileSync(path.resolve(import.meta.dirname, 'styles.css'), 'utf8')
    expect(legacyStyles).not.toMatch(/^\.fy-log\s*\{/m)
    expect(legacyStyles).not.toMatch(/@keyframes\s+fyDrawerIn\b/)
  })
})
