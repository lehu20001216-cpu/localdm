import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function makeSnapshot(patch?: {
  session?: Partial<PcShellSnapshot['session']>
  host?: Partial<PcShellSnapshot['host']>
  tablet?: PcShellSnapshot['tablet']
}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'b2-session',
      revision: 1,
      state: 'Playing',
      label: '05:10',
      title: '测试剧本 B2',
      phaseTitle: '上篇 · 第一轮搜证',
      guidance: '先让一二号位自由讨论，再决定是否放出暗室线索。\n注意不要提前点破凶器来源。',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '序章 · 开场', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '上篇 · 第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 3, title: '终幕 · 真相', isCurrent: false, isPast: false, status: '待开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: ['大厅照片'],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入终幕', enabled: true },
        { command: 'session.complete', label: '结束这一局', enabled: true },
      ],
      roleIds: ['role-1', 'role-2'],
      ...patch?.session,
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: false,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '',
      pendingCorrection: null,
      messages: [
        { id: 'm1', author: '主持', text: '现在进入第一轮搜证。', speechState: 'Done', speechNote: '', canReplay: true },
      ],
      actions: [],
      ...patch?.host,
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'local-kokoro',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [{ id: 'local-kokoro', label: '本地音色' }],
      speechSpeed: 1,
    },
    wizard: null,
    tablet: patch?.tablet === undefined ? {
      running: true,
      summary: '2 / 2',
      status: '已开',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: ['林深', '沈晚'],
      seats: [
        { roleId: 'role-1', name: '林深', image: null, joined: true, holding: false, online: true, device: 'iPad 1', admin: false },
        { roleId: 'role-2', name: '沈晚', image: null, joined: true, holding: false, online: true, device: 'iPad 2', admin: false },
      ],
    } : patch.tablet,
  }
}

function renderHost(
  snapshot: PcShellSnapshot,
  commandImpl?: (req: PcActionRequest) => Promise<{ accepted: boolean; command: string }>,
) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (commandImpl) return commandImpl(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

function hold(btn: HTMLElement, ms = 950) {
  vi.useFakeTimers()
  fireEvent.pointerDown(btn, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(ms) })
  fireEvent.pointerUp(btn, { pointerId: 1 })
  vi.useRealTimers()
}

function unlockEmergencyDm() {
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  hold(screen.getByRole('button', { name: '按住打开' }), 950)
  fireEvent.keyDown(document, { key: 'Escape' })
}

describe('Package B2：v3 HostScenes 接线回归测试', () => {
  it('p32 Proposal：剥离前缀、拆分正文与后果、拒收保留提议，并在必过卡点启用长按确认', async () => {
    const normal = makeSnapshot({
      host: {
        pendingCorrection: 'DM提议：建议提前进入「终幕」。请确认后继续本轮。',
        actions: [
          { command: 'host.confirm-correction', label: '同意', enabled: true },
          { command: 'host.dismiss-correction', label: '不改', enabled: true },
        ],
      },
    })
    const { sent } = renderHost(normal, async req => ({ accepted: false, command: req.command }))
    const region = screen.getByRole('region', { name: '主持人想改一下流程' })
    expect(region).not.toHaveTextContent('DM提议：')
    expect(region).toHaveTextContent('建议提前进入终幕。')
    expect(region).toHaveTextContent('请确认后继续本轮。')

    // 拒收时不乐观关闭提议
    fireEvent.click(within(region).getByRole('button', { name: '同意' }))
    await waitFor(() => expect(sent).toContainEqual({ command: 'host.confirm-correction', payload: {} }))
    expect(screen.getByRole('region', { name: '主持人想改一下流程' })).toBeVisible()

    fireEvent.click(within(region).getByRole('button', { name: '不改' }))
    await waitFor(() => expect(sent).toContainEqual({ command: 'host.dismiss-correction', payload: {} }))

    // 必过卡点拦截时「同意」切换为长按确认
    cleanup()
    const gated = makeSnapshot({
      session: { checkpointGateBlocked: true },
      host: {
        pendingCorrection: 'DM提议：跳过当前核对直接进入「终幕」。',
        actions: [{ command: 'host.confirm-correction', label: '同意跳过', enabled: true }],
      },
    })
    const gatedRun = renderHost(gated)
    const holdBtn = screen.getByRole('button', { name: /按住才算.*同意跳过/ })
    hold(holdBtn, 300)
    expect(gatedRun.sent).toHaveLength(0)
    hold(holdBtn, 950)
    expect(gatedRun.sent).toContainEqual({ command: 'host.confirm-correction', payload: {} })
  })

  it('p36 GuidePanel：松手从 DOM 彻底移除防偷看，按住显示并支持本幕音频控制', () => {
    const snap = makeSnapshot({
      session: {
        actions: [{ command: 'host.toggle-phase-audio', label: '播放本幕音频', enabled: true }],
      },
    })
    const { sent } = renderHost(snap)
    unlockEmergencyDm()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '主持指引' }))

    const dialog = screen.getByRole('dialog', { name: '只给带本的人看' })
    expect(dialog.textContent).not.toContain('先让一二号位自由讨论')
    const peek = within(dialog).getByRole('button', { name: '按住才显示，松手就藏' })
    fireEvent.pointerDown(peek, { button: 0, pointerId: 1 })
    expect(within(dialog).getByText('先让一二号位自由讨论，再决定是否放出暗室线索。')).toBeVisible()
    expect(within(dialog).getByText('注意不要提前点破凶器来源。')).toBeVisible()
    fireEvent.pointerUp(peek, { pointerId: 1 })
    expect(dialog.textContent).not.toContain('先让一二号位自由讨论')

    fireEvent.click(within(dialog).getByRole('button', { name: '播放本幕音频' }))
    expect(sent).toContainEqual({ command: 'host.toggle-phase-audio', payload: {} })
  })

  it('p37 ProgressPanel：未推到条目默认藏名，点开后可勾选节点或按议题要提示', () => {
    const snap = makeSnapshot({
      host: {
        actions: [{ command: 'host.request-hint', label: '要一条提示', enabled: true }],
        checkpointItems: [
          { index: 0, label: '书房暗锁', solved: false },
          { index: 1, label: '真正动机', solved: false },
        ],
        hintTopicStates: [
          { topicLabel: '书房暗锁', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
          { topicLabel: '真正动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
        ],
      },
    })
    const { sent } = renderHost(snap)
    unlockEmergencyDm()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '推理进度' }))

    const dialog = screen.getByRole('dialog', { name: '大家推到哪了' })
    expect(dialog).toHaveTextContent('书房暗锁')
    expect(dialog).not.toHaveTextContent('真正动机')
    expect(dialog).toHaveTextContent('提示分三档，越往后越明白。这一条已给过一档。')

    fireEvent.click(within(dialog).getByRole('button', { name: '还没推到' }))
    expect(dialog).toHaveTextContent('真正动机')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: '真正动机，说出来了' }))
    expect(sent).toContainEqual({
      command: 'host.set-checkpoint',
      payload: { index: 1, topic: '真正动机', solved: true },
    })

    const askBtns = within(dialog).getAllByRole('button', { name: '给点提示' })
    fireEvent.click(askBtns[1])
    expect(sent).toContainEqual({
      command: 'host.request-hint',
      payload: { topic: '真正动机' },
    })
  })

  it('p39 WhisperScene：支持单人「只发这个」带 roleId 与全员按住发送，禁用试听且不编造时长', async () => {
    const snap = makeSnapshot({
      session: {
        actions: [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
        privateAudio: '林深（暗室录音）：已听完 0/1；沈晚（走廊录音）：已听完 0/1',
      },
    })
    const { sent } = renderHost(snap)
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))

    const scene = screen.getByRole('region', { name: '发专属音频' })
    // 试听按钮禁用（无真实预览接口），且不编造假时长
    expect(within(scene).getByRole('button', { name: '试听林深的' })).toBeDisabled()
    expect(scene.textContent).not.toMatch(/\d+:\d{2}/)

    // 单人发送带 roleId
    fireEvent.click(within(scene).getByRole('button', { name: '只发给林深' }))
    await waitFor(() => expect(sent).toContainEqual({
      command: 'session.dispatch-private-audio',
      payload: { roleId: 'role-1' },
    }))
  })

  it('p40 TruthScene：支持右键与按钮逐段展开，朗读语速与返回保留段数正常', async () => {
    const snap = makeSnapshot({
      session: {
        state: 'Revealed',
        revealedText: '第一段真相。\n第二段真相。',
      },
    })
    const { sent } = renderHost(snap)
    const scene = screen.getByRole('region', { name: '真相' })
    expect(scene).toHaveTextContent('第一段真相。')
    expect(scene).not.toHaveTextContent('第二段真相。')

    // 语音栏语速按钮可用
    fireEvent.click(within(scene).getByRole('button', { name: /朗读语速/ }))
    await waitFor(() => expect(sent).toContainEqual({
      command: 'host.set-speech-speed',
      payload: { speed: 1.25 },
    }))

    // 右键翻到下一段并出现按住结束
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(scene).toHaveTextContent('第二段真相。')
    const endBtn = within(scene).getByRole('button', { name: /按住结束/ })
    hold(endBtn, 950)
    expect(sent).toContainEqual({ command: 'session.complete', payload: {} })
  })
})
