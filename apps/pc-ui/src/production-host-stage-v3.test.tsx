import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeHostSnapshot(overrides?: {
  session?: Partial<PcShellSnapshot['session']>
  host?: Partial<PcShellSnapshot['host']>
  setup?: Partial<PcShellSnapshot['setup']>
  tablet?: PcShellSnapshot['tablet']
}): PcShellSnapshot {
  const base: PcShellSnapshot = {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'v3-host-1',
      revision: 1,
      state: 'Playing',
      label: '12:34',
      title: '测试剧目',
      phaseTitle: '第一轮搜证',
      guidance: '本环用于验证主持舞台接线。',
      status: '',
      statusIsSuccess: true,
      publicCoverHash: 'a'.repeat(64),
      phases: [
        { number: 1, title: '开场说明', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 3, title: '公开讨论', isCurrent: false, isPast: false, status: '' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: ['大厅照片', '书房便签'],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入公开讨论', enabled: true },
        { command: 'session.pause-resume', label: '暂停本局', enabled: true },
        { command: 'session.reveal', label: '公开真相', enabled: true },
        { command: 'session.complete', label: '结束本局', enabled: true },
      ],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      speechPaused: false,
      canSend: true,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '上下文 42%',
      pendingCorrection: null,
      currentBgmId: 'bgm-1',
      currentBgmName: '雨夜低语',
      bgmTracks: [
        { id: 'bgm-1', title: '雨夜低语', phaseTitle: '第一轮搜证' },
        { id: 'bgm-2', title: '真相逼近', phaseTitle: '公开讨论' },
      ],
      messages: [
        { id: 'm1', author: '二号位', text: '我们先查大厅和书房。', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'm2', author: 'DM', text: '现在进入第一轮搜证。请各位在平板上查看本环线索。', speechState: 'Done', speechNote: '', canReplay: true },
      ],
      actions: [
        { command: 'host.request-hint', label: '要一条提示', enabled: true },
      ],
    },
    setup: {
      modelId: 'claude-sonnet',
      voiceId: 'voice-1',
      autoRead: true,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [
        { id: 'claude-sonnet', provider: 'Claude CLI', label: 'Claude Sonnet 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'gpt-5', provider: 'Codex CLI', label: 'GPT-5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'other-local', provider: 'Local', label: 'Qwen Local', availability: 'Available', supportedReasoningEfforts: ['medium'] },
      ],
      voices: [],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '已加入 3 / 3',
      status: '运行中',
      error: null,
      localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位', '二号位', '三号位'],
      seats: [
        { roleId: 'r1', name: '一号位', joined: true, image: '1'.repeat(64), holding: false, device: '平板1', admin: true, online: true },
        { roleId: 'r2', name: '二号位', joined: true, image: '2'.repeat(64), holding: false, device: '平板2', admin: false, online: true },
        { roleId: 'r3', name: '三号位', joined: true, image: '3'.repeat(64), holding: false, device: '平板3', admin: false, online: false },
      ],
    },
  }
  return {
    ...base,
    session: { ...base.session, ...overrides?.session },
    host: { ...base.host, ...overrides?.host },
    setup: { ...base.setup, ...overrides?.setup },
    tablet: overrides && 'tablet' in overrides ? overrides.tablet ?? null : base.tablet,
  }
}

function renderHost(snapshot: PcShellSnapshot, commandImpl?: (req: PcActionRequest) => Promise<{ accepted: boolean; command: string }>) {
  const sent: PcActionRequest[] = []
  let current = snapshot
  const listeners = new Set<() => void>()
  const adapter = {
    getShellState: () => current,
    subscribeShell: (fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    readShellState: async () => current,
    listLibrary: vi.fn(async () => []),
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (commandImpl) return commandImpl(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  const utils = render(<ProductionShell adapter={adapter} />)
  const pushSnapshot = (next: PcShellSnapshot) => {
    current = next
    act(() => { listeners.forEach(fn => fn()) })
  }
  return { ...utils, sent, adapter, pushSnapshot }
}

describe('v3 HostStage 完整接线与五态验证（REQ-0635 / 0645 / 0664 / 0665）', () => {
  it('常态（p25）：渲染背景大画、环节轨、台词、线索组、在座角色、播控与窗口控制', () => {
    const { sent } = renderHost(makeHostSnapshot())
    const host = screen.getByTestId('v3-host')
    expect(host).toBeVisible()
    expect(host.querySelector('.art')).not.toBeNull()
    expect(host.querySelector('.say')).toHaveTextContent('现在进入第一轮搜证。请各位在平板上查看本环线索。')
    expect(screen.getByLabelText('这一环看的线索')).toHaveTextContent('大厅照片')
    expect(screen.getByLabelText('这一环看的线索')).toHaveTextContent('书房便签')

    const seats = within(screen.getByRole('list', { name: '在座的人' })).getAllByRole('listitem')
    expect(seats).toHaveLength(3)
    expect(seats[2]).toHaveClass('off')

    // 窗口控制：最小化 / 最大化或还原 / 关闭
    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    fireEvent.click(screen.getByRole('button', { name: /最大化/ }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(sent).toContainEqual({ command: 'window.minimize', payload: {} })
    expect(sent).toContainEqual({ command: 'window.maximize', payload: {} })
    expect(sent).toContainEqual({ command: 'window.close', payload: {} })

    // 暂停本局
    fireEvent.click(screen.getByRole('button', { name: '暂停本局' }))
    expect(sent).toContainEqual({ command: 'session.pause-resume', payload: {} })
  })

  it('主持人正在组织话、后台不许暂停时，暂停按钮变灰，不让人点了没反应', () => {
    renderHost(makeHostSnapshot({ session: { actions: [{ command: 'session.pause-resume', label: '暂停本局', enabled: false }] } }))
    expect(screen.getByRole('button', { name: '暂停本局' })).toBeDisabled()
  })

  it('空态：无消息、无线索组、无入座角色时不崩溃并显示当前环节引导', () => {
    const snap = makeHostSnapshot({
      session: { releasedMaterials: [], actions: [] },
      host: { messages: [] },
      tablet: null,
    })
    renderHost(snap)
    const host = screen.getByTestId('v3-host')
    expect(host.querySelector('.say')).toHaveTextContent(snap.session.guidance || '第一轮搜证')
    expect(screen.queryByLabelText('这一环看的线索')).toBeNull()
    expect(within(screen.getByRole('list', { name: '在座的人' })).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('无大画剧本（p55）与背景强度调零：不渲染 .art 背景层', () => {
    const noArt = makeHostSnapshot({ session: { publicCoverHash: undefined } })
    renderHost(noArt)
    expect(screen.getByTestId('v3-host').querySelector('.art')).toBeNull()

    // 有封面但通过「这一局」把背景强度调到 0 后 .art 消失
    cleanup()
    renderHost(makeHostSnapshot({ session: { publicCoverHash: 'b'.repeat(64) } }))
    expect(screen.getByTestId('v3-host').querySelector('.art')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    fireEvent.change(screen.getByRole('slider', { name: '背景画面浓淡' }), { target: { value: '0' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByTestId('v3-host').querySelector('.art')).toBeNull()
  })

  it('极限态（p54 长台词 + 4 组线索 + 6 位玩家 + 28 环目录）：长台词切分且无横向截断', () => {
    const longText = '第一句开场。' + '这是一段较长的主持人说明文字，用来验证长话模式下的居中主句与上下余句排版效果。'.repeat(6) + '最后一句收尾。'
    const snap = makeHostSnapshot({
      session: {
        phases: Array.from({ length: 28 }, (_, i) => ({
          number: i + 1,
          title: `环节 ${i + 1}`,
          isCurrent: i === 10,
          isPast: i < 10,
          status: i < 10 ? '已完成' : i === 10 ? '进行中' : '',
        })),
        releasedMaterials: ['线索组甲', '线索组乙', '线索组丙', '线索组丁'],
      },
      host: {
        isSpeaking: true,
        currentSpeechSentenceIndex: 1,
        messages: [{ id: 'long', author: 'DM', text: longText, speechState: 'Speaking', speechNote: '', canReplay: false }],
      },
      tablet: {
        running: true,
        summary: '6 / 6',
        status: '运行中',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['甲', '乙', '丙', '丁', '戊', '己'],
        seats: ['甲', '乙', '丙', '丁', '戊', '己'].map((name, i) => ({
          roleId: `r${i}`, name, joined: true, image: null, holding: false, device: `设备${i}`, admin: false, online: true,
        })),
      },
    })
    renderHost(snap)
    const host = screen.getByTestId('v3-host')
    expect(host.querySelector('.stage.long')).not.toBeNull()
    expect(host.querySelector('.look.many')).not.toBeNull()
    expect(within(screen.getByRole('list', { name: '在座的人' })).getAllByRole('listitem')).toHaveLength(6)
  })

  it('加载态与异常态：生成中显示思考提示，session.status / tablet.error / 朗读失败分别给出明确反馈', () => {
    const loadingSnap = makeHostSnapshot({
      host: { isGenerating: true, isBusy: true, messages: [] },
    })
    const { pushSnapshot } = renderHost(loadingSnap)
    expect(screen.getByTestId('v3-host').querySelector('.say')).toHaveTextContent('主持人正在思考')

    pushSnapshot(makeHostSnapshot({
      session: { status: '网络暂时中断', statusIsSuccess: false },
      host: {
        isGenerating: false,
        messages: [{ id: 'm-err', author: 'DM', text: '请看文字说明。', speechState: 'Failed', speechNote: 'TTS 失败', canReplay: true }],
      },
      tablet: {
        running: false, summary: '0 / 3', status: '', error: '平板服务未响应', localUrl: '', joinedRoles: [],
      },
    }))
    const errToast = screen.getByTestId('stage-error-toast')
    expect(errToast).toHaveTextContent('网络暂时中断')
    expect(errToast).toHaveTextContent('平板服务未响应')
    expect(screen.getByTestId('speech-fallback-note')).toHaveTextContent('语音暂不可用，请看字幕')
  })

  it('句游标高亮（.say > span.un）与语音播控（暂停/停止/重播/语速 1.0×→1.25×→1.5×）', async () => {
    const snap = makeHostSnapshot({
      host: {
        isSpeaking: true,
        speechPaused: false,
        currentSpeechSentenceIndex: 0,
        messages: [
          { id: 'm1', author: 'DM', text: '第一句正在读。第二句还没读。', speechState: 'Speaking', speechNote: '', canReplay: true },
        ],
      },
    })
    const { sent } = renderHost(snap)
    const host = screen.getByTestId('v3-host')
    const spans = [...host.querySelectorAll('.say > span')]
    expect(spans).toHaveLength(2)
    expect(spans[0]).not.toHaveClass('un')
    expect(spans[1]).toHaveClass('un')

    fireEvent.click(screen.getByRole('button', { name: '暂停朗读' }))
    fireEvent.click(screen.getByRole('button', { name: '停止朗读' }))
    fireEvent.click(screen.getByRole('button', { name: '重播这一句' }))
    expect(sent).toContainEqual({ command: 'voice.pause-reading', payload: {} })
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
    expect(sent).toContainEqual(expect.objectContaining({ command: 'host.replay' }))

    const speedBtn = screen.getByRole('button', { name: /朗读语速 1\.0×/ })
    fireEvent.click(speedBtn)
    await waitFor(() => expect(sent).toContainEqual({ command: 'host.set-speech-speed', payload: { speed: 1.25 } }))
    fireEvent.click(screen.getByRole('button', { name: /朗读语速 1\.25×/ }))
    await waitFor(() => expect(sent).toContainEqual({ command: 'host.set-speech-speed', payload: { speed: 1.5 } }))
  })

  it('卡点阻拦不泄露剧透项文本，强行推进传 overrideCheckpointGate: true；最后一环不渲染推进按钮', () => {
    vi.useFakeTimers()
    const blocked = makeHostSnapshot({
      session: {
        checkpointGateBlocked: true,
        actions: [{ command: 'session.advance', label: '进入公开讨论', enabled: false }],
      },
      host: {
        checkpointItems: [
          { index: 0, label: '绝密真凶线索不应出现在主屏', solved: false },
        ],
      },
    })
    const { sent } = renderHost(blocked)
    const gateBtn = screen.getByRole('button', { name: /公开讨论/ })
    fireEvent.click(gateBtn)
    const gate = document.getElementById('v3-gate')
    expect(gate).not.toBeNull()
    expect(gate).toHaveTextContent('还有 1 项必过推理节点未达标')
    expect(gate!.textContent).not.toContain('绝密真凶线索不应出现在主屏')

    fireEvent.pointerDown(gateBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(920) })
    fireEvent.pointerUp(gateBtn, { button: 0, pointerId: 1 })
    expect(sent).toContainEqual({ command: 'session.advance', payload: { overrideCheckpointGate: true } })

    // 最后一环：next 为 null，不渲染推进按钮
    cleanup()
    const lastPhase = makeHostSnapshot({
      session: {
        phases: [
          { number: 1, title: '开场说明', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '终章复盘', isCurrent: true, isPast: false, status: '进行中' },
        ],
      },
    })
    renderHost(lastPhase)
    expect(screen.queryByRole('button', { name: /按住进入/ })).toBeNull()
  })

  it('@提及弹窗过滤与插入、草稿在刷新时不丢失、发送中禁用输入且 IME Enter 不误发', async () => {
    let resolveSend!: () => void
    const pendingSend = new Promise<{ accepted: boolean; command: string }>(resolve => {
      resolveSend = () => resolve({ accepted: true, command: 'host.send' })
    })
    const { sent, pushSnapshot } = renderHost(makeHostSnapshot(), req => {
      if (req.command === 'host.send') return pendingSend
      return Promise.resolve({ accepted: true, command: req.command })
    })

    const input = screen.getByRole('textbox', { name: '对主持人说' }) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '请 @二' } })
    const popup = screen.getByTestId('mention-popup')
    expect(within(popup).getByRole('option', { name: '二号位' })).toBeVisible()
    fireEvent.click(within(popup).getByRole('option', { name: '二号位' }))
    expect(input.value).toBe('请 @二号位 ')
    expect(screen.queryByTestId('mention-popup')).toBeNull()

    // 外部快照推送不覆盖手动草稿
    pushSnapshot(makeHostSnapshot({ session: { revision: 2 } }))
    expect(input.value).toBe('请 @二号位 ')

    // IME 组词期间按 Enter 不触发发送
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(sent.filter(c => c.command === 'host.send')).toHaveLength(0)

    // 发送中禁用输入框，完成后清空
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(input).toBeDisabled()
    await act(async () => {
      resolveSend()
      await pendingSend
    })
    await waitFor(() => expect(input).toBeEnabled())
    expect(input.value).toBe('')
  })

  it('模型菜单仅展示 Claude / GPT 模型，窄窗（p35, 960px）收起顶栏按钮并保留在「这一局」菜单', () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true, writable: true })
    try {
      renderHost(makeHostSnapshot())
      const host = screen.getByTestId('v3-host')
      expect(host).toHaveClass('nar')

      // 窄窗顶栏不直接露出本局记录和连接平板，收进「更多」
      expect(screen.queryByRole('button', { name: '本局记录' })).toBeNull()
      expect(screen.queryByRole('button', { name: '连接平板' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
      expect(screen.getByRole('button', { name: '本局记录' })).toBeVisible()
      expect(screen.getByRole('button', { name: '连接平板' })).toBeVisible()
      fireEvent.keyDown(document, { key: 'Escape' })

      // 模型菜单仅保留 Claude 与 GPT
      fireEvent.click(screen.getByRole('button', { name: /主持模型/ }))
      const menu = screen.getByRole('dialog', { name: '主持模型' })
      expect(within(menu).getByRole('button', { name: /Claude Sonnet 4\.6/ })).toBeVisible()
      expect(within(menu).getByRole('button', { name: /GPT 5/ })).toBeVisible()
      expect(within(menu).queryByRole('button', { name: /Qwen Local/ })).toBeNull()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true, writable: true })
    }
  })

  it('B1 倒计时减 5 分钟、读本进度（p26）与本局记录分段导出（p29）', () => {
    const snap = makeHostSnapshot({
      session: { phaseTitle: '上篇阅本' },
      host: {
        countdown: { status: 'Running', totalSeconds: 900, remainingSeconds: 600, targetUtc: null, version: 1 },
        messages: [
          { id: 'm1', author: 'DM', text: '开场白。', speechState: 'Done', speechNote: '', canReplay: true, phaseTitle: '开场说明' },
          { id: 'm2', author: '二号位', text: '我搜查了书房。', speechState: 'Done', speechNote: '', canReplay: false, phaseTitle: '第一轮搜证' },
        ],
      },
      tablet: {
        running: true,
        summary: '2 / 2',
        status: '运行中',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['一号位', '二号位'],
        seats: [
          { roleId: 'r1', name: '一号位', joined: true, image: null, holding: false, device: '平板1', admin: true, online: true, readPage: 4, totalPages: 10 },
          { roleId: 'r2', name: '二号位', joined: true, image: null, holding: false, device: '平板2', admin: false, online: true, readPage: 10, totalPages: 10, stopPointReady: true },
        ],
      },
    })
    const { sent, pushSnapshot } = renderHost(snap)
    // p26 读本计时：只在读本环节、主持人没在说话时出现
    expect(screen.getByLabelText('读本计时')).toBeVisible()
    const other = structuredClone(snap)
    other.session.phaseTitle = '第一轮搜证'
    pushSnapshot(other)
    expect(screen.queryByLabelText('读本计时')).toBeNull()
    const talking = structuredClone(snap)
    talking.host.isSpeaking = true
    pushSnapshot(talking)
    expect(screen.queryByLabelText('读本计时')).toBeNull()
    const silent = structuredClone(snap)
    silent.host.messages.push({ id: 'm3', author: 'DM', text: '读到第七页先停。', speechState: 'Ready', speechNote: '自动朗读已关闭', canReplay: true, phaseTitle: '上篇阅本' })
    pushSnapshot(silent)
    expect(screen.getByLabelText('主持人的话')).toHaveTextContent('读到第七页先停。')
    pushSnapshot(snap)
    expect(screen.getByRole('timer')).toHaveTextContent('10:00')
    fireEvent.click(screen.getByRole('button', { name: '减 5 分钟' }))
    expect(sent).toContainEqual({ command: 'host.countdown-reduce', payload: { minutes: 5 } })

    // p29 本局记录分段与导出
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))
    const logDialog = screen.getByRole('dialog', { name: '本局记录' })
    expect(logDialog).toHaveTextContent('开场说明')
    expect(logDialog).toHaveTextContent('第一轮搜证')
    fireEvent.click(within(logDialog).getByRole('button', { name: '导出记录' }))
    expect(sent).toContainEqual({ command: 'host.export-log', payload: {} })
  })

  it('B1 暂停全屏（p33）与「这一局」按住重开（p34）', () => {
    vi.useFakeTimers()
    const { sent, pushSnapshot } = renderHost(makeHostSnapshot({
      session: {
        actions: [
          { command: 'session.pause-resume', label: '暂停本局', enabled: true },
          { command: 'session.restart', label: '重启本局', enabled: true },
          { command: 'session.complete', label: '结束本局', enabled: true },
        ],
      },
    }))

    // p34 这一局：按住从头再来直接发 session.confirm-restart
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const sessionDialog = screen.getByRole('dialog', { name: '这一局' })
    const restartBtn = within(sessionDialog).getByRole('button', { name: '按住重开' })
    fireEvent.pointerDown(restartBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(1000) })
    fireEvent.pointerUp(restartBtn, { button: 0, pointerId: 1 })
    expect(sent).toContainEqual({ command: 'session.confirm-restart', payload: { keepSeats: true } })

    // p33 暂停全屏替换主持舞台
    pushSnapshot(makeHostSnapshot({
      session: {
        state: 'Paused',
        actions: [{ command: 'session.pause-resume', label: '继续本局', enabled: true }],
      },
      host: {
        countdown: { status: 'Paused', totalSeconds: 600, remainingSeconds: 300, targetUtc: null, version: 2 },
      },
    }))
    expect(screen.getByTestId('v3-pause')).toBeVisible()
    expect(screen.queryByTestId('v3-host')).toBeNull()
    expect(screen.getByText(/停在「第一轮搜证」/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '接着玩' }))
    expect(sent).toContainEqual({ command: 'session.pause-resume', payload: {} })
  })
})
