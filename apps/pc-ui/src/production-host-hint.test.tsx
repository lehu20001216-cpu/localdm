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
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  return within(screen.getByRole('dialog', { name: '更多主持操作' }))
}

function unlockEmergencyDm() {
  vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  const hold = screen.getByRole('button', { name: '按住打开' })
  fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(950) })
  fireEvent.pointerUp(hold, { pointerId: 1 })
  vi.useRealTimers()
  fireEvent.keyDown(document, { key: 'Escape' })
}

describe('生产主持台常驻输入框', () => {
  it('点击「要一条提示」发送 host.request-hint 指令', () => {
    const { sent } = renderHost(createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ]))
    expect(screen.getByRole('textbox', { name: '对主持人说' })).toBeVisible()
    expect(screen.queryByText('要一条提示')).not.toBeInTheDocument()
    const hint = openComposerMenu().getByRole('button', { name: '要一条提示' })
    expect(hint).toBeEnabled()
    fireEvent.click(hint)
    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })
  })

  it('议题少于 2 个时直接发送，2 个以上先弹选择层并在点选后带 topic 发送', () => {
    const oneTopic = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    oneTopic.host.hintTopics = ['动机']
    const first = renderHost(oneTopic)
    fireEvent.click(openComposerMenu().getByRole('button', { name: '要一条提示' }))
    expect(screen.queryByRole('dialog', { name: '哪一项卡住了？' })).toBeNull()
    expect(first.sent).toContainEqual({ command: 'host.request-hint', payload: {} })

    cleanup()
    const twoTopics = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    twoTopics.host.hintTopics = ['动机', '凶器']
    const second = renderHost(twoTopics)
    unlockEmergencyDm()
    fireEvent.click(openComposerMenu().getByRole('button', { name: '要一条提示' }))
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
    const hint = openComposerMenu().getByRole('button', { name: '要一条提示' })
    expect(hint).toBeDisabled()
    fireEvent.click(hint)
    expect(sent).toEqual([])
  })

  it('保护中文输入和换行，支持 Enter 和圆形按钮发送', async () => {
    const { sent } = renderHost(createHostSnapshot([]))
    const input = screen.getByRole('textbox', { name: '对主持人说' })
    const send = screen.getByRole('button', { name: '发送' })
    expect(send).toBeDisabled()
    fireEvent.change(input, { target: { value: '可以开始了吗？' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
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
    const input = screen.getByRole('textbox', { name: '对主持人说' })
    fireEvent.change(input, { target: { value: '忙时合成追问' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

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
    fireEvent.click(screen.getByRole('button', { name: '重播这一句' }))
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm1' } })
  })

  it('朗读时提供停止朗读按钮且不移除输入框，停止不取消生成', () => {
    const snapshot = createHostSnapshot([], true)
    snapshot.host.isGenerating = false
    snapshot.host.isSpeaking = true
    snapshot.host.dictationAvailable = true
    snapshot.host.speakingMessageId = 'm-speaking'
    snapshot.host.messages = [
      { id: 'm-speaking', author: '主持', text: '正在朗读的主持内容。', speechState: 'Speaking', speechNote: '', canReplay: false },
    ]
    const { sent } = renderHost(snapshot)

    expect(screen.getByRole('textbox', { name: '对主持人说' })).toBeVisible()
    expect(screen.getByRole('button', { name: '语音输入' })).toBeVisible()
    const stop = screen.getByRole('button', { name: '停止朗读' })
    expect(stop).toBeVisible()
    fireEvent.click(stop)
    expect(sent).toEqual([{ command: 'voice.stop-reading', payload: {} }])
  })

  it('朗读中可用 Enter 和发送按钮追问，同时保留停止朗读', async () => {
    const snapshot = createHostSnapshot([], true)
    snapshot.host.isGenerating = false
    snapshot.host.isSpeaking = true
    snapshot.host.canSend = true
    const { sent } = renderHost(snapshot)
    const input = screen.getByRole('textbox', { name: '对主持人说' })
    const stop = screen.getByRole('button', { name: '停止朗读' })

    fireEvent.change(input, { target: { value: '打断式追问' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(sent[0]).toMatchObject({ command: 'host.send', payload: { text: '打断式追问' } }))

    fireEvent.change(input, { target: { value: '继续追问' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(sent[1]).toMatchObject({ command: 'host.send', payload: { text: '继续追问' } }))
    expect(stop).toBeVisible()
    fireEvent.click(stop)
    expect(sent[2]).toEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it('待机只保留输入、模型、麦克风和发送，打开模型面板才看见上下文', () => {
    const snapshot = createHostSnapshot([])
    snapshot.host.contextUsage = '上下文 41%'
    snapshot.host.dictationAvailable = true
    renderHost(snapshot)

    expect(screen.queryByRole('button', { name: '停止朗读' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '语音输入' })).toBeVisible()
    expect(screen.getByRole('button', { name: '发送' })).toBeVisible()
    expect(screen.queryByRole('progressbar', { name: '记了多少话' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /主持模型/ }))
    const modelDialog = within(screen.getByRole('dialog', { name: '主持模型' }))
    expect(modelDialog.getByRole('progressbar', { name: '记了多少话' })).toHaveAttribute('aria-valuenow', '41')
  })

  it('28 环常态可展开完整目录且沿用按住推进命令', async () => {
    vi.useFakeTimers()
    const snapshot = createHostSnapshot([])
    snapshot.session.phases = Array.from({ length: 28 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 13, isPast: index < 13, status: '',
    }))
    snapshot.session.actions = [{ command: 'session.advance', label: '进入测试环节 15', enabled: true }]
    const { sent } = renderHost(snapshot)
    const toggle = screen.getByRole('button', { name: '全部环节目录' })
    expect(screen.queryByRole('dialog', { name: '全部环节' })).toBeNull()

    fireEvent.click(toggle)
    const directory = screen.getByRole('dialog', { name: '全部环节' })
    const items = within(directory).getAllByRole('button', { name: /测试环节 \d+/ })
      .filter((el) => !el.getAttribute('aria-label')?.startsWith('按住'))
    expect(items).toHaveLength(28)
    expect(items[13]).toHaveAttribute('aria-current', 'step')
    expect(items[27]).toHaveTextContent('测试环节 28')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '全部环节' })).toBeNull()
    expect(sent).toEqual([])

    const holdBtn = screen.getByRole('button', { name: /按住进入测试环节 15/ })
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(920) })
    fireEvent.pointerUp(holdBtn, { pointerId: 1 })
    expect(sent).toContainEqual({ command: 'session.advance', payload: {} })
  })

  it('存在 session.revert 时在目录中选中上一环按住退回后发回退指令', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const catalog = screen.getByRole('dialog', { name: '全部环节' })
    fireEvent.click(within(catalog).getByRole('button', { name: '测试环节 1' }))
    expect(sent).toEqual([])

    const hold = within(catalog).getByRole('button', { name: /按住退回/ })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    await act(async () => {
      vi.advanceTimersByTime(950)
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
    expect(openComposerMenu().queryByRole('button', { name: '推理进度' })).toBeNull()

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
    expect(menu.getByRole('button', { name: '要一条提示' })).toBeVisible()
    const cpBtn = menu.getByRole('button', { name: '推理进度' })

    fireEvent.click(cpBtn)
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

  it('AI 主动说话开关点击发 host.set-proactive 且不关菜单', () => {
    const snapshot = createHostSnapshot([])
    snapshot.host.proactiveSpeechEnabled = false
    const { sent } = renderHost(snapshot)
    const menu = openComposerMenu()
    const sw = menu.getByRole('switch', { name: /AI 主动说话/ })
    expect(sw).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(sw)
    expect(sent).toContainEqual({ command: 'host.set-proactive', payload: { enabled: true } })
    expect(screen.getByRole('dialog', { name: '更多主持操作' })).toBeVisible()
  })

  it('只在被 @ 时回应开关默认开，点击发 host.set-mention-only', () => {
    const snapshot = createHostSnapshot([])
    const { sent } = renderHost(snapshot)
    const menu = openComposerMenu()
    const sw = menu.getByRole('switch', { name: /只在被 @ 时回应/ })
    expect(sw).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(sw)
    expect(sent).toContainEqual({ command: 'host.set-mention-only', payload: { enabled: false } })
    expect(screen.getByRole('dialog', { name: '更多主持操作' })).toBeVisible()
  })

  it('底部输入栏保留模型图标与规整名，更多菜单提供要一条提示入口并触发 host.request-hint', () => {
    const snapshot = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: true },
    ])
    snapshot.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
    ]
    const { sent } = renderHost(snapshot)
    const modelPill = screen.getByRole('button', { name: /主持模型/ })
    expect(modelPill).toBeVisible()
    expect(modelPill).toHaveTextContent(/Sonnet 5\.5/i)
    expect(modelPill.querySelector('svg')).not.toBeNull()

    const hintBtn = openComposerMenu().getByRole('button', { name: '要一条提示' })
    expect(hintBtn).toBeVisible()
    expect(hintBtn).toBeEnabled()
    fireEvent.click(hintBtn)
    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })
  })

  it('忙碌时「要一条提示」按钮禁用且不发命令', () => {
    const busyPhase = createHostSnapshot([
      { command: 'host.request-hint', label: '要一条提示', enabled: false },
    ], true)
    busyPhase.host.hintTopicStates = [
      { topicLabel: '动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
    ]
    const { sent } = renderHost(busyPhase)
    const busyBtn = openComposerMenu().getByRole('button', { name: '要一条提示' })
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
    fireEvent.click(openComposerMenu().getByRole('button', { name: '要一条提示' }))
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
    fireEvent.click(openComposerMenu().getByRole('button', { name: '要一条提示' }))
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
