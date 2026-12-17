import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcAction, PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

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

function renderHost(snapshot: PcShellSnapshot, accepted = true) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (!accepted) throw new Error('host-rejected')
      return { accepted, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent, adapter }
}

function openComposerMenu() {
  const composer = within(screen.getByTestId('composer'))
  fireEvent.keyDown(composer.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
  return within(screen.getByRole('menu'))
}

function unlockEmergencyDm() {
  fireEvent.click(screen.getByTestId('emergency-dm-toggle'))
  fireEvent.click(screen.getByTestId('emergency-dm-unlock'))
}

describe('生产主持台常驻输入框', () => {
  it('点击「要一条提示」发送 host.request-hint 指令', () => {
    const { sent } = renderHost(createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ]))
    const composer = within(screen.getByTestId('composer'))
    expect(composer.getByRole('textbox', { name: '主持输入' })).toBeVisible()
    expect(composer.queryByText('要一条提示')).not.toBeInTheDocument()
    const hint = openComposerMenu().getByRole('menuitem', { name: '要一条提示' })
    expect(hint).not.toHaveAttribute('aria-disabled')
    fireEvent.click(hint)
    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })
  })

  it('议题少于 2 个时直接发送，2 个以上先弹选择层并在点选后带 topic 发送', () => {
    const oneTopic = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    oneTopic.host.hintTopics = ['动机']
    const first = renderHost(oneTopic)
    fireEvent.click(openComposerMenu().getByRole('menuitem', { name: '要一条提示' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(first.sent).toContainEqual({ command: 'host.request-hint', payload: {} })

    document.body.innerHTML = ''
    const twoTopics = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    twoTopics.host.hintTopics = ['动机', '凶器']
    const second = renderHost(twoTopics)
    unlockEmergencyDm()
    fireEvent.click(openComposerMenu().getByRole('menuitem', { name: '要一条提示' }))
    expect(second.sent).toEqual([])
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('哪一项卡住了？')
    fireEvent.click(within(dialog).getByRole('button', { name: '凶器' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(second.sent).toContainEqual({ command: 'host.request-hint', payload: { topic: '凶器' } })
  })

  it('忙碌时「要一条提示」呈禁用状态且不触发发送', () => {
    const { sent } = renderHost(createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: false },
    ], true))
    const hint = openComposerMenu().getByRole('menuitem', { name: '要一条提示' })
    expect(hint).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(hint)
    expect(sent).toEqual([])
  })

  it('保护中文输入和换行，支持 Enter 和圆形按钮发送', async () => {
    const { sent } = renderHost(createHostSnapshot([]))
    const composer = within(screen.getByTestId('composer'))
    const input = composer.getByRole('textbox', { name: '主持输入' })
    const send = composer.getByRole('button', { name: '发送' })
    expect(send).toBeDisabled()
    fireEvent.change(input, { target: { value: '可以开始了吗？' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(sent).toEqual([])

    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toHaveValue(''))
    expect(sent[0]).toEqual({
      command: 'host.send',
      payload: { text: '可以开始了吗？', modelId: 'claude/sonnet-5.5', effort: 'default' }
    })

    fireEvent.change(input, { target: { value: '下一句' } })
    fireEvent.click(send)
    await waitFor(() => expect(input).toHaveValue(''))
    expect(sent[1]).toMatchObject({ command: 'host.send', payload: { text: '下一句' } })
  })

  it('宿主拒收主持请求时保留输入并显示拒收原因', async () => {
    const { sent } = renderHost(createHostSnapshot([]), false)
    const composer = within(screen.getByTestId('composer'))
    const input = composer.getByRole('textbox', { name: '主持输入' })
    fireEvent.change(input, { target: { value: '忙时合成追问' } })
    fireEvent.click(composer.getByRole('button', { name: '发送' }))

    expect(await screen.findByTestId('production-error')).toHaveTextContent('当前状态暂不允许该操作（请检查模型/音色或忙碌状态）。')
    expect(input).toHaveValue('忙时合成追问')
    expect(sent).toContainEqual({
      command: 'host.send',
      payload: { text: '忙时合成追问', modelId: 'claude/sonnet-5.5', effort: 'default' },
    })
  })

  it('重播最近一条可重播的主持消息', () => {
    const snapshot = createHostSnapshot([])
    snapshot.host.messages = [
      { id: 'm1', author: '主持', text: '请阅读材料。', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '主持', text: '请稍等。', speechState: 'Speaking', speechNote: '', canReplay: false },
    ]
    const { sent } = renderHost(snapshot)
    fireEvent.click(openComposerMenu().getByRole('menuitem', { name: '重播' }))
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm1' } })
  })

  it('朗读时单行胶囊主圆钮与消息内声纹图标切为停止朗读，不移除输入框，停止不取消生成', () => {
    const snapshot = createHostSnapshot([], true)
    snapshot.host.isGenerating = false
    snapshot.host.isSpeaking = true
    snapshot.host.dictationAvailable = true
    snapshot.host.speakingMessageId = 'm-speaking'
    snapshot.host.messages = [
      { id: 'm-speaking', author: '主持', text: '正在朗读的主持内容。', speechState: 'Speaking', speechNote: '', canReplay: false },
    ]
    const { sent } = renderHost(snapshot)

    const wave = screen.getByTestId('host-speech-wave')
    const composer = within(screen.getByTestId('composer'))
    expect(composer.getByRole('textbox', { name: '主持输入' })).toBeVisible()
    expect(composer.getByRole('button', { name: '打断播报并语音输入' })).toBeVisible()
    expect(composer.getByRole('button', { name: '停止朗读' })).toBeVisible()
    fireEvent.click(wave)
    expect(sent).toEqual([{ command: 'voice.stop-reading', payload: {} }])
  })

  it('朗读中可用 Enter 和发送按钮追问，同时保留停止朗读', async () => {
    const snapshot = createHostSnapshot([], true)
    snapshot.host.isGenerating = false
    snapshot.host.isSpeaking = true
    snapshot.host.canSend = true
    const { sent } = renderHost(snapshot)
    const composer = within(screen.getByTestId('composer'))
    const input = composer.getByRole('textbox', { name: '主持输入' })
    const stop = composer.getByRole('button', { name: '停止朗读' })

    fireEvent.change(input, { target: { value: '打断式追问' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(sent[0]).toMatchObject({ command: 'host.send', payload: { text: '打断式追问' } }))

    fireEvent.change(input, { target: { value: '继续追问' } })
    fireEvent.click(composer.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(sent[1]).toMatchObject({ command: 'host.send', payload: { text: '继续追问' } }))
    expect(stop).toBeVisible()
    fireEvent.click(stop)
    expect(sent[2]).toEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it('待机只保留输入、模型、麦克风和发送，打开更多才看见上下文', () => {
    const snapshot = createHostSnapshot([])
    snapshot.host.contextUsage = '上下文 41%'
    snapshot.host.dictationAvailable = true
    renderHost(snapshot)

    const composer = within(screen.getByTestId('composer'))
    expect(screen.queryByTestId('host-speech-wave')).not.toBeInTheDocument()
    expect(composer.getByRole('button', { name: '开始听写' })).toBeVisible()
    expect(composer.getByRole('button', { name: '发送' })).toBeVisible()
    expect(composer.queryByText('上下文 41%')).not.toBeInTheDocument()
    const menu = openComposerMenu()
    expect(menu.getByText('上下文用量')).toBeVisible()
    expect(menu.getByText('41%')).toBeVisible()
    expect(menu.getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', '41')
  })

  it('28 环常态只显示五段丝线，可展开完整目录且沿用推进命令', async () => {
    const snapshot = createHostSnapshot([])
    snapshot.session.phases = Array.from({ length: 28 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 13, isPast: index < 13, status: '',
    }))
    snapshot.session.actions = [{ command: 'session.advance', label: '进入测试环节 15', enabled: true }]
    const { sent } = renderHost(snapshot)
    const toggle = screen.getByTestId('catalog-pill')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog', { name: '全部环节目录' })).toBeNull()

    fireEvent.click(toggle)
    const directory = screen.getByRole('dialog', { name: '全部环节目录' })
    const items = within(directory).getAllByTestId('phase-directory-item')
    expect(items).toHaveLength(28)
    expect(items[13]).toHaveAttribute('aria-current', 'step')
    expect(items[27]).toHaveTextContent('测试环节 28')
    fireEvent.keyDown(directory, { key: 'Escape' })
    await waitFor(() => expect(toggle).toHaveFocus())
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(sent).toEqual([])

    fireEvent.click(screen.getByTestId('flow-cta'))
    expect(sent).toContainEqual({ command: 'session.advance', payload: {} })
  })

  it('存在 session.revert 时按住流程节点 0.9 秒先弹确认窗，按住确认后再发回退指令', async () => {
    vi.useFakeTimers()
    const snapshot = createHostSnapshot([])
    snapshot.session.phases = Array.from({ length: 4 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 1, isPast: index < 1, status: '',
    }))
    snapshot.session.actions = [
      { command: 'session.revert', label: '退回上一环', enabled: true },
      { command: 'session.advance', label: '进入测试环节 3', enabled: true },
    ]
    const { sent } = renderHost(snapshot)
    const currentNode = screen.getByTestId('catalog-pill')
    expect(sent).toEqual([])
    // 按住不足 0.9 秒松手：不弹窗、不发命令
    fireEvent.pointerDown(currentNode, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(600))
    fireEvent.pointerUp(currentNode, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(600))
    expect(sent).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
    // 按满 0.9 秒：弹确认窗，窗口里还要再按住才回退
    fireEvent.pointerDown(currentNode, { button: 0, pointerId: 2 })
    act(() => vi.advanceTimersByTime(900))
    const revertDialog = screen.getByRole('dialog')
    expect(revertDialog).toHaveTextContent('测试环节 2')
    expect(revertDialog).toHaveTextContent('测试环节 1')
    expect(revertDialog).toHaveTextContent('所有平板一起切回')
    expect(sent).toEqual([])

    const hold = within(revertDialog).getByRole('button', { name: '按住退回' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    await act(async () => {
      vi.advanceTimersByTime(900)
      await Promise.resolve()
    })
    expect(sent).toContainEqual({ command: 'session.revert', payload: {} })
    vi.useRealTimers()
  })

  it('推理进度菜单项按节点有无显隐，点行发 host.set-checkpoint，无节点时自动关弹窗', () => {
    const emptySnapshot = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    emptySnapshot.host.checkpointItems = []
    renderHost(emptySnapshot)
    expect(openComposerMenu().queryByRole('menuitem', { name: '推理进度' })).toBeNull()

    cleanup()
    const withCheckpoints = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    withCheckpoints.host.checkpointItems = [
      { index: 0, label: '作案动机', solved: false },
      { index: 1, label: '第 2 项', solved: true },
    ]
    const sent: PcActionRequest[] = []
    let current = withCheckpoints
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => current,
      subscribeShell: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      readShellState: async () => current,
      dispose: () => {},
      command: vi.fn(async (req: PcActionRequest) => {
        sent.push(req)
        return { accepted: true, command: req.command }
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    unlockEmergencyDm()
    const menu = openComposerMenu()
    const items = menu.getAllByRole('menuitem')
    expect(items[0]).toHaveTextContent('要一条提示')
    expect(items[1]).toHaveTextContent('推理进度')

    fireEvent.click(items[1])
    const dialog = screen.getByRole('dialog', { name: '推理进度' })
    expect(within(dialog).getByText('作案动机')).not.toHaveClass('is-solved')
    expect(within(dialog).getByText('第 2 项')).toHaveClass('is-solved')

    // 点整行触发切换，不关弹窗
    fireEvent.click(within(dialog).getByText('作案动机'))
    expect(sent).toContainEqual({
      command: 'host.set-checkpoint',
      payload: { index: 0, topic: '作案动机', solved: true },
    })
    expect(screen.getByRole('dialog', { name: '推理进度' })).toBeInTheDocument()

    // 换环节后没有节点了自动关弹窗
    act(() => {
      current = {
        ...withCheckpoints,
        host: { ...withCheckpoints.host, checkpointItems: [] },
      }
      listeners.forEach(l => l())
    })
    expect(screen.queryByRole('dialog', { name: '推理进度' })).toBeNull()
  })

  it('AI 主动说话开关在字幕字号上方，点击发 host.set-proactive 且不关菜单', () => {
    const snapshot = createHostSnapshot([])
    snapshot.host.proactiveSpeechEnabled = false
    const { sent } = renderHost(snapshot)
    const menu = openComposerMenu()
    const sw = menu.getByRole('menuitemcheckbox', { name: 'AI 主动说话' })
    expect(sw).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(sw)
    expect(sent).toContainEqual({ command: 'host.set-proactive', payload: { enabled: true } })
    expect(screen.getByTestId('more-menu')).toHaveAttribute('data-state', 'open')
  })

  it('只在被 @ 时回应开关默认开，点击发 host.set-mention-only', () => {
    const snapshot = createHostSnapshot([])
    const { sent } = renderHost(snapshot)
    const menu = openComposerMenu()
    const sw = menu.getByRole('menuitemcheckbox', { name: '只在被 @ 时回应' })
    expect(sw).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(sw)
    expect(sent).toContainEqual({ command: 'host.set-mention-only', payload: { enabled: false } })
    expect(screen.getByTestId('more-menu')).toHaveAttribute('data-state', 'open')
  })

  it('底部输入栏直接提供裸提示图标（保留模型图标与规整名），并触发 host.request-hint', () => {
    const snapshot = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    snapshot.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
    ]
    const { sent } = renderHost(snapshot)
    const composer = within(screen.getByTestId('composer'))
    const modelPill = composer.getByTestId('composer-model-pill')
    expect(modelPill).toBeVisible()
    expect(modelPill).toHaveTextContent(/Sonnet 5\.5/i)
    expect(modelPill.querySelector('svg')).not.toBeNull()

    const hintBtn = composer.getByTestId('composer-hint-btn')
    expect(hintBtn).toBeVisible()
    expect(hintBtn).toBeEnabled()
    expect(hintBtn.textContent).toBe('')
    fireEvent.click(hintBtn)
    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })
  })

  it('无暗表节点时隐藏裸提示图标，忙碌时禁用', () => {
    const emptyPhase = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    emptyPhase.host.hintTopicStates = []
    renderHost(emptyPhase)
    expect(within(screen.getByTestId('composer')).queryByTestId('composer-hint-btn')).toBeNull()

    cleanup()
    const busyPhase = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: false },
    ], true)
    busyPhase.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
    ]
    const { sent } = renderHost(busyPhase)
    const busyBtn = within(screen.getByTestId('composer')).getByTestId('composer-hint-btn')
    expect(busyBtn).toBeDisabled()
    fireEvent.click(busyBtn)
    expect(sent).toEqual([])
  })

  it('选题弹窗展示 3 点档位进度、单议题已给提示先弹确认、已耗尽行置灰禁用', () => {
    const singleEscalating = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    singleEscalating.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
    ]
    const first = renderHost(singleEscalating)
    unlockEmergencyDm()
    fireEvent.click(within(screen.getByTestId('composer')).getByTestId('composer-hint-btn'))
    expect(first.sent).toEqual([])
    const singleDialog = screen.getByRole('dialog')
    const singleDots = within(singleDialog).getByTestId('hint-topic-dots-0')
    expect(singleDots).toHaveAttribute('data-filled', '1')
    expect(singleDots).toHaveAttribute('data-max', '3')

    cleanup()
    const multiTopics = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    multiTopics.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
      { topicLabel: '凶器', hintLevelGiven: 2, maxHintLevel: 2, isExhausted: true, isSolved: false },
    ]
    const second = renderHost(multiTopics)
    unlockEmergencyDm()
    fireEvent.click(within(screen.getByTestId('composer')).getByTestId('composer-hint-btn'))
    const dialog = screen.getByRole('dialog')
    const exhaustedBtn = within(dialog).getByRole('button', { name: /凶器/ })
    expect(exhaustedBtn).toBeDisabled()
    expect(exhaustedBtn).toHaveTextContent('已用完')
    expect(within(dialog).getByTestId('hint-topic-dots-1')).toHaveAttribute('data-filled', '2')
    expect(within(dialog).getByTestId('hint-topic-dots-1')).toHaveAttribute('data-max', '2')
    fireEvent.click(exhaustedBtn)
    expect(second.sent).toEqual([])

    fireEvent.click(within(dialog).getByRole('button', { name: '动机' }))
    expect(second.sent).toContainEqual({ command: 'host.request-hint', payload: { topic: '动机' } })
  })
})
