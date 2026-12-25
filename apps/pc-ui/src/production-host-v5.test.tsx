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

describe('PC 主持台 v3 整页接线与降噪', () => {
  it('顶栏收净并保留全部环节目录、暂停、这一局入口，模型选择器位于底部输入栏', () => {
    const snapshot = makeV5Snapshot()
    renderV5(snapshot)

    expect(screen.getByTestId('v3-host')).toBeVisible()
    expect(screen.getByRole('button', { name: '全部环节目录' })).toHaveTextContent('开场交流')
    expect(screen.getByRole('button', { name: '暂停本局' })).toBeVisible()
    expect(screen.getByRole('button', { name: '这一局' })).toBeVisible()
    expect(screen.getByRole('button', { name: /主持模型/ })).toHaveTextContent('GPT 6.2')

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    expect(screen.getByRole('log', { name: '说过的话' })).toBeVisible()
  })

  it('T5 主持页底部保留模型选择入口并展示模型名', () => {
    const snapshot = makeV5Snapshot()
    renderV5(snapshot)
    const pill = screen.getByRole('button', { name: /主持模型/ })
    expect(pill).toBeVisible()
    expect(pill.textContent?.trim().length).toBeGreaterThan(0)
    expect(pill.querySelector('svg[aria-hidden="true"]')).toBeVisible()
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
    const pill = screen.getByRole('button', { name: /主持模型/ })
    expect(pill).toHaveTextContent(/^GPT 6\.2 Sol$/)
    fireEvent.click(pill)
    const menu = screen.getByRole('dialog', { name: '主持模型' })
    expect(within(menu).queryByRole('button', { name: /Luna/i })).toBeNull()
    expect(within(menu).getByRole('button', { name: /GPT 6\.2 Sol/ })).toBeEnabled()
    fireEvent.click(within(menu).getByRole('button', { name: /Claude Opus 5\.5/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(pill).toHaveTextContent('Claude Opus 5.5')
    const input = screen.getByRole('textbox', { name: '对主持人说' })
    fireEvent.change(input, { target: { value: '测试输入' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(sent).toContainEqual(expect.objectContaining({
      command: 'host.send', payload: expect.objectContaining({ modelId: 'claude/opus-5.5' }),
    }))
  })

  it('额度自动切换后菜单显示新模型，手动点回原模型时发送原模型标识', async () => {
    const snapshot = makeV5Snapshot()
    snapshot.setup.modelId = 'codex/gpt-6.2-sol'
    snapshot.host.activeModelId = 'claude/opus-5.5'
    snapshot.setup.models = [
      { id: 'codex/gpt-6.2-sol', provider: 'Codex CLI', label: 'GPT 6.2 Sol', availability: 'Verified' },
      { id: 'claude/opus-5.5', provider: 'Claude CLI', label: 'Claude Opus 5.5', availability: 'Verified' },
    ]
    const { sent } = renderV5(snapshot)
    const pill = screen.getByRole('button', { name: /主持模型/ })
    expect(pill).toHaveTextContent('Claude Opus 5.5')

    const input = screen.getByRole('textbox', { name: '对主持人说' })
    fireEvent.change(input, { target: { value: '沿用回退模型' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(sent).toContainEqual(expect.objectContaining({
      command: 'host.send', payload: expect.objectContaining({ modelId: 'claude/opus-5.5' }),
    }))

    fireEvent.click(pill)
    const menu = screen.getByRole('dialog', { name: '主持模型' })
    fireEvent.click(within(menu).getByRole('button', { name: /GPT 6\.2 Sol/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(pill).toHaveTextContent('GPT 6.2 Sol')
    fireEvent.change(input, { target: { value: '手动切回原模型' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(sent).toContainEqual(expect.objectContaining({
      command: 'host.send', payload: expect.objectContaining({ modelId: 'codex/gpt-6.2-sol' }),
    }))
  })

  it('T5 对断开的未知模型不外露配置标识', () => {
    const snapshot = makeV5Snapshot()
    snapshot.setup.modelId = 'internal-endpoint/private-model'
    snapshot.setup.models = []
    renderV5(snapshot)
    const pill = screen.getByRole('button', { name: /主持模型/ })
    expect(pill).toHaveTextContent('当前模型')
    expect(pill).not.toHaveTextContent(/internal|private|-/)
  })

  it('P3 主持台使用公开背景，调到零后原画消失，退出后焦点可返回', () => {
    const snapshot = makeV5Snapshot()
    snapshot.session.publicCoverHash = 'd'.repeat(64)
    renderV5(snapshot)
    const artDiv = () => document.querySelector('.v3 > .art') as HTMLElement | null
    expect(artDiv()).not.toBeNull()
    expect(artDiv()?.style.backgroundImage).toContain('/public-cover/' + snapshot.session.publicCoverHash)

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const slider = screen.getByRole('slider', { name: '背景画面浓淡' })
    fireEvent.change(slider, { target: { value: '0' } })
    expect(artDiv()).toBeNull()
    fireEvent.change(slider, { target: { value: '60' } })
    expect(artDiv()).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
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

  it('P2 运维状态展示右上角 3 秒自动淡出 Toast，本局记录保留完整对话', () => {
    vi.useFakeTimers()
    const snapshot = makeV5Snapshot()
    snapshot.host.status = '已恢复「请将我深埋」进度至「开场交流」。'
    renderV5(snapshot)

    const toast = screen.getByTestId('host-toast')
    expect(toast).toHaveTextContent('已恢复「请将我深埋」进度至「开场交流」。')
    expect(toast).not.toHaveClass('is-fading')

    act(() => vi.advanceTimersByTime(2750))
    expect(screen.getByTestId('host-toast')).toHaveClass('is-fading')

    act(() => vi.advanceTimersByTime(300))
    expect(screen.queryByTestId('host-toast')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logScroll = screen.getByRole('log', { name: '说过的话' })
    expect(logScroll).toHaveTextContent('第一环 · 开场布置')
    expect(logScroll).toHaveTextContent('小野可可')
  })

  it('按 speakingMessageId 精准展示正在朗读的句子进度并支持停止朗读', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.speakingMessageId = 'm-old'
    snapshot.host.currentSpeechSentenceIndex = 1
    snapshot.host.currentSpeechSentenceText = '每位玩家面前各放一份线索。'
    snapshot.host.currentSpeechSentenceStart = '请先摆放简介海报。'.length
    const { sent } = renderV5(snapshot)

    const say = document.querySelector('[data-testid="v3-host"] .say') as HTMLElement
    expect(say).not.toBeNull()
    expect(say.textContent).toContain('请先摆放简介海报。')
    expect(say.textContent).toContain('每位玩家面前各放一份线索。')

    const stopBtn = screen.getByRole('button', { name: '停止朗读' })
    expect(stopBtn).toBeInTheDocument()
    fireEvent.click(stopBtn)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it.each([
    ['bgm-1', 'bgm-2'], ['bgm-2', 'bgm-1'],
  ] as const)('配乐下一首按曲库顺序切换并回绕（当前 %s）', (current, next) => {
    const snapshot = makeV5Snapshot()
    snapshot.host.currentBgmId = current
    snapshot.host.currentBgmName = null
    const { sent } = renderV5(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    fireEvent.click(screen.getByRole('button', { name: '下一首' }))
    expect(sent).toEqual([{ command: 'host.select-bgm', payload: { trackId: next } }])
  })

  it('仅一首时不展示下一首，无曲库时不暴露无效切歌操作', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.bgmTracks = snapshot.host.bgmTracks?.slice(0, 1)
    renderV5(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    expect(screen.queryByRole('button', { name: '下一首' })).toBeNull()
    cleanup()
    snapshot.host.bgmTracks = []
    renderV5(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    expect(screen.queryByRole('button', { name: '下一首' })).toBeNull()
    expect(screen.getByText('这本没有配乐')).toBeVisible()
  })

  it('BGM 曲目面板支持切歌及 Esc / 外部点击关闭', async () => {
    const snapshot = makeV5Snapshot()
    const { sent } = renderV5(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))

    const pop = screen.getByRole('dialog', { name: '曲目' })
    expect(pop).toBeVisible()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '曲目' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    expect(screen.getByRole('dialog', { name: '曲目' })).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 0))
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: '曲目' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: '曲目' })).getByRole('button', { name: /Spring Thaw/ }))
    expect(sent).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-2' } })
  })

  it('当前主持台词朗读中可停止，历史主持消息可在本局记录中重播', () => {
    const snapshot = makeV5Snapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.speakingMessageId = 'm-now'
    snapshot.host.currentSpeechSentenceIndex = 1
    snapshot.host.currentSpeechSentenceText = '随后再发角色本。'
    snapshot.host.currentSpeechSentenceStart = '先聊聊各自的线索。'.length
    const { sent } = renderV5(snapshot)

    const nowStop = screen.getByRole('button', { name: '停止朗读' })
    fireEvent.click(nowStop)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logScroll = screen.getByRole('log', { name: '说过的话' })
    const replayButtons = within(logScroll).getAllByRole('button', { name: /重播/ })
    fireEvent.click(replayButtons[0])
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm-old' } })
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

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: /已公开的线索/ }))
    const dialog = screen.getByRole('dialog', { name: '已公开的线索' })
    expect(within(dialog).getByText('已发线索1')).toBeVisible()
    expect(within(dialog).getByText('已发线索2')).toBeVisible()
    expect(within(dialog).getByText('已发线索3')).toBeVisible()

    const done = makeV5Snapshot()
    done.session = {
      ...done.session,
      revision: 2,
      pendingMaterials: [],
      releasedMaterials: ['已发线索1', '已发线索2', '已发线索3', '待发线索A'],
    }
    current = done
    act(() => { listener?.() })

    expect(within(screen.getByRole('dialog', { name: '已公开的线索' })).getByText('待发线索A')).toBeVisible()
  })

  it('PC 06 主持主控台保留全部真实场控入口：BGM、朗读播控、流程推进、全部环节目录与本局记录', async () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
    try {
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
      expect(screen.getByTestId('v3-host')).toBeVisible()
      expect(screen.getByRole('button', { name: '全部环节目录' })).toBeTruthy()
      expect(screen.getByRole('button', { name: '本局记录' })).toBeTruthy()
      expect(screen.getByRole('button', { name: /按住进入单独搜证/ })).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: '曲目' }))
      expect(screen.getByRole('dialog', { name: '曲目' })).toBeTruthy()
      expect(screen.getByRole('button', { name: '停下音乐' })).toBeTruthy()
      fireEvent.keyDown(document, { key: 'Escape' })

      fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
      fireEvent.click(screen.getByRole('button', { name: /已公开的线索/ }))
      expect(screen.getByRole('heading', { name: /已公开的线索/ })).toBeTruthy()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true })
    }
  })
})

function lobbySnapshot(seats: NonNullable<PcShellSnapshot['tablet']>['seats'], devices: NonNullable<PcShellSnapshot['tablet']>['devices'] = []) {
  const snapshot = makeV5Snapshot()
  snapshot.session.state = 'Prepared'
  snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
  snapshot.tablet = { ...snapshot.tablet!, seats, devices, joinedRoles: (seats ?? []).filter(s => s.joined).map(s => s.name) }
  return snapshot
}
const holdFor = async (button: HTMLElement) => {
  fireEvent.pointerDown(button, { button: 0 })
  await act(async () => { await new Promise(done => setTimeout(done, 1000)) })
}

it('有人入座但没有在线管理员时不能开局，电脑可从座位授权', async () => {
  const { sent } = renderV5(lobbySnapshot(
    [{ roleId: 'r1', name: '甲', joined: true, holding: false, image: null, online: true, device: '设备一', admin: false }],
    [{ id: 'd1', label: '设备一', roleName: '甲', online: true, admin: false }],
  ))
  expect(screen.getByRole('button', { name: /^按住开始/ })).toBeDisabled()
  expect(screen.getByText('选一位管理员')).toBeTruthy()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '把甲设为管理员' })) })
  expect(sent).toContainEqual(expect.objectContaining({ command: 'tablet.edit', payload: expect.objectContaining({ operation: 'device-admin', row: 0, desired: true }) }))
})

it('没有平板时电脑可以直接开局', () => {
  renderV5(lobbySnapshot([]))
  expect(screen.getByRole('button', { name: /^按住开始/ })).toBeEnabled()
})

it.each([false, true])('座位按原来的顺序排，人齐了也不会自己开局，按住才开（人齐 %s）', async full => {
  const { sent } = renderV5(lobbySnapshot(['甲', '乙', '丙', '丁', '戊'].map((name, i) => ({
    roleId: 'r' + i, name, joined: full || i === 1 || i === 3, holding: !full && i === 2,
    image: null, online: full || i === 1, device: i === 1 ? '设备乙' : null, admin: i === 1,
  }))))
  const seats = [...screen.getByRole('list', { name: '座位' }).children].map(li => li.getAttribute('aria-label'))
  expect(seats).toEqual(full
    ? ['甲，已入座', '乙，已入座', '丙，已入座', '丁，已入座', '戊，已入座']
    : ['甲，还空着', '乙，已入座', '丙，正在入座', '丁，断开了', '戊，还空着'])
  const start = screen.getByRole('button', { name: /^按住开始/ })
  fireEvent.click(start)
  expect(sent.some(x => x.command === 'session.start')).toBe(false)
  await holdFor(start)
  expect(sent.filter(x => x.command === 'session.start')).toHaveLength(1)
})

it('入座页的二维码：有现成图片就用图片，没有就按真实地址生成；点它打开连接平板', () => {
  const live = { running: true, selectedAddress: 'http://192.168.1.108:5188/', localUrl: 'http://127.0.0.1:5188/' }
  const own = lobbySnapshot([])
  own.tablet = { ...own.tablet!, ...live, qrCodeDataUrl: null }
  renderV5(own)
  const code = screen.getByRole('button', { name: '放大二维码' })
  expect(code.querySelector('[data-testid="dynamic-qr-svg"]')).not.toBeNull()
  fireEvent.click(code)
  expect(screen.getByRole('dialog', { name: '连接平板' }).querySelector('[data-testid="dynamic-qr-svg"]')).not.toBeNull()

  cleanup()
  const given = lobbySnapshot([])
  given.tablet = { ...given.tablet!, ...live, qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }
  renderV5(given)
  expect(screen.getByRole('button', { name: '放大二维码' }).querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
})
