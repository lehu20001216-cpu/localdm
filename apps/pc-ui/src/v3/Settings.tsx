import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Face, Icon, IconButton, Mark, ModelMark, Pop, Screen, Seg, TopBar, Wave, type Choice } from './kit'
import { PageTop } from './Library'

export const SECTIONS = [
  { id: 'preset', label: '预设' }, { id: 'host', label: '主持人' }, { id: 'dictation', label: '听写' }, { id: 'appearance', label: '外观' },
  { id: 'tablet', label: '平板' }, { id: 'prompts', label: '提示词' }, { id: 'diagnostics', label: '诊断' },
] as const
export type SettingsSection = typeof SECTIONS[number]['id']
export type SettingsTop = Omit<Parameters<typeof PageTop>[0], 'page' | 'back'>

/** 设置的框架（p41 到 p47）：左边一列名字，右边一页内容。弹窗放 sheet，不能放进会滚动的那一页里。 */
export function SettingsFrame({ tone, top, section, onSection, title, aside, note, error, sheet, children }: {
  tone: 'lit' | 'dim'
  top: SettingsTop
  section: SettingsSection
  onSection: (section: SettingsSection) => void
  title: ReactNode
  aside?: ReactNode
  note?: { text: string; action?: { label: string; onPress: () => void } }
  error?: string
  sheet?: ReactNode
  children: ReactNode
}) {
  return <Screen tone={tone} data-testid="v3-settings">{() => <>
    <PageTop {...top} page="settings" />
    <div className="set">
      <nav aria-label="设置分类">{SECTIONS.map(({ id, label }) =>
        <button key={id} type="button" data-testid={`settings-nav-${id}`} aria-pressed={section === id} onClick={() => onSection(id)}>{label}</button>)}</nav>
      <div className="sc" key={section} data-section={section}>
        <div className="hd"><h1 data-testid="settings-title">{title}</h1><span className="g" />{aside}</div>
        {error && <p className="err" role="alert">{error}</p>}
        {note && <p className="tip" role="status"><span>{note.text}</span>
          {note.action && <button type="button" className="tx" data-testid="settings-goto-host" onClick={note.action.onPress}>{note.action.label}</button>}</p>}
        {children}
      </div>
    </div>
    {sheet}
  </>}</Screen>
}

/** 一行设置：左边名字，中间一句说明（能不写就不写），右边控件。 */
export const Line = ({ name, note, children, testId }: { name: ReactNode; note?: ReactNode; children?: ReactNode; testId?: string }) =>
  <div className="row" data-testid={testId}><b>{name}</b>{note && <span className="t2 nt0">{note}</span>}<span className="g" />{children}</div>

export const Drop = ({ label, value, options, onPick, disabled }: { label: string; value: string; options: readonly string[]; onPick: (value: string) => void; disabled?: boolean }) =>
  <span className="sel1"><select aria-label={label} value={value} disabled={disabled} onChange={event => onPick(event.target.value)}>
    {options.map(option => <option key={option}>{option}</option>)}</select><Icon name="down" /></span>

export interface VoiceCard { id: string; name: string; note?: string; /** 只出字幕，没有声音可试 */ silent?: boolean }
export function VoiceCards({ voices, value, playing, canTry, disabled, onPick, onTry }: {
  voices: readonly VoiceCard[]
  value: string
  playing: string | null
  canTry: boolean
  disabled?: boolean
  onPick: (id: string) => void
  onTry: (id: string) => void
}) {
  if (!voices.length) return <p className="none">没有找到能用的声音</p>
  return <div className={`vcs${voices.length > 4 ? ' many' : ''}`} role="group" aria-label="朗读音色">{voices.map(voice => {
    const speaking = playing === voice.id
    return <div key={voice.id} className={voice.id === value ? 'on' : undefined}>
      <button type="button" className="pk" aria-label={`用${voice.name}`} aria-pressed={voice.id === value} disabled={disabled} onClick={() => onPick(voice.id)} />
      {voice.silent ? <span className="try"><Icon name="log" /></span>
        : <button type="button" className="try" aria-label={`${speaking ? '停止试听' : '试听'}${voice.name}`} title={speaking ? '停止试听' : '试听'}
            disabled={!speaking && !canTry} onClick={() => onTry(voice.id)}>{speaking ? <Wave bars={14} running /> : <Icon name="play" />}</button>}
      <b>{voice.name}</b><small aria-live={speaking ? 'polite' : undefined}>{speaking ? '试听中' : voice.note}</small>
    </div>
  })}</div>
}

export interface ModelChoice { id: string; name: string; disabled?: boolean }
const brandOf = (name: string) => /claude|opus|sonnet|haiku|fable/i.test(name) ? 'Claude' : /gpt|codex/i.test(name) ? 'GPT' : '其他'
/** 选模型（p48）。上下键挪动，打字就找。 */
export function ModelSheet({ models, current, loading, refreshing, effort, onRefresh, onPick, onClose }: {
  models: readonly ModelChoice[]
  current: string
  loading?: boolean
  refreshing?: boolean
  effort: { options: readonly Choice[]; value: string; onPick: (id: string) => void }
  onRefresh: () => void
  onPick: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => {
    const words = query.trim().toLowerCase()
    const found = models.filter(model => model.name.toLowerCase().includes(words))
    return ['Claude', 'GPT', '其他'].map(brand => ({ brand, models: found.filter(model => brandOf(model.name) === brand) })).filter(group => group.models.length)
  }, [models, query])
  const options = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role=option]:not(:disabled)') ?? [])]
  useEffect(() => { (options().find(option => option.getAttribute('aria-selected') === 'true') ?? options()[0])?.focus({ preventScroll: true }) }, [])
  const move = (event: KeyboardEvent) => {
    const all = options()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    if (event.target instanceof HTMLInputElement && event.key !== 'ArrowDown') return
    const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? Math.max(0, at - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : -1
    if (next < 0 || !all.length) return
    event.preventDefault()
    all[Math.min(next, all.length - 1)].focus()
  }
  // eslint-disable-next-line jsx-a11y/no-static-element-interactions
  return <Pop label="选模型" modal className="dlg pickm" onClose={onClose}><div onKeyDown={move}>
    <div className="r">
      <label className="inp"><Icon name="search" /><input type="search" placeholder="找模型" aria-label="找模型" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <IconButton icon="refresh" label="刷新模型" disabled={refreshing} aria-busy={refreshing || undefined} onClick={onRefresh} />
      <IconButton icon="x" label="关闭" onClick={onClose} />
    </div>
    <div ref={list} className="sc" role="listbox" aria-label="模型列表">
      {groups.map(group => <div key={group.brand} role="group" aria-label={group.brand}><h3 aria-hidden="true">{group.brand}</h3>
        {group.models.map(model => <button key={model.id} type="button" role="option" aria-selected={model.id === current} disabled={model.disabled} onClick={() => onPick(model.id)}>
          <ModelMark name={model.name} size={22} />{model.id === current ? <Mark>{model.name}</Mark> : <span>{model.name}</span>}{model.disabled && <small>现在用不了</small>}</button>)}</div>)}
      {!groups.length && <p className="none" role="status">{query ? '没有叫这个名字的模型' : loading ? '正在找能用的模型' : '没有找到模型，点右上角再找一次'}</p>}
    </div>
    {effort.options.length > 1 && <div className="ef"><span>想多久再开口</span><Seg label="想多久再开口" {...effort} /></div>}
  </div></Pop>
}

/** 说一句试试（p42）。 */
export function MicTest({ testing, level, disabled, busy, onToggle }: { testing: boolean; level: number; disabled?: boolean; busy?: boolean; onToggle: () => void }) {
  const heard = level >= 25 ? 'good' : level >= 6 ? 'low' : 'none'
  return <div className="mict">
    <button type="button" className={`mic0${testing ? ' on' : ''}`} data-testid="dictation-mic-test" aria-label={testing ? '停止测试麦克风' : '测试麦克风'}
      disabled={disabled} aria-busy={busy || undefined} onClick={onToggle}><Icon name={testing ? 'stop' : 'mic'} /></button>
    <div role="progressbar" aria-label="麦克风电平" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level)}>
      <Wave bars={90} running={testing} style={{ transform: `scaleY(${testing ? 0.12 + Math.min(1, level / 60) * 1.3 : 0.12})` }} /></div>
    <b className="s" role="status">{disabled && !testing ? '听写还没装好，先去诊断里看看' : !testing ? '点一下麦克风，说句话' : heard === 'good' ? <Mark>听得清</Mark> : heard === 'low' ? '有点小，靠近一点' : '还没听到声音'}</b>
  </div>
}

/** 主持画面的小样（p43）：字号和背景浓淡就是开局后看到的样子。 */
export function StagePreview({ scale, art, strength }: { scale: number; art: string | null; strength: number }) {
  const [broken, setBroken] = useState<string | null>(null)
  return <div className="v3 dim prev" role="img" aria-label="主持画面小样">
    <div className={`art${art && broken !== art ? '' : ' bare'}`} style={{ opacity: strength / 100 }}>
      {art && broken !== art && <img src={art} alt="" draggable={false} onError={() => setBroken(art)} />}</div>
    <p className="say" style={{ fontSize: Math.round(46 * scale) }}>还想再查哪里，<span className="un">现在就说出来。</span></p>
  </div>
}

export interface PresetCard { id: string; name: string; about: string; tuned?: boolean }
export const PresetCards = ({ presets, value, disabled, onPick }: { presets: readonly PresetCard[]; value: string | null; disabled?: boolean; onPick: (id: string) => void }) =>
  <div className="pres" role="group" aria-label="切换预设">{presets.map(preset =>
    <button key={preset.id} type="button" aria-pressed={preset.id === value} disabled={disabled} onClick={() => onPick(preset.id)}>
      <b>{preset.name}</b><span>{preset.about}{preset.tuned && <small>你调过</small>}</span></button>)}</div>

export interface TabletLine { id: string; name: string; device: string; face: string | null; online: boolean; action?: ReactNode; admin: boolean }
export const TabletLines = ({ tablets }: { tablets: readonly TabletLine[] }) => <ul className="tabs0">{tablets.map(tablet =>
  <li key={tablet.id} className={`row${tablet.online ? '' : ' off'}`}><Face src={tablet.face} name={tablet.name} />
    <b className="s">{tablet.name}</b><span className="t2">{tablet.device}</span>{!tablet.online && <span className="t2">断开了</span>}<span className="g" />
    {tablet.admin && <Mark>管理员</Mark>}{tablet.action}</li>)}</ul>

/** 按住才露出来的字，松手就藏。大屏幕对着所有人，接管码不能一直亮着。 */
export function Peek({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const [shown, setShown] = useState(false)
  const hide = () => setShown(false)
  return <button type="button" className={`peek${shown ? ' on' : ''}`} aria-label={shown ? text : label} data-testid={testId}
    onPointerDown={() => setShown(true)} onPointerUp={hide} onPointerLeave={hide} onPointerCancel={hide} onBlur={hide}
    onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setShown(true) } }} onKeyUp={hide}>{shown ? text : label}</button>
}

export interface Trouble { id: string; label: string; title: string; text: string; children?: ReactNode; more?: ReactNode }
/** 要处理的排最前，一件一张（p46）。 */
export const Troubles = ({ items }: { items: readonly Trouble[] }) => <>{items.map(item =>
  <section key={item.id} className="todo" aria-label={item.label}>
    <div className="r"><div><b className="s">{item.title}</b><p className="t2">{item.text}</p></div><span className="g" />{item.children}</div>{item.more}</section>)}</>

/** 左边挑场合，右边看原文（p47）。 */
export function Prompts({ items, copied, onCopy }: { items: readonly { id: string; title: string; text: string }[]; copied: string | null; onCopy: (id: string, text: string) => void }) {
  const [at, setAt] = useState(0)
  const item = items[at]
  return <div className="prm">
    <div>{items.map((entry, k) => <button key={entry.id} type="button" aria-pressed={k === at} onClick={() => setAt(k)}>{entry.title}</button>)}</div>
    <article key={item.id}><button type="button" className="tx" disabled={!item.text} onClick={() => onCopy(item.id, item.text)}><Icon name="copy" />{copied === item.id ? '已复制' : '复制'}</button>
      <div className="sc s" tabIndex={0} role="region" aria-label={item.title}>{item.text ? item.text.split(/\r?\n/).map((line, k) => <p key={k}>{line}</p>) : <p className="t2">这一段还没有内容</p>}</div></article>
  </div>
}

/** 录自己的声音（p49），整页。 */
export function RecordPage({ tone, onWindow, onBack, hint, bad, words, lit, meter, children }: {
  tone: 'lit' | 'dim'
  onWindow: SettingsTop['onWindow']
  /** 录着的时候不能直接走，先取消 */
  onBack?: { label: string; onPress: () => void }
  hint: string
  bad?: boolean
  words: string
  /** 念到第几个字 */
  lit: number
  meter?: { seconds: number; level: number; verdict: ReactNode }
  children: ReactNode
}) {
  const chars = [...words]
  return <Screen tone={tone} className="rec0" data-testid="v3-record">{() => <>
    <TopBar onWindow={onWindow}>{onBack && <button type="button" className="tx" onClick={onBack.onPress}><Icon name="prev" />{onBack.label}</button>}</TopBar>
    <main>
      <p className={bad ? 'err' : 't2'} role="status">{hint}</p>
      <div role="region" aria-label="录音朗读稿"><p className="say"><span>{chars.slice(0, lit).join('')}</span><span className="un">{chars.slice(lit).join('')}</span></p></div>
    </main>
    <footer>
      {meter && <><Wave bars={110} running style={{ transform: `scaleY(${0.1 + meter.level * 1.5})` } as CSSProperties} />
        <span className="s num sec">0:{String(meter.seconds).padStart(2, '0')}</span><b className="nw">{meter.verdict}</b></>}
      {children}
    </footer>
  </>}</Screen>
}

export const Consent = ({ on, onToggle, disabled, children }: { on: boolean; onToggle: () => void; disabled?: boolean; children: ReactNode }) =>
  <button type="button" role="checkbox" aria-checked={on} className="agree" disabled={disabled} onClick={onToggle}><i aria-hidden="true" /><span>{children}</span></button>
