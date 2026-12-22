import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcAction, PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function createSnapshot(actions: PcAction[], privateAudio?: string): PcShellSnapshot {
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
      actions,
      ...(privateAudio !== undefined ? { privateAudio } : {}),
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
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderHost(snapshot: PcShellSnapshot) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

function unlockEmergencyDm() {
  vi.useFakeTimers()
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  const hold = screen.getByRole('button', { name: '按住打开' })
  fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(950) })
  fireEvent.pointerUp(hold, { pointerId: 1 })
  vi.useRealTimers()
  fireEvent.keyDown(document, { key: 'Escape' })
}

function holdButton(btn: HTMLElement, ms = 950) {
  vi.useFakeTimers()
  fireEvent.pointerDown(btn, { button: 0, pointerId: 1 })
  act(() => { vi.advanceTimersByTime(ms) })
  fireEvent.pointerUp(btn, { pointerId: 1 })
  vi.useRealTimers()
}

function sendClueSetup(locked = false) {
  const snapshot = createSnapshot([])
  snapshot.session.roleIds = ['一号位', '二号位']
  snapshot.session.privateClueCards = [
    { cardId: 'item-1', label: '卡片一', groupName: '第一组', recipientRoleId: locked ? '二号位' : null },
    { cardId: 'item-2', label: '卡片二', groupName: '第二组' },
  ]
  const { sent } = renderHost(snapshot)
  unlockEmergencyDm()
  fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
  fireEvent.click(screen.getByRole('button', { name: '私发线索' }))
  const dialog = screen.getByRole('dialog', { name: '私下给谁一张' })
  return { sent, dialog }
}

describe('线索私发面板（SendCluePanel）', () => {
  it('先点卡再点人，短按不发，按满 900ms 才发送 session.send-private-clue', async () => {
    const { sent, dialog } = sendClueSetup()
    fireEvent.click(within(dialog).getByRole('button', { name: /卡片一/ }))
    const seatGroup = within(dialog).getByRole('group', { name: '给谁' })
    fireEvent.click(within(seatGroup).getByRole('button', { name: '二号位' }))
    expect(sent).toHaveLength(0)

    const hold = within(dialog).getByRole('button', { name: /按住给/ })
    holdButton(hold, 300)
    expect(sent).toHaveLength(0)

    holdButton(hold, 950)
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { roleId: '二号位', cardId: 'item-1' } }])
  })

  it('锁定目标不能改投，切分组或取消选卡也不发出', async () => {
    const { sent, dialog } = sendClueSetup(true)
    fireEvent.click(within(dialog).getByRole('button', { name: /卡片一/ }))
    const seatGroup = within(dialog).getByRole('group', { name: '给谁' })
    expect(within(seatGroup).getByRole('button', { name: '一号位' })).toBeDisabled()
    expect(within(seatGroup).getByRole('button', { name: '二号位' })).toHaveAttribute('aria-pressed', 'true')
    expect(sent).toHaveLength(0)

    // 切分组再切回来，需要重新选卡
    fireEvent.click(within(dialog).getByRole('button', { name: '第二组' }))
    expect(within(dialog).queryByRole('group', { name: '给谁' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: '第一组' }))
    fireEvent.click(within(dialog).getByRole('button', { name: /卡片一/ }))

    const hold = within(dialog).getByRole('button', { name: /这张只能给/ })
    holdButton(hold, 950)
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { roleId: '二号位', cardId: 'item-1' } }])
  })
})

describe('生产主持台本幕专属音频', () => {
  it('显示收听进度并按住后发送全部定向分发指令', () => {
    const { sent } = renderHost(createSnapshot(
      [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
      '只给甲的录音：已听完 0/1',
    ))

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))
    const scene = screen.getByRole('region', { name: '发专属音频' })
    expect(scene).toHaveTextContent('还没发')
    const button = within(scene).getByRole('button', { name: /按住发给/ })
    expect(button).toBeEnabled()
    holdButton(button, 950)
    expect(sent).toContainEqual({ command: 'session.dispatch-private-audio', payload: {} })
  })

  it('没有专属音频时不显示私密音频场景', () => {
    renderHost(createSnapshot([]))
    expect(screen.queryByRole('region', { name: '发专属音频' })).toBeNull()
  })

  it('角色名前缀在私密音频节点中清晰展示', () => {
    renderHost(createSnapshot(
      [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
      '森田木果（该角色进暗室时播放。）：已送达 · 已听完 0/1；小野可可（该角色进暗室时播放。）：已送达 · 已听完 1/1',
    ))

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))
    const items = within(screen.getByRole('region', { name: '发专属音频' })).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('森田木果')
    expect(items[0]).toHaveTextContent('到了，还没听')
    expect(items[1]).toHaveTextContent('小野可可')
    expect(items[1]).toHaveTextContent('听过了')
  })

  it('专属卡只显示卡名与锁定去向，不提前发送，不能改投别的座位', () => {
    const snapshot = createSnapshot([])
    snapshot.session.roleIds = ['一号位', '二号位']
    snapshot.session.privateClueCards = [
      { cardId: 'item-1', label: '卡片一', groupName: '第一组', recipientRoleId: '二号位' },
    ]
    const { sent } = renderHost(snapshot)
    unlockEmergencyDm()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私发线索' }))
    const dialog = screen.getByRole('dialog', { name: '私下给谁一张' })
    expect(dialog).toHaveTextContent('二号位专属')
    fireEvent.click(within(dialog).getByRole('button', { name: /卡片一/ }))
    const seatGroup = within(dialog).getByRole('group', { name: '给谁' })
    expect(within(seatGroup).getByRole('button', { name: '一号位' })).toBeDisabled()
    expect(within(seatGroup).getByRole('button', { name: '二号位' })).toHaveAttribute('aria-pressed', 'true')
    expect(sent).toHaveLength(0)
    holdButton(within(dialog).getByRole('button', { name: /这张只能给/ }), 950)
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { cardId: 'item-1', roleId: '二号位' } }])
  })

  it('私发线索卡入口与回执列表闭合联动', () => {
    const base = createSnapshot([])
    const snapshot: PcShellSnapshot = {
      ...base,
      session: {
        ...base.session,
        roleIds: ['小野可可', '森田木果'],
        privateClueCards: [
          { cardId: '手机解锁后-1', label: '小野可可', groupName: '手机解锁后', recipientRoleId: '小野可可' },
          { cardId: '搜索结果-3', label: '铁锤', groupName: '搜索结果', recipientRoleId: null },
        ],
        privateClueReceipts: [
          { roleId: '小野可可', cardId: '手机解锁后-1', label: '小野可可', phaseId: 'step-1.5' },
        ],
      },
    }
    const { sent } = renderHost(snapshot)

    unlockEmergencyDm()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私发线索' }))
    const dialog = screen.getByRole('dialog', { name: '私下给谁一张' })
    expect(dialog).toHaveTextContent('小野可可有了')
    fireEvent.click(within(dialog).getByRole('button', { name: '搜索结果' }))
    fireEvent.click(within(dialog).getByRole('button', { name: /铁锤/ }))
    const seatGroup = within(dialog).getByRole('group', { name: '给谁' })
    fireEvent.click(within(seatGroup).getByRole('button', { name: '森田木果' }))
    holdButton(within(dialog).getByRole('button', { name: /按住给/ }), 950)
    expect(sent).toContainEqual({
      command: 'session.send-private-clue',
      payload: { roleId: '森田木果', cardId: '搜索结果-3' },
    })
  })
})
