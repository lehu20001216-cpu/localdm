import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell, bookToneIndex } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import { resolveShelfGridMove, sortShelfRows } from './shelf-layout'
import type { PcEnvelope, PcLibraryRow, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'
import productionShellSource from './ProductionShell.tsx?raw'

const tokensCssSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), './generated/tokens.css'), 'utf8')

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

function getShelfBooks() {
  return [...document.querySelectorAll<HTMLElement>('[data-testid^="shelf-book-"]')]
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PC 端剧本库 3D 书架', () => {
  it('空书架保留四个呼吸书影，导入按钮打开向导', async () => {
    const { sent } = mountShell([])
    await waitFor(() => expect(screen.getByTestId('shelf-empty')).toBeTruthy())
    const emptyShelf = screen.getByTestId('shelf-empty')
    expect(emptyShelf.querySelectorAll('.slot')).toHaveLength(4)

    fireEvent.click(screen.getByTestId('shelf-empty-cta'))
    await waitFor(() => expect(sent.some(message => message.command === 'wizard.open')).toBe(true))
  })

  it('空库导入后的真实首本剧本带入场灌光和底部进度线', async () => {
    window.sessionStorage.setItem('paletale-pc-library-count', '0')
    mountShell(makeRows(1))
    await waitFor(() => expect(document.querySelector('.p1-stage .slot.filling .book-body')).not.toBeNull())
    expect(document.querySelector('.p1-stage .slot.filling .bt')?.textContent).toBe('测试剧本 01')
    await waitFor(() => {
      const progress = document.querySelector<HTMLElement>('.p1-stage .slot.filled.prog .bprog i')
      expect(progress?.style.getPropertyValue('--pw')).toBe('72%')
    }, { timeout: 2500 })
    await new Promise<void>(resolve => window.setTimeout(resolve, 3000))
    expect(screen.getByTestId('shelf-empty')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /测试剧本 01.*打开剧本详情/ }))
    await waitFor(() => expect(screen.getByTestId('shelf-detail').getAttribute('aria-hidden')).toBe('false'))
  }, 10000)

  it('桌面原件预览固定从右侧展开为玻璃侧板，左侧书架保留在场', async () => {
    mountShell(makeRows(4))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer.getAttribute('aria-hidden')).toBe('false'))
    expect(drawer.querySelector('[role="tablist"][aria-label="剧本详情分区"]')).not.toBeNull()
    expect(getShelfBooks()).toHaveLength(4)
  })

  it('未完成剧本标记准备状态，继续准备会打开向导', async () => {
    const rows = makeRows(4)
    const { sent } = mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))

    const unfinishedBook = screen.getByRole('button', { name: /测试剧本 03/ })
    expect(unfinishedBook.getAttribute('aria-label')).toContain('准备未完成')
    expect(screen.queryByText('准备未完成')).toBeNull()

    fireEvent.click(unfinishedBook)
    const continueButton = await screen.findByRole('button', { name: '继续准备' })
    expect(continueButton.hasAttribute('disabled')).toBe(false)
    fireEvent.click(continueButton)
    await waitFor(() => expect(sent.some(message => message.command === 'wizard.open')).toBe(true))
  })

  it('连续点选不同的书，其余书顺序不变；准备状态只标记在未完成书上', async () => {
    const rows = makeRows(6)
    mountShell(rows)

    await waitFor(() => expect(getShelfBooks()).toHaveLength(6))
    const titlesBefore = getShelfBooks().map(el => el.getAttribute('data-package-id'))
    expect(titlesBefore).toEqual(rows.map(r => r.key.packageId))

    // 仅第 3 本（canStart=false）标记为准备未完成。
    expect(getShelfBooks().filter(book => book.getAttribute('aria-label')?.includes('准备未完成'))).toHaveLength(1)
    expect(screen.queryByText('准备未完成')).toBeNull()
    expect(document.querySelectorAll('.book[aria-label*="准备未完成"]')).toHaveLength(1)
    expect(screen.queryByText(/点击下方「看原件」/)).toBeNull()

    // 连续点击第 4 本、第 2 本、第 6 本
    fireEvent.click(screen.getByRole('button', { name: /测试剧本 04/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 04'))

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 02/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 02'))

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 06/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 06'))
  })

  it('5 本和 10 本使用书架网格布局，不存在横向走马灯', async () => {
    const r5 = mountShell(makeRows(5))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(5))
    const shelf5 = screen.getByRole('region', { name: '剧本架' })
    expect(shelf5.className).toBe('shelf')
    expect(document.querySelector('.is-scroll')).toBeNull()
    r5.view.unmount()

    window.localStorage.clear()
    window.sessionStorage.setItem('paletale-pc-library-count', '10')
    mountShell(makeRows(10))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(10))
    const shelf10 = screen.getByRole('region', { name: '剧本架' })
    expect(shelf10.className).toBe('shelf')
    expect(document.querySelector('.is-scroll')).toBeNull()
  })

  it('整个书架只占 1 个 Tab 焦点（roving tabindex）且方向键上下左右移动焦点', async () => {
    const rows = makeRows(6)
    mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(6))

    const books = getShelfBooks()
    // 模拟 3 列 × 2 行的网格几何尺寸
    books.forEach((book, idx) => {
      const col = idx % 3
      const row = Math.floor(idx / 3)
      vi.spyOn(book, 'getBoundingClientRect').mockReturnValue({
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

    const bookButtons = rows.map(r => screen.getByRole('button', { name: new RegExp(r.title) }))
    expect(bookButtons.filter(b => b.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(bookButtons[0].getAttribute('tabindex')).toBe('0')

    bookButtons[0].focus()
    fireEvent.keyDown(bookButtons[0], { key: 'ArrowRight' })
    expect(bookButtons[1].getAttribute('aria-pressed')).toBe('true')
    expect(bookButtons[1].getAttribute('tabindex')).toBe('0')
    expect(bookButtons[0].getAttribute('tabindex')).toBe('-1')

    fireEvent.keyDown(bookButtons[1], { key: 'ArrowDown' })
    expect(bookButtons[4].getAttribute('aria-pressed')).toBe('true')
    expect(bookButtons[4].getAttribute('tabindex')).toBe('0')

    fireEvent.keyDown(bookButtons[4], { key: 'ArrowLeft' })
    expect(bookButtons[3].getAttribute('aria-pressed')).toBe('true')

    fireEvent.keyDown(bookButtons[3], { key: 'ArrowUp' })
    expect(bookButtons[0].getAttribute('aria-pressed')).toBe('true')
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
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))

    fireEvent.click(screen.getByRole('button', { name: /测试剧本 04/ }))
    await waitFor(() => expect(screen.getByTestId('shelf-detail').textContent).toContain('测试剧本 04'))
    first.view.unmount()

    // 模拟重开软件且导入了一本新剧本（排到最前面）
    const reloadedRows = [
      { key: { packageId: 'test-pkg-00', packageVersion: '1.0', identity: 'id-00' }, title: '新导入剧本', playerCount: 5, canStart: true },
      ...initialRows
    ]
    window.sessionStorage.setItem('paletale-pc-library-count', String(reloadedRows.length))
    mountShell(reloadedRows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(5))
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
    await waitFor(() => expect(screen.getByTestId('shelf-empty')).toBeTruthy())
    expect(screen.getAllByRole('button', { name: '导入剧本' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByTestId('shelf-detail')).toBeNull()
    empty.view.unmount()

    window.sessionStorage.setItem('paletale-pc-library-count', '1')
    mountShell(makeRows(1))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))
    expect(screen.getByRole('button', { name: '开局' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '看原件' })).toBeTruthy()
  })

  it('书封配色由主题令牌与属性驱动，TS 不再硬编码渐变或色值', () => {
    expect(productionShellSource).not.toMatch(/posterPalettes|#1b0a0e|rgb\(18\s+6\s+10/i)

    // 架位顺序循环覆盖设计稿 sA 的 4 本书（红/紫/褐/绿），端色来自生成变量
    const tonesSeen = new Set<number>()
    for (let i = 0; i < 12; i++) tonesSeen.add(bookToneIndex(i))
    expect([...tonesSeen].sort()).toEqual([0, 1, 2, 3])
    expect(bookToneIndex(0)).toBe(0)
    expect(bookToneIndex(-4)).toBe(0)
  })

  it('自定义 coverUrl / accentColor / 兜底色调正确映射属性与 CSS 变量，且双主题令牌对比度 >= 4.5:1', async () => {
    const customRows: PcLibraryRow[] = [
      { key: { packageId: 'p-tone', packageVersion: '1.0', identity: 'i1' }, title: '测试剧本 01', playerCount: 4, canStart: true },
      { key: { packageId: 'p-accent', packageVersion: '1.0', identity: 'i2' }, title: '测试剧本 02', playerCount: 5, canStart: true, accentColor: '#8E2B33' },
      { key: { packageId: 'p-cover', packageVersion: '1.0', identity: 'i3' }, title: '测试剧本 03', playerCount: 6, canStart: false, coverUrl: 'data:image/svg+xml,<svg/>' }
    ]
    mountShell(customRows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(3))

    const bookTone = screen.getByRole('button', { name: /测试剧本 01/ })
    expect(bookTone.getAttribute('data-cover')).toBe('tone')
    expect(bookTone.getAttribute('data-book-tone')).toBe(String(bookToneIndex(0)))

    const bookAccent = screen.getByRole('button', { name: /测试剧本 02/ })
    expect(bookAccent.getAttribute('data-cover')).toBe('accent')
    expect(bookAccent.getAttribute('data-book-tone')).toBeNull()
    expect(bookAccent.style.getPropertyValue('--book-accent')).toBe('#8E2B33')

    const bookCover = screen.getByRole('button', { name: /测试剧本 03/ })
    expect(bookCover.getAttribute('data-cover')).toBe('image')
    expect(bookCover.getAttribute('data-book-tone')).toBeNull()
    expect(bookCover.style.getPropertyValue('--book-cover-image')).toContain('data:image/svg+xml')

    // 校验 tokens.css 中深浅两套 6 种色调令牌与文字色对比度
    const parseBlock = (selectorRe: RegExp) => {
      const m = tokensCssSource.match(selectorRe)
      expect(m).toBeTruthy()
      const vars: Record<string, string> = {}
      for (const line of m![1].split(/\r?\n/)) {
        const kv = line.match(/^\s*(--[\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/)
        if (kv) vars[kv[1]] = kv[2]
      }
      return vars
    }
    const hexToLum = (hex: string) => {
      const n = parseInt(hex.slice(1), 16)
      const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      })
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
    }
    const ratio = (a: string, b: string) => {
      const l1 = hexToLum(a), l2 = hexToLum(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const darkVars = parseBlock(/:root\[data-theme=dark\]\s*\{([\s\S]*?)\}/)
    const lightVars = parseBlock(/:root\[data-theme=light\]\s*\{([\s\S]*?)\}/)
    for (const vars of [darkVars, lightVars]) {
      for (let i = 0; i < 6; i++) {
        const bg = vars[`--book-tone-${i}-lo`]
        expect(bg).toBeTruthy()
        expect(ratio(vars['--ink'], bg), `tone-${i} ink`).toBeGreaterThanOrEqual(4.5)
        expect(ratio(vars['--ink2'], bg), `tone-${i} ink2`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('UI-17：空简介点击改写时保持空草稿并使用 placeholder，不注入示例文案', async () => {
    mountShell(makeRows(1))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer.getAttribute('aria-hidden')).toBe('false'))

    fireEvent.click(await screen.findByRole('button', { name: '改写' }))
    const textarea = screen.getByTestId('preview-intro-text-synopsis') as HTMLTextAreaElement
    expect(textarea.tagName).toBe('TEXTAREA')
    expect(textarea.value).toBe('')
    expect(textarea.placeholder).toBeTruthy()
    expect(textarea.value).not.toContain('合成公开简介')
  })
})
