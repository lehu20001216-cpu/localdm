import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import { resolveShelfGridMove, sortShelfRows } from './shelf-layout'
import type { PcEnvelope, PcLibraryRow, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

function makeRows(count: number, overrides?: (index: number) => Partial<PcLibraryRow>): PcLibraryRow[] {
  return Array.from({ length: count }, (_, i) => {
    const num = String(i + 1).padStart(2, '0')
    return {
      key: { packageId: `test-pkg-${num}`, packageVersion: '1.0', identity: `id-${num}` },
      title: `测试剧本 ${num}`,
      playerCount: 4 + (i % 4),
      canStart: i !== 2,
      ...(overrides ? overrides(i) : {})
    }
  })
}

function makeSnapshot(lastSelectedPackageId: string | null = null): PcShellSnapshot {
  return {
    page: 'library',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
      title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
      revealedText: null, restartWarning: null, actions: []
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
      dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
      status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: []
    },
    setup: {
      modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
      lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
      status: '', models: [], voices: [], lastSelectedPackageId
    },
    wizard: null,
    tablet: null
  }
}

function mountShell(rows: PcLibraryRow[], lastSelectedPackageId: string | null = null) {
  let receive: (data: unknown) => void = () => {}
  const sent: PcEnvelope[] = []
  const transport: PcTransport = {
    send: msg => {
      sent.push(msg)
      queueMicrotask(() => {
        if (msg.command === 'state.get') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot(lastSelectedPackageId) })
        } else if (msg.command === 'library.list') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: rows })
        } else if (msg.command === 'library.preview') {
          const pkg = msg.payload as PcLibraryRow['key']
          const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
          receive({
            version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
            data: {
              key: found.key, title: found.title, playerCount: found.playerCount, canStart: found.canStart,
              materialCount: 12, synopsis: null, roles: [], phases: [{ title: '开场' }, { title: '搜证' }, { title: '揭秘' }]
            }
          })
        } else {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
        }
      })
    },
    subscribe: listener => {
      receive = listener
      return () => { receive = () => {} }
    }
  }
  const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
  const view = render(<ProductionShell adapter={adapter} />)
  return { adapter, sent, view }
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PC 端剧本库 3D 书架', () => {
  it('连续点选不同的书，其余书的顺序始终不变，且仅不可开局时才显示状态标签', async () => {
    const rows = makeRows(6)
    mountShell(rows)

    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(6))
    const titlesBefore = screen.getAllByTestId('shelf-slot').map(el => el.getAttribute('data-package-id'))
    expect(titlesBefore).toEqual(rows.map(r => r.key.packageId))

    // 仅第 3 本（canStart=false）显示状态标签，可开局的书不显示「可以开局」
    expect(screen.queryByText('可以开局')).toBeNull()
    expect(screen.getAllByText('准备未完成')).toHaveLength(1)
    expect(screen.queryByText(/点击下方「看原件」/)).toBeNull()

    // 连续点击第 4 本、第 2 本、第 6 本
    fireEvent.click(screen.getByRole('button', { name: /测试剧本 04/ }))
    expect(screen.getAllByTestId('shelf-slot').map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 04')

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 02/ }))
    expect(screen.getAllByTestId('shelf-slot').map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 02')

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 06/ }))
    expect(screen.getAllByTestId('shelf-slot').map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 06')
  })

  it('5 本和 10 本使用同一套 .fy-shelf 布局，不存在横向走马灯 is-scroll', async () => {
    const r5 = mountShell(makeRows(5))
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(5))
    const shelf5 = screen.getByRole('region', { name: '剧本架' })
    expect(shelf5.className).toBe('fy-shelf')
    expect(document.querySelector('.is-scroll')).toBeNull()
    r5.view.unmount()

    window.localStorage.clear()
    mountShell(makeRows(10))
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(10))
    const shelf10 = screen.getByRole('region', { name: '剧本架' })
    expect(shelf10.className).toBe('fy-shelf')
    expect(document.querySelector('.is-scroll')).toBeNull()
  })

  it('整个书架只占 1 个 Tab 焦点（roving tabindex）且方向键上下左右移动焦点', async () => {
    const rows = makeRows(6)
    mountShell(rows)
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(6))

    const slots = screen.getAllByTestId('shelf-slot')
    // 模拟 3 列 × 2 行的网格几何尺寸
    slots.forEach((slot, idx) => {
      const col = idx % 3
      const row = Math.floor(idx / 3)
      vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue({
        left: col * 160,
        top: row * 220,
        right: col * 160 + 140,
        bottom: row * 220 + 190,
        width: 140,
        height: 190,
        x: col * 160,
        y: row * 220,
        toJSON: () => ({})
      })
    })

    const books = rows.map(r => screen.getByRole('button', { name: new RegExp(r.title) }))
    expect(books.filter(b => b.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(books[0].getAttribute('tabindex')).toBe('0')

    books[0].focus()
    fireEvent.keyDown(books[0], { key: 'ArrowRight' })
    expect(books[1].getAttribute('aria-pressed')).toBe('true')
    expect(books[1].getAttribute('tabindex')).toBe('0')
    expect(books[0].getAttribute('tabindex')).toBe('-1')

    fireEvent.keyDown(books[1], { key: 'ArrowDown' })
    expect(books[4].getAttribute('aria-pressed')).toBe('true')
    expect(books[4].getAttribute('tabindex')).toBe('0')

    fireEvent.keyDown(books[4], { key: 'ArrowLeft' })
    expect(books[3].getAttribute('aria-pressed')).toBe('true')

    fireEvent.keyDown(books[3], { key: 'ArrowUp' })
    expect(books[0].getAttribute('aria-pressed')).toBe('true')
  })

  it('网格移动纯函数支持任意列数上下左右与起止导航', () => {
    const rects = Array.from({ length: 7 }, (_, i) => ({
      left: (i % 4) * 150,
      top: Math.floor(i / 4) * 200,
      width: 130,
      height: 180
    }))
    expect(resolveShelfGridMove(rects, 0, 'ArrowRight')).toBe(1)
    expect(resolveShelfGridMove(rects, 1, 'ArrowDown')).toBe(5)
    expect(resolveShelfGridMove(rects, 3, 'ArrowDown')).toBe(6) // 最后一行不满时落到该行最右一本
    expect(resolveShelfGridMove(rects, 6, 'ArrowUp')).toBe(2)
    expect(resolveShelfGridMove(rects, 5, 'ArrowLeft')).toBe(4)
    expect(resolveShelfGridMove(rects, 5, 'Home')).toBe(0)
    expect(resolveShelfGridMove(rects, 0, 'End')).toBe(6)
  })

  it('记住上次选中的剧本，重开或导入新剧本后不跳回第一本', async () => {
    const initialRows = makeRows(4)
    const first = mountShell(initialRows)
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(4))

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 04/ }))
    expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 04')
    first.view.unmount()

    // 模拟重开软件且导入了一本新剧本（排到最前面）
    const reloadedRows = [
      { key: { packageId: 'test-pkg-00', packageVersion: '1.0', identity: 'id-00' }, title: '新导入剧本', playerCount: 5, canStart: true },
      ...initialRows
    ]
    mountShell(reloadedRows)
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(5))
    expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 04')
  })

  it('超过一屏时按最近玩过稳定排序，且不随选中项变化', () => {
    const rows = makeRows(5, i => ({
      lastPlayedAt: i === 1 ? 1000 : i === 4 ? 3000 : null
    }))
    const sorted = sortShelfRows(rows, true, { 'test-pkg-02': 5000 })
    // 02 本地最新(5000) -> 05 后端(3000) -> 01, 03, 04 按原序
    expect(sorted.map(r => r.key.packageId)).toEqual([
      'test-pkg-02', 'test-pkg-05', 'test-pkg-01', 'test-pkg-03', 'test-pkg-04'
    ])
    // 未超过一屏时维持原顺序
    expect(sortShelfRows(rows, false, { 'test-pkg-02': 5000 }).map(r => r.key.packageId)).toEqual(
      rows.map(r => r.key.packageId)
    )
  })

  it('0 本与 1 本均有正常展示与按钮', async () => {
    const empty = mountShell([])
    await waitFor(() => expect(document.querySelector('.fy-shelf-empty')).toBeTruthy())
    expect(screen.getAllByRole('button', { name: '导入剧本' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByTestId('shelf-detail')).toBeNull()
    empty.view.unmount()

    mountShell(makeRows(1))
    await waitFor(() => expect(screen.getAllByTestId('shelf-slot')).toHaveLength(1))
    expect(screen.getByRole('button', { name: '开局' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '看原件' })).toBeTruthy()
  })
})
