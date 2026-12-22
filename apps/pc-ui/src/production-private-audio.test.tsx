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

function dragSetup(locked = false) {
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
  const source = () => screen.getByRole('button', { name: /第一组第1张，卡片一/ })
  const dest = (label: string) => screen.getByRole('button', { name: '私发目标：' + label })
  const payload = new Map<string, string>()
  const dataTransfer = {
    setData: (key:string, value:string) => payload.set(key, value),
    getData: (key:string) => payload.get(key) ?? '',
  }
  return { sent, source, dest, dataTransfer, payload }
}

describe('线索私发拖放', () => {
  it('须在本地开始拖动，悬停不发，放到指定席位只发一次，不把信息写到系统拖板', async () => {
    const { sent, source, dest, dataTransfer, payload } = dragSetup()
    const row = dest('二号位')
    fireEvent.drop(row, { dataTransfer })
    fireEvent.dragStart(source(), { dataTransfer })
    expect(Array.from(payload.values()).join('')).not.toMatch(/item-1|卡片一|一号位|二号位/)
    fireEvent.dragOver(row, { dataTransfer })
    expect(sent).toHaveLength(0)
    await act(async () => { fireEvent.drop(row, { dataTransfer }) })
    fireEvent.drop(row, { dataTransfer })
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { roleId: '二号位', cardId: 'item-1' } }])
  })

  it('锁定目标不能改投，取消拖动或途中改选卡片也不发出', async () => {
    const { sent, source, dest, dataTransfer } = dragSetup(true)
    expect(dest('一号位')).toBeDisabled()
    fireEvent.dragStart(source(), { dataTransfer })
    fireEvent.drop(dest('一号位'), { dataTransfer })
    fireEvent.dragStart(source(), { dataTransfer })
    fireEvent.dragEnd(source(), { dataTransfer })
    fireEvent.drop(dest('二号位'), { dataTransfer })
    fireEvent.dragStart(source(), { dataTransfer })
    fireEvent.change(screen.getByLabelText('选择私发线索卡'), { target: { value: 'item-2' } })
    fireEvent.drop(dest('二号位'), { dataTransfer })
    expect(sent).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('选择私发线索卡'), { target: { value: 'item-1' } })
    fireEvent.dragStart(source(), { dataTransfer })
    await act(async () => { fireEvent.drop(dest('二号位'), { dataTransfer }) })
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { roleId: '二号位', cardId: 'item-1' } }])
  })
})

describe('生产主持台本幕专属音频', () => {
  it('显示收听进度并点击后发送定向分发指令', () => {
    const { sent } = renderHost(createSnapshot(
      [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
      '只给甲的录音：已听完 0/1',
    ))

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))
    expect(screen.getByTestId('private-audio-progress').textContent).toContain('已播放 0/1')
    const button = screen.getByRole('button', { name: /分发.*发本幕专属音频/ })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(sent).toContainEqual({ command: 'session.dispatch-private-audio', payload: {} })
  })

  it('没有专属音频时不显示按钮与进度行', () => {
    renderHost(createSnapshot([]))
    expect(screen.queryByRole('button', { name: '发本幕专属音频' })).toBeNull()
    expect(screen.queryByTestId('private-audio-progress')).toBeNull()
  })

  it('角色名前缀在私密音频节点中清晰展示', () => {
    renderHost(createSnapshot(
      [{ command: 'session.dispatch-private-audio', label: '发本幕专属音频', enabled: true }],
      '森田木果（该角色进暗室时播放。）：已送达 · 已听完 0/1；小野可可（该角色进暗室时播放。）：已送达 · 已听完 1/1',
    ))

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私密音频' }))
    expect(screen.getByTestId('private-audio-node-1').textContent).toContain('森田木果')
    expect(screen.getByTestId('private-audio-node-2').textContent).toContain('小野可可')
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
    const group = screen.getByRole('region', { name: '私发线索卡' })
    expect(group).toHaveTextContent('仅可私发给二号位')
    const recipient = within(group).getByRole('combobox', { name: '选择私发目标角色' })
    expect(recipient).toBeDisabled()
    expect(recipient).toHaveValue('二号位')
    expect(sent).toHaveLength(0)
    fireEvent.click(within(group).getByRole('button', { name: '私发线索' }))
    expect(sent).toEqual([{ command: 'session.send-private-clue', payload: { cardId: 'item-1', roleId: '二号位' } }])
  })

  it('私发线索卡兜底入口与回执列表闭合联动', () => {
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
    expect(screen.getByTestId('private-clue-receipts').textContent).toContain('小野可可 · 小野可可')
    const cardSelect = screen.getByLabelText('选择私发线索卡') as HTMLSelectElement
    fireEvent.change(cardSelect, { target: { value: '搜索结果-3' } })
    const roleSelect = screen.getByLabelText('选择私发目标角色') as HTMLSelectElement
    fireEvent.change(roleSelect, { target: { value: '森田木果' } })
    fireEvent.click(screen.getByTestId('ctrl-send-private-clue'))
    expect(sent).toContainEqual({
      command: 'session.send-private-clue',
      payload: { roleId: '森田木果', cardId: '搜索结果-3' },
    })
  })
})
