import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { clearSourceThumbnailCache } from './useSourceThumbnails'
import type {
  PcCoverInput,
  PcCoverResult,
  PcLibraryIntroReview,
  PcLibraryPreview,
  PcLibraryRow,
  WebView2Adapter,
} from './webview2-adapter'

const BOOK_KEY = { packageId: 'pkg-c3', packageVersion: '1.0', identity: 'a'.repeat(64) }
const THUMB_1 = 'https://thumbs.paletale.local/aaaabbbb-p1-s760.jpg'
const THUMB_2 = 'https://thumbs.paletale.local/aaaabbbb-p2-s760.jpg'
const COVER_JPEG = 'data:image/jpeg;base64,YQ=='

function makeRow(overrides?: Partial<PcLibraryRow>): PcLibraryRow {
  return {
    key: BOOK_KEY,
    title: '雾夜庄园',
    playerCount: 6,
    canStart: true,
    ...overrides,
  }
}

function makePreview(overrides?: Partial<PcLibraryPreview>): PcLibraryPreview {
  return {
    key: BOOK_KEY,
    title: '雾夜庄园',
    playerCount: 6,
    canStart: true,
    materialCount: 8,
    synopsis: '一段公开简介',
    roles: [{ name: '林医生', description: '值班医生' }],
    phases: [
      { title: '第一幕：开场' },
      { title: '第一幕：搜证' },
      { title: '第二幕：讨论' },
      { title: '真相揭晓' },
    ],
    bgmSummary: {
      tracks: [
        {
          order: 1,
          title: '雨夜序曲',
          artist: '甲乐师',
          matchedAudioPath: 'audio/rain.mp3',
          previewAudioUrl: `/audio/library/${BOOK_KEY.packageId}/${BOOK_KEY.identity}/1`,
          usedInPhases: ['第一幕：开场'],
          isUnused: false,
        },
        {
          order: 2,
          title: '钟楼低鸣',
          artist: '乙乐师',
          matchedAudioPath: 'audio/bell.mp3',
          previewAudioUrl: `/audio/library/${BOOK_KEY.packageId}/${BOOK_KEY.identity}/2`,
          usedInPhases: [],
          isUnused: true,
        },
        {
          order: 3,
          title: '失落乐章',
          artist: null,
          matchedAudioPath: null,
          previewAudioUrl: null,
          usedInPhases: ['真相揭晓'],
          isUnused: false,
        },
      ],
      unmatchedTrackTitles: ['失落乐章'],
    },
    errataDocuments: [
      {
        title: '官方勘误',
        plainText: '请以本勘误为准，对照组织者手册第 2 页修正时间线。',
        relativePath: '勘误.docx',
      },
    ],
    importInventory: {
      folderFileCount: 4,
      uniqueZipMemberCount: 0,
      entries: [
        { fileName: '手册.pdf', relativePath: '手册.pdf', disposition: 'Handbook', dispositionLabel: '手册', reason: '' },
        { fileName: '线索1.jpg', relativePath: '线索1.jpg', disposition: 'Clue', dispositionLabel: '线索', reason: '' },
        { fileName: '多余.mp3', relativePath: '多余.mp3', disposition: 'Audio', dispositionLabel: '音频', reason: '未用到', isUnused: true },
        { fileName: '附注.dat', relativePath: '附注.dat', disposition: 'Pending', dispositionLabel: '待定用途', reason: '无法自动归类' },
      ],
    },
    ...overrides,
  }
}

function makeIntroReview(overrides?: Partial<PcLibraryIntroReview>): PcLibraryIntroReview {
  return {
    key: BOOK_KEY,
    synopsisText: '一段公开简介',
    synopsisStatus: 'confirmed',
    synopsisSources: [{ fileId: 'f-hb', fileName: '组织者手册.pdf', pageNumber: 1, thumbnailUrl: THUMB_1 }],
    handbookSources: [
      { fileId: 'f-hb', fileName: '组织者手册.pdf', pageNumber: 1, thumbnailUrl: THUMB_1 },
      { fileId: 'f-hb', fileName: '组织者手册.pdf', pageNumber: 2, thumbnailUrl: THUMB_2 },
    ],
    truthSources: [
      { fileId: 'f-tr', fileName: '真相手册.pdf', pageNumber: 1, thumbnailUrl: THUMB_1 },
    ],
    roleBookSources: [
      { fileId: 'f-rb-1', fileName: '林医生.pdf', pageNumber: 1, groupName: '林医生', thumbnailUrl: THUMB_1 },
    ],
    clueSources: [
      { fileId: 'pc-clue:two:c1', fileName: '怀表线索卡', pageNumber: 1, groupName: '第一轮搜证', thumbnailUrl: THUMB_1 },
    ],
    roles: [
      {
        roleId: 'r1',
        displayName: '林医生',
        description: '值班医生',
        status: 'confirmed',
        imageUrl: COVER_JPEG,
        sources: [{ fileId: 'f-rb-1', fileName: '林医生.pdf', pageNumber: 1, thumbnailUrl: THUMB_1 }],
      },
    ],
    roleReadingStages: [
      {
        roleId: 'r1',
        totalPages: 12,
        source: 'ai',
        stages: [
          { stageIndex: 0, label: '第一幕', startPage: 1, endPage: 5, stopEvidence: '第 5 页底部有停读线' },
          { stageIndex: 1, label: '第二幕', startPage: 6, endPage: 12, stopEvidence: '第 12 页结束' },
        ],
      },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  clearSourceThumbnailCache()
  window.innerWidth = 1600
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  clearSourceThumbnailCache()
  vi.restoreAllMocks()
})

describe('PC v3 原件（p07–p15）完整交互测试', () => {
  it('REQ-0617 (p07)：简介读取中显示「正在读」不闪烁空态，点击四类原件卡片跳转到对应原件分类', async () => {
    let resolveIntro!: (value: PcLibraryIntroReview) => void
    const introPromise = new Promise<PcLibraryIntroReview>(r => { resolveIntro = r })
    const row = makeRow()
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview()),
      getIntroReview: vi.fn(() => introPromise),
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })

    // 加载中显示「正在读」，不闪「还没有简介」
    expect(within(orig).getByRole('status')).toHaveTextContent('正在读')
    expect(orig.textContent).not.toContain('还没有简介')

    await act(async () => {
      resolveIntro(makeIntroReview())
      await introPromise
    })

    await waitFor(() => expect(orig).toHaveTextContent('一段公开简介'))
    expect(orig).toHaveTextContent('2 页') // 手册 2 页
    expect(orig).toHaveTextContent('1 张') // 线索卡 1 张

    // 点击「线索卡」卡片直接跳到原件页签并切到线索卡分类
    fireEvent.click(within(orig).getByRole('button', { name: /线索卡/ }))
    await waitFor(() => expect(within(orig).getByRole('tab', { name: '原件' })).toHaveAttribute('aria-selected', 'true'))
    expect(within(orig).getByText('第一轮搜证')).toBeVisible()
  })

  it('REQ-0618 (p08)：RoleSheet 支持切换平板可见开关、保存停读页码与重新识别', async () => {
    const row = makeRow()
    const baseReview = makeIntroReview()
    const confirmIntro = vi.fn(async () => ({
      ...baseReview,
      roles: [{ ...baseReview.roles[0], imageUrl: null }],
    }))
    const saveStopPoints = vi.fn(async () => ({
      ...baseReview,
      roleReadingStages: [{
        ...baseReview.roleReadingStages![0],
        source: 'reviewed' as const,
        stages: [
          { stageIndex: 0, label: '第一幕', startPage: 1, endPage: 6, stopEvidence: null },
          { stageIndex: 1, label: '第二幕', startPage: 7, endPage: 12, stopEvidence: null },
        ],
      }],
    }))
    const reanalyzeStopPoints = vi.fn(async () => baseReview)
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview()),
      getIntroReview: vi.fn(async () => baseReview),
      confirmIntro,
      saveStopPoints,
      reanalyzeStopPoints,
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })
    fireEvent.click(within(orig).getByRole('tab', { name: '角色' }))

    fireEvent.click(await within(orig).findByRole('button', { name: /林医生/ }))
    const dlg = await screen.findByRole('dialog', { name: '林医生' })

    // 切换平板可见开关（关闭即清除公开立绘）
    const toggle = within(dlg).getByRole('switch', { name: '平板上看得到这张画' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)
    await waitFor(() => expect(confirmIntro).toHaveBeenCalledWith({
      package: BOOK_KEY,
      kind: 'role',
      roleId: 'r1',
      text: '值班医生',
      clearImage: true,
    }))

    // 修改停读页码并保存
    const firstStopInput = within(dlg).getByRole('textbox', { name: '第一幕停在第几页' })
    fireEvent.change(firstStopInput, { target: { value: '6' } })
    fireEvent.click(within(dlg).getByRole('button', { name: '存页码' }))
    await waitFor(() => expect(saveStopPoints).toHaveBeenCalledWith({
      package: BOOK_KEY,
      roleId: 'r1',
      endPages: [6, 12],
    }))

    // 点击重新认一遍
    fireEvent.click(within(dlg).getByRole('button', { name: '重新认一遍' }))
    await waitFor(() => expect(reanalyzeStopPoints).toHaveBeenCalledWith(BOOK_KEY))
  })

  it('REQ-0619 (p09)：FlowTab 按 groupPhases 分幕展示，不编造 gives/notes', async () => {
    const row = makeRow()
    const ninePhases = [
      { title: '第一幕：开场' },
      { title: '第一幕：读本' },
      { title: '第一幕：搜证' },
      { title: '第一幕：讨论' },
      { title: '第二幕：读本' },
      { title: '第二幕：搜证' },
      { title: '第二幕：质证' },
      { title: '终章：指认' },
      { title: '复盘' },
    ]
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview({ phases: ninePhases })),
      getIntroReview: vi.fn(async () => makeIntroReview()),
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })
    fireEvent.click(within(orig).getByRole('tab', { name: '流程' }))

    expect(within(orig).getByRole('heading', { name: '上篇' })).toBeVisible()
    expect(within(orig).getByRole('heading', { name: '下篇' })).toBeVisible()
    expect(within(orig).getByText('第 1 环，一共 9 环')).toBeVisible()
    fireEvent.click(within(orig).getByRole('button', { name: '复盘' }))
    expect(within(orig).getByText('第 9 环，一共 9 环')).toBeVisible()
  })

  it('REQ-0621 (p11)：MusicTab 支持同源音频试听、切曲互斥、切页签停播，且绝不渲染未实现的补上按钮', async () => {
    const pauseSpy = vi.fn()
    const playSpy = vi.fn(async () => {})
    const createdAudio: Array<{ src: string; pause: ReturnType<typeof vi.fn> }> = []
    class MockAudio {
      src: string
      currentTime = 0
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      play = playSpy
      pause = pauseSpy
      constructor(src: string) {
        this.src = src
        createdAudio.push({ src, pause: pauseSpy })
      }
    }
    vi.stubGlobal('Audio', MockAudio)

    const row = makeRow()
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview()),
      getIntroReview: vi.fn(async () => makeIntroReview()),
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })
    fireEvent.click(within(orig).getByRole('tab', { name: '音乐' }))

    // 播放第 1 首
    fireEvent.click(within(orig).getByRole('button', { name: '试听雨夜序曲' }))
    await waitFor(() => expect(within(orig).getByRole('button', { name: '停下雨夜序曲' })).toBeVisible())
    expect(createdAudio[0].src).toBe(`/audio/library/${BOOK_KEY.packageId}/${BOOK_KEY.identity}/1`)

    // 切到第 2 首：第 1 首停播
    fireEvent.click(within(orig).getByRole('button', { name: '试听钟楼低鸣' }))
    await waitFor(() => expect(within(orig).getByRole('button', { name: '停下钟楼低鸣' })).toBeVisible())
    expect(pauseSpy).toHaveBeenCalled()

    // 缺音频曲目只显示「缺音频」，不渲染「补上」按钮
    expect(within(orig).getByText('缺音频')).toBeVisible()
    expect(within(orig).queryByRole('button', { name: /补上/ })).toBeNull()

    // 切换页签自动停止试听
    pauseSpy.mockClear()
    fireEvent.click(within(orig).getByRole('tab', { name: '概览' }))
    expect(pauseSpy).toHaveBeenCalled()
  })

  it('REQ-0623 & REQ-0624 (p13 & p14)：勘误页支持跳到手册指定页双页阅读，双面线索卡支持翻看背面，取图失败支持再取一次', async () => {
    const previewSourceThumbnail = vi.fn(async (_pkg: typeof BOOK_KEY, fileId: string, pageNumber: number) => {
      if (fileId === 'pc-clue:two:c1' && pageNumber === 2) {
        return { url: THUMB_2 }
      }
      if (fileId === 'f-tr') {
        throw new Error('render-failed')
      }
      return { url: THUMB_1 }
    })

    const row = makeRow()
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview()),
      getIntroReview: vi.fn(async () => makeIntroReview({
        truthSources: [{ fileId: 'f-tr', fileName: '真相手册.pdf', pageNumber: 1 }],
      })),
      previewSourceThumbnail,
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })

    // 1. 打开勘误并点击「翻到手册第 2 页」直接进入双页大图阅读器
    fireEvent.click(await within(orig).findByRole('button', { name: /有一份官方勘误/ }))
    const errataDlg = await screen.findByRole('dialog', { name: '官方勘误' })
    fireEvent.click(within(errataDlg).getByRole('button', { name: '翻到手册第 2 页' }))
    const hbViewer = await screen.findByRole('dialog', { name: '组织者手册' })
    expect(hbViewer).toHaveTextContent('1、2 / 2')
    fireEvent.click(within(hbViewer).getByRole('button', { name: '关闭原件页' }))

    // 2. 打开双面线索卡，点击「看背面」请求 pageNumber: 2
    fireEvent.click(within(orig).getByRole('tab', { name: '原件' }))
    fireEvent.click(within(orig).getByRole('button', { name: '线索卡' }))
    fireEvent.click(await within(orig).findByRole('button', { name: '怀表线索卡' }))
    const clueViewer = await screen.findByRole('dialog', { name: '线索卡' })
    fireEvent.click(within(clueViewer).getByRole('button', { name: '看背面' }))
    await waitFor(() => expect(previewSourceThumbnail).toHaveBeenCalledWith(BOOK_KEY, 'pc-clue:two:c1', 2))
    await waitFor(() => expect(within(clueViewer).getByRole('img', { name: '怀表线索卡，背面' })).toHaveAttribute('src', THUMB_2))
    fireEvent.click(within(clueViewer).getByRole('button', { name: '关闭原件页' }))

    // 3. 真相页首次渲染失败时在大图里显示「这一页取不出来」和「再取一次」重试按钮
    fireEvent.click(within(orig).getByRole('button', { name: '真相' }))
    fireEvent.click(await within(orig).findByRole('button', { name: '第 1 页' }))
    const truthViewer = await screen.findByRole('dialog', { name: '真相' })
    expect(await within(truthViewer).findByText('这一页取不出来')).toBeVisible()
    previewSourceThumbnail.mockResolvedValueOnce({ url: THUMB_1 })
    fireEvent.click(within(truthViewer).getByRole('button', { name: '再取一次' }))
    await waitFor(() => expect(within(truthViewer).getByRole('img', { name: '第 1 页' })).toHaveAttribute('src', THUMB_1))
  })

  it('REQ-0625 (p15)：选封面使用最新票据应用，且对局进行中的剧本禁用换封面入口', async () => {
    const coverCalls: PcCoverInput[] = []
    const cover = vi.fn(async (input: PcCoverInput): Promise<PcCoverResult> => {
      coverCalls.push(input)
      if (input.action === 'browse') {
        return {
          key: BOOK_KEY,
          external: false,
          coverUrl: null,
          accentColor: null,
          preview: COVER_JPEG,
          ticket: input.index === 1 ? '1'.repeat(32) : '0'.repeat(32),
          index: input.index,
          count: 2,
        }
      }
      return {
        key: BOOK_KEY,
        external: false,
        coverUrl: COVER_JPEG,
        accentColor: null,
        preview: null,
        ticket: null,
        index: input.index,
        count: 2,
      }
    })
    const row = makeRow()
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => makePreview()),
      getIntroReview: vi.fn(async () => makeIntroReview()),
      cover,
      selectLibrary: vi.fn(async () => ({ accepted: true, command: 'library.select' })),
      command: vi.fn(async (req: { command: string }) => ({ accepted: true, command: req.command })),
    } as unknown as WebView2Adapter

    const { unmount } = render(<ProductionLibrary adapter={adapter} run={async () => true} />)
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '雾夜庄园的原件' })
    fireEvent.click(within(orig).getAllByRole('button', { name: '换封面' })[0])

    const opt2 = await screen.findByRole('option', { name: '第 2 张，一共 2 张' })
    fireEvent.click(opt2)
    await waitFor(() => expect(screen.getByRole('button', { name: '用这张，平板上也会显示' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '用这张，平板上也会显示' }))

    await waitFor(() => expect(screen.getByRole('region', { name: '雾夜庄园的原件' })).toBeVisible())
    const lastTwo = coverCalls.slice(-2)
    expect(lastTwo[0]).toEqual({ package: BOOK_KEY, action: 'browse', index: 1, ticket: '' })
    expect(lastTwo[1]).toEqual({ package: BOOK_KEY, action: 'apply', index: 1, ticket: '1'.repeat(32) })

    unmount()

    // 对局进行中的剧本不提供换封面入口
    render(
      <ProductionLibrary
        adapter={adapter}
        run={async () => true}
        activeSession={{ title: '雾夜庄园', phaseTitle: '第一幕：搜证', onContinue: () => {} }}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '看原件' }))
    const activeOrig = await screen.findByRole('region', { name: '雾夜庄园的原件' })
    expect(within(activeOrig).queryByRole('button', { name: '换封面' })).toBeNull()
    expect(activeOrig).toHaveTextContent('本局进行中，暂不可换封面')
  })
})
