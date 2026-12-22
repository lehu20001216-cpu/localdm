import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  vi.unstubAllGlobals()
})

function makeHostSnapshot(overrides?: Partial<PcShellSnapshot>): PcShellSnapshot {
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
      actions: [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
      privateAudio: '甲（暗室录音）：已听完 0/1',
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
      messages: [],
      actions: [],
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
      status: '就绪',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
      voices: [{ id: 'local-kokoro', label: '本地离线音色' }],
    },
    wizard: null,
    tablet: null,
    ...overrides,
  }
}

function makeAdapter(snapshot: PcShellSnapshot, commandImpl?: (req: PcActionRequest) => Promise<{ accepted: boolean; command: string; message?: string }>) {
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
  return { adapter, sent }
}

describe('PC UI 无静默吞操作回归', () => {
  it('ProductionShell：未配置模型或主持人忙碌时按 Enter 展示明确内联提示而非静默无响应', () => {
    const noModel = makeHostSnapshot({
      setup: { ...makeHostSnapshot().setup, modelId: '', models: [] },
    })
    const { adapter } = makeAdapter(noModel)
    render(<ProductionShell adapter={adapter} />)

    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '请介绍当前阶段' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('composer-send-blocked-tip').textContent).toContain('请先在设置中配置并选择可用模型')

    cleanup()
    const busySnap = makeHostSnapshot({
      host: { ...makeHostSnapshot().host, isBusy: true, canSend: false },
    })
    const busyAdapter = makeAdapter(busySnap).adapter
    render(<ProductionShell adapter={busyAdapter} />)
    const busyInput = screen.getByRole('textbox')
    fireEvent.change(busyInput, { target: { value: '下一句' } })
    fireEvent.keyDown(busyInput, { key: 'Enter' })
    expect(screen.getByTestId('composer-send-blocked-tip').textContent).toContain('主持人正在忙碌')
  })

  it('ProductionShell：定向分发私密音频返回 accepted=false 时展示明确错误提示', async () => {
    const snap = makeHostSnapshot()
    const { adapter } = makeAdapter(snap, async (req) => ({
      accepted: false,
      command: req.command,
      message: '目标玩家尚未连接',
    }))
    render(<ProductionShell adapter={adapter} />)

    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))
    const dispatchBtn = screen.getByRole('button', { name: /按住发给/ })
    fireEvent.pointerDown(dispatchBtn, { button: 0, pointerId: 1 })
    await act(async () => {
      vi.advanceTimersByTime(950)
    })
    fireEvent.pointerUp(dispatchBtn, { pointerId: 1 })
    vi.useRealTimers()
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('专属音频发送失败')
    })
  })

  it('P5Settings：缺少 Clipboard API 时点击复制显示手动复制提示，且试听失败时显示明确错误', async () => {
    const originalClipboard = navigator.clipboard
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    try {
      const run = vi.fn(async () => false)
      const snap = makeHostSnapshot({
        page: 'settings',
        setup: {
          ...makeHostSnapshot().setup,
          hostPrompt: '自定义主持提示词',
        },
      })
      render(<TooltipProvider><ProductionSettings state={snap} run={run} /></TooltipProvider>)

      // 试听失败时反馈错误
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^试听/ }))
      })
      expect(screen.getByText(/试听失败/)).toBeTruthy()

      // 切到提示词页 -> 展开主持提示词 -> 点击复制触发剪贴板不可用降级提示
      fireEvent.click(screen.getByRole('button', { name: '提示词' }))
      fireEvent.click(screen.getByRole('button', { name: /主持开场与控场/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /复制/ }))
      })
      expect(screen.getByText('当前环境不支持自动复制，请手动复制。')).toBeTruthy()
    } finally {
      Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true })
    }
  })

  it('ProductionWizardP2：预检异常时给出前往设置入口，且分给谁完成按钮在无可用动作时禁用', async () => {
    // 1. Done (GiveStep) 无可用 finish/save 动作时，完成按钮保持禁用
    const doneSnap = makeHostSnapshot({
      page: 'wizard',
      wizard: {
        step: 'Done',
        label: 'Done',
        folderSelected: true,
        title: '合成剧本',
        playerCount: 6,
        status: '',
        progress: '',
        readiness: '',
        busy: false,
        groups: [],
        flow: [],
        cards: [
          {
            name: '线索一',
            requiresGrant: true,
            flipped: false,
            roles: ['侦探'],
            sheets: [
              {
                name: '卡版 1',
                rows: 1,
                columns: 1,
                mirrored: false,
                hasFace: true,
                cells: [{ label: '卡 1', present: true, recipient: '侦探' }],
              },
            ],
          },
        ],
        actions: [
          { command: 'wizard.save-cards', label: '保存额外材料', enabled: false },
          { command: 'wizard.finish', label: '打开已导入剧本', enabled: false },
        ],
      },
    })
    const { adapter: doneAdapter, sent: doneCommands } = makeAdapter(doneSnap)
    render(<ProductionShell adapter={doneAdapter} />)
    // 从 CutStep 切到 GiveStep
    fireEvent.click(screen.getByRole('button', { name: '对，全部这样切' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '收入书架' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '收入书架' }))
    await waitFor(() => {
      expect(screen.getByText(/当前还不能收入书架/)).toBeTruthy()
      expect(doneCommands.some(c => c.command === 'wizard.finish' || c.command === 'wizard.save-cards')).toBe(false)
    })

    // 2. Folder 步骤 MinerU 预检异常时给出明确提示与去设置入口
    cleanup()
    const folderSnap = makeHostSnapshot({
      page: 'wizard',
      wizard: {
        step: 'Folder',
        label: 'Folder',
        folderSelected: false,
        title: '合成剧本',
        playerCount: 6,
        status: '',
        progress: '',
        readiness: '',
        busy: false,
        groups: [],
        flow: [],
        actions: [{ command: 'wizard.choose-folder', label: '选择目录', enabled: true }],
        preflight: {
          status: 'error',
          errorCode: 'MINERU_MISSING',
          summary: '未检测到 MinerU',
          detail: '请安装 MinerU',
          elapsedMs: 12,
          setupCommand: 'pip install mineru',
        },
      },
    })
    const { adapter: folderAdapter, sent: commands } = makeAdapter(folderSnap)
    render(<ProductionShell adapter={folderAdapter} />)

    expect(screen.getByText(/未检测到 MinerU/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '去设置' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'nav.settings', payload: {} })
    })
  })
})
