import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExperiencePanel } from './ExperiencePanel'
import { PrivateClueCards } from './components/PrivateClueCards'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import { SettingsPage } from './Settings'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { PrototypeAdapter } from './mock-adapter'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSnapshot(overrides?: Partial<PcShellSnapshot>): PcShellSnapshot {
  return {
    page: 'host',
    theme: 'dark',
    error: '',
    setup: {
      modelId: 'claude/sonnet-4',
      voiceId: 'local-kokoro',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 200000,
      chatWidth: 'Standard',
      dictationMode: 'Vad',
      dictationVadSilenceMs: 420,
      dictationDevice: '系统默认',
      dictationDevices: ['系统默认'],
      dictationAvailable: false,
      dictationStatus: '未检测到离线听写模型',
      dictationTesting: false,
      dictationLevel: 0,
      mineruAvailable: false,
      mineruStatus: '未安装 MinerU 4.0.1',
      ocrPythonPath: '',
      mineruExecutable: '',
      models: [
        { id: 'claude/sonnet-4', provider: 'Claude CLI', label: 'Sonnet 4', availability: 'Available', supportedReasoningEfforts: ['medium', 'high'] },
      ],
      voices: [
        { id: 'local-kokoro', label: '温润男声 · 本地' },
        { id: 'dashscope:own-1', label: '本机音色 · 云端' },
      ],
      ownVoice: true,
      voiceStep: '云端音色已就绪',
      feedback: false,
      busy: false,
      recordingVoice: false,
      prompts: [],
      presets: [],
      experienceJson: '',
      updateStatus: '',
      updateCheckBusy: false,
      motion: true,
    },
    session: {
      hasSession: false,
      title: '示例剧目一',
      state: 'Prepared',
      label: '0:00',
      currentPhase: 1,
      totalPhases: 3,
      phases: [
        { number: 1, title: '开场读本', isCurrent: true, isPast: false, status: '' },
        { number: 2, title: '第一轮搜证', isCurrent: false, isPast: false, status: '' },
        { number: 3, title: '真相揭晓', isCurrent: false, isPast: false, status: '' },
      ],
      seats: [
        { roleId: 'r1', name: '林医生', joined: true, status: '已入座' },
        { roleId: 'r2', name: '陈管家', joined: false, status: '未入座' },
      ],
      actions: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      submissionProgress: [],
      privateClueCards: [],
      privateClueReceipts: [],
      roleIds: ['r1', 'r2'],
      paletteOverrides: null,
    },
    host: {
      isBusy: false,
      isSpeaking: false,
      isListening: false,
      status: '就绪',
      messages: [],
      actions: [],
      contextUsage: '上下文 12%',
      countdownStatus: '',
      pendingCorrection: '',
    },
    wizard: null,
    tablet: null,
    ...overrides,
  } as unknown as PcShellSnapshot
}

function makeAdapter(snapshot: PcShellSnapshot, opts?: { failListOnce?: boolean }) {
  const current = snapshot
  const listeners = new Set<(snap: PcShellSnapshot) => void>()
  const commands: PcActionRequest[] = []
  let listCalls = 0
  const adapter = {
    getShellState: () => current,
    subscribeShell: (listener: (snap: PcShellSnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => current,
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      return { accepted: true, command: request.command }
    },
    listLibrary: async () => {
      listCalls += 1
      if (opts?.failListOnce && listCalls === 1) {
        throw new Error('模拟目录读取失败')
      }
      return [
        {
          key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
          title: '测试剧本一',
          playerCount: 6,
          canStart: true,
        },
      ]
    },
    previewLibrary: async () => ({
      key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
      title: '测试剧本一',
      playerCount: 6,
      canStart: true,
      materialCount: 2,
      synopsis: '剧本简介',
      roles: [{ name: '林医生', description: '外科医生' }],
      phases: [{ title: '开场读本' }, { title: '搜证讨论' }],
    }),
    getIntroReview: async () => ({
      key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-1' },
      synopsisText: '剧本简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [],
      roles: [],
    }),
  } as unknown as WebView2Adapter
  return { adapter, commands, getListCalls: () => listCalls }
}

describe('Wave 2A PC UI Remediation', () => {
  it('Item 7 & 11: 空主持页与暂停态均保持在 v2 外壳，含 SkipLink/nav/main/h1 且无遗留 world-dim', () => {
    const emptySnap = makeSnapshot({ page: 'host' })
    const { adapter: emptyAdapter } = makeAdapter(emptySnap)
    const { unmount } = render(<ProductionShell adapter={emptyAdapter} />)

    expect(document.getElementById('dm-v2')).not.toBeNull()
    expect(screen.getByRole('link', { name: '跳到主要内容' })).toHaveAttribute('href', '#main-content')
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeInTheDocument()
    expect(document.querySelector('main#main-content')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: '还没选剧本' })).toBeInTheDocument()
    expect(document.title).toContain('主持')
    expect(document.querySelector('.world-dim')).toBeNull()
    unmount()

    const pausedSnap = makeSnapshot({
      page: 'host',
      session: {
        ...makeSnapshot().session,
        hasSession: true,
        state: 'Paused',
        actions: [{ command: 'session.pause-resume', label: '恢复本局', enabled: true }],
      },
    })
    const { adapter: pausedAdapter } = makeAdapter(pausedSnap)
    render(<ProductionShell adapter={pausedAdapter} />)

    expect(document.querySelector('.world-dim')).toBeNull()
    const liveStage = document.querySelector('.v2-live-stage.is-dimmed')
    expect(liveStage).not.toBeNull()
    expect(liveStage).toHaveAttribute('inert')
    expect(screen.getByTestId('pause-overlay')).toBeInTheDocument()
  })

  it('Item 10: Settings.tsx 使用纯 ASCII tab/tabpanel ID 且 aria-controls 与 aria-labelledby 匹配', () => {
    const mockAdapter = { saveSettings: vi.fn() } as unknown as PrototypeAdapter
    render(
      <SettingsPage
        initial={{
          channel: 'Claude CLI',
          model: '默认模型',
          effort: 'medium',
          timeout: 60,
          speech: false,
          light: false,
          zoom: 1,
          tabletHost: 'http://127.0.0.1:5188',
        } as unknown as Parameters<typeof SettingsPage>[0]['initial']}
        adapter={mockAdapter}
      />,
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs.length).toBe(4)
    for (const tab of tabs) {
      expect(tab.id).toMatch(/^[\x20-\x7E]+$/)
      const controls = tab.getAttribute('aria-controls') ?? ''
      expect(controls).toMatch(/^[\x20-\x7E]+$/)
      expect(controls).toMatch(/(models|voice|appearance|tablet)$/)
    }
    const activeTab = tabs.find(t => t.getAttribute('aria-selected') === 'true')!
    const panel = document.getElementById(activeTab.getAttribute('aria-controls')!)
    expect(panel).not.toBeNull()
    expect(panel?.getAttribute('aria-labelledby')).toBe(activeTab.id)
  })

  it('Item 12: 剧本库目录加载失败时显示重试入口，重试成功后展示书架且流程项使用原生 button', async () => {
    const snap = makeSnapshot({ page: 'library' })
    const { adapter, getListCalls } = makeAdapter(snap, { failListOnce: true })
    render(<ProductionShell adapter={adapter} />)

    const retryBtn = await screen.findByRole('button', { name: '重新读取目录' })
    expect(getListCalls()).toBe(1)
    fireEvent.click(retryBtn)

    await waitFor(() => expect(getListCalls()).toBe(2))
    await screen.findByRole('option', { name: /测试剧本一/ })

    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const detail = await screen.findByTestId('shelf-detail')
    fireEvent.click(within(detail).getByRole('tab', { name: '流程' }))
    const phaseItems = within(detail).getAllByTestId('preview-phase')
    expect(phaseItems.length).toBe(2)
    expect(phaseItems[0].querySelector('button')).not.toBeNull()
  })

  it('Item 13, 14 & 16: P5Settings 分离试听与选用、PTT 禁用 VAD 阈值、诊断调用真实宿主探测并展示修复指引', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const pttSnap = makeSnapshot({
      setup: {
        ...makeSnapshot().setup,
        dictationMode: 'PushToTalk',
      },
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={pttSnap} run={run} />
      </TooltipProvider>,
    )

    // Item 13: 试听不触发 settings.save，只调用 settings.preview-selected-voice
    const previewBtn = screen.getByRole('button', { name: /试听.*温润男声/ })
    fireEvent.click(previewBtn)
    await waitFor(() => {
      expect(sent).toContainEqual({ command: 'settings.preview-selected-voice', payload: { text: 'local-kokoro' } })
    })
    expect(sent.some(c => c.command === 'settings.save')).toBe(false)

    // Item 13: PushToTalk 模式下停顿分段阈值禁用并标注仅自动收音生效
    fireEvent.click(screen.getByRole('button', { name: '语音听写' }))
    const vadInput = screen.getByLabelText(/停顿分段阈值/) as HTMLInputElement
    expect(vadInput.disabled).toBe(true)

    // Item 13 & 16: 诊断调用真实宿主命令 settings.check-diagnostics 并展示未就绪修复指引
    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    await waitFor(() => {
      expect(sent.some(c => c.command === 'settings.check-diagnostics')).toBe(true)
    })
    expect(screen.getByText(/MinerU 4\.0\.1/)).toBeInTheDocument()
  })

  it('Item 14: ExperiencePanel 本地校验超大文件并通过 role="alert" 提示而不调用提交', async () => {
    const preset = JSON.stringify(JSON.parse(readFileSync('../../design/tokens/runtime-presets.json', 'utf8'))[0])
    const run = vi.fn(async () => true)
    const snap = makeSnapshot({
      setup: {
        ...makeSnapshot().setup,
        experienceJson: preset,
        presets: [preset],
      },
    })
    const { container } = render(<ExperiencePanel setup={snap.setup} run={run} />)
    fireEvent.click(screen.getByRole('button', { name: '高级设置' }))
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const hugeFile = new File(['x'.repeat(9000)], 'huge.json', { type: 'application/json' })
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [hugeFile] } })
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/8 KB/)
    expect(run).not.toHaveBeenCalled()
  })

  it('Item 14: PrivateClueCards 发放失败时展示内联 role="alert" 错误反馈', async () => {
    const run = vi.fn(async () => false)
    const snap = makeSnapshot({
      session: {
        ...makeSnapshot().session,
        hasSession: true,
        state: 'Playing',
        roleIds: ['r1'],
        privateClueCards: [
          {
            cardId: 'c1',
            groupName: '第一轮线索',
            label: '带血的钥匙',
            recipientRoleId: 'r1',
            ratio: 0.71,
          },
        ],
      },
    })
    render(
      <PrivateClueCards
        session={snap.session}
        seats={[{ roleId: 'r1', name: '林医生', joined: true, image: null, holding: false, device: '', admin: false, online: true }]}
        compact={false}
        run={run}
        onClose={() => {}}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('ctrl-send-private-clue'))
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('Round 3: PrivateClueCards 初始打开不预选卡片（保留完整扇形），点击卡片后进入选中态且默认发送仍可用', async () => {
    const run = vi.fn(async () => true)
    const snap = makeSnapshot({
      session: {
        ...makeSnapshot().session,
        hasSession: true,
        state: 'Playing',
        roleIds: ['r1', 'r2'],
        privateClueCards: [
          { cardId: 'c1', groupName: '第一幕人物线索', label: '高木折浩', recipientRoleId: null, ratio: 0.71 },
          { cardId: 'c2', groupName: '第一幕人物线索', label: '森田木果', recipientRoleId: null, ratio: 0.71 },
        ],
      },
    })
    const { container } = render(
      <PrivateClueCards
        session={snap.session}
        seats={[
          { roleId: 'r1', name: '高木折浩', joined: true, image: null, holding: false, device: '', admin: true, online: true },
          { roleId: 'r2', name: '森田木果', joined: true, image: null, holding: false, device: '', admin: false, online: true },
        ]}
        compact={false}
        run={run}
        onClose={() => {}}
      />,
    )
    const fan = container.querySelector('.fan')
    expect(fan).not.toBeNull()
    expect(fan!.classList.contains('has')).toBe(false)
    const cards = container.querySelectorAll<HTMLButtonElement>('.fan .cd')
    expect(cards).toHaveLength(2)
    expect(cards[0].classList.contains('on')).toBe(false)
    expect(cards[0].getAttribute('aria-pressed')).toBe('false')
    expect(cards[1].classList.contains('on')).toBe(false)

    // 未点卡片直接点击私发按钮仍使用第一张卡作为有效默认项
    await act(async () => {
      fireEvent.click(screen.getByTestId('ctrl-send-private-clue'))
    })
    expect(run).toHaveBeenCalledWith({
      command: 'session.send-private-clue',
      payload: { cardId: 'c1', roleId: 'r1' },
    })

    // 点击第二张卡片后才激活 .fan.has 与 .cd.on
    fireEvent.click(cards[1])
    expect(fan!.classList.contains('has')).toBe(true)
    expect(cards[0].classList.contains('on')).toBe(false)
    expect(cards[1].classList.contains('on')).toBe(true)
    expect(cards[1].getAttribute('aria-pressed')).toBe('true')
  })

  it('Audit Round 1: V2ModelPicker 不渲染多余的 dialog-close 按钮，且设置诊断收到异步宿主结果后立即刷新且不重复文案', async () => {
    const run = vi.fn(async () => true)
    const initialSnap = makeSnapshot({
      setup: {
        ...makeSnapshot().setup,
        dictationAvailable: false,
        diagnostics: undefined,
      },
    })
    const { rerender } = render(
      <div id="dm-v2">
        <ProductionSettings state={initialSnap} run={run} />
      </div>,
    )

    // 打开 V2ModelPicker，确认无多余 dialog-close 按钮
    fireEvent.click(screen.getByRole('button', { name: '模型选择' }))
    const mp = screen.getByRole('dialog')
    expect(mp).toBeInTheDocument()
    expect(mp.querySelector('[data-slot="dialog-close"]')).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })

    // 切到诊断页并点击全部检查（宿主异步执行期间先返回 true）
    fireEvent.click(screen.getByTestId('settings-nav-diagnostics'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    })

    // 宿主异步完成后推送真实 setup.diagnostics，UI 必须立即刷新而非被同步 fallback 永久遮蔽
    const liveSnap = makeSnapshot({
      setup: {
        ...initialSnap.setup,
        diagnostics: {
          checking: false,
          checkedAt: '12:00:00',
          ocr: { status: 'ok', errorCode: 'OK', summary: '备用 OCR 解释器已配置', detail: '/usr/bin/python', elapsedMs: 12 },
          mineru: { status: 'ok', errorCode: 'OK', summary: 'MinerU 4.0.1 就绪（专属目录，遥测已关闭）', detail: 'ok', elapsedMs: 42 },
          dictation: { status: 'warn', errorCode: 'DICTATION_MODEL_MISSING', summary: '缺少本机语音模型与 VAD 文件', detail: '请放入模型', elapsedMs: 5 },
        },
      },
    })
    rerender(
      <div id="dm-v2">
        <ProductionSettings state={liveSnap} run={run} />
      </div>,
    )

    const details = screen.getAllByTestId('diagnostics-check-detail').map(el => el.textContent ?? '')
    expect(details[1]).toContain('MinerU 4.0.1 就绪')
    expect(details[3]).toContain('缺少本机语音模型与 VAD 文件')
    expect(details[3]).not.toContain('未发现可用模型')
  })

  it('Audit Round 2: 导入向导 MinerU 预检卡与 drop 区域分栏排布且按钮可正常点击，Codex CLI 不重复显示 Co 文本', async () => {
    const preflightSnap = makeSnapshot({
      page: 'wizard',
      wizard: {
        step: 'Folder',
        title: '测试剧本',
        playerCount: 5,
        folderSelected: false,
        busy: false,
        canBack: false,
        canNext: false,
        error: '',
        progress: '',
        status: '',
        readiness: '',
        groups: [],
        flow: [],
        review: null,
        sheet: null,
        assignments: [],
        actions: [{ command: 'wizard.choose-folder', label: '选文件夹', enabled: true }],
        preflight: {
          status: 'warn',
          errorCode: 'MINERU_NOT_FOUND',
          summary: '未检测到 MinerU 4.0.1',
          detail: '请先安装 MinerU 4.0.1 并关闭遥测',
          setupCommand: 'pip install mineru==4.0.1',
        },
      },
    } as unknown as Partial<PcShellSnapshot>)
    const { adapter, commands } = makeAdapter(preflightSnap)
    render(
      <TooltipProvider>
        <ProductionShell adapter={adapter as unknown as WebView2Adapter} />
      </TooltipProvider>,
    )

    const preflight = await screen.findByRole('region', { name: 'MinerU 隐私预检指引' })
    const dropCol = preflight.closest('.wz-drop-col')
    expect(dropCol).not.toBeNull()
    expect(dropCol?.querySelector('button.drop')).not.toBeNull()

    await act(async () => {
      fireEvent.click(within(preflight).getByRole('button', { name: '重新检查' }))
      fireEvent.click(within(preflight).getByRole('button', { name: '前往设置诊断' }))
    })
    expect(commands.map(c => c.command)).toContain('settings.check-diagnostics')
    expect(commands.map(c => c.command)).toContain('nav.settings')

    cleanup()

    // Settings V2ModelPicker: Codex CLI should render icon without duplicate "Co" fallback span
    const run = vi.fn(async () => true)
    const settingsSnap = makeSnapshot({
      setup: {
        ...makeSnapshot().setup,
        models: [
          { id: 'claude/sonnet-4', provider: 'Claude CLI', label: 'Sonnet 4', availability: 'Available', supportedReasoningEfforts: ['medium', 'high'] },
          { id: 'codex/gpt-5.4', provider: 'Codex CLI', label: 'GPT-5.4', availability: 'Available', supportedReasoningEfforts: ['medium', 'high', 'xhigh'] },
        ],
      },
    })
    render(
      <div id="dm-v2">
        <ProductionSettings state={settingsSnap} run={run} />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '模型选择' }))
    const codexBtn = screen.getByRole('button', { name: 'Codex CLI' })
    expect(codexBtn.querySelector('svg.lg.codex')).not.toBeNull()
    expect(codexBtn.textContent?.trim()).toBe('')
  })
})
