import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { BookOpen, MessageSquare, Settings, ArrowUp, Square, Mic, Volume2, PanelRight, PanelLeft, ListChecks, Tablet, ChevronRight, Search, Maximize2, X } from 'lucide-react'
import { Button, Choice, Status, SettingRow, Toggle, Sheet } from './components/ui'
import { Input } from './components/primitives/input'
import { Textarea } from './components/primitives/textarea'
import { ScrollArea } from './components/primitives/scroll-area'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/primitives/tabs'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogClose } from './components/primitives/dialog'
import { TooltipProvider } from './components/primitives/tooltip'
import logoUrl from './assets/paletale.ico?url'
import { VoiceWindow } from './VoiceWindow'
import { isEmptyCommand } from './pc-shell-contract'
import type { PcAction, PcActionRequest, PcShellSnapshot, PcSettingsInput, PcWizardEdit } from './pc-shell-contract'
import type { PcLibraryRow, PcLibraryPreview, WebView2Adapter } from './webview2-adapter'
type Run=(request:PcActionRequest)=>Promise<boolean>
const small=()=>typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 1050px)').matches
function subscribeSize(listener:()=>void){if(typeof window.matchMedia!=='function')return()=>{};const m=window.matchMedia('(max-width: 1050px)');m.addEventListener('change',listener);return()=>m.removeEventListener('change',listener)}
function ActionButtons({actions,run}:{actions:PcAction[];run:Run}){
  return <>{actions.filter(a=>isEmptyCommand(a.command)).map(a=><Button key={a.command} disabled={!a.enabled} variant={a.command==='session.start'||a.command==='session.advance'?'default':'outline'} onClick={()=>{if(isEmptyCommand(a.command))void run({command:a.command,payload:{}})}}>{a.label}</Button>)}</>
}
function TabletGrants({state,run}:{state:PcShellSnapshot;run:Run}){
  const t=state.tablet
  if(!t?.running)return null
  const edit=(operation:'address'|'release-role'|'admin'|'grant',row:number,column=0,desired=true)=>void run({command:'tablet.edit',payload:{operation,row,column,desired}})
  return <div className="tablet-grants">{(t.roles??[]).map((role,i)=><section key={i}><p>{role.label}</p><div className="production-action-strip"><Toggle label="管理员" checked={role.admin} onChange={v=>edit('admin',i,0,v)}/><Button size="sm" variant="outline" onClick={()=>edit('release-role',i)}>释放角色</Button></div>{role.cards.map((c,j)=><Toggle key={j} label={c.label+' 授权'} checked={c.granted} onChange={v=>edit('grant',i,j,v)}/>)}</section>)}<p role="status">{t.grantStatus}</p></div>
}
function Monitor({state,run}:{state:PcShellSnapshot;run:Run}){
  const t=state.tablet
  return <ScrollArea className="monitor-scroll"><div className="monitor-content">
    <section className="monitor-section" data-testid="guidance"><h3>当前指引</h3><p>{state.session.guidance||'暂无当前指引'}</p></section>
    <section className="monitor-section" data-testid="tablet-status"><h3><Tablet size={16}/>平板状态</h3><Status tone={t?.running?'success':t?.error?'error':'neutral'}>{t?.running?'连接服务运行中':t?'连接服务关闭':'状态未知'}</Status><p>{t?.summary||'暂无已报告接入状态'}</p>{t?.error&&<p role="alert">{t.error}</p>}{t?.joinedRoles.map((r,i)=><p className="device" key={i}>{r}</p>)}{t?.running&&<p className="break-all">{t.localUrl}</p>}<TabletGrants state={state} run={run}/>
    </section><section className="monitor-section"><h3>公开材料</h3><p>待发放 {state.session.pendingMaterials.length} · 已公开 {state.session.releasedMaterials.length}</p>{state.session.releasedMaterials.map((m,i)=><p key={i}>{m}</p>)}</section>
    <section className="monitor-section"><h3>运行状态</h3><p>{state.host.contextUsage}</p><p>{state.host.status}</p>{state.host.pendingCorrection&&<><p>{state.host.pendingCorrection}</p><ActionButtons actions={state.host.actions.filter(a=>a.command.includes('correction'))} run={run}/></>}</section></div></ScrollArea>
}
function Flow({state}:{state:PcShellSnapshot}){return <ScrollArea><div className="flow-content"><p className="eyebrow">工作区</p><div className="flow-title"><BookOpen size={17}/>{state.session.title||'未打开剧本'}</div><p className="eyebrow">会话流程</p>{state.session.phases.map(p=><div key={p.number} className={'flow-step '+(p.isCurrent?'active':'')} aria-current={p.isCurrent?'step':undefined}><span className="step-number">{String(p.number).padStart(2,'0')}</span><span>{p.title}</span>{p.isCurrent&&<ChevronRight size={14}/>}</div>)}</div></ScrollArea>}
function ProductionHost({state,run}:{state:PcShellSnapshot;run:Run}){
  const narrow=useSyncExternalStore(subscribeSize,small,()=>false)
  const [drawer,setDrawer]=useState<'flow'|'monitor'|null>(null)
  const trigger=useRef<HTMLElement|null>(null)
  const [draft,setDraft]=useState('')
  const [vote,setVote]=useState('')
  const [modelOverride,setModelOverride]=useState('')
  const [effort,setEffort]=useState<'default'|'low'|'medium'|'high'|'xhigh'>('default')
  const [submitting,setSubmitting]=useState(false)
  const [dictationUsed,setDictationUsed]=useState('')
  const composing=useRef(false)
  const scroll=useRef<HTMLDivElement>(null)
  const session=state.session,host=state.host
  const model=modelOverride||state.setup.modelId
  const candidates=state.setup.models.filter(m=>m.availability!=='Unavailable')
  const supported=candidates.find(m=>m.id===model)?.supportedReasoningEfforts??[]
  const selectedEffort=effort==='default'||supported.includes(effort)?effort:'default'
  const canSend=host.canSend&&!!draft.trim()&&!!model&&model!=='none'&&!submitting
  useEffect(()=>{if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight},[host.messages])
  async function send(){
    if(!canSend)return
    const sent=draft;setSubmitting(true)
    try{if(await run({command:'host.send',payload:{text:sent,modelId:model,effort:selectedEffort}}))setDraft(old=>old===sent?'':old)}
    finally{setSubmitting(false)}
  }
  function key(e:KeyboardEvent<HTMLTextAreaElement>){if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!composing.current&&e.keyCode!==229){e.preventDefault();void send()}}
  const voteAction=session.actions.find(a=>a.command==='session.vote')
  const prepared=session.state==='Prepared'
  const mainActions=session.actions.filter(a=>a.command!=='session.vote'&&a.command!=='session.pause-resume'&&a.command!=='session.start')
  return <div className="host-layout" data-chat-width={state.setup.chatWidth??'Standard'}>
    {!narrow&&<aside className="flow-sidebar"><Flow state={state}/></aside>}
    <section className="host-center"><header className="workspace-header"><div className="workspace-title">{narrow&&<Button variant="ghost" size="icon" aria-label="会话流程" onClick={e=>{trigger.current=e.currentTarget;setDrawer('flow')}}><PanelLeft size={17}/></Button>}<span className="workspace-heading">主持工作台</span><span className="workspace-phase">{session.label}</span></div><div className="workspace-actions"><ActionButtons actions={session.actions.filter(a=>a.command==='session.pause-resume')} run={run}/>{narrow&&<Button size="sm" variant="ghost" onClick={e=>{trigger.current=e.currentTarget;setDrawer('monitor')}}><PanelRight size={16}/>实时监看</Button>}</div></header>
    {!session.hasSession||prepared?<div className="ready-scroll"><div className="ready-stage"><div className="stage-symbol"><ListChecks size={30}/></div><h1>{session.hasSession?'准备开始这一局':'尚未打开剧本'}</h1><p>{session.title||'请先从剧本库选择已准备的剧本。'}</p><div className="readiness"><p>{session.status}</p>{session.conditions.map((c,i)=><p key={i}>{c}</p>)}</div>{session.hasSession?<ActionButtons actions={session.actions.filter(a=>a.command==='session.start')} run={run}/>:<Button onClick={()=>void run({command:'nav.library',payload:{}})}>前往剧本库</Button>}</div></div>:<>
      <ScrollArea className="chat-scroll" viewportRef={scroll} viewportTestId="chat-scroll"><div className="conversation">{host.messages.map(m=><article key={m.id} className={'message '+(m.author==='主持人'?'user-message':'assistant-message')}><div className="message-author">{m.author}</div><p>{m.text}</p>{m.speechNote&&<p className="muted">{m.speechNote}</p>}{m.canReplay&&<Button variant="ghost" size="sm" onClick={()=>void run({command:'host.replay',payload:{text:m.id}})}><Volume2 size={14}/>朗读</Button>}</article>)}{session.revealedText&&<article className="message"><h3>已公开复盘</h3><p>{session.revealedText}</p></article>}</div></ScrollArea>
      <div className="composer-wrap">
        <div className="production-composer-extras">
        {session.restartWarning&&<p role="alert">{session.restartWarning}</p>}
        {mainActions.length>0&&<div className="production-action-strip"><ActionButtons actions={mainActions} run={run}/></div>}
        {voteAction&&<div className="production-action-strip"><Input aria-label="投票汇总" value={vote} onChange={e=>setVote(e.target.value)}/><Button disabled={!voteAction.enabled||!vote.trim()} onClick={()=>void run({command:'session.vote',payload:{text:vote}})}>{voteAction.label}</Button></div>}
        {(host.isListening||host.dictationProcessing||host.isSpeaking)&&<VoiceWindow listening={host.isListening} processing={host.dictationProcessing??false} speaking={host.isSpeaking} text={host.dictationPartial??''} level={host.dictationLevel??0} onToggle={()=>void run({command:'voice.toggle',payload:{}})} onCancel={()=>void run({command:'voice.cancel',payload:{}})} onStopReading={()=>void run({command:'voice.stop-reading',payload:{}})}/>}{host.dictationHint&&!host.isListening&&!host.dictationProcessing&&<p role="status" className="muted">{host.dictationHint}</p>}
        {host.inputText&&host.inputText!==dictationUsed&&<Button variant="secondary" size="sm" onClick={()=>{setDraft(old=>old?old.trimEnd()+' '+host.inputText:host.inputText);setDictationUsed(host.inputText)}}>填入听写结果</Button>}
        </div>
        <div data-testid="composer" className="composer"><Textarea className="composer-input" aria-label="主持输入" value={draft} rows={2} onChange={e=>setDraft(e.target.value)} onKeyDown={key} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}/>
        <div data-testid="composer-toolbar" className="composer-toolbar"><Button variant="ghost" size="icon" aria-label={host.isListening?'停止录音':'语音输入'} disabled={!host.dictationAvailable} onClick={()=>void run({command:'voice.toggle',payload:{}})}>{host.isListening?<Square size={16}/>:<Mic size={16}/>}</Button>{host.isListening&&<Button variant="ghost" size="sm" onClick={()=>void run({command:'voice.cancel',payload:{}})}>取消</Button>}<span className="composer-spacer"/><div className="composer-model-controls"><Choice label="主持模型" value={model||'none'} onChange={v=>{setModelOverride(v);setEffort('default')}} options={[{value:'none',label:'未选择模型'},...candidates.map(m=>({value:m.id,label:m.label}))]}/><Choice label="思考强度" value={selectedEffort} onChange={v=>setEffort(v as typeof effort)} options={[{value:'default',label:'CLI 默认'},{value:'low',label:'快速',disabled:!supported.includes('low')},{value:'medium',label:'均衡',disabled:!supported.includes('medium')},{value:'high',label:'深度',disabled:!supported.includes('high')},{value:'xhigh',label:'极深',disabled:!supported.includes('xhigh')}]}/></div>{host.isBusy?<Button size="icon" aria-label="停止" onClick={()=>void run({command:'host.stop',payload:{}})}><Square size={16}/></Button>:<Button size="icon" aria-label="发送" disabled={!canSend||model==='none'} onClick={()=>void send()}><ArrowUp size={18}/></Button>}</div></div><p className="composer-hint">Enter 发送 · Shift + Enter 换行 · 模型档位需由实际 CLI 验证</p>
      </div></>}
    </section>{!narrow&&<aside className="monitor-sidebar"><header className="monitor-header">实时监看</header><Monitor state={state} run={run}/></aside>}
    {narrow&&drawer&&<Sheet title={drawer==='flow'?'会话流程':'实时监看'} onClose={()=>setDrawer(null)} returnFocus={trigger}>{drawer==='flow'?<Flow state={state}/>:<Monitor state={state} run={run}/>}</Sheet>}
  </div>
}
function Preview({preview,run}:{preview:PcLibraryPreview;run:Run}){
  return <div className="preview-panel"><h2>{preview.title}</h2><Tabs defaultValue="overview"><TabsList><TabsTrigger value="overview">概览</TabsTrigger><TabsTrigger value="roles">角色</TabsTrigger><TabsTrigger value="flow">流程</TabsTrigger></TabsList><TabsContent value="overview"><p>{preview.synopsis??'暂无已授权简介'}</p><p>{preview.playerCount} 人 · {preview.materialCount} 项材料</p><Status tone={preview.canStart?'success':'warning'}>{preview.canStart?'可以开局':'待复核'}</Status></TabsContent><TabsContent value="roles">{preview.roles.map((r,i)=><section key={i}><h3>{r.name}</h3><p>{r.description??'暂无已授权介绍'}</p></section>)}</TabsContent><TabsContent value="flow">{preview.phases.map((p,i)=><p key={i}>{p.title}</p>)}</TabsContent></Tabs><Button disabled={!preview.canStart} onClick={()=>void run({command:'library.open',payload:preview.key})}>打开剧本</Button></div>
}
function ProductionLibrary({adapter,run}:{adapter:WebView2Adapter;run:Run}){
  const [rows,setRows]=useState<readonly PcLibraryRow[]>([])
  const [search,setSearch]=useState('')
  const [selected,setSelected]=useState<PcLibraryRow|null>(null)
  const [preview,setPreview]=useState<PcLibraryPreview|null>(null)
  const [error,setError]=useState('')
  const [modal,setModal]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const narrow=useSyncExternalStore(subscribeSize,small,()=>false)
  const trigger=useRef<HTMLElement|null>(null)
  useEffect(()=>{let live=true;void adapter.listLibrary().then(r=>{if(live)setRows(r)}).catch(()=>{if(live)setError('目录读取失败，请刷新。')});return()=>{live=false}},[adapter,refresh])
  useEffect(()=>{if(!selected)return;let live=true;void adapter.previewLibrary(selected.key).then(p=>{if(live)setPreview(p)}).catch(()=>{if(live)setError('预览读取失败，请重新选择。')});return()=>{live=false}},[adapter,selected,refresh])
  return <div className="library-page"><header className="library-heading"><div className="page-heading"><h1>剧本库</h1><p>选择已导入的剧本，先查看获准公开的信息。</p></div><Button onClick={()=>void run({command:'wizard.open',payload:{}})}>导入</Button></header><div className="library-tools"><div className="search-field"><Search size={16}/><Input aria-label="搜索剧本" value={search} onChange={e=>setSearch(e.target.value)}/></div><Button variant="outline" onClick={()=>{setError('');setPreview(null);setSelected(null);setRefresh(n=>n+1)}}>刷新</Button>{error&&<span role="alert">{error}</span>}</div><div className="library-grid"><section className="project-list">{rows.filter(r=>r.title.includes(search)).map(r=><button key={JSON.stringify(r.key)} className={'project-row '+(JSON.stringify(selected?.key)===JSON.stringify(r.key)?'selected':'')} aria-pressed={JSON.stringify(selected?.key)===JSON.stringify(r.key)} onClick={e=>{setError('');setPreview(null);setSelected({...r});if(narrow){trigger.current=e.currentTarget;setModal(true)}}}><BookOpen size={20}/><span>{r.title}</span><Status tone={r.canStart?'success':'warning'}>{r.canStart?'已准备':'待复核'}</Status></button>)}{rows.length===0&&<p>暂无已注册剧本。</p>}</section>{!narrow&&selected&&<aside className="project-detail preview-panel"><div className="preview-panel-header"><span>剧本预览</span><Button variant="ghost" onClick={e=>{trigger.current=e.currentTarget;setModal(true)}}><Maximize2 size={15}/>完整预览</Button></div>{!modal&&(preview?<Preview preview={preview} run={run}/>:<p>正在读取预览…</p>)}</aside>}</div>{modal&&<Dialog open onOpenChange={setModal}><DialogContent className="library-preview-dialog" showCloseButton={false} onCloseAutoFocus={e=>{e.preventDefault();trigger.current?.focus()}}><header className="sheet-header"><DialogTitle>完整预览</DialogTitle><DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18}/></Button></DialogClose></header><DialogDescription className="sr-only">只读剧本预览</DialogDescription>{preview?<Preview preview={preview} run={run}/>:<p>正在读取预览…</p>}</DialogContent></Dialog>}</div>
}
function ProductionSettings({state,run}:{state:PcShellSnapshot;run:Run}){
  const s=state.setup
  const [value,setValue]=useState<PcSettingsInput>({modelId:s.modelId,voiceId:s.voiceId,autoRead:s.autoRead,lightTheme:s.lightTheme,zoom:s.zoom,contextTokens:s.contextTokens,chatWidth:s.chatWidth??'Standard'})
  const update=<K extends keyof PcSettingsInput,>(k:K,v:PcSettingsInput[K])=>setValue(old=>({...old,[k]:v}))
  function save(e:FormEvent){e.preventDefault();void run({command:'settings.save',payload:value})}
  return <form className="settings-body production-settings" onSubmit={save}><header className="page-heading"><h1>设置</h1><p>实际本机配置 · 仅宿主保存后生效</p></header><SettingRow id="actual-model" title="模型选择" description="候选列表不等于订阅权限。"><Choice id="actual-model" label="模型选择" value={value.modelId||'none'} onChange={v=>update('modelId',v)} options={[{value:'none',label:'未选择'},...s.models.filter(m=>m.availability!=='Unavailable').map(m=>({value:m.id,label:m.label}))]}/></SettingRow><SettingRow id="actual-connection" title="CLI 检测" description=""><Button type="button" variant="outline" disabled={s.busy||s.discovering} onClick={()=>void run({command:'settings.refresh-models',payload:{}})}>刷新模型</Button></SettingRow><SettingRow id="actual-context" title="上下文长度" description=""><Input id="actual-context" type="number" min={8192} max={2000000} value={value.contextTokens} onChange={e=>update('contextTokens',Number(e.target.value))}/></SettingRow><SettingRow id="actual-voice" title="朗读音色" description=""><Choice id="actual-voice" label="朗读音色" value={value.voiceId||'none'} onChange={v=>update('voiceId',v)} options={[{value:'none',label:'未选择'},...s.voices.map(v=>({value:v.id,label:v.label}))]}/></SettingRow><SettingRow id="actual-voice-tools" title="音色检测与试听" description=""><div className="production-action-strip"><Button variant="outline" disabled={s.busy} onClick={()=>void run({command:'settings.check-voices',payload:{}})}>重新检测</Button><Button variant="outline" disabled={s.busy||!value.voiceId||value.voiceId==='none'} onClick={()=>void run({command:'settings.preview-selected-voice',payload:{text:value.voiceId}})}>试听</Button></div></SettingRow><SettingRow id="actual-chat-width" title="对话宽度" description=""><Choice label="对话宽度" value={value.chatWidth??'Standard'} onChange={v=>update('chatWidth',v as PcSettingsInput['chatWidth'])} options={[{value:'Standard',label:'标准'},{value:'Wide',label:'宽'},{value:'Full',label:'满宽'}]}/></SettingRow><SettingRow id="actual-autoread" title="自动朗读" description=""><Toggle label="自动朗读" checked={value.autoRead} onChange={v=>update('autoRead',v)}/></SettingRow><SettingRow id="actual-theme" title="浅色主题" description=""><Toggle label="浅色主题" checked={value.lightTheme} onChange={v=>update('lightTheme',v)}/></SettingRow><SettingRow id="actual-zoom" title="界面缩放" description=""><Choice label="界面缩放" value={String(value.zoom)} onChange={v=>update('zoom',Number(v))} options={[0.8,1,1.25,1.5,2].map(v=>({value:String(v),label:Math.round(v*100)+'%'}))}/></SettingRow><SettingRow id="actual-tablet" title="平板连接" description=""><Button type="button" variant="outline" disabled={!state.tablet} onClick={()=>void run({command:'tablet.toggle',payload:{}})}>{state.tablet?.running?'关闭服务':'开启服务'}</Button></SettingRow>{state.tablet?.running&&<><SettingRow id="actual-address" title="局域网地址" description=""><Choice label="局域网地址" value={state.tablet.selectedAddress??state.tablet.localUrl} options={state.tablet.addresses??[state.tablet.localUrl]} onChange={v=>{const row=state.tablet?.addresses?.indexOf(v)??-1;if(row>=0)void run({command:'tablet.edit',payload:{operation:'address',row,column:0,desired:true}})}}/></SettingRow><TabletGrants state={state} run={run}/><div className="production-action-strip"><Button type="button" variant="outline" onClick={()=>void run({command:'tablet.copy',payload:{}})}>复制连接</Button><Button type="button" variant="outline" onClick={()=>void run({command:'tablet.open',payload:{}})}>打开连接</Button></div></>}<SettingRow id="actual-mineru" title="文档工具路径" description={s.mineruExecutable||'未指定'}><div className="production-action-strip"><Button variant="outline" disabled={s.busy} onClick={()=>void run({command:'settings.pick-mineru',payload:{}})}>选择文件</Button><Button variant="ghost" disabled={s.busy} onClick={()=>void run({command:'settings.clear-mineru',payload:{}})}>清空</Button></div></SettingRow>
<SettingRow id="actual-ocr" title="备用 OCR 解释器" description={s.ocrPythonPath||'使用系统默认'}><div className="production-action-strip"><Button variant="outline" disabled={s.busy} onClick={()=>void run({command:'settings.pick-ocr',payload:{}})}>选择文件</Button><Button variant="ghost" disabled={s.busy} onClick={()=>void run({command:'settings.clear-ocr',payload:{}})}>清空</Button></div></SettingRow>
<details><summary>固定提示词（只读）</summary><Textarea aria-label="主持固定提示词" readOnly value={s.hostPrompt??''}/><Textarea aria-label="流程起草提示词" readOnly value={s.flowPrompt??''}/></details>
<SettingRow id="actual-export" title="诊断日志" description="仅导出到本机，需原生确认。"><Button variant="outline" disabled={!s.canExportLogs||s.busy} onClick={()=>void run({command:'settings.export-logs',payload:{}})}>导出日志</Button></SettingRow><footer className="settings-footer"><span role="status">{s.status}</span><Button type="submit" disabled={s.busy||!value.modelId||value.modelId==='none'||!value.voiceId||value.voiceId==='none'}>保存设置</Button></footer></form>
}
function ProductionWizard({state,run}:{state:PcShellSnapshot;run:Run}){
  const w=state.wizard
  if(!w)return <p role="alert">导入服务未连接。</p>
  function edit(operation:PcWizardEdit['operation'],value:string,row=0,column=0,cell=0){void run({command:'wizard.edit',payload:{operation,value,row,column,cell}})}
  const disabled=w.busy
  return <div className="wizard-page"><header className="wizard-header"><div className="page-heading"><h1>导入向导</h1><p>{w.label}</p></div></header>
    <section className="wizard-main"><div className="wizard-area production-wizard-edit">
      <p role="status">{w.status}</p><p>{w.progress}</p><p>{w.readiness}</p>
      {w.step==='Folder'&&<fieldset disabled={disabled}><label>名称<Input key={w.title} defaultValue={w.title} maxLength={256} onBlur={e=>{if(e.target.value!==w.title)edit('title',e.target.value)}}/></label><label>人数<select aria-label="人数" value={String(w.playerCount)} onChange={e=>edit('players',e.target.value)}>{[4,5,6].map(n=><option key={n}>{n}</option>)}</select></label></fieldset>}
      {w.step==='Groups'&&<fieldset disabled={disabled}>{w.groups.map((g,i)=><label key={i}>{g.name} · {g.pageCount} 页<select aria-label={'分类 '+(i+1)} value={g.kind} onChange={e=>edit('group-kind',e.target.value,i)}>{(g.options??[]).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>)}</fieldset>}
      {w.step==='Flow'&&<fieldset disabled={disabled}>
        {w.hasBlankFiles&&<label><input type="checkbox" checked={w.blankFilesConfirmed??false} onChange={e=>edit('blank-confirm',String(e.target.checked))}/>确认未识别文件为空白或插图</label>}
        {(w.layers??[]).map((p,i)=><label key={i}>{p.label}<select aria-label={'分层 '+(i+1)} value={p.value} onChange={e=>edit('layer',e.target.value,i)}>{p.options.map(o=><option key={o}>{o}</option>)}</select></label>)}
        <details><summary>起草依据页</summary>{(w.draftPages??[]).map((p,i)=><label key={i}><input type="checkbox" checked={p.checked} onChange={e=>edit('draft-page',String(e.target.checked),i)}/>{p.label}</label>)}</details>
        {w.flow.map((step,i)=><section className="production-wizard-row" key={i}>
          <label>环节 {i+1} 标题<Input key={step.title} defaultValue={step.editable?step.title:''} maxLength={256} onBlur={e=>{if(e.target.value!==(step.editable?step.title:''))edit('flow-title',e.target.value,i)}}/></label>
          <label>类别<select value={step.kind} onChange={e=>edit('flow-kind',e.target.value,i)}>{(step.options??[]).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
          {!step.editable&&<p role="alert">{step.hint}</p>}
          <label>提示<Textarea key={step.hint} defaultValue={step.editable?step.hint:''} maxLength={4096} onBlur={e=>{if(e.target.value!==(step.editable?step.hint:''))edit('flow-hint',e.target.value,i)}}/></label>
          {step.conditionsRemoved&&<p role="alert">条件需要重新确认</p>}
          <label>条件（每行一条）<Textarea key={step.conditions} defaultValue={step.conditions??''} maxLength={4096} onBlur={e=>{if(e.target.value!==(step.conditions??''))edit('flow-conditions',e.target.value,i)}}/></label>
          {(step.materials??[]).map((m,j)=><label key={j}><input type="checkbox" checked={m.checked} onChange={e=>edit('flow-material',String(e.target.checked),i,j)}/>{m.label}</label>)}
          <div className="production-action-strip"><Button variant="outline" disabled={i===0} onClick={()=>edit('flow-move','up',i)}>上移</Button><Button variant="outline" disabled={i===w.flow.length-1} onClick={()=>edit('flow-move','down',i)}>下移</Button><Button variant="outline" disabled={!step.canDelete} onClick={()=>edit('flow-delete','',i)}>删除环节</Button></div>
        </section>)}
      </fieldset>}
      {w.step==='Done'&&<fieldset disabled={disabled}>{(w.cards??[]).map((g,i)=><section className="production-wizard-row" key={i}><h3>{g.name}</h3>
        <label><input type="checkbox" checked={g.requiresGrant} onChange={e=>edit('card-grant',String(e.target.checked),i)}/>按角色领取</label>
        <label><input type="checkbox" checked={g.flipped} onChange={e=>edit('card-flip',String(e.target.checked),i)}/>翻转版面</label>
        {g.sheets.map((s,j)=><section className="production-wizard-row" key={j}><h4>{s.name}</h4>
          <label>行数<select value={s.rows} onChange={e=>edit('card-rows',e.target.value,i,j)}>{Array.from({length:8},(_,n)=><option key={n}>{n+1}</option>)}</select></label>
          <label>列数<select value={s.columns} onChange={e=>edit('card-columns',e.target.value,i,j)}>{Array.from({length:8},(_,n)=><option key={n}>{n+1}</option>)}</select></label>
          {s.hasFace&&<label><input type="checkbox" checked={s.mirrored} onChange={e=>edit('card-mirror',String(e.target.checked),i,j)}/>左右镜像</label>}
          {s.cells.map((c,k)=><div key={k} className="production-action-strip"><label><input type="checkbox" checked={c.present} onChange={e=>edit('card-present',String(e.target.checked),i,j,k)}/>{c.label}</label>{g.requiresGrant&&c.present&&<select aria-label={'领取者 '+c.label} value={c.recipient} onChange={e=>edit('card-recipient',e.target.value,i,j,k)}>{g.roles.map(role=><option key={role}>{role}</option>)}</select>}</div>)}
        </section>)}
      </section>)}</fieldset>}
    </div></section><footer className="wizard-footer production-wizard-footer"><ActionButtons actions={w.actions} run={run}/></footer></div>
}
export function ProductionShell({adapter}:{adapter:WebView2Adapter}){
  const state=useSyncExternalStore(adapter.subscribeShell,adapter.getShellState,adapter.getShellState)
  const [error,setError]=useState('')
  useEffect(()=>{void adapter.readShellState().catch(()=>{});return()=>adapter.dispose()},[adapter])
  useEffect(()=>{if(state)document.documentElement.dataset.theme=state.setup.lightTheme?'light':'dark'},[state])
  const run:Run=async request=>{setError('');try{await adapter.command(request);return true}catch{setError('命令未确认，请核对当前宿主状态后重试。');return false}}
  if(!state)return <div className="app-shell"><p role="status">正在连接真实 Windows 宿主…</p></div>
  return <TooltipProvider><div className="app-shell" data-testid="production-app" data-theme={state.setup.lightTheme?'light':'dark'}><header className="app-bar"><div className="brand"><img className="brand-mark" src={logoUrl} alt="绘合 Paletale"/><span className="brand-text">绘合 <span>Paletale</span></span></div><nav className="app-nav" aria-label="主导航">{([{id:'library',label:'剧本库',Icon:BookOpen},{id:'host',label:'主持台',Icon:MessageSquare},{id:'settings',label:'设置',Icon:Settings}] as const).map(({id,label,Icon})=><Button key={id} variant={state.page===id?'secondary':'ghost'} disabled={id==='host'&&!state.session.hasSession} onClick={()=>void run({command:'nav.'+id as 'nav.library'|'nav.host'|'nav.settings',payload:{}})}><Icon size={16}/>{label}</Button>)}</nav><span className="prototype-tag">本机工作区</span></header>{error&&<p className="production-error" role="alert">{error}</p>}<main className="app-main">{state.page==='host'?<ProductionHost key={state.session.sessionId??'empty'} state={state} run={run}/>:state.page==='settings'?<ProductionSettings state={state} run={run}/>:state.page==='wizard'?<ProductionWizard state={state} run={run}/>:<ProductionLibrary adapter={adapter} run={run}/>}</main></div></TooltipProvider>
}
