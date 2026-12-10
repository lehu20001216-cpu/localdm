import { defaultSelection, modelFor } from './model-capabilities'
import type { Effort, ModelSelection } from './model-capabilities'
import type { PcBgmTrack } from './pc-shell-contract'
export type Phase = '开局前' | '进行中' | '暂停' | '等待确认' | '结束'
export type TabletState = 'zero' | 'multi' | 'unknown' | 'offline' | 'reconnecting'
export type Channel = 'Claude CLI' | 'Codex CLI'
export type Settings = { channel: Channel; model: string; effort?: Effort; timeout: number; speech: boolean; scale: string; tablet: boolean; motion: boolean }
export type Project = { id: string; title: string; detail: string; status: '已准备' | '待检查'; date: string }
export type Message = { id: number; author: '主持人' | '主持助手'; content: string; request?: ModelSelection }
export type Dictation = {status:'idle'|'preparing'|'listening'|'recognizing'|'ready'|'error';text:string;level:number;problem?:string}
export type AudioState = {status:'idle'|'buffering'|'playing'|'completed'|'stopped';messageId:number|null;played:number;available:number}
export type BgmState = {currentBgmId:string|null;currentBgmName:string|null;bgmMuted:boolean;bgmPaused:boolean;bgmVolume:number;bgmTracks:PcBgmTrack[]}
const idleDictation=():Dictation=>({status:'idle',text:'',level:0})
const idleAudio=():AudioState=>({status:'idle',messageId:null,played:0,available:0})
const defaultBgm=():BgmState=>({
  currentBgmId:'bgm-opening',
  currentBgmName:'序幕风声',
  bgmMuted:false,
  bgmPaused:false,
  bgmVolume:80,
  bgmTracks:[
    {id:'bgm-opening',title:'序幕风声',phaseTitle:'开局前'},
    {id:'bgm-investigate',title:'雨夜搜证',phaseTitle:'进行中'},
  ],
})
const transcript='合成听写示例：请核对当前环节的准备情况。'
export type Snapshot = {
  phase: Phase; tablet: TabletState; blocked: boolean; busy: boolean;
  messages: Message[]; feedback: string; settings: Settings; projects: Project[];
  selected: string; recording: boolean; cliFailed: boolean;
  selection:ModelSelection; request:ModelSelection|null; dictation:Dictation; audio:AudioState; bgm:BgmState; speechRate:number; bargeEnabled:boolean
}
export const phases: Phase[] = ['开局前', '进行中', '暂停', '等待确认', '结束']
export const guidance: Record<Phase,string> = {
  开局前:'开局前 · 核对准备条件，确认后开始。',
  进行中:'进行中 · 根据当前环节检查项继续操作。',
  暂停:'暂停 · 等待主持人恢复会话。',
  等待确认:'等待确认 · 核对当前操作后再继续。',
  结束:'结束 · 当前会话已结束，可返回项目库。'
}
export const tabletLabels: Record<TabletState,string> = {
  zero:'暂无设备接入',multi:'2 台设备接入',unknown:'接入情况未知',offline:'服务失联',reconnecting:'正在重连'
}
export const initialSettings: Settings = {channel:'Claude CLI',model:'默认模型',effort:'low',timeout:120,speech:true,scale:'100%',tablet:true,motion:true}
const examples: Project[] = [
  {id:'sample-a',title:'合成项目 A',detail:'6 个参与位置 · 4 个流程环节',status:'已准备',date:'今天'},
  {id:'sample-b',title:'合成项目 B',detail:'4 个参与位置 · 3 个流程环节',status:'已准备',date:'昨天'},
  {id:'sample-c',title:'合成项目 C',detail:'等待完成导入检查',status:'待检查',date:'11 月 23 日'}
]
export interface PrototypeAdapter {
  getSnapshot(): Snapshot
  subscribe(listener:()=>void):()=>void
  reset():void
  setPhase(phase:Phase):void
  setTablet(tablet:TabletState):void
  setBlocked(blocked:boolean):void
  setCliFailed(failed:boolean):void
  start():boolean
  send(text:string):boolean
  stop():void
  toggleRecording():void
  chooseModel(id:string):boolean
  chooseEffort(effort:Effort):boolean
  cancelDictation():void
  failDictation():void
  takeDictation():string
  stopReading():void
  replay(messageId:number):void
  setSpeechRate(rate:number):boolean
  setBargeEnabled(enabled:boolean):void
  toggleBgmMute():void
  toggleBgmPlay():void
  selectBgmTrack(trackId:string):boolean
  setBgmVolume(volume:number):boolean
  bargeIn():boolean
  saveSettings(settings:Settings):void
  selectProject(id:string):void
  openProject():boolean
  importProject():void
  dispose():void
}
function initial(): Snapshot { return {
  phase:'开局前',tablet:'zero',blocked:false,busy:false,messages:[],feedback:'',
  settings:{...initialSettings},projects:examples.map(p=>({...p})),selected:'sample-a',recording:false,cliFailed:false,
  selection:defaultSelection(initialSettings.channel,initialSettings.model,initialSettings.effort),request:null,dictation:idleDictation(),audio:idleAudio(),bgm:defaultBgm(),speechRate:1.15,bargeEnabled:false
} }
const reply = '已收到本次合成输入。这里展示主持助手的流式回复效果；请在继续前核对当前环节及参与者状态。此内容不调用任何真实模型。'
export class MockAdapter implements PrototypeAdapter {
  private state=initial()
  private listeners=new Set<()=>void>()
  private timer: ReturnType<typeof setInterval> | undefined
  private sequence=0
  private audioTimer:ReturnType<typeof setInterval>|undefined
  private dictationTimer:ReturnType<typeof setInterval>|undefined
  private dictationEpoch=0
  private generationEpoch=0
  getSnapshot=()=>this.state
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener)}}
  private patch(patch:Partial<Snapshot>){this.state={...this.state,...patch};this.listeners.forEach(f=>f())}
  private clearTimer(){if(this.timer!==undefined){clearInterval(this.timer);this.timer=undefined}}
  private clearAudio(){if(this.audioTimer!==undefined){clearInterval(this.audioTimer);this.audioTimer=undefined}}
  private clearDictation(){this.dictationEpoch++;if(this.dictationTimer!==undefined){clearInterval(this.dictationTimer);this.dictationTimer=undefined}}
  private clearAll(){this.generationEpoch++;this.clearTimer();this.clearAudio();this.clearDictation()}
  reset(){this.clearAll();this.state=initial();this.listeners.forEach(f=>f())}
  setPhase(phase:Phase){
    if(phase!==this.state.phase){if(this.state.busy)this.stop();else if(this.state.audio.status==='playing'||this.state.audio.status==='buffering')this.stopReading();this.cancelDictation()}
    this.patch({phase,feedback:''})
  }
  setTablet(tablet:TabletState){this.patch({tablet})}
  setBlocked(blocked:boolean){this.patch({blocked})}
  setCliFailed(cliFailed:boolean){this.patch({cliFailed})}
  start(){if(this.state.phase!=='开局前'||this.state.blocked||this.state.cliFailed)return false;this.patch({phase:'进行中',feedback:''});return true}
  chooseModel(id:string){
    const model=modelFor(id)
    if(!model?.available)return false
    const effort=model.efforts.includes(this.state.selection.effort)?this.state.selection.effort:model.efforts[0]
    this.patch({selection:Object.freeze({modelId:model.id,provider:model.provider,effort})})
    return true
  }
  chooseEffort(effort:Effort){
    const model=modelFor(this.state.selection.modelId)
    if(!model?.available||!model.efforts.includes(effort))return false
    this.patch({selection:Object.freeze({...this.state.selection,effort})})
    return true
  }
  send(text:string){
    if(!text.trim()||this.state.busy||this.state.phase!=='进行中'||this.state.recording||this.state.dictation.status==='recognizing')return false
    if(this.state.cliFailed){this.patch({feedback:'所选 CLI 不可用；没有切换其他通道。'});return false}
    const model=modelFor(this.state.selection.modelId)
    if(!model?.available||model.provider!==this.state.selection.provider||!model.efforts.includes(this.state.selection.effort)){this.patch({feedback:'模拟模型或思考强度不可用。'});return false}
    this.clearTimer();this.clearAudio()
    const epoch=++this.generationEpoch
    const request=Object.freeze({...this.state.selection})
    const userId=++this.sequence,assistantId=++this.sequence
    this.patch({request,busy:true,feedback:'',messages:[...this.state.messages,{id:userId,author:'主持人',content:text},{id:assistantId,author:'主持助手',content:'',request}],audio:this.state.settings.speech?{status:'buffering',messageId:assistantId,played:0,available:0}:idleAudio()})
    if(this.state.settings.speech)this.startAudioClock()
    let cursor=0
    this.timer=setInterval(()=>{
      if(epoch!==this.generationEpoch)return
      cursor=Math.min(reply.length,cursor+5)
      const content=reply.slice(0,cursor)
      const messages=this.state.messages.map(m=>m.id===assistantId?{...m,content}:m)
      const finished=cursor===reply.length
      if(finished)this.clearTimer()
      const audio=this.state.audio
      const active=audio.messageId===assistantId&&(audio.status==='buffering'||audio.status==='playing')
      const boundary=finished?content.length:Math.max(content.lastIndexOf('。'),content.lastIndexOf('；'),content.lastIndexOf('！'),content.lastIndexOf('？'))+1
      this.patch({messages,busy:!finished,...(active?{audio:{...audio,available:boundary,status:boundary>audio.played?'playing':'buffering'}}:{})})
    },220)
    return true
  }
  private startAudioClock(){
    this.clearAudio()
    this.audioTimer=setInterval(()=>{
      const audio=this.state.audio
      if(audio.status!=='playing'&&audio.status!=='buffering'){this.clearAudio();return}
      const played=Math.min(audio.available,audio.played+0.8*this.state.speechRate)
      const pending=this.state.busy&&this.state.messages.at(-1)?.id===audio.messageId
      const done=!pending&&played>=audio.available
      this.patch({audio:{...audio,played,status:done?'completed':played>=audio.available?'buffering':'playing'}})
      if(done)this.clearAudio()
    },100)
  }
  stopReading(){
    this.clearAudio()
    if(this.state.audio.status==='playing'||this.state.audio.status==='buffering')this.patch({audio:{...this.state.audio,status:'stopped'}})
  }
  stop(){
    this.generationEpoch++;this.clearTimer();this.stopReading()
    this.patch({busy:false,feedback:'已停止生成'})
  }
  replay(messageId:number){
    if(this.state.busy||this.state.recording||this.state.dictation.status==='recognizing')return
    const message=this.state.messages.find(m=>m.id===messageId&&m.author==='主持助手')
    if(!message?.content)return
    this.clearAudio()
    this.patch({audio:{status:'playing',messageId,played:0,available:message.content.length}})
    this.startAudioClock()
  }
  setSpeechRate(rate:number){
    if(!Number.isFinite(rate)||rate<0.8||rate>1.5)return false
    this.patch({speechRate:rate});return true
  }
  setBargeEnabled(bargeEnabled:boolean){this.patch({bargeEnabled})}
  toggleBgmMute(){this.patch({bgm:{...this.state.bgm,bgmMuted:!this.state.bgm.bgmMuted}})}
  toggleBgmPlay(){this.patch({bgm:{...this.state.bgm,bgmPaused:!this.state.bgm.bgmPaused}})}
  selectBgmTrack(trackId:string){
    const track=this.state.bgm.bgmTracks.find(item=>item.id===trackId)
    if(!track)return false
    this.patch({bgm:{...this.state.bgm,currentBgmId:track.id,currentBgmName:track.title,bgmPaused:false}})
    return true
  }
  setBgmVolume(volume:number){
    if(!Number.isFinite(volume))return false
    const clamped=Math.max(0,Math.min(100,Math.round(volume)))
    this.patch({bgm:{...this.state.bgm,bgmVolume:clamped}})
    return true
  }
  bargeIn(){
    if(!this.state.bargeEnabled||this.state.phase!=='进行中'||(!this.state.busy&&this.state.audio.status!=='playing'&&this.state.audio.status!=='buffering'))return false
    this.stop();this.beginDictation();return true
  }
  private beginDictation(){
    if(this.state.phase!=='进行中')return
    this.clearDictation();this.stopReading()
    const epoch=this.dictationEpoch
    this.patch({recording:true,dictation:{status:'preparing',text:'',level:0},feedback:''})
    let ticks=0
    this.dictationTimer=setInterval(()=>{
      if(epoch!==this.dictationEpoch)return
      ticks++
      const text=transcript.slice(0,Math.min(transcript.length,(ticks-1)*3))
      this.patch({dictation:{status:'listening',text,level:0.2+0.7*Math.abs(Math.sin(ticks*1.23))}})
      if(ticks>=20)this.finishDictation()
    },180)
  }
  private finishDictation(){
    const finalText=this.state.dictation.text
    this.clearDictation()
    const epoch=this.dictationEpoch
    this.patch({recording:false,dictation:{status:'recognizing',text:finalText,level:0}})
    this.dictationTimer=setInterval(()=>{
      if(epoch!==this.dictationEpoch)return
      this.clearDictation()
      this.patch({dictation:finalText?{status:'ready',text:finalText,level:0}:{status:'error',text:'',level:0,problem:'未检测到模拟语音'}})
    },300)
  }
  toggleRecording(){
    if(this.state.dictation.status==='preparing'||this.state.dictation.status==='listening')this.finishDictation()
    else if(this.state.dictation.status!=='recognizing')this.beginDictation()
  }
  cancelDictation(){this.clearDictation();this.patch({recording:false,dictation:idleDictation()})}
  failDictation(){this.clearDictation();this.patch({recording:false,dictation:{status:'error',text:'',level:0,problem:'模拟麦克风不可用'}})}
  takeDictation(){
    if(this.state.dictation.status!=='ready')return ''
    const text=this.state.dictation.text;this.cancelDictation();return text
  }
  saveSettings(settings:Settings){
    const old=this.state.settings
    const changed=old.model!==settings.model||old.channel!==settings.channel||old.effort!==settings.effort
    if(!settings.speech)this.stopReading()
    this.patch({settings:{...settings},...(changed?{selection:defaultSelection(settings.channel,settings.model,settings.effort)}:{})})
  }
  selectProject(selected:string){if(this.state.projects.some(p=>p.id===selected))this.patch({selected})}
  openProject(){const p=this.state.projects.find(p=>p.id===this.state.selected);if(!p||p.status!=='已准备')return false;this.clearAll();this.patch({phase:'开局前',messages:[],busy:false,feedback:'',recording:false,dictation:idleDictation(),audio:idleAudio(),request:null});return true}
  importProject(){const id='import-'+(++this.sequence);this.patch({projects:[...this.state.projects,{id,title:'合成导入项目',detail:'已完成合成导入检查',status:'已准备',date:'刚刚'}],selected:id})}
  dispose(){this.clearAll();this.listeners.clear()}
}
