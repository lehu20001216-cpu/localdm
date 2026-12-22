import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { PEOPLE_STORAGE_KEY } from './shelf-layout'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcLibraryRow, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

function makeSnapshot(overrides: Partial<PcShellSnapshot> = {}): PcShellSnapshot {
  const base: PcShellSnapshot = {
    page: 'library',
    session: {
      hasSession: false,
      sessionId: null,
      revision: 1,
      state: 'Prepared',
      label: '',
      title: '',
      phaseTitle: '',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: false,
      dictationAvailable: false,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '',
      contextUsage: '',
      pendingCorrection: null,
      messages: [],
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [],
      voices: [],
      lastSelectedPackageId: null,
    },
    wizard: null,
    tablet: null,
  }
  return {
    ...base,
    ...overrides,
    session: { ...base.session, ...(overrides.session ?? {}) },
    host: { ...base.host, ...(overrides.host ?? {}) },
    setup: { ...base.setup, ...(overrides.setup ?? {}) },
  }
}

interface MountOptions {
  rows: PcLibraryRow[]
  snapshot?: PcShellSnapshot
  quarantinedCount?: number
  supportDropObjects?: boolean
}

function mountV3Library(options: MountOptions) {
  const { rows, snapshot = makeSnapshot(), quarantinedCount = 0, supportDropObjects = false } = options
  let receive: (data: unknown) => void = () => {}
  const sent: PcEnvelope[] = []
  const sentWithObjects: Array<{ message: PcEnvelope; additionalObjects: readonly unknown[] }> = []

  const respond = (msg: PcEnvelope) => {
    queueMicrotask(() => {
      if (msg.command === 'state.get') {
        receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: snapshot })
      } else if (msg.command === 'library.list') {
        receive({
          version: 1,
          requestId: msg.requestId,
          epoch: msg.epoch,
          revision: msg.revision,
          ok: true,
          data: rows,
          ...(quarantinedCount > 0 ? { quarantinedCount } : {}),
        })
      } else if (msg.command === 'library.preview') {
        const pkg = msg.payload as PcLibraryRow['key']
        const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
        receive({
          version: 1,
          requestId: msg.requestId,
          epoch: msg.epoch,
          revision: msg.revision,
          ok: true,
          data: {
            key: found.key,
            title: found.title,
            playerCount: found.playerCount,
            canStart: found.canStart,
            materialCount: 6,
            synopsis: `${found.title} 简介`,
            roles: [],
            phases: [{ title: '开场' }, { title: '搜证' }],
          },
        })
      } else {
        receive({
          version: 1,
          requestId: msg.requestId,
          epoch: msg.epoch,
          revision: msg.revision,
          ok: true,
          data: { accepted: true, command: msg.command },
        })
      }
    })
  }

  const transport: PcTransport = {
    send: msg => {
      sent.push(msg)
      respond(msg)
    },
    ...(supportDropObjects
      ? {
          sendWithAdditionalObjects: (msg, additionalObjects) => {
            sentWithObjects.push({ message: msg, additionalObjects })
            respond(msg)
          },
        }
      : {}),
    subscribe: listener => {
      receive = listener
      return () => { receive = () => {} }
    },
  }

  const adapter = new WebView2Adapter(transport, {
    epoch: '22222222-2222-4222-8222-222222222222',
    revision: 1,
  })
  const view = render(<ProductionShell adapter={adapter} />)
  return { adapter, sent, sentWithObjects, view }
}

const SAMPLE_ROWS: PcLibraryRow[] = [
  {
    key: { packageId: 'pkg-fog', packageVersion: '1.0', identity: 'id-fog' },
    title: '迷雾山庄',
    playerCount: 6,
    canStart: true,
    lastPlayedAt: 3000,
    coverUrl: 'data:image/jpeg;base64,/9j/2Q==',
  },
  {
    key: { packageId: 'pkg-train', packageVersion: '1.0', identity: 'id-train' },
    title: '雪夜列车',
    playerCount: 5,
    canStart: true,
    lastPlayedAt: 1000,
  },
  {
    key: { packageId: 'pkg-draft', packageVersion: '1.0', identity: 'id-draft' },
    title: '阿加莎手稿',
    playerCount: 6,
    canStart: false,
    readinessSummary: '还缺角色介绍',
    lastPlayedAt: 2000,
  },
]

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Package C2: v3 Library (p03-p06)', () => {
  it('REQ-0613 p03: 单顶栏无重复、真实封面与坏图回退、点封面或回车开局、续局停点与损坏计数提示', async () => {
    const snap = makeSnapshot({
      session: {
        hasSession: true,
        sessionId: 'sess-1',
        revision: 2,
        state: 'Paused',
        label: '暂停',
        title: '迷雾山庄',
        phaseTitle: '第二幕搜证',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: [],
        conditions: [],
        pendingMaterials: [],
        releasedMaterials: [],
        revealedText: null,
        restartWarning: null,
        actions: [],
      },
    })
    const { sent } = mountV3Library({ rows: SAMPLE_ROWS, snapshot: snap, quarantinedCount: 2 })

    const root = await screen.findByTestId('v3-library')
    // 只有 v3 顶栏，没有旧 v2 顶栏
    expect(document.querySelectorAll('header.top')).toHaveLength(1)
    expect(document.querySelector('.topbar')).toBeNull()
    expect(screen.getByTestId('production-app').id).toBe('')

    // 损坏剧本包提示
    expect(screen.getByRole('status')).toHaveTextContent('有 2 本读不出来，原文件没动过')

    // 上次停在提示
    expect(root.querySelector('.now1')?.textContent).toContain('上次停在')
    expect(root.querySelector('.now1')?.textContent).toContain('第二幕搜证')

    // 第一本展示真实封面图，加载失败后自动回退为底色竖排书名占位
    const selectedOption = screen.getByRole('option', { name: /迷雾山庄/ })
    const img = selectedOption.querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toBe('data:image/jpeg;base64,/9j/2Q==')
    fireEvent.error(img!)
    await waitFor(() => {
      expect(selectedOption.querySelector('img')).toBeNull()
      expect(selectedOption.querySelector('.ty')).toHaveTextContent('迷雾山庄')
    })

    // 没玩完的本：点封面、点「接着玩」都回到这一局，不重新装载
    fireEvent.click(selectedOption)
    await waitFor(() => expect(sent.some(m => m.command === 'nav.host')).toBe(true))
    expect(sent.some(m => m.command === 'library.open')).toBe(false)
  })

  it('没玩完的本给「接着玩」和「重新开局」；别的本仍是「开局」', async () => {
    const snap = makeSnapshot()
    const playing = { ...snap, session: { ...snap.session, hasSession: true, sessionId: 'sess-1', state: 'Playing', title: '迷雾山庄', phaseTitle: '第二幕搜证',
      actions: [{ command: 'session.restart', label: '重新开始', enabled: true }] } } as PcShellSnapshot
    const { sent } = mountV3Library({ rows: SAMPLE_ROWS, snapshot: playing })
    await screen.findByTestId('v3-library')
    expect(screen.queryByRole('button', { name: '开局' })).toBeNull()
    expect(screen.getByRole('button', { name: '接着玩' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /雪夜列车/ }))
    fireEvent.click(await screen.findByRole('button', { name: '开局' }))
    await waitFor(() => expect(sent.some(m => m.command === 'library.open' && (m.payload as PcLibraryRow['key']).packageId === 'pkg-train')).toBe(true))
    fireEvent.click(screen.getByRole('option', { name: /迷雾山庄/ }))
    fireEvent.click(await screen.findByRole('button', { name: '重新开局' }))
    // 只是带到主持台的「这一局」，在那里按住才真的重开
    const panel = await screen.findByRole('dialog', { name: '这一局' })
    expect(within(panel).getByRole('button', { name: /按住重开/ })).toBeEnabled()
    expect(sent.some(m => m.command === 'session.restart' || m.command === 'session.confirm-restart')).toBe(false)
  })

  it('REQ-0614 p04: 全部剧本支持 4 种排序、搜索与清空恢复、点选关闭不误开局', async () => {
    const { sent } = mountV3Library({ rows: SAMPLE_ROWS })
    await screen.findByRole('option', { name: /迷雾山庄/ })

    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    const allRegion = await screen.findByRole('region', { name: '全部剧本' })
    const getTitles = () => [...allRegion.querySelectorAll('li b.s')].map(el => el.textContent)

    // 默认按最近玩的：迷雾山庄(3000) -> 阿加莎手稿(2000) -> 雪夜列车(1000)
    expect(getTitles()).toEqual(['迷雾山庄', '阿加莎手稿', '雪夜列车'])

    // 按人数排序：5 -> 6 -> 6
    fireEvent.click(within(allRegion).getByRole('button', { name: '按人数' }))
    expect(getTitles()[0]).toBe('雪夜列车')

    // 按名字排序
    fireEvent.click(within(allRegion).getByRole('button', { name: '按名字' }))
    expect(getTitles()).toHaveLength(3)

    // 能开局的：过滤掉 canStart=false 的阿加莎手稿
    fireEvent.click(within(allRegion).getByRole('button', { name: '能开局的' }))
    expect(getTitles()).toEqual(['迷雾山庄', '雪夜列车'])

    // 切回最近玩的并测试搜索 + 清空恢复
    fireEvent.click(within(allRegion).getByRole('button', { name: '最近玩的' }))
    const search = within(allRegion).getByRole('searchbox', { name: '找剧本' })
    fireEvent.change(search, { target: { value: '列车' } })
    expect(getTitles()).toEqual(['雪夜列车'])
    fireEvent.change(search, { target: { value: '' } })
    expect(getTitles()).toHaveLength(3)

    // 点击一本剧本关闭全部层并选中该书，不触发 library.open
    fireEvent.click(within(allRegion).getByRole('button', { name: /雪夜列车/ }))
    await waitFor(() => expect(screen.queryByRole('region', { name: '全部剧本' })).toBeNull())
    expect(screen.getByRole('option', { name: /雪夜列车/ })).toHaveAttribute('aria-selected', 'true')
    expect(sent.some(m => m.command === 'library.open')).toBe(false)
  })

  it('REQ-0615 p05: 切换人数自动选中首本匹配剧本、不匹配剧本退后变淡，且跨重启持久化', async () => {
    const first = mountV3Library({ rows: SAMPLE_ROWS })
    await screen.findByRole('option', { name: /迷雾山庄/ })

    // 初始 6 人：雪夜列车（5 人）应处于退后变淡（.low）
    expect(screen.getByRole('option', { name: /雪夜列车/ })).toHaveClass('low')
    expect(screen.getByRole('option', { name: /迷雾山庄/ })).not.toHaveClass('low')

    // 切换到 5 人：自动选中雪夜列车，迷雾山庄退后变淡，并持久化到 localStorage
    fireEvent.click(screen.getByRole('button', { name: '5 个人' }))
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /雪夜列车/ })).toHaveAttribute('aria-selected', 'true')
    })
    expect(screen.getByRole('option', { name: /雪夜列车/ })).not.toHaveClass('low')
    expect(screen.getByRole('option', { name: /迷雾山庄/ })).toHaveClass('low')
    expect(window.localStorage.getItem(PEOPLE_STORAGE_KEY)).toBe('5')
    expect(first.sent.filter(m => m.command === 'library.select').at(-1)?.payload).toEqual(SAMPLE_ROWS[1].key)

    first.view.unmount()

    // 模拟重启：恢复持久化的人数 5 与对应选书
    mountV3Library({ rows: SAMPLE_ROWS })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '5 个人' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('option', { name: /雪夜列车/ })).toHaveAttribute('aria-selected', 'true')
    })
  })

  it('REQ-0616 p06: 无宿主对象通道时诚实退化文案且不发拖放命令；有通道时通过 AdditionalObjects 发空 payload 的 wizard.drop-folder', async () => {
    // 1. 不支持 sendWithAdditionalObjects：文案不承诺拖放，drop 不触发命令
    const withoutDrop = mountV3Library({ rows: [], supportDropObjects: false })
    await screen.findByRole('heading', { name: '先放一本剧本进来' })
    expect(screen.getByText('选整个剧本文件夹就行，图片、PDF、音频都收。')).toBeInTheDocument()

    const libMain1 = document.querySelector('main.lib')!
    const fakeFile = new File(['x'], 'script-folder', { type: '' })
    fireEvent.drop(libMain1, { dataTransfer: { files: [fakeFile], types: ['Files'] } })
    expect(withoutDrop.sent.some(m => m.command === 'wizard.drop-folder')).toBe(false)
    expect(withoutDrop.sentWithObjects).toHaveLength(0)

    withoutDrop.view.unmount()

    // 2. 支持 sendWithAdditionalObjects：文案提示可拖入，drop 走 AdditionalObjects 且 payload 为空对象 {}
    const withDrop = mountV3Library({ rows: [], supportDropObjects: true })
    await screen.findByRole('heading', { name: '先放一本剧本进来' })
    expect(screen.getByText('把整个剧本文件夹拖进来就行，图片、PDF、音频都收。')).toBeInTheDocument()

    const libMain2 = document.querySelector('main.lib')!
    fireEvent.drop(libMain2, { dataTransfer: { files: [fakeFile], types: ['Files'] } })
    await waitFor(() => expect(withDrop.sentWithObjects).toHaveLength(1))
    expect(withDrop.sentWithObjects[0].message.command).toBe('wizard.drop-folder')
    expect(withDrop.sentWithObjects[0].message.payload).toEqual({})
    expect(withDrop.sentWithObjects[0].additionalObjects).toEqual([fakeFile])
  })
})
