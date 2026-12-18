import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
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
    expect(within(topbar).getByTestId('topbar-timer')).toHaveTextContent('请将我深埋 · 开场交流')
    expect(within(topbar).getByTestId('topbar-pause-pill')).toHaveAttribute('aria-label', '暂停本局')
    expect(within(topbar).getByTestId('host-connect-tablet')).toBeVisible()

    const composer = screen.getByTestId('composer')
    expect(within(composer).getByTestId('composer-model-pill')).toHaveTextContent('GPT 6.2')

    const inspector = screen.getByTestId('stage-inspector')
    expect(within(inspector).getByText('1:30')).toBeVisible()
    // 本环无待发/已公开材料时不暴露旧版材料折叠区
    expect(screen.queryByTestId('inspector-sec-materials')).toBeNull()
  })

  it('T5 主持页底部保留模型选择入口并展示模型名', () => {
    const snapshot = makeV5Snapshot()
    renderV5(snapshot)
    const pill = screen.getByTestId('composer-model-pill')
    expect(pill).toBeVisible()
    expect(pill.textContent?.trim().length).toBeGreaterThan(0)
    expect(pill.querySelector('.host-model-mark svg[aria-hidden="true"]')).toBeVisible()
    expect(pill).toHaveTextContent('GPT 6.2')
  })

  it('T5 菜单与底栏展示规整名字，过滤不可用项，切换后仍传原模型标识', async () => {
    const snapshot = makeV5Snapshot()
    snapshot.setup.modelId = 'codex-cli/gpt-6.2-sol'
    snapshot.setup.models = [
      { id: 'codex-cli/gpt-6.2-sol', provider: 'Codex CLI', label: 'codex-cli/gpt-6.2-sol（当前选择，未验证）', availability: 'Unverified' },
      { id: 'claude/opus-5.5', provider: 'Claude CLI', label: 'claude/opus-5.5', availability: 'Verified' },
      { id: 'codex/gpt-6-luna', provider: 'Codex CLI', label: 'GPT-6 Luna', availability: 'Unavailable' },
    ]
    const { sent } = renderV5(snapshot)
    const pill = screen.getByRole('button', { name: /模型与思考档位/ })
    expect(pill).toHaveTextContent(/^GPT 6\.2 Sol$/)
    fireEvent.click(pill)
    const menu = screen.getByTestId('composer-model-menu')
    expect(within(menu).queryByRole('option', { name: /Luna/i })).toBeNull()
    expect(within(menu).getByRole('option', { name: /GPT 6\.2 Sol/ })).toBeEnabled()
    fireEvent.click(within(menu).getByRole('option', { name: /Claude Opus 5\.5/ }))
    expect(pill).toHaveTextContent('Claude Opus 5.5')
    const input = screen.getByRole('textbox', { name: '主持输入' })
    fireEvent.change(input, { target: { value: '测试输入' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(sent).toContainEqual(expect.objectContaining({
      command: 'host.send', payload: expect.objectContaining({ modelId: 'claude/opus-5.5' }),
    }))
  })

  it('T5 对断开的未知模型不外露配置标识', () => {
    const snapshot = makeV5Snapshot()
    snapshot.setup.modelId = 'internal-endpoint/private-model'
    snapshot.setup.models = []
    renderV5(snapshot)
    const pill = screen.getByTestId('composer-model-pill')
    expect(pill).toHaveTextContent('当前模型')
    expect(pill).not.toHaveTextContent(/internal|private|-/)
  })

  it('P3 主持台使用公开背景，调到零后原画消失，退出后焦点可返回', () => {
    const snapshot = makeV5Snapshot()
    snapshot.session.publicCoverHash = 'd'.repeat(64)
    renderV5(snapshot)
    const toggle = screen.getByRole('button', { name: '背景画面浓淡' })
    const image = () => document.querySelector('img[src="/public-cover/' + snapshot.session.publicCoverHash + '"]')
    expect(image()).toBeVisible()
    fireEvent.click(toggle)
    const slider = screen.getByRole('slider', { name: '主持背景画面浓淡' })
    expect(slider).toHaveFocus()
    fireEvent.change(slider, { target: { value: '0' } })
    expect(image()).toBeNull()
    expect(slider).toHaveAttribute('aria-valuetext', '已关闭')
    fireEvent.change(slider, { target: { value: '60' } })
    expect(image()).toBeVisible()
    fireEvent.keyDown(slider, { key: 'Escape' })
    expect(toggle).toHaveFocus()
    localStorage.clear()
  })

  it('V5 仅主持活跃局接入公开色板，未选与退局不残留上一局的色调', () => {
    const { dark, light } = JSON.parse(readFileSync('../../design/tokens/runtime-presets.json', 'utf8'))[1].themes
    const snapshot = makeV5Snapshot()
    const bg = () => document.documentElement.style.getPropertyValue('--bg')
    const original = bg()
    snapshot.session.paletteOverrides = { dark, light }
    renderV5(snapshot)
    expect(bg()).toBe(dark.bg)
    const appShell = screen.getByTestId('production-app')
    expect(appShell.style.getPropertyValue('--bg')).toBe(dark.bg)
    expect(appShell.style.getPropertyValue('--pop')).toBe(dark.panel)
    expect(appShell.style.getPropertyValue('--veil')).toMatch(/^\d+,\d+,\d+$/)
    cleanup()
    expect(bg()).toBe(original)
    // 备场（Prepared）同样跟随当前剧本封面色板，不写死深绿
    const prepared = makeV5Snapshot()
    prepared.session.state = 'Prepared'
    prepared.session.paletteOverrides = { dark, light }
    renderV5(prepared)
    expect(screen.getByTestId('production-app').style.getPropertyValue('--bg')).toBe(dark.bg)
    expect(screen.getByTestId('production-app').style.getPropertyValue('--pop')).toBe(dark.panel)
    cleanup()
    snapshot.setup.lightTheme = true
    renderV5(snapshot)
    expect(bg()).toBe(light.bg)
    expect(screen.getByTestId('production-app').style.getPropertyValue('--bg')).toBe(light.bg)
    expect(screen.getByTestId('production-app').style.getPropertyValue('--pop')).toBe(light.panel)
    cleanup()
    snapshot.page = 'settings'
    renderV5(snapshot)
    expect(bg()).toBe(original)
    cleanup()
    snapshot.page = 'host'
    snapshot.session.hasSession = false
    renderV5(snapshot)
    expect(bg()).toBe(original)
  })

  it('P2 过滤旧存档恢复系统消息，运维状态改为右上角 3 秒自动淡出 Toast', () => {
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
    expect(oldRow).not.toBeNull()
    expect(within(oldRow).getByTestId('current-speech-sentence')).toHaveTextContent('每位玩家面前各放一份线索。')
    expect(within(oldRow).getByRole('button', { name: '停止朗读' })).toBeInTheDocument()

    // 当前最新字幕区展示 m-now，朗读条提供停止控制
    const nowRow = document.querySelector('[data-msg-id="m-now"]') as HTMLElement
    expect(nowRow).toHaveAttribute('data-testid', 'current-subtitle')
    const stopBtn = screen.getByTestId('host-speech-wave')
    expect(stopBtn).toBeInTheDocument()

    // 停止朗读可点击
    fireEvent.click(stopBtn)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })

    // 模拟上滑离开底部
    const chatScroll = screen.getByTestId('chat-scroll')
    Object.defineProperty(chatScroll, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(chatScroll, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(chatScroll, 'scrollTop', { value: 100, writable: true, configurable: true })
    fireEvent.scroll(chatScroll)

    expect(screen.getByTestId('scroll-to-speaking')).toHaveTextContent('第一环重播中')
    const backLatest = screen.getByTestId('scroll-to-bottom')
    expect(backLatest).toHaveTextContent('回到最新')
    expect(backLatest.textContent).not.toMatch(/[✓✔→←›↑↓]/)
  })

  it.each([
    ['bgm-1', 'bgm-2'], ['bgm-2', 'bgm-1'], [null, 'bgm-1'],
  ] as const)('配乐下一首按曲库顺序切换并回绕（当前 %s）', (current, next) => {
    const snapshot = makeV5Snapshot()
    snapshot.host.currentBgmId = current
    snapshot.host.currentBgmName = null
    const { sent } = renderV5(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '下一首' }))
    expect(sent).toEqual([{ command: 'host.select-bgm', payload: { trackId: next } }])
  })

  it('仅一首时不重播当前曲目，无曲库时仍可暂停且不暴露无效操作', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.bgmTracks = snapshot.host.bgmTracks?.slice(0, 1)
    const { sent } = renderV5(snapshot)
    const next = screen.getByRole('button', { name: '下一首' })
    expect(next).toBeDisabled()
    fireEvent.click(next)
    expect(sent).toHaveLength(0)
    cleanup()
    snapshot.host.bgmTracks = []
    renderV5(snapshot)
    expect(screen.queryByRole('button', { name: '下一首' })).toBeNull()
    expect(screen.getByRole('button', { name: '暂停背景音乐' })).toBeEnabled()
  })

  it('左弹 BGM 曲库 Popover 支持切歌及 Esc / 外部点击关闭', async () => {
    const snapshot = makeV5Snapshot()
    const { sent } = renderV5(snapshot)

    const bgmStrip = screen.getByTestId('bgm-channel-strip')
    expect(within(bgmStrip).queryByRole('combobox')).toBeNull()

    fireEvent.keyDown(within(bgmStrip).getByTestId('bgm-list-toggle'), { key: 'Enter' })
    const pop = screen.getByTestId('bgm-popover')
    expect(pop).toBeVisible()

    fireEvent.keyDown(pop, { key: 'Escape' })
    expect(screen.queryByTestId('bgm-popover')).toBeNull()

    fireEvent.keyDown(within(bgmStrip).getByTestId('bgm-list-toggle'), { key: 'Enter' })
    expect(screen.getByTestId('bgm-popover')).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('bgm-popover')).toBeNull()

    fireEvent.keyDown(within(bgmStrip).getByTestId('bgm-list-toggle'), { key: 'Enter' })
    fireEvent.click(within(screen.getByTestId('bgm-popover')).getByRole('menuitemradio', { name: /Spring Thaw/ }))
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
    const oldBtn = within(oldRow).getByRole('button', { name: '重播这一段' })
    expect(oldRow.lastElementChild).toBe(oldBtn)
    fireEvent.click(oldBtn)
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm-old' } })

    const nowRow = document.querySelector('[data-msg-id="m-now"]') as HTMLElement
    expect(within(nowRow).getByTestId('current-speech-sentence')).toHaveTextContent('随后再发角色本。')
    const nowStop = screen.getByTestId('host-speech-wave')
    fireEvent.click(nowStop)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it('旧快照不显示待发或发放按钮，保留公开材料与揭晓操作', () => {
    let listener: (() => void) | undefined
    const initial = makeV5Snapshot()
    initial.session = {
      ...initial.session,
      pendingMaterials: ['待发线索A'],
      releasedMaterials: ['已发线索1', '已发线索2', '已发线索3'],
      actions: [
        ...initial.session.actions,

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

    expect(screen.queryByRole('button', { name: '发放材料' })).toBeNull()
    expect(screen.queryByText('待发线索A')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /看已公开的 3 项线索/ }))
    expect(screen.getByText('已发线索1')).toBeVisible()
    expect(screen.getByText('已发线索2')).toBeVisible()
    expect(screen.getByText('已发线索3')).toBeVisible()

    const done = makeV5Snapshot()
    done.session = {
      ...done.session,
      revision: 2,
      pendingMaterials: [],
      releasedMaterials: ['已发线索1', '已发线索2', '已发线索3', '待发线索A'],
    }
    current = done
    act(() => { listener?.() })

    expect(screen.getByText('待发线索A')).toBeVisible()
  })

  it('PC 06 主持主控台线索卡区不渲染孤立计数数字且保留全部真实场控入口', async () => {
    const released = ['线索1', '线索2', '线索3', '线索4', '线索5', '线索6']
    const snapshot = makeV5Snapshot()
    snapshot.session = {
      ...snapshot.session,
      releasedMaterials: released,
      releasedMaterialImages: released.map((materialId, index) => ({
        materialId,
        imageUrl: `/public-card-image/${'0'.repeat(63)}${index}`,
      })),
      actions: [
        { command: 'session.advance', label: '进入下一环', enabled: true },
        { command: 'session.revert', label: '退回上一环', enabled: true },
        { command: 'session.pause-resume', label: '暂停本局', enabled: true },
      ],
    }
    snapshot.host = {
      ...snapshot.host,
      currentBgmId: 'bgm-1',
      currentBgmName: 'Cruel night',
      bgmPaused: false,
      bgmMuted: false,
      bgmVolume: 70,
      canToggleBgmMute: true,
      bgmTracks: [{ id: 'bgm-1', title: 'Cruel night', phaseTitle: '序章' }],
    }

    renderV5(snapshot)
    const scene = document.querySelector('[data-live-scene="host"]')
    expect(scene).not.toBeNull()

    const clueStrip = screen.getByRole('button', { name: '看已公开的 6 项线索' })
    expect(clueStrip.querySelector('b')).toBeNull()
    expect(clueStrip.textContent?.trim()).toBe('')
    expect(clueStrip.querySelectorAll('img')).toHaveLength(6)

    // 保留全部真实主控台入口：BGM、朗读播控、流程推进、本局记录抽屉
    expect(screen.getByTestId('bgm-channel-strip')).toBeTruthy()
    expect(screen.getByTestId('bgm-play-toggle')).toBeTruthy()
    expect(screen.getByTestId('flow-cta')).toBeTruthy()
    expect(screen.getByTestId('catalog-pill')).toBeTruthy()
    expect(screen.getByRole('button', { name: '本局记录' })).toBeTruthy()

    fireEvent.click(clueStrip)
    expect(screen.getByRole('heading', { name: /已公开的线索/ })).toBeTruthy()
  })
})

it('A5 已入座但没有在线管理员时禁止开局，电脑可从座位授权', async () => {
  const snapshot = makeV5Snapshot()
  snapshot.session.state = 'Prepared'
  snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
  snapshot.tablet = {
    ...snapshot.tablet!, joinedRoles: ['甲'],
    seats: [{ roleId:'r1', name:'甲', joined:true, holding:false, image:null, online:true, device:'设备一', admin:false }],
    devices: [{ id:'d1', label:'设备一', roleName:'甲', online:true, admin:false }],
  }
  const { sent } = renderV5(snapshot)
  expect(screen.getByTestId('prep-start')).toBeDisabled()
  expect(screen.getByTestId('prep-hint')).toHaveTextContent('先点一个座位，选一位管理员')
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:/设为管理员/}))})
  expect(sent).toContainEqual(expect.objectContaining({ command:'tablet.edit', payload:expect.objectContaining({operation:'device-admin',row:0,desired:true}) }))
})

it('A5 纯电脑开局不需要管理员', () => {
  const snapshot = makeV5Snapshot()
  snapshot.session.state = 'Prepared'
  snapshot.session.actions = [{command:'session.start', label:'开始本局', enabled:true}]
  snapshot.tablet = {...snapshot.tablet!, joinedRoles:[], seats:[], devices:[]}
  renderV5(snapshot)
  expect(screen.getByTestId('prep-start')).toBeEnabled()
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
  const panel=screen.getByTestId('prep-start').closest('section') as HTMLElement
  expect(panel).not.toBeNull()
  expect(Array.from(panel.querySelectorAll('.seat-name'),x=>x.textContent)).toEqual(['甲','乙','丙','丁','戊'])
  expect(Array.from(panel.querySelectorAll('[data-state]'),x=>x.getAttribute('data-state'))).toEqual(
    full?Array(5).fill('lit'):['unlit','lit','charging','lit','unlit'])
  expect(sent.some(x=>x.command==='session.start')).toBe(false)
  expect(screen.getByTestId('prep-start')).toBeEnabled()
  await act(async()=>{fireEvent.click(screen.getByTestId('prep-start'))})
  expect(sent.filter(x=>x.command==='session.start')).toHaveLength(1)
})

it('PC 05：开局入座展示棋盘人物底图，宿主未提供二维码图片时按真实连接地址动态生成二维码', () => {
  const snapshot = makeV5Snapshot()
  snapshot.session.state = 'Prepared'
  snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
  snapshot.tablet = {
    ...snapshot.tablet!,
    running: true,
    qrCodeDataUrl: null,
    selectedAddress: 'http://192.168.1.108:5188/',
    localUrl: 'http://127.0.0.1:5188/',
    joinedRoles: [],
    seats: [],
    devices: [],
  }
  renderV5(snapshot)

  const backdrop = screen.getByTestId('prep-backdrop')
  expect(backdrop.style.backgroundImage).toMatch(/url\(/)

  const qrButton = screen.getByTestId('prep-qr')
  expect(qrButton.className).toContain('qr')
  const dynamicSvg = qrButton.querySelector('[data-testid="dynamic-qr-svg"]')
  expect(dynamicSvg).not.toBeNull()
  expect(Number(dynamicSvg?.getAttribute('data-qr-size'))).toBeGreaterThanOrEqual(21)

  fireEvent.click(qrButton)
  const pairingDialog = screen.getByTestId('pairing-pane')
  expect(pairingDialog.querySelector('[data-testid="dynamic-qr-svg"]')).not.toBeNull()

  cleanup()
  const hostQrSnapshot = makeV5Snapshot()
  hostQrSnapshot.session.state = 'Prepared'
  hostQrSnapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
  hostQrSnapshot.tablet = {
    ...hostQrSnapshot.tablet!,
    running: true,
    qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    selectedAddress: 'http://192.168.1.108:5188/',
    joinedRoles: [],
    seats: [],
    devices: [],
  }
  renderV5(hostQrSnapshot)
  const img = screen.getByTestId('prep-qr').querySelector('img')
  expect(img?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
})
