import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'

afterEach(() => { cleanup(); vi.useRealTimers() })

function createSnapshot(overrides?: Partial<PcShellSnapshot['setup']>): PcShellSnapshot {
  return {
    page: 'settings',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'None', label: '',
      title: '测试剧目', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
      revealedText: null, restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
      dictationAvailable: true, isListening: false, dictationHint: '', inputText: '',
      status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
      dictationPartial: '', dictationLevel: 0, dictationProcessing: false,
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '就绪',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
      voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' }],
      chatWidth: 'Wide',
      mineruExecutable: '',
      ocrPythonPath: '',
      hostPrompt: '',
      flowPrompt: '',
      canExportLogs: false,
      dictationAvailable: true,
      dictationMode: 'Vad',
      dictationVadSilenceMs: 700,
      dictationDevice: '系统默认',
      microphones: ['系统默认', 'USB 桌面麦'],
      micTesting: false,
      micLevel: 0,
      ...overrides,
    },
    wizard: null,
    tablet: null,
  }
}

describe('生产设置页即时生效与二维码展示', () => {
  it('移除保存按钮，点击主题与听写设置立即自动保存并保留设备操作', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const onThemePreview = vi.fn()

    const withTablet = createSnapshot()
    withTablet.tablet = {
      running: true,
      summary: '',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: [],
      addresses: ['http://192.168.1.101:5188/'],
      selectedAddress: 'http://192.168.1.101:5188/',
      roles: [],
      grantStatus: '',
      floorQueue: [],
      adminCount: 0,
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }

    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings
          state={withTablet}
          run={run}
          onThemeChange={(light, save) => { onThemePreview(light); void save() }}
        />
      </TooltipProvider>
    )

    expect(screen.queryByRole('button', { name: '保存设置' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '平板' }))
    expect(screen.getByText('已连平板 · 0')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect(document.querySelectorAll('.p5-tcard')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: /日场/ }))
    expect(onThemePreview).toHaveBeenCalledWith(true)
    expect(sent.at(-1)).toMatchObject({ command: 'settings.save', payload: { lightTheme: true } })
    await waitFor(() => expect(document.querySelector('.sc-under')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: '语音听写' }))
    fireEvent.click(screen.getByRole('button', { name: '手动按住开关' }))
    fireEvent.change(screen.getByLabelText('停顿分段阈值（毫秒）'), { target: { value: '1250' } })
    fireEvent.blur(screen.getByLabelText('停顿分段阈值（毫秒）'))
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    fireEvent.click(screen.getByRole('button', { name: '测试麦克风' }))

    expect(sent).toContainEqual({ command: 'settings.refresh-microphones', payload: {} })
    expect(sent).toContainEqual({ command: 'settings.toggle-mic-test', payload: { device: '系统默认' } })

    rerender(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ micTesting: true, micLevel: 64.4 })} run={run} />
      </TooltipProvider>
    )
    expect(screen.getByRole('button', { name: '停止测试' })).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: '麦克风电平' }).getAttribute('aria-valuenow')).toBe('64')

    const lastSave = [...sent].reverse().find(r => r.command === 'settings.save')
    expect(lastSave).toBeDefined()
    if (lastSave && lastSave.command === 'settings.save') {
      expect(lastSave.payload.lightTheme).toBe(true)
      expect(lastSave.payload.dictationMode).toBe('PushToTalk')
      expect(lastSave.payload.dictationVadSilenceMs).toBe(1250)
      expect(lastSave.payload.dictationDevice).toBe('系统默认')
    }
  })

  it('听写阈值滑块将低于最小值的输入限制为 300 毫秒', () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot()} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '语音听写' }))
    fireEvent.change(screen.getByLabelText('停顿分段阈值（毫秒）'), { target: { value: '200' } })
    fireEvent.blur(screen.getByLabelText('停顿分段阈值（毫秒）'))
    expect(screen.getByLabelText('停顿分段阈值（毫秒）').getAttribute('min')).toBe('300')
    expect(sent).toContainEqual(expect.objectContaining({ command: 'settings.save', payload: expect.objectContaining({ dictationVadSilenceMs: 300 }) }))
  })

  it('没有管理员时电脑仍可明确授权首台在线平板', () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const snapshot = createSnapshot()
    snapshot.tablet = {
      running: true,
      summary: '',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: [],
      roles: [],
      grantStatus: '',
      floorQueue: [],
      adminCount: 0,
      devices: [{ id: 'd1', label: '待授权平板', roleName: '还没选角色', admin: false, online: true }],
    }

    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '平板' }))
    fireEvent.click(screen.getByRole('button', { name: '设为管理员' }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 0, column: 0, desired: true },
    })
  })

  it('按设备展示在线、离线与多管理员授权列表，不渲染旧角色管理员开关', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const snapshot = createSnapshot()
    snapshot.tablet = {
      running: true,
      summary: '已加入 1 / 5',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: ['沈知微'],
      addresses: ['http://192.168.1.101:5188/'],
      selectedAddress: 'http://192.168.1.101:5188/',
      roles: [{ label: '沈知微', admin: true, cards: [] }],
      grantStatus: '',
      floorQueue: [],
      adminCount: 2,
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      devices: [
        { id: 'd1', label: '平板 A', roleName: '沈知微', admin: true, online: true },
        { id: 'd2', label: '平板 B', roleName: '还没选角色', admin: false, online: true },
        { id: 'd3', label: '平板 C', roleName: '顾言', admin: true, online: false },
      ],
    }

    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '平板' }))
    expect(screen.getByText('平板 A')).toBeTruthy()
    expect(screen.getByText('平板 B')).toBeTruthy()
    expect(screen.getByText('还没选角色')).toBeTruthy()
    expect(screen.getByText('平板 C')).toBeTruthy()
    expect(screen.getByText('离线')).toBeTruthy()

    // 旧角色管理员 Toggle 不再渲染
    expect(screen.queryByRole('switch', { name: '管理员' })).toBeNull()

    // 在线非管理员有「设为管理员」，在线管理员须按住撤销，离线管理员没有操作按钮。
    fireEvent.click(screen.getByRole('button', { name: '设为管理员' }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 1, column: 0, desired: true },
    })

    const hold = screen.getByRole('button', { name: '按住撤销' })
    vi.useFakeTimers()
    fireEvent.pointerDown(hold)
    await act(async () => { vi.advanceTimersByTime(899) })
    expect(sent.some(req => req.command === 'tablet.edit' && req.payload.operation === 'device-admin' && req.payload.desired === false)).toBe(false)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 0, column: 0, desired: false },
    })
    vi.useRealTimers()
  })

  it('按分区导航切换到固定提示词查看器，展开后可复制行号源码', async () => {
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({ hostPrompt: '主持人第一行\n主持人第二行' })
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '提示词' }))
    const prompt = screen.getByRole('button', { name: /主持开场与控场/ })
    expect(prompt.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(prompt)
    expect(screen.getByText('主持人第一行')).toBeTruthy()
    expect(screen.getByText('01')).toBeTruthy()
    fireEvent.click(prompt.closest('.p5-pitem')!.querySelector('.p5-vbar button')!)
    expect(await screen.findByRole('button', { name: '已复制' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('主持人第一行\n主持人第二行')
  })

  it('主持人试听时在同一行显示跳动声纹并调用真实试听命令', async () => {
    const run = vi.fn(async () => true)
    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot()} run={run} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: '试听' }))
    expect(await screen.findByLabelText('试听中')).toBeTruthy()
    expect(run).toHaveBeenCalledWith({ command: 'settings.preview-selected-voice', payload: { text: 'zh-CN-XiaoxiaoNeural' } })
  })

  it('模型选择器关闭时隐藏选项并支持键盘导航与 Esc 关闭', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const snapshot = createSnapshot({
      models: [
        { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] },
        { id: 'claude/opus-4.6', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['high'] },
      ],
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    const trigger = screen.getByRole('combobox', { name: '模型选择' })
    const listbox = trigger.parentElement!.querySelector('[role="listbox"]')!
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(listbox.getAttribute('aria-hidden')).toBe('true')
    expect(listbox.hasAttribute('inert')).toBe(true)

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(listbox.getAttribute('aria-hidden')).toBe('false')
    expect(listbox.hasAttribute('inert')).toBe(false)

    fireEvent.keyDown(listbox, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('option', { name: 'Opus 4.6' }))
    expect(sent).toContainEqual(expect.objectContaining({ command: 'settings.save', payload: expect.objectContaining({ modelId: 'claude/opus-4.6' }) }))
  })

  it('依赖诊断逐项走完进度并区分正常与未就绪结果', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({ ocrPythonPath: 'C:/python.exe', mineruExecutable: '', dictationAvailable: false })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    fireEvent.click(screen.getByRole('button', { name: '全部检查' }))
    expect(screen.getByRole('button', { name: '检查中…' })).toBeTruthy()

    await act(async () => { await vi.advanceTimersByTimeAsync(2200) })
    expect(screen.getByRole('button', { name: '重新检查' })).toBeTruthy()
    expect(screen.getByText('3 项正常 · 2 项需关注')).toBeTruthy()
    expect(screen.getAllByText('正常')).toHaveLength(3)
    expect(screen.getAllByText('未就绪')).toHaveLength(2)
    vi.useRealTimers()
  })
})
