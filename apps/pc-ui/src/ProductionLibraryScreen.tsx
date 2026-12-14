/**
 * 书架与原件共用选择、焦点和源页授权。第二版的片名栏和阅读分区只读这些状态；
 * 底层的导入动效、书架分层、来源检查和灯箱归焦保持原有路径。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react'
import { LibraryIndex } from './LibraryIndex'
import { FileText } from 'lucide-react'
import { playUiSound } from './ui-sound'
import {
  computeShelfLayout,
  getVerticalTitleDensity,
  libraryRowKey,
  pickPersistedSelection,
  readLocalLastPlayed,
  readPersistedSelection,
  recordLocalLastPlayed,
  shelfCoverUrl,
  sortShelfRows,
  splitVerticalTitleTokens,
  writePersistedSelection
} from './shelf-layout'
import { LibraryCoverPicker } from './LibraryCoverPicker'
import type { PcIntroRoleReview, PcIntroSource, PcLibraryIntroReview, PcLibraryPreview, PcLibraryRow } from './webview2-adapter'
import type { WebView2Adapter } from './webview2-adapter'
import type { PcActionRequest } from './pc-shell-contract'
import { durationMs, ease as designEase } from './styles/designSpec.generated'
import './styles/ported/library.css'
import './styles/shelf.css'
import './styles/folio.css'

type Run = (request: PcActionRequest) => Promise<boolean>
type PreviewTab = 'ov' | 'roles' | 'flow'
type DrawerView = PreviewTab | 'source'

const roleOrdinals = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾']
const emptySlots = 4
// 前四档是两场均使用深底的原书衣；后两档随产品日夜换底，字色也必须一起换。
const bookToneVars = [
  ['var(--book-tone-0-hi)', 'var(--book-tone-0-lo)', 'var(--book-ink)'],
  ['var(--book-tone-1-hi)', 'var(--book-tone-1-lo)', 'var(--book-ink)'],
  ['var(--book-tone-2-hi)', 'var(--book-tone-2-lo)', 'var(--book-ink)'],
  ['var(--book-tone-3-hi)', 'var(--book-tone-3-lo)', 'var(--book-ink)'],
  ['var(--book-tone-4-hi)', 'var(--book-tone-4-lo)', 'var(--ink)'],
  ['var(--book-tone-5-hi)', 'var(--book-tone-5-lo)', 'var(--ink)'],
] as const

const spineHeightRatios = [0, 0.05, 0.02, 0.07, 0.03] as const

const cnDigits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

// 设计稿书脊上的人数写「六人」，不是「6 人」。
function cnNumber(value: number) {
  if (value <= 10) return cnDigits[value] ?? String(value)
  return String(value)
}

function statusLabel(status: 'confirmed' | 'pending' | 'missing' | undefined) {
  return status === 'confirmed' ? '已公开' : status === 'pending' ? '待确认' : '待抽取'
}

function reducedMotion() {
  if (typeof document !== 'undefined' && document.querySelector('[data-motion="off"]')) return true
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function ProductionLibrary({
  adapter,
  run,
  lastSelectedPackageId
}: {
  adapter: WebView2Adapter
  run: Run
  lastSelectedPackageId?: string | null
}) {
  const [rows, setRows] = useState<readonly PcLibraryRow[]>([])
  const [selected, setSelected] = useState<PcLibraryRow | null>(null)
  const [detailRow, setDetailRow] = useState<PcLibraryRow | null>(null)
  const [enteredBooks, setEnteredBooks] = useState(0)
  // 换书时先把底部信息文字淡出下移（`.txt.swap`），170ms 后换内容再淡入。
  const [shelfTextSwap, setShelfTextSwap] = useState(false)
  const shelfSwapTimer = useRef<number | null>(null)
  const [shelfSize, setShelfSize] = useState<{ width: number; height: number }>({ width: 1200, height: 560 })
  const [shelfBottomPx, setShelfBottomPx] = useState(136)
  const [hotIndex, setHotIndex] = useState(-1)
  const [scrollRow, setScrollRow] = useState(0)
  const hotTimerRef = useRef<number | null>(null)
  const wheelAtRef = useRef(0)
  const faceRef = useRef<Record<number, number>>({})
  const barRef = useRef<HTMLDivElement | null>(null)
  const [arrivalKey, setArrivalKey] = useState('')
  const [arrivalFill, setArrivalFill] = useState(0)
  const [arrivalProgress, setArrivalProgress] = useState(0)
  const [arrivalComplete, setArrivalComplete] = useState(false)
  const [arrivalSettled, setArrivalSettled] = useState(false)
  const [arrivalSpotlightReady, setArrivalSpotlightReady] = useState(false)
  const [arrivalSpotlightX, setArrivalSpotlightX] = useState<number | null>(null)
  const [spotReady, setSpotReady] = useState(false)
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [introReviewCache, setIntroReviewCache] = useState<Record<string, PcLibraryIntroReview>>({})
  const [localLastPlayed, setLocalLastPlayed] = useState<Record<string, number>>(() => readLocalLastPlayed())
  const [error, setError] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [view, setView] = useState<DrawerView>('ov')
  const [roleId, setRoleId] = useState<string | null>(null)
  const [flowDrawn, setFlowDrawn] = useState(false)
  const [drawnFlowCount, setDrawnFlowCount] = useState(0)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const shelfRef = useRef<HTMLDivElement | null>(null)
  const bookRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const roleGridRef = useRef<HTMLDivElement | null>(null)
  const roleCardRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const roleDetailRef = useRef<HTMLDivElement | null>(null)
  const roleBadgeRef = useRef<HTMLSpanElement | null>(null)
  const segRef = useRef<HTMLDivElement | null>(null)
  const segIndicatorRef = useRef<HTMLElement | null>(null)
  const shelfSourceBtnRef = useRef<HTMLButtonElement | null>(null)
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null)
  const drawerTriggerRef = useRef<HTMLElement | null>(null)
  const shouldFocusDrawerRef = useRef(false)
  const shouldReturnDrawerFocusRef = useRef(false)
  const roleBackBtnRef = useRef<HTMLButtonElement | null>(null)
  const roleAnimRef = useRef<Animation | null>(null)
  const pendingRoleFocusRef = useRef<string | null>(null)
  const shouldFocusRoleDetailRef = useRef(false)
  const closeLightboxRef = useRef<(() => void) | null>(null)
  const timersRef = useRef<number[]>([])

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(callback, delay)
    timersRef.current.push(timer)
    return timer
  }, [])

  useEffect(() => () => { timersRef.current.forEach(window.clearTimeout) }, [])

  // ---- 目录 ----
  useEffect(() => {
    let live = true
    const load = (attempt = 0) => {
      void adapter.listLibrary().then(list => {
        if (!live) return
        const previousCountText = window.sessionStorage.getItem('paletale-pc-library-count')
        const previousCount = previousCountText === null ? null : Number(previousCountText)
        if (previousCount === 0 && list.length === 1) {
          const arrival = (lastSelectedPackageId ? list.find(row => row.key.packageId === lastSelectedPackageId) : undefined) ?? list[0]
          setArrivalKey(libraryRowKey(arrival.key))
          setArrivalFill(0)
          setArrivalProgress(0)
          setArrivalComplete(false)
          setArrivalSettled(false)
          setArrivalSpotlightReady(false)
        } else {
          setArrivalKey('')
        }
        window.sessionStorage.setItem('paletale-pc-library-count', String(list.length))
        setRows(list)
        if (list.length === 0) { setSelected(null); setDrawerOpen(false); return }
        setSelected(previous => {
          if (previous) {
            const matched = list.find(row => libraryRowKey(row.key) === libraryRowKey(previous.key))
            if (matched) return matched
          }
          const picked = pickPersistedSelection(list, readPersistedSelection(), lastSelectedPackageId)
          if (picked) { writePersistedSelection(picked); setDetailRow(picked) }
          return picked
        })
      }).catch((err: unknown) => {
        if (!live) return
        const message = err instanceof Error ? err.message : ''
        if ((message === 'context-changed' || message === 'host-rejected') && attempt < 3) {
          window.setTimeout(() => { if (live) load(attempt + 1) }, 40)
          return
        }
        setError('目录读取失败，请刷新。')
      })
    }
    load()
    return () => { live = false }
  }, [adapter, lastSelectedPackageId])

  // 新书落架：书影填满 → 进度线推进（设计稿 p1s1 驱动脚本 at(120/1750/1950)）。
  // 完成态留在书架，点击新书才进入详情。
  useEffect(() => {
    if (!arrivalKey) return
    const fill = schedule(() => setArrivalFill(100), 120)
    const settled = schedule(() => { setArrivalComplete(true); playUiSound('land') }, 1750)
    const progress = schedule(() => setArrivalProgress(72), 1950)
    const done = schedule(() => playUiSound('done'), 4200)
    return () => { window.clearTimeout(fill); window.clearTimeout(settled); window.clearTimeout(progress); window.clearTimeout(done) }
  }, [arrivalKey, schedule])

  const selectedKey = selected ? libraryRowKey(selected.key) : ''
  const preview = selectedKey ? previewCache[selectedKey] ?? null : null
  const hasPreview = Boolean(preview)
  const introReview = selectedKey ? introReviewCache[selectedKey] ?? null : null

  // 预览与简介复核（选中即取，失败留空不阻塞）
  useEffect(() => {
    if (!selected) return
    const key = libraryRowKey(selected.key)
    let live = true
    const loadPreview = (attempt = 0) => {
      void adapter.previewLibrary(selected.key).then(data => {
        if (live) setPreviewCache(prev => ({ ...prev, [key]: data }))
      }).catch((err: unknown) => {
        if (!live) return
        const message = err instanceof Error ? err.message : ''
        if ((message === 'context-changed' || message === 'host-rejected') && attempt < 3) {
          window.setTimeout(() => { if (live) loadPreview(attempt + 1) }, 40)
          return
        }
        setError('预览读取失败，请重新选择。')
      })
    }
    loadPreview()
    void adapter.getIntroReview(selected.key)
      .then(review => { if (live) setIntroReviewCache(prev => ({ ...prev, [key]: review })) })
      .catch(() => { /* 旧宿主未实现 intro-review 时静默降级 */ })
    return () => { live = false }
  }, [adapter, selected])

  const displayedRows = useMemo(
    () => sortShelfRows(rows, rows.length > 4, localLastPlayed),
    [rows, localLastPlayed]
  )
  const empty = displayedRows.length === 0 || (Boolean(arrivalKey) && !arrivalSettled)
  const shelfLayout = useMemo(
    () => computeShelfLayout(shelfSize.width, shelfSize.height, Math.max(1, displayedRows.length), { topInset: 0, bottomInset: 0 }),
    [shelfSize.width, shelfSize.height, displayedRows.length]
  )
  const maxScroll = Math.max(0, shelfLayout.rows - shelfLayout.vis)
  const clampedScroll = Math.max(0, Math.min(maxScroll, scrollRow))
  const selIndex = useMemo(() => {
    if (!selectedKey || displayedRows.length === 0) return 0
    const idx = displayedRows.findIndex(r => libraryRowKey(r.key) === selectedKey)
    return idx >= 0 ? idx : 0
  }, [displayedRows, selectedKey])
  const focusIndex = hotIndex >= 0 && hotIndex < displayedRows.length ? hotIndex : selIndex

  // 测量书架容器与底栏真实尺寸；右侧详情抽屉开关时同步重排
  useLayoutEffect(() => {
    if (empty) return
    const measure = () => {
      const shelfEl = shelfRef.current
      if (shelfEl) {
        const rect = shelfEl.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          setShelfSize(prev => (Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height }))
        }
      }
      const barEl = barRef.current
      if (barEl && barEl.offsetHeight > 0) {
        const nextBottom = barEl.offsetHeight + 48
        setShelfBottomPx(prev => (Math.abs(prev - nextBottom) < 1 ? prev : nextBottom))
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    if (shelfRef.current) observer.observe(shelfRef.current)
    if (barRef.current) observer.observe(barRef.current)
    return () => observer.disconnect()
  }, [empty, drawerOpen])

  // 非空书架入场：逐本去掉 .out（关闭动效时立刻就位）
  const filledShelfCount = displayedRows.length
  useEffect(() => {
    if (empty || filledShelfCount === 0) { setEnteredBooks(0); return }
    if (reducedMotion()) { setEnteredBooks(filledShelfCount); return }
    setEnteredBooks(0)
    const stepDelay = Math.min(45, 500 / filledShelfCount)
    const timers = Array.from({ length: filledShelfCount }, (_, index) =>
      window.setTimeout(() => setEnteredBooks(c => Math.max(c, index + 1)), 60 + index * stepDelay)
    )
    return () => { timers.forEach(window.clearTimeout) }
  }, [empty, filledShelfCount])

  // 空库/落架聚光灯定位
  useLayoutEffect(() => {
    if (!empty) return
    const stage = stageRef.current
    const arrivingSlot = arrivalKey && !arrivalSettled ? shelfRef.current?.querySelector<HTMLElement>('.slot') : null
    if (!stage || !arrivingSlot) return
    const stageRect = stage.getBoundingClientRect()
    const targetRect = arrivingSlot.getBoundingClientRect()
    setArrivalSpotlightX(targetRect.left + targetRect.width / 2 - stageRect.left)
    if (!spotReady && !arrivalKey) requestAnimationFrame(() => setSpotReady(true))
    if (arrivalKey && !arrivalSettled) setArrivalSpotlightReady(true)
  }, [empty, arrivalKey, arrivalSettled, spotReady])

  // 滚轮逐层翻页（触控板惯性防连翻）
  useEffect(() => {
    const shelfEl = shelfRef.current
    if (empty || !shelfEl) return
    const onWheel = (event: WheelEvent) => {
      if (maxScroll <= 0) return
      event.preventDefault()
      if (Math.abs(event.deltaY) < 8 || event.timeStamp - wheelAtRef.current < 420) return
      wheelAtRef.current = event.timeStamp
      setHotIndex(-1)
      setScrollRow(prev => Math.max(0, Math.min(maxScroll, prev + Math.sign(event.deltaY))))
    }
    shelfEl.addEventListener('wheel', onWheel, { passive: false })
    return () => shelfEl.removeEventListener('wheel', onWheel)
  }, [empty, maxScroll])

  const setHot = useCallback((index: number) => {
    if (hotTimerRef.current !== null) {
      window.clearTimeout(hotTimerRef.current)
      hotTimerRef.current = null
    }
    if (index === hotIndex) return
    const delay = index < 0 ? 90 : shelfLayout.mode === 'spine' && hotIndex < 0 ? 60 : 0
    if (delay === 0) {
      setHotIndex(index)
      return
    }
    hotTimerRef.current = window.setTimeout(() => {
      hotTimerRef.current = null
      setHotIndex(index)
    }, delay)
  }, [hotIndex, shelfLayout.mode])

  // 分段控件的金色滑块
  useLayoutEffect(() => {
    const container = segRef.current
    const indicator = segIndicatorRef.current
    if (!container || !indicator) return
    const active = container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    if (!active) return
    indicator.style.transform = `translateX(${active.offsetLeft}px)`
    indicator.style.width = `${active.offsetWidth}px`
  }, [view, drawerOpen, hasPreview])

  // 统计数字从 0 数上来（设计稿 at(500) countUp，750ms easeOutCubic）
  const stats = useMemo(() => {
    const roleCount = introReview?.roles.length ?? preview?.roles.length ?? 0
    return [
      { label: '玩家', value: preview?.playerCount ?? selected?.playerCount ?? 0 },
      { label: '角色', value: roleCount },
      { label: '环节', value: preview?.phases.length ?? 0 },
      { label: '材料', value: preview?.materialCount ?? 0 }
    ]
  }, [introReview, preview, selected])
  const [counted, setCounted] = useState<number[]>([0, 0, 0, 0])

  useEffect(() => {
    if (!drawerOpen) return
    if (reducedMotion()) { setCounted(stats.map(stat => stat.value)); return }
    const targets = stats.map(stat => stat.value)
    setCounted(targets.map(() => 0))
    const started = performance.now()
    const duration = 750
    let frame = 0
    const step = (now: number) => {
      const k = Math.min(1, (now - started) / duration)
      const eased = 1 - Math.pow(1 - k, 3)
      setCounted(targets.map(target => Math.round(target * eased)))
      if (k < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [drawerOpen, stats])

  // 流程页的时间线逐节点画出（设计稿 showPane('flow') 的 at(120 + i*95)）
  useEffect(() => {
    if (view !== 'flow') return
    const count = preview?.phases.length ?? 0
    if (reducedMotion()) { setFlowDrawn(true); setDrawnFlowCount(count); return }
    setFlowDrawn(false)
    setDrawnFlowCount(0)
    const timers: number[] = []
    timers.push(window.setTimeout(() => setFlowDrawn(true), 60))
    for (let i = 0; i < count; i += 1) {
      timers.push(window.setTimeout(() => setDrawnFlowCount(i + 1), 120 + i * 95))
    }
    return () => { timers.forEach(window.clearTimeout) }
  }, [view, preview?.phases.length])

  // ---- 动作 ----
  const selectBook = useCallback((row: PcLibraryRow, indexHint?: number) => {
    setError('')
    roleAnimRef.current?.cancel()
    roleAnimRef.current = null
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    setSelected({ ...row })
    const idx = indexHint ?? displayedRows.findIndex(r => libraryRowKey(r.key) === libraryRowKey(row.key))
    if (idx >= 0) {
      const r = Math.floor(idx / shelfLayout.per)
      faceRef.current[r] = idx
      setScrollRow(prev => {
        const clamped = Math.max(0, Math.min(maxScroll, prev))
        if (r < clamped) return r
        if (r >= clamped + shelfLayout.vis) return Math.min(maxScroll, r - shelfLayout.vis + 1)
        return clamped
      })
    }
    const reduced = reducedMotion()
    const commit = () => {
      setDetailRow({ ...row })
      setShelfTextSwap(false)
    }
    if (reduced) commit()
    else {
      setShelfTextSwap(true)
      if (shelfSwapTimer.current !== null) window.clearTimeout(shelfSwapTimer.current)
      shelfSwapTimer.current = window.setTimeout(commit, 170)
    }
    setView('ov')
    setRoleId(null)
    writePersistedSelection(row)
    void adapter.command({ command: 'library.select', payload: row.key }).catch(() => {})
  }, [adapter, displayedRows, shelfLayout.per, shelfLayout.vis, maxScroll])

  useEffect(() => () => {
    if (shelfSwapTimer.current !== null) window.clearTimeout(shelfSwapTimer.current)
    if (hotTimerRef.current !== null) window.clearTimeout(hotTimerRef.current)
    roleAnimRef.current?.cancel()
  }, [])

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
    roleAnimRef.current?.cancel()
    roleAnimRef.current = null
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    shouldReturnDrawerFocusRef.current = returnFocus
    setDrawerOpen(false)
    setView('ov')
    setRoleId(null)
  }, [])

  function changeView(next: DrawerView) {
    if (next === view) return
    roleAnimRef.current?.cancel()
    roleAnimRef.current = null
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = false
    setView(next)
    if (next !== 'roles') setRoleId(null)
    playUiSound('tap')
  }

  async function confirmIntro(kind: 'synopsis' | 'role', targetRoleId: string, text: string) {
    if (!selected) throw new Error('no-selection')
    const key = libraryRowKey(selected.key)
    const updated = await adapter.confirmIntro({ package: selected.key, kind, roleId: targetRoleId, text, clearImage: false })
    setIntroReviewCache(prev => ({ ...prev, [key]: updated }))
    void adapter.previewLibrary(selected.key).then(refreshed => {
      setPreviewCache(prev => ({ ...prev, [key]: refreshed }))
    }).catch(() => {})
  }

  async function previewSource(source: PcIntroSource): Promise<string | null> {
    if (!selected) return null
    const result = await adapter.previewSourceThumbnail(selected.key, source.fileId, source.pageNumber)
    return result.dataUrl
  }

  const roleList = useMemo(() => {
    if (introReview) return introReview.roles.map((role, index) => ({ id: role.roleId, name: role.displayName, sub: statusLabel(role.status), review: role as PcIntroRoleReview, index }))
    return (preview?.roles ?? []).map((role, index) => ({
      id: role.name,
      name: role.name,
      sub: role.description ? '公开简介已备' : '暂无公开介绍',
      review: undefined as PcIntroRoleReview | undefined,
      index
    }))
  }, [introReview, preview])
  const activeRole = roleId ? roleList.find(role => role.id === roleId) ?? null : null
  const pages = useMemo(() => sourcePages(introReview), [introReview])

  function openRole(role: { id: string; index: number }) {
    const key = role.id
    roleAnimRef.current?.cancel()
    roleAnimRef.current = null
    pendingRoleFocusRef.current = null
    shouldFocusRoleDetailRef.current = true
    const source = roleCardRefs.current[key]
    const detail = roleDetailRef.current
    setRoleId(key)
    playUiSound('tap')
    if (reducedMotion() || !source || !detail || typeof detail.animate !== 'function') return
    const stage = stageRef.current
    if (!stage) return
    const scale = stage.getBoundingClientRect().width / stage.offsetWidth || 1
    const from = source.getBoundingClientRect()
    const fromOrd = source.querySelector<HTMLElement>('.rord')?.getBoundingClientRect() ?? null
    // 共享元素：小卡原地放大成详情面板（设计稿 openRole 的 FLIP）
    schedule(() => {
      const panel = roleDetailRef.current
      if (!panel) return
      const to = panel.getBoundingClientRect()
      const badge = roleBadgeRef.current
      const toOrd = fromOrd && badge && typeof badge.animate === 'function' ? badge.getBoundingClientRect() : null
      panel.style.transformOrigin = '0 0'
      panel.animate([
        { transform: `translate(${(from.left - to.left) / scale}px,${(from.top - to.top) / scale}px) scale(${from.width / to.width},${from.height / to.height})`, opacity: .55 },
        { transform: 'none', opacity: 1 }
      ], { duration: durationMs('--dur-420'), easing: designEase('--ease-0d22-1-0d36-1') })
      if (fromOrd && badge && toOrd && toOrd.height > 0) {
        const odx = ((fromOrd.left + fromOrd.width / 2) - (toOrd.left + toOrd.width / 2)) / scale
        const ody = ((fromOrd.top + fromOrd.height / 2) - (toOrd.top + toOrd.height / 2)) / scale
        const os = fromOrd.height / toOrd.height
        badge.animate([
          { transform: `translate(${odx}px,${ody}px) scale(${os})` },
          { transform: 'none' }
        ], { duration: durationMs('--dur-450'), easing: designEase('--ease-0d22-1-0d36-1') })
      }
    }, 30)
  }

  const closeRole = useCallback(() => {
    const key = roleId
    if (!key || roleAnimRef.current) return
    const source = roleCardRefs.current[key] ?? null
    const detail = roleDetailRef.current
    const stage = stageRef.current
    if (!source || !detail || !stage || reducedMotion() || typeof detail.animate !== 'function') {
      pendingRoleFocusRef.current = key
      setRoleId(null)
      playUiSound('tap')
      return
    }
    const scale = stage.getBoundingClientRect().width / stage.offsetWidth || 1
    const from = source.getBoundingClientRect()
    const to = detail.getBoundingClientRect()
    const animation = detail.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${(from.left - to.left) / scale}px,${(from.top - to.top) / scale}px) scale(${from.width / to.width},${from.height / to.height})`, opacity: 0 }
    ], { duration: durationMs('--dur-340'), easing: designEase('--ease-0d4-0-0d2-1') })
    roleAnimRef.current = animation
    animation.onfinish = () => {
      if (roleAnimRef.current !== animation) return
      roleAnimRef.current = null
      pendingRoleFocusRef.current = key
      setRoleId(null)
    }
    animation.oncancel = () => {
      if (roleAnimRef.current === animation) roleAnimRef.current = null
    }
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
    if (!drawerOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (view === 'source' && closeLightboxRef.current) {
        event.preventDefault()
        closeLightboxRef.current()
        return
      }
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
  }, [drawerOpen, view, roleId, closeRole, closeDrawer])

  function handleBookKeyDown(event: ReactKeyboardEvent<HTMLDivElement | HTMLButtonElement>, index: number) {
    const target = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index + shelfLayout.per,
      ArrowUp: index - shelfLayout.per,
      Home: 0,
      End: displayedRows.length - 1
    }[event.key]
    if (target === undefined || target < 0 || target >= displayedRows.length) return
    event.preventDefault()
    setHotIndex(-1)
    const next = displayedRows[target]
    if (next) {
      selectBook(next, target)
      const key = libraryRowKey(next.key)
      requestAnimationFrame(() => bookRefs.current[key]?.focus({ preventScroll: true }))
    }
  }

  // 空库、以及「新书正在落架」这一小段时间，走的都是设计稿 p1s1 的四道书架槽位：
  // 书影灌满、进度线推到位之后再交给真正的书架。
  const arrivingRow = arrivalKey ? rows.find(item => libraryRowKey(item.key) === arrivalKey) ?? selected : selected
  const stageClass = 'dg p1-stage' + (empty ? ' is-empty' : '') + (arrivalKey && !arrivalSettled ? ' importing' : '') + (drawerOpen && !empty ? ' open' : '')
  const drawerSubtitle = drawerOpen && view === 'source'
    ? '原件源页 · 按分类浏览'
    : [preview ? `${preview.playerCount} 人` : null, preview?.phases.length ? `${preview.phases.length} 环` : null, selected?.canStart ? '可以开局' : '准备未完成', '本机剧本库'].filter(Boolean).join(' · ')

  // 每层记住朝外的那本（书脊模式）并计算聚光灯位置
  if (!empty && displayedRows.length > 0) {
    faceRef.current[Math.floor(selIndex / shelfLayout.per)] = selIndex
    faceRef.current[Math.floor(focusIndex / shelfLayout.per)] = focusIndex
  }
  const focusRow = Math.floor(focusIndex / shelfLayout.per)
  const focusCol = focusIndex - focusRow * shelfLayout.per
  const focusOpen = faceRef.current[focusRow] ?? focusRow * shelfLayout.per
  const focusW = shelfLayout.mode === 'cover' ? shelfLayout.cw : (focusIndex === focusOpen ? shelfLayout.cw + 16 : shelfLayout.sw)
  const focusX = shelfLayout.mode === 'cover'
    ? shelfLayout.left + focusCol * (shelfLayout.cw + shelfLayout.gap)
    : shelfLayout.left + focusCol * (shelfLayout.sw + shelfLayout.gap) + (focusIndex > focusOpen ? shelfLayout.cw + 16 - shelfLayout.sw : 0)
  const spotStyle: CSSProperties | undefined = empty
    ? (arrivalSpotlightX !== null && arrivalSpotlightReady ? { '--sx': `${arrivalSpotlightX}px`, ...(spotReady || arrivalKey ? {} : { transition: 'none' }) } as CSSProperties : undefined)
    : {
        '--sx': `${focusX + focusW / 2}px`,
        '--sy': `${(focusRow - clampedScroll + 0.5) * shelfLayout.pitch + 12}px`
      } as CSSProperties

  return (
    <div
      ref={stageRef}
      className={stageClass}
      style={{ '--view-h': `${shelfLayout.viewH}px`, '--shelf-bottom': `${shelfBottomPx}px` } as CSSProperties}
      data-testid="production-library"
    >
      <h1 className="sr-only">剧本库</h1>
      <div className="bgx" aria-hidden="true" />
      {error && <p role="alert" className="error-text p1-error">{error}</p>}
      <div className="spot" aria-hidden="true" style={spotStyle} />

      {empty ? (
        <>
          <div ref={shelfRef} className="shelf" role="region" aria-label="空剧本书架" data-testid="shelf-empty">
            <div className="slots" aria-hidden={!arrivalKey}>
              {Array.from({ length: emptySlots }, (_, index) => {
                const arriving = index === 0 && Boolean(arrivalKey)
                return (
                  <div key={index} className={'slot' + (arriving ? (arrivalComplete ? ' filled prog' : ' filling') : '')}>
                    <div className="ghost-book" />
                    {arriving && (
                      <>
                        <div className="fill-wrap">
                          <div
                            className="book-body"
                            role={arriving ? 'button' : undefined}
                            tabIndex={arriving ? 0 : undefined}
                            aria-label={arriving ? `${arrivingRow?.title ?? '新剧本'}，打开剧本详情` : undefined}
                            style={{ '--fh': `${arrivalFill}%` } as CSSProperties}
                            onClick={arriving ? event => openArrivedBook(event.currentTarget) : undefined}
                            onKeyDown={arriving ? event => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                openArrivedBook(event.currentTarget)
                              }
                            } : undefined}
                          >
                            <span
                              className="bt"
                              data-title-density={getVerticalTitleDensity(arrivingRow?.title ?? '新剧本')}
                            >
                              {splitVerticalTitleTokens(arrivingRow?.title ?? '新剧本').map((part, idx) =>
                                part.atomic ? <span key={idx} className="bt-token">{part.text}</span> : part.text
                              )}
                            </span>
                            <span className="bn">{arrivingRow ? `${cnNumber(arrivingRow.playerCount)}人` : ''}</span>
                          </div>
                        </div>
                        <div className="bprog"><i style={{ '--pw': `${arrivalProgress}%` } as CSSProperties} /></div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="plank" aria-hidden="true" />
            <div className="refl" aria-hidden="true" />
          </div>
          <div className="empty-cta">
            <h3 className="empty-title disp" data-testid="shelf-empty-title">架上还空着</h3>
            <button type="button" className="cta press import-btn" data-testid="shelf-empty-cta" onClick={() => void run({ command: 'wizard.open', payload: {} })} onPointerDown={event => event.currentTarget.classList.add('pressing')} onPointerUp={event => event.currentTarget.classList.remove('pressing')} onPointerLeave={event => event.currentTarget.classList.remove('pressing')}>导入剧本</button>
          </div>
        </>
      ) : (
        <>
          <div
            ref={shelfRef}
            className={'shelf' + (maxScroll > 0 ? ' paged' : '')}
            data-testid="shelf"
          >
            <div
              className={'row picked' + (shelfLayout.mode === 'cover' ? ' faces' : '')}
              role="listbox"
              aria-label="剧本架"
              style={{ '--scroll': `${-clampedScroll * shelfLayout.pitch}px` } as CSSProperties}
            >
              {Array.from({ length: shelfLayout.rows }, (_, rowIdx) => (
                <div
                  key={`plank-${rowIdx}`}
                  className="plank"
                  aria-hidden="true"
                  style={{ top: `${(rowIdx + 1) * shelfLayout.pitch - shelfLayout.PLANK}px` }}
                />
              ))}
              {displayedRows.map((row, index) => {
                const key = libraryRowKey(row.key)
                const isSelected = index === selIndex
                const isHot = index === hotIndex
                const r = Math.floor(index / shelfLayout.per)
                const c = index - r * shelfLayout.per
                const open = faceRef.current[r] ?? r * shelfLayout.per
                const isOpen = index === open
                let x: number
                let w: number
                let h = shelfLayout.h
                let turn: number
                let hinge: number
                let lift = 0
                let grow = 1
                let nudge = 0

                if (shelfLayout.mode === 'cover') {
                  x = shelfLayout.left + c * (shelfLayout.cw + shelfLayout.gap)
                  w = shelfLayout.cw
                  hinge = 0
                  turn = isHot || isSelected ? 90 : 83
                  lift = isHot ? Math.min(24, shelfLayout.h * 0.07) : isSelected ? Math.min(14, shelfLayout.h * 0.04) : 0
                  grow = isHot ? 1.1 : isSelected ? 1.04 : 1
                  if (hotIndex >= 0 && !isHot && Math.floor(hotIndex / shelfLayout.per) === r) {
                    nudge = Math.sign(index - hotIndex) * shelfLayout.cw * 0.07 / Math.abs(index - hotIndex)
                  }
                } else {
                  h = shelfLayout.h * (1 - spineHeightRatios[index % spineHeightRatios.length])
                  w = isOpen ? shelfLayout.cw + 16 : shelfLayout.sw
                  hinge = isOpen ? 8 : shelfLayout.sw
                  turn = isOpen ? 90 : 0
                  x = shelfLayout.left + c * (shelfLayout.sw + shelfLayout.gap) + (index > open ? shelfLayout.cw + 16 - shelfLayout.sw : 0)
                  if (isHot) {
                    lift = Math.min(20, shelfLayout.h * 0.06)
                    grow = 1.06
                  } else if (isSelected && isOpen) {
                    lift = Math.min(12, shelfLayout.h * 0.04)
                    grow = 1.02
                  }
                }

                const titleLen = Math.max(1, [...row.title].reduce((acc, ch) => acc + (ch.charCodeAt(0) < 128 ? 0.6 : 1), 0))
                const url = shelfCoverUrl(row.coverUrl)
                const accent = row.accentColor && /^#[a-f0-9]{6}$/i.test(row.accentColor) ? row.accentColor : null
                const cover = url ? 'image' : accent ? 'accent' : 'tone'
                const toneIndex = index % bookToneVars.length
                const [hi, lo, ink] = bookToneVars[toneIndex]
                const coverVars = url ? { '--book-cover-image': `url("${url}")` } : accent ? { '--book-accent': accent } : {}

                const bookStyle: CSSProperties = {
                  '--c1': hi,
                  '--c2': lo,
                  '--book-caption': ink,
                  '--x': `${x}px`,
                  '--y': `${(r + 1) * shelfLayout.pitch - shelfLayout.PLANK - h}px`,
                  '--w': `${w}px`,
                  '--h': `${h}px`,
                  '--cw': `${shelfLayout.cw * (h / shelfLayout.h)}px`,
                  '--sw': `${shelfLayout.sw}px`,
                  '--hinge': `${hinge}px`,
                  '--cr': `${90 - turn}deg`,
                  '--sr': `${-turn}deg`,
                  '--lift': `${lift}px`,
                  '--grow': grow,
                  '--nudge': `${nudge}px`,
                  '--fs-shelf-cover': `${Math.min(shelfLayout.cw * 0.155, shelfLayout.h * 0.72 / (titleLen * 1.2))}px`,
                  '--fs-shelf-spine': `${Math.min(shelfLayout.sw * 0.42, Math.max(12, h - 100) / (titleLen * 1.18))}px`,
                  zIndex: isHot ? 3 : isSelected ? 2 : 1,
                  ...coverVars
                } as unknown as CSSProperties

                return (
                  <button
                    key={key}
                    ref={element => { bookRefs.current[key] = element }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={'book' + (isHot ? ' hot' : '') + (isSelected ? ' sel' : '') + (index < enteredBooks ? '' : ' out')}
                    data-testid={`shelf-book-${index + 1}`}
                    data-package-id={row.key.packageId}
                    data-cover={cover}
                    data-book-tone={cover === 'tone' ? toneIndex : undefined}
                    aria-label={`${row.title}，${row.playerCount} 人${row.canStart ? '' : '，准备未完成'}`}
                    tabIndex={isSelected ? 0 : -1}
                    style={bookStyle}
                    onPointerEnter={event => {
                      if (event.pointerType !== 'touch') setHot(index)
                    }}
                    onPointerLeave={() => setHot(-1)}
                    onClick={() => selectBook(row, index)}
                    onDoubleClick={event => { selectBook(row, index); openDrawer(event.currentTarget) }}
                    onKeyDown={event => handleBookKeyDown(event, index)}
                  >
                    <span className="vol">
                      <span className="spine">
                        <span className="t">{row.title}</span>
                        <span className="n">{cnNumber(row.playerCount)}</span>
                        {!row.canStart && <i className="wip" />}
                      </span>
                      <span className="cover">
                        <span className="t">{row.title}</span>
                        <span className="n">{`${cnNumber(row.playerCount)}人`}</span>
                        {!row.canStart && <i className="wip" />}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
          {maxScroll > 0 && (
            <div className="dots" aria-label="书架层数">
              {Array.from({ length: maxScroll + 1 }, (_, i) => (
                <button
                  key={`dot-${i}`}
                  type="button"
                  aria-label={`第 ${i + 1} 层`}
                  aria-current={i === clampedScroll ? 'true' : undefined}
                  onClick={() => { setHotIndex(-1); setScrollRow(i) }}
                />
              ))}
            </div>
          )}
          <div ref={barRef} className="p1-shelf-acts">
            {(detailRow ?? selected ?? displayedRows[0]) && (() => {
              const shown = (detailRow ?? selected ?? displayedRows[0])!
              const shownKey = libraryRowKey(shown.key)
              const shownPreview = shownKey ? previewCache[shownKey] ?? null : null
              const metaParts = [
                `${shown.playerCount} 人`,
                shownPreview?.phases.length ? `${shownPreview.phases.length} 环` : null,
                shown.canStart ? null : '准备未完成'
              ].filter(Boolean)
              return (
                <div className={'txt' + (shelfTextSwap ? ' swap' : '')} data-testid="shelf-scene-details">
                  <h3 title={shown.title} data-title-density={getVerticalTitleDensity(shown.title)}>{shown.title}</h3>
                  <p>{metaParts.join(' · ')}</p>
                </div>
              )
            })()}
            <button ref={shelfSourceBtnRef} type="button" className="ghost press" data-testid="shelf-detail-source" onClick={event => openDrawer(event.currentTarget)}>看原件</button>
            <button
              type="button"
              className={'cta press' + ((detailRow ?? selected)?.canStart === false ? ' off' : '')}
              data-testid="shelf-detail-cta"
              onClick={() => {
                if (!selected) return
                if (!selected.canStart) { void run({ command: 'wizard.open', payload: {} }); return }
                setLocalLastPlayed(recordLocalLastPlayed(selected.key.packageId))
                void run({ command: 'library.open', payload: selected.key })
              }}
            >
              {(detailRow ?? selected)?.canStart ? '开局' : '继续准备'}
            </button>
            <LibraryIndex rows={displayedRows} selected={selected} onPick={selectBook} tones={bookToneVars} />
          </div>
        </>
      )}

      {!empty && selected && (
        <aside className="drawer glass library-folio" aria-label="剧本详情" aria-hidden={!drawerOpen} inert={!drawerOpen} data-testid="shelf-detail">
          <div className="dhead">
            <div className="title-box">
              <h3 className="disp" data-testid="shelf-detail-title" title={selected.title}>{selected.title}</h3>
              <p className="dmeta" data-testid="shelf-detail-meta">{drawerSubtitle}</p>
            </div>
            {view !== 'source' ? (
              <button type="button" className="ghost press p1-source-entry" onClick={() => changeView('source')}>查看原件源页</button>
            ) : (
              <button type="button" className="ghost press p1-source-entry" onClick={() => changeView('ov')}>返回剧本详情</button>
            )}
            <button ref={drawerCloseRef} type="button" className="ghost press p1-drawer-close" aria-label="收起详情" onClick={() => closeDrawer(true)}>收起</button>
            <button
              type="button"
              className={'cta press' + (!selected.canStart ? ' off' : '')}
              onClick={() => {
                if (!selected.canStart) { void run({ command: 'wizard.open', payload: {} }); return }
                setLocalLastPlayed(recordLocalLastPlayed(selected.key.packageId))
                void run({ command: 'library.open', payload: selected.key })
              }}
            >
              {selected.canStart ? '进入主持台' : '继续准备'}
            </button>
          </div>

          {view !== 'source' && (
            <>
              <div className="stats">
                {stats.map((stat, index) => (
                  <div className="stat" key={stat.label}>
                    <div className="num" data-target={stat.value} data-testid={`preview-stat-${['players', 'roles', 'phases', 'materials'][index]}`}>{counted[index] ?? 0}</div>
                    <div className="lab">{stat.label}</div>
                  </div>
                ))}
              </div>
              <div className="p1-seg" ref={segRef} role="tablist" aria-label="剧本详情分区">
                <i ref={segIndicatorRef} aria-hidden="true" />
                <button type="button" id="preview-seg-overview" role="tab" aria-controls="preview-panel-overview" aria-selected={view === 'ov'} aria-pressed={view === 'ov'} onClick={() => changeView('ov')}>概览</button>
                <button type="button" id="preview-seg-roles" role="tab" aria-controls="preview-panel-roles" aria-selected={view === 'roles'} aria-pressed={view === 'roles'} onClick={() => changeView('roles')}>角色</button>
                <button type="button" id="preview-seg-flow" role="tab" aria-controls="preview-panel-flow" aria-selected={view === 'flow'} aria-pressed={view === 'flow'} onClick={() => changeView('flow')}>流程</button>
              </div>
              <div className="tbody">
                <div className={'pane' + (view === 'ov' ? ' on' : '')} id="preview-panel-overview" role="tabpanel" aria-labelledby="preview-seg-overview" data-pane="ov" aria-hidden={view !== 'ov'} inert={view !== 'ov'}>
                  <IntroCard
                    key={`${selectedKey}:synopsis`}
                    label="剧本简介"
                    status={introReview?.synopsisStatus}
                    text={introReview?.synopsisText ?? preview?.synopsis ?? ''}
                    emptyText="暂无已授权简介"
                    sources={introReview?.synopsisSources ?? []}
                    onPreview={previewSource}
                    onConfirm={text => confirmIntro('synopsis', '', text)}
                    testId="synopsis"
                  />
                  {selected.canStart && <LibraryCoverPicker key={selectedKey} adapter={adapter} book={selected.key} onChange={choice => {
                    const update = (row: PcLibraryRow) => libraryRowKey(row.key) === selectedKey
                      ? { ...row, coverUrl: choice.coverUrl, accentColor: choice.accentColor } : row
                    setRows(previous => previous.map(update))
                    setSelected(previous => previous && update(previous))
                    setDetailRow(previous => previous && update(previous))
                  }} />}
                  <div className="ov-sec"><div className="ov-hd">准备情况</div><div className="ready-line"><i className="ready-dot" />{selected.canStart ? '可以开局' : '还差材料'}</div></div>
                  <div className="ov-sec"><div className="ov-hd">资料信息</div><div className="kv"><span>来源</span><span>本机剧本库</span></div><div className="kv"><span>最近更新</span><span>{selected.key.packageVersion}</span></div></div>
                </div>
                <div className={'pane' + (view === 'roles' ? ' on' : '')} id="preview-panel-roles" role="tabpanel" aria-labelledby="preview-seg-roles" data-pane="roles" aria-hidden={view !== 'roles'} inert={view !== 'roles'}>
                  <div className={'rgrid' + (activeRole ? ' hidden' : '')} ref={roleGridRef} aria-hidden={Boolean(activeRole)} inert={Boolean(activeRole)}>
                    {roleList.length === 0 ? <p className="preview-empty">暂无已确认的角色资料</p> : roleList.map(role => (
                      <button
                        key={role.id}
                        ref={element => { roleCardRefs.current[role.id] = element }}
                        type="button"
                        className="rcard press preview-role"
                        data-role={role.index}
                        onClick={() => openRole(role)}
                      >
                        <div className="rord">{roleOrdinals[role.index] ?? role.index + 1}</div>
                        <div><div className="rname">{role.name}</div><div className="rsub">{role.sub}</div></div>
                      </button>
                    ))}
                  </div>
                  <div className={'rdetail' + (activeRole ? ' on' : '')} ref={roleDetailRef} aria-hidden={!activeRole} inert={!activeRole}>
                    <button ref={roleBackBtnRef} type="button" className="back-btn press" onClick={closeRole}>角色列表</button>
                    <div className="rhero">
                      <div className="rbadge"><span className="rord" ref={roleBadgeRef}>{activeRole ? roleOrdinals[activeRole.index] ?? activeRole.index + 1 : ''}</span></div>
                      <div className="rmeta">
                        <h4>{activeRole?.name ?? ''}</h4>
                        <span className={'status-badge' + (activeRole?.review?.status === 'confirmed' ? ' ok' : '')}><i className="bdot" /><span className="stxt">{statusLabel(activeRole?.review?.status)}</span></span>
                      </div>
                    </div>
                    {activeRole && (
                      <IntroCard
                        key={`${selectedKey}:role:${activeRole.id}`}
                        label="公开角色介绍"
                        status={activeRole.review?.status}
                        text={activeRole.review?.description ?? ''}
                        emptyText="暂无已授权介绍"
                        sources={activeRole.review?.sources ?? []}
                        onPreview={previewSource}
                        onConfirm={text => confirmIntro('role', activeRole.id, text)}
                        hideStatusBadge
                        testId="role"
                      />
                    )}
                  </div>
                </div>
                <div className={'pane' + (view === 'flow' ? ' on' : '')} id="preview-panel-flow" role="tabpanel" aria-labelledby="preview-seg-flow" data-pane="flow" aria-hidden={view !== 'flow'} inert={view !== 'flow'}>
                  {preview?.phases.length ? (
                    <div className="tline">
                      <div className="tline-track"><i style={{ height: flowDrawn ? '100%' : '0%' }} /></div>
                      {preview.phases.map((phase, index) => (
                        <div key={`${phase.title}-${index}`} className={'tnode' + (index < drawnFlowCount ? ' on' : '')}>
                          <b aria-hidden="true" />
                          <span className="tidx">{String(index + 1).padStart(2, '0')}</span>
                          <span className="tname" data-testid="preview-phase">{phase.title}</span>
                          <span className="ttag">第 {index + 1} 环</span>
                        </div>
                      ))}
                    </div>
                  ) : <p className="preview-empty">暂无已确认的流程资料</p>}
                </div>
              </div>
            </>
          )}

          {view === 'source' && (
            <SourcePages pages={pages} onPreview={previewSource} stageEl={stageRef.current} closeLightboxRef={closeLightboxRef} />
          )}
        </aside>
      )}
    </div>
  )
}

function sourcePages(review: PcLibraryIntroReview | null) {
  if (!review) return [] as Array<{ category: string; source: PcIntroSource }>
  const pages: Array<{ category: string; source: PcIntroSource }> = []
  const seen = new Set<string>()
  const push = (category: string, source: PcIntroSource) => {
    const key = `${category}:${source.fileId}:${source.pageNumber}`
    if (seen.has(key)) return
    seen.add(key)
    pages.push({ category, source })
  }
  for (const source of review.synopsisSources) push('公开资料', source)
  for (const role of review.roles) for (const source of role.sources) push('角色本', source)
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
  hideStatusBadge = false
}: {
  label: string
  status?: 'confirmed' | 'pending' | 'missing'
  text: string
  emptyText: string
  sources: readonly PcIntroSource[]
  onPreview: (source: PcIntroSource) => Promise<string | null>
  onConfirm: (text: string) => Promise<void>
  testId: string
  hideStatusBadge?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [flash, setFlash] = useState(false)
  const [thumb, setThumb] = useState<string | null>(null)
  const typingRef = useRef<number[]>([])
  const flashTimerRef = useRef<number | null>(null)
  const confirmed = status === 'confirmed'

  const clearTyping = useCallback(() => {
    typingRef.current.forEach(window.clearTimeout)
    typingRef.current = []
  }, [])

  useEffect(() => () => {
    clearTyping()
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
  }, [clearTyping])
  function startEdit() {
    clearTyping()
    setSaveError('')
    setEditing(true)
    setDraft(text)
  }

  function cancelEdit() {
    clearTyping()
    setSaveError('')
    setEditing(false)
  }

  function triggerFlash() {
    setFlash(true)
    playUiSound('land')
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => setFlash(false), 950)
  }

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
      await onConfirm(draft)
      setEditing(false)
      triggerFlash()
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
      await onConfirm(text)
      triggerFlash()
    } catch {
      setSaveError('公开确认失败，请稍后重试。')
    } finally {
      setSaving(false)
    }
  }

  function showThumb(source: PcIntroSource) {
    void onPreview(source).then(dataUrl => { if (dataUrl) setThumb(dataUrl) }).catch(() => {})
  }

  return (
    <div className={'intro-card' + (editing ? ' editing' : '') + (flash ? ' flash' : '')} data-testid={`preview-intro-${testId}`}>
      <div className="intro-top">
        <span className="intro-lab">{label}</span>
        {!hideStatusBadge && (
          <span className={'status-badge' + (confirmed ? ' ok' : '')}>
            <i className="bdot" />
            <span className="stxt" data-testid={`preview-intro-status-${testId}`}>{editing ? '正在改写' : statusLabel(status)}</span>
          </span>
        )}
      </div>
      <div className="edbox">
        {editing ? (
          <textarea
            className="p1-edbox-input"
            autoFocus
            maxLength={4000}
            value={draft}
            placeholder={emptyText || '输入公开简介…'}
            aria-label={`${label}内容`}
            data-testid={`preview-intro-text-${testId}`}
            onChange={event => {
              clearTyping()
              setDraft(event.target.value)
              if (saveError) setSaveError('')
            }}
          />
        ) : (
          <span className="edtxt" data-testid={`preview-intro-text-${testId}`}>{text || emptyText}</span>
        )}
      </div>
      {sources.length > 0 && (
        <div className="src-wrap">
          <div className="src-pill press" tabIndex={0} onPointerEnter={() => sources[0] && showThumb(sources[0])} onFocus={() => sources[0] && showThumb(sources[0])} onPointerLeave={() => setThumb(null)} onBlur={() => setThumb(null)}>
            <FileText size={14} strokeWidth={1.6} />
            {sources[0] ? `${sources[0].fileName} · 第 ${sources[0].pageNumber} 页` : '无引用原件'}
          </div>
          {sources.length > 1 && <span className="p1-src-more">＋{sources.length - 1}</span>}
          <div className="thumb-pop glass">
            {thumb ? <img className="p1-thumb-img" src={thumb} alt="" /> : <div className="thumb-sheet"><i className="h" /><i /><i style={{ width: '82%' }} /><i /><i style={{ width: '64%' }} /></div>}
            <div className="thumb-cap">{sources[0] ? `${sources[0].fileName} · 第 ${sources[0].pageNumber} 页` : ''}</div>
          </div>
        </div>
      )}
      <div className="acts">
        <button type="button" className={'cta press act-main' + (confirmed && !editing ? ' done' : '')} data-testid={`preview-intro-confirm-${testId}`} disabled={saving} onClick={() => { if (editing) void save(); else void confirmDirect() }}>
          {editing ? (saving ? '保存中…' : '保存并公开') : confirmed ? '已公开' : '确认公开'}
        </button>
        <button type="button" className="ghost press act-sub" disabled={saving} onClick={() => (editing ? cancelEdit() : startEdit())}>{editing ? '取消改写' : '改写'}</button>
      </div>
      {saveError && (
        <p role="alert" className="error-text p1-intro-error" data-testid={`preview-intro-error-${testId}`}>
          {saveError}
        </p>
      )}
    </div>
  )
}

type SourcePageEntry = { category: string; source: PcIntroSource }
function sourcePageKey(page: SourcePageEntry) {
  return `${page.category}:${page.source.fileId}:${page.source.pageNumber}`
}

function SourcePages({
  pages,
  onPreview,
  stageEl,
  closeLightboxRef
}: {
  pages: SourcePageEntry[]
  onPreview: (source: PcIntroSource) => Promise<string | null>
  stageEl: HTMLDivElement | null
  closeLightboxRef?: MutableRefObject<(() => void) | null>
}) {
  const [images, setImages] = useState<Map<string, string>>(new Map())
  const [hovered, setHovered] = useState<SourcePageEntry | null>(null)
  const [loupe, setLoupe] = useState<{ left: number; top: number } | null>(null)
  const loupeAnchorRef = useRef<{ x: number; y: number } | null>(null)
  const [selected, setSelected] = useState<SourcePageEntry | null>(null)
  const [closing, setClosing] = useState(false)
  const galleryRef = useRef<HTMLDivElement | null>(null)
  const thumbsRef = useRef(new Map<string, HTMLButtonElement>())
  const lightboxPageRef = useRef<HTMLDivElement | null>(null)
  const lbCloseRef = useRef<HTMLButtonElement | null>(null)
  const lightboxAnimRef = useRef<Animation | null>(null)
  const pendingThumbFocusKeyRef = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    void Promise.all(pages.map(async page => {
      try { return [sourcePageKey(page), await onPreview(page.source)] as const } catch { return [sourcePageKey(page), null] as const }
    })).then(results => {
      if (!live) return
      setImages(new Map(results.filter((entry): entry is readonly [string, string] => entry[1] !== null)))
    })
    return () => { live = false }
  }, [pages, onPreview])

  // 灯箱 FLIP：从原缩略图位置放大（设计稿 openLightbox 的 FLIP）
  useLayoutEffect(() => {
    if (!selected || closing) return
    const thumb = thumbsRef.current.get(sourcePageKey(selected))
    const page = lightboxPageRef.current
    if (!thumb || !page || typeof page.animate !== 'function' || reducedMotion()) return
    const from = thumb.getBoundingClientRect()
    const to = page.getBoundingClientRect()
    page.animate([
      { transform: `translate(${from.left + from.width / 2 - to.left - to.width / 2}px,${from.top + from.height / 2 - to.top - to.height / 2}px) scale(${from.width / to.width},${from.height / to.height})`, opacity: .5 },
      { transform: 'none', opacity: 1 }
    ], { duration: durationMs('--dur-420'), easing: designEase('--ease-0d22-1-0d36-1') })
  }, [selected, closing])

  function placeLoupeAt(clientX: number, clientY: number) {
    const root = (galleryRef.current?.closest('.drawer') as HTMLElement | null) ?? galleryRef.current
    if (!root) return
    const rect = root.getBoundingClientRect()
    const scale = rect.width / root.offsetWidth || 1
    const x = (clientX - rect.left) / scale
    const y = (clientY - rect.top) / scale
    const width = 176, height = 264
    let left = x + 22
    let top = y - 34
    if (left + width > root.offsetWidth - 14) left = x - width - 22
    if (top + height > root.offsetHeight - 14) top = root.offsetHeight - height - 14
    if (top < 14) top = 14
    loupeAnchorRef.current = { x: clientX, y: clientY }
    setLoupe(prev => {
      const nextTop = prev && Math.abs(prev.top - top) < 4 ? prev.top : top
      if (prev && prev.left === left && prev.top === nextTop) return prev
      return { left, top: nextTop }
    })
  }

  function moveLoupe(event: ReactPointerEvent<HTMLButtonElement>) {
    if (selected || closing) return
    const anchor = loupeAnchorRef.current
    if (anchor && Math.hypot(event.clientX - anchor.x, event.clientY - anchor.y) < 40) return
    placeLoupeAt(event.clientX, event.clientY)
  }

  const close = useCallback(() => {
    if (!selected || closing) return
    const key = sourcePageKey(selected)
    const thumb = thumbsRef.current.get(key)
    const page = lightboxPageRef.current
    if (!thumb || !page || typeof page.animate !== 'function' || reducedMotion()) {
      pendingThumbFocusKeyRef.current = key
      setSelected(null)
      setHovered(null)
      playUiSound('tap')
      return
    }
    const from = thumb.getBoundingClientRect()
    const to = page.getBoundingClientRect()
    setClosing(true)
    const animation = page.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${from.left + from.width / 2 - to.left - to.width / 2}px,${from.top + from.height / 2 - to.top - to.height / 2}px) scale(${from.width / to.width},${from.height / to.height})`, opacity: .35 }
    ], { duration: durationMs('--dur-340'), easing: designEase('--ease-0d4-0-0d2-1') })
    lightboxAnimRef.current = animation
    animation.onfinish = () => {
      if (lightboxAnimRef.current !== animation) return
      lightboxAnimRef.current = null
      pendingThumbFocusKeyRef.current = key
      setSelected(null)
      setClosing(false)
      setHovered(null)
    }
    animation.oncancel = () => {
      if (lightboxAnimRef.current === animation) lightboxAnimRef.current = null
    }
    playUiSound('tap')
  }, [selected, closing])

  useEffect(() => {
    if (closeLightboxRef) closeLightboxRef.current = selected ? close : null
    return () => {
      if (closeLightboxRef) closeLightboxRef.current = null
    }
  }, [closeLightboxRef, selected, close])

  useEffect(() => () => {
    lightboxAnimRef.current?.cancel()
  }, [])

  useEffect(() => {
    if (selected && !closing) {
      lbCloseRef.current?.focus()
      return
    }
    if (!selected && pendingThumbFocusKeyRef.current) {
      const targetKey = pendingThumbFocusKeyRef.current
      pendingThumbFocusKeyRef.current = null
      thumbsRef.current.get(targetKey)?.focus()
    }
  }, [selected, closing])

  const categories = useMemo(() => Array.from(new Set(pages.map(page => page.category))), [pages])
  const selectedImage = selected ? images.get(sourcePageKey(selected)) : undefined

  return (
    <div className="p1-source" ref={galleryRef}>
      {pages.length === 0 && <p className="preview-empty">暂无可展示的已引用原件页</p>}
      <div className="groups">
        {categories.map(category => {
          const groupPages = pages.filter(page => page.category === category)
          return (
            <div key={category}>
              <div className="grp-hd"><span>{category}</span><em>{groupPages.length} 页</em></div>
              <div className="pgrid">
                {groupPages.map(page => {
                  const key = sourcePageKey(page)
                  const image = images.get(key)
                  const caption = `${page.category} · 第 ${page.source.pageNumber} 页`
                  return (
                    <button
                      key={key}
                      ref={element => { if (element) thumbsRef.current.set(key, element); else thumbsRef.current.delete(key) }}
                      type="button"
                      className={'pg-thumb press' + (hovered && sourcePageKey(hovered) === key ? ' hov' : '')}
                      aria-label={caption}
                      data-g={page.category}
                      data-p={page.source.pageNumber}
                      onPointerEnter={event => {
                        if (selected || closing) return
                        const rect = event.currentTarget.getBoundingClientRect()
                        setHovered(page as SourcePageEntry)
                        placeLoupeAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
                      }}
                      onPointerMove={event => moveLoupe(event)}
                      onPointerLeave={() => { if (!selected && !closing) setHovered(null) }}
                      onFocus={event => {
                        if (selected || closing) return
                        const rect = event.currentTarget.getBoundingClientRect()
                        setHovered(page as SourcePageEntry)
                        placeLoupeAt(rect.left + rect.width / 2, rect.top + rect.height / 2)
                      }}
                      onBlur={() => setHovered(null)}
                      onClick={() => { setHovered(null); setSelected(page); playUiSound('land') }}
                    >
                      {image ? <img className="p1-page-img" src={image} alt="" /> : <><i className="h" /><i /><i style={{ width: '76%' }} /><i /><i style={{ width: '54%' }} /></>}
                      <b>{String(page.source.pageNumber).padStart(2, '0')}</b>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <div className={'loupe glass' + (hovered && !selected ? ' on' : '')} data-testid="loupe-page" style={loupe ? { left: loupe.left, top: loupe.top } : undefined} aria-hidden="true">
        <div className="loupe-page">
          {hovered && images.get(sourcePageKey(hovered)) ? <img className="p1-page-img" src={images.get(sourcePageKey(hovered))} alt="" /> : <><i className="h" /><i /><i style={{ width: '84%' }} /><i /><i style={{ width: '68%' }} /><i /><i style={{ width: '76%' }} /><i style={{ width: '52%' }} /></>}
        </div>
        <div className="loupe-cap" data-testid="loupe-caption">{hovered ? `${hovered.category} · 第 ${hovered.source.pageNumber} 页` : ''}</div>
      </div>
      {(() => {
        const lightboxNode = (
          <div className={'lightbox' + (selected ? ' on' : '')} role="dialog" aria-modal={Boolean(selected)} aria-hidden={!selected} inert={!selected} aria-label={selected ? `${selected.category} · 第 ${selected.source.pageNumber} 页` : '原件预览'} onClick={event => { if (event.target === event.currentTarget) close() }}>
            <div ref={lightboxPageRef} className="lb-page">
              {selected ? (selectedImage ? <img className="p1-page-img" src={selectedImage} alt="" /> : <><i className="h" /><i /><i style={{ width: '84%' }} /><i /><i style={{ width: '70%' }} /></>) : null}
              <span className="lb-num">{selected ? String(selected.source.pageNumber).padStart(2, '0') : ''}</span>
            </div>
            <div className="lb-bar glass">
              <span className="lb-cap" data-testid="lightbox-caption">{selected ? `${selected.category} · 第 ${selected.source.pageNumber} 页` : ''}</span>
              <button ref={lbCloseRef} type="button" className="lb-close press" aria-label="关闭原件页" onClick={close}>✕</button>
            </div>
          </div>
        )
        return stageEl ? createPortal(lightboxNode, stageEl) : lightboxNode
      })()}
    </div>
  )
}
