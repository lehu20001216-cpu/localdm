import { afterEach, describe, expect, it, vi } from 'vitest'
import { playUiSound, setUiSoundEnabled } from './ui-sound'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('共用按键音效', () => {
  it('关闭时不创建音频上下文', () => {
    const AudioContextStub = vi.fn()
    vi.stubGlobal('AudioContext', AudioContextStub)

    playUiSound('tap')

    expect(AudioContextStub).not.toHaveBeenCalled()
  })

  it('完成音使用基线频率、音量包络和时长', () => {
    const oscillator = {
      type: '',
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(), start: vi.fn(), stop: vi.fn(),
    }
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }
    const context = {
      currentTime: 4,
      destination: {},
      createOscillator: vi.fn(() => oscillator),
      createGain: vi.fn(() => gain),
    }
    const AudioContextStub = vi.fn(() => context)
    vi.stubGlobal('AudioContext', AudioContextStub)
    setUiSoundEnabled(true)

    playUiSound('done')

    expect(oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(1320, 4)
    expect(oscillator.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(1760, 4.12)
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.0001, 4)
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(1, 0.08, 4.01)
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(2, 0.0001, 4.3)
    expect(oscillator.stop).toHaveBeenCalledWith(4.35)
  })
})
