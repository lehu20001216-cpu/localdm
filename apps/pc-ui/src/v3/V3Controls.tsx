import type { ButtonHTMLAttributes, CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { useRef } from 'react'

export interface V3ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'quiet'
}

export function V3Button({
  variant = 'primary',
  disabled,
  className,
  type = 'button',
  ...rest
}: V3ButtonProps) {
  const classes = ['bt', variant === 'quiet' ? 'q' : '', disabled ? 'off' : '', className]
    .filter(Boolean)
    .join(' ')
  return <button type={type} className={classes} disabled={disabled} {...rest} />
}

export type V3TextButtonProps = ButtonHTMLAttributes<HTMLButtonElement>

export function V3TextButton({
  disabled,
  className,
  type = 'button',
  ...rest
}: V3TextButtonProps) {
  const classes = ['tx', disabled ? 'off' : '', className].filter(Boolean).join(' ')
  return <button type={type} className={classes} disabled={disabled} {...rest} />
}

export interface V3IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  ariaLabel: string
  active?: boolean
}

export function V3IconButton({
  ariaLabel,
  active = false,
  disabled,
  className,
  title,
  type = 'button',
  ...rest
}: V3IconButtonProps) {
  const classes = ['ib', active ? 'on' : '', disabled ? 'off' : '', className].filter(Boolean).join(' ')
  return (
    <button
      type={type}
      className={classes}
      aria-label={ariaLabel}
      aria-pressed={active || undefined}
      title={title ?? ariaLabel}
      disabled={disabled}
      {...rest}
    />
  )
}

export interface V3SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  ariaLabel?: string
}

export function V3Switch({
  checked,
  onCheckedChange,
  disabled = false,
  ariaLabel = '开关',
  className,
  ...rest
}: V3SwitchProps) {
  const classes = ['sw', checked ? 'on' : '', disabled ? 'off' : '', className].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-sw=""
      disabled={disabled}
      className={classes}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked)
      }}
      {...rest}
    />
  )
}

export interface V3SegmentedOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
}

export interface V3SegmentedControlProps<T extends string = string> {
  options: readonly V3SegmentedOption<T>[]
  value: T
  onValueChange: (value: T) => void
  ariaLabel: string
  className?: string
}

export function V3SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  className,
}: V3SegmentedControlProps<T>) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])

  const moveSelection = (startIndex: number, step: 1 | -1) => {
    const count = options.length
    if (count === 0) return
    for (let offset = 1; offset <= count; offset += 1) {
      const nextIndex = (startIndex + step * offset + count) % count
      const opt = options[nextIndex]
      if (!opt.disabled) {
        onValueChange(opt.value)
        buttonRefs.current[nextIndex]?.focus()
        return
      }
    }
  }

  const moveBoundary = (fromEnd: boolean) => {
    if (fromEnd) {
      for (let idx = options.length - 1; idx >= 0; idx -= 1) {
        const opt = options[idx]
        if (!opt.disabled) {
          onValueChange(opt.value)
          buttonRefs.current[idx]?.focus()
          return
        }
      }
      return
    }
    for (let idx = 0; idx < options.length; idx += 1) {
      const opt = options[idx]
      if (!opt.disabled) {
        onValueChange(opt.value)
        buttonRefs.current[idx]?.focus()
        return
      }
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      moveSelection(index, 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveSelection(index, -1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveBoundary(false)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveBoundary(true)
    }
  }

  const classes = ['seg', className].filter(Boolean).join(' ')

  return (
    <span className={classes} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={el => { buttonRefs.current[index] = el }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={option.disabled}
            className={selected ? 'on' : undefined}
            data-seg=""
            onClick={() => {
              if (!option.disabled) onValueChange(option.value)
            }}
            onKeyDown={event => handleKeyDown(event, index)}
          >
            {option.label}
          </button>
        )
      })}
    </span>
  )
}

export function V3Mark({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={['mk', className].filter(Boolean).join(' ')}>{children}</span>
}

export function V3Dot({ className }: { className?: string }) {
  return <span className={['dot', className].filter(Boolean).join(' ')} aria-hidden="true" />
}

export interface V3WaveformProps {
  bars?: number
  className?: string
  style?: CSSProperties
}

export function V3Waveform({ bars = 12, className, style }: V3WaveformProps) {
  const items: ReactNode[] = []
  for (let idx = 0; idx < bars; idx += 1) {
    const height = Math.round(6 + Math.abs(Math.sin(idx * 1.7) * Math.cos(idx * 0.6)) * 22)
    items.push(<i key={idx} style={{ height: `${height}px` }} />)
  }
  return (
    <span className={['wv', className].filter(Boolean).join(' ')} style={style} aria-hidden="true">
      {items}
    </span>
  )
}
