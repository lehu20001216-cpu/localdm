import { PrivateClueCards } from './components/PrivateClueCards'
import { HostDial, Spectrum } from './components/HostDial'
import { V2Icon } from './components/V2Icon'
import { QrCodeSvg } from './components/QrCodeSvg'
import { SeatArc, seatImages } from './SeatArc'
import bootLogoUrl from './assets/paletale.ico?url'
import prepChessboardUrl from './assets/prep-chessboard.webp?url'
import { applyPack, paletteVariables, readPack } from './runtimePack'
import { hexToRgbTuple } from './coverTheme'
import { readPalette } from '../../../design/tokens/runtimePalette'
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, KeyboardEvent, MouseEvent, MutableRefObject, PointerEvent, ReactNode, RefObject } from 'react'
import {
  ArrowLeft, ArrowRight, Check, Copy, Lightbulb, ListChecks, Lock,
  Pause, Play, RotateCcw, SkipForward, SlidersHorizontal, Unlock, Volume2, VolumeX, X
} from 'lucide-react'
import { durationMs, ease as designEase } from './styles/designSpec.generated'
import { Button, Choice, HoldButton, SkipLink, Status, TopNavItem, useDocumentTitle } from './components/ui'
import { AudioProgressPill } from './AudioProgressPill'
import { Checkbox } from './components/primitives/checkbox'
import { Input } from './components/primitives/input'
import { Textarea } from './components/primitives/textarea'
import { ScrollArea } from './components/primitives/scroll-area'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './components/primitives/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './components/primitives/dropdown-menu'
import { TooltipProvider } from './components/primitives/tooltip'
import { OverlayRootProvider } from './components/primitives/overlay-root'
import { ProductionBoot } from './ProductionBoot'
import { P5Settings } from './P5Settings'
import { NARRATION_SIZE_OPTIONS, useNarrationSize, type NarrationSizeKey } from './narration-size'
import { groupPhases } from './phase-groups'
import { displayHostModel, HostModelMark } from './HostModelMark'
import { BackdropControl, HostBackdrop, publicHostBackdropHash, useHostBackdropStrength } from './HostBackdrop'
import { HostStage, type HostGroup, type HostSeat } from './v3/HostStage'
import type { TrackAct } from './v3/kit'
import { ProductionWizardP2 } from './ProductionWizardP2'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { isEmptyCommand } from './pc-shell-contract'
import { isUiSoundEnabled, playUiSound, setUiSoundEnabled } from './ui-sound'
import { usePendingActions } from './usePendingActions'
import type { PcAction, PcActionRequest, PcCountdownState, PcHintTopicState, PcMineruReadinessResult, PcSeat, PcShellSnapshot, PcSettingsInput, PcTabletAddress, PcTabletAddressKind, PcWizardEdit } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'
import './styles/ported/reveal.css'
import './styles/live-house.css'
import './styles/live-dispatch.css'
import './styles/live-recap.css'

type Run = (request: PcActionRequest) => Promise<boolean>

// 破坏性退回的按住阈值：交互参数，设计稿 spec 里没有这一项（裁决保留 900ms）。
const REVERT_HOLD_MS = 900

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => {}
    const m = window.matchMedia(query)
    m.addEventListener('change', listener)
    return () => m.removeEventListener('change', listener)
  }, [query])
  const getSnapshot = useCallback(
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    [query]
  )
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

type VirtualKeyboardLike = {
  overlaysContent: boolean
  boundingRect?: DOMRectReadOnly
  addEventListener?: (type: 'geometrychange', listener: () => void) => void
  removeEventListener?: (type: 'geometrychange', listener: () => void) => void
}

const KEYBOARD_INSET_THRESHOLD_PX = 80

function readKeyboardInset(): number {
  if (typeof window === 'undefined') return 0
  const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard
  const rect = vk?.boundingRect
  const vkInset = rect && rect.height > 0
    ? Math.max(0, Math.round(Math.min(rect.height, window.innerHeight - rect.top)))
    : 0
  const vv = window.visualViewport
  const vvInset = vv && (vv.scale ?? 1) <= 1.01
    ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
    : 0
  const inset = Math.max(vkInset, vvInset)
  return inset >= KEYBOARD_INSET_THRESHOLD_PX ? inset : 0
}

function scrollFocusedFieldIntoView() {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return
  if (active.tagName !== 'TEXTAREA' && active.tagName !== 'INPUT' && !active.isContentEditable) return
  if (typeof active.scrollIntoView === 'function') {
    active.scrollIntoView({ block: 'nearest' })
  }
}

function useKeyboardInset(): number {
  const [inset, setInset] = useState(0)

  useEffect(() => {
    const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard
    if (vk) {
      try { vk.overlaysContent = true } catch { /* 忽略受限环境只读异常 */ }
    }

    let raf = 0
    const sync = () => {
      const next = readKeyboardInset()
      document.documentElement.style.setProperty('--kb-inset-js', `${next}px`)
      setInset(prev => (prev === next ? prev : next))
      if (next > 0) {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(scrollFocusedFieldIntoView)
      }
    }

    const onFocusIn = () => {
      if (readKeyboardInset() > 0) {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(scrollFocusedFieldIntoView)
      }
    }

    sync()
    const vv = window.visualViewport
    vk?.addEventListener?.('geometrychange', sync)
    vv?.addEventListener('resize', sync)
    vv?.addEventListener('scroll', sync)
    window.addEventListener('resize', sync)
    document.addEventListener('focusin', onFocusIn)

    return () => {
      cancelAnimationFrame(raf)
      vk?.removeEventListener?.('geometrychange', sync)
      vv?.removeEventListener('resize', sync)
      vv?.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      document.removeEventListener('focusin', onFocusIn)
      document.documentElement.style.removeProperty('--kb-inset-js')
    }
  }, [])

  return inset
}

function isHostStatusWarning(status: string): boolean {
  return /(失败|异常|未完成|不可用|无法|不能|没有|未选择|错误|出错|拒绝|超时|阻塞|中断|警告)/.test(status)
}

function parseCountdownSeconds(status: string): number | null {
  const match = status.match(/(\d{1,3}):([0-5]\d)/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function parseCorrectionRoute(text: string): [string, string] | null {
  const labels = [...text.matchAll(/[「“"]([^」”"]+)[」”"]/g)].map(match => match[1])
  return labels.length >= 2 ? [labels[0], labels[1]] : null
}

function hasStageControlContent(state: PcShellSnapshot): boolean {
  const session = state.session
  if (!session.hasSession || session.state === 'Prepared') return false
  const actions = session.actions
  const hasAnyAction = actions.some(a =>
    a.command === 'session.reveal' ||
    a.command === 'session.complete' ||
    a.command === 'session.dispatch-private-audio' ||
    a.command === 'host.toggle-phase-audio' ||
    a.command === 'session.restart'
  )
  return (
    !!state.tablet ||
    (state.host.bgmTracks?.length ?? 0) > 0 ||
    !!state.host.currentBgmName ||
    !!state.host.canToggleBgmMute ||
    (session.submissionProgress?.length ?? 0) > 0 ||
    session.releasedMaterials.length > 0 ||
    !!session.guidance ||
    session.conditions.length > 0 ||
    hasAnyAction ||
    !!session.privateAudio ||
    (session.privateClueCards?.length ?? 0) > 0 ||
    (session.privateClueReceipts?.length ?? 0) > 0 ||
    (!session.statusIsSuccess && (session.status ?? '').trim().length > 0)
  )
}

const cnDigits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']
function toCnNum(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return String(n)
  if (n < 10) return cnDigits[n]
  if (n === 10) return '十'
  if (n < 20) return `十${cnDigits[n - 10]}`
  const tens = Math.floor(n / 10)
  const ones = n % 10
  return `${cnDigits[tens]}十${cnDigits[ones]}`
}

type StaticSentenceSpan = { start: number; end: number; text: string }

const FIRST_SENTENCE_COMMA_MIN_CHARS = 12

function splitIntoStaticSentences(text: string): StaticSentenceSpan[] {
  if (!text) return []
  const spans: StaticSentenceSpan[] = []
  let start = 0
  let nonWhitespace = 0
  let firstSentenceEmitted = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (!/\s/.test(ch)) nonWhitespace++

    let isBoundary = ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '!' || ch === '?' || ch === '\n'
    if (!isBoundary && ch === '.') {
      const prevDigit = i > 0 && /\d/.test(text[i - 1])
      const nextDigit = i + 1 < text.length && /\d/.test(text[i + 1])
      if (!prevDigit || !nextDigit) isBoundary = true
    }
    if (!isBoundary && !firstSentenceEmitted && (ch === '，' || ch === ',')) {
      const prevDigit = i > 0 && /\d/.test(text[i - 1])
      const nextDigit = i + 1 < text.length && /\d/.test(text[i + 1])
      if (!(ch === ',' && prevDigit && nextDigit) && nonWhitespace - 1 >= FIRST_SENTENCE_COMMA_MIN_CHARS) {
        isBoundary = true
      }
    }

    if (isBoundary) {
      spans.push({ start, end: i + 1, text: text.slice(start, i + 1) })
      start = i + 1
      nonWhitespace = 0
      firstSentenceEmitted = true
    }
  }

  if (start < text.length) {
    spans.push({ start, end: text.length, text: text.slice(start) })
  }

  return spans
}

function phaseDisplayTitle(title: string): string {
  return title.replace(/^(?:第一幕|上篇|下篇|第三幕|终幕)\s*[·:：]\s*/, '')
}

function cleanModelLabel(label: string) {
  return label.replace(/（(?:当前选择，|上次发现，)?未验证）/g, '').trim()
}

function modelMenuHint(label: string, provider: string) {
  const name = cleanModelLabel(label)
  if (name.includes('Sonnet')) return '均衡'
  if (name.includes('Opus')) return '旗舰'
  if (name.includes('GPT-5.4')) return '通用'
  if (name.includes('Gemini 3 Pro')) return '长文'
  return provider
}

const effortLabels: Record<'default' | 'low' | 'medium' | 'high' | 'xhigh', string> = {
  default: 'Default',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High'
}

function isEventAuthor(author: string) {
  return author === ''
}

function isHostAuthor(author: string) {
  return author === 'DM' || author === '主持' || author === '主持助手'
}

function isPlayerAuthor(author: string) {
  return !isHostAuthor(author) && !isEventAuthor(author) && author !== '流程已调整'
}

function formatPhaseClock(seconds: number | undefined): string {
  const total = Math.max(0, Math.floor(seconds ?? 0))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

type SessionClockAnchor = Pick<
  PcShellSnapshot['session'],
  'hasSession' | 'state' | 'label' | 'phaseElapsedSeconds' | 'sessionElapsedBaseSeconds' | 'sessionClockRunning' | 'sessionActiveSinceUtc' | 'phaseClockBaseElapsedSeconds'
>

function computeSessionElapsedSeconds(session: SessionClockAnchor, nowMs: number): number {
  const base = Math.max(0, Math.floor(session.sessionElapsedBaseSeconds ?? 0))
  if (!session.sessionClockRunning || !session.sessionActiveSinceUtc) return base
  const activeSinceMs = Date.parse(session.sessionActiveSinceUtc)
  if (!Number.isFinite(activeSinceMs)) return base
  const runningDelta = Math.max(0, Math.floor((nowMs - activeSinceMs) / 1000))
  return base + runningDelta
}

function computePhaseElapsedSeconds(session: SessionClockAnchor, nowMs: number): number {
  if (session.sessionElapsedBaseSeconds === undefined) {
    return Math.max(0, Math.floor(session.phaseElapsedSeconds ?? 0))
  }
  const total = computeSessionElapsedSeconds(session, nowMs)
  const phaseBase = Math.max(0, Math.floor(session.phaseClockBaseElapsedSeconds ?? 0))
  return Math.max(0, total - phaseBase)
}

function formatSessionClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function useClockNowMs(running: boolean, activeSinceUtc?: string | null, anchorKey?: string): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!running || !activeSinceUtc) return
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running, activeSinceUtc, anchorKey])
  return nowMs
}

const PhaseClockText = memo(function PhaseClockText({
  session,
  compact = false,
}: {
  session: SessionClockAnchor
  compact?: boolean
}) {
  const running = session.sessionClockRunning === true && !!session.sessionActiveSinceUtc
  const anchorKey = `${session.sessionElapsedBaseSeconds ?? ''}|${session.phaseClockBaseElapsedSeconds ?? ''}`
  const nowMs = useClockNowMs(running, session.sessionActiveSinceUtc, anchorKey)
  const formatted = formatPhaseClock(computePhaseElapsedSeconds(session, nowMs))
  return <>{compact ? formatted.replace(/^0(\d:)/, '$1') : formatted}</>
})

const SessionClockText = memo(function SessionClockText({
  session,
  fallbackLabel = '',
}: {
  session?: SessionClockAnchor
  fallbackLabel?: string
}) {
  const running = session?.sessionClockRunning === true && !!session.sessionActiveSinceUtc
  const anchorKey = `${session?.sessionElapsedBaseSeconds ?? ''}|${session?.state ?? ''}`
  const nowMs = useClockNowMs(running, session?.sessionActiveSinceUtc, anchorKey)
  if (!session) return <>{fallbackLabel}</>
  if (!session.hasSession || session.state === 'Prepared') return null
  if (session.sessionElapsedBaseSeconds === undefined) {
    return <>{session.label || fallbackLabel}</>
  }
  return <>{formatSessionClock(computeSessionElapsedSeconds(session, nowMs))}</>
})

type HostModelPickerProps = {
  candidates: PcShellSnapshot['setup']['models']
  model: string
  modelLabel: string
  selectedEffort: 'default' | 'low' | 'medium' | 'high' | 'xhigh'
  effortLabel: string
  effortStatus: string
  effortIndex: number
  supported: readonly string[]
  menuOpen: boolean
  setMenuOpen: (open: boolean | ((prev: boolean) => boolean)) => void
  menuRef: MutableRefObject<HTMLDivElement | null>
  onSelectModel: (id: string) => void
  onSelectEffort: (effort: 'default' | 'low' | 'medium' | 'high' | 'xhigh') => void
}

function resolveSentenceRange(text: string, start: number | null | undefined, sentence: string | null | undefined) {
  if (!sentence) return null
  const startIndex = typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 && text.startsWith(sentence, start)
    ? start
    : text.indexOf(sentence)
  if (startIndex < 0) return null
  return { start: startIndex, end: startIndex + sentence.length }
}

function parseTotalSeats(summary: string, joinedCount: number): number {
  const m = summary.match(/\d+\s*\/\s*(\d+)/)
  if (m) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n >= joinedCount) return n
  }
  return joinedCount
}

const SEAT_ORDINALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
function seatRoleName(index: number): string {
  return `${SEAT_ORDINALS[index] ?? index + 1}号位`
}
function cnCount(value: number): string {
  if (value <= 10) return SEAT_ORDINALS[value - 1] ?? String(value)
  return String(value)
}

const BOOK_TONE_COUNT = 4

// 书封配色按架上位置循环，四档就是设计稿 sA 的四本书（红/紫/褐/绿，端色见生成变量）
export function bookToneIndex(position: number): number {
  return ((position % BOOK_TONE_COUNT) + BOOK_TONE_COUNT) % BOOK_TONE_COUNT
}

function TabletQrCard({ tablet, size }: { tablet: NonNullable<PcShellSnapshot['tablet']>; size: number }) {
  if (!tablet.running || !tablet.qrCodeDataUrl) return null
  const url = tablet.selectedAddress ?? tablet.localUrl
  return (
    <div className="fy-qr-card">
      <div className="fy-qr-frame">
        <img
          className="fy-qr-img"
          src={tablet.qrCodeDataUrl}
          alt="平板扫码连接二维码"
          width={size}
          height={size}
        />
      </div>
      <div className="fy-qr-url">{url}</div>
    </div>
  )
}

function qrTileMatrix(seedText: string) {
  const size = 21
  let seed = [...seedText].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7)
  const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const finder = (x: number, y: number) => {
    const originX = x >= size - 8 ? size - 7 : 0
    const originY = y >= size - 8 ? size - 7 : 0
    const localX = x - originX
    const localY = y - originY
    if (localX < 0 || localY < 0 || localX > 6 || localY > 6) return null
    return localX === 0 || localX === 6 || localY === 0 || localY === 6 || (localX >= 2 && localX <= 4 && localY >= 2 && localY <= 4)
  }
  return Array.from({ length: size * size }, (_, index) => {
    const x = index % size
    const y = Math.floor(index / size)
    return finder(x, y) ?? random() > .5
  })
}

function P5QrGrid({ address }: { address: string }) {
  const previousAddress = useRef(address)
  const currentMatrix = useRef(qrTileMatrix(address))
  const [cells, setCells] = useState(currentMatrix.current)
  const [nextMatrix, setNextMatrix] = useState<boolean[] | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (previousAddress.current === address) return
    const next = qrTileMatrix(address)
    previousAddress.current = address
    const reduced = document.querySelector('.fy-shell')?.getAttribute('data-motion') === 'off' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      currentMatrix.current = next
      setCells(next)
      return
    }
    setNextMatrix(next)
  }, [address])

  useEffect(() => {
    if (!nextMatrix) return
    const elements = gridRef.current?.querySelectorAll('i')
    if (!elements) return
    const timers: number[] = []
    elements.forEach((element, index) => {
      const x = index % 21
      const y = Math.floor(index / 21)
      if ((x < 8 && y < 8) || (x >= 13 && y < 8) || (x < 8 && y >= 13)) return
      timers.push(window.setTimeout(() => {
        element.classList.add('flip')
        timers.push(window.setTimeout(() => {
          element.classList.toggle('on', nextMatrix[index])
          element.classList.remove('flip')
        }, 150))
      }, (x + y) * 9))
    })
    timers.push(window.setTimeout(() => {
      currentMatrix.current = nextMatrix
      setCells(nextMatrix)
      setNextMatrix(null)
    }, 510))
    return () => timers.forEach(window.clearTimeout)
  }, [nextMatrix])

  if (!nextMatrix) return null
  return <div ref={gridRef} className="qrgrid" aria-hidden="true">{cells.map((on, index) => <i key={index} className={on ? 'on' : ''} />)}</div>
}

function addressKindLabel(kind: PcTabletAddressKind, index: number): string {
  switch (kind) {
    case 'wifi': return 'Wi-Fi'
    case 'ethernet': return '以太网'
    case 'virtual': return '虚拟网卡'
    default: return `网卡 ${index + 1}`
  }
}

function resolvePairAddressItems(tablet: NonNullable<PcShellSnapshot['tablet']>): PcTabletAddress[] {
  if (tablet.addressItems && tablet.addressItems.length > 0) {
    return tablet.addressItems
  }
  const fallbackUrls = tablet.addresses?.length
    ? tablet.addresses
    : [tablet.selectedAddress ?? tablet.localUrl].filter(Boolean)
  return fallbackUrls.map((url, index) => ({
    url,
    kind: 'other' as const,
    adapterName: '',
    hasGateway: false,
    rank: index,
    recommended: false,
  }))
}

function p5AddressHost(address: string) {
  try { const url = new URL(address); return `${url.hostname}${url.port ? `:${url.port}` : ''}` }
  catch { return address.replace(/^https?:\/\//, '').replace(/\/$/, '') }
}

// 房间码假设平板与 PC 在同一 /24 网段（与局域网发现一致）：IPv4 最后一段补齐 3 位 + (端口 - 5188)。
function formatRoomCode(address: string | null | undefined): string | null {
  if (!address) return null
  const hostPort = p5AddressHost(address)
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d+)$/.exec(hostPort)
  if (!match) return null
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])]
  if (octets.some(o => !Number.isInteger(o) || o < 0 || o > 255)) return null
  const port = Number(match[5])
  if (!Number.isInteger(port) || port < 5188 || port > 5197) return null
  return `${String(octets[3]).padStart(3, '0')}${port - 5188}`
}

function submittedSeat(index: number) {
  return ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'][index] ?? String(index + 1)
}

function financialSeatNumber(name: string) {
  const numeral = name.match(/[一二三四五六]/)?.[0]
  return ({ '一': '壹', '二': '贰', '三': '叁', '四': '肆', '五': '伍', '六': '陆' } as Record<string, string>)[numeral ?? ''] ?? '·'
}

function hasExclusiveCardsToGrant(tablet: PcShellSnapshot['tablet']): boolean {
  return (tablet?.roles ?? []).some(role => (role.cards?.length ?? 0) > 0)
}

function TabletGrants({ state, run, compact = false }: { state: PcShellSnapshot; run: Run; compact?: boolean }) {
  const t = state.tablet
  const devices = t?.devices ?? []
  const roles = t?.roles ?? []
  const adminCount = t?.adminCount ?? 0
  if (!t?.running || devices.length === 0 || !hasExclusiveCardsToGrant(t)) return null
  const edit = (operation: 'grant' | 'clear-admins', row: number, column = 0, desired = true) =>
    run({ command: 'tablet.edit', payload: { operation, row, column, desired } })
  return (
    <div className="auth-list" role="group" aria-label="专属卡授权">
      {devices.map((device, index) => {
        const roleIndex = roles.findIndex(role => role.label === device.roleName)
        const card = roleIndex >= 0 ? roles[roleIndex]?.cards?.[0] : undefined
        const granted = !!card?.granted
        return (
          <div key={device.id} className={'auth-row' + (granted ? ' on' : '')}>
            <span className="auth-nm">
              {compact ? (
                <>
                  <span className="auth-device">{device.label}</span>
                  {device.admin && <span className="adm"><i aria-hidden="true" />管理员</span>}
                </>
              ) : (
                <>
                  <b data-testid={`auth-row-${index + 1}`}>{device.label}</b>
                  <small>
                    <span className="auth-role">{device.roleName || '还没选角色'}</span>
                    {device.admin && <span className="adm"><i aria-hidden="true" />管理员</span>}
                  </small>
                </>
              )}
            </span>
            <button
              type="button"
              className={'sw' + (granted ? ' on' : '')}
              role="switch"
              aria-checked={granted}
              aria-label={`${device.label} 专属卡授权`}
              disabled={!card || !device.online}
              onClick={() => { if (roleIndex >= 0) void edit('grant', roleIndex, 0, !granted) }}
            />
          </div>
        )
      })}
      {t.grantStatus && <p role="status" className="muted">{t.grantStatus}</p>}
      {adminCount > 1 && (
        <HoldButton
          variant="ghost"
          size="sm"
          tone="warning"
          durationMs={REVERT_HOLD_MS}
          className="fy-text-link"
          data-testid="ctrl-clear-admins"
          onHoldComplete={() => edit('clear-admins', 0, 0, false)}
        >
          撤销全部管理员（{adminCount}）
        </HoldButton>
      )}
    </div>
  )
}

function ActionButton({ action, run, variant = 'outline', size = 'default', className, testId }: {
  action: PcAction
  run: Run
  variant?: 'default' | 'outline' | 'ghost' | 'secondary'
  size?: 'default' | 'sm' | 'lg'
  className?: string
  testId?: string
}) {
  const { isPending, fireLocked } = usePendingActions()
  if (!isEmptyCommand(action.command)) return null
  const cmd = action.command
  const pending = isPending(cmd)
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      data-testid={testId}
      disabled={!action.enabled || pending}
      aria-busy={pending || undefined}
      onClick={() => fireLocked(cmd, () => run({ command: cmd, payload: {} }))}
    >
      {action.label}
    </Button>
  )
}

function HoldActionButton({ action, run, variant = 'outline', size = 'default', tone = 'warning', className, testId }: {
  action: PcAction
  run: Run
  variant?: 'default' | 'outline' | 'ghost' | 'secondary'
  size?: 'default' | 'sm' | 'lg'
  tone?: 'brass' | 'warning'
  className?: string
  testId?: string
}) {
  const { isPending, runLocked } = usePendingActions()
  if (!isEmptyCommand(action.command)) return null
  const cmd = action.command
  const pending = isPending(cmd)
  return (
    <HoldButton
      variant={variant}
      size={size}
      tone={tone}
      durationMs={REVERT_HOLD_MS}
      className={className}
      data-testid={testId}
      disabled={!action.enabled || pending}
      aria-busy={pending || undefined}
      onHoldComplete={() => runLocked(cmd, () => run({ command: cmd, payload: {} }))}
    >
      {action.label}
    </HoldButton>
  )
}

function buildHostPhaseGroups(phases: PcShellSnapshot['session']['phases']) {
  let groups = groupPhases(phases)
  const explicitActs: { label: string; index: number }[] = []
  for (const [index, phase] of phases.entries()) {
    const label = phase.title.match(/^(第一幕|上篇|下篇|第三幕|终局|终章|终幕)\s*[·:：]/)?.[1]
    if (!label || explicitActs.at(-1)?.label === label) continue
    explicitActs.push({ label, index })
  }
  if (explicitActs.length > 1 && !groups.some(group => group.label === '终局')) {
    groups = explicitActs.map((act, index) => ({
      label: act.label,
      start: act.index,
      end: explicitActs[index + 1]?.index ?? phases.length,
    }))
    if (explicitActs[0].index > 0) groups.unshift({ label: '序章', start: 0, end: explicitActs[0].index })
  } else {
    const review = groups.at(-1)
    const lastAct = groups.at(-2)
    if (review?.label === '复盘' && lastAct?.label === '终幕') {
      lastAct.end = review.end
      groups.pop()
    }
  }
  return groups
}

function buildHostTrackActs(phases: PcShellSnapshot['session']['phases']): TrackAct[] {
  if (!phases.length) return []
  const groups = buildHostPhaseGroups(phases)
  const unActed = groups.length === 1 && groups[0].label === '流程'
  return groups.map(group => ({
    name: unActed ? '' : group.label,
    phases: phases.slice(group.start, group.end).map(phase => ({
      name: phaseDisplayTitle(phase.title),
      state: phase.isCurrent ? 'now' : phase.isPast ? 'past' : 'next',
    })),
  }))
}

function isClaudeOrGptModel(m: PcShellSnapshot['setup']['models'][number]): boolean {
  return /claude|opus|sonnet|haiku|gpt/i.test(`${m.label} ${m.id} ${m.provider}`)
}

const PhaseTimeline = memo(function PhaseTimeline({ stage = false, v3CatalogOnly = false, catalogOpen, onCatalogOpenChange, stageGuidance, phases, advanceAction, revertAction, completeAction, checkpointGateBlocked = false, run, revealMode = false, revealActive = false, revealRecapVisible = false, revealNodeCount = 0, launchDraw = false }: {
  stage?: boolean
  v3CatalogOnly?: boolean
  catalogOpen?: boolean
  onCatalogOpenChange?: (open: boolean) => void
  phases: PcShellSnapshot['session']['phases']
  stageGuidance?: string
  advanceAction?: PcAction
  revertAction?: PcAction
  completeAction?: PcAction
  checkpointGateBlocked?: boolean
  run: Run
  revealMode?: boolean
  revealActive?: boolean
  revealRecapVisible?: boolean
  revealNodeCount?: number
  launchDraw?: boolean
}) {
  const [internalIndexOpen, setInternalIndexOpen] = useState(false)
  const indexOpen = catalogOpen !== undefined ? catalogOpen : internalIndexOpen
  const setIndexOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(indexOpen) : next
    if (onCatalogOpenChange) onCatalogOpenChange(resolved)
    else setInternalIndexOpen(resolved)
  }, [indexOpen, onCatalogOpenChange])
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false)
  const [confirmOverrideOpen, setConfirmOverrideOpen] = useState(false)
  const [advancePending, setAdvancePending] = useState(false)
  const [revertComplete, setRevertComplete] = useState(false)
  const [revertClosing, setRevertClosing] = useState(false)
  const revertTimer = useRef<number | null>(null)
  // 退回是破坏性操作：入口是「在流程节点上按住 0.9 秒」，阈值是交互参数（spec 无此项）。
  const [revertHoldProgress, setRevertHoldProgress] = useState(0)
  const revertHoldTimer = useRef<number | null>(null)
  const revertHoldRaf = useRef<number | null>(null)
  const revertHoldStart = useRef(0)
  const revertHoldFired = useRef(false)
  const [requestedGroup, setRequestedGroup] = useState<number | null>(null)
  const [jumpTarget, setJumpTarget] = useState<{ phase: PcShellSnapshot['session']['phases'][number]; act: string; left: number; top: number } | null>(null)
  const [hoveredTip, setHoveredTip] = useState<{ phase: PcShellSnapshot['session']['phases'][number]; act: string; tip: string; left: number; top: number } | null>(null)
  const directoryId = useId()
  const directoryRef = useRef<HTMLDivElement>(null)
  const jumpConfirmRef = useRef<HTMLDivElement>(null)
  const jumpCancelRef = useRef<HTMLButtonElement>(null)
  const lastJumpTriggerRef = useRef<HTMLButtonElement | null>(null)
  const indexTrigger = useRef<HTMLButtonElement>(null)
  const skipIndexFocusReturnRef = useRef(false)
  const groups = useMemo(() => buildHostPhaseGroups(phases), [phases])
  const currentIndex = phases.findIndex(phase => phase.isCurrent)
  const current = phases[currentIndex]
  const previous = phases[currentIndex - 1]
  const next = current ? phases[currentIndex + 1] : undefined
  const completed = current ? currentIndex + 1 : phases.filter(phase => phase.isPast).length
  const advanceCommand = advanceAction?.command
  const nextLabel = advanceAction?.label || (next ? `进入 · ${next.title}` : completed === phases.length ? '已是最后一环' : '等待推进')
  const nodeProgressIndex = currentIndex >= 0 ? currentIndex : Math.min(completed, Math.max(0, phases.length - 1))

  useEffect(() => {
    if (indexOpen && requestedGroup !== null) {
      directoryRef.current?.querySelector(`[data-group-start="${requestedGroup}"]`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [indexOpen, requestedGroup])
  useEffect(() => {
    if (!indexOpen) {
      setHoveredTip(null)
      setJumpTarget(null)
    }
  }, [indexOpen])
  useEffect(() => {
    if (stage || !indexOpen || jumpTarget) return
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (confirmRevertOpen) return
      const target = event.target as Node | null
      if (directoryRef.current?.contains(target)) return
      if (indexTrigger.current?.contains(target)) return
      if (target instanceof Element && target.closest('.fy-step-index, .fy-rail-act, .dg .rail .node')) return
      const hadFocusInside = Boolean(directoryRef.current?.contains(document.activeElement))
      setIndexOpen(false)
      setJumpTarget(null)
      setHoveredTip(null)
      if (hadFocusInside && !(target instanceof Element && target.closest('button, a, input, textarea, select, [tabindex]'))) {
        indexTrigger.current?.focus()
      }
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || confirmRevertOpen || event.defaultPrevented) return
      event.preventDefault()
      setIndexOpen(false)
      setHoveredTip(null)
      indexTrigger.current?.focus()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [stage, indexOpen, jumpTarget, confirmRevertOpen, setIndexOpen])
  useEffect(() => () => {
    if (revertTimer.current !== null) window.clearTimeout(revertTimer.current)
    if (revertHoldTimer.current !== null) window.clearTimeout(revertHoldTimer.current)
    if (revertHoldRaf.current !== null) window.cancelAnimationFrame(revertHoldRaf.current)
  }, [])

  const cancelRevertHold = useCallback(() => {
    if (revertHoldTimer.current !== null) { window.clearTimeout(revertHoldTimer.current); revertHoldTimer.current = null }
    if (revertHoldRaf.current !== null) { window.cancelAnimationFrame(revertHoldRaf.current); revertHoldRaf.current = null }
    setRevertHoldProgress(0)
  }, [])

  const closeRevert = useCallback(() => {
    if (revertTimer.current !== null) window.clearTimeout(revertTimer.current)
    revertTimer.current = null
    revertHoldFired.current = false
    setConfirmRevertOpen(false)
    setRevertClosing(false)
  }, [])

  useEffect(() => {
    if ((!previous || !revertAction?.enabled) && confirmRevertOpen) {
      closeRevert()
    }
    if (!previous || !revertAction?.enabled) {
      revertHoldFired.current = false
      cancelRevertHold()
    }
  }, [previous, revertAction?.enabled, confirmRevertOpen, closeRevert, cancelRevertHold])

  useEffect(() => {
    setJumpTarget(null)
    setHoveredTip(null)
    revertHoldFired.current = false
  }, [currentIndex])

  function beginRevertHold() {
    if (!revertAction?.enabled || !previous || confirmRevertOpen) return
    if (revertHoldTimer.current !== null) return
    setRevertComplete(false)
    setRevertClosing(false)
    revertHoldStart.current = window.performance.now()
    playUiSound('down')
    const tick = () => {
      const ratio = Math.min(1, (window.performance.now() - revertHoldStart.current) / REVERT_HOLD_MS)
      setRevertHoldProgress(ratio)
      if (ratio < 1) revertHoldRaf.current = window.requestAnimationFrame(tick)
    }
    revertHoldRaf.current = window.requestAnimationFrame(tick)
    revertHoldTimer.current = window.setTimeout(() => {
      revertHoldTimer.current = null
      if (revertHoldRaf.current !== null) { window.cancelAnimationFrame(revertHoldRaf.current); revertHoldRaf.current = null }
      revertHoldFired.current = true
      setRevertHoldProgress(0)
      setConfirmRevertOpen(true)
      playUiSound('land')
    }, REVERT_HOLD_MS)
  }

  const revertHoldKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    if (event.repeat) return
    beginRevertHold()
  }
  const revertHoldKeyUp = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    if (revertHoldTimer.current !== null && !revertHoldFired.current) cancelRevertHold()
    if (revertHoldFired.current) {
      window.setTimeout(() => { revertHoldFired.current = false }, 0)
    }
  }

  function phaseTipText(_phaseNumber: number, title: string) {
    if (stage) {
      const phase=phases.find(x=>x.number===_phaseNumber)
      if (phase?.isCurrent && stageGuidance?.trim()) return stageGuidance
      return phase?.status || (phase?.isPast?'已结束':phase?.isCurrent?'进行中':'未开始')
    }
    return `${title}阶段，所有平板同步推进`
  }

  function relativeBox(button: HTMLButtonElement) {
    const dir = directoryRef.current
    if (!dir) return { left: 18, top: 44, width: 1104, height: 408 }
    const dr = dir.getBoundingClientRect()
    const br = button.getBoundingClientRect()
    const w = dir.offsetWidth || dr.width || 1104
    const h = Math.max(dir.offsetHeight || dr.height || 408, dir.scrollHeight || 0)
    return {
      left: br.left - dr.left,
      top: br.top - dr.top + dir.scrollTop,
      bottom: br.bottom - dr.top + dir.scrollTop,
      width: w,
      height: h,
    }
  }

  function showTip(button: HTMLButtonElement, phase: PcShellSnapshot['session']['phases'][number], act: string, tip: string) {
    const pos = relativeBox(button)
    const left = Math.min(pos.width - 252, Math.max(16, pos.left))
    const top = Math.max(12, pos.top - 64)
    setHoveredTip({ phase, act, tip, left, top })
  }

  function openJump(button: HTMLButtonElement, phase: PcShellSnapshot['session']['phases'][number], act: string) {
    setHoveredTip(null)
    lastJumpTriggerRef.current = button
    const pos = relativeBox(button)
    const left = Math.min(pos.width - 290, Math.max(18, pos.left - 12))
    const top = Math.min(pos.height - 134, Math.max(44, (pos.bottom ?? pos.top + 28) + 6))
    setJumpTarget({ phase, act, left, top })
  }

  const [launchDrawn, setLaunchDrawn] = useState(false)
  const [drawnCount, setDrawnCount] = useState(0)
  const phaseCount = phases.length
  useEffect(() => {
    if (!launchDraw) {
      setLaunchDrawn(false)
      setDrawnCount(0)
      return
    }
    const raf = window.requestAnimationFrame(() => setLaunchDrawn(true))
    const timers = Array.from({ length: phaseCount }, (_, i) => window.setTimeout(() => setDrawnCount(c => Math.max(c, i + 1)), i * 95))
    return () => {
      window.cancelAnimationFrame(raf)
      timers.forEach(t => window.clearTimeout(t))
    }
  }, [launchDraw, phaseCount])

  useEffect(() => {
    if (!checkpointGateBlocked) {
      setConfirmOverrideOpen(false)
    }
  }, [checkpointGateBlocked, currentIndex])

  if (!phases.length) return null

  const isCheckpointGateBlocked = checkpointGateBlocked && advanceCommand === 'session.advance' && !advanceAction?.enabled

  const handleConfirmOverride = () => {
    if (advancePending) return
    setConfirmOverrideOpen(false)
    setAdvancePending(true)
    void run({ command: 'session.advance', payload: { overrideCheckpointGate: true } }).finally(() => setAdvancePending(false))
  }

  const overrideDialog = confirmOverrideOpen && isCheckpointGateBlocked ? (
    <Dialog open onOpenChange={open => { if (!open) setConfirmOverrideOpen(false) }}>
      <DialogContent className="fy-revert-dialog fy-override-dialog" data-testid="checkpoint-override-dialog" showCloseButton={false}>
        <DialogTitle data-testid="checkpoint-override-title">强制推进到下一环</DialogTitle>
        <DialogDescription className="fy-revert-description" data-testid="checkpoint-override-desc">
          当前环节仍有必要推理节点未达标。确认后将跳过节点门禁并直接进入{next ? `「${phaseDisplayTitle(next.title)}」` : '下一环'}。
        </DialogDescription>
        <div className="fy-revert-acts">
          <DialogClose asChild>
            <Button variant="outline" size="sm" data-testid="checkpoint-override-cancel" onClick={() => setConfirmOverrideOpen(false)}>取消</Button>
          </DialogClose>
          <Button variant="default" size="sm" data-testid="checkpoint-override-confirm" disabled={advancePending} onClick={handleConfirmOverride}>
            确认强行推进
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  ) : null

  const handleConfirmRevert = () => {
    setRevertComplete(true)
    return run({ command: 'session.revert', payload: {} }).then(success => {
      if (!success) {
        setRevertComplete(false)
        return false
      }
      revertTimer.current = window.setTimeout(() => {
        setRevertClosing(true)
        revertTimer.current = window.setTimeout(closeRevert, 300)
      }, 450)
      return true
    }, () => {
      setRevertComplete(false)
      return false
    })
  }

  const revertDialog = confirmRevertOpen && previous ? (
    <Dialog open onOpenChange={open => { if (!open) closeRevert() }}>
      <DialogContent className={'fy-revert-dialog' + (revertClosing ? ' is-out' : '')} showCloseButton={false}>
        <DialogTitle data-testid="revert-title">退回上一环</DialogTitle>
        <div className="fy-revert-route" data-testid="revert-route" role="group" aria-label="流程变化">
          <span className="from" data-testid="revert-route-from">{current?.title}</span><i aria-hidden="true"/><span className="to" data-testid="revert-route-to">{previous.title}</span>
        </div>
        <DialogDescription className="fy-revert-description" data-testid="revert-hint">所有平板一起切回</DialogDescription>
        <div className="fy-revert-acts">
          <DialogClose asChild>
            <Button variant="outline" size="sm" data-testid="revert-cancel" onClick={closeRevert}>取消</Button>
          </DialogClose>
          <HoldButton className="fy-revert-hold" data-testid="revert-hold" tone="warning" size="sm" durationMs={REVERT_HOLD_MS} onHoldComplete={handleConfirmRevert}>
            {revertComplete ? '已退回' : '按住退回'}
          </HoldButton>
        </div>
      </DialogContent>
    </Dialog>
  ) : null

  if (stage) return (
    <>
      {v3CatalogOnly ? null : revealActive ? <>
        <div className="rc0" role="group" aria-label="复盘环节" aria-hidden={!revealRecapVisible}
          inert={!revealRecapVisible} data-testid="truth-recap">
          {groups.map(({label,start,end}) => (
            <button type="button" key={start}
              className={currentIndex>=start && currentIndex<end || (currentIndex<0 && end===phases.length) ? 'on' : ''}
              aria-label={'回顾环节 '+label+'，第 '+(start+1)+' 至 '+end+' 环'}
              data-lit={String(start<revealNodeCount)} aria-expanded={indexOpen && requestedGroup===start}
              aria-controls={directoryId} onClick={event=>{
                indexTrigger.current=event.currentTarget
                setRequestedGroup(start)
                setIndexOpen(true)
              }}>{label}</button>
          ))}
        </div>
        {completeAction && <HoldActionButton action={{...completeAction, enabled:completeAction.enabled && revealRecapVisible}}
          run={run} className="cta go1" testId="end-cta"/>}
      </> : <>
      <button className="now" type="button" data-testid="catalog-pill" aria-expanded={indexOpen}
        aria-controls={directoryId} ref={indexTrigger}
        onPointerDown={beginRevertHold} onPointerCancel={cancelRevertHold}
        onPointerLeave={cancelRevertHold} onPointerUp={cancelRevertHold}
        onKeyDown={revertHoldKeyDown} onKeyUp={revertHoldKeyUp} onBlur={cancelRevertHold}
        onClick={() => {
          if (revertHoldFired.current || confirmRevertOpen) return
          setIndexOpen(open => !open)
        }}>
        <b>{toCnNum(current?.number ?? completed)}</b>{current ? phaseDisplayTitle(current.title) : '流程'}
        <span className="sr-only"> · 看全部环节</span>
      </button>
      <div className="adv">
          {revertAction && previous && (
            <button
              type="button"
              className="ib"
              data-testid="flow-revert-btn"
              disabled={!revertAction.enabled}
              aria-label={`退回上一环（${previous.title}）`}
              title={`退回上一环：${previous.title}`}
              onClick={() => {
                skipIndexFocusReturnRef.current = true
                setIndexOpen(false)
                setJumpTarget(null)
                setHoveredTip(null)
                setRevertComplete(false)
                setRevertClosing(false)
                setConfirmRevertOpen(true)
              }}
            >
              <V2Icon name="back" />
            </button>
          )}
        <p>
          {next ? phaseDisplayTitle(next.title) : nextLabel}
          {isCheckpointGateBlocked && (
            <span className="adv-gate-note" data-testid="checkpoint-gate-blocked-note" role="status">
              必要节点未达标 · 点击确认强行推进
            </span>
          )}
        </p>
        <HostDial key={currentIndex} phases={phases} advanceAction={advanceAction}
          checkpointGateBlocked={isCheckpointGateBlocked}
          blocked={advancePending || confirmRevertOpen || confirmOverrideOpen || !advanceCommand || !isEmptyCommand(advanceCommand)}
          onAdvance={() => {
            if (advancePending || !advanceCommand || !isEmptyCommand(advanceCommand)) return
            skipIndexFocusReturnRef.current = true
            setIndexOpen(false)
            setJumpTarget(null)
            setHoveredTip(null)
            if (isCheckpointGateBlocked) {
              setConfirmOverrideOpen(true)
              return
            }
            setAdvancePending(true)
            void run({ command: advanceCommand, payload: {} }).finally(() => setAdvancePending(false))
          }} />
      </div>
      </>}
      {overrideDialog}
      <Dialog
        modal={false}
        open={indexOpen}
        onOpenChange={open => {
          if (!open) {
            setIndexOpen(false)
            setJumpTarget(null)
            setHoveredTip(null)
            if (!skipIndexFocusReturnRef.current) {
              ;(indexTrigger.current ?? document.querySelector<HTMLButtonElement>('[data-testid="v3-host"] button.trk'))?.focus()
            }
          }
        }}
      >
        {indexOpen && (
          <DialogContent
            unstyled
            hideOverlay
            showCloseButton={false}
            className="cat"
            style={v3CatalogOnly ? { position: 'fixed', top: '8vh', left: '50%', transform: 'translateX(-50%)', width: 'min(760px, 92vw)', maxHeight: '76vh', overflowY: 'auto', zIndex: 60, padding: '20px 24px', borderRadius: 20, background: 'var(--panel, #1e2a25)', color: 'var(--ink, #eceee6)', boxShadow: '0 24px 60px rgba(0,0,0,.45)' } : undefined}
            aria-label="全部环节目录"
            aria-describedby={undefined}
            ref={directoryRef}
            id={directoryId}
            data-testid="catalog"
            onClick={event => {
              if (event.target === event.currentTarget) {
                setIndexOpen(false)
                setJumpTarget(null)
                setHoveredTip(null)
                ;(indexTrigger.current ?? document.querySelector<HTMLButtonElement>('[data-testid="v3-host"] button.trk'))?.focus()
              }
            }}
            onEscapeKeyDown={event => {
              if (jumpTarget) event.preventDefault()
            }}
            onCloseAutoFocus={event => {
              event.preventDefault()
              if (skipIndexFocusReturnRef.current) {
                skipIndexFocusReturnRef.current = false
                return
              }
              ;(indexTrigger.current ?? document.querySelector<HTMLButtonElement>('[data-testid="v3-host"] button.trk'))?.focus()
            }}
          >
            <DialogTitle className="sr-only">全部环节目录</DialogTitle>
            <button
              type="button"
              className="ib"
              aria-label="收起目录"
              style={v3CatalogOnly ? { minWidth: 32, minHeight: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-end' } : undefined}
              onClick={() => { setIndexOpen(false); setJumpTarget(null); setHoveredTip(null); (indexTrigger.current ?? document.querySelector<HTMLButtonElement>('[data-testid="v3-host"] button.trk'))?.focus() }}
            >
              {v3CatalogOnly ? <X size={16} aria-hidden="true" /> : <V2Icon name="x" />}
            </button>
            {v3CatalogOnly && revertAction && previous && (
              <button
                type="button"
                className="tx"
                data-testid="flow-revert-btn"
                disabled={!revertAction.enabled}
                aria-label={`退回上一环（${previous.title}）`}
                title={`退回上一环：${previous.title}`}
                onClick={() => {
                  skipIndexFocusReturnRef.current = true
                  setIndexOpen(false)
                  setJumpTarget(null)
                  setHoveredTip(null)
                  setRevertComplete(false)
                  setRevertClosing(false)
                  setConfirmRevertOpen(true)
                }}
              >
                <V2Icon name="back" />
                <span>退回上一环（{phaseDisplayTitle(previous.title)}）</span>
              </button>
            )}
            <div className="cl" style={v3CatalogOnly ? { display: 'flex', flexDirection: 'column', gap: 12 } : undefined}>
              {groups.map(({ label, start, end }) =>
                <div key={start} data-group-start={start} className={currentIndex >= start && currentIndex < end ? 'now0' : ''} style={v3CatalogOnly ? { display: 'flex', flexDirection: 'column', gap: 4 } : undefined}>
                  <h3>{label} {end-start}</h3>
                  {phases.slice(start,end).map(phase => {
                    const title = phaseDisplayTitle(phase.title)
                    const tip = phaseTipText(phase.number, title)
                    return <button type="button" key={phase.number}
                      className={phase.isCurrent ? 'n' : phase.isPast ? 'p' : ''}
                      style={v3CatalogOnly ? { display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '6px 10px' } : undefined}
                      data-testid="phase-directory-item" aria-current={phase.isCurrent ? 'step' : undefined}
                        data-tip={tip}
                        aria-label={`第 ${phase.number} 环，${title}`}
                        aria-haspopup="dialog"
                        onMouseEnter={event => showTip(event.currentTarget, phase, label, tip)}
                        onMouseLeave={() => setHoveredTip(cur => (cur?.phase.number === phase.number ? null : cur))}
                        onFocus={event => showTip(event.currentTarget, phase, label, tip)}
                        onBlur={() => setHoveredTip(cur => (cur?.phase.number === phase.number ? null : cur))}
                        onClick={event => openJump(event.currentTarget, phase, label)}
                      >
                        <em>{toCnNum(phase.number)}</em><span>{title}</span>
                      </button>
                  })}
                </div>)}
            </div>
            {!jumpTarget && (
              <div className="dt0" data-testid="catalog-tip" role="status">
                <b>{hoveredTip?.phase.title ?? current?.title}</b>{hoveredTip?.tip ?? (stageGuidance || current?.status)}
              </div>
            )}
            <Dialog
              open={Boolean(jumpTarget)}
              onOpenChange={open => {
                if (!open) {
                  setJumpTarget(null)
                  lastJumpTriggerRef.current?.focus()
                }
              }}
            >
              {jumpTarget && (
                <DialogContent
                  ref={jumpConfirmRef}
                  unstyled
                  hideOverlay
                  showCloseButton={false}
                  aria-modal="true"
                  container={directoryRef.current}
                  className="dt0"
                  aria-label={`第 ${jumpTarget.phase.number} 环详情`}
                  aria-describedby={undefined}
                  data-testid="catalog-jump"
                  onOpenAutoFocus={event => {
                    event.preventDefault()
                    jumpCancelRef.current?.focus()
                  }}
                  onCloseAutoFocus={event => {
                    event.preventDefault()
                    lastJumpTriggerRef.current?.focus()
                  }}
                >
                  <DialogTitle asChild>
                    <strong data-testid="catalog-jump-title">{`${jumpTarget.act ? `${jumpTarget.act} · ` : ''}第 ${String(jumpTarget.phase.number).padStart(2, '0')} 环 · ${phaseDisplayTitle(jumpTarget.phase.title)}`}</strong>
                  </DialogTitle>
                  <p data-testid="catalog-jump-hint">{`${phaseTipText(jumpTarget.phase.number, phaseDisplayTitle(jumpTarget.phase.title))}。按流程顺序推进，仅支持预览`}</p>
                  <div>
                    <button
                      ref={jumpCancelRef}
                      type="button"
                      className="p3-jump-cancel"
                      data-testid="catalog-jump-cancel"
                      onClick={() => { setJumpTarget(null); lastJumpTriggerRef.current?.focus() }}
                    >
                      关闭
                    </button>
                  </div>
                </DialogContent>
              )}
            </Dialog>
          </DialogContent>
        )}
      </Dialog>
      {revertDialog}
    </>
  )
  return (
    <>
    <nav className={'fy-timeline flow' + (revealActive ? ' is-reveal' : '') + (!revealActive && phases.length <= 8 ? ' is-node-rail' : '') + (indexOpen ? ' is-directory-open' : '') + (launchDraw ? ' is-launch-draw' : '') + (launchDrawn ? ' is-launch-drawn' : '')} aria-label="流程章节">
      {!revealActive && phases.length <= 8 ? (
        <div className="rail" role="group" aria-label="本局流程" data-testid="flow-rail">
          <div className="ln"><i style={{ '--w': `${phases.length <= 1 ? 100 : (nodeProgressIndex / (phases.length - 1)) * 100}%`, width: `${phases.length <= 1 ? 100 : (nodeProgressIndex / (phases.length - 1)) * 100}%` } as CSSProperties} /></div>
          {phases.map((phase, index) => {
            const group = groups.find(item => index >= item.start && index < item.end)
            const left = phases.length <= 1 ? '6px' : `calc(6px + (100% - 12px) * ${index / (phases.length - 1)})`
            const canHoldRevert = phase.isCurrent && !!previous && !!revertAction?.enabled
            return (
              <button
                key={phase.number}
                type="button"
                ref={phase.isCurrent ? indexTrigger : undefined}
                className={'node' + (phase.isPast ? ' done' : '') + (phase.isCurrent ? ' cur' : '') + (index < drawnCount ? ' drawn' : '') + (canHoldRevert && revertHoldProgress > 0 ? ' is-holding' : '')}
                aria-current={phase.isCurrent ? 'step' : undefined}
                data-testid={phase.isCurrent ? 'flow-node-current' : undefined}
                aria-expanded={phase.isCurrent ? indexOpen : undefined}
                aria-controls={indexOpen ? directoryId : undefined}
                aria-label={canHoldRevert ? `第 ${phase.number} 环：${phase.title}（按住 0.9 秒退回上一环）` : `第 ${phase.number} 环：${phase.title}`}
                style={{ left, '--p3-delay': `${index * 95}ms`, '--p3-hold': revertHoldProgress } as CSSProperties}
                onPointerDown={canHoldRevert ? beginRevertHold : undefined}
                onPointerUp={canHoldRevert ? cancelRevertHold : undefined}
                onPointerLeave={canHoldRevert ? cancelRevertHold : undefined}
                onPointerCancel={canHoldRevert ? cancelRevertHold : undefined}
                onKeyDown={canHoldRevert ? revertHoldKeyDown : undefined}
                onKeyUp={canHoldRevert ? revertHoldKeyUp : undefined}
                onBlur={canHoldRevert ? cancelRevertHold : undefined}
                onClick={() => {
                  if (revertHoldFired.current) { revertHoldFired.current = false; return }
                  setRequestedGroup(group?.start ?? 0)
                  setIndexOpen(open => !open)
                }}
              >
                <b aria-hidden="true" />
                <span>{phase.title}</span>
              </button>
            )
          })}
        </div>
      ) : !revealActive ? (
        <div className="fy-phase-rail" data-testid="flow-rail">
          {groups.map(({ label, start, end }) => {
            const length = end - start
            const progress = Math.max(0, Math.min(length, completed - start))
            const active = currentIndex >= start && currentIndex < end
            const canHoldRevert = active && !!previous && !!revertAction?.enabled
            return (
              <button type="button" className={'fy-rail-act' + (active ? ' is-active' : '') + (canHoldRevert && revertHoldProgress > 0 ? ' is-holding' : '')}
                key={start} style={{ flexGrow: Math.max(length, 3), '--p3-hold': revertHoldProgress } as CSSProperties}
                aria-controls={indexOpen ? directoryId : undefined}
                aria-label={canHoldRevert ? `${label}（按住 0.9 秒退回上一环）` : label}
                onPointerDown={canHoldRevert ? beginRevertHold : undefined}
                onPointerUp={canHoldRevert ? cancelRevertHold : undefined}
                onPointerLeave={canHoldRevert ? cancelRevertHold : undefined}
                onPointerCancel={canHoldRevert ? cancelRevertHold : undefined}
                onKeyDown={canHoldRevert ? revertHoldKeyDown : undefined}
                onKeyUp={canHoldRevert ? revertHoldKeyUp : undefined}
                onBlur={canHoldRevert ? cancelRevertHold : undefined}
                onClick={() => {
                  if (revertHoldFired.current) { revertHoldFired.current = false; return }
                  setRequestedGroup(start)
                  setIndexOpen(true)
                }}>
                <span className="fy-rail-label"><span>{active && <b className="fy-rail-dot" aria-hidden="true" />}{label}</span><span>{active ? `${progress}/${length}` : length}</span></span>
                <span className="fy-rail-track" data-testid="phase-rail-segment">
                  <span style={{ width: `${progress / length * 100}%` }} />
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
      {!revealActive && (
        <div className="fy-step-bar">
          <span className="fy-step-prev" title={previous?.title}>
            {previous ? previous.title : current ? '已是第一环' : ''}
          </span>
          <button type="button" ref={phases.length > 8 ? indexTrigger : undefined} className={'fy-step-index' + (phases.length > 10 ? ' is-catalog-pill' : '')} data-testid="catalog-pill" aria-expanded={indexOpen}
            aria-controls={indexOpen ? directoryId : undefined}
            onClick={() => {
              setRequestedGroup(null)
              setIndexOpen(open => !open)
            }}>
            {phases.length <= 10 && current && <i aria-hidden="true" />}
            <span className="fy-step-title" title={current?.title}>{phases.length > 10 ? `目录 · ${completed} / ${phases.length}` : (current?.title ?? '全部环节')}</span>
            {phases.length <= 10 && <span className="fy-step-count">{completed} / {phases.length} {indexOpen ? '▴' : '▾'}</span>}
            <span className="sr-only">{indexOpen ? ' · 关闭全剧目录' : ' · 打开全剧目录'}</span>
          </button>
          {revertAction && previous && (
            <button
              type="button"
              className="fy-step-revert ghost press"
              data-testid="flow-revert-btn"
              disabled={!revertAction.enabled}
              aria-label={`退回上一环（${previous.title}）`}
              title={`退回上一环：${previous.title}`}
              onClick={() => {
                setIndexOpen(false)
                setJumpTarget(null)
                setHoveredTip(null)
                setRevertComplete(false)
                setRevertClosing(false)
                setConfirmRevertOpen(true)
              }}
            >
              退回上一环
            </button>
          )}
          <button type="button" className={'fy-step-next' + (isCheckpointGateBlocked ? ' is-gate-blocked' : '')}
            data-testid="flow-cta"
            data-checkpoint-blocked={isCheckpointGateBlocked ? 'true' : undefined}
            aria-label={isCheckpointGateBlocked
              ? '必要节点未达标 · 强行推进，点击确认'
              : (advanceAction?.label ? (advanceAction.label.includes(nextLabel) ? advanceAction.label : `${nextLabel}，${advanceAction.label}`) : nextLabel)}
            disabled={(!isCheckpointGateBlocked && !advanceAction?.enabled) || advancePending || !advanceCommand || !isEmptyCommand(advanceCommand)}
            title={isCheckpointGateBlocked ? '必要推理节点未达标，点击确认强行推进' : (next?.title ?? advanceAction?.label)}
            onClick={() => {
              setIndexOpen(false)
              setJumpTarget(null)
              setHoveredTip(null)
              if (isCheckpointGateBlocked) {
                setConfirmOverrideOpen(true)
                return
              }
              if (advanceCommand && isEmptyCommand(advanceCommand)) void run({ command: advanceCommand, payload: {} })
            }}>
            <svg className="house-dial" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <circle cx="12" cy="12" r="10" opacity=".32" />
              <circle cx="12" cy="12" r="10" pathLength={phases.length} strokeWidth="2" strokeDasharray={`${completed} ${phases.length}`} transform="rotate(-90 12 12)" />
              <circle cx="12" cy="12" r="2" fill="currentColor" />
            </svg>
            <span className="fy-step-title">{isCheckpointGateBlocked ? '必要节点未达标 · 强行推进' : nextLabel}</span>
          </button>
          {overrideDialog}
        </div>
      )}
      <div
        className={'fy-phase-directory catalog' + (indexOpen ? ' open' : '')}
        role="region"
        aria-label="全部环节目录"
        aria-hidden={!indexOpen || undefined}
        id={directoryId}
        ref={directoryRef}
        tabIndex={indexOpen ? 0 : -1}
        data-testid="catalog"
      >
        <div className="p3-directory-head">
          <span>全剧目录<b>共 {groups.length} 幕 · {phases.length} 环</b></span>
          <span>全剧流程预览</span>
        </div>
        <div className="cat-cols">
        {groups.map(({ label, start, end }) => (
          <section className="fy-directory-act cat-col" key={start} data-group-start={start}>
            <h3><span>{label}</span><small>{end - start}</small></h3>
            <ol className="fy-directory-items cat-list" start={start + 1}>
              {phases.slice(start, end).map(phase => {
                const title = phaseDisplayTitle(phase.title)
                const tip = phaseTipText(phase.number, title)
                return (
                  <li key={phase.number} data-testid="phase-directory-item" aria-current={phase.isCurrent ? 'step' : undefined}
                    className={phase.isPast ? 'is-past' : undefined}>
                    <button
                      type="button"
                      className={'p3-directory-node cat-node' + (phase.isPast ? ' done' : '') + (phase.isCurrent ? ' cur' : '')}
                      data-tip={tip}
                      aria-label={`第 ${phase.number} 环，${title}`}
                      aria-haspopup="dialog"
                      tabIndex={indexOpen ? undefined : -1}
                      onMouseEnter={event => showTip(event.currentTarget, phase, label, tip)}
                      onMouseLeave={() => setHoveredTip(cur => (cur?.phase.number === phase.number ? null : cur))}
                      onFocus={event => showTip(event.currentTarget, phase, label, tip)}
                      onBlur={() => setHoveredTip(cur => (cur?.phase.number === phase.number ? null : cur))}
                      onClick={event => openJump(event.currentTarget, phase, label)}
                    >
                      <b aria-hidden="true" />
                      <span>{String(phase.number).padStart(2, '0')}</span>
                      <span>{title}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </section>
        ))}
        </div>
        <div
          className={'p3-directory-tip' + (hoveredTip ? ' is-show' : '')}
          data-testid="catalog-tip"
          style={hoveredTip ? { left: `${hoveredTip.left}px`, top: `${hoveredTip.top}px` } : undefined}
          aria-hidden={!hoveredTip}
        >
          <small>{hoveredTip ? `${hoveredTip.act} · 第 ${String(hoveredTip.phase.number).padStart(2, '0')} 环` : ''}</small>
          <div>{hoveredTip?.tip ?? ''}</div>
        </div>
        <Dialog
          open={Boolean(jumpTarget)}
          onOpenChange={open => {
            if (!open) {
              setJumpTarget(null)
              lastJumpTriggerRef.current?.focus()
            }
          }}
        >
          {jumpTarget && (
            <DialogContent
              ref={jumpConfirmRef}
              unstyled
              hideOverlay
              showCloseButton={false}
              aria-modal="true"
              container={directoryRef.current}
              className="p3-jump-confirm show"
              aria-label={`第 ${jumpTarget.phase.number} 环详情`}
              aria-describedby={undefined}
              data-testid="catalog-jump"
              style={{ left: `${jumpTarget.left}px`, top: `${jumpTarget.top}px` }}
              onOpenAutoFocus={event => {
                event.preventDefault()
                jumpCancelRef.current?.focus()
              }}
              onCloseAutoFocus={event => {
                event.preventDefault()
                lastJumpTriggerRef.current?.focus()
              }}
            >
              <DialogTitle asChild>
                <strong data-testid="catalog-jump-title">{`${jumpTarget.act ? `${jumpTarget.act} · ` : ''}第 ${String(jumpTarget.phase.number).padStart(2, '0')} 环 · ${phaseDisplayTitle(jumpTarget.phase.title)}`}</strong>
              </DialogTitle>
              <p data-testid="catalog-jump-hint">{`${phaseTipText(jumpTarget.phase.number, phaseDisplayTitle(jumpTarget.phase.title))}。按流程顺序推进，仅支持预览`}</p>
              <div>
                <button
                  ref={jumpCancelRef}
                  type="button"
                  className="p3-jump-cancel"
                  data-testid="catalog-jump-cancel"
                  onClick={() => { setJumpTarget(null); lastJumpTriggerRef.current?.focus() }}
                >
                  关闭
                </button>
              </div>
            </DialogContent>
          )}
        </Dialog>
      </div>
      {revertDialog}
    </nav>
    {revealMode && (
      <>
        <div className="recap fy-reveal-recap" role="group" aria-label="复盘环节" aria-hidden={!revealRecapVisible} inert={!revealRecapVisible} data-testid="truth-recap">
          <div className="rail fy-reveal-rail">
            <div className="ln"><i style={{ '--w': `${phases.length <= 1 ? 100 : (Math.max(0, revealNodeCount - 1) / (phases.length - 1)) * 100}%` } as CSSProperties} /></div>
            {phases.map((phase, index) => {
              const group = groups.find(item => index >= item.start && index < item.end)
              return (
                <button
                  key={phase.number}
                  type="button"
                  className={'node fy-reveal-node' + (index < revealNodeCount ? ' done' : '')}
                  title={phase.title}
                  aria-label={`回顾环节 ${phase.number}：${phase.title}，${groups.length > 1 && group ? group.label + '，' : ''}${index < revealNodeCount ? '已点亮' : '等待点亮'}`}
                  onClick={() => { setRequestedGroup(group?.start ?? 0); setIndexOpen(true) }}
                >
                  {groups.length > 1 && group?.start === index && <strong>{group.label}</strong>}
                  <b aria-hidden="true" />
                  <span>{phase.title}</span>
                </button>
              )
            })}
          </div>
        </div>
        {completeAction && (
          <HoldActionButton action={{ ...completeAction, enabled: completeAction.enabled && revealRecapVisible }} run={run} variant="default" size="sm" className="fy-truth-end cta press end" testId="end-cta" />
        )}
      </>
    )}
    </>
  )
})

type PrivateAudioProgressCue = { label: string; delivered: boolean; played: number; total: number }

function parsePrivateAudioProgress(text: string): PrivateAudioProgressCue[] {
  return text.split('；').reduce<PrivateAudioProgressCue[]>((cues, segment) => {
    const match = /^(.*?)：\s*(?:(已送达|待发送)\s*·\s*)?已听完\s*(\d+)\s*\/\s*(\d+)$/.exec(segment.trim())
    if (!match) return cues
    const total = Number(match[4])
    if (!Number.isSafeInteger(total) || total < 1) return cues
    const played = Number(match[3])
    if (!Number.isSafeInteger(played) || played < 0) return cues
    cues.push({ label: match[1].trim(), delivered: match[2] === '已送达' || (match[2] === undefined && played > 0), played: Math.min(played, total), total })
    return cues
  }, [])
}

function PrivateSubmissionCodes({ codes, reducedMotion }: { codes: { roleIndex: number; code: string }[]; reducedMotion: boolean }) {
  const totalDigits = codes.reduce((total, item) => total + item.code.length, 0)
  const codeKey = codes.map(item => `${item.roleIndex}:${item.code}`).join('|')
  const [flippedCount, setFlippedCount] = useState(0)
  useEffect(() => {
    if (reducedMotion) {
      setFlippedCount(totalDigits)
      return
    }
    setFlippedCount(0)
    const timers = Array.from({ length: totalDigits }, (_, index) => window.setTimeout(
      () => setFlippedCount(current => Math.max(current, index + 1)),
      160 + index * 55,
    ))
    return () => timers.forEach(window.clearTimeout)
  }, [codeKey, reducedMotion, totalDigits])

  let flatIndex = 0
  return (
    <div className="code-grid" data-testid="submission-passcodes">
      {codes.map(item => (
        <div key={item.roleIndex} className="code-item">
          <span className="who-s">{submittedSeat(item.roleIndex)}</span>
          <span className="dgs">
            {[...item.code].map((digit, index) => {
              const flip = flatIndex < flippedCount
              flatIndex += 1
              return <span key={index} className={'dg' + (flip ? ' flip' : '')} data-testid="passcode-digit"><i aria-hidden="true" /><b>{digit}</b></span>
            })}
          </span>
        </div>
      ))}
    </div>
  )
}

function SubmissionProgressSection({
  submissionProgress,
  state,
  reducedMotion,
  run,
  showHeading = true,
}: {
  submissionProgress: NonNullable<PcShellSnapshot['session']['submissionProgress']>
  state: PcShellSnapshot
  reducedMotion: boolean
  run: Run
  showHeading?: boolean
}) {
  const { isPending, fireLocked } = usePendingActions()
  const [confirmPartialId, setConfirmPartialId] = useState<string | null>(null)
  if (submissionProgress.length === 0) return null
  const seatNameByRoleId = new Map((state.tablet?.seats ?? []).map(seat => [seat.roleId, seat.name]))
  const canSessionReveal = !state.host.isBusy && state.host.canSend
    && (state.session.state === 'Playing' || state.session.state === 'Paused')
  return (
    <>
      {showHeading && <h5><span>私密提交</span><span>本环 {submissionProgress.length} 项</span></h5>}
      <div className="priv-list" data-testid="submission-progress">
        {submissionProgress.map(item => {
          const seatStatuses = item.seatStatuses ?? []
          const pendingSeats = seatStatuses.filter(s => !s.submitted)
          const pendingNames = pendingSeats.map(s => seatNameByRoleId.get(s.roleId) || s.roleId || submittedSeat(s.roleIndex))
          const isPartialConfirmOpen = confirmPartialId === item.submissionId && !item.revealed && !item.allCollected
          const revealPendingKey = `session.reveal-submission:${item.submissionId}`
          const showPartialRevealBtn = !item.revealed && !item.allCollected && item.submittedCount >= 1
          return (
          <section
            key={item.submissionId}
            className={'priv-row' + (item.revealed ? ' open' : '')}
            role="group"
            aria-label={`${item.title}，已提交 ${item.submittedCount} / ${item.requiredCount} 人`}
          >
            <div className="pr-hd">
              <span className="pr-name">{item.title}</span>
              <span className="house-count" aria-hidden="true">
                {item.requiredCount > 0 && item.requiredCount <= 12 && (
                  <span className="dots">
                    {Array.from({ length: item.requiredCount }, (_, index) => (
                      <i key={index} data-testid="submission-dot" className={index < item.submittedCount ? 'on' : undefined} />
                    ))}
                  </span>
                )}
                <span>{item.submittedCount} / {item.requiredCount}</span>
              </span>
              {item.allCollected || item.revealed ? (
                <button
                  type="button"
                  className="rev-btn press"
                  disabled={item.revealed || !canSessionReveal || isPending(revealPendingKey)}
                  aria-busy={isPending(revealPendingKey) || undefined}
                  onClick={() => {
                    if (!item.revealed) {
                      setConfirmPartialId(null)
                      fireLocked(revealPendingKey, () =>
                        run({ command: 'session.reveal-submission', payload: { submissionId: item.submissionId } }))
                    }
                  }}
                >
                  {item.revealed ? '已揭晓' : '揭晓'}
                </button>
              ) : showPartialRevealBtn ? (
                <button
                  type="button"
                  className="rev-btn partial press"
                  data-testid={`partial-reveal-trigger-${item.submissionId}`}
                  aria-expanded={isPartialConfirmOpen}
                  disabled={!canSessionReveal || isPending(revealPendingKey)}
                  aria-busy={isPending(revealPendingKey) || undefined}
                  onClick={() => setConfirmPartialId(prev => prev === item.submissionId ? null : item.submissionId)}
                >
                  部分揭晓
                </button>
              ) : null}
            </div>
            {seatStatuses.length > 0 && (
              <div className="pr-seats" role="group" data-testid={`submission-seats-${item.submissionId}`} aria-label="各席提交状态">
                {seatStatuses.map(seat => {
                  const displayName = seatNameByRoleId.get(seat.roleId) || seat.roleId || submittedSeat(seat.roleIndex)
                  return (
                    <span
                      key={`${seat.roleIndex}:${seat.roleId}`}
                      className={'pr-seat-chip' + (seat.submitted ? ' is-done' : ' is-wait')}
                      data-testid="submission-seat-status"
                      data-submitted={String(seat.submitted)}
                    >
                      <span className="pr-seat-name">{displayName}</span>
                      <span className="pr-seat-state">{seat.submitted ? '已交' : '待交'}</span>
                    </span>
                  )
                })}
              </div>
            )}
            {isPartialConfirmOpen && (
              <div
                className="pr-partial-confirm"
                data-testid={`partial-reveal-confirm-${item.submissionId}`}
                role="alertdialog"
                aria-label="确认部分揭晓"
              >
                <p className="pr-partial-msg">
                  {pendingNames.length > 0
                    ? `尚有 ${pendingNames.join('、')} 未提交，确定直接揭晓已提交的 ${item.submittedCount} 份吗？`
                    : `尚有 ${Math.max(0, item.requiredCount - item.submittedCount)} 人未提交，确定直接揭晓已提交的 ${item.submittedCount} 份吗？`}
                </p>
                <div className="pr-partial-actions">
                  <button
                    type="button"
                    className="rev-btn press"
                    data-testid={`partial-reveal-confirm-btn-${item.submissionId}`}
                    disabled={!canSessionReveal || isPending(revealPendingKey)}
                    aria-busy={isPending(revealPendingKey) || undefined}
                    onClick={() => {
                      setConfirmPartialId(null)
                      fireLocked(revealPendingKey, () =>
                        run({ command: 'session.reveal-submission', payload: { submissionId: item.submissionId, allowPartial: true } }))
                    }}
                  >
                    确认部分揭晓
                  </button>
                  <button
                    type="button"
                    className="tx"
                    data-testid={`partial-reveal-cancel-btn-${item.submissionId}`}
                    onClick={() => setConfirmPartialId(null)}
                  >
                    再等等
                  </button>
                </div>
              </div>
            )}
            <div className="pr-body">
              {item.revealed && item.choiceResults && item.choiceResults.length > 0 && (
                <div className="bars-res">
                  {item.choiceResults.map(result => (
                    <div key={result.label} className="br">
                      <span>{result.label}</span>
                      <div className="tr"><i style={{ '--w': `${Math.min(100, result.count / Math.max(1, item.requiredCount) * 100)}%` } as CSSProperties} /></div>
                      <em>{result.count}</em>
                    </div>
                  ))}
                </div>
              )}
              {item.revealed && item.passcodes && item.passcodes.length > 0 && (
                <PrivateSubmissionCodes codes={item.passcodes} reducedMotion={reducedMotion} />
              )}
              {item.revealed && item.textAnswers && item.textAnswers.length > 0 && (
                <div className="fy-text-answers" data-testid="submission-text-answers">
                  {item.textAnswers.map(answer => (
                    <div key={answer.roleIndex}>
                      <span className="who-s">{submittedSeat(answer.roleIndex)}</span>
                      <p>{answer.answer}</p>
                    </div>
                  ))}
                </div>
              )}
              {item.revealed && item.choiceResults?.length === 0 && item.passcodes?.length === 0 && !item.textAnswers?.length && (
                <p className="fy-submission-result" role="status">内容已揭晓</p>
              )}
            </div>
          </section>
          )
        })}
      </div>
    </>
  )
}

type PrivateAudioDrawer = {
  seats: readonly PcSeat[]
  portraits: readonly (string | undefined)[]
  unavailable: ReadonlySet<string>
  onImageError: (url: string) => void
}

function privateAudioRecipient(label: string, seats: readonly PcSeat[]) {
  // 旧快照可能把身份写作「角色ID（触发备注）」或「只给 角色ID 的录音」。
  // 只用名册确认身份；不显示触发备注，也不按音频顺序猜收件人。
  const id = label.split('（', 1)[0].trim()
  const addressed = /^只给\s*(.*?)\s*的录音$/.exec(id)?.[1]?.trim() ?? id
  const byId = seats.findIndex(seat => !!seat.roleId && seat.roleId === addressed)
  if (byId >= 0) return byId
  const byName = seats.map((seat, index) => seat.name === addressed ? index : -1).filter(index => index >= 0)
  return byName.length === 1 ? byName[0] : -1
}

function PrivateAudioSection({
  privateAudio,
  privateAudioAction,
  run,
  drawer,
}: {
  privateAudio: string
  privateAudioAction?: PcAction
  run: Run
  drawer?: PrivateAudioDrawer
}) {
  const [privateAudioSending, setPrivateAudioSending] = useState(false)
  const privateAudioTimersRef = useRef<number[]>([])
  const previousDeliveredRef = useRef<boolean[] | null>(null)
  const previousCountsRef = useRef<{ delivered: number; played: number } | null>(null)
  const [privateAudioFlights, setPrivateAudioFlights] = useState<ReadonlySet<number>>(() => new Set())
  const deliveredCountRef = useRef<HTMLElement | null>(null)
  const playedCountRef = useRef<HTMLElement | null>(null)
  // 设计稿 `all.src.html` L9589 `pop()` 的原文做法：移除 → 强制回流 → 重加，让 `p4NumPop` 重起。
  function popRestart(el: HTMLElement | null) {
    if (!el) return
    el.classList.remove('pa-pulse')
    void el.offsetWidth
    el.classList.add('pa-pulse')
  }
  const privateAudioCues = parsePrivateAudioProgress(privateAudio)
  const privateAudioDelivered = privateAudioCues.filter(cue => cue.delivered).length
  const privateAudioPlayed = privateAudioCues.reduce((sum, cue) => sum + cue.played, 0)
  const privateAudioTotal = privateAudioCues.reduce((sum, cue) => sum + cue.total, 0)
  const privateAudioSent = privateAudioCues.length > 0
    ? privateAudioCues.every(cue => cue.delivered)
    : !!privateAudio && !privateAudioAction
  const extraCues = privateAudioCues.length > 3
  const netHeight = extraCues ? 34 + privateAudioCues.length * 38 : 146
  const hostCenterY = Math.round(netHeight / 2)
  const nodeY = (index: number) => extraCues
    ? 24 + index * 38
    : [25, 73, 121][index] ?? 73
  const pathFor = (index: number) => {
    if (!extraCues) {
      return [
        'M 51 73 C 106 73, 126 25, 181 25',
        'M 51 73 L 181 73',
        'M 51 73 C 106 73, 126 121, 181 121',
      ][index] ?? 'M 51 73 L 181 73'
    }
    const y = nodeY(index)
    return `M 51 ${hostCenterY} C 106 ${hostCenterY}, 126 ${y}, 181 ${y}`
  }

  useEffect(() => () => {
    privateAudioTimersRef.current.forEach(window.clearTimeout)
    privateAudioTimersRef.current = []
  }, [])

  useEffect(() => {
    const cues = parsePrivateAudioProgress(privateAudio)
    const delivered = cues.map(cue => cue.delivered)
    const previous = previousDeliveredRef.current
    previousDeliveredRef.current = delivered
    if (!previous) return
    delivered.forEach((isDelivered, index) => {
      if (isDelivered && !previous[index]) playUiSound('land')
    })
  }, [privateAudio])

  useEffect(() => {
    const current = { delivered: privateAudioDelivered, played: privateAudioPlayed }
    const previous = previousCountsRef.current
    previousCountsRef.current = current
    if (!previous) return
    if (previous.delivered !== current.delivered) {
      popRestart(deliveredCountRef.current)
    }
    if (previous.played !== current.played) {
      popRestart(playedCountRef.current)
    }
  }, [privateAudioDelivered, privateAudioPlayed])

  const [privateAudioError, setPrivateAudioError] = useState('')

  useEffect(() => {
    if (privateAudioSent) {
      setPrivateAudioSending(false)
      setPrivateAudioError('')
    }
  }, [privateAudioSent])

  async function dispatchPrivateAudio() {
    if (!privateAudioAction || privateAudioSending || privateAudioSent) return
    setPrivateAudioSending(true)
    setPrivateAudioError('')
    const accepted = await run({ command: 'session.dispatch-private-audio', payload: {} })
    if (!accepted) {
      setPrivateAudioSending(false)
      setPrivateAudioError('私密语音派发失败，请稍后重试。')
    } else {
      let packetIndex = 0
      privateAudioCues.forEach((cue, index) => {
        if (cue.delivered) return
        const delay = 100 + packetIndex * 220
        packetIndex++
        privateAudioTimersRef.current.push(window.setTimeout(() => {
          setPrivateAudioFlights(current => new Set(current).add(index))
          playUiSound('land')
          privateAudioTimersRef.current.push(window.setTimeout(() => {
            setPrivateAudioFlights(current => {
              const next = new Set(current)
              next.delete(index)
              return next
            })
          }, 850))
        }, delay))
      })
      privateAudioTimersRef.current.push(window.setTimeout(() => setPrivateAudioSending(false), 8000))
    }
  }

  const receiptCounts = (
    <span className="pa-count num" aria-live="polite" aria-atomic="true">
      <span>送达 <em ref={deliveredCountRef}>{privateAudioDelivered}</em>/{privateAudioCues.length}</span>
      <span aria-hidden="true"> · </span>
      <span>已播放 <em ref={playedCountRef}>{privateAudioPlayed}</em>/{privateAudioTotal}</span>
    </span>
  )
  const actionId = privateAudioAction ? 'ctrl-dispatch-private-audio' : 'ctrl-distributed'
  const actionDisabled = !privateAudioAction?.enabled || privateAudioSending || privateAudioSent

  if (drawer) {
    return (
      <section data-testid="private-audio-progress" role="group" aria-label="私密音频送达进度">
        <div className="au0" role="list" aria-label="专属音频进度">
          {privateAudioCues.map((cue, index) => {
            const seatIndex = privateAudioRecipient(cue.label, drawer.seats)
            const seat = drawer.seats[seatIndex]
            const photo = drawer.portraits[seatIndex]
            const rolePrefix = cue.label.split('（')[0].trim()
            const recipient = seat?.name
              ?? cue.label.match(/^只给\s*([一二三四五六七八九十]+号位)\s*的录音$/)?.[1]
              ?? (rolePrefix && !rolePrefix.startsWith('只给') ? rolePrefix : `第 ${index + 1} 条音频`)
            const played = cue.played >= cue.total
            const status = played ? '已播放' : cue.delivered ? '等待收听' : privateAudioSending ? '发送中…' : '待发送'
            return (
              <div
                key={`${cue.label}-${index}`}
                className={'pa-row' + (cue.delivered ? ' l' : '') + (played ? ' play' : '') + (privateAudioFlights.has(index) ? ' in-flight' : '')}
                role="listitem"
                aria-label={`${recipient}，${status}`}
                data-testid={`private-audio-node-${index + 1}`}
              >
                {photo && !drawer.unavailable.has(photo) ? (
                  <img src={photo} alt="" draggable={false} onError={() => drawer.onImageError(photo)} />
                ) : <span className="seat-initial" aria-hidden="true">{recipient.slice(0, 1)}</span>}
                <span className="pa-recipient">{recipient}</span>
                <em>{status}</em>
              </div>
            )
          })}
        </div>
        {privateAudioCues.length === 0 && <p className="muted">暂无可显示的回执</p>}
        {privateAudioError && <p className="muted" role="alert" data-testid="private-audio-error">{privateAudioError}</p>}
        <div className="pa-v2-footer">
          {privateAudioCues.length > 0 && receiptCounts}
          <button type="button" className="cta s press" data-testid={actionId} disabled={actionDisabled}
            aria-label={privateAudioSending ? '发送中…' : privateAudioSent || !privateAudioAction ? '已分发' : (privateAudioAction.label.includes('分发') ? privateAudioAction.label : `分发：${privateAudioAction.label}`)}
            onClick={() => void dispatchPrivateAudio()}>
            {privateAudioSending ? '发送中…' : privateAudioSent || !privateAudioAction ? '已分发' : '分发'}
          </button>
        </div>
      </section>
    )
  }

  return (
    <>
      <div className="pa-head">
        <span>私密音频</span>
        {receiptCounts}
      </div>
      {privateAudioCues.length > 0 ? (
        <>
          <div className="pa-net" style={extraCues ? { height: `${netHeight}px` } : undefined} data-testid="private-audio-progress" role="group" aria-label="私密音频送达进度">
            <svg viewBox={`0 0 264 ${netHeight}`} aria-hidden="true">
              {privateAudioCues.map((cue, index) => {
                const path = pathFor(index)
                return (
                  <g key={`path-${index}`}>
                    <path className="ln-base" d={path} fill="none" />
                    <path className={'ln-beam b' + (index + 1) + (privateAudioFlights.has(index) || cue.delivered ? ' go' : '')} d={path} fill="none" />
                  </g>
                )
              })}
            </svg>
            {privateAudioCues.map((_, index) => (
              <i
                key={`packet-${index}`}
                className={'pkt p' + (index + 1) + (privateAudioFlights.has(index) ? ' go' : '')}
                style={extraCues ? { offsetPath: `path("${pathFor(index)}")` } : undefined}
                aria-hidden="true"
              />
            ))}
            <div className="pa-host" style={extraCues ? { top: `${hostCenterY - 19}px` } : undefined}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 5 6 9H3v6h3l5 4V5z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              </svg>
              <small>主持人</small>
            </div>
            <div role="list" aria-label="专属音频进度">
              {privateAudioCues.map((cue, index) => {
                const played = cue.played >= cue.total
                const status = played ? '已播放' : cue.delivered ? '等待收听' : privateAudioSending ? '发送中…' : '待发送'
                const recipient = cue.label.match(/[一二三四五六]号位/)?.[0] ?? cue.label.split('（')[0].trim()
                return (
                  <div
                    key={`${cue.label}-${index}`}
                    className={'pa-node n' + (index + 1) + (cue.delivered ? ' del' : '') + (played ? ' play' : '')}
                    style={extraCues ? { top: `${nodeY(index) - 15}px` } : undefined}
                    role="listitem"
                    aria-label={`${recipient}，${status}`}
                    data-testid={`private-audio-node-${index + 1}`}
                  >
                    <div className="nd">{financialSeatNumber(recipient)}</div>
                    <span>{recipient}</span>
                  </div>
                )
              })}
            </div>
            <span className="sr-only">{privateAudio}</span>
          </div>
          <div className="pa-legend" aria-hidden="true">
            <span className="lg-r"><i />已送达</span>
            <span className="lg-s"><i />已播放</span>
          </div>
        </>
      ) : <p className="muted" data-testid="private-audio-progress" role="group" aria-label="私密音频送达进度">{privateAudio}</p>}
      {privateAudioError && <p className="muted" role="alert" data-testid="private-audio-error">{privateAudioError}</p>}
      <button type="button" className={(privateAudioSent || !privateAudioAction ? 'ghost' : 'cta') + ' press'}
        data-testid={actionId}
        disabled={actionDisabled}
        onClick={() => void dispatchPrivateAudio()}>
        {privateAudioSending ? '发送中…' : privateAudioSent || !privateAudioAction ? '已分发' : privateAudioAction.label}
      </button>
    </>
  )
}

function BgmChannelStrip({
  stage = false,
  host,
  run,
}: {
  stage?: boolean
  host: PcShellSnapshot['host']
  run: Run
}) {
  const tracks = host.bgmTracks ?? []
  const bgmMuted = Boolean(host.bgmMuted)
  const bgmPaused = Boolean(host.bgmPaused)
  const serverVolume = typeof host.bgmVolume === 'number' ? host.bgmVolume : 100
  const [volumeDraft, setVolumeDraft] = useState(serverVolume)
  const [popOpen, setPopOpen] = useState(false)
  const { isPending, fireLocked } = usePendingActions()
  const rootRef = useRef<HTMLDivElement>(null)
  const listBtnRef = useRef<HTMLButtonElement>(null)
  const runRef = useRef(run)
  runRef.current = run
  const serverVolumeRef = useRef(serverVolume)
  serverVolumeRef.current = serverVolume
  const mountedRef = useRef(true)
  const draggingRef = useRef(false)
  const volumeInFlightRef = useRef(false)
  const pendingVolumeRef = useRef<number | null>(null)
  const lastSentVolumeRef = useRef<number | null>(serverVolume)
  const volumeThrottleTimerRef = useRef<number | null>(null)

  const clearVolumeThrottle = useCallback(() => {
    if (volumeThrottleTimerRef.current !== null) {
      window.clearTimeout(volumeThrottleTimerRef.current)
      volumeThrottleTimerRef.current = null
    }
  }, [])

  const dispatchVolume = useCallback((volume: number) => {
    volumeInFlightRef.current = true
    lastSentVolumeRef.current = volume
    clearVolumeThrottle()
    volumeThrottleTimerRef.current = window.setTimeout(() => {
      volumeThrottleTimerRef.current = null
      if (!volumeInFlightRef.current && pendingVolumeRef.current !== null) {
        const next = pendingVolumeRef.current
        pendingVolumeRef.current = null
        if (next !== lastSentVolumeRef.current) {
          dispatchVolume(next)
        }
      }
    }, 80)
    void runRef.current({ command: 'host.set-bgm-volume', payload: { volume } }).then(ok => {
      volumeInFlightRef.current = false
      if (!ok) {
        lastSentVolumeRef.current = null
        if (mountedRef.current && !draggingRef.current && pendingVolumeRef.current === null) {
          setVolumeDraft(serverVolumeRef.current)
        }
      }
      if (pendingVolumeRef.current !== null && volumeThrottleTimerRef.current === null) {
        const next = pendingVolumeRef.current
        pendingVolumeRef.current = null
        if (next !== lastSentVolumeRef.current) {
          dispatchVolume(next)
        }
      }
    }).catch(() => {
      volumeInFlightRef.current = false
      lastSentVolumeRef.current = null
      if (mountedRef.current && !draggingRef.current && pendingVolumeRef.current === null) {
        setVolumeDraft(serverVolumeRef.current)
      }
    })
  }, [clearVolumeThrottle])

  const flushPendingVolume = useCallback(() => {
    draggingRef.current = false
    clearVolumeThrottle()
    if (!volumeInFlightRef.current && pendingVolumeRef.current !== null) {
      const next = pendingVolumeRef.current
      pendingVolumeRef.current = null
      if (next !== lastSentVolumeRef.current) {
        dispatchVolume(next)
      }
    }
  }, [clearVolumeThrottle, dispatchVolume])

  const handleVolumeChange = useCallback((next: number) => {
    setVolumeDraft(next)
    if (!volumeInFlightRef.current && volumeThrottleTimerRef.current === null) {
      pendingVolumeRef.current = null
      dispatchVolume(next)
    } else {
      pendingVolumeRef.current = next
    }
  }, [dispatchVolume])

  useEffect(() => {
    if (draggingRef.current || volumeInFlightRef.current || pendingVolumeRef.current !== null || volumeThrottleTimerRef.current !== null) {
      return
    }
    setVolumeDraft(serverVolume)
    lastSentVolumeRef.current = serverVolume
  }, [serverVolume])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      draggingRef.current = false
      clearVolumeThrottle()
      if (pendingVolumeRef.current !== null && pendingVolumeRef.current !== lastSentVolumeRef.current) {
        const finalVolume = pendingVolumeRef.current
        pendingVolumeRef.current = null
        lastSentVolumeRef.current = finalVolume
        void runRef.current({ command: 'host.set-bgm-volume', payload: { volume: finalVolume } })
      }
    }
  }, [clearVolumeThrottle])
  const activeTrack = (host.currentBgmId ? tracks.find(track => track.id === host.currentBgmId) : undefined)
    ?? tracks.find(track => track.title === host.currentBgmName)
  const activeTrackId = activeTrack?.id ?? host.currentBgmId ?? ''
  const currentIndex = tracks.findIndex(track => track.id === activeTrackId)
  const nextTrack = tracks.length > 1 ? tracks[(currentIndex + 1) % tracks.length] : undefined
  function selectTrack(trackId: string) {
    setPopOpen(false)
    void run({ command: 'host.select-bgm', payload: { trackId } })
  }
  const hasAnyTrack = tracks.length > 0 || Boolean(host.currentBgmName)
  const effectiveVol = bgmMuted ? 0 : volumeDraft

  const renderBgmDropdown = (trigger: ReactNode) => (
    <DropdownMenu
      open={popOpen && tracks.length > 0}
      onOpenChange={open => { if (tracks.length > 0 || !open) setPopOpen(open) }}
      modal={false}
    >
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      {tracks.length > 0 && (
        <DropdownMenuContent
          unstyled
          side="left"
          align="start"
          sideOffset={14}
          collisionPadding={12}
          className="bgm-popover glass"
          aria-label="本剧曲库"
          data-testid="bgm-popover"
        >
          <DropdownMenuLabel unstyled className="pop-hd">
            <span>本剧曲库</span>
            <span>{tracks.length} 首</span>
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            className="pop-list"
            value={activeTrackId}
            onValueChange={selectTrack}
          >
            {tracks.map(track => {
              const selected = track.id === activeTrackId
              return (
                <DropdownMenuRadioItem
                  key={track.id}
                  unstyled
                  value={track.id}
                  className={'pop-item press' + (selected ? ' on' : '')}
                >
                  <span>{track.title}</span>
                  <span className="pop-tag">{track.phaseTitle}</span>
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )

  if (stage) return (
    <div className="mus" data-testid="bgm-channel-strip" ref={rootRef}>
        <button
          type="button"
          className="ib"
          data-testid="bgm-play-toggle"
          aria-label={bgmPaused ? '播放背景音乐' : '暂停背景音乐'}
          title={bgmPaused ? '播放' : '暂停'}
          disabled={!hasAnyTrack || isPending('host.toggle-bgm-play')}
          aria-busy={isPending('host.toggle-bgm-play') || undefined}
          onClick={() => {
            fireLocked('host.toggle-bgm-play', () =>
              run({ command: 'host.toggle-bgm-play', payload: {} }).then(accepted => {
                if (accepted) playUiSound('tap')
              }))
          }}
        >
          <V2Icon name={bgmPaused || !hasAnyTrack ? 'play' : 'pause'} />
        </button>
          {tracks.length > 0 && (
            <button type="button" className="ib" aria-label="下一首"
              title={nextTrack ? `下一首：${nextTrack.title}` : '曲库只有一首'}
              disabled={!nextTrack}
              onClick={() => { if (nextTrack) selectTrack(nextTrack.id) }}>
              <V2Icon name="nxt" />
            </button>
          )}
        {renderBgmDropdown(
          <button
            type="button"
            className="g" ref={listBtnRef} data-testid="bgm-list-toggle"
            disabled={tracks.length === 0}
            title={tracks.length > 0 ? '点击切换曲目' : undefined}
          >
            {activeTrack?.title || host.currentBgmName || '暂无可用配乐'}
            <span className="sr-only">，切换背景音乐曲目</span>
          </button>
        )}
          <button
            type="button"
            className={'ib' + (bgmMuted ? ' on' : '')}
            data-testid="bgm-mute-toggle"
            aria-label={bgmMuted ? '取消静音背景音乐' : '静音背景音乐'}
            aria-pressed={bgmMuted}
            title={bgmMuted ? '取消静音' : '静音'}
            disabled={host.canToggleBgmMute === false || !hasAnyTrack}
            onClick={() => {
              void run({ command: 'host.toggle-bgm', payload: {} }).then(accepted => {
                if (accepted) playUiSound('done')
              })
            }}
          >
            <V2Icon name={bgmMuted ? 'mute' : 'vol'} />
          </button>
        <span className="rg">
          <span className="rul" style={{'--p': effectiveVol + '%'} as CSSProperties}>
          <input
            type="range"

            min={0}
            max={100}
            step={1}
            aria-label="背景音乐音量"
            data-testid="bgm-volume-slider"
            value={effectiveVol}
            disabled={!hasAnyTrack}
            onPointerDown={() => { draggingRef.current = true }}
            onPointerUp={flushPendingVolume}
            onPointerCancel={flushPendingVolume}
            onKeyUp={flushPendingVolume}
            onBlur={flushPendingVolume}
            onChange={e => handleVolumeChange(Number(e.currentTarget.value))}
          />
          </span>
          <span className="val" data-testid="bgm-volume-value">{effectiveVol}%</span>
        </span>
    </div>
  )
  return (
    <div ref={rootRef} className="fy-bgm-strip fy-bgm-v5" data-testid="bgm-channel-strip">
      <div className={'bgm-vc' + (bgmPaused || !hasAnyTrack ? ' paused' : '')}>
        <button
          type="button"
          className="bgm-vc-btn press"
          data-testid="bgm-play-toggle"
          aria-label={bgmPaused ? '播放背景音乐' : '暂停背景音乐'}
          title={bgmPaused ? '播放' : '暂停'}
          disabled={!hasAnyTrack}
          onClick={() => {
            void run({ command: 'host.toggle-bgm-play', payload: {} }).then(accepted => {
              if (accepted) playUiSound('tap')
            })
          }}
        >
          {bgmPaused ? <Play size={10} fill="currentColor" aria-hidden="true" /> : <Pause size={10} fill="currentColor" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="bgm-vc-info"
          aria-expanded={tracks.length > 0 ? popOpen : undefined}
          aria-haspopup={tracks.length > 0 ? 'menu' : undefined}
          disabled={tracks.length === 0}
          title={tracks.length > 0 ? '点击切换曲目' : undefined}
          onPointerDown={e => { if (tracks.length > 0) e.stopPropagation() }}
          onClick={() => { if (tracks.length > 0) setPopOpen(v => !v) }}
        >
          <div className="bgm-vc-name">{activeTrack?.title || host.currentBgmName || '暂无可用配乐'}</div>
          <div className="bgm-vc-sub">{activeTrack?.phaseTitle || (bgmMuted ? '已静音' : bgmPaused ? '已暂停' : '本幕配乐')}</div>
          <span className="sr-only">，切换背景音乐曲目</span>
        </button>
        <div className="bgm-ic-grp">
          {tracks.length > 0 && (
            <button type="button" className="bgm-sm-ic press" aria-label="下一首"
              title={nextTrack ? `下一首：${nextTrack.title}` : '曲库只有一首'}
              disabled={!nextTrack}
              onClick={() => { if (nextTrack) selectTrack(nextTrack.id) }}>
              <SkipForward size={14} aria-hidden="true" />
            </button>
          )}
          {tracks.length > 0 && renderBgmDropdown(
            <button
              ref={listBtnRef}
              type="button"
              className={'bgm-sm-ic press' + (popOpen ? ' on' : '')}
              data-testid="bgm-list-toggle"
              aria-label="曲目列表"
              title="曲目列表"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="16" y2="12" />
                <line x1="4" y1="17" x2="12" y2="17" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className={'bgm-sm-ic press' + (bgmMuted ? ' on' : '')}
            data-testid="bgm-mute-toggle"
            aria-label={bgmMuted ? '取消静音背景音乐' : '静音背景音乐'}
            aria-pressed={bgmMuted}
            title={bgmMuted ? '取消静音' : '静音'}
            disabled={host.canToggleBgmMute === false || !hasAnyTrack}
            onClick={() => {
              void run({ command: 'host.toggle-bgm', payload: {} }).then(accepted => {
                if (accepted) playUiSound('done')
              })
            }}
          >
            {bgmMuted ? <VolumeX size={12} aria-hidden="true" /> : <Volume2 size={12} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <div className="bgm-vol">
        <div className="bgm-vol-ln">
          <i style={{ width: `${effectiveVol}%` }} aria-hidden="true" />
          <span className="bgm-vol-knob" style={{ left: `${effectiveVol}%` }} aria-hidden="true" />
          <input
            type="range"
            className="bgm-vol-range"
            min={0}
            max={100}
            step={1}
            aria-label="背景音乐音量"
            data-testid="bgm-volume-slider"
            value={effectiveVol}
            disabled={!hasAnyTrack}
            onPointerDown={() => { draggingRef.current = true }}
            onPointerUp={flushPendingVolume}
            onPointerCancel={flushPendingVolume}
            onKeyUp={flushPendingVolume}
            onBlur={flushPendingVolume}
            onChange={e => handleVolumeChange(Number(e.currentTarget.value))}
          />
        </div>
        <span className="bgm-vol-num" data-testid="bgm-volume-value">{effectiveVol}%</span>
      </div>
    </div>
  )
}

const COUNTDOWN_PRESET_MINUTES = [5, 10, 15] as const
const HOST_SPEECH_SPEEDS = [0.8, 1, 1.25, 1.5] as const

function formatSpeechSpeed(speed: number | undefined): string {
  const safe = typeof speed === 'number' && Number.isFinite(speed) ? Math.min(1.5, Math.max(0.8, speed)) : 1
  return Number.isInteger(safe) ? `${safe}.0x` : `${safe.toFixed(2).replace(/0$/, '')}x`
}

function nextSpeechSpeed(speed: number | undefined): number {
  const safe = typeof speed === 'number' && Number.isFinite(speed) ? speed : 1
  for (const candidate of HOST_SPEECH_SPEEDS) {
    if (candidate > safe + 0.01) return candidate
  }
  return HOST_SPEECH_SPEEDS[0]
}

const RoundCountdownPresetBar = memo(function RoundCountdownPresetBar({
  disabled,
  activeCountdown = false,
  countdownEnded = false,
  run,
}: {
  disabled: boolean
  activeCountdown?: boolean
  countdownEnded?: boolean
  run: Run
}) {
  const { isPending, fireLocked } = usePendingActions()
  return (
    <div
      className={'cdn-presets' + (activeCountdown ? ' is-active' : '')}
      data-testid="countdown-presets"
      data-active={activeCountdown ? 'true' : undefined}
      role="group"
      aria-label="快速设定倒计时"
    >
      {activeCountdown ? (
        <span className="cdn-presets-status" data-testid="countdown-presets-active" role="status">
          {countdownEnded ? '倒计时已到期' : '倒计时进行中'}
        </span>
      ) : (
        <span className="cdn-presets-label">快速设定</span>
      )}
      {COUNTDOWN_PRESET_MINUTES.map(minutes => (
        <button
          key={minutes}
          type="button"
          className="cdn-preset-btn press"
          data-testid={`countdown-preset-${minutes}`}
          disabled={disabled || activeCountdown || isPending(`host.countdown-start:${minutes}`)}
          aria-busy={isPending(`host.countdown-start:${minutes}`) || undefined}
          title={activeCountdown ? (countdownEnded ? '当前倒计时已到期，请先结束或延长当前计时再重新设定' : '已有倒计时正在进行，请先取消当前计时再重新设定') : `设定 ${minutes} 分钟倒计时`}
          onClick={() => fireLocked(`host.countdown-start:${minutes}`, () => run({ command: 'host.countdown-start', payload: { minutes } }))}
        >
          {minutes}分钟
        </button>
      ))}
    </div>
  )
})

const RoundCountdownControls = memo(function RoundCountdownControls({
  countdownPaused,
  countdownEnded,
  sessionPaused,
  onlineTablets,
  run,
  compact = false,
}: {
  countdownPaused: boolean
  countdownEnded: boolean
  sessionPaused: boolean
  onlineTablets: number
  run: Run
  compact?: boolean
}) {
  const { isPending, fireLocked } = usePendingActions()
  const pauseCmd = countdownPaused ? 'host.countdown-resume' : 'host.countdown-pause'
  return (
    <div className={'cdn-ctrl-wrap' + (compact ? ' is-compact' : '')} data-testid="countdown-controls">
      <div className="cdn-ctrl-bar" role="group" aria-label="倒计时控制">
        {!countdownEnded && (
          <button
            type="button"
            className="cdn-ctrl-btn primary press"
            data-testid="countdown-toggle-pause"
            disabled={(countdownPaused && sessionPaused) || isPending(pauseCmd)}
            aria-busy={isPending(pauseCmd) || undefined}
            onClick={() => fireLocked(pauseCmd, () => run({ command: pauseCmd, payload: {} }))}
          >
            {countdownPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
            <span>{countdownPaused ? '继续计时' : '暂停计时'}</span>
          </button>
        )}
        <button
          type="button"
          className="cdn-ctrl-btn press"
          data-testid="countdown-extend-1"
          disabled={isPending('host.countdown-extend:1')}
          aria-busy={isPending('host.countdown-extend:1') || undefined}
          onClick={() => fireLocked('host.countdown-extend:1', () => run({ command: 'host.countdown-extend', payload: { minutes: 1 } }))}
        >
          +1分钟
        </button>
        <button
          type="button"
          className="cdn-ctrl-btn press"
          data-testid="countdown-extend-5"
          disabled={isPending('host.countdown-extend:5')}
          aria-busy={isPending('host.countdown-extend:5') || undefined}
          onClick={() => fireLocked('host.countdown-extend:5', () => run({ command: 'host.countdown-extend', payload: { minutes: 5 } }))}
        >
          +5分钟
        </button>
        <button
          type="button"
          className="cdn-ctrl-btn cancel press"
          data-testid="countdown-cancel"
          disabled={isPending('host.countdown-cancel')}
          aria-busy={isPending('host.countdown-cancel') || undefined}
          onClick={() => fireLocked('host.countdown-cancel', () => run({ command: 'host.countdown-cancel', payload: {} }))}
        >
          取消计时
        </button>
      </div>
      {!compact && (
        <p className="cdn-sync-note" data-testid="countdown-sync-note">
          {onlineTablets > 0 ? `已同步至 ${onlineTablets} 台玩家平板 · 暂停本局时自动冻结` : '暂停本局时自动冻结'}
        </p>
      )}
    </div>
  )
})

const CueControlBar = memo(function CueControlBar({
  host,
  run,
}: {
  host: PcShellSnapshot['host']
  run: Run
}) {
  const { isPending, fireLocked } = usePendingActions()
  const cursor = host.cuePlaybackCursor
  const visible = Boolean(
    host.scriptedPerformanceActive
    || host.canPauseScript
    || host.canResumeScript
    || host.canSkipOneScriptStep
    || cursor?.playheadStatus === 'Paused'
    || cursor?.playheadStatus === 'Faulted',
  )
  if (!visible) return null
  const statusLabel = cursor?.playheadStatus === 'Faulted'
    ? '演出出错'
    : cursor?.playheadStatus === 'Paused'
      ? '演出已暂停'
      : cursor?.playheadStatus === 'Running' || host.scriptedPerformanceActive
        ? '演出进行中'
        : '演出待命'
  return (
    <div className="cue-bar" data-testid="cue-control-bar" role="region" aria-label="演出播控条">
      <span className={'cue-bar-status' + (cursor?.playheadStatus === 'Faulted' ? ' is-fault' : '')} data-testid="cue-status">
        {statusLabel}
        {cursor ? ` · 第 ${cursor.currentIndex + 1} 步` : ''}
      </span>
      {cursor?.lastError && (
        <span className="cue-bar-err" role="alert" data-testid="cue-error">{cursor.lastError}</span>
      )}
      <div className="cue-bar-actions">
        {host.canPauseScript && (
          <button
            type="button"
            className="cue-btn press"
            data-testid="cue-pause"
            disabled={isPending('host.pause-script')}
            aria-busy={isPending('host.pause-script') || undefined}
            onClick={() => fireLocked('host.pause-script', () => run({ command: 'host.pause-script', payload: {} }))}
          >
            <Pause size={12} aria-hidden="true" />
            <span>暂停</span>
          </button>
        )}
        {host.canResumeScript && (
          <button
            type="button"
            className="cue-btn primary press"
            data-testid="cue-resume"
            disabled={isPending('host.resume-script')}
            aria-busy={isPending('host.resume-script') || undefined}
            onClick={() => fireLocked('host.resume-script', () => run({ command: 'host.resume-script', payload: {} }))}
          >
            <Play size={12} aria-hidden="true" />
            <span>{cursor?.playheadStatus === 'Faulted' ? '重试本步' : '继续'}</span>
          </button>
        )}
        {host.canSkipOneScriptStep && (
          <button
            type="button"
            className="cue-btn press"
            data-testid="cue-skip-one"
            disabled={isPending('host.skip-one-script')}
            aria-busy={isPending('host.skip-one-script') || undefined}
            onClick={() => fireLocked('host.skip-one-script', () => run({ command: 'host.skip-one-script', payload: {} }))}
          >
            <SkipForward size={12} aria-hidden="true" />
            <span>跳过本步</span>
          </button>
        )}
        {(host.canSkipScript || host.scriptedPerformanceActive) && (
          <button
            type="button"
            className="cue-btn press"
            data-testid="cue-skip-all"
            disabled={isPending('host.skip-script')}
            aria-busy={isPending('host.skip-script') || undefined}
            onClick={() => fireLocked('host.skip-script', () => run({ command: 'host.skip-script', payload: {} }))}
          >
            <span>跳过全部</span>
          </button>
        )}
        {host.canReplayScript && (
          <button
            type="button"
            className="cue-btn press"
            data-testid="cue-replay"
            disabled={isPending('host.replay-script')}
            aria-busy={isPending('host.replay-script') || undefined}
            onClick={() => fireLocked('host.replay-script', () => run({ command: 'host.replay-script', payload: {} }))}
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>重播</span>
          </button>
        )}
      </div>
    </div>
  )
})

const HostChatLogItem = memo(function HostChatLogItem({
  message,
  sessionLabel,
  sessionClock,
  lineIndex,
  isHostSpeaking,
  onReplay,
}: {
  message: PcShellSnapshot['host']['messages'][number]
  sessionLabel: string
  sessionClock?: SessionClockAnchor
  lineIndex: number | undefined
  isHostSpeaking: boolean
  onReplay: (messageId: string) => void
}) {
  if (isEventAuthor(message.author)) {
    return <div className="log-sep">{message.text}</div>
  }
  if (message.author === '流程已调整') {
    const hasSessionTime = sessionClock
      ? sessionClock.hasSession && sessionClock.state !== 'Prepared' && (sessionClock.sessionElapsedBaseSeconds !== undefined || !!sessionClock.label)
      : !!sessionLabel
    return (
      <div className="log-item fy-log-m is-fresh">
        <div className="log-who">流程已调整{hasSessionTime && <time> <SessionClockText session={sessionClock} fallbackLabel={sessionLabel} /></time>}</div>
        <p className="log-p">{message.text}</p>
      </div>
    )
  }
  const player = isPlayerAuthor(message.author)
  const replayHandler = message.canReplay ? () => onReplay(message.id) : undefined
  return (
    <div className="log-item">
      <div className={'log-who' + (player ? ' plr' : '')}>
        <span>{player ? (message.author === '主持人' ? '玩家' : message.author) : '主持'}</span>
        {!message.audio && replayHandler && (
          <button
            type="button"
            className="tx inline-flex items-center justify-center px-1.5"
            style={{ minWidth: 24, minHeight: 24 }}
            aria-label="重播这一段"
            onClick={replayHandler}
          >
            重播
          </button>
        )}
      </div>
      {message.audio && (
        <AudioProgressPill
          testId={`log-audio-${message.id}`}
          ariaLabel={player ? '玩家原声' : '主持语音'}
          title={message.audio.label || (player ? '玩家原声' : '主持语音')}
          url={message.audio.kind === 'recording' ? message.audio.url : undefined}
          durationSeconds={message.audio.durationSeconds}
          presentation="capsule"
          speaking={!player && isHostSpeaking && message.speechState === 'Speaking'}
          onReplay={replayHandler}
        />
      )}
      <p className="log-p" data-testid={`log-line-${lineIndex ?? ''}`}>{message.text}</p>
    </div>
  )
})

const HostChatLogPane = memo(function HostChatLogPane({
  open,
  messages,
  sessionLabel,
  sessionClock,
  hasEarlierMessages,
  isLoadingEarlierMessages,
  isHostSpeaking,
  logLineIndex,
  onLoadEarlier,
  onReplay,
  onCloseLog,
  triggerRef,
  inDialog = false,
}: {
  open: boolean
  messages: PcShellSnapshot['host']['messages']
  sessionLabel: string
  sessionClock?: SessionClockAnchor
  hasEarlierMessages: boolean
  isLoadingEarlierMessages: boolean
  isHostSpeaking: boolean
  logLineIndex: ReadonlyMap<string, number>
  onLoadEarlier: () => void
  onReplay: (messageId: string) => void
  onCloseLog?: () => void
  triggerRef?: RefObject<HTMLButtonElement | null>
  inDialog?: boolean
}) {
  const paneRef = useRef<HTMLElement>(null)
  const logScrollRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)
  const followLogRef = useRef(true)
  const pendingPrependRef = useRef(false)
  const prevCountRef = useRef(messages.length)
  const prevFirstIdRef = useRef<string | undefined>(messages[0]?.id)
  const prevLastIdRef = useRef<string | undefined>(messages[messages.length - 1]?.id)
  const prevScrollHeightRef = useRef(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [speakerFilter, setSpeakerFilter] = useState<string>('all')

  const speakerOptions = useMemo(() => {
    const names = new Set<string>()
    let hasHost = false
    for (const m of messages) {
      if (isEventAuthor(m.author) || m.author === '流程已调整') continue
      if (isHostAuthor(m.author)) hasHost = true
      else {
        const who = (m.author === '主持人' ? '玩家' : m.author).trim()
        if (who) names.add(who)
      }
    }
    const list: Array<{ key: string; label: string }> = [{ key: 'all', label: '全部' }]
    if (hasHost) list.push({ key: 'host', label: '主持人' })
    for (const who of names) list.push({ key: `speaker:${who}`, label: who })
    return list
  }, [messages])

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q && speakerFilter === 'all') return messages
    return messages.filter(m => {
      if (speakerFilter === 'host') {
        if (!isHostAuthor(m.author)) return false
      } else if (speakerFilter.startsWith('speaker:')) {
        const target = speakerFilter.slice('speaker:'.length)
        const who = (m.author === '主持人' ? '玩家' : m.author).trim()
        if (isHostAuthor(m.author) || who !== target) return false
      }
      if (!q) return true
      return (m.text || '').toLowerCase().includes(q)
    })
  }, [messages, searchQuery, speakerFilter])

  const firstMessageId = messages[0]?.id
  const lastMessageId = messages[messages.length - 1]?.id

  const handleLoadEarlierClick = useCallback(() => {
    const viewport = logScrollRef.current
    if (viewport) {
      prevScrollHeightRef.current = viewport.scrollHeight
    }
    pendingPrependRef.current = true
    onLoadEarlier()
  }, [onLoadEarlier])

  useLayoutEffect(() => {
    const viewport = logScrollRef.current
    if (!viewport) return

    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open

    const prevCount = prevCountRef.current
    const prevFirstId = prevFirstIdRef.current
    const prevLastId = prevLastIdRef.current
    const prevScrollHeight = prevScrollHeightRef.current

    if (open) {
      const isPrepend = pendingPrependRef.current
        || (
          wasOpen
          && prevCount > 0
          && messages.length > prevCount
          && prevFirstId !== undefined
          && firstMessageId !== prevFirstId
          && lastMessageId === prevLastId
        )

      if (!wasOpen) {
        followLogRef.current = true
        viewport.scrollTop = viewport.scrollHeight
      } else if (isPrepend && messages.length > prevCount) {
        const delta = viewport.scrollHeight - prevScrollHeight
        if (delta > 0) {
          viewport.scrollTop = Math.max(0, viewport.scrollTop + delta)
        }
        followLogRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 48
        pendingPrependRef.current = false
      } else if (followLogRef.current && !pendingPrependRef.current) {
        viewport.scrollTop = viewport.scrollHeight
      }
    } else {
      pendingPrependRef.current = false
    }

    prevCountRef.current = messages.length
    prevFirstIdRef.current = firstMessageId
    prevLastIdRef.current = lastMessageId
    prevScrollHeightRef.current = viewport.scrollHeight
  }, [open, messages.length, firstMessageId, lastMessageId])

  useEffect(() => {
    if (!isLoadingEarlierMessages) {
      pendingPrependRef.current = false
    }
  }, [isLoadingEarlierMessages])

  useEffect(() => {
    const viewport = logScrollRef.current
    if (!viewport) return
    const updateFollow = () => {
      followLogRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 48
      prevScrollHeightRef.current = viewport.scrollHeight
    }
    viewport.addEventListener('scroll', updateFollow, { passive: true })
    updateFollow()
    return () => viewport.removeEventListener('scroll', updateFollow)
  }, [])

  useEffect(() => {
    if (!open || !onCloseLog) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      onCloseLog()
    }
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (paneRef.current?.contains(target)) return
      if (triggerRef?.current?.contains(target)) return
      if (target instanceof Element && target.closest('.adv, .tools, .now, [data-testid="host-control-edge"], [data-testid="host-control-drawer"]')) return
      onCloseLog()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, onCloseLog, triggerRef])

  return (
    <>
      <div
        className={'fy-log-backdrop' + (open ? ' is-open' : '')}
        aria-hidden="true"
        data-testid="log-backdrop"
        onClick={open ? onCloseLog : undefined}
      />
      <aside
        ref={paneRef}
        className={'fy-log glass log' + (open ? ' is-open' : '')}
        aria-label="本局记录"
        aria-hidden={!open}
        inert={!open}
        data-testid="log-pane"
        style={inDialog ? { position: 'static', inset: 'auto', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%', maxHeight: '100%', transform: 'none', opacity: 1, pointerEvents: 'auto' } : undefined}
      >
        <div className="log-hd">
          <span>本局记录</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span className="sr-only" data-testid="log-session-clock"><SessionClockText session={sessionClock} fallbackLabel={sessionLabel} /></span>
            {sessionClock && <span className="phase-clock" title="仅当前环节计时"><PhaseClockText session={sessionClock} compact /></span>}
            {onCloseLog && (
              <button type="button" className="log-close press" aria-label="关闭本局记录" onClick={onCloseLog}>
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
        {messages.length > 0 && (
          <div
            className="log-filter-bar"
            data-testid="log-filter-bar"
            style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 14px', borderBottom: '1px solid var(--hair)' }}
          >
            <input
              type="search"
              data-testid="log-search-input"
              aria-label="搜索对话关键词"
              placeholder="搜索对话关键词…"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              style={{
                width: '100%',
                minHeight: 30,
                padding: '4px 10px',
                borderRadius: 8,
                border: '1px solid var(--hair)',
                background: 'var(--soft)',
                color: 'var(--ink)',
                fontSize: 12,
              }}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="按发言人筛选">
              {speakerOptions.map(opt => {
                const active = speakerFilter === opt.key
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`log-speaker-chip-${opt.key}`}
                    aria-pressed={active}
                    onClick={() => setSpeakerFilter(opt.key)}
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      border: '1px solid ' + (active ? 'var(--acc)' : 'var(--hair)'),
                      background: active ? 'var(--acc)' : 'transparent',
                      color: active ? 'var(--bg)' : 'var(--ink2)',
                      fontSize: 11,
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <ScrollArea className={inDialog ? 'fy-log-scroll flex-1 min-h-0' : 'fy-log-scroll'} viewportRef={logScrollRef} viewportTestId="history-scroll">
          <div>
            {hasEarlierMessages && (
              <button
                type="button"
                className="fy-text-link fy-history-more"
                disabled={isLoadingEarlierMessages}
                onClick={handleLoadEarlierClick}
              >
                {isLoadingEarlierMessages ? '正在读取更早记录…' : '读取更早记录'}
              </button>
            )}
            {messages.length === 0 ? (
              <div className="fy-log-empty" role="status" data-testid="log-empty">
                <p>本局还没有对话记录</p>
              </div>
            ) : filteredMessages.length === 0 ? (
              <div className="fy-log-empty" role="status" data-testid="log-filter-empty">
                <p>没有匹配的对话记录</p>
              </div>
            ) : (
              filteredMessages.map(m => (
                <HostChatLogItem
                  key={m.id}
                  message={m}
                  sessionLabel={sessionLabel}
                  sessionClock={sessionClock}
                  lineIndex={logLineIndex.get(m.id)}
                  isHostSpeaking={isHostSpeaking}
                  onReplay={onReplay}
                />
              ))
            )}
          </div>
        </ScrollArea>
      </aside>
    </>
  )
})

const HostCountdownDock = memo(function HostCountdownDock({
  countdownSnapshot,
  countdownStatusText,
  phaseTitle,
  countdownSubdued,
  sessionPaused,
  onlineTablets,
  run,
}: {
  countdownSnapshot: PcCountdownState | null
  countdownStatusText: string
  phaseTitle: string
  countdownSubdued: boolean
  sessionPaused: boolean
  onlineTablets: number
  run: (action: PcActionRequest) => Promise<boolean>
}) {
  const transitionKey = countdownSnapshot
    ? countdownSnapshot.status === 'Running'
      ? `${countdownSnapshot.version}:${countdownSnapshot.status}:${countdownSnapshot.totalSeconds}:${countdownSnapshot.targetUtc ?? ''}`
      : `${countdownSnapshot.version}:${countdownSnapshot.status}:${countdownSnapshot.totalSeconds}:${countdownSnapshot.remainingSeconds}`
    : null
  const isRunningWithTarget = Boolean(
    countdownSnapshot && countdownSnapshot.status === 'Running' && countdownSnapshot.targetUtc,
  )
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!isRunningWithTarget || !transitionKey) return
    setNowMs(Date.now())
    const id = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [transitionKey, isRunningWithTarget])

  const structuredRemaining = useMemo(() => {
    if (!countdownSnapshot) return null
    if (countdownSnapshot.status === 'Expired') return 0
    if (countdownSnapshot.status === 'Paused') return Math.max(0, countdownSnapshot.remainingSeconds)
    if (countdownSnapshot.status === 'Running' && countdownSnapshot.targetUtc) {
      const targetMs = Date.parse(countdownSnapshot.targetUtc)
      if (Number.isFinite(targetMs)) {
        return Math.max(0, Math.ceil((targetMs - nowMs) / 1000))
      }
    }
    return Math.max(0, countdownSnapshot.remainingSeconds)
  }, [countdownSnapshot, nowMs])

  const legacyRemaining = parseCountdownSeconds(countdownStatusText)
  const remaining = countdownSnapshot ? structuredRemaining : legacyRemaining
  const paused = countdownSnapshot?.status === 'Paused'
  const ended = countdownSnapshot
    ? (countdownSnapshot.status === 'Expired' || structuredRemaining === 0)
    : ((legacyRemaining === null && /倒计时结束/.test(countdownStatusText)) || legacyRemaining === 0)
  const active = countdownSnapshot !== null || legacyRemaining !== null || ended
  const warn = ended || (remaining !== null && remaining <= 300)

  const [announcement, setAnnouncement] = useState('')
  const announceRef = useRef<{
    active: boolean
    paused: boolean
    ended: boolean
    remaining: number | null
    announced5m: boolean
    announced1m: boolean
  }>({
    active,
    paused,
    ended,
    remaining,
    announced5m: remaining !== null && remaining <= 300,
    announced1m: remaining !== null && remaining <= 60,
  })
  useEffect(() => {
    const prev = announceRef.current
    let nextMessage: string | null = null
    let announced5m = prev.announced5m
    let announced1m = prev.announced1m

    if (!active) {
      if (prev.active) nextMessage = '倒计时已取消'
      announced5m = false
      announced1m = false
    } else {
      if (remaining !== null && remaining > 300) announced5m = false
      if (remaining !== null && remaining > 60) announced1m = false

      if (ended && !prev.ended) {
        nextMessage = '阅读时间到'
        announced5m = true
        announced1m = true
      } else if ((!prev.active || prev.ended) && !ended) {
        if (paused) {
          nextMessage = '倒计时已暂停'
        } else if (remaining !== null && remaining > 0) {
          const mins = Math.floor(remaining / 60)
          const secs = remaining % 60
          const durationText = secs === 0 && mins > 0 ? `${mins} 分钟` : formatPhaseClock(remaining)
          nextMessage = `倒计时已开始，剩余 ${durationText}`
        } else {
          nextMessage = '倒计时已开始'
        }
        announced5m = remaining !== null && remaining <= 300
        announced1m = remaining !== null && remaining <= 60
      } else if (paused && !prev.paused && !ended) {
        nextMessage = '倒计时已暂停'
      } else if (!paused && prev.paused && !ended) {
        nextMessage = '倒计时已继续'
      } else if (!paused && !ended && remaining !== null) {
        if (remaining <= 60 && remaining > 0 && !announced1m && (prev.remaining === null || prev.remaining > 60)) {
          nextMessage = '倒计时剩余 1 分钟'
          announced1m = true
        } else if (remaining <= 300 && remaining > 60 && !announced5m && (prev.remaining === null || prev.remaining > 300)) {
          nextMessage = '倒计时剩余 5 分钟'
          announced5m = true
        }
      }
    }

    announceRef.current = { active, paused, ended, remaining, announced5m, announced1m }
    if (nextMessage !== null) setAnnouncement(nextMessage)
  }, [active, paused, ended, remaining])

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="countdown-announcer">
        {announcement}
      </span>
      {active && (
        <div
          className={'cdn cdn-docked' + (countdownSubdued ? ' is-subdued' : '') + (warn ? ' is-warn' : '') + (ended ? ' is-ended' : '') + (paused ? ' is-paused' : '')}
          data-testid="countdown-ring"
          data-subdued={countdownSubdued ? 'true' : undefined}
        >
          <div className="cdn-docked-meta">
            <span className="cdn-docked-dot" aria-hidden="true" />
            <p data-testid="countdown-title">{phaseTitle}</p>
            {paused && !ended && <span className="cdn-docked-tag" data-testid="countdown-paused-badge">已暂停</span>}
            {!paused && !ended && warn && <span className="cdn-docked-tag is-warn">不足五分钟</span>}
          </div>
          <b className={ended ? 'num up' : 'num'} data-testid={ended ? 'countdown-timeup' : 'countdown-timer'}>
            {ended ? '阅读时间到' : formatPhaseClock(remaining ?? 0)}
          </b>
          <RoundCountdownControls
            countdownPaused={paused}
            countdownEnded={ended}
            sessionPaused={sessionPaused}
            onlineTablets={onlineTablets}
            run={run}
            compact
          />
        </div>
      )}
    </>
  )
})

function ProductionHost({
  state, run, logOpen, onCloseLog, onToggleLog, logTriggerRef, narrowDrawer, stageControlOpen, setStageControlOpen,
  model, effort, modelPicker, spaceHeldRef, pendingStopRef, onOpenQr, onToggleTablets, tabletDialogAvailable,
  onNavigate, onToggleTheme, effectiveLight, pauseResumeAction, shellPaused, isShellPending, fireShellLocked,
  reducedMotion, enteredFromEmpty = false, qrOpen,
  narrationSize, onNarrationSizeChange, truthConsole, setTruthConsole,
}: {
  state: PcShellSnapshot
  run: Run
  logOpen: boolean
  onCloseLog: () => void
  onToggleLog: () => void
  logTriggerRef?: RefObject<HTMLButtonElement | null>
  narrowDrawer: boolean
  stageControlOpen: boolean
  setStageControlOpen: (open: boolean) => void
  model: string
  effort: 'default' | 'low' | 'medium' | 'high' | 'xhigh'
  modelPicker: HostModelPickerProps
  spaceHeldRef: MutableRefObject<boolean>
  pendingStopRef: MutableRefObject<boolean>
  onOpenQr?: () => void
  onToggleTablets: () => void
  tabletDialogAvailable: boolean
  onNavigate: (page: 'library' | 'host' | 'settings') => void
  onToggleTheme: () => void
  effectiveLight: boolean
  pauseResumeAction?: PcAction
  shellPaused: boolean
  isShellPending: (key: string) => boolean
  fireShellLocked: (key: string, fn: () => Promise<boolean>) => void
  reducedMotion: boolean
  pauseRevealing?: boolean
  enteredFromEmpty?: boolean
  qrOpen?: boolean
  narrationSize: NarrationSizeKey
  onNarrationSizeChange: (next: NarrationSizeKey) => void
  truthConsole: boolean
  setTruthConsole: (next: boolean) => void
}) {
  const [phaseCatalogOpen, setPhaseCatalogOpen] = useState(false)
  const hostActs = useMemo(() => buildHostTrackActs(state.session.phases), [state.session.phases])
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false)
  const [musicPopoverOpen, setMusicPopoverOpen] = useState(false)
  const [hostMenuOpen, setHostMenuOpen] = useState(false)
  const [advancePending, setAdvancePending] = useState(false)
  const [hintTopicsOpen, setHintTopicsOpen] = useState(false)
  const [checkpointsOpen, setCheckpointsOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sendBlockedTip, setSendBlockedTip] = useState('')
  const [mentionDismissed, setMentionDismissed] = useState(false)
  const [dictationUsed, setDictationUsed] = useState('')
  const [polishedText, setPolishedText] = useState('')
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  const lastAppliedDictationRef = useRef('')
  const preDictationDraftRef = useRef('')
  const draftRef = useRef(draft)
  draftRef.current = draft
  const isListeningRef = useRef(state.host.isListening)
  isListeningRef.current = state.host.isListening
  const dictationAvailableRef = useRef(state.host.dictationAvailable)
  dictationAvailableRef.current = state.host.dictationAvailable
  const isSpeakingRef = useRef(state.host.isSpeaking)
  isSpeakingRef.current = state.host.isSpeaking
  const hostRunRef = useRef(run)
  hostRunRef.current = run
  const hostCanSendRef = useRef(state.host.canSend)
  hostCanSendRef.current = state.host.canSend
  const hostModelRef = useRef(model)
  hostModelRef.current = model
  const backdropStrength = useHostBackdropStrength()

  const [sentEcho, setSentEcho] = useState<{ text: string; voiceDisplay: boolean } | null>(null)
  const [correctionMerging, setCorrectionMerging] = useState(false)
  const [leavingCorrection, setLeavingCorrection] = useState<string | null>(null)
  const [exitingEmptyReady, setExitingEmptyReady] = useState(false)
  const prepReady = state.session.hasSession && (!enteredFromEmpty || exitingEmptyReady)
  const previousCorrectionRef = useRef(state.host.pendingCorrection)
  const correctionLeaveTimerRef = useRef<number | null>(null)

  const session = state.session
  const host = state.host
  const tablet = state.tablet
  const isPaused = session.state === 'Paused'
  const currentPhase = session.phases.find(p => p.isCurrent) ?? session.phases[0]
  const prepared = !session.hasSession || session.state === 'Prepared'
  const showLaunch = prepared || (session.hasSession && session.state !== 'Prepared' && currentPhase?.number === 1 && !session.sessionClockRunning && session.label === '0:00' && !host.countdownStatus && (!host.countdown || host.countdown.status === 'Idle'))
  const countdownStatusText = (host.countdownStatus ?? '').trim()
  const countdownSnapshot: PcCountdownState | null = host.countdown && host.countdown.status !== 'Idle' ? host.countdown : null
  const legacyCountdownRemaining = parseCountdownSeconds(countdownStatusText)
  const countdownEnded = countdownSnapshot
    ? (countdownSnapshot.status === 'Expired' || countdownSnapshot.remainingSeconds <= 0)
    : ((legacyCountdownRemaining === null && /倒计时结束/.test(countdownStatusText)) || legacyCountdownRemaining === 0)
  const hasCountdown = countdownSnapshot !== null || legacyCountdownRemaining !== null || countdownEnded
  const onlineTabletCount = useMemo(
    () => (tablet?.devices ?? []).filter(d => d.online).length || (tablet?.seats ?? []).filter(s => s.online).length,
    [tablet?.devices, tablet?.seats],
  )
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [dismissedPrivateAudioKey, setDismissedPrivateAudioKey] = useState<string | null>(null)
  const privateAudioProposalKey = session.privateAudio ? `${session.sessionId ?? ''}:${session.phaseTitle}:${session.privateAudio}` : null
  useEffect(() => {
    if (!enteredFromEmpty) return
    const raf = window.requestAnimationFrame(() => setExitingEmptyReady(true))
    return () => window.cancelAnimationFrame(raf)
  }, [enteredFromEmpty])
  const correctionText = host.pendingCorrection ?? leavingCorrection
  const correctionRoute = correctionText ? parseCorrectionRoute(correctionText) : null
  const revealText = session.revealedText?.trim() ? session.revealedText : null
  const revealActive = Boolean(revealText)
  const revealLines = revealText ? revealText.split(/\r?\n+/).filter(Boolean) : []
  const revealLineCount = revealLines.length
  const revealKick = currentPhase ? `终 · 第${toCnNum(currentPhase.number)}环` : '终章'
  const revealPhaseCount = session.phases.length
  const [revealLit, setRevealLit] = useState(false)
  const [readAhead, setReadAhead] = useState(0)
  const [revealTitleFormed, setRevealTitleFormed] = useState(false)
  const [revealBeamOpen, setRevealBeamOpen] = useState(false)
  const [revealVisibleLines, setRevealVisibleLines] = useState(0)
  const shownLines = Math.max(readAhead, revealVisibleLines)
  const [revealRecapVisible, setRevealRecapVisible] = useState(false)
  const [revealNodeCount, setRevealNodeCount] = useState(0)

  const hostMessages = useMemo(() => host.messages.filter(m => isHostAuthor(m.author)), [host.messages])
  const logLineIndex = useMemo(() => {
    const rows = host.messages.filter(m => !isEventAuthor(m.author) && m.author !== '流程已调整')
    return new Map(rows.map((m, index) => [m.id, index + 1]))
  }, [host.messages])
  const latestHostMsg = hostMessages.at(-1) ?? null
  // 刚发出去的语音指令按设计稿是独立的一行 `.plr.out-msg`，不算旁白，因此从 `.now` 里排除。
  const echoMsg = sentEcho && latestHostMsg && latestHostMsg.text === sentEcho.text ? latestHostMsg : null
  const narrationMessages = echoMsg ? hostMessages.slice(0, -1) : hostMessages
  const latestNarrationMsg = narrationMessages.at(-1) ?? null
  const replayableMessage = hostMessages.filter(message => message.canReplay).at(-1)
  const prevHostMsg = narrationMessages.length > 1 ? narrationMessages[narrationMessages.length - 2] : null

  useLayoutEffect(() => {
    if (host.pendingCorrection === previousCorrectionRef.current) return
    const previous = previousCorrectionRef.current
    previousCorrectionRef.current = host.pendingCorrection
    if (correctionLeaveTimerRef.current !== null) window.clearTimeout(correctionLeaveTimerRef.current)
    correctionLeaveTimerRef.current = null
    if (!host.pendingCorrection && previous && correctionMerging) {
      setLeavingCorrection(previous)
      correctionLeaveTimerRef.current = window.setTimeout(() => {
        setLeavingCorrection(null)
        setCorrectionMerging(false)
        correctionLeaveTimerRef.current = null
      }, 600)
      return
    }
    setLeavingCorrection(null)
    setCorrectionMerging(false)
  }, [host.pendingCorrection, correctionMerging])
  useEffect(() => () => {
    if (correctionLeaveTimerRef.current !== null) window.clearTimeout(correctionLeaveTimerRef.current)
  }, [])
  const latestPlayerMsg = useMemo(() => {
    for (let i = host.messages.length - 1; i >= 0; i--) {
      if (isPlayerAuthor(host.messages[i].author)) return host.messages[i]
    }
    return null
  }, [host.messages])

  const subtitleText = revealActive ? '' : (latestNarrationMsg?.text ?? '')

  useEffect(() => {
    setTruthConsole(false)
    setReadAhead(0)
    setRevealLit(false)
    setRevealTitleFormed(false)
    setRevealBeamOpen(false)
    setRevealVisibleLines(0)
    setRevealRecapVisible(false)
    setRevealNodeCount(revealPhaseCount)
    if (!revealText) return
    setRevealLit(true)
    if (reducedMotion) {
      setRevealTitleFormed(true)
      setRevealBeamOpen(true)
      setRevealVisibleLines(revealLineCount)
      setRevealRecapVisible(true)
      setRevealNodeCount(revealPhaseCount)
      return
    }
    const timers: number[] = []
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms))
    at(800, () => setRevealTitleFormed(true))
    at(2500, () => setRevealBeamOpen(true))
    for (let index = 0; index < revealLineCount; index++) at(3200 + index * 1100, () => setRevealVisibleLines(index + 1))
    at(5600, () => { setRevealRecapVisible(true); setRevealNodeCount(0) })
    for (let index = 0; index < revealPhaseCount; index++) at(11800 + index * 160, () => setRevealNodeCount(index + 1))
    return () => timers.forEach(window.clearTimeout)
  }, [revealText, revealLineCount, revealPhaseCount, reducedMotion, setTruthConsole])


  const startAction = session.actions.find(a => a.command === 'session.start')
  const advanceAction = session.actions.find(a => a.command === 'session.advance')
  const revertAction = session.actions.find(a => a.command === 'session.revert')
  const revealAction = session.actions.find(a => a.command === 'session.reveal')
  const completeAction = session.actions.find(a => a.command === 'session.complete')
  const restartAction = session.actions.find(a => a.command === 'session.restart')
  const privateAudioAction = session.actions.find(a => a.command === 'session.dispatch-private-audio')
  const phaseAudioAction = session.actions.find(a => a.command === 'host.toggle-phase-audio')

  const confirmCorrection = host.actions.find(a => a.command === 'host.confirm-correction')
  const dismissCorrection = host.actions.find(a => a.command === 'host.dismiss-correction')
  const hintAction = host.actions.find(a => a.command === 'host.request-hint')
  const quickHostActions = useMemo(
    () => host.actions.filter(
      a => a.command !== 'host.request-hint' && !a.command.includes('correction')
        && !['host.toggle-bgm', 'host.toggle-bgm-play', 'host.select-bgm', 'host.set-bgm-volume', 'host.replay-script', 'host.skip-script', 'host.resume-script', 'host.skip-one-script', 'host.pause-script', 'host.compact'].includes(a.command)
        && isEmptyCommand(a.command)
    ),
    [host.actions],
  )
  const compactAction = host.actions.find(a => a.command === 'host.compact')
  const openingAction = host.actions.find(a => a.command === 'host.opening')

  const joinedRoles = useMemo(() => tablet?.joinedRoles ?? [], [tablet?.joinedRoles])
  const totalSeats = tablet?.seats?.length || session.roleIds?.length || (tablet ? parseTotalSeats(tablet.summary, joinedRoles.length) : 0)
  const seatNames = useMemo(
    () => Array.from({ length: totalSeats }, (_, index) => tablet?.seats?.[index]?.name ?? session.roleIds?.[index] ??
      (tablet?.roles?.length === totalSeats ? tablet.roles[index]?.label : null) ?? `${toCnNum(index + 1)}号位`),
    [totalSeats, tablet?.roles, tablet?.seats, session.roleIds],
  )
  const arrivalSeats = tablet?.seats?.length ? tablet.seats : seatNames.map((name,i) => ({
    roleId: String(i), name, joined: joinedRoles.includes(name), image: null, device: null, online:false, admin:false, holding:false,
  }))
  const requiresAdmin = arrivalSeats.some(s => s.joined) && !arrivalSeats.some(s => s.joined && s.admin && s.online)
  const statusText = host.status.trim()
  const toastSourceText = statusText && statusText !== '就绪' ? statusText : ''
  const [hostToast, setHostToast] = useState<{ text: string; warn: boolean } | null>(() =>
    toastSourceText ? { text: toastSourceText, warn: isHostStatusWarning(toastSourceText) } : null
  )
  const [hostToastFading, setHostToastFading] = useState(false)
  const { isPending, runLocked, fireLocked } = usePendingActions()

  const handleVoiceToggle = useCallback(async (manual = false) => {
    await runLocked('voice.toggle', async () => {
      if (manual) {
        spaceHeldRef.current = false
        pendingStopRef.current = false
      }
      if (isSpeakingRef.current && !isListeningRef.current) {
        const stopped = await hostRunRef.current({ command: 'voice.stop-reading', payload: {} })
        if (!stopped || (!manual && pendingStopRef.current)) {
          spaceHeldRef.current = false
          pendingStopRef.current = false
          return
        }
      }
      await hostRunRef.current({ command: 'voice.toggle', payload: {} })
    })
  }, [runLocked, spaceHeldRef, pendingStopRef])

  useEffect(() => {
    if (host.isListening) setPolishedText('')
  }, [host.isListening])

  useEffect(() => {
    if (host.isListening || host.dictationProcessing) return
    if (!host.inputText) {
      lastAppliedDictationRef.current = ''
      setDictationUsed('')
      return
    }
    if (host.inputText === dictationUsed || host.inputText === lastAppliedDictationRef.current) return
    lastAppliedDictationRef.current = host.inputText
    preDictationDraftRef.current = draftRef.current
    setDraft(old => (old.trim() ? `${old.trimEnd()} ${host.inputText}` : host.inputText))
    setPolishedText(host.inputText)
    window.requestAnimationFrame(() => composerInputRef.current?.focus())
  }, [host.isListening, host.dictationProcessing, host.inputText, dictationUsed])

  const cancelDictation = useCallback(async () => {
    await runLocked('voice.cancel', async () => {
      const wasPolished = !host.isListening && !host.dictationProcessing && Boolean(polishedText)
      const prevDraft = preDictationDraftRef.current
      const hadBackendDictation = host.isListening || host.dictationProcessing || Boolean(host.inputText)
      setPolishedText('')
      setDictationUsed(host.inputText)
      lastAppliedDictationRef.current = host.inputText
      if (wasPolished) setDraft(prevDraft)
      preDictationDraftRef.current = ''
      if (hadBackendDictation) {
        await hostRunRef.current({ command: 'voice.cancel', payload: {} })
      }
      window.requestAnimationFrame(() => composerInputRef.current?.focus())
    })
  }, [host.isListening, host.dictationProcessing, host.inputText, polishedText, runLocked])

  const polished = !host.isListening && !host.dictationProcessing && Boolean(polishedText)
  const dictActive = host.isListening || Boolean(host.dictationProcessing)
  const isDictating = dictActive || polished

  useEffect(() => {
    if (!isDictating) return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      void cancelDictation()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isDictating, cancelDictation])

  useEffect(() => {
    if (prepared || showLaunch) return
    const stopOrQueueStop = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false
        if (isListeningRef.current) {
          pendingStopRef.current = false
          void hostRunRef.current({ command: 'voice.toggle', payload: {} })
        } else {
          pendingStopRef.current = true
        }
        return true
      }
      return false
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const targetEl = e.target instanceof Element ? e.target : null
      if (e.key === 'Escape' && targetEl === composerInputRef.current) {
        setMentionDismissed(true)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && targetEl === composerInputRef.current && draftRef.current.trim()) {
        if (!hostModelRef.current || hostModelRef.current === 'none') {
          setSendBlockedTip('请先在设置中配置并选择可用模型后再发送。')
          return
        }
        if (!hostCanSendRef.current) {
          setSendBlockedTip('主持人正在忙碌或当前不可发送，请稍候。')
          return
        }
      }
      if (e.defaultPrevented || targetEl?.closest('[role="menu"], [role="dialog"], [role="listbox"]')) return
      const tag = targetEl?.tagName
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable
      if (inField) return
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        composerInputRef.current?.focus()
        return
      }
      if (e.code === 'Space' && !e.repeat && dictationAvailableRef.current) {
        if (targetEl?.closest('button, [role="button"]')) return
        e.preventDefault()
        if (!isListeningRef.current && !spaceHeldRef.current) {
          spaceHeldRef.current = true
          pendingStopRef.current = false
          void handleVoiceToggle(false)
        }
      }
    }
    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') stopOrQueueStop()
    }
    const onBlur = () => {
      if (stopOrQueueStop()) return
      if (isListeningRef.current) {
        pendingStopRef.current = false
        void hostRunRef.current({ command: 'voice.toggle', payload: {} })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [prepared, showLaunch, handleVoiceToggle, spaceHeldRef, pendingStopRef])

  useEffect(() => {
    if (showLaunch) return
    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false
      if (target.isContentEditable) return true
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditable(event.target) || isEditable(document.activeElement)) return
      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"]'))
      if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        if (hasOpenDialog && !shortcutsOpen) return
        event.preventDefault()
        setShortcutsOpen(prev => !prev)
        return
      }
      if (hasOpenDialog) return
      const key = event.key.toLowerCase()
      if (key === 'm') {
        event.preventDefault()
        void run({ command: 'host.toggle-bgm', payload: {} })
      } else if (key === 'p') {
        event.preventDefault()
        void run({ command: 'host.toggle-bgm-play', payload: {} })
      } else if (key === 'l') {
        event.preventDefault()
        if (logOpen) onCloseLog()
        else onToggleLog()
      } else if (key === 's' && (host.isSpeaking || host.speechPaused)) {
        event.preventDefault()
        void run({ command: 'voice.stop-reading', payload: {} })
      } else if (key === 't' && !hasCountdown) {
        event.preventDefault()
        void run({ command: 'host.countdown-start', payload: { minutes: 5 } })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showLaunch, shortcutsOpen, run, logOpen, onCloseLog, onToggleLog, host.isSpeaking, host.speechPaused, hasCountdown])

  const [adminSeatKey, setAdminSeatKey] = useState<string | null>(null)
  const [adminAnchorRect, setAdminAnchorRect] = useState<DOMRect | null>(null)
  const [adminActionError, setAdminActionError] = useState('')
  const adminTriggerRef = useRef<HTMLButtonElement | null>(null)
  const adminPopoverRef = useRef<HTMLDivElement | null>(null)
  const closeAdminPopover = useCallback((restoreFocus = false) => {
    setAdminSeatKey(null)
    setAdminAnchorRect(null)
    setAdminActionError('')
    if (restoreFocus) {
      const trigger = adminTriggerRef.current
      if (trigger?.isConnected && !trigger.disabled) {
        trigger.focus()
      }
    }
  }, [])
  const serverSpeechSpeed = typeof state.setup.speechSpeed === 'number' && Number.isFinite(state.setup.speechSpeed)
    ? Math.round(Math.min(1.5, Math.max(0.8, state.setup.speechSpeed)) * 100) / 100
    : 1
  const [speechSpeedDraft, setSpeechSpeedDraft] = useState(serverSpeechSpeed)
  const speechSpeedDraftRef = useRef(speechSpeedDraft)
  speechSpeedDraftRef.current = speechSpeedDraft
  const serverSpeechSpeedRef = useRef(serverSpeechSpeed)
  serverSpeechSpeedRef.current = serverSpeechSpeed
  const speechSpeedInFlightRef = useRef(false)
  const pendingSpeechSpeedRef = useRef<number | null>(null)
  const speechSpeedMountedRef = useRef(true)
  const speechSpeedRunRef = useRef(run)
  speechSpeedRunRef.current = run
  const dispatchSpeechSpeed = useCallback((speed: number) => {
    speechSpeedInFlightRef.current = true
    void speechSpeedRunRef.current({ command: 'host.set-speech-speed', payload: { speed } }).then(ok => {
      speechSpeedInFlightRef.current = false
      if (pendingSpeechSpeedRef.current !== null) {
        const next = pendingSpeechSpeedRef.current
        pendingSpeechSpeedRef.current = null
        dispatchSpeechSpeed(next)
        return
      }
      if (!ok && speechSpeedMountedRef.current) {
        speechSpeedDraftRef.current = serverSpeechSpeedRef.current
        setSpeechSpeedDraft(serverSpeechSpeedRef.current)
      }
    }).catch(() => {
      speechSpeedInFlightRef.current = false
      if (pendingSpeechSpeedRef.current !== null) {
        const next = pendingSpeechSpeedRef.current
        pendingSpeechSpeedRef.current = null
        dispatchSpeechSpeed(next)
        return
      }
      if (speechSpeedMountedRef.current) {
        speechSpeedDraftRef.current = serverSpeechSpeedRef.current
        setSpeechSpeedDraft(serverSpeechSpeedRef.current)
      }
    })
  }, [])
  useEffect(() => {
    if (speechSpeedInFlightRef.current || pendingSpeechSpeedRef.current !== null) return
    speechSpeedDraftRef.current = serverSpeechSpeed
    setSpeechSpeedDraft(serverSpeechSpeed)
  }, [serverSpeechSpeed])
  useEffect(() => {
    speechSpeedMountedRef.current = true
    return () => {
      speechSpeedMountedRef.current = false
      if (pendingSpeechSpeedRef.current !== null) {
        const finalSpeed = pendingSpeechSpeedRef.current
        pendingSpeechSpeedRef.current = null
        void speechSpeedRunRef.current({ command: 'host.set-speech-speed', payload: { speed: finalSpeed } })
      }
    }
  }, [])
  const handleCycleSpeechSpeed = useCallback(() => {
    const next = nextSpeechSpeed(speechSpeedDraftRef.current)
    speechSpeedDraftRef.current = next
    setSpeechSpeedDraft(next)
    playUiSound('tap')
    if (!speechSpeedInFlightRef.current) {
      dispatchSpeechSpeed(next)
    } else {
      pendingSpeechSpeedRef.current = next
    }
  }, [dispatchSpeechSpeed])
  const findOnlineSeatDevice = (seat: PcSeat | undefined) => {
    if (!seat || (!seat.online && !seat.admin)) return null
    const devices = tablet?.devices ?? []
    const matches = devices.filter(d => {
      const idMatch = seat.deviceId
        ? d.id === seat.deviceId
        : d.roleName === seat.name && d.label === seat.device
      if (!idMatch) return false
      return seat.online ? d.online : (d.admin || !d.online)
    })
    if (matches.length !== 1) return null
    return { device: matches[0], row: devices.indexOf(matches[0]) }
  }
  const liveSeatPortraits = seatImages(arrivalSeats)
  const liveSeatReceipts = session.privateClueReceipts ?? []
  const liveSeatEntries = (() => {
    const hasSeats = (tablet?.seats?.length ?? 0) > 0
    if (hasSeats && joinedRoles.length > 0) {
      const occupied = arrivalSeats.map((seat, index) => ({ seat, portrait: liveSeatPortraits[index] })).filter(row => row.seat.joined)
      const aligned = occupied.length === joinedRoles.length && occupied.every(({ seat }, index) => seat.name === joinedRoles[index])
      if (!aligned) {
        return joinedRoles.map((name, k) => ({
          key: `${name}-${k}`,
          name,
          seat: undefined,
          portrait: undefined,
          sentCount: 0,
        }))
      }
      return occupied.map(({ seat, portrait }, k) => ({
        key: seat.roleId || `${seat.name}-${k}`,
        name: seat.name,
        seat,
        portrait,
        sentCount: liveSeatReceipts.filter(r => r.roleId === (seat.roleId || seat.name)).length,
      }))
    }
    return arrivalSeats.map((seat, k) => ({
      key: seat.roleId || String(k),
      name: seat.name,
      seat,
      portrait: liveSeatPortraits[k],
      sentCount: liveSeatReceipts.filter(r => r.roleId === (seat.roleId || seat.name)).length,
    }))
  })()
  const activeAdminEntry = adminSeatKey ? liveSeatEntries.find(entry => entry.key === adminSeatKey) : undefined
  const activeAdminMatch = activeAdminEntry ? findOnlineSeatDevice(activeAdminEntry.seat) : null
  const isAdminPopoverActive = adminSeatKey !== null && !showLaunch && Boolean(activeAdminEntry && activeAdminEntry.seat && activeAdminMatch)

  useEffect(() => {
    if (adminSeatKey !== null && (showLaunch || !activeAdminEntry || !activeAdminEntry.seat || !activeAdminMatch)) {
      closeAdminPopover()
    }
  }, [adminSeatKey, showLaunch, activeAdminEntry, activeAdminMatch, closeAdminPopover])

  useEffect(() => {
    if (!isAdminPopoverActive) return
    const popover = adminPopoverRef.current
    if (!popover) return
    const primaryControl = popover.querySelector<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    )
    ;(primaryControl ?? popover).focus()
  }, [isAdminPopoverActive, adminSeatKey])

  useEffect(() => {
    if (!isAdminPopoverActive) return
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (adminPopoverRef.current?.contains(target) || adminTriggerRef.current?.contains(target)) return
      closeAdminPopover(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        closeAdminPopover(true)
        return
      }
      if (event.key === 'Tab') {
        const popover = adminPopoverRef.current
        if (!popover) return
        const focusables = Array.from(popover.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ))
        if (focusables.length === 0) {
          event.preventDefault()
          popover.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (event.shiftKey) {
          if (active === first || !popover.contains(active)) {
            event.preventDefault()
            last.focus()
          }
        } else if (active === last || !popover.contains(active)) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    const onResize = () => {
      closeAdminPopover(false)
    }
    const onScroll = (event: Event) => {
      const target = event.target
      if (
        target === window
        || target === document
        || (target instanceof Node && (!adminTriggerRef.current || target.contains(adminTriggerRef.current)))
      ) {
        closeAdminPopover(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [isAdminPopoverActive, closeAdminPopover])

  useEffect(() => {
    if (narrowDrawer && !stageControlOpen) closeAdminPopover()
  }, [narrowDrawer, stageControlOpen, closeAdminPopover])

  useEffect(() => {
    if (!toastSourceText) {
      setHostToast(null)
      setHostToastFading(false)
      return
    }
    const warn = isHostStatusWarning(toastSourceText)
    setHostToast({ text: toastSourceText, warn })
    setHostToastFading(false)
    if (warn) return
    const fadeTimer = window.setTimeout(() => setHostToastFading(true), 2700)
    const clearTimer = window.setTimeout(() => {
      setHostToast(null)
      setHostToastFading(false)
    }, 3000)
    return () => {
      window.clearTimeout(fadeTimer)
      window.clearTimeout(clearTimer)
    }
  }, [toastSourceText, session.sessionId])

  const hostStatusText = statusText
  const showHostStatus = Boolean(toastSourceText)
  const hostStatusWarn = isHostStatusWarning(hostStatusText)
  const chatWidthClass = state.setup.chatWidth === 'Full'
    ? ' is-width-full'
    : state.setup.chatWidth === 'Wide'
      ? ' is-width-wide'
      : ''

  const handleLoadEarlierMessages = useCallback(() => {
    void run({ command: 'host.load-earlier-messages', payload: {} })
  }, [run])
  const handleReplayMessage = useCallback((messageId: string) => {
    fireLocked('host.replay', () => run({ command: 'host.replay', payload: { text: messageId } }))
  }, [fireLocked, run])
  const handleStopReading = useCallback(() => {
    fireLocked('voice.stop-reading', () => run({ command: 'voice.stop-reading', payload: {} }))
  }, [fireLocked, run])
  const handleCloseDrawer = useCallback(() => {
    setStageControlOpen(false)
  }, [setStageControlOpen])

  const [emergencyDmUnlocked, setEmergencyDmUnlocked] = useState(false)
  const [side, setSide] = useState<'指引'|'私发线索'|'推理进度'|'已公开的线索'|'私密音频'|'私密提交'|'专属卡授权'|'应急主持'|null>(null)
  const lockEmergencyDm = useCallback(() => {
    setEmergencyDmUnlocked(false)
    setSide(current => (current === '私发线索' || current === '推理进度' || current === '应急主持' ? null : current))
  }, [])
  useEffect(() => {
    lockEmergencyDm()
  }, [session.sessionId, lockEmergencyDm])
  useEffect(() => {
    if (session.state === 'Prepared') lockEmergencyDm()
  }, [session.state, lockEmergencyDm])

  useEffect(() => {
    if (side && side !== '私发线索') setAdminSeatKey(null)
  }, [side])
  const [material, setMaterial] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set())
  const failed = (url:string) => setUnavailable(prior => new Set([...prior, url]))
  useEffect(() => {
    setSide(null)
    setMaterial(null)
    if (narrowDrawer) setStageControlOpen(false)
  }, [session.sessionId, currentPhase?.number, narrowDrawer, setStageControlOpen])
  const edgeRef = useRef<HTMLButtonElement>(null)
  const drawerOpener = useRef<HTMLButtonElement | null>(null)
  const returnOnClose = useRef(false)
  const closeDrawer = useCallback(() => {
    returnOnClose.current = true
    setSide(null)
    handleCloseDrawer()
  }, [handleCloseDrawer])
  useLayoutEffect(() => {
    if (stageControlOpen || !returnOnClose.current) return
    returnOnClose.current = false
    const button = drawerOpener.current
    drawerOpener.current = null
    if (narrowDrawer) (button?.isConnected ? button : edgeRef.current)?.focus()
  }, [stageControlOpen, narrowDrawer])
  useEffect(() => {
    const drawer = narrowDrawer && stageControlOpen && !logOpen
    if ((!side && !drawer) || material) return
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!drawer) { setSide(null); return }
      // 内层菜单、弹窗、正在编辑的输入法优先处理各自的退出。
      const overlay = ':is([role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]):not([hidden],[inert],[aria-hidden="true"],[data-testid="host-control-drawer"])'
      if (event.isComposing || document.querySelector(overlay)) return
      event.preventDefault()
      closeDrawer()
    }
    window.addEventListener('keydown',escape)
    return () => window.removeEventListener('keydown',escape)
  }, [side, material, narrowDrawer, stageControlOpen, logOpen, closeDrawer])
  const handleConfirmCorrection = useCallback(() => {
    setLeavingCorrection(host.pendingCorrection)
    setCorrectionMerging(true)
    void run({ command: 'host.confirm-correction', payload: {} }).then(accepted => {
      if (!accepted) {
        setCorrectionMerging(false)
        setLeavingCorrection(null)
      }
    })
  }, [host.pendingCorrection, run])

  const renderCorrectionBanner = (isStage: boolean) => {
    if (!correctionText) return null
    return (
      <div className={(isStage ? 'cap prop' : 'fy-propose fy-glass') + (correctionMerging ? ' is-merging' : '')} role="region" aria-label="流程调整确认">
        <p>
          <small>主持人想调整流程</small>
          {correctionRoute ? (
            <span className="p3-correction-route">
              <span className="p3-route-from">{correctionRoute[0]}</span>
              <i className="p3-route-line" aria-hidden="true" />
              <span className="p3-route-to">{correctionRoute[1]}</span>
            </span>
          ) : correctionText}
        </p>
        {host.pendingCorrection && dismissCorrection && isEmptyCommand(dismissCorrection.command) && (
          <button
            type="button"
            className={isStage ? 'tx' : 'ghost press'}
            disabled={!dismissCorrection.enabled || correctionMerging}
            onClick={() => void run({ command: 'host.dismiss-correction', payload: {} })}
          >
            不用
          </button>
        )}
        {host.pendingCorrection && confirmCorrection && isEmptyCommand(confirmCorrection.command) && (
          <button
            type="button"
            className={isStage ? 'tx on' : 'cta press'}
            disabled={!confirmCorrection.enabled || correctionMerging}
            onClick={handleConfirmCorrection}
          >
            同意
          </button>
        )}
      </div>
    )
  }

  const effectiveHintTopics = useMemo<readonly PcHintTopicState[]>(() => {
    if (host.hintTopicStates && host.hintTopicStates.length > 0) return host.hintTopicStates
    if (host.hintTopics && host.hintTopics.length > 0) {
      return host.hintTopics.map(topicLabel => ({
        topicLabel,
        hintLevelGiven: 0,
        maxHintLevel: 3,
        isExhausted: false,
        isSolved: false,
      }))
    }
    return []
  }, [host.hintTopicStates, host.hintTopics])
  const shouldOpenHintDialog = emergencyDmUnlocked && (
    effectiveHintTopics.length >= 2 ||
    (effectiveHintTopics.length === 1 &&
      (effectiveHintTopics[0].hintLevelGiven > 0 || effectiveHintTopics[0].isExhausted || effectiveHintTopics[0].isSolved))
  )
  const triggerHint = () => {
    setHostMenuOpen(false)
    if (shouldOpenHintDialog) {
      setHintTopicsOpen(true)
    } else {
      fireLocked('host.request-hint', () => run({ command: 'host.request-hint', payload: {} }))
    }
  }
  useEffect(() => {
    if (hintTopicsOpen && !shouldOpenHintDialog) setHintTopicsOpen(false)
  }, [hintTopicsOpen, shouldOpenHintDialog])
  const visibleCheckpoints = emergencyDmUnlocked ? (host.checkpointItems ?? []) : []
  useEffect(() => {
    if (checkpointsOpen && visibleCheckpoints.length === 0) setCheckpointsOpen(false)
  }, [checkpointsOpen, visibleCheckpoints.length])

  const canSendComposer = host.canSend && Boolean(draft.trim()) && Boolean(model) && model !== 'none' && !submitting
  useEffect(() => {
    if (canSendComposer || !draft.trim()) setSendBlockedTip('')
  }, [canSendComposer, draft])

  const submitComposer = useCallback(async () => {
    if (!draft.trim()) return
    if (!canSendComposer) {
      if (!model || model === 'none') {
        setSendBlockedTip('请先在设置中配置并选择可用模型后再发送。')
      } else if (submitting) {
        setSendBlockedTip('正在发送，请稍候。')
      } else {
        setSendBlockedTip('主持人正在忙碌或当前不可发送，请稍候。')
      }
      return
    }
    setSendBlockedTip('')
    const sent = draft
    const voiceDisplay = Boolean(dictationUsed) && sent.includes(dictationUsed)
    setSubmitting(true)
    try {
      if (await run({ command: 'host.send', payload: { text: sent, modelId: model, effort } })) {
        setDraft(old => (old === sent ? '' : old))
        setPolishedText('')
        setDictationUsed(host.inputText)
        lastAppliedDictationRef.current = host.inputText
        preDictationDraftRef.current = ''
        setSentEcho({ text: sent, voiceDisplay })
      }
    } finally {
      setSubmitting(false)
    }
  }, [draft, canSendComposer, model, submitting, dictationUsed, run, effort, host.inputText])

  if (showLaunch && !session.hasSession) {
    return (
      <section className="sc on v2-host-empty" data-live-scene="empty" data-testid="chat-scroll" aria-label="尚未选择剧本">
        <div className="bd" aria-hidden="true" />
        <div className="v2-empty-stage">
          <h1 data-testid="empty-title">还没选剧本</h1>
          <p className="v2-empty-hint">先去剧本库挑选一部剧本，再回到这里主持开局。</p>
          <button
            type="button"
            className="cta"
            data-testid="empty-cta"
            disabled={isPending('nav.library')}
            aria-busy={isPending('nav.library') || undefined}
            onClick={() => fireLocked('nav.library', () => run({ command: 'nav.library', payload: {} }))}
          >
            去剧本库
          </button>
        </div>
      </section>
    )
  }

  if (showLaunch && session.hasSession) {
    const url = tablet?.selectedAddress || tablet?.localUrl
    const code = tablet?.running ? formatRoomCode(url) : null
    const joined = arrivalSeats.filter(s=>s.joined).length
    const cue = requiresAdmin ? '先点一个座位，选一位管理员'
      : joined > 0 && joined === arrivalSeats.length ? '人齐了'
      : joined ? toCnNum(joined)+'人已入座，空位可开局后再入座'
      : tablet?.running ? '同一个 Wi-Fi，平板扫码加入' : '等待平板接入，空位可开局后再入座'
    return (
      <section className="sc on" data-live-scene="prep" data-testid="chat-scroll" aria-label="准备开局">
        <div className="bd" aria-hidden="true" />
        <div className="prep v2-prep" role="group" aria-label="入座席位与开局" data-testid="prep-state" data-many={arrivalSeats.length>(narrowDrawer?7:10)||undefined}>
          <div className="ring" aria-hidden="true" data-testid="prep-backdrop" style={{ backgroundImage: `url(${prepChessboardUrl})` }} />
          <div className="tt0"><h1 className="h" data-testid="prep-title">{session.title || '准备开始这一局'}</h1>
            <p data-testid="prep-meta">{totalSeats ? toCnNum(totalSeats)+'人' : '待入座'}{'\u3000'}{toCnNum(session.phases.length)}环</p>
          </div>
          <SeatArc key={session.sessionId} seats={arrivalSeats} active={prepReady && prepared} reducedMotion={reducedMotion}
            stage compact={narrowDrawer}
            onAdmin={(seat, desired) => {
              const devices = tablet?.devices ?? []
              const matches = devices.filter(d => (desired ? d.online : (d.online || d.admin)) && (seat.deviceId
                ? d.id === seat.deviceId
                : d.roleName === seat.name && d.label === seat.device))
              if (matches.length !== 1) return false
              return run({ command: 'tablet.edit', payload: {
                operation:'device-admin', row:devices.indexOf(matches[0]), column:0, desired,
              } })
            }} />
          <div className="ctr" style={{top:590}}>
            {tablet?.running && (tablet.qrCodeDataUrl || url) && (
              <button
                type="button"
                className="qr"
                data-testid="prep-qr"
                disabled={!onOpenQr}
                onClick={onOpenQr}
                aria-label="平板扫码，点开放大"
              >
                {tablet.qrCodeDataUrl ? <img src={tablet.qrCodeDataUrl} alt="" /> : <QrCodeSvg value={url!} />}
              </button>
            )}
            {code && <b><span className="sr-only">房间码 </span>{code}</b>}
          </div>
          <div className="prep-feedback">
            {prepared && session.status && !session.status.startsWith('已装载') &&
              <Status tone={session.statusIsSuccess ? 'success' : 'warning'}>{session.status}</Status>}
            {prepared && session.conditions.map((condition,index)=><span key={index}>{condition}</span>)}
            {showHostStatus && <p data-testid="host-status" role={hostStatusWarn ? 'alert':'status'}>{hostStatusText}</p>}
          </div>
          <p className="hn" role="status" data-testid="prep-hint">{cue}</p>
          <div className="go1">
            {prepared && startAction
              ? <button type="button" className="cta" data-testid="prep-start"
                  disabled={!startAction.enabled || requiresAdmin || isPending('session.start')}
                  aria-busy={isPending('session.start') || undefined}
                  aria-label={startAction.label ? (startAction.label.includes('开始') ? startAction.label : `开始，${startAction.label}`) : '开始这一局'}
                  onClick={() => fireLocked('session.start', () => run({command:'session.start',payload:{}}))}>开始</button>
              : <span role="status">{prepared ? '等待开局操作' : '已开局'}</span>}
          </div>
        </div>
      </section>
    )
  }
  const seats = arrivalSeats
  const portraits = liveSeatPortraits
  const receipts = liveSeatReceipts
  const released = session.releasedMaterials
    const approved = new Map((session.releasedMaterialImages ?? [])
      .filter(row => row.imageUrl && !unavailable.has(row.imageUrl) && /^\/public-card-image\/[a-f0-9]{64}$/.test(row.imageUrl))
      .map(row => [row.materialId, row.imageUrl]))
    const zoom = material && released.includes(material) && approved.get(material)
    const open = (target: typeof side) => {
      setSide(target)
      setHostMenuOpen(false)
      if (narrowDrawer) setStageControlOpen(false)
    }
    const canGrant = tablet?.running && hasExclusiveCardsToGrant(tablet) && ((tablet.devices?.length ?? 0)>0 || (tablet.adminCount ?? 0)>0)
    const countdownSubdued = host.isSpeaking || host.isGenerating
    const speechButtons = (
    <div className="cap">
      <span className={host.isSpeaking && !host.speechPaused ? 'bars run' : 'bars'} role="status" aria-label={host.isSpeaking ? '正在朗读' : '未在朗读'}>
        <Spectrum seed={7} n={14}/>
      </span>
      <button type="button" className="ib" aria-label={host.speechPaused ? '继续朗读' : '暂停朗读'}
        disabled={(!host.isSpeaking && !host.speechPaused) || isPending('voice.pause-reading')}
        aria-busy={isPending('voice.pause-reading') || undefined}
        onClick={() => fireLocked('voice.pause-reading', () => run({ command:'voice.pause-reading',payload:{} }))}>
        <V2Icon name={host.speechPaused ? 'play' : 'pause'} />
      </button>
      <button type="button" className="ib" data-testid={host.isSpeaking ? 'host-speech-wave' : undefined} aria-label="停止朗读"
        disabled={(!host.isSpeaking && !host.speechPaused) || isPending('voice.stop-reading')}
        aria-busy={isPending('voice.stop-reading') || undefined}
        onClick={handleStopReading}><V2Icon name="stop" /></button>
      <button type="button" className="ib" aria-label="重播这一段" title="重播这一句"
        disabled={!replayableMessage || host.isBusy || isPending('host.replay')}
        aria-busy={isPending('host.replay') || undefined}
        onClick={() => replayableMessage && handleReplayMessage(replayableMessage.id)}>
        <V2Icon name="re"/>
      </button>
      <button type="button" className="ib speed-btn" data-testid="host-speech-speed-btn"
        aria-label={`朗读语速 ${formatSpeechSpeed(speechSpeedDraft)}，点击切换`}
        title="切换主持朗读语速"
        onClick={handleCycleSpeechSpeed}>
        {formatSpeechSpeed(speechSpeedDraft)}
      </button>
    </div>
    )
    const showTruth = revealActive && !truthConsole
    const adminPopoverStyle: CSSProperties | undefined = adminAnchorRect ? (() => {
      const popoverWidth = 224
      const popoverHeight = 128
      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280
      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800
      const preferLeft = adminAnchorRect.left - popoverWidth - 12
      const left = preferLeft >= 12
        ? preferLeft
        : Math.max(12, Math.min(viewportW - popoverWidth - 12, adminAnchorRect.right + 12))
      const top = Math.max(12, Math.min(viewportH - popoverHeight - 12, adminAnchorRect.top))
      return { left, top }
    })() : undefined
    const seatAdminPopover = activeAdminEntry && activeAdminEntry.seat && activeAdminMatch ? createPortal(
      <div
        ref={adminPopoverRef}
        className="seat-admin-popover"
        style={adminPopoverStyle}
        role="dialog"
        tabIndex={-1}
        aria-label={`${activeAdminEntry.name} 权限管理`}
        data-testid="seat-admin-popover"
      >
        <div className="seat-admin-popover-hd">
          <span className="seat-admin-popover-name">{activeAdminEntry.name}</span>
          <span className={'seat-admin-popover-badge' + (activeAdminEntry.seat.admin ? ' is-admin' : '')}>
            {activeAdminEntry.seat.admin ? (activeAdminEntry.seat.online ? '管理员' : '管理员 · 离线') : '在线'}
          </span>
        </div>
        {activeAdminMatch.device.label && (
          <p className="seat-admin-popover-device">{activeAdminMatch.device.label}</p>
        )}
        <div className="seat-admin-popover-actions">
          {activeAdminEntry.seat.admin ? (
            <HoldButton
              key={activeAdminMatch.device.id}
              className="seat-admin-revoke"
              data-testid="seat-admin-revoke"
              srSuffix={activeAdminEntry.name}
              durationMs={900}
              size="sm"
              variant="outline"
              tone="warning"
              onHoldComplete={() => {
                setAdminActionError('')
                return run({
                  command: 'tablet.edit',
                  payload: { operation: 'device-admin', row: activeAdminMatch.row, column: 0, desired: false },
                }).then(accepted => {
                  if (accepted) {
                    closeAdminPopover(true)
                  } else {
                    setAdminActionError('撤销管理员未生效，请重试。')
                  }
                  return accepted
                }, () => {
                  setAdminActionError('撤销管理员失败，请重试。')
                  return false
                })
              }}
            >
              按住撤销
            </HoldButton>
          ) : activeAdminEntry.seat.online ? (
            <button
              type="button"
              className="seat-admin-grant"
              data-testid="seat-admin-grant"
              disabled={isPending(`tablet.edit:device-admin:${activeAdminMatch.row}`)}
              aria-busy={isPending(`tablet.edit:device-admin:${activeAdminMatch.row}`) || undefined}
              onClick={() => {
                setAdminActionError('')
                fireLocked(`tablet.edit:device-admin:${activeAdminMatch.row}`, () =>
                  run({
                    command: 'tablet.edit',
                    payload: { operation: 'device-admin', row: activeAdminMatch.row, column: 0, desired: true },
                  }).then(accepted => {
                    if (accepted) closeAdminPopover(true)
                    else setAdminActionError('设为管理员未生效，请重试。')
                    return accepted
                  }))
              }}
            >
              设为管理员
            </button>
          ) : null}
        </div>
        {adminActionError && (
          <p role="alert" data-testid="seat-admin-error" className="seat-admin-popover-error">{adminActionError}</p>
        )}
      </div>,
      adminTriggerRef.current?.closest('.v2-viewport-frame') ?? document.body,
    ) : null
    const sessionError = !session.statusIsSuccess ? (session.status ?? '').trim() : ''
    const tabletError = tablet?.error?.trim() ?? ''
    const stageErrors = [sessionError, tabletError].filter(Boolean)

    if (showTruth) {
      return (
        <section className={'sc on' + chatWidthClass} data-live-scene="truth" data-testid="host-reading-column" data-size={narrationSize}>
          <div className="bd" aria-hidden="true" />
          <div className="tru" data-testid="truth-reveal" data-lit={String(revealLit)}
            data-title-formed={String(revealTitleFormed)} data-beam-open={String(revealBeamOpen)}
            role="region" aria-label="真相揭秘" tabIndex={revealLit ? 0 : -1} aria-hidden={!revealLit}>
            <HostBackdrop state={state} stage/>
            <h1 data-testid="phase-title" title={session.phaseTitle || revealKick}>终章揭晓</h1>
            <div className="ln0" role="region" aria-live="polite" tabIndex={0} aria-label={session.phaseTitle || revealKick}>
              {revealLines.map((line,index) => {
                const visible=index < shownLines
                return <p key={index} data-testid={'truth-line-'+(index+1)} data-page-number={index+1}
                  className={visible ? index===shownLines-1 ? 'on nw' : 'on' : ''}
                  aria-hidden={!visible}><span className="sr-only">第 {index + 1} 页 / 共 {revealLineCount} 页：</span>{line}</p>
              })}
            </div>
            <div className="ctl">
              {speechButtons}
            </div>
            {shownLines < revealLineCount && <button className="cta go1" type="button" data-testid="truth-continue"
              title={`显示下一段（${shownLines}/${revealLineCount}）`}
              onClick={() => {
                const next = Math.min(revealLineCount, shownLines + 1)
                setReadAhead(next)
                if (next >= revealLineCount) setRevealRecapVisible(true)
              }}>继续</button>}
            <PhaseTimeline stage phases={session.phases} stageGuidance={session.guidance} run={run}
              revealMode revealActive revealNodeCount={revealNodeCount}
              revealRecapVisible={revealRecapVisible} completeAction={shownLines >= revealLineCount ? completeAction : undefined}/>
          </div>
          {hostToast && (
            <div data-testid="host-toast" role={hostToast.warn ? 'alert' : 'status'} className={(hostToastFading ? 't3 is-fading' : 't2') + (hostToast.warn ? ' is-warn' : '')}>
              <span>{hostToast.text}</span>
            </div>
          )}
          {!hostToast && stageErrors.length > 0 && (
            <div data-testid="stage-error-toast" role="alert" className="t2 is-warn">
              <span>{stageErrors.join('；')}</span>
            </div>
          )}
          {!prepared && (
            <HostChatLogPane
              open={logOpen}
              messages={host.messages}
              sessionLabel={session.label}
              sessionClock={session}
              hasEarlierMessages={!!host.hasEarlierMessages}
              isLoadingEarlierMessages={!!host.isLoadingEarlierMessages}
              isHostSpeaking={host.isSpeaking}
              logLineIndex={logLineIndex}
              onLoadEarlier={handleLoadEarlierMessages}
              onReplay={handleReplayMessage}
              onCloseLog={onCloseLog}
              triggerRef={logTriggerRef}
            />
          )}
        </section>
      )
    }

    const backdropHash = publicHostBackdropHash(state)
    const hostArt = backdropHash ? { src: `/public-cover/${backdropHash}`, strength: backdropStrength / 100 } : null

    const activeSpeakingId = (() => {
      if (!host.isSpeaking) return null
      if (host.speakingMessageId !== undefined) return host.speakingMessageId
      for (let i = hostMessages.length - 1; i >= 0; i--) {
        if (hostMessages[i].speechState === 'Speaking') return hostMessages[i].id
      }
      return latestNarrationMsg?.id ?? null
    })()
    const activeSpeechMsg = (activeSpeakingId ? hostMessages.find(m => m.id === activeSpeakingId) : null) ?? latestNarrationMsg
    const latestNarrationIndexInAll = latestNarrationMsg ? host.messages.findIndex(m => m.id === latestNarrationMsg.id) : -1
    const latestPlayerIndexInAll = latestPlayerMsg ? host.messages.findIndex(m => m.id === latestPlayerMsg.id) : -1
    const hasPendingEchoAfterLatest = Boolean(sentEcho && !echoMsg)
    const hasStreamedHostAfterPlayer = Boolean(latestNarrationMsg && !hasPendingEchoAfterLatest && latestNarrationIndexInAll > latestPlayerIndexInAll)
    const showThinking = host.isGenerating && !hasStreamedHostAfterPlayer

    const hostSpeech = (() => {
      if (showThinking) {
        return {
          before: latestPlayerMsg?.text.trim() || prevHostMsg?.text.trim() || undefined,
          sentences: ['主持人正在思考……'],
          current: 0,
          reading: false,
        }
      }
      const rawText = activeSpeechMsg?.text.trim() ?? ''
      if (!rawText) {
        if (sessionError) {
          return { sentences: [sessionError], current: 0, reading: false }
        }
        if (openingAction?.enabled) {
          return { sentences: ['准备就绪，可以开始主持本环。'], current: 0, reading: false }
        }
        return {
          sentences: [session.phaseTitle ? `当前环节：${phaseDisplayTitle(session.phaseTitle)}` : '等待主持人发言……'],
          current: 0,
          reading: false,
        }
      }
      const spans = splitIntoStaticSentences(activeSpeechMsg!.text).filter(span => span.text.trim().length > 0)
      const sentences = spans.length > 0 ? spans.map(span => span.text.trim()) : [rawText]
      const reading = Boolean(host.isSpeaking)
      let current = Math.max(0, sentences.length - 1)
      if (reading) {
        const range = resolveSentenceRange(activeSpeechMsg!.text, host.currentSpeechSentenceStart, host.currentSpeechSentenceText)
        if (range) {
          const matchedIdx = spans.findIndex(span => span.end > range.start)
          if (matchedIdx >= 0) current = matchedIdx
        } else if (typeof host.currentSpeechSentenceIndex === 'number') {
          current = Math.max(0, Math.min(sentences.length - 1, host.currentSpeechSentenceIndex))
        }
      }
      const activeIdxInNarration = activeSpeechMsg ? narrationMessages.findIndex(m => m.id === activeSpeechMsg.id) : -1
      const beforeMsg = activeIdxInNarration > 0 ? narrationMessages[activeIdxInNarration - 1] : prevHostMsg
      return {
        before: beforeMsg?.text.trim() || undefined,
        sentences,
        current,
        reading,
      }
    })()

    const hostGroups: HostGroup[] = released.map((name, index) => ({
      id: `${name}-${index}`,
      name,
      image: approved.get(name) ?? null,
    }))

    const latestOverallMsg = host.messages.at(-1)
    const activeSpeakerName = latestOverallMsg && isPlayerAuthor(latestOverallMsg.author) ? latestOverallMsg.author : null
    const hostSeats: HostSeat[] = liveSeatEntries.map(entry => ({
      id: entry.key,
      name: entry.name,
      face: entry.portrait ?? null,
      active: Boolean(activeSpeakerName && entry.name === activeSpeakerName),
      offline: Boolean(entry.seat && (!entry.seat.joined || !entry.seat.online)),
    }))
    const handleSeatPress = (seatId: string) => {
      const entry = liveSeatEntries.find(item => item.key === seatId)
      if (!entry) return
      const matched = findOnlineSeatDevice(entry.seat)
      if (!matched) return
      if (adminSeatKey === seatId) {
        closeAdminPopover(true)
        return
      }
      setAdminActionError('')
      const btn = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
      adminTriggerRef.current = btn
      setAdminAnchorRect(btn?.getBoundingClientRect() ?? new DOMRect(64, 600, 120, 46))
      setAdminSeatKey(seatId)
    }

    const currentPhaseIdx = session.phases.findIndex(p => p.isCurrent)
    const nextPhase = currentPhaseIdx >= 0 ? session.phases[currentPhaseIdx + 1] : undefined
    const isCheckpointGateBlocked = Boolean(session.checkpointGateBlocked) && advanceAction?.command === 'session.advance' && !advanceAction.enabled
    const checkpointBlockedReason = (() => {
      if (!isCheckpointGateBlocked) return ''
      if (session.conditions.length > 0) return `还有必过条件未达标：${session.conditions.join('、')}`
      const unsolvedCount = (host.checkpointItems ?? []).filter(item => !item.solved).length
      if (unsolvedCount > 0) return `当前环节还有 ${unsolvedCount} 项必过推理节点未达标，可按住强行推进。`
      return '当前环节仍有必过推理节点未达标，可按住强行推进。'
    })()
    const hostNext = nextPhase && advanceAction ? {
      label: phaseDisplayTitle(nextPhase.title),
      disabled: advancePending || (!isCheckpointGateBlocked && !advanceAction.enabled),
      onDone: () => {
        if (advancePending || !advanceAction.enabled) return
        setAdvancePending(true)
        void run({ command: 'session.advance', payload: {} }).finally(() => setAdvancePending(false))
      },
      ...(isCheckpointGateBlocked ? {
        blocked: {
          reason: checkpointBlockedReason,
          onForce: () => {
            if (advancePending) return
            setAdvancePending(true)
            void run({ command: 'session.advance', payload: { overrideCheckpointGate: true } }).finally(() => setAdvancePending(false))
          },
        },
      } : {}),
    } : null

    const mentionMatch = !mentionDismissed ? /(?:^|\s)@([^\s@]*)$/.exec(draft) : null
    const mentionQuery = mentionMatch ? mentionMatch[1] : null
    const mentionCandidates = mentionQuery !== null
      ? liveSeatEntries.filter(entry => !mentionQuery || entry.name.toLowerCase().includes(mentionQuery.toLowerCase()))
      : []
    const insertMention = (name: string) => {
      setDraft(prev => prev.replace(/(^|\s)@([^\s@]*)$/, `$1@${name} `))
      setMentionDismissed(true)
      window.requestAnimationFrame(() => composerInputRef.current?.focus())
    }

    const claudeGptCandidates = modelPicker.candidates.filter(isClaudeOrGptModel)
    const contextPercent = host.contextUsage.match(/(\d{1,3})\s*%/)?.[1]
    const contextPercentValue = contextPercent === undefined ? null : Math.min(100, Number(contextPercent))
    const contextAlertLevel = (contextPercentValue ?? 0) >= 90 ? 'critical' : (contextPercentValue ?? 0) >= 80 ? 'warning' : 'normal'
    const dictationTag = host.dictationProcessing ? '整理中' : host.isListening ? '正在听写' : polished ? '已整理' : (host.dictationHint || '')

    const hostNotice = (
      <>
        {renderCorrectionBanner(true)}
        <HostCountdownDock
          countdownSnapshot={countdownSnapshot}
          countdownStatusText={countdownStatusText}
          phaseTitle={session.phaseTitle || currentPhase?.title || '阅读剧本'}
          countdownSubdued={countdownSubdued}
          sessionPaused={isPaused}
          onlineTablets={onlineTabletCount}
          run={run}
        />
        {privateAudioAction?.enabled && privateAudioProposalKey && dismissedPrivateAudioKey !== privateAudioProposalKey && (
          <div className="fy-correction-banner" role="region" aria-label="专属音频分发确认" data-testid="private-audio-proposal-banner">
            <span>主持提议：本幕有专属音频待分发至各玩家平板私聊（{session.privateAudio || privateAudioAction.label}）</span>
            <span>
              <button type="button" className="tx" data-testid="private-audio-proposal-dismiss"
                onClick={() => setDismissedPrivateAudioKey(privateAudioProposalKey)}>
                暂不分发
              </button>
              <button type="button" className="bt" data-testid="private-audio-proposal-confirm"
                disabled={isPending('session.dispatch-private-audio')}
                onClick={() => void fireLocked('session.dispatch-private-audio', () => run({ command: 'session.dispatch-private-audio', payload: {} }))}>
                确认分发至私聊
              </button>
            </span>
          </div>
        )}
        <CueControlBar host={host} run={run} />
        {openingAction?.enabled && !subtitleText && !host.isGenerating && (
          <div role="group" aria-label="开始本环主持">
            <button type="button" className="bt" disabled={isPending('host.opening')}
              onClick={() => fireLocked('host.opening', () => run({ command: 'host.opening', payload: {} }))}>
              {openingAction.label || '请主持人开场'}
            </button>
          </div>
        )}
        {isDictating && (
          <div role="status" data-testid="dictation-status">
            <span>{dictationTag}{host.dictationPartial ? `：${host.dictationPartial}` : ''}</span>
            <button type="button" className="tx" disabled={isPending('voice.cancel')} aria-busy={isPending('voice.cancel') || undefined} onClick={() => void cancelDictation()}>
              取消
            </button>
          </div>
        )}
        {host.dictationClip && !isDictating && (
          <AudioProgressPill
            title="刚录好的语音"
            url={host.dictationClip.url}
            durationSeconds={host.dictationClip.durationSeconds}
            presentation="waveform"
            testId="dictation-clip"
            ariaLabel="刚录好的语音"
            onRemove={() => { void run({ command: 'voice.discard-clip', payload: {} }) }}
          />
        )}
        {latestNarrationMsg?.speechState === 'Failed' && (
          <div role="status" data-testid="speech-fallback-note" className="t2">
            <span>语音暂不可用，请看字幕</span>
          </div>
        )}
        {revealActive && (
          <div role="group" aria-label="真相揭晓入口">
            <button type="button" className="bt" onClick={() => setTruthConsole(false)}>
              回到揭晓
            </button>
          </div>
        )}
        {sendBlockedTip && <p role="alert" data-testid="composer-send-blocked-tip">{sendBlockedTip}</p>}
        {hostToast && (
          <div data-testid="host-toast" role={hostToast.warn ? 'alert' : 'status'} className={(hostToastFading ? 't3 is-fading' : 't2') + (hostToast.warn ? ' is-warn' : '')}>
            <span>{hostToast.text}</span>
            {hostToast.warn && (
              <button type="button" className="tx" aria-label="关闭警告提示"
                onClick={() => { setHostToast(null); setHostToastFading(false) }}>
                关闭
              </button>
            )}
          </div>
        )}
        {stageErrors.length > 0 && (
          <div data-testid="stage-error-toast" role="alert" className="t2">
            <span>{stageErrors.join('；')}</span>
          </div>
        )}
      </>
    )

    return (
      <HostStage
        art={hostArt}
        acts={hostActs}
        onTrack={() => setPhaseCatalogOpen(v => !v)}
        tools={{
          log: { on: logOpen, onPress: onToggleLog },
          tablets: { on: Boolean(qrOpen), onPress: onToggleTablets },
          pause: {
            on: shellPaused,
            onPress: () => {
              if (pauseResumeAction?.enabled && !isShellPending('session.pause-resume')) {
                fireShellLocked('session.pause-resume', () => run({ command: 'session.pause-resume', payload: {} }))
              }
            },
          },
          more: { on: sessionMenuOpen, onPress: () => setSessionMenuOpen(v => !v) },
        }}
        onWindow={command => { void run({ command, payload: {} }) }}
        speech={hostSpeech}
        groups={hostGroups}
        seats={hostSeats}
        onSeat={handleSeatPress}
        voice={{
          playing: host.isSpeaking,
          paused: Boolean(host.speechPaused),
          speed: formatSpeechSpeed(speechSpeedDraft).replace(/x$/, '×'),
          onPauseToggle: (host.isSpeaking || host.speechPaused) && !isPending('voice.pause-reading')
            ? () => fireLocked('voice.pause-reading', () => run({ command: 'voice.pause-reading', payload: {} }))
            : undefined,
          onStop: (host.isSpeaking || host.speechPaused) && !isPending('voice.stop-reading')
            ? handleStopReading
            : undefined,
          onReplay: replayableMessage && !host.isBusy && !isPending('host.replay')
            ? () => handleReplayMessage(replayableMessage.id)
            : undefined,
          onSpeed: handleCycleSpeechSpeed,
        }}
        music={{
          on: musicPopoverOpen,
          onPress: () => setMusicPopoverOpen(v => !v),
        }}
        composer={{
          value: draft,
          onChange: nextValue => {
            setDraft(nextValue)
            setMentionDismissed(false)
          },
          onSubmit: () => { void submitComposer() },
          canSubmit: canSendComposer,
          disabled: submitting,
          inputRef: composerInputRef,
          popup: mentionCandidates.length > 0 ? (
            <div className="mnu model-tray" role="listbox" aria-label="提及角色" data-testid="mention-popup">
              {mentionCandidates.map(entry => (
                <button
                  key={entry.key}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => insertMention(entry.name)}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          ) : undefined,
        }}
        model={{
          name: displayHostModel(modelPicker.modelLabel),
          open: modelPicker.menuOpen,
          onPress: () => modelPicker.setMenuOpen(v => !v),
        }}
        mic={{
          on: host.isListening,
          disabled: !host.dictationAvailable || Boolean(host.dictationProcessing) || isPending('voice.toggle'),
          onPress: () => { void handleVoiceToggle(true) },
        }}
        menu={{
          open: hostMenuOpen,
          onPress: () => setHostMenuOpen(v => !v),
        }}
        next={hostNext}
        notice={hostNotice}
      >
        <PhaseTimeline
          stage
          v3CatalogOnly
          catalogOpen={phaseCatalogOpen}
          onCatalogOpenChange={setPhaseCatalogOpen}
          stageGuidance={session.guidance}
          phases={session.phases}
          advanceAction={advanceAction}
          revertAction={revertAction}
          checkpointGateBlocked={Boolean(session.checkpointGateBlocked)}
          run={run}
        />
        {seatAdminPopover}
        {!prepared && logOpen && (
          <Dialog open onOpenChange={openState => { if (!openState) onCloseLog() }}>
            <DialogContent aria-describedby={undefined} className="max-w-2xl h-[80vh] flex flex-col overflow-hidden" data-testid="log-dialog">
              <DialogTitle className="sr-only">本局记录</DialogTitle>
              <HostChatLogPane
                open
                inDialog
                messages={host.messages}
                sessionLabel={session.label}
                sessionClock={session}
                hasEarlierMessages={!!host.hasEarlierMessages}
                isLoadingEarlierMessages={!!host.isLoadingEarlierMessages}
                isHostSpeaking={host.isSpeaking}
                logLineIndex={logLineIndex}
                onLoadEarlier={handleLoadEarlierMessages}
                onReplay={handleReplayMessage}
                onCloseLog={onCloseLog}
                triggerRef={logTriggerRef}
              />
            </DialogContent>
          </Dialog>
        )}
        {musicPopoverOpen && (
          <Dialog open onOpenChange={setMusicPopoverOpen}>
            <DialogContent aria-describedby={undefined} data-testid="host-music-dialog">
              <DialogTitle>曲目与背景音乐</DialogTitle>
              <BgmChannelStrip stage host={host} run={run} />
            </DialogContent>
          </Dialog>
        )}
        {modelPicker.menuOpen && (
          <Dialog open onOpenChange={modelPicker.setMenuOpen}>
            <DialogContent aria-describedby={undefined} data-testid="composer-model-menu">
              <DialogTitle>主持模型与思考档位</DialogTitle>
              <div className="mdl-list" role="listbox" aria-label="主持模型">
                {claudeGptCandidates.length > 0 ? claudeGptCandidates.map(candidate => (
                  <button
                    key={candidate.id}
                    type="button"
                    role="option"
                    aria-selected={model === candidate.id}
                    className={'mdl-opt press' + (model === candidate.id ? ' on' : '')}
                    data-selected={model === candidate.id}
                    onClick={() => {
                      modelPicker.onSelectModel(candidate.id)
                      playUiSound('done')
                    }}
                  >
                    <HostModelMark label={candidate.label || candidate.id} decorative />
                    <small>{modelMenuHint(candidate.label, candidate.provider)}</small>
                  </button>
                )) : <p>暂无可用的 Claude 或 GPT 模型</p>}
              </div>
              <div className="think-wrap">
                <div className="mdl-sec">
                  <span>思考档位</span>
                  <b className="p3-effort-value">{modelPicker.effortLabel}</b>
                </div>
                <div className="think-labs flex flex-wrap gap-1.5">
                  {(['default', 'low', 'medium', 'high', 'xhigh'] as const).map(value => (
                    <button
                      key={value}
                      type="button"
                      disabled={value !== 'default' && !modelPicker.supported.includes(value)}
                      className={'press whitespace-nowrap h-8 px-2.5 rounded-md text-xs' + (modelPicker.selectedEffort === value ? ' on' : '')}
                      onClick={() => modelPicker.onSelectEffort(value)}
                    >
                      {effortLabels[value]}
                    </button>
                  ))}
                </div>
                {modelPicker.effortStatus && <small className="p3-effort-status" role="status">{modelPicker.effortStatus}</small>}
              </div>
            </DialogContent>
          </Dialog>
        )}
        {sessionMenuOpen && (
          <Dialog open onOpenChange={setSessionMenuOpen}>
            <DialogContent
              aria-describedby={undefined}
              data-testid="host-session-menu"
              onEscapeKeyDown={event => {
                if (event.target instanceof Element && event.target.getAttribute('data-armed') === 'true') {
                  event.preventDefault()
                }
              }}
            >
              <DialogTitle>这一局</DialogTitle>
              <div className="m-grp">
                <p><PhaseClockText session={session} compact /> · {session.title}{session.phaseTitle ? ` · ${phaseDisplayTitle(session.phaseTitle)}` : ''}</p>
                <button type="button" className="it2" onClick={() => { setSessionMenuOpen(false); onToggleLog() }}>本局记录</button>
                {state.tablet && (
                  <button type="button" className="it2" onClick={() => { setSessionMenuOpen(false); onToggleTablets() }}>
                    {tabletDialogAvailable ? '连接平板' : '开启平板服务'}
                  </button>
                )}
                {backdropHash && (
                  <div role="group" aria-label="背景画面">
                    <BackdropControl inline />
                  </div>
                )}
                <button type="button" className="it2" onClick={() => { onToggleTheme() }}>
                  {effectiveLight ? '切换暗色' : '切换日夜'}
                </button>
                {restartAction && isEmptyCommand(restartAction.command) && (
                  <button type="button" className="it2" data-testid="topbar-restart-pill"
                    disabled={!restartAction.enabled || isShellPending('session.restart')}
                    aria-busy={isShellPending('session.restart') || undefined}
                    onClick={() => { setSessionMenuOpen(false); fireShellLocked('session.restart', () => run({ command: 'session.restart', payload: {} })) }}>
                    {restartAction.label || '重启本局'}
                  </button>
                )}
                {revealActive && (
                  <button type="button" className="it2" onClick={() => { setSessionMenuOpen(false); setTruthConsole(false) }}>
                    回到揭晓
                  </button>
                )}
                {!revealActive && completeAction && (
                  <HoldActionButton action={completeAction} run={run} variant="default" testId="end-cta" />
                )}
                <button type="button" className="it2" onClick={() => { setSessionMenuOpen(false); onNavigate('library') }}>剧本库</button>
                <button type="button" className="it2" onClick={() => { setSessionMenuOpen(false); onNavigate('settings') }}>设置</button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        {hostMenuOpen && (
          <Dialog open onOpenChange={setHostMenuOpen}>
            <DialogContent
              aria-describedby={undefined}
              data-testid="more-menu"
              onEscapeKeyDown={event => {
                if (event.target instanceof Element && event.target.getAttribute('data-armed') === 'true') {
                  event.preventDefault()
                }
              }}
            >
              <DialogTitle>更多主持操作</DialogTitle>
              <div className="m-grp">
                {hintAction && (
                  <button type="button" className="it2" disabled={!hintAction.enabled || isPending('host.request-hint')} onClick={triggerHint}>
                    <Lightbulb size={15} aria-hidden="true" />
                    <span data-testid="more-menu-item-1">{hintAction.label || '要一条提示'}</span>
                  </button>
                )}
                {session.hasSession && (session.state === 'Playing' || session.state === 'Paused') && (
                  <RoundCountdownPresetBar disabled={false} activeCountdown={hasCountdown} countdownEnded={countdownEnded} run={run} />
                )}
                <button type="button" className="it2" data-testid="emergency-dm-toggle" onClick={() => open('应急主持')}>
                  {emergencyDmUnlocked ? <Unlock size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
                  <span>{emergencyDmUnlocked ? '应急主持（已解锁）' : '应急主持（已锁定）'}</span>
                </button>
                {emergencyDmUnlocked && (!!session.privateClueCards?.length || !!receipts.length) && (
                  <button type="button" className="it2" onClick={() => open('私发线索')}>私发线索</button>
                )}
                <button type="button" className="it2" onClick={() => open('指引')}>主持指引</button>
                {emergencyDmUnlocked && !!host.checkpointItems?.length && (
                  <button type="button" className="it2" onClick={() => { setHostMenuOpen(false); setCheckpointsOpen(true) }}>
                    <ListChecks size={15} aria-hidden="true" />
                    <span>推理进度</span>
                  </button>
                )}
                {!!released.length && (
                  <button type="button" className="it2" onClick={() => open('已公开的线索')}>
                    已公开线索（{released.length}）
                  </button>
                )}
                {!!session.submissionProgress?.length && (
                  <button type="button" className="it2" onClick={() => open('私密提交')}>私密提交</button>
                )}
                {!!session.privateAudio && (
                  <button type="button" className="it2" onClick={() => open('私密音频')}>私密音频</button>
                )}
                {canGrant && (
                  <button type="button" className="it2" onClick={() => open('专属卡授权')}>专属卡授权</button>
                )}
                <button type="button" className="it2" role="switch" aria-checked={Boolean(host.proactiveSpeechEnabled)}
                  disabled={isPending('host.set-proactive')}
                  aria-busy={isPending('host.set-proactive') || undefined}
                  onClick={() => fireLocked('host.set-proactive', () => run({ command: 'host.set-proactive', payload: { enabled: !host.proactiveSpeechEnabled } }))}>
                  <span>AI 主动说话：{host.proactiveSpeechEnabled ? '开' : '关'}</span>
                </button>
                <button type="button" className="it2" role="switch" aria-checked={host.tabletMentionOnly ?? true}
                  disabled={isPending('host.set-mention-only')}
                  aria-busy={isPending('host.set-mention-only') || undefined}
                  onClick={() => fireLocked('host.set-mention-only', () => run({ command: 'host.set-mention-only', payload: { enabled: !(host.tabletMentionOnly ?? true) } }))}>
                  <span>只在被 @ 时回应：{(host.tabletMentionOnly ?? true) ? '开' : '关'}</span>
                </button>
                <div role="group" aria-label="聊天字号">
                  <span>聊天字号</span>
                  {NARRATION_SIZE_OPTIONS.map(opt => (
                    <button key={opt.value} type="button" data-testid={`narration-size-${opt.value}`}
                      className={`gz gz-${opt.px}` + (narrationSize === opt.value ? ' on' : '')}
                      aria-pressed={narrationSize === opt.value}
                      onClick={() => onNarrationSizeChange(opt.value)}>
                      {opt.label}
                    </button>
                  ))}
                </div>
                {host.canReplayScript && (
                  <button type="button" className="it2" disabled={isPending('host.replay-script')}
                    onClick={() => { setHostMenuOpen(false); fireLocked('host.replay-script', () => run({ command: 'host.replay-script', payload: {} })) }}>
                    重播本幕台词
                  </button>
                )}
                {host.scriptedPerformanceActive && (
                  <button type="button" className="it2" disabled={isPending('host.skip-script')}
                    onClick={() => { setHostMenuOpen(false); fireLocked('host.skip-script', () => run({ command: 'host.skip-script', payload: {} })) }}>
                    跳过直读
                  </button>
                )}
                {quickHostActions.map(action => (
                  <button key={action.command} type="button" className="it2"
                    disabled={!action.enabled || isPending(action.command)}
                    onClick={() => {
                      if (isEmptyCommand(action.command)) {
                        const cmd = action.command
                        setHostMenuOpen(false)
                        fireLocked(cmd, () => run({ command: cmd, payload: {} }))
                      }
                    }}>
                    {action.label}
                  </button>
                ))}
                {host.contextUsage && (
                  <div className={`ctx-row is-${contextAlertLevel}`}>
                    <span>上下文用量：{contextPercentValue !== null ? `${contextPercentValue}%` : host.contextUsage}</span>
                    {contextPercentValue !== null && (
                      <div role="progressbar" aria-label="上下文用量" aria-valuemin={0} aria-valuemax={100} aria-valuenow={contextPercentValue} />
                    )}
                    {contextPercentValue !== null && contextPercentValue >= 80 && (
                      <span role="status">{contextPercentValue >= 90 ? '上下文即将用尽' : '接近上下文上限'}</span>
                    )}
                    {compactAction && (
                      <button type="button" className="it2" disabled={!compactAction.enabled || isPending(compactAction.command)}
                        onClick={() => {
                          if (isEmptyCommand(compactAction.command)) {
                            const cmd = compactAction.command
                            setHostMenuOpen(false)
                            fireLocked(cmd, () => run({ command: cmd, payload: {} }))
                          }
                        }}>
                        {compactAction.label || '整理上下文'}
                      </button>
                    )}
                  </div>
                )}
                {revealAction && <HoldActionButton action={revealAction} run={run} variant="outline" testId="ctrl-reveal" />}
                <button type="button" className="it2" onClick={() => { setHostMenuOpen(false); setShortcutsOpen(true) }}>
                  快捷键速查
                </button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        {side && side !== '私发线索' && (
          <Dialog open onOpenChange={openState => { if (!openState) setSide(null) }}>
            <DialogContent
              aria-describedby={undefined}
              data-testid="host-side-dialog"
              onEscapeKeyDown={event => {
                if (event.target instanceof Element && event.target.getAttribute('data-armed') === 'true') {
                  event.preventDefault()
                }
              }}
            >
              <DialogTitle>{side}</DialogTitle>
              {side === '指引' && <>
                <p className="gd2">{session.guidance || '本环暂无指引'}</p>
                {session.conditions.map((condition, k) => <p key={k} className="gd2">{condition}</p>)}
                {phaseAudioAction && <ActionButton action={phaseAudioAction} run={run} variant="outline" testId="ctrl-phase-audio" />}
              </>}
              {side === '已公开的线索' && <div className="mats">
                {released.map((label, k) => {
                  const url = approved.get(label)
                  return url ? <button type="button" key={k} aria-label={'放大：' + label} onClick={() => setMaterial(label)}>
                    <img src={url} alt={label} onError={() => failed(url)} /></button> : <p key={k}>{label}</p>
                })}
              </div>}
              {side === '专属卡授权' && canGrant && <TabletGrants state={state} run={run} />}
              {side === '私密提交' && <SubmissionProgressSection submissionProgress={session.submissionProgress ?? []} state={state} reducedMotion={reducedMotion} run={run} />}
              {side === '私密音频' && session.privateAudio && <PrivateAudioSection
                privateAudio={session.privateAudio} privateAudioAction={privateAudioAction} run={run}
                drawer={{ seats: tablet?.seats ?? [], portraits, unavailable, onImageError: failed }}
              />}
              {side === '推理进度' && emergencyDmUnlocked && host.checkpointItems?.map(item => (
                <button key={item.index} className="it2 goal" role="checkbox" type="button" aria-checked={item.solved}
                  disabled={isPending(`host.set-checkpoint:${item.index}`)}
                  onClick={() => fireLocked(`host.set-checkpoint:${item.index}`, () => run({ command: 'host.set-checkpoint', payload: { index: item.index, topic: item.label, solved: !item.solved } }))}>
                  <span />{item.label}
                </button>
              ))}
              {side === '应急主持' && (
                emergencyDmUnlocked ? (
                  <div className="emergency-dm-panel" data-testid="emergency-dm-unlocked">
                    <p className="emergency-dm-note" role="status">
                      应急主持已解锁，当前屏幕可访问主持人私密控制。使用完毕后请及时重新锁定。
                    </p>
                    <div className="emergency-dm-actions">
                      {(!!session.privateClueCards?.length || !!receipts.length) && (
                        <button type="button" className="emergency-dm-btn" onClick={() => setSide('私发线索')}>打开私发线索</button>
                      )}
                      {!!host.checkpointItems?.length && (
                        <button type="button" className="emergency-dm-btn" onClick={() => setSide('推理进度')}>查看推理进度</button>
                      )}
                      <button type="button" className="emergency-dm-lock-btn" data-testid="emergency-dm-lock" onClick={lockEmergencyDm}>
                        <Lock size={13} aria-hidden="true" />
                        <span>重新锁定</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="emergency-dm-panel" data-testid="emergency-dm-locked">
                    <p className="emergency-dm-title"><Lock size={14} aria-hidden="true" /><span>应急主持抽屉已锁定</span></p>
                    <p className="emergency-dm-note" role="note">
                      解锁后将在当前大屏显示私发线索、推理进度与提示议题等主持人私密信息，请确认玩家未注视屏幕。
                    </p>
                    <button type="button" className="emergency-dm-unlock-btn" data-testid="emergency-dm-unlock" onClick={() => setEmergencyDmUnlocked(true)}>
                      <Unlock size={13} aria-hidden="true" />
                      <span>解锁应急主持</span>
                    </button>
                  </div>
                )
              )}
            </DialogContent>
          </Dialog>
        )}
        {hintTopicsOpen && shouldOpenHintDialog && (
          <Dialog open onOpenChange={openState => { if (!openState) setHintTopicsOpen(false) }}>
            <DialogContent className="fy-revert-dialog fy-hint-topic-dialog" showCloseButton={false} aria-describedby={undefined}>
              <DialogTitle>哪一项卡住了？</DialogTitle>
              <div className="fy-hint-topic-list" role="list">
                {effectiveHintTopics.map((topic, idx) => {
                  const disabled = topic.isExhausted || topic.isSolved
                  const dotCount = Math.max(1, Math.min(3, topic.maxHintLevel))
                  const filledCount = Math.max(0, Math.min(dotCount, topic.hintLevelGiven))
                  const statusText = topic.isSolved ? '已解' : topic.isExhausted ? '已用完' : null
                  return (
                    <button key={topic.topicLabel} type="button" className="fy-hint-topic-item" disabled={disabled}
                      title={`已给 ${filledCount}/${dotCount} 档提示`}
                      onClick={() => {
                        if (disabled) return
                        setHintTopicsOpen(false)
                        void run({ command: 'host.request-hint', payload: { topic: topic.topicLabel } })
                      }}>
                      <span className="fy-hint-topic-label">{topic.topicLabel}</span>
                      <span className="fy-hint-topic-meta">
                        {statusText && <span className="fy-hint-topic-status">{statusText}</span>}
                        <span className="fy-hint-topic-dots" data-testid={`hint-topic-dots-${idx}`} data-filled={filledCount} data-max={dotCount} aria-hidden="true">
                          {Array.from({ length: dotCount }, (_, dotIdx) => (
                            <span key={dotIdx} className={'fy-hint-topic-dot' + (dotIdx < filledCount ? ' is-filled' : '')} />
                          ))}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </DialogContent>
          </Dialog>
        )}
        {checkpointsOpen && visibleCheckpoints.length > 0 && (
          <Dialog open onOpenChange={openState => { if (!openState) setCheckpointsOpen(false) }}>
            <DialogContent className="fy-revert-dialog fy-hint-topic-dialog" showCloseButton={false} aria-describedby={undefined}>
              <DialogTitle>推理进度</DialogTitle>
              <div className="fy-hint-topic-list" role="list">
                {visibleCheckpoints.map(item => (
                  <label key={item.index} className="fy-hint-topic-item fy-checkpoint-item">
                    <span className={item.solved ? 'fy-checkpoint-label is-solved' : 'fy-checkpoint-label'}>{item.label}</span>
                    <Checkbox checked={item.solved}
                      onCheckedChange={checked => {
                        void run({ command: 'host.set-checkpoint', payload: { index: item.index, topic: item.label, solved: checked === true } })
                      }} />
                  </label>
                ))}
              </div>
            </DialogContent>
          </Dialog>
        )}
        {emergencyDmUnlocked && side === '私发线索' && <Dialog modal={false} open onOpenChange={value => { if (!value) setSide(null) }}>
          <DialogContent aria-describedby={undefined} className="v2-send" hideOverlay positionerClassName="z-[16] top-[var(--v2-top-h)]" showCloseButton={false}>
            <DialogTitle className="sr-only">私发线索卡</DialogTitle>
            <PrivateClueCards key={session.sessionId} session={session} seats={seats} compact={narrowDrawer} run={run} onClose={() => setSide(null)} />
          </DialogContent>
        </Dialog>}
        {zoom && <Dialog open onOpenChange={value => { if (!value) setMaterial(null) }}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>{material}</DialogTitle>
            <img src={zoom} alt="" className="public-material-view" />
          </DialogContent>
        </Dialog>}
        {shortcutsOpen && (
          <Dialog open onOpenChange={setShortcutsOpen}>
            <DialogContent aria-describedby={undefined} data-testid="shortcuts-cheatsheet-dialog">
              <DialogTitle>主持台快捷键速查</DialogTitle>
              <dl>
                <dt><kbd>?</kbd></dt><dd>打开 / 关闭此快捷键速查表</dd>
                <dt><kbd>M</kbd></dt><dd>背景音乐静音 / 取消静音</dd>
                <dt><kbd>P</kbd></dt><dd>背景音乐播放 / 暂停</dd>
                <dt><kbd>S</kbd></dt><dd>停止当前主持人朗读</dd>
                <dt><kbd>T</kbd></dt><dd>空闲时快速开启 5 分钟倒计时</dd>
                <dt><kbd>L</kbd></dt><dd>打开 / 关闭本局记录抽屉</dd>
              </dl>
            </DialogContent>
          </Dialog>
        )}
      </HostStage>
    )
}



export function ProductionSettings({
  effort, onSelectEffort, onOpenQr,
  state,
  run,
  effectiveLight,
  onThemeChange,
  soundEnabled,
  onToggleUiSound,
  checkMineruReadiness,
}: {
  effort?: React.ComponentProps<typeof P5Settings>['effort']
  onSelectEffort?: React.ComponentProps<typeof P5Settings>['onSelectEffort']
  onOpenQr?: () => void
  state: PcShellSnapshot
  run: Run
  effectiveLight?: boolean
  onThemeChange?: (light: boolean, save: () => Promise<boolean>, onRejected: () => void) => void
  soundEnabled?: boolean
  onToggleUiSound?: () => void
  checkMineruReadiness?: () => Promise<PcMineruReadinessResult>
}) {
  const s = state.setup
  const [value, setValue] = useState<PcSettingsInput>(() => ({
    modelId: s.modelId, voiceId: s.voiceId, autoRead: s.autoRead, lightTheme: s.lightTheme,
    zoom: s.zoom, contextTokens: s.contextTokens, chatWidth: s.chatWidth ?? 'Standard',
    dictationMode: s.dictationMode ?? 'Vad',
    dictationVadSilenceMs: s.dictationVadSilenceMs ?? 420,
    dictationDevice: s.dictationDevice ?? '系统默认',
    motion: s.motion ?? true,
  }))
  const prevSetupRef = useRef(s)
  const latestRef = useRef(value)
  latestRef.current = value
  const numTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const prev = prevSetupRef.current
    if (prev === s) return
    prevSetupRef.current = s
    setValue(old => {
      const next = { ...old }
      let changed = false
      if (s.modelId !== prev.modelId) { next.modelId = s.modelId; changed = true }
      if (s.voiceId !== prev.voiceId) { next.voiceId = s.voiceId; changed = true }
      if (s.autoRead !== prev.autoRead) { next.autoRead = s.autoRead; changed = true }
      if (s.lightTheme !== prev.lightTheme) { next.lightTheme = s.lightTheme; changed = true }
      if (s.zoom !== prev.zoom) { next.zoom = s.zoom; changed = true }
      if (s.contextTokens !== prev.contextTokens) { next.contextTokens = s.contextTokens; changed = true }
      const curW = s.chatWidth ?? 'Standard'
      if (curW !== (prev.chatWidth ?? 'Standard')) { next.chatWidth = curW; changed = true }
      const curDm = s.dictationMode ?? 'Vad'
      if (curDm !== (prev.dictationMode ?? 'Vad')) { next.dictationMode = curDm; changed = true }
      const curVad = s.dictationVadSilenceMs ?? 420
      if (curVad !== (prev.dictationVadSilenceMs ?? 420)) { next.dictationVadSilenceMs = curVad; changed = true }
      const curDev = s.dictationDevice ?? '系统默认'
      if (curDev !== (prev.dictationDevice ?? '系统默认')) { next.dictationDevice = curDev; changed = true }
      const curMotion = s.motion ?? true
      if (curMotion !== (prev.motion ?? true)) { next.motion = curMotion; changed = true }
      if (changed) latestRef.current = next
      return changed ? next : old
    })
  }, [s])

  const [saveError, setSaveError] = useState('')
  const [generalSaved, setGeneralSaved] = useState(false)
  const latestSetupRef = useRef(s)
  latestSetupRef.current = s
  const mountedSettingsRef = useRef(true)

  useEffect(() => {
    mountedSettingsRef.current = true
    return () => {
      mountedSettingsRef.current = false
      if (numTimerRef.current !== null) window.clearTimeout(numTimerRef.current)
    }
  }, [])

  const micOptions = s.microphones && s.microphones.length > 0 ? s.microphones : ['系统默认']
  const activeMic = micOptions.includes(value.dictationDevice ?? '') ? (value.dictationDevice ?? '系统默认') : micOptions[0]
  const vadSilenceMs = value.dictationVadSilenceMs ?? 420
  const vadValid = Number.isSafeInteger(vadSilenceMs) && vadSilenceMs >= 300 && vadSilenceMs <= 3000
  const tokensValid = Number.isSafeInteger(value.contextTokens) && value.contextTokens >= 8192 && value.contextTokens <= 2000000
  const micLevel = Number.isFinite(s.micLevel) ? Math.min(100, Math.max(0, s.micLevel ?? 0)) : 0
  const activeLightTheme = effectiveLight ?? value.lightTheme

  function hasModelAndVoice(v: PcSettingsInput): boolean {
    return !!v.modelId && v.modelId !== 'none' && !!v.voiceId && v.voiceId !== 'none'
  }

  function hasValidGeneralPreferences(v: PcSettingsInput): boolean {
    const vad = v.dictationVadSilenceMs ?? 420
    return !s.busy &&
      Number.isSafeInteger(v.contextTokens) && v.contextTokens >= 8192 && v.contextTokens <= 2000000 &&
      Number.isSafeInteger(vad) && vad >= 300 && vad <= 3000
  }

  function confirmedValueFor<K extends keyof PcSettingsInput>(key: K): PcSettingsInput[K] {
    const cur = latestSetupRef.current
    switch (key) {
      case 'chatWidth': return (cur.chatWidth ?? 'Standard') as PcSettingsInput[K]
      case 'dictationMode': return (cur.dictationMode ?? 'Vad') as PcSettingsInput[K]
      case 'dictationVadSilenceMs': return (cur.dictationVadSilenceMs ?? 420) as PcSettingsInput[K]
      case 'dictationDevice': return (cur.dictationDevice ?? '系统默认') as PcSettingsInput[K]
      case 'motion': return (cur.motion ?? true) as PcSettingsInput[K]
      default: return cur[key]
    }
  }

  function rollbackKey<K extends keyof PcSettingsInput>(k: K) {
    if (!mountedSettingsRef.current) return
    const confirmed = confirmedValueFor(k)
    const restored = { ...latestRef.current, [k]: confirmed }
    latestRef.current = restored
    setValue(restored)
    setSaveError('设置未能保存，已恢复原值。若主持人正在生成或朗读，停下后再试。')
  }

  function persist(next: PcSettingsInput): Promise<boolean> {
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
    }
    if (!hasValidGeneralPreferences(next)) {
      return Promise.resolve(false)
    }
    const mic = micOptions.includes(next.dictationDevice ?? '') ? (next.dictationDevice ?? '系统默认') : micOptions[0]
    if (hasModelAndVoice(next)) {
      return run({ command: 'settings.save', payload: { ...next, dictationDevice: mic } }).then(ok => {
        if (mountedSettingsRef.current) {
          if (ok) {
            setSaveError('')
            setGeneralSaved(false)
          }
        }
        return ok
      })
    }
    return run({
      command: 'settings.save-preferences',
      payload: {
        autoRead: next.autoRead,
        lightTheme: next.lightTheme,
        zoom: next.zoom,
        contextTokens: next.contextTokens,
        chatWidth: next.chatWidth,
        dictationMode: next.dictationMode,
        dictationVadSilenceMs: next.dictationVadSilenceMs,
        dictationDevice: mic,
        motion: next.motion,
      },
    }).then(ok => {
      if (mountedSettingsRef.current) {
        if (ok) {
          setSaveError('')
          setGeneralSaved(true)
        }
      }
      return ok
    })
  }

  function updateImmediate<K extends keyof PcSettingsInput>(k: K, v: PcSettingsInput[K]) {
    const next = { ...latestRef.current, [k]: v }
    latestRef.current = next
    setValue(next)
    setSaveError('')
    if (k === 'lightTheme') {
      const restoreTheme = () => rollbackKey('lightTheme')
      const light = Boolean(v)
      const save = () => persist(next).catch(() => false)
      if (onThemeChange) onThemeChange(light, save, restoreTheme)
      else void save().then(saved => { if (!saved) restoreTheme() })
      return
    }
    if ((k === 'modelId' || k === 'voiceId') && !hasModelAndVoice(next)) {
      return
    }
    void persist(next).then(saved => {
      if (!saved) rollbackKey(k)
    }, () => {
      rollbackKey(k)
    })
  }

  function updateNumber(k: 'contextTokens' | 'dictationVadSilenceMs', v: number) {
    const next = { ...latestRef.current, [k]: v }
    latestRef.current = next
    setValue(next)
    setSaveError('')
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
    }
    if (hasValidGeneralPreferences(next)) {
      numTimerRef.current = window.setTimeout(() => {
        numTimerRef.current = null
        void persist(latestRef.current).then(saved => {
          if (!saved) rollbackKey(k)
        }, () => {
          rollbackKey(k)
        })
      }, 350)
    }
  }

  function flushNumber(k: 'contextTokens' | 'dictationVadSilenceMs') {
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
      void persist(latestRef.current).then(saved => {
        if (!saved) rollbackKey(k)
      }, () => {
        rollbackKey(k)
      })
      return
    }
    const cur = latestRef.current[k]
    const savedVal = k === 'contextTokens' ? s.contextTokens : (s.dictationVadSilenceMs ?? 420)
    if (cur !== savedVal && hasValidGeneralPreferences(latestRef.current)) {
      void persist(latestRef.current).then(saved => {
        if (!saved) rollbackKey(k)
      }, () => {
        rollbackKey(k)
      })
    }
  }

  return (
    <P5Settings
      effort={effort}
      onSelectEffort={onSelectEffort}
      onOpenQr={onOpenQr}
      state={state}
      run={run}
      value={value}
      activeLightTheme={activeLightTheme}
      activeMic={activeMic}
      micOptions={micOptions}
      micLevel={micLevel}
      validationMessage={!vadValid ? '停顿分段阈值须在 300 至 3000 毫秒之间。' : !tokensValid ? '上下文长度须在 8192 至 2000000 之间。' : undefined}
      saveError={saveError}
      generalSaved={generalSaved}
      updateImmediate={updateImmediate}
      updateNumber={updateNumber}
      flushNumber={flushNumber}
      soundEnabled={soundEnabled}
      onToggleUiSound={onToggleUiSound}
      checkMineruReadiness={checkMineruReadiness}
    />
  )
}

const wizardSteps = ['选文件夹', '分清材料', '提取文本', '核对流程', '完成导入']
const wizardStepKeys = ['Folder', 'Groups', 'Extracting', 'Flow', 'Done']

function ProductionWizard({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const w = state.wizard
  const extractionPct = Math.max(0, Math.min(100, Number(w?.progress.match(/(\d+(?:\.\d+)?)\s*%/)?.[1] ?? 0)))
  const extractionComplete = w?.step === 'Extracting' && extractionPct >= 100
  const [extractionSettled, setExtractionSettled] = useState(extractionComplete)
  const previousExtractionComplete = useRef(extractionComplete)
  const extractSourceRef = useRef<HTMLDivElement | null>(null)
  const extractTileRefs = useRef<Record<string, HTMLElement | null>>({})
  const prevExtractCountsRef = useRef<number[]>([0, 0, 0, 0])
  useEffect(() => {
    if (extractionComplete && !previousExtractionComplete.current) playUiSound('done')
    previousExtractionComplete.current = extractionComplete
  }, [extractionComplete])
  useEffect(() => {
    if (!extractionComplete) { setExtractionSettled(false); return }
    if (extractionSettled) return
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) { setExtractionSettled(true); return }
    const timer = window.setTimeout(() => setExtractionSettled(true), 950)
    return () => { window.clearTimeout(timer) }
  }, [extractionComplete, extractionSettled])

  const wizardGroups = w?.groups ?? []
  const extractionTotal = wizardGroups.reduce((sum, group) => sum + group.pageCount, 0)
  const extractionPages = Math.round(extractionTotal * extractionPct / 100)
  const extractionKinds = [
    { kind: 'Role', label: '角色本' },
    { kind: 'Clue', label: '线索卡' },
    { kind: 'Handbook', label: '流程手册' },
    { kind: 'Truth', label: '真相' },
  ]
  const extractionTargets = extractionKinds.map(category => wizardGroups.filter(group => group.kind === category.kind).reduce((sum, group) => sum + group.pageCount, 0))
  const extractionCounts = extractionTargets.map(() => 0)
  let extractionRemaining = Math.min(extractionPages, extractionTargets.reduce((sum, count) => sum + count, 0))
  while (extractionRemaining > 0) {
    let best = -1
    let bestRatio = Infinity
    for (let index = 0; index < extractionTargets.length; index++) {
      const target = extractionTargets[index]
      if (target > 0 && extractionCounts[index] < target && extractionCounts[index] / target < bestRatio) {
        best = index
        bestRatio = extractionCounts[index] / target
      }
    }
    if (best < 0) break
    extractionCounts[best]++
    extractionRemaining--
  }

  useLayoutEffect(() => {
    const prevCounts = prevExtractCountsRef.current
    prevExtractCountsRef.current = extractionCounts.slice()
    if (w?.step !== 'Extracting') return
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const sourceEl = extractSourceRef.current
    if (reduced || !sourceEl) return
    const sr = sourceEl.getBoundingClientRect()
    const stage = sourceEl.closest('.fy-extract')
    const scale = stage ? (stage.getBoundingClientRect().width / (stage as HTMLElement).offsetWidth || 1) : 1
    extractionCounts.forEach((count, binIdx) => {
      const prev = prevCounts[binIdx] ?? 0
      for (let tileIdx = prev; tileIdx < count; tileIdx++) {
        const el = extractTileRefs.current[`${binIdx}-${tileIdx}`]
        if (!el?.animate) continue
        const er = el.getBoundingClientRect()
        const dx = ((sr.left + sr.width / 2) - (er.left + er.width / 2)) / scale
        const dy = ((sr.top + sr.height / 2) - (er.top + er.height / 2)) / scale
        el.animate(
          [{ transform: `translate(${dx}px, ${dy}px) scale(3)`, opacity: .2 }, { transform: 'none', opacity: .9 }],
          { duration: durationMs('--dur-650'), easing: designEase('--ease-0d2-0d8-0d2-1') }
        )
      }
    })
  })

  if (!w) return <p role="alert" className="production-error">导入服务未连接。</p>
  function edit(operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) {
    void run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } })
  }
  const disabled = w.busy
  const activeIdx = Math.max(0, wizardStepKeys.indexOf(w.step))
  const progressPct = Math.round(activeIdx / Math.max(1, wizardSteps.length - 1) * 100)
  const backAction = w.actions.find(a => a.command === 'wizard.back')
  const nextAction = w.actions.find(a => a.command === 'wizard.next')
  const finishAction = w.actions.find(a => a.command === 'wizard.finish')
  const inlineActions = w.actions.filter(a => a.command !== 'wizard.back' && a.command !== 'wizard.next' && a.command !== 'wizard.finish' && a.command !== 'wizard.cancel')
  const nextStepTitle = wizardSteps[activeIdx + 1]

  return (
    <div className={'fy-wizard' + (w.step === 'Extracting' ? ' is-extracting' : '')}>
      <h1 className="sr-only">导入剧本</h1>
      {w.step === 'Extracting' ? (
        <div className="fy-steps fy-wiz-rail" role="group" aria-label="导入步骤">
          <div className="fy-flow-ln"><i style={{ width: `${progressPct}%` }} /></div>
          {wizardSteps.map((s, i) => {
            const isCur = i === activeIdx
            const isDone = i < activeIdx
            return (
              <div
                key={s}
                className={'fy-flow-node node' + (isDone ? ' is-done done' : '') + (isCur ? ' is-cur cur' : '')}
                style={{ left: `calc(6px + (100% - 12px) * ${i / Math.max(1, wizardSteps.length - 1)})` }}
                aria-current={isCur ? 'step' : undefined}
              >
                <b aria-hidden="true" />
                <span>{s}</span>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="fy-steps" role="group" aria-label="导入步骤">
          {wizardSteps.map((s, i) => {
            const isCur = i === activeIdx
            const isDone = i < activeIdx
            return (
              <div
                key={s}
                className={'fy-fr' + (isDone ? ' done' : '') + (isCur ? ' cur' : '')}
                aria-current={isCur ? 'step' : undefined}
              >
                <small>{isCur ? `${toCnNum(i + 1)} · 进行中` : toCnNum(i + 1)}</small>
                <span className="fy-fr-title">{s}</span>
                {isCur && <span className="fy-fr-bar" style={{ width: `${progressPct}%` }} />}
              </div>
            )
          })}
        </div>
      )}

      <div className="fy-wiz-grid">
        <section className="fy-wiz-main fy-glass production-wizard-edit">
          {w.step !== 'Extracting' && <h2>{wizardSteps[activeIdx] ?? w.label}</h2>}
          {w.step !== 'Extracting' && <p className="fy-wiz-hint" role="status">{w.status || w.progress || w.label}</p>}

          {w.step !== 'Extracting' && inlineActions.length > 0 && (
            <div className="production-action-strip">
              {inlineActions.map(a => <ActionButton key={a.command} action={a} run={run} variant="outline" size="sm" />)}
            </div>
          )}

          {w.step === 'Extracting' && (
            <div className="fy-extract" data-testid="extraction-panel" data-complete={extractionSettled ? 'true' : 'false'}>
              <h2 className="fy-extract-title" data-testid="extraction-title">提取文本 <small data-testid="extract-pages" role="progressbar" aria-label="文本提取进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={extractionPct}>{extractionPages} / {extractionTotal} 页</small></h2>
              <div ref={extractSourceRef} className={'fy-extract-source pile' + (extractionSettled ? ' is-done' : ' is-scanning')} role="status" aria-label="正在扫描导入材料">
                <i className="fy-extract-sheet" aria-hidden="true" />
                <i className="fy-extract-sheet" aria-hidden="true" />
                <i className="fy-extract-sheet" aria-hidden="true" />
                {!extractionSettled && <span className="fy-extract-scan" aria-hidden="true" />}
              </div>
              <div className="fy-extract-bins">
                {extractionKinds.map((category, index) => {
                  const target = extractionTargets[index]
                  const extracted = extractionCounts[index]
                  const percent = target > 0 ? Math.round(extracted / target * 100) : 0
                  return (
                    <section className="fy-extract-bin" key={category.kind}>
                      <h3 data-testid={`extraction-bin-${['roles', 'clues', 'flow', 'truth'][index] ?? index + 1}`}>{category.label}<em>{extracted}</em></h3>
                      <div className="sr-only" role="progressbar" aria-label={`${category.label}提取进度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} />
                      <div className="fy-extract-grid grid">
                        {Array.from({ length: extracted }, (_, tileIdx) => (
                          <i
                            key={tileIdx}
                            ref={el => { extractTileRefs.current[`${index}-${tileIdx}`] = el }}
                            aria-hidden="true"
                          />
                        ))}
                      </div>
                    </section>
                  )
                })}
              </div>
            </div>
          )}

          {w.step === 'Folder' && (
            <fieldset disabled={disabled}>
              <label>名称<Input key={w.title} defaultValue={w.title} maxLength={256} onBlur={e => { if (e.target.value !== w.title) edit('title', e.target.value) }} /></label>
              <label>人数<select aria-label="人数" value={String(w.playerCount)} onChange={e => edit('players', e.target.value)}>{[4, 5, 6].map(n => <option key={n}>{n}</option>)}</select></label>
            </fieldset>
          )}

          {w.step === 'Groups' && (
            <fieldset disabled={disabled}>
              <table className="fy-table">
                <thead>
                  <tr><th>材料</th><th>页数</th><th>归类</th></tr>
                </thead>
                <tbody>
                  {w.groups.map((g, i) => (
                    <tr key={i}>
                      <td>{g.name}</td>
                      <td>{g.pageCount}</td>
                      <td>
                        <Choice
                          label={'分类 ' + (i + 1)}
                          value={g.kind}
                          onChange={v => edit('group-kind', v, i)}
                          options={(g.options ?? []).map(o => ({ value: o.value, label: o.label }))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </fieldset>
          )}

          {w.step === 'Flow' && (
            <fieldset disabled={disabled}>
              {w.hasBlankFiles && <label><input type="checkbox" checked={w.blankFilesConfirmed ?? false} onChange={e => edit('blank-confirm', String(e.target.checked))} />确认未识别文件为空白或插图</label>}
              {(w.layers ?? []).map((p, i) => (
                <label key={i}>{p.label}<select aria-label={'分层 ' + (i + 1)} value={p.value} onChange={e => edit('layer', e.target.value, i)}>{p.options.map(o => <option key={o}>{o}</option>)}</select></label>
              ))}
              <details><summary>起草依据页</summary>{(w.draftPages ?? []).map((p, i) => <label key={i}><input type="checkbox" checked={p.checked} onChange={e => edit('draft-page', String(e.target.checked), i)} />{p.label}</label>)}</details>
              {w.flow.map((step, i) => (
                <section className="production-wizard-row" key={i}>
                  <label>环节 {i + 1} 标题<Input key={step.title} defaultValue={step.editable ? step.title : ''} maxLength={256} onBlur={e => { if (e.target.value !== (step.editable ? step.title : '')) edit('flow-title', e.target.value, i) }} /></label>
                  <label>类别<select value={step.kind} onChange={e => edit('flow-kind', e.target.value, i)}>{(step.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
                  {!step.editable && <p role="alert">{step.hint}</p>}
                  <label>提示<Textarea key={step.hint} defaultValue={step.editable ? step.hint : ''} maxLength={4096} onBlur={e => { if (e.target.value !== (step.editable ? step.hint : '')) edit('flow-hint', e.target.value, i) }} /></label>
                  {step.conditionsRemoved && <p role="alert">条件需要重新确认</p>}
                  <label>条件（每行一条）<Textarea key={step.conditions} defaultValue={step.conditions ?? ''} maxLength={4096} onBlur={e => { if (e.target.value !== (step.conditions ?? '')) edit('flow-conditions', e.target.value, i) }} /></label>
                  {(step.materials ?? []).map((m, j) => <label key={j}><input type="checkbox" checked={m.checked} onChange={e => edit('flow-material', String(e.target.checked), i, j)} />{m.label}</label>)}
                  <div className="production-action-strip">
                    <Button type="button" variant="outline" size="sm" disabled={i === 0} onClick={() => edit('flow-move', 'up', i)}>上移</Button>
                    <Button type="button" variant="outline" size="sm" disabled={i === w.flow.length - 1} onClick={() => edit('flow-move', 'down', i)}>下移</Button>
                    <Button type="button" variant="outline" size="sm" disabled={!step.canDelete} onClick={() => edit('flow-delete', '', i)}>删除环节</Button>
                  </div>
                </section>
              ))}
            </fieldset>
          )}

          {w.step === 'Done' && (
            <fieldset disabled={disabled}>
              {(w.cards ?? []).map((g, i) => (
                <section className="production-wizard-row" key={i}>
                  <h3>{g.name}</h3>
                  <label><input type="checkbox" checked={g.requiresGrant} onChange={e => edit('card-grant', String(e.target.checked), i)} />按角色领取</label>
                  <label><input type="checkbox" checked={g.flipped} onChange={e => edit('card-flip', String(e.target.checked), i)} />翻转版面</label>
                  {g.sheets.map((s, j) => (
                    <section className="production-wizard-row" key={j}>
                      <h4>{s.name}</h4>
                      <label>行数<select value={s.rows} onChange={e => edit('card-rows', e.target.value, i, j)}>{Array.from({ length: 8 }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>
                      <label>列数<select value={s.columns} onChange={e => edit('card-columns', e.target.value, i, j)}>{Array.from({ length: 8 }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>
                      {s.hasFace && <label><input type="checkbox" checked={s.mirrored} onChange={e => edit('card-mirror', String(e.target.checked), i, j)} />左右镜像</label>}
                      {s.cells.map((c, k) => (
                        <div key={k} className="production-action-strip">
                          <label><input type="checkbox" checked={c.present} onChange={e => edit('card-present', String(e.target.checked), i, j, k)} />{c.label}</label>
                          {g.requiresGrant && c.present && (
                            <select aria-label={'领取者 ' + c.label} value={c.recipient} onChange={e => edit('card-recipient', e.target.value, i, j, k)}>
                              {g.roles.map(role => <option key={role}>{role}</option>)}
                            </select>
                          )}
                        </div>
                      ))}
                    </section>
                  ))}
                </section>
              ))}
            </fieldset>
          )}
        </section>

        <aside className={'fy-wiz-side fy-glass' + (w.step === 'Extracting' ? ' fy-extract-side' + (extractionSettled ? ' is-done' : '') : '')} aria-label="导入摘要" data-testid="extraction-side">
          {w.step === 'Extracting' ? (
            <>
              <div className="fy-extract-meta"><span>{w.title || '新剧本'}</span><span>{w.playerCount} 人</span></div>
              <div className={'fy-extract-cover cover' + (extractionSettled ? ' is-done' : '')} style={{ '--h': `${extractionPct}%` } as CSSProperties}>
                <i aria-hidden="true" />
                <b data-testid="extraction-cover-title">{w.title || '新剧本'}</b>
              </div>
              <div className="fy-extract-percent" data-testid="extraction-pct">{extractionPct}%</div>
              {w.readiness && <div className="fy-extract-warn" data-testid="extraction-warn">{w.readiness}</div>}
            </>
          ) : (
            <>
              <h3>
                <span>{w.title || '新剧本'}</span>
                <span>{w.playerCount} 人</span>
              </h3>
              <div className="fy-prog"><b style={{ width: `${progressPct}%` }} /></div>
              <div className="fy-thumbs">
                {Array.from({ length: 6 }, (_, i) => {
                  const g = w.groups[i]
                  return <i key={i}>{g ? `${g.pageCount}p` : ''}</i>
                })}
              </div>
              {w.readiness && <div className="fy-wiz-todo">{w.readiness}</div>}
            </>
          )}
        </aside>
      </div>

      <footer className={'fy-wiz-foot' + (w.step === 'Extracting' ? ' is-extracting' : '')}>
        <div>
          {backAction && isEmptyCommand(backAction.command) && (
            <Button variant="outline" data-testid="wizard-prev" disabled={!backAction.enabled} onClick={() => void run({ command: 'wizard.back', payload: {} })}>
              <ArrowLeft size={15} />
              上一步
            </Button>
          )}
        </div>
        <div>
          {nextAction && isEmptyCommand(nextAction.command) && (
            <Button className={w.step === 'Extracting' ? `fy-extract-next${extractionSettled && nextAction.enabled ? ' is-ready' : ''}` : undefined} data-testid="wizard-next" disabled={!nextAction.enabled} onClick={() => void run({ command: 'wizard.next', payload: {} })}>
              {nextStepTitle ? `下一步 · ${nextStepTitle}` : '下一步'}
              <ArrowRight size={15} />
            </Button>
          )}
          {!nextAction && finishAction && isEmptyCommand(finishAction.command) && (
            <Button disabled={!finishAction.enabled} onClick={() => void run({ command: 'wizard.finish', payload: {} })}>
              {finishAction.label}
              <Check size={15} />
            </Button>
          )}
        </div>
      </footer>
    </div>
  )
}

export function ProductionShell({ adapter }: { adapter: WebView2Adapter }) {
  const [failedPairKey,setFailedPairKey] = useState('')
  const state = useSyncExternalStore(adapter.subscribeShell, adapter.getShellState, adapter.getShellState)
  const keyboardInset = useKeyboardInset()
  const keyboardOpen = keyboardInset > 0
  const [error, setError] = useState('')
  const [errorRetry, setErrorRetry] = useState<(() => void) | null>(null)
  const clearError = useCallback(() => {
    setError('')
    setErrorRetry(null)
  }, [])
  const [optimisticPage, setOptimisticPage] = useState<PcShellSnapshot['page'] | null>(null)
  const [optimisticLight, setOptimisticLight] = useState<boolean | null>(null)
  const themeRequestRef = useRef(0)
  const [logOpen, setLogOpen] = useState(false)
  const logTriggerRef = useRef<HTMLButtonElement | null>(null)
  const prevLogOpenRef = useRef(false)
  const handleCloseLog = useCallback(() => setLogOpen(false), [])
  useEffect(() => {
    if (prevLogOpenRef.current && !logOpen) {
      const target = logTriggerRef.current ?? document.querySelector<HTMLButtonElement>('[data-testid="v3-host"] button[aria-label="本局记录"]')
      target?.focus({ preventScroll: true })
    }
    prevLogOpenRef.current = logOpen
  }, [logOpen])
  const [stageControlOpen, setStageControlOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  // 弹层（扫码弹窗 / 剧本详情侧板 / 出处预览）挂在 app 外壳内，与设计稿的舞台层级一致；
  // 挂载前为 null，回落 document.body。
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null)
  // 首帧还没有 state，外壳 div 不渲染，所以用回调 ref（不是 mount effect）挂弹层宿主。
  const shellRef = useCallback((node: HTMLDivElement | null) => { setOverlayHost(current => (current === node ? current : node)) }, [])
  const [qrCopied, setQrCopied] = useState(false)
  const [pairView, setPairView] = useState<'seats' | 'address'>('seats')
  const [pairAddress, setPairAddress] = useState(state?.tablet?.selectedAddress ?? state?.tablet?.localUrl ?? '')
  const [pairAddressError, setPairAddressError] = useState<string | null>(null)
  const [pinPanelPref, setPinPanelPref] = useState<boolean | null>(null)
  const [ov0Scale, setOv0Scale] = useState(1)
  const qrCopiedTimerRef = useRef<number | null>(null)
  const [modelOverride, setModelOverride] = useState('')
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const modelMenuRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!modelMenuOpen) return
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) setModelMenuOpen(false)
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      setModelMenuOpen(false)
      modelMenuRef.current?.querySelector<HTMLButtonElement>('[data-testid="composer-model-pill"], button[aria-haspopup]')?.focus()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [modelMenuOpen])
  const [effort, setEffort] = useState<'default' | 'low' | 'medium' | 'high' | 'xhigh'>('default')
  const [effortManuallySelected, setEffortManuallySelected] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(isUiSoundEnabled)
  const [narrationSize, setNarrationSize] = useNarrationSize()
  const narrowDrawer = useMediaQuery('(max-width: 1100px)')
  const compactTopbar = useMediaQuery('(max-width: 680px)')
  const appReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const prevHostPage = useRef<PcShellSnapshot['page'] | null>(null)
  const spaceHeldRef = useRef(false)
  const pendingStopRef = useRef(false)
  const isListeningRef = useRef(false)
  isListeningRef.current = !!state?.host.isListening
  const prevInActiveHostRef = useRef(false)
  const prevHasSessionRef = useRef(state?.session.hasSession ?? false)
  const enteredFromEmpty = !!state?.session.hasSession && !prevHasSessionRef.current
  const zoomTargetRef = useRef(state?.setup.zoom ?? 1)
  const runRef = useRef<Run | null>(null)

  useEffect(() => {
    if (state) prevHasSessionRef.current = state.session.hasSession
  }, [state])

  const setupZoom = state?.setup.zoom
  useEffect(() => {
    if (setupZoom !== undefined) zoomTargetRef.current = setupZoom
  }, [setupZoom])

  const [bootError,setBootError]=useState('')
  const connectShell=useCallback(()=>{
    setBootError('')
    void adapter.readShellState().catch((err: unknown)=>{
      if(!adapter.getShellState()){
        const detail = err instanceof Error ? err.message.trim() : typeof err === 'string' ? err.trim() : ''
        setBootError(detail ? `未连上主持服务（${detail}）。` : '未连上主持服务，请重试。')
      }
    })
  },[adapter])
  useEffect(()=>{
    connectShell()
    return ()=>adapter.dispose()
  },[adapter,connectShell])

  useEffect(() => {
    if (qrOpen) {
      setPairView('seats')
      setPinPanelPref(null)
    }
  }, [qrOpen])

  useLayoutEffect(() => {
    if (!qrOpen) return
    const updateScale = () => {
      const next = Math.min(window.innerWidth / 1600, window.innerHeight / 860)
      setOv0Scale(Number.isFinite(next) && next > 0 ? next : 1)
    }
    updateScale()
    window.addEventListener('resize', updateScale)
    return () => window.removeEventListener('resize', updateScale)
  }, [qrOpen])

  useEffect(() => {
    setModelOverride('')
    setEffort('default')
    setEffortManuallySelected(false)
  }, [state?.setup.modelId])

  const shellPaused = state?.session.state === 'Paused'
  const [pauseRevealing, setPauseRevealing] = useState(false)
  const pauseWasActiveRef = useRef(shellPaused)
  const prevPauseSessionIdRef = useRef(state?.session.sessionId ?? null)
  useEffect(() => {
    const curSessionId = state?.session.sessionId ?? null
    const sameSession = curSessionId === prevPauseSessionIdRef.current
    prevPauseSessionIdRef.current = curSessionId
    const wasPaused = pauseWasActiveRef.current
    pauseWasActiveRef.current = shellPaused
    if (!sameSession || (optimisticPage ?? state?.page) !== 'host') {
      setPauseRevealing(false)
      return
    }
    if (shellPaused) {
      setPauseRevealing(false)
    } else if (wasPaused && !appReducedMotion) {
      setPauseRevealing(true)
    }
  }, [shellPaused, state?.session.sessionId, state?.page, optimisticPage, appReducedMotion])
  useEffect(() => {
    if (!pauseRevealing) return
    const timer = window.setTimeout(() => setPauseRevealing(false), 1150)
    return () => window.clearTimeout(timer)
  }, [pauseRevealing])

  useEffect(() => () => {
    if (qrCopiedTimerRef.current !== null) window.clearTimeout(qrCopiedTimerRef.current)
  }, [])

  useEffect(() => {
    const address = state?.tablet?.selectedAddress ?? state?.tablet?.localUrl
    if (address) setPairAddress(address)
  }, [state?.tablet?.selectedAddress, state?.tablet?.localUrl])

  useEffect(() => {
    if (!state) return
    if (optimisticPage && (state.page === optimisticPage || (prevHostPage.current !== null && state.page !== prevHostPage.current && state.page === 'wizard'))) {
      setOptimisticPage(null)
    }
    prevHostPage.current = state.page
    if (optimisticLight !== null && state.setup.lightTheme === optimisticLight) {
      setOptimisticLight(null)
    }
  }, [state, optimisticPage, optimisticLight])

  // 书架挂载即读列表；等宿主确认已回库，避免用设置页的旧状态抢读。
  const waitingForLibrary = optimisticPage === 'library' && state?.page !== 'library'
  const effectivePage = (waitingForLibrary ? state?.page : optimisticPage) ?? state?.page ?? 'library'
  const effectiveLight = optimisticLight ?? state?.setup.lightTheme ?? false
  const experience = state?.setup.experienceJson
  // 公开色板有固定尺寸。对比其值而非快照引用，避免每条对话重新应用全站主题。
  const paletteKey = effectivePage === 'host' && state?.page === 'host' && state.session.hasSession
    ? JSON.stringify(state.session.paletteOverrides) : undefined
  useLayoutEffect(() => applyPack(document.documentElement, experience, effectiveLight,
    paletteKey ? JSON.parse(paletteKey) : undefined), [experience, effectiveLight, paletteKey])
  const isP2Wizard = effectivePage === 'wizard' && !!state?.wizard && ['Folder','Groups','Extracting','Extract','Flow','Done'].includes(state.wizard.step)
  const [truthConsole, setTruthConsole] = useState(false)
  const inActiveHost = !!state && effectivePage === 'host' && state.session.hasSession && state.session.state !== 'Prepared'
  const launchScreen = !!state && state.session.hasSession && state.session.state !== 'Prepared'
    && state.session.phases.find(phase => phase.isCurrent)?.number === 1 && !state.session.sessionClockRunning && state.session.label === '0:00' && !state.host.countdownStatus
  const showBackdropControl = !!(state && inActiveHost && !launchScreen && publicHostBackdropHash(state))
  const showTruthTopbarReturn = !!(state && inActiveHost && !launchScreen && state.session.revealedText?.trim() && !truthConsole)
  const isV3HostStage = Boolean(state && inActiveHost && !launchScreen && !showTruthTopbarReturn)
  const isV3Library = Boolean(state && effectivePage === 'library')
  const isV3FullPage = isV3HostStage || isV3Library
  const hasControls = !!state && hasStageControlContent(state)
  const showStageControlTrigger = inActiveHost && hasControls && narrowDrawer
  const showNarrowDrawerHandle = inActiveHost && hasControls && narrowDrawer && !logOpen
  const narrowDrawerBarClass = showNarrowDrawerHandle
    ? ` is-narrow-drawer${stageControlOpen ? ' drawer-open' : ''}`
    : ''

  if (state && typeof document !== 'undefined') {
    const nextTheme = effectiveLight ? 'light' : 'dark'
    if (document.documentElement.dataset.theme !== nextTheme) {
      document.documentElement.dataset.theme = nextTheme
    }
  }

  useLayoutEffect(() => {
    if (state) document.documentElement.dataset.theme = effectiveLight ? 'light' : 'dark'
  }, [state, effectiveLight])

  const openQrModal = useCallback(() => {
    setPairAddressError(null)
    setQrOpen(true)
  }, [])
  const { isPending: isShellPending, fireLocked: fireShellLocked } = usePendingActions()

  const checkMineruReadiness = useMemo(
    () => typeof adapter.checkMineruReadiness === 'function' ? () => adapter.checkMineruReadiness() : undefined,
    [adapter],
  )

  const run: Run = useCallback(async request => {
    clearError()
    try {
      const res: unknown = await adapter.command(request)
      if (res && typeof res === 'object' && 'accepted' in res && (res as { accepted?: boolean }).accepted === false) {
        return false
      }
      return true
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : ''
      if (msg === 'context-changed') {
        const readable = request.command === 'session.advance'
          ? '状态已更新，请核对当前环节。如果还没推进，再点一次。'
          : '状态已更新，请核对当前状态后再重试。'
        setError(readable)
        setErrorRetry(() => () => { void runRef.current?.(request) })
        return false
      }
      const readable = msg === 'timeout'
        ? '宿主响应超时，请稍后再试。'
        : msg === 'host-rejected'
          ? '当前状态暂不允许该操作（请检查模型/音色或忙碌状态）。'
          : msg === 'transport-failed' || msg === 'disposed'
            ? '桌面宿主连接已断开，请重试或重新打开软件。'
            : msg === 'capacity'
              ? '操作过于频繁，请稍候再试。'
              : msg === 'invalid-response'
                ? '宿主返回数据格式异常，请稍后再试。'
                : '刚才的操作没有生效，请再试一次。'
      setError(readable)
      setErrorRetry(() => () => { void runRef.current?.(request) })
      return false
    }
  }, [adapter, clearError])

  useEffect(() => {
    runRef.current = run
  }, [run])

  useEffect(() => {
    if (state?.host.isListening && pendingStopRef.current) {
      pendingStopRef.current = false
      void run({ command: 'voice.toggle', payload: {} })
    }
  }, [state?.host.isListening, run])

  useEffect(() => {
    const wasInActiveHost = prevInActiveHostRef.current
    prevInActiveHostRef.current = inActiveHost
    if (wasInActiveHost && !inActiveHost) {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false
        if (isListeningRef.current) {
          pendingStopRef.current = false
          void run({ command: 'voice.toggle', payload: {} })
        } else {
          pendingStopRef.current = true
        }
      } else if (isListeningRef.current) {
        pendingStopRef.current = false
        void run({ command: 'voice.toggle', payload: {} })
      }
    }
  }, [inActiveHost, run])

  useEffect(() => {
    // 窄窗即使没有可授权设备，也始终保留计时与本环指引。
    if (!showStageControlTrigger && !showNarrowDrawerHandle && stageControlOpen && !(inActiveHost && narrowDrawer && !logOpen)) {
      setStageControlOpen(false)
    }
  }, [showStageControlTrigger, showNarrowDrawerHandle, stageControlOpen, inActiveHost, narrowDrawer, logOpen])

  const isV2PilotPage = isP2Wizard || effectivePage === 'library' || effectivePage === 'settings' || effectivePage === 'host'
  const documentTitle = effectivePage === 'library'
    ? '剧本库'
    : effectivePage === 'settings'
      ? '设置'
      : effectivePage === 'wizard'
        ? '导入剧本'
        : state?.session.hasSession && state.session.title
          ? `主持 · ${state.session.title}`
          : '主持'
  useDocumentTitle(documentTitle)

  const restartRoster = state?.tablet?.seats ?? []
  const restartSeatedCount = state?.session.seatedCount
    ?? (restartRoster.length ? restartRoster.filter(s => s.joined).length : state?.tablet?.joinedRoles.length ?? 0)
  const [keepSeatsOnRestart, setKeepSeatsOnRestart] = useState(false)
  const prevRestartWarningRef = useRef(false)
  const hasRestartWarning = Boolean(state?.session.restartWarning)
  useEffect(() => {
    if (hasRestartWarning && !prevRestartWarningRef.current) {
      setKeepSeatsOnRestart(restartSeatedCount > 0)
    }
    prevRestartWarningRef.current = hasRestartWarning
  }, [hasRestartWarning, restartSeatedCount])
  const palettePair = readPack(experience)?.themes ?? readPalette(state?.session.paletteOverrides)
  const palette = palettePair?.[effectiveLight ? 'light' : 'dark']
  const stageTone = isV2PilotPage && effectivePage === 'host' && state?.session.hasSession && palette ? {
    ...paletteVariables(palette),
    '--pop': palette.panel,
    '--veil': hexToRgbTuple(palette.bg) ?? (effectiveLight ? '235,232,225' : '9,12,11'),
    '--acc': palette.brass,
    '--on': palette.onBrass,
  } as CSSProperties : undefined
  const compactView = narrowDrawer && effectivePage === 'host'
  const tabletAddrAvailable = Boolean(state?.tablet?.selectedAddress || state?.tablet?.localUrl)
  const tabletDialogAvailable = Boolean(
    state?.tablet?.running && (state.tablet.qrCodeDataUrl || (isV2PilotPage && tabletAddrAvailable))
  )

  useEffect(() => {
    if (!tabletDialogAvailable) {
      setQrOpen(false)
    }
  }, [tabletDialogAvailable])

  useEffect(() => {
    if (effectivePage !== 'host') {
      setModelMenuOpen(false)
      setStageControlOpen(false)
      setLogOpen(false)
    }
  }, [effectivePage])

  useEffect(() => {
    setLogOpen(false)
    setStageControlOpen(false)
    setModelMenuOpen(false)
  }, [state?.session.sessionId])

  useEffect(() => {
    if (!state?.session.hasSession || state?.session.state === 'Prepared') {
      setLogOpen(false)
    }
  }, [state?.session.hasSession, state?.session.state])

  useEffect(() => {
    if (!state) return
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      let nextZoom: number | null = null
      if (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        nextZoom = Math.min(2, Math.round((zoomTargetRef.current + 0.1) * 10) / 10)
      } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        nextZoom = Math.max(0.8, Math.round((zoomTargetRef.current - 0.1) * 10) / 10)
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        nextZoom = 1
      }
      if (nextZoom === null) return
      e.preventDefault()
      zoomTargetRef.current = nextZoom
      void run({ command: 'window.zoom', payload: { zoom: nextZoom } })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, run])

  function isHeaderInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element &&
      !!target.closest('button, a, input, select, textarea, [role="button"], [data-slot="select-trigger"], .win, .nav-button')
  }
  function handleHeaderMouseDown(e: MouseEvent<HTMLElement>) {
    if (e.button !== 0 || e.detail > 1) return
    if (isHeaderInteractiveTarget(e.target)) return
    void run({ command: 'window.drag', payload: {} })
  }
  function handleHeaderDoubleClick(e: MouseEvent<HTMLElement>) {
    if (isHeaderInteractiveTarget(e.target)) return
    void run({ command: 'window.maximize', payload: {} })
  }
  function handleAppPointerDown(event: PointerEvent<HTMLDivElement>) {
    const target = event.target
    if (!(target instanceof Element) || target.closest('[data-sound-skip]')) return
    if (target.closest('button:not(:disabled), [role="button"], .fy-book, .fy-card')) playUiSound('tap')
  }
  function toggleUiSound() {
    const next = !soundEnabled
    setUiSoundEnabled(next)
    setSoundEnabled(next)
    if (next) playUiSound('done')
  }
  function copyTabletLink() {
    void run({ command: 'tablet.copy', payload: {} }).then(copied => {
      if (!copied) return
      setQrCopied(true)
      if (qrCopiedTimerRef.current !== null) window.clearTimeout(qrCopiedTimerRef.current)
      qrCopiedTimerRef.current = window.setTimeout(() => setQrCopied(false), 1400)
    })
  }
  function choosePairAddress(address: string, row: number) {
    const previous = state?.tablet?.selectedAddress ?? state?.tablet?.localUrl ?? ''
    setPairAddressError(null)
    setPairAddress(address)
    playUiSound('tap')
    void run({ command: 'tablet.edit', payload: { operation: 'address', row, column: 0, desired: true } }).then(saved => {
      if (!saved) {
        setPairAddress(previous)
        setPairAddressError('切换本机地址失败，请重试或检查平板服务状态。')
      }
    })
  }
  const [libraryResetNonce, setLibraryResetNonce] = useState(0)
  function navigate(id: 'library' | 'host' | 'settings') {
    setModelMenuOpen(false)
    setStageControlOpen(false)
    if (id === 'library') setLibraryResetNonce(n => n + 1)
    setOptimisticPage(id)
    void run({ command: ('nav.' + id) as 'nav.library' | 'nav.host' | 'nav.settings', payload: {} }).then(accepted => {
      if (!accepted) setOptimisticPage(null)
    })
  }
  const commitThemeChange = useCallback((lightTheme: boolean, save: () => Promise<boolean>, onRejected?: () => void) => {
    const requestId = ++themeRequestRef.current
    setOptimisticLight(lightTheme)
    void save().then(saved => {
      if (!saved && themeRequestRef.current === requestId) {
        setOptimisticLight(null)
        onRejected?.()
      }
    })
  }, [])

  function toggleTheme() {
    if (!state) return
    const next = !effectiveLight
    const s = state.setup
    if (!s.modelId || s.modelId === 'none' || !s.voiceId || s.voiceId === 'none') {
      commitThemeChange(next, () => run({ command: 'settings.theme', payload: { lightTheme: next } }))
      return
    }
    commitThemeChange(next, () => run({
      command: 'settings.save',
      payload: {
        modelId: s.modelId, voiceId: s.voiceId, autoRead: s.autoRead, lightTheme: next,
        zoom: s.zoom, contextTokens: s.contextTokens, chatWidth: s.chatWidth ?? 'Standard',
        motion: s.motion ?? true,
        ...(s.dictationMode ? { dictationMode: s.dictationMode } : {}),
        ...(s.dictationVadSilenceMs !== undefined ? { dictationVadSilenceMs: s.dictationVadSilenceMs } : {}),
        ...(s.dictationDevice?.trim() ? { dictationDevice: s.dictationDevice } : {}),
      }
    }))
  }

  if (!state) return <ProductionBoot keyboardOpen={keyboardOpen} run={run} error={bootError} onRetry={connectShell}/>

  const candidates = state.setup.models.filter(m => m.availability !== 'Unavailable')
  const model = modelOverride || state.setup.modelId
  const currentModelObj = candidates.find(m => m.id === model)
  const supported = currentModelObj?.supportedReasoningEfforts
  const selectedEffort = effortManuallySelected
    ? effort === 'default' || supported?.includes(effort) ? effort : 'default'
    : supported?.includes('medium') ? 'medium' : 'default'
  const effortStatus = !currentModelObj
    ? '选择已检测模型后再调整。'
    : supported == null
      ? '档位能力未知；本次使用宿主默认值。'
      : supported.length === 0
        ? '此模型没有可确认的可调档位；本次使用宿主默认值。'
        : ''
  const chooseEffort = (value: typeof effort) => {
    setEffort(value)
    setEffortManuallySelected(true)
  }
  const modelLabel = currentModelObj?.label || model || '未选模型'
  const effortIndex = ['default', 'low', 'medium', 'high', 'xhigh'].indexOf(selectedEffort)
  const pauseResumeAction = state.session.actions.find(a => a.command === 'session.pause-resume')
  const restartAction = state.session.actions.find(a => a.command === 'session.restart')
  const confirmRestart = state.session.actions.find(a => a.command === 'session.confirm-restart')
  const cancelRestart = state.session.actions.find(a => a.command === 'session.cancel-restart')
  const startAction = state.session.actions.find(a => a.command === 'session.start')
  const roster = state.tablet?.seats ?? []
  const pairKey = JSON.stringify(roster.map(s => [s.roleId,s.image]))
  const pairImages = seatImages(roster,failedPairKey === pairKey)
  const pairTotalSeats = roster.length || state.session.roleIds?.length || (state.tablet ? parseTotalSeats(state.tablet.summary, state.tablet.joinedRoles.length) : 0)
  const seatCount = roster.length ? roster.filter(s=>s.joined).length : state.tablet?.joinedRoles.length ?? 0
  const pairJoinedRoles = state.tablet?.joinedRoles ?? []
  const pairDevices = state.tablet?.devices ?? []
  const pairRequiresAdmin = roster.length > 0
    ? roster.some(s => s.joined) && !roster.some(s => s.joined && s.admin && s.online)
    : pairDevices.length > 0
      ? seatCount > 0 && !pairDevices.some(d => d.online && d.admin && (pairJoinedRoles.length === 0 || pairJoinedRoles.includes(d.roleName)))
      : state.tablet?.adminCount !== undefined
        ? seatCount > 0 && state.tablet.adminCount <= 0
        : false
  const pairCanStart = Boolean(startAction?.enabled) && !pairRequiresAdmin
  const pairReady = pairTotalSeats > 0 && seatCount >= pairTotalSeats
  const pairRoomCode = formatRoomCode(pairAddress)
  const seatNames = Array.from({ length: pairTotalSeats }, (_, index) => roster[index]?.name ?? state.session.roleIds?.[index] ?? (state.tablet?.roles?.length === pairTotalSeats ? state.tablet.roles[index]?.label : null) ?? seatRoleName(index))
  const seatDevices = new Map<string, string>()
  for (const device of pairDevices) seatDevices.set(device.roleName, device.label)
  const isPreparedHost = effectivePage === 'host' && state.session.state === 'Prepared'
  const showPairingStartCta = true
  const pairStartDisabled = !isPreparedHost || !pairCanStart || isShellPending('session.start')
  const seatHint = pairReady
    ? `${cnCount(seatCount)}位到齐，空着的座位可以开局后再加入`
    : '同一个 Wi-Fi，平板扫左边的码加入'

  const showPauseWorld = effectivePage === 'host' && (shellPaused || pauseRevealing)
  const navPage: string = effectivePage

  const motionAttr = (state.setup.motion === false || appReducedMotion) ? 'off' : 'on'
  const shellNode = (
      <div
        id={isV2PilotPage && !isV3FullPage ? 'dm-v2' : undefined}
        className={isV3FullPage ? 'app-shell' : isV2PilotPage ? 'app-shell' + (effectiveLight ? ' day' : '') + (compactView ? ' nw' : '') : 'app-shell fy-shell'}
        data-testid="production-app"
        style={stageTone}
        ref={shellRef}
        data-theme={effectiveLight ? 'light' : 'dark'}
        data-motion={motionAttr}
        onPointerDown={handleAppPointerDown}
        data-keyboard-open={keyboardOpen ? 'true' : undefined}
      >

        <SkipLink href="#main-content" />
        {isV3FullPage ? null : isV2PilotPage ? (
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <header className="top" data-testid="topbar" onMouseDown={handleHeaderMouseDown} onDoubleClick={handleHeaderDoubleClick}>
            <img className="logo" src={bootLogoUrl} alt="" />
            <nav className="v2-nav" aria-label="主导航" data-testid="topbar-nav">
              {([['library', '剧本库'], ['host', '主持'], ['settings', '设置']] as const).map(([id, label]) =>
                <button type="button" key={id} className={'nav' + (effectivePage === id ? ' on' : '')}
                  aria-current={effectivePage === id ? 'page' : undefined}
                  aria-busy={id === 'library' && waitingForLibrary}
                  disabled={(isP2Wizard && state.wizard?.busy) || (id === 'library' && waitingForLibrary)}
                  onClick={() => navigate(id)}>{label}</button>
              )}
            </nav>
            <span className="g live-identity" data-testid="topbar-timer">
              {effectivePage === 'host' && <>{state.session.title}{state.session.phaseTitle && <> · <strong>{state.session.phaseTitle}</strong></>}</>}
            </span>
            {effectivePage === 'library' && (
              <button type="button" className="rg"
                disabled={isShellPending('wizard.open')}
                aria-busy={isShellPending('wizard.open') || undefined}
                onClick={() => fireShellLocked('wizard.open', () => run({ command: 'wizard.open', payload: {} }))}>
                <span className="o"><V2Icon name="plus" /></span>导入剧本
              </button>
            )}
            {isP2Wizard && <button type="button" className="tx"
              disabled={!state.wizard?.actions.some(a=>a.command==='wizard.cancel' && a.enabled) || isShellPending('wizard.cancel')}
              aria-busy={isShellPending('wizard.cancel') || undefined}
              onClick={() => fireShellLocked('wizard.cancel', () => run({command:'wizard.cancel',payload:{}}))}>取消导入</button>}
            <div className="cap">
              {inActiveHost && !launchScreen && (
                <>
                  {showTruthTopbarReturn && (
                    <button
                      type="button"
                      className="ib"
                      data-testid="truth-return-host"
                      title="返回主持场控"
                      aria-label="返回主持场控"
                      onClick={() => setTruthConsole(true)}
                    >
                      <V2Icon name="back" />
                    </button>
                  )}
                  {showBackdropControl && (
                    <BackdropControl key={state.session.sessionId} />
                  )}
                  <button ref={logTriggerRef} type="button" className="ib" title="本局记录" aria-label="本局记录" aria-expanded={logOpen} onClick={() => setLogOpen(v => !v)}>
                    <V2Icon name="log" />
                  </button>
                  {pauseResumeAction && isEmptyCommand(pauseResumeAction.command) && (
                    <button type="button" className="ib" data-testid="topbar-pause-pill" aria-label={pauseResumeAction.label}
                      title={pauseResumeAction.label} disabled={!pauseResumeAction.enabled || isShellPending('session.pause-resume')}
                      aria-busy={isShellPending('session.pause-resume') || undefined}
                      onClick={() => fireShellLocked('session.pause-resume', () => run({ command: 'session.pause-resume', payload: {} }))}>
                      <V2Icon name={shellPaused ? 'play' : 'pause'} />
                    </button>
                  )}
                  {restartAction && isEmptyCommand(restartAction.command) && (
                    <button type="button" className="ib" title="重启本局" aria-label="重启本局" data-testid="topbar-restart-pill"
                      disabled={!restartAction.enabled || isShellPending('session.restart')}
                      aria-busy={isShellPending('session.restart') || undefined}
                      onClick={() => fireShellLocked('session.restart', () => run({ command: 'session.restart', payload: {} }))}>
                      <V2Icon name="re" />
                    </button>
                  )}
                </>
              )}
              {state.tablet && (
                <button type="button" className="ib" data-testid={effectivePage === 'library' ? 'library-connect-tablet' : 'host-connect-tablet'}
                  aria-label={tabletDialogAvailable ? '连接平板' : '开启平板服务'} title={tabletDialogAvailable ? '连接平板' : '开启平板服务'}
                  disabled={!tabletDialogAvailable && isShellPending('tablet.toggle')}
                  aria-busy={(!tabletDialogAvailable && isShellPending('tablet.toggle')) || undefined}
                  onClick={() => { if (tabletDialogAvailable) openQrModal(); else fireShellLocked('tablet.toggle', () => run({ command: 'tablet.toggle', payload: {} })) }}>
                  <V2Icon name="pad" />
                </button>
              )}
              <button type="button" className="ib" title="切换日夜" aria-label="切换主题" onClick={toggleTheme}><V2Icon name="sun" /></button>
            </div>
            <span className="win">
              <button type="button" aria-label="最小化" onClick={() => void run({ command: 'window.minimize', payload: {} })}><V2Icon name="min" /></button>
              <button type="button" aria-label="最大化或还原" onClick={() => void run({ command: 'window.maximize', payload: {} })}><V2Icon name="max" /></button>
              <button type="button" aria-label="关闭" onClick={() => void run({ command: 'window.close', payload: {} })}><V2Icon name="x" /></button>
            </span>
          </header>
        ) : !isP2Wizard && (
        <div className={'dg dg-local dg-bar' + narrowDrawerBarClass}>
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
        <header className="app-bar topbar main-wrap" data-testid="topbar" onMouseDown={handleHeaderMouseDown} onDoubleClick={handleHeaderDoubleClick}>
          <i className="logo" aria-hidden="true" />
          <nav className="app-nav" aria-label="主导航" data-testid="topbar-nav">
            {([
              { id: 'library', label: '剧本库' },
              { id: 'host', label: '主持' },
              { id: 'settings', label: '设置' }
            ] as const).map(({ id, label }) => {
              const active = navPage === id || (navPage === 'wizard' && id === 'library')
              return (
                <TopNavItem
                  key={id}
                  active={active}
                  aria-current={navPage === id ? 'page' : undefined}
                  onClick={() => navigate(id)}
                >
                  {label}
                </TopNavItem>
              )
            })}
          </nav>
          <span className="ctr" data-testid="topbar-timer">
            {state.session.hasSession && state.session.title ? (
              state.session.state === 'Prepared' ? (
                state.session.title
              ) : (() => {
                const activePhase = state.session.phases.find(p => p.isCurrent)
                const rawName = state.session.phaseTitle || activePhase?.title || ''
                const cleanName = phaseDisplayTitle(rawName)
                const phaseText = activePhase
                  ? `第${toCnNum(activePhase.number)}环${cleanName ? ` ${cleanName}` : ''}`
                  : cleanName
                return (
                  <>
                    {state.session.title}
                    {phaseText ? <> · <strong>{phaseText}</strong></> : null}
                    {' · '}
                    <span className="phase-clock" title="仅当前环节计时"><PhaseClockText session={state.session} /></span>
                  </>
                )
              })()
            ) : ''}
          </span>
          <div className="app-actions">
            {navPage === 'host' && (
              <>
                {state.session.hasSession && !launchScreen && showStageControlTrigger && (
                  <button
                    type="button"
                    className={'pill fy-pill' + (stageControlOpen ? ' on is-active' : '')}
                    aria-label="场控"
                    aria-expanded={stageControlOpen}
                    onClick={() => setStageControlOpen(v => !v)}
                  >
                    <SlidersHorizontal size={13} />
                    <span>场控</span>
                  </button>
                )}
                {showBackdropControl && (
                    <BackdropControl key={state.session.sessionId} />
                  )}
                {!launchScreen && pauseResumeAction && isEmptyCommand(pauseResumeAction.command) && (
                  <button
                    type="button"
                    className={'icon-btn press' + (shellPaused ? ' is-paused' : '')}
                    data-testid="topbar-pause-pill"
                    aria-label={pauseResumeAction.label}
                    title={pauseResumeAction.label}
                    disabled={!pauseResumeAction.enabled}
                    onClick={() => void run({ command: 'session.pause-resume', payload: {} })}
                  >
                    {shellPaused ? <Play size={11} fill="currentColor" aria-hidden="true" /> : <Pause size={11} fill="currentColor" aria-hidden="true" />}
                  </button>
                )}
                {!launchScreen && state.session.hasSession && state.session.state !== 'Prepared' && restartAction && isEmptyCommand(restartAction.command) && (
                  <button
                    type="button"
                    className="pill fy-pill"
                    data-testid="topbar-restart-pill"
                    aria-label="重启本局"
                    title="重启本局"
                    disabled={!restartAction.enabled}
                    onClick={() => void run({ command: 'session.restart', payload: {} })}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    {!compactTopbar && <span>重启本局</span>}
                  </button>
                )}
              </>
            )}


            {effectivePage === 'wizard' && (
              <button
                type="button"
                className="pill fy-pill"
                onClick={() => void run({ command: 'wizard.cancel', payload: {} })}
              >
                取消导入
              </button>
            )}

            {effectivePage === 'wizard' && state.tablet?.running && state.tablet.qrCodeDataUrl && (
              <button
                type="button"
                className="pill fy-pill"
                aria-label="平板扫码"
                onClick={() => setQrOpen(true)}
              >
                平板扫码
              </button>
            )}

              <button type="button" className="pill" aria-label="切换主题" title="切换主题" onClick={toggleTheme}>☼</button>

            <span className="win">
              <button type="button" aria-label="最小化" onClick={() => void run({ command: 'window.minimize', payload: {} })}>
                {'–'}
              </button>
              <button type="button" aria-label="最大化或还原" onClick={() => void run({ command: 'window.maximize', payload: {} })}>
                {'▢'}
              </button>
              <button type="button" className="window-close" aria-label="关闭" onClick={() => void run({ command: 'window.close', payload: {} })}>
                {'✕'}
              </button>
            </span>
          </div>
        </header>
        </div>
        )}

        {error && (
          <div className="production-error" role="alert" data-testid="production-error">
            <span>{error}</span>
            {errorRetry && (
              <button
                type="button"
                className="production-error-retry"
                onClick={() => {
                  const retry = errorRetry
                  clearError()
                  retry()
                }}
              >
                重试
              </button>
            )}
            <button type="button" className="production-error-close" aria-label="关闭错误提示" onClick={clearError}>
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className={isV2PilotPage ? 'v2-pc-stage' + (showPauseWorld ? ' is-paused' : '') + (showPauseWorld && pauseRevealing ? ' resumed' : '') : 'dg dg-local dg-pause-shell' + (showPauseWorld ? ' is-paused' : '') + (showPauseWorld && pauseRevealing ? ' resumed' : '')}>
        {showPauseWorld && (
          <section className="pause-ui" data-testid="pause-overlay" aria-label="本局已暂停">
            <div className="pause-mark" aria-hidden="true">
              <svg width="34" height="34" viewBox="0 0 36 36" fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round"><line x1="13" y1="9" x2="13" y2="27" /><line x1="23" y1="9" x2="23" y2="27" /></svg>
            </div>
            <div className="pause-label serif">已暂停</div>
            <button
              type="button"
              className="cta press pause-resume"
              aria-label="恢复本局"
              disabled={!pauseResumeAction?.enabled || isShellPending('session.pause-resume')}
              aria-busy={isShellPending('session.pause-resume') || undefined}
              onClick={() => fireShellLocked('session.pause-resume', () => run({ command: 'session.pause-resume', payload: {} }))}
            >
              恢复
            </button>
          </section>
        )}
        {showPauseWorld && pauseRevealing && <div className="restore-ring" aria-hidden="true" />}
        {/* 暂停时 live stage 会被裁切并禁用指针，确认条须与它同级。 */}
        {effectivePage === 'host' && state.session.restartWarning && (() => {
          const unsealedPagesCount = state.session.unsealedPagesCount ?? 0
          const messageCount = state.session.messageCount ?? state.host.messages.length
          return (
            <div className="fy-restart-bar fy-glass" role="alert" data-testid="restart-confirm-bar">
              <div className="fy-restart-summary">
                <p>{state.session.restartWarning}</p>
                <p className="fy-restart-counts" data-testid="restart-live-counts">
                  当前桌况：已入座 {restartSeatedCount} 位 · 已解封 {unsealedPagesCount} 页 · 对话 {messageCount} 条（重开前将先归档本局记录）
                </p>
                <div className="fy-restart-modes" role="group" aria-label="重开方式">
                  <button
                    type="button"
                    className={'fy-restart-mode' + (keepSeatsOnRestart ? ' on' : '')}
                    aria-pressed={keepSeatsOnRestart}
                    data-testid="restart-mode-keep-seats"
                    onClick={() => setKeepSeatsOnRestart(true)}
                  >
                    保留座位重玩
                  </button>
                  <button
                    type="button"
                    className={'fy-restart-mode' + (!keepSeatsOnRestart ? ' on' : '')}
                    aria-pressed={!keepSeatsOnRestart}
                    data-testid="restart-mode-full-reset"
                    onClick={() => setKeepSeatsOnRestart(false)}
                  >
                    完全重置清空座位
                  </button>
                </div>
              </div>
              <div className="fy-restart-acts">
                {cancelRestart && <ActionButton action={cancelRestart} run={run} variant="outline" size="sm" />}
                {confirmRestart && (
                  <HoldButton
                    tone="warning"
                    size="sm"
                    durationMs={REVERT_HOLD_MS}
                    data-testid="restart-confirm-hold"
                    disabled={!confirmRestart.enabled}
                    onHoldComplete={() => run({ command: 'session.confirm-restart', payload: { keepSeats: keepSeatsOnRestart } })}
                  >
                    {keepSeatsOnRestart ? '按住保留座位重开' : '按住完全重置'}
                  </HoldButton>
                )}
              </div>
            </div>
          )
        })()}
        <div className={isV2PilotPage ? 'v2-pc-stage v2-live-stage' + (showPauseWorld ? ' is-dimmed' : '') : 'world-live'} inert={showPauseWorld && !isV3HostStage} aria-hidden={(showPauseWorld && !isV3HostStage) || undefined}>
        <main
          id="main-content"
          tabIndex={-1}
          className={isV2PilotPage ? 'v2-pc-stage' : 'app-main'}
          style={isV3HostStage && keyboardInset > 0 ? { position: 'relative', height: `calc(100dvh - ${keyboardInset}px)` } : undefined}
        >
          {effectivePage === 'host' ? (
            <ProductionHost
              key={state.session.sessionId ?? 'empty'}
              state={state}
              run={run}
              logOpen={logOpen}
              onCloseLog={handleCloseLog}
              onToggleLog={() => setLogOpen(v => !v)}
              logTriggerRef={logTriggerRef}
              narrowDrawer={narrowDrawer}
              stageControlOpen={stageControlOpen}
              setStageControlOpen={setStageControlOpen}
              model={model}
              effort={selectedEffort}
              modelPicker={{
                candidates,
                model,
                modelLabel,
                selectedEffort,
                effortLabel: effortLabels[selectedEffort],
                effortStatus,
                effortIndex,
                supported: supported ?? [],
                menuOpen: modelMenuOpen,
                setMenuOpen: setModelMenuOpen,
                menuRef: modelMenuRef,
                onSelectModel: setModelOverride,
                onSelectEffort: chooseEffort,
              }}
              spaceHeldRef={spaceHeldRef}
              pendingStopRef={pendingStopRef}
              reducedMotion={appReducedMotion}
              pauseRevealing={pauseRevealing}
              enteredFromEmpty={enteredFromEmpty}
              qrOpen={qrOpen}
              onOpenQr={openQrModal}
              onToggleTablets={() => {
                if (tabletDialogAvailable) openQrModal()
                else fireShellLocked('tablet.toggle', () => run({ command: 'tablet.toggle', payload: {} }))
              }}
              tabletDialogAvailable={tabletDialogAvailable}
              onNavigate={navigate}
              onToggleTheme={toggleTheme}
              effectiveLight={effectiveLight}
              pauseResumeAction={pauseResumeAction}
              shellPaused={shellPaused}
              isShellPending={isShellPending}
              fireShellLocked={fireShellLocked}
              narrationSize={narrationSize}
              onNarrationSizeChange={setNarrationSize}
              truthConsole={truthConsole}
              setTruthConsole={setTruthConsole}
            />
          ) : effectivePage === 'settings' ? (
            <ProductionSettings
              effort={selectedEffort}
              onSelectEffort={chooseEffort}
              onOpenQr={tabletDialogAvailable ? openQrModal : undefined}
              state={state}
              run={run}
              effectiveLight={effectiveLight}
              onThemeChange={(light, save, onRejected) => commitThemeChange(light, save, onRejected)}
              soundEnabled={soundEnabled}
              onToggleUiSound={toggleUiSound}
              checkMineruReadiness={checkMineruReadiness}
            />
          ) : effectivePage === 'wizard' ? (
            isP2Wizard ? <ProductionWizardP2 state={state} run={run} sharedHeader onOpenQr={tabletDialogAvailable ? openQrModal : undefined} /> : <ProductionWizard state={state} run={run} />
          ) : (
            <ProductionLibrary
              adapter={adapter}
              run={run}
              lastSelectedPackageId={state.setup.lastSelectedPackageId}
              lightTheme={effectiveLight}
              resetDetailNonce={libraryResetNonce}
              importing={isShellPending('wizard.open') || Boolean(state.wizard?.busy)}
              activeSession={
                state.session.hasSession && (state.session.state === 'Playing' || state.session.state === 'Paused') && state.session.phaseTitle.trim()
                  ? {
                      title: state.session.title,
                      phaseTitle: state.session.phaseTitle.trim(),
                      onContinue: () => navigate('host'),
                      onRestart: restartAction?.enabled
                        // 确认窗在主持台上；先切页会让命令过期，所以收下后再切
                        ? () => fireShellLocked('session.restart', async () => {
                            const accepted = await run({ command: 'session.restart', payload: {} })
                            if (accepted) navigate('host')
                            return accepted
                          })
                        : undefined,
                    }
                  : null
              }
              top={{
                onPage: page => navigate(page),
                onTablets: () => {
                  if (tabletDialogAvailable) openQrModal()
                  else fireShellLocked('tablet.toggle', () => run({ command: 'tablet.toggle', payload: {} }))
                },
                onLight: toggleTheme,
                onWindow: command => { void run({ command, payload: {} }) },
              }}
            />
          )}
        </main>
        </div>
        </div>

        {tabletDialogAvailable && state.tablet && (() => {
          const isFirewallBlocked = state.tablet.firewall?.state === 'BlockedOrMissing' || state.tablet.firewall?.state === 'Error'
          const pinState = state.tablet.takeoverPin
          const pinOpen = pinPanelPref ?? Boolean(pinState?.isActive || pinState?.isLockedOut)
          const formattedPin = pinState?.activePin
            ? pinState.activePin.replace(/^(\d{3})(\d{3})$/, '$1 $2')
            : ''
          return (
            <Dialog open={qrOpen} onOpenChange={setQrOpen}>
              <DialogContent
                id={pairView === 'address' ? 'p5s1' : 'sD'}
                unstyled
                hideOverlay
                className={'ov0 fy-qr-ov0 is-' + pairView}
                showCloseButton={false}
                data-testid={pairView === 'address' ? 'network-pane' : 'pairing-pane'}
              >
                <DialogTitle className="sr-only">平板扫码连接</DialogTitle>
                <DialogDescription className="sr-only">用平板 App 扫描二维码连接本机局域网服务</DialogDescription>

                <div
                  className="fy-ov0-stage"
                  style={{ transform: `translate(-50%, -50%) scale(${ov0Scale})` }}
                >
                  <button
                    type="button"
                    className="ib fy-ov0-close"
                    aria-label="关闭平板扫码"
                    onClick={() => setQrOpen(false)}
                  >
                    <X size={24} strokeWidth={1.6} aria-hidden="true" />
                  </button>

                <div className="pair">
                  <div className={'qr fy-pair-qr' + (pairReady ? ' is-ready' : '')}>
                    {state.tablet.qrCodeDataUrl ? (
                      <TabletQrCard tablet={{ ...state.tablet, selectedAddress: pairAddress }} size={360} />
                    ) : pairAddress ? (
                      <div className="fy-qr-card">
                        <div className="fy-qr-frame" style={{ color: 'var(--v2-day-ink)' }}>
                          <QrCodeSvg value={pairAddress} className="fy-qr-img" quietZone={0} />
                        </div>
                      </div>
                    ) : (
                      <span className="fy-pair-qr-pending">暂无可用局域网地址</span>
                    )}
                    <P5QrGrid address={pairAddress} />
                  </div>

                  <div className="fy-ov0-right">
                    <div
                      className="cd1"
                      data-testid="pairing-room-code"
                      role="group"
                      aria-label={pairRoomCode ? `房间码 ${pairRoomCode}` : '房间码'}
                    >
                      <span className="fy-ov0-code">{pairRoomCode || '----'}</span>
                      <button
                        type="button"
                        className={'ib' + (qrCopied ? ' on' : '')}
                        aria-label={qrCopied ? '已复制' : '复制'}
                        title={pairAddress ? `复制连接地址 ${p5AddressHost(pairAddress)}` : '复制房间码'}
                        data-testid="pairing-copy"
                        onClick={copyTabletLink}
                      >
                        {qrCopied ? <Check size={22} strokeWidth={1.8} aria-hidden="true" /> : <Copy size={22} strokeWidth={1.6} aria-hidden="true" />}
                      </button>
                    </div>

                    <div className="fy-ov0-sr-meta">
                      <span className="fy-pair-count" data-testid="pairing-count">{seatCount} / {pairTotalSeats}</span>
                      <span className="fy-pair-hint" data-testid="pairing-hint">{seatHint}</span>
                    </div>

                    {pairView === 'address' ? (
                      <>
                        <div className="nic">
                          {(() => {
                            const items = resolvePairAddressItems(state.tablet)
                            const seenKinds = new Set<string>()
                            return items.map((item, index) => {
                              const label = addressKindLabel(item.kind, index)
                              const legacyIndex = state.tablet!.addresses?.indexOf(item.url) ?? -1
                              const rowIndex = legacyIndex >= 0 ? legacyIndex : index
                              const kindTestId = item.kind === 'wifi'
                                ? 'network-nic-wifi'
                                : item.kind === 'ethernet'
                                  ? 'network-nic-ethernet'
                                  : item.kind === 'virtual'
                                    ? 'network-nic-virtual'
                                    : undefined
                              const testId = kindTestId && !seenKinds.has(kindTestId) ? kindTestId : undefined
                              if (kindTestId) seenKinds.add(kindTestId)
                              return (
                                <button
                                  key={item.url}
                                  type="button"
                                  className={'p5-nic' + (pairAddress === item.url ? ' on sel' : '') + (item.kind === 'virtual' ? ' dim' : '')}
                                  data-testid={testId}
                                  onClick={() => choosePairAddress(item.url, rowIndex)}
                                  aria-pressed={pairAddress === item.url}
                                >
                                  <span>{label}</span>
                                  {item.recommended && <span className="fy-nic-rec">推荐</span>}
                                  {item.adapterName && <small className="fy-nic-adapter">{item.adapterName}</small>}
                                  <em>{p5AddressHost(item.url)}</em>
                                </button>
                              )
                            })
                          })()}
                        </div>

                        <div className="fy-nic-url-row" data-testid="pairing-url">
                          <code data-testid="pairing-url-value">http://{p5AddressHost(pairAddress)}</code>
                          <button type="button" className={'tx' + (qrCopied ? ' on' : '')} onClick={copyTabletLink}>
                            {qrCopied ? '已复制' : '复制地址'}
                          </button>
                        </div>

                        {pairAddressError && (
                          <p className="fy-pair-error" role="alert" data-testid="network-error">{pairAddressError}</p>
                        )}

                        {state.tablet.firewall && (
                          <div className="fw0" data-testid="network-firewall-panel">
                            <b
                              className={isFirewallBlocked ? 'w' : undefined}
                              data-testid="network-firewall-status"
                            >
                              {state.tablet.firewall.statusText || '等待检测'}
                            </b>
                            <button
                              type="button"
                              className="tx"
                              data-testid="network-firewall-check"
                              disabled={state.tablet.firewall.isBusy}
                              onClick={() => void run({ command: 'tablet.edit', payload: { operation: 'check-firewall', row: 0, column: 0, desired: true } })}
                            >
                              {state.tablet.firewall.isBusy ? '检测中' : '检测'}
                            </button>
                            {state.tablet.firewall.canConfigure && (
                              <button
                                type="button"
                                className="tx on"
                                data-testid="network-firewall-configure"
                                disabled={state.tablet.firewall.isBusy}
                                onClick={() => void run({ command: 'tablet.edit', payload: { operation: 'configure-firewall', row: 0, column: 0, desired: true } })}
                              >
                                一键放行
                              </button>
                            )}
                            {state.tablet.firewall.commandText && (
                              <button
                                type="button"
                                className="tx"
                                data-testid="network-firewall-copy"
                                onClick={() => {
                                  void run({ command: 'tablet.edit', payload: { operation: 'copy-firewall-command', row: 0, column: 0, desired: true } })
                                  if (state.tablet?.firewall?.commandText) {
                                    void navigator.clipboard?.writeText(state.tablet.firewall.commandText).catch(() => {})
                                  }
                                }}
                              >
                                复制命令
                              </button>
                            )}
                            <button
                              type="button"
                              className="tx"
                              data-testid="network-firewall-open-settings"
                              onClick={() => void run({ command: 'tablet.edit', payload: { operation: 'open-firewall-settings', row: 0, column: 0, desired: true } })}
                            >
                              系统设置
                            </button>
                          </div>
                        )}

                        <div className="fy-ov0-switch">
                          <button
                            type="button"
                            className="tx"
                            data-testid="network-back"
                            onClick={() => { setPairAddressError(null); setPairView('seats') }}
                          >
                            看谁连上了
                          </button>
                          <span className="p5-seat-dots fy-ov0-dots">
                            <span className="dots">{Array.from({ length: pairTotalSeats }, (_, index) => <i key={index} className={index < seatCount ? 'on' : ''} />)}</span>
                            <span>已连 {seatCount} / {pairTotalSeats}</span>
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="ho" data-testid="pairing-slots">
                          {seatNames.map((name, i) => {
                            const device = roster[i] ? roster[i].device : seatDevices.get(name)
                            const joined = roster[i]?.joined ?? state.tablet!.joinedRoles.includes(name)
                            return (
                              <div
                                key={roster[i]?.roleId ?? name}
                                className={'fy-pair-slot' + (joined ? ' is-on' : ' no')}
                                data-testid={`pairing-slot-${i + 1}`}
                                title={joined ? (device ? `${name} · ${device}` : `${name} · 已接入`) : `${name} · 未连接`}
                              >
                                <span className="fy-ho-av" aria-hidden="true">
                                  {pairImages[i]
                                    ? <img alt="" src={pairImages[i]} onError={roster[i]?.image ? () => setFailedPairKey(pairKey) : undefined} />
                                    : Array.from(name)[0]}
                                </span>
                                <span className="fy-ho-nm">{name}</span>
                              </div>
                            )
                          })}
                        </div>

                        <div className="fy-ov0-switch">
                          <button
                            type="button"
                            className="tx"
                            onClick={() => { setPairAddressError(null); setPairView('address') }}
                          >
                            换本机地址
                          </button>
                          {pinState && (
                            <button
                              type="button"
                              className={'tx' + (pinOpen ? ' on' : '')}
                              data-testid="pairing-takeover-toggle"
                              aria-pressed={pinOpen}
                              onClick={() => {
                                if (pinOpen) {
                                  setPinPanelPref(false)
                                } else {
                                  setPinPanelPref(true)
                                  if (!pinState.isActive && !pinState.isLockedOut) {
                                    void run({ command: 'tablet.edit', payload: { operation: 'generate-takeover-pin', row: 0, column: 0, desired: true } })
                                  }
                                }
                              }}
                            >
                              管理员接管码
                            </button>
                          )}
                        </div>

                        {pinState && pinOpen && (
                          <div className="pin0" role="region" data-testid="pairing-takeover-panel" aria-label="管理员接管码">
                            {pinState.isActive && formattedPin ? (
                              <b data-testid="pairing-takeover-pin">{formattedPin}</b>
                            ) : (
                              <small data-testid="pairing-takeover-status">{pinState.statusText}</small>
                            )}
                            {pinState.isActive && pinState.countdown && (
                              <small data-testid="pairing-takeover-countdown">剩余 {pinState.countdown}</small>
                            )}
                            <button
                              type="button"
                              className="tx"
                              data-testid="pairing-takeover-generate"
                              onClick={() => void run({ command: 'tablet.edit', payload: { operation: 'generate-takeover-pin', row: 0, column: 0, desired: true } })}
                            >
                              重新生成
                            </button>
                            {(pinState.isActive || pinState.isLockedOut) && (
                              <button
                                type="button"
                                className="tx"
                                data-testid="pairing-takeover-revoke"
                                onClick={() => {
                                  setPinPanelPref(false)
                                  void run({ command: 'tablet.edit', payload: { operation: 'revoke-takeover-pin', row: 0, column: 0, desired: false } })
                                }}
                              >
                                作废
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {pairView !== 'address' && isFirewallBlocked ? (
                  <p className="tip fwt" role="status" data-testid="pairing-firewall-warning">
                    <span>防火墙没放行，平板可能连不上</span>
                    {state.tablet.firewall?.canConfigure && (
                      <button
                        type="button"
                        className="tx on"
                        data-testid="pairing-firewall-configure"
                        disabled={state.tablet.firewall.isBusy}
                        onClick={() => void run({ command: 'tablet.edit', payload: { operation: 'configure-firewall', row: 0, column: 0, desired: true } })}
                      >
                        一键放行
                      </button>
                    )}
                    <button
                      type="button"
                      className="tx"
                      onClick={() => { setPairAddressError(null); setPairView('address') }}
                    >
                      网络
                    </button>
                  </p>
                ) : (
                  <p className="tip" data-testid="pairing-qr-hint">同一个 Wi-Fi，平板扫码加入</p>
                )}

                <div className="ft2">
                  {isPreparedHost && pairRequiresAdmin && (
                    <span className="fy-pair-admin-note" role="status" data-testid="pairing-admin-hint">
                      需至少一位在线管理员才能开局
                    </span>
                  )}
                  <button
                    type="button"
                    className="tx"
                    data-testid={pairView === 'address' ? 'network-done' : 'pairing-close'}
                    onClick={() => {
                      if (pairView === 'address') {
                        setPairAddressError(null)
                        setPairView('seats')
                      } else {
                        setQrOpen(false)
                      }
                    }}
                  >
                    完成
                  </button>
                  {showPairingStartCta && (
                    <button
                      type="button"
                      className={'cta' + (!pairStartDisabled ? ' is-ready' : '')}
                      data-testid="pairing-cta"
                      aria-label="开始本局"
                      disabled={pairStartDisabled}
                      aria-busy={isShellPending('session.start') || undefined}
                      onClick={() => {
                        if (isPreparedHost && pairCanStart && startAction && isEmptyCommand(startAction.command)) {
                          fireShellLocked('session.start', () =>
                            run({ command: 'session.start', payload: {} }).then(accepted => {
                              if (accepted) setQrOpen(false)
                              return accepted
                            }))
                        }
                      }}
                    >
                      开始
                    </button>
                  )}
                </div>
                </div>
              </DialogContent>
            </Dialog>
          )
        })()}
      </div>
  )

  return (
    <OverlayRootProvider value={overlayHost}>
    <TooltipProvider>
      {isV2PilotPage ? (
        <div
          className={'v2-viewport-frame' + (effectiveLight ? ' day' : '')}
          style={stageTone}
          data-theme={effectiveLight ? 'light' : 'dark'}
          data-motion={motionAttr}
        >
          {shellNode}
        </div>
      ) : shellNode}
    </TooltipProvider>
    </OverlayRootProvider>
  )
}
