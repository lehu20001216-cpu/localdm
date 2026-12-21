import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { V3IconButton } from './V3Controls'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    el => !el.hasAttribute('aria-hidden') && el.tabIndex >= 0,
  )
}

export interface V3PopoverProps {
  open: boolean
  onClose: () => void
  ariaLabel: string
  role?: 'menu' | 'dialog' | 'region'
  withVeil?: boolean
  closeOnOutsideClick?: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
}

export function V3Popover({
  open,
  onClose,
  ariaLabel,
  role = 'dialog',
  withVeil = false,
  closeOnOutsideClick = true,
  className,
  style,
  children,
}: V3PopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return undefined
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const panel = panelRef.current
    if (panel) {
      const focusables = getFocusableElements(panel)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        panel.focus()
      }
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }

    const handlePointerDown = (event: globalThis.MouseEvent) => {
      if (!closeOnOutsideClick || !panelRef.current) return
      if (event.target instanceof Node && !panelRef.current.contains(event.target)) {
        onCloseRef.current()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handlePointerDown)
      previousFocusRef.current?.focus()
    }
  }, [open, closeOnOutsideClick])

  if (!open) return null

  return (
    <>
      {withVeil ? (
        <div
          className="veil"
          aria-hidden="true"
          onClick={() => {
            if (closeOnOutsideClick) onClose()
          }}
        />
      ) : null}
      <div
        ref={panelRef}
        role={role}
        aria-label={ariaLabel}
        tabIndex={-1}
        className={['pop', className].filter(Boolean).join(' ')}
        style={style}
      >
        {children}
      </div>
    </>
  )
}

export interface V3DialogProps {
  open: boolean
  onClose: () => void
  ariaLabel?: string
  ariaLabelledBy?: string
  closeOnBackdropClick?: boolean
  showCloseButton?: boolean
  closeButtonLabel?: string
  className?: string
  style?: CSSProperties
  children: ReactNode
}

export function V3Dialog({
  open,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  closeOnBackdropClick = true,
  showCloseButton = true,
  closeButtonLabel = '关闭',
  className,
  style,
  children,
}: V3DialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return undefined
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const dialog = dialogRef.current
    if (dialog) {
      const focusables = getFocusableElements(dialog)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        dialog.focus()
      }
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      previousFocusRef.current?.focus()
    }
  }, [open])

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !dialogRef.current) return
    const focusables = getFocusableElements(dialogRef.current)
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey) {
      if (document.activeElement === first || document.activeElement === dialogRef.current) {
        event.preventDefault()
        last.focus()
      }
    } else if (document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  if (!open) return null

  return (
    <>
      <div
        className="veil"
        aria-hidden="true"
        onClick={() => {
          if (closeOnBackdropClick) onClose()
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        className={['dlg', className].filter(Boolean).join(' ')}
        style={style}
        onKeyDown={handleDialogKeyDown}
      >
        {showCloseButton ? (
          <V3IconButton
            ariaLabel={closeButtonLabel}
            className="a"
            style={{ right: 20, top: 20 }}
            onClick={onClose}
          >
            <X className="i" aria-hidden="true" />
          </V3IconButton>
        ) : null}
        {children}
      </div>
    </>
  )
}
