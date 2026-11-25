import { useEffect,useState } from 'react'
import { BookOpen } from 'lucide-react'
import { Button } from './components/ui'
import { TooltipProvider } from './components/primitives/tooltip'
import { Tabs,TabsList,TabsTrigger,TabsContent } from './components/primitives/tabs'
import logoUrl from './assets/paletale.ico?url'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter,requireWebView2Transport } from './webview2-adapter'
import type { PcContext,PcLibraryRow,PcLibraryPreview } from './webview2-adapter'

function requireContext():PcContext{
  const context=(window as unknown as {__paletaleContext?:PcContext}).__paletaleContext
  if(!context)throw new Error('host-context-unavailable')
  return context
}
function ReadOnlyLibrary(){
  const [connection]=useState(()=>{try{return new WebView2Adapter(requireWebView2Transport(),requireContext())}catch{return null}})
  const [rows,setRows]=useState<readonly PcLibraryRow[]>([])
  const [preview,setPreview]=useState<PcLibraryPreview|null>(null)
  const [selected,setSelected]=useState<PcLibraryRow|null>(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  useEffect(()=>{
    if(!connection)return
    let active=true
    void connection.listLibrary().then(data=>{if(active)setRows(data)}).catch(()=>{if(active)setError('无法读取宿主剧本目录。')}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false;connection.dispose()}
  },[connection])
  useEffect(()=>{
    if(!connection||!selected)return
    let active=true
    void connection.previewLibrary(selected.key).then(data=>{if(active)setPreview(data)}).catch(()=>{if(active)setError('预览不可用，请重新选择。')})
    return()=>{active=false}
  },[connection,selected])
  return <TooltipProvider><div className="app-shell" data-theme="light">
    <header className="app-bar"><div className="brand"><img className="brand-mark" src={logoUrl} alt="绘合 Paletale"/><span className="brand-text">绘合 Paletale</span></div><nav className="app-nav"><Button variant="secondary"><BookOpen size={16}/>剧本库</Button></nav><span className="prototype-tag">生产只读接入 · 尚未验收</span></header>
    <main className="app-main" style={{overflow:'auto',padding:24}}>
      <h1>剧本库</h1>
      {!connection?<p role="alert">未连接真实 Windows 宿主。</p>:error?<p role="alert">{error}</p>:loading?<p role="status">正在读取目录…</p>:rows.length===0?<p>暂无已注册剧本。</p>:<div style={{display:'flex',gap:24,flexWrap:'wrap'}}>
        <div style={{display:'grid',gap:8,alignContent:'start'}}>{rows.map(row=><Button key={JSON.stringify(row.key)} variant={selected===row?'secondary':'outline'} onClick={()=>{setError('');setPreview(null);setSelected(row)}}>{row.title} · {row.playerCount} 人</Button>)}</div>
        <section style={{flex:1,minWidth:220}} aria-label="剧本预览">{preview?<><h2>{preview.title}</h2><Tabs defaultValue="overview"><TabsList><TabsTrigger value="overview">概览</TabsTrigger><TabsTrigger value="roles">角色</TabsTrigger><TabsTrigger value="flow">流程</TabsTrigger></TabsList><TabsContent value="overview"><p>{preview.synopsis??'暂无已授权简介'}</p><p>{preview.playerCount} 人 · {preview.materialCount} 项材料</p><p>{preview.canStart?'可以开局':'待复核'}</p></TabsContent><TabsContent value="roles">{preview.roles.map((role,i)=><div key={i}><h3>{role.name}</h3><p>{role.description??'暂无已授权介绍'}</p></div>)}</TabsContent><TabsContent value="flow">{preview.phases.map((phase,i)=><p key={i}>{phase.title}</p>)}</TabsContent></Tabs></>:<p>{selected?'正在读取预览…':'选择剧本查看详情'}</p>}</section>
      </div>}
      <p>当前仅开放只读查询，主持、导入及设置尚未接入，不提供模拟成功操作。</p>
    </main></div></TooltipProvider>
}

export function ProductionApp(){
  const [mode]=useState(()=>(window as unknown as {__paletaleMode?:string}).__paletaleMode)
  const [shellAdapter]=useState(()=>{if(mode!=='shell')return null;try{return new WebView2Adapter(requireWebView2Transport(),requireContext())}catch{return null}})
  if(mode==='shell')return shellAdapter?<ProductionShell adapter={shellAdapter}/>:<p role="alert">未连接真实 Windows 宿主。</p>
  return <ReadOnlyLibrary/>
}
