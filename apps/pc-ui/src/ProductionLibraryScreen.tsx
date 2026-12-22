import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MutableRefObject } from 'react'
import { playUiSound } from './ui-sound'
import {
  libraryRowKey,
  pickPersistedSelection,
  readLocalLastPlayed,
  readPersistedPeople,
  readPersistedSelection,
  recordLocalLastPlayed,
  shelfCoverUrl,
  sortShelfRows,
  writePersistedPeople,
  writePersistedSelection,
} from './shelf-layout'
import { Library } from './v3/Library'
import type { Book, BookAction, LibraryProps } from './v3/Library'
import { fitScreen } from './v3/kit'
import { LibraryCoverPicker } from './LibraryCoverPicker'
import { Dialog, DialogContent, DialogTitle } from './components/primitives/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/primitives/tabs'
import type { PcIntroRoleReview, PcIntroSource, PcLibraryIntroReview, PcLibraryPreview, PcLibraryRow, PcRoleStagePlan } from './webview2-adapter'
import type { WebView2Adapter } from './webview2-adapter'
import type { PcActionRequest, PcQuarantinedPackage } from './pc-shell-contract'
import { usePendingActions } from './usePendingActions'
import {
  getCachedSourceThumbnailUrl,
  getIntroReviewSnapshot,
  setCachedIntroReview,
  useCachedSourcePreview,
} from './useSourceThumbnails'
import { BgmTracklistTab, ErrataOverlay, ImportInventoryTab } from './DetailSupplementalTabs'
import './generated/v2-pc.css'
import './styles/v2-detail-signed.css'

type Run = (request: PcActionRequest) => Promise<boolean>
type DrawerView = 'ov' | 'roles' | 'flow' | 'bgm' | 'inventory' | 'source'

const cnDigits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function cnNumber(value: number): string {
  if (value <= 10) return cnDigits[value] ?? String(value)
  if (value < 20) return '十' + (cnDigits[value - 10] ?? '')
  return (cnDigits[Math.floor(value / 10)] ?? '') + '十' + (value % 10 ? (cnDigits[value % 10] ?? '') : '')
}

function statusLabel(status: 'confirmed' | 'pending' | 'missing' | undefined) {
  return status === 'confirmed' ? '已公开' : status === 'pending' ? '待确认' : '待确认'
}

function V2Svg({ path, className = 'i li' }: { path: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: path }} />
    </svg>
  )
}

const ICON_X = '<path d="M18 6 6 18" /><path d="m6 6 12 12" />'
const ICON_PRV = '<path d="m15 18-6-6 6-6" />'
const ICON_NX2 = '<path d="m9 18 6-6-6-6" />'

const NO_ROWS: readonly PcLibraryRow[] = []
export const CATALOG_LOAD_TIMEOUT_MS = 10_000
export const PREVIEW_LOAD_TIMEOUT_MS = 10_000

export type ProductionLibraryActiveSession = Readonly<{
  title: string
  phaseTitle: string
  onContinue: () => void
  /** 现在不能重开就不给 */
  onRestart?: () => void
}>

export function ProductionLibrary({
  adapter,
  run,
  lastSelectedPackageId,
  lightTheme,
  resetDetailNonce,
  top,
  importing,
  activeSession,
  importingProgress,
}: {
  adapter: WebView2Adapter
  run: Run
  lastSelectedPackageId?: string | null
  lightTheme?: boolean
  resetDetailNonce?: number
  top?: LibraryProps['top']
  importing?: boolean
  activeSession?: ProductionLibraryActiveSession | null
  importingProgress?: Readonly<Record<string, number>>
}) {
  // null 表示还没收到有效目录；只有宿主成功返回 [] 才是空书架。
  const [catalog, setRows] = useState<readonly PcLibraryRow[] | null>(null)
  const rows = catalog ?? NO_ROWS
  const [selected, setSelected] = useState<PcLibraryRow | null>(null)
  const [people, setPeople] = useState<number>(() => readPersistedPeople() ?? 0)
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({})
  const [allOpen, setAllOpen] = useState(false)
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [introReviewCache, setIntroReviewCache] = useState<Record<string, PcLibraryIntroReview>>(() => getIntroReviewSnapshot())
  const [localLastPlayed, setLocalLastPlayed] = useState<Record<string, number>>(() => readLocalLastPlayed())
  const [error, setError] = useState('')
  const [avatarError, setAvatarError] = useState('')
  const [quarantinedCount, setQuarantinedCount] = useState(0)
  const [quarantinedPackages, setQuarantinedPackages] = useState<readonly PcQuarantinedPackage[]>([])
  const catalogReqRef = useRef(0)
  const catalogTimeoutRef = useRef<number | null>(null)
  const catalogRetryTimerRef = useRef<number | null>(null)
  const [previewError, setPreviewError] = useState('')
  const previewReqRef = useRef(0)
  const previewTimeoutRef = useRef<number | null>(null)
  const previewRetryTimerRef = useRef<number | null>(null)
  const introRetryTimerRef = useRef<number | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [view, setView] = useState<DrawerView>('ov')
  const [coverOpen, setCoverOpen] = useState(false)
  const [errataOpen, setErrataOpen] = useState(false)
  const [coverHost, setCoverHost] = useState<HTMLDivElement | null>(null)
  const [roleId, setRoleId] = useState<string | null>(null)
  const [flowIndex, setFlowIndex] = useState(0)

  const drawerHostRef = useRef<HTMLDivElement | null>(null)
  const bd1Ref = useRef<HTMLDivElement | null>(null)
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
    }
    catalogTimeoutRef.current = window.setTimeout(() => {
      if (catalogReqRef.current !== seq) return
      catalogReqRef.current += 1
      catalogTimeoutRef.current = null
      setError('目录读取超时，请重试。')
    }, CATALOG_LOAD_TIMEOUT_MS)
    void adapter.listLibrary().then(list => {
      if (catalogReqRef.current !== seq) return
      clearCatalogTimers()
      const sorted = sortShelfRows(list, true, readLocalLastPlayed())
      setRows(list)
      setQuarantinedCount(typeof adapter.getQuarantinedCount === 'function' ? adapter.getQuarantinedCount() : 0)
      setQuarantinedPackages(typeof adapter.getQuarantinedPackages === 'function' ? adapter.getQuarantinedPackages() : [])
      setError('')
      if (list.length === 0) {
        setSelected(null)
        setDrawerOpen(false)
        return
      }
      const persistedPeople = readPersistedPeople() ?? 0
      const effectivePeople = persistedPeople > 0 && sorted.some(row => row.playerCount === persistedPeople)
        ? persistedPeople
        : 0
      if (effectivePeople !== persistedPeople) {
        writePersistedPeople(effectivePeople)
      }
      setPeople(effectivePeople)
      setSelected(previous => {
        let chosen: PcLibraryRow | null = null
        if (previous) {
          chosen = sorted.find(row => libraryRowKey(row.key) === libraryRowKey(previous.key)) ?? null
        }
        if (!chosen) {
          chosen = pickPersistedSelection(sorted, readPersistedSelection(), lastSelectedPackageId)
        }
        if (effectivePeople > 0 && chosen && chosen.playerCount !== effectivePeople) {
          chosen = sorted.find(row => row.playerCount === effectivePeople) ?? chosen
        }
        if (chosen) writePersistedSelection(chosen)
        return chosen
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
    }
    previewTimeoutRef.current = window.setTimeout(() => {
      if (previewReqRef.current !== seq) return
      previewReqRef.current += 1
      previewTimeoutRef.current = null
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
      setPreviewError(message === 'timeout' ? '预览读取超时，请重试。' : '预览读取失败，请重试。')
    })
  }, [adapter])

  useEffect(() => {
    if (!selected) {
      previewReqRef.current += 1
      clearPreviewTimers()
      setPreviewError('')
      return
    }
    const key = libraryRowKey(selected.key)
    let live = true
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

  const sortedRows = useMemo(
    () => sortShelfRows(rows, true, localLastPlayed),
    [rows, localLastPlayed],
  )
  const empty = catalog !== null && rows.length === 0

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
      setErrataOpen(false)
      setRoleId(null)
      setFlowIndex(0)
      writePersistedSelection(row)
      if (typeof adapter.command === 'function') {
        void adapter.command({ command: 'library.select', payload: row.key }).catch(() => {})
      }
    }
  }, [adapter, selectedKey])

  const handlePeopleChange = useCallback((next: number) => {
    setPeople(next)
    writePersistedPeople(next)
    const firstMatch = next === 0
      ? sortedRows[0]
      : sortedRows.find(row => row.playerCount === next) ?? sortedRows[0]
    if (firstMatch) {
      selectBook(firstMatch)
    }
  }, [sortedRows, selectBook])

  const openDrawer = useCallback((trigger?: HTMLElement | null) => {
    drawerTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    shouldFocusDrawerRef.current = true
    setDrawerOpen(true)
    playUiSound('tap')
  }, [])

  const closeDrawer = useCallback((returnFocus = true) => {
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    shouldReturnDrawerFocusRef.current = returnFocus
    setDrawerOpen(false)
    setSourceChip(null)
    setView('ov')
    setCoverOpen(false)
    setErrataOpen(false)
    setRoleId(null)
  }, [])

  function changeView(next: DrawerView) {
    if (next === view) return
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    setView(next)
    setCoverOpen(false)
    setErrataOpen(false)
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

  async function saveStopPoints(targetRoleId: string, endPages: number[]) {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.saveStopPoints({ package: selected.key, roleId: targetRoleId, endPages })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
  }

  async function reanalyzeStopPoints() {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.reanalyzeStopPoints(selected.key)
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
  }

  async function replaceRoleAvatar(targetRoleId: string, file: File) {
    if (!selected) throw new Error('no-selection')
    setAvatarError('')
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('read-failed'))
      reader.onerror = () => reject(new Error('read-failed'))
      reader.readAsDataURL(file)
    })
    const key = libraryRowKey(selected.key)
    const updated = await adapter.replaceRoleAvatar({ package: selected.key, roleId: targetRoleId, dataUrl })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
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
    setAvatarError('')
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
    const rawTarget = drawerTriggerRef.current
    drawerTriggerRef.current = null
    const target = rawTarget && rawTarget !== document.body && rawTarget.isConnected && !rawTarget.closest('[inert]')
      ? rawTarget
      : document.querySelector<HTMLElement>('.now1 button.tx')
    if (target && target.isConnected && !target.closest('[inert]')) {
      target.focus()
    }
  }, [drawerOpen])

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

  const startOrContinue = useCallback((row: PcLibraryRow) => {
    if (!row.canStart) {
      fireLocked('library.start', () => run({ command: 'library.resume', payload: row.key }))
      return
    }
    fireLocked('library.start', () => {
      setLocalLastPlayed(recordLocalLastPlayed(row.key.packageId))
      return run({ command: 'library.open', payload: row.key })
    })
  }, [fireLocked, run])

  function renderDetailCover(row: PcLibraryRow) {
    const key = libraryRowKey(row.key)
    const url = shelfCoverUrl(row.coverUrl)
    const accent = row.accentColor && /^#[a-f0-9]{6}$/i.test(row.accentColor) ? row.accentColor : null
    if (url && !failedCovers[key]) {
      return (
        <span className="pic" aria-hidden="true">
          <img
            src={url}
            alt=""
            draggable={false}
            onError={() => setFailedCovers(prev => ({ ...prev, [key]: true }))}
          />
        </span>
      )
    }
    const chars = Math.max(1, [...row.title].length)
    return (
      <span className="pic" aria-hidden="true">
        <span
          className="nc"
          data-gl={accent ? undefined : '0'}
          style={accent ? ({ '--c': accent } as CSSProperties) : undefined}
        >
          <b
            style={{
              fontSize: `${Math.max(12, Math.min(30, 112 / chars))}cqw`,
              maxHeight: '74%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {row.title}
          </b>
        </span>
      </span>
    )
  }

  const matchedStoppedKey = useMemo(() => {
    if (!activeSession || !activeSession.phaseTitle.trim()) return null
    const matches = sortedRows.filter(row => row.title === activeSession.title)
    if (matches.length === 1) return libraryRowKey(matches[0].key)
    if (matches.length > 1 && lastSelectedPackageId) {
      const exact = matches.find(row => row.key.packageId === lastSelectedPackageId)
      if (exact) return libraryRowKey(exact.key)
    }
    return null
  }, [activeSession, sortedRows, lastSelectedPackageId])

  const getRowProgress = useCallback((row: PcLibraryRow): number | undefined => {
    if (!importingProgress) return undefined
    const key = libraryRowKey(row.key)
    const value = importingProgress[key] ?? importingProgress[row.key.packageId]
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : undefined
  }, [importingProgress])

  const v3Books: readonly Book[] | null = useMemo(() => {
    if (catalog === null) return null
    return sortedRows.map(row => {
      const key = libraryRowKey(row.key)
      const rowPreview = previewCache[key]
      const rowIntro = introReviewCache[key]
      const about = rowIntro?.synopsisText?.trim() || rowPreview?.synopsis?.trim() || undefined
      const firstBlocker = rowPreview?.readinessBlockers?.find(item => item.trim().length > 0)?.trim()
      const missing = row.canStart
        ? undefined
        : firstBlocker || row.readinessSummary?.trim() || '准备未完成'
      const stopped = matchedStoppedKey === key && activeSession ? activeSession.phaseTitle.trim() : undefined
      const progress = getRowProgress(row)
      return {
        id: key,
        title: row.title,
        players: row.playerCount,
        cover: shelfCoverUrl(row.coverUrl),
        tone: row.accentColor ?? null,
        about,
        stopped,
        missing,
        progress,
      }
    })
  }, [catalog, sortedRows, previewCache, introReviewCache, matchedStoppedKey, activeSession, getRowProgress])

  const selectedProgress = selected ? getRowProgress(selected) : undefined

  const actions: readonly BookAction[] = useMemo(() => {
    if (!selected) return []
    if (selectedProgress !== undefined) {
      return [{ label: '看原件', onPress: () => openDrawer() }]
    }
    // 没玩完的直接接着玩，不重新装载
    if (activeSession && matchedStoppedKey === selectedKey) {
      return [
        { label: '接着玩', onPress: activeSession.onContinue },
        ...(activeSession.onRestart ? [{ label: '重新开局', onPress: activeSession.onRestart }] : []),
        { label: '看原件', onPress: () => openDrawer() },
      ]
    }
    return [
      {
        label: selected.canStart ? '开局' : '继续准备',
        onPress: () => startOrContinue(selected),
        busy: startPending,
      },
      {
        label: '看原件',
        onPress: () => openDrawer(),
      },
    ]
  }, [selected, selectedKey, selectedProgress, activeSession, matchedStoppedKey, startOrContinue, startPending, openDrawer])

  const handleOpenBook = useMemo(() => {
    if (!selected || selectedProgress !== undefined) return undefined
    return (id: string) => {
      const target = sortedRows.find(row => libraryRowKey(row.key) === id) ?? selected
      if (!target || getRowProgress(target) !== undefined) return
      if (activeSession && matchedStoppedKey === id) activeSession.onContinue()
      else startOrContinue(target)
    }
  }, [selected, selectedProgress, sortedRows, getRowProgress, activeSession, matchedStoppedKey, startOrContinue])

  const handlePickById = useCallback((id: string) => {
    const row = sortedRows.find(item => libraryRowKey(item.key) === id)
    if (row) selectBook(row)
  }, [sortedRows, selectBook])

  const handleImport = useCallback(() => {
    fireLocked('wizard.open', () => run({ command: 'wizard.open', payload: {} }))
  }, [fireLocked, run])

  const handleDrop = useMemo(() => {
    if (typeof adapter.supportsHostDropObjects !== 'function' || !adapter.supportsHostDropObjects()) {
      return undefined
    }
    return (files: DataTransfer) => {
      const dropped = Array.from(files.files ?? [])
      if (dropped.length === 0) return
      fireLocked('wizard.open', () => adapter.dropImportFolder(dropped).then(() => true, () => false))
    }
  }, [adapter, fireLocked])

  const resolvedTop: LibraryProps['top'] = useMemo(() => top ?? {
    onPage: () => {},
    onTablets: () => {},
    onLight: () => {},
    onWindow: command => { void run({ command, payload: {} }) },
  }, [top, run])

  const libraryError: LibraryProps['error'] = useMemo(() => {
    if (error) return { text: error, onRetry: () => loadCatalog() }
    if (previewError) {
      return selected
        ? { text: previewError, onRetry: () => loadPreviewForRow(selected) }
        : { text: previewError }
    }
    return undefined
  }, [error, previewError, selected, loadCatalog, loadPreviewForRow])

  const damagedCount = quarantinedCount || quarantinedPackages.length || undefined
  const v3Tone: 'lit' | 'dim' = lightTheme === false ? 'dim' : 'lit'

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

  const currentPhase = preview?.phases[flowIndex] ?? preview?.phases[0] ?? null
  const synopsisSources = introReview?.synopsisSources ?? []

  const [topBarOffsetPx, setTopBarOffsetPx] = useState(() =>
    typeof window === 'undefined' ? 64 : Math.ceil(64 * fitScreen(window.innerWidth, window.innerHeight).zoom),
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const update = () => {
      const next = Math.ceil(64 * fitScreen(window.innerWidth, window.innerHeight).zoom)
      setTopBarOffsetPx(prev => (prev === next ? prev : next))
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  return (
    <>
    <Library
      tone={v3Tone}
      top={resolvedTop}
      books={v3Books}
      picked={selectedKey}
      onPick={handlePickById}
      people={people}
      onPeople={handlePeopleChange}
      actions={actions}
      onOpen={handleOpenBook}
      all={{ open: allOpen, onToggle: setAllOpen }}
      onImport={handleImport}
      onDrop={handleDrop}
      importing={Boolean(importing || openWizardPending)}
      error={libraryError}
      damaged={damagedCount}
    />
      {!empty && selected && drawerOpen && (
        <div
          ref={drawerHostRef}
          id="dm-v2"
          className={'v2-pc-viewport open' + (lightTheme ? ' day' : '')}
          style={{ position: 'fixed', inset: 0, zIndex: 40, pointerEvents: 'none' }}
        >
        <div
          className="v2-dt-backdrop"
          data-state="open"
          role="region"
          aria-label={`${selected.title} — 剧本详情`}
          data-testid="shelf-detail"
          style={{ top: `${topBarOffsetPx}px`, pointerEvents: 'auto' }}
        >
            <div className="bd" aria-hidden="true" />
            <div className="v2-pc-stage">
              <Tabs
                unstyled
                className="dt"
                style={{ paddingTop: 'var(--v2-space-4)' }}
                value={view === 'source' ? '' : view}
                onValueChange={next => { if (next) changeView(next as DrawerView) }}
              >
                <div className="dt-aside">
                  <div className="cover">{renderDetailCover(selected)}</div>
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
                      <div className="sta">
                        <button
                          type="button"
                          className="tx"
                          data-testid="errata-trigger"
                          aria-expanded={errataOpen}
                          onClick={() => setErrataOpen(true)}
                        >
                          官方勘误
                        </button>
                      </div>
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
                    {!activeRole && introReview?.roleReadingStages && introReview.roleReadingStages.length > 0 && (
                      <section className="v2-stage-table-wrap" data-testid="role-stage-table" aria-label="角色停读阶段表">
                        <div className="v2-stage-head">
                          <h3>停读阶段</h3>
                          <button
                            type="button"
                            className="tx"
                            data-testid="reanalyze-stop-points"
                            onClick={() => { void reanalyzeStopPoints().catch(() => {}) }}
                          >
                            重新分析
                          </button>
                        </div>
                        <table className="v2-stage-table">
                          <thead>
                            <tr>
                              <th>角色</th>
                              <th>阶段</th>
                              <th>停在页码</th>
                              <th>依据</th>
                            </tr>
                          </thead>
                          <tbody>
                            {introReview.roleReadingStages.map(plan => {
                              if (plan.source === 'undetermined' || plan.stages.length === 0) {
                                return (
                                  <tr key={plan.roleId}>
                                    <td>{plan.roleId}</td>
                                    <td colSpan={3} className="v2-stage-undetermined">阶段未定（平板只能逐页翻开）</td>
                                  </tr>
                                )
                              }
                              return plan.stages.map((st, idx) => (
                                <tr key={`${plan.roleId}-${st.stageIndex}`}>
                                  <td>{idx === 0 ? plan.roleId : ''}</td>
                                  <td>{st.label}</td>
                                  <td>第 {st.endPage} 页</td>
                                  <td>{st.stopEvidence ?? (plan.source === 'reviewed' ? '管理员确认' : 'AI 识别')}</td>
                                </tr>
                              ))
                            })}
                          </tbody>
                        </table>
                      </section>
                    )}
                    <div className="rdetail rl1" aria-hidden={!activeRole} inert={!activeRole} hidden={!activeRole}>
                      <div className="rl1-art">
                        {activeRole?.review?.imageUrl ? <img src={activeRole.review.imageUrl} alt="" /> : <span>{[...(activeRole?.name ?? '')][0] ?? ''}</span>}
                        {activeRole && (
                          <label className="tx v2-avatar-upload" data-testid="replace-role-avatar">
                            换头像
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              style={{ display: 'none' }}
                              onChange={e => {
                                const file = e.target.files?.[0]
                                if (file) {
                                  void replaceRoleAvatar(activeRole.id, file).catch(() => {
                                    setAvatarError('头像更换失败，请检查图片大小或格式后重试。')
                                  })
                                }
                                e.target.value = ''
                              }}
                            />
                          </label>
                        )}
                        {avatarError && (
                          <p role="alert" data-testid="avatar-upload-error" className="v2-lib-error">
                            {avatarError}
                          </p>
                        )}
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
                        {activeRole && (
                          <RoleStopPointEditor
                            key={`${selectedKey}:stops:${activeRole.id}`}
                            plan={introReview?.roleReadingStages?.find(p => p.roleId === activeRole.id) ?? null}
                            onSave={endPages => saveStopPoints(activeRole.id, endPages)}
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
                    <BgmTracklistTab bgmSummary={preview?.bgmSummary} />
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
                    <ImportInventoryTab key={selectedKey} importInventory={preview?.importInventory} />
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
                        viewportEl={drawerHostRef.current}
                        closeLightboxRef={closeLightboxRef}
                        initial={sourceChip}
                        onReturn={closeSource}
                      />
                    )}
                  </div>
                </div>

                {!coverOpen && view !== 'source' && view !== 'flow' && view !== 'bgm' && view !== 'inventory' && (
                  <button
                    type="button"
                    className="cta go1"
                    disabled={startPending}
                    aria-busy={startPending || undefined}
                    onClick={() => startOrContinue(selected)}
                  >
                    {selected.canStart ? '开局' : '继续'}
                  </button>
                )}
              </Tabs>
              {preview?.errataDocuments && preview.errataDocuments.length > 0 && (
                <ErrataOverlay
                  open={errataOpen}
                  onOpenChange={setErrataOpen}
                  documents={preview.errataDocuments}
                  container={drawerHostRef.current}
                />
              )}
            </div>
        </div>
        </div>
      )}
    </>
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
          style={{ pointerEvents: 'auto' }}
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

function RoleStopPointEditor({ plan, onSave }: { plan: PcRoleStagePlan | null; onSave: (endPages: number[]) => Promise<void> }) {
  const [draft, setDraft] = useState<string>(() => (plan?.stages ?? []).map(s => String(s.endPage)).join(', '))
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    setDraft((plan?.stages ?? []).map(s => String(s.endPage)).join(', '))
  }, [plan])

  if (!plan || plan.totalPages <= 0) return null

  async function handleSave() {
    const parsed = draft.split(/[,，\s]+/).map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n >= 1)
    if (parsed.length === 0) {
      setMsg('请输入至少一个正整数页码')
      return
    }
    setSaving(true)
    setMsg(null)
    try {
      await onSave(parsed)
      setMsg('已保存停读页码')
    } catch {
      setMsg('保存失败，请确认页码递增且不超过总页数')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="v2-stage-editor" data-testid="role-stop-editor">
      <div className="v2-stage-head">
        <h3>停读页码（共 {plan.totalPages} 页）</h3>
        <span className="v2-stage-source">
          {plan.source === 'reviewed' ? '管理员确认' : plan.source === 'ai' ? 'AI 识别' : '阶段未定'}
        </span>
      </div>
      <div className="v2-stage-edit-row">
        <input
          type="text"
          value={draft}
          aria-label="各阶段停读页码，用逗号分隔"
          placeholder={`例如：7, 8, 19, ${plan.totalPages}`}
          onChange={e => setDraft(e.target.value)}
        />
        <button type="button" className="tx" disabled={saving} onClick={() => { void handleSave() }}>
          {saving ? '保存中' : '保存页码'}
        </button>
      </div>
      {msg && <p className="v2-stage-msg" role="status">{msg}</p>}
    </section>
  )
}
