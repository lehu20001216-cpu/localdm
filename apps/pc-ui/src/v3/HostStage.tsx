import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Face, Hold, Icon, IconButton, ModelMark, Screen, TopBar, Track, Wave, type TrackAct } from './kit'
import { Reading, type ReadingProps } from './HostClock'

export interface HostGroup { id: string; name: string; image: string | null; landscape?: boolean }
export interface HostSeat { id: string; name: string; face: string | null; active: boolean; offline?: boolean; note?: string }

/** 主持页（p25、p26、p35、p54、p55）。只管画面，数据和命令全部从外面给。 */
export interface HostStageProps {
  /** 背景画。没有就只剩底色；strength 是 0 到 1 的浓淡，0 等于关掉。 */
  art: { src: string; strength: number } | null
  acts: readonly TrackAct[]
  onTrack: () => void
  tools: {
    log: { on: boolean; onPress: () => void }
    tablets: { on?: boolean; onPress: () => void }
    pause: { on: boolean; disabled?: boolean; onPress: () => void }
    more: { on: boolean; onPress: () => void }
  }
  onWindow: (command: 'window.minimize' | 'window.maximize' | 'window.close') => void
  /** 主持人正在说的话，按句切好。current 是念到第几句；全部念完传最后一句。before 是上一段话。 */
  /** 字幕大小，1 是标准 */
  speechScale?: number
  speech: { before?: string; sentences: readonly string[]; current: number; reading: boolean }
  /** 读本的环节传这个，大字、线索和座位换成大倒计时和每个人的进度条 */
  reading?: ReadingProps
  /** 这一环能看的线索组，没有就传空数组，右边留白。 */
  groups: readonly HostGroup[]
  seats: readonly HostSeat[]
  onSeat?: (id: string) => void
  voice: {
    playing: boolean
    paused: boolean
    speed: string
    onPauseToggle?: () => void
    onStop?: () => void
    onReplay?: () => void
    onSpeed: () => void
  }
  music: { on: boolean; onPress: () => void }
  composer: {
    value: string
    onChange: (value: string) => void
    onSubmit: () => void
    canSubmit: boolean
    disabled?: boolean
    placeholder?: string
    inputRef?: RefObject<HTMLTextAreaElement | null>
    /** @ 人名候选等贴着输入条的内容 */
    popup?: ReactNode
  }
  model: { name: string; open: boolean; onPress: () => void; disabled?: boolean }
  mic: { on: boolean; onPress: () => void; disabled?: boolean }
  menu: { open: boolean; onPress: () => void }
  /** 下一环。blocked 写明还差什么，仍可按住强行推进；最后一环传 null。 */
  next: { hint?: string; label: string; onDone: () => void; disabled?: boolean; blocked?: { reason: string; onForce: () => void } } | null
  /** 改流程提议、出错、倒计时等临时内容，放在话的下面 */
  notice?: ReactNode
  /** 主持人提议改流程时，换掉正在说的话和线索（p32） */
  proposal?: ReactNode
  /** 收答案、发音频、真相：换掉整个中间，连底栏一起（p38 到 p40） */
  scene?: ReactNode
  /** 菜单、抽屉、弹窗 */
  children?: ReactNode
}

/** 一句话按逗号断行，标点跟着前半句；短句不拆。 */
export function clauses(sentence: string): string[] {
  const parts = sentence.match(/[^，；：,;:]+[，；：,;:]*/g) ?? [sentence]
  return parts.reduce<string[]>((lines, part) => {
    const last = lines.at(-1)
    if (last !== undefined && last.length + part.length <= 11) lines[lines.length - 1] = last + part
    else lines.push(part)
    return lines
  }, [])
}

/** 字数决定字号；超过三行大字就改成长话排法，只放大正在念的那句。 */
export function speechLayout(sentences: readonly string[], scale = 1) {
  const base = plainLayout(sentences)
  const size = Math.round(base.size * scale)
  if (base.long || scale <= 1) return { long: base.long, size }
  // 调大以后一行放不下就会折行，折得太高也改成长话排法
  const rows = sentences.flatMap(clauses).reduce((sum, line) => sum + Math.ceil([...line].length * size / 900), 0)
  return rows * size * 1.48 > 430 ? { long: true, size: Math.round(52 * scale) } : { long: false, size }
}
function plainLayout(sentences: readonly string[]) {
  const lines = sentences.flatMap(clauses)
  const longest = Math.max(0, ...lines.map(line => [...line].length))
  if (lines.length > 5 || longest > 22) return { long: true, size: 52 }
  if (lines.length > 4 || longest > 16) return { long: false, size: 48 }
  return { long: false, size: lines.length > 3 || longest > 13 ? 56 : 64 }
}

/** 长话排法里，正念的这句超过四行就缩小，不然最后一行会被底下的渐隐盖住。 */
export function spokenScale(sentence: string, scale = 1) {
  const rows = clauses(sentence).reduce((sum, line) => sum + Math.ceil([...line].length * 52 * scale / 800), 0)
  return rows > 4 ? scale * .75 : scale
}

function Speech({ before, sentences, current, reading, notice, narrow, scale }: HostStageProps['speech'] & { notice?: ReactNode; narrow: boolean; scale?: number }) {
  const layout = speechLayout(sentences, scale)
  const now = useRef<HTMLParagraphElement>(null)
  const box = useRef<HTMLDivElement>(null)
  // 念到哪句，哪句就停在同一个高度，眼睛不用追
  useLayoutEffect(() => {
    if (!layout.long || !now.current || !box.current) return
    const smooth = !window.matchMedia?.('(prefers-reduced-motion:reduce)').matches
    box.current.scrollTo?.({ top: Math.max(0, now.current.offsetTop - 90), behavior: smooth ? 'smooth' : 'auto' })
  }, [current, layout.long, sentences])
  if (layout.long) {
    return <><div className="stage long" ref={box} tabIndex={0} role="region" aria-label="主持人的话" style={{ ['--sz' as string]: scale ?? 1 }}>
      {current > 0 && <p className="s rest">{sentences.slice(0, current).join('')}</p>}
      <p className="say" ref={now} aria-current={reading || undefined} style={{ ['--sz' as string]: spokenScale(sentences[current] ?? '', scale) }}>
        {clauses(sentences[current] ?? '').map((line, n) => <span key={n} className="ln">{line}</span>)}
      </p>
      {current < sentences.length - 1 && <p className="s rest">{sentences.slice(current + 1).join('')}</p>}
    </div>
    {/* 放在滚动区外面，话再长也看得到 */}
    <div className="note">{notice}</div></>
  }
  return <div className="stage" style={{ ['--say' as string]: `${narrow ? Math.round(layout.size * 0.69) : layout.size}px` }}>
    {before && <p className="s before">{before}</p>}
    <p className="say">
      {sentences.map((sentence, k) => <span key={k} className={reading && k > current ? 'un' : undefined}>
        {clauses(sentence).map((line, n) => <span key={n} className="ln">{line}</span>)}
      </span>)}
    </p>
    <div className="note">{notice}</div>
  </div>
}

function Groups({ groups }: { groups: readonly HostGroup[] }) {
  if (!groups.length) return null
  const wide = groups.every(group => group.landscape)
  return <aside className={`look${groups.length > 3 ? ' many' : wide ? ' wide' : ''}`} aria-label="这一环看的线索">
    <p>这一环看这几组，都在平板的「查」里</p>
    <ul>{groups.map(group => <li key={group.id}>
      <span className="stack"><span className="bk" /><span className="bk" />
        {group.image ? <img key={group.image} className="cd" src={group.image} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true }} /> : <span className="bk" />}
      </span>
      <b>{group.name.replace(/[（(]\d+\s*[份张][）)]$/, '')}</b>
    </li>)}</ul>
  </aside>
}

function Composer({ composer, model, mic, menu }: Pick<HostStageProps, 'composer' | 'model' | 'mic' | 'menu'>) {
  const own = useRef<HTMLTextAreaElement>(null)
  const ref = composer.inputRef ?? own
  useEffect(() => {
    const input = ref.current
    if (!input) return
    input.style.height = '26px'
    input.style.height = `${Math.min(104, Math.max(26, input.scrollHeight))}px`
  }, [composer.value, ref])
  return <form className="inp" onSubmit={event => { event.preventDefault(); if (composer.canSubmit) composer.onSubmit() }}
    onPointerDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); ref.current?.focus() } }}>
    <textarea ref={ref} rows={1} aria-label="对主持人说" value={composer.value} disabled={composer.disabled}
      placeholder={composer.placeholder ?? '叫主持人，或按住空格说'} onChange={event => composer.onChange(event.target.value)}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.defaultPrevented) return
        event.preventDefault()
        if (composer.canSubmit) composer.onSubmit()
      }} />
    <button type="button" className="mdl" aria-label={`主持模型，${model.name}`} aria-expanded={model.open} disabled={model.disabled} onClick={model.onPress}>
      <ModelMark name={model.name} /><span>{model.name}</span><Icon name="down" />
    </button>
    <IconButton icon="mic" label="语音输入" on={mic.on} disabled={mic.disabled} onClick={mic.onPress} />
    <IconButton icon="plus" label="更多主持操作" on={menu.open} aria-expanded={menu.open} onClick={menu.onPress} />
    <button type="submit" className="snd" aria-label="发送" disabled={!composer.canSubmit}>
      <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 7-7 7 7M12 19V5" /></svg>
    </button>
    {composer.popup}
  </form>
}

/** 竖版海报铺满横屏会把上面的字放得很大，和主持人的话叠在一起，所以只留颜色和明暗；横版画照原样。 */
function Art({ src, strength }: { src: string; strength: number }) {
  const [poster, setPoster] = useState(false)
  return <div className={`art${poster ? ' poster' : ''}`} style={{ backgroundImage: `url("${src}")`, backgroundPosition: '60% 40%', opacity: strength }}>
    <img hidden src={src} alt="" onLoad={event => setPoster(event.currentTarget.naturalHeight > event.currentTarget.naturalWidth)} />
  </div>
}

export function VoiceBar({ voice, music }: { voice: HostStageProps['voice']; music?: HostStageProps['music'] }) {
  return <div className="bx">
    <Wave running={voice.playing && !voice.paused} style={{ color: 'var(--mark)', margin: '0 10px 0 8px' }} />
    <IconButton icon={voice.paused ? 'play' : 'pause'} label={voice.paused ? '继续朗读' : '暂停朗读'}
      disabled={!voice.onPauseToggle} onClick={voice.onPauseToggle} />
    {(voice.playing || voice.paused) && voice.onStop && <IconButton icon="x" label="停止朗读" onClick={voice.onStop} />}
    <IconButton icon="replay" label="重播这一句" disabled={!voice.onReplay} onClick={voice.onReplay} />
    <button type="button" className="tx num" style={{ padding: '0 10px' }} aria-label={`朗读语速 ${voice.speed}`} onClick={voice.onSpeed}>{voice.speed}</button>
    {music && <IconButton icon="music" label="曲目" on={music.on} aria-expanded={music.on} onClick={music.onPress} />}
  </div>
}

export function HostStage(p: HostStageProps) {
  const { voice, next, tools } = p
  return <Screen tone="dim" data-testid="v3-host">{narrow => <>
    {p.art && p.art.strength > 0 &&
      <Art key={p.art.src} {...p.art} />}
    <TopBar onWindow={p.onWindow} tools={<>
      {!narrow && <IconButton icon="log" label="本局记录" on={tools.log.on} aria-expanded={tools.log.on} onClick={tools.log.onPress} />}
      {!narrow && <IconButton icon="tablet" label="连接平板" on={tools.tablets.on} onClick={tools.tablets.onPress} />}
      <IconButton icon={tools.pause.on ? 'play' : 'pause'} label={tools.pause.on ? '继续本局' : '暂停本局'} disabled={tools.pause.disabled} onClick={tools.pause.onPress} />
      <IconButton icon="more" label="这一局" on={tools.more.on} aria-expanded={tools.more.on} onClick={tools.more.onPress} />
    </>}>
      <Track acts={p.acts} narrow={narrow} onOpen={p.onTrack} />
    </TopBar>
    {p.scene ? <main>{p.scene}</main> : <main>
      {p.reading && !p.proposal ? <Reading {...p.reading} notice={p.notice} /> : <>
      {p.proposal ?? <Speech {...p.speech} notice={p.notice} narrow={narrow} scale={p.speechScale} />}
      {!p.proposal && <Groups groups={p.groups} />}
      <ul className="seats" aria-label="在座的人">{p.seats.map(seat => {
        const body = <><Face src={seat.face} name={seat.name} /><span className="who">{seat.name}{seat.note && <small className="t2">{seat.note}</small>}</span></>
        const name = `${seat.active ? 'on' : ''}${seat.offline ? ' off' : ''}`
        return <li key={seat.id} className={name || undefined} title={seat.name}>
          {p.onSeat ? <button type="button" aria-label={`${seat.name}${seat.note ? `，${seat.note}` : ''}${seat.offline ? '，平板离线' : ''}`} onClick={() => p.onSeat?.(seat.id)}>{body}</button> : body}
        </li>
      })}</ul>
      </>}
      <div className="con">
        <VoiceBar voice={voice} music={p.music} />
        <Composer composer={p.composer} model={p.model} mic={p.mic} menu={p.menu} />
        {next && <Hold hint={next.blocked ? '还没到时候，按住硬进' : next.hint ?? '按住进入'} label={next.label} disabled={next.disabled}
          title={next.blocked?.reason} aria-describedby={next.blocked ? 'v3-gate' : undefined}
          onDone={next.blocked ? next.blocked.onForce : next.onDone} />}
      </div>
      {next?.blocked && <p className="pop gate" id="v3-gate">{next.blocked.reason}</p>}
    </main>}
    {p.children}
  </>}</Screen>
}
