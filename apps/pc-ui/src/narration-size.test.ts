import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NARRATION_SIZE_EVENT,
  NARRATION_SIZE_PX,
  NARRATION_SIZE_STORAGE_KEY,
  isNarrationSizeKey,
  normalizeNarrationSize,
  readNarrationSize,
  writeNarrationSize,
} from './narration-size'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('narration-size helper', () => {
  it('normalizes canonical keys, legacy numeric/px strings, and comfortable alias', () => {
    expect(normalizeNarrationSize('compact')).toBe('compact')
    expect(normalizeNarrationSize('standard')).toBe('standard')
    expect(normalizeNarrationSize('comfort')).toBe('comfort')
    expect(normalizeNarrationSize('theater')).toBe('theater')

    expect(normalizeNarrationSize('16')).toBe('compact')
    expect(normalizeNarrationSize('16px')).toBe('compact')
    expect(normalizeNarrationSize(' 20 ')).toBe('standard')
    expect(normalizeNarrationSize('20PX')).toBe('standard')
    expect(normalizeNarrationSize('24')).toBe('comfort')
    expect(normalizeNarrationSize('24px')).toBe('comfort')
    expect(normalizeNarrationSize('comfortable')).toBe('comfort')
    expect(normalizeNarrationSize(' Comfortable ')).toBe('comfort')
    expect(normalizeNarrationSize('30')).toBe('theater')
    expect(normalizeNarrationSize('30px')).toBe('theater')

    expect(normalizeNarrationSize('')).toBe('standard')
    expect(normalizeNarrationSize('invalid')).toBe('standard')
    expect(normalizeNarrationSize(null)).toBe('standard')
    expect(normalizeNarrationSize(undefined)).toBe('standard')
  })

  it('maps canonical keys to pixel preview tokens and validates canonical keys', () => {
    expect(NARRATION_SIZE_PX).toEqual({
      compact: '16',
      standard: '20',
      comfort: '24',
      theater: '30',
    })
    expect(isNarrationSizeKey('comfort')).toBe(true)
    expect(isNarrationSizeKey('comfortable')).toBe(false)
    expect(isNarrationSizeKey('24')).toBe(false)
  })

  it('reads legacy stored values without resetting to standard', () => {
    localStorage.setItem(NARRATION_SIZE_STORAGE_KEY, '16')
    expect(readNarrationSize()).toBe('compact')

    localStorage.setItem(NARRATION_SIZE_STORAGE_KEY, '24px')
    expect(readNarrationSize()).toBe('comfort')

    localStorage.setItem(NARRATION_SIZE_STORAGE_KEY, 'comfortable')
    expect(readNarrationSize()).toBe('comfort')

    localStorage.setItem(NARRATION_SIZE_STORAGE_KEY, '30')
    expect(readNarrationSize()).toBe('theater')
  })

  it('writes canonical key and dispatches CustomEvent with canonical detail', () => {
    const received: unknown[] = []
    const onEvent = (event: Event) => {
      received.push((event as CustomEvent<unknown>).detail)
    }
    window.addEventListener(NARRATION_SIZE_EVENT, onEvent)
    try {
      expect(writeNarrationSize('30')).toBe('theater')
      expect(localStorage.getItem(NARRATION_SIZE_STORAGE_KEY)).toBe('theater')
      expect(received).toEqual(['theater'])

      expect(writeNarrationSize('comfortable')).toBe('comfort')
      expect(localStorage.getItem(NARRATION_SIZE_STORAGE_KEY)).toBe('comfort')
      expect(received).toEqual(['theater', 'comfort'])
    } finally {
      window.removeEventListener(NARRATION_SIZE_EVENT, onEvent)
    }
  })

  it('falls back gracefully when localStorage or CustomEvent throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(readNarrationSize()).toBe('standard')

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    const dispatched: unknown[] = []
    const onEvent = (event: Event) => dispatched.push((event as CustomEvent<unknown>).detail)
    window.addEventListener(NARRATION_SIZE_EVENT, onEvent)
    try {
      expect(() => writeNarrationSize('theater')).not.toThrow()
      expect(dispatched).toEqual(['theater'])
    } finally {
      window.removeEventListener(NARRATION_SIZE_EVENT, onEvent)
    }

    const origCustomEvent = window.CustomEvent
    const origGlobalCustomEvent = globalThis.CustomEvent
    const throwingCustomEvent = function () {
      throw new Error('CustomEvent unavailable')
    } as unknown as typeof CustomEvent
    vi.stubGlobal('CustomEvent', throwingCustomEvent)
    Object.defineProperty(window, 'CustomEvent', { value: throwingCustomEvent, configurable: true, writable: true })
    try {
      expect(() => writeNarrationSize('compact')).not.toThrow()
    } finally {
      vi.stubGlobal('CustomEvent', origGlobalCustomEvent)
      Object.defineProperty(window, 'CustomEvent', { value: origCustomEvent, configurable: true, writable: true })
    }
  })
})
