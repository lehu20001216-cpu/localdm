import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Headphones, Pause, Play, RotateCw, VolumeX, X } from 'lucide-react'

/**
 * 一条单行语音胶囊：左边播放键、中间一行标题、右边时钟，底层是横向铺满的高度填充条。
 *
 * 两种形态共用同一个外壳，只有「能不能拖动」不同：
 * - 有真实音频（本局玩家原声、刚录好的听写片段）→ 浏览器直接播，可点任意水平位置跳转；
 * - 只有重播指令（主持回复）→ 点播放键让宿主重新开口，说话期间填充条走呼吸态。
 *
 * 不新增任何主题色：填充一律用既有的 --brass 半透明。
 */
export interface AudioProgressPillProps {
  title: string
  /** 真实音频地址（同源）；没有就是重播模式。 */
  url?: string
  /** 元数据里的时长，测出来之前先用它算进度。 */
  durationSeconds?: number
  /** 胶囊右侧的极小徽标，例如「🎧 仅你可听」。 */
  badge?: string
  /** 重播模式下：宿主正在读这一条。 */
  speaking?: boolean
  /** capsule = 设计稿 p4s2 的 .vc 语音胶囊（圆形播放钮 + 两根声纹行 + 等宽时间）；waveform = 听写条内的旧声纹。 */
  presentation?: 'linear' | 'waveform' | 'capsule'
  /** 重播模式下的播放键动作。 */
  onReplay?: () => void
  /** 重播模式下：停止当前朗读。 */
  onStopReplay?: () => void
  /** 给了就显示右侧移除按钮。 */
  onRemove?: () => void
  testId?: string
  ariaLabel: string
}

/** 同一时刻只允许一条在响：开始播新的，先把其它条暂停。 */
const live = new Set<() => void>()
const waveformHeights: readonly number[] = [6, 11, 16, 9, 19, 14, 7, 17, 21, 12, 8, 18, 15, 10, 20, 13, 7, 16, 19, 11, 8, 15, 12, 9]
const PLAYBACK_RATES = [0.8, 1, 1.25, 1.5] as const

function formatRate(rate: number): string {
  return Number.isInteger(rate) ? `${rate}.0x` : `${rate}x`
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export const AudioProgressPill = memo(function AudioProgressPill({
  title,
  url,
  durationSeconds,
  badge,
  speaking = false,
  presentation = 'linear',
  onReplay,
  onStopReplay,
  onRemove,
  testId,
  ariaLabel,
}: AudioProgressPillProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const draggingRef = useRef(false)
  const pointerSoughtRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [measured, setMeasured] = useState(0)
  const [unavailable, setUnavailable] = useState(false)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const playbackRateRef = useRef(playbackRate)
  playbackRateRef.current = playbackRate

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.defaultPlaybackRate = playbackRate
      audioRef.current.playbackRate = playbackRate
    }
  }, [playbackRate])

  useEffect(() => {
    setUnavailable(false)
    if (!url) {
      audioRef.current = null
      setPlaying(false)
      setCurrent(0)
      setMeasured(0)
      return
    }

    const element = new Audio(url)
    element.preload = 'metadata'
    element.defaultPlaybackRate = playbackRateRef.current
    element.playbackRate = playbackRateRef.current
    audioRef.current = element
    const onTime = () => setCurrent(element.currentTime || 0)
    const onMeta = () => setMeasured(Number.isFinite(element.duration) ? element.duration : 0)
    const onPlay = () => {
      setPlaying(true)
      setUnavailable(false)
    }
    const onPause = () => setPlaying(false)
    const onError = () => {
      setPlaying(false)
      setUnavailable(true)
    }
    const onEnded = () => {
      setPlaying(false)
      setCurrent(Number.isFinite(element.duration) ? element.duration : 0)
    }
    const stop = () => {
      try {
        // 已经在停的就不必再叫一次 pause：空转调用在某些宿主里会打出无意义的报错。
        if (!element.paused) element.pause()
      } catch {
        // 没接上音频设备的机器上 pause 也可能抛；不挡阅读。
      }
    }
    stopRef.current = stop
    live.add(stop)
    element.addEventListener('timeupdate', onTime)
    element.addEventListener('loadedmetadata', onMeta)
    element.addEventListener('durationchange', onMeta)
    element.addEventListener('play', onPlay)
    element.addEventListener('pause', onPause)
    element.addEventListener('ended', onEnded)
    element.addEventListener('error', onError)
    return () => {
      live.delete(stop)
      stop()
      element.removeEventListener('timeupdate', onTime)
      element.removeEventListener('loadedmetadata', onMeta)
      element.removeEventListener('durationchange', onMeta)
      element.removeEventListener('play', onPlay)
      element.removeEventListener('pause', onPause)
      element.removeEventListener('ended', onEnded)
      element.removeEventListener('error', onError)
      audioRef.current = null
    }
  }, [url])

  const duration = measured > 0 ? measured : (durationSeconds && durationSeconds > 0 ? durationSeconds : 0)
  const fraction = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0

  const start = useCallback(() => {
    const element = audioRef.current
    if (!element) return
    for (const stop of live) {
      if (stop !== stopRef.current) stop()
    }
    const onFailure = () => {
      if (audioRef.current !== element) return
      setPlaying(false)
      setUnavailable(true)
    }
    try {
      void Promise.resolve(element.play()).catch(onFailure)
    } catch {
      onFailure()
    }
  }, [])

  const toggle = useCallback(() => {
    if (unavailable) return
    if (!url) {
      if (speaking) {
        onStopReplay?.()
        return
      }
      onReplay?.()
      return
    }
    if (playing) {
      stopRef.current()
      return
    }
    start()
  }, [unavailable, url, speaking, playing, onStopReplay, onReplay, start])

  const seekTo = useCallback(
    (ratio: number) => {
      if (unavailable) return
      const element = audioRef.current
      if (!element) return
      if (duration <= 0) {
        if (!playing) start()
        return
      }
      const target = Math.min(duration, Math.max(0, ratio) * duration)
      try {
        element.currentTime = target
      } catch {
        // 元数据还没到时不能跳，忽略这次点击。
      }
      setCurrent(target)
      if (!playing) start()
    },
    [duration, playing, start, unavailable],
  )

  const seekFromClientX = (target: HTMLElement, clientX: number) => {
    const rect = target.getBoundingClientRect()
    if (rect.width <= 0) return
    seekTo((clientX - rect.left) / rect.width)
  }

  const onSeek = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (unavailable) return
    if (pointerSoughtRef.current) {
      pointerSoughtRef.current = false
      return
    }
    seekFromClientX(event.currentTarget, event.clientX)
  }

  const onSeekPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (unavailable || event.button !== 0) return
    draggingRef.current = true
    pointerSoughtRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    seekFromClientX(event.currentTarget, event.clientX)
  }

  const onSeekPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current || unavailable) return
    seekFromClientX(event.currentTarget, event.clientX)
  }

  const onSeekPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const onSeekKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (unavailable) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      seekTo(fraction + 0.05)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      seekTo(fraction - 0.05)
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      toggle()
    }
  }

  const cyclePlaybackRate = useCallback(() => {
    setPlaybackRate(prev => {
      const idx = PLAYBACK_RATES.indexOf(prev as (typeof PLAYBACK_RATES)[number])
      return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]
    })
  }, [])

  const retry = useCallback(() => {
    setUnavailable(false)
    if (url) {
      const element = audioRef.current
      if (!element) return
      try {
        element.defaultPlaybackRate = playbackRateRef.current
        element.load()
        element.playbackRate = playbackRateRef.current
      } catch {
        // 某些测试替身未实现 load()，继续尝试播放。
      }
      start()
      return
    }
    onReplay?.()
  }, [url, start, onReplay])

  const replaying = !url && speaking
  const playDisabled = unavailable || (!url && !onReplay && !speaking) || (replaying && !onStopReplay)
  const capsule = presentation === 'capsule'
  const capsuleExpired = capsule && (unavailable || (!url && !onReplay)) && !playing && !replaying
  const canRetry = Boolean(url || onReplay)
  const rateTestId = testId ? `${testId}-rate` : 'audio-pill-rate'
  const retryTestId = testId ? `${testId}-retry` : 'audio-pill-retry'
  if (capsule && capsuleExpired) {
    // 设计稿 #p4s2 .vc.exp：声纹换成虚线，右侧直接写「语音已过期」，支持内联重试。
    return (
      <div className="vc exp" data-testid={testId} role="group" aria-label={ariaLabel}>
        <button type="button" className="vc-btn press" aria-label="语音已过期" disabled>
          <VolumeX size={13} />
        </button>
        <i className="vc-dash" aria-hidden="true" />
        <span className="vc-exp-txt">语音已过期</span>
        {canRetry ? (
          <button
            type="button"
            className="vc-retry press"
            data-testid={retryTestId}
            aria-label="重试播放这段语音"
            onClick={retry}
          >
            <RotateCw size={11} aria-hidden="true" />
            <span>重试</span>
          </button>
        ) : null}
        {onRemove ? (
          <button type="button" className="vc-btn press" aria-label="移除这段语音" onClick={onRemove}>
            <X size={12} />
          </button>
        ) : null}
        <span className="sr-only">{title}</span>
      </div>
    )
  }
  if (capsule) {
    const percent = Math.round(fraction * 100)
    return (
      <div className={'vc' + (playing || replaying ? ' playing' : '')} data-testid={testId} role="group" aria-label={ariaLabel}>
        <button
          type="button"
          className="vc-btn press"
          aria-label={playing || replaying ? '暂停这段语音' : '播放这段语音'}
          disabled={playDisabled}
          onClick={toggle}
        >
          {playing || replaying ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <span className="vc-bars" style={{ '--prog': fraction } as React.CSSProperties}>
          <span
            role="img"
            aria-label="语音声纹"
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          >
            <span className="vc-row base" aria-hidden="true">
              {waveformHeights.map((height, index) => <i key={index} style={{ height: `${height}px` }} />)}
            </span>
            <span className="vc-row lit" aria-hidden="true">
              {waveformHeights.map((height, index) => <i key={index} style={{ height: `${height}px` }} />)}
            </span>
            <i className="vc-beam" aria-hidden="true" />
          </span>
          {url ? (
            <button
              type="button"
              role="slider"
              aria-label="点击或拖动跳转播放位置"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(current)}
              aria-valuetext={`${clock(current)} / ${duration > 0 ? clock(duration) : '未知时长'}`}
              disabled={unavailable}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                background: 'transparent',
                border: 0,
                padding: 0,
                cursor: unavailable ? 'default' : 'pointer',
              }}
              onClick={onSeek}
              onPointerDown={onSeekPointerDown}
              onPointerMove={onSeekPointerMove}
              onPointerUp={onSeekPointerUp}
              onPointerCancel={onSeekPointerUp}
              onKeyDown={onSeekKey}
            />
          ) : null}
        </span>
        {url ? (
          <button
            type="button"
            className="vc-rate press"
            data-testid={rateTestId}
            aria-label={`播放倍速 ${formatRate(playbackRate)}，点击切换`}
            onClick={cyclePlaybackRate}
          >
            {formatRate(playbackRate)}
          </button>
        ) : null}
        <span className="vc-tm">{`${clock(current)} / ${duration > 0 ? clock(duration) : '--:--'}`}</span>
        {onRemove ? (
          <button type="button" className="vc-btn press" aria-label="移除这段语音" onClick={onRemove}>
            <X size={12} />
          </button>
        ) : null}
        {badge ? <span className="vc-tm">{badge}</span> : null}
        <span className="sr-only">{title}（已播 {percent}%）</span>
      </div>
    )
  }
  return (
    <div
      className={'fy-audio-pill' + (playing || replaying ? ' is-playing' : '') + (url ? ' has-audio-file' : '') + (presentation === 'waveform' ? ' is-waveform' : '') + (unavailable ? ' is-unavailable' : '')}
      data-testid={testId}
      role="group"
      aria-label={ariaLabel}
    >
      <span
        className={'fy-audio-pill-fill' + (url ? '' : ' is-sweep')}
        aria-hidden="true"
        style={url ? { transform: `scaleX(${fraction})` } : undefined}
      />
      {url ? (
        <button
          type="button"
          className="fy-audio-pill-seek"
          role="slider"
          aria-label="点击或拖动跳转播放位置"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          aria-valuetext={`${clock(current)} / ${duration > 0 ? clock(duration) : '未知时长'}`}
          disabled={unavailable}
          onClick={onSeek}
          onPointerDown={onSeekPointerDown}
          onPointerMove={onSeekPointerMove}
          onPointerUp={onSeekPointerUp}
          onPointerCancel={onSeekPointerUp}
          onKeyDown={onSeekKey}
        />
      ) : null}
      <span className="fy-audio-pill-row">
        <button
          type="button"
          className="fy-audio-pill-btn"
          aria-label={unavailable ? '语音已过期或无法播放' : playing || replaying ? '暂停这段语音' : '播放这段语音'}
          disabled={playDisabled}
          onClick={toggle}
        >
          {unavailable ? <VolumeX size={13} /> : playing || replaying ? <Pause size={13} /> : <Play size={13} />}
        </button>
        {presentation === 'waveform' && (
          <span className="fy-audio-pill-wave" role="img" aria-label="语音声纹">
            <span className="fy-audio-pill-wave-base" aria-hidden="true">
              {waveformHeights.map((height, index) => <i key={index} style={{ height: `${height}px` }} />)}
            </span>
            <span className="fy-audio-pill-wave-lit" aria-hidden="true" style={{ clipPath: `inset(0 ${100 - Math.round(fraction * 100)}% 0 0)` }}>
              {waveformHeights.map((height, index) => <i key={index} style={{ height: `${height}px` }} />)}
            </span>
            <i className="fy-audio-pill-wave-beam" aria-hidden="true" style={{ left: `${Math.round(fraction * 100)}%` }} />
          </span>
        )}
        <span className="fy-audio-pill-title" title={title} aria-live="polite">
          {url && unavailable ? '语音已过期或无法播放' : title}
        </span>
        {unavailable && canRetry ? (
          <button
            type="button"
            className="fy-audio-pill-retry"
            data-testid={retryTestId}
            aria-label="重试播放这段语音"
            onClick={retry}
          >
            <RotateCw size={11} aria-hidden="true" />
            <span>重试</span>
          </button>
        ) : null}
        {badge ? (
          <span className="fy-audio-pill-badge">
            <Headphones size={11} aria-hidden="true" />
            {badge}
          </span>
        ) : null}
        {url && !unavailable ? (
          <button
            type="button"
            className="fy-audio-pill-rate"
            data-testid={rateTestId}
            aria-label={`播放倍速 ${formatRate(playbackRate)}，点击切换`}
            onClick={cyclePlaybackRate}
          >
            {formatRate(playbackRate)}
          </button>
        ) : null}
        <span className="fy-audio-pill-clock">{`${clock(current)} / ${duration > 0 ? clock(duration) : '--:--'}`}</span>
        {onRemove ? (
          <button type="button" className="fy-audio-pill-remove" aria-label="移除这段语音" onClick={onRemove}>
            <X size={12} />
          </button>
        ) : null}
      </span>
    </div>
  )
})
