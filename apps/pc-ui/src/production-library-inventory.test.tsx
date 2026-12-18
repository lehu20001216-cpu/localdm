import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcImportInventory, PcLibraryRow, PcTransport } from './webview2-adapter'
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

function mountWithInventory(importInventory?: PcImportInventory | null) {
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
              phases: [{ title: '开场' }],
              ...(importInventory === undefined ? {} : { importInventory }),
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

describe('PC 剧本详情页导入清单', () => {
  it('按去向分组展示清单，待定用途与被排除置顶，纯文字导航且不含对号箭头符号', async () => {
    mountWithInventory({
      folderFileCount: 5,
      uniqueZipMemberCount: 1,
      entries: [
        { fileName: '组织者手册.pdf', relativePath: '组织者手册/组织者手册.pdf', disposition: 'Handbook', dispositionLabel: '手册', reason: '' },
        { fileName: '背景.jpg', relativePath: '3.开本资料/背景.jpg', disposition: 'CoverCandidate', dispositionLabel: '封面候选', reason: '海报/宣传图，已加入书架封面候选', duplicateSources: ['3.开本资料/补充包.zip!/重复背景.jpg'] },
        { fileName: '未知附件.dat', relativePath: '3.开本资料/补充包.zip!/未知附件.dat', disposition: 'Pending', dispositionLabel: '待定用途', reason: '未识别的文件类型，原样保留登记' },
        { fileName: 'thumbs.db', relativePath: 'thumbs.db', disposition: 'Excluded', dispositionLabel: '被排除', reason: '系统杂项文件，已排除' },
      ],
    })

    const detailBtn = await screen.findByRole('button', { name: /详情/ })
    fireEvent.click(detailBtn)

    const tab = await screen.findByRole('tab', { name: '导入清单' })
    // 导航纯文字，不写数量
    expect(tab.textContent?.trim()).toBe('导入清单')
    fireEvent.click(tab)

    const panel = await screen.findByTestId('inventory-panel')
    await waitFor(() => {
      expect(panel.textContent).toContain('未知附件.dat')
      expect(panel.textContent).toContain('thumbs.db')
      expect(panel.textContent).toContain('背景.jpg')
    })

    const groupTitles = [...panel.querySelectorAll('[data-testid="inventory-group-title"]')].map(el => el.textContent?.trim())
    expect(groupTitles[0]).toBe('待定用途')
    expect(groupTitles[1]).toBe('被排除')

    // 严禁出现对号和箭头符号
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
