import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { ImageIcon } from 'lucide-react'
import type { PcSessionState, PcShellSnapshot } from './pc-shell-contract'
import './styles/host-backdrop.css'

// 两处控件只存浓淡，不留上局的图、摘要或剧本信息。受限存储下仍能当场关闭。
const preference = 'paletale-pc-host-backdrop-v1'
const listeners = new Set<() => void>()
const defaultStrength = 45
let temporary: number | undefined

function readStrength() {
  if (temporary !== undefined) return temporary
  try {
    const raw = window.localStorage.getItem(preference)
    if (raw === null || !/^(?:100|[1-9]?\d)$/.test(raw)) return defaultStrength
    return Number(raw)
  } catch { return defaultStrength }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function setStrength(next: number) {
  try {
    window.localStorage.setItem(preference, String(next))
    temporary = undefined
  } catch { temporary = next }
  listeners.forEach(listener => listener())
}

function StrengthSlider() {
  const value = useSyncExternalStore(subscribe, readStrength)
  return <label className="backdrop-range">
    <input type="range" min={0} max={100} step={5} value={value}
      aria-label="主持背景画面浓淡" aria-valuetext={value ? value + '%' : '已关闭'}
      onChange={event => setStrength(event.currentTarget.valueAsNumber)} />
    <span aria-hidden="true">{value ? value + '%' : '已关闭'}</span>
  </label>
}

export function BackdropControl({ inline = false }: { inline?: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    root.current?.querySelector('input')?.focus()
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function esc(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])
  if (inline) return <StrengthSlider />
  return <div ref={root} className="backdrop-control">
    <button type="button" ref={button} aria-label="背景画面浓淡" title="背景画面浓淡"
      className="icon-btn press" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(current => !current)}><ImageIcon size={18} aria-hidden="true" /></button>
    {open && <div id={id} role="group" aria-label="背景画面" className="backdrop-menu"><StrengthSlider /></div>}
  </div>
}

type BackdropState = Pick<PcShellSnapshot, 'page'> & {
  session: Pick<PcSessionState, 'hasSession' | 'sessionId' | 'state' | 'publicCoverHash'> &
    Partial<Pick<PcSessionState, 'revealedText'>>
}

function Cover({ hash, strength }: { hash: string; strength: number }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <div className="host-backdrop" aria-hidden="true">
    <img alt="" src={'/public-cover/' + hash} draggable={false}
      style={{ opacity: strength / 100 }} onError={() => setFailed(true)} />
  </div>
}

// 背景画与浓淡控件共用可见条件，揭晓/复盘延续本局公开封面，结束或换页不保留。
export function publicHostBackdropHash({ page, session }: BackdropState): string | undefined {
  const hash = session.publicCoverHash
  // 「进入复盘」会标为 Completed；主持屏仍有已揭晓正文时，才保留本局海报。
  const readingRecap = session.state === 'Completed' && Boolean(session.revealedText?.trim())
  const active = session.state === 'Playing' || session.state === 'Paused' || session.state === 'Revealed' || readingRecap
  return page === 'host' && session.hasSession && session.sessionId && active && hash && /^[a-f0-9]{64}$/.test(hash)
    ? hash : undefined
}

export function setHostBackdropStrength(next: number): void {
  const clamped = Number.isFinite(next) ? Math.max(0, Math.min(100, Math.round(next))) : defaultStrength
  setStrength(clamped)
}

export function useHostBackdropStrength(): number {
  return useSyncExternalStore(subscribe, readStrength)
}

export function HostBackdrop({ state, stage }: { state: BackdropState; stage?: boolean }) {
  const strength = useHostBackdropStrength()
  const hash = publicHostBackdropHash(state)
  if (!strength || !hash) return null
  if (stage) return <img key={hash} className="ring" src={'/public-cover/'+hash} aria-hidden="true" draggable={false} alt="" onError={event => { event.currentTarget.hidden=true }} style={{ '--pic':strength } as import('react').CSSProperties} />
  return <Cover key={state.session.sessionId + ':' + hash} hash={hash} strength={strength} />
}
