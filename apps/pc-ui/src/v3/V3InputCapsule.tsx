import type { KeyboardEvent, ReactNode } from 'react'
import { V3ModelBadge } from './V3ModelBadge'

export interface V3InputCapsuleProps {
  value: string
  onValueChange: (value: string) => void
  onSend?: () => void
  placeholder?: string
  inputAriaLabel?: string
  modelLabel?: string
  onModelClick?: () => void
  modelSlot?: ReactNode
  actions?: ReactNode
  sendAriaLabel?: string
  sendDisabled?: boolean
  inputDisabled?: boolean
  className?: string
}

export function V3InputCapsule({
  value,
  onValueChange,
  onSend,
  placeholder = '叫主持人，或按住空格说',
  inputAriaLabel = '对主持人说话',
  modelLabel,
  onModelClick,
  modelSlot,
  actions,
  sendAriaLabel = '发送',
  sendDisabled = false,
  inputDisabled = false,
  className,
}: V3InputCapsuleProps) {
  const canSend = !sendDisabled && !inputDisabled && value.trim().length > 0 && Boolean(onSend)

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    if (event.nativeEvent.isComposing || event.shiftKey) return
    event.preventDefault()
    if (canSend) {
      onSend?.()
    }
  }

  const classes = ['inp', className].filter(Boolean).join(' ')

  return (
    <div className={classes}>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        aria-label={inputAriaLabel}
        disabled={inputDisabled}
        onChange={event => onValueChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      {modelSlot ?? (modelLabel ? (
        <V3ModelBadge
          label={modelLabel}
          onClick={onModelClick}
          interactive={Boolean(onModelClick)}
        />
      ) : null)}
      {actions}
      <button
        type="button"
        className="snd"
        aria-label={sendAriaLabel}
        disabled={!canSend}
        data-ready={canSend ? 'true' : 'false'}
        onClick={() => {
          if (canSend) onSend?.()
        }}
      >
        <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m5 12 7-7 7 7M12 19V5" />
        </svg>
      </button>
    </div>
  )
}
