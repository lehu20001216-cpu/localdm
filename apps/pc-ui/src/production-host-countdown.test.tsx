import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function makeHostSnapshot(overrides?: {
  countdownStatus?: string
  messages?: PcShellSnapshot['host']['messages']
  tablet?: PcShellSnapshot['tablet']
}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '进行中',
      title: '合成剧本', phaseTitle: '搜证', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
      pendingCorrection: null,
      messages: overrides?.messages ?? [
        { id: 'm1', author: '主持', text: '各位请先翻开第一幕剧本。', speechState: 'Ready', speechNote: '', canReplay: true },
      ],
      actions: [],
      ...(overrides?.countdownStatus !== undefined ? { countdownStatus: overrides.countdownStatus } : {}),
    },
    setup: {
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: overrides?.tablet ?? null,
  }
}

describe('生产主持台倒计时', () => {
  it('把倒计时显示在主持舞台', () => {
    const snapshot = makeHostSnapshot({ countdownStatus: '倒计时 04:59', messages: [] })
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    expect(screen.getByRole('timer')).toHaveTextContent('4:59')
  })

  it('倒计时进行中与到期后均保持旁白内容与重播播控条可见且可交互', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    let snapshot = makeHostSnapshot({ countdownStatus: '倒计时 00:25' })
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string; payload?: unknown }) => {
        commands.push({ command: request.command, payload: request.payload })
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    const timer = screen.getByRole('timer')
    expect(timer).toBeVisible()
    expect(timer).toHaveTextContent('0:25')
    // 旁白与重播按钮同时保持挂载可见
    expect(screen.getByTestId('v3-host')).toHaveTextContent('各位请先翻开第一幕剧本。')
    const replayBtn = screen.getByRole('button', { name: '重播这一句' }) as HTMLButtonElement
    expect(replayBtn).toBeVisible()
    expect(replayBtn.disabled).toBe(false)
    fireEvent.click(replayBtn)
    await waitFor(() => expect(commands.some(c => c.command === 'host.replay')).toBe(true))
    expect(screen.getByRole('timer')).toBeVisible()

    // 倒计时结束后仍保持旁白与重播可见
    snapshot = makeHostSnapshot({ countdownStatus: '倒计时结束' })
    listeners.forEach(listener => listener())
    await waitFor(() => expect(screen.getByRole('timer')).toHaveTextContent('时间到'))
    expect(screen.getByTestId('v3-host')).toHaveTextContent('各位请先翻开第一幕剧本。')
    expect(screen.getByRole('button', { name: '重播这一句' })).toBeVisible()
  })

  it('实时席位条支持点击在线席位授予管理员、900ms 长按撤销管理员，离线席位禁用', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    const tablet: PcShellSnapshot['tablet'] = {
      running: true,
      summary: '3 / 3',
      status: '已开',
      error: null,
      localUrl: 'http://10.0.12.8:5189/',
      joinedRoles: ['一号位', '二号位', '三号位'],
      addresses: ['http://10.0.12.8:5189/'],
      selectedAddress: 'http://10.0.12.8:5189/',
      roles: [],
      grantStatus: '',
      devices: [
        { id: 'dev-1', label: '平板 1', roleName: '一号位', admin: false, online: true },
        { id: 'dev-2', label: '平板 2', roleName: '二号位', admin: true, online: true },
        { id: 'dev-3', label: '平板 3', roleName: '三号位', admin: false, online: false },
      ],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板 1', deviceId: 'dev-1', admin: false, online: true },
        { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, device: '平板 2', deviceId: 'dev-2', admin: true, online: true },
        { roleId: 'r3', name: '三号位', image: null, joined: true, holding: false, device: '平板 3', deviceId: 'dev-3', admin: false, online: false },
      ],
    }
    const snapshot = makeHostSnapshot({ tablet })
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string; payload?: unknown }) => {
        commands.push({ command: request.command, payload: request.payload })
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    // 离线席位标明离线，点击不打开浮层也不触发命令
    const offlineSeat = screen.getByRole('button', { name: '三号位，平板离线' })
    fireEvent.click(offlineSeat)
    expect(screen.queryByTestId('seat-admin-popover')).toBeNull()

    // 在线非管理员席位：点击打开浮层并一键设为管理员
    const seat1 = screen.getByRole('button', { name: '一号位' })
    fireEvent.click(seat1)
    expect(screen.getByTestId('seat-admin-popover')).toBeVisible()
    fireEvent.click(screen.getByTestId('seat-admin-grant'))
    await waitFor(() =>
      expect(commands).toContainEqual({
        command: 'tablet.edit',
        payload: { operation: 'device-admin', row: 0, column: 0, desired: true },
      }),
    )
    // 授权成功后自动关闭浮层
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())

    // 按 Escape 关闭浮层
    fireEvent.click(seat1)
    expect(screen.getByTestId('seat-admin-popover')).toBeVisible()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())

    // 在线管理员席位：必须按住满 900ms 才撤销管理员
    vi.useFakeTimers()
    const seat2 = screen.getByRole('button', { name: '二号位' })
    fireEvent.click(seat2)
    const revokeBtn = screen.getByTestId('seat-admin-revoke')
    expect(revokeBtn).toBeVisible()

    // 短按 300ms 不触发撤销
    fireEvent.pointerDown(revokeBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(300) })
    fireEvent.pointerUp(revokeBtn, { pointerId: 1 })
    expect(commands.filter(c => (c.payload as { desired?: boolean })?.desired === false)).toHaveLength(0)

    // 完整长按 900ms 触发撤销
    fireEvent.pointerDown(revokeBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(920) })
    expect(commands).toContainEqual({
      command: 'tablet.edit',
      payload: { operation: 'device-admin', row: 1, column: 0, desired: false },
    })
  })

  it('管理员气泡打开期间席位离线会同步清理状态：不吞掉 Esc，重连上线后也不会幽灵重弹', async () => {
    const makeTablet = (seat1Online: boolean): PcShellSnapshot['tablet'] => ({
      running: true,
      summary: seat1Online ? '2 / 2' : '1 / 2',
      status: '已开',
      error: null,
      localUrl: 'http://10.0.12.8:5189/',
      joinedRoles: ['一号位', '二号位'],
      addresses: ['http://10.0.12.8:5189/'],
      selectedAddress: 'http://10.0.12.8:5189/',
      roles: [],
      grantStatus: '',
      devices: [
        { id: 'dev-1', label: '平板 1', roleName: '一号位', admin: false, online: seat1Online },
        { id: 'dev-2', label: '平板 2', roleName: '二号位', admin: true, online: true },
      ],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板 1', deviceId: 'dev-1', admin: false, online: seat1Online },
        { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, device: '平板 2', deviceId: 'dev-2', admin: true, online: true },
      ],
    })

    let snapshot = makeHostSnapshot({ tablet: makeTablet(true) })
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => ({ accepted: true, command: request.command }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    // 1. 打开在线席位气泡
    fireEvent.click(screen.getByRole('button', { name: '一号位' }))
    expect(screen.getByTestId('seat-admin-popover')).toBeVisible()

    // 2. 模拟该席位突然离线：气泡消失，且此时按 Esc 不会被 preventDefault() 拦截
    snapshot = makeHostSnapshot({ tablet: makeTablet(false) })
    act(() => { listeners.forEach(listener => listener()) })
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())
    expect(screen.getByRole('button', { name: '一号位，平板离线' })).toBeInTheDocument()

    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(escEvent)
    expect(escEvent.defaultPrevented).toBe(false)

    // 3. 模拟该席位重新上线：按钮恢复在线，但气泡不会自动幽灵重弹
    snapshot = makeHostSnapshot({ tablet: makeTablet(true) })
    act(() => { listeners.forEach(listener => listener()) })
    await waitFor(() => expect(screen.getByRole('button', { name: '一号位' })).toBeInTheDocument())
    expect(screen.queryByTestId('seat-admin-popover')).toBeNull()
  })

  it('管理员气泡在窗口缩放或席位列表滚动时自动关闭以防锚点漂移', async () => {
    const tablet: PcShellSnapshot['tablet'] = {
      running: true,
      summary: '1 / 1',
      status: '已开',
      error: null,
      localUrl: 'http://10.0.12.8:5189/',
      joinedRoles: ['一号位'],
      addresses: ['http://10.0.12.8:5189/'],
      selectedAddress: 'http://10.0.12.8:5189/',
      roles: [],
      grantStatus: '',
      devices: [
        { id: 'dev-1', label: '平板 1', roleName: '一号位', admin: false, online: true },
      ],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板 1', deviceId: 'dev-1', admin: false, online: true },
      ],
    }
    const snapshot = makeHostSnapshot({ tablet })
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => ({ accepted: true, command: request.command }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    const seat1 = screen.getByRole('button', { name: '一号位' })
    fireEvent.click(seat1)
    expect(screen.getByTestId('seat-admin-popover')).toBeVisible()
    fireEvent.resize(window)
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())

    fireEvent.click(seat1)
    expect(screen.getByTestId('seat-admin-popover')).toBeVisible()
    const seatsList = seat1.closest('.seats')
    expect(seatsList).not.toBeNull()
    fireEvent.scroll(seatsList!)
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())
  })

  it('AI 主持朗读与生成期间倒计时保持挂载、控件可交互、暂停与到期态清晰可见且进行中不展示新建预设防止误触覆盖', async () => {
    const commands: Array<{ command: string; payload?: unknown }> = []
    let snapshot: PcShellSnapshot = {
      ...makeHostSnapshot({ countdownStatus: '倒计时 06:32' }),
      host: {
        ...makeHostSnapshot({ countdownStatus: '倒计时 06:32' }).host,
        isSpeaking: true,
        isGenerating: false,
      },
    }
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string; payload?: unknown }) => {
        commands.push({ command: request.command, payload: request.payload })
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    // 朗读期间 SmallClock 保持可见且显示剩余时间
    const timer = screen.getByRole('timer')
    expect(timer).toBeVisible()
    expect(timer).toHaveTextContent('6:32')

    // 倒计时运行中从「更多主持操作」打开「倒计时」侧面板：只展示调整按钮，不展示新建预设按钮防误触覆盖
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: /倒计时/ }))
    expect(screen.getByRole('dialog', { name: '倒计时' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '计时 5 分钟' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })

    // 朗读期间点击暂停、+1 分钟、+5 分钟、-5 分钟、不计时了均可派发对应命令
    fireEvent.click(screen.getByRole('button', { name: '停一下' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-pause', payload: {} }))

    fireEvent.click(screen.getByRole('button', { name: '加 1 分钟' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-extend', payload: { minutes: 1 } }))

    fireEvent.click(screen.getByRole('button', { name: '加 5 分钟' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-extend', payload: { minutes: 5 } }))

    fireEvent.click(screen.getByRole('button', { name: '减 5 分钟' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-reduce', payload: { minutes: 5 } }))

    fireEvent.click(screen.getByRole('button', { name: '不计时了' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-cancel', payload: {} }))

    // 生成中 + 已暂停态：显示停着并允许点击接着计时
    snapshot = {
      ...makeHostSnapshot({ countdownStatus: '倒计时 03:00（已暂停）' }),
      host: {
        ...makeHostSnapshot({ countdownStatus: '倒计时 03:00（已暂停）' }).host,
        isSpeaking: false,
        isGenerating: true,
        countdown: {
          status: 'Paused',
          totalSeconds: 300,
          remainingSeconds: 180,
          targetUtc: null,
          version: 2,
        },
      },
    }
    act(() => { listeners.forEach(listener => listener()) })
    await waitFor(() => expect(screen.getByRole('button', { name: '接着计时' })).toBeVisible())
    fireEvent.click(screen.getByRole('button', { name: '接着计时' }))
    await waitFor(() => expect(commands).toContainEqual({ command: 'host.countdown-resume', payload: {} }))

    // 朗读期间到期态：显示时间到
    snapshot = {
      ...makeHostSnapshot({ countdownStatus: '倒计时结束。' }),
      host: {
        ...makeHostSnapshot({ countdownStatus: '倒计时结束。' }).host,
        isSpeaking: true,
        isGenerating: false,
      },
    }
    act(() => { listeners.forEach(listener => listener()) })
    await waitFor(() => expect(screen.getByRole('timer')).toHaveTextContent('时间到'))
  })
})
