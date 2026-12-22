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
        } else if (msg.command === 'library.intro-review') {
          const pkg = msg.payload as PcLibraryRow['key']
          const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
          receive({
            version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
            data: { key: found.key, synopsisText: null, synopsisStatus: 'missing', synopsisSources: [], roles: [] }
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
  return [...document.querySelectorAll<HTMLElement>('.rack [role="option"]')]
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
    const trigger = await screen.findByRole('button', { name: '全部' })
    fireEvent.click(trigger)
    const all = within(await screen.findByRole('region', { name: '全部剧本' }))
    const search = all.getByRole('searchbox', { name: '找剧本' })
    expect(all.getAllByRole('listitem')).toHaveLength(24)
    const before = sent.filter(message => message.command === 'library.select').length
    fireEvent.change(search, { target: { value: '不存在的剧本' } })
    expect(all.getByRole('status')).toHaveTextContent('没有找到')
    expect(sent.filter(message => message.command === 'library.select')).toHaveLength(before)
    fireEvent.change(search, { target: { value: '  ｔＥｓｔ 03  ' } })
    expect(all.getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(all.getByRole('button', { name: /混合标题.*准备未完成/ }))
    await waitFor(() => expect(screen.queryByRole('region', { name: '全部剧本' })).not.toBeInTheDocument())
    expect(sent.filter(message => message.command === 'library.select').at(-1)?.payload).toEqual(rows[2].key)
    expect(sent.some(message => ['library.open', 'wizard.open'].includes(message.command))).toBe(false)
    expect(await screen.findByRole('button', { name: '继续准备' })).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: '全部' }))
    expect(within(await screen.findByRole('region', { name: '全部剧本' })).getAllByRole('listitem')).toHaveLength(24)
  })

  it('全部中只有一项时按关闭不改变选择，保留原件入口', async () => {
    const { sent } = mountShell(makeRows(1))
    fireEvent.click(await screen.findByRole('button', { name: '全部' }))
    expect(within(await screen.findByRole('region', { name: '全部剧本' })).getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(await screen.findByRole('button', { name: '看原件' })).toBeVisible()
    expect(sent.some(message => message.command === 'library.open')).toBe(false)
  })

  it('空书架展示空态文案，选文件夹按钮打开向导', async () => {
    const { sent } = mountShell([])
    await waitFor(() => expect(screen.getByRole('heading', { name: '先放一本剧本进来' })).toBeTruthy())
    const importBtn = screen.getByRole('button', { name: '选文件夹' })
    fireEvent.click(importBtn)
    await waitFor(() => expect(sent.some(message => message.command === 'wizard.open')).toBe(true))
  })

  it('空库导入后的真实首本剧本直接进入书架并可打开详情', async () => {
    window.sessionStorage.setItem('paletale-pc-library-count', '0')
    mountShell(makeRows(1))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))
    expect(screen.getByRole('heading', { name: '测试剧本 01' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    await waitFor(() => expect(screen.getByRole('region', { name: '测试剧本 01的原件' })).toBeVisible())
  })

  it('查看详情提供六个可切换的原件分区，收起后返回书架', async () => {
    mountShell(makeRows(4))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    await waitFor(() => expect(orig).toBeVisible())
    const tabs = within(orig).getByRole('tablist', { name: '原件分区' })
    for (const name of ['角色', '流程', '原件', '音乐', '清单', '概览']) {
      const current = within(tabs).getByRole('tab', { name })
      fireEvent.click(current)
      expect(within(tabs).getByRole('tab', { selected: true })).toBe(current)
      expect(within(orig).getByRole('tabpanel')).toBeVisible()
    }
    fireEvent.click(within(orig).getByRole('button', { name: '收起原件' }))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))
  })

  it('未完成剧本标记准备状态，继续整理会按包键发送 library.resume', async () => {
    const rows = makeRows(4)
    const { sent } = mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(4))

    const unfinishedBook = screen.getByRole('option', { name: /测试剧本 03/ })
    expect(unfinishedBook.getAttribute('aria-label')).toContain('准备未完成')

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
    const titlesBefore = getShelfBooks().map(el => el.getAttribute('aria-label'))
    expect(titlesBefore).toHaveLength(6)

    // 仅第 3 本（canStart=false）标记为准备未完成。
    expect(getShelfBooks().filter(book => book.getAttribute('aria-label')?.includes('准备未完成'))).toHaveLength(1)

    // 连续点击第 4 本、第 2 本、第 6 本
    fireEvent.click(screen.getByRole('option', { name: /测试剧本 04/ }))
    expect(getShelfBooks().map(el => el.getAttribute('aria-label'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 04/ })).toHaveAttribute('aria-selected', 'true'))

    fireEvent.click(screen.getByRole('option', { name: /测试剧本 02/ }))
    expect(getShelfBooks().map(el => el.getAttribute('aria-label'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 02/ })).toHaveAttribute('aria-selected', 'true'))

    fireEvent.click(screen.getByRole('option', { name: /测试剧本 06/ }))
    expect(getShelfBooks().map(el => el.getAttribute('aria-label'))).toEqual(titlesBefore)
    await waitFor(() => expect(screen.getByRole('option', { name: /测试剧本 06/ })).toHaveAttribute('aria-selected', 'true'))
  })

  it.each([5, 10, 24])('%i 本均可通过书架和全部访问，最后一本可选中且回车触发主动作、看原件打开详情', async count => {
    const rows = makeRows(count)
    const { sent } = mountShell(rows)
    await screen.findByRole('listbox', { name: '剧本架' })
    await waitFor(() => expect(getShelfBooks()).toHaveLength(count))
    expect(getShelfBooks().filter(item => item.tabIndex === 0)).toHaveLength(1)
    const last = getShelfBooks().at(-1)!
    fireEvent.click(last)
    expect(last).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: `${rows[count - 1].title}的原件` })).toBeNull()
    fireEvent.keyDown(last, { key: 'Enter' })
    await waitFor(() => expect(sent.some(m => m.command === 'library.open' && (m.payload as PcLibraryRow['key']).packageId === rows[count - 1].key.packageId)).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const detail = await screen.findByRole('region', { name: `${rows[count - 1].title}的原件` })
    expect(within(detail).getByRole('heading', { name: rows[count - 1].title })).toBeInTheDocument()
    // 点击「收起原件」直接回到书架
    fireEvent.click(within(detail).getByRole('button', { name: '收起原件' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: `${rows[count - 1].title}的原件` })).toBeNull())
    expect(await screen.findByRole('listbox', { name: '剧本架' })).toBeInTheDocument()
  })

  it('5 本剧本与长混排书名在原件关闭与打开间切换正常，且长书名自动标记 long 缩字号', async () => {
    const rows = makeRows(5, index => ({
      title: index === 2 ? 'K16-血色唐人街' : index === 4 ? 'K16-血色唐人街外传终章' : `测试剧本 ${index + 1}`,
      canStart: true,
    }))
    mountShell(rows)
    await waitFor(() => expect(getShelfBooks()).toHaveLength(5))

    const longBook = screen.getByRole('option', { name: /K16-血色唐人街外传终章/ })
    fireEvent.click(longBook)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'K16-血色唐人街外传终章' })).toHaveClass('long'))

    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: 'K16-血色唐人街外传终章的原件' })
    expect(orig).toBeVisible()
    expect(within(orig).getByRole('heading', { name: 'K16-血色唐人街外传终章' })).toHaveClass('long')

    fireEvent.click(within(orig).getByRole('button', { name: '收起原件' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'K16-血色唐人街外传终章的原件' })).toBeNull())
  })

  it('整个书架只占 1 个 Tab 焦点（roving tabindex）且方向键切换选中剧本', async () => {
    const rows = makeRows(8, () => ({ playerCount: 6 }))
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
    expect(bookOptions[2].getAttribute('aria-selected')).toBe('true')
    expect(bookOptions[2].getAttribute('tabindex')).toBe('0')

    fireEvent.keyDown(bookOptions[2], { key: 'ArrowLeft' })
    expect(bookOptions[1].getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(bookOptions[1], { key: 'ArrowUp' })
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
    await waitFor(() => expect(screen.getByRole('heading', { name: '先放一本剧本进来' })).toBeTruthy())
    expect(screen.getByRole('button', { name: '选文件夹' })).toBeTruthy()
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
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig1 = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    await waitFor(() => expect(orig1).toHaveTextContent('甲书原始简介'))

    // 1. 空白提交被前端拦截且不卡死
    fireEvent.click(within(orig1).getByRole('button', { name: '改写' }))
    const input = within(orig1).getByRole('textbox', { name: '剧本简介' }) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(within(orig1).getByRole('button', { name: '存好并公开' }))
    expect(await within(orig1).findByRole('alert')).toHaveTextContent('先写点什么再公开')
    expect(within(orig1).getByRole('button', { name: '存好并公开' })).not.toBeDisabled()

    // 2. 宿主拒绝后保留草稿并恢复可再次保存，二次提交成功
    fireEvent.change(input, { target: { value: '甲书新公开简介' } })
    fireEvent.click(within(orig1).getByRole('button', { name: '存好并公开' }))
    expect(await within(orig1).findByRole('alert')).toHaveTextContent('没存上，稿子还在')
    expect(input.value).toBe('甲书新公开简介')
    await waitFor(() => expect(within(orig1).getByRole('button', { name: '存好并公开' })).not.toBeDisabled())

    fireEvent.click(within(orig1).getByRole('button', { name: '存好并公开' }))
    await waitFor(() => expect(within(orig1).getByText('玩家开局前能看到这段')).toBeVisible())

    // 3. 切到角色标签并修改 r1 草稿后切书，再回到甲书切角色，草稿均干净重置
    fireEvent.click(within(orig1).getByRole('tab', { name: '角色' }))
    fireEvent.click(await within(orig1).findByRole('button', { name: /林医生/ }))
    const roleDlg = await screen.findByRole('dialog', { name: '林医生' })
    fireEvent.click(within(roleDlg).getByRole('button', { name: '改写' }))
    fireEvent.change(within(roleDlg).getByRole('textbox', { name: '林医生的简介' }), { target: { value: '未保存角色草稿' } })

    // 关闭角色弹层和原件页并切换到乙书
    fireEvent.click(within(roleDlg).getByRole('button', { name: '收起林医生' }))
    fireEvent.click(within(orig1).getByRole('button', { name: '收起原件' }))
    fireEvent.click(await screen.findByRole('option', { name: /测试剧本 02/ }))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig2 = await screen.findByRole('region', { name: '测试剧本 02的原件' })
    await waitFor(() => expect(orig2).toHaveTextContent('乙书原始简介'))
    expect(within(orig2).queryByRole('textbox')).toBeNull()

    // 切回甲书并进入陈管家，确认没有串入林医生的草稿
    fireEvent.click(within(orig2).getByRole('button', { name: '收起原件' }))
    fireEvent.click(await screen.findByRole('option', { name: /测试剧本 01/ }))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig1Again = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    fireEvent.click(within(orig1Again).getByRole('tab', { name: '角色' }))
    fireEvent.click(await within(orig1Again).findByRole('button', { name: /陈管家/ }))
    const role2Dlg = await screen.findByRole('dialog', { name: '陈管家' })
    expect(role2Dlg).toHaveTextContent('甲书陈管家简介')
  })

  it('Esc 按大图灯箱 → 角色详情弹层 → 原件页优先级逐级收起并返回书架', async () => {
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
    expect(screen.queryByRole('region', { name: '测试剧本 01的原件' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    await waitFor(() => expect(orig).toBeVisible())

    // 切到原件页签并打开手册大图：第 1 次 Esc 只关大图，原件页保持打开
    fireEvent.click(within(orig).getByRole('tab', { name: '原件' }))
    fireEvent.click(within(orig).getByRole('button', { name: '手册' }))
    const thumb = await within(orig).findByRole('button', { name: /第 1 页/ })
    fireEvent.click(thumb)
    const dialog = await screen.findByRole('dialog', { name: '组织者手册' })
    expect(dialog).toBeVisible()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '组织者手册' })).toBeNull())
    expect(orig).toBeVisible()

    // 切到角色详情弹层：第 2 次 Esc 只关角色弹层，原件页保持打开
    fireEvent.click(within(orig).getByRole('tab', { name: '角色' }))
    const roleCard = await within(orig).findByRole('button', { name: /林医生/ })
    fireEvent.click(roleCard)
    const roleDialog = await screen.findByRole('dialog', { name: '林医生' })
    expect(roleDialog).toBeVisible()

    fireEvent.keyDown(roleDialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '林医生' })).toBeNull())
    expect(orig).toBeVisible()

    // 第 3 次 Esc 收起原件页返回书架
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('region', { name: '测试剧本 01的原件' })).toBeNull())
    expect(await screen.findByRole('button', { name: '看原件' })).toBeVisible()
  })

  it('非空剧本库新增或跨页返回时保持真实书架，不误进入「架上还空着」落架态', async () => {
    window.sessionStorage.setItem('paletale-pc-library-count', '1')
    mountShell(makeRows(2))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(2))
    expect(screen.queryByTestId('shelf-empty')).toBeNull()
    expect(screen.queryByTestId('shelf-empty-title')).toBeNull()
  })

  it('超长混排标题仍保留完整书名，原件页能用 Escape 关闭并返回书架', async () => {
    const title = '长标题混排Local 2026'.repeat(21)
    mountShell(makeRows(1, () => ({ title })))
    await screen.findByRole('option', { name: new RegExp(title) })
    const trigger = screen.getByRole('button', { name: '看原件' })
    fireEvent.click(trigger)
    const detail = await screen.findByRole('region', { name: `${title}的原件` })
    expect(within(detail).getByRole('heading', { name: title })).toBeVisible()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('region', { name: `${title}的原件` })).toBeNull())
    expect(await screen.findByRole('button', { name: '看原件' })).toBeVisible()
  })

  it('UI-17：空简介点击写一段时保持空草稿，不注入示例文案', async () => {
    mountShell(makeRows(1))
    await waitFor(() => expect(getShelfBooks()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    await waitFor(() => expect(orig).toBeVisible())

    fireEvent.click(await within(orig).findByRole('button', { name: '写一段' }))
    const textarea = within(orig).getByRole('textbox', { name: '剧本简介' }) as HTMLTextAreaElement
    expect(textarea.tagName).toBe('TEXTAREA')
    expect(textarea.value).toBe('')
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

    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '测试剧本 01的原件' })
    await waitFor(() => expect(orig).toBeVisible())

    fireEvent.click(within(orig).getByRole('tab', { name: '原件' }))
    expect(orig.textContent).toContain('角色本')
    expect(orig.textContent).toContain('线索卡')
    expect(orig.textContent).toContain('手册')

    const thumbBtn = await within(orig).findByRole('button', { name: /第 1 页/ })
    fireEvent.click(thumbBtn)
    const dialog = await screen.findByRole('dialog', { name: '角色本' })
    expect(dialog).toBeVisible()
    expect(previewCommands).toContain('library.preview-source')
  })

  it('未完成剧本展示具体阻断摘要与概览缺项清单，原件侧栏点「继续准备」发送 library.resume', async () => {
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

    await waitFor(() => expect(screen.getByText('待确认公开层（共 2 项待完成）')).toBeInTheDocument())
    const detailTrigger = screen.getByRole('button', { name: '看原件' })
    fireEvent.click(detailTrigger)

    const orig = await screen.findByRole('region', { name: '雾港回响的原件' })
    expect(await within(orig).findByRole('heading', { name: '还差 2 样' })).toBeVisible()
    expect(orig).toHaveTextContent('公开层审核尚未确认')
    expect(orig).toHaveTextContent('尚未声明剧本流程环节')
    expect(within(orig).getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true')
    expect(within(orig).getByRole('tab', { name: '原件' })).toBeVisible()

    const asideContinue = within(orig).getByRole('button', { name: '接着整理' })
    fireEvent.click(asideContinue)
    await waitFor(() => {
      const resumeMsg = sent.find(m => m.command === 'library.resume')
      expect(resumeMsg).toBeTruthy()
      expect(resumeMsg?.payload).toEqual(incompleteRow.key)
    })
    expect(sent.some(m => m.command === 'wizard.open')).toBe(false)
  })
})
