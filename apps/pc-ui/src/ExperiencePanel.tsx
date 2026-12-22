import { useRef, useState } from 'react'
import type { PcActionRequest, PcSetupState } from './pc-shell-contract'
import { readPack, type Experience } from './runtimePack'
import { usePendingActions } from './usePendingActions'
import { Seg, Slider, Toggle } from './v3/kit'
import { Line, PresetCards } from './v3/Settings'

const TONES = [{ id: 'calm', label: '沉稳' }, { id: 'plain', label: '平实' }, { id: 'warm', label: '亲切' }]
const DETAILS = [{ id: 'brief', label: '简短' }, { id: 'standard', label: '适中' }, { id: 'detailed', label: '详细' }]
const labelOf = (options: typeof TONES, id: string) => options.find(option => option.id === id)?.label ?? ''
/** 卡片上那句话从这套预设的真实数值来，导入别人的预设也对得上。 */
const about = ({ personas: p, soundscapes: s }: Experience) => [
  p.speed < 1 ? '慢一点' : p.speed > 1.08 ? '快一点' : '不紧不慢', labelOf(TONES, p.tone),
  { brief: '少说话', standard: '说清楚就停', detailed: '讲得细' }[p.detail], s.volume >= 45 ? '音乐响一点' : '音乐放轻',
].join('，')

/** 预设页（p44）：点一张卡整套换上，下面几行改了立刻生效。 */
export function ExperiencePanel({ setup, run }: { setup: PcSetupState; run: (request: PcActionRequest) => Promise<boolean> }) {
  const active = readPack(setup.experienceJson)
  const stock = (setup.presets ?? []).map(readPack).filter((pack): pack is Experience => pack !== null)
  const own = active && stock.find(pack => pack.name === active.name)
  const packs = active && !own ? [active, ...stock] : stock
  const tuned = Boolean(own && JSON.stringify(own) !== JSON.stringify(active))
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [volume, setVolume] = useState<number | null>(null)
  const { isPending, fireLocked } = usePendingActions()
  const file = useRef<HTMLInputElement>(null)
  const busy = saving || setup.busy
  const fail = (text: string) => setNotice({ text, bad: true })

  async function send(text: string) {
    setSaving(true)
    setNotice(null)
    try {
      if (!await run({ command: 'settings.experience', payload: { text } })) fail('没换成，再点一次。')
      else if (text === 'default') setNotice({ text: '不用预设了，按你自己的设置来。', bad: false })
    } catch { fail('没换成，再点一次。') } finally { setSaving(false); setVolume(null) }
  }
  const tune = (personas: Partial<Experience['personas']>, soundscapes: Partial<Experience['soundscapes']> = {}) => {
    if (active) void send(JSON.stringify({ ...active, personas: { ...active.personas, ...personas }, soundscapes: { ...active.soundscapes, ...soundscapes } }))
  }
  async function load(picked: File) {
    if (picked.size > 8192) return fail('这个文件超过 8 KB，不是预设，什么都没改。')
    try {
      const json = await picked.text()
      if (!readPack(json)) return fail('这个文件不是预设，什么都没改。')
      // 桌面端还会按原文再查一遍，包括重复字段
      await send(json)
    } catch { fail('文件读不出来，什么都没改。') }
  }

  return <>
    <PresetCards presets={packs.map(pack => ({ id: pack.name, name: pack.name, about: about(pack === own ? active! : pack), tuned: tuned && pack === own }))}
      value={active?.name ?? null} disabled={busy} onPick={name => {
        const pack = packs.find(item => item.name === name)
        if (pack && name !== active?.name) void send(JSON.stringify(pack))
      }} />
    <div className="acts0">
      {tuned && own && <button type="button" className="tx" disabled={busy} onClick={() => void send(JSON.stringify(own))}>恢复这套原样</button>}
      {active && <button type="button" className="tx" disabled={busy} onClick={() => void send('default')}>不用预设</button>}
      {active && <button type="button" className="tx" disabled={busy || isPending('settings.export-experience')} aria-busy={isPending('settings.export-experience') || undefined}
        // WebView2 不许网页下载，由桌面端选位置并保存
        onClick={() => fireLocked('settings.export-experience', () => run({ command: 'settings.export-experience', payload: { text: JSON.stringify(active) } }))}>导出</button>}
      <button type="button" className="tx" disabled={busy} onClick={() => file.current?.click()}>导入</button>
      <input ref={file} hidden type="file" accept=".json,application/json" aria-label="选择预设文件" onChange={event => {
        const picked = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (picked) void load(picked)
      }} />
      {(notice || setup.experienceStatus) && <span role={notice?.bad ? 'alert' : 'status'} className={notice?.bad ? 'err' : 't2'}>{notice?.text ?? setup.experienceStatus}</span>}
    </div>
    {active && <fieldset disabled={busy}>
      <Line name="语气"><Seg label="语气" options={TONES} value={active.personas.tone} onPick={tone => tune({ tone: tone as Experience['personas']['tone'] })} /></Line>
      <Line name="话多话少"><Seg label="话多话少" options={DETAILS} value={active.personas.detail} onPick={detail => tune({ detail: detail as Experience['personas']['detail'] })} /></Line>
      <Toggle label="平板上点名才回答" on={active.soundscapes.mentionOnly} onToggle={mentionOnly => tune({}, { mentionOnly })} />
      <Line name="背景音量"><span className="sld"><Slider label="背景音量" value={volume ?? active.soundscapes.volume} onChange={setVolume}
        onCommit={() => { if (volume !== null && volume !== active.soundscapes.volume) tune({}, { volume }) }} /></span><span className="val num">{volume ?? active.soundscapes.volume}</span></Line>
    </fieldset>}
  </>
}
