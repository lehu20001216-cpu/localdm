import type { HTMLAttributes, ReactNode } from 'react'
import { useEffect, useState } from 'react'

export type V3Theme = 'lit' | 'dim'

export function isV3ReducedMotionActive(explicit?: boolean, node?: HTMLElement | null): boolean {
  if (typeof explicit === 'boolean') return explicit
  if (node?.closest('[data-motion="off"]')) return true
  if (typeof document !== 'undefined' && document.querySelector('.v3[data-motion="off"], .fy-shell[data-motion="off"], .app-shell[data-motion="off"]')) {
    return true
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  return false
}

export function useV3ReducedMotion(explicit?: boolean, node?: HTMLElement | null): boolean {
  const [systemReduced, setSystemReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setSystemReduced(mq.matches)
    const onChange = (event: MediaQueryListEvent) => setSystemReduced(event.matches)
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    return undefined
  }, [])

  if (typeof explicit === 'boolean') return explicit
  if (node?.closest('[data-motion="off"]')) return true
  return systemReduced
}

export interface V3SurfaceProps extends HTMLAttributes<HTMLDivElement> {
  theme: V3Theme
  reducedMotion?: boolean
  children?: ReactNode
}

export function V3Surface({
  theme,
  reducedMotion,
  className,
  children,
  ...rest
}: V3SurfaceProps) {
  const classes = ['v3', theme, className].filter(Boolean).join(' ')
  return (
    <div
      className={classes}
      data-motion={reducedMotion ? 'off' : undefined}
      {...rest}
    >
      {children}
    </div>
  )
}
