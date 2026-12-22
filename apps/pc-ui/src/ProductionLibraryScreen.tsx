import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { groupPhases } from './phase-groups'
import { Library } from './v3/Library'
import { fitScreen } from './v3/kit'
import type { Book, BookAction, LibraryProps } from './v3/Library'
import {
  ErrataSheet,
  FilesTab,
  FlowTab,
  MusicTab,
  Originals,
  OverviewTab,
  PagesTab,
  PageViewer,
  RoleSheet,
  RolesTab,
} from './v3/Originals'
import type {
  FileInfo,
  Intro,
  OriginalsTab,
  Page,
  PageKind,
  Picture,
  RoleInfo,
  Song,
  Stops,
} from './v3/Originals'
import { LibraryCoverPicker } from './LibraryCoverPicker'
import type {
  PcIntroRoleReview,
  PcIntroSource,
  PcInventoryEntry,
  PcLibraryIntroReview,
  PcLibraryPreview,
  PcLibraryRow,
  PcPackageKey,
  WebView2Adapter,
} from './webview2-adapter'
import type { PcActionRequest, PcQuarantinedPackage } from './pc-shell-contract'
import { usePendingActions } from './usePendingActions'
import {
  getCachedSourceThumbnailUrl,
  getIntroReviewSnapshot,
  setCachedIntroReview,
  useCachedSourcePreview,
} from './useSourceThumbnails'

type Run = (request: PcActionRequest) => Promise<boolean>

const NO_ROWS: readonly PcLibraryRow[] = []
export const CATALOG_LOAD_TIMEOUT_MS = 10_000
export const PREVIEW_LOAD_TIMEOUT_MS = 10_000

const INVENTORY_GROUP_ORDER = [
  'Handbook',
  'Role',
  'ClueCard',
  'Audio',
  'CoverCandidate',
  'RolePoster',
  'Errata',
  'BgmTracklist',
  'BgmUsage',
  'ReferenceLink',
  'Excluded',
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

type OriginalPageRecord = {
  id: string
  kindId: 'roles' | 'clues' | 'handbook' | 'truth'
  groupName: string
  name: string
  source: PcIntroSource
  twoSided: boolean
}

type ViewerState = {
  title: string
  pages: readonly OriginalPageRecord[]
  at: number
  pair: boolean
}

function sourceCacheKey(fileId: string, pageNumber: number): string {
  return `${fileId}::${pageNumber}`
}

function parseClueGroupName(source: PcIntroSource): string {
  if (source.groupName && source.groupName.trim()) return source.groupName.trim()
  const parts = source.fileName.split(' · ').map(part => part.trim()).filter(Boolean)
  if (parts.length >= 3) return parts[1]
  return ''
}

function formatClueLabel(source: PcIntroSource): string {
  const parts = source.fileName.split(' · ').map(part => part.trim()).filter(Boolean)
  if (parts.length >= 3) return parts.slice(2).join(' · ')
  return source.fileName
}

function extractHandbookJumpPage(docs: readonly { plainText: string }[], totalHandbookPages: number): number | null {
  if (totalHandbookPages <= 0) return null
  for (const doc of docs) {
    const match = doc.plainText.match(/手册\s*第\s*(\d+)\s*页/)
    if (!match) continue
    const page = Number(match[1])
    if (Number.isInteger(page) && page >= 1 && page <= totalHandbookPages) {
      return page
    }
  }
  return null
}

function mapIntroStatus(status: 'confirmed' | 'pending' | 'missing' | undefined): Intro['status'] {
  if (status === 'confirmed') return 'open'
  if (status === 'pending') return 'wait'
  return 'none'
}

export type ProductionLibraryActiveSession = Readonly<{
  title: string
  phaseTitle: string
  onContinue: () => void
  /** 现在不能重开就不给 */
  onRestart?: () => void
}>

export type ProductionLibraryBackgroundImport = Readonly<{
  title: string
  playerCount?: number
  progress?: number
  ready?: boolean
  onReturn: () => void
}>

export type ProductionLibraryResumeTarget = Readonly<{
  title: string
  note?: string
  key: PcPackageKey
}>

const BG_IMPORT_BOOK_ID = '__bg_import__'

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
  backgroundImport,
  autoOpenOriginalsKey,
  onAutoOpenOriginalsHandled,
  onIncompleteResumeChange,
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
  backgroundImport?: ProductionLibraryBackgroundImport | null
  autoOpenOriginalsKey?: PcPackageKey | null
  onAutoOpenOriginalsHandled?: () => void
  onIncompleteResumeChange?: (target: ProductionLibraryResumeTarget | null) => void
}) {
  // null 表示还没收到有效目录；只有宿主成功返回 [] 才是空书架。
  const [catalog, setRows] = useState<readonly PcLibraryRow[] | null>(null)
  const rows = catalog ?? NO_ROWS
  const [selected, setSelected] = useState<PcLibraryRow | null>(null)
  const [bgSelected, setBgSelected] = useState(false)
  const [people, setPeople] = useState<number>(() => readPersistedPeople() ?? 0)
  const [allOpen, setAllOpen] = useState(false)
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [introReviewCache, setIntroReviewCache] = useState<Record<string, PcLibraryIntroReview>>(() => getIntroReviewSnapshot())
  const [localLastPlayed, setLocalLastPlayed] = useState<Record<string, number>>(() => readLocalLastPlayed())
  const [error, setError] = useState('')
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

  type DrawerView = 'detail' | 'source' | 'role' | 'errata' | 'cover'

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [tab, setTab] = useState<OriginalsTab>('over')
  const [pageKind, setPageKind] = useState<string>('roles')
  const [coverOpen, setCoverOpen] = useState(false)
  const [errataOpen, setErrataOpen] = useState(false)
  const [roleId, setRoleId] = useState<string | null>(null)
  const [viewer, setViewer] = useState<ViewerState | null>(null)
  const [sourceImages, setSourceImages] = useState<Record<string, Picture>>({})
  const inFlightSourcesRef = useRef(new Set<string>())

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playingTrackOrder, setPlayingTrackOrder] = useState<number | null>(null)
  const [musicError, setMusicError] = useState('')

  const [narrow, setNarrow] = useState(() => (typeof window !== 'undefined' ? fitScreen(window.innerWidth, window.innerHeight).narrow : false))
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setNarrow(fitScreen(window.innerWidth, window.innerHeight).narrow)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const drawerTriggerRef = useRef<HTMLElement | null>(null)
  const shouldReturnDrawerFocusRef = useRef(false)
  const prevResetNonceRef = useRef(resetDetailNonce ?? 0)

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.onended = null
      audioRef.current.onerror = null
      try {
        audioRef.current.pause()
        audioRef.current.src = ''
      } catch {
        // ignore audio cleanup failures in headless environments
      }
      audioRef.current = null
    }
    setPlayingTrackOrder(null)
  }, [])

  useEffect(() => () => stopAudio(), [stopAudio])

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
        setCoverOpen(false)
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

  // 切页、关详情、开选封面或换书时停止音乐试听
  useEffect(() => {
    if (!drawerOpen || coverOpen || tab !== 'music') {
      stopAudio()
      setMusicError('')
    }
  }, [drawerOpen, coverOpen, tab, selectedKey, stopAudio])

  const sortedRows = useMemo(
    () => sortShelfRows(rows, true, localLastPlayed),
    [rows, localLastPlayed],
  )
  const empty = catalog !== null && rows.length === 0

  const selectBook = useCallback((row: PcLibraryRow) => {
    setError('')
    const nextKey = libraryRowKey(row.key)
    const isSameSelection = selectedKey === nextKey
    if (!isSameSelection) {
      stopAudio()
      setSelected({ ...row })
      setTab('over')
      setPageKind('roles')
      setCoverOpen(false)
      setErrataOpen(false)
      setRoleId(null)
      setViewer(null)
      setSourceImages({})
      inFlightSourcesRef.current.clear()
      writePersistedSelection(row)
      if (typeof adapter.command === 'function') {
        void adapter.command({ command: 'library.select', payload: row.key }).catch(() => {})
      }
    }
  }, [adapter, selectedKey, stopAudio])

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
    setDrawerOpen(true)
    setCoverOpen(false)
    playUiSound('tap')
  }, [])

  const closeDrawer = useCallback((returnFocus = true) => {
    stopAudio()
    shouldReturnDrawerFocusRef.current = returnFocus
    setDrawerOpen(false)
    setTab('over')
    setCoverOpen(false)
    setErrataOpen(false)
    setRoleId(null)
    setViewer(null)
  }, [stopAudio])

  useEffect(() => {
    if (drawerOpen) return
    if (!shouldReturnDrawerFocusRef.current) return
    shouldReturnDrawerFocusRef.current = false
    const rawTarget = drawerTriggerRef.current
    drawerTriggerRef.current = null
    const target = rawTarget && rawTarget !== document.body && rawTarget.isConnected
      ? rawTarget
      : document.querySelector<HTMLElement>('.now1 button.tx')
    if (target && target.isConnected) {
      target.focus()
    }
  }, [drawerOpen])

  useEffect(() => {
    const nextNonce = resetDetailNonce ?? 0
    if (nextNonce === prevResetNonceRef.current) return
    prevResetNonceRef.current = nextNonce
    if (allOpen) setAllOpen(false)
    if (drawerOpen) closeDrawer(false)
  }, [resetDetailNonce, allOpen, drawerOpen, closeDrawer])

  const previewSource = useCachedSourcePreview(adapter, selected, selectedKey, drawerOpen)

  // 切换书本或收到新的 introReview 时，把已有缓存 URL 预填入 sourceImages
  useEffect(() => {
    if (!selectedKey || !introReview) return
    const seeded: Record<string, Picture> = {}
    const collect = (list?: readonly PcIntroSource[] | null) => {
      if (!list) return
      for (const s of list) {
        const cached = getCachedSourceThumbnailUrl(selectedKey, s)
        if (cached) seeded[sourceCacheKey(s.fileId, s.pageNumber)] = cached
      }
    }
    collect(introReview.synopsisSources)
    collect(introReview.clueSources)
    collect(introReview.handbookSources)
    collect(introReview.truthSources)
    collect(introReview.roleBookSources)
    for (const role of introReview.roles) collect(role.sources)
    if (Object.keys(seeded).length > 0) {
      setSourceImages(prev => ({ ...seeded, ...prev }))
    }
  }, [selectedKey, introReview])

  const requestSourceImage = useCallback((source: PcIntroSource, forceRetry = false) => {
    if (!selected || !drawerOpen) return
    const key = sourceCacheKey(source.fileId, source.pageNumber)
    if (!forceRetry) {
      const cached = getCachedSourceThumbnailUrl(selectedKey, source)
      if (cached) {
        setSourceImages(prev => (prev[key] === cached ? prev : { ...prev, [key]: cached }))
        return
      }
      if (inFlightSourcesRef.current.has(key)) return
    } else {
      setSourceImages(prev => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }

    const requestBookKey = selectedKey
    inFlightSourcesRef.current.add(key)
    void previewSource(source).then(url => {
      if (selectedKey !== requestBookKey) return
      setSourceImages(prev => ({ ...prev, [key]: url || null }))
    }).catch(() => {
      if (selectedKey !== requestBookKey) return
      setSourceImages(prev => ({ ...prev, [key]: null }))
    }).finally(() => {
      inFlightSourcesRef.current.delete(key)
    })
  }, [drawerOpen, previewSource, selected, selectedKey])

  const confirmIntro = useCallback(async (kind: 'synopsis' | 'role', targetRoleId: string, text: string, clearImage = false) => {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.confirmIntro({ package: selected.key, kind, roleId: targetRoleId, text, clearImage })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
    void adapter.previewLibrary(selected.key).then(refreshed => {
      setPreviewCache(prev => ({ ...prev, [key]: refreshed }))
    }).catch(() => {})
  }, [adapter, selected])

  const saveStopPoints = useCallback(async (targetRoleId: string, endPages: number[]) => {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.saveStopPoints({ package: selected.key, roleId: targetRoleId, endPages })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
  }, [adapter, selected])

  const reanalyzeStopPoints = useCallback(async () => {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.reanalyzeStopPoints(selected.key)
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
  }, [adapter, selected])

  const replaceRoleAvatar = useCallback(async (targetRoleId: string, file: File) => {
    if (!selected) throw new Error('no-selection')
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('read-failed')))
      reader.onerror = () => reject(new Error('read-failed'))
      reader.readAsDataURL(file)
    })
    const key = libraryRowKey(selected.key)
    const updated = await adapter.replaceRoleAvatar({ package: selected.key, roleId: targetRoleId, dataUrl })
    setCachedIntroReview(key, updated)
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
  }, [adapter, selected])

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
    if (backgroundImport && !backgroundImport.ready && backgroundImport.title && row.title === backgroundImport.title) {
      return Math.max(0, Math.min(100, backgroundImport.progress ?? 0))
    }
    if (!importingProgress) return undefined
    const key = libraryRowKey(row.key)
    const value = importingProgress[key] ?? importingProgress[row.key.packageId]
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : undefined
  }, [backgroundImport, importingProgress])

  const matchedBackgroundRowKey = useMemo(() => {
    if (!backgroundImport?.title) return null
    const match = sortedRows.find(row => row.title === backgroundImport.title)
    return match ? libraryRowKey(match.key) : null
  }, [backgroundImport, sortedRows])

  const hasSyntheticBackgroundBook = Boolean(backgroundImport && !matchedBackgroundRowKey)

  useEffect(() => {
    if (!hasSyntheticBackgroundBook && bgSelected) {
      setBgSelected(false)
    }
  }, [bgSelected, hasSyntheticBackgroundBook])

  useEffect(() => {
    if (!onIncompleteResumeChange || catalog === null) return
    const firstIncomplete = sortedRows.find(row => !row.canStart)
    if (!firstIncomplete) {
      onIncompleteResumeChange(null)
      return
    }
    onIncompleteResumeChange({
      title: firstIncomplete.title,
      note: firstIncomplete.readinessSummary?.trim() || '上次还没整理完',
      key: firstIncomplete.key,
    })
  }, [catalog, onIncompleteResumeChange, sortedRows])

  useEffect(() => {
    if (!autoOpenOriginalsKey || catalog === null) return
    const targetKey = libraryRowKey(autoOpenOriginalsKey)
    const match = sortedRows.find(row => libraryRowKey(row.key) === targetKey)
      ?? sortedRows.find(row => row.key.packageId === autoOpenOriginalsKey.packageId)
    if (match) {
      setBgSelected(false)
      setSelected(match)
      writePersistedSelection(match)
      setTab('over')
      setCoverOpen(false)
      setErrataOpen(false)
      setRoleId(null)
      setViewer(null)
      setDrawerOpen(true)
    }
    onAutoOpenOriginalsHandled?.()
  }, [autoOpenOriginalsKey, catalog, onAutoOpenOriginalsHandled, sortedRows])

  const v3Books: readonly Book[] | null = useMemo(() => {
    if (catalog === null) return null
    const mapped = sortedRows.map(row => {
      const key = libraryRowKey(row.key)
      const rowPreview = previewCache[key]
      const rowIntro = introReviewCache[key]
      const about = rowIntro?.synopsisText?.trim() || rowPreview?.synopsis?.trim() || undefined
      const firstBlocker = rowPreview?.readinessBlockers?.find(item => item.trim().length > 0)?.trim()
      const isBgMatched = matchedBackgroundRowKey === key && backgroundImport
      const missing = isBgMatched && backgroundImport.ready
        ? '已读完，点开继续整理'
        : row.canStart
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
    if (hasSyntheticBackgroundBook && backgroundImport) {
      return [
        {
          id: BG_IMPORT_BOOK_ID,
          title: backgroundImport.title || '正在导入的剧本',
          players: backgroundImport.playerCount ?? 0,
          cover: null,
          tone: null,
          progress: backgroundImport.ready ? undefined : Math.max(0, Math.min(100, backgroundImport.progress ?? 0)),
          missing: backgroundImport.ready ? '已读完，点开继续整理' : undefined,
        },
        ...mapped,
      ]
    }
    return mapped
  }, [
    catalog,
    sortedRows,
    previewCache,
    introReviewCache,
    matchedBackgroundRowKey,
    backgroundImport,
    matchedStoppedKey,
    activeSession,
    getRowProgress,
    hasSyntheticBackgroundBook,
  ])

  const selectedBook = useMemo<Book | null>(() => {
    if (bgSelected && hasSyntheticBackgroundBook) return null
    if (!selected) return null
    return v3Books?.find(book => book.id === selectedKey) ?? {
      id: selectedKey,
      title: selected.title,
      players: selected.playerCount,
      cover: shelfCoverUrl(selected.coverUrl),
      tone: selected.accentColor ?? null,
    }
  }, [bgSelected, hasSyntheticBackgroundBook, selected, selectedKey, v3Books])

  const selectedProgress = selected && !bgSelected ? getRowProgress(selected) : undefined
  const isActiveBook = Boolean(!bgSelected && activeSession && matchedStoppedKey === selectedKey)
  const isSelectedBgBook = Boolean(
    backgroundImport && (
      (bgSelected && hasSyntheticBackgroundBook)
      || (!bgSelected && matchedBackgroundRowKey && matchedBackgroundRowKey === selectedKey)
    ),
  )

  const actions: readonly BookAction[] = useMemo(() => {
    if (isSelectedBgBook && backgroundImport) {
      const list: BookAction[] = [
        {
          label: backgroundImport.ready ? '继续整理' : '查看导入进度',
          onPress: backgroundImport.onReturn,
        },
      ]
      if (!bgSelected && selected) {
        list.push({ label: '看原件', onPress: () => openDrawer() })
      }
      return list
    }
    if (!selected) return []
    if (selectedProgress !== undefined) {
      return [{ label: '看原件', onPress: () => openDrawer() }]
    }
    if (isActiveBook && activeSession) {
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
  }, [
    isSelectedBgBook,
    backgroundImport,
    bgSelected,
    selected,
    selectedProgress,
    isActiveBook,
    activeSession,
    startOrContinue,
    startPending,
    openDrawer,
  ])

  const handleOpenBook = useMemo(() => {
    if (isSelectedBgBook && backgroundImport) {
      return () => backgroundImport.onReturn()
    }
    if (!selected || selectedProgress !== undefined) return undefined
    return (id: string) => {
      if (id === BG_IMPORT_BOOK_ID && backgroundImport) {
        backgroundImport.onReturn()
        return
      }
      if (matchedBackgroundRowKey === id && backgroundImport) {
        backgroundImport.onReturn()
        return
      }
      const target = sortedRows.find(row => libraryRowKey(row.key) === id) ?? selected
      if (!target || getRowProgress(target) !== undefined) return
      if (activeSession && matchedStoppedKey === id) activeSession.onContinue()
      else startOrContinue(target)
    }
  }, [
    isSelectedBgBook,
    backgroundImport,
    selected,
    selectedProgress,
    matchedBackgroundRowKey,
    sortedRows,
    getRowProgress,
    activeSession,
    matchedStoppedKey,
    startOrContinue,
  ])

  const handlePickById = useCallback((id: string) => {
    if (id === BG_IMPORT_BOOK_ID && hasSyntheticBackgroundBook) {
      setBgSelected(true)
      return
    }
    const row = sortedRows.find(item => libraryRowKey(item.key) === id)
    if (row) {
      setBgSelected(false)
      selectBook(row)
    }
  }, [hasSyntheticBackgroundBook, sortedRows, selectBook])

  const handleImport = useCallback(() => {
    // 后台还有一本在导，点这里是回去接着导，不能另开一份把它冲掉
    if (backgroundImport) {
      backgroundImport.onReturn()
      return
    }
    fireLocked('wizard.open', () => run({ command: 'wizard.open', payload: {} }))
  }, [backgroundImport, fireLocked, run])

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
  const readinessBlockers = useMemo(() => {
    if (!selected || selected.canStart) return []
    const list = preview?.readinessBlockers?.filter(item => item.trim().length > 0) ?? []
    return list.length > 0 ? list : [readinessLabel]
  }, [preview, readinessLabel, selected])

  // 四类原件结构化列表（角色本、线索卡、手册、真相）
  const originalCatalog = useMemo(() => {
    const recordsById = new Map<string, OriginalPageRecord>()
    const register = (record: OriginalPageRecord) => {
      recordsById.set(record.id, record)
      return record
    }

    const roleRecords: OriginalPageRecord[] = []
    if (introReview?.roleBookSources && introReview.roleBookSources.length > 0) {
      const nameOf = new Map(introReview.roles.map(role => [role.roleId, role.displayName]))
      for (const source of introReview.roleBookSources) {
        const role = source.groupName?.trim() // 宿主给的是角色编号
        const groupName = role ? nameOf.get(role) ?? role : source.fileName
        const id = `roles:${groupName}:${source.fileId}:${source.pageNumber}`
        roleRecords.push(register({
          id,
          kindId: 'roles',
          groupName,
          name: `${groupName} 第 ${source.pageNumber} 页`,
          source,
          twoSided: false,
        }))
      }
    } else if (introReview) {
      for (const role of introReview.roles) {
        for (const source of role.sources) {
          const id = `roles:${role.roleId}:${source.fileId}:${source.pageNumber}`
          if (recordsById.has(id)) continue
          roleRecords.push(register({
            id,
            kindId: 'roles',
            groupName: role.displayName,
            name: `${role.displayName} 第 ${source.pageNumber} 页`,
            source,
            twoSided: false,
          }))
        }
      }
    }

    const clueRecords: OriginalPageRecord[] = []
    for (const source of introReview?.clueSources ?? []) {
      const id = `clues:${source.fileId}:${source.pageNumber}`
      if (recordsById.has(id)) continue
      clueRecords.push(register({
        id,
        kindId: 'clues',
        groupName: parseClueGroupName(source),
        name: formatClueLabel(source),
        source,
        twoSided: source.fileId.startsWith('pc-clue:two:'),
      }))
    }

    const handbookSourceList = introReview?.handbookSources && introReview.handbookSources.length > 0
      ? introReview.handbookSources
      : (introReview?.synopsisSources ?? [])
    const handbookFileNames = new Set(handbookSourceList.map(s => s.fileName))
    const handbookRecords: OriginalPageRecord[] = []
    for (const source of handbookSourceList) {
      const id = `handbook:${source.fileId}:${source.pageNumber}`
      if (recordsById.has(id)) continue
      handbookRecords.push(register({
        id,
        kindId: 'handbook',
        groupName: handbookFileNames.size > 1 ? source.fileName : '',
        name: `第 ${source.pageNumber} 页`,
        source,
        twoSided: false,
      }))
    }

    const truthSourceList = introReview?.truthSources ?? []
    const truthFileNames = new Set(truthSourceList.map(s => s.fileName))
    const truthRecords: OriginalPageRecord[] = []
    for (const source of truthSourceList) {
      const id = `truth:${source.fileId}:${source.pageNumber}`
      if (recordsById.has(id)) continue
      truthRecords.push(register({
        id,
        kindId: 'truth',
        groupName: truthFileNames.size > 1 ? source.fileName : '',
        name: `第 ${source.pageNumber} 页`,
        source,
        twoSided: false,
      }))
    }

    return {
      recordsById,
      byKind: {
        roles: roleRecords,
        clues: clueRecords,
        handbook: handbookRecords,
        truth: truthRecords,
      },
    }
  }, [introReview])

  const resolvePageImage = useCallback((source: PcIntroSource): Picture => {
    const key = sourceCacheKey(source.fileId, source.pageNumber)
    if (Object.hasOwn(sourceImages, key)) return sourceImages[key]
    const cached = getCachedSourceThumbnailUrl(selectedKey, source)
    return cached ?? undefined
  }, [selectedKey, sourceImages])

  const toV3Page = useCallback((record: OriginalPageRecord): Page => ({
    id: record.id,
    name: record.name,
    image: resolvePageImage(record.source),
    twoSided: record.twoSided || undefined,
    back: record.twoSided
      ? resolvePageImage({ ...record.source, pageNumber: 2, thumbnailUrl: undefined })
      : undefined,
  }), [resolvePageImage])

  const pageKinds: readonly PageKind[] = useMemo(() => {
    const buildGroups = (records: readonly OriginalPageRecord[]) => {
      const map = new Map<string, Page[]>()
      for (const rec of records) {
        const list = map.get(rec.groupName)
        const page = toV3Page(rec)
        if (list) list.push(page)
        else map.set(rec.groupName, [page])
      }
      return Array.from(map.entries()).map(([name, pages]) => ({ name, pages }))
    }

    return [
      { id: 'roles', label: '角色本', shape: 'page', groups: buildGroups(originalCatalog.byKind.roles) },
      { id: 'clues', label: '线索卡', shape: 'card', groups: buildGroups(originalCatalog.byKind.clues) },
      { id: 'handbook', label: '手册', shape: 'page', groups: buildGroups(originalCatalog.byKind.handbook) },
      { id: 'truth', label: '真相', shape: 'page', groups: buildGroups(originalCatalog.byKind.truth) },
    ]
  }, [originalCatalog, toV3Page])

  const openSource = useCallback((source: PcIntroSource, title: string, pair: boolean) => {
    const record: OriginalPageRecord = {
      id: `single:${source.fileId}:${source.pageNumber}`,
      kindId: 'handbook',
      groupName: '',
      name: `${source.fileName} 第 ${source.pageNumber} 页`,
      source,
      twoSided: source.fileId.startsWith('pc-clue:two:'),
    }
    setViewer({ title, pages: [record], at: 0, pair })
    playUiSound('land')
  }, [])

  const openOriginalPageById = useCallback((id: string) => {
    const target = originalCatalog.recordsById.get(id)
    if (!target) return
    const list = originalCatalog.byKind[target.kindId]
    const index = list.findIndex(item => item.id === id)
    if (index < 0) return
    const title = target.kindId === 'roles'
      ? '角色本'
      : target.kindId === 'clues'
        ? '线索卡'
        : target.kindId === 'handbook'
          ? '组织者手册'
          : '真相'
    setViewer({
      title,
      pages: list,
      at: index,
      pair: target.kindId === 'handbook',
    })
    playUiSound('land')
  }, [originalCatalog])

  const handlePageNeed = useCallback((id: string, back = false) => {
    const record = originalCatalog.recordsById.get(id)
      ?? viewer?.pages.find(p => p.id === id)
    if (!record) return
    const source = back && record.twoSided
      ? { ...record.source, pageNumber: 2, thumbnailUrl: undefined }
      : record.source
    requestSourceImage(source, false)
  }, [originalCatalog, requestSourceImage, viewer])

  const handlePageRetry = useCallback((id: string, back = false) => {
    const record = originalCatalog.recordsById.get(id)
      ?? viewer?.pages.find(p => p.id === id)
    if (!record) return
    const source = back && record.twoSided
      ? { ...record.source, pageNumber: 2, thumbnailUrl: undefined }
      : record.source
    requestSourceImage(source, true)
  }, [originalCatalog, requestSourceImage, viewer])

  // p07 概览数据
  const overviewIntro = useMemo<Intro | undefined>(() => {
    if (!introReview) return undefined
    const firstSource = introReview.synopsisSources[0]
    return {
      text: introReview.synopsisText ?? '',
      status: mapIntroStatus(introReview.synopsisStatus),
      onSave: text => confirmIntro('synopsis', '', text),
      source: firstSource
        ? {
            label: `${firstSource.fileName} 第 ${firstSource.pageNumber} 页`,
            onOpen: () => openSource(firstSource, '剧本简介出处', false),
          }
        : undefined,
    }
  }, [confirmIntro, introReview, openSource])

  const overviewKinds = useMemo(() => {
    const items: { id: 'roles' | 'clues' | 'handbook' | 'truth'; label: string; unit: string }[] = [
      { id: 'roles', label: '角色本', unit: '页' },
      { id: 'clues', label: '线索卡', unit: '张' },
      { id: 'handbook', label: '手册', unit: '页' },
      { id: 'truth', label: '真相', unit: '页' },
    ]
    return items.map(item => {
      const list = originalCatalog.byKind[item.id]
      const first = list[0]
      return {
        id: item.id,
        label: item.label,
        count: list.length > 0 ? `${list.length} ${item.unit}` : '还没有',
        image: first ? resolvePageImage(first.source) : null,
        onNeed: first ? () => requestSourceImage(first.source) : undefined,
        onOpen: () => {
          setPageKind(item.id)
          setTab('pages')
          playUiSound('tap')
        },
      }
    })
  }, [originalCatalog, requestSourceImage, resolvePageImage])

  // p08 角色数据
  const roleEntries = useMemo(() => {
    if (introReview) {
      return introReview.roles.map(role => ({
        id: role.roleId,
        name: role.displayName,
        review: role as PcIntroRoleReview,
      }))
    }
    return (preview?.roles ?? []).map(role => ({
      id: role.name,
      name: role.name,
      review: undefined as PcIntroRoleReview | undefined,
    }))
  }, [introReview, preview])

  const v3Roles: readonly RoleInfo[] = useMemo(() => roleEntries.map(role => {
    const firstSource = role.review?.sources[0]
    return {
      id: role.id,
      name: role.name,
      image: role.review?.imageUrl ?? null,
      intro: {
        text: role.review?.description ?? '',
        status: mapIntroStatus(role.review?.status),
        onSave: role.review ? text => confirmIntro('role', role.id, text) : undefined,
        source: firstSource
          ? {
              label: `${firstSource.fileName} 第 ${firstSource.pageNumber} 页`,
              onOpen: () => openSource(firstSource, `${role.name}简介出处`, false),
            }
          : undefined,
      },
    }
  }), [confirmIntro, openSource, roleEntries])

  const activeRoleEntry = roleId ? roleEntries.find(r => r.id === roleId) ?? null : null
  const activeV3Role = roleId ? v3Roles.find(r => r.id === roleId) ?? null : null

  const activeRoleStops = useMemo<Stops | undefined>(() => {
    if (!activeRoleEntry) return undefined
    const plan = introReview?.roleReadingStages?.find(p => p.roleId === activeRoleEntry.id)
    if (!plan || plan.totalPages <= 0) return undefined
    return {
      total: plan.totalPages,
      list: plan.stages.map(st => ({
        label: st.label,
        page: st.endPage,
        why: st.stopEvidence ?? (plan.source === 'reviewed' ? '管理员确认' : plan.source === 'ai' ? 'AI 识别' : undefined),
      })),
      onSave: pages => saveStopPoints(activeRoleEntry.id, pages),
      onAgain: () => reanalyzeStopPoints(),
    }
  }, [activeRoleEntry, introReview, reanalyzeStopPoints, saveStopPoints])

  // p09 流程数据（使用现成 groupPhases，不编造 gives 与 notes）
  const flowActs = useMemo(() => {
    const phases = preview?.phases ?? []
    if (phases.length === 0) return []
    const grouped = groupPhases(phases)
    return grouped.map(group => ({
      name: grouped.length === 1 && group.label === '流程' ? '' : group.label,
      phases: phases.slice(group.start, group.end).map((phase, offset) => ({
        id: `${group.start + offset}`,
        title: phase.title,
      })),
    }))
  }, [preview])

  // p11 音乐试听
  const toggleTrack = useCallback((order: number, audioUrl: string) => {
    if (playingTrackOrder === order) {
      stopAudio()
      return
    }
    stopAudio()
    setMusicError('')
    const audio = new Audio(audioUrl)
    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null
        setPlayingTrackOrder(null)
      }
    }
    audio.onerror = () => {
      if (audioRef.current === audio) {
        audioRef.current = null
        setPlayingTrackOrder(null)
        setMusicError('这首歌放不出来，请检查包内音频文件')
      }
    }
    audioRef.current = audio
    setPlayingTrackOrder(order)
    void audio.play().catch(() => {
      if (audioRef.current === audio) {
        audioRef.current = null
        setPlayingTrackOrder(null)
        setMusicError('这首歌放不出来，请检查包内音频文件')
      }
    })
  }, [playingTrackOrder, stopAudio])

  const v3Songs: readonly Song[] = useMemo(() => {
    const tracks = preview?.bgmSummary?.tracks ?? []
    return tracks.map(track => {
      const missing = !track.matchedAudioPath
      const playUrl = !missing ? track.previewAudioUrl ?? null : null
      return {
        id: String(track.order),
        title: track.title,
        artist: track.artist || undefined,
        where: track.usedInPhases,
        missing,
        playing: playingTrackOrder === track.order,
        onPlay: playUrl ? () => toggleTrack(track.order, playUrl) : undefined,
      }
    })
  }, [playingTrackOrder, preview, toggleTrack])

  // p12 清单数据（不传批量归类回调，仅展示与同类合并）
  const filesData = useMemo(() => {
    const inv = preview?.importInventory
    if (!inv) return { total: null as number | null, ask: [] as Parameters<typeof FilesTab>[0]['ask'], groups: [] as Parameters<typeof FilesTab>[0]['groups'] }

    const toFileInfo = (entry: PcInventoryEntry): FileInfo => {
      const notes = [
        entry.relativePath !== entry.fileName ? entry.relativePath : '',
        entry.assignedRoleId ? `角色：${entry.assignedRoleId}` : '',
        entry.duplicateSources && entry.duplicateSources.length > 0 ? '另有副本' : '',
        entry.reason || '',
      ].filter(Boolean)
      return {
        id: entry.relativePath,
        name: entry.fileName,
        note: notes.length > 0 ? notes.join(' · ') : undefined,
      }
    }

    const pendingEntries = inv.entries.filter(e => !e.isUnused && e.disposition === 'Pending')
    const unusedEntries = inv.entries.filter(e => Boolean(e.isUnused))
    const ask: { id: string; title: string; note?: string; files: FileInfo[] }[] = []
    if (pendingEntries.length > 0) {
      ask.push({
        id: 'Pending',
        title: `${pendingEntries.length} 个文件待定用途`,
        note: selected?.canStart ? '已原样保留登记，点开可查看文件名' : '点左边「接着整理」回导入向导归类',
        files: pendingEntries.map(toFileInfo),
      })
    }
    if (unusedEntries.length > 0) {
      ask.push({
        id: 'Unused',
        title: `${unusedEntries.length} 个文件没用上`,
        note: selected?.canStart ? '已保留在剧本目录，点开可查看文件名' : '点左边「接着整理」可在导入向导核对',
        files: unusedEntries.map(toFileInfo),
      })
    }

    const byDisposition = new Map<string, PcInventoryEntry[]>()
    for (const entry of inv.entries) {
      if (entry.isUnused || entry.disposition === 'Pending') continue
      const list = byDisposition.get(entry.disposition)
      if (list) list.push(entry)
      else byDisposition.set(entry.disposition, [entry])
    }
    const orderedKeys = [
      ...INVENTORY_GROUP_ORDER.filter(k => byDisposition.has(k)),
      ...[...byDisposition.keys()].filter(k => !(INVENTORY_GROUP_ORDER as readonly string[]).includes(k)),
    ]
    const groups = orderedKeys.map(disposition => {
      const items = byDisposition.get(disposition) ?? []
      const label = INVENTORY_GROUP_LABELS[disposition] ?? items[0]?.dispositionLabel ?? disposition
      return {
        id: disposition,
        label,
        files: items.map(toFileInfo),
      }
    })
    return { total: inv.entries.length, ask, groups }
  }, [preview, selected?.canStart])

  // p13 官方勘误
  const errataDocs = useMemo(() => {
    const raw = preview?.errataDocuments ?? []
    return raw.map(doc => ({
      title: doc.title,
      lines: doc.plainText.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    }))
  }, [preview])

  const errataJump = useMemo(() => {
    const raw = preview?.errataDocuments ?? []
    const handbookList = originalCatalog.byKind.handbook
    const pageNum = extractHandbookJumpPage(raw, handbookList.length)
    if (pageNum === null) return undefined
    return {
      label: `翻到手册第 ${pageNum} 页`,
      onOpen: () => {
        setErrataOpen(false)
        setViewer({
          title: '组织者手册',
          pages: handbookList,
          at: pageNum - 1,
          pair: true,
        })
      },
    }
  }, [originalCatalog, preview])

  // Originals 侧栏元数据与操作
  const originalsNote = useMemo(() => {
    if (!selected) return ''
    return [
      `${selected.playerCount} 人`,
      preview?.phases.length ? `${preview.phases.length} 环` : null,
      isActiveBook
        ? '本局进行中，暂不可换封面'
        : !selected.canStart
          ? readinessLabel
          : selected.coverUrl
            ? '封面已就绪'
            : null,
    ].filter(Boolean).join(' · ')
  }, [isActiveBook, preview, readinessLabel, selected])

  const originalsStart = useMemo(() => {
    if (!selected || selectedProgress !== undefined) return undefined
    if (isActiveBook && activeSession) {
      return { label: '接着玩', onPress: activeSession.onContinue }
    }
    return {
      label: selected.canStart ? '开局' : '接着整理',
      onPress: () => startOrContinue(selected),
      busy: startPending,
    }
  }, [activeSession, isActiveBook, selected, selectedProgress, startOrContinue, startPending])

  const canChangeCover = Boolean(selected && selected.canStart && !isActiveBook && selectedProgress === undefined)

  const originalsBody = useMemo(() => {
    switch (tab) {
      case 'over':
        return (
          <OverviewTab
            blockers={readinessBlockers}
            intro={overviewIntro}
            kinds={overviewKinds}
            errata={errataDocs.length > 0 ? { onOpen: () => setErrataOpen(true) } : undefined}
          />
        )
      case 'roles':
        return (
          <RolesTab
            roles={v3Roles}
            onOpen={id => {
              setRoleId(id)
              playUiSound('tap')
            }}
          />
        )
      case 'flow':
        return <FlowTab acts={flowActs} />
      case 'pages':
        return (
          <PagesTab
            kinds={pageKinds}
            kind={pageKind}
            onKind={id => {
              setPageKind(id)
              playUiSound('tap')
            }}
            onNeed={id => handlePageNeed(id, false)}
            onOpen={openOriginalPageById}
          />
        )
      case 'music':
        return <MusicTab songs={v3Songs} error={musicError || undefined} />
      case 'files':
        return <FilesTab total={filesData.total} ask={filesData.ask} groups={filesData.groups} />
    }
  }, [
    errataDocs.length,
    filesData,
    flowActs,
    handlePageNeed,
    musicError,
    openOriginalPageById,
    overviewIntro,
    overviewKinds,
    pageKind,
    pageKinds,
    readinessBlockers,
    tab,
    v3Roles,
    v3Songs,
  ])

  const pageSlot = useMemo(() => {
    if (empty || !selected || !selectedBook || !drawerOpen) return undefined
    if (coverOpen) {
      return (
        <LibraryCoverPicker
          key={selectedKey}
          adapter={adapter}
          book={selected.key}
          hasCover={Boolean(selected.coverUrl)}
          onChange={choice => {
            const update = (row: PcLibraryRow) => libraryRowKey(row.key) === selectedKey
              ? { ...row, coverUrl: choice.coverUrl, accentColor: choice.accentColor }
              : row
            setRows(previous => previous?.map(update) ?? null)
            setSelected(previous => (previous ? update(previous) : null))
          }}
          onBack={() => setCoverOpen(false)}
        />
      )
    }
    return (
      <Originals
        book={selectedBook}
        note={originalsNote}
        start={originalsStart}
        onCover={canChangeCover ? () => setCoverOpen(true) : undefined}
        tab={tab}
        onTab={next => {
          setTab(next)
          playUiSound('tap')
        }}
        onClose={() => closeDrawer(true)}
        body={originalsBody}
      />
    )
  }, [
    adapter,
    canChangeCover,
    closeDrawer,
    coverOpen,
    drawerOpen,
    empty,
    originalsBody,
    originalsNote,
    originalsStart,
    selected,
    selectedBook,
    selectedKey,
    tab,
  ])

  const viewerPages = useMemo<readonly Page[]>(() => {
    if (!viewer) return []
    return viewer.pages.map(toV3Page)
  }, [toV3Page, viewer])

  const drawerView: DrawerView = !drawerOpen
    ? 'detail'
    : coverOpen
      ? 'cover'
      : viewer
        ? 'source'
        : errataOpen
          ? 'errata'
          : activeV3Role
            ? 'role'
            : 'detail'

  return (
    <Library
      tone={v3Tone}
      top={resolvedTop}
      books={v3Books}
      picked={bgSelected && hasSyntheticBackgroundBook ? BG_IMPORT_BOOK_ID : (selectedKey || (hasSyntheticBackgroundBook ? BG_IMPORT_BOOK_ID : ''))}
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
      page={pageSlot}
      onBack={drawerOpen && coverOpen ? () => setCoverOpen(false) : undefined}
    >
      {drawerOpen && drawerView !== 'cover' && activeV3Role && activeRoleEntry && (
        <RoleSheet
          role={activeV3Role}
          shown={Boolean(activeRoleEntry.review?.imageUrl)}
          onShown={activeRoleEntry.review?.imageUrl
            ? async on => {
                if (!on) {
                  await confirmIntro('role', activeRoleEntry.id, activeRoleEntry.review?.description ?? '', true)
                }
              }
            : undefined}
          onPicture={file => replaceRoleAvatar(activeRoleEntry.id, file)}
          stops={activeRoleStops}
          onClose={() => setRoleId(null)}
        />
      )}
      {drawerOpen && drawerView !== 'cover' && errataOpen && errataDocs.length > 0 && (
        <ErrataSheet
          docs={errataDocs}
          jump={errataJump}
          onClose={() => setErrataOpen(false)}
        />
      )}
      {drawerOpen && drawerView === 'source' && viewer && (
        <PageViewer
          title={viewer.title}
          pages={viewerPages}
          at={viewer.at}
          onAt={next => setViewer(prev => (prev ? { ...prev, at: next } : null))}
          pair={viewer.pair}
          narrow={narrow}
          onNeed={(id, back) => handlePageNeed(id, Boolean(back))}
          onRetry={(id, back) => handlePageRetry(id, Boolean(back))}
          onClose={() => setViewer(null)}
        />
      )}
    </Library>
  )
}
