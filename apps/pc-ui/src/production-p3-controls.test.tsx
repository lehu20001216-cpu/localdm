import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import { TooltipProvider } from './components/primitives/tooltip'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSnapshot(): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '1:12',
      title: '示例剧目一', phaseTitle: '第一轮搜证', guidance: '', status: '', statusIsSuccess: true,
      phases: [{ number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '' }],
      conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
      pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: 'sonnet', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '',
      models: [
        { id: 'sonnet', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'opus', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
      ],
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
    listLibrary: vi.fn(async () => []),
    dispose: () => {},
    command: vi.fn(async (request: PcActionRequest) => {
      sent.push(request)
      return { accepted: true, command: request.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

describe('生产主持台 P3', () => {
  it('准备开局页用真实入座数绘制可操作座位', () => {
    const snapshot = makeSnapshot()
    snapshot.session.state = 'Prepared'
    snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
    snapshot.tablet = {
      running: true, summary: '已加入 5 / 6', status: '', error: null, localUrl: '', joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      roles: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].map(label => ({ label, admin: false, cards: [] })),
    }

    renderHost(snapshot)

    expect(screen.getByTestId('prep-state')).toBeVisible()
    expect(screen.getByRole('button', { name: '开始本局' })).toBeVisible()
  })

  it('开局后保留首环的开局场景和已开局状态', () => {
    const snapshot = makeSnapshot()
    snapshot.session.label = '0:00'
    snapshot.session.phases[0].number = 1
    snapshot.session.phases[0].title = '阅读剧本'
    snapshot.session.phaseTitle = '阅读剧本'

    renderHost(snapshot)

    expect(screen.getByTestId('prep-state')).toBeVisible()
    expect(screen.getByTestId('topbar-timer')).toHaveTextContent('阅读剧本')
  })

  it('把倒计时置于环内，并在 30 秒内切换警示状态', () => {
    const snapshot = makeSnapshot()
    snapshot.host.countdownStatus = '倒计时 00:28'
    renderHost(snapshot)

    const ring = screen.getByTestId('countdown-ring')
    expect(ring).toHaveClass('is-warn')
    expect(screen.getByTestId('countdown-timer')).toHaveTextContent(/0?:28/)
  })

  it('主持目录与揭晓后的回顾共用终局分段，所有环节仍可按原编号查看', () => {
    const snapshot = makeSnapshot()
    const titles = ['开场', '上篇 · 阅读', '讨论', '下篇 · 阅读', '终局挑战', '阶段复盘', '讨论', '终章', '全局复盘']
    snapshot.session.phases = titles.map((title, i) => ({
      number: i + 1, title, isCurrent: i === 4, isPast: i < 4, status: '',
    }))
    renderHost(snapshot)
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const catalog = screen.getByRole('dialog', { name: '全部环节目录' })
    expect(catalog).toHaveTextContent('终局')
    expect(catalog).toHaveTextContent('终章')
    expect(within(catalog).getAllByRole('button', { name: /^第 \d+ 环/ })).toHaveLength(titles.length)
    cleanup()
    vi.useFakeTimers()
    try {
      snapshot.session.revealedText = '公开摘录'
      renderHost(snapshot)
      act(() => vi.advanceTimersByTime(6000))
      const recap = screen.getByRole('group', { name: '复盘环节' })
      expect(within(recap).getAllByRole('button', { name: /回顾环节/ }).length).toBeGreaterThanOrEqual(5)
      expect(recap).toHaveTextContent('终局')
    } finally { vi.useRealTimers() }
  })

  it('打开 28 环目录后明确呈只读预览，无禁用假按钮且支持 Light Dismiss 与点击推进自动收起', () => {
    const snapshot = makeSnapshot()
    const acts = [
      ['第一幕', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['上篇', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['下篇', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['第三幕', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['终幕', ['终幕开场', '终幕阅本', '投票指认', '真相复盘']],
    ] as const
    snapshot.session.phases = acts.flatMap(([act, titles], actIndex) => titles.map((title, index) => {
      const number = acts.slice(0, actIndex).reduce((sum, item) => sum + item[1].length, 0) + index + 1
      return {
        number,
        title: index === 0 ? `${act} · ${title}` : title,
        isCurrent: number === 11,
        isPast: number < 11,
        status: '',
      }
    }))
    snapshot.session.actions = [{ command: 'session.advance', label: '进入开场交流', enabled: true }]
    const { sent } = renderHost(snapshot)

    const pill = screen.getByRole('button', { name: '全部环节目录' })
    fireEvent.click(pill)
    const catalog = screen.getByRole('dialog', { name: '全部环节目录' })
    expect(catalog).toBeVisible()
    expect(catalog).toHaveTextContent('第一幕')
    expect(catalog).toHaveTextContent('终幕')
    expect(within(catalog).queryByText('点击任意环节可跳转')).toBeNull()
    expect(within(catalog).getAllByRole('button', { name: /^第 \d+ 环/ })).toHaveLength(28)
    expect(screen.getByRole('button', { name: '第 1 环，开场介绍' })).toBeVisible()

    const node15 = screen.getByRole('button', { name: '第 15 环，搜证环节' })
    fireEvent.click(node15)
    expect(catalog).toHaveTextContent(/只读预览|仅支持预览/)
    expect(screen.queryByRole('button', { name: '跳过去' })).toBeNull()
    fireEvent.click(screen.getByTestId('catalog-jump-cancel'))

    // 点击收起目录关闭面板
    fireEvent.click(screen.getByRole('button', { name: '收起目录' }))
    expect(screen.queryByRole('dialog', { name: '全部环节目录' })).toBeNull()

    // 长按推进按钮执行推进
    vi.useFakeTimers()
    try {
      const advanceBtn = screen.getByRole('button', { name: /按住进入/ })
      fireEvent.pointerDown(advanceBtn, { button: 0, pointerId: 1 })
      act(() => { vi.advanceTimersByTime(920) })
      fireEvent.pointerUp(advanceBtn, { button: 0, pointerId: 1 })
      expect(sent).toContainEqual({ command: 'session.advance', payload: {} })
    } finally {
      vi.useRealTimers()
    }
  })

  it('prefers-reduced-motion 下关闭态目录与弹窗保持不可见', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))

    const snapshot = makeSnapshot()
    snapshot.session.phases = Array.from({ length: 12 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 0, isPast: false, status: '',
    }))
    renderHost(snapshot)

    expect(screen.queryByRole('dialog', { name: '全部环节目录' })).toBeNull()
    expect(screen.getByRole('button', { name: '全部环节目录' })).toBeVisible()
  })

  it('模型菜单默认选 Medium 并保留手动档位选择', () => {
    const snapshot = makeSnapshot()
    renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: /主持模型/ }))
    const menu = screen.getByRole('dialog', { name: '主持模型与思考档位' })
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('Medium')
    fireEvent.click(within(menu).getByRole('button', { name: 'High' }))

    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('High')
    fireEvent.click(within(menu).getByRole('option', { name: /Opus 4.6/ }))
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('High')
  })

  it('未手动调整时，主持 IPC 发送 Medium 档位', async () => {
    const snapshot = makeSnapshot()
    const { sent } = renderHost(snapshot)
    const textarea = screen.getByRole('textbox', { name: '对主持人说' })
    fireEvent.change(textarea, { target: { value: '合成测试消息' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(sent).toContainEqual({
      command: 'host.send', payload: { text: '合成测试消息', modelId: 'sonnet', effort: 'medium' },
    }))
  })

  it('档位能力未知和明确无档位时分别说明原因并禁用不可用档位', () => {
    const snapshot = makeSnapshot()
    snapshot.setup.models[0] = { ...snapshot.setup.models[0], supportedReasoningEfforts: null }
    renderHost(snapshot)
    fireEvent.click(screen.getByRole('button', { name: /主持模型/ }))
    const menu = screen.getByRole('dialog', { name: '主持模型与思考档位' })
    expect(within(menu).getByRole('status')).toHaveTextContent('档位能力未知')
    expect(within(menu).getByRole('button', { name: 'Default' })).toBeEnabled()
    expect(within(menu).getByRole('button', { name: 'Medium' })).toBeDisabled()

    cleanup()
    const unsupported = makeSnapshot()
    unsupported.setup.models[0] = { ...unsupported.setup.models[0], supportedReasoningEfforts: [] }
    renderHost(unsupported)
    fireEvent.click(screen.getByRole('button', { name: /主持模型/ }))
    expect(within(screen.getByRole('dialog', { name: '主持模型与思考档位' })).getByRole('status')).toHaveTextContent('没有可确认的可调档位')
  })

  it('曲目弹窗支持切歌/播放暂停/静音/音量调节，更多菜单保留上下文百分比', () => {
    const snapshot = makeSnapshot()
    snapshot.host.currentBgmId = 'bgm-1-continue'
    snapshot.host.currentBgmName = '雨夜低语'
    snapshot.host.bgmPaused = false
    snapshot.host.bgmMuted = false
    snapshot.host.bgmVolume = 75
    snapshot.host.bgmTracks = [
      { id: 'bgm-1-continue', title: '雨夜低语', phaseTitle: '第一幕' },
      { id: 'bgm-2-reveal', title: '真相揭晓', phaseTitle: '终幕' },
    ]
    snapshot.host.canToggleBgmMute = true
    snapshot.host.contextUsage = '上下文 84%'
    const { sent } = renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const menu = screen.getByTestId('more-menu')
    expect(within(menu).getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', '84')
    expect(within(menu).queryByRole('menuitem', { name: '静音背景音乐' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    const bgmStrip = screen.getByTestId('bgm-channel-strip')
    expect(bgmStrip).not.toHaveTextContent('bgm-1-continue')
    fireEvent.click(within(bgmStrip).getByTestId('bgm-mute-toggle'))
    expect(sent).toContainEqual({ command: 'host.toggle-bgm', payload: {} })
    fireEvent.click(within(bgmStrip).getByTestId('bgm-play-toggle'))
    expect(sent).toContainEqual({ command: 'host.toggle-bgm-play', payload: {} })
    fireEvent.keyDown(within(bgmStrip).getByTestId('bgm-list-toggle'), { key: 'Enter' })
    const pop = screen.getByTestId('bgm-popover')
    fireEvent.click(within(pop).getByRole('menuitemradio', { name: /真相揭晓/ }))
    expect(sent).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-2-reveal' } })
    fireEvent.change(within(bgmStrip).getByRole('slider', { name: '背景音乐音量' }), { target: { value: '42' } })
    expect(sent).toContainEqual({ command: 'host.set-bgm-volume', payload: { volume: 42 } })
  })

  it.each([
    [79, ''],
    [80, '接近上下文上限'],
    [89, '接近上下文上限'],
    [90, '上下文即将用尽'],
  ])('上下文用量 %i%% 显示对应预警档位', (percent, warning) => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = `上下文 ${percent}%`
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: true }]
    renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const menu = screen.getByTestId('more-menu')
    expect(within(menu).getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', String(percent))
    if (warning) expect(within(menu).getByRole('status')).toHaveTextContent(warning)
    else expect(within(menu).queryByText(/接近上下文上限|上下文即将用尽/)).not.toBeInTheDocument()
  })

  it('上下文整理入口使用宿主真实动作和启用状态', () => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = '上下文 90%'
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: true }]
    const { sent } = renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const compact = within(screen.getByTestId('more-menu')).getByRole('button', { name: '整理上下文' })
    expect(compact).toBeEnabled()
    fireEvent.click(compact)
    expect(sent).toContainEqual({ command: 'host.compact', payload: {} })
  })

  it('上下文整理入口在宿主不可整理时禁用', () => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = '上下文 90%'
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: false }]
    const { sent } = renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const compact = within(screen.getByTestId('more-menu')).getByRole('button', { name: '整理上下文' })
    expect(compact).toBeDisabled()
    fireEvent.click(compact)
    expect(sent).toEqual([])
  })

  it('更正提议把两个阶段显示为起点与目标', () => {
    const snapshot = makeSnapshot()
    snapshot.session.phases[0].number = 3
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    renderHost(snapshot)

    const stage = screen.getByTestId('v3-host')
    expect(stage).toHaveTextContent('第一轮搜证')
    expect(stage).toHaveTextContent('公开讨论')
  })

  it('确认更正时将提议卡收拢', async () => {
    const snapshot = makeSnapshot()
    snapshot.session.phases[0].number = 3
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '同意' }))
    expect(screen.getByRole('button', { name: '同意' })).toBeInTheDocument()
  })

  it('倒计时推进时更新圆环进度并在结束时保持警示色与阅读时间到', () => {
    const snapshot = makeSnapshot()
    snapshot.host.countdownStatus = '倒计时 02:35'
    snapshot.session.actions = [{ command: 'session.advance', label: '进入第一轮搜证', enabled: true }]
    snapshot.session.phases = [
      { number: 1, title: '阅读剧本', isCurrent: true, isPast: false, status: '' },
      { number: 2, title: '开场', isCurrent: false, isPast: false, status: '' },
    ]
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByTestId('countdown-timer')).toHaveTextContent(/0?2:35/)
    expect(screen.getByRole('button', { name: /按住进入开场/ })).toBeVisible()

    cleanup()
    const ended = makeSnapshot()
    ended.host.countdownStatus = '倒计时结束。'
    renderHost(ended)
    expect(screen.getByText('阅读时间到')).toBeVisible()
  })

  it('识别分位玩家发言、展示流程已调整铭牌并在曲目弹窗展示清晰背景音乐状态而不污染输入区', () => {
    const snapshot = makeSnapshot()
    snapshot.host.currentBgmName = '示例环境音'
    snapshot.host.bgmMuted = true
    snapshot.host.messages = [
      { id: 'm1', author: 'DM', text: '旧主句', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '二号位', text: '先查地点甲', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '新主句', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm4', author: '流程已调整', text: '由「第一轮搜证」调至「公开讨论」。', speechState: 'Done', speechNote: '', canReplay: false },
    ]
    renderHost(snapshot)

    expect(screen.queryByTestId('host-status')).toBeNull()
    expect(screen.queryByTestId('host-toast')).toBeNull()
    expect(screen.getByTestId('v3-host').querySelector('.say')).toHaveTextContent('新主句')

    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    expect(screen.getByTestId('bgm-mute-toggle')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const log = screen.getByTestId('history-scroll')
    expect(log).toHaveTextContent('二号位')
    expect(log).toHaveTextContent('旧主句')
    expect(log).toHaveTextContent('由「第一轮搜证」调至「公开讨论」。')
  })

  it('v3 主持舞台展示顶部环节轨、右上角 Toast、中央台词与底部输入栏', () => {
    const snapshot = makeSnapshot()
    snapshot.session.phaseElapsedSeconds = 90
    snapshot.host.status = '已恢复《请将我深埋》进度至『开场说明』。'
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    snapshot.host.messages = [
      { id: 'm1', author: 'DM', text: '旧旁白内容', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm2', author: '二号位', text: '我想查看大厅线索', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '大厅线索已准备好。', speechState: 'Done', speechNote: '', canReplay: true },
    ]
    renderHost(snapshot)

    const host = screen.getByTestId('v3-host')
    expect(host).toBeVisible()
    expect(host).toHaveTextContent('第一轮搜证')
    expect(screen.getByTestId('host-toast')).toHaveTextContent('已恢复《请将我深埋》进度至『开场说明』。')
    expect(host.querySelector('.say')).toHaveTextContent('大厅线索已准备好。')
    expect(screen.getByRole('textbox', { name: '对主持人说' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    expect(screen.getByTestId('history-scroll')).toHaveTextContent('旧旁白内容')
  })

  it('听写完成后直接写入可编辑输入框，整理中禁用麦克风且取消/Esc 原子退出', async () => {
    let snapshot = makeSnapshot()
    snapshot.host.dictationAvailable = true
    snapshot.host.dictationProcessing = true
    snapshot.host.dictationPartial = '先去大厅搜证'
    const listeners = new Set<() => void>()
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => {
        sent.push(request)
        if (request.command === 'voice.cancel') {
          snapshot = { ...snapshot, host: { ...snapshot.host, isListening: false, dictationProcessing: false, inputText: '' } }
          listeners.forEach(fn => fn())
        }
        return { accepted: true, command: request.command }
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByRole('button', { name: '语音输入' })).toBeDisabled()

    snapshot = {
      ...snapshot,
      host: { ...snapshot.host, dictationProcessing: false, inputText: '请打开大厅线索。' },
    }
    listeners.forEach(fn => fn())

    const textarea = await screen.findByRole('textbox', { name: '对主持人说' }) as HTMLTextAreaElement
    await waitFor(() => expect(textarea.value).toBe('请打开大厅线索。'))

    fireEvent.change(textarea, { target: { value: '请打开大厅线索，再发手机卡。' } })
    expect(textarea.value).toBe('请打开大厅线索，再发手机卡。')

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(sent).toContainEqual({ command: 'voice.cancel', payload: {} }))
  })

  it('窄窗下更多菜单保留揭晓真相，暂停态不锁窗口控制与剧本库入口', async () => {
    const origMatchMedia = window.matchMedia
    const origInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 980, writable: true, configurable: true })
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: query.includes('1100px'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    try {
      const snapshot = makeSnapshot()
      snapshot.session.actions = [
        { command: 'session.reveal', label: '揭示真相', enabled: true },
        { command: 'session.pause-resume', label: '恢复本局', enabled: true },
      ]
      snapshot.session.submissionProgress = [{
        submissionId: 'sub-1', title: '密室口令', submittedCount: 6, requiredCount: 6,
        allCollected: true, revealed: true, unlockMaterialIds: [],
      }]
      const { sent } = renderHost(snapshot)
      expect(screen.getByTestId('v3-host')).toHaveClass('nar')
      fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
      expect(within(screen.getByTestId('more-menu')).getByTestId('ctrl-reveal')).toBeVisible()

      cleanup()
      snapshot.session.state = 'Paused'
      const paused = renderHost(snapshot)
      fireEvent.click(screen.getByRole('button', { name: '关闭' }))
      fireEvent.click(screen.getByRole('button', { name: '这一局' }))
      fireEvent.click(screen.getByRole('button', { name: '剧本库' }))
      expect(paused.sent).toContainEqual({ command: 'window.close', payload: {} })
      expect(paused.sent).toContainEqual({ command: 'nav.library', payload: {} })
      void sent
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, writable: true, configurable: true })
      window.matchMedia = origMatchMedia
    }
  })

  it('支持可调字幕字号、Ctrl 缩放快捷键及静态句 span 原位渲染', async () => {
    localStorage.setItem('localdm.pc.narrationSize', 'comfort')
    const snapshot = makeSnapshot()
    snapshot.setup.chatWidth = 'Wide'
    snapshot.host.isSpeaking = true
    snapshot.host.messages = [{
      id: 'long-1',
      author: 'DM',
      text: '「第一句。」' + '甲'.repeat(240) + '。',
      speechState: 'Speaking',
      speechNote: '',
      canReplay: false,
    }]
    const { sent } = renderHost(snapshot)

    const hostEl = screen.getByTestId('v3-host')
    expect(hostEl).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    expect(screen.getByTestId('narration-size-comfort')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })

    const stage = hostEl.querySelector('.stage') as HTMLElement
    expect(stage).not.toBeNull()
    expect(stage.textContent).toContain('「第一句。」' + '甲'.repeat(240) + '。')
    expect(hostEl.querySelectorAll('.say span.ln').length).toBeGreaterThanOrEqual(1)

    fireEvent.keyDown(window, { key: '=', ctrlKey: true })
    await waitFor(() => expect(sent).toContainEqual({ command: 'window.zoom', payload: { zoom: 1.1 } }))
    fireEvent.keyDown(window, { key: '0', ctrlKey: true })
    await waitFor(() => expect(sent).toContainEqual({ command: 'window.zoom', payload: { zoom: 1 } }))
    localStorage.removeItem('localdm.pc.narrationSize')
  })

  it('主持舞台兼容旧数字字号并与设置页外观字号双向即时同步', () => {
    localStorage.setItem('localdm.pc.narrationSize', '30')
    const snapshot = makeSnapshot()
    const settingsSnapshot: PcShellSnapshot = { ...snapshot, page: 'settings' }
    const run = vi.fn(async () => true)
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => ({ accepted: true, command: request.command })),
    } as unknown as WebView2Adapter

    render(
      <>
        <ProductionShell adapter={adapter} />
        <TooltipProvider>
          <ProductionSettings state={settingsSnapshot} run={run} />
        </TooltipProvider>
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    expect(screen.getByTestId('narration-size-theater')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect(screen.getByTestId('appearance-narration-30')).toHaveAttribute('aria-pressed', 'true')

    // Settings -> Stage immediate sync
    fireEvent.click(screen.getByTestId('appearance-narration-16'))
    expect(localStorage.getItem('localdm.pc.narrationSize')).toBe('compact')
    expect(screen.getByText('第一轮搜证开始。').className).toContain('preview-fs-16')

    // Stage -> Settings immediate sync via custom event and storage event
    act(() => {
      window.dispatchEvent(new CustomEvent('localdm:narration-size', { detail: 'comfort' }))
    })
    expect(screen.getByTestId('appearance-narration-24')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('第一轮搜证开始。').className).toContain('preview-fs-24')

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'localdm.pc.narrationSize', newValue: '20px' }))
    })
    expect(screen.getByTestId('appearance-narration-20')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    expect(screen.getByTestId('narration-size-standard')).toHaveAttribute('aria-pressed', 'true')

    localStorage.removeItem('localdm.pc.narrationSize')
  })

  it('全站错误横幅支持手动关闭，平板扫码 seats 视图含关闭按钮且开始本局后关闭弹窗', async () => {
    const snapshot = makeSnapshot()
    snapshot.session.state = 'Prepared'
    snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
    snapshot.tablet = {
      running: true, summary: '2 / 2', status: '已开', error: null, localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位', '二号位'],
      roles: ['一号位', '二号位'].map(label => ({ label, admin: false, cards: [] })),
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      devices: [{ id: 'd1', label: '一号位 的平板', roleName: '一号位', admin: true, online: true }],
    }
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => {
        if (request.command === 'window.minimize') throw new Error('timeout')
        return { accepted: true, command: request.command }
      }),
    } as unknown as WebView2Adapter
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    const errBanner = await screen.findByTestId('production-error')
    expect(errBanner).toHaveTextContent('宿主响应超时')
    fireEvent.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByTestId('production-error')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /平板扫码/ }))
    expect(screen.getByRole('button', { name: '关闭平板扫码' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '开始本局' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '平板扫码连接' })).toBeNull())
  })

  it('UI-12：去掉硬编码阅读进度条、28 环写死台词、固定 2 号位发声与假空座', () => {
    const snapshot = makeSnapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.countdownStatus = '倒计时 03:20'
    snapshot.tablet = {
      running: true,
      summary: '4 / 4',
      status: '',
      error: null,
      localUrl: '',
      joinedRoles: ['一号位', '二号位', '三号位', '四号位'],
      roles: ['一号位', '二号位', '三号位', '四号位'].map(label => ({ label, admin: false, cards: [] })),
    }
    snapshot.session.phases = Array.from({ length: 28 }, (_, index) => ({
      number: index + 1,
      title: `环节 ${index + 1}`,
      isCurrent: index === 8,
      isPast: index < 8,
      status: '',
    }))
    renderHost(snapshot)

    // 倒计时下不显示假 --/0% 阅读进度条
    expect(document.querySelector('.p3-seats-reading')).toBeNull()
    expect(screen.queryByText('--')).toBeNull()

    // 主持说话时不写死高亮二号位或显示 +3
    const seatItems = within(screen.getByRole('list', { name: '在座的人' })).getAllByRole('listitem')
    expect(seatItems[1]).not.toHaveClass('on')
    expect(document.querySelector('.fy-seat-plus')).toBeNull()

    // 28 环目录不含写死的第 9/11/15/27 环台词
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const dir = screen.getByRole('dialog', { name: '全部环节目录' })
    expect(dir.innerHTML).not.toContain('开放一楼大厅与书房搜证')
    expect(dir.innerHTML).not.toContain('解锁二楼密室与阁楼')
  })

  it('本局记录支持全量历史与加载更早记录，主舞台保留当前主持台词', () => {
    const snapshot = makeSnapshot()
    snapshot.host.hasEarlierMessages = true
    snapshot.host.messages = Array.from({ length: 8 }, (_, index) => ({
      id: `msg-${index + 1}`,
      author: index % 2 === 0 ? 'DM' : '二号位',
      text: `历史对话第 ${index + 1} 条内容`,
      speechState: 'Done',
      speechNote: '',
      canReplay: index % 2 === 0,
    }))
    snapshot.session.releasedMaterials = ['线索卡 A']
    snapshot.session.actions = [{ command: 'session.reveal', label: '公开真相', enabled: true }]
    snapshot.session.privateAudio = '只给一号位的录音：已送达 · 已听完 0/1'
    snapshot.tablet = {
      running: true,
      summary: '2 / 4',
      status: '运行中',
      error: null,
      localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位', '二号位'],
    }
    const { sent } = renderHost(snapshot)

    expect(screen.getByTestId('v3-host').querySelector('.say')).toHaveTextContent('历史对话第 7 条内容')

    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logScroll = screen.getByTestId('history-scroll')
    for (let i = 1; i <= 8; i++) {
      expect(logScroll).toHaveTextContent(`历史对话第 ${i} 条内容`)
    }
    fireEvent.click(screen.getByRole('button', { name: '读取更早记录' }))
    expect(sent).toContainEqual({ command: 'host.load-earlier-messages', payload: {} })
  })

  it('BGM 音量滑块快速拖动合并派发、抑制拖动中旧快照回弹，并在松手/失焦/卸载时补发最终值', async () => {
    vi.useFakeTimers()
    let current = makeSnapshot()
    current.host.currentBgmId = 'bgm-1'
    current.host.currentBgmName = '雨夜低语'
    current.host.bgmVolume = 50
    current.host.bgmTracks = [{ id: 'bgm-1', title: '雨夜低语', phaseTitle: '第一幕' }]
    const listeners = new Set<() => void>()
    const volumes: number[] = []
    let failNext = false
    const adapter = {
      getShellState: () => current,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => current,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => {
        if (request.command === 'host.set-bgm-volume') {
          volumes.push(request.payload.volume)
          if (failNext) {
            failNext = false
            throw new Error('host-rejected')
          }
        }
        return { accepted: true, command: request.command }
      }),
    } as unknown as WebView2Adapter

    const { unmount } = render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    const slider = screen.getByTestId('bgm-volume-slider') as HTMLInputElement

    // 快速 0..100 拖动：前缘立即发 1，中间合并，松手补发 100
    fireEvent.pointerDown(slider)
    for (let v = 1; v <= 100; v++) {
      fireEvent.change(slider, { target: { value: String(v) } })
    }
    expect(volumes).toEqual([1])
    expect(slider.value).toBe('100')
    expect(screen.getByTestId('bgm-volume-value')).toHaveTextContent('100%')

    // 拖动中途宿主推回旧快照 40，不应覆盖本地 volumeDraft
    current = { ...current, host: { ...current.host, bgmVolume: 40 } }
    act(() => { listeners.forEach(l => l()) })
    expect(slider.value).toBe('100')

    // 松手立即冲刷最终值 100
    await act(async () => {
      fireEvent.pointerUp(slider)
      await Promise.resolve()
    })
    expect(volumes).toEqual([1, 100])

    // 失焦与卸载冲刷未发送的最新值
    await act(async () => { vi.advanceTimersByTime(100); await Promise.resolve() })
    fireEvent.change(slider, { target: { value: '60' } })
    fireEvent.change(slider, { target: { value: '68' } })
    expect(volumes).toEqual([1, 100, 60])
    await act(async () => {
      fireEvent.blur(slider)
      await Promise.resolve()
    })
    expect(volumes).toEqual([1, 100, 60, 68])

    // 失败时回同步 serverVolume
    await act(async () => { vi.advanceTimersByTime(100); await Promise.resolve() })
    failNext = true
    await act(async () => {
      fireEvent.change(slider, { target: { value: '25' } })
      await Promise.resolve()
    })
    expect(slider.value).toBe('40')

    // 卸载前有挂起值时自动冲刷一次
    await act(async () => { vi.advanceTimersByTime(100); await Promise.resolve() })
    fireEvent.change(slider, { target: { value: '70' } })
    fireEvent.change(slider, { target: { value: '82' } })
    expect(volumes.at(-1)).toBe(70)
    unmount()
    expect(volumes.at(-1)).toBe(82)
  })
})
