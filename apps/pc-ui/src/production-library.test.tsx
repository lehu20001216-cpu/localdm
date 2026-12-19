import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell, bookToneIndex } from './ProductionShell'
import { clearSourceThumbnailCache } from './useSourceThumbnails'
import { WebView2Adapter } from './webview2-adapter'
import { resolveShelfGridMove, sortShelfRows } from './shelf-layout'
import type { PcConfirmIntroInput, PcEnvelope, PcLibraryIntroReview, PcLibraryRow, PcTransport } from './webview2-adapter'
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
  clearSourceThumbnailCache()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PC 端剧本库 3D 书架', () => {
  it('全部铺开当前书架，搜索不触碰其他数据，选回待准备剧本不会误开局', async () => {
    const rows = makeRows(24, i => i === 2 ? { title: '混合标题 Test 03' + '很长'.repeat(120) } : {})
    const { sent } = mountShell(rows)
    const trigger = await screen.findByRole('button', { name: '全部剧本' })
    fireEvent.click(trigger)
    const all = within(await screen.findByRole('dialog', { name: '全部剧本' }))
    const search = all.getByRole('searchbox', { name: '找剧本' })
    expect(all.getAllByRole('listitem')).toHaveLength(24)
    const before = sent.filter(message => message.command === 'library.select').length
    fireEvent.change(search, { target: { value: '不存在的剧本' } })
    expect(all.getByRole('status')).toHaveTextContent('没找到')
    expect(sent.filter(message => message.command === 'library.select')).toHaveLength(before)
    fireEvent.change(search, { target: { value: '  ｔＥｓｔ 03  ' } })
    expect(all.getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(all.getByRole('button', { name: /混合标题.*准备未完成/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(sent.filter(message => message.command === 'library.select').at(-1)?.payload).toEqual(rows[2].key)
    expect(sent.some(message => ['library.open', 'wizard.open'].includes(message.command))).toBe(false)
    expect(await screen.findByRole('button', { name: '继续准备' })).toBeVisible()
    fireEvent.click(trigger)
    expect(within(await screen.findByRole('dialog')).getAllByRole('listitem')).toHaveLength(24)
  })

  it('全部中只有一项时按关闭不改变选择，保留原件入口', async () => {
    const { sent } = mountShell(makeRows(1))
    fireEvent.click(await screen.findByRole('button', { name: '全部剧本' }))
    expect(within(await screen.findByRole('dialog')).getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '收起全部剧本' }))
    expect(await screen.findByRole('button', { name: '看详情' })).toBeVisible()
    expect(sent.some(message => message.command === 'library.open')).toBe(false)
  })

  it('空书架保留一个加号空槽，导入按钮打开向导', async () => {
    const { sent } = mountShell([])
    await waitFor(() => expect(screen.getByTestId('shelf-empty')).toBeTruthy())
    const emptyShelf = screen.getByTestId('shelf-empty')
    expect(emptyShelf.querySelectorAll('.slot')).toHaveLength(1)
    expect(emptyShelf.querySelector('.slot svg')).not.toBeNull()

    fireEvent.click(screen.getByTestId('shelf-empty-cta'))
    await waitFor(() => expect(sent.some(message => message.command === 'wizard.open')).toBe(true))
  })

  it('空库导入后的真实首本剧本带入场灌光和底部进度线', async () => {
    window.sessionStorage.setItem('paletale-pc-library-count', '0')
    mountShell(makeRows(1))
    await waitFor(() => expect(document.querySelector('[data-testid="shelf-empty"] .slot.filling .book-body')).not.toBeNull())
    expect(document.querySelector('[data-testid="shelf-empty"] .slot.filling .bt')?.textContent).toBe('测试剧本 01')
    await waitFor(() => {
      const progress = document.querySelector<HTMLElement>('[data-testid="shelf-empty"] .slot.filled.prog .bprog i')
      expect(progress?.style.getPropertyValue('--pw')).toBe('72%')
    }, { timeout: 2500 })
    await new Promise<void>(resolve => window.setTimeout(resolve, 3000))
    expect(screen.getByTestId('shelf-empty')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /测试剧本 01.*打开剧本详情/ }))
    await waitFor(() => expect(screen.getByTestId('shelf-detail')).toBeVisible())
  }, 10000)

  it('查看详情保留书架和三个可切换的分区', async () => {
    mountShell(makeRows(4))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer).toBeVisible())
    const tabs = within(drawer).getByRole('tablist', { name: '剧本详情分区' })
    for (const name of ['角色', '流程', '概览']) {
      const current = within(tabs).getByRole('tab', { name })
      fireEvent.click(current)
      expect(within(tabs).getByRole('tab', { selected: true })).toBe(current)
      expect(within(drawer).getByRole('tabpanel', { name })).not.toHaveAttribute('inert')
    }
    expect(getShelfBooks()).toHaveLength(4)
  })

  it('未完成剧本标记准备状态，继续准备会按包键发送 library.resume', async () => {
    const rows = makeRows(4)
    const { sent } = mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))

    const unfinishedBook = screen.getByRole('option', { name: /测试剧本 03/ })
    expect(unfinishedBook.getAttribute('aria-label')).toContain('准备未完成')
    expect(screen.queryByText('准备未完成')).toBeNull()

    fireEvent.click(unfinishedBook)
    const continueButton = await screen.findByRole('button', { name: '继续准备' })
    expect(continueButton.hasAttribute('disabled')).toBe(false)
    fireEvent.click(continueButton)
    await waitFor(() => {
      const resumeMsg = sent.find(message => message.command === 'library.resume')
      expect(resumeMsg).toBeTruthy()
      expect(resumeMsg?.payload).toEqual(rows[2].key)
    })
    expect(sent.some(message => message.command === 'wizard.open')).toBe(false)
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
    fireEvent.click(screen.getByRole('option', { name: /测试剧本 04/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 04/ })).toHaveAttribute('aria-selected', 'true'))

    fireEvent.click(screen.getByRole('option', { name: /测试剧本 02/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 02/ })).toHaveAttribute('aria-selected', 'true'))

    fireEvent.click(screen.getByRole('option', { name: /测试剧本 06/ }))
    expect(getShelfBooks().map(el => el.getAttribute('data-package-id'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 06/ })).toHaveAttribute('aria-selected', 'true'))
  })

  it.each([5, 10, 24])('%i 本均可通过单个书架入口访问，最后一本可选中且通过回车或看详情打开（双击不误触）', async count => {
    const rows = makeRows(count)
    mountShell(rows)
    const shelf = await screen.findByRole('listbox', { name: '剧本架' })
    await waitFor(() => expect(within(shelf).getAllByRole('option')).toHaveLength(count))
    expect(within(shelf).getAllByRole('option').filter(item => item.tabIndex === 0)).toHaveLength(1)
    const last = within(shelf).getAllByRole('option').at(-1)!
    fireEvent.click(last)
    fireEvent.doubleClick(last)
    expect(last).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('shelf-detail')).toBeNull()
    fireEvent.keyDown(last, { key: 'Enter' })
    const detail = await screen.findByTestId('shelf-detail')
    expect(within(detail).getByRole('heading', { name: rows[count - 1].title })).toBeInTheDocument()
    expect(screen.queryByTestId('shelf-empty')).toBeNull()
    // 再次点击顶部导航「剧本库」直接收起详情回到书架
    fireEvent.click(within(screen.getByTestId('topbar-nav')).getByRole('button', { name: '剧本库' }))
    await waitFor(() => expect(screen.queryByTestId('shelf-detail')).toBeNull())
  })

  it('5 本剧本与长混排书名在抽屉关闭与打开详情间切换正常，且长书名自动缩字号', async () => {
    const rows = makeRows(5, index => ({
      title: index === 2 ? 'K16-血色唐人街' : index === 4 ? 'K16-血色唐人街外传终章' : `测试剧本 ${index + 1}`,
      canStart: true,
    }))
    mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(5))

    const stage = screen.getByTestId('production-library')
    expect(stage).not.toHaveClass('open')

    const shelfActs = stage.querySelector('.go')
    expect(shelfActs).not.toBeNull()
    expect(screen.getByTestId('shelf-scene-details').getAttribute('aria-hidden')).not.toBe('true')

    const mixedBook = screen.getByRole('option', { name: /K16-血色唐人街，/ })
    const longBook = screen.getByRole('option', { name: /K16-血色唐人街外传终章/ })
    expect(parseFloat(longBook.querySelector<HTMLElement>('.nc b')!.style.fontSize)).toBeLessThan(
      parseFloat(mixedBook.querySelector<HTMLElement>('.nc b')!.style.fontSize)
    )

    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    await waitFor(() => expect(stage).toHaveClass('open'))

    fireEvent.click(screen.getByRole('button', { name: '收起详情' }))
    await waitFor(() => expect(stage).not.toHaveClass('open'))
  })

  it('整个书架只占 1 个 Tab 焦点（roving tabindex）且方向键上下左右移动焦点', async () => {
    const rows = makeRows(8)
    mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(8))

    const bookOptions = rows.map(r => screen.getByRole('option', { name: new RegExp(r.title) }))
    expect(bookOptions.filter(b => b.getAttribute('tabindex') === '0')).toHaveLength(1)
    expect(bookOptions[0].getAttribute('tabindex')).toBe('0')

    bookOptions[0].focus()
    fireEvent.keyDown(bookOptions[0], { key: 'ArrowRight' })
    expect(bookOptions[1].getAttribute('aria-selected')).toBe('true')
    expect(bookOptions[1].getAttribute('tabindex')).toBe('0')
    expect(bookOptions[0].getAttribute('tabindex')).toBe('-1')

    fireEvent.keyDown(bookOptions[1], { key: 'ArrowDown' })
    expect(bookOptions[5].getAttribute('aria-selected')).toBe('true')
    expect(bookOptions[5].getAttribute('tabindex')).toBe('0')

    fireEvent.keyDown(bookOptions[5], { key: 'ArrowLeft' })
    expect(bookOptions[4].getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(bookOptions[4], { key: 'ArrowUp' })
    expect(bookOptions[0].getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(bookOptions[0], { key: 'End' })
    expect(bookOptions[7].getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(bookOptions[7], { key: 'Home' })
    expect(bookOptions[0].getAttribute('aria-selected')).toBe('true')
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

    fireEvent.click(screen.getByRole('option', { name: /测试剧本 04/ }))
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 04/ })).toHaveAttribute('aria-selected', 'true'))
    first.view.unmount()

    // 模拟重开软件且导入了一本新剧本（排到最前面）
    const reloadedRows = [
      { key: { packageId: 'test-pkg-00', packageVersion: '1.0', identity: 'id-00' }, title: '新导入剧本', playerCount: 5, canStart: true },
      ...initialRows
    ]
    window.sessionStorage.setItem('paletale-pc-library-count', String(reloadedRows.length))
    mountShell(reloadedRows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(5))
    expect(screen.getByRole('option', { name: /测试剧本 04/ })).toHaveAttribute('aria-selected', 'true')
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
    expect(screen.getByRole('button', { name: '看详情' })).toBeTruthy()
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

  // 用户 12-19 决定书架一律用书名占位、不显示封面图；恢复封面时去掉 .skip

  it.skip('公开缩略图只用内联栅格；非法地址和强调色回退且全部视图不加载原件', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    const jpeg = 'data:image/jpeg;base64,/9j/2Q=='
    const sources = [jpeg, png, 'data:image/svg+xml,<svg/>', '/private/page', 'https://invalid.example/asset', 'file:///local.png']
    const rows = makeRows(sources.length, i => ({ coverUrl: sources[i], accentColor: 'url(/private/page)' }))
    mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(rows.length))
    for (const book of getShelfBooks().slice(2)) {
      expect(book.getAttribute('style')).not.toMatch(/url\(|svg|file:|private|invalid\.example/i)
      expect(book).toHaveAttribute('data-cover', 'tone')
    }
    fireEvent.click(await screen.findByRole('button', { name: '全部剧本' }))
    const dialog = await screen.findByRole('dialog', { name: '全部剧本' })
    expect([...dialog.querySelectorAll('img')].map(img => img.getAttribute('src'))).toEqual([jpeg, png])
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(sources.length)
  })

  // 用户 12-19 决定书架一律用书名占位、不显示封面图；恢复封面时去掉 .skip

  it.skip('自定义 coverUrl / accentColor / 兜底色调正确映射属性与 CSS 变量，且双主题令牌对比度 >= 4.5:1', async () => {
    const customRows: PcLibraryRow[] = [
      { key: { packageId: 'p-tone', packageVersion: '1.0', identity: 'i1' }, title: '测试剧本 01', playerCount: 4, canStart: true },
      { key: { packageId: 'p-accent', packageVersion: '1.0', identity: 'i2' }, title: '测试剧本 02', playerCount: 5, canStart: true, accentColor: '#8E2B33' },
      { key: { packageId: 'p-cover', packageVersion: '1.0', identity: 'i3' }, title: '测试剧本 03', playerCount: 6, canStart: false, coverUrl: 'data:image/jpeg;base64,/9j/2Q==' }
    ]
    mountShell(customRows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(3))

    const bookTone = screen.getByRole('option', { name: /测试剧本 01/ })
    expect(bookTone.getAttribute('data-cover')).toBe('tone')
    expect(bookTone.getAttribute('data-book-tone')).toBe(String(bookToneIndex(0)))

    const bookAccent = screen.getByRole('option', { name: /测试剧本 02/ })
    expect(bookAccent.getAttribute('data-cover')).toBe('accent')
    expect(bookAccent.getAttribute('data-book-tone')).toBeNull()
    expect(bookAccent.style.getPropertyValue('--book-accent')).toBe('#8E2B33')

    const bookCover = screen.getByRole('option', { name: /测试剧本 03/ })
    expect(bookCover.getAttribute('data-cover')).toBe('image')
    expect(bookCover.getAttribute('data-book-tone')).toBeNull()
    expect(bookCover.style.getPropertyValue('--book-cover-image')).toContain('data:image/jpeg;base64,')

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

  it('IntroCard 保存失败后解除禁用并展示错误提示，且切换剧本或角色不串改草稿', async () => {
    const rows = makeRows(2)
    const reviews: Record<string, PcLibraryIntroReview> = {
      'test-pkg-01': {
        key: rows[0].key,
        synopsisText: '甲书原始简介',
        synopsisStatus: 'pending',
        synopsisSources: [{ fileId: 'f1', fileName: '手册.pdf', pageNumber: 2 }],
        roles: [
          { roleId: 'r1', displayName: '林医生', description: '甲书林医生简介', status: 'pending', imageUrl: null, sources: [] },
          { roleId: 'r2', displayName: '陈管家', description: '甲书陈管家简介', status: 'pending', imageUrl: null, sources: [] },
        ],
      },
      'test-pkg-02': {
        key: rows[1].key,
        synopsisText: '乙书原始简介',
        synopsisStatus: 'confirmed',
        synopsisSources: [],
        roles: [
          { roleId: 'r3', displayName: '苏小姐', description: '乙书苏小姐简介', status: 'confirmed', imageUrl: null, sources: [] },
        ],
      },
    }
    let rejectNextSave = true
    let receive: (data: unknown) => void = () => {}
    const transport: PcTransport = {
      send: msg => {
        queueMicrotask(() => {
          if (msg.command === 'state.get') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot(null) })
          } else if (msg.command === 'library.list') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: rows })
          } else if (msg.command === 'library.preview') {
            const pkg = msg.payload as PcLibraryRow['key']
            const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
            const rev = reviews[found.key.packageId]
            receive({
              version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
              data: {
                key: found.key, title: found.title, playerCount: found.playerCount, canStart: found.canStart,
                materialCount: 12, synopsis: rev.synopsisText,
                roles: rev.roles.map(r => ({ name: r.displayName, description: r.description })),
                phases: [{ title: '开场' }],
              },
            })
          } else if (msg.command === 'library.intro-review') {
            const pkg = msg.payload as PcLibraryRow['key']
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: reviews[pkg.packageId] })
          } else if (msg.command === 'library.confirm-intro') {
            if (rejectNextSave) {
              rejectNextSave = false
              receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: false, error: 'busy' })
              return
            }
            const input = msg.payload as PcConfirmIntroInput
            const current = reviews[input.package.packageId]
            const updated: PcLibraryIntroReview = input.kind === 'synopsis'
              ? { ...current, synopsisText: input.text, synopsisStatus: 'confirmed' }
              : {
                ...current,
                roles: current.roles.map(r => r.roleId === input.roleId ? { ...r, description: input.text, status: 'confirmed' } : r),
              }
            reviews[input.package.packageId] = updated
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: updated })
          } else {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
          }
        })
      },
      subscribe: listener => { receive = listener; return () => { receive = () => {} } },
    }
    const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => expect(getShelfBooks()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const synopsisCard = await screen.findByTestId('preview-intro-synopsis')
    await waitFor(() => expect(within(synopsisCard).getByTestId('preview-intro-text-synopsis')).toHaveTextContent('甲书原始简介'))

    // 1. 空白提交被前端拦截且不卡死
    fireEvent.click(within(synopsisCard).getByRole('button', { name: '改写' }))
    const input = within(synopsisCard).getByTestId('preview-intro-text-synopsis') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(within(synopsisCard).getByTestId('preview-intro-confirm-synopsis'))
    expect(await within(synopsisCard).findByTestId('preview-intro-error-synopsis')).toBeVisible()
    expect(within(synopsisCard).getByTestId('preview-intro-confirm-synopsis')).not.toBeDisabled()

    // 2. 宿主拒绝后恢复可再次保存，并且二次提交成功
    fireEvent.change(input, { target: { value: '甲书新公开简介' } })
    fireEvent.click(within(synopsisCard).getByTestId('preview-intro-confirm-synopsis'))
    expect(await within(synopsisCard).findByTestId('preview-intro-error-synopsis')).toHaveTextContent('保存失败')
    await waitFor(() => expect(within(synopsisCard).getByTestId('preview-intro-confirm-synopsis')).not.toBeDisabled())

    fireEvent.click(within(synopsisCard).getByTestId('preview-intro-confirm-synopsis'))
    await waitFor(() => expect(within(synopsisCard).getByTestId('preview-intro-status-synopsis')).toHaveTextContent('已公开'))

    // 3. 切到角色标签并修改 r1 草稿后切书，再回到甲书切角色，草稿均干净重置
    fireEvent.click(screen.getByRole('tab', { name: '角色' }))
    fireEvent.click(await screen.findByRole('button', { name: /林医生/ }))
    const roleCard = await screen.findByTestId('preview-intro-role')
    fireEvent.click(within(roleCard).getByRole('button', { name: '改写' }))
    fireEvent.change(within(roleCard).getByTestId('preview-intro-text-role'), { target: { value: '未保存角色草稿' } })

    // 切换到乙书（先关闭详情对话框）
    fireEvent.click(screen.getByRole('button', { name: '收起详情' }))
    fireEvent.click(screen.getByRole('option', { name: /测试剧本 02/ }))
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const book2Synopsis = await screen.findByTestId('preview-intro-synopsis')
    await waitFor(() => expect(within(book2Synopsis).getByTestId('preview-intro-text-synopsis')).toHaveTextContent('乙书原始简介'))
    expect(within(book2Synopsis).queryByRole('textbox')).toBeNull()

    // 切回甲书并进入陈管家，确认没有串入林医生的草稿
    fireEvent.click(screen.getByRole('button', { name: '收起详情' }))
    fireEvent.click(screen.getByRole('option', { name: /测试剧本 01/ }))
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    fireEvent.click(screen.getByRole('tab', { name: '角色' }))
    fireEvent.click(await screen.findByRole('button', { name: /陈管家/ }))
    expect(within(await screen.findByTestId('preview-intro-role')).getByTestId('preview-intro-text-role')).toHaveTextContent('甲书陈管家简介')
  })

  it('抽屉、非激活页签、隐藏角色网格与灯箱带 inert 防穿透，且 Esc 按灯箱 → 角色详情 → 抽屉优先级逐级收起并归还焦点', async () => {
    const rows = makeRows(2)
    const review: PcLibraryIntroReview = {
      key: rows[0].key,
      synopsisText: '简介文本',
      synopsisStatus: 'confirmed',
      synopsisSources: [{ fileId: 'f1', fileName: '手册.pdf', pageNumber: 1 }],
      roles: [{ roleId: 'r1', displayName: '林医生', description: '医生介绍', status: 'confirmed', imageUrl: null, sources: [] }],
    }
    let receive: (data: unknown) => void = () => {}
    const transport: PcTransport = {
      send: msg => {
        queueMicrotask(() => {
          if (msg.command === 'state.get') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot(null) })
          } else if (msg.command === 'library.list') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: rows })
          } else if (msg.command === 'library.preview') {
            const pkg = msg.payload as PcLibraryRow['key']
            const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
            receive({
              version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
              data: { key: found.key, title: found.title, playerCount: found.playerCount, canStart: true, materialCount: 2, synopsis: '简介文本', roles: [{ name: '林医生', description: '医生介绍' }], phases: [{ title: '开场' }] },
            })
          } else if (msg.command === 'library.intro-review') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: review })
          } else if (msg.command === 'library.preview-source') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { url: 'https://thumbs.paletale.local/0123abcd-p1-s760.jpg' } })
          } else {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
          }
        })
      },
      subscribe: listener => { receive = listener; return () => { receive = () => {} } },
    }
    const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => expect(getShelfBooks()).toHaveLength(2))
    expect(screen.queryByTestId('shelf-detail')).toBeNull()

    const openBtn = screen.getByTestId('shelf-detail-source')
    openBtn.focus()
    fireEvent.click(openBtn)
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer).toBeVisible())
    expect(drawer.querySelector('[data-pane="ov"]')).not.toHaveAttribute('inert')
    expect(drawer.querySelector('[data-pane="roles"]')).toHaveAttribute('inert')
    expect(drawer.querySelector('[data-pane="flow"]')).toHaveAttribute('inert')

    // 切到原件页并打开灯箱：第 1 次 Esc 只关灯箱并把焦点还给缩略图
    fireEvent.click(screen.getByRole('button', { name: '查看原件源页' }))
    const thumb = await screen.findByRole('button', { name: /公开资料 · 第 1 页/ })
    fireEvent.click(thumb)
    const dialog = await screen.findByRole('dialog', { name: /第 1 页/ })
    expect(dialog).toBeVisible()
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '关闭原件页' }))

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /第 1 页/ })).toBeNull())
    expect(drawer).toBeVisible()
    expect(document.activeElement).toBe(thumb)

    // 切到角色详情：第 2 次 Esc 只关角色详情并把焦点还给角色卡片
    fireEvent.click(screen.getByRole('button', { name: '原件，返回剧本详情' }))
    fireEvent.click(screen.getByRole('tab', { name: '角色' }))
    const roleCard = await screen.findByRole('button', { name: /林医生/ })
    fireEvent.click(roleCard)
    await waitFor(() => expect(drawer.querySelector('.rgrid')).toHaveAttribute('inert'))
    expect(drawer.querySelector('.rdetail')).not.toHaveAttribute('inert')

    fireEvent.keyDown(drawer, { key: 'Escape' })
    await waitFor(() => expect(drawer.querySelector('.rgrid')).not.toHaveAttribute('inert'))
    expect(drawer.querySelector('.rdetail')).toHaveAttribute('inert')
    expect(drawer).toBeVisible()
    await waitFor(() => expect(document.activeElement).toBe(roleCard))

    // 第 3 次 Esc 收起抽屉并归还焦点到「看原件」触发按钮
    fireEvent.keyDown(drawer, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('shelf-detail')).toBeNull())
    expect(document.activeElement).toBe(openBtn)
  })

  it('非空剧本库新增或跨页返回时保持真实书架，不误进入「架上还空着」落架态', async () => {
    window.sessionStorage.setItem('paletale-pc-library-count', '1')
    mountShell(makeRows(2))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(2))
    expect(screen.queryByTestId('shelf-empty')).toBeNull()
    expect(screen.queryByTestId('shelf-empty-title')).toBeNull()
  })

  it('超长混排标题仍保留完整书名，详情能关闭并归还焦点', async () => {
    const title = '长标题混排Local 2026'.repeat(21)
    mountShell(makeRows(1, () => ({ title })))
    await screen.findByRole('option', { name: new RegExp(title) })
    const trigger = screen.getByRole('button', { name: '看详情' })
    fireEvent.click(trigger)
    const detail = await screen.findByRole('region', { name: new RegExp(title) })
    expect(within(detail).getByRole('heading', { name: title })).toHaveAttribute('title', title)
    fireEvent.keyDown(detail, { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('UI-17：空简介点击改写时保持空草稿并使用 placeholder，不注入示例文案', async () => {
    mountShell(makeRows(1))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer).toBeVisible())

    fireEvent.click(await screen.findByRole('button', { name: '改写' }))
    const textarea = screen.getByTestId('preview-intro-text-synopsis') as HTMLTextAreaElement
    expect(textarea.tagName).toBe('TEXTAREA')
    expect(textarea.value).toBe('')
    expect(textarea.placeholder).toBeTruthy()
    expect(textarea.value).not.toContain('合成公开简介')
  })

  it('P1 剧本详情页能看到并打开导入的原件（手册、角色本、线索卡）', async () => {
    const rows = makeRows(1)
    const review: PcLibraryIntroReview = {
      key: rows[0].key,
      synopsisText: '合成公开简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [{ fileId: 'f-manual', fileName: '手册.pdf', pageNumber: 1 }],
      roles: [
        {
          roleId: 'r1',
          displayName: '角色甲',
          description: '角色甲简介',
          status: 'confirmed',
          imageUrl: null,
          sources: [{ fileId: 'f-role', fileName: '角色甲.pdf', pageNumber: 1 }],
        },
      ],
      clueSources: [{ fileId: 'f-clue', fileName: '线索卡.pdf', pageNumber: 1 }],
    }
    const previewCommands: string[] = []
    let receive: (data: unknown) => void = () => {}
    const transport: PcTransport = {
      send: msg => {
        if (msg.command === 'library.preview-source') previewCommands.push(msg.command)
        queueMicrotask(() => {
          if (msg.command === 'state.get') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot(null) })
          } else if (msg.command === 'library.list') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: rows })
          } else if (msg.command === 'library.preview') {
            const pkg = msg.payload as PcLibraryRow['key']
            const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
            receive({
              version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
              data: { key: found.key, title: found.title, playerCount: found.playerCount, canStart: true, materialCount: 3, synopsis: '合成公开简介', roles: [{ name: '角色甲', description: '角色甲简介' }], phases: [{ title: '开场' }] },
            })
          } else if (msg.command === 'library.intro-review') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: review })
          } else if (msg.command === 'library.preview-source') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { url: 'https://thumbs.paletale.local/0123abcd-p1-s760.jpg' } })
          } else {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
          }
        })
      },
      subscribe: listener => { receive = listener; return () => { receive = () => {} } },
    }
    const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
    render(<ProductionShell adapter={adapter} />)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: '看详情' }))
    const drawer = await screen.findByTestId('shelf-detail')
    await waitFor(() => expect(drawer).toBeVisible())

    fireEvent.click(screen.getByRole('button', { name: '查看原件源页' }))
    expect(drawer.textContent).toContain('公开资料')
    expect(drawer.textContent).toContain('角色本')
    expect(drawer.textContent).toContain('线索卡')

    const thumbBtn = within(drawer).getByRole('button', { name: /角色本.*第 1 页/ })
    fireEvent.click(thumbBtn)
    const dialog = await screen.findByRole('dialog', { name: /第 1 页/ })
    expect(dialog).toBeVisible()
    expect(previewCommands).toContain('library.preview-source')
  })

  it('未完成剧本展示具体阻断摘要与概览阻断横幅，详情抽屉点「继续」发送 library.resume', async () => {
    const incompleteRow: PcLibraryRow = {
      key: { packageId: 'pkg-incomplete', packageVersion: '1', identity: 'hash-incomplete' },
      title: '雾港回响',
      playerCount: 6,
      canStart: false,
      readinessSummary: '待确认公开层（共 2 项待完成）',
    }
    const sent: PcEnvelope[] = []
    let receive: (data: unknown) => void = () => {}
    const transport: PcTransport = {
      send: msg => {
        sent.push(msg)
        queueMicrotask(() => {
          if (msg.command === 'state.get') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot(null) })
          } else if (msg.command === 'library.list') {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: [incompleteRow] })
          } else if (msg.command === 'library.preview') {
            receive({
              version: 1,
              requestId: msg.requestId,
              epoch: msg.epoch,
              revision: msg.revision,
              ok: true,
              data: {
                key: incompleteRow.key,
                title: incompleteRow.title,
                playerCount: incompleteRow.playerCount,
                canStart: false,
                materialCount: 2,
                synopsis: null,
                roles: [],
                phases: [],
                readinessBlockers: ['公开层审核尚未确认', '尚未声明剧本流程环节'],
              },
            })
          } else if (msg.command === 'library.intro-review') {
            receive({
              version: 1,
              requestId: msg.requestId,
              epoch: msg.epoch,
              revision: msg.revision,
              ok: true,
              data: { key: incompleteRow.key, synopsisText: null, synopsisStatus: 'missing', synopsisSources: [], roles: [] },
            })
          } else {
            receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
          }
        })
      },
      subscribe: listener => { receive = listener; return () => { receive = () => {} } },
    }
    const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => expect(screen.getByTestId('shelf-scene-details')).toHaveTextContent('六人，待确认公开层（共 2 项待完成）'))
    const detailTrigger = screen.getByTestId('shelf-detail-source')
    expect(detailTrigger).toHaveTextContent('看详情')
    fireEvent.click(detailTrigger)

    const drawer = await screen.findByTestId('shelf-detail')
    expect(within(drawer).getByTestId('shelf-detail-meta')).toHaveTextContent('六人 待确认公开层（共 2 项待完成）')
    const banner = await within(drawer).findByTestId('readiness-blockers')
    expect(banner).toHaveTextContent('公开层审核尚未确认')
    expect(banner).toHaveTextContent('尚未声明剧本流程环节')
    expect(within(drawer).getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true')
    expect(drawer.querySelector('#preview-seg-source')).toHaveTextContent('原件')

    const drawerContinue = within(drawer).getByRole('button', { name: '继续' })
    fireEvent.click(drawerContinue)
    await waitFor(() => {
      const resumeMsg = sent.find(m => m.command === 'library.resume')
      expect(resumeMsg).toBeTruthy()
      expect(resumeMsg?.payload).toEqual(incompleteRow.key)
    })
    expect(sent.some(m => m.command === 'wizard.open')).toBe(false)
  })
})
