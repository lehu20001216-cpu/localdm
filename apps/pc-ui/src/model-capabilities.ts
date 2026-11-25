import type { Channel } from './mock-adapter'
export type Effort='low'|'medium'|'high'|'xhigh'
export type ModelSelection=Readonly<{modelId:string;provider:Channel;effort:Effort}>
type Model={id:string;name:string;provider:Channel;efforts:readonly Effort[];available:boolean}
export const effortLabels:Record<Effort,string>={low:'快速',medium:'均衡',high:'深度',xhigh:'极深'}
export const efforts:readonly Effort[]=['low','medium','high','xhigh']
// Synthetic capabilities for the browser prototype. These are not verified CLI entitlements.
export const models:readonly Model[]=[
  {id:'claude/sonnet-5.5',name:'Sonnet 5.5',provider:'Claude CLI',efforts:['low','medium','high'],available:true},
  {id:'claude/opus-5.5',name:'Opus 5.5',provider:'Claude CLI',efforts,available:true},
  {id:'codex/gpt-6.2-sol',name:'GPT-6.2 Sol',provider:'Codex CLI',efforts,available:true},
  {id:'codex/gpt-6.1-sol',name:'GPT-6.1 Sol',provider:'Codex CLI',efforts:['low','medium','high'],available:true},
  {id:'codex/gpt-6-luna',name:'GPT-6 Luna',provider:'Codex CLI',efforts:['low','medium'],available:false}
]
export function modelFor(id:string){return models.find(m=>m.id===id)}
export function defaultSelection(channel:Channel,model:string,effort:Effort='low'):ModelSelection{
  const candidates=models.filter(m=>m.provider===channel&&m.available)
  const selected=candidates.find(m=>m.id===model)??(model==='合成高质量模型'?candidates[1]:candidates[0])??candidates[0]
  return Object.freeze({modelId:selected.id,provider:channel,effort:selected.efforts.includes(effort)?effort:selected.efforts[0]})
}
export function selectionLabel(selection:ModelSelection){return (modelFor(selection.modelId)?.name??selection.modelId)+' · '+effortLabels[selection.effort]}
