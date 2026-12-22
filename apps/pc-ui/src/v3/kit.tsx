import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowDown, ArrowUp, BookOpen, ChevronDown, Copy, RefreshCw, ChevronLeft, ChevronRight, Clock, Download, Ellipsis, FolderOpen, GripVertical, Keyboard, KeyRound, Layers, LayoutGrid, Lightbulb, Lock, LockOpen, Mic, Minus, Music, Pause, Play,
  Plus, Pointer, RotateCcw, Route, ScrollText, Search, Send, Settings2, SkipForward, Square, SunMoon, Tablet, Trash2, Volume2, VolumeX, X, ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react'
import logo from '../assets/ui-app-logo.webp'
import { CLAUDE_MARK, GPT_MARK } from './model-marks'
import '../styles/v3.css'
import './v3-kit.css'

const ICONS = {
  down: ChevronDown, more: Ellipsis, mic: Mic, min: Minus, music: Music, pause: Pause, play: Play, plus: Plus,
  replay: RotateCcw, log: ScrollText, max: Square, tablet: Tablet, x: X,
  search: Search, sound: Volume2, mute: VolumeX, skip: SkipForward, hint: Lightbulb, send: Send, guide: BookOpen, route: Route,
  lock: Lock, unlock: LockOpen, settings: Settings2, light: SunMoon, keys: Keyboard, grant: KeyRound, cards: Layers, clock: Clock, save: Download,
  folder: FolderOpen, grid: LayoutGrid, prev: ChevronLeft, next: ChevronRight, less: ZoomOut, bigger: ZoomIn,
  grip: GripVertical, bin: Trash2, up: ArrowUp, fall: ArrowDown, point: Pointer, refresh: RefreshCw, copy: Copy, stop: Square,
} satisfies Record<string, LucideIcon>
export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  const Glyph = ICONS[name]
  return <Glyph className="i" aria-hidden="true" />
}

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')
type NativeButton = ButtonHTMLAttributes<HTMLButtonElement>

export function IconButton({ icon, label, on, className, ...rest }: NativeButton & { icon: IconName; label: string; on?: boolean }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={on} className={cx('ib', on && 'on', className)} {...rest}>
    <Icon name={icon} />
  </button>
}

/** 荧光笔只标「现在」。 */
export const Mark = ({ children }: { children: ReactNode }) => <span className="mk">{children}</span>

/** 按住到时长才执行；提前松手、移开、失焦都退回。回车和空格同样要按住。 */
export function Hold({ hint, label, holdMs = 900, onDone, disabled, className, style, ...rest }: Omit<NativeButton, 'onClick'> & {
  hint?: string
  label: string
  holdMs?: number
  onDone: () => void
}) {
  const [down, setDown] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone })
  const stop = () => { window.clearTimeout(timer.current); timer.current = undefined; setDown(false) }
  const start = () => {
    if (disabled || timer.current !== undefined) return
    setDown(true)
    timer.current = window.setTimeout(() => { stop(); done.current() }, holdMs)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => { if (disabled) { window.clearTimeout(timer.current); timer.current = undefined; setDown(false) } }, [disabled])
  return <button type="button" {...rest} disabled={disabled} className={cx('hold', down && 'dn', className)}
    aria-label={rest['aria-label'] ?? (hint ? `${hint}${label}` : label)} style={{ ...style, '--hold': `${holdMs}ms` } as CSSProperties}
    onPointerDown={event => { if (event.button === 0) { event.currentTarget.setPointerCapture?.(event.pointerId); start() } }}
    onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onBlur={stop}
    onPointerMove={event => {
      if (!down) return
      const box = event.currentTarget.getBoundingClientRect()
      if (event.clientX < box.left - 24 || event.clientX > box.right + 24 || event.clientY < box.top - 24 || event.clientY > box.bottom + 24) stop()
    }}
    onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); if (!event.repeat) start() } }}
    onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); stop() } }}>
    <span>{hint && <small>{hint}</small>}<b>{label}</b></span>
    <svg className="prog" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="12.5" /><circle cx="15" cy="15" r="12.5" pathLength="1" /></svg>
  </button>
}

export function Wave({ bars = 12, running, style }: { bars?: number; running?: boolean; style?: CSSProperties }) {
  return <span className={cx('wv', running && 'run')} style={style} aria-hidden="true">
    {Array.from({ length: bars }, (_, k) =>
      <i key={k} style={{ height: 6 + Math.abs(Math.sin(k * 1.7) * Math.cos(k * 0.6)) * 22, animationDelay: `${-k * 137}ms` }} />)}
  </span>
}

export function ModelMark({ name, size = 20 }: { name: string; size?: number }) {
  const mark = /claude|opus|sonnet|haiku/i.test(name) ? CLAUDE_MARK : GPT_MARK
  return <svg viewBox={mark.viewBox} width={size} height={size} fill={mark.fill} style={{ flex: 'none', display: 'block' }} aria-hidden="true">
    <path fillRule="evenodd" d={mark.path} />
  </svg>
}

/** 头像取不到时用名字首字，不拿别的图顶替。 */
export function Face({ src, name }: { src: string | null; name: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  return src && broken !== src
    ? <img className="fc" src={src} alt="" draggable={false} onError={() => setBroken(src)} />
    : <span className="fc" aria-hidden="true">{[...name][0]}</span>
}

export function Toggle({ label, on, onToggle, disabled }: { label: string; on: boolean; onToggle: (on: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} className="tgl" disabled={disabled} onClick={() => onToggle(!on)}>
    <span>{label}</span><span className={cx('sw', on && 'on')} aria-hidden="true" />
  </button>
}

export interface Choice { id: string; label: string; disabled?: boolean }
export function Seg({ label, options, value, onPick }: { label: string; options: readonly Choice[]; value: string; onPick: (id: string) => void }) {
  return <span className="seg" role="group" aria-label={label}>{options.map(option =>
    <button key={option.id} type="button" className={option.id === value ? 'on' : undefined} aria-pressed={option.id === value}
      disabled={option.disabled} onClick={() => onPick(option.id)}>{option.label}</button>)}</span>
}

export function Slider({ label, value, onChange, onStart, onCommit, disabled, min = 0, max = 100, step = 1, text, testId }: {
  label: string
  value: number
  onChange: (value: number) => void
  onStart?: () => void
  /** 松手时再报一次，给要落盘的设置用 */
  onCommit?: () => void
  disabled?: boolean
  min?: number
  max?: number
  step?: number
  /** 读屏念的话，比如「1.2 倍」 */
  text?: string
  testId?: string
}) {
  return <input type="range" className="rg" min={min} max={max} step={step} aria-label={label} aria-valuetext={text} data-testid={testId} value={value} disabled={disabled}
    style={{ '--v': `${(value - min) / (max - min) * 100}%` } as CSSProperties} onChange={event => onChange(Number(event.target.value))}
    onPointerDown={onStart} onPointerUp={onCommit} onPointerCancel={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
}

// 弹层可以叠一层（线索放大盖在侧栏上），只有最上面那层响应退出键和点空白
const layers: symbol[] = []
/** 菜单、抽屉、弹窗的共同行为：打开接过焦点，退出键和点外面关闭，关掉还回焦点。modal 另加暗幕并把 Tab 圈在里面。 */
export function Pop({ label, className, modal, onClose, children }: {
  label: string
  className?: string
  modal?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const node = box.current
    const layer = Symbol(label)
    layers.push(layer)
    const back = document.activeElement
    const top = () => layers.at(-1) === layer
    if (!node?.contains(back)) node?.focus({ preventScroll: true })
    const key = (event: KeyboardEvent) => {
      if (!top()) return
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); close.current() }
      if (event.key !== 'Tab' || !modal || !node) return
      const stops = [...node.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]')]
      const edge = event.shiftKey ? stops[0] : stops.at(-1)
      const at = document.activeElement
      if (edge && at !== edge && at !== node && node.contains(at)) return
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus()
    }
    // 点在打开它的那个按钮上不算点外面，否则先关再开
    const down = (event: PointerEvent) => {
      const target = event.target as Element
      if (top() && !node?.contains(target) && !target.closest?.('[aria-expanded="true"]')) close.current()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', down)
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', down)
      const at = document.activeElement
      if ((!at || at === document.body || node?.contains(at)) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
    }
  }, [label, modal])
  return <>
    {modal && <div className="veil" />}
    <div ref={box} role="dialog" aria-label={label} aria-modal={modal || undefined} tabIndex={-1} className={className}>{children}</div>
  </>
}

export interface TrackAct { name: string; phases: { name: string; state: 'past' | 'now' | 'next' }[] }
/** 全部环节缩成一条线，只展开当前这一幕。没有分幕的本只传一幕、名字留空。 */
export function Track({ acts, onOpen, narrow }: { acts: readonly TrackAct[]; onOpen: () => void; narrow?: boolean }) {
  const at = Math.max(0, acts.findIndex(act => act.phases.some(phase => phase.state === 'now')))
  return <button type="button" className="trk" aria-label="全部环节目录" aria-haspopup="dialog" onClick={onOpen}>
    {acts.map((act, k) => k !== at
      ? narrow ? null : <span key={k} className={k < at ? 'past' : undefined}>{act.name}</span>
      : <span key={k} className="cur">{act.name}
          {act.phases.map((phase, n) => phase.state === 'now'
            ? <Mark key={n}>{phase.name}</Mark>
            : <i key={n} className={phase.state === 'past' ? 'd' : undefined} />)}
        </span>)}
  </button>
}

export function TopBar({ children, tools, onWindow }: {
  children?: ReactNode
  tools?: ReactNode
  onWindow: (command: 'window.minimize' | 'window.maximize' | 'window.close') => void
}) {
  return <header className="top">
    <img className="logo" src={logo} alt="" draggable={false} />
    {children}
    <span className="g" />
    {tools}
    <span className="win">
      <button type="button" aria-label="最小化" onClick={() => onWindow('window.minimize')}><Icon name="min" /></button>
      <button type="button" aria-label="最大化或还原" onClick={() => onWindow('window.maximize')}><Icon name="max" /></button>
      <button type="button" aria-label="关闭" onClick={() => onWindow('window.close')}><Icon name="x" /></button>
    </span>
  </header>
}

const DESIGN = { wide: [1600, 860], narrow: [1000, 820] } as const
/** 稿子的一屏放进任意窗口：整体按比例缩放，多出来的宽高留给布局。 */
export function fitScreen(width: number, height: number) {
  const narrow = width < 1180
  const [w, h] = DESIGN[narrow ? 'narrow' : 'wide']
  const zoom = Math.min(1.6, Math.max(0.72, Math.min(width / w, height / h)))
  // 缩到底仍不够高：放大到 200% 或把窗口压扁时，主持页改用矮排法
  return { narrow, zoom, low: height / zoom < 640 }
}

export function Screen({ tone, className, children, ...rest }: {
  tone: 'lit' | 'dim'
  className?: string
  children: (narrow: boolean) => ReactNode
  'data-testid'?: string
}) {
  const [fit, setFit] = useState(() => fitScreen(window.innerWidth, window.innerHeight))
  useEffect(() => {
    const update = () => setFit(old => {
      const next = fitScreen(window.innerWidth, window.innerHeight)
      return next.zoom === old.zoom && next.narrow === old.narrow && next.low === old.low ? old : next
    })
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return <div className={cx('v3', tone, fit.narrow && 'nar', fit.low && 'low', className)} style={{ zoom: fit.zoom }} {...rest}>{children(fit.narrow)}</div>
}
