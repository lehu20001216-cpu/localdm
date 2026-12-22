// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProductionShell } from './ProductionShell'
import { clearSourceThumbnailCache } from './useSourceThumbnails'
import { WebView2Adapter } from './webview2-adapter'
import type { PcLibraryIntroReview, PcLibraryRow, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

function makeSnapshot(): PcShellSnapshot {
  return {
    page: 'library',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
      title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
      revealedText: null, restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
      dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
      status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
      lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
      status: '', models: [], voices: [], lastSelectedPackageId: null,
    },
    wizard: null,
    tablet: null,
  }
}

function makeHarness(rows: PcLibraryRow[], reviewFor: (pkgId: string) => PcLibraryIntroReview, thumbUrl: string) {
  const previewSourceCalls: string[] = []
  const introReviewCalls: string[] = []
  let receive: (data: unknown) => void = () => {}

  const transport: PcTransport = {
    send: msg => {
      if (msg.command === 'library.preview-source') previewSourceCalls.push(JSON.stringify(msg.payload))
      if (msg.command === 'library.intro-review') introReviewCalls.push(JSON.stringify(msg.payload))
      queueMicrotask(() => {
        if (msg.command === 'state.get') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot() })
        } else if (msg.command === 'library.list') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: rows })
        } else if (msg.command === 'library.preview') {
          const pkg = msg.payload as PcLibraryRow['key']
          const found = rows.find(r => r.key.packageId === pkg.packageId) ?? rows[0]
          receive({
            version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true,
            data: {
              key: found.key,
              title: found.title,
              playerCount: found.playerCount,
              canStart: true,
              materialCount: 2,
              synopsis: '合成公开简介',
              roles: [{ name: '角色甲', description: '角色甲简介' }],
              phases: [{ title: '开场' }],
            },
          })
        } else if (msg.command === 'library.intro-review') {
          const pkg = msg.payload as PcLibraryRow['key']
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: reviewFor(pkg.packageId) })
        } else if (msg.command === 'library.preview-source') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { url: thumbUrl } })
        } else {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
        }
      })
    },
    subscribe: listener => { receive = listener; return () => { receive = () => {} } },
  }

  const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
  return { adapter, previewSourceCalls, introReviewCalls }
}

describe('PC 原件缩略图缓存', () => {
  beforeEach(() => {
    clearSourceThumbnailCache()
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    clearSourceThumbnailCache()
    localStorage.clear()
  })

  it('同一包第二次打开详情页原件标签时，bridge 缩略图请求数为 0', async () => {
    const thumbUrl = 'https://thumbs.paletale.local/0123456789abcdef-p1-s760.jpg'
    const rows: PcLibraryRow[] = [{
      key: { packageId: 'pkg-cache-1', packageVersion: '1.0', identity: 'hash-cache-1' },
      title: '缓存测试剧本',
      playerCount: 4,
      canStart: true,
    }]
    const review: PcLibraryIntroReview = {
      key: rows[0].key,
      synopsisText: '合成公开简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [{ fileId: 'f-manual', fileName: '手册.pdf', pageNumber: 1 }],
      roles: [{
        roleId: 'r1',
        displayName: '角色甲',
        description: '角色甲简介',
        status: 'confirmed',
        imageUrl: null,
        sources: [{ fileId: 'f-role', fileName: '角色甲.pdf', pageNumber: 1 }],
      }],
      clueSources: [],
    }
    const { adapter, previewSourceCalls } = makeHarness(rows, () => review, thumbUrl)
    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => expect(screen.getByRole('button', { name: '看原件' })).toBeVisible())
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '缓存测试剧本的原件' })
    fireEvent.click(within(orig).getByRole('tab', { name: '原件' }))

    // 第一次打开旧包原件标签：没有预置 thumbnailUrl，会发起补生成请求并渲染虚拟主机直链 img
    await waitFor(() => {
      const imgs = orig.querySelectorAll('img[src="' + thumbUrl + '"]')
      expect(imgs.length).toBeGreaterThanOrEqual(1)
    })
    expect(previewSourceCalls.length).toBeGreaterThan(0)

    // 切到手册分类也加载并缓存
    fireEvent.click(within(orig).getByRole('button', { name: '手册' }))
    await waitFor(() => {
      const imgs = orig.querySelectorAll('img[src="' + thumbUrl + '"]')
      expect(imgs.length).toBeGreaterThanOrEqual(1)
    })

    // 记录第二次打开前计数并清零
    previewSourceCalls.length = 0

    // 关闭原件页再重新打开并切回原件标签
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('region', { name: '缓存测试剧本的原件' })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const reopened = await screen.findByRole('region', { name: '缓存测试剧本的原件' })
    fireEvent.click(within(reopened).getByRole('tab', { name: '原件' }))

    await waitFor(() => {
      const imgs = reopened.querySelectorAll('img[src="' + thumbUrl + '"]')
      expect(imgs.length).toBeGreaterThanOrEqual(1)
    })
    fireEvent.click(within(reopened).getByRole('button', { name: '手册' }))
    await waitFor(() => {
      const imgs = reopened.querySelectorAll('img[src="' + thumbUrl + '"]')
      expect(imgs.length).toBeGreaterThanOrEqual(1)
    })
    expect(previewSourceCalls).toHaveLength(0)
  })

  it('原件清单自带 thumbnailUrl 时，第一次打开原件标签 bridge 缩略图请求数也为 0', async () => {
    const thumbUrl = 'https://thumbs.paletale.local/fedcba9876543210-p1-s760.jpg'
    const rows: PcLibraryRow[] = [{
      key: { packageId: 'pkg-prewarmed', packageVersion: '1.0', identity: 'hash-prewarmed' },
      title: '已预热剧本',
      playerCount: 4,
      canStart: true,
    }]
    const review: PcLibraryIntroReview = {
      key: rows[0].key,
      synopsisText: '合成公开简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [{ fileId: 'f-manual', fileName: '手册.pdf', pageNumber: 1, thumbnailUrl: thumbUrl }],
      roles: [],
      clueSources: [],
    }
    const { adapter, previewSourceCalls } = makeHarness(rows, () => review, thumbUrl)
    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => expect(screen.getByRole('button', { name: '看原件' })).toBeVisible())
    fireEvent.click(screen.getByRole('button', { name: '看原件' }))
    const orig = await screen.findByRole('region', { name: '已预热剧本的原件' })
    fireEvent.click(within(orig).getByRole('tab', { name: '原件' }))
    fireEvent.click(within(orig).getByRole('button', { name: '手册' }))

    await waitFor(() => {
      expect(orig.querySelectorAll('img[src="' + thumbUrl + '"]').length).toBeGreaterThanOrEqual(1)
    })
    expect(previewSourceCalls).toHaveLength(0)
  })
})
