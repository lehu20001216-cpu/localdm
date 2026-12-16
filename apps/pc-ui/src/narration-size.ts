import { useCallback, useEffect, useState } from 'react'

export type NarrationSizeKey = 'compact' | 'standard' | 'comfort' | 'theater'
export type NarrationSizePx = '16' | '20' | '24' | '30'

export const NARRATION_SIZE_STORAGE_KEY = 'localdm.pc.narrationSize'
export const NARRATION_SIZE_EVENT = 'localdm:narration-size'

export interface NarrationSizeOption {
  readonly value: NarrationSizeKey
  readonly px: NarrationSizePx
  readonly label: string
  readonly settingsLabel: string
  readonly cssVar: string
}

export const NARRATION_SIZE_OPTIONS: ReadonlyArray<NarrationSizeOption> = [
  { value: 'compact', px: '16', label: '紧凑', settingsLabel: '紧凑 16px', cssVar: 'var(--fs-16)' },
  { value: 'standard', px: '20', label: '标准', settingsLabel: '标准 20px', cssVar: 'var(--fs-20)' },
  { value: 'comfort', px: '24', label: '舒适', settingsLabel: '舒适 24px', cssVar: 'var(--fs-24)' },
  { value: 'theater', px: '30', label: '剧场', settingsLabel: '剧场 30px', cssVar: 'var(--fs-30)' },
]

export const NARRATION_SIZE_PX: Readonly<Record<NarrationSizeKey, NarrationSizePx>> = {
  compact: '16',
  standard: '20',
  comfort: '24',
  theater: '30',
}

export function isNarrationSizeKey(value: unknown): value is NarrationSizeKey {
  return value === 'compact' || value === 'standard' || value === 'comfort' || value === 'theater'
}

export function normalizeNarrationSize(raw: unknown): NarrationSizeKey {
  if (typeof raw !== 'string') return 'standard'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'compact' || normalized === '16' || normalized === '16px') return 'compact'
  if (normalized === 'comfort' || normalized === 'comfortable' || normalized === '24' || normalized === '24px') return 'comfort'
  if (normalized === 'theater' || normalized === '30' || normalized === '30px') return 'theater'
  if (normalized === 'standard' || normalized === '20' || normalized === '20px') return 'standard'
  return 'standard'
}

export function readNarrationSize(): NarrationSizeKey {
  try {
    if (typeof window === 'undefined') return 'standard'
    return normalizeNarrationSize(window.localStorage.getItem(NARRATION_SIZE_STORAGE_KEY))
  } catch {
    return 'standard'
  }
}

export function writeNarrationSize(next: unknown): NarrationSizeKey {
  const canonical = normalizeNarrationSize(next)
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(NARRATION_SIZE_STORAGE_KEY, canonical)
    }
  } catch {
    /* ignore storage restrictions */
  }
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<NarrationSizeKey>(NARRATION_SIZE_EVENT, { detail: canonical }))
    }
  } catch {
    /* ignore CustomEvent/dispatch restrictions */
  }
  return canonical
}

export function useNarrationSize(): [NarrationSizeKey, (next: NarrationSizeKey) => void] {
  const [size, setSize] = useState<NarrationSizeKey>(readNarrationSize)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onStorage = (event: StorageEvent) => {
      if (event.key === null) {
        setSize(readNarrationSize())
        return
      }
      if (event.key !== NARRATION_SIZE_STORAGE_KEY) return
      setSize(normalizeNarrationSize(event.newValue))
    }
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail
      setSize(typeof detail === 'string' && detail.trim() !== '' ? normalizeNarrationSize(detail) : readNarrationSize())
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener(NARRATION_SIZE_EVENT, onCustom)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(NARRATION_SIZE_EVENT, onCustom)
    }
  }, [])
  const update = useCallback((next: NarrationSizeKey) => {
    const canonical = writeNarrationSize(next)
    setSize(canonical)
  }, [])
  return [size, update]
}
