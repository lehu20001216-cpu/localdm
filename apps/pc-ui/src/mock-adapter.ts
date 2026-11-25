export type Phase = '开局前' | '进行中' | '暂停' | '等待确认' | '结束'
export type TabletState = 'zero' | 'multi' | 'unknown' | 'offline' | 'reconnecting'
export type Channel = 'Claude CLI' | 'Codex CLI'
export type Settings = { channel: Channel; model: string; timeout: number; speech: boolean; scale: string; tablet: boolean; motion: boolean }
export type Project = { id: string; title: string; detail: string; status: '已准备' | '待检查'; date: string }
export type Message = { id: number; author: '主持人' | '主持助手'; content: string }
export type Snapshot = {
  phase: Phase; tablet: TabletState; blocked: boolean; busy: boolean;
  messages: Message[]; feedback: string; settings: Settings; projects: Project[];
  selected: string; recording: boolean; cliFailed: boolean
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
export const initialSettings: Settings = {channel:'Claude CLI',model:'默认模型',timeout:120,speech:true,scale:'100%',tablet:true,motion:true}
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
  saveSettings(settings:Settings):void
  selectProject(id:string):void
  openProject():boolean
  importProject():void
  dispose():void
}
function initial(): Snapshot { return {
  phase:'开局前',tablet:'zero',blocked:false,busy:false,messages:[],feedback:'',
  settings:{...initialSettings},projects:examples.map(p=>({...p})),selected:'sample-a',recording:false,cliFailed:false
} }
const reply = '已收到本次合成输入。这里展示主持助手的流式回复效果；请在继续前核对当前环节及参与者状态。此内容不调用任何真实模型。'
export class MockAdapter implements PrototypeAdapter {
  private state=initial()
  private listeners=new Set<()=>void>()
  private timer: ReturnType<typeof setInterval> | undefined
  private sequence=0
  getSnapshot=()=>this.state
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener)}}
  private patch(patch:Partial<Snapshot>){this.state={...this.state,...patch};this.listeners.forEach(f=>f())}
  private clearTimer(){if(this.timer!==undefined){clearInterval(this.timer);this.timer=undefined}}
  reset(){this.clearTimer();this.state=initial();this.listeners.forEach(f=>f())}
  setPhase(phase:Phase){if(this.state.busy)this.stop();this.patch({phase,feedback:''})}
  setTablet(tablet:TabletState){this.patch({tablet})}
  setBlocked(blocked:boolean){this.patch({blocked})}
  setCliFailed(cliFailed:boolean){this.patch({cliFailed})}
  start(){if(this.state.phase!=='开局前'||this.state.blocked||this.state.cliFailed)return false;this.patch({phase:'进行中',feedback:''});return true}
  send(text:string){
    if(!text.trim()||this.state.busy||this.state.phase!=='进行中')return false
    if(this.state.cliFailed){this.patch({feedback:'所选 CLI 不可用；没有切换其他通道。'});return false}
    const id=++this.sequence
    this.patch({busy:true,feedback:'',messages:[...this.state.messages,{id,author:'主持人',content:text},{id:++this.sequence,author:'主持助手',content:''}]})
    let cursor=0
    this.timer=setInterval(()=>{
      cursor=Math.min(reply.length,cursor+5)
      const messages=this.state.messages.map(m=>m.id===id+1?{...m,content:reply.slice(0,cursor)}:m)
      if(cursor===reply.length){this.clearTimer();this.patch({messages,busy:false})}else this.patch({messages})
    },220)
    return true
  }
  stop(){this.clearTimer();this.patch({busy:false,feedback:'已停止生成'})}
  toggleRecording(){this.patch({recording:!this.state.recording})}
  saveSettings(settings:Settings){this.patch({settings:{...settings}})}
  selectProject(selected:string){if(this.state.projects.some(p=>p.id===selected))this.patch({selected})}
  openProject(){const p=this.state.projects.find(p=>p.id===this.state.selected);if(!p||p.status!=='已准备')return false;this.clearTimer();this.patch({phase:'开局前',messages:[],busy:false,feedback:''});return true}
  importProject(){const id='import-'+(++this.sequence);this.patch({projects:[...this.state.projects,{id,title:'合成导入项目',detail:'已完成合成导入检查',status:'已准备',date:'刚刚'}],selected:id})}
  dispose(){this.clearTimer();this.listeners.clear()}
}
