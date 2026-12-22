import { useState } from 'react'
import type { PcActionRequest } from './pc-shell-contract'
import { Boot } from './v3/Library'

type BootProps = {
  error?: string | null
  onRetry?: () => void
  keyboardOpen?: boolean
  run?: (request: PcActionRequest) => Promise<boolean>
}

function formatBootErrorText(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return '未连上主持服务，请重试。已存进度不受影响。'
  if (trimmed.includes('进度')) return trimmed
  const needsStop = !/[。！？.!?]$/.test(trimmed)
  return `${trimmed}${needsStop ? '。' : ''}已存进度不受影响。`
}

async function copyErrorText(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    throw new Error('clipboard-unavailable')
  }
  await clipboard.writeText(text)
}

// The early load-error branch cannot rely on the ProductionApp chunk, the host bridge or a snapshot.
export function ProductionBoot({ error, onRetry, run }: BootProps) {
  const [retryNonce, setRetryNonce] = useState(0)
  const trimmedError = error?.trim() ?? ''
  const hasError = trimmedError.length > 0
  const errorText = hasError ? formatBootErrorText(trimmedError) : ''
  const onWindow = run
    ? (command: 'window.minimize' | 'window.maximize' | 'window.close') => {
        void run({ command, payload: {} })
      }
    : undefined
  const handleRetry = onRetry
    ? () => {
        setRetryNonce(n => n + 1)
        onRetry()
      }
    : undefined

  return (
    <Boot
      key={hasError ? `err:${retryNonce}:${trimmedError}` : `boot:${retryNonce}`}
      tone="lit"
      onWindow={onWindow}
      error={hasError ? {
        title: '主持服务没起来',
        text: errorText,
        onRetry: handleRetry,
        onLogs: run ? () => { void run({ command: 'settings.open-logs-folder', payload: {} }) } : undefined,
        onCopy: () => copyErrorText(errorText),
      } : undefined}
    />
  )
}
