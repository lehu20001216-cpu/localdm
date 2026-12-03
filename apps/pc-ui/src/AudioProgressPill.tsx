import { useCallback, useEffect, useRef, useState } from 'react'
import { Headphones, Pause, Play, X } from 'lucide-react'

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
  /** 重播模式下的播放键动作。 */
  onReplay?: () => void
  /** 给了就显示右侧移除按钮。 */
  onRemove?: () => void
  testId?: string
  ariaLabel: string
}

/** 同一时刻只允许一条在响：开始播新的，先把其它条暂停。 */
const live = new Set<() => void>()

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function AudioProgressPill({
  title,
  url,
  durationSeconds,
  badge,
  speaking = false,
  onReplay,
  onRemove,
  testId,
  ariaLabel,
}: AudioProgressPillProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [measured, setMeasured] = useState(0)
  const [unavailable, setUnavailable] = useState(false)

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
    if (!url) {
      onReplay?.()
      return
    }
    if (playing) {
      stopRef.current()
      return
    }
    start()
  }, [url, playing, onReplay, start])

  const seekTo = useCallback(
    (ratio: number) => {
      const element = audioRef.current
      if (!element || duration <= 0) return
      const target = Math.min(duration, Math.max(0, ratio) * duration)
      try {
        element.currentTime = target
      } catch {
        // 元数据还没到时不能跳，忽略这次点击。
      }
      setCurrent(target)
      if (!playing) start()
    },
    [duration, playing, start],
  )

  const onSeek = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    seekTo((event.clientX - rect.left) / rect.width)
  }

  const onSeekKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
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

  const replaying = !url && speaking
  return (
    <div
      className={'fy-audio-pill' + (playing || replaying ? ' is-playing' : '')}
      data-testid={testId}
      role="group"
      aria-label={ariaLabel}
    >
      <span
        className={'fy-audio-pill-fill' + (url ? '' : ' is-sweep')}
        aria-hidden="true"
        style={url ? { width: `${Math.round(fraction * 100)}%` } : undefined}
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
          onClick={onSeek}
          onKeyDown={onSeekKey}
        />
      ) : null}
      <span className="fy-audio-pill-row">
        <button
          type="button"
          className="fy-audio-pill-btn"
          aria-label={playing || replaying ? '暂停这段语音' : '播放这段语音'}
          onClick={toggle}
        >
          {playing || replaying ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <span className="fy-audio-pill-title" title={title} aria-live="polite">
          {url && unavailable ? '语音已过期或无法播放' : title}
        </span>
        {badge ? (
          <span className="fy-audio-pill-badge" aria-label={badge}>
            <Headphones size={11} aria-hidden="true" />
            {badge}
          </span>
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
}
