import { useState, type ReactNode } from 'react'
import { Face, Mark } from './kit'

/** 倒计时。秒数由外面算好传进来，这里只管显示；命令没给就不出对应的按钮。 */
export interface ClockProps {
  state: 'idle' | 'running' | 'paused' | 'ended'
  /** 还剩多少秒，idle 时不看 */
  seconds: number
  /** 可以直接点的分钟数 */
  presets: readonly number[]
  onStart?: (minutes: number) => void
  onAdd?: (minutes: number) => void
  /** 减到不足一分钟时别给，免得一按就到点 */
  onLess?: (minutes: number) => void
  onPauseToggle?: () => void
  onCancel?: () => void
  busy?: boolean
}
export interface Reader {
  id: string
  name: string
  face: string | null
  /** 读到第几页、一共几页；平板还没报上来就传 null */
  page: number | null
  total: number | null
  done: boolean
  offline?: boolean
}
/** 座位下面那行小字：谁读完了、谁还差几页 */
export const readNote = (reader: Reader) => reader.done ? '读完了' : reader.page && reader.total ? `还差 ${reader.total - reader.page} 页` : reader.total ? '还没翻' : undefined

export interface ReadingProps {
  title: string
  clock: ClockProps
  readers: readonly Reader[]
  /** 主持人这一环说了、但没有念出声的话 */
  said?: string
}

export function clockText(seconds: number) {
  const left = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

/** 选几分钟：点现成的，或自己填 1 到 120。 */
export function ClockStart({ clock, onStarted }: { clock: ClockProps; onStarted?: () => void }) {
  const [own, setOwn] = useState('')
  const minutes = Number(own)
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 120
  const start = (value: number) => { clock.onStart?.(value); onStarted?.() }
  if (!clock.onStart) return null
  return <form className="clk0" aria-label="计时多久" onSubmit={event => { event.preventDefault(); if (valid && !clock.busy) start(minutes) }}>
    {clock.presets.map(value => <button key={value} type="button" className="mins" disabled={clock.busy} aria-label={`计时 ${value} 分钟`}
      onClick={() => start(value)}><b className="num">{value}</b>分</button>)}
    <label className="mins own"><input className="num" inputMode="numeric" maxLength={3} aria-label="自己定几分钟，1 到 120" placeholder="几"
      value={own} onChange={event => setOwn(event.target.value.replace(/[^0-9]/g, ''))} />分</label>
    {own && <button type="submit" className="bt" disabled={!valid || clock.busy}>{valid ? '开始计时' : '1 到 120 分钟'}</button>}
  </form>
}

export function ClockActions({ clock }: { clock: ClockProps }) {
  const ended = clock.state === 'ended'
  return <div className="r clk1">
    {clock.onAdd && [1, 5].map(minutes => <button key={minutes} type="button" className="tx" disabled={clock.busy} onClick={() => clock.onAdd?.(minutes)}>加 {minutes} 分钟</button>)}
    {clock.onLess && !ended && <button type="button" className="tx" disabled={clock.busy} onClick={() => clock.onLess?.(5)}>减 5 分钟</button>}
    {clock.onPauseToggle && !ended && <button type="button" className="tx" disabled={clock.busy} onClick={clock.onPauseToggle}>{clock.state === 'paused' ? '接着计时' : '停一下'}</button>}
    {clock.onCancel && <button type="button" className="tx" disabled={clock.busy} onClick={clock.onCancel}>{ended ? '收起' : '不计时了'}</button>}
  </div>
}

/** 不是读本的环节也能计时：一行小字，放在主持人的话下面。 */
export function SmallClock({ clock }: { clock: ClockProps }) {
  if (clock.state === 'idle') return null
  return <div className="r clk2">
    <b className="num" role="timer" data-last={clock.state === 'running' && clock.seconds <= 60 || undefined}>{clock.state === 'ended' ? '时间到' : clockText(clock.seconds)}</b>
    {clock.state === 'paused' && <span className="t2">停着</span>}
    <ClockActions clock={clock} />
  </div>
}

function progress(reader: Reader) {
  if (reader.done) return { height: 100, label: <Mark>读完了</Mark>, text: '读完了' }
  const height = reader.page && reader.total ? Math.min(100, Math.round(reader.page / reader.total * 100)) : 0
  const text = reader.offline ? '离线' : reader.page ? `${reader.page} 页` : '还没翻'
  return { height, label: text, text }
}

/** 读本计时（p26）：只留一个大钟和每个人的进度条，谁还在读一眼看见。 */
export function Reading({ title, clock, readers, said, notice }: ReadingProps & { notice?: ReactNode }) {
  const text = clockText(clock.seconds)
  return <>
    <section className="read" aria-label="读本计时">
      <p className="s">{title}</p>
      {clock.state === 'idle' ? <ClockStart clock={clock} /> : <>
        <div className={`s num big${clock.state === 'ended' ? ' end' : text.length > 5 ? ' long' : ''}`} role="timer"
          data-last={clock.state === 'running' && clock.seconds <= 60 || undefined} data-off={clock.state === 'paused' || undefined}>
          {clock.state === 'ended' ? '时间到' : text}
        </div>
        <ClockActions clock={clock} />
      </>}
      {said && <p className="s said" role="region" aria-label="主持人的话" tabIndex={0}>{said}</p>}
      {notice}
    </section>
    <ul className={`bars${readers.length > 7 ? ' many' : ''}`} aria-label="每个人读到哪">{readers.map(reader => {
      const { height, label, text: spoken } = progress(reader)
      return <li key={reader.id} className={`${reader.done ? 'ok' : ''}${reader.offline ? ' off' : ''}`} aria-label={`${reader.name}，${spoken}`} title={reader.name}>
        <span className="num pg">{label}</span>
        <span className="bar"><i style={{ height: `${height}%` }} /></span>
        <Face src={reader.face} name={reader.name} />
        <span className="who">{reader.name}</span>
      </li>
    })}</ul>
  </>
}
