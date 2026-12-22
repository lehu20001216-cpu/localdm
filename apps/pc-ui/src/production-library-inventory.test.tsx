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
  it('按设计稿展示 BGM 歌单（含缺音频与没用上）、左右分栏导入清单与官方勘误阅读层且不含禁用符号', async () => {
    mountWithInventory(
      {
        folderFileCount: 6,
        uniqueZipMemberCount: 1,
        entries: [
          { fileName: '组织者手册.pdf', relativePath: '组织者手册/组织者手册.pdf', disposition: 'Handbook', dispositionLabel: '手册', reason: '手册说明应隐藏' },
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
            { order: 2, title: '闲置曲', artist: 'B歌手', matchedAudioPath: '3.开本资料/BGM/B歌手 - 闲置曲.mp3', usedInPhases: [], isUnused: true },
            { order: 3, title: '缺失曲', artist: 'A歌手', matchedAudioPath: null, usedInPhases: [], isUnused: true },
          ],
          unmatchedTrackTitles: ['缺失曲'],
        },
      },
    )

    const detailBtn = await screen.findByRole('button', { name: '看原件' })
    fireEvent.click(detailBtn)

    // 概览页只显示「有一份官方勘误」入口按钮，不直接挤压简介
    const errataTrigger = await screen.findByRole('button', { name: /有一份官方勘误/ })
    expect(screen.queryByRole('dialog', { name: '官方勘误' })).toBeNull()
    fireEvent.click(errataTrigger)

    const errataDialog = await screen.findByRole('dialog', { name: '官方勘误' })
    expect(errataDialog.textContent).toContain('和手册不一样的地方，照这份来')
    expect(errataDialog.textContent).toContain('第一幕勘误：时间改为21:30。')
    fireEvent.click(screen.getByRole('button', { name: '看过了' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '官方勘误' })).toBeNull())

    // 音乐页签：曲名、艺人、去向（没用上/环节）、缺音频标记、不含未实现的补上按钮、不含禁用符号
    const bgmTab = await screen.findByRole('tab', { name: '音乐' })
    fireEvent.click(bgmTab)
    const bgmPanel = screen.getByRole('tabpanel')
    expect(bgmPanel.textContent).toContain('序章曲')
    expect(bgmPanel.textContent).toContain('C歌手')
    expect(bgmPanel.textContent).toContain('开场')
    expect(bgmPanel.textContent).not.toContain('3.开本资料/BGM/C歌手 - 序章曲.mp3')
    expect(bgmPanel.textContent).toContain('闲置曲')
    expect(bgmPanel.textContent).toContain('没用上')
    expect(bgmPanel.textContent).toContain('缺失曲')
    expect(bgmPanel.textContent).toContain('缺音频')
    expect(screen.queryByRole('button', { name: /补上/ })).toBeNull()
    expect(bgmPanel.textContent).not.toMatch(/[✓→←›]/)

    // 清单页签：收齐汇总、等你定分组（展开看文件名与原因）、已归类分组展开看文件名与另有副本
    const tab = await screen.findByRole('tab', { name: '清单' })
    fireEvent.click(tab)

    const panel = screen.getByRole('tabpanel')
    expect(panel.textContent).toContain('5 个文件都收了')
    expect(panel.textContent).toContain('2 个等你定')

    // 展开待定用途分组查看文件名与原因
    const pendingBtn = screen.getByRole('button', { name: /待定用途/ })
    fireEvent.click(pendingBtn)
    await waitFor(() => {
      expect(panel.textContent).toContain('未知附件.dat')
      expect(panel.textContent).toContain('未识别的文件类型，原样保留登记')
    })

    // 切到封面候选组：副本显示「另有副本」来源
    const coverBtn = screen.getByRole('button', { name: /封面候选/ })
    fireEvent.click(coverBtn)
    await waitFor(() => {
      expect(panel.textContent).toContain('背景.jpg')
      expect(panel.textContent).toContain('另有副本')
    })
    expect(panel.textContent).not.toMatch(/[✓→←›]/)
  })

  it('BGM 无曲目时显示「这本没有歌单」', async () => {
    mountWithInventory(undefined)

    const detailBtn = await screen.findByRole('button', { name: '看原件' })
    fireEvent.click(detailBtn)

    fireEvent.click(await screen.findByRole('tab', { name: '音乐' }))
    expect(await screen.findByText('这本没有歌单')).toBeVisible()
  })

  it('旧包无清单时正常加载并显示「这本是旧版导入的，没有留下清单」', async () => {
    mountWithInventory(undefined)

    const detailBtn = await screen.findByRole('button', { name: '看原件' })
    fireEvent.click(detailBtn)

    const tab = await screen.findByRole('tab', { name: '清单' })
    fireEvent.click(tab)

    expect(await screen.findByText('这本是旧版导入的，没有留下清单')).toBeVisible()
  })
})
