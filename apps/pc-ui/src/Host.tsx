import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowUp, BookOpen, Check, ChevronRight, CircleAlert, CircleCheck, CircleHelp, ClipboardList, Copy, Compass, Activity, Tablet, Info, ListChecks, MessageSquare, PanelLeft, PanelRight, Plus, Square, Volume2 } from 'lucide-react'
import { Button, Sheet, Status } from './components/ui'
import { ModelControls, VoiceButtons, VoiceStatus } from './VoiceControls'
import { selectionLabel } from './model-capabilities'
import { Textarea } from './components/primitives/textarea'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './components/primitives/dropdown-menu'
import { ScrollArea } from './components/primitives/scroll-area'
import logoUrl from './assets/paletale.ico?url'
import { guidance, phases, tabletLabels } from './mock-adapter'
import type { PrototypeAdapter, Snapshot } from './mock-adapter'
function subscribeMedia(listener:()=>void){const media=window.matchMedia('(max-width: 1050px)');media.addEventListener('change',listener);return()=>media.removeEventListener('change',listener)}
function narrowSnapshot(){return typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 1050px)').matches}
function safeSubscribe(listener:()=>void){return typeof window.matchMedia==='function'?subscribeMedia(listener):()=>{}}

function Monitor({state}:{state:Snapshot}){
  const service=state.tablet==='offline'?'服务失联':state.tablet==='reconnecting'?'正在重连':state.tablet==='unknown'?'服务状态未知':'连接服务运行中'
  return <ScrollArea className="monitor-scroll"><div className="monitor-content">
    <section data-testid="guidance" className="monitor-section"><h3><Compass size={16}/>当前指引</h3><p>{guidance[state.phase]}</p></section>
    <section className="monitor-section" data-testid="tablet-status"><h3><Tablet size={16}/>平板状态</h3>
      <Status tone={state.tablet==='offline'?'error':state.tablet==='unknown'||state.tablet==='reconnecting'?'warning':'success'}>{service}</Status>
      <p className="monitor-label">接入情况</p><p className="monitor-value">{tabletLabels[state.tablet]}</p>
      {state.tablet==='multi'&&<div className="devices">{['合成设备 01 · 主持测试设备','合成设备 02 · 长名称接入终端用于验证自然换行'].map((name,i)=><div key={name} className="device"><span className="device-icon"><BookOpen size={15}/></span><div><strong>{name}</strong><p>192.0.2.{i+1} · 已连接</p></div></div>)}</div>}
      <p className="monitor-caption">原型状态 · 不连接实际设备</p>
    </section>
    <section className="monitor-section"><h3><Activity size={16}/>流程监看</h3><div className="monitor-pair"><span>会话</span><span>{state.phase}</span></div><div className="monitor-pair"><span>模型通道</span><span>{(state.busy?state.request:state.selection)?.provider??state.selection.provider}</span></div><div className="monitor-pair"><span>运行状态</span><Status tone={state.cliFailed?'error':state.busy?'warning':'neutral'}>{state.cliFailed?'不可用':state.busy?'生成中':'待命'}</Status></div></section>
    <section className="monitor-section"><h3><Info size={16}/>操作提示</h3><p>此面板仅展示状态。所有会话操作均在中央工作区完成。</p></section>
  </div></ScrollArea>
}
function Flow({state}:{state:Snapshot}){return <div className="flow-content"><p className="eyebrow">工作区</p><div className="flow-title"><BookOpen size={17}/><span>{state.projects.find(p=>p.id===state.selected)?.title??'未选择项目'}</span></div><p className="eyebrow flow-label">会话流程</p>{phases.map((p,i)=><div key={p} className={'flow-step '+(state.phase===p?'active':'')} aria-current={state.phase===p?'step':undefined}><span className="step-number">{String(i+1).padStart(2,'0')}</span><span>{p}</span>{state.phase===p&&<ChevronRight size={14}/>}</div>)}<div className="flow-bottom"><Status tone={state.cliFailed?'error':'success'}>{state.cliFailed?'模拟通道失败':'模拟通道就绪'}</Status><p>本机模型 · {state.selection.provider}</p></div></div>}
function Ready({state,adapter}:{state:Snapshot;adapter:PrototypeAdapter}){
  const blocked=state.blocked||state.cliFailed
  return <div className="ready-scroll"><div className="ready-stage">
    <div className="stage-symbol"><ListChecks size={30} strokeWidth={1.7}/></div><p className="eyebrow">会话准备</p>
    <h1>准备开始这一局</h1><p className="stage-description">核对必要条件，确认后进入主持工作台。所有准备状态来自当前原型快照。</p>
    <div className="readiness">
      {[
        ['项目已加载','已选中的合成项目',true],
        ['模型通道',blocked?'模型通道尚未就绪':state.selection.provider+' · 模拟就绪',!blocked],
        ['会话与平板','平板接入可在实时监看中查看',true]
      ].map(([title,detail,ok])=><div className="readiness-row" key={String(title)}>{ok?<CircleCheck className="success-text" size={20}/>:<CircleAlert className="error-text" size={20}/>}<div><strong>{title}</strong><p>{detail}</p></div><span className={'readiness-tag '+(ok?'ready':'blocked')}>{ok?'就绪':'阻塞'}</span></div>)}
    </div>
    <Button size="lg" disabled={blocked} onClick={()=>adapter.start()}>开始这一局 <ChevronRight size={17}/></Button>
    <p className="monitor-caption">{blocked?'解决阻塞项后才能开始':'开始后进入实时对话与流程操作'}</p>
  </div></div>
}
function Composer({state,adapter,draft,setDraft}:{state:Snapshot;adapter:PrototypeAdapter;draft:string;setDraft:(s:string)=>void}){
  const composing=useRef(false)
  const canSend=state.phase==='进行中'&&!state.busy&&!state.recording&&state.dictation.status!=='recognizing'&&!!draft.trim()
  const submit=()=>{if(canSend&&adapter.send(draft))setDraft('')}
  function handleKey(e:KeyboardEvent<HTMLTextAreaElement>){if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!composing.current&&e.keyCode!==229){e.preventDefault();submit()}}
  return <div className="composer-wrap">
    <VoiceStatus state={state} adapter={adapter} onTranscript={text=>setDraft(draft?draft.trimEnd()+' '+text:text)}/>
    <div data-testid="composer" className="composer">
      <Textarea className="composer-input" aria-label="主持输入" value={draft} placeholder="输入主持内容，或向助手提问…" rows={2} onChange={e=>setDraft(e.target.value)} onKeyDown={handleKey} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}/>
      <div data-testid="composer-toolbar" className="composer-toolbar">
        <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="更多输入工具"><Plus size={18}/></Button></DropdownMenuTrigger><DropdownMenuContent side="top" align="start"><DropdownMenuItem onSelect={()=>setDraft("请概括当前会话状态。")}><CircleHelp size={15}/>询问状态</DropdownMenuItem><DropdownMenuItem onSelect={()=>setDraft("请列出下一步操作检查项。")}><ClipboardList size={15}/>操作检查</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        <div className="composer-tools"><Button variant="ghost" size="sm" onClick={()=>setDraft('请概括当前会话状态。')}><CircleHelp size={15}/>询问状态</Button><Button variant="ghost" size="sm" onClick={()=>setDraft('请列出下一步操作检查项。')}><ClipboardList size={15}/>操作检查</Button></div>
        <VoiceButtons state={state} adapter={adapter}/>
        <span className="composer-spacer"/>
        <ModelControls state={state} adapter={adapter}/>
        {state.busy?<Button size="icon" aria-label="停止" onClick={()=>adapter.stop()}><Square size={16} fill="currentColor"/></Button>:<Button size="icon" aria-label="发送" disabled={!canSend} onClick={submit}><ArrowUp size={20}/></Button>}
      </div>
    </div>
    <p className="composer-hint">{state.recording?'模拟录音中 · 不使用麦克风':'Enter 发送 · Shift + Enter 换行'}</p>
  </div>
}
function Chat({state,adapter,draft,setDraft}:{state:Snapshot;adapter:PrototypeAdapter;draft:string;setDraft:(s:string)=>void}){
  const scroll=useRef<HTMLDivElement>(null)
  const [copied,setCopied]=useState<number|null>(null)
  const activeAudio=state.audio.status==='playing'||state.audio.status==='buffering'
  useEffect(()=>{const el=scroll.current;if(el)el.scrollTop=el.scrollHeight},[state.messages])
  return <>
    <ScrollArea className="chat-scroll" viewportRef={scroll} viewportTestId="chat-scroll"><div className="conversation">
      <div className="conversation-intro"><span className="small-symbol"><MessageSquare size={20}/></span><div><strong>主持会话</strong><p>当前为合成预览，所有输入及回复均在本地内存模拟。</p></div></div>
      {state.messages.length===0&&<div className="chat-empty"><p>会话已就绪</p><span>可以在下方输入内容，体验消息、停止与滚动交互。</span></div>}
      {state.messages.map(m=><article key={m.id} className={'message '+(m.author==='主持人'?'user-message':'assistant-message')}><div className="message-author">{m.author==='主持助手'&&<img className="avatar" src={logoUrl} alt=""/>}{m.author}{m.request&&<span className="request-selection" data-testid="request-selection">{selectionLabel(m.request)}</span>}</div><p>{m.content||'正在生成…'}</p>{m.author==='主持助手'&&m.content&&<div className="message-actions"><Button variant="ghost" size="sm" onClick={()=>{void navigator.clipboard?.writeText(m.content).then(()=>setCopied(m.id)).catch(()=>setCopied(null))}}>{copied===m.id?<Check size={14}/>:<Copy size={14}/>} {copied===m.id?'已复制':'复制'}</Button><Button variant="ghost" size="sm" disabled={(state.busy||state.recording||state.dictation.status==='recognizing')&&!(activeAudio&&state.audio.messageId===m.id)} onClick={()=>activeAudio&&state.audio.messageId===m.id?adapter.stopReading():adapter.replay(m.id)}><Volume2 size={14}/>{activeAudio&&state.audio.messageId===m.id?'停止模拟朗读':'模拟朗读'}</Button></div>}</article>)}
    </div></ScrollArea>
    <Composer state={state} adapter={adapter} draft={draft} setDraft={setDraft}/>
  </>
}
export function Host({state,adapter,draft,setDraft}:{state:Snapshot;adapter:PrototypeAdapter;draft:string;setDraft:(s:string)=>void}){
  const narrow=useSyncExternalStore(safeSubscribe,narrowSnapshot,()=>false)
  const [drawer,setDrawer]=useState<'monitor'|'flow'|null>(null)
  const drawerTrigger=useRef<HTMLElement|null>(null)
  return <div className="host-layout">
    {!narrow&&<aside className="flow-sidebar"><Flow state={state}/></aside>}
    <section className="host-center">
      <header className="workspace-header"><div className="workspace-title">{narrow&&<Button variant="ghost" size="icon" aria-label="会话流程" onClick={e=>{drawerTrigger.current=e.currentTarget;setDrawer('flow')}}><PanelLeft size={17}/></Button>}<span className="workspace-heading">主持工作台</span><span className="workspace-phase"><span className="phase-dot"/>{state.phase}</span></div><div className="workspace-actions">
        {state.phase==='进行中'&&<Button variant="ghost" size="sm" onClick={()=>adapter.setPhase('暂停')}>暂停</Button>}
        {state.phase==='暂停'&&<Button variant="outline" size="sm" onClick={()=>adapter.setPhase('进行中')}>恢复</Button>}
        {state.phase==='等待确认'&&<Button variant="outline" size="sm" onClick={()=>adapter.setPhase('进行中')}>确认</Button>}
        {state.phase==='结束'&&<Button variant="outline" size="sm" onClick={()=>adapter.setPhase('开局前')}>返回准备</Button>}
        {narrow&&<Button variant="ghost" size="sm" onClick={e=>{drawerTrigger.current=e.currentTarget;setDrawer('monitor')}}><PanelRight size={17}/>实时监看</Button>}
      </div></header>
      {state.phase==='开局前'?<Ready state={state} adapter={adapter}/>:<Chat state={state} adapter={adapter} draft={draft} setDraft={setDraft}/>}
    </section>
    {!narrow&&<aside className="monitor-sidebar"><header className="monitor-header"><PanelRight size={16}/>实时监看<span className="monitor-live">只读</span></header><Monitor state={state}/></aside>}
    {narrow&&drawer&&<Sheet title={drawer==='monitor'?'实时监看':'会话流程'} onClose={()=>setDrawer(null)} returnFocus={drawerTrigger}>{drawer==='monitor'?<Monitor state={state}/>:<Flow state={state}/>}</Sheet>}
  </div>
}
