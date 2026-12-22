import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function createActiveSnapshot(): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-active-1',
      revision: 4,
      state: 'Playing',
      label: '18:20',
      title: '测试剧本',
      phaseTitle: '第一轮搜证',
      guidance: '公开搜证阶段',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '序章 · 开场', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '上篇 · 第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 3, title: '终幕 · 揭晓', isCurrent: false, isPast: false, status: '待开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: ['客厅平面图'],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入下一环', enabled: true },
        { command: 'session.reveal', label: '公开真相', enabled: true },
        { command: 'session.complete', label: '结束本局', enabled: true },
      ],
      roleIds: ['role-1', 'role-2'],
      privateClueCards: [
        { cardId: 'secret-clue-1', label: '凶手密信', groupName: '暗室线索', recipientRoleId: 'role-1' },
        { cardId: 'secret-clue-2', label: '沾血钥匙', groupName: '暗室线索', recipientRoleId: null },
      ],
      privateClueReceipts: [
        { roleId: 'role-1', cardId: 'secret-clue-1', label: '凶手密信', phaseId: 'phase-2' },
      ],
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
      actions: [
        { command: 'host.request-hint', label: '要一条提示', enabled: true },
      ],
      hintTopics: ['真凶作案动机', '密室机关手法'],
      hintTopicStates: [
        { topicLabel: '真凶作案动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
        { topicLabel: '密室机关手法', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
      ],
      checkpointItems: [
        { index: 0, label: '已锁定真凶动机', solved: false },
        { index: 1, label: '已还原密室手法', solved: true },
      ],
    },
    setup: {
      modelId: 'gpt-5', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '已加入 2 / 2',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: ['沈知微', '林晚舟'],
      adminCount: 2,
      roles: [
        { label: '沈知微', admin: true, cards: [{ label: '专属线索卡', granted: false }] },
        { label: '林晚舟', admin: true, cards: [{ label: '专属线索卡', granted: false }] },
      ],
      devices: [
        { id: 'dev-1', label: '平板 1', roleName: '沈知微', admin: true, online: true },
        { id: 'dev-2', label: '平板 2', roleName: '林晚舟', admin: true, online: true },
      ],
      seats: [
        { roleId: 'role-1', name: '沈知微', image: null, joined: true, holding: false, online: true, device: '平板 1', admin: true, deviceId: 'dev-1' },
        { roleId: 'role-2', name: '林晚舟', image: null, joined: true, holding: false, online: true, device: '平板 2', admin: true, deviceId: 'dev-2' },
      ],
    },
  }
}

function renderActiveHost(
  initialSnapshot = createActiveSnapshot(),
  commandImpl?: (req: PcActionRequest) => Promise<{ accepted: boolean; command: string }>,
) {
  let currentSnapshot = initialSnapshot
  const listeners = new Set<(next: PcShellSnapshot) => void>()
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => currentSnapshot,
    subscribeShell: (listener: (next: PcShellSnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => currentSnapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      if (commandImpl) return commandImpl(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  const updateSnapshot = (next: PcShellSnapshot) => {
    currentSnapshot = next
    act(() => {
      for (const listener of listeners) listener(next)
    })
  }
  return { sent, updateSnapshot }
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

describe('PC 客厅大屏防剧透与应急主持锁', () => {
  it('默认活跃态不渲染私发线索卡、回执、席位已私发计数、隐藏推理进度或提示议题，解锁后才显露且可重新锁定', () => {
    const { sent } = renderActiveHost()

    // 1. 公共大屏默认态：不展示私发线索、回执、席位已私发计数、推理进度、提示议题
    expect(screen.queryByRole('button', { name: '私发线索' })).toBeNull()
    expect(screen.queryByRole('button', { name: '推理进度' })).toBeNull()
    expect(screen.queryByTestId('private-clue-section')).toBeNull()
    expect(screen.queryByTestId('private-clue-receipts')).toBeNull()
    expect(document.querySelector('[title="已私发线索"]')).toBeNull()
    expect(document.body.textContent).not.toContain('凶手密信')
    expect(document.body.textContent).not.toContain('已锁定真凶动机')
    expect(document.body.textContent).not.toContain('真凶作案动机')

    // 2. 更多菜单默认主持专用区已锁定、不显示「推理进度」与「私发线索」，点击「要一条提示」也不弹出隐藏 HintTopics
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const moreMenu = screen.getByRole('dialog', { name: '更多主持操作' })
    expect(within(moreMenu).getByRole('button', { name: '按住打开' })).toBeVisible()
    expect(within(moreMenu).queryByRole('button', { name: '推理进度' })).toBeNull()
    expect(within(moreMenu).queryByRole('button', { name: '私发线索' })).toBeNull()
    fireEvent.click(within(moreMenu).getByRole('button', { name: '要一条提示' }))
    expect(screen.queryByRole('dialog', { name: '哪一项卡住了？' })).toBeNull()
    expect(sent).toContainEqual({ command: 'host.request-hint', payload: {} })

    // 3. 明确按住解锁主持专用区后，私发线索、推理进度与提示议题可用
    unlockEmergencyDm()

    // 公开席位条上依然不显示「已私发线索」角标
    expect(document.querySelector('[title="已私发线索"]')).toBeNull()

    // 打开推理进度可见隐藏节点
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '推理进度' }))
    expect(screen.getByText('已锁定真凶动机')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    // 打开私发线索可见私发卡片与回执
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '私发线索' }))
    const sendClueDialog = screen.getByRole('dialog', { name: '私下给谁一张' })
    expect(sendClueDialog).toHaveTextContent('凶手密信')
    expect(sendClueDialog).toHaveTextContent('沈知微有了')

    // 关闭私发弹窗，再点击「锁上」重新锁定后立即隐藏所有私密入口
    fireEvent.click(within(sendClueDialog).getByRole('button', { name: '收起私下给谁一张' }))
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '锁上' }))
    expect(screen.queryByRole('button', { name: '私发线索' })).toBeNull()
    expect(screen.queryByRole('button', { name: '推理进度' })).toBeNull()
    expect(screen.getByRole('button', { name: '按住打开' })).toBeVisible()
  })

  it('会话回到 Prepared 状态时自动重新锁定应急主持并关闭已打开的应急/私密侧栏', () => {
    const initial = createActiveSnapshot()
    const { updateSnapshot } = renderActiveHost(initial)

    unlockEmergencyDm()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '推理进度' }))
    expect(screen.getByText('已锁定真凶动机')).toBeInTheDocument()

    // 切回 Prepared 状态
    updateSnapshot({
      ...initial,
      session: { ...initial.session, state: 'Prepared', revision: 5 },
    })

    // 再次进入 Playing 状态时，主持专用区应保持锁定且之前的「推理进度」弹窗已关闭
    updateSnapshot({
      ...initial,
      session: { ...initial.session, state: 'Playing', revision: 6 },
    })
    expect(screen.queryByText('已锁定真凶动机')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    expect(screen.getByRole('button', { name: '按住打开' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '推理进度' })).toBeNull()
  })
})

describe('PC 破坏性操作 900ms 长按确认', () => {
  it('单击「公开真相」「结束本局」「撤销全部管理员」均不触发指令，按满 900ms 后才触发', async () => {
    vi.useFakeTimers()
    const { sent } = renderActiveHost()

    // 1. session.reveal (公开真相)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const revealBtn = screen.getByRole('button', { name: '按住公开真相' })
    fireEvent.click(revealBtn)
    expect(sent.some(c => c.command === 'session.reveal')).toBe(false)
    fireEvent.pointerDown(revealBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(899) })
    fireEvent.pointerUp(revealBtn, { button: 0, pointerId: 1 })
    expect(sent.some(c => c.command === 'session.reveal')).toBe(false)
    fireEvent.pointerDown(revealBtn, { button: 0, pointerId: 2 })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(1)

    // 2. session.complete (结束本局)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const completeBtn = screen.getByRole('button', { name: '按住结束' })
    fireEvent.click(completeBtn)
    expect(sent.some(c => c.command === 'session.complete')).toBe(false)
    fireEvent.pointerDown(completeBtn, { button: 0, pointerId: 3 })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    expect(sent.filter(c => c.command === 'session.complete')).toHaveLength(1)

    // 3. clear-admins (撤销全部管理员)
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '专属卡授权' }))
    const clearAdminsBtn = screen.getByRole('button', { name: '撤销全部管理员（2）' })
    fireEvent.click(clearAdminsBtn)
    expect(sent.some(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toBe(false)
    fireEvent.pointerDown(clearAdminsBtn, { button: 0, pointerId: 4 })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    expect(sent.filter(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toHaveLength(1)
  })

  it('破坏性操作支持键盘按住确认与提前松开取消', async () => {
    vi.useFakeTimers()
    const { sent } = renderActiveHost()
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    const revealBtn = screen.getByRole('button', { name: '按住公开真相' })

    // 提前松开不触发
    fireEvent.keyDown(revealBtn, { key: 'Enter' })
    act(() => { vi.advanceTimersByTime(500) })
    fireEvent.keyUp(revealBtn, { key: 'Enter' })
    expect(sent.some(c => c.command === 'session.reveal')).toBe(false)

    // 按满 900ms 触发
    fireEvent.keyDown(revealBtn, { key: 'Enter' })
    await act(async () => { vi.advanceTimersByTime(950); await Promise.resolve() })
    fireEvent.keyUp(revealBtn, { key: 'Enter' })
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(1)
  })

  it('ProductionShell 中所有 completeAction 与 revealAction 均不得通过单击 ActionButton 渲染', () => {
    const source = readFileSync(resolve(__dirname, 'ProductionShell.tsx'), 'utf8')
    expect(source).not.toMatch(/<ActionButton\b[^>]*\b(?:completeAction|revealAction)\b/)
  })

  it('破坏性长按操作在 accepted: true 后仍可再次触发', async () => {
    vi.useFakeTimers()
    const { sent } = renderActiveHost()

    const holdToComplete = async (getButton: () => HTMLElement, pointerId: number) => {
      const btn = getButton()
      fireEvent.pointerDown(btn, { button: 0, pointerId })
      await act(async () => {
        vi.advanceTimersByTime(950)
        await Promise.resolve()
      })
      fireEvent.pointerUp(btn, { pointerId })
    }

    // 1. reveal
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住公开真相' }), 10)
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住公开真相' }), 11)
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(2)

    // 2. complete
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住结束' }), 12)
    expect(sent.filter(c => c.command === 'session.complete')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住结束' }), 13)
    expect(sent.filter(c => c.command === 'session.complete')).toHaveLength(2)

    // 3. clear-admins
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '专属卡授权' }))
    await holdToComplete(() => screen.getByRole('button', { name: '撤销全部管理员（2）' }), 14)
    expect(sent.filter(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toHaveLength(1)
    await holdToComplete(() => screen.getByRole('button', { name: '撤销全部管理员（2）' }), 15)
    expect(sent.filter(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toHaveLength(2)
  })

  it('破坏性长按操作在 Promise reject 后可重试且无未处理拒绝', async () => {
    vi.useFakeTimers()
    let attemptCount = 0
    const { sent } = renderActiveHost(createActiveSnapshot(), async req => {
      attemptCount += 1
      if (attemptCount % 2 === 1) {
        throw new Error('ipc-rejected')
      }
      return { accepted: true, command: req.command }
    })

    const holdToComplete = async (getButton: () => HTMLElement, pointerId: number) => {
      const btn = getButton()
      fireEvent.pointerDown(btn, { button: 0, pointerId })
      await act(async () => {
        vi.advanceTimersByTime(950)
        await Promise.resolve()
      })
      fireEvent.pointerUp(btn, { pointerId })
    }

    // 1. reveal
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住公开真相' }), 20)
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住公开真相' }), 21)
    expect(sent.filter(c => c.command === 'session.reveal')).toHaveLength(2)

    // 2. complete
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住结束' }), 22)
    expect(sent.filter(c => c.command === 'session.complete')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '这一局' }))
    await holdToComplete(() => screen.getByRole('button', { name: '按住结束' }), 23)
    expect(sent.filter(c => c.command === 'session.complete')).toHaveLength(2)

    // 3. clear-admins
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '专属卡授权' }))
    await holdToComplete(() => screen.getByRole('button', { name: '撤销全部管理员（2）' }), 24)
    expect(sent.filter(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toHaveLength(1)
    await holdToComplete(() => screen.getByRole('button', { name: '撤销全部管理员（2）' }), 25)
    expect(sent.filter(c => c.command === 'tablet.edit' && c.payload.operation === 'clear-admins')).toHaveLength(2)
  })
})
