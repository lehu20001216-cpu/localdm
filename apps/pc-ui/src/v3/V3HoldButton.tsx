import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useV3ReducedMotion } from './V3Surface'

export interface V3HoldButtonProps {
  eyebrow?: string
  label: string
  durationMs?: number
  disabled?: boolean
  reducedMotion?: boolean
  onConfirm: () => void
  onHoldStart?: () => void
  onHoldCancel?: () => void
  className?: string
  style?: CSSProperties
  ariaLabel?: string
  testId?: string
  children?: ReactNode
}

export function V3HoldButton({
  eyebrow,
  label,
  durationMs = 900,
  disabled = false,
  reducedMotion,
  onConfirm,
  onHoldStart,
  onHoldCancel,
  className,
  style,
  ariaLabel,
  testId,
  children,
}: V3HoldButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const [holding, setHolding] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeModeRef = useRef<'pointer' | 'keyboard' | null>(null)
  const confirmedInCycleRef = useRef(false)
  const onConfirmRef = useRef(onConfirm)
  const onHoldStartRef = useRef(onHoldStart)
  const onHoldCancelRef = useRef(onHoldCancel)

  useEffect(() => {
    onConfirmRef.current = onConfirm
    onHoldStartRef.current = onHoldStart
    onHoldCancelRef.current = onHoldCancel
  }, [onConfirm, onHoldStart, onHoldCancel])

  const effectiveReducedMotion = useV3ReducedMotion(reducedMotion, buttonRef.current)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const cancelHold = useCallback((notifyCancel: boolean) => {
    const wasActive = activeModeRef.current !== null || timerRef.current !== null
    clearTimer()
    activeModeRef.current = null
    setHolding(false)
    if (notifyCancel && wasActive && !confirmedInCycleRef.current) {
      onHoldCancelRef.current?.()
    }
  }, [clearTimer])

  const startHold = useCallback((mode: 'pointer' | 'keyboard') => {
    if (disabled) return
    if (activeModeRef.current !== null || confirmedInCycleRef.current) return
    activeModeRef.current = mode
    confirmedInCycleRef.current = false
    setHolding(true)
    onHoldStartRef.current?.()
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      confirmedInCycleRef.current = true
      activeModeRef.current = null
      setHolding(false)
      onConfirmRef.current()
    }, durationMs)
  }, [disabled, durationMs, clearTimer])

  useEffect(() => {
    if (disabled) {
      cancelHold(true)
      confirmedInCycleRef.current = false
    }
  }, [disabled, cancelHold])

  useEffect(() => () => clearTimer(), [clearTimer])

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    confirmedInCycleRef.current = false
    startHold('pointer')
  }

  const handlePointerEnd = () => {
    if (activeModeRef.current === 'pointer') {
      cancelHold(true)
    }
    confirmedInCycleRef.current = false
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (disabled || event.repeat) return
    startHold('keyboard')
  }

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (activeModeRef.current === 'keyboard') {
      cancelHold(true)
    }
    confirmedInCycleRef.current = false
  }

  const handleBlur = () => {
    cancelHold(true)
    confirmedInCycleRef.current = false
  }

  const classes = ['hold', holding ? 'dn' : '', disabled ? 'off' : '', className].filter(Boolean).join(' ')
  const mergedStyle = {
    '--hold-ms': effectiveReducedMotion ? '0ms' : `${durationMs}ms`,
    ...style,
  } as CSSProperties

  return (
    <button
      ref={buttonRef}
      type="button"
      className={classes}
      style={mergedStyle}
      disabled={disabled}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel}
      data-hold=""
      data-holding={holding ? 'true' : 'false'}
      data-reduced-motion={effectiveReducedMotion ? 'true' : 'false'}
      data-testid={testId}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
    >
      {children ?? (
        <span>
          {eyebrow ? <small>{eyebrow}</small> : null}
          <b>{label}</b>
        </span>
      )}
    </button>
  )
}
