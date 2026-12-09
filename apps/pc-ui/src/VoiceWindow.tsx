import { useEffect, useRef, useState } from 'react'
import { Mic, Square, MoreHorizontal } from 'lucide-react'
import { Button } from './components/ui'

type Props = {listening:boolean;processing:boolean;speaking:boolean;text:string;level:number;onToggle:()=>void;onCancel:()=>void;onStopReading:()=>void}
export function VoiceWindow({listening,processing,speaking,text,level,onToggle,onCancel,onStopReading}:Props){
  const [seconds,setSeconds]=useState(0)
  const [prevListening,setPrevListening]=useState(listening)
  const hasMenuActions=listening||processing||speaking
  const [prevHasActions,setPrevHasActions]=useState(hasMenuActions)
  const [menu,setMenu]=useState(false)
  const menuRef=useRef<HTMLDivElement|null>(null)
  const triggerWrapRef=useRef<HTMLSpanElement|null>(null)

  if(listening!==prevListening){
    setPrevListening(listening)
    if(listening)setSeconds(0)
  }
  if(hasMenuActions!==prevHasActions){
    setPrevHasActions(hasMenuActions)
    if(!hasMenuActions&&menu)setMenu(false)
  }

  useEffect(()=>{
    if(!listening)return
    setSeconds(0)
    const start=Date.now()
    const timer=window.setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),250)
    return()=>window.clearInterval(timer)
  },[listening])

  useEffect(()=>{
    if(!menu)return
    const onPointerDown=(event:PointerEvent)=>{
      const target=event.target as Node|null
      if(!target)return
      if(menuRef.current?.contains(target)||triggerWrapRef.current?.contains(target))return
      setMenu(false)
    }
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape')return
      event.preventDefault()
      setMenu(false)
      triggerWrapRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown',onPointerDown)
    window.addEventListener('keydown',onKeyDown)
    return()=>{
      document.removeEventListener('pointerdown',onPointerDown)
      window.removeEventListener('keydown',onKeyDown)
    }
  },[menu])

  const safeLevel=listening&&Number.isFinite(level)?Math.max(0,Math.min(1,level)):0
  const percent=Math.round(safeLevel*100)
  const time=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
  return <section className="voice-window" aria-label="语音交互窗口">
    <div className="voice-window-top"><p aria-live="polite" className="voice-window-caption">{text||(listening?'正在聆听…':processing?'正在识别…':speaking?'正在朗读…':'语音输入')}</p><span className="voice-window-state"><span className="status-dot" aria-hidden="true"/>{listening?time:processing?'处理中':speaking?'朗读中':'就绪'}</span></div>
    <div className="voice-window-bottom"><div className="voice-window-level" role="meter" aria-label="实时输入电平" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="voice-particles" aria-hidden="true">{Array.from({length:45},(_,i)=>{const row=Math.floor(i/15),col=i%15;const height=safeLevel*(0.45+0.55*Math.abs(Math.sin(col*0.9)));const lit=Math.abs(row-1)<height*2||row===1;return <span key={i} style={{opacity:lit?0.22+safeLevel*0.78:0.08}}/>})}</div>
      <div className="voice-static-level" aria-hidden="true"><span style={{width:percent+'%'}}/></div>
    </div><div className="voice-window-actions">
      <Button variant="secondary" size="icon" className="voice-round" aria-label={listening?'结束语音输入':'开始语音输入'} disabled={processing} onClick={onToggle}>{listening?<Square size={16} fill="currentColor"/>:<Mic size={18}/>}</Button>
      <span ref={triggerWrapRef}><Button variant="ghost" size="icon" className="voice-round" aria-label="更多语音操作" aria-haspopup="menu" aria-expanded={menu} onClick={()=>setMenu(v=>!v)}><MoreHorizontal size={18}/></Button></span>
    </div></div>
    {menu&&<div ref={menuRef} role="menu" aria-label="语音操作" className="voice-window-menu"><Button variant="ghost" size="sm" disabled={!listening&&!processing} onClick={()=>{setMenu(false);onCancel()}}>取消听写</Button><Button variant="ghost" size="sm" disabled={!speaking} onClick={()=>{setMenu(false);onStopReading()}}>停止朗读</Button></div>}
  </section>
}
