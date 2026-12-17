import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot, PcTabletAddress } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

const DEFAULT_ADDRESS_ITEMS: PcTabletAddress[] = [
  { url: 'http://10.0.12.8:5189/', kind: 'wifi', adapterName: 'Intel(R) Wi-Fi 6E AX211', hasGateway: true, rank: 0, recommended: true },
  { url: 'http://172.16.4.22:5189/', kind: 'ethernet', adapterName: 'Realtek PCIe GbE', hasGateway: true, rank: 1, recommended: false },
  { url: 'http://192.168.56.1:5189/', kind: 'virtual', adapterName: 'VirtualBox Host-Only', hasGateway: false, rank: 2, recommended: false },
]

function makeSnapshot(
  joinedRoles: string[],
  canStart: boolean,
  selectedAddress = 'http://10.0.12.8:5189/',
  page: PcShellSnapshot['page'] = 'host',
  totalSeats = 6,
  options?: {
    sessionState?: string
    hasOnlineAdmin?: boolean
    adminOnline?: boolean
    addressItems?: PcTabletAddress[] | null
    seats?: NonNullable<PcShellSnapshot['tablet']>['seats']
    devices?: NonNullable<PcShellSnapshot['tablet']>['devices']
  },
): PcShellSnapshot {
  const hasOnlineAdmin = options?.hasOnlineAdmin ?? canStart
  const adminOnline = options?.adminOnline ?? true
  const addressItems = options?.addressItems === undefined ? DEFAULT_ADDRESS_ITEMS : options.addressItems
  const addresses = addressItems?.length
    ? addressItems.map(item => item.url)
    : [selectedAddress, 'http://10.0.4.18:5180/', 'http://198.18.0.1:5180/']
  return {
    page,
    session: {
      hasSession: page === 'host',
      sessionId: page === 'host' ? 'session-1' : null,
      revision: 1,
      state: options?.sessionState ?? 'Prepared',
      label: '',
      title: '示例剧目一',
      phaseTitle: '',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.start', label: '开始本局', enabled: canStart }],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '',
      pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: `${joinedRoles.length} / ${totalSeats}`,
      status: '已开',
      error: null,
      localUrl: selectedAddress,
      joinedRoles,
      addresses,
      ...(addressItems !== null ? { addressItems } : {}),
      selectedAddress,
      roles: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].slice(0, totalSeats).map(label => ({ label, admin: false, cards: [] })),
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      devices: options?.devices ?? joinedRoles.map((roleName, index) => ({
        id: `d${index}`,
        label: `${roleName} 的平板`,
        roleName,
        admin: hasOnlineAdmin && index === 0,
        online: index === 0 ? adminOnline : true,
      })),
      ...(options?.seats !== undefined ? { seats: options.seats } : {}),
    },
  }
}

describe('平板扫码入座面板', () => {
  it('入座面板逐个点亮座位、计数滚动，达到可开局状态后允许开局并反馈复制', async () => {
    let snapshot = makeSnapshot([], false)
    const listeners = new Set<() => void>()
    const commands: string[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    const dialog = screen.getByRole('dialog', { name: '平板扫码连接' })
    expect(dialog.querySelectorAll('.fy-pair-slot')).toHaveLength(6)
    expect(dialog.querySelector('.fy-pair-count')?.textContent).toBe('0 / 6')
    expect((screen.getByRole('button', { name: '开始本局' }) as HTMLButtonElement).disabled).toBe(true)
    expect(dialog.querySelector('.fy-pair-qr')?.classList.contains('is-ready')).toBe(false)

    snapshot = makeSnapshot(['一号位'], false)
    listeners.forEach(listener => listener())
    await waitFor(() => expect(dialog.querySelectorAll('.fy-pair-slot.is-on')).toHaveLength(1))
    expect(dialog.querySelector('.fy-pair-slot.is-on')?.textContent).toContain('一号位 的平板')
    expect(dialog.querySelector('.fy-pair-count')?.textContent).toBe('1 / 6')

    snapshot = makeSnapshot(['一号位', '二号位', '三号位', '四号位', '六号位'], true)
    listeners.forEach(listener => listener())
    await waitFor(() => expect((screen.getByRole('button', { name: '开始本局' }) as HTMLButtonElement).disabled).toBe(false))
    expect(dialog.querySelector('.fy-pair-qr.is-ready')).toBeNull()
    expect(dialog.querySelector('.fy-pair-count')?.textContent).toBe('5 / 6')

    snapshot = makeSnapshot(['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'], true)
    listeners.forEach(listener => listener())
    await waitFor(() => expect(dialog.querySelector('.fy-pair-qr.is-ready')).not.toBeNull())
    expect(dialog.querySelector('.fy-pair-count')?.textContent).toBe('6 / 6')
    expect(dialog.querySelector('.fy-pair-hint')?.textContent).toBe('六位到齐，空着的座位可以开局后再加入')
    expect((screen.getByRole('button', { name: '开始本局' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '开始本局' }))
    await waitFor(() => expect(commands).toContain('session.start'))
  }, 15000)

  it('按后端 addressItems 渲染网卡类型、系统名、推荐徽标与虚拟网卡淡化，并由返回入座/完成回到入座面板', async () => {
    const snapshot = makeSnapshot(['一号位', '二号位'], false)
    const commands: Array<{ command: string; payload?: unknown }> = []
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
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    const dialog = screen.getByRole('dialog', { name: '平板扫码连接' })
    expect(dialog.querySelectorAll('.fy-pair-slot')).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: '选择本机地址' }))
    await waitFor(() => expect(dialog.querySelectorAll('.p5-nic')).toHaveLength(3))

    const wifiBtn = screen.getByTestId('network-nic-wifi')
    const ethBtn = screen.getByTestId('network-nic-ethernet')
    const virtualBtn = screen.getByTestId('network-nic-virtual')
    expect(wifiBtn.textContent).toContain('Wi-Fi')
    expect(wifiBtn.textContent).toContain('推荐')
    expect(wifiBtn.textContent).toContain('Intel(R) Wi-Fi 6E AX211')
    expect(ethBtn.textContent).toContain('以太网')
    expect(ethBtn.textContent).toContain('Realtek PCIe GbE')
    expect(virtualBtn.textContent).toContain('虚拟网卡')
    expect(virtualBtn.textContent).toContain('VirtualBox Host-Only')
    expect(virtualBtn.classList.contains('dim')).toBe(true)
    expect(virtualBtn.textContent).not.toContain('推荐')

    expect(dialog.querySelectorAll('.p5-seat-dots .dots i')).toHaveLength(6)
    expect(dialog.querySelectorAll('.p5-seat-dots .dots i.on')).toHaveLength(2)
    expect(dialog.textContent).toContain('已连 2 / 6')

    fireEvent.click(ethBtn)
    expect(commands.some(item => item.command === 'tablet.edit' && (item.payload as { operation?: string })?.operation === 'address')).toBe(true)

    // 点击「完成」回到入座面板而不是关闭整个弹窗
    fireEvent.click(screen.getByTestId('network-done'))
    await waitFor(() => expect(screen.getByTestId('pairing-pane')).toBeTruthy())
    expect(screen.getByRole('dialog', { name: '平板扫码连接' })).toBeTruthy()

    // 再次进入地址视图，点击「返回入座」同样返回入座面板
    fireEvent.click(screen.getByRole('button', { name: '选择本机地址' }))
    await waitFor(() => expect(screen.getByTestId('network-back')).toBeTruthy())
    fireEvent.click(screen.getByTestId('network-back'))
    await waitFor(() => expect(screen.getByTestId('pairing-pane')).toBeTruthy())
  }, 15000)

  it('缺少 addressItems 时安全回退为通用网卡名而不按 IP 前缀误标 Wi-Fi，切换失败时展示行内错误并回滚', async () => {
    const snapshot = makeSnapshot(
      ['一号位'],
      false,
      'http://192.168.56.1:5189/',
      'host',
      6,
      { addressItems: null },
    )
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => {
        throw new Error('host-rejected')
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    fireEvent.click(screen.getByRole('button', { name: '选择本机地址' }))
    const buttons = await waitFor(() => {
      const list = screen.getByRole('dialog').querySelectorAll('.p5-nic')
      expect(list).toHaveLength(3)
      return list
    })
    expect(buttons[0].textContent).toContain('网卡 1')
    expect(buttons[0].textContent).not.toContain('Wi-Fi')
    expect(buttons[0].textContent).not.toContain('推荐')

    fireEvent.click(buttons[1])
    await waitFor(() => expect(screen.getByTestId('network-error')).toBeTruthy())
    expect(screen.getByTestId('pairing-url-value').textContent).toBe('http://192.168.56.1:5189')
  }, 15000)

  it('地址子视图页脚使用 seatCount，当 roster 与 joinedRoles 不一致时与入座主视图保持一致', async () => {
    const seats = [
      { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板 A', deviceId: 'd1', admin: true, online: true },
      { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, device: '平板 B', deviceId: 'd2', admin: false, online: true },
      { roleId: 'r3', name: '三号位', image: null, joined: true, holding: false, device: '平板 C', deviceId: 'd3', admin: false, online: true },
      { roleId: 'r4', name: '四号位', image: null, joined: false, holding: false, device: null, deviceId: null, admin: false, online: false },
    ]
    const snapshot = makeSnapshot(['一号位'], true, 'http://10.0.12.8:5189/', 'host', 4, { seats })
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: 'noop' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    expect(screen.getByRole('dialog').querySelector('.fy-pair-count')?.textContent).toBe('3 / 4')
    fireEvent.click(screen.getByRole('button', { name: '选择本机地址' }))
    await waitFor(() => expect(screen.getByTestId('network-pane').textContent).toContain('已连 3 / 4'))
    expect(screen.getByTestId('network-pane').querySelectorAll('.p5-seat-dots .dots i.on')).toHaveLength(3)
  }, 15000)

  it('非准备开局状态（进行中/剧本库）隐藏开始本局且不显示开局管理员提示', async () => {
    // 1. Host Playing（对局中）且无在线管理员：隐藏开始本局，显示关闭按钮，顶部不提示“开始本局”
    const playingNoAdminSnapshot = makeSnapshot(['一号位'], true, 'http://10.0.12.8:5189/', 'host', 6, {
      sessionState: 'Playing',
      hasOnlineAdmin: false,
    })
    const adapter1 = {
      getShellState: () => playingNoAdminSnapshot,
      subscribeShell: () => () => {},
      readShellState: async () => playingNoAdminSnapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: 'noop' }),
    } as unknown as WebView2Adapter

    const { unmount } = render(<ProductionShell adapter={adapter1} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    expect(screen.queryByTestId('pairing-cta')).toBeNull()
    expect(screen.queryByTestId('pairing-admin-hint')).toBeNull()
    expect(screen.getByTestId('pairing-close')).toBeTruthy()
    expect(screen.getByTestId('pairing-hint').textContent).not.toContain('开始本局')
    expect(screen.getByTestId('pairing-hint').textContent).not.toContain('管理员')
    unmount()

    // 2. Library 页面隐藏开始本局，不显示开局管理员提示
    const librarySnapshot = makeSnapshot(['一号位'], true, 'http://10.0.12.8:5189/', 'library', 6, {
      hasOnlineAdmin: false,
    })
    const adapter2 = {
      getShellState: () => librarySnapshot,
      subscribeShell: () => () => {},
      readShellState: async () => librarySnapshot,
      dispose: () => {},
      listLibrary: async () => [],
      command: async () => ({ accepted: true, command: 'noop' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter2} />)
    fireEvent.click(screen.getByTestId('library-connect-tablet'))
    expect(screen.queryByTestId('pairing-cta')).toBeNull()
    expect(screen.queryByTestId('pairing-admin-hint')).toBeNull()
    expect(screen.getByTestId('pairing-close')).toBeTruthy()
    expect(screen.getByTestId('pairing-hint').textContent).not.toContain('开始本局')
  }, 15000)

  it('0 座位时不淡出二维码且不显示0位到齐，5188..5197 显示房间码', async () => {
    const snapshot = makeSnapshot([], true, 'http://192.168.1.103:5189', 'host', 0)
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: 'noop' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    const dialog = screen.getByRole('dialog', { name: '平板扫码连接' })
    expect(dialog.querySelector('.fy-pair-qr.is-ready')).toBeNull()
    expect(dialog.querySelector('.fy-pair-hint')?.textContent).not.toContain('0位到齐')
    expect(screen.getByTestId('pairing-room-code').textContent).toContain('1031')
  }, 15000)

  it('剧本库首页右上角有连接平板按钮并能打开配对弹窗', async () => {
    const snapshot = makeSnapshot([], false, 'http://192.168.1.103:5188', 'library', 0)
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      listLibrary: async () => [],
      command: async () => ({ accepted: true, command: 'noop' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    const btn = screen.getByTestId('library-connect-tablet')
    expect(btn.getAttribute('aria-label')).toBe('连接平板')
    fireEvent.click(btn)
    expect(screen.getByRole('dialog', { name: '平板扫码连接' })).toBeTruthy()
  }, 15000)

  it('有平板入座但缺少在线管理员时禁用开局按钮并仅展示唯一管理员提示，零平板入座时允许仅桌面开局', async () => {
    const noAdminSnap = makeSnapshot(['一号位'], true, 'http://192.168.1.20:5180', 'host', 6, { hasOnlineAdmin: false })
    const commands: string[] = []
    let currentSnap = noAdminSnap
    const listeners = new Set<() => void>()
    const adapter = {
      getShellState: () => currentSnap,
      subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      readShellState: async () => currentSnap,
      dispose: () => {},
      command: async (request: { command: string }) => {
        commands.push(request.command)
        return { accepted: true, command: request.command }
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    const dialog = screen.getByRole('dialog', { name: '平板扫码连接' })
    const cta = screen.getByTestId('pairing-cta') as HTMLButtonElement
    expect(cta.disabled).toBe(true)
    expect(cta.classList.contains('is-ready')).toBe(false)
    expect(screen.getByTestId('pairing-hint').textContent).toBe('先选一位在线平板作为管理员，再开始本局')
    expect(screen.queryByTestId('pairing-admin-hint')).toBeNull()
    expect(dialog.textContent?.match(/管理员/g) ?? []).toHaveLength(1)
    fireEvent.click(cta)
    expect(commands).toEqual([])

    // roster 和 devices 都为空且 adminCount 未提供，但 joinedRoles 非空时保守门控仍禁止开局
    currentSnap = makeSnapshot(['一号位'], true, 'http://192.168.1.20:5180', 'host', 6, { devices: [] })
    listeners.forEach(l => l())
    await waitFor(() => expect((screen.getByTestId('pairing-cta') as HTMLButtonElement).disabled).toBe(true))
    expect(screen.getByTestId('pairing-hint').textContent).toBe('先选一位在线平板作为管理员，再开始本局')

    // 管理员离线同样禁止开局
    currentSnap = makeSnapshot(['一号位'], true, 'http://192.168.1.20:5180', 'host', 6, { hasOnlineAdmin: true, adminOnline: false })
    listeners.forEach(l => l())
    await waitFor(() => expect((screen.getByTestId('pairing-cta') as HTMLButtonElement).disabled).toBe(true))

    // 零平板入座时允许桌面直接开局
    currentSnap = makeSnapshot([], true, 'http://192.168.1.20:5180', 'host', 6, { hasOnlineAdmin: false })
    listeners.forEach(l => l())
    await waitFor(() => expect((screen.getByTestId('pairing-cta') as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByTestId('pairing-cta').classList.contains('is-ready')).toBe(true)
  }, 15000)

  it('开始本局请求进行中单飞锁定并设置 aria-busy，失败时保持弹窗打开，成功后关闭弹窗', async () => {
    const snapshot = makeSnapshot(['一号位'], true, 'http://192.168.1.20:5180', 'host', 6, { hasOnlineAdmin: true })
    let resolveCmd!: (v: { accepted: boolean; command: string }) => void
    let rejectCmd!: (err: Error) => void
    let callCount = 0
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: () => {
        callCount += 1
        return new Promise<{ accepted: boolean; command: string }>((resolve, reject) => {
          resolveCmd = resolve
          rejectCmd = reject
        })
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    const cta = screen.getByTestId('pairing-cta') as HTMLButtonElement

    // 连点两次只发一次
    fireEvent.click(cta)
    fireEvent.click(cta)
    expect(callCount).toBe(1)
    expect(cta.disabled).toBe(true)
    expect(cta.getAttribute('aria-busy')).toBe('true')
    expect(cta.classList.contains('is-ready')).toBe(false)

    // 失败后解锁但保持弹窗打开
    rejectCmd(new Error('host-rejected'))
    await waitFor(() => expect(cta.disabled).toBe(false))
    expect(cta.getAttribute('aria-busy')).toBeNull()
    expect(screen.getByRole('dialog', { name: '平板扫码连接' })).toBeTruthy()

    // 再次点击成功后关闭弹窗
    fireEvent.click(cta)
    expect(callCount).toBe(2)
    resolveCmd({ accepted: true, command: 'session.start' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '平板扫码连接' })).toBeNull())
  }, 15000)
})
