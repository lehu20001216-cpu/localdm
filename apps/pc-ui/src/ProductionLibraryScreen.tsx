import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MutableRefObject } from 'react'
import { playUiSound } from './ui-sound'
import {
  computeShelfLayout,
  libraryRowKey,
  pickPersistedSelection,
  readLocalLastPlayed,
  readPersistedSelection,
  recordLocalLastPlayed,
  sortShelfRows,
  writePersistedSelection,
} from './shelf-layout'

// shortcut: 用户 12-19 决定书架一律用书名占位、不显示封面图；要恢复就改回 shelf-layout 的 shelfCoverUrl
const shelfCoverUrl = (url: string | null | undefined): null => (void url, null)
import {
  coverThemeToCssVars,
  deriveCoverSurfaceTheme,
  sampleCoverHexFromImage,
} from './coverTheme'
import { LibraryCoverPicker } from './LibraryCoverPicker'
import { Dialog, DialogContent, DialogTitle } from './components/primitives/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/primitives/tabs'
import bootLogoUrl from './assets/paletale.ico?url'
import type { PcIntroRoleReview, PcIntroSource, PcLibraryIntroReview, PcLibraryPreview, PcLibraryRow } from './webview2-adapter'
import type { WebView2Adapter } from './webview2-adapter'
import type { PcActionRequest, PcSessionState, PcTabletState, PcTabletSyncState } from './pc-shell-contract'
import { usePendingActions } from './usePendingActions'
import {
  getCachedSourceThumbnailUrl,
  getIntroReviewSnapshot,
  setCachedIntroReview,
  useCachedSourcePreview,
} from './useSourceThumbnails'
import './generated/v2-pc.css'

type Run = (request: PcActionRequest) => Promise<boolean>
type DrawerView = 'ov' | 'roles' | 'flow' | 'source' | 'bgm' | 'inventory'

const INVENTORY_GROUP_ORDER = [
  'Pending',
  'Unused',
  'Excluded',
  'CoverCandidate',
  'RolePoster',
  'Errata',
  'BgmTracklist',
  'BgmUsage',
  'ReferenceLink',
  'Audio',
  'Handbook',
  'Role',
  'ClueCard',
] as const

const INVENTORY_GROUP_LABELS: Record<string, string> = {
  Pending: '待定用途',
  Unused: '未用到',
  Excluded: '被排除',
  CoverCandidate: '封面候选',
  RolePoster: '角色海报',
  Errata: '勘误',
  BgmTracklist: 'BGM 歌单',
  BgmUsage: 'BGM 用法',
  ReferenceLink: '参考链接',
  Audio: '音频',
  Handbook: '手册',
  Role: '角色本',
  ClueCard: '线索卡',
}

const cnDigits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function cnNumber(value: number): string {
  if (value <= 10) return cnDigits[value] ?? String(value)
  if (value < 20) return '十' + (cnDigits[value - 10] ?? '')
  return (cnDigits[Math.floor(value / 10)] ?? '') + '十' + (value % 10 ? (cnDigits[value % 10] ?? '') : '')
}

function statusLabel(status: 'confirmed' | 'pending' | 'missing' | undefined) {
  return status === 'confirmed' ? '已公开' : status === 'pending' ? '待确认' : '待确认'
}

const normalizeSearch = (text: string) => text.normalize('NFKC').trim().toLowerCase()

function V2Svg({ path, className = 'i li' }: { path: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: path }} />
    </svg>
  )
}

const ICON_PLUS = '<path d="M5 12h14" /><path d="M12 5v14" />'
const ICON_GRID = '<rect width="7" height="7" x="3" y="3" rx="1" /><rect width="7" height="7" x="14" y="3" rx="1" /><rect width="7" height="7" x="14" y="14" rx="1" /><rect width="7" height="7" x="3" y="14" rx="1" />'
const ICON_BOOK = '<path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />'
const ICON_X = '<path d="M18 6 6 18" /><path d="m6 6 12 12" />'
const ICON_PRV = '<path d="m15 18-6-6 6-6" />'
const ICON_NX2 = '<path d="m9 18 6-6-6-6" />'

const CAROUSEL_OFFSET_RATIOS = [0, 0.845, 1.38, 1.82, 2.16] as const
const CAROUSEL_SCALES = [1, 0.52, 0.42, 0.36, 0.3] as const
const NO_ROWS: readonly PcLibraryRow[] = []
export const CATALOG_LOAD_TIMEOUT_MS = 10_000
export const PREVIEW_LOAD_TIMEOUT_MS = 10_000

export function ProductionLibrary({
  adapter,
  run,
  lastSelectedPackageId,
  lightTheme,
  tablet,
  session,
  resetDetailNonce,
}: {
  adapter: WebView2Adapter
  run: Run
  lastSelectedPackageId?: string | null
  lightTheme?: boolean
  tablet?: PcTabletState | null
  session?: PcSessionState | null
  resetDetailNonce?: number
}) {
  const passiveLocked = Boolean(
    tablet && (tablet.storyControlMode === 'tablet-primary' || (tablet.storyControlMode !== 'pc-local' && tablet.running)),
  )
  const effectiveSyncState: PcTabletSyncState = (() => {
    if (tablet?.syncState) return tablet.syncState
    if (session?.hasSession) {
      return session.state === 'Lobby' || session.state === 'Preparing' ? 'preparing' : 'synced'
    }
    const onlineCount = tablet?.devices?.filter(d => d.online).length ?? 0
    return onlineCount > 0 ? 'waiting-story' : 'waiting-tablet'
  })()
  const syncedStoryTitle = (tablet?.syncedStoryTitle ?? session?.title ?? '').trim()
  const syncedPhaseTitle = (tablet?.syncedPhaseTitle ?? session?.phaseTitle ?? '').trim()
  const passiveSyncMessage = (() => {
    if (!passiveLocked) return null
    switch (effectiveSyncState) {
      case 'synced':
        return syncedStoryTitle
          ? `已同步平板剧本：${syncedStoryTitle}${syncedPhaseTitle ? ` · ${syncedPhaseTitle}` : ''}`
          : '已同步平板当前剧本'
      case 'preparing':
        return syncedStoryTitle
          ? `平板已选剧本，正在准备中：${syncedStoryTitle}`
          : '平板已选剧本，正在准备中'
      case 'waiting-story':
        return '平板已连接，等待平板端选择并开启剧本'
      default:
        return '等待平板连接，由平板端发起选本与开局'
    }
  })()
  // null 表示还没收到有效目录；只有宿主成功返回 [] 才是空书架。
  const [catalog, setRows] = useState<readonly PcLibraryRow[] | null>(null)
  const rows = catalog ?? NO_ROWS
  const [selected, setSelected] = useState<PcLibraryRow | null>(null)
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({})
  const [sampledAccents, setSampledAccents] = useState<Record<string, string | null>>({})
  const allOpener = useRef<HTMLButtonElement | null>(null)
  const [allOpen, setAllOpen] = useState(false)
  const [allQuery, setAllQuery] = useState('')
  const [arrivalKey, setArrivalKey] = useState('')
  const [arrivalFill, setArrivalFill] = useState(0)
  const [arrivalProgress, setArrivalProgress] = useState(0)
  const [arrivalComplete, setArrivalComplete] = useState(false)
  const [arrivalSettled, setArrivalSettled] = useState(false)
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [introReviewCache, setIntroReviewCache] = useState<Record<string, PcLibraryIntroReview>>(() => getIntroReviewSnapshot())
  const [localLastPlayed, setLocalLastPlayed] = useState<Record<string, number>>(() => readLocalLastPlayed())
  const [error, setError] = useState('')
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [catalogFailed, setCatalogFailed] = useState(false)
  const catalogReqRef = useRef(0)
  const catalogTimeoutRef = useRef<number | null>(null)
  const catalogRetryTimerRef = useRef<number | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const previewReqRef = useRef(0)
  const previewTimeoutRef = useRef<number | null>(null)
  const previewRetryTimerRef = useRef<number | null>(null)
  const introRetryTimerRef = useRef<number | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [view, setView] = useState<DrawerView>('ov')
  const [coverOpen, setCoverOpen] = useState(false)
  const [coverHost, setCoverHost] = useState<HTMLDivElement | null>(null)
  const [roleId, setRoleId] = useState<string | null>(null)
  const [flowIndex, setFlowIndex] = useState(0)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const bd1Ref = useRef<HTMLDivElement | null>(null)
  const reelRef = useRef<HTMLDivElement | null>(null)
  const bookRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const prevDeltaRef = useRef<Record<string, number>>({})
  const wheelAtRef = useRef(0)
  const shelfSourceBtnRef = useRef<HTMLButtonElement | null>(null)
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null)
  const drawerTriggerRef = useRef<HTMLElement | null>(null)
  const shouldFocusDrawerRef = useRef(false)
  const shouldReturnDrawerFocusRef = useRef(false)
  const roleCardRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const roleBackBtnRef = useRef<HTMLButtonElement | null>(null)
  const pendingRoleFocusRef = useRef<string | null>(null)
  const shouldFocusRoleDetailRef = useRef(false)
  const sourceTrigger = useRef<HTMLButtonElement | null>(null)
  const [sourceChip, setSourceChip] = useState<SourcePageEntry | null>(null)
  const closeLightboxRef = useRef<(() => void) | null>(null)
  const prevResetNonceRef = useRef(resetDetailNonce ?? 0)
  const timersRef = useRef<number[]>([])

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(callback, delay)
    timersRef.current.push(timer)
    return timer
  }, [])

  useEffect(() => () => { timersRef.current.forEach(window.clearTimeout) }, [])

  const clearCatalogTimers = useCallback(() => {
    if (catalogTimeoutRef.current !== null) {
      window.clearTimeout(catalogTimeoutRef.current)
      catalogTimeoutRef.current = null
    }
    if (catalogRetryTimerRef.current !== null) {
      window.clearTimeout(catalogRetryTimerRef.current)
      catalogRetryTimerRef.current = null
    }
  }, [])

  const clearPreviewTimers = useCallback(() => {
    if (previewTimeoutRef.current !== null) {
      window.clearTimeout(previewTimeoutRef.current)
      previewTimeoutRef.current = null
    }
    if (previewRetryTimerRef.current !== null) {
      window.clearTimeout(previewRetryTimerRef.current)
      previewRetryTimerRef.current = null
    }
    if (introRetryTimerRef.current !== null) {
      window.clearTimeout(introRetryTimerRef.current)
      introRetryTimerRef.current = null
    }
  }, [])

  const loadCatalog = useCallback((attempt = 0) => {
    clearCatalogTimers()
    const seq = attempt === 0 ? ++catalogReqRef.current : catalogReqRef.current
    if (attempt === 0) {
      setError('')
      setLoadingCatalog(true)
    }
    catalogTimeoutRef.current = window.setTimeout(() => {
      if (catalogReqRef.current !== seq) return
      catalogReqRef.current += 1
      catalogTimeoutRef.current = null
      setLoadingCatalog(false)
      setCatalogFailed(true)
      setError('目录读取超时，请重试。')
    }, CATALOG_LOAD_TIMEOUT_MS)
    void adapter.listLibrary().then(list => {
      if (catalogReqRef.current !== seq) return
      clearCatalogTimers()
      const previousCountText = window.sessionStorage.getItem('paletale-pc-library-count')
      const previousCount = previousCountText === null ? null : Number(previousCountText)
      if (previousCount === 0 && list.length === 1) {
        const arrival = (lastSelectedPackageId ? list.find(row => row.key.packageId === lastSelectedPackageId) : undefined) ?? list[0]
        setArrivalKey(libraryRowKey(arrival.key))
        setArrivalFill(0)
        setArrivalProgress(0)
        setArrivalComplete(false)
        setArrivalSettled(false)
      } else {
        setArrivalKey('')
      }
      window.sessionStorage.setItem('paletale-pc-library-count', String(list.length))
      setRows(list)
      setError('')
      setCatalogFailed(false)
      setLoadingCatalog(false)
      if (list.length === 0) { setSelected(null); setDrawerOpen(false); return }
      setSelected(previous => {
        if (previous) {
          const matched = list.find(row => libraryRowKey(row.key) === libraryRowKey(previous.key))
          if (matched) return matched
        }
        const picked = pickPersistedSelection(list, readPersistedSelection(), lastSelectedPackageId)
        if (picked) writePersistedSelection(picked)
        return picked
      })
    }).catch((err: unknown) => {
      if (catalogReqRef.current !== seq) return
      clearCatalogTimers()
      const message = err instanceof Error ? err.message : ''
      if ((message === 'context-changed' || message === 'host-rejected' || message === 'selection-superseded') && attempt < 3) {
        catalogRetryTimerRef.current = window.setTimeout(() => {
          catalogRetryTimerRef.current = null
          if (catalogReqRef.current === seq) loadCatalog(attempt + 1)
        }, 40)
        return
      }
      setLoadingCatalog(false)
      setCatalogFailed(true)
      setError(message === 'timeout' ? '目录读取超时，请重试。' : '目录读取失败，请重试。')
    })
  }, [adapter, clearCatalogTimers, lastSelectedPackageId])

  useEffect(() => {
    loadCatalog()
    return () => {
      catalogReqRef.current += 1
      clearCatalogTimers()
    }
  }, [clearCatalogTimers, loadCatalog])

  useEffect(() => {
    if (!arrivalKey) return
    const fill = schedule(() => setArrivalFill(100), 120)
    const settled = schedule(() => { setArrivalComplete(true); playUiSound('land') }, 1750)
    const progress = schedule(() => setArrivalProgress(72), 1950)
    const done = schedule(() => playUiSound('done'), 4200)
    return () => { window.clearTimeout(fill); window.clearTimeout(settled); window.clearTimeout(progress); window.clearTimeout(done) }
  }, [arrivalKey, schedule])

  const selectedKey = selected ? libraryRowKey(selected.key) : ''
  const { isPending, fireLocked } = usePendingActions()
  const startPending = isPending('library.start')
  const openWizardPending = isPending('wizard.open')
  const preview = selectedKey ? previewCache[selectedKey] ?? null : null
  const introReview = selectedKey ? introReviewCache[selectedKey] ?? null : null

  const loadPreviewForRow = useCallback((row: PcLibraryRow, attempt = 0) => {
    const key = libraryRowKey(row.key)
    if (previewTimeoutRef.current !== null) {
      window.clearTimeout(previewTimeoutRef.current)
      previewTimeoutRef.current = null
    }
    if (previewRetryTimerRef.current !== null) {
      window.clearTimeout(previewRetryTimerRef.current)
      previewRetryTimerRef.current = null
    }
    const seq = attempt === 0 ? ++previewReqRef.current : previewReqRef.current
    if (attempt === 0) {
      setPreviewError('')
      setLoadingPreview(true)
    }
    previewTimeoutRef.current = window.setTimeout(() => {
      if (previewReqRef.current !== seq) return
      previewReqRef.current += 1
      previewTimeoutRef.current = null
      setLoadingPreview(false)
      setPreviewFailed(true)
      setPreviewError('预览读取超时，请重试。')
    }, PREVIEW_LOAD_TIMEOUT_MS)
    void adapter.previewLibrary(row.key).then(data => {
      if (previewReqRef.current !== seq) return
      if (previewTimeoutRef.current !== null) {
        window.clearTimeout(previewTimeoutRef.current)
        previewTimeoutRef.current = null
      }
      setPreviewCache(prev => ({ ...prev, [key]: data }))
      setPreviewError('')
      setPreviewFailed(false)
      setLoadingPreview(false)
    }).catch((err: unknown) => {
      if (previewReqRef.current !== seq) return
      if (previewTimeoutRef.current !== null) {
        window.clearTimeout(previewTimeoutRef.current)
        previewTimeoutRef.current = null
      }
      const message = err instanceof Error ? err.message : ''
      if ((message === 'context-changed' || message === 'host-rejected' || message === 'selection-superseded') && attempt < 3) {
        previewRetryTimerRef.current = window.setTimeout(() => {
          previewRetryTimerRef.current = null
          if (previewReqRef.current === seq) loadPreviewForRow(row, attempt + 1)
        }, 40)
        return
      }
      setLoadingPreview(false)
      setPreviewFailed(true)
      setPreviewError(message === 'timeout' ? '预览读取超时，请重试。' : '预览读取失败，请重试。')
    })
  }, [adapter])

  useEffect(() => {
    if (!selected) {
      previewReqRef.current += 1
      clearPreviewTimers()
      setPreviewError('')
      setPreviewFailed(false)
      setLoadingPreview(false)
      return
    }
    const key = libraryRowKey(selected.key)
    let live = true
    setPreviewFailed(false)
    loadPreviewForRow(selected)
    const loadIntroReview = (attempt = 0) => {
      void adapter.getIntroReview(selected.key)
        .then(review => {
          setCachedIntroReview(key, review)
          if (live) setIntroReviewCache(prev => ({ ...prev, [key]: review }))
        })
        .catch((err: unknown) => {
          if (!live) return
          const message = err instanceof Error ? err.message : ''
          if ((message === 'context-changed' || message === 'selection-superseded') && attempt < 3) {
            introRetryTimerRef.current = window.setTimeout(() => {
              introRetryTimerRef.current = null
              if (live) loadIntroReview(attempt + 1)
            }, 40)
            return
          }
          /* 旧宿主未实现 intro-review 时静默降级 */
        })
    }
    loadIntroReview()
    return () => {
      live = false
      previewReqRef.current += 1
      clearPreviewTimers()
    }
  }, [adapter, clearPreviewTimers, loadPreviewForRow, selected])

  const displayedRows = useMemo(
    () => sortShelfRows(rows, rows.length > 4, localLastPlayed),
    [rows, localLastPlayed],
  )
  const empty = displayedRows.length === 0 || (Boolean(arrivalKey) && !arrivalSettled)
  const selIndex = useMemo(() => {
    if (!selectedKey || displayedRows.length === 0) return 0
    const idx = displayedRows.findIndex(r => libraryRowKey(r.key) === selectedKey)
    return idx >= 0 ? idx : 0
  }, [displayedRows, selectedKey])

  const selectBook = useCallback((row: PcLibraryRow) => {
    setError('')
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    const nextKey = libraryRowKey(row.key)
    const isSameSelection = selectedKey === nextKey
    if (!isSameSelection) {
      setSelected({ ...row })
      setView('ov')
      setCoverOpen(false)
      setRoleId(null)
      setFlowIndex(0)
      writePersistedSelection(row)
      void adapter.command({ command: 'library.select', payload: row.key }).catch(() => {})
    }
  }, [adapter, selectedKey])

  const openDrawer = useCallback((trigger?: HTMLElement | null) => {
    drawerTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    shouldFocusDrawerRef.current = true
    setDrawerOpen(true)
    playUiSound('tap')
  }, [])

  function openArrivedBook(trigger?: HTMLElement | null) {
    const row = rows.find(item => libraryRowKey(item.key) === arrivalKey)
    if (!row) return
    setArrivalSettled(true)
    selectBook(row)
    openDrawer(trigger)
  }

  const closeDrawer = useCallback((returnFocus = true) => {
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    shouldReturnDrawerFocusRef.current = returnFocus
    setDrawerOpen(false)
    setSourceChip(null)
    setView('ov')
    setCoverOpen(false)
    setRoleId(null)
  }, [])

  function changeView(next: DrawerView) {
    if (next === view) return
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    setView(next)
    setCoverOpen(false)
    if (next !== 'roles') setRoleId(null)
    if (bd1Ref.current) bd1Ref.current.scrollTop = 0
    playUiSound('tap')
  }

  async function confirmIntro(kind: 'synopsis' | 'role', targetRoleId: string, text: string, clearImage = false) {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.confirmIntro({ package: selected.key, kind, roleId: targetRoleId, text, clearImage })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
    void adapter.previewLibrary(selected.key).then(refreshed => {
      setPreviewCache(prev => ({ ...prev, [key]: refreshed }))
    }).catch(() => {})
  }

  function openSource(category: string, source: PcIntroSource, trigger: HTMLButtonElement) {
    sourceTrigger.current = trigger
    setSourceChip({ category, source })
    playUiSound('land')
  }

  const closeSource = useCallback(() => {
    setSourceChip(null)
    sourceTrigger.current?.focus({ preventScroll: true })
    sourceTrigger.current = null
  }, [])

  const previewSource = useCachedSourcePreview(adapter, selected, selectedKey, drawerOpen)

  const roleList = useMemo(() => {
    if (introReview) return introReview.roles.map((role, index) => ({ id: role.roleId, name: role.displayName, sub: statusLabel(role.status), review: role as PcIntroRoleReview, index }))
    return (preview?.roles ?? []).map((role, index) => ({
      id: role.name,
      name: role.name,
      sub: role.description ? '公开简介已备' : '暂无公开介绍',
      review: undefined as PcIntroRoleReview | undefined,
      index,
    }))
  }, [introReview, preview])
  const activeRole = roleId ? roleList.find(role => role.id === roleId) ?? null : null
  const pages = useMemo(() => sourcePages(introReview), [introReview])

  function openRole(role: { id: string }) {
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = true
    setRoleId(role.id)
    playUiSound('tap')
  }

  const closeRole = useCallback(() => {
    const key = roleId
    if (!key) return
    pendingRoleFocusRef.current = key
    setRoleId(null)
    playUiSound('tap')
  }, [roleId])

  useEffect(() => {
    if (drawerOpen) {
      if (!shouldFocusDrawerRef.current) return
      shouldFocusDrawerRef.current = false
      drawerCloseRef.current?.focus()
      return
    }
    if (!shouldReturnDrawerFocusRef.current) return
    shouldReturnDrawerFocusRef.current = false
    const target = drawerTriggerRef.current
    drawerTriggerRef.current = null
    if (target && target.isConnected && !target.closest('[inert]')) {
      target.focus()
      return
    }
    if (shelfSourceBtnRef.current && shelfSourceBtnRef.current.isConnected) {
      shelfSourceBtnRef.current.focus()
      return
    }
    if (selectedKey) bookRefs.current[selectedKey]?.focus()
  }, [drawerOpen, selectedKey])

  useEffect(() => {
    if (!drawerOpen || view !== 'roles') return
    if (roleId) {
      if (!shouldFocusRoleDetailRef.current) return
      shouldFocusRoleDetailRef.current = false
      roleBackBtnRef.current?.focus()
      return
    }
    if (pendingRoleFocusRef.current) {
      const targetKey = pendingRoleFocusRef.current
      pendingRoleFocusRef.current = null
      roleCardRefs.current[targetKey]?.focus()
    }
  }, [drawerOpen, view, roleId])

  useEffect(() => {
    if (!allOpen && allOpener.current) {
      allOpener.current.focus({ preventScroll: true })
      allOpener.current = null
    }
  }, [allOpen])

  useEffect(() => {
    const nextNonce = resetDetailNonce ?? 0
    if (nextNonce === prevResetNonceRef.current) return
    prevResetNonceRef.current = nextNonce
    if (allOpen) setAllOpen(false)
    if (drawerOpen) closeDrawer(false)
  }, [resetDetailNonce, allOpen, drawerOpen, closeDrawer])

  useEffect(() => {
    if (empty || !selected || !drawerOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || allOpen) return
      if (closeLightboxRef.current) return
      if (view === 'roles' && roleId) {
        event.preventDefault()
        closeRole()
        return
      }
      event.preventDefault()
      closeDrawer(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [empty, selected, drawerOpen, allOpen, view, roleId, closeRole, closeDrawer])

  useEffect(() => {
    const reel = reelRef.current
    if (empty || !reel || allOpen || drawerOpen || displayedRows.length <= 1) return
    const onWheel = (event: WheelEvent) => {
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!horizontal && !event.shiftKey) return
      const delta = horizontal ? event.deltaX : event.deltaY
      if (Math.abs(delta) < 8) return
      event.preventDefault()
      const now = performance.now()
      if (now - wheelAtRef.current < 220) return
      wheelAtRef.current = now
      const n = displayedRows.length
      const nextIdx = (selIndex + (delta > 0 ? 1 : n - 1)) % n
      const next = displayedRows[nextIdx]
      if (next) selectBook(next)
    }
    reel.addEventListener('wheel', onWheel, { passive: false })
    return () => reel.removeEventListener('wheel', onWheel)
  }, [empty, allOpen, drawerOpen, displayedRows, selIndex, selectBook])

  function handleBookKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const count = displayedRows.length
    if (count === 0) return
    if (event.key === 'Enter') {
      event.preventDefault()
      const current = displayedRows[index]
      if (current) {
        selectBook(current)
        openDrawer(event.currentTarget)
      }
      return
    }
    // 新书架是单排；键盘仍按旧书架每排容量做上下跳转。
    const stage = reelRef.current
    const { per } = computeShelfLayout(stage?.clientWidth || 1200, stage?.clientHeight || 560, count, { topInset: 0, bottomInset: 0 })
    const target = {
      ArrowUp: index - per,
      ArrowDown: index + per,
      ArrowRight: Math.min(count - 1, index + 1),
      ArrowLeft: Math.max(0, index - 1),
      Home: 0,
      End: count - 1,
    }[event.key]
    if (target === undefined || target === index || target < 0 || target >= count) return
    event.preventDefault()
    const next = displayedRows[target]
    if (next) {
      selectBook(next)
      const key = libraryRowKey(next.key)
      requestAnimationFrame(() => bookRefs.current[key]?.focus({ preventScroll: true }))
    }
  }

  function startOrContinue(row: PcLibraryRow) {
    if (!row.canStart) {
      fireLocked('library.start', () => run({ command: 'library.resume', payload: row.key }))
      return
    }
    if (passiveLocked) {
      return
    }
    fireLocked('library.start', () => {
      setLocalLastPlayed(recordLocalLastPlayed(row.key.packageId))
      return run({ command: 'library.open', payload: row.key })
    })
  }

  function renderCover(row: PcLibraryRow) {
    const key = libraryRowKey(row.key)
    const url = shelfCoverUrl(row.coverUrl)
    const accent = row.accentColor && /^#[a-f0-9]{6}$/i.test(row.accentColor) ? row.accentColor : null
    if (url && !failedCovers[key]) {
      return (
        <span className="pic">
          <img
            src={url}
            alt=""
            draggable={false}
            ref={el => {
              if (el && el.complete && el.naturalWidth > 0 && !accent && sampledAccents[key] === undefined) {
                const sampled = sampleCoverHexFromImage(el)
                setSampledAccents(prev => (prev[key] === undefined ? { ...prev, [key]: sampled } : prev))
              }
            }}
            onLoad={event => {
              if (!accent && sampledAccents[key] === undefined) {
                const sampled = sampleCoverHexFromImage(event.currentTarget)
                setSampledAccents(prev => (prev[key] === undefined ? { ...prev, [key]: sampled } : prev))
              }
            }}
            onError={() => setFailedCovers(prev => ({ ...prev, [key]: true }))}
          />
        </span>
      )
    }
    const chars = Math.max(1, [...row.title].length)
    return (
      <span className="pic">
        <span
          className="nc"
          data-gl={accent ? undefined : '0'}
          style={accent ? ({ '--c': accent } as CSSProperties) : undefined}
        >
          <b style={{ fontSize: `${Math.min(30, 112 / chars)}cqw` }}>{row.title}</b>
        </span>
      </span>
    )
  }

  const arrivingRow = arrivalKey ? rows.find(item => libraryRowKey(item.key) === arrivalKey) ?? selected : selected
  const activeAccent = selected?.accentColor && /^#[a-f0-9]{6}$/i.test(selected.accentColor) ? selected.accentColor : null
  const selectedKeyForSurface = selected ? libraryRowKey(selected.key) : ''
  const selectedCoverUrl = selected ? shelfCoverUrl(selected.coverUrl) : null
  const selectedCoverFailed = Boolean(selectedCoverUrl && failedCovers[selectedKeyForSurface])
  const sampledAccent = selectedKeyForSurface ? sampledAccents[selectedKeyForSurface] ?? null : null
  const resolvedAccent = activeAccent ?? sampledAccent
  // 无封面、封面加载失败或原画取不出有效主色时，统一回退到第二版默认语义底色，避免出现杂色/酒红光斑。
  const useFallbackSurface = rows.length === 0 || !selected || selectedCoverFailed || !resolvedAccent
  const isLightMode = lightTheme ?? (typeof document !== 'undefined'
    && (document.documentElement.dataset.theme === 'light'
      || Boolean(document.getElementById('dm-v2')?.classList.contains('day'))))
  const coverTheme = !useFallbackSurface && resolvedAccent ? deriveCoverSurfaceTheme(resolvedAccent) : null
  const coverCssVars = coverTheme ? coverThemeToCssVars(coverTheme, isLightMode) : null
  const viewportStyle = (coverCssVars ?? (!useFallbackSurface && resolvedAccent ? { '--glow': resolvedAccent } : {})) as CSSProperties

  useLayoutEffect(() => {
    const shell = viewportRef.current?.closest('.app-shell') as HTMLElement | null
    if (!shell) return
    const frame = shell.closest('.v2-viewport-frame') as HTMLElement | null
    const managedProps = ['--bg', '--pop', '--veil', '--glow', '--v2-cover-acc-night', '--v2-cover-acc-day', '--on'] as const
    const activeVars = coverCssVars ?? (!useFallbackSurface && resolvedAccent ? { '--glow': resolvedAccent } : null)
    for (const prop of managedProps) {
      const val = activeVars?.[prop]
      if (val) {
        shell.style.setProperty(prop, val)
        frame?.style.setProperty(prop, val)
      } else {
        shell.style.removeProperty(prop)
        frame?.style.removeProperty(prop)
      }
    }
    return () => {
      for (const prop of managedProps) {
        shell.style.removeProperty(prop)
        frame?.style.removeProperty(prop)
      }
    }
  }, [coverCssVars, useFallbackSurface, resolvedAccent])

  const needle = normalizeSearch(allQuery)
  const allMatches = useMemo(
    () => displayedRows.map((row, index) => ({ row, index })).filter(({ row }) => normalizeSearch(row.title).includes(needle)),
    [displayedRows, needle],
  )

  const readinessLabel = selected?.readinessSummary?.trim() || '准备未完成'
  const readinessBlockers = !selected || selected.canStart
    ? []
    : (preview?.readinessBlockers?.filter(item => item.trim().length > 0) ?? []).length > 0
      ? preview!.readinessBlockers!.filter(item => item.trim().length > 0)
      : [readinessLabel]

  const drawerSubtitle = view === 'source'
    ? '原件源页 · 按分类浏览'
    : [
        `${selected ? cnNumber(selected.playerCount) : ''}人`,
        preview?.phases.length ? `${cnNumber(preview.phases.length)}环` : null,
        selected?.canStart ? null : readinessLabel,
      ].filter(Boolean).join('　')

  const factsText = selected
    ? selected.canStart
      ? `${cnNumber(selected.playerCount)}人${preview?.phases.length ? `，${cnNumber(preview.phases.length)}环` : ''}`
      : `${cnNumber(selected.playerCount)}人，${readinessLabel}`
    : ''

  const currentPhase = preview?.phases[flowIndex] ?? preview?.phases[0] ?? null
  const synopsisSources = introReview?.synopsisSources ?? []

  if (catalog === null) {
    return (
      <div ref={viewportRef} className="sc on v2-pc-viewport v2-boot" style={{ height: '100%' }} data-testid="production-library">
        <div className="bd" aria-hidden="true" />
        <div className="bt0" role={error ? 'alert' : 'status'}>
          <div className="lg0"><img src={bootLogoUrl} alt="" /></div>
          <h1>{error || '正在连接宿主服务'}</h1>
          {(error || catalogFailed) && (
            <button
              type="button"
              className="tx on"
              disabled={loadingCatalog}
              aria-busy={loadingCatalog || undefined}
              onClick={() => loadCatalog()}
            >
              {loadingCatalog ? '正在读取…' : '重新读取目录'}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={viewportRef}
      className={'sc on v2-pc-viewport' + (drawerOpen && !empty ? ' open' : '')}
      data-gl={!empty && !useFallbackSurface ? String(selIndex % 7) : '0'}
      data-fallback={useFallbackSurface ? 'true' : undefined}
      style={viewportStyle}
      data-testid="production-library"
    >
      <div className="bd" aria-hidden="true" />
      {passiveSyncMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="pc-passive-sync-banner"
          data-sync-state={effectiveSyncState}
          style={{
            position: 'absolute',
            top: 16,
            left: '50%',
            // 深色底：提示永远不直接压在封面图上
            background: 'color-mix(in srgb, var(--v2-mask-solid) 62%, transparent)',
            transform: 'translateX(-50%)',
            zIndex: 12,
            maxWidth: 'calc(100% - 48px)',
            padding: '4px 14px',
            borderRadius: 999,
            fontSize: 12,
            lineHeight: 1.4,
            textAlign: 'center',
            opacity: 0.9,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          <span>{passiveSyncMessage}</span>
        </div>
      )}
      {(error || previewError || (previewFailed && loadingPreview)) && (
        <div role={error || previewError ? 'alert' : 'status'} className="v2-lib-error">
          <span>{error || previewError || '正在重新读取预览…'}</span>
          {selected && (previewError || (previewFailed && loadingPreview)) && (
            <button
              type="button"
              className="v2-lib-error-retry"
              disabled={loadingPreview}
              aria-busy={loadingPreview || undefined}
              onClick={() => loadPreviewForRow(selected)}
            >
              {loadingPreview ? '正在读取…' : '重试'}
            </button>
          )}
        </div>
      )}

        {empty ? (
          <div className="none" data-testid="shelf-empty">
            {arrivalKey ? (
              <div className={'slot' + (arrivalComplete ? ' filled prog' : ' filling')} aria-hidden={false}>
                <div
                  className="book-body"
                  role="button"
                  tabIndex={0}
                  aria-label={`${arrivingRow?.title ?? '新剧本'}，打开剧本详情`}
                  style={{ '--fh': `${arrivalFill}%` } as CSSProperties}
                  onClick={event => openArrivedBook(event.currentTarget)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openArrivedBook(event.currentTarget)
                    }
                  }}
                >
                  <span className="bt">{arrivingRow?.title ?? '新剧本'}</span>
                </div>
                <div className="bprog"><i style={{ '--pw': `${arrivalProgress}%` } as CSSProperties} /></div>
              </div>
            ) : (
              <div className="slot" aria-hidden="true">
                <V2Svg path={ICON_PLUS} className="i li" />
              </div>
            )}
            <h1 data-testid="shelf-empty-title">架上还空着</h1>
            <button
              type="button"
              className="cta"
              data-testid="shelf-empty-cta"
              aria-label="导入剧本"
              disabled={openWizardPending}
              aria-busy={openWizardPending || undefined}
              onClick={() => fireLocked('wizard.open', () => run({ command: 'wizard.open', payload: {} }))}
            >
              导入
            </button>
          </div>
        ) : (
          <>
            {selected && (() => {
              const titleChars = [...selected.title]
              const ttlFs = Math.min(160, 490 / Math.max(1, titleChars.length) / 1.1)
              return (
                <div id="tt">
                  <h1
                    className="ttl"
                    title={selected.title}
                    style={{ fontSize: ttlFs }}
                  >
                    {titleChars.map((ch, k) => (
                      <span key={`${selectedKey}-${k}`} style={{ animationDelay: `${k * 60}ms` }}>{ch}</span>
                    ))}
                  </h1>
                </div>
              )
            })()}

            <div
              ref={reelRef}
              className="reel"
              role="listbox"
              aria-label="剧本架"
              data-testid="shelf"
            >
              {displayedRows.map((row, index) => {
                const key = libraryRowKey(row.key)
                const isSelected = index === selIndex
                const n = displayedRows.length
                let d = index - selIndex
                if (n >= 4) {
                  d = ((d % n) + n) % n
                  if (d > n / 2) d -= n
                }
                const prevD = prevDeltaRef.current[key] ?? d
                prevDeltaRef.current[key] = d
                const jump = Math.abs(prevD - d) > 3
                const a = Math.min(4, Math.abs(d))
                const offsetRatio = Math.sign(d) * CAROUSEL_OFFSET_RATIOS[a]
                const sc = CAROUSEL_SCALES[a]
                const url = shelfCoverUrl(row.coverUrl)
                const accent = row.accentColor && /^#[a-f0-9]{6}$/i.test(row.accentColor) ? row.accentColor : null
                const coverKind = url ? 'image' : accent ? 'accent' : 'tone'

                return (
                  <button
                    key={key}
                    ref={el => { bookRefs.current[key] = el }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={'cv book' + (isSelected ? ' on' : '')}
                    data-testid={`shelf-book-${index + 1}`}
                    data-package-id={row.key.packageId}
                    data-cover={coverKind}
                    data-book-tone={coverKind === 'tone' ? String(index % 6) : undefined}
                    aria-label={`${row.title}，${row.playerCount} 人${row.canStart ? '' : '，准备未完成'}`}
                    tabIndex={isSelected ? 0 : -1}
                    style={{
                      ...(url ? { '--book-cover-image': 'url("' + url + '")' } : accent ? { '--book-accent': accent } : {}),
                      transform: `translateX(calc(${offsetRatio} * var(--v2-cv-w, 380px))) scale(${sc})`,
                      opacity: a > 3 ? 0 : 1,
                      pointerEvents: a > 3 ? 'none' : undefined,
                      zIndex: 9 - a,
                      transition: jump ? 'none' : undefined,
                    }}
                    onClick={() => selectBook(row)}
                    onKeyDown={event => handleBookKeyDown(event, index)}
                  >
                    {renderCover(row)}
                    <em>{row.title}</em>
                  </button>
                )
              })}
            </div>

            <div className="facts" id="ft" data-testid="shelf-scene-details">{factsText}</div>

            {selected && (
              <div className="go">
                <button
                  type="button"
                  className="rg"
                  aria-label="全部剧本"
                  onClick={event => { allOpener.current = event.currentTarget; setAllQuery(''); setAllOpen(true); playUiSound('tap') }}
                >
                  <span className="o"><V2Svg path={ICON_GRID} /></span>
                  全部
                </button>
                <button
                  ref={shelfSourceBtnRef}
                  type="button"
                  className="rg"
                  data-testid="shelf-detail-source"
                  onClick={event => openDrawer(event.currentTarget)}
                >
                  <span className="o"><V2Svg path={ICON_BOOK} /></span>
                  看详情
                </button>
                <button
                  type="button"
                  className={`cta${selected.canStart && passiveLocked ? ' cta-passive' : ''}`}
                  id="gocta"
                  data-testid="shelf-detail-cta"
                  aria-label={selected.canStart ? (passiveLocked ? '平板主控，由平板端选本开局' : '开局') : '继续准备'}
                  title={selected.canStart && passiveLocked ? '由平板端选本开局，PC 端自动跟随同步' : undefined}
                  disabled={startPending || (passiveLocked && selected.canStart)}
                  aria-busy={startPending || undefined}
                  onClick={() => startOrContinue(selected)}
                >
                  {selected.canStart ? (passiveLocked ? '平板主控' : '开局') : '继续'}
                </button>
              </div>
            )}
          </>
        )}

      <Dialog modal={false} open={allOpen} onOpenChange={open => { if (!open) setAllOpen(false) }}>
        <DialogContent
          unstyled
          hideOverlay
          showCloseButton={false}
          container={viewportRef.current}
          className="all"
          aria-label="全部剧本"
          aria-describedby={undefined}
          onClick={event => { if (event.target === event.currentTarget) setAllOpen(false) }}
        >
          <DialogTitle className="sr-only">全部剧本</DialogTitle>
          <div className="hd">
            <input
              id="fq"
              type="search"
              aria-label="找剧本"
              placeholder="找剧本"
              autoFocus
              value={allQuery}
              onChange={event => setAllQuery(event.target.value)}
            />
            <button
              type="button"
              className="rg"
              aria-label="收起全部剧本"
              onClick={() => setAllOpen(false)}
            >
              <span className="o"><V2Svg path={ICON_X} /></span>
            </button>
          </div>
          {allMatches.length === 0 ? (
            <p className="gd-empty" role="status">没找到符合条件的剧本</p>
          ) : (
            <ul className="gd" aria-label="剧本列表">
              {allMatches.map(({ row }) => {
                const key = libraryRowKey(row.key)
                return (
                  <li key={key}>
                    <button
                      type="button"
                      data-n={row.title}
                      aria-label={`${row.title}，${row.playerCount} 人${row.canStart ? '' : '，准备未完成'}`}
                      aria-pressed={key === selectedKey}
                      onClick={() => { selectBook(row); setAllOpen(false) }}
                    >
                      {renderCover(row)}
                      {row.title}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      {!empty && selected && drawerOpen && (
        <div
          className="v2-dt-backdrop"
          data-state="open"
          role="region"
          aria-label={`${selected.title} — 剧本详情`}
          data-testid="shelf-detail"
        >
            <div className="bd" aria-hidden="true" />
            <div className="v2-pc-stage">
              <Tabs
                unstyled
                className="dt"
                value={view === 'source' ? '' : view}
                onValueChange={next => { if (next) changeView(next as DrawerView) }}
              >
                <div className="dt-aside">
                  <div className="cover">{renderCover(selected)}</div>
                  <h2 className="nm0" data-testid="shelf-detail-title" title={selected.title}>{selected.title}</h2>
                  <p className="fa" data-testid="shelf-detail-meta">{drawerSubtitle}</p>
                  {selected.canStart && (
                    <div className="cve cover-picker-row" data-testid="shelf-cover-picker">
                      <LibraryCoverPicker
                        key={selectedKey}
                        adapter={adapter}
                        book={selected.key}
                        host={coverHost}
                        open={coverOpen}
                        onOpenChange={setCoverOpen}
                        onChange={choice => {
                          const update = (row: PcLibraryRow) => libraryRowKey(row.key) === selectedKey
                            ? { ...row, coverUrl: choice.coverUrl, accentColor: choice.accentColor }
                            : row
                          setRows(previous => previous?.map(update) ?? null)
                          setSelected(previous => previous && update(previous))
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="dt-head">
                  <div className="tabs">
                    <TabsList unstyled aria-label="剧本详情分区" style={{ display: 'contents' }}>
                      <TabsTrigger unstyled value="ov" className={view === 'ov' ? 'on' : ''} onClick={() => changeView('ov')}>概览</TabsTrigger>
                      <TabsTrigger unstyled value="roles" className={view === 'roles' ? 'on' : ''} onClick={() => changeView('roles')}>角色</TabsTrigger>
                      <TabsTrigger unstyled value="flow" className={view === 'flow' ? 'on' : ''} onClick={() => changeView('flow')}>流程</TabsTrigger>
                      <TabsTrigger unstyled value="bgm" className={view === 'bgm' ? 'on' : ''} onClick={() => changeView('bgm')}>BGM</TabsTrigger>
                      <TabsTrigger unstyled value="inventory" className={view === 'inventory' ? 'on' : ''} onClick={() => changeView('inventory')}>导入清单</TabsTrigger>
                    </TabsList>
                    <button
                      type="button"
                      id="preview-seg-source"
                      aria-controls="preview-panel-source"
                      aria-pressed={view === 'source'}
                      aria-label={view === 'source' ? '原件，返回剧本详情' : '查看原件源页'}
                      className={view === 'source' ? 'on' : ''}
                      onClick={() => changeView(view === 'source' ? 'ov' : 'source')}
                    >
                      原件
                    </button>
                  </div>

                  <div className="bk">
                    <button
                      ref={drawerCloseRef}
                      type="button"
                      className="ib"
                      aria-label="收起详情"
                      onClick={() => closeDrawer(true)}
                    >
                      <V2Svg path={ICON_X} />
                    </button>
                  </div>
                </div>

                <div ref={bd1Ref} className={'bd1 sb' + (coverOpen ? ' is-cover' : '')}>
                  <div className="cover-panel" ref={setCoverHost} />
                  <TabsContent
                    unstyled
                    forceMount
                    value="ov"
                    className="dt-pane"
                    data-pane="ov"
                    aria-hidden={view !== 'ov'}
                    inert={view !== 'ov'}
                  >
                    {!selected.canStart && readinessBlockers.length > 0 && (
                      <section className="v2-readiness-banner" data-testid="readiness-blockers" aria-label="待完成准备项">
                        <div className="v2-readiness-head">
                          <span className="v2-readiness-dot" aria-hidden="true" />
                          <span>尚有准备项待完成</span>
                        </div>
                        <ul className="v2-readiness-list">
                          {readinessBlockers.map((blocker, idx) => (
                            <li key={`${idx}-${blocker}`}>{blocker}</li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <IntroCard
                      key={`${selectedKey}:synopsis`}
                      label="剧本简介"
                      status={introReview?.synopsisStatus}
                      text={introReview?.synopsisText ?? preview?.synopsis ?? ''}
                      emptyText="暂无已授权简介"
                      sources={synopsisSources}
                      onPreview={previewSource}
                      openSource={(source, trigger) => openSource('公开资料', source, trigger)}
                      onConfirm={text => confirmIntro('synopsis', '', text)}
                      testId="synopsis"
                    />
                    {preview?.errataDocuments && preview.errataDocuments.length > 0 && (
                      <section className="v2-errata-box" data-testid="errata-section">
                        <h3>官方勘误</h3>
                        <p className="v2-errata-note">与手册冲突时以勘误为准</p>
                        {preview.errataDocuments.map(doc => (
                          <article key={doc.relativePath} className="v2-errata-doc" data-testid="errata-doc">
                            <h4>{doc.title}</h4>
                            <pre className="v2-errata-text">{doc.plainText}</pre>
                          </article>
                        ))}
                      </section>
                    )}
                    {roleList.length > 0 && (
                      <div className="six">
                        {roleList.map(role => (
                          <button
                            key={role.id}
                            type="button"
                            onClick={() => { setView('roles'); openRole(role) }}
                          >
                            {role.review?.imageUrl ? <img src={role.review.imageUrl} alt="" /> : <span className="av-fallback">{[...role.name][0] ?? '角'}</span>}
                            <span>{role.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent
                    unstyled
                    forceMount
                    value="roles"
                    className="dt-pane"
                    data-pane="roles"
                    aria-hidden={view !== 'roles'}
                    inert={view !== 'roles'}
                  >
                    <div className="rgrid rls" aria-hidden={Boolean(activeRole)} inert={Boolean(activeRole)} hidden={Boolean(activeRole)}>
                      {roleList.length === 0 ? (
                        <p className="gd-empty">暂无已确认的角色资料</p>
                      ) : (
                        roleList.map(role => (
                          <button
                            key={role.id}
                            ref={el => { roleCardRefs.current[role.id] = el }}
                            type="button"
                            onClick={() => openRole(role)}
                          >
                            {role.review?.imageUrl ? <img src={role.review.imageUrl} alt="" /> : null}
                            <b>{role.name}</b>
                            {role.review?.status !== 'confirmed' && <em>{role.sub}</em>}
                          </button>
                        ))
                      )}
                    </div>
                    <div className="rdetail rl1" aria-hidden={!activeRole} inert={!activeRole} hidden={!activeRole}>
                      <div className="rl1-art">
                        {activeRole?.review?.imageUrl ? <img src={activeRole.review.imageUrl} alt="" /> : <span>{[...(activeRole?.name ?? '')][0] ?? ''}</span>}
                      </div>
                      <div>
                        <h2>{activeRole?.name ?? ''}</h2>
                        {activeRole && (
                          <IntroCard
                            key={`${selectedKey}:role:${activeRole.id}`}
                            label="公开角色介绍"
                            status={activeRole.review?.status}
                            text={activeRole.review?.description ?? ''}
                            emptyText="暂无已授权介绍"
                            sources={activeRole.review?.sources ?? []}
                            onPreview={previewSource}
                            openSource={(source, trigger) => openSource('角色本', source, trigger)}
                            onConfirm={(text, clearImage) => confirmIntro('role', activeRole.id, text, clearImage)}
                            hasImage={Boolean(activeRole.review?.imageUrl)}
                            testId="role"
                          />
                        )}
                        <div className="sta">
                          <span className="g" />
                          <button ref={roleBackBtnRef} type="button" className="tx" onClick={closeRole}>全部角色</button>
                        </div>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent
                    unstyled
                    forceMount
                    value="flow"
                    className="dt-pane"
                    data-pane="flow"
                    aria-hidden={view !== 'flow'}
                    inert={view !== 'flow'}
                  >
                    {preview?.phases.length ? (
                      <div className="fl1">
                        <ol className="sb">
                          {preview.phases.map((phase, index) => (
                            <li
                              key={`${phase.title}-${index}`}
                              className={index === flowIndex ? 'n' : ''}
                              data-testid="preview-phase"
                            >
                              <button
                                type="button"
                                aria-current={index === flowIndex ? 'step' : undefined}
                                onClick={() => setFlowIndex(index)}
                              >
                                <em>{cnNumber(index + 1)}</em>
                                <span>{phase.title}</span>
                              </button>
                            </li>
                          ))}
                        </ol>
                        <div>
                          <h2>{currentPhase?.title ?? ''}</h2>
                          <p>第 {flowIndex + 1} 环</p>
                        </div>
                      </div>
                    ) : (
                      <p className="gd-empty">暂无已确认的流程资料</p>
                    )}
                  </TabsContent>

                  <TabsContent
                    unstyled
                    forceMount
                    value="bgm"
                    className="dt-pane"
                    data-pane="bgm"
                    data-testid="bgm-panel"
                    aria-hidden={view !== 'bgm'}
                    inert={view !== 'bgm'}
                  >
                    {!preview?.bgmSummary || preview.bgmSummary.tracks.length === 0 ? (
                      <p className="gd-empty" data-testid="bgm-empty">未登记官方歌单</p>
                    ) : (
                      <div className="v2-bgm-list" data-testid="bgm-track-list">
                        <ol className="v2-inventory-rows">
                          {preview.bgmSummary.tracks.map(track => (
                            <li key={track.order} className="v2-inventory-row" data-testid={`bgm-track-${track.order}`}>
                              <div className="v2-inventory-row-main">
                                <span className="v2-inventory-name">
                                  {track.order}. {track.title}{track.artist ? ` - ${track.artist}` : ''}
                                </span>
                                <span className="v2-inventory-tag">
                                  {!track.matchedAudioPath ? '未匹配音频' : track.isUnused ? '未用到' : '已排程'}
                                </span>
                              </div>
                              <div className="v2-inventory-path">
                                {track.matchedAudioPath ? `匹配音频：${track.matchedAudioPath}` : '未匹配到音频文件'}
                              </div>
                              {track.usedInPhases.length > 0 && (
                                <div className="v2-inventory-reason">
                                  使用环节：{track.usedInPhases.join('、')}
                                </div>
                              )}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent
                    unstyled
                    forceMount
                    value="inventory"
                    className="dt-pane"
                    data-pane="inventory"
                    data-testid="inventory-panel"
                    aria-hidden={view !== 'inventory'}
                    inert={view !== 'inventory'}
                  >
                    {!preview?.importInventory ? (
                      <p className="gd-empty v2-inventory-empty" data-testid="inventory-legacy-empty">旧版导入，无清单</p>
                    ) : (
                      <div className="v2-inventory-list">
                        {(() => {
                          const byDisposition = new Map<string, (typeof preview.importInventory.entries)[number][]>()
                          for (const entry of preview.importInventory.entries) {
                            const key = entry.isUnused ? 'Unused' : entry.disposition
                            const bucket = byDisposition.get(key)
                            if (bucket) bucket.push(entry)
                            else byDisposition.set(key, [entry])
                          }
                          const orderedKeys = [
                            ...INVENTORY_GROUP_ORDER.filter(k => byDisposition.has(k)),
                            ...[...byDisposition.keys()].filter(k => !(INVENTORY_GROUP_ORDER as readonly string[]).includes(k)),
                          ]
                          return orderedKeys.map(disposition => {
                            const items = byDisposition.get(disposition) ?? []
                            const toneClass = disposition === 'Pending'
                              ? 'is-pending'
                              : disposition === 'Unused'
                                ? 'is-unused'
                                : disposition === 'Excluded'
                                  ? 'is-excluded'
                                  : 'is-normal'
                            const groupLabel = INVENTORY_GROUP_LABELS[disposition] ?? items[0]?.dispositionLabel ?? disposition
                            return (
                              <section
                                key={disposition}
                                className={`v2-inventory-group ${toneClass}`}
                                data-testid={`inventory-group-${disposition}`}
                              >
                                <header className="v2-inventory-group-head">
                                  <span className="v2-inventory-dot" aria-hidden="true" />
                                  <h3 data-testid="inventory-group-title">{groupLabel}</h3>
                                </header>
                                <ul className="v2-inventory-rows">
                                  {items.map(entry => (
                                    <li key={entry.relativePath} className="v2-inventory-row">
                                      <div className="v2-inventory-row-main">
                                        <span className="v2-inventory-name" title={entry.relativePath}>{entry.fileName}</span>
                                        <span className="v2-inventory-tag">{entry.isUnused ? '未用到' : entry.dispositionLabel}</span>
                                      </div>
                                      {entry.relativePath !== entry.fileName && (
                                        <div className="v2-inventory-path">{entry.relativePath}</div>
                                      )}
                                      {entry.assignedRoleId && (
                                        <div className="v2-inventory-reason">指定角色：{entry.assignedRoleId}</div>
                                      )}
                                      {entry.reason && (
                                        <div className="v2-inventory-reason">{entry.reason}</div>
                                      )}
                                      {entry.duplicateSources && entry.duplicateSources.length > 0 && (
                                        <div className="v2-inventory-dup">重复来源：{entry.duplicateSources.join('、')}</div>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </section>
                            )
                          })
                        })()}
                      </div>
                    )}
                  </TabsContent>

                  <div
                    className="dt-pane"
                    id="preview-panel-source"
                    role="region"
                    aria-label="原件源页"
                    data-pane="source"
                    aria-hidden={view !== 'source'}
                    inert={view !== 'source'}
                  >
                    {drawerOpen && (view === 'source' || sourceChip) && (
                      <SourcePages
                        key={selectedKey}
                        packageKey={selectedKey}
                        pages={pages}
                        onPreview={previewSource}
                        viewportEl={viewportRef.current}
                        closeLightboxRef={closeLightboxRef}
                        initial={sourceChip}
                        onReturn={closeSource}
                      />
                    )}
                  </div>
                </div>

                {!coverOpen && view !== 'source' && view !== 'flow' && (
                  <button
                    type="button"
                    className={`cta go1${selected.canStart && passiveLocked ? ' cta-passive' : ''}`}
                    title={selected.canStart && passiveLocked ? '由平板端选本开局，PC 端自动跟随同步' : undefined}
                    disabled={startPending || (passiveLocked && selected.canStart)}
                    aria-busy={startPending || undefined}
                    onClick={() => startOrContinue(selected)}
                  >
                    {selected.canStart ? (passiveLocked ? '平板主控' : '开局') : '继续'}
                  </button>
                )}
              </Tabs>
            </div>
        </div>
      )}
    </div>
  )
}

function sourcePages(review: PcLibraryIntroReview | null) {
  if (!review) return [] as SourcePageEntry[]
  const pages: SourcePageEntry[] = []
  const bySource = new Map<string, SourcePageEntry>()
  const push = (category: string, source: PcIntroSource, roleName?: string) => {
    const key = `${category}:${source.fileId}:${source.pageNumber}`
    let entry = bySource.get(key)
    if (!entry) {
      entry = { category, source }
      bySource.set(key, entry)
      pages.push(entry)
    }
    // Several public introductions can point at the same original page. Load once, retain all labels.
    if (roleName && !entry.roleNames?.includes(roleName)) entry.roleNames = [...(entry.roleNames ?? []), roleName]
  }
  for (const source of review.synopsisSources) push('公开资料', source)
  for (const role of review.roles) for (const source of role.sources) push('角色本', source, role.displayName)
  for (const source of review.clueSources ?? []) push('线索卡', source)
  return pages
}

function IntroCard({
  label,
  status,
  text,
  emptyText,
  sources,
  onPreview,
  onConfirm,
  testId,
  hasImage = false,
  openSource,
}: {
  label: string
  status?: 'confirmed' | 'pending' | 'missing'
  text: string
  emptyText: string
  sources: readonly PcIntroSource[]
  onPreview: (source: PcIntroSource) => Promise<string | null>
  onConfirm: (text: string, clearImage: boolean) => Promise<void>
  testId: string
  hasImage?: boolean
  openSource: (source: PcIntroSource, trigger: HTMLButtonElement) => void
}) {
  const [clearImage, setClearImage] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [thumb, setThumb] = useState<string | null>(null)
  const confirmed = status === 'confirmed'

  useEffect(() => {
    let live = true
    setThumb(null)
    if (sources[0]) {
      void onPreview(sources[0]).then(dataUrl => { if (live && dataUrl) setThumb(dataUrl) }).catch(() => {})
    }
    return () => { live = false }
  }, [sources, onPreview])

  async function save() {
    if (saving) return
    if (!draft.trim()) {
      setSaveError('公开内容不能为空，请填写后再保存。')
      return
    }
    if (draft.length > 4000) {
      setSaveError('公开内容不能超过 4000 字。')
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      await onConfirm(draft, hasImage && clearImage)
      setClearImage(false)
      setEditing(false)
      playUiSound('land')
    } catch {
      setSaveError('保存失败，请确认当前没有正在进行的任务后重试。')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDirect() {
    if (saving) return
    if (!text.trim()) {
      setSaveError('当前暂无内容，请先点击「改写」补充后再公开。')
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      await onConfirm(text, false)
      playUiSound('land')
    } catch {
      setSaveError('公开确认失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-testid={`preview-intro-${testId}`}>
      {editing ? (
        <textarea
          className="syn syn-input"
          autoFocus
          rows={4}
          maxLength={4000}
          value={draft}
          placeholder={emptyText || '输入公开简介…'}
          aria-label={`${label}内容`}
          data-testid={`preview-intro-text-${testId}`}
          onChange={event => {
            setDraft(event.target.value)
            if (saveError) setSaveError('')
          }}
        />
      ) : (
        <p className="syn" data-testid={`preview-intro-text-${testId}`}>{text || emptyText}</p>
      )}
      <div className="sta">
        <span className={confirmed && !editing ? 'ok' : ''} data-testid={`preview-intro-status-${testId}`}>
            {editing ? '正在改写' : statusLabel(status)}
        </span>
        {editing || !confirmed ? (
          <button
            type="button"
            className="tx on"
            data-testid={`preview-intro-confirm-${testId}`}
            disabled={saving}
            onClick={() => { if (editing) void save(); else void confirmDirect() }}
          >
            {editing ? (saving ? '保存中…' : '保存并公开') : '确认公开'}
          </button>
        ) : null}
        <button
          type="button"
          className="tx"
          disabled={saving}
          onClick={() => {
            setSaveError('')
            setClearImage(false)
            if (editing) setEditing(false)
            else { setDraft(text); setEditing(true) }
          }}
        >
          {editing ? '取消改写' : '改写'}
        </button>
        <span className="g" />
        {sources[0] && (
          <button type="button" className="srcp" onClick={event => openSource(sources[0], event.currentTarget)}>
            <span>{sources[0].fileName} 第 {sources[0].pageNumber} 页</span>
            {thumb ? <img src={thumb} alt="" /> : null}
          </button>
        )}
      </div>
      {hasImage && (
        <div className="sta">
          <button
            className={clearImage ? 'tx' : 'tx on'}
            type="button"
            aria-pressed={!clearImage}
            disabled={saving}
            onClick={() => {
              if (!editing) {
                setDraft(text)
                setEditing(true)
              }
              setClearImage(value => !value)
            }}
          >{clearImage ? '平板上不显示这张图' : '平板上显示这张图'}</button>
          {clearImage && <span role="status">保存后将清除平板配图，取消改写可撤回。</span>}
        </div>
      )}
      {saveError && (
        <p role="alert" className="hint err" data-testid={`preview-intro-error-${testId}`}>
          {saveError}
        </p>
      )}
    </div>
  )
}

type SourcePageEntry = { category: string; source: PcIntroSource; roleNames?: string[] }
const isCatalogClue = (entry: SourcePageEntry) => entry.category === '线索卡' && entry.source.fileId.startsWith('pc-clue:')
function sourceCaption({ category, source, roleNames }: SourcePageEntry) {
  if (category === '线索卡' && source.fileId.startsWith('pc-clue:')) return `${category} · ${source.fileName}`
  return [category, roleNames?.join('、'), `第 ${source.pageNumber} 页`].filter(Boolean).join(' · ')
}
function sourcePageKey(page: SourcePageEntry) {
  return `${page.category}:${page.source.fileId}:${page.source.pageNumber}`
}

function SourcePages({
  packageKey,
  pages,
  onPreview,
  viewportEl,
  closeLightboxRef,
  initial,
  onReturn,
}: {
  packageKey?: string
  pages: SourcePageEntry[]
  onPreview: (source: PcIntroSource) => Promise<string | null>
  viewportEl: HTMLDivElement | null
  initial: SourcePageEntry | null
  onReturn: () => void
  closeLightboxRef?: MutableRefObject<(() => void) | null>
}) {
  const [images, setImages] = useState<Map<string, string | null>>(() => {
    const initialMap = new Map<string, string | null>()
    for (const page of pages) {
      const cached = getCachedSourceThumbnailUrl(packageKey, page.source)
      if (cached) initialMap.set(sourcePageKey(page), cached)
    }
    return initialMap
  })
  const [selectedIndex, setSelectedIndex] = useState<number | null>(() => {
    if (!initial) return null
    const index = pages.findIndex(page => sourcePageKey(page) === sourcePageKey(initial))
    return index < 0 ? null : index
  })
  const [back, setBack] = useState(false)
  const loadFirst = useRef<((page: SourcePageEntry, retry: boolean) => void) | null>(null)
  const thumbsRef = useRef(new Map<string, HTMLButtonElement>())
  const lbCloseRef = useRef<HTMLButtonElement | null>(null)
  const pendingThumbFocusKeyRef = useRef<string | null>(null)

  const selected = selectedIndex !== null ? pages[selectedIndex] ?? null : null
  const canFlip = selected !== null && isCatalogClue(selected) && selected.source.fileId.startsWith('pc-clue:two:')
  const visibleSource = useMemo(() => selected && canFlip && back
    ? { ...selected, source: { ...selected.source, pageNumber: 2 } }
    : selected, [selected, canFlip, back])

  useEffect(() => {
    // Limit requests sent across the bridge. Don't hold the opened page hostage to a slow thumbnail.
    let live = true
    let active = 0
    const seeded = new Map<string, string | null>()
    for (const page of pages) {
      const cached = getCachedSourceThumbnailUrl(packageKey, page.source)
      if (cached) seeded.set(sourcePageKey(page), cached)
    }
    const queue = initial ? [] : pages.filter(page =>
      !seeded.has(sourcePageKey(page)) && (!isCatalogClue(page) || typeof IntersectionObserver === 'undefined'))
    const requested = new Set<string>(seeded.keys())
    setImages(seeded)
    function pump() {
      while (live && active < 2 && queue.length) {
        const page = queue.shift()!
        const key = sourcePageKey(page)
        if (requested.has(key)) continue
        requested.add(key)
        active++
        void onPreview(page.source).catch(() => null).then(result => {
          active--
          if (!live) return
          setImages(previous => new Map(previous).set(key, result || null))
          pump()
        })
      }
    }
    loadFirst.current = (page, retry) => {
      const key = sourcePageKey(page)
      if (retry) {
        requested.delete(key)
        setImages(previous => {
          const next = new Map(previous)
          next.delete(key)
          return next
        })
      }
      if (!requested.has(key)) queue.unshift(page)
      pump()
    }
    // 原件卡可能有数十张，只预取实际进视口的缩略图，仍可直接点开任意一张。
    const visibleClues = initial || typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!live) return
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const clue = clueThumbs.get(entry.target)
        if (!clue) continue
        visibleClues?.unobserve(entry.target)
        loadFirst.current?.(clue, false)
      }
    })
    const clueThumbs = new Map<Element, SourcePageEntry>()
    if (visibleClues) for (const clue of pages.filter(isCatalogClue)) {
      if (requested.has(sourcePageKey(clue))) continue
      const thumb = thumbsRef.current.get(sourcePageKey(clue))
      if (!thumb) continue
      clueThumbs.set(thumb, clue)
      visibleClues.observe(thumb)
    }
    // A strict-mode mount that immediately goes away must not send requests.
    queueMicrotask(pump)
    return () => { live = false; visibleClues?.disconnect(); loadFirst.current = null }
  }, [packageKey, pages, onPreview, initial])

  useEffect(() => {
    if (visibleSource) loadFirst.current?.(visibleSource, false)
  }, [visibleSource, pages, onPreview])

  function imageFailed(page: SourcePageEntry, image: string) {
    const key = sourcePageKey(page)
    setImages(previous => previous.get(key) === image ? new Map(previous).set(key, null) : previous)
  }

  const close = useCallback(() => {
    if (selectedIndex === null) return
    if (initial) { onReturn(); playUiSound('tap'); return }
    const cur = pages[selectedIndex]
    if (cur) pendingThumbFocusKeyRef.current = sourcePageKey(cur)
    setSelectedIndex(null)
    setBack(false)
    playUiSound('tap')
  }, [selectedIndex, pages, initial, onReturn])

  useEffect(() => {
    if (closeLightboxRef) closeLightboxRef.current = selected ? close : null
    return () => { if (closeLightboxRef) closeLightboxRef.current = null }
  }, [closeLightboxRef, selected, close])

  useEffect(() => {
    if (selected) {
      lbCloseRef.current?.focus()
      return
    }
    if (pendingThumbFocusKeyRef.current) {
      const targetKey = pendingThumbFocusKeyRef.current
      pendingThumbFocusKeyRef.current = null
      thumbsRef.current.get(targetKey)?.focus()
    }
  }, [selected])

  const categories = useMemo(() => Array.from(new Set(pages.map(page => page.category))), [pages])
  const selectedImage = visibleSource ? images.get(sourcePageKey(visibleSource)) : undefined

  const lightboxNode = (
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) close() }}>
      {selected && (
        <DialogContent
          unstyled
          hideOverlay
          showCloseButton={false}
          container={viewportEl}
          className="lb-backdrop"
          aria-label={sourceCaption(selected)}
          aria-describedby={undefined}
          onClick={event => { if (event.target === event.currentTarget) close() }}
        >
          <DialogTitle className="sr-only">{sourceCaption(selected)}</DialogTitle>
          <div className="v2-pc-stage">
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Lightbox backdrop click-to-dismiss */}
            <div className="lb" onClick={event => { if (event.target === event.currentTarget) close() }}>
              {visibleSource && (selectedImage ? (
                <img key={sourcePageKey(visibleSource)} className="lb-img" src={selectedImage} alt={canFlip ? (back ? '线索原件背面' : '线索原件正面') : '原件页'} onError={() => imageFailed(visibleSource, selectedImage)} />
              ) : selectedImage === null ? (
                <div role="alert">
                  无法显示这页原件。
                  <button type="button" className="tx on" onClick={() => loadFirst.current?.(visibleSource, true)}>重试</button>
                </div>
              ) : (
                <p role="status">正在加载原件…</p>
              ))}
              <button
                ref={lbCloseRef}
                type="button"
                className="ib"
                aria-label="关闭原件页"
                onClick={close}
              >
                <V2Svg path={ICON_X} />
              </button>
              <div className="cap">
                <button
                  type="button"
                  className="ib"
                  aria-label="上一页"
                  disabled={selectedIndex === null || selectedIndex <= 0}
                  onClick={() => { setBack(false); setSelectedIndex(i => (i !== null && i > 0 ? i - 1 : i)) }}
                >
                  <V2Svg path={ICON_PRV} />
                </button>
                <span data-testid="lightbox-caption" aria-live="polite">
                  {selectedIndex !== null ? `${sourceCaption(selected)}（${selectedIndex + 1} / ${pages.length}）` : ''}
                </span>
                <button
                  type="button"
                  className="ib"
                  aria-label="下一页"
                  disabled={selectedIndex === null || selectedIndex >= pages.length - 1}
                  onClick={() => { setBack(false); setSelectedIndex(i => (i !== null && i < pages.length - 1 ? i + 1 : i)) }}
                >
                  <V2Svg path={ICON_NX2} />
                </button>
                {canFlip && (
                  <button type="button" className="tx" onClick={() => setBack(value => !value)}>
                    {back ? '查看正面' : '查看背面'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  )

  if (initial) return lightboxNode

  return (
    <div className="pgs">
      {pages.length === 0 && <p className="gd-empty">暂无可展示的已引用原件页</p>}
      {categories.map(category => {
        const groupPages = pages.filter(page => page.category === category)
        return (
          <div key={category}>
            <h3>
              <span>{category}</span>
              <em>{groupPages.length} {category === '线索卡' ? '张' : '页'}</em>
            </h3>
            <div className="rw">
              {groupPages.map(page => {
                const key = sourcePageKey(page)
                const image = images.get(key)
                const caption = sourceCaption(page)
                const globalIdx = pages.indexOf(page)
                return (
                  <button
                    key={key}
                    ref={el => { if (el) thumbsRef.current.set(key, el); else thumbsRef.current.delete(key) }}
                    type="button"
                    aria-label={caption}
                    title={caption}
                    onClick={() => { setBack(false); setSelectedIndex(globalIdx); playUiSound('land') }}
                  >
                    {image ? (
                      <img src={image} alt="" loading="lazy" onError={() => imageFailed(page, image)} />
                    ) : (
                      <span className="pg-placeholder">
                        <span>{page.roleNames && <>{page.roleNames.join('、')}<br /></>}{isCatalogClue(page) ? page.source.fileName.split(' · ', 1)[0] : `第 ${page.source.pageNumber} 页`}<br />{image === null ? '加载失败' : '加载中'}</span>
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
      {pages.length > 0 && !categories.includes('线索卡') && <h3>线索 <em>当前没有可查看的线索原件</em></h3>}
      {lightboxNode}
    </div>
  )
}
