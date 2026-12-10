import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeV5Snapshot(overrides?: Partial<PcShellSnapshot>): PcShellSnapshot {
  const base: PcShellSnapshot = {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-v5',
      revision: 1,
      state: 'Playing',
      label: '03:15',
      title: '请将我深埋',
      phaseTitle: '开场交流',
      guidance: '交流 3 至 5 分钟，发完 6 本角色本后进入单独搜证。',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '开场布置', isCurrent: false, isPast: true, status: '已完成' },
        { number: 3, title: '开场交流', isCurrent: true, isPast: false, status: '进行中' },
        { number: 4, title: '单独搜证', isCurrent: false, isPast: false, status: '未开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入单独搜证', enabled: true },
        { command: 'session.revert', label: '退回上一环', enabled: true },
        { command: 'session.pause-resume', label: '暂停本局', enabled: true },
      ],
      phaseElapsedSeconds: 90,
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '',
      pendingCorrection: null,
      speakingMessageId: null,
      currentBgmId: 'bgm-1',
      currentBgmName: 'Cruel Night',
      bgmMuted: false,
      bgmPaused: false,
      bgmVolume: 68,
      bgmTracks: [
        { id: 'bgm-1', title: 'Cruel Night', phaseTitle: '序章' },
        { id: 'bgm-2', title: 'Spring Thaw', phaseTitle: '上篇' },
      ],
      canToggleBgmMute: true,
      messages: [
        { id: 'ev-restore', author: '', text: '已恢复「请将我深埋」到「开场交流」。', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'ev-1', author: '', text: '第一环 · 开场布置', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'm-old', author: 'DM', text: '请先摆放简介海报。每位玩家面前各放一份线索。', speechState: 'Done', speechNote: '', canReplay: true },
        { id: 'ev-3', author: '', text: '第三环 · 开场交流', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'p-1', author: '小野可可', text: '现在这个环节需要做什么？', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'm-now', author: 'DM', text: '先聊聊各自的线索。随后再发角色本。', speechState: 'Done', speechNote: '', canReplay: true },
      ],
      actions: [],
    },
    setup: {
      modelId: 'gpt-6.2',
      voiceId: 'v1',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [
        { id: 'gpt-6.2', provider: 'OpenAI', label: 'GPT-6.2', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
      ],
      voices: [{ id: 'v1', label: '默认音色' }],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '4 / 6',
      status: '运行中',
      error: null,
      localUrl: 'http://192.168.1.10:5188',
      joinedRoles: ['可可', '木果', '子蛟', '酒井'],
      roles: ['可可', '木果', '子蛟', '酒井', '五号位', '六号位'].map(label => ({ label, admin: false, cards: [] })),
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    },
  }
  return { ...base, ...overrides }
}

function renderV5(snapshot: PcShellSnapshot) {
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
  return { sent }
}

describe('PC 主持台 v5 整页重构与降噪', () => {
  it('顶栏收净、展示本环计时且无记录或平板扫码按钮；模型选择器在底部单行胶囊内；平板扫码小图标位于右栏', () => {
    const snapshot = makeV5Snapshot()
    renderV5(snapshot)

    const topbar = screen.getByTestId('topbar')
    expect(within(topbar).queryByRole('button', { name: '记录' })).toBeNull()
    expect(within(topbar).queryByRole('button', { name: '平板扫码' })).toBeNull()
    expect(within(topbar).queryByTestId('topbar-model-pill')).toBeNull()
    expect(within(topbar).getByTestId('topbar-timer')).toHaveTextContent('请将我深埋 · 第三环 开场交流 · 01:30')
    expect(within(topbar).getByTestId('topbar-pause-pill')).toHaveAttribute('aria-label', '暂停本局')

    const composer = screen.getByTestId('composer')
    expect(within(composer).getByTestId('composer-model-pill')).toHaveTextContent('GPT-6.2')

    const inspector = screen.getByTestId('stage-inspector')
    expect(within(inspector).getByRole('button', { name: '平板扫码' })).toBeVisible()
    // 本环无待发/已发材料时自动隐藏材料区
    expect(screen.queryByTestId('inspector-sec-materials')).toBeNull()
  })

  it('过滤旧存档恢复系统消息，运维状态改为右上角 3 秒自动淡出 Toast', () => {
    vi.useFakeTimers()
    const snapshot = makeV5Snapshot()
    snapshot.host.status = '已恢复「请将我深埋」进度至「开场交流」。'
    renderV5(snapshot)

    const scroll = screen.getByTestId('chat-scroll')
    expect(scroll).not.toHaveTextContent('已恢复「请将我深埋」到「开场交流」。')
    expect(scroll).toHaveTextContent('第一环 · 开场布置')
    expect(scroll).toHaveTextContent('小野可可')

    const toast = screen.getByTestId('host-toast')
    expect(toast).toHaveTextContent('已恢复「请将我深埋」进度至「开场交流」。')
    expect(toast).not.toHaveClass('is-fading')

    act(() => vi.advanceTimersByTime(2750))
    expect(screen.getByTestId('host-toast')).toHaveClass('is-fading')

    act(() => vi.advanceTimersByTime(300))
    expect(screen.queryByTestId('host-toast')).toBeNull()
  })

  it('按 speakingMessageId 精准高亮旧句重播，且上滑后展示无箭头「回到最新」与「第X环重播中」胶囊', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.speakingMessageId = 'm-old'
    snapshot.host.currentSpeechSentenceIndex = 1
    snapshot.host.currentSpeechSentenceText = '每位玩家面前各放一份线索。'
    snapshot.host.currentSpeechSentenceStart = '请先摆放简介海报。'.length
    const { sent } = renderV5(snapshot)

    const oldRow = document.querySelector('[data-msg-id="m-old"]') as HTMLElement
    expect(oldRow).toHaveClass('dm-row', 'past', 'replaying')
    expect(within(oldRow).getByTestId('current-speech-sentence')).toHaveTextContent('每位玩家面前各放一份线索。')
    expect(within(oldRow).getByTestId('host-speech-wave')).toHaveClass('speaking')

    // 最新一条非朗读消息仍保留单枚低对比度小喇叭图标
    const nowRow = document.querySelector('[data-msg-id="m-now"]') as HTMLElement
    expect(within(nowRow).getByRole('button', { name: '重播这一段' })).toBeInTheDocument()

    // 底部主圆钮切换为停止朗读
    const composer = screen.getByTestId('composer')
    fireEvent.click(within(composer).getByRole('button', { name: '停止朗读' }))
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })

    // 模拟上滑离开底部
    const chatScroll = screen.getByTestId('chat-scroll')
    Object.defineProperty(chatScroll, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(chatScroll, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(chatScroll, 'scrollTop', { value: 100, writable: true, configurable: true })
    fireEvent.scroll(chatScroll)

    const pills = screen.getByTestId('float-pills')
    expect(within(pills).getByTestId('scroll-to-speaking')).toHaveTextContent('第一环重播中')
    const backLatest = within(pills).getByTestId('scroll-to-bottom')
    expect(backLatest).toHaveTextContent('回到最新')
    expect(backLatest.textContent).not.toMatch(/[✓✔→←›↑↓]/)
  })

  it('左弹 BGM 曲库 Popover 支持切歌及 Esc / 外部点击关闭', () => {
    const snapshot = makeV5Snapshot()
    const { sent } = renderV5(snapshot)

    const bgmStrip = screen.getByTestId('bgm-channel-strip')
    expect(within(bgmStrip).queryByRole('combobox')).toBeNull()

    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    const pop = within(bgmStrip).getByTestId('bgm-popover')
    expect(pop).toBeVisible()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(within(bgmStrip).queryByTestId('bgm-popover')).toBeNull()

    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    expect(within(bgmStrip).getByTestId('bgm-popover')).toBeVisible()
    fireEvent.pointerDown(document.body)
    expect(within(bgmStrip).queryByTestId('bgm-popover')).toBeNull()

    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    fireEvent.click(within(within(bgmStrip).getByTestId('bgm-popover')).getByRole('option', { name: /Spring Thaw/ }))
    expect(sent).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-2' } })
    expect(within(bgmStrip).queryByTestId('bgm-popover')).toBeNull()
  })
})
