import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

function makeSnapshot(joinedRoles: string[], canStart: boolean, selectedAddress = 'http://192.168.1.20:5180', page: PcShellSnapshot['page'] = 'host', totalSeats = 6): PcShellSnapshot {
  return {
    page,
    session: {
      hasSession: page === 'host', sessionId: page === 'host' ? 'session-1' : null, revision: 1, state: 'Prepared', label: '',
      title: '示例剧目一', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [{ command: 'session.start', label: '开始本局', enabled: canStart }],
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
      running: true, summary: `${joinedRoles.length} / ${totalSeats}`, status: '已开', error: null,
      localUrl: selectedAddress, joinedRoles,
      addresses: [selectedAddress, 'http://10.0.4.18:5180', 'http://198.18.0.1:5180'], selectedAddress,
      roles: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].slice(0, totalSeats).map(label => ({ label, admin: false, cards: [] })),
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      devices: joinedRoles.map((roleName, index) => ({ id: `d${index}`, label: `${roleName} 的平板`, roleName, admin: false, online: true })),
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

  it('网卡切换在地址视图中进行，完成后退回入座面板', async () => {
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
    expect(dialog.querySelectorAll('.p5-seat-dots .dots i')).toHaveLength(6)
    expect(dialog.querySelectorAll('.p5-seat-dots .dots i.on')).toHaveLength(2)
    expect(dialog.textContent).toContain('已连 2 / 6')
    fireEvent.click(screen.getByRole('button', { name: /以太网/ }))
    expect(commands.some(item => item.command === 'tablet.edit' && (item.payload as { operation?: string })?.operation === 'address')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '平板扫码连接' })).toBeNull())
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
})
