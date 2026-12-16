import { useRef, useState, type CSSProperties } from 'react'
import { V2Icon } from './components/V2Icon'
import type { PcActionRequest, PcSetupState } from './pc-shell-contract'
import { readPack, type Experience } from './runtimePack'
import { usePendingActions } from './usePendingActions'

type Props = { onExpand?:(expanded:boolean)=>void; setup: PcSetupState; run:(request:PcActionRequest)=>Promise<boolean> }

export function ExperiencePanel({setup, run, onExpand}: Props) {
  const active = readPack(setup.experienceJson)
  const choices = (setup.presets ?? []).map(readPack).filter((p):p is Experience=>p!==null)
  const [notice,setNotice] = useState('')
  const [noticeIsError,setNoticeIsError] = useState(false)
  const [expanded,setExpanded] = useState(false)
  const [saving,setSaving] = useState(false)
  const [draft,setDraft] = useState<Experience|null>(null)
  const { isPending, fireLocked } = usePendingActions()
  const current = draft ?? active ?? choices[0]
  const fileRef=useRef<HTMLInputElement>(null)
  const openButton=useRef<HTMLButtonElement>(null)
  const closeButton=useRef<HTMLButtonElement>(null)
  function changeExpanded(next:boolean){
    setExpanded(next)
    onExpand?.(next)
    requestAnimationFrame(()=> (next ? closeButton : openButton).current?.focus())
  }
  if (!current) return null
  const p = current.personas, s = current.soundscapes, t = current.themes
  async function send(text:string) {
    setSaving(true)
    try {
      if (await run({command:'settings.experience',payload:{text}})) {
        setDraft(null)
        if (expanded) changeExpanded(false)
        setNoticeIsError(false)
        setNotice(text === 'default' ? '已恢复本机默认设置。' : '')
      } else {
        setNoticeIsError(true)
        setNotice('暂时无法切换，请稍后重试。')
      }
    } finally { setSaving(false) }
  }
  async function load(file:File) {
    if (file.size > 8192) {
      setNoticeIsError(true)
      setNotice('文件超过 8 KB 限制，未更改设置。')
      return
    }
    try {
      const json = await file.text()
      if (!readPack(json)) {
        setNoticeIsError(true)
        setNotice('主题包格式无效，未更改设置。')
        return
      }
      // The desktop parser still validates raw JSON, including duplicate fields.
      await send(json)
    } catch {
      setNoticeIsError(true)
      setNotice('文件读取失败，未更改设置。')
    }
  }
  function save() {
    // WebView2 deliberately denies web downloads. The desktop validates the
    // same strongly typed pack and chooses the destination outside the page.
    fireLocked('settings.export-experience', () => run({command:'settings.export-experience',payload:{text:JSON.stringify(current)}}))
  }
  function tabs<T extends string>(label:string, selected:T, options:[T,string][], change:(value:T)=>void) {
    return <div className="line"><b>{label}</b>
      <div role="group" className="tabs" aria-label={label}>{options.map(([id,text])=>(
        <button key={id} type="button" className={selected === id ? 'on' : ''} aria-pressed={selected === id} onClick={()=>change(id)}>{text}</button>
      ))}</div>
    </div>
  }
  function slider(label:string, value:number, min:number, max:number, step:number, change:(value:number)=>void) {
    return <div className="line"><b>{label}</b>
      <span className="rul" style={{'--p': (value-min)/(max-min)*100+'%'} as CSSProperties}>
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={event=>change(event.currentTarget.valueAsNumber)}/>
      </span><span className="val num">{value}%</span>
    </div>
  }
  function toggle(label:string, pressed:boolean, change:(value:boolean)=>void) {
    return <div className="line"><b>{label}</b>
      <button type="button" className="sw" role="switch" aria-label={label} aria-checked={pressed} onClick={()=>change(!pressed)}><i/></button>
    </div>
  }
  return <fieldset className="table-preset" aria-label="整桌预设" disabled={saving || setup.busy}
    onKeyDown={e=>{ if(expanded && e.key==='Escape'){ e.preventDefault(); changeExpanded(false) } }}>
    {!expanded ? <div className="line">
      <b>整桌预设</b>
      <div role="group" aria-label="切换预设" className="tabs">
        <button type="button" aria-pressed={!active} className={!active ? 'on' : ''} onClick={()=>send('default')}>默认</button>
        {choices.map(c=>{
          const selected=JSON.stringify(c)===JSON.stringify(active)
          return <button type="button" key={c.name} className={selected ? 'on' : ''}
            aria-pressed={selected} onClick={()=>send(JSON.stringify(c))}>{c.name}</button>
        })}
        {active && !choices.some(c=>JSON.stringify(c)===JSON.stringify(active)) && <span>已自定 · {active.name}</span>}
      </div>
      <button ref={openButton} className="ib" type="button" aria-label="高级设置" onClick={()=>changeExpanded(true)}><V2Icon name="more"/></button>
    </div> : <>
      <h1 className="h">整桌预设<span className="g" /><button ref={closeButton} type="button" className="ib" aria-label="收起高级设置" onClick={()=>changeExpanded(false)}><V2Icon name="x"/></button></h1>
      <p className="v2-line-note">{active || draft ? '正在编辑：' : '未应用，先以此为模板：'}{current.name}</p>
      <div className="adv0">
        {tabs<typeof t.font>('标题字体',t.font,[['song','宋体'],['sans','黑体']],font=>setDraft({...current,themes:{...t,font}}))}
        {tabs<typeof t.motion>('动效',t.motion,[['normal','常规'],['quiet','简洁']],motion=>setDraft({...current,themes:{...t,motion}}))}
        {tabs<typeof p.tone>('语气',p.tone,[['plain','平实'],['calm','沉稳'],['warm','亲切']],tone=>setDraft({...current,personas:{...p,tone}}))}
        {tabs<typeof p.detail>('详略',p.detail,[['brief','简短'],['standard','适中'],['detailed','详细']],detail=>setDraft({...current,personas:{...p,detail}}))}
        {slider('语速',Math.round(p.speed*100),80,150,5,value=>setDraft({...current,personas:{...p,speed:value/100}}))}
        {slider('背景音量',s.volume,0,100,1,volume=>setDraft({...current,soundscapes:{...s,volume}}))}
        {toggle('平板仅提及主持时回答',s.mentionOnly,mentionOnly=>setDraft({...current,soundscapes:{...s,mentionOnly}}))}
        {toggle('倾听提示音',s.feedback,feedback=>setDraft({...current,soundscapes:{...s,feedback}}))}
      </div>
      <div className="preset-actions">
        <input ref={fileRef} hidden type="file" accept=".json,application/json" aria-label="选择主题包" onChange={e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(file) void load(file)
        }}/>
        <button type="button" className="tx" onClick={()=>fileRef.current?.click()}>导入主题包</button>
        <button type="button" className="tx" disabled={isPending('settings.export-experience')} aria-busy={isPending('settings.export-experience') || undefined} onClick={save}>导出主题包</button>
        <button type="button" className="tx" onClick={()=>{setDraft(null);changeExpanded(false)}}>放弃微调</button>
        <button type="button" className="cta s" aria-label="应用预设" onClick={()=>send(JSON.stringify(current))}>应用</button>
      </div>
    </>}
    {(notice || setup.experienceStatus) && <span role={notice && noticeIsError ? 'alert' : 'status'} className="v2-line-note">{notice || setup.experienceStatus}</span>}
  </fieldset>
}
