import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Face, Hold, Icon, IconButton, Mark, ModelMark, Pop, Screen, Seg, Slider, Toggle, TopBar, Wave, type Choice, type IconName, type TrackAct,
} from './kit'

/* 主持页上打开的菜单、抽屉和弹窗（p27 到 p31、p33、p34）。都作为 HostStage 的 children 放进去。
   命令没给就不出对应的按钮，不摆点了没反应的东西。 */

export interface IndexPhase {
  id: string
  name: string
  state: TrackAct['phases'][number]['state']
  /** 这一环干什么，或为什么现在去不了 */
  note: string
  /** 现在能去才给，按住才生效 */
  go?: { hint: string; onDone: () => void; disabled?: boolean }
}
/** 全部环节（p27）。点一个先看说明，能去的才出按住的按钮。 */
export function PhaseIndex({ acts, onClose }: { acts: readonly { name: string; phases: readonly IndexPhase[] }[]; onClose: () => void }) {
  const all = acts.flatMap(act => act.phases)
  const now = all.findIndex(phase => phase.state === 'now')
  const [picked, setPicked] = useState(() => (all[now + 1] ?? all[now])?.id)
  const phase = all.find(item => item.id === picked) ?? all[now]
  return <Pop modal label="全部环节" className={`pop idx${acts.length === 1 ? ' one' : ''}`} onClose={onClose}>
    <IconButton icon="x" label="收起目录" className="cls" onClick={onClose} />
    <div className="cols sc" style={{ ['--n' as string]: acts.length }}>
      {acts.map((act, k) => <section key={k}>
        {act.name && <h3>{act.name}</h3>}
        <ul>{act.phases.map(item => <li key={item.id}>
          <button type="button" className={item.state} aria-current={item.state === 'now' ? 'step' : undefined} aria-pressed={item.id === picked}
            onClick={() => setPicked(item.id)}>{item.state === 'now' ? <Mark>{item.name}</Mark> : <span>{item.name}</span>}</button>
        </li>)}</ul>
      </section>)}
    </div>
    {phase && <div className="ft" role="status">
      <b className="s">{phase.name}</b><p className="t2">{phase.note}</p>
      {phase.go && <Hold key={phase.id} className="mid" hint={phase.go.hint} label={phase.name} disabled={phase.go.disabled} onDone={phase.go.onDone} />}
    </div>}
  </Pop>
}

/** 曲目（p28）。 */
export function MusicPanel({ tracks, current, paused, muted, volume, duck, error, onPick, onPauseToggle, onNext, onMute, onVolume, onVolumeCommit, loop, onClose }: {
  tracks: readonly { id: string; name: string }[]
  current: string | null
  paused: boolean
  muted: boolean
  volume: number
  /** 主持人说话时会自动压低 */
  duck?: boolean
  error?: string
  onPick: (id: string) => void
  onPauseToggle?: () => void
  onNext?: () => void
  onMute?: () => void
  onVolume: (value: number) => void
  onVolumeCommit?: () => void
  loop?: { on: boolean; onToggle: (on: boolean) => void }
  onClose: () => void
}) {
  const now = useRef<HTMLLIElement>(null)
  useEffect(() => { now.current?.scrollIntoView?.({ block: 'nearest' }) }, [current])
  return <Pop label="曲目" className="pop tunes" onClose={onClose}>
    <div className="r hd">
      <IconButton icon={muted ? 'mute' : 'sound'} label={muted ? '取消静音' : '静音'} on={muted} disabled={!onMute} onClick={onMute} />
      <Slider label="背景音乐音量" value={muted ? 0 : volume} onChange={onVolume} onCommit={onVolumeCommit} />
      {duck && <span className="t2 sm nw">说话时自动压低</span>}
    </div>
    {error && <p className="err" role="alert">{error}</p>}
    {tracks.length ? <ul className="sc">{tracks.map(track => track.id === current
      ? <li key={track.id} ref={now} className="on" aria-current="true"><b className="s"><Mark>{track.name}</Mark></b><Wave bars={6} running={!paused && !muted} />
          {onPauseToggle && <IconButton icon={paused ? 'play' : 'pause'} label={paused ? '接着放' : '停下音乐'} onClick={onPauseToggle} />}
          {onNext && <IconButton icon="skip" label="下一首" onClick={onNext} />}</li>
      : <li key={track.id}><button type="button" onClick={() => onPick(track.id)}><span className="s">{track.name}</span></button></li>)}</ul>
      : <p className="none">这本没有配乐</p>}
    {loop && <div className="ln"><Toggle label="单曲循环" on={loop.on} onToggle={loop.onToggle} /></div>}
  </Pop>
}

export interface LogLine {
  id: string
  who: string
  /** event 是发材料、切环节这类没有人说的记录 */
  kind: 'host' | 'player' | 'event' | 'error'
  text: string
  /** 在哪一环说的；同一环只写一次标题 */
  section?: string
  /** 原声之类贴在这句话下面的东西 */
  extra?: ReactNode
  onReplay?: () => void
}
function Found({ text, find }: { text: string; find: string }) {
  if (!find) return text
  const parts: ReactNode[] = []
  const low = text.toLowerCase()
  let from = 0
  for (let at = low.indexOf(find); at >= 0; at = low.indexOf(find, from)) {
    parts.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + find.length)}</mark>)
    from = at + find.length
  }
  return [...parts, text.slice(from)]
}
/** 本局记录（p29）。停在最新的一句；往上读更早的时候，眼前这句不跳。 */
export function LogPanel({ lines, faces, earlier, onExport, onClose }: {
  lines: readonly LogLine[]
  faces: Readonly<Record<string, string | null | undefined>>
  earlier?: { loading: boolean; onLoad: () => void }
  onExport?: () => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [who, setWho] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const keep = useRef<{ first?: string; height: number; end: boolean }>({ height: 0, end: true })
  const find = search.trim().toLowerCase()
  const people = useMemo(() => [...new Set(lines.filter(line => line.kind === 'host' || line.kind === 'player').map(line => line.who))], [lines])
  const shown = lines.filter(line => (!who || line.who === who) && (!find || line.text.toLowerCase().includes(find)))
  const first = shown[0]?.id
  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    const old = keep.current
    if (old.end) box.scrollTop = box.scrollHeight
    else if (old.first !== first) box.scrollTop += box.scrollHeight - old.height
    keep.current = { first, height: box.scrollHeight, end: old.end }
  }, [first, shown.length])
  // 换筛选条件就回到最新
  const filter = (change: () => void) => { keep.current.end = true; change() }
  return <Pop label="本局记录" className="pop log" onClose={onClose}>
    <div className="r hd">
      <label className="inp"><Icon name="search" /><input type="search" aria-label="搜说过的话" placeholder="搜说过的话" value={search}
        onChange={event => filter(() => setSearch(event.target.value))} /></label>
      {onExport && <IconButton icon="save" label="导出记录" onClick={onExport} />}
      <IconButton icon="x" label="关闭本局记录" onClick={onClose} />
    </div>
    {people.length > 1 && <div className="r ppl" role="group" aria-label="只看一个人">
      {people.map(name => <button key={name} type="button" title={name} aria-label={`只看${name}`} aria-pressed={who === name}
        className={who === name ? 'on' : who ? 'no' : undefined} onClick={() => filter(() => setWho(who === name ? null : name))}><Face src={faces[name] ?? null} name={name} /></button>)}
      <span className="t2 sm">{who ? `只看${who}，再点一次看全部` : '点头像只看一个人'}</span>
    </div>}
    <div className="sc lines" ref={list} tabIndex={0} role="log" aria-label="说过的话"
      onScroll={event => { const box = event.currentTarget; keep.current.end = box.scrollHeight - box.scrollTop - box.clientHeight < 24 }}>
      {earlier && <button type="button" className="tx" disabled={earlier.loading} onClick={earlier.onLoad}>{earlier.loading ? '正在读更早的' : '读更早的'}</button>}
      {!lines.length && <p className="none">还没有人说话</p>}
      {lines.length > 0 && !shown.length && <p className="none">没有找到</p>}
      {shown.map((line, k) => <div key={line.id} className="line" data-kind={line.kind}>
        {line.section && line.section !== shown[k - 1]?.section && <h3>{line.section}</h3>}
        {line.kind !== 'event' && <b>{line.who}</b>}
        <p className="s"><Found text={line.text} find={find} /></p>
        {line.extra}
        {line.onReplay && <IconButton icon="replay" label="重播这一句" onClick={line.onReplay} />}
      </div>)}
    </div>
  </Pop>
}

/** 主持模型（p30）。 */
export function ModelPanel({ models, current, loading, error, onPick, effort, context, onClose }: {
  models: readonly { id: string; name: string; hint?: string }[]
  current: string
  loading?: boolean
  error?: string
  onPick: (id: string) => void
  effort: { options: readonly Choice[]; value: string; note?: string; onPick: (id: string) => void }
  /** 记了多少话。percent 不知道就传 null */
  context?: { percent: number | null; text: string; warn?: string; onCompact?: () => void; busy?: boolean }
  onClose: () => void
}) {
  return <Pop label="主持模型" className="pop mdls" onClose={onClose}>
    {models.length ? <ul className="sc">{models.map(model => <li key={model.id}>
      <button type="button" aria-pressed={model.id === current} onClick={() => onPick(model.id)}>
        <ModelMark name={model.name} size={22} />{model.id === current ? <b><Mark>{model.name}</Mark></b> : <span>{model.name}</span>}
        <small>{model.hint}</small>
      </button></li>)}</ul>
      : <p className="none">{loading ? '正在找能用的模型' : '没有能用的模型'}</p>}
    {error && <p className="err" role="alert">{error}</p>}
    <div className="ef"><span>想多久再开口</span><Seg label="想多久再开口" options={effort.options} value={effort.value} onPick={effort.onPick} /></div>
    {effort.note && <p className="t2 sm nt" role="status">{effort.note}</p>}
    {context && <div className="ctx">
      <div className="r"><span>记了多少话</span><span className="g" /><span className="t2 num">{context.percent === null ? context.text : `${context.percent}%`}</span>
        {context.onCompact && <button type="button" className="tx" disabled={context.busy} onClick={context.onCompact}>{context.busy ? '正在整理' : '整理一下'}</button>}</div>
      {context.percent !== null && <div className="mt" role="progressbar" aria-label="记了多少话" aria-valuemin={0} aria-valuemax={100} aria-valuenow={context.percent}><i style={{ width: `${Math.min(100, context.percent)}%` }} /></div>}
      {context.warn && <p className="err" role="status">{context.warn}</p>}
    </div>}
  </Pop>
}

export interface MenuItem { id: string; icon: IconName; label: string; onPress: () => void; disabled?: boolean; note?: string }
const Items = ({ items }: { items: readonly MenuItem[] }) => <ul>{items.map(item => <li key={item.id}>
  <button type="button" disabled={item.disabled} onClick={item.onPress}><Icon name={item.icon} /><span>{item.label}</span>{item.note && <small className="num">{item.note}</small>}</button>
</li>)}</ul>
/** 更多主持操作（p31）。动作在上，开关在下；会露底的收进「带本的人看」，按住才打开。 */
export function MorePanel({ items, secret, toggles, size, onClose }: {
  items: readonly MenuItem[]
  secret?: { open: boolean; onOpen: () => void; onLock: () => void; items: readonly MenuItem[] }
  toggles: readonly { id: string; label: string; on: boolean; onToggle: (on: boolean) => void; disabled?: boolean }[]
  size?: { options: readonly Choice[]; value: string; onPick: (id: string) => void }
  onClose: () => void
}) {
  return <Pop label="更多主持操作" className="pop more sc" onClose={onClose}>
    <Items items={items} />
    {secret && <div className="ln">
      <div className="r sec"><Icon name={secret.open ? 'unlock' : 'lock'} /><span>带本的人看</span><span className="g" />
        {secret.open ? <button type="button" className="tx" onClick={secret.onLock}>锁上</button>
          : <Hold className="mini" label="按住打开" onDone={secret.onOpen} />}</div>
      {secret.open ? <Items items={secret.items} /> : <p className="t2 sm nt">会露出没公开的内容，先请大家别看屏幕</p>}
    </div>}
    {(toggles.length > 0 || size) && <div className="ln">
      {toggles.map(toggle => <Toggle key={toggle.id} label={toggle.label} on={toggle.on} disabled={toggle.disabled} onToggle={toggle.onToggle} />)}
      {size && <div className="r sec"><span>字幕</span><span className="g" /><Seg label="字幕大小" options={size.options} value={size.value} onPick={size.onPick} /></div>}
    </div>}
  </Pop>
}

/** 靠右的一列，从「更多」里打开：计时、已公开线索、专属卡授权、快捷键等。 */
export function SidePanel({ title, note, onClose, children }: { title: string; note?: string; onClose: () => void; children: ReactNode }) {
  return <Pop label={title} className="pop side" onClose={onClose}>
    <div className="r hd"><h2>{title}</h2><span className="g" /><IconButton icon="x" label={`收起${title}`} onClick={onClose} /></div>
    {note && <p className="t2">{note}</p>}
    <div className="sc bd">{children}</div>
  </Pop>
}

/** 公开过的线索，点开放大。取不到图就只写名字。 */
export function ClueWall({ clues, empty = '还没有公开的线索' }: { clues: readonly { id: string; name: string; image: string | null }[]; empty?: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const [broken, setBroken] = useState<readonly string[]>([])
  const zoomed = clues.find(clue => clue.id === open)
  if (!clues.length) return <p className="none">{empty}</p>
  return <>
    <ul className="wall">{clues.map(clue => <li key={clue.id}>{clue.image && !broken.includes(clue.image)
      ? <button type="button" aria-label={`放大${clue.name}`} onClick={() => setOpen(clue.id)}><img className="cd" src={clue.image} alt="" draggable={false} onError={() => setBroken(old => [...old, clue.image!])} /><span>{clue.name}</span></button>
      : <span className="bk">{clue.name}</span>}</li>)}</ul>
    {zoomed?.image && <Pop modal label={zoomed.name} className="big0" onClose={() => setOpen(null)}>
      <img src={zoomed.image} alt={zoomed.name} draggable={false} />
      <IconButton icon="x" label="收起大图" onClick={() => setOpen(null)} />
    </Pop>}
  </>
}

export function GrantList({ rows, note, revoke }: {
  rows: readonly { id: string; device: string; role: string | null; admin?: boolean; on: boolean; onToggle?: (on: boolean) => void }[]
  note?: string
  /** 一次撤掉全部管理员，按住才生效 */
  revoke?: { label: string; onDone: () => void }
}) {
  if (!rows.length) return <p className="none">还没有平板连上</p>
  return <div className="gr">
    {rows.map(row => <Toggle key={row.id} label={`${row.role ?? '还没选角色'}，${row.device}${row.admin ? '，管理员' : ''}`}
      on={row.on} disabled={!row.onToggle} onToggle={on => row.onToggle?.(on)} />)}
    {note && <p className="t2 sm" role="status">{note}</p>}
    {revoke && <Hold className="mini" label={revoke.label} onDone={revoke.onDone} />}
  </div>
}

export const KeyList = ({ keys }: { keys: readonly { key: string; does: string }[] }) => <dl className="keys">{keys.map(({ key, does }) =>
  <div key={key}><dt><kbd>{key}</kbd></dt><dd>{does}</dd></div>)}</dl>

/** 这一局（p34）。每一行写明会丢什么，按住才生效。 */
export function SessionPanel({ rows, error, art, onSettings, light, onClose }: {
  rows: readonly { id: string; title: string; note: string; hold: string; onDone: () => void; disabled?: boolean }[]
  error?: string
  art?: { value: number; onChange: (value: number) => void; onCommit?: () => void }
  onSettings?: () => void
  light?: { on: boolean; onToggle: () => void }
  onClose: () => void
}) {
  return <Pop modal label="这一局" className="dlg game" onClose={onClose}>
    <IconButton icon="x" label="关闭" className="cls" onClick={onClose} />
    <h1>这一局</h1>
    {error && <p className="err" role="alert">{error}</p>}
    <ul className="sc">{rows.map(row => <li key={row.id}>
      <div><b className="s">{row.title}</b><p className="t2">{row.note}</p></div>
      <Hold className="mini" label={row.hold} disabled={row.disabled} aria-label={`${row.hold}，${row.title}`} onDone={row.onDone} />
    </li>)}</ul>
    <div className="ft">
      {art && <><span className="nw">背景画面</span><Slider label="背景画面浓淡" value={art.value} onChange={art.onChange} onCommit={art.onCommit} /></>}
      {!art && <span className="g" />}
      {onSettings && <button type="button" className="tx" onClick={onSettings}><Icon name="settings" />设置</button>}
      {light && <button type="button" className="tx" onClick={light.onToggle}><Icon name="light" />{light.on ? '熄灯' : '亮灯'}</button>}
    </div>
  </Pop>
}

/** 暂停（p33）。整屏换掉主持页；回车或空格就能接着玩。 */
export function PauseScreen({ art, where, clock, error, onResume, busy, onWindow }: {
  art: string | null
  /** 停在哪、平板停没停 */
  where: string
  /** 倒计时也停着时写剩多少 */
  clock?: string
  error?: string
  onResume: () => void
  busy?: boolean
  onWindow: Parameters<typeof TopBar>[0]['onWindow']
}) {
  const go = useRef<HTMLButtonElement>(null)
  useEffect(() => { go.current?.focus({ preventScroll: true }) }, [])
  return <Screen tone="dim" className="rest0" data-testid="v3-pause">{() => <>
    {art && <div className="art" style={{ backgroundImage: `url("${art}")`, backgroundPosition: '50% 30%' }} />}
    <TopBar onWindow={onWindow} />
    <main aria-label="本局已暂停">
      <h1>歇一会儿</h1>
      <p className="t2">{where}</p>
      {clock && <p className="t2 num">计时停在 {clock}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <button ref={go} type="button" className="bt" disabled={busy} onClick={onResume}>{busy ? '正在接上' : '接着玩'}</button>
    </main>
  </>}</Screen>
}
