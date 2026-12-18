import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import type { PcBgmSummary, PcEnvelope, PcErrataDocument, PcImportInventory, PcLibraryRow, PcTransport } from './webview2-adapter'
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

function mountWithInventory(
  importInventory?: PcImportInventory | null,
  extras?: { errataDocuments?: PcErrataDocument[]; bgmSummary?: PcBgmSummary },
) {
  const row: PcLibraryRow = {
    key: { packageId: 'inv-pkg-01', packageVersion: '1.0', identity: 'a'.repeat(64) },
    title: '合成清单剧本',
    playerCount: 6,
    canStart: true,
  }
  let receive: (data: unknown) => void = () => {}
  const transport: PcTransport = {
    send: (msg: PcEnvelope) => {
      queueMicrotask(() => {
        if (msg.command === 'state.get') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: makeSnapshot() })
        } else if (msg.command === 'library.list') {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: [row] })
        } else if (msg.command === 'library.preview') {
          receive({
            version: 1,
            requestId: msg.requestId,
            epoch: msg.epoch,
            revision: msg.revision,
            ok: true,
            data: {
              key: row.key,
              title: row.title,
              playerCount: row.playerCount,
              canStart: row.canStart,
              materialCount: 1,
              synopsis: null,
              roles: [{ name: '甲', description: null }],
              phases: [{ title: '开场' }, { title: '搜证' }],
              ...(importInventory === undefined ? {} : { importInventory }),
              ...(extras?.errataDocuments ? { errataDocuments: extras.errataDocuments } : {}),
              ...(extras?.bgmSummary ? { bgmSummary: extras.bgmSummary } : {}),
            },
          })
        } else {
          receive({ version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data: { accepted: true, command: msg.command } })
        }
      })
    },
    subscribe: listener => {
      receive = listener
      return () => { receive = () => {} }
    },
  }
  const adapter = new WebView2Adapter(transport, { epoch: '11111111-1111-4111-8111-111111111111', revision: 1 })
  return render(<ProductionShell adapter={adapter} />)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('PC 剧本详情页导入清单、BGM 与勘误', () => {
  it('按去向分组展示清单，待定用途、未用到与被排除置顶，展示 BGM 歌单与勘误全文且不含对号箭头符号', async () => {
    mountWithInventory(
      {
        folderFileCount: 6,
        uniqueZipMemberCount: 1,
        entries: [
          { fileName: '组织者手册.pdf', relativePath: '组织者手册/组织者手册.pdf', disposition: 'Handbook', dispositionLabel: '手册', reason: '' },
          { fileName: '背景.jpg', relativePath: '3.开本资料/背景.jpg', disposition: 'CoverCandidate', dispositionLabel: '封面候选', reason: '主海报', duplicateSources: ['3.开本资料/补充包.zip!/重复背景.jpg'] },
          { fileName: '闲置曲.mp3', relativePath: '3.开本资料/BGM/闲置曲.mp3', disposition: 'Audio', dispositionLabel: '音频', reason: '未用到', isUnused: true },
          { fileName: '未知附件.dat', relativePath: '3.开本资料/补充包.zip!/未知附件.dat', disposition: 'Pending', dispositionLabel: '待定用途', reason: '未识别的文件类型，原样保留登记' },
          { fileName: 'thumbs.db', relativePath: 'thumbs.db', disposition: 'Excluded', dispositionLabel: '被排除', reason: '系统杂项文件，已排除' },
        ],
      },
      {
        errataDocuments: [
          { title: '主持勘误', plainText: '第一幕勘误：时间改为21:30。', relativePath: '3.开本资料/主持勘误.docx' },
        ],
        bgmSummary: {
          tracks: [
            { order: 1, title: '序章曲', artist: 'C歌手', matchedAudioPath: '3.开本资料/BGM/C歌手 - 序章曲.mp3', usedInPhases: ['开场'], isUnused: false },
            { order: 2, title: '推理曲', artist: 'B歌手', matchedAudioPath: '3.开本资料/BGM/B歌手 - 推理曲.mp3', usedInPhases: ['搜证'], isUnused: false },
          ],
          unmatchedTrackTitles: [],
        },
      },
    )

    const detailBtn = await screen.findByRole('button', { name: /详情/ })
    fireEvent.click(detailBtn)

    // 概览页直接可见勘误全文
    const errataSection = await screen.findByTestId('errata-section')
    expect(errataSection.textContent).toContain('与手册冲突时以勘误为准')
    expect(errataSection.textContent).toContain('第一幕勘误：时间改为21:30。')

    // BGM 页签纯文字无数量，按歌单序号列出曲名、匹配音频与使用环节
    const bgmTab = await screen.findByRole('tab', { name: 'BGM' })
    expect(bgmTab.textContent?.trim()).toBe('BGM')
    fireEvent.click(bgmTab)
    const bgmPanel = await screen.findByTestId('bgm-panel')
    expect(bgmPanel.textContent).toContain('1. 序章曲 - C歌手')
    expect(bgmPanel.textContent).toContain('3.开本资料/BGM/C歌手 - 序章曲.mp3')
    expect(bgmPanel.textContent).toContain('使用环节：开场')
    expect(bgmPanel.textContent).not.toMatch(/[✓→←›]/)

    // 导入清单页签纯文字无数量，待定用途、未用到、被排除置顶
    const tab = await screen.findByRole('tab', { name: '导入清单' })
    expect(tab.textContent?.trim()).toBe('导入清单')
    fireEvent.click(tab)

    const panel = await screen.findByTestId('inventory-panel')
    await waitFor(() => {
      expect(panel.textContent).toContain('未知附件.dat')
      expect(panel.textContent).toContain('闲置曲.mp3')
      expect(panel.textContent).toContain('thumbs.db')
    })

    const groupTitles = [...panel.querySelectorAll('[data-testid="inventory-group-title"]')].map(el => el.textContent?.trim())
    expect(groupTitles[0]).toBe('待定用途')
    expect(groupTitles[1]).toBe('未用到')
    expect(groupTitles[2]).toBe('被排除')
    expect(panel.textContent).not.toMatch(/[✓→←›]/)
  })

  it('旧包无清单时正常加载并显示「旧版导入，无清单」', async () => {
    mountWithInventory(undefined)

    const detailBtn = await screen.findByRole('button', { name: /详情/ })
    fireEvent.click(detailBtn)

    const tab = await screen.findByRole('tab', { name: '导入清单' })
    fireEvent.click(tab)

    const empty = await screen.findByTestId('inventory-legacy-empty')
    expect(empty.textContent).toContain('旧版导入，无清单')
  })
})
