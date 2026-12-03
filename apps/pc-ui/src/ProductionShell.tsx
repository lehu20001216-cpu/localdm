import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, MutableRefObject } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, Copy, Info, Lightbulb, Maximize2,
  Mic, Minus, Moon, MoreHorizontal, Plus, QrCode, RotateCw, SlidersHorizontal, Square, Sun, Tablet, Volume2, X
} from 'lucide-react'
import { Button, Choice, Hint, Status, Toggle } from './components/ui'
import { AudioProgressPill } from './AudioProgressPill'
import { Input } from './components/primitives/input'
import { Textarea } from './components/primitives/textarea'
import { ScrollArea } from './components/primitives/scroll-area'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './components/primitives/dialog'
import { Sheet as PrimitiveSheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from './components/primitives/sheet'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger
} from './components/primitives/dropdown-menu'
import { TooltipProvider } from './components/primitives/tooltip'
import logoUrl from './assets/paletale.ico?url'
import { LibraryPreview } from './LibraryPreview'
import type { PreviewTab } from './LibraryPreview'
import { groupPhases } from './phase-groups'
import { isEmptyCommand } from './pc-shell-contract'
import type { PcAction, PcActionRequest, PcShellSnapshot, PcSettingsInput, PcWizardEdit } from './pc-shell-contract'
import type { PcIntroSource, PcLibraryIntroReview, PcLibraryPreview, PcLibraryRow, WebView2Adapter } from './webview2-adapter'
import {
  libraryRowKey,
  pickPersistedSelection,
  readLocalLastPlayed,
  readPersistedSelection,
  recordLocalLastPlayed,
  resolveShelfGridMove,
  sortShelfRows,
  writePersistedSelection
} from './shelf-layout'

type Run = (request: PcActionRequest) => Promise<boolean>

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

function hasStageControlContent(state: PcShellSnapshot): boolean {
  const session = state.session
  if (!session.hasSession || session.state === 'Prepared') return false
  const actions = session.actions
  const hasAnyAction = actions.some(a =>
    a.command === 'session.release' ||
    a.command === 'session.reveal' ||
    a.command === 'session.complete' ||
    a.command === 'session.vote' ||
    a.command === 'session.dispatch-private-audio' ||
    a.command === 'session.restart'
  )
  return (
    !!state.tablet ||
    (session.submissionProgress?.length ?? 0) > 0 ||
    session.pendingMaterials.length > 0 ||
    session.releasedMaterials.length > 0 ||
    !!session.guidance ||
    session.conditions.length > 0 ||
    hasAnyAction ||
    !!session.privateAudio ||
    (!session.statusIsSuccess && !!session.status)
  )
}

const cnNumerals = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
function toCnNum(n: number): string {
  return cnNumerals[n - 1] ?? String(n)
}

function cleanModelLabel(label: string) {
  return label.replace(/（(?:当前选择，|上次发现，)?未验证）/g, '').trim()
}

const effortShortLabels: Record<'default' | 'low' | 'medium' | 'high' | 'xhigh', string> = {
  default: '',
  low: '快',
  medium: '均',
  high: '深',
  xhigh: '极'
}

const effortLabels: Record<'default' | 'low' | 'medium' | 'high' | 'xhigh', string> = {
  default: '默认',
  low: '快速',
  medium: '均衡',
  high: '深度',
  xhigh: '极深'
}

function isPlayerAuthor(author: string) {
  return author === '玩家' || author === '主持人'
}

function isEventAuthor(author: string) {
  return author === ''
}

function isHostAuthor(author: string) {
  return !isPlayerAuthor(author) && !isEventAuthor(author)
}

function resolveSentenceRange(text: string, start: number | null | undefined, sentence: string | null | undefined) {
  if (!sentence) return null
  const startIndex = typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 && text.startsWith(sentence, start)
    ? start
    : text.indexOf(sentence)
  if (startIndex < 0) return null
  return { before: text.slice(0, startIndex), current: text.slice(startIndex, startIndex + sentence.length), after: text.slice(startIndex + sentence.length) }
}

function parseTotalSeats(summary: string, joinedCount: number): number {
  const m = summary.match(/\d+\s*\/\s*(\d+)/)
  if (m) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n >= joinedCount) return n
  }
  return joinedCount
}

const BOOK_TONE_COUNT = 6

export function bookToneIndex(title: string): number {
  let hash = 0
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) >>> 0
  return hash % BOOK_TONE_COUNT
}

function bookCoverMode(row: PcLibraryRow): 'image' | 'accent' | 'tone' {
  if (row.coverUrl) return 'image'
  if (row.accentColor) return 'accent'
  return 'tone'
}

function bookCoverVars(row: PcLibraryRow): CSSProperties | undefined {
  if (row.coverUrl) {
    const escaped = row.coverUrl.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
    return { '--book-cover-image': `url("${escaped}")` } as CSSProperties
  }
  if (row.accentColor) {
    return { '--book-accent': row.accentColor } as CSSProperties
  }
  return undefined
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

function TabletGrants({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const t = state.tablet
  const hasRoles = (t?.roles?.length ?? 0) > 0
  const devices = t?.devices ?? []
  const adminCount = t?.adminCount ?? 0
  if (!t?.running || (!hasRoles && devices.length === 0 && adminCount === 0)) return null
  const edit = (operation: 'address' | 'release-role' | 'grant' | 'clear-admins' | 'device-admin', row: number, column = 0, desired = true) =>
    void run({ command: 'tablet.edit', payload: { operation, row, column, desired } })
  return (
    <div className="tablet-grants">
      {devices.length > 0 && (
        <section className="tablet-device-box" aria-label="已连接平板列表">
          <div className="tablet-device-head">
            <strong>平板设备（{devices.length}）</strong>
          </div>
          <div className="tablet-device-list">
            {devices.map((d, i) => (
              <div key={d.id} className={'tablet-device-row' + (d.online ? '' : ' is-offline')}>
                <Tablet size={16} className="tablet-device-icon" aria-hidden="true" />
                <div className="tablet-device-main">
                  <span className="tablet-device-label">{d.label}</span>
                  <span className="tablet-device-role">{d.roleName || '还没选角色'}</span>
                </div>
                <span className="tablet-device-presence">
                  <i className={'tablet-presence-dot' + (d.online ? ' is-online' : '')} aria-hidden="true" />
                  {d.online ? '在线' : '离线'}
                </span>
                {d.admin && <span className="tablet-admin-badge">管理员</span>}
                {d.online && (
                  <Button
                    size="sm"
                    variant={d.admin ? 'outline' : 'secondary'}
                    onClick={() => edit('device-admin', i, 0, !d.admin)}
                  >
                    {d.admin ? '撤销' : '设为管理员'}
                  </Button>
                )}
              </div>
            ))}
          </div>
          <p className="muted tablet-device-note">
            有「管理员」标记的平板可在平板端切换环节、选剧本并控制重播；点「设为管理员」或「撤销」即时生效。
          </p>
        </section>
      )}
      {(t.roles ?? []).map((role, i) => (
        <section key={i} className="production-wizard-row">
          <div className="production-action-strip">
            <strong>{role.label}</strong>
            <Button size="sm" variant="outline" onClick={() => edit('release-role', i)}>释放角色</Button>
          </div>
          {role.cards.map((c, j) => (
            <Toggle key={j} label={c.label + ' 授权'} checked={c.granted} onChange={v => edit('grant', i, j, v)} />
          ))}
        </section>
      ))}
      {adminCount > 0 && (
        <div className="production-action-strip">
          <Button size="sm" variant="outline" onClick={() => edit('clear-admins', 0, 0, false)}>撤销全部管理员（{adminCount}）</Button>
        </div>
      )}
      {t.grantStatus && <p role="status" className="muted">{t.grantStatus}</p>}
    </div>
  )
}

function ActionButton({ action, run, variant = 'outline', size = 'default', className }: {
  action: PcAction
  run: Run
  variant?: 'default' | 'outline' | 'ghost' | 'secondary'
  size?: 'default' | 'sm' | 'lg'
  className?: string
}) {
  if (!isEmptyCommand(action.command)) return null
  const cmd = action.command
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      disabled={!action.enabled}
      onClick={() => void run({ command: cmd, payload: {} })}
    >
      {action.label}
    </Button>
  )
}

function PhaseTimeline({ phases, advanceAction, revertAction, run }: {
  phases: PcShellSnapshot['session']['phases']
  advanceAction?: PcAction
  revertAction?: PcAction
  run: Run
}) {
  const [indexOpen, setIndexOpen] = useState(false)
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false)
  const [requestedGroup, setRequestedGroup] = useState<number | null>(null)
  const directoryId = useId()
  const directoryRef = useRef<HTMLDivElement>(null)
  const indexTrigger = useRef<HTMLButtonElement>(null)
  const groups = groupPhases(phases)
  const currentIndex = phases.findIndex(phase => phase.isCurrent)
  const current = phases[currentIndex]
  const previous = phases[currentIndex - 1]
  const next = current ? phases[currentIndex + 1] : undefined
  const completed = current ? currentIndex + 1 : phases.filter(phase => phase.isPast).length
  const advanceCommand = advanceAction?.command
  const nextLabel = next ? `进入 · ${next.title}`
    : advanceAction?.label || (completed === phases.length ? '已是最后一环' : '等待推进')

  useEffect(() => {
    if (indexOpen && requestedGroup !== null) {
      directoryRef.current?.querySelector(`[data-group-start="${requestedGroup}"]`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [indexOpen, requestedGroup])

  if (!phases.length) return null

  return (
    <nav className="fy-timeline" aria-label="流程章节" onKeyDown={event => {
      if (event.key === 'Escape' && indexOpen) {
        setIndexOpen(false)
        indexTrigger.current?.focus()
      }
    }}>
      <div className="fy-phase-rail">
        {groups.map(({ label, start, end }) => {
          const length = end - start
          const progress = Math.max(0, Math.min(length, completed - start))
          const active = currentIndex >= start && currentIndex < end
          return (
            <button type="button" className={'fy-rail-act' + (active ? ' is-active' : '')}
              key={start} style={{ flexGrow: Math.max(length, 3) }}
              aria-controls={indexOpen ? directoryId : undefined}
              onClick={() => {
                setRequestedGroup(start)
                setIndexOpen(true)
              }}>
              <span className="fy-rail-label"><span>{label}</span><span>{active ? `${progress}/${length}` : length}</span></span>
              <span className="fy-rail-track" data-testid="phase-rail-segment">
                <span style={{ width: `${progress / length * 100}%` }} />
              </span>
            </button>
          )
        })}
      </div>
      <div className="fy-step-bar">
        {previous && revertAction ? (
          <button
            type="button"
            className="fy-step-prev fy-step-prev-btn"
            title={`退回到 ${previous.title}`}
            disabled={!revertAction.enabled}
            onClick={() => setConfirmRevertOpen(true)}
          >
            {`‹ ${previous.title}`}
          </button>
        ) : (
          <span className="fy-step-prev" title={previous?.title}>
            {previous ? `‹ ${previous.title}` : current ? '已是第一环' : ''}
          </span>
        )}
        <button type="button" ref={indexTrigger} className="fy-step-index" aria-expanded={indexOpen}
          aria-controls={indexOpen ? directoryId : undefined}
          onClick={() => {
            setRequestedGroup(null)
            setIndexOpen(open => !open)
          }}>
          {current && <i aria-hidden="true" />}
          <span className="fy-step-title" title={current?.title}>{current?.title ?? '全部环节'}</span>
          <span className="fy-step-count">{completed} / {phases.length} {indexOpen ? '▴' : '▾'}</span>
        </button>
        <button type="button" className="fy-step-next"
          aria-label={advanceAction?.label || nextLabel}
          disabled={!advanceAction?.enabled || !advanceCommand || !isEmptyCommand(advanceCommand)}
          title={next?.title ?? advanceAction?.label}
          onClick={() => {
            if (advanceCommand && isEmptyCommand(advanceCommand)) void run({ command: advanceCommand, payload: {} })
          }}>
          <span className="fy-step-title">{nextLabel}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      {indexOpen && (
        <div className="fy-phase-directory" role="region" aria-label="全部环节目录" id={directoryId} ref={directoryRef} tabIndex={0}>
          {groups.map(({ label, start, end }) => (
            <section className="fy-directory-act" key={start} data-group-start={start}>
              <h3>{label}</h3>
              <ol className="fy-directory-items" start={start + 1}>
                {phases.slice(start, end).map(phase => (
                  <li key={phase.number} data-testid="phase-directory-item" aria-current={phase.isCurrent ? 'step' : undefined}
                    className={phase.isPast ? 'is-past' : undefined}>
                    <span>{String(phase.number).padStart(2, '0')}</span>
                    <span>{phase.title}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
      {confirmRevertOpen && previous && (
        <Dialog open onOpenChange={setConfirmRevertOpen}>
          <DialogContent showCloseButton={false}>
            <DialogTitle>退回上一环</DialogTitle>
            <DialogDescription>确定退回到「{previous.title}」吗？</DialogDescription>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <DialogClose asChild>
                <Button variant="outline" size="sm">取消</Button>
              </DialogClose>
              <Button
                size="sm"
                onClick={() => {
                  setConfirmRevertOpen(false)
                  void run({ command: 'session.revert', payload: {} })
                }}
              >
                确认退回
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </nav>
  )
}

function StageControlBody({
  state, run, vote, setVote, releaseAction, revealAction, completeAction, voteAction, restartAction, privateAudioAction,
  joinedRoles, totalSeats, unjoinedCount, onOpenQr
}: {
  state: PcShellSnapshot
  run: Run
  vote: string
  setVote: (v: string) => void
  releaseAction?: PcAction
  revealAction?: PcAction
  completeAction?: PcAction
  voteAction?: PcAction
  restartAction?: PcAction
  privateAudioAction?: PcAction
  joinedRoles: readonly string[]
  totalSeats: number
  unjoinedCount: number
  onOpenQr?: () => void
}) {
  const session = state.session
  const tablet = state.tablet
  const submissionProgress = session.submissionProgress ?? []
  const floorQueue = tablet?.floorQueue ?? []
  return (
    <>
      {!session.statusIsSuccess && session.status && (
        <p role="alert" className="error-text" style={{ fontSize: 13 }}>{session.status}</p>
      )}
      {tablet && (
        <>
          <h3>
            <span>平板</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>{totalSeats > 0 ? `${joinedRoles.length} / ${totalSeats}` : (tablet.running ? '已开启' : '未开启')}</span>
              {tablet.running && tablet.qrCodeDataUrl && onOpenQr && (
                <button type="button" className="fy-text-link" onClick={onOpenQr}>扫码</button>
              )}
            </span>
          </h3>
          {tablet.error && <p role="alert" className="error-text" style={{ fontSize: 13 }}>{tablet.error}</p>}
          {floorQueue.length > 0 && <p>发言队列：{floorQueue.map((name, i) => <span key={`${name}-${i}`}><strong>{i === 0 ? `当前：${name}` : name}</strong>{i < floorQueue.length - 1 ? ' → ' : ''}</span>)}</p>}
          {joinedRoles.length > 0 || unjoinedCount > 0 ? (
            <div className="fy-seats">
              {joinedRoles.map((r, i) => <span key={i} className="fy-seat">{r}</span>)}
              {Array.from({ length: unjoinedCount }, (_, i) => <span key={`off-${i}`} className="fy-seat off">空位</span>)}
            </div>
          ) : (
            <p className="muted">{tablet.summary || (tablet.running ? '等待玩家平板接入' : '连接服务未开启')}</p>
          )}
        </>
      )}

      {(session.pendingMaterials.length > 0 || session.releasedMaterials.length > 0) && (
        <div>
          <h3><span>本环材料</span></h3>
          {session.pendingMaterials.map((m, i) => (
            <div key={`p-${i}`} className="fy-clue go">
              <span>{m}</span>
              <em>待发</em>
            </div>
          ))}
          {session.releasedMaterials.map((m, i) => (
            <div key={`r-${i}`} className="fy-clue">
              <span>{m}</span>
              <em>已发</em>
            </div>
          ))}
        </div>
      )}

      {submissionProgress.length > 0 && (
        <div data-testid="submission-progress">
          <h3><span>私密提交</span></h3>
          {submissionProgress.map(item => (
            <div key={item.submissionId} className="fy-clue">
              <span>{item.title}</span>
              <em>已提交 {item.submittedCount}/{item.requiredCount} 人</em>
              {(item.allCollected || item.revealed) && item.unlockMaterialIds.length > 0 && (
                <p className="muted">达成后可发：{item.unlockMaterialIds.join('、')}</p>
              )}
              {item.revealed ? (
                <em>已揭晓</em>
              ) : item.allCollected ? (
                <Button
                  size="sm"
                  disabled={state.host.isBusy || !state.host.canSend
                    || (state.session.state !== 'Playing' && state.session.state !== 'Paused')}
                  onClick={() => void run({
                    command: 'session.reveal-submission',
                    payload: { submissionId: item.submissionId },
                  })}
                >
                  揭晓并让 DM 播报
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {releaseAction && <ActionButton action={releaseAction} run={run} variant="default" />}
      {revealAction && <ActionButton action={revealAction} run={run} variant="default" />}
      {completeAction && <ActionButton action={completeAction} run={run} variant="default" />}
      {privateAudioAction && <ActionButton action={privateAudioAction} run={run} variant="default" />}
      {session.privateAudio ? (
        <p className="muted" data-testid="private-audio-progress">{session.privateAudio}</p>
      ) : null}

      {voteAction && (
        <div style={{ display: 'flex', gap: 8 }}>
          <Input aria-label="投票汇总" placeholder="记录投票结果" value={vote} onChange={e => setVote(e.target.value)} />
          <Button
            size="sm"
            disabled={!voteAction.enabled || !vote.trim()}
            onClick={() => void run({ command: 'session.vote', payload: { text: vote } })}
          >
            {voteAction.label}
          </Button>
        </div>
      )}

      {session.guidance && (
        <div data-testid="guidance" style={{ fontSize: 15, lineHeight: 1.6, color: 'var(--ink2)' }}>
          {session.guidance}
        </div>
      )}

      {session.conditions.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          {session.conditions.map((c, i) => (
            <div key={i} style={{ fontSize: 14, color: 'var(--ink2)' }}>· {c}</div>
          ))}
        </div>
      )}

      {tablet?.running && ((tablet.roles?.length ?? 0) > 0 || (tablet.adminCount ?? 0) > 0) && (
        <details className="fy-fold">
          <summary><span>专属卡授权</span><ChevronDown size={15} /></summary>
          <div className="fy-fold-body">
            <TabletGrants state={state} run={run} />
          </div>
        </details>
      )}

      {restartAction && (
        <div className="fy-drawer-foot">
          <button
            type="button"
            className="fy-text-link"
            disabled={!restartAction.enabled}
            onClick={() => {
              if (isEmptyCommand(restartAction.command)) void run({ command: restartAction.command, payload: {} })
            }}
          >
            {restartAction.label}
          </button>
        </div>
      )}
    </>
  )
}

function ProductionHost({
  state, run, logOpen, narrowDrawer, stageControlOpen, setStageControlOpen,
  model, effort, spaceHeldRef, pendingStopRef, onOpenQr
}: {
  state: PcShellSnapshot
  run: Run
  logOpen: boolean
  narrowDrawer: boolean
  stageControlOpen: boolean
  setStageControlOpen: (open: boolean) => void
  model: string
  effort: 'default' | 'low' | 'medium' | 'high' | 'xhigh'
  spaceHeldRef: MutableRefObject<boolean>
  pendingStopRef: MutableRefObject<boolean>
  onOpenQr?: () => void
}) {
  const [draft, setDraft] = useState('')
  const [vote, setVote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [dictationUsed, setDictationUsed] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const composing = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const logScrollRef = useRef<HTMLDivElement>(null)
  const logWasOpenRef = useRef(false)
  const followLogRef = useRef(true)

  const session = state.session
  const host = state.host
  const tablet = state.tablet
  const prepared = !session.hasSession || session.state === 'Prepared'
  const canSend = host.canSend && !!draft.trim() && !!model && model !== 'none' && !submitting
  const contextNeedsAttention = Number(host.contextUsage.match(/(\d+)\s*%/)?.[1] ?? 0) >= 80

  const isListeningRef = useRef(host.isListening)
  isListeningRef.current = host.isListening
  const dictationAvailableRef = useRef(host.dictationAvailable)
  dictationAvailableRef.current = host.dictationAvailable
  const isSpeakingRef = useRef(host.isSpeaking)
  isSpeakingRef.current = host.isSpeaking
  const runRef = useRef(run)
  runRef.current = run

  const hostMessages = useMemo(() => host.messages.filter(m => isHostAuthor(m.author)), [host.messages])
  const latestHostMsg = hostMessages.at(-1) ?? null
  const replayableMessage = hostMessages.filter(message => message.canReplay).at(-1)
  const prevHostMsg = hostMessages.length > 1 ? hostMessages[hostMessages.length - 2] : null
  const latestPlayerMsg = useMemo(() => {
    for (let i = host.messages.length - 1; i >= 0; i--) {
      if (isPlayerAuthor(host.messages[i].author)) return host.messages[i]
    }
    return null
  }, [host.messages])

  const subtitleText = session.revealedText?.trim()
    ? session.revealedText
    : (latestHostMsg?.text ?? '')
  const subtitleKey = session.revealedText?.trim()
    ? `reveal:${session.revealedText.slice(0, 24)}`
    : (latestHostMsg?.id ?? 'empty')

  const [renderedSub, setRenderedSub] = useState<{ key: string; text: string }>({ key: subtitleKey, text: subtitleText })
  const [exitingSub, setExitingSub] = useState<string | null>(null)
  const sentenceCursor = !session.revealedText?.trim() && host.isSpeaking
    ? resolveSentenceRange(renderedSub.text, host.currentSpeechSentenceStart, host.currentSpeechSentenceText)
    : null

  useEffect(() => {
    if (subtitleKey !== renderedSub.key) {
      if (renderedSub.text) setExitingSub(renderedSub.text)
      setRenderedSub({ key: subtitleKey, text: subtitleText })
      const t = window.setTimeout(() => setExitingSub(null), 240)
      return () => window.clearTimeout(t)
    }
    if (subtitleText !== renderedSub.text) {
      setRenderedSub({ key: subtitleKey, text: subtitleText })
    }
  }, [subtitleKey, subtitleText, renderedSub.key, renderedSub.text])

  useEffect(() => {
    if (!copiedId) return
    const timer = window.setTimeout(() => setCopiedId(null), 2000)
    return () => window.clearTimeout(timer)
  }, [copiedId])

  useLayoutEffect(() => {
    if (!logOpen) {
      logWasOpenRef.current = false
      return
    }
    const viewport = logScrollRef.current
    if (!viewport) return
    if (!logWasOpenRef.current) {
      logWasOpenRef.current = true
      followLogRef.current = true
    }
    if (followLogRef.current) viewport.scrollTop = viewport.scrollHeight
  }, [logOpen, host.messages.length])

  useEffect(() => {
    if (!logOpen) return
    const viewport = logScrollRef.current
    if (!viewport) return
    const updateFollow = () => {
      followLogRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 48
    }
    viewport.addEventListener('scroll', updateFollow, { passive: true })
    updateFollow()
    return () => viewport.removeEventListener('scroll', updateFollow)
  }, [logOpen])

  const handleVoiceToggle = useCallback(async (manual = false) => {
    if (manual) {
      spaceHeldRef.current = false
      pendingStopRef.current = false
    }
    if (isSpeakingRef.current && !isListeningRef.current) {
      await runRef.current({ command: 'voice.stop-reading', payload: {} })
    }
    await runRef.current({ command: 'voice.toggle', payload: {} })
  }, [spaceHeldRef, pendingStopRef])

  useEffect(() => {
    if (prepared) return
    const stopOrQueueStop = () => {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false
        if (isListeningRef.current) {
          pendingStopRef.current = false
          void runRef.current({ command: 'voice.toggle', payload: {} })
        } else {
          pendingStopRef.current = true
        }
        return true
      }
      return false
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest('[role="menu"]')) return
      const tag = (e.target as HTMLElement | null)?.tagName
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable
      if (inField) return
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        textareaRef.current?.focus()
        return
      }
      if (e.code === 'Space' && !e.repeat && dictationAvailableRef.current) {
        if ((e.target as HTMLElement | null)?.closest('button, [role="button"]')) return
        e.preventDefault()
        if (!isListeningRef.current && !spaceHeldRef.current) {
          spaceHeldRef.current = true
          pendingStopRef.current = false
          void handleVoiceToggle(false)
        }
      }
    }
    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') {
        stopOrQueueStop()
      }
    }
    const onBlur = () => {
      if (stopOrQueueStop()) return
      if (isListeningRef.current) {
        pendingStopRef.current = false
        void runRef.current({ command: 'voice.toggle', payload: {} })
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
  }, [prepared, handleVoiceToggle, spaceHeldRef, pendingStopRef])

  async function send() {
    if (!canSend) return
    const sent = draft
    setSubmitting(true)
    try {
      if (await run({ command: 'host.send', payload: { text: sent, modelId: model, effort } })) {
        setDraft(old => (old === sent ? '' : old))
      }
    } finally {
      setSubmitting(false)
    }
  }

  function onTextareaKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composing.current && e.keyCode !== 229) {
      e.preventDefault()
      void send()
    }
  }

  const startAction = session.actions.find(a => a.command === 'session.start')
  const advanceAction = session.actions.find(a => a.command === 'session.advance')
  const revertAction = session.actions.find(a => a.command === 'session.revert')
  const releaseAction = session.actions.find(a => a.command === 'session.release')
  const revealAction = session.actions.find(a => a.command === 'session.reveal')
  const completeAction = session.actions.find(a => a.command === 'session.complete')
  const voteAction = session.actions.find(a => a.command === 'session.vote')
  const restartAction = session.actions.find(a => a.command === 'session.restart')
  const confirmRestart = session.actions.find(a => a.command === 'session.confirm-restart')
  const cancelRestart = session.actions.find(a => a.command === 'session.cancel-restart')
  const privateAudioAction = session.actions.find(a => a.command === 'session.dispatch-private-audio')

  const confirmCorrection = host.actions.find(a => a.command === 'host.confirm-correction')
  const dismissCorrection = host.actions.find(a => a.command === 'host.dismiss-correction')
  const hintAction = host.actions.find(a => a.command === 'host.request-hint')
  const quickHostActions = host.actions.filter(
    a => a.command !== 'host.request-hint' && !a.command.includes('correction')
      && !['host.toggle-bgm', 'host.replay-script', 'host.skip-script'].includes(a.command)
      && isEmptyCommand(a.command)
  )
  const openingAction = host.actions.find(a => a.command === 'host.opening')

  const currentPhase = session.phases.find(p => p.isCurrent) ?? session.phases[0]
  const joinedRoles = tablet?.joinedRoles ?? []
  const totalSeats = tablet ? parseTotalSeats(tablet.summary, joinedRoles.length) : 0
  const unjoinedCount = Math.max(0, totalSeats - joinedRoles.length)
  const hasControls = hasStageControlContent(state)
  const showInlineDrawer = !logOpen && !narrowDrawer && hasControls
  const showSheetControls = stageControlOpen && (logOpen || narrowDrawer) && hasControls
  const statusText = host.status.trim()
  const countdownStatusText = (host.countdownStatus ?? '').trim()
  const bgmStatusText = host.currentBgmName
    ? `背景音乐：${host.currentBgmName}${host.bgmMuted ? '（静音）' : ''}`
    : ''
  const hostStatusText = [
    ...(statusText && statusText !== '就绪' ? [statusText] : []),
    ...(countdownStatusText && countdownStatusText !== statusText ? [countdownStatusText] : []),
    ...(bgmStatusText ? [bgmStatusText] : []),
  ].join(' · ')
  const showHostStatus = hostStatusText.length > 0
  const hostStatusWarn = showHostStatus && isHostStatusWarning(statusText)

  const subSizeClass = subtitleText.length <= 60 ? 'sz-36' : subtitleText.length <= 140 ? 'sz-30' : 'sz-22'


  const stageControlBody = (
    <StageControlBody
      state={state}
      run={run}
      vote={vote}
      setVote={setVote}
      releaseAction={releaseAction}
      revealAction={revealAction}
      privateAudioAction={privateAudioAction}
      completeAction={completeAction}
      voteAction={voteAction}
      restartAction={restartAction}
      joinedRoles={joinedRoles}
      totalSeats={totalSeats}
      unjoinedCount={unjoinedCount}
      onOpenQr={onOpenQr}
    />
  )

  return (
    <div className={'fy-host' + (logOpen ? ' has-log' : '') + (showInlineDrawer ? ' has-drawer' : '')}>
      <div className="fy-host-main">
        {logOpen && !prepared && (
          <aside className="fy-log fy-glass" aria-label="本局记录">
            <h3>
              <span>本局记录</span>
              <span>{session.label}</span>
            </h3>
            <ScrollArea className="fy-log-scroll" viewportRef={logScrollRef} viewportTestId="history-scroll">
              <div>
                {host.hasEarlierMessages && (
                  <button
                    type="button"
                    className="fy-text-link fy-history-more"
                    disabled={host.isLoadingEarlierMessages}
                    onClick={() => void run({ command: 'host.load-earlier-messages', payload: {} })}
                  >
                    {host.isLoadingEarlierMessages ? '正在读取更早记录…' : '读取更早记录'}
                  </button>
                )}
                {host.messages.map(m => {
                  if (isEventAuthor(m.author)) {
                    return <div key={m.id} className="fy-log-ev">{m.text}</div>
                  }
                  const player = isPlayerAuthor(m.author)
                  return (
                    <div key={m.id} className={'fy-log-m' + (player ? '' : ' dm')}>
                      <b>{player ? '玩家' : '主持'}</b>
                      {m.audio && (
                        <AudioProgressPill
                          testId={`log-audio-${m.id}`}
                          ariaLabel={player ? '玩家原声' : '主持语音'}
                          title={m.audio.label || (player ? '玩家原声' : '主持语音')}
                          url={m.audio.kind === 'recording' ? m.audio.url : undefined}
                          durationSeconds={m.audio.durationSeconds}
                          speaking={!player && host.isSpeaking && m.speechState === 'Speaking'}
                          onReplay={m.canReplay
                            ? () => void run({ command: 'host.replay', payload: { text: m.id } })
                            : undefined}
                        />
                      )}
                      <div>{m.text}</div>
                      {!player && (m.speechNote || m.canReplay || m.text) && (
                        <div className="fy-log-tools">
                          {m.speechNote && <span>{m.speechNote}</span>}
                          {m.canReplay && (
                            <button type="button" onClick={() => void run({ command: 'host.replay', payload: { text: m.id } })}>
                              重播
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void navigator.clipboard?.writeText(m.text).then(() => setCopiedId(m.id)).catch(() => setCopiedId(null))}
                          >
                            {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                            {copiedId === m.id ? '已复制' : '复制'}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </ScrollArea>
          </aside>
        )}

        {showInlineDrawer && (
          <aside className="fy-drawer fy-glass" aria-label="场控面板">
            {stageControlBody}
          </aside>
        )}

        <div className="fy-stage-wrap">
          {prepared ? (
            <div className="fy-stage-scroll" data-testid="chat-scroll">
              <div className="fy-chapter">
                <div className="fy-chapter-k">{session.hasSession ? '准备开局' : '尚未开局'}</div>
                <h1>{session.hasSession ? (session.title || '准备开始这一局') : '请先在剧本库选本'}</h1>
              </div>
              <div className="fy-ready-card fy-glass">
                <div className="fy-ready-row">
                  <span>状态</span>
                  <Status tone={session.statusIsSuccess ? 'success' : 'warning'}>{session.status || '等待开局'}</Status>
                </div>
                {session.conditions.map((c, i) => (
                  <div className="fy-ready-row" key={i}>
                    <span>条件</span>
                    <span style={{ color: 'var(--ink2)' }}>{c}</span>
                  </div>
                ))}
                <div className="fy-ready-acts">
                  {session.hasSession && startAction ? (
                    <ActionButton action={startAction} run={run} variant="default" size="lg" />
                  ) : (
                    <Button size="lg" onClick={() => void run({ command: 'nav.library', payload: {} })}>前往剧本库</Button>
                  )}
                </div>
              </div>
              {showHostStatus && (
                <p
                  data-testid="host-status"
                  role={hostStatusWarn ? 'alert' : 'status'}
                  className={'fy-host-status' + (hostStatusWarn ? ' is-warn' : '')}
                >
                  {hostStatusText}
                </p>
              )}
            </div>
          ) : (
            <>
              <header className="fy-chapter">
                {currentPhase && <div className="fy-chapter-k">第{toCnNum(currentPhase.number)}环</div>}
                <h1>{session.phaseTitle || currentPhase?.title || session.title}</h1>
              </header>

              {host.pendingCorrection && (
                <div className="fy-propose fy-glass" role="region" aria-label="流程调整确认">
                  <p>
                    <small>主持人想调整流程</small>
                    {host.pendingCorrection}
                  </p>
                  {dismissCorrection && isEmptyCommand(dismissCorrection.command) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!dismissCorrection.enabled}
                      onClick={() => void run({ command: 'host.dismiss-correction', payload: {} })}
                    >
                      不用
                    </Button>
                  )}
                  {confirmCorrection && isEmptyCommand(confirmCorrection.command) && (
                    <Button
                      size="sm"
                      disabled={!confirmCorrection.enabled}
                      onClick={() => void run({ command: 'host.confirm-correction', payload: {} })}
                    >
                      同意
                    </Button>
                  )}
                </div>
              )}

              <div className="fy-stage-scroll" data-testid="chat-scroll">
                {(prevHostMsg || latestPlayerMsg) && (
                  <div className="fy-history">
                    {prevHostMsg && <div>{prevHostMsg.text}</div>}
                    {latestPlayerMsg && (
                      <div className="fy-history-player">
                        <b>玩家</b>
                        {latestPlayerMsg.text}
                      </div>
                    )}
                  </div>
                )}

                <div className="fy-now-stack">
                  {exitingSub && (
                    <div className={'fy-now fy-now-exit ' + subSizeClass} aria-hidden="true">
                      {exitingSub}
                    </div>
                  )}
                  <div key={renderedSub.key} data-testid="current-subtitle" className={'fy-now fy-now-enter ' + subSizeClass}>
                    {sentenceCursor ? (
                      <>
                        {sentenceCursor.before}
                        <span
                          key={host.currentSpeechSentenceIndex ?? 'active'}
                          data-testid="current-speech-sentence"
                          className="fy-subtitle-sentence is-current"
                        >
                          {sentenceCursor.current}
                        </span>
                        {sentenceCursor.after}
                      </>
                    ) : (renderedSub.text || (openingAction ? '等待主持人开场' : '输入文字或按住空格，呼叫主持人'))}
                    {host.isGenerating && <span className="fy-caret" aria-hidden="true" />}
                    {!host.isGenerating && host.isSpeaking && <span className="fy-caret speaking" aria-hidden="true" />}
                  </div>
                </div>

                {!subtitleText && openingAction && isEmptyCommand(openingAction.command) && (
                  <div style={{ marginTop: 20 }}>
                    <Button disabled={!openingAction.enabled} onClick={() => void run({ command: 'host.opening', payload: {} })}>
                      {openingAction.label}
                    </Button>
                  </div>
                )}
              </div>

              {showHostStatus && (
                <p
                  data-testid="host-status"
                  role={hostStatusWarn ? 'alert' : 'status'}
                  className={'fy-host-status' + (hostStatusWarn ? ' is-warn' : '')}
                >
                  {hostStatusText}
                </p>
              )}

              <div className="fy-composer-dock">
                {host.isSpeaking && (
                  <div className="fy-reading-strip" role="group" aria-label="主持人正在朗读">
                    <Volume2 className="fy-reading-icon" size={15} aria-hidden="true" />
                    <span className="fy-reading-wave" aria-hidden="true">
                      <i /><i /><i /><i /><i /><i />
                    </span>
                    <button type="button" className="fy-reading-stop" title="正在朗读，点击停止"
                      aria-label="停止朗读" onClick={() => void run({ command: 'voice.stop-reading', payload: {} })}>
                      <Square size={11} fill="currentColor" aria-hidden="true" />
                    </button>
                  </div>
                )}
                <div data-testid="composer" className="fy-composer">
                  {host.dictationClip && (
                    <AudioProgressPill
                      testId="dictation-clip"
                      ariaLabel="刚录好的语音，可试听后发送"
                      title="刚录好的语音"
                      url={host.dictationClip.url}
                      durationSeconds={host.dictationClip.durationSeconds}
                      onRemove={() => void run({ command: 'voice.discard-clip', payload: {} })}
                    />
                  )}
                  {host.isListening && host.dictationPartial && (
                    <p className="fy-partial" aria-live="polite">{host.dictationPartial}</p>
                  )}
                  {(host.isListening || host.dictationProcessing) && (
                    <div className="fy-dictation-bar">
                      <span role="status">{host.dictationProcessing ? '正在识别…' : '正在聆听…'}</span>
                      <button type="button" className="fy-composer-action" onClick={() => void run({ command: 'voice.cancel', payload: {} })}>
                        取消听写
                      </button>
                    </div>
                  )}
                  {host.dictationHint && !host.isListening && !host.dictationProcessing && (
                    <p role="status" className="fy-composer-context">{host.dictationHint}</p>
                  )}
                  {host.inputText && host.inputText !== dictationUsed && (
                    <div>
                      <button type="button" className="fy-composer-action" onClick={() => {
                        setDraft(old => (old ? old.trimEnd() + ' ' + host.inputText : host.inputText))
                        setDictationUsed(host.inputText)
                        textareaRef.current?.focus()
                      }}>
                        填入听写结果
                      </button>
                    </div>
                  )}
                  <div className="fy-composer-row">
                    <textarea
                      ref={textareaRef}
                      className="fy-composer-input"
                      aria-label="主持输入"
                      placeholder="对主持人说点什么…"
                      value={draft}
                      rows={1}
                      onChange={e => setDraft(e.target.value)}
                      onKeyDown={onTextareaKey}
                      onCompositionStart={() => { composing.current = true }}
                      onCompositionEnd={() => { composing.current = false }}
                    />
                    <button type="button" className={'fy-voice-hold' + (host.isListening ? ' is-listening' : '')}
                      aria-label={host.isListening ? '停止录音' : (host.isSpeaking ? '打断播报并语音输入' : '语音输入')}
                      title={host.isListening ? '停止录音' : (host.isSpeaking ? '打断播报并语音输入 · 按住空格' : '语音输入 · 按住空格')}
                      disabled={!host.dictationAvailable}
                      onClick={() => void handleVoiceToggle(true)}>
                      {host.isListening
                        ? <i aria-hidden="true" style={{ transform: `scale(${1 + (host.dictationLevel ?? 0) * 0.42})` }} />
                        : <Mic size={16} aria-hidden="true" />}
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="fy-composer-more" aria-label="更多主持操作"
                          aria-describedby={contextNeedsAttention ? 'composer-context-warning' : undefined}
                          title={contextNeedsAttention ? `更多主持操作 · ${host.contextUsage}` : '更多主持操作'}>
                          <MoreHorizontal size={17} aria-hidden="true" />
                          {contextNeedsAttention && <i className="fy-composer-context-dot" aria-hidden="true" />}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="top" align="end" sideOffset={8} className="fy-composer-menu">
                        <DropdownMenuItem disabled={!hintAction?.enabled} onSelect={() => void run({ command: 'host.request-hint', payload: {} })}>
                          <Lightbulb size={14} />{hintAction?.label || '要一条提示'}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!replayableMessage || host.isBusy} onSelect={() => {
                          if (replayableMessage) void run({ command: 'host.replay', payload: { text: replayableMessage.id } })
                        }}>
                          <Volume2 size={14} />重播
                        </DropdownMenuItem>
                        {host.currentBgmName && (
                          <DropdownMenuItem disabled={!host.canToggleBgmMute} onSelect={() => void run({ command: 'host.toggle-bgm', payload: {} })}>
                            {host.bgmMuted ? '恢复背景音乐' : '静音背景音乐'}
                          </DropdownMenuItem>
                        )}
                        {host.canReplayScript && (
                          <DropdownMenuItem onSelect={() => void run({ command: 'host.replay-script', payload: {} })}>
                            重播本幕台词
                          </DropdownMenuItem>
                        )}
                        {host.scriptedPerformanceActive && (
                          <DropdownMenuItem onSelect={() => void run({ command: 'host.skip-script', payload: {} })}>
                            跳过直读
                          </DropdownMenuItem>
                        )}
                        {quickHostActions.map(a => (
                          <DropdownMenuItem key={a.command} disabled={!a.enabled} onSelect={() => {
                            if (isEmptyCommand(a.command)) void run({ command: a.command, payload: {} })
                          }}>
                            {a.label}
                          </DropdownMenuItem>
                        ))}
                        {host.contextUsage && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="fy-composer-context">{host.contextUsage}</DropdownMenuLabel>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    {contextNeedsAttention && (
                      <span role="status" id="composer-context-warning" className="sr-only">
                        {host.contextUsage}，可通过更多主持操作整理。
                      </span>
                    )}
                    {host.isBusy ? (
                      <button type="button" className="fy-send-circle" aria-label="停止" title="停止生成"
                        onClick={() => void run({ command: 'host.stop', payload: {} })}>
                        <Square size={13} fill="currentColor" aria-hidden="true" />
                      </button>
                    ) : (
                      <Hint label="Enter 发送 · Shift + Enter 换行">
                        <button type="button" className="fy-send-circle" aria-label="发送"
                          disabled={!canSend} onClick={() => void send()}>
                          <ArrowUp size={16} aria-hidden="true" />
                        </button>
                      </Hint>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {session.restartWarning && (
          <div className="fy-restart-bar fy-glass" role="alert">
            <p>{session.restartWarning}</p>
            {cancelRestart && <ActionButton action={cancelRestart} run={run} variant="outline" size="sm" />}
            {confirmRestart && <ActionButton action={confirmRestart} run={run} variant="default" size="sm" />}
          </div>
        )}
      </div>

      <PhaseTimeline key={session.sessionId} phases={session.phases} advanceAction={advanceAction} revertAction={revertAction} run={run} />

      {showSheetControls && (
        <PrimitiveSheet open onOpenChange={setStageControlOpen}>
          <SheetContent className="sheet fy-control-sheet" showCloseButton={false}>
            <header className="sheet-header">
              <SheetTitle>场控</SheetTitle>
              <SheetClose asChild>
                <Button variant="ghost" size="icon" aria-label="关闭场控"><X size={18} /></Button>
              </SheetClose>
            </header>
            <SheetDescription className="sr-only">本局平板、本环材料与流程操作</SheetDescription>
            <div className="fy-control-sheet-body">
              {stageControlBody}
            </div>
          </SheetContent>
        </PrimitiveSheet>
      )}
    </div>
  )
}

function toPreviewArgs(preview: PcLibraryPreview) {
  return {
    project: {
      id: preview.key.packageId,
      title: preview.title,
      detail: `${preview.playerCount} 人 · ${preview.materialCount} 项材料`,
      status: (preview.canStart ? '已准备' : '待检查') as '已准备' | '待检查',
      date: preview.key.packageVersion
    },
    preview: {
      playerCount: preview.playerCount,
      materialCount: preview.materialCount,
      synopsis: preview.synopsis ?? undefined,
      roles: preview.roles.map((r, i) => ({ id: `${i}-${r.name}`, name: r.name, description: r.description ?? undefined, imageUrl: undefined })),
      phases: preview.phases.map((p, i) => ({ id: `${i}-${p.title}`, title: p.title }))
    }
  }
}

function ProductionLibrary({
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
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [introReviewCache, setIntroReviewCache] = useState<Record<string, PcLibraryIntroReview>>({})
  const [localLastPlayed, setLocalLastPlayed] = useState<Record<string, number>>(() => readLocalLastPlayed())
  const [isOverflowing, setIsOverflowing] = useState(false)
  const [layoutTick, setLayoutTick] = useState(0)
  const [error, setError] = useState('')
  const [modal, setModal] = useState(false)
  const [tab, setTab] = useState<PreviewTab>('overview')
  const narrow = useMediaQuery('(max-width: 850px)')
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const trigger = useRef<HTMLElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const shelfRef = useRef<HTMLDivElement | null>(null)
  const slotRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const bookRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const prevRectsRef = useRef<Record<string, DOMRect>>({})
  const flipCleanupRef = useRef<number[]>([])

  const selectBook = useCallback((row: PcLibraryRow, options?: { focus?: boolean; persistHost?: boolean }) => {
    setError('')
    setTab('overview')
    setSelected({ ...row })
    writePersistedSelection(row)
    if (options?.persistHost !== false) {
      void adapter.command({ command: 'library.select', payload: row.key }).catch(() => {})
    }
    if (options?.focus) {
      const key = libraryRowKey(row.key)
      requestAnimationFrame(() => {
        bookRefs.current[key]?.focus()
        slotRefs.current[key]?.scrollIntoView?.({
          block: 'nearest',
          behavior: reducedMotion ? 'auto' : 'smooth'
        })
      })
    }
  }, [adapter, reducedMotion])

  useEffect(() => {
    let live = true
    const load = (attempt = 0) => {
      void adapter.listLibrary().then(r => {
        if (!live) return
        setRows(r)
        if (r.length === 0) {
          setSelected(null)
          return
        }
        setSelected(prev => {
          if (prev) {
            const matchedPrev = r.find(x => libraryRowKey(x.key) === libraryRowKey(prev.key))
            if (matchedPrev) return matchedPrev
          }
          const picked = pickPersistedSelection(r, readPersistedSelection(), lastSelectedPackageId)
          if (picked) writePersistedSelection(picked)
          return picked
        })
      }).catch((err: unknown) => {
        if (!live) return
        const msg = err instanceof Error ? err.message : ''
        if ((msg === 'context-changed' || msg === 'host-rejected') && attempt < 3) {
          setTimeout(() => { if (live) load(attempt + 1) }, 40)
          return
        }
        setError('目录读取失败，请刷新。')
      })
    }
    load()
    return () => { live = false }
  }, [adapter, lastSelectedPackageId])

  const selectedKey = selected ? libraryRowKey(selected.key) : ''
  const preview = selectedKey ? previewCache[selectedKey] ?? null : null
  const introReview = selectedKey ? introReviewCache[selectedKey] ?? null : null

  useEffect(() => {
    if (!selected || !modal) return
    const keyStr = libraryRowKey(selected.key)
    let live = true
    void adapter.getIntroReview(selected.key)
      .then(review => { if (live) setIntroReviewCache(prev => ({ ...prev, [keyStr]: review })) })
      .catch(() => { /* 旧模拟宿主未实现 intro-review 时静默降级 */ })
    return () => { live = false }
  }, [adapter, selected, modal])

  async function confirmIntro(kind: 'synopsis' | 'role', roleId: string, text: string, clearImage = false) {
    if (!selected) return
    const keyStr = libraryRowKey(selected.key)
    const updatedReview = await adapter.confirmIntro({ package: selected.key, kind, roleId, text, clearImage })
    setIntroReviewCache(prev => ({ ...prev, [keyStr]: updatedReview }))
    const updatedPreview = await adapter.previewLibrary(selected.key)
    setPreviewCache(prev => ({ ...prev, [keyStr]: updatedPreview }))
  }

  async function previewSource(src: PcIntroSource): Promise<string | null> {
    if (!selected) return null
    const res = await adapter.previewSourceThumbnail(selected.key, src.fileId, src.pageNumber)
    return res.dataUrl
  }

  useEffect(() => {
    if (!selected) return
    const keyStr = libraryRowKey(selected.key)
    let live = true
    const loadPreview = (attempt = 0) => {
      void adapter.previewLibrary(selected.key)
        .then(p => { if (live) setPreviewCache(prev => ({ ...prev, [keyStr]: p })) })
        .catch((err: unknown) => {
          if (!live) return
          const msg = err instanceof Error ? err.message : ''
          if ((msg === 'context-changed' || msg === 'host-rejected') && attempt < 3) {
            setTimeout(() => { if (live) loadPreview(attempt + 1) }, 40)
            return
          }
          setError('预览读取失败，请重新选择。')
        })
    }
    loadPreview()
    return () => { live = false }
  }, [adapter, selected])

  const displayedRows = useMemo(
    () => sortShelfRows(rows, isOverflowing, localLastPlayed),
    [rows, isOverflowing, localLastPlayed]
  )

  const measureOverflow = useCallback(() => {
    const stage = stageRef.current
    if (!stage) return
    const nextOverflow = stage.clientHeight > 0 && stage.scrollHeight > stage.clientHeight + 2
    setIsOverflowing(prev => (prev === nextOverflow ? prev : nextOverflow))
  }, [])

  useEffect(() => {
    const stage = stageRef.current
    const shelf = shelfRef.current
    if (!stage && !shelf) return
    let rafId = 0
    const onResize = () => {
      measureOverflow()
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => setLayoutTick(t => t + 1))
    }
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(onResize)
      if (stage) observer.observe(stage)
      if (shelf) observer.observe(shelf)
      return () => {
        if (rafId) cancelAnimationFrame(rafId)
        observer.disconnect()
      }
    }
    window.addEventListener('resize', onResize)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
    }
  }, [measureOverflow, rows.length])

  // FLIP 过渡：布局变化导致书籍位置移动时平滑补间，不瞬间跳动
  useLayoutEffect(() => {
    measureOverflow()

    for (const id of flipCleanupRef.current) clearTimeout(id)
    flipCleanupRef.current = []

    const currRects: Record<string, DOMRect> = {}
    const orderedKeys = displayedRows.map(r => libraryRowKey(r.key))
    for (const key of orderedKeys) {
      const slot = slotRefs.current[key]
      if (!slot) continue
      slot.style.transition = 'none'
      slot.style.transform = ''
    }
    for (const key of orderedKeys) {
      const slot = slotRefs.current[key]
      if (!slot) continue
      currRects[key] = slot.getBoundingClientRect()
    }

    const prevRects = prevRectsRef.current
    if (!reducedMotion && Object.keys(prevRects).length > 0) {
      const movedSlots: HTMLElement[] = []
      for (const key of orderedKeys) {
        const slot = slotRefs.current[key]
        const prev = prevRects[key]
        const curr = currRects[key]
        if (!slot || !prev || !curr) continue
        const dx = prev.left - curr.left
        const dy = prev.top - curr.top
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          slot.style.transition = 'none'
          slot.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
          movedSlots.push(slot)
        }
      }
      if (movedSlots.length > 0) {
        void shelfRef.current?.offsetWidth
        requestAnimationFrame(() => {
          for (const slot of movedSlots) {
            slot.style.transition = 'transform 320ms cubic-bezier(.2, .8, .2, 1)'
            slot.style.transform = ''
          }
          const timer = window.setTimeout(() => {
            for (const slot of movedSlots) {
              slot.style.transition = ''
            }
          }, 340)
          flipCleanupRef.current.push(timer)
        })
      }
    }

    prevRectsRef.current = currRects
  }, [displayedRows, layoutTick, reducedMotion, measureOverflow])

  const selectedIdx = displayedRows.findIndex(r => libraryRowKey(r.key) === selectedKey)
  const activeIdx = selectedIdx >= 0 ? selectedIdx : 0

  const getFallbackColumns = useCallback(() => {
    const shelf = shelfRef.current
    if (!shelf) return 1
    const colsRaw = getComputedStyle(shelf).gridTemplateColumns
    if (colsRaw && colsRaw !== 'none') {
      const parts = colsRaw.trim().split(/\s+/).filter(Boolean)
      if (parts.length > 0) return parts.length
    }
    return 1
  }, [])

  const handleBookKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>, currentIdx: number) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const targetRow = displayedRows[currentIdx]
      if (targetRow && libraryRowKey(targetRow.key) !== selectedKey) {
        selectBook(targetRow)
      }
      return
    }
    if (
      e.key !== 'ArrowLeft' &&
      e.key !== 'ArrowRight' &&
      e.key !== 'ArrowUp' &&
      e.key !== 'ArrowDown' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return
    }
    if (displayedRows.length <= 1) return
    e.preventDefault()
    const rects = displayedRows.map(r => {
      const slot = slotRefs.current[libraryRowKey(r.key)]
      const rect = slot?.getBoundingClientRect()
      return {
        left: rect?.left ?? 0,
        top: rect?.top ?? 0,
        width: rect?.width ?? 0,
        height: rect?.height ?? 0
      }
    })
    const nextIdx = resolveShelfGridMove(rects, currentIdx, e.key, getFallbackColumns())
    if (nextIdx >= 0 && nextIdx < displayedRows.length) {
      selectBook(displayedRows[nextIdx], { focus: true })
    }
  }, [displayedRows, selectedKey, selectBook, getFallbackColumns])

  const previewArgs = preview ? toPreviewArgs(preview) : null
  const activeBook = selected ?? displayedRows[0] ?? null
  const activePreview = activeBook ? previewCache[libraryRowKey(activeBook.key)] : undefined
  const detailMetaParts = activeBook
    ? [
        `${activeBook.playerCount} 人`,
        activePreview ? `${activePreview.phases.length} 环` : null,
        !activeBook.canStart ? '准备未完成' : null
      ].filter(Boolean)
    : []

  return (
    <div className="fy-library">
      <h1 className="sr-only">剧本库</h1>
      {error && <p role="alert" className="error-text" style={{ marginBottom: 8 }}>{error}</p>}

      {displayedRows.length === 0 ? (
        <div className="fy-shelf-empty fy-poster-empty">
          <p className="muted">还没有可用剧本，请先导入一份剧本。</p>
          <Button size="lg" onClick={() => void run({ command: 'wizard.open', payload: {} })}>
            <Plus size={18} />
            导入剧本
          </Button>
        </div>
      ) : (
        <>
          <div ref={stageRef} className="fy-shelf-stage">
            <div ref={shelfRef} className="fy-shelf" role="region" aria-label="剧本架">
              {displayedRows.map((r, idx) => {
                const key = libraryRowKey(r.key)
                const isSelected = key === selectedKey
                const isTabStop = idx === activeIdx
                const mode = bookCoverMode(r)
                const tone = mode === 'tone' ? bookToneIndex(r.title) : undefined
                return (
                  <div
                    key={key}
                    ref={el => { slotRefs.current[key] = el }}
                    className={'fy-shelf-slot' + (isSelected ? ' is-selected' : '')}
                    data-testid="shelf-slot"
                    data-package-id={r.key.packageId}
                  >
                    <div
                      ref={el => { bookRefs.current[key] = el }}
                      role="button"
                      tabIndex={isTabStop ? 0 : -1}
                      aria-pressed={isSelected}
                      aria-label={`${r.title}，${r.playerCount} 人${r.canStart ? '' : '，准备未完成'}`}
                      className={'fy-book' + (isSelected ? ' is-selected' : '') + (r.title.length > 10 ? ' is-long-title' : '')}
                      data-book-mode={mode}
                      data-book-tone={tone !== undefined ? String(tone) : undefined}
                      style={bookCoverVars(r)}
                      onClick={() => {
                        if (!isSelected) {
                          selectBook(r)
                        }
                      }}
                      onKeyDown={e => handleBookKeyDown(e, idx)}
                    >
                      {!r.canStart && (
                        <span className="fy-book-st warn">准备未完成</span>
                      )}
                      <div className="fy-book-t">{r.title}</div>
                      <div className="fy-book-m">{r.playerCount} 人</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {activeBook && (
            <div className="fy-shelf-detail" data-testid="shelf-detail">
              <div className="fy-shelf-detail-info">
                <h2 className="fy-shelf-detail-title">{activeBook.title}</h2>
                <div className="fy-shelf-detail-meta">
                  {detailMetaParts.join(' · ')}
                  <span className="fy-shelf-count"> · 共 {displayedRows.length} 本</span>
                </div>
              </div>
              <div className="fy-shelf-detail-acts">
                <Button
                  size="lg"
                  disabled={!activeBook.canStart}
                  onClick={() => {
                    setLocalLastPlayed(recordLocalLastPlayed(activeBook.key.packageId))
                    void run({ command: 'library.open', payload: activeBook.key })
                  }}
                >
                  开局
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  onClick={e => { trigger.current = e.currentTarget; setModal(true) }}
                >
                  看原件
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {selected && modal && (
        narrow ? (
          <PrimitiveSheet open onOpenChange={setModal}>
            <SheetContent className="sheet library-preview-sheet" showCloseButton={false} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus() }}>
              <header className="sheet-header">
                <SheetTitle>剧本原件</SheetTitle>
                <SheetClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18} /></Button></SheetClose>
              </header>
              <SheetDescription className="sr-only">剧本公开资料预览</SheetDescription>
              {previewArgs ? (
                <LibraryPreview
                  key={selectedKey}
                  project={previewArgs.project}
                  preview={previewArgs.preview}
                  introReview={introReview}
                  onConfirmIntro={confirmIntro}
                  onPreviewSource={previewSource}
                  sourceLabel="本机剧本库"
                  safetyLabel="公开资料预览"
                  flowCaption="公开流程预览"
                  tab={tab}
                  onTab={setTab}
                  onOpen={() => void run({ command: 'library.open', payload: selected.key })}
                />
              ) : <p className="muted" style={{ padding: 24 }}>正在读取预览…</p>}
            </SheetContent>
          </PrimitiveSheet>
        ) : (
          <Dialog open onOpenChange={setModal}>
            <DialogContent className="library-preview-dialog" showCloseButton={false} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus() }}>
              <header className="sheet-header">
                <DialogTitle>剧本原件</DialogTitle>
                <DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18} /></Button></DialogClose>
              </header>
              <DialogDescription className="sr-only">剧本公开资料预览</DialogDescription>
              {previewArgs ? (
                <LibraryPreview
                  key={selectedKey}
                  project={previewArgs.project}
                  preview={previewArgs.preview}
                  introReview={introReview}
                  onConfirmIntro={confirmIntro}
                  onPreviewSource={previewSource}
                  sourceLabel="本机剧本库"
                  safetyLabel="公开资料预览"
                  flowCaption="公开流程预览"
                  tab={tab}
                  onTab={setTab}
                  onOpen={() => void run({ command: 'library.open', payload: selected.key })}
                />
              ) : <p className="muted" style={{ padding: 24 }}>正在读取预览…</p>}
            </DialogContent>
          </Dialog>
        )
      )}
    </div>
  )
}

function SettingTip({ label, tip, labelId }: { label: string; tip: string; labelId?: string }) {
  return (
    <span className="fy-row-label">
      <span id={labelId}>{label}</span>
      <Hint label={tip}>
        <button type="button" className="fy-text-link fy-tip-btn" aria-label={label + '说明'}>
          <Info size={14} />
        </button>
      </Hint>
    </span>
  )
}

export function ProductionSettings({
  state,
  run,
  effectiveLight,
  onThemeChange,
}: {
  state: PcShellSnapshot
  run: Run
  effectiveLight?: boolean
  onThemeChange?: (light: boolean, save: () => Promise<boolean>, onRejected: () => void) => void
}) {
  const autoReadLabelId = useId()
  const s = state.setup
  const [value, setValue] = useState<PcSettingsInput>(() => ({
    modelId: s.modelId, voiceId: s.voiceId, autoRead: s.autoRead, lightTheme: s.lightTheme,
    zoom: s.zoom, contextTokens: s.contextTokens, chatWidth: s.chatWidth ?? 'Standard',
    dictationMode: s.dictationMode ?? 'Vad',
    dictationVadSilenceMs: s.dictationVadSilenceMs ?? 700,
    dictationDevice: s.dictationDevice ?? '系统默认',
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
      const curVad = s.dictationVadSilenceMs ?? 700
      if (curVad !== (prev.dictationVadSilenceMs ?? 700)) { next.dictationVadSilenceMs = curVad; changed = true }
      const curDev = s.dictationDevice ?? '系统默认'
      if (curDev !== (prev.dictationDevice ?? '系统默认')) { next.dictationDevice = curDev; changed = true }
      if (changed) latestRef.current = next
      return changed ? next : old
    })
  }, [s])

  useEffect(() => () => {
    if (numTimerRef.current !== null) window.clearTimeout(numTimerRef.current)
  }, [])

  const micOptions = s.microphones && s.microphones.length > 0 ? s.microphones : ['系统默认']
  const activeMic = micOptions.includes(value.dictationDevice ?? '') ? (value.dictationDevice ?? '系统默认') : micOptions[0]
  const vadSilenceMs = value.dictationVadSilenceMs ?? 700
  const vadValid = Number.isSafeInteger(vadSilenceMs) && vadSilenceMs >= 300 && vadSilenceMs <= 3000
  const tokensValid = Number.isSafeInteger(value.contextTokens) && value.contextTokens >= 8192 && value.contextTokens <= 2000000
  const hasSelection = !!value.modelId && value.modelId !== 'none' && !!value.voiceId && value.voiceId !== 'none'
  const micLevel = Number.isFinite(s.micLevel) ? Math.min(100, Math.max(0, s.micLevel ?? 0)) : 0
  const activeLightTheme = effectiveLight ?? value.lightTheme
  const baseZooms = [0.8, 1, 1.25, 1.5, 2]
  const zoomOptions = (
    Number.isFinite(value.zoom) && value.zoom >= 0.8 && value.zoom <= 2 && !baseZooms.includes(value.zoom)
      ? [...baseZooms, value.zoom].sort((a, b) => a - b)
      : baseZooms
  ).map(v => ({ value: String(v), label: Math.round(v * 100) + '%' }))

  function isValidInput(v: PcSettingsInput): boolean {
    const vad = v.dictationVadSilenceMs ?? 700
    return !s.busy &&
      !!v.modelId && v.modelId !== 'none' &&
      !!v.voiceId && v.voiceId !== 'none' &&
      Number.isSafeInteger(v.contextTokens) && v.contextTokens >= 8192 && v.contextTokens <= 2000000 &&
      Number.isSafeInteger(vad) && vad >= 300 && vad <= 3000
  }

  function persist(next: PcSettingsInput, fallbackTheme?: boolean): Promise<boolean> {
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
    }
    if (!isValidInput(next)) {
      if (fallbackTheme !== undefined && !s.busy) {
        return run({ command: 'settings.theme', payload: { lightTheme: fallbackTheme } })
      }
      return Promise.resolve(false)
    }
    const mic = micOptions.includes(next.dictationDevice ?? '') ? (next.dictationDevice ?? '系统默认') : micOptions[0]
    return run({ command: 'settings.save', payload: { ...next, dictationDevice: mic } })
  }

  function updateImmediate<K extends keyof PcSettingsInput>(k: K, v: PcSettingsInput[K]) {
    const next = { ...latestRef.current, [k]: v }
    latestRef.current = next
    setValue(next)
    if (k === 'lightTheme') {
      const restoreTheme = () => {
        const restored = { ...latestRef.current, lightTheme: s.lightTheme }
        latestRef.current = restored
        setValue(restored)
      }
      const light = Boolean(v)
      const save = () => persist(next, light)
      if (onThemeChange) onThemeChange(light, save, restoreTheme)
      else void save().then(saved => { if (!saved) restoreTheme() })
      return
    }
    void persist(next)
  }

  function updateNumber(k: 'contextTokens' | 'dictationVadSilenceMs', v: number) {
    const next = { ...latestRef.current, [k]: v }
    latestRef.current = next
    setValue(next)
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
    }
    if (isValidInput(next)) {
      numTimerRef.current = window.setTimeout(() => {
        numTimerRef.current = null
        void persist(latestRef.current)
      }, 350)
    }
  }

  function flushNumber(k: 'contextTokens' | 'dictationVadSilenceMs') {
    if (numTimerRef.current !== null) {
      window.clearTimeout(numTimerRef.current)
      numTimerRef.current = null
      void persist(latestRef.current)
      return
    }
    const cur = latestRef.current[k]
    const savedVal = k === 'contextTokens' ? s.contextTokens : (s.dictationVadSilenceMs ?? 700)
    if (cur !== savedVal) {
      void persist(latestRef.current)
    }
  }

  return (
    <div className="fy-settings">
      <div className="fy-settings-col">
        <h1>设置</h1>

        <section className="fy-grp fy-glass">
          <h2>主持人</h2>
          <div className="fy-row">
            <SettingTip label="模型" tip="刷新可检查本机 CLI。公屏主持会向所选 CLI 提交完整剧本、局况和对话。私聊会提交公开手册、本人角色本、局况和该角色的私聊。是否发往在线服务由 CLI 配置决定。" />
            <div className="fy-row-ctrl">
              <Button type="button" variant="outline" size="sm" disabled={s.busy || s.discovering} onClick={() => void run({ command: 'settings.refresh-models', payload: {} })}>
                <RotateCw size={14} />刷新模型
              </Button>
              <Choice
                id="actual-model"
                label="模型选择"
                value={value.modelId || 'none'}
                onChange={v => updateImmediate('modelId', v)}
                options={[{ value: 'none', label: '未选择' }, ...s.models.filter(m => m.availability !== 'Unavailable').map(m => ({ value: m.id, label: cleanModelLabel(m.label) }))]}
              />
            </div>
          </div>
          <div className="fy-row">
            <SettingTip
              label="朗读音色"
              tip={s.cloudVoiceNote ? `选择主持朗读使用的本地或在线音色。${s.cloudVoiceNote}` : '选择主持朗读使用的本地或在线音色。'}
            />
            <div className="fy-row-ctrl">
              <Button type="button" variant="outline" size="sm" disabled={s.busy || !value.voiceId || value.voiceId === 'none'} onClick={() => void run({ command: 'settings.preview-selected-voice', payload: { text: value.voiceId } })}>
                试听
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={s.busy} onClick={() => void run({ command: 'settings.check-voices', payload: {} })}>
                检测
              </Button>
              <Choice
                id="actual-voice"
                label="朗读音色"
                value={value.voiceId || 'none'}
                onChange={v => updateImmediate('voiceId', v)}
                options={[{ value: 'none', label: '未选择' }, ...s.voices.map(v => ({ value: v.id, label: v.label }))]}
              />
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="自动朗读" tip="助手回复生成时自动流式朗读。" labelId={autoReadLabelId} />
            <div className="fy-row-ctrl">
              <Toggle id="actual-autoread" label="" aria-labelledby={autoReadLabelId} checked={value.autoRead} onChange={v => updateImmediate('autoRead', v)} />
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="上下文长度" tip="单局对话与参考资料上下文令牌上限（8192–2000000）。" />
            <div className="fy-row-ctrl">
              <Input
                id="actual-context"
                aria-label="上下文长度"
                type="number"
                min={8192}
                max={2000000}
                value={value.contextTokens}
                onChange={e => updateNumber('contextTokens', Number(e.target.value))}
                onBlur={() => flushNumber('contextTokens')}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); flushNumber('contextTokens') } }}
              />
            </div>
          </div>
        </section>

        <section className="fy-grp fy-glass">
          <h2>语音听写</h2>
          <div className="fy-row">
            <SettingTip label="听写方式" tip="自动分段：说完停顿后自动识别上屏；手动模式：再点一次停止才整段识别" />
            <div className="fy-row-ctrl">
              <div className="fy-seg" role="group" aria-label="听写方式">
                {([['Vad', '免按住自动分段'], ['PushToTalk', '手动按住/开关']] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={(value.dictationMode ?? 'Vad') === v} onClick={() => updateImmediate('dictationMode', v)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="停顿分段阈值（毫秒）" tip="检测到说话后，静音超过此时间自动切段识别（默认 700 毫秒，范围 300–3000）" />
            <div className="fy-row-ctrl">
              <Input
                id="actual-vad-silence"
                aria-label="停顿分段阈值（毫秒）"
                type="number"
                min={300}
                max={3000}
                value={vadSilenceMs}
                onChange={e => updateNumber('dictationVadSilenceMs', Number(e.target.value))}
                onBlur={() => flushNumber('dictationVadSilenceMs')}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); flushNumber('dictationVadSilenceMs') } }}
              />
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="麦克风设备" tip="选择桌上收音用的麦克风，切换后立即生效" />
            <div className="fy-row-ctrl">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={s.busy}
                onClick={() => void run({ command: 'settings.refresh-microphones', payload: {} })}
              >
                刷新
              </Button>
              <Choice
                id="actual-mic"
                label="麦克风设备"
                value={activeMic}
                onChange={v => updateImmediate('dictationDevice', v)}
                options={micOptions}
              />
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="麦克风电平" tip="点「测试麦克风」对着麦说话，绿条会跟着音量跳动；试完再点一次停止" />
            <div className="fy-row-ctrl">
              <div
                className="fy-meter"
                role="progressbar"
                aria-label="麦克风电平"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(micLevel)}
              >
                <div className="fy-meter-fill" style={{ width: `${micLevel}%` }} />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={s.busy || s.dictationAvailable === false}
                onClick={() => void run({ command: 'settings.toggle-mic-test', payload: { device: activeMic } })}
              >
                {s.micTesting ? '停止测试' : '测试麦克风'}
              </Button>
            </div>
          </div>
        </section>

        <section className="fy-grp fy-glass">
          <h2>外观</h2>
          <div className="fy-row">
            <SettingTip label="主题" tip="在夜场深色与日场浅色之间切换。" />
            <div className="fy-row-ctrl">
              <div className="fy-seg" role="group" aria-label="主题">
                <button type="button" aria-pressed={!activeLightTheme} onClick={() => updateImmediate('lightTheme', false)}>夜场</button>
                <button type="button" aria-pressed={activeLightTheme} onClick={() => updateImmediate('lightTheme', true)}>日场</button>
              </div>
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="对话宽度" tip="控制字幕与记录阅读宽度。" />
            <div className="fy-row-ctrl">
              <div className="fy-seg" role="group" aria-label="对话宽度">
                {([['Standard', '标准'], ['Wide', '宽'], ['Full', '全宽']] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={(value.chatWidth ?? 'Standard') === v} onClick={() => updateImmediate('chatWidth', v)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="fy-row">
            <SettingTip label="界面缩放" tip="调整界面整体显示缩放倍率。" />
            <div className="fy-row-ctrl">
              <Choice
                id="actual-zoom"
                label="界面缩放"
                value={String(value.zoom)}
                onChange={v => updateImmediate('zoom', Number(v))}
                options={zoomOptions}
              />
            </div>
          </div>
        </section>

        <section className="fy-grp fy-glass">
          <h2>平板</h2>
          <div className="fy-row">
            <SettingTip label="局域网连接" tip="控制局域网平板同步服务的启停。" />
            <div className="fy-row-ctrl">
              <span style={{ color: state.tablet?.running ? 'var(--ok)' : 'var(--ink3)', fontSize: 14 }}>
                {state.tablet?.running ? `已开 · ${(state.tablet.selectedAddress ?? state.tablet.localUrl).replace(/^https?:\/\//, '')}` : '已关闭'}
              </span>
              <Button type="button" variant="outline" size="sm" disabled={!state.tablet} onClick={() => void run({ command: 'tablet.toggle', payload: {} })}>
                {state.tablet?.running ? '关闭服务' : '开启服务'}
              </Button>
            </div>
          </div>
          {state.tablet?.running && (
            <>
              <div className="fy-row">
                <SettingTip label="局域网地址" tip="切换提供给平板连接的本机网卡地址。" />
                <div className="fy-row-ctrl">
                  <Choice
                    label="局域网地址"
                    value={state.tablet.selectedAddress ?? state.tablet.localUrl}
                    options={state.tablet.addresses ?? [state.tablet.localUrl]}
                    onChange={v => {
                      const row = state.tablet?.addresses?.indexOf(v) ?? -1
                      if (row >= 0) void run({ command: 'tablet.edit', payload: { operation: 'address', row, column: 0, desired: true } })
                    }}
                  />
                </div>
              </div>
              <div className="fy-row">
                <SettingTip label="连接快捷操作" tip={state.tablet.selectedAddress ?? state.tablet.localUrl} />
                <div className="fy-row-ctrl">
                  <Button type="button" variant="outline" size="sm" onClick={() => void run({ command: 'tablet.copy', payload: {} })}>复制连接</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => void run({ command: 'tablet.open', payload: {} })}>打开连接</Button>
                </div>
              </div>
              {state.tablet.qrCodeDataUrl && (
                <div className="fy-row fy-row-qr">
                  <SettingTip label="平板扫码" tip="确保平板与电脑连同一 Wi-Fi，用平板端扫此二维码。" />
                  <div className="fy-row-ctrl">
                    <TabletQrCard tablet={state.tablet} size={176} />
                  </div>
                </div>
              )}
              <TabletGrants state={state} run={run} />
            </>
          )}

          <details className="fy-fold">
            <summary><span>解析工具与诊断</span><ChevronDown size={16} /></summary>
            <div className="fy-fold-body">
              <div className="fy-row">
                <SettingTip label="文档工具路径" tip={s.mineruExecutable || '未指定'} />
                <div className="fy-row-ctrl">
                  <Button type="button" variant="outline" size="sm" disabled={s.busy} onClick={() => void run({ command: 'settings.pick-mineru', payload: {} })}>选择文件</Button>
                  <Button type="button" variant="ghost" size="sm" disabled={s.busy} onClick={() => void run({ command: 'settings.clear-mineru', payload: {} })}>清空</Button>
                </div>
              </div>
              <div className="fy-row">
                <SettingTip label="备用 OCR 解释器" tip={s.ocrPythonPath || '使用系统默认'} />
                <div className="fy-row-ctrl">
                  <Button type="button" variant="outline" size="sm" disabled={s.busy} onClick={() => void run({ command: 'settings.pick-ocr', payload: {} })}>选择文件</Button>
                  <Button type="button" variant="ghost" size="sm" disabled={s.busy} onClick={() => void run({ command: 'settings.clear-ocr', payload: {} })}>清空</Button>
                </div>
              </div>
              <div className="fy-row">
                <SettingTip label="诊断日志" tip="仅导出到本机，需原生确认。" />
                <div className="fy-row-ctrl">
                  <Button type="button" variant="outline" size="sm" disabled={!s.canExportLogs || s.busy} onClick={() => void run({ command: 'settings.export-logs', payload: {} })}>导出日志</Button>
                </div>
              </div>
            </div>
          </details>

          <details className="fy-fold">
            <summary><span>固定提示词</span><ChevronDown size={16} /></summary>
            <div className="fy-fold-body">
              <Textarea aria-label="主持固定提示词" readOnly rows={4} value={s.hostPrompt ?? ''} />
              <Textarea aria-label="流程起草提示词" readOnly rows={4} value={s.flowPrompt ?? ''} />
            </div>
          </details>
        </section>

        <footer className="fy-settings-foot">
          {!vadValid ? (
            <span role="alert" className="error-text">停顿分段阈值须在 300 至 3000 毫秒之间。</span>
          ) : !tokensValid ? (
            <span role="alert" className="error-text">上下文长度须在 8192 至 2000000 之间。</span>
          ) : !hasSelection ? (
            <span role="status" className="muted">请先选择模型和音色，设置更改会自动生效并保存。</span>
          ) : (
            <span role="status" className="muted">{s.status || '更改后立即生效并自动保存'}</span>
          )}
        </footer>
      </div>
    </div>
  )
}

const wizardSteps = ['选文件夹', '分清材料', '提取文本', '核对流程', '完成导入']
const wizardStepKeys = ['Folder', 'Groups', 'Extracting', 'Flow', 'Done']

function ProductionWizard({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const w = state.wizard
  if (!w) return <p role="alert" className="production-error">导入服务未连接。</p>
  function edit(operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) {
    void run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } })
  }
  const disabled = w.busy
  const activeIdx = Math.max(0, wizardStepKeys.indexOf(w.step))
  const progressPct = Math.round(((activeIdx + 1) / wizardSteps.length) * 100)
  const backAction = w.actions.find(a => a.command === 'wizard.back')
  const nextAction = w.actions.find(a => a.command === 'wizard.next')
  const finishAction = w.actions.find(a => a.command === 'wizard.finish')
  const inlineActions = w.actions.filter(a => a.command !== 'wizard.back' && a.command !== 'wizard.next' && a.command !== 'wizard.finish' && a.command !== 'wizard.cancel')
  const nextStepTitle = wizardSteps[activeIdx + 1]

  return (
    <div className="fy-wizard">
      <h1 className="sr-only">导入剧本</h1>
      <div className="fy-steps" aria-label="导入步骤">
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

      <div className="fy-wiz-grid">
        <section className="fy-wiz-main fy-glass production-wizard-edit">
          <h2>{wizardSteps[activeIdx] ?? w.label}</h2>
          <p className="fy-wiz-hint" role="status">{w.status || w.progress || w.label}</p>

          {inlineActions.length > 0 && (
            <div className="production-action-strip">
              {inlineActions.map(a => <ActionButton key={a.command} action={a} run={run} variant="outline" size="sm" />)}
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

        <aside className="fy-wiz-side fy-glass" aria-label="导入摘要">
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
        </aside>
      </div>

      <footer className="fy-wiz-foot">
        <div>
          {backAction && isEmptyCommand(backAction.command) && (
            <Button variant="outline" disabled={!backAction.enabled} onClick={() => void run({ command: 'wizard.back', payload: {} })}>
              <ArrowLeft size={15} />
              上一步
            </Button>
          )}
        </div>
        <div>
          {nextAction && isEmptyCommand(nextAction.command) && (
            <Button disabled={!nextAction.enabled} onClick={() => void run({ command: 'wizard.next', payload: {} })}>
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
  const state = useSyncExternalStore(adapter.subscribeShell, adapter.getShellState, adapter.getShellState)
  const keyboardInset = useKeyboardInset()
  const keyboardOpen = keyboardInset > 0
  const [error, setError] = useState('')
  const [optimisticPage, setOptimisticPage] = useState<PcShellSnapshot['page'] | null>(null)
  const [optimisticLight, setOptimisticLight] = useState<boolean | null>(null)
  const themeRequestRef = useRef(0)
  const [logOpen, setLogOpen] = useState(false)
  const [stageControlOpen, setStageControlOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [modelOverride, setModelOverride] = useState('')
  const [effort, setEffort] = useState<'default' | 'low' | 'medium' | 'high' | 'xhigh'>('default')
  const narrowDrawer = useMediaQuery('(max-width: 960px)')
  const prevHostPage = useRef<PcShellSnapshot['page'] | null>(null)
  const spaceHeldRef = useRef(false)
  const pendingStopRef = useRef(false)
  const isListeningRef = useRef(false)
  isListeningRef.current = !!state?.host.isListening
  const prevInActiveHostRef = useRef(false)

  useEffect(() => {
    void adapter.readShellState().catch(() => {})
    return () => adapter.dispose()
  }, [adapter])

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

  const effectivePage = optimisticPage ?? state?.page ?? 'library'
  const effectiveLight = optimisticLight ?? state?.setup.lightTheme ?? false
  const inActiveHost = !!state && effectivePage === 'host' && state.session.hasSession && state.session.state !== 'Prepared'
  const hasControls = !!state && hasStageControlContent(state)
  const showStageControlTrigger = inActiveHost && hasControls && (logOpen || narrowDrawer)

  useEffect(() => {
    if (state) document.documentElement.dataset.theme = effectiveLight ? 'light' : 'dark'
  }, [state, effectiveLight])

  const run: Run = useCallback(async request => {
    setError('')
    // 宿主丢弃带旧版本号的命令且不执行（界面随即收到新状态，表现为 context-changed），换新版本号重发是安全的
    for (let attempt = 0; ; attempt++) {
      try { await adapter.command(request); return true }
      catch (err: unknown) {
        const msg = err instanceof Error ? err.message : ''
        if (msg === 'context-changed' && attempt < 3) continue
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
        return false
      }
    }
  }, [adapter])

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
    if (!showStageControlTrigger && stageControlOpen) {
      setStageControlOpen(false)
    }
  }, [showStageControlTrigger, stageControlOpen])

  useEffect(() => {
    if (!state?.tablet?.running || !state.tablet.qrCodeDataUrl) {
      setQrOpen(false)
    }
  }, [state?.tablet?.running, state?.tablet?.qrCodeDataUrl])

  function isHeaderInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element &&
      !!target.closest('button, a, input, select, textarea, [role="button"], [data-slot="select-trigger"], .window-controls')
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
  function navigate(id: 'library' | 'host' | 'settings') {
    setOptimisticPage(id)
    void run({ command: ('nav.' + id) as 'nav.library' | 'nav.host' | 'nav.settings', payload: {} })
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
        ...(s.dictationMode ? { dictationMode: s.dictationMode } : {}),
        ...(s.dictationVadSilenceMs !== undefined ? { dictationVadSilenceMs: s.dictationVadSilenceMs } : {}),
        ...(s.dictationDevice?.trim() ? { dictationDevice: s.dictationDevice } : {}),
      }
    }))
  }

  if (!state) return <div className="app-shell fy-shell" data-keyboard-open={keyboardOpen ? 'true' : undefined}><p role="status" style={{ padding: 24 }}>正在连接宿主服务…</p></div>

  const candidates = state.setup.models.filter(m => m.availability !== 'Unavailable')
  const model = modelOverride || state.setup.modelId
  const currentModelObj = candidates.find(m => m.id === model)
  const supported = currentModelObj?.supportedReasoningEfforts ?? []
  const selectedEffort = effort === 'default' || supported.includes(effort) ? effort : 'default'
  const modelLabel = currentModelObj ? cleanModelLabel(currentModelObj.label) : (model && model !== 'none' ? model : '未选模型')
  const effortSuffix = effortShortLabels[selectedEffort]
  const pauseResumeAction = state.session.actions.find(a => a.command === 'session.pause-resume')

  return (
    <TooltipProvider>
      <div
        className="app-shell fy-shell"
        data-testid="production-app"
        data-theme={effectiveLight ? 'light' : 'dark'}
        data-keyboard-open={keyboardOpen ? 'true' : undefined}
      >
        <header className="app-bar" onMouseDown={handleHeaderMouseDown} onDoubleClick={handleHeaderDoubleClick}>
          <div className="fy-mark" aria-hidden="true">
            <img src={logoUrl} alt="" />
          </div>
          <nav className="app-nav" aria-label="主导航">
            {([
              { id: 'library', label: '剧本库' },
              { id: 'host', label: '主持' },
              { id: 'settings', label: '设置' }
            ] as const).map(({ id, label }) => {
              const active = effectivePage === id || (effectivePage === 'wizard' && id === 'library')
              return (
                <Button
                  key={id}
                  variant={active ? 'secondary' : 'ghost'}
                  className="nav-button"
                  aria-current={effectivePage === id ? 'page' : undefined}
                  onClick={() => navigate(id)}
                >
                  {label}
                </Button>
              )
            })}
          </nav>
          <div className="app-actions">
            {effectivePage === 'host' && (
              <>
                {state.session.hasSession && state.session.title && (
                  <span className="fy-session-meta">{state.session.title} · {state.session.label}</span>
                )}
                {state.session.hasSession && state.session.state !== 'Prepared' && (
                  <>
                    <button
                      type="button"
                      className={'fy-pill' + (logOpen ? ' is-active' : '')}
                      aria-pressed={logOpen}
                      onClick={() => setLogOpen(v => !v)}
                    >
                      记录
                    </button>
                    {showStageControlTrigger && (
                      <button
                        type="button"
                        className={'fy-pill' + (stageControlOpen ? ' is-active' : '')}
                        aria-label={state.session.pendingMaterials.length > 0 ? `场控（${state.session.pendingMaterials.length} 项待发）` : '场控'}
                        aria-expanded={stageControlOpen}
                        onClick={() => setStageControlOpen(v => !v)}
                      >
                        <SlidersHorizontal size={13} />
                        <span>场控</span>
                        {state.session.pendingMaterials.length > 0 && (
                          <span className="fy-pill-badge">{state.session.pendingMaterials.length}</span>
                        )}
                      </button>
                    )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="fy-pill fy-model-trigger" aria-label="模型与思考档位">
                          <span>{effortSuffix ? `${modelLabel} · ${effortSuffix}` : modelLabel}</span>
                          <ChevronDown size={13} />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="composer-model-menu">
                        <DropdownMenuLabel>主持模型</DropdownMenuLabel>
                        <DropdownMenuRadioGroup value={model || 'none'} onValueChange={v => { setModelOverride(v); setEffort('default') }}>
                          <DropdownMenuRadioItem value="none">未选择模型</DropdownMenuRadioItem>
                          {candidates.map(m => (
                            <DropdownMenuRadioItem key={m.id} value={m.id}>
                              {cleanModelLabel(m.label)}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>思考档位</DropdownMenuLabel>
                        <DropdownMenuRadioGroup value={selectedEffort} onValueChange={v => setEffort(v as typeof effort)}>
                          <DropdownMenuRadioItem value="default">默认</DropdownMenuRadioItem>
                          {(['low', 'medium', 'high', 'xhigh'] as const).map(e => (
                            <DropdownMenuRadioItem key={e} value={e} disabled={!supported.includes(e)}>
                              {effortLabels[e]}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
                {pauseResumeAction && isEmptyCommand(pauseResumeAction.command) && (
                  <button
                    type="button"
                    className="fy-pill"
                    disabled={!pauseResumeAction.enabled}
                    onClick={() => void run({ command: 'session.pause-resume', payload: {} })}
                  >
                    {pauseResumeAction.label}
                  </button>
                )}
              </>
            )}

            {effectivePage === 'library' && (
              <button
                type="button"
                className="fy-pill fy-import-top"
                onClick={() => void run({ command: 'wizard.open', payload: {} })}
              >
                导入剧本
              </button>
            )}

            {effectivePage === 'wizard' && (
              <button
                type="button"
                className="fy-pill"
                onClick={() => void run({ command: 'wizard.cancel', payload: {} })}
              >
                取消导入
              </button>
            )}

            {state.tablet?.running && state.tablet.qrCodeDataUrl && (
              <button
                type="button"
                className="fy-pill"
                aria-label="平板扫码"
                onClick={() => setQrOpen(true)}
              >
                <QrCode size={13} />
                <span>平板扫码</span>
              </button>
            )}

            <Hint label="切换主题">
              <Button variant="ghost" size="icon" aria-label="切换主题" onClick={toggleTheme}>
                {effectiveLight ? <Moon size={16} /> : <Sun size={16} />}
              </Button>
            </Hint>

            <div className="window-controls">
              <Button variant="ghost" size="icon" aria-label="最小化" onClick={() => void run({ command: 'window.minimize', payload: {} })}><Minus size={14} /></Button>
              <Button variant="ghost" size="icon" aria-label="最大化或还原" onClick={() => void run({ command: 'window.maximize', payload: {} })}><Maximize2 size={13} /></Button>
              <Button variant="ghost" size="icon" className="window-close" aria-label="关闭" onClick={() => void run({ command: 'window.close', payload: {} })}><X size={14} /></Button>
            </div>
          </div>
        </header>

        {error && <p className="production-error" role="alert">{error}</p>}

        <main className="app-main">
          {effectivePage === 'host' ? (
            <ProductionHost
              key={state.session.sessionId ?? 'empty'}
              state={state}
              run={run}
              logOpen={logOpen}
              narrowDrawer={narrowDrawer}
              stageControlOpen={stageControlOpen}
              setStageControlOpen={setStageControlOpen}
              model={model}
              effort={selectedEffort}
              spaceHeldRef={spaceHeldRef}
              pendingStopRef={pendingStopRef}
              onOpenQr={() => setQrOpen(true)}
            />
          ) : effectivePage === 'settings' ? (
            <ProductionSettings
              state={state}
              run={run}
              effectiveLight={effectiveLight}
              onThemeChange={(light, save, onRejected) => commitThemeChange(light, save, onRejected)}
            />
          ) : effectivePage === 'wizard' ? (
            <ProductionWizard state={state} run={run} />
          ) : (
            <ProductionLibrary adapter={adapter} run={run} lastSelectedPackageId={state.setup.lastSelectedPackageId} />
          )}
        </main>

        {state.tablet?.running && state.tablet.qrCodeDataUrl && (
          <Dialog open={qrOpen} onOpenChange={setQrOpen}>
            <DialogContent className="fy-qr-dialog" showCloseButton={false}>
              <header className="sheet-header">
                <DialogTitle>平板扫码连接</DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label="关闭扫码窗口"><X size={18} /></Button>
                </DialogClose>
              </header>
              <DialogDescription className="sr-only">用平板 App 扫描二维码连接本机局域网服务</DialogDescription>
              <div className="fy-qr-dialog-body">
                <TabletQrCard tablet={state.tablet} size={240} />
                {(state.tablet.addresses?.length ?? 0) > 1 && (
                  <div className="fy-qr-addr-pick">
                    <Choice
                      label="选择局域网地址"
                      value={state.tablet.selectedAddress ?? state.tablet.localUrl}
                      options={state.tablet.addresses ?? [state.tablet.localUrl]}
                      onChange={v => {
                        const row = state.tablet?.addresses?.indexOf(v) ?? -1
                        if (row >= 0) void run({ command: 'tablet.edit', payload: { operation: 'address', row, column: 0, desired: true } })
                      }}
                    />
                  </div>
                )}
                <p className="muted" style={{ textAlign: 'center', fontSize: 13 }}>
                  请确保 iPad 与电脑连同一个 Wi-Fi，用平板端扫描上方二维码。
                </p>
                <div className="fy-qr-dialog-acts">
                  <Button variant="outline" size="sm" onClick={() => void run({ command: 'tablet.copy', payload: {} })}>
                    复制连接
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </TooltipProvider>
  )
}
