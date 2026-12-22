import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Face, Hold, Icon, Mark, Seg, Wave } from './kit'
import { VoiceBar, type HostStageProps } from './HostStage'
import { SidePanel } from './HostPanels'

/* 主持页上换掉中间内容的几个场面（p32、p38、p39、p40）和带本的人看的侧栏（p36、p37、私发线索）。
   命令没给就不出对应的按钮。 */

export interface Person { id: string; name: string; face: string | null }

const COUNT = '零一二三四五六七八九十'
const people = (n: number) => `${COUNT[n] ?? n}${n === 2 ? '' : '个'}人`.replace('二人', '两个人')

/** 「」里的话用荧光笔标出来，前面那个字跟着走，不单独留在行尾 */
const quoted = (text: string) => text.split(/(.?「[^」]*」)/).map((part, k) => {
  const at = part.indexOf('「')
  return k % 2 ? <span key={k} style={{ display: 'inline-block' }}>{part.slice(0, at)}<Mark>{part.slice(at + 1, -1)}</Mark></span> : part
})

/** 主持人提议改流程（p32）。放进 HostStage 的 proposal。text 是第一句，note 写后果。 */
export function Proposal({ text, note, busy, yes, no }: {
  text: string
  note?: string
  busy?: boolean
  /** hold：会跳过必过卡点，要按住 */
  yes?: { label: string; onDone: () => void; hold?: boolean }
  no?: { label: string; onPress: () => void }
}) {
  return <div className="stage ask1" role="region" aria-label="主持人想改一下流程" aria-live="polite">
    <p className="s before">主持人想改一下流程</p>
    <p className="say">{quoted(text)}</p>
    {note && <p className="t2 why">{note}</p>}
    <div className="r go1">
      {yes && (yes.hold ? <Hold className="mid" hint="按住才算" label={yes.label} disabled={busy} onDone={yes.onDone} />
        : <button type="button" className="bt" disabled={busy} onClick={yes.onDone}>{yes.label}</button>)}
      {no && <button type="button" className="bt q" disabled={busy} onClick={no.onPress}>{no.label}</button>}
    </div>
  </div>
}

/** 主持指引（p36）。松手就从页面上拿掉，不只是盖住。 */
export function GuidePanel({ lines, audio, onClose }: {
  lines: readonly { text: string; dim?: boolean }[]
  audio?: { label: string; onPress: () => void; disabled?: boolean }
  onClose: () => void
}) {
  const [down, setDown] = useState(false)
  const hide = () => setDown(false)
  return <SidePanel title="只给带本的人看" onClose={onClose}>
    <div className="guide">
      <div className="sc txt" aria-live="off">
        {!lines.length ? <p className="none">这一环没有写指引</p>
          : down ? lines.map((line, k) => <p key={k} className={line.dim ? 't2' : undefined}>{line.text}</p>)
            : lines.map((line, k) => <span key={k} className="veil1" style={{ width: `${Math.min(100, 34 + line.text.length * 2)}%` }} />)}
      </div>
      {lines.length > 0 && <button type="button" className={`hold peek${down ? ' dn' : ''}`} aria-pressed={down}
        onPointerDown={event => { if (event.button === 0) { event.currentTarget.setPointerCapture?.(event.pointerId); setDown(true) } }}
        onPointerUp={hide} onPointerCancel={hide} onLostPointerCapture={hide} onBlur={hide}
        onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setDown(true) } }}
        onKeyUp={hide}><b>按住才显示，松手就藏</b></button>}
      {audio && <button type="button" className="tx" disabled={audio.disabled} onClick={audio.onPress}><Icon name="sound" />{audio.label}</button>}
    </div>
  </SidePanel>
}

export interface Goal {
  id: string
  name: string
  solved: boolean
  hint?: { given: number; max: number; onAsk: () => void; disabled?: boolean }
  /** 主持人没听出来时，手动改成说出来了 */
  onSolved?: (solved: boolean) => void
}
/** 推理进度（p37）。正在推的写名字，更后面的先不写，点一下才看。 */
export function ProgressPanel({ goals, onClose }: { goals: readonly Goal[]; onClose: () => void }) {
  const [seen, setSeen] = useState<readonly string[]>([])
  const now = goals.find(goal => !goal.solved)
  const hint = now?.hint
  return <SidePanel title="大家推到哪了" onClose={onClose}>
    {goals.length ? <ul className="goals">{goals.map(goal => {
      const state = goal.solved ? 'ok' : goal === now ? 'now' : 'far'
      const known = state !== 'far' || seen.includes(goal.id) || (goal.hint?.given ?? 0) > 0
      const spent = goal.hint && goal.hint.given >= goal.hint.max
      return <li key={goal.id} className={state}>
        <button type="button" className="pt" role="checkbox" aria-checked={goal.solved} aria-label={`${known ? goal.name : '还没推到的一项'}，说出来了`}
          disabled={!goal.onSolved || !known} onClick={() => goal.onSolved?.(!goal.solved)} />
        {known ? <b className="s">{goal.name}</b> : <button type="button" className="s far1" onClick={() => setSeen(old => [...old, goal.id])}>还没推到</button>}
        {goal.solved ? <span className="t3 nw">说出来了</span>
          : known && goal.hint && (spent ? <span className="t3 nw">提示给完了</span>
            : <button type="button" className="bt" disabled={goal.hint.disabled} onClick={goal.hint.onAsk}>给点提示</button>)}
      </li>
    })}</ul> : <p className="none">这一环没有要推的</p>}
    {hint && hint.given < hint.max && <p className="t2 sm">提示分{COUNT[hint.max] ?? hint.max}档，越往后越明白。{hint.given > 0 ? `这一条已给过${COUNT[hint.given] ?? hint.given}档。` : '这一条还没给过。'}</p>}
  </SidePanel>
}

export interface Secret { id: string; group: string; name: string; image: string | null; owner?: string | null }
/** 私发线索。先点卡，再点人，按住才发；专属卡只能发给它的主人。 */
export function SendCluePanel({ cards, people: seats, sent, busy, error, onSend, onClose }: {
  cards: readonly Secret[]
  people: readonly Person[]
  sent: readonly { card: string; to: string }[]
  busy?: boolean
  error?: string
  /** 现在不能发就不给 */
  onSend?: (card: string, to: string) => void
  onClose: () => void
}) {
  const groups = [...new Set(cards.map(card => card.group))]
  const [tab, setTab] = useState(groups[0])
  const [picked, setPicked] = useState<string | null>(null)
  const [who, setWho] = useState<string | null>(null)
  const [broken, setBroken] = useState<readonly string[]>([])
  const group = groups.includes(tab) ? tab : groups[0]
  const card = cards.find(item => item.id === picked && item.group === group)
  const to = seats.find(seat => seat.id === (card?.owner ?? who))
  return <SidePanel title="私下给谁一张" onClose={onClose}>
    <div className="give">
      {groups.length > 1 && <div className="r tabs" role="group" aria-label="线索分组">{groups.map(name => <button key={name} type="button" aria-pressed={name === group}
        onClick={() => { setTab(name); setPicked(null) }}>{name || '线索'}</button>)}</div>}
      <div className="sc">{cards.length ? <ul className="wall">{cards.filter(item => item.group === group).map(item => <li key={item.id}>
        <button type="button" aria-pressed={item.id === picked} onClick={() => setPicked(item.id === picked ? null : item.id)}>
          {item.image && !broken.includes(item.image) ? <img className="cd" src={item.image} alt="" draggable={false} onError={() => setBroken(old => [...old, item.image!])} />
            : <span className="bk">{item.owner ? `${seats.find(seat => seat.id === item.owner)?.name ?? ''}专属` : item.name}</span>}
          <span>{item.name}</span></button>
        {sent.some(one => one.card === item.id) && <small className="t2">{sent.filter(one => one.card === item.id).map(one => seats.find(seat => seat.id === one.to)?.name ?? one.to).join('、')}有了</small>}
      </li>)}</ul> : <p className="none">这一环没有能私下给的卡</p>}</div>
      {card && <div className="to">
        <div className="r ppl" role="group" aria-label="给谁">{seats.map(seat => <button key={seat.id} type="button" title={seat.name} aria-label={seat.name} aria-pressed={seat.id === to?.id}
          className={seat.id === to?.id ? 'on' : to ? 'no' : undefined} disabled={Boolean(card.owner) && card.owner !== seat.id} onClick={() => setWho(seat.id)}><Face src={seat.face} name={seat.name} /></button>)}</div>
        {error && <p className="err" role="alert">{error}</p>}
        <Hold hint={card.owner ? '这张只能给' : to ? '按住给' : '先点一个人'} label={to?.name ?? card.name} disabled={!to || !onSend || busy} onDone={() => { if (to) onSend?.(card.id, to.id) }} />
      </div>}
    </div>
  </SidePanel>
}

export interface Answers {
  id: string
  title: string
  people: readonly (Person & { done: boolean })[]
  /** 收了几份、一共几份；席位没报上来时靠它 */
  got: number
  need: number
  revealed: boolean
  results?: {
    choices?: readonly { label: string; count: number }[]
    texts?: readonly { who: string; text: string }[]
  }
  onReveal?: () => void
  /** 没交齐，只揭已经交的 */
  onRevealSome?: () => void
}
/** 收私密答案（p38）。换掉整个中间，盖住底栏。 */
export function AnswersScene({ sheets, busy, onClose }: { sheets: readonly Answers[]; busy?: boolean; onClose: () => void }) {
  const [picked, setPicked] = useState(() => (sheets.find(sheet => !sheet.revealed) ?? sheets[0])?.id)
  const sheet = sheets.find(item => item.id === picked) ?? sheets[0]
  if (!sheet) return null
  const left = Math.max(0, sheet.need - sheet.got)
  const { choices, texts } = sheet.results ?? {}
  const most = Math.max(1, sheet.need, ...(choices ?? []).map(choice => choice.count))
  return <section className="scene" aria-label="收私密答案">
    <div className="hd1">
      {sheets.length > 1 && <Seg label="哪一题" value={sheet.id} onPick={setPicked} options={sheets.map(item => ({ id: item.id, label: item.title }))} />}
      <p className="say">{sheet.revealed ? sheet.title : <>请把答案写在平板上，<br />只有我看得到。</>}</p>
      <p className="t2 sub" role="status">{sheet.revealed ? `${people(sheet.got)}写了` : left ? `${sheets.length > 1 ? '' : `${sheet.title}，`}还差${left === 2 ? '两' : COUNT[left] ?? left}位` : '都写好了'}</p>
    </div>
    <div className="sc body">
      {!sheet.revealed ? <ul className="cards">{sheet.people.map(person => <li key={person.id} className={person.done ? undefined : 'wait'}>
        <Face src={person.face} name={person.name} />
        <span><b className="s">{person.name}</b>{person.done ? <small className="t2">写好了</small> : <Mark>还在写</Mark>}</span>
      </li>)}</ul> : <>
        {choices && choices.length > 0 && <ul className="votes">{choices.map(choice => <li key={choice.label}>
          <b className="s">{choice.label}</b><span className="bar"><i style={{ width: `${choice.count / most * 100}%` }} /></span><span className="num">{choice.count}</span></li>)}</ul>}
        {texts && texts.length > 0 && <dl className="wrote">{texts.map((one, k) => <div key={k}><dt className="t2">{one.who}</dt><dd className="s">{one.text}</dd></div>)}</dl>}
        {!choices?.length && !texts?.length && <p className="t2">已经揭晓，平板上能看到</p>}
      </>}
    </div>
    <div className="con">
      <div className="r side1">
        <button type="button" className="tx" onClick={onClose}>回主持台</button>
        {!sheet.revealed && left > 0 && sheet.got > 0 && sheet.onRevealSome && <Hold className="mini" label={`等不及，先揭${COUNT[sheet.got] === '二' ? '两' : COUNT[sheet.got] ?? sheet.got}位的`} disabled={busy} onDone={sheet.onRevealSome} />}
      </div>
      {!sheet.revealed && <Hold hint={left ? '交齐了再按住' : '按住揭晓'} label={`${people(sheet.need)}的答案`} disabled={busy || left > 0 || !sheet.onReveal} onDone={() => sheet.onReveal?.()} />}
    </div>
  </section>
}

export interface Whisper extends Person {
  /** 不知道多长就传 null */
  seconds: number | null
  state: 'wait' | 'sending' | 'sent' | 'heard'
  onTry?: () => void
  trying?: boolean
  onSend?: () => void
}
const STATE = { wait: '还没发', sending: '正在发', sent: '到了，还没听', heard: '听过了' } as const
/** 发专属音频（p39）。 */
export function WhisperScene({ rows, busy, error, onSendAll, onClose }: {
  rows: readonly Whisper[]
  busy?: boolean
  error?: string
  onSendAll?: () => void
  onClose: () => void
}) {
  const waiting = rows.filter(row => row.state === 'wait')
  const done = rows.length > 0 && rows.every(row => row.state === 'sent' || row.state === 'heard')
  const heard = rows.filter(row => row.state === 'heard').length
  return <section className="scene" aria-label="发专属音频">
    <div className="hd1">
      <p className="say">{done ? heard === rows.length ? '大家都听完了。' : <>都发到平板上了，<br />各自点开听。</> : <>现在把专属音频<br />发到各人平板上？</>}</p>
      <p className="t2 sub">{done ? `${heard} / ${rows.length} 听过了` : '在「说」里的「只给主持人」，自己点开听'}</p>
      {error && <p className="err" role="alert">{error}</p>}
    </div>
    <div className="sc body"><ul className="cards au">{rows.map(row => <li key={row.id} data-state={row.state}>
      <span className="r"><Face src={row.face} name={row.name} /><b className="s">{row.name}</b></span>
      <button type="button" className="r try" disabled={!row.onTry} title={row.trying ? '停下' : '先自己听听'} aria-label={`${row.trying ? '停下' : '试听'}${row.name}的`} onClick={row.onTry}>
        <Wave running={Boolean(row.trying)} />{row.seconds !== null && <span className="t2 num">{Math.floor(Math.round(row.seconds) / 60)}:{String(Math.round(row.seconds) % 60).padStart(2, '0')}</span>}
        <Icon name={row.trying ? 'pause' : 'play'} />
      </button>
      <span className="r ft1">{row.state === 'heard' ? <Mark>{STATE.heard}</Mark> : <small className="t2">{STATE[row.state]}</small>}
        <span className="g" />
        {row.onSend && row.state === 'wait' && <button type="button" className="tx" aria-label={`只发给${row.name}`} disabled={busy} onClick={row.onSend}>只发这个</button>}</span>
    </li>)}</ul>{!rows.length && <p className="none">这一环没有专属音频</p>}</div>
    <div className="con">
      <div className="r side1"><button type="button" className="tx" onClick={onClose}>{done ? '回主持台' : '先不发'}</button></div>
      {!done && rows.length > 0 && <Hold hint={busy ? '正在发给' : '按住发给'} label={people(waiting.length || rows.length)} disabled={busy || !onSendAll} onDone={() => onSendAll?.()} />}
    </div>
  </section>
}

/** 真相（p40）。一段一段亮出来，正在念的最亮，念过的变暗留在上面。 */
export function TruthScene({ lead, lines, shown, voice, picture, onNext, onBack, next, notice }: {
  lead?: string
  lines: readonly string[]
  /** 已经亮出几段 */
  shown: number
  voice: HostStageProps['voice']
  picture?: string | null
  onNext?: () => void
  /** 回主持台问主持人，再回来接着看 */
  onBack?: () => void
  next?: { hint: string; label: string; onDone: () => void; disabled?: boolean } | null
  notice?: ReactNode
}) {
  const now = useRef<HTMLParagraphElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const at = Math.min(shown, lines.length) - 1
  useLayoutEffect(() => {
    if (!now.current || !box.current) return
    const smooth = !window.matchMedia?.('(prefers-reduced-motion:reduce)').matches
    box.current.scrollTo?.({ top: Math.max(0, now.current.offsetTop - 90), behavior: smooth ? 'smooth' : 'auto' })
  }, [at])
  // 空格留给说话，右键翻到下一段
  const latest = useRef(onNext)
  useEffect(() => { latest.current = onNext })
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' && !(event.target as HTMLElement).closest?.('input,textarea,[role=dialog]')) latest.current?.()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return <section className="scene truth" aria-label="真相">
    {picture && <div className="pic" style={{ backgroundImage: `url("${picture}")` }} />}
    <div className="sc words" ref={box} tabIndex={0} role="region" aria-label="真相正文" aria-live="polite">
      {lead && <p className="s t3 lead">{lead}</p>}
      {lines.slice(0, at + 1).map((line, k) => <p key={k} ref={k === at ? now : undefined} className={`s${k === at ? ' on' : ''}${[...line].length > 90 ? ' long' : ''}`}>{line}</p>)}
    </div>
    {notice && <div className="note">{notice}</div>}
    <div className="con">
      <VoiceBar voice={voice} />
      <div className="r steps" role="progressbar" aria-label="念到第几段" aria-valuemin={0} aria-valuemax={lines.length} aria-valuenow={at + 1}>
        {lines.length <= 30 ? lines.map((_, k) => <i key={k} className={k < at ? 'ok' : k === at ? 'on' : undefined} />)
          : <i className="all"><i style={{ width: `${(at + 1) / lines.length * 100}%` }} /></i>}
      </div>
      {onBack && <button type="button" className="tx" onClick={onBack}>回主持台</button>}
      {onNext && <button type="button" className="tx" onClick={onNext}>下一段</button>}
      {next && <Hold hint={next.hint} label={next.label} disabled={next.disabled} onDone={next.onDone} />}
    </div>
  </section>
}
