export type UiSound = 'tap' | 'down' | 'done' | 'land'

const preferenceKey = 'paletale-ui-sound'
let audioContext: AudioContext | null = null

export function isUiSoundEnabled(): boolean {
  return typeof window !== 'undefined' && window.localStorage.getItem(preferenceKey) === 'on'
}

export function setUiSoundEnabled(enabled: boolean): void {
  if (typeof window !== 'undefined') window.localStorage.setItem(preferenceKey, enabled ? 'on' : 'off')
}

export function playUiSound(kind: UiSound): void {
  if (!isUiSoundEnabled() || typeof AudioContext === 'undefined') return

  audioContext ??= new AudioContext()
  const oscillator = audioContext.createOscillator()
  const gain = audioContext.createGain()
  const time = audioContext.currentTime
  const frequency = { tap: 880, down: 520, done: 1320, land: 660 }[kind]

  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(frequency, time)
  if (kind === 'done') oscillator.frequency.exponentialRampToValueAtTime(1760, time + 0.12)
  gain.gain.setValueAtTime(0.0001, time)
  gain.gain.exponentialRampToValueAtTime(0.08, time + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, time + (kind === 'done' ? 0.3 : 0.08))
  oscillator.connect(gain)
  gain.connect(audioContext.destination)
  oscillator.start(time)
  oscillator.stop(time + 0.35)
}
