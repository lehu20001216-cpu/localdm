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

  it('28 环常态只显示五段丝线，可展开完整目录且沿用推进命令', () => {
    const snapshot = createHostSnapshot([])
    snapshot.session.phases = Array.from({ length: 28 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 13, isPast: index < 13, status: '',
    }))
    snapshot.session.actions = [{ command: 'session.advance', label: '进入测试环节 15', enabled: true }]
    const { sent } = renderHost(snapshot)
    const timeline = within(screen.getByRole('navigation', { name: '流程章节' }))
    expect(timeline.getAllByTestId('phase-rail-segment')).toHaveLength(5)
    expect(timeline.getByText('测试环节 13', { selector: '.fy-step-prev' })).toBeVisible()
    const toggle = timeline.getByRole('button', { name: '打开全剧目录 · 14 / 28' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(timeline.queryByRole('region', { name: '全部环节目录' })).toBeNull()

    fireEvent.click(toggle)
    const directory = timeline.getByRole('region', { name: '全部环节目录' })
    const items = within(directory).getAllByTestId('phase-directory-item')
    expect(items).toHaveLength(28)
    expect(items[13]).toHaveAttribute('aria-current', 'step')
    expect(items[27]).toHaveTextContent('测试环节 28')
    fireEvent.keyDown(directory, { key: 'Escape' })
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(sent).toEqual([])

    fireEvent.click(timeline.getByRole('button', { name: '进入测试环节 15' }))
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
    const timeline = within(screen.getByRole('navigation', { name: '流程章节' }))
    const currentNode = timeline.getByRole('button', { name: /第 2 环：测试环节 2/ })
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
})
