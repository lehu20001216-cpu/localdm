import { useState } from 'react'
import type { PcActionRequest, PcSetupState } from './pc-shell-contract'
import { readPack, type Experience } from './runtimePack'

type Props = { setup: PcSetupState; run:(request:PcActionRequest)=>Promise<boolean> }

export function ExperiencePanel({setup, run}: Props) {
  const active = readPack(setup.experienceJson)
  const choices = (setup.presets ?? []).map(readPack).filter((p):p is Experience=>p!==null)
  const [notice,setNotice] = useState('')
  const [expanded,setExpanded] = useState(false)
  const [saving,setSaving] = useState(false)
  const [draft,setDraft] = useState<Experience|null>(null)
  const current = draft ?? active ?? choices[0]
  if (!current) return null
  const p = current.personas, s = current.soundscapes, t = current.themes
  async function send(text:string) {
    setSaving(true)
    try {
      if (await run({command:'settings.experience',payload:{text}})) {
        setDraft(null)
        setNotice(text === 'default' ? '已恢复本机默认设置。' : '')
      } else setNotice('暂时无法切换，请稍后重试。')
    } finally { setSaving(false) }
  }
  async function load(file:File) {
    if (file.size > 8192) {
      await send('default')
      setNotice('文件超过限制，已请求恢复默认。')
      return
    }
    try {
      const json = await file.text()
      // The desktop parser must check raw JSON, including duplicate fields.
      await send(readPack(json) ? json : '{}')
    } catch { setNotice('文件读取失败，未更改设置。') }
  }
  function save() {
    // WebView2 deliberately denies web downloads. The desktop validates the
    // same strongly typed pack and chooses the destination outside the page.
    void run({command:'settings.export-experience',payload:{text:JSON.stringify(current)}})
  }
  return <fieldset className="experience-editor" disabled={saving || setup.busy}>
    <legend>整桌预设</legend>
    <div role="group" aria-label="切换预设">
      <button type="button" aria-pressed={!active} onClick={()=>send('default')}>默认</button>
      {choices.map(c=><button type="button" key={c.name}
        aria-pressed={JSON.stringify(c)===JSON.stringify(active)} onClick={()=>send(JSON.stringify(c))}>{c.name}</button>)}
      {active && !choices.some(c=>JSON.stringify(c)===JSON.stringify(active)) && <span>已自定 · {active.name}</span>}
    </div>
    <button type="button" aria-expanded={expanded} aria-controls="experience-tuning"
      onClick={()=>setExpanded(open=>!open)}>高级设置</button>
    <div id="experience-tuning" hidden={!expanded}>
      {expanded && <>
      <label>导入主题包<input type="file" accept=".json,application/json" onChange={e=>{
        const file=e.currentTarget.files?.[0]
        e.currentTarget.value=''
        if(file) void load(file)
      }}/></label>
      <p>{active || draft ? '正在编辑：' : '未应用，先以此为模板：'}{current.name}</p>
      <label>标题字体<select value={t.font} onChange={e=>setDraft({...current,themes:{...t,font:e.target.value==='song'?'song':'sans'}})}>
        <option value="song">展示字体</option><option value="sans">黑体</option></select></label>
      <label>动效<select value={t.motion} onChange={e=>setDraft({...current,themes:{...t,motion:e.target.value==='quiet'?'quiet':'normal'}})}>
        <option value="normal">常规</option><option value="quiet">简洁</option></select></label>
      <label>语气<select value={p.tone} onChange={e=>setDraft({...current,personas:{...p,tone:e.target.value as typeof p.tone}})}>
        <option value="plain">平实</option><option value="calm">沉稳</option><option value="warm">亲切</option></select></label>
      <label>详略<select value={p.detail} onChange={e=>setDraft({...current,personas:{...p,detail:e.target.value as typeof p.detail}})}>
        <option value="brief">简短</option><option value="standard">适中</option><option value="detailed">详细</option></select></label>
      <label>语速 {p.speed}<input type="range" min={0.8} max={1.5} step={0.05} value={p.speed}
        onChange={e=>setDraft({...current,personas:{...p,speed:Number(e.target.value)}})}/></label>
      <label>背景音量 {s.volume}<input type="range" min={0} max={100} value={s.volume}
        onChange={e=>setDraft({...current,soundscapes:{...s,volume:Number(e.target.value)}})}/></label>
      <label><input type="checkbox" checked={s.mentionOnly}
        onChange={e=>setDraft({...current,soundscapes:{...s,mentionOnly:e.target.checked}})}/>平板仅提及主持时回答</label>
      <label><input type="checkbox" checked={s.feedback}
        onChange={e=>setDraft({...current,soundscapes:{...s,feedback:e.target.checked}})}/>倾听提示音</label>
      <button type="button" onClick={()=>send(JSON.stringify(current))}>应用预设</button>
      <button type="button" onClick={save}>导出主题包</button>
      {draft && <button type="button" onClick={()=>setDraft(null)}>放弃微调</button>}
      </>}
    </div>
    <span role="status">{notice || setup.experienceStatus}</span>
  </fieldset>
}
