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
    const pop = screen.getByTestId('bgm-popover')
    expect(pop).toBeVisible()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('bgm-popover')).toBeNull()

    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    expect(screen.getByTestId('bgm-popover')).toBeVisible()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('bgm-popover')).toBeNull()

    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    fireEvent.click(within(screen.getByTestId('bgm-popover')).getByRole('option', { name: /Spring Thaw/ }))
    expect(sent).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-2' } })
    expect(screen.queryByTestId('bgm-popover')).toBeNull()
  })

  it('历史与当前主持消息的重播/停止按钮均内联位于 p.dm-text 末尾与光标之后且可点击', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.speakingMessageId = 'm-now'
    snapshot.host.currentSpeechSentenceIndex = 1
    snapshot.host.currentSpeechSentenceText = '随后再发角色本。'
    snapshot.host.currentSpeechSentenceStart = '先聊聊各自的线索。'.length
    const { sent } = renderV5(snapshot)

    const oldRow = document.querySelector('[data-msg-id="m-old"]') as HTMLElement
    const oldText = oldRow.querySelector('p.dm-text') as HTMLElement
    const oldBtn = within(oldText).getByRole('button', { name: '重播这一段' })
    expect(oldText.lastElementChild).toBe(oldBtn)
    expect(oldText.querySelectorAll('span.fy-sent').length).toBeGreaterThan(0)
    fireEvent.click(oldBtn)
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm-old' } })

    const nowRow = document.querySelector('[data-msg-id="m-now"]') as HTMLElement
    const nowText = nowRow.querySelector('p.dm-text') as HTMLElement
    const nowStop = within(nowText).getByTestId('host-speech-wave')
    const nowCaret = nowText.querySelector('.fy-caret.speaking') as HTMLElement
    expect(nowCaret).not.toBeNull()
    expect(nowCaret.nextElementSibling).toBe(nowStop)
    expect(nowText.lastElementChild).toBe(nowStop)
    expect(within(nowText).getByTestId('current-speech-sentence')).toHaveTextContent('随后再发角色本。')
    fireEvent.click(nowStop)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it('本环材料区有主操作且已发多份时操作在已发之前且默认收起，全部发完后区块自动收起', () => {
    let listener: (() => void) | undefined
    const initial = makeV5Snapshot()
    initial.session = {
      ...initial.session,
      pendingMaterials: ['待发线索A'],
      releasedMaterials: ['已发线索1', '已发线索2', '已发线索3'],
      actions: [
        ...initial.session.actions,
        { command: 'session.release', label: '发放材料', enabled: true },
        { command: 'session.reveal', label: '公开真相', enabled: true },
      ],
    }
    let current = initial
    const adapter = {
      getShellState: () => current,
      subscribeShell: (cb: () => void) => {
        listener = cb
        return () => { listener = undefined }
      },
      readShellState: async () => current,
      dispose: () => {},
      command: vi.fn(async (req: PcActionRequest) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    const sec = screen.getByTestId('inspector-sec-materials')
    const toggle = within(sec).getByRole('button', { name: /本环材料/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const releaseBtn = within(sec).getByRole('button', { name: '发放材料' })
    const revealBtn = within(sec).getByRole('button', { name: '公开真相' })
    const details = sec.querySelector('details') as HTMLDetailsElement
    expect(details).not.toBeNull()
    expect(details.open).toBe(false)
    expect(within(details).getByText('已发材料').tagName).toBe('SUMMARY')
    expect(releaseBtn.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(revealBtn.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const done = makeV5Snapshot()
    done.session = {
      ...done.session,
      revision: 2,
      pendingMaterials: [],
      releasedMaterials: ['已发线索1', '已发线索2', '已发线索3', '待发线索A'],
    }
    current = done
    act(() => { listener?.() })

    const secAfter = screen.getByTestId('inspector-sec-materials')
    const toggleAfter = within(secAfter).getByRole('button', { name: /本环材料/ })
    expect(toggleAfter).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggleAfter)
    expect(toggleAfter).toHaveAttribute('aria-expanded', 'true')
    expect(secAfter.querySelector('details')).toBeNull()
    expect(within(secAfter).getByText('已发线索1')).toBeVisible()
  })
})

it.each([false,true])('入座准备保留原始座位顺序，必须人工开局（人齐 %s）', async full=>{
  const snapshot=makeV5Snapshot()
  snapshot.session.state='Prepared'
  snapshot.session.actions=[{command:'session.start',label:'开始本局',enabled:true}]
  const seats=['甲','乙','丙','丁','戊'].map((name,i)=>({
    roleId:'r'+i,name,joined:full||i===1||i===3,holding:!full&&i===2,
    image:null,online:i===1,device:i===1?'设备乙':null,admin:i===1,
  }))
  snapshot.tablet={...snapshot.tablet!,seats,joinedRoles:seats.filter(s=>s.joined).map(s=>s.name)}
  const {sent}=renderV5(snapshot)
  const panel=screen.getByTestId('prep-panel')
  expect(Array.from(panel.querySelectorAll('.arrival-name'),x=>x.textContent)).toEqual(['甲','乙','丙','丁','戊'])
  expect(Array.from(panel.querySelectorAll('.arrival-guest'),x=>x.getAttribute('data-state'))).toEqual(
    full?Array(5).fill('lit'):['unlit','lit','charging','lit','unlit'])
  expect(sent.some(x=>x.command==='session.start')).toBe(false)
  expect(screen.getByTestId('prep-start')).toBeEnabled()
  await act(async()=>{fireEvent.click(screen.getByTestId('prep-start'))})
  expect(sent.filter(x=>x.command==='session.start')).toHaveLength(1)
})
