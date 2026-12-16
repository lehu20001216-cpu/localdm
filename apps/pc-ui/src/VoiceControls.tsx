import { AudioLines, Brain, ChevronDown, Mic, Square, Volume2, X } from 'lucide-react'
import { Button, Hint } from './components/ui'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from './components/primitives/select'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuCheckboxItem } from './components/primitives/dropdown-menu'
import { effortLabels, efforts, modelFor, models } from './model-capabilities'
import type { Effort } from './model-capabilities'
import type { PrototypeAdapter, Snapshot } from './mock-adapter'
const rateLabel=(rate:number)=>rate.toString()+'×'
const rates=[0.8,0.9,1,1.05,1.1,1.15,1.2,1.3,1.4,1.5]
export function ModelControls({state,adapter}:{state:Snapshot;adapter:PrototypeAdapter}){
  const selected=modelFor(state.selection.modelId)
  return <div className="composer-model-controls" data-testid="model-controls">
    <Select value={state.selection.modelId} onValueChange={v=>adapter.chooseModel(v)}>
      <SelectTrigger className="composer-model" aria-label="主持模型"><SelectValue/></SelectTrigger>
      <SelectContent position="popper" side="top" align="end" className="composer-model-menu">
        <div className="model-menu-note">合成能力示例 · 非真实订阅验证</div>
        {(['Claude CLI','Codex CLI'] as const).map(provider=><SelectGroup key={provider}><SelectLabel>{provider}</SelectLabel>{models.filter(m=>m.provider===provider).map(m=><SelectItem key={m.id} value={m.id} disabled={!m.available}>{m.name}{!m.available?' · 模拟不可用':''}</SelectItem>)}</SelectGroup>)}
      </SelectContent>
    </Select>
    <Select value={state.selection.effort} onValueChange={v=>adapter.chooseEffort(v as Effort)}>
      <SelectTrigger className="composer-effort" aria-label="思考强度"><Brain size={14} aria-hidden="true"/><SelectValue/></SelectTrigger>
      <SelectContent position="popper" side="top" align="end">
        <div className="model-menu-note">仅影响下一次发送</div>
        {efforts.map(e=><SelectItem key={e} value={e} disabled={!selected?.efforts.includes(e)}>{effortLabels[e]}{!selected?.efforts.includes(e)?' · 不支持':''}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>
}
export function VoiceButtons({state,adapter}:{state:Snapshot;adapter:PrototypeAdapter}){
  const recording=state.recording
  const active=state.audio.status==='playing'||state.audio.status==='buffering'
  return <div className="composer-voice-controls">
    <Hint label={recording?'停止模拟录音':'模拟语音输入'}><Button variant={recording?'secondary':'ghost'} size="icon" aria-label={recording?'停止模拟录音':'模拟语音输入'} aria-pressed={recording} disabled={state.phase!=='进行中'||state.dictation.status==='recognizing'} onClick={()=>adapter.toggleRecording()}>{recording?<Square size={15} fill="currentColor"/>:<Mic size={17}/>}</Button></Hint>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="voice-options-trigger" aria-label="语音选项"><Volume2 size={16}/><ChevronDown size={10}/></Button></DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="voice-options-menu">
        <DropdownMenuLabel>朗读速度 · 模拟</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(state.speechRate)} onValueChange={v=>adapter.setSpeechRate(Number(v))}>{rates.map(r=><DropdownMenuRadioItem key={r} value={String(r)}>{rateLabel(r)}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
        <DropdownMenuSeparator/>
        <DropdownMenuCheckboxItem checked={state.bargeEnabled} onCheckedChange={v=>adapter.setBargeEnabled(v===true)}>启用模拟插话</DropdownMenuCheckboxItem>
        <DropdownMenuItem disabled={!active} onSelect={()=>adapter.stopReading()}>停止朗读</DropdownMenuItem>
        <DropdownMenuItem disabled={state.phase!=='进行中'} onSelect={()=>adapter.failDictation()}>模拟听写错误</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
}
export function VoiceStatus({state,adapter,onTranscript}:{state:Snapshot;adapter:PrototypeAdapter;onTranscript:(text:string)=>void}){
  const d=state.dictation,a=state.audio
  const active=a.status==='playing'||a.status==='buffering'
  const audioLabel={idle:'',buffering:'模拟朗读缓冲',playing:'模拟朗读中',completed:'模拟朗读完成',stopped:'已停止朗读'}[a.status]
  const dictationLabel={idle:'',preparing:'准备听写',listening:'正在听写',recognizing:'正在识别',ready:'听写完成',error:d.problem??'模拟麦克风不可用'}[d.status]
  if(d.status==='idle'&&a.status==='idle'&&!state.feedback&&!state.cliFailed)return null
  return <div className="composer-status" data-testid="composer-status">
    {d.status!=='idle'&&<div className="dictation-status" data-testid="dictation-status">
      <span className={'voice-state-label '+(d.status==='error'?'error-text':'')} role="status">{dictationLabel}</span>
      {d.status==='listening'&&<svg data-testid="dictation-wave" aria-label="模拟音量波形" role="img" viewBox="0 0 56 18" width="56" height="18">{Array.from({length:12},(_,i)=>{const h=2+14*d.level*(0.3+0.7*Math.abs(Math.sin(i*1.7+d.text.length)));return <rect key={i} x={i*4.7} y={(18-h)/2} width="2.5" height={h} rx="1.25" fill="currentColor"/>})}</svg>}
      {d.text&&<span className="dictation-transcript" data-testid="dictation-transcript" title={d.text} aria-live="polite">{d.text}</span>}
      {d.status==='ready'&&<Button variant="secondary" size="sm" onClick={()=>{const text=adapter.takeDictation();if(text)onTranscript(text)}}>填入输入框</Button>}
      <Button variant="ghost" size="icon" aria-label="取消听写" onClick={()=>adapter.cancelDictation()}><X size={14}/></Button>
    </div>}
    {a.status!=='idle'&&<div className="audio-status" data-testid="audio-status" role="status" aria-label={audioLabel}>
      <AudioLines size={15} aria-hidden="true"/><span>{audioLabel}</span><span className="speech-rate">{rateLabel(state.speechRate)}</span>
      {active&&<><span className="audio-progress" role="progressbar" aria-label="模拟朗读进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={a.available?Math.round(a.played/a.available*100):0}><span style={{width:(a.available?100*a.played/a.available:0)+'%'}}/></span><Button variant="ghost" size="sm" onClick={()=>adapter.stopReading()}>停止朗读</Button></>}
    </div>}
    {state.bargeEnabled&&(state.busy||active)&&<Button variant="outline" size="sm" onClick={()=>adapter.bargeIn()}>模拟插话</Button>}
    {state.feedback&&<span className={state.cliFailed?'feedback error-text':'feedback'} role="status">{state.feedback}</span>}
    {state.cliFailed&&!state.feedback&&<span className="feedback error-text" role="status">所选 CLI 模拟不可用</span>}
  </div>
}
