import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import {
  ChevronDown, Ellipsis, Mic, Minus, Music, Pause, Play, Plus, RotateCcw, ScrollText, Square, Tablet, X, type LucideIcon,
} from 'lucide-react'
import logo from '../assets/ui-app-logo.webp'
import { CLAUDE_MARK, GPT_MARK } from './model-marks'
import '../styles/v3.css'
import './v3-kit.css'

const ICONS = {
  down: ChevronDown, more: Ellipsis, mic: Mic, min: Minus, music: Music, pause: Pause, play: Play, plus: Plus,
  replay: RotateCcw, log: ScrollText, max: Square, tablet: Tablet, x: X,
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
    aria-label={hint ? `${hint}${label}` : label} style={{ ...style, '--hold': `${holdMs}ms` } as CSSProperties}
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

export interface TrackAct { name: string; phases: { name: string; state: 'past' | 'now' | 'next' }[] }
/** 全部环节缩成一条线，只展开当前这一幕。没有分幕的本只传一幕、名字留空。 */
export function Track({ acts, onOpen, narrow }: { acts: readonly TrackAct[]; onOpen: () => void; narrow?: boolean }) {
  const at = Math.max(0, acts.findIndex(act => act.phases.some(phase => phase.state === 'now')))
  return <button type="button" className="trk" aria-label="全部环节目录" onClick={onOpen}>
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
  return { narrow, zoom: Math.min(1.6, Math.max(0.72, Math.min(width / w, height / h))) }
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
      return next.zoom === old.zoom && next.narrow === old.narrow ? old : next
    })
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return <div className={cx('v3', tone, fit.narrow && 'nar', className)} style={{ zoom: fit.zoom }} {...rest}>{children(fit.narrow)}</div>
}
