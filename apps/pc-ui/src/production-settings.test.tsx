import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'

afterEach(cleanup)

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
  it('移除保存按钮，点击主题与听写设置立即自动保存并支持展示平板二维码', () => {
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
    expect(screen.getByAltText('平板扫码连接二维码')).toBeTruthy()
    expect(screen.getByText('已开 · 192.168.1.101:5188/')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '日场' }))
    expect(onThemePreview).toHaveBeenCalledWith(true)
    expect(sent.at(-1)).toMatchObject({ command: 'settings.save', payload: { lightTheme: true } })

    fireEvent.click(screen.getByRole('button', { name: '手动按住/开关' }))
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

  it('阈值超范围时弹出提示且不自动提交保存', () => {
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

    fireEvent.change(screen.getByLabelText('停顿分段阈值（毫秒）'), { target: { value: '200' } })
    fireEvent.blur(screen.getByLabelText('停顿分段阈值（毫秒）'))
    expect(screen.getByRole('alert').textContent).toContain('300 至 3000')
    expect(sent.some(r => r.command === 'settings.save')).toBe(false)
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

    fireEvent.click(screen.getByRole('button', { name: '设为管理员' }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 0, column: 0, desired: true },
    })
  })

  it('按设备展示在线、离线与多管理员授权列表，不渲染旧角色管理员开关', () => {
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

    expect(screen.getByText('平板 A')).toBeTruthy()
    expect(screen.getByText('平板 B')).toBeTruthy()
    expect(screen.getByText('还没选角色')).toBeTruthy()
    expect(screen.getByText('平板 C')).toBeTruthy()
    expect(screen.getByText('离线')).toBeTruthy()

    // 旧角色管理员 Toggle 不再渲染
    expect(screen.queryByRole('switch', { name: '管理员' })).toBeNull()

    // 在线非管理员有「设为管理员」，在线管理员有「撤销」，离线管理员没有操作按钮（只剩 2 个操作按钮 + 1 个撤销全部）
    fireEvent.click(screen.getByRole('button', { name: '设为管理员' }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 1, column: 0, desired: true },
    })

    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 0, column: 0, desired: false },
    })
  })
})
