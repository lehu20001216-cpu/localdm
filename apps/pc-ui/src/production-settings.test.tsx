import { readFileSync } from 'node:fs'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'

afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear() })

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
  it('only enables enrollment after explicit consent, and consumes each consent once', () => {
    const run = vi.fn(async () => true)
    render(<TooltipProvider><ProductionSettings state={createSnapshot({feedback:false})} run={run}/></TooltipProvider>)
    fireEvent.click(screen.getByRole('button', { name: /自己的声音/ }))
    const record = screen.getByRole('button', { name: '开始录' }) as HTMLButtonElement
    expect(record.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /这是我本人的声音/ }))
    fireEvent.click(record)
    expect(run).toHaveBeenLastCalledWith({command:'settings.enroll',payload:{consent:true}})
    expect(record.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '不录了' }))
    fireEvent.click(screen.getByRole('switch',{name:'等太久响一声'}))
    expect(run).toHaveBeenLastCalledWith({command:'settings.toggle-feedback',payload:{}})
  })

  it('录音时朗读稿与真实状态仍可见，只能取消，不能重复建档', () => {
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({ feedback: false, recordingVoice: true, busy: true, voiceStep: '正在录音' })
    render(<TooltipProvider><ProductionSettings state={snapshot} run={run}/></TooltipProvider>)
    expect(screen.getByRole('region', { name: '录音朗读稿' }).textContent).toContain('今天的天气很好')
    expect(screen.getByText('正在录音')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '开始录' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消录音' }))
    expect(run).toHaveBeenLastCalledWith({ command: 'settings.cancel-enrollment', payload: {} })
  })

  it('uses the newly approved voice for preview, protects it during play and drops it on deletion', async () => {
    const run = vi.fn(async () => true)
    const page = (state: PcShellSnapshot) => <TooltipProvider><ProductionSettings state={state} run={run}/></TooltipProvider>
    const old = createSnapshot({feedback:false, ownVoice:true, voiceStep:'正在审核'})
    const {rerender} = render(page(old))
    fireEvent.click(screen.getByRole('button', { name: /自己的声音/ }))
    fireEvent.click(screen.getByRole('button', { name: '用这个声音' }))
    expect(run).toHaveBeenLastCalledWith({command:'settings.refresh-enrollment',payload:{}})
    const voiceId = 'dashscope:cosyvoice-v3.5-plus-ld01234567-0123456789abcdef'
    const ready = createSnapshot({feedback:false, ownVoice:true, voiceId, voices:[{id:voiceId,label:'本机音色'}]})
    for (const phase of ['Playing','Paused'] as const) {
      rerender(page({...ready, session:{...ready.session, state:phase}}))
      expect((screen.getByRole('button', { name: '按住删除云端的声音' }) as HTMLButtonElement).disabled).toBe(true)
    }
    fireEvent.click(screen.getByRole('button', { name: '返回设置' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^试听/ })) })
    expect(run).toHaveBeenLastCalledWith({command:'settings.preview-selected-voice',payload:{text:voiceId}})
    fireEvent.click(screen.getByRole('button', { name: /^停止试听/ }))
    rerender(page(ready))
    fireEvent.click(screen.getByRole('button', { name: /自己的声音/ }))
    vi.useFakeTimers()
    fireEvent.pointerDown(screen.getByRole('button', { name: '按住删除云端的声音' }), { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(900) })
    vi.useRealTimers()
    expect(run).toHaveBeenLastCalledWith({command:'settings.delete-enrollment',payload:{}})
    rerender(page(createSnapshot({feedback:false,ownVoice:false})))
    expect(screen.queryByRole('button', { name: '按住删除云端的声音' })).toBeNull()
    expect((screen.getByRole('button', { name: '开始录' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('点一张预设整套换上，下面几行改了立刻生效，调过能恢复原样', async () => {
    const presets = JSON.parse(readFileSync('../../design/tokens/runtime-presets.json','utf8')).map((p:unknown)=>JSON.stringify(p)) as string[]
    const run = vi.fn(async () => true)
    const page = (experienceJson: string | null) => <TooltipProvider><ProductionSettings state={createSnapshot({presets, experienceJson})} run={run}/></TooltipProvider>
    const { rerender } = render(page(null))
    fireEvent.click(screen.getByRole('button',{name:'预设'}))
    expect(screen.queryByRole('group', { name: '语气' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:/^沉浸/})) })
    expect(run).toHaveBeenLastCalledWith({command:'settings.experience',payload:{text:presets[0]}})
    rerender(page(presets[0]))
    await act(async () => { fireEvent.click(within(screen.getByRole('group', { name: '语气' })).getByRole('button', { name: '亲切' })) })
    const warm = presets[0].replace('calm','warm')
    expect(run).toHaveBeenLastCalledWith({command:'settings.experience',payload:{text:warm}})
    rerender(page(warm))
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:'恢复这套原样'})) })
    expect(run).toHaveBeenLastCalledWith({command:'settings.experience',payload:{text:presets[0]}})
    await act(async () => { fireEvent.click(screen.getByRole('button',{name:'不用预设'})) })
    expect(run).toHaveBeenLastCalledWith({command:'settings.experience',payload:{text:'default'}})
  })

  it('背景音量松手才存；导入的文件不是预设就什么都不改', async () => {
    const presets = JSON.parse(readFileSync('../../design/tokens/runtime-presets.json','utf8')).map((p:unknown)=>JSON.stringify(p)) as string[]
    const run = vi.fn(async () => true)
    render(<TooltipProvider><ProductionSettings state={createSnapshot({presets, experienceJson: presets[0]})} run={run}/></TooltipProvider>)
    fireEvent.click(screen.getByRole('button',{name:'预设'}))
    const volume = screen.getByRole('slider', { name: '背景音量' })
    fireEvent.change(volume, { target: { value: '77' } })
    expect(run).not.toHaveBeenCalled()
    await act(async () => { fireEvent.pointerUp(volume) })
    expect(run).toHaveBeenLastCalledWith({command:'settings.experience',payload:{text:presets[0].replace('"volume":30','"volume":77')}})
    run.mockClear()
    await act(async () => { fireEvent.change(screen.getByLabelText('选择预设文件'), { target: { files: [new File(['{}'], 'x.json')] } }) })
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('不是预设'))
    expect(run).not.toHaveBeenCalled()
  })

  it('通过设置页生产 IPC 发起或取消更新检查并显示宿主状态', () => {
    const run = vi.fn(async () => true)
    render(<TooltipProvider><ProductionSettings state={createSnapshot({ updateStatus: '自动更新尚未配置' })} run={run} /></TooltipProvider>)
    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    expect(screen.getByTestId('update-check-status').textContent).toBe('自动更新尚未配置')
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }))
    expect(run).toHaveBeenCalledWith({ command: 'settings.check-updates', payload: {} })

    cleanup()
    render(<TooltipProvider><ProductionSettings state={createSnapshot({ updateCheckBusy: true })} run={run} /></TooltipProvider>)
    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    fireEvent.click(screen.getByRole('button', { name: '取消检查' }))
    expect(run).toHaveBeenLastCalledWith({ command: 'settings.cancel-update-check', payload: {} })
  })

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
    expect(screen.getByRole('heading', { name: '还没有平板连上' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    fireEvent.click(screen.getByRole('button', { name: '开局自动熄灯' }))
    expect(onThemePreview).toHaveBeenCalledWith(true)
    expect(sent.at(-1)).toMatchObject({ command: 'settings.save', payload: { lightTheme: true } })

    fireEvent.click(screen.getByRole('button', { name: '听写' }))
    fireEvent.change(screen.getByLabelText('停多久算说完'), { target: { value: '1250' } })
    fireEvent.blur(screen.getByLabelText('停多久算说完'))
    fireEvent.click(screen.getByRole('button', { name: '按住说话' }))
    fireEvent.click(screen.getByRole('button', { name: '重新找麦克风' }))
    fireEvent.click(screen.getByRole('button', { name: '测试麦克风' }))

    expect(sent).toContainEqual({ command: 'settings.refresh-microphones', payload: {} })
    expect(sent).toContainEqual({ command: 'settings.toggle-mic-test', payload: { device: '系统默认' } })

    rerender(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ micTesting: true, micLevel: 64.4 })} run={run} />
      </TooltipProvider>
    )
    expect(screen.getByRole('button', { name: /停止测试/ })).toBeTruthy()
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

    fireEvent.click(screen.getByRole('button', { name: '听写' }))
    fireEvent.change(screen.getByLabelText('停多久算说完'), { target: { value: '200' } })
    fireEvent.blur(screen.getByLabelText('停多久算说完'))
    expect(screen.getByLabelText('停多久算说完').getAttribute('min')).toBe('300')
    expect(sent).toContainEqual(expect.objectContaining({ command: 'settings.save', payload: expect.objectContaining({ dictationVadSilenceMs: 300 }) }))
  })

  it('手机卡一次给全部人，坐错的人按住才离座', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => { sent.push(req); return true })
    const snapshot = createSnapshot()
    snapshot.tablet = {
      running: true, summary: '', status: '', error: null, localUrl: '', joinedRoles: ['甲', '乙'],
      roles: [{ label: '甲', admin: false, cards: [{ label: '手机', granted: true }] }, { label: '乙', admin: false, cards: [{ label: '手机', granted: false }, { label: '相册', granted: false }] }],
    }
    render(<TooltipProvider><ProductionSettings state={snapshot} run={run} /></TooltipProvider>)
    fireEvent.click(screen.getByTestId('settings-nav-tablet'))
    const cards = screen.getByRole('group', { name: '允许看解锁后的手机卡' })
    expect(within(cards).getByRole('button', { name: '逐个定' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => { fireEvent.click(within(cards).getByRole('button', { name: '全部' })) })
    expect(sent.map(req => req.payload)).toEqual([{ operation: 'grant', row: 1, column: 0, desired: true }, { operation: 'grant', row: 1, column: 1, desired: true }])
    fireEvent.click(screen.getByRole('button', { name: '选人' }))
    vi.useFakeTimers()
    fireEvent.pointerDown(screen.getByRole('button', { name: '按住让乙离座' }), { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(900) })
    vi.useRealTimers()
    expect(sent.at(-1)).toEqual({ command: 'tablet.edit', payload: { operation: 'release-role', row: 1, column: 0, desired: true } })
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
      adminCount: 0,
      devices: [{ id: 'd1', label: '待授权平板', roleName: '还没选角色', admin: false, online: true }],
    }

    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '平板' }))
    fireEvent.click(screen.getByRole('button', { name: /设为管理员/ }))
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
    expect(screen.getByText('断开了')).toBeTruthy()

    // 旧角色管理员 Toggle 不再渲染
    expect(screen.queryByRole('switch', { name: '管理员' })).toBeNull()

    // 在线非管理员有「设为管理员」，在线管理员须按住撤销，离线管理员没有操作按钮。
    fireEvent.click(screen.getByRole('button', { name: /设为管理员/ }))
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 1, column: 0, desired: true },
    })

    const hold = screen.getByRole('button', { name: /按住撤下/ })
    vi.useFakeTimers()
    fireEvent.pointerDown(hold, { button: 0 })
    await act(async () => { vi.advanceTimersByTime(899) })
    expect(sent.some(req => req.command === 'tablet.edit' && req.payload.operation === 'device-admin' && req.payload.desired === false)).toBe(false)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(sent).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 0, column: 0, desired: false },
    })
    vi.useRealTimers()
  })

  it('提示词页直接看到原文，可以整段复制', async () => {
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
    expect(screen.getByText('主持人第一行')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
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
    fireEvent.click(screen.getByRole('button', { name: /^试听/ }))
    expect(await screen.findByText('试听中')).toBeTruthy()
    expect(run).toHaveBeenCalledWith({ command: 'settings.preview-selected-voice', payload: { text: 'local-kokoro' } })
  })

  it('设置页模型带图标，名称规整不漏出原始标识；不可用项保留提示且不能选', () => {
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({
      modelId: 'legacy/private-id',
      models: [{ id: 'codex/gpt-6.2-sol', provider: 'OpenAI', label: 'gpt-6.2-sol', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
    })
    render(<TooltipProvider><ProductionSettings state={snapshot} run={run} /></TooltipProvider>)
    const trigger = screen.getByRole('button', { name: /换模型/ })
    expect(trigger.textContent).toContain('用不了')
    expect(trigger.textContent).not.toContain('private-id')
    fireEvent.click(trigger)
    expect((screen.getByRole('option', { name: /现在用不了/ }) as HTMLButtonElement).disabled).toBe(true)
    const option = screen.getByRole('option', { name: 'GPT 6.2 Sol' })
    expect(option.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
    fireEvent.click(option)
    expect(trigger.textContent).toContain('GPT 6.2 Sol')
    expect(trigger.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      command: 'settings.save', payload: expect.objectContaining({ modelId: 'codex/gpt-6.2-sol' }),
    }))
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

    const trigger = screen.getByRole('button', { name: /换模型/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox', { name: '模型列表' })).toBeNull()

    trigger.focus()
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const listbox = screen.getByRole('listbox', { name: '模型列表' })
    expect(listbox).toBeTruthy()

    fireEvent.keyDown(listbox, { key: 'Escape' })
    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('listbox', { name: '模型列表' })).toBeNull()
      expect(document.activeElement).toBe(trigger)
    })

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('option', { name: 'Claude Opus 4.6' }))
    expect(sent).toContainEqual(expect.objectContaining({ command: 'settings.save', payload: expect.objectContaining({ modelId: 'claude/opus-4.6' }) }))
  })

  it('依赖诊断逐项走完进度并区分正常与未就绪结果', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({ ocrPythonPath: 'C:/python.exe', mineruExecutable: '', dictationAvailable: false })
    Object.assign(snapshot.setup, { mineruAvailable: true })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    fireEvent.click(screen.getByRole('button', { name: '全部检查' }))
    expect(screen.getByRole('button', { name: '检查中' })).toBeTruthy()

    await act(async () => { await vi.advanceTimersByTimeAsync(2200) })
    expect(screen.getByRole('button', { name: '重新检查' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '一处 要处理' })).toBeTruthy()
    expect(screen.getAllByTestId('diagnostics-ok')).toHaveLength(4)
    expect(screen.getByText(/MinerU 可用/)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: '听写要处理' })).getByText(/缺少 Qwen3-ASR/)).toBeTruthy()
    vi.useRealTimers()
  })

  it('未选模型或音色时修改外观、自动朗读与听写设置仍正常保存，且外观页无重复听写卡', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ modelId: '', voiceId: '' })} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('switch', { name: '写好就念' }))
    expect(sent).toContainEqual({
      command: 'settings.save-preferences',
      payload: expect.objectContaining({ autoRead: true }),
    })

    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect(screen.queryByRole('heading', { name: '听写' })).toBeNull()
    expect(screen.queryByTestId('dictation-mic-test')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '开局自动熄灯' }))
    expect(sent).toContainEqual({
      command: 'settings.save-preferences',
      payload: expect.objectContaining({ lightTheme: true, chatWidth: 'Wide' }),
    })

    fireEvent.click(screen.getByRole('button', { name: '听写' }))
    fireEvent.click(screen.getByRole('button', { name: '按住说话' }))
    expect(sent).toContainEqual({
      command: 'settings.save-preferences',
      payload: expect.objectContaining({ dictationMode: 'PushToTalk' }),
    })
  })

  it('P3 外观页的主持背景可关闭，重进仍关闭且无需发送设置命令', () => {
    const run = vi.fn(async () => true)
    render(<TooltipProvider><ProductionSettings state={createSnapshot()} run={run} /></TooltipProvider>)
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    const slider = () => screen.getByRole('slider', { name: '主持背景画面浓淡' })
    fireEvent.change(slider(), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: '主持人' }))
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect((slider() as HTMLInputElement).value).toBe('0')
    expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ command: 'settings.save' }))
  })

  it('外观页支持主持字幕字号写 localStorage 并派发事件，支持界面缩放调用 window.zoom 并保存', () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const onNarrationSize = vi.fn()
    window.addEventListener('localdm:narration-size', onNarrationSize)

    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ modelId: '', voiceId: '', zoom: 1 })} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    const theaterBtn = screen.getByRole('button', { name: '特大' })
    fireEvent.click(theaterBtn)
    expect(localStorage.getItem('localdm.pc.narrationSize')).toBe('theater')
    expect(onNarrationSize).toHaveBeenCalledTimes(1)
    expect((onNarrationSize.mock.calls[0][0] as CustomEvent).detail).toBe('theater')
    expect(theaterBtn.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector<HTMLElement>('.prev .say')!.style.fontSize).toBe('62px')

    fireEvent.click(screen.getByRole('button', { name: '125%' }))
    expect(sent).toContainEqual({ command: 'window.zoom', payload: { zoom: 1.25 } })
    expect(sent).toContainEqual({
      command: 'settings.save-preferences',
      payload: expect.objectContaining({ zoom: 1.25 }),
    })

    const motionSwitch = screen.getByRole('switch', { name: '动效' })
    expect(motionSwitch.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(motionSwitch)
    expect(motionSwitch.getAttribute('aria-checked')).toBe('false')
    expect(sent).toContainEqual({
      command: 'settings.save-preferences',
      payload: expect.objectContaining({ motion: false }),
    })

    window.removeEventListener('localdm:narration-size', onNarrationSize)
  })

  it('外观页字幕字号兼容旧值并在收到自定义事件与 storage 事件时立即同步', () => {
    const run = vi.fn(async () => true)
    localStorage.setItem('localdm.pc.narrationSize', 'comfortable')

    const { unmount } = render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ modelId: '', voiceId: '', zoom: 1 })} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect(screen.getByRole('button', { name: '大' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector<HTMLElement>('.prev .say')!.style.fontSize).toBe('53px')

    act(() => {
      window.dispatchEvent(new CustomEvent('localdm:narration-size', { detail: 'compact' }))
    })
    expect(screen.getByRole('button', { name: '小' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector<HTMLElement>('.prev .say')!.style.fontSize).toBe('38px')

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'localdm.pc.narrationSize', newValue: '30' }))
    })
    expect(screen.getByRole('button', { name: '特大' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector<HTMLElement>('.prev .say')!.style.fontSize).toBe('62px')

    unmount()
    localStorage.setItem('localdm.pc.narrationSize', 'comfort')
    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ modelId: '', voiceId: '', zoom: 1 })} run={run} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    expect(screen.getByRole('button', { name: '大' }).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector<HTMLElement>('.prev .say')!.style.fontSize).toBe('53px')
  })

  it('提示词仅保留真实宿主项且 HoldButton 撤销失败后可重新按住重试', async () => {
    let attempt = 0
    const run = vi.fn(async (req: PcActionRequest) => {
      if (req.command === 'tablet.edit') {
        attempt += 1
        return attempt >= 2
      }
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
      roles: [{ label: '沈知微', admin: true, cards: [] }],
      grantStatus: '',
      adminCount: 1,
      devices: [{ id: 'd1', label: '平板 A', roleName: '沈知微', admin: true, online: true }],
    }

    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '提示词' }))
    expect(screen.getByText('开场与控场')).toBeTruthy()
    expect(screen.getByText('流程推进与纠偏')).toBeTruthy()
    expect(screen.queryByText('线索分发与播报')).toBeNull()
    expect(screen.queryByText('揭秘与复盘总结')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '平板' }))
    vi.useFakeTimers()
    fireEvent.pointerDown(screen.getByRole('button', { name: /按住撤下/ }), { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(900) })
    expect(attempt).toBe(1)

    // 失败后按钮复位，允许第二次按住重试
    fireEvent.pointerDown(screen.getByRole('button', { name: /按住撤下/ }), { button: 0 })
    await act(async () => { await vi.advanceTimersByTimeAsync(900) })
    expect(attempt).toBe(2)
    vi.useRealTimers()
  })

  it('依赖诊断读取最新状态而不受陈旧闭包影响', async () => {
    vi.useFakeTimers()
    const snapshot = createSnapshot({ voices: [], ocrPythonPath: 'C:/python.exe', mineruExecutable: 'C:/mineru.exe' })
    let latestSnapshot = snapshot
    let rerenderRef: ((ui: ReactElement) => void) | null = null
    const run = vi.fn(async (req: PcActionRequest) => {
      if (req.command === 'settings.check-diagnostics') {
        latestSnapshot = {
          ...latestSnapshot,
          setup: { ...latestSnapshot.setup, voices: [{ id: 'v1', label: '新音色' }] },
        }
        rerenderRef?.(
          <TooltipProvider>
            <ProductionSettings state={latestSnapshot} run={run} />
          </TooltipProvider>
        )
      }
      return true
    })

    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )
    rerenderRef = rerender

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    fireEvent.click(screen.getByRole('button', { name: '全部检查' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1800) })
    expect(screen.getByRole('heading', { name: '都正常' })).toBeTruthy()
    vi.useRealTimers()
  })

  it('试听期间即使 setup.busy 与 host.isSpeaking 为 true，当前音色的停止试听按钮仍保持可点击并发送 voice.stop-reading，其余音色保持禁用', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const initial = createSnapshot({
      busy: false,
      voices: [
        { id: 'voice-a', label: '沉稳男声' },
        { id: 'voice-b', label: '清亮女声' },
      ],
    })
    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={initial} run={run} />
      </TooltipProvider>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /试听\s*沉稳男声/ }))
    })
    expect(sent).toContainEqual({ command: 'settings.preview-selected-voice', payload: { text: 'voice-a' } })

    const playing = {
      ...initial,
      host: { ...initial.host, isSpeaking: true },
      setup: { ...initial.setup, busy: true },
    }
    rerender(
      <TooltipProvider>
        <ProductionSettings state={playing} run={run} />
      </TooltipProvider>
    )

    const stopBtn = screen.getByRole('button', { name: /停止试听\s*沉稳男声/ }) as HTMLButtonElement
    const otherBtn = screen.getByRole('button', { name: /试听\s*清亮女声/ }) as HTMLButtonElement
    expect(stopBtn.disabled).toBe(false)
    expect(otherBtn.disabled).toBe(true)

    fireEvent.click(stopBtn)
    expect(sent).toContainEqual({ command: 'voice.stop-reading', payload: {} })
  })

  it('诊断页文档识别组件修复指引使用通俗标题，并将错误代码与修复命令收纳于默认折叠的 details 中', () => {
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({
      diagnostics: {
        checking: false,
        checkedAt: '12:00:00',
        ocr: { status: 'ok', errorCode: 'OK', summary: '正常', detail: 'ok', elapsedMs: 10 },
        mineru: {
          status: 'warn',
          errorCode: 'MINERU_MISSING',
          summary: '本地文档识别组件尚未就绪',
          detail: '请完成安装并重新检查',
          setupCommand: 'pip install mineru==4.0.1',
          elapsedMs: 12,
        },
        dictation: { status: 'ok', errorCode: 'OK', summary: '正常', detail: 'ok', elapsedMs: 10 },
      },
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    const card = screen.getByRole('region', { name: '读 PDF要处理' })
    expect(card.querySelector('b')?.textContent).toBe('PDF 读不了')

    const details = card.querySelector('details')
    expect(details).not.toBeNull()
    expect(details?.open).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe('怎么装')
    expect(details?.textContent).toContain('MINERU_MISSING')
    expect(details?.querySelector('code')?.textContent).toBe('pip install mineru==4.0.1')
  })

  it('settings.check-diagnostics 返回 false 时，即使缓存的 ocrPythonPath 与 mineruAvailable 为真也必须标为需关注', async () => {
    const run = vi.fn(async (req: PcActionRequest) => req.command !== 'settings.check-diagnostics')
    const snapshot = createSnapshot({
      ocrPythonPath: 'C:/Python312/python.exe',
      mineruAvailable: true,
      mineruExecutable: 'C:/tools/mineru.exe',
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    await act(async () => {
      fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    })

    expect(screen.queryByTestId('diagnostics-ok')).toBeNull()
    expect(screen.getAllByText(/这次没检查成/)).toHaveLength(5)
    expect(screen.getByRole('heading', { name: '五处 要处理' })).toBeTruthy()
  })

  it('runDiagnostics 调用 checkMineruReadiness：实时 ready 标绿，unavailable 与 unverified 标为需关注', async () => {
    const run = vi.fn(async () => true)
    const snapshot = createSnapshot({ ocrPythonPath: 'C:/Python312/python.exe', mineruAvailable: true })

    // 1. Live ready -> ok (5 项正常)
    const liveReady = vi.fn(async () => ({
      status: 'ready' as const,
      available: true,
      verified: true,
      source: 'live' as const,
      supported: true,
      summary: 'MinerU 实时探测可用',
      elapsedMs: 18,
    }))
    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} checkMineruReadiness={liveReady} />
      </TooltipProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    await act(async () => {
      fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    })
    expect(liveReady).toHaveBeenCalledTimes(1)
    expect(screen.getAllByTestId('diagnostics-check-detail')[1].textContent).toContain('MinerU 实时探测可用')
    expect(screen.getByRole('heading', { name: '都正常' })).toBeTruthy()

    // 2. Unverified -> warn (4 项正常 · 1 项需关注)
    const unverified = vi.fn(async () => ({
      status: 'unverified' as const,
      available: null,
      verified: false,
      source: 'unverified' as const,
      supported: false,
      summary: '宿主不支持 MinerU 实时探测，当前 OCR/PDF 就绪状态未验证',
    }))
    rerender(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} checkMineruReadiness={unverified} />
      </TooltipProvider>,
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    })
    expect(unverified).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('region', { name: '读 PDF要处理' }).textContent).toContain('未验证')
    expect(screen.getByRole('heading', { name: '一处 要处理' })).toBeTruthy()

    // 3. Unavailable -> warn (4 项正常 · 1 项需关注)
    const unavailable = vi.fn(async () => ({
      status: 'unavailable' as const,
      available: false,
      verified: true,
      source: 'live' as const,
      supported: true,
      summary: 'MinerU 实时探测不可用',
      errorCode: 'MINERU_MISSING',
    }))
    rerender(
      <TooltipProvider>
        <ProductionSettings state={snapshot} run={run} checkMineruReadiness={unavailable} />
      </TooltipProvider>,
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('diagnostics-rerun'))
    })
    expect(unavailable).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('region', { name: '读 PDF要处理' }).textContent).toContain('MINERU_MISSING')
    expect(screen.getByRole('heading', { name: '一处 要处理' })).toBeTruthy()
  })

  it('电脑端没接实时检查时，读 PDF 那一行用体检自己的结果', async () => {
    const ok = { status: 'ok' as const, errorCode: 'OK', summary: '正常', detail: 'ok', elapsedMs: 10 }
    const checked = createSnapshot({ mineruAvailable: true, diagnostics: { checking: false, checkedAt: '12:00:00', ocr: ok, mineru: { ...ok, summary: '组件能用' }, voices: ok, dictation: ok, models: ok } })
    const unverified = vi.fn(async () => ({ status: 'unverified' as const, available: null, verified: false, source: 'unverified' as const, supported: false, summary: '未验证' }))
    const page = (state: PcShellSnapshot) => <TooltipProvider><ProductionSettings state={state} run={vi.fn(async () => true)} checkMineruReadiness={unverified} /></TooltipProvider>
    // 第一次检查时体检结果还没到，后到的也不能被盖住
    const { rerender } = render(page(createSnapshot({ mineruAvailable: true })))
    fireEvent.click(screen.getByRole('button', { name: '诊断' }))
    await act(async () => { fireEvent.click(screen.getByTestId('diagnostics-rerun')) })
    expect(unverified).toHaveBeenCalled()
    rerender(page(checked))
    expect(screen.getByRole('heading', { name: '都正常' })).toBeTruthy()
  })

  it('在平板设置页展示管理员接管码与 Windows 防火墙状态并派发全部 tablet.edit 操作', () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })
    const state: PcShellSnapshot = {
      ...createSnapshot(),
      tablet: {
        running: true,
        summary: '1 / 4',
        status: '服务已开启',
        error: null,
        localUrl: 'http://127.0.0.1:5188/',
        joinedRoles: ['甲'],
        addresses: ['http://192.168.1.10:5188/'],
        selectedAddress: 'http://192.168.1.10:5188/',
        roles: [],
        grantStatus: '',
        adminCount: 1,
        devices: [{ id: 'd1', label: '1号平板', roleName: '甲', admin: true, online: true }],
        takeoverPin: {
          activePin: '482910',
          countdown: '02:55',
          statusText: '接管码有效，剩余 02:55（剩余尝试 4 次）。',
          isActive: true,
          isLockedOut: false,
          remainingAttempts: 4,
        },
        firewall: {
          state: 'BlockedOrMissing',
          statusText: '未检测到端口 5188 的防火墙放行规则',
          hintText: '请点击一键放行端口或复制命令。',
          commandText: 'netsh advfirewall firewall add rule name="LocalDm Tablet (TCP 5188)" dir=in action=allow protocol=TCP localport=5188 profile=private,domain',
          isBusy: false,
          canConfigure: true,
        },
      },
    }

    render(
      <TooltipProvider>
        <ProductionSettings state={state} run={run} />
      </TooltipProvider>,
    )
    fireEvent.click(screen.getByTestId('settings-nav-tablet'))

    // 大屏幕对着所有人：按住才显示，松手就藏
    const pin = screen.getByTestId('settings-takeover-pin')
    expect(document.body.textContent).not.toContain('482910')
    fireEvent.pointerDown(pin)
    expect(pin.textContent).toBe('482910')
    fireEvent.pointerUp(pin)
    expect(document.body.textContent).not.toContain('482910')
    expect(screen.getByTestId('settings-takeover-countdown').textContent).toContain('02:55')
    expect(screen.getByTestId('settings-firewall-status').textContent).toContain('5188')
    expect(screen.getByTestId('settings-firewall-command').textContent).toContain('netsh advfirewall')

    fireEvent.click(screen.getByTestId('settings-takeover-generate'))
    fireEvent.click(screen.getByTestId('settings-takeover-revoke'))
    fireEvent.click(screen.getByTestId('settings-firewall-check'))
    fireEvent.click(screen.getByTestId('settings-firewall-configure'))
    fireEvent.click(screen.getByTestId('settings-firewall-copy'))
    fireEvent.click(screen.getByTestId('settings-firewall-open-settings'))

    const ops = sent
      .filter(req => req.command === 'tablet.edit')
      .map(req => (req.payload as { operation: string }).operation)
    expect(ops).toEqual([
      'generate-takeover-pin',
      'revoke-takeover-pin',
      'check-firewall',
      'configure-firewall',
      'copy-firewall-command',
      'open-firewall-settings',
    ])
  })
})
