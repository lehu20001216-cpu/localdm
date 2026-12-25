import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Icon, IconButton, Mark, Pop, Seg, Toggle, Wave } from './kit'
import { Cover, type Book } from './Library'

/* 看原件（p07 到 p13）、原件大图（p14）、选封面（p15）。放进 Library 的 page，换掉书架。
   命令没给就不出对应的按钮；保存类命令返回 Promise，失败就留着草稿写明原因。 */

/** 图：没给是还在取，null 是取不到 */
export type Picture = string | null | undefined
type Save = Promise<unknown> | void

/** 一次保存：在忙时不能再点，失败写一句话 */
function useSave() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const save = async (work: () => Save, failed: string, after?: () => void) => {
    setBusy(true); setError('')
    try { await work(); if (live.current) after?.() } catch { if (live.current) setError(failed) }
    if (live.current) setBusy(false)
  }
  return { busy, error, setError, save }
}

const TABS = [['over', '概览'], ['roles', '角色'], ['flow', '流程'], ['pages', '原件'], ['music', '音乐'], ['files', '清单']] as const
export type OriginalsTab = typeof TABS[number][0]

/** 左边一直是封面和开局，右边换内容。弹窗和大图放进 Library 的 children，才盖得住顶栏。 */
export function Originals({ book, note, start, onCover, tab, onTab, onClose, body }: {
  book: Book
  /** 几个人、几个环节 */
  note: string
  start?: { label: string; onPress: () => void; busy?: boolean }
  onCover?: () => void
  tab: OriginalsTab
  onTab: (tab: OriginalsTab) => void
  onClose: () => void
  body: ReactNode
}) {
  const id = useId()
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    const at = (TABS.findIndex(([name]) => name === tab) + by + TABS.length) % TABS.length
    onTab(TABS[at][0])
    event.currentTarget.querySelectorAll('button')[at].focus()
  }
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !document.querySelector('[role=dialog]')) close.current()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])
  const face = <Cover book={book} width={300} height={441} />
  return <section className="orig" aria-label={`${book.title}的原件`}>
    <aside>
      {onCover ? <button type="button" className="cov" aria-label="换封面" onClick={onCover}>{face}</button> : <span className="cov">{face}</span>}
      <h2 className={[...book.title].length > 8 ? 'long' : undefined}>{book.title}</h2>
      <p className="t2">{note}</p>
      <div className="r">
        {start && <button type="button" className="bt" disabled={start.busy} onClick={start.onPress}>{start.label}</button>}
        {onCover && <button type="button" className="tx" onClick={onCover}>换封面</button>}
      </div>
    </aside>
    <div className="r tabs">
      <div className="r" role="tablist" aria-label="原件分区" tabIndex={-1} onKeyDown={key}>{TABS.map(([name, label]) => <button key={name} type="button" role="tab" id={`${id}${name}`}
        aria-selected={name === tab} aria-controls={`${id}body`} tabIndex={name === tab ? 0 : -1} onClick={() => onTab(name)}>{label}</button>)}</div>
      <span className="g" />
      <IconButton icon="x" label="收起原件" onClick={onClose} />
    </div>
    <div key={tab} className="sc bd" role="tabpanel" id={`${id}body`} aria-labelledby={id + tab}>{body}</div>
  </section>
}

export function Shot({ image, label, onNeed, onFail }: { image: Picture; label: string; onNeed?: () => void; onFail?: () => void }) {
  const box = useRef<HTMLSpanElement>(null)
  const need = useRef(onNeed)
  useEffect(() => { need.current = onNeed })
  const wait = image === undefined
  // 走到眼前才去取，几十张卡不一起要
  useEffect(() => {
    if (!wait || !box.current) return
    if (typeof IntersectionObserver === 'undefined') { need.current?.(); return }
    const eye = new IntersectionObserver(seen => { if (seen.some(one => one.isIntersecting)) { eye.disconnect(); need.current?.() } }, { rootMargin: '300px' })
    eye.observe(box.current)
    return () => eye.disconnect()
  }, [wait])
  const [broken, setBroken] = useState<Picture>(null)
  return image && image !== broken ? <img src={image} alt="" draggable={false} onError={() => { setBroken(image); onFail?.() }} />
    : <span ref={box} className={`blank${wait ? ' wait' : ''}`}>{label}</span>
}

export interface Intro {
  text: string
  status: 'open' | 'wait' | 'none'
  /** 改完并公开。没给就不能改 */
  onSave?: (text: string) => Save
  /** 出自哪一页，点开看 */
  source?: { label: string; onOpen: () => void }
}
function IntroText({ intro, label, empty }: { intro: Intro; label: string; empty: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const { busy, error, setError, save } = useSave()
  const { text, status, onSave } = intro
  const keep = (next: string) => {
    if (!next.trim()) { setError('先写点什么再公开'); return }
    void save(() => onSave?.(next.trim()), '没存上，稿子还在，再试一次', () => setDraft(null))
  }
  return <div className="intro">
    {draft === null ? <p className={`s${text ? '' : ' t2'}`}>{text || empty}</p>
      : <textarea autoFocus aria-label={label} value={draft} maxLength={4000} rows={4} onChange={event => { setDraft(event.target.value); setError('') }} />}
    <div className="r ln1">
      {draft === null ? <>
        {status !== 'none' && <span className="t2">{status === 'open' ? '玩家开局前能看到这段' : '还没公开，玩家看不到'}</span>}
        {status === 'wait' && text && onSave && <button type="button" className="bt q" disabled={busy} onClick={() => keep(text)}>公开</button>}
        {onSave && <button type="button" className="tx" onClick={() => { setError(''); setDraft(text) }}>{text ? '改写' : '写一段'}</button>}
        {intro.source && <button type="button" className="tx" onClick={intro.source.onOpen}>{intro.source.label}</button>}
      </> : <>
        <button type="button" className="bt" disabled={busy} onClick={() => keep(draft)}>{busy ? '正在存' : '存好并公开'}</button>
        <button type="button" className="tx" disabled={busy} onClick={() => { setError(''); setDraft(null) }}>不改了</button>
      </>}
    </div>
    {error && <p className="err" role="alert">{error}</p>}
  </div>
}

/** 概览（p07）。blockers 有内容就先说差什么。 */
export function OverviewTab({ blockers, intro, kinds, errata }: {
  blockers: readonly string[]
  /** 还在读就不给 */
  intro?: Intro
  kinds: readonly { id: string; label: string; count: string; image: Picture; onNeed?: () => void; onOpen: () => void }[]
  errata?: { onOpen: () => void }
}) {
  return <div className="over">
    {blockers.length ? <><h1>还差 {blockers.length} 样</h1><ul className="lack">{blockers.map((text, k) => <li key={k}>{text}</li>)}</ul></> : <h1><Mark>可以开局</Mark></h1>}
    {intro ? <IntroText intro={intro} label="剧本简介" empty="还没有简介" /> : <p className="t2" role="status">正在读</p>}
    <ul className="kinds">{kinds.map(kind => <li key={kind.id}><button type="button" onClick={kind.onOpen}>
      <span className="top1"><Shot image={kind.image} label="" onNeed={kind.onNeed} /></span>
      <b className="s">{kind.label}</b><span className="t2">{kind.count}</span></button></li>)}</ul>
    {errata && <button type="button" className="r errata" onClick={errata.onOpen}><span className="dot" /><b>有一份官方勘误</b><span className="t2">开局前看一眼</span></button>}
  </div>
}

export interface RoleInfo {
  id: string
  name: string
  image: Picture
  onNeed?: () => void
  intro: Intro
}
/** 角色（p08）。点画或「改简介」打开那一位。 */
export function RolesTab({ roles, onOpen }: { roles: readonly RoleInfo[]; onOpen: (id: string) => void }) {
  if (!roles.length) return <p className="none">还没有认出角色</p>
  return <ul className="folk">{roles.map(role => <li key={role.id}>
    <button type="button" aria-label={`${role.name}，改简介`} onClick={() => onOpen(role.id)}>
      <Shot image={role.image} label={[...role.name][0]} onNeed={role.onNeed} />
      <span className="r"><b className="s">{role.name}</b><span className="g" /><span className="t2">{role.intro.status === 'wait' ? '还没公开' : '改简介'}</span></span>
    </button>
    <p className="t2">{role.intro.text.startsWith(`${role.name} · `) ? role.intro.text.slice(role.name.length + 3) : role.intro.text || '还没有简介'}</p>
  </li>)}</ul>
}

export interface Stops {
  total: number
  /** page 是读到第几页停；why 是依据 */
  list: readonly { label: string; page: number; why?: string }[]
  onSave?: (pages: number[]) => Save
  /** 让程序重新认一遍，所有角色一起 */
  onAgain?: () => Save
}
function StopEditor({ stops }: { stops: Stops }) {
  const [draft, setDraft] = useState(() => stops.list.map(stop => String(stop.page)))
  const { busy, error, setError, save } = useSave()
  const [kept, setKept] = useState(false)
  const [seen, setSeen] = useState(stops.list)
  if (seen !== stops.list) { setSeen(stops.list); setDraft(stops.list.map(stop => String(stop.page))) }
  const put = (next: string[]) => { setDraft(next); setError(''); setKept(false) }
  const keep = () => {
    const pages = draft.map(Number)
    if (pages.some((page, k) => !Number.isInteger(page) || page < 1 || page > stops.total || (k > 0 && page <= pages[k - 1]))) {
      setError(`页码要一段比一段大，最多到 ${stops.total}`); return
    }
    void save(() => stops.onSave?.(pages), '没存上，再试一次', () => setKept(true))
  }
  return <section className="stops" aria-label="停读的地方">
    <div className="r"><h3>读到哪停</h3><span className="t2">一共 {stops.total} 页</span><span className="g" />
      {stops.onAgain && <button type="button" className="tx" disabled={busy} onClick={() => void save(() => stops.onAgain?.(), '没认出来，原来的还在')}><Icon name="replay" />重新认一遍</button>}</div>
    {!draft.length && <p className="t2">还没定，平板上只能一页一页翻开</p>}
    <ol>{draft.map((page, k) => <li key={k} className="r">
      <span className="lb">{stops.list[k]?.label ?? `第 ${k + 1} 段`}</span>
      <label className="r">第 <input inputMode="numeric" aria-label={`${stops.list[k]?.label ?? `第 ${k + 1} 段`}停在第几页`} value={page} disabled={!stops.onSave}
        onChange={event => put(draft.map((old, n) => n === k ? event.target.value.replace(/[^0-9]/g, '') : old))} /> 页</label>
      <span className="t2 g why">{stops.list[k]?.why}</span>
      {stops.onSave && k === draft.length - 1 && <IconButton icon="x" label={`去掉${stops.list[k]?.label ?? `第 ${k + 1} 段`}`} onClick={() => put(draft.slice(0, -1))} />}
    </li>)}</ol>
    {stops.onSave && <div className="r ln1">
      <button type="button" className="bt q" disabled={busy || !draft.length} onClick={keep}>{busy ? '正在存' : '存页码'}</button>
      <button type="button" className="tx" onClick={() => put([...draft, ''])}>加一段</button>
      {kept && !error && <span className="t2" role="status">存好了</span>}
    </div>}
    {error && <p className="err" role="alert">{error}</p>}
  </section>
}

/** 一位角色：画、简介、平板上给不给看画、停读页码。 */
export function RoleSheet({ role, shown, onShown, onPicture, stops, onClose }: {
  role: RoleInfo
  /** 平板上看不看得到这张画 */
  shown?: boolean
  onShown?: (on: boolean) => Save
  onPicture?: (file: File) => Save
  stops?: Stops
  onClose: () => void
}) {
  const { busy, error, save } = useSave()
  return <Pop modal label={role.name} className="dlg one" onClose={onClose}>
    <div className="pic1">
      <Shot image={role.image} label={[...role.name][0]} onNeed={role.onNeed} />
      {onPicture && <label className={`tx${busy ? ' off' : ''}`}>换一张画<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={busy}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void save(() => onPicture(file), '换不了，看看图片是不是太大，或换个格式') }} /></label>}
      {onShown && role.image && <Toggle label="平板上看得到这张画" on={Boolean(shown)} disabled={busy} onToggle={on => void save(() => onShown(on), '没改成，再试一次')} />}
      {error && <p className="err" role="alert">{error}</p>}
    </div>
    <div className="sc">
      <h2>{role.name}</h2>
      <IntroText intro={role.intro} label={`${role.name}的简介`} empty="还没有简介" />
      {stops && <StopEditor stops={stops} />}
    </div>
    <IconButton icon="x" label={`收起${role.name}`} onClick={onClose} />
  </Pop>
}

export interface FlowPhase {
  id: string
  title: string
  /** 要发什么、注意什么；没有就只写第几环 */
  gives?: string
  notes?: string
  page?: { label: string; onOpen: () => void }
}
/** 流程（p09）。没有分幕的本 acts 只给一组，名字留空。 */
export function FlowTab({ acts }: { acts: readonly { name: string; phases: readonly FlowPhase[] }[] }) {
  const all = acts.flatMap(act => act.phases)
  const [picked, setPicked] = useState<string | null>(null)
  const at = Math.max(0, all.findIndex(phase => phase.id === picked))
  const phase = all[at]
  if (!phase) return <p className="none">还没有核对过流程</p>
  return <div className="flow">
    <div className={`cols${acts.length > 1 ? '' : ' one1'}`} style={{ '--n': Math.min(5, acts.length) } as CSSProperties}>{acts.map((act, k) => <div key={k}>
      {act.name && <h3>{act.name}</h3>}
      <ol>{act.phases.map(item => <li key={item.id}><button type="button" aria-pressed={item === phase} onClick={() => setPicked(item.id)}>{item === phase ? <Mark>{item.title}</Mark> : item.title}</button></li>)}</ol>
    </div>)}</div>
    <div className="what" aria-live="polite">
      <div className="r"><b className="s">{phase.title}</b><span className="t2">{phase.gives ?? `第 ${at + 1} 环，一共 ${all.length} 环`}</span><span className="g" />
        {phase.page && <button type="button" className="tx" onClick={phase.page.onOpen}>{phase.page.label}</button>}</div>
      {phase.notes && <p>{phase.notes}</p>}
    </div>
  </div>
}

export interface Page {
  id: string
  name: string
  image: Picture
  /** 双面的卡，back 是背面 */
  twoSided?: boolean
  back?: Picture
}
export interface PageKind {
  id: string
  label: string
  /** 卡片一排排摆，书页窄一点 */
  shape: 'card' | 'page'
  groups: readonly { name: string; pages: readonly Page[] }[]
}
/** 原件（p10）。 */
export function PagesTab({ kinds, kind, onKind, onNeed, onOpen }: {
  kinds: readonly PageKind[]
  kind: string
  onKind: (id: string) => void
  onNeed: (id: string) => void
  onOpen: (id: string) => void
}) {
  const now = kinds.find(item => item.id === kind) ?? kinds[0]
  if (!now) return <p className="none">还没有能看的原件</p>
  const groups = now.groups.filter(group => group.pages.length)
  return <div className="pages">
    <div className="r"><Seg label="看哪一类" value={now.id} onPick={onKind} options={kinds.map(item => ({ id: item.id, label: item.label }))} /></div>
    {groups.length ? groups.map((group, k) => <section key={`${now.id}${k}`}>
      {group.name && <h3>{group.name}</h3>}
      <ul className={now.shape}>{group.pages.map(page => <li key={page.id}><button type="button" aria-label={page.name} title={page.name} onClick={() => onOpen(page.id)}>
        <Shot image={page.image} label={page.name} onNeed={() => onNeed(page.id)} /></button></li>)}</ul>
    </section>) : <p className="none">这一类没有原件</p>}
  </div>
}

export interface Song {
  id: string
  title: string
  artist?: string
  /** 放在哪几环；空的就是没用上 */
  where: readonly string[]
  missing?: boolean
  playing?: boolean
  onPlay?: () => void
  onFill?: () => void
}
/** 音乐（p11）。 */
export function MusicTab({ songs, error }: { songs: readonly Song[]; error?: string }) {
  if (!songs.length) return <p className="none">这本没有歌单</p>
  return <div className="songs">
    {error && <p className="err" role="alert">{error}</p>}
    <ul>{songs.map(song => <li key={song.id} className="r">
      {song.onPlay && !song.missing ? <IconButton icon={song.playing ? 'pause' : 'play'} label={`${song.playing ? '停下' : '试听'}${song.title}`} onClick={song.onPlay} /> : <span className="ib"><Icon name="music" /></span>}
      <span className="nm"><b className="s">{song.title}</b>{song.artist && <small className="t2">{song.artist}</small>}</span>
      {song.playing ? <span className="wh"><Wave bars={30} running /></span> : <span className="t2 wh" title={song.where.join('、')}>{song.where.length ? song.where.join('、') : '没用上'}</span>}
      <span className="g" />
      {song.missing && <><b className="lk">缺音频</b>{song.onFill && <button type="button" className="bt q" aria-label={`补上${song.title}`} onClick={song.onFill}>补上</button>}</>}
    </li>)}</ul>
  </div>
}

export interface FileInfo { id: string; name: string; note?: string }
/** 清单（p12）。total 传 null 是旧版导入，没有清单。 */
export function FilesTab({ total, ask, groups, error }: {
  total: number | null
  /** 等人定的，同类合成一条 */
  ask: readonly { id: string; title: string; note?: string; files: readonly FileInfo[]; actions?: readonly { label: string; onPress: () => void }[]; busy?: boolean }[]
  groups: readonly { id: string; label: string; files: readonly FileInfo[] }[]
  error?: string
}) {
  const [open, setOpen] = useState<string | null>(null)
  if (total === null) return <p className="none">这本是旧版导入的，没有留下清单</p>
  const left = ask.reduce((sum, item) => sum + item.files.length, 0)
  const shown = groups.find(group => group.id === open)
  const list = (files: readonly FileInfo[]) => <ul className="names">{files.map(file => <li key={file.id}><span>{file.name}</span>{file.note && <small className="t2">{file.note}</small>}</li>)}</ul>
  return <div className="files">
    <h1>{total} 个文件都收了{left > 0 && <>，<Mark>{left} 个等你定</Mark></>}</h1>
    {error && <p className="err" role="alert">{error}</p>}
    {ask.map(item => <div key={item.id} className="ask0">
      <div className="r">
        <button type="button" className="g" aria-expanded={open === item.id} onClick={() => setOpen(open === item.id ? null : item.id)}><b>{item.title}</b>{item.note && <span className="t2">{item.note}</span>}</button>
        {item.actions?.map((action, k) => <button key={action.label} type="button" className={k ? 'tx' : 'bt q'} disabled={item.busy} onClick={action.onPress}>{action.label}</button>)}
      </div>
      {open === item.id && list(item.files)}
    </div>)}
    <div className="sum">{groups.map(group => <button key={group.id} type="button" className="r" aria-expanded={group === shown} disabled={!group.files.length}
      onClick={() => setOpen(group === shown ? null : group.id)}>{group.label}<span className="g" /><span className="t2 num">{group.files.length}</span></button>)}</div>
    {shown && <section className="ask0" aria-label={shown.label}><h3>{shown.label}</h3>{list(shown.files)}</section>}
  </div>
}

/** 官方勘误（p13）。 */
export function ErrataSheet({ docs, jump, onClose }: {
  docs: readonly { title?: string; lines: readonly string[] }[]
  jump?: { label: string; onOpen: () => void }
  onClose: () => void
}) {
  return <Pop modal label="官方勘误" className="dlg fix0" onClose={onClose}>
    <h1>官方勘误</h1>
    <div className="sc s">{docs.map((doc, k) => <section key={k}>{docs.length > 1 && doc.title && <h3>{doc.title}</h3>}{doc.lines.map((line, n) => <p key={n}>{line}</p>)}</section>)}</div>
    <div className="r"><button type="button" className="bt" onClick={onClose}>看过了</button>{jump && <button type="button" className="tx" onClick={jump.onOpen}>{jump.label}</button>}
      <span className="g" /><span className="t2">和手册不一样的地方，照这份来</span></div>
    <IconButton icon="x" label="收起勘误" onClick={onClose} />
  </Pop>
}

const ZOOMS = [1, 1.5, 2, 3]
/** 原件大图（p14）。pair 是书页左右两页一起看。 */
export function PageViewer({ title, pages, at, onAt, pair, narrow, onNeed, onRetry, onClose }: {
  title: string
  pages: readonly Page[]
  /** 正在看的是第几张，从 0 数 */
  at: number
  onAt: (at: number) => void
  pair?: boolean
  narrow?: boolean
  onNeed: (id: string, back?: boolean) => void
  onRetry?: (id: string, back?: boolean) => void
  onClose: () => void
}) {
  const [zoom, setZoom] = useState(0)
  const [flipped, setFlipped] = useState<string | null>(null)
  const desk = useRef<HTMLDivElement>(null)
  const two = Boolean(pair && !narrow)
  const first = two ? at - at % 2 : at
  const shown = pages.slice(first, first + (two ? 2 : 1))
  const by = two ? 2 : 1
  const page = shown[0]
  const back = Boolean(page?.twoSided && flipped === page.id)
  const go = (next: number) => { if (next >= 0 && next < pages.length) { setFlipped(null); desk.current?.scrollTo?.(0, 0); onAt(next) } }
  const latest = useRef({ go, first, by })
  const need = useRef(onNeed)
  useEffect(() => { latest.current = { go, first, by }; need.current = onNeed })
  const waiting = shown.filter(item => (back ? item.back : item.image) === undefined).map(item => item.id).join()
  useEffect(() => { for (const id of waiting ? waiting.split(',') : []) need.current(id, back) }, [waiting, back])
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      const { go, first, by } = latest.current
      const step = { ArrowRight: by, PageDown: by, ArrowLeft: -by, PageUp: -by }[event.key]
      if (step) { event.preventDefault(); go(first + step) }
      if (event.key === '+' || event.key === '=') setZoom(old => Math.min(ZOOMS.length - 1, old + 1))
      if (event.key === '-') setZoom(old => Math.max(0, old - 1))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  if (!page) return null
  return <Pop label={title} modal className="v3 dim view0" onClose={onClose}>
    <div className="sc desk" ref={desk}><div className="r" style={{ '--z': ZOOMS[zoom] } as CSSProperties}>{shown.map(item => {
      const image = back ? item.back : item.image
      return image ? <img key={item.id + back} src={image} alt={`${item.name}${back ? '，背面' : ''}`} draggable={false} />
        : <span key={item.id + back} className="gone" role="status">{image === null ? <>这一页取不出来{onRetry && <button type="button" className="bt q" onClick={() => onRetry(item.id, back)}>再取一次</button>}</> : '正在取'}</span>
    })}</div></div>
    <b className="s nm">{title}</b>
    <IconButton icon="x" label="关闭原件页" className="x0" onClick={onClose} />
    <IconButton icon="prev" label="上一页" className="p0" disabled={first === 0} onClick={() => go(first - by)} />
    <IconButton icon="next" label="下一页" className="n0" disabled={first + by >= pages.length} onClick={() => go(first + by)} />
    <span className="num no" aria-live="polite">{shown.map((_, k) => first + k + 1).join('、')} / {pages.length}{!pair && <span className="t2">{page.name}</span>}</span>
    <span className="r z0">
      {page.twoSided && <button type="button" className="tx" onClick={() => setFlipped(back ? null : page.id)}>{back ? '看正面' : '看背面'}</button>}
      <IconButton icon="less" label="缩小" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} />
      <IconButton icon="bigger" label="放大" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} />
    </span>
  </Pop>
}

/** 选封面（p15）。居中那张就是要用的。 */
export function CoverPage({ images, at, onAt, onNeed, onUse, onLocal, onNone, onBack, busy, locked, error }: {
  images: readonly Picture[]
  at: number
  onAt: (at: number) => void
  /** 走到眼前才去取 */
  onNeed: (at: number) => void
  onUse?: () => void
  onLocal?: () => void
  /** 恢复底色 */
  onNone?: () => void
  onBack: () => void
  busy?: boolean
  /** 这台电脑另外配过封面，这里改不了 */
  locked?: boolean
  error?: string
}) {
  const need = useRef(onNeed)
  useEffect(() => { need.current = onNeed })
  const near = [at, at - 1, at + 1, at - 2, at + 2].filter(k => k >= 0 && k < images.length)
  const waiting = near.filter(k => images[k] === undefined).join()
  // 一张一张取，正中的先来
  useEffect(() => { if (waiting) need.current(Number(waiting.split(',')[0])) }, [waiting])
  const step = (by: number) => { const next = at + by; if (next >= 0 && next < images.length) onAt(next) }
  return <section className="pick0" aria-label="选封面" onKeyDown={event => {
    if (event.key === 'ArrowRight') step(1)
    if (event.key === 'ArrowLeft') step(-1)
    if (event.key === 'Escape') { event.preventDefault(); onBack() }
  }}>
    <h1>哪张当封面</h1>
    {locked ? <p className="none">这台电脑另外配过封面，先用那一张</p>
      : images.length ? <div className="row0" role="listbox" aria-label="封面候选" aria-orientation="horizontal">{images.map((image, k) => {
        const off = k - at
        return Math.abs(off) > 3 ? null : <button key={k} type="button" role="option" aria-selected={k === at} tabIndex={k === at ? 0 : -1} aria-label={`第 ${k + 1} 张，一共 ${images.length} 张`}
          style={{ transform: `translate(-50%,-50%) translateX(${off * 246 + Math.sign(off) * 60}px) scale(${k === at ? 1 : 0.62})`, opacity: Math.abs(off) > 2 ? 0 : 1 }} onClick={() => onAt(k)}><Shot image={image} label={image === null ? '取不出来' : ''} /></button>
      })}</div>
      : <p className="none">包里没有能当封面的图，可以用本机的</p>}
    {error && <p className="err" role="alert">{error}</p>}
    <div className="r">
      {!locked && images.length > 0 && onUse && <button type="button" className="bt" disabled={busy || !images[at]} onClick={onUse}>{busy ? '正在换' : '用这张，平板上也会显示'}</button>}
      {!locked && onLocal && <button type="button" className="tx" disabled={busy} onClick={onLocal}>用本机图片</button>}
      {!locked && onNone && <button type="button" className="tx" disabled={busy} onClick={onNone}>不用封面</button>}
      {(locked || !images.length) && <button type="button" className="tx" onClick={onBack}>返回</button>}
    </div>
    {!locked && onLocal && <p className="t2 sm">本机图片要 PNG 或 JPEG，8 MB 以内</p>}
  </section>
}
