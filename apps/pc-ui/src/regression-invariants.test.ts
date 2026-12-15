import '@testing-library/jest-dom/vitest'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import { ProductionShell } from './ProductionShell'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function openRoom(tablet: PcShellSnapshot['tablet'] = null, roleIds?: string[]) {
  const snapshot: PcShellSnapshot = {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'regression', revision: 1, state: 'Playing', label: '0:12',
      title: '测试', phaseTitle: '当前环节', guidance: '示例说明', status: '', statusIsSuccess: true,
      phases: [
        { number: 1, title: '前一环节', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '当前环节', isCurrent: true, isPast: false, status: '进行中' },
      ],
      conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [{ command: 'session.revert', label: '退回上一环', enabled: true }],
      ...(roleIds ? { roleIds } : {}),
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true,
      dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
      status: '就绪', contextUsage: '', pendingCorrection: null, actions: [], messages: [],
    },
    setup: {
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null, tablet,
  }
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    command: async (req: PcActionRequest) => {
      sent.push(req)
      return { accepted: true, command: req.command }
    },
    dispose: () => {},
  } as unknown as WebView2Adapter
  render(createElement(ProductionShell, { adapter }))
  return () => sent.filter(req => req.command === 'session.revert')
}

function seating(joinedRoles: string[]): PcShellSnapshot['tablet'] {
  return {
    running: true, summary: '', status: '', error: null, localUrl: '', joinedRoles,
    seats: ['同名', '空位', '同名'].map((name, i) => ({
      roleId: String(i), name, joined: i !== 1, image: 'abc'[i].repeat(64),
      holding: false, device: null, admin: i === 0, online: i === 0,
    })),
  }
}

describe('放映厅用户行为守卫', () => {
  it('已入座的两人同名，跳过空位后只在各自席位显示头像和身份', () => {
    openRoom(seating(['同名', '同名']))
    const first = screen.getByTestId('ctrl-seat-1')
    const third = screen.getByTestId('ctrl-seat-3')
    expect(first).toHaveAttribute('title', '管理员')
    expect(first).toHaveClass('ad')
    expect(first).not.toHaveClass('off')
    expect(third).toHaveAttribute('title', '离线')
    expect(third).toHaveClass('off')
    expect(third).not.toHaveClass('ad')
    expect(first.querySelector('img')).toHaveAttribute('src', '/seat-image/' + 'a'.repeat(64))
    expect(third.querySelector('img')).toHaveAttribute('src', '/seat-image/' + 'c'.repeat(64))
  })

  it.each([['同名'], ['同名', '其他']])('无席位名册时仅保留入座名字，不冒认头像或管理员身份', (...names) => {
    openRoom({
      running: true, summary: '', status: '', error: null, localUrl: '', joinedRoles: names,
    }, names)
    const row = screen.getByTestId('ctrl-seat-1')
    expect(row).toHaveTextContent('同名')
    expect(row).not.toHaveClass('ad')
    expect(row.querySelector('img')).toBeNull()
  })

  it('场控、正文、输入同时可读；收起与重开指引不丢输入', () => {
    // 宽屏实测另外覆盖字体加载、面板表面与阅读列避让。
    openRoom()
    const panel = screen.getByRole('complementary', { name: '主持状态栏' })
    expect(panel).toBeVisible()
    const input = screen.getByRole('textbox', { name: '主持输入' })
    expect(screen.getByTestId('current-subtitle')).toBeVisible()
    expect(input).toBeVisible()
    fireEvent.change(input, { target: { value: '待发送' } })
    const toggle = screen.getByRole('button', { name: '指引' })
    fireEvent.click(toggle)
    expect(within(panel).getByText('示例说明')).toBeVisible()
    fireEvent.click(within(panel).getByRole('button', { name: '收起' }))
    expect(within(panel).queryByText('示例说明')).toBeNull()
    fireEvent.click(toggle)
    expect(within(panel).getByText('示例说明')).toBeVisible()
    expect(input).toHaveValue('待发送')
  })

  it('退回须二次确认，打开和取消均零调用，按满仅调用一次', async () => {
    vi.useFakeTimers()
    const reverts = openRoom()
    const trigger = screen.getByRole('button', { name: /^退回上一环/ })
    fireEvent.click(trigger)
    const review = screen.getByRole('dialog', { name: '退回上一环' })
    expect(review).toBeVisible()
    expect(within(review).getByText('当前环节')).toBeVisible()
    expect(within(review).getByText('前一环节')).toBeVisible()
    expect(reverts()).toHaveLength(0)
    fireEvent.click(within(review).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '退回上一环' })).toBeNull()
    expect(reverts()).toHaveLength(0)
    fireEvent.click(trigger)
    const hold = screen.getByRole('button', { name: '按住退回' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(899))
    expect(reverts()).toHaveLength(0)
    await act(async () => { vi.advanceTimersByTime(1); await Promise.resolve() })
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(1000))
    expect(reverts()).toEqual([{ command: 'session.revert', payload: {} }])
  })
})
