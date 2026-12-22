import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    hasAdminOnline?: boolean
    hasOnlineAdmin?: boolean
    adminOnline?: boolean
    addressItems?: PcTabletAddress[] | null
    seats?: NonNullable<PcShellSnapshot['tablet']>['seats']
  },
): PcShellSnapshot {
  const hasAdminOnline = options?.hasAdminOnline ?? options?.hasOnlineAdmin ?? canStart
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
      devices: joinedRoles.map((roleName, index) => ({
        id: `d${index}`,
        label: `${roleName} 的平板`,
        roleName,
        admin: hasAdminOnline && index === 0,
        online: index === 0 ? adminOnline : true,
      })),
      ...(options?.seats !== undefined ? { seats: options.seats } : {}),
    },
  }
}

type Sent = { command: string; payload?: unknown }

function open(first: PcShellSnapshot, reject = false) {
  let snapshot = first
  const listeners = new Set<() => void>()
  const sent: Sent[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
    readShellState: async () => snapshot,
    listLibrary: async () => [],
    dispose: () => {},
    command: async (request: Sent) => {
      sent.push(request)
      if (reject) throw new Error('host-rejected')
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  const push = (next: PcShellSnapshot) => { snapshot = next; listeners.forEach(listener => listener()) }
  return { sent, push }
}
const openPair = () => {
  fireEvent.click(screen.queryByRole('button', { name: '放大二维码' }) ?? screen.getByRole('button', { name: '连接平板' }))
  return screen.getByRole('dialog', { name: '连接平板' })
}
const operations = (sent: Sent[]) => sent.filter(c => c.command === 'tablet.edit').map(c => (c.payload as { operation?: string }).operation)

describe('连接平板', () => {
  it('写明连上了几位，平板陆续进来时跟着变；复制后有回应；Esc 关掉', async () => {
    const { sent, push } = open(makeSnapshot([], false))
    const dialog = openPair()
    expect(screen.getByTestId('pairing-count').textContent).toBe('已经连上 0 位，共 6 位')
    push(makeSnapshot(['一号位'], false))
    await waitFor(() => expect(screen.getByTestId('pairing-count').textContent).toBe('已经连上 1 位，共 6 位'))
    push(makeSnapshot(['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'], true))
    await waitFor(() => expect(screen.getByTestId('pairing-count').textContent).toBe('人都到了'))
    fireEvent.click(within(dialog).getByRole('button', { name: '复制' }))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '已复制' })).toBeTruthy())
    expect(sent.map(c => c.command)).toContain('tablet.copy')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('换地址：写清是哪种网络，只有推荐的那个带标记，选完能退回来', () => {
    const { sent } = open(makeSnapshot(['一号位'], false))
    const dialog = openPair()
    fireEvent.click(within(dialog).getByRole('button', { name: '换' }))
    const [wifi, wired, virtual] = within(dialog).getAllByRole('radio')
    expect(wifi.textContent).toMatch(/Wi-Fi.*推荐.*Intel/)
    expect(wired.textContent).toMatch(/以太网.*Realtek/)
    expect(virtual.textContent).toContain('虚拟网卡')
    expect(wired.textContent! + virtual.textContent).not.toContain('推荐')
    fireEvent.click(wired)
    expect(wired.getAttribute('aria-checked')).toBe('true')
    expect(operations(sent)).toEqual(['address'])
    fireEvent.click(within(dialog).getByRole('button', { name: '就用这个' }))
    expect(within(dialog).getByTestId('pairing-count')).toBeTruthy()
  })

  it('不知道是哪种网络就不猜；换地址失败要说，并且退回原来的', async () => {
    open(makeSnapshot(['一号位'], false, 'http://192.168.56.1:5189/', 'host', 6, { addressItems: null }), true)
    const dialog = openPair()
    fireEvent.click(within(dialog).getByRole('button', { name: '换' }))
    const rows = within(dialog).getAllByRole('radio')
    expect(rows[0].textContent).toContain('网卡 1')
    expect(rows[0].textContent).not.toMatch(/Wi-Fi|推荐/)
    fireEvent.click(rows[1])
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('切换本机地址失败'))
    expect(rows[0].getAttribute('aria-checked')).toBe('true')
  })

  it('没有座位时不写人数；5188 到 5197 端口给房间码', () => {
    open(makeSnapshot([], true, 'http://192.168.1.103:5189', 'host', 0))
    openPair()
    expect(screen.queryByTestId('pairing-count')).toBeNull()
    expect(screen.getByTestId('pairing-room-code').textContent).toContain('1031')
  })

  it.each(['library', 'settings'] as const)('在 %s 页也能打开', page => {
    open(makeSnapshot([], false, 'http://192.168.1.103:5188', page, 0))
    expect(openPair()).toBeTruthy()
  })

  it('接管码按住才看得到；能重新生成、作废、放行防火墙；更多办法去设置里的平板页', async () => {
    const base = makeSnapshot(['一号位'], true)
    const live = (isActive: boolean): PcShellSnapshot => ({ ...base, tablet: { ...base.tablet!,
      takeoverPin: { activePin: isActive ? '739104' : '', countdown: '02:40', statusText: '', isActive, isLockedOut: false, remainingAttempts: 5 },
      firewall: { state: 'BlockedOrMissing', statusText: '未检测到端口 5189 的防火墙放行规则', hintText: '', commandText: '', isBusy: false, canConfigure: true },
    } })
    const { sent, push } = open(live(true))
    const dialog = openPair()
    expect(dialog.textContent).not.toContain('739 104')
    fireEvent.pointerDown(screen.getByTestId('pairing-takeover-pin'), { button: 0 })
    expect(dialog.textContent).toContain('739 104')
    fireEvent.click(within(dialog).getByRole('button', { name: '作废' }))
    push(live(false))
    fireEvent.click(await within(dialog).findByRole('button', { name: '生成' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '一键放行' }))
    expect(operations(sent)).toEqual(['revoke-takeover-pin', 'generate-takeover-pin', 'configure-firewall'])
    push({ ...live(false), page: 'settings' })
    fireEvent.click(within(dialog).getByRole('button', { name: '更多办法' }))
    expect(screen.queryByRole('dialog', { name: '连接平板' })).toBeNull()
    expect(sent.map(c => c.command)).toContain('nav.settings')
    expect((await screen.findByTestId('settings-nav-tablet')).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('开局', () => {
  it('有人入座但管理员不在线就不能开；没有平板时可以开', async () => {
    const { push } = open(makeSnapshot(['一号位'], true, undefined, 'host', 6, { hasOnlineAdmin: true, adminOnline: false }))
    const start = () => screen.getByRole('button', { name: '按住开始这一局' }) as HTMLButtonElement
    expect(start().disabled).toBe(true)
    push(makeSnapshot([], true, undefined, 'host', 6, { hasOnlineAdmin: false }))
    await waitFor(() => expect(start().disabled).toBe(false))
  })

  it('请求没回来前不能再开一次，失败了恢复', async () => {
    const snapshot = makeSnapshot(['一号位'], true, undefined, 'host', 6, { seats: [
      { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板', deviceId: 'd0', admin: true, online: true },
    ] })
    let fail!: (error: Error) => void
    const command = vi.fn(() => new Promise<never>((_, reject) => { fail = reject }))
    render(<ProductionShell adapter={{
      getShellState: () => snapshot, subscribeShell: () => () => {}, readShellState: async () => snapshot, dispose: () => {}, command,
    } as unknown as WebView2Adapter} />)
    const start = screen.getByRole('button', { name: '按住开始这一局' }) as HTMLButtonElement
    fireEvent.pointerDown(start, { button: 0 })
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1), { timeout: 2000 })
    await waitFor(() => expect(start.disabled).toBe(true))
    fail(new Error('host-rejected'))
    await waitFor(() => expect(start.disabled).toBe(false))
  })
})
