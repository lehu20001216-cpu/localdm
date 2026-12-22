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
  it('已入座的两人同名，跳过空位后只在各自席位显示头像和离线状态', () => {
    openRoom(seating(['同名', '同名']))
    const seats = within(screen.getByRole('list', { name: '在座的人' })).getAllByRole('listitem')
    expect(seats).toHaveLength(2)
    expect(seats[0]).not.toHaveClass('off')
    expect(seats[1]).toHaveClass('off')
    expect(seats[0].querySelector('img')).toHaveAttribute('src', '/seat-image/' + 'a'.repeat(64))
    expect(seats[1].querySelector('img')).toHaveAttribute('src', '/seat-image/' + 'c'.repeat(64))
  })

  it.each([['同名'], ['同名', '其他']])('名册与入座序列不符时保留名字，不冒认身份', (...names) => {
    openRoom(seating(names))
    const seats = within(screen.getByRole('list', { name: '在座的人' })).getAllByRole('listitem')
    expect(seats[0]).toHaveTextContent('同名')
    expect(seats[0]).not.toHaveClass('off')
    expect(seats[0].querySelector('img')).toBeNull()
  })

  it('正文与输入同时可读；打开与关闭指引不丢输入', () => {
    openRoom()
    expect(screen.getByTestId('v3-host')).toBeVisible()
    const input = screen.getByRole('textbox', { name: '对主持人说' })
    expect(input).toBeVisible()
    fireEvent.change(input, { target: { value: '待发送' } })

    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const hold = screen.getByRole('button', { name: '按住打开' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(hold, { pointerId: 1 })
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: '主持指引' }))
    const guide1 = screen.getByRole('dialog', { name: '只给带本的人看' })
    const peek1 = within(guide1).getByRole('button', { name: '按住才显示，松手就藏' })
    fireEvent.pointerDown(peek1, { button: 0, pointerId: 1 })
    expect(within(guide1).getByText('示例说明')).toBeVisible()
    fireEvent.pointerUp(peek1, { pointerId: 1 })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '只给带本的人看' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '主持指引' }))
    const guide2 = screen.getByRole('dialog', { name: '只给带本的人看' })
    const peek2 = within(guide2).getByRole('button', { name: '按住才显示，松手就藏' })
    fireEvent.pointerDown(peek2, { button: 0, pointerId: 2 })
    expect(within(guide2).getByText('示例说明')).toBeVisible()
    fireEvent.pointerUp(peek2, { pointerId: 2 })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(input).toHaveValue('待发送')
  })

  it('退回须按住确认，打开和取消均零调用，按满仅调用一次', async () => {
    vi.useFakeTimers()
    const reverts = openRoom()
    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    const catalog = screen.getByRole('dialog', { name: '全部环节' })
    fireEvent.click(within(catalog).getByRole('button', { name: /前一环节/ }))
    expect(within(catalog).getAllByText('前一环节').length).toBeGreaterThan(0)
    expect(reverts()).toHaveLength(0)
    fireEvent.click(within(catalog).getByRole('button', { name: '收起目录' }))
    expect(screen.queryByRole('dialog', { name: '全部环节' })).toBeNull()
    expect(reverts()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '全部环节目录' }))
    fireEvent.click(screen.getByRole('button', { name: /前一环节/ }))
    const hold = screen.getByRole('button', { name: /按住退回/ })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(899))
    expect(reverts()).toHaveLength(0)
    await act(async () => { vi.advanceTimersByTime(1); await Promise.resolve() })
    fireEvent.pointerUp(hold, { button: 0, pointerId: 1 })
    act(() => vi.advanceTimersByTime(1000))
    expect(reverts()).toEqual([{ command: 'session.revert', payload: {} }])
  })

  it('进行中展示失败的 session.status 与 tablet.error 警告，忽略成功态与空白文本，且不干扰 host-toast', () => {
    const renderWithErrors = (opts: {
      status?: string
      statusIsSuccess?: boolean
      tabletError?: string | null
      hostStatus?: string
      revealedText?: string | null
    }) => {
      cleanup()
      const snapshot: PcShellSnapshot = {
        page: 'host',
        session: {
          hasSession: true, sessionId: 'err-check', revision: 1, state: 'Playing', label: '0:25',
          title: '测试', phaseTitle: '当前环节', guidance: '示例说明',
          status: opts.status ?? '', statusIsSuccess: opts.statusIsSuccess ?? true,
          phases: [{ number: 1, title: '当前环节', isCurrent: true, isPast: false, status: '进行中' }],
          conditions: [], pendingMaterials: [], releasedMaterials: [],
          revealedText: opts.revealedText ?? null,
          restartWarning: null, actions: [],
        },
        host: {
          isBusy: false, isGenerating: false, isSpeaking: false, canSend: true,
          dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
          status: opts.hostStatus ?? '就绪', contextUsage: '', pendingCorrection: null, actions: [], messages: [],
        },
        setup: {
          modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
          busy: false, discovering: false, status: '', models: [], voices: [],
        },
        wizard: null,
        tablet: {
          running: true, summary: '1 / 2', status: '', error: opts.tabletError ?? null,
          localUrl: 'http://127.0.0.1:5188', joinedRoles: ['甲'],
        },
      }
      const adapter = {
        getShellState: () => snapshot,
        subscribeShell: () => () => {},
        readShellState: async () => snapshot,
        command: async (req: PcActionRequest) => ({ accepted: true, command: req.command }),
        dispose: () => {},
      } as unknown as WebView2Adapter
      render(createElement(ProductionShell, { adapter }))
    }

    // 1. 同时失败时在 stage-error-toast 中展示两条错误，不重复 alert
    renderWithErrors({ status: '保存进度失败', statusIsSuccess: false, tabletError: '局域网服务异常' })
    const alert = screen.getByTestId('stage-error-toast')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(alert).toHaveTextContent('保存进度失败')
    expect(alert).toHaveTextContent('局域网服务异常')
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    // 2. statusIsSuccess 为 true 或仅空白字符时不渲染 alert
    renderWithErrors({ status: '已保存', statusIsSuccess: true, tabletError: '   ' })
    expect(screen.queryByRole('alert')).toBeNull()

    renderWithErrors({ status: '   ', statusIsSuccess: false, tabletError: null })
    expect(screen.queryByRole('alert')).toBeNull()

    // 3. 真相揭晓态若无 hostToast 则展示兜底 stage-error-toast
    renderWithErrors({ status: '推进失败', statusIsSuccess: false, tabletError: '平板断连', revealedText: '真相第一段' })
    const fallback = screen.getByTestId('stage-error-toast')
    expect(fallback).toHaveAttribute('role', 'alert')
    expect(fallback).toHaveTextContent('推进失败')
    expect(fallback).toHaveTextContent('平板断连')

    // 4. 存在 host-toast 时不与 stage-error-toast 冲突
    renderWithErrors({ status: '推进失败', statusIsSuccess: false, hostStatus: '模型响应失败', revealedText: '真相第一段' })
    expect(screen.getByTestId('host-toast')).toHaveTextContent('模型响应失败')
    expect(screen.queryByTestId('stage-error-toast')).toBeNull()
  })
})
