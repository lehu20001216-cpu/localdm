import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { isShellSnapshot } from './pc-shell-contract'
import type { PcActionRequest, PcSessionState, PcShellSnapshot, PcTabletState } from './pc-shell-contract'
import type { PcLibraryRow, WebView2Adapter } from './webview2-adapter'

const READY_ROW: PcLibraryRow = {
  key: { packageId: 'pkg-ready-1', packageVersion: '1.0', identity: 'id-ready-1' },
  title: '红庄园迷案',
  playerCount: 6,
  canStart: true,
}

const DRAFT_ROW: PcLibraryRow = {
  key: { packageId: 'pkg-draft-2', packageVersion: '1.0', identity: 'id-draft-2' },
  title: '待准备剧本',
  playerCount: 5,
  canStart: false,
}

function makeAdapter(rows: PcLibraryRow[]): WebView2Adapter {
  return {
    listLibrary: vi.fn().mockResolvedValue(rows),
    previewLibrary: vi.fn().mockResolvedValue({
      key: rows[0].key,
      title: rows[0].title,
      playerCount: rows[0].playerCount,
      canStart: rows[0].canStart,
      materialCount: 8,
      synopsis: '测试简介',
      roles: [],
      phases: [{ title: '开场' }, { title: '搜证' }],
    }),
    getIntroReview: vi.fn().mockResolvedValue({
      key: rows[0].key,
      synopsis: '测试简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [],
      roles: [],
    }),
    command: vi.fn().mockResolvedValue({ accepted: true, command: 'library.select' }),
    previewSourceThumbnail: vi.fn().mockResolvedValue({ url: 'https://thumbs.paletale.local/0000-p1-s760.jpg' }),
  } as unknown as WebView2Adapter
}

function makeTabletState(overrides: Partial<PcTabletState> = {}): PcTabletState {
  return {
    running: true,
    summary: '已启动',
    status: '已开启平板服务',
    error: null,
    localUrl: 'http://192.168.1.10:5189/',
    joinedRoles: [],
    addresses: ['http://192.168.1.10:5189/'],
    selectedAddress: 'http://192.168.1.10:5189/',
    roles: [],
    grantStatus: '',
    adminCount: 1,
    devices: [],
    storyControlMode: 'tablet-primary',
    syncState: 'waiting-tablet',
    syncedStoryTitle: null,
    syncedPhaseTitle: null,
    ...overrides,
  }
}

function makeSessionState(overrides: Partial<PcSessionState> = {}): PcSessionState {
  return {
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
    ...overrides,
  }
}

function makeSnapshot(tablet: PcTabletState | null): PcShellSnapshot {
  return {
    page: 'library',
    session: makeSessionState(),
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
    tablet,
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('PC passive sync contract & library locking', () => {
  it('validates tablet passive sync fields in PcShellSnapshot contract', () => {
    const valid = makeSnapshot(makeTabletState({
      storyControlMode: 'tablet-primary',
      syncState: 'synced',
      syncedStoryTitle: '红庄园迷案',
      syncedPhaseTitle: '搜证阶段',
    }))
    expect(isShellSnapshot(valid)).toBe(true)

    const invalidMode = makeSnapshot({
      ...makeTabletState(),
      storyControlMode: 'invalid-mode' as PcTabletState['storyControlMode'],
    })
    expect(isShellSnapshot(invalidMode)).toBe(false)

    const invalidSyncState = makeSnapshot({
      ...makeTabletState(),
      syncState: 'bogus' as PcTabletState['syncState'],
    })
    expect(isShellSnapshot(invalidSyncState)).toBe(false)
  })

  it('locks library.open and renders waiting-tablet banner when tablet-primary mode is active', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })

    render(
      <ProductionLibrary
        adapter={makeAdapter([READY_ROW])}
        run={run}
        tablet={makeTabletState({ syncState: 'waiting-tablet' })}
        session={makeSessionState()}
      />,
    )

    const banner = await screen.findByTestId('pc-passive-sync-banner')
    expect(banner).toHaveAttribute('data-sync-state', 'waiting-tablet')
    expect(banner).toHaveTextContent('等待平板连接，由平板端发起选本与开局')

    const cta = await screen.findByTestId('shelf-detail-cta')
    expect(cta).toBeDisabled()
    expect(cta).toHaveTextContent('平板主控')

    fireEvent.click(cta)
    expect(sent.some(req => req.command === 'library.open')).toBe(false)
  })

  it('renders waiting-story, preparing, and synced banner states accurately', async () => {
    const run = vi.fn(async () => true)
    const adapter = makeAdapter([READY_ROW])

    const { rerender } = render(
      <ProductionLibrary
        adapter={adapter}
        run={run}
        tablet={makeTabletState({ syncState: 'waiting-story' })}
        session={makeSessionState()}
      />,
    )

    expect(await screen.findByTestId('pc-passive-sync-banner')).toHaveTextContent('平板已连接，等待平板端选择并开启剧本')

    rerender(
      <ProductionLibrary
        adapter={adapter}
        run={run}
        tablet={makeTabletState({ syncState: 'preparing', syncedStoryTitle: '红庄园迷案' })}
        session={makeSessionState({ hasSession: true, state: 'Lobby', title: '红庄园迷案' })}
      />,
    )
    expect(screen.getByTestId('pc-passive-sync-banner')).toHaveTextContent('平板已选剧本，正在准备中：红庄园迷案')

    rerender(
      <ProductionLibrary
        adapter={adapter}
        run={run}
        tablet={makeTabletState({ syncState: 'synced', syncedStoryTitle: '红庄园迷案', syncedPhaseTitle: '搜证阶段' })}
        session={makeSessionState({ hasSession: true, state: 'Playing', title: '红庄园迷案', phaseTitle: '搜证阶段' })}
      />,
    )
    expect(screen.getByTestId('pc-passive-sync-banner')).toHaveTextContent('已同步平板剧本：红庄园迷案 · 搜证阶段')
  })

  it('still allows library.resume for incomplete scripts even when passive-locked', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })

    render(
      <ProductionLibrary
        adapter={makeAdapter([DRAFT_ROW])}
        run={run}
        tablet={makeTabletState({ syncState: 'waiting-story' })}
        session={makeSessionState()}
      />,
    )

    const cta = await screen.findByTestId('shelf-detail-cta')
    expect(cta).not.toBeDisabled()
    expect(cta).toHaveTextContent('继续')

    fireEvent.click(cta)
    await waitFor(() => {
      expect(sent).toContainEqual({ command: 'library.resume', payload: DRAFT_ROW.key })
    })
  })

  it('keeps library.open enabled when tablet is null or pc-local mode', async () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })

    render(
      <ProductionLibrary
        adapter={makeAdapter([READY_ROW])}
        run={run}
        tablet={makeTabletState({ running: false, storyControlMode: 'pc-local', syncState: undefined })}
        session={makeSessionState()}
      />,
    )

    expect(screen.queryByTestId('pc-passive-sync-banner')).not.toBeInTheDocument()
    const cta = await screen.findByTestId('shelf-detail-cta')
    expect(cta).not.toBeDisabled()
    expect(cta).toHaveTextContent('开局')

    fireEvent.click(cta)
    await waitFor(() => {
      expect(sent).toContainEqual({ command: 'library.open', payload: READY_ROW.key })
    })
  })
})
