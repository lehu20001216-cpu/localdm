import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Face, Icon, Mark, Wave } from './kit'
import { clauses } from './HostStage'
import type { Person } from './HostScenes'

/* 主持页上一会儿就过去的场面：听你说（p50）、没连上模型（p51）、各听各的（p52）、一起用手指（p53）。 */

const sizeOf = (text: string) => { const n = [...text].length; return n > 70 ? 36 : n > 30 ? 48 : 64 }

export interface ListeningProps {
  /** hear 正在听；tidy 松手了，在写成字；review 写好了，发出去之前 */
  step: 'hear' | 'tidy' | 'review'
  text: string
  /** 麦克风音量 0 到 1 */
  level?: number
  /** 按着空格说的，松开就停；不是的话点一下停 */
  held?: boolean
  onStop: () => void
  onCancel: () => void
  onChange: (text: string) => void
  onSend: () => void
  /** 几秒后自己发；点进字里改就不再倒数。不给就等人按。 */
  wait?: number
  /** 现在发不了的原因 */
  blocked?: string
  /** 发不了时能去处理的地方，字留着 */
  fix?: { label: string; onPress: () => void }
  error?: string
  busy?: boolean
  cancelling?: boolean
  /** 刚录的原声，发之前能听、能去掉 */
  clip?: ReactNode
  inputRef?: RefObject<HTMLTextAreaElement | null>
}
/** 听你说（p50）。写出来的字全桌都看得到，发之前能改。 */
export function Listening({ step, text, level, held, onStop, onCancel, onChange, onSend, wait, blocked, fix, error, busy, cancelling, clip, inputRef }: ListeningProps) {
  const own = useRef<HTMLTextAreaElement>(null)
  const area = inputRef ?? own
  const words = useRef<HTMLParagraphElement>(null)
  const [touched, setTouched] = useState(false)
  const review = step === 'review'
  const counting = review && !touched && !blocked && !busy && Boolean(wait) && Boolean(text.trim())
  const [left, setLeft] = useState(wait ?? 0)
  const send = useRef(onSend)
  useEffect(() => { send.current = onSend })
  useEffect(() => { if (!review) setTouched(false) }, [review])
  useEffect(() => {
    if (!counting || !wait) return
    const end = Date.now() + wait * 1000
    setLeft(wait)
    const timer = window.setInterval(() => {
      const rest = Math.ceil((end - Date.now()) / 1000)
      if (rest > 0) return setLeft(rest)
      window.clearInterval(timer)
      setTouched(true) // 自己只发一次，没发出去就等人按
      send.current()
    }, 200)
    return () => window.clearInterval(timer)
  }, [counting, wait])
  useLayoutEffect(() => {
    if (words.current) words.current.scrollTop = words.current.scrollHeight
    if (!area.current) return
    area.current.style.height = 'auto'
    area.current.style.height = `${area.current.scrollHeight}px`
  }, [text, step, area])
  // 最后一个标点之后的字还可能变，淡一点
  const cut = Math.max(...[...'，。！？；、,!?'].map(mark => text.lastIndexOf(mark))) + 1
  return <section className="scene hear" aria-label="听你说">
    <p className="s before" role="status">{review ? '听到的是这样，点字能改' : step === 'tidy' ? '正在写成字' : '主持人在听'}</p>
    {review
      ? <textarea ref={area} className="say" aria-label="听到的话" rows={1} value={text} style={{ fontSize: sizeOf(text) }} disabled={busy}
          onPointerDown={() => setTouched(true)}
          onChange={event => { setTouched(true); onChange(event.target.value) }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (text.trim() && !blocked && !busy) onSend()
          }} />
      : <p className="say" ref={words} style={{ fontSize: sizeOf(text) }} aria-live="polite">
          {text ? <>{text.slice(0, cut)}<span className="un">{text.slice(cut)}</span></> : <span className="un">请说</span>}</p>}
    {review && clip}
    {review && error ? <p className="err" role="alert">{error}</p> : review && blocked && <p className="t2 sub">{blocked}{fix && <button type="button" className="bt" onClick={fix.onPress}>{fix.label}</button>}</p>}
    <div className="con">
      {review
        ? <button type="button" className="ear" disabled={busy || Boolean(blocked) || !text.trim()} onClick={onSend}>
            {counting && <i className="drain" style={{ animationDuration: `${wait}s` }} />}
            <Icon name="send" /><span className="g" /><b className="nw">{busy ? '正在发' : counting ? `${left} 秒后发，点这里现在就发` : '发给主持人'}</b></button>
        : <button type="button" className="ear" disabled={step === 'tidy'} onClick={onStop}>
            <Icon name="mic" />
            <Wave bars={110} running={step === 'hear'} style={level === undefined ? undefined : { transform: `scaleY(${(0.3 + Math.min(1, level) * 1.1).toFixed(2)})` }} />
            <b className="nw">{step === 'tidy' ? '马上好' : held ? '松开空格就好' : '说完点这里'}</b></button>}
      <button type="button" className="bt q" disabled={cancelling} aria-busy={cancelling || undefined} onClick={onCancel}>不发了</button>
    </div>
  </section>
}

/** 模型没连上（p51）。放进 HostStage 的 proposal，桌上照样能进下一环、发材料。 */
export function Trouble({ title = '没连上模型', asked, reason, onRetry, onModel, onDismiss, busy }: {
  title?: string
  asked?: string
  reason?: string
  onRetry?: () => void
  onModel?: () => void
  onDismiss: () => void
  busy?: boolean
}) {
  return <div className="stage ask1" role="alert">
    {asked && <p className="s before clip">{asked}</p>}
    <p className="say big1"><Mark>{title}</Mark><br />手册在，照样能往下走</p>
    {reason && <p className="t2 why">{reason}</p>}
    <div className="r go1">
      {onRetry && <button type="button" className="bt" disabled={busy} onClick={onRetry}>再问一次</button>}
      {onModel && <button type="button" className="bt q" aria-haspopup="dialog" disabled={busy} onClick={onModel}>换个模型</button>}
      <button type="button" className="tx" onClick={onDismiss}>先不问了</button>
    </div>
  </div>
}

/** 专属音频发下去以后（p52）。放进 proposal；谁听完了写在下面座位上，由 HostSeat.note 给。 */
export function Hush({ onClose }: { onClose: () => void }) {
  return <div className="stage ask1" role="status">
    <p className="say big1">各自听<br />只给自己的那一段</p>
    <p className="t2 why">点开了自己那条，请先别出声</p>
    <div className="r go1"><button type="button" className="bt q" onClick={onClose}>看主持人刚才的话</button></div>
  </div>
}

/** 一起用手指（p53）。软件不收票，只数三二一，结果由人点一下记下来。 */
export function PointScene({ ask, people, busy, error, onRecord, onClose }: {
  ask?: string
  people: readonly Person[]
  busy?: boolean
  error?: string
  /** 被指得最多的人，可以并列。不给就只数数 */
  onRecord?: (ids: string[]) => void
  onClose: () => void
}) {
  // null 还没数；3 2 1 正在数；0 指
  const [count, setCount] = useState<number | null>(null)
  const [picked, setPicked] = useState<readonly string[]>([])
  useEffect(() => {
    if (!count) return
    const timer = window.setTimeout(() => setCount(count - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [count])
  const start = () => { setPicked([]); setCount(3) }
  return <section className="scene point" aria-label="一起用手指">
    <div className="hd1">
      <p className="say">{clauses(ask ?? '想好以后，数到三一起用手指').map((line, k) => <span key={k} className="ln">{line}</span>)}</p>
      {error && <p className="err" role="alert">{error}</p>}
    </div>
    <div className="body" aria-live="assertive">{count !== null && <b key={count} className={count ? 's beat' : 's beat now'}>{count || '指'}</b>}</div>
    <div className="con">
      <div className="r side1"><button type="button" className="tx" onClick={onClose}>回主持台</button>
        {count === 0 && <button type="button" className="tx" onClick={start}>再数一次</button>}</div>
      {count === 0 && onRecord ? <div className="r tally" role="group" aria-label="谁被指得最多">
        <span className="t2 nw">谁被指得最多</span>
        {people.map(person => <button key={person.id} type="button" title={person.name} aria-label={person.name} aria-pressed={picked.includes(person.id)}
          onClick={() => setPicked(old => old.includes(person.id) ? old.filter(id => id !== person.id) : [...old, person.id])}>
          <Face src={person.face} name={person.name} /><small>{person.name}</small></button>)}
        <button type="button" className="bt" disabled={busy || !picked.length} onClick={() => onRecord(people.filter(person => picked.includes(person.id)).map(person => person.id))}>告诉主持人</button>
      </div> : count === null && <button type="button" className="bt cnt" autoFocus onClick={start}>开始数</button>}
    </div>
  </section>
}
