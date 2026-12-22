import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Face, Icon, IconButton, Mark, Pop, Seg, Toggle, type Choice } from './kit'
import { Cover, type Book } from './Library'
import { Shot, type Picture } from './Originals'

/* 导入（p16 到 p22）。放进 Library 的 page，顶栏左边用 onBack 加 backLabel="不导了"；弹窗放进 children。
   命令没给就不出对应的按钮。图可以没有：没给是还在取，null 是取不到，都会写上名字占位。 */

const STEPS = ['选文件夹', '归类', '读文字', '核对流程', '卡片裁切', '分给谁'] as const
const COUNT = '零一两三四五六七八九十'
const some = (n: number, unit: string) => `${COUNT[n] ?? n}${n > 10 ? ' ' : ''}${unit}`

export interface Rail {
  /** 做完的每一步的小结，如「151 个文件」 */
  notes?: readonly (string | undefined)[]
  onBack?: () => void
  /** 正在等后端，不能连点 */
  busy?: boolean
  error?: { text: string; onRetry?: () => void }
  /** 顺手再看一眼的东西：角色海报、背景音乐、公开材料 */
  extras?: readonly { label: string; note?: string; onOpen: () => void }[]
}

const More = ({ items }: { items: Rail['extras'] }) => items?.length ? <div className="more0">{items.map(item =>
  <button key={item.label} type="button" onClick={item.onOpen}><b>{item.label}</b>{item.note && <span className="t2">{item.note}</span>}</button>)}</div> : null

/** 左边一列告诉你做完了什么，右边只放要你决定的 */
function Frame({ step, rail, title, children, foot }: { step: number; rail: Rail; title: ReactNode; children: ReactNode; foot: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null)
  // 换了一步，焦点跟到新标题，读屏会念出来
  useEffect(() => { head.current?.focus({ preventScroll: true }) }, [step])
  return <section className="imp" aria-label="导入剧本">
    <ol className="way">{STEPS.map((name, k) => <li key={name} className={k < step ? 'past' : k === step ? 'now' : undefined} aria-current={k === step ? 'step' : undefined}>
      <span><b className="s">{name}</b>{k < step && rail.notes?.[k] && <small>{rail.notes[k]}</small>}</span>
    </li>)}</ol>
    <div className="main">
      <h1 ref={head} tabIndex={-1}>{title}</h1>
      <div className="sc body">{children}
        <More items={rail.extras} />
      </div>
      {rail.error && <p className="err" role="alert">{rail.error.text}{rail.error.onRetry && <button type="button" className="tx" onClick={rail.error.onRetry}>重试</button>}</p>}
      <div className="r ft">{foot}{rail.onBack && <button type="button" className="tx" disabled={rail.busy} onClick={rail.onBack}>上一步</button>}</div>
    </div>
  </section>
}
const Go = ({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) =>
  <button type="button" className="bt" disabled={disabled} onClick={onClick}>{children}</button>

/** p16 */
export function FolderStep({ rail, picked, onChoose, onDrop, onPath, players, lacking, resume, onNext }: {
  rail: Rail
  /** 已经选好的文件夹 */
  picked?: { name: string; note?: string }
  onChoose: () => void
  onDrop?: (data: DataTransfer) => void
  onPath?: (path: string) => void
  players: { options: readonly number[]; value: number; onPick: (count: number) => void }
  /** 读文字的组件没装好 */
  lacking?: { text: string; actions: readonly { label: string; onPress: () => void }[] }
  /** 上次导到一半的 */
  resume?: { title: string; note?: string; onPress: () => void }
  onNext?: () => void
}) {
  const [over, setOver] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  // 选好了就把输入框收起来
  useEffect(() => { if (picked?.name) setPath(null) }, [picked?.name])
  const drop = onDrop && !rail.busy ? {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true) },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); onDrop(event.dataTransfer) },
  } : {}
  const send = () => { const text = path?.trim().replace(/^"|"$/g, ''); if (text && !rail.busy) onPath?.(text) }
  return <Frame step={0} rail={rail} title="剧本放在哪" foot={<Go disabled={rail.busy || !picked || !onNext} onClick={() => onNext?.()}>{rail.busy ? '正在看里面有什么' : '下一步'}</Go>}>
    {lacking && <div className="r note1" role="alert"><span className="g">{lacking.text}</span>
      {lacking.actions.map((action, k) => <button key={action.label} type="button" className={k ? 'tx' : 'bt q'} onClick={action.onPress}>{action.label}</button>)}</div>}
    <button type="button" className={`hole${over ? ' over' : ''}`} disabled={rail.busy} onClick={onChoose} {...drop}>
      {picked && !over ? <><b className="s">{picked.name}</b>{picked.note && <span className="t2">{picked.note}</span>}<span className="bt q">换一个</span></>
        : <><span className="bt">{over ? '松手就开始' : '选文件夹'}</span>{onDrop && <span className="t2">也可以直接拖进来</span>}</>}
    </button>
    {onPath && (path === null ? <button type="button" className="tx" onClick={() => setPath('')}>粘贴路径</button>
      : <form className="r path" onSubmit={event => { event.preventDefault(); send() }}>
        <input className="inp" autoFocus aria-label="文件夹路径" placeholder="D:\剧本\某某" value={path} onChange={event => setPath(event.target.value)} />
        <button type="submit" className="bt q" disabled={rail.busy || !path.trim()}>用这个</button>
      </form>)}
    <div className="r ppl0">几个人玩 <Seg label="几个人玩" value={String(players.value)} onPick={id => players.onPick(Number(id))}
      options={players.options.map(count => ({ id: String(count), label: String(count), disabled: rail.busy }))} />
      <span className="t2">会从文件里自动认，认错了再改</span></div>
    {resume && <div className="r note1"><span className="g"><b>{resume.title}</b><span className="t2">{resume.note ?? '上次导到一半'}</span></span>
      <button type="button" className="bt q" disabled={rail.busy} onClick={resume.onPress}>接着导</button></div>}
  </Frame>
}

export interface SortGroup {
  id: string
  name: string
  note?: string
  image?: Picture
  /** 没认出来是空串 */
  kind: string
  onOpen?: () => void
}
/** p17。没认出来的一直留在上面，选完也不跳走，免得点错了找不回来。 */
export function SortStep({ rail, groups, kinds, onKind, blank, onNext }: {
  rail: Rail
  groups: readonly SortGroup[]
  kinds: readonly Choice[]
  onKind: (id: string, kind: string) => void
  /** 有空白页或纯插图，要点一下才放行 */
  blank?: { text: string; ok: boolean; onToggle: (ok: boolean) => void }
  onNext: () => void
}) {
  const [asked, setAsked] = useState(() => new Set(groups.filter(group => !group.kind).map(group => group.id)))
  const fresh = groups.filter(group => !group.kind && !asked.has(group.id))
  if (fresh.length) setAsked(new Set([...asked, ...fresh.map(group => group.id)]))
  const [all, setAll] = useState(asked.size === 0)
  const left = groups.filter(group => !group.kind).length
  const ask = groups.filter(group => asked.has(group.id)), known = groups.filter(group => !asked.has(group.id))
  const row = (group: SortGroup, big: boolean) => <li key={group.id} className="r">
    {big && (group.onOpen ? <button type="button" className="shot" aria-label={`看${group.name}`} onClick={group.onOpen}><Shot image={group.image} label={group.name} /></button>
      : group.image !== undefined && <span className="shot"><Shot image={group.image} label={group.name} /></span>)}
    <div className="nm"><b title={group.name}>{group.name}</b>{group.note && <p className="t2">{group.note}</p>}</div>
    <div className="r pick1" role="group" aria-label={`${group.name}归到`}>{kinds.map(kind => <button key={kind.id} type="button" className={kind.id === group.kind ? 'bt' : 'bt q'}
      aria-pressed={kind.id === group.kind} disabled={rail.busy || kind.disabled} onClick={() => onKind(group.id, kind.id)}>{kind.label}</button>)}</div>
  </li>
  const sums = kinds.map(kind => [kind.label, known.filter(group => group.kind === kind.id).length] as const).filter(([, count]) => count)
  return <Frame step={1} rail={rail} title={left ? <>{left === ask.length ? '只有' : '还有'} <Mark>{some(left, '组')}</Mark> 没认出来</> : ask.length ? '都归好了' : '都认出来了'}
    foot={<Go disabled={rail.busy || left > 0 || (blank && !blank.ok)} onClick={onNext}>{left ? `还差${some(left, '组')}` : '开始读文字'}</Go>}>
    {ask.length > 0 && <ul className="sort">{ask.map(group => row(group, true))}</ul>}
    {known.length > 0 && <div className="known">
      <p className="t2">认好的：{sums.map(([label, count]) => `${label} ${count} 组`).join('、')}</p>
      <button type="button" className="tx" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : '逐个看'}</button>
      {all && <ul className="sort few">{known.map(group => row(group, false))}</ul>}
    </div>}
    {blank && <div className="ok1"><Toggle label={blank.text} on={blank.ok} disabled={rail.busy} onToggle={blank.onToggle} /></div>}
  </Frame>
}

/** p18 */
export function ReadStep({ rail, done, total, pages, onBackground, onStop }: {
  rail: Rail
  done: number
  /** 还不知道有多少页时是 0 */
  total: number
  /** 正在读的那一页和它前后几页；没有图就不摆 */
  pages?: readonly { id: string; label: string; image: Picture; now?: boolean }[]
  onBackground?: () => void
  onStop?: () => void
}) {
  const at = pages?.findIndex(page => page.now) ?? -1
  const percent = total ? Math.min(100, Math.round(100 * done / total)) : 0
  return <Frame step={2} rail={rail} title={rail.error ? '读到一半停住了' : !total ? '正在数有多少页' : done >= total ? '文字都读完了' : `正在读第 ${done + 1} 页`} foot={<>
    {onBackground && !rail.error && <button type="button" className="tx" onClick={onBackground}>放到后台继续</button>}
    {onStop && !rail.error && <button type="button" className="tx" onClick={onStop}>停下来</button>}
  </>}>
    {Boolean(pages?.length) && <div className="reel" aria-hidden="true">{pages!.map((page, k) =>
      <span key={page.id} className={page.now ? 'now' : k > at && at >= 0 ? 'next' : undefined}><Shot image={page.image} label={page.label} /></span>)}</div>}
    {!pages?.length && total > 0 && <p className="pct num" aria-hidden="true">{percent}<small>%</small></p>}
    <div className={`prog0${total ? '' : ' wait'}`} role="progressbar" aria-label="读文字" aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? percent : undefined}><i style={{ width: `${percent}%` }} /></div>
    <p className="t2 tell">{total ? `共 ${total} 页，${rail.error ? `读好的 ${done} 页都留着。` : '可以先去忙别的，读完响一声。'}` : '马上就好。'}</p>
  </Frame>
}

export interface Phase {
  id: string
  title: string
  kind: string
  hint: string
  /** 进入下一环的条件，每行一条 */
  conditions?: string
  /** 拿不准的地方：一句话，能直接选的给按钮 */
  doubt?: { text: string; choices?: readonly { label: string; onPress: () => void }[] }
  materials?: readonly { label: string; on: boolean }[]
  canDelete?: boolean
  /** 内容还没审过，不能改 */
  locked?: boolean
}
type PhaseEdit = (id: string, field: 'title' | 'kind' | 'hint' | 'conditions', value: string) => void

/** 输入时只改草稿，离开才保存；外面换了内容而没在写，就跟着换 */
function Draft({ value, onSave, label, rows, limit, ...rest }: { value: string; onSave: (value: string) => void; label: string; rows?: number; limit: number; disabled?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const shared = {
    ...rest, 'aria-label': label, value: draft ?? value, maxLength: limit,
    onFocus: () => setDraft(value),
    onBlur: () => { if (draft !== null && draft !== value) onSave(draft); setDraft(null) },
  }
  return rows ? <textarea {...shared} rows={rows} onChange={event => setDraft(event.target.value)} />
    : <input {...shared} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
}

/** p19。选中的那一环就地展开，前后顺序一直看得到。 */
export function FlowStep({ rail, phases, kinds, at, onAt, onEdit, onMaterial, onMove, onDelete, onAdd, source, onNext, blocked }: {
  rail: Rail
  phases: readonly Phase[]
  kinds: readonly Choice[]
  at: string | null
  onAt: (id: string) => void
  onEdit: PhaseEdit
  onMaterial?: (id: string, index: number, on: boolean) => void
  onMove: (id: string, to: number) => void
  onDelete: (id: string) => void
  onAdd?: () => void
  /** 右边那张手册原页 */
  source?: { image: Picture; label: string; onOpen?: () => void; onRedraft?: () => void }
  onNext: () => void
  /** 还不能往下走的原因 */
  blocked?: string
}) {
  const [drop, setDrop] = useState<number | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const from = useRef<string | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const doubts = phases.filter(phase => phase.doubt || phase.locked).length
  const rest = phases.length - doubts
  useEffect(() => { list.current?.querySelector('[data-open]')?.scrollIntoView?.({ block: 'nearest' }) }, [at])
  return <Frame step={3} rail={{ ...rail, extras: undefined }} title={!phases.some(phase => phase.title.trim()) ? '流程没认出来，自己排一下' : doubts ? <><Mark>{some(doubts, '处')}</Mark> 拿不准{rest > 0 && `，其余 ${rest} 环都认出来了`}</> : `${phases.length} 个环节，顺序对吗`} foot={<>
    <Go disabled={rail.busy || !phases.length || Boolean(blocked)} onClick={onNext}>{doubts ? '其余都对，下一步' : '对，下一步'}</Go>
    {onAdd && <button type="button" className="tx" disabled={rail.busy} onClick={onAdd}>加一环</button>}
    {blocked && <span className="t2">{blocked}</span>}
  </>}>
    <div className="flow0">
      <ol ref={list}>{phases.map((phase, k) => {
        const open = phase.id === at
        const lift = {
          onDragOver: (event: DragEvent) => { if (from.current) { event.preventDefault(); setDrop(k) } },
          onDrop: (event: DragEvent) => { event.preventDefault(); if (from.current && from.current !== phase.id) onMove(from.current, k); from.current = null; setDrop(null) },
        }
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 只给鼠标拖，键盘用展开后的上移下移
        const grip = <span className="grip" draggable={!rail.busy} title="拖动换顺序" onDragStart={event => { from.current = phase.id; event.dataTransfer.setData('text/plain', phase.title); event.dataTransfer.effectAllowed = 'move' }}
          onDragEnd={() => { from.current = null; setDrop(null) }}><Icon name="grip" /></span>
        if (asking === phase.id) return <li key={phase.id} className="r"><span className="g">删掉「{phase.title}」？</span>
          <button type="button" className="bt q" disabled={rail.busy} onClick={() => { setAsking(null); onDelete(phase.id) }}>删掉</button>
          <button type="button" className="tx" onClick={() => setAsking(null)}>留着</button></li>
        const bin = phase.canDelete && <IconButton icon="bin" label={`删除${phase.title}`} disabled={rail.busy} onClick={() => setAsking(phase.id)} />
        if (!open) return <li key={phase.id} className={`r${drop === k ? ' into' : ''}`} {...lift}>{grip}
          <button type="button" className="g" aria-expanded={false} onClick={() => onAt(phase.id)}>{phase.doubt || phase.locked ? <Mark>{phase.title}</Mark> : phase.title || '还没起名'}</button>
          <span className="t3">{kinds.find(kind => kind.id === phase.kind)?.label}</span>{bin}</li>
        const lock = rail.busy || phase.locked
        return <li key={phase.id} className={`card0${drop === k ? ' into' : ''}`} data-open {...lift}>
          <div className="r">{grip}<span className="t2">第 {k + 1} 环</span>
            <Draft label="环节名字" placeholder="给这一环起个名字" value={phase.title} limit={256} disabled={lock} onSave={text => onEdit(phase.id, 'title', text)} />
            <IconButton icon="up" label="上移" disabled={rail.busy || k === 0} onClick={() => onMove(phase.id, k - 1)} />
            <IconButton icon="fall" label="下移" disabled={rail.busy || k === phases.length - 1} onClick={() => onMove(phase.id, k + 1)} />{bin}</div>
          {phase.doubt && <div className="doubt"><p>{phase.doubt.text}</p>
            {phase.doubt.choices && <div className="r">{phase.doubt.choices.map((choice, n) =>
              <button key={choice.label} type="button" className={n ? 'bt q' : 'bt'} disabled={rail.busy} onClick={choice.onPress}>{choice.label}</button>)}</div>}</div>}
          <Seg label="这一环做什么" value={phase.kind} options={kinds.map(kind => ({ ...kind, disabled: lock }))} onPick={kind => onEdit(phase.id, 'kind', kind)} />
          <div className="fld"><b>要点</b><Draft label="要点" rows={3} value={phase.hint} limit={4096} disabled={lock} onSave={text => onEdit(phase.id, 'hint', text)} /></div>
          <div className="fld"><b>做完这些才往下</b><Draft label="做完这些才往下" rows={2} placeholder="每行一条，空着就随时能往下" value={phase.conditions ?? ''} limit={4096} disabled={lock} onSave={text => onEdit(phase.id, 'conditions', text)} /></div>
          {Boolean(phase.materials?.length) && onMaterial && <div className="fld"><b>这一环发的线索</b><div className="r pick1">{phase.materials!.map((item, n) =>
            <button key={item.label} type="button" className={item.on ? 'bt' : 'bt q'} aria-pressed={item.on} disabled={lock} onClick={() => onMaterial(phase.id, n, !item.on)}>{item.label}</button>)}</div></div>}
        </li>
      })}</ol>
      {(source || Boolean(rail.extras?.length)) && <aside>{source && <>
        {source.image !== null && <button type="button" className="leaf" aria-label={`看大图，${source.label}`} disabled={!source.onOpen} onClick={source.onOpen}><Shot image={source.image} label={source.label} /></button>}
        <div className="r"><span className="t2 g">{source.label}</span>{source.onRedraft && <button type="button" className="tx" disabled={rail.busy} onClick={source.onRedraft}>重新认一遍</button>}</div></>}
        <More items={rail.extras} />
      </aside>}
    </div>
  </Frame>
}

export interface CutSheet {
  name: string
  /** 整版原图；没有就只画格子和卡名 */
  image?: Picture
  rows: number
  columns: number
  mirrored: boolean
  /** 先给玩家看的是另一面 */
  flipped: boolean
  /** 单面卡没有正反之分，不出左右翻 */
  canMirror?: boolean
  cells: readonly { name: string; on: boolean }[]
}
/** p20。黄缝就是下刀的地方；点一格表示那格没有卡。 */
export function CutStep({ rail, sheet, sheets, at, onAt, note, onChange, onCell, onSame, onNextGroup, onAll }: {
  rail: Rail
  sheet: CutSheet
  /** 同一组有几版 */
  sheets?: readonly string[]
  at?: number
  onAt?: (index: number) => void
  note: string
  onChange: (change: Partial<Pick<CutSheet, 'rows' | 'columns' | 'mirrored' | 'flipped'>>) => void
  onCell: (index: number, on: boolean) => void
  /** 同组还有切法不一样的几版：照这一版的横竖张数切 */
  onSame?: () => void
  onNextGroup?: () => void
  onAll: () => void
}) {
  const count = (label: string, field: 'rows' | 'columns') => {
    const value = sheet[field]
    return <div className="row"><b>{label}</b><span className="g" />
      <IconButton icon="min" label={`${label}少一张`} disabled={rail.busy || value <= 1} onClick={() => onChange({ [field]: value - 1 })} />
      <b className="num" aria-live="polite">{value}</b>
      <IconButton icon="plus" label={`${label}多一张`} disabled={rail.busy || value >= 8} onClick={() => onChange({ [field]: value + 1 })} /></div>
  }
  return <Frame step={4} rail={rail} title="这样切对吗" foot={<><Go disabled={rail.busy} onClick={onAll}>对，全部这样切</Go>
    {onNextGroup && <button type="button" className="tx" disabled={rail.busy} onClick={onNextGroup}>下一组</button>}</>}>
    <div className="cut0">
      <div className="mat">
        <div className={`sheet0${sheet.image ? '' : ' bare'}`} style={{ aspectRatio: sheet.image ? undefined : `${sheet.columns * 5} / ${sheet.rows * 7}` }}>
          {sheet.image && <img key={sheet.image} src={sheet.image} alt="" draggable={false} />}
          <div className="grid0" dir={sheet.mirrored ? 'rtl' : undefined} style={{ gridTemplate: `repeat(${sheet.rows}, minmax(0, 1fr)) / repeat(${sheet.columns}, minmax(0, 1fr))` }}>
            {sheet.cells.slice(0, sheet.rows * sheet.columns).map((cell, k) => <button key={k} type="button" dir="ltr" aria-pressed={cell.on} aria-label={`${cell.name}，${cell.on ? '有卡' : '空的'}`} title={cell.on ? '点一下：这格没有卡' : '点一下：这格有卡'}
              disabled={rail.busy} onClick={() => onCell(k, !cell.on)}><span>{!cell.on ? '空的' : sheet.columns > 3 ? k + 1 : cell.name}</span></button>)}
          </div>
        </div>
      </div>
      <div className="set0">
        <h2>{sheet.name}</h2>
        {sheets && sheets.length > 1 && <div className="sheets0" role="radiogroup" aria-label="这一组的几版">{sheets.map((name, k) => <button key={name} type="button" role="radio" aria-checked={k === at} onClick={() => onAt?.(k)}>{name}</button>)}</div>}
        {count('横几张', 'columns')}{count('竖几张', 'rows')}
        {sheet.canMirror !== false && <Toggle label="背面左右翻" on={sheet.mirrored} disabled={rail.busy} onToggle={mirrored => onChange({ mirrored })} />}
        <Toggle label="正反面对调" on={sheet.flipped} disabled={rail.busy} onToggle={flipped => onChange({ flipped })} />
        {onSame && <div><button type="button" className="bt q" disabled={rail.busy} onClick={onSame}>这几版都这样切</button></div>}
        <p className="t2">{note}</p>
      </div>
    </div>
  </Frame>
}

export interface GiveCard { id: string; name: string; image?: Picture; owner: string | null }
/** p21。空着的不拦：开局时再选也行。 */
export function GiveStep({ rail, cards, people, groups, group, onGroup, own, onOwn, saving, onGive, onNext }: {
  rail: Rail
  cards: readonly GiveCard[]
  people: readonly { id: string; name: string; face: string | null }[]
  groups?: readonly Choice[]
  group?: string
  onGroup?: (id: string) => void
  /** 这组是各人自己的，还是大家都能看 */
  own: boolean
  onOwn?: (own: boolean) => void
  /** 正在收进书架，要等一会儿 */
  saving?: boolean
  onGive: (card: string, person: string | null) => void
  onNext: () => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const left = own ? cards.filter(card => !card.owner).length : 0
  return <Frame step={5} rail={rail} title={own ? '这组卡要私下发给谁' : '这组卡大家都能看'} foot={<><Go disabled={rail.busy} onClick={onNext}>{saving ? '正在收' : '收入书架'}</Go>
    {saving ? <span className="t2" role="status">每张卡都要出图，要一两分钟</span> : left > 0 && <span className="t2">{some(left, '张')}还没主，开局时再选也行</span>}</>}>
    {(groups && groups.length > 1 || onOwn) && <div className="r tops">
      {groups && groups.length > 1 && <span className="tabs1" role="group" aria-label="卡组">{groups.map(item => <button key={item.id} type="button" aria-pressed={item.id === group} onClick={() => { setOpen(null); onGroup?.(item.id) }}>{item.label}</button>)}</span>}
      <span className="g" />{onOwn && <Toggle label="各看各的" on={own} disabled={rail.busy} onToggle={onOwn} />}</div>}
    <ul className="hand">{cards.map(card => {
      const person = people.find(item => item.id === card.owner)
      return <li key={card.id}>
        <span className="cd0"><Shot image={card.image} label={card.name} /></span>
        {own && <><i aria-hidden="true" />
          <button type="button" className="to0" aria-expanded={open === card.id} aria-haspopup="dialog" aria-label={`${card.name}，${person ? `给${person.name}` : '还没主'}`} disabled={rail.busy} onClick={() => setOpen(open === card.id ? null : card.id)}>
            {person ? <Face src={person.face} name={person.name} /> : <span className="who"><Icon name="plus" /></span>}
            <b className="s">{person ? person.name : <Mark>谁的</Mark>}</b></button></>}
        {open === card.id && <Pop label={`${card.name}给谁`} className="pop pick2" onClose={() => setOpen(null)}>
          {people.map(item => <button key={item.id} type="button" aria-pressed={item.id === card.owner} onClick={() => { setOpen(null); onGive(card.id, item.id) }}><Face src={item.face} name={item.name} />{item.name}</button>)}
          <button type="button" className="t2" onClick={() => { setOpen(null); onGive(card.id, null) }}>开局时选</button>
        </Pop>}
      </li>
    })}</ul>
  </Frame>
}

/** p22。收进来了但还缺东西，也在这里说清楚。 */
export function Shelved({ book, note, lacks, onStart, onLook, onShelf, busy }: {
  book: Book
  note: string
  lacks?: readonly string[]
  /** 还不能开局就不给 */
  onStart?: () => void
  onLook: () => void
  onShelf: () => void
  busy?: boolean
}) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { head.current?.focus({ preventScroll: true }) }, [])
  return <section className="done0" aria-label={`${book.title}收好了`}>
    <span className="cov"><Cover book={book} width={420} height={617} /></span>
    <div><h1 ref={head} tabIndex={-1}><Mark>上架了</Mark></h1><p className="t2">{note}</p>
      {Boolean(lacks?.length) && <ul className="lack">{lacks!.map(text => <li key={text}>{text}</li>)}</ul>}
      <div className="r">{onStart && <Go disabled={busy} onClick={onStart}>现在开局</Go>}
        <button type="button" className={onStart ? 'tx' : 'bt'} onClick={onLook}>{onStart ? '先看看原件' : '去补上'}</button>
        <button type="button" className="tx" onClick={onShelf}>回书架</button></div></div>
  </section>
}

/** 导到一半要走 */
export function QuitSheet({ note, onStay, onQuit }: { note: string; onStay: () => void; onQuit: () => void }) {
  return <Pop label="不导了" modal className="dlg quit" onClose={onStay}>
    <h2>先导到这儿？</h2><p className="t2">{note}</p>
    <div className="r"><button type="button" className="bt" onClick={onStay}>接着导</button><button type="button" className="tx" onClick={onQuit}>不导了</button></div>
  </Pop>
}

type MatchRow = { id: string; label: string; image?: Picture; value: string; options: readonly Choice[] }
const pageOf = (label: string) => /^(.*) · (第 \d+ 页)$/.exec(label)

/** 一条条配对：海报归谁、曲子是哪个文件、这一页大家能不能看 */
export function MatchSheet({ title, rows, byFile, none, texts, action, busy, error, onPick, onClose }: {
  title: string
  /** 同一份文件的页收成一行，整份一起改；展开再改单页 */
  byFile?: boolean
  rows: readonly MatchRow[]
  /** 什么都不选时写什么；不给就必须选一个 */
  none?: string
  /** 可以直接改的识别文字 */
  texts?: readonly { label: string; value: string; onSave: (value: string) => void }[]
  action?: { label: string; onPress: () => void; disabled?: boolean }
  busy?: boolean
  error?: string
  onPick: (id: string, value: string, whole?: boolean) => void
  onClose: () => void
}) {
  const [opened, setOpened] = useState<string | null>(null)
  const files = new Map<string, MatchRow[]>()
  if (byFile) for (const row of rows) {
    const name = pageOf(row.label)?.[1] ?? row.label
    files.set(name, [...files.get(name) ?? [], row])
  }
  const line = (row: MatchRow, label = row.label, whole?: boolean, name = <span className="g">{label}</span>) => <li key={row.id} className={byFile && !whole ? 'r pg' : 'r'}>
    {row.image !== undefined && <span className="shot"><Shot image={row.image} label={row.label} /></span>}
    {name}
    <select aria-label={whole ? `${label}，整份` : row.label} value={row.value} disabled={busy} onChange={event => onPick(row.id, event.target.value, whole)}>
      {whole && !row.value && <option value="" disabled>每页不一样</option>}
      {none !== undefined && <option value="">{none}</option>}
      {row.options.map(option => <option key={option.id} value={option.id} disabled={option.disabled}>{option.label}</option>)}
    </select></li>
  return <Pop label={title} modal className="dlg match" onClose={onClose}>
    <IconButton icon="x" label="关闭" onClick={onClose} />
    <h1>{title}</h1>
    <div className="sc">
      <ul>{byFile ? [...files].map(([name, pages]) => {
        const first = pages[0], open = opened === name
        if (pages.length === 1) return line(first, name, true)
        return <Fragment key={name}>
          {line({ ...first, value: pages.every(page => page.value === first.value) ? first.value : '' }, name, true,
            <button type="button" className="tx g" aria-expanded={open} onClick={() => setOpened(open ? null : name)}>{name}<span className="t3">{pages.length} 页</span><Icon name="down" /></button>)}
          {open && pages.map(page => line(page, pageOf(page.label)?.[2]))}
        </Fragment>
      }) : rows.map(row => line(row))}</ul>
      {texts?.map(text => <div key={text.label} className="fld"><b>{text.label}</b><Draft label={text.label} rows={4} limit={16384} value={text.value} disabled={busy} onSave={text.onSave} /></div>)}
    </div>
    {error && <p className="err" role="alert">{error}</p>}
    {action && <div className="r"><button type="button" className="bt" disabled={busy || action.disabled} onClick={action.onPress}>{action.label}</button></div>}
  </Pop>
}
