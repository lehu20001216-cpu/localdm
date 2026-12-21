import type { ReactNode } from 'react'
import { Minus, Square, X } from 'lucide-react'
import { V3Mark } from './V3Controls'

export interface V3WindowControlsProps {
  onMinimize?: () => void
  onMaximize?: () => void
  onClose?: () => void
  slot?: ReactNode
  className?: string
}

export function V3WindowControls({
  onMinimize,
  onMaximize,
  onClose,
  slot,
  className,
}: V3WindowControlsProps) {
  if (slot) {
    return <span className={['win', className].filter(Boolean).join(' ')}>{slot}</span>
  }
  const interactive = Boolean(onMinimize || onMaximize || onClose)
  const classes = ['win', className].filter(Boolean).join(' ')
  if (!interactive) {
    return (
      <span className={classes} aria-hidden="true">
        <span><Minus className="i" /></span>
        <span><Square className="i" /></span>
        <span><X className="i" /></span>
      </span>
    )
  }
  return (
    <span className={classes}>
      <button type="button" aria-label="最小化窗口" onClick={onMinimize} disabled={!onMinimize}>
        <Minus className="i" aria-hidden="true" />
      </button>
      <button type="button" aria-label="最大化窗口" onClick={onMaximize} disabled={!onMaximize}>
        <Square className="i" aria-hidden="true" />
      </button>
      <button type="button" aria-label="关闭窗口" onClick={onClose} disabled={!onClose}>
        <X className="i" aria-hidden="true" />
      </button>
    </span>
  )
}

export interface V3PhaseAct {
  name: string
  start: number
  end: number
}

export interface V3PhaseTrackProps {
  acts: readonly V3PhaseAct[]
  currentIndex: number
  currentTitle: string
  onClick?: () => void
  ariaLabel?: string
  className?: string
}

export function V3PhaseTrack({
  acts,
  currentIndex,
  currentTitle,
  onClick,
  ariaLabel = '全部环节目录',
  className,
}: V3PhaseTrackProps) {
  const classes = ['trk', className].filter(Boolean).join(' ')
  return (
    <button type="button" className={classes} aria-label={ariaLabel} onClick={onClick}>
      {acts.map(act => {
        const isCurrent = currentIndex >= act.start && currentIndex < act.end
        const isPast = currentIndex >= act.end
        const actClass = isCurrent ? 'cur' : isPast ? 'past' : undefined
        const steps: ReactNode[] = []
        if (isCurrent) {
          for (let idx = act.start; idx < act.end; idx += 1) {
            if (idx === currentIndex) {
              steps.push(<V3Mark key={idx}>{currentTitle}</V3Mark>)
            } else {
              steps.push(<i key={idx} className={idx < currentIndex ? 'd' : undefined} aria-hidden="true" />)
            }
          }
        }
        return (
          <span key={`${act.name}-${act.start}`} className={actClass}>
            {act.name}
            {steps}
          </span>
        )
      })}
    </button>
  )
}

export interface V3TopNavItem {
  id: string
  label: string
  active?: boolean
  onSelect?: () => void
}

export interface V3TopBarProps {
  logo?: ReactNode
  navItems?: readonly V3TopNavItem[]
  leading?: ReactNode
  center?: ReactNode
  actions?: ReactNode
  windowControls?: ReactNode
  showWindowControls?: boolean
  onMinimize?: () => void
  onMaximize?: () => void
  onClose?: () => void
  className?: string
}

export function V3TopBar({
  logo,
  navItems,
  leading,
  center,
  actions,
  windowControls,
  showWindowControls = true,
  onMinimize,
  onMaximize,
  onClose,
  className,
}: V3TopBarProps) {
  const classes = ['top', className].filter(Boolean).join(' ')
  return (
    <header className={classes}>
      {logo}
      {leading}
      {navItems && navItems.length > 0 ? (
        <nav className="r" aria-label="主导航">
          {navItems.map(item => (
            <button
              key={item.id}
              type="button"
              className={['nv', item.active ? 'on' : ''].filter(Boolean).join(' ')}
              aria-current={item.active ? 'page' : undefined}
              onClick={item.onSelect}
            >
              {item.label}
            </button>
          ))}
        </nav>
      ) : null}
      {center}
      <span className="g" />
      {actions}
      {showWindowControls ? (
        <V3WindowControls
          slot={windowControls}
          onMinimize={onMinimize}
          onMaximize={onMaximize}
          onClose={onClose}
        />
      ) : null}
    </header>
  )
}
