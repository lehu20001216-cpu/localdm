import { useEffect,useState } from 'react'
import { BookOpen } from 'lucide-react'
import { Button } from './components/ui'
import { TooltipProvider } from './components/primitives/tooltip'
import { Tabs,TabsList,TabsTrigger,TabsContent } from './components/primitives/tabs'
import logoUrl from './assets/paletale.ico?url'
import { ProductionBoot } from './ProductionBoot'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter,requireWebView2Transport } from './webview2-adapter'
import type { PcContext,PcLibraryRow,PcLibraryPreview } from './webview2-adapter'
import { connectDevWebSocketBridge,resolveDevBridgeUrl } from './dev-ws-bridge'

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

function DevBridgeShell({bridgeUrl}:{bridgeUrl:string}){
  const [adapter,setAdapter]=useState<WebView2Adapter|null>(null)
  const [error,setError]=useState<string|null>(null)
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    let cancelled=false
    let cleanup:(()=>void)|undefined
    setError(null)
    setAdapter(null)
    void connectDevWebSocketBridge(bridgeUrl).then(session=>{
      if(cancelled){session.dispose();return}
      const next=new WebView2Adapter(session.transport,session.context)
      cleanup=()=>{next.dispose();session.dispose()}
      setAdapter(next)
    }).catch((err: unknown)=>{
      if(!cancelled){
        const detail = err instanceof Error ? err.message.trim() : typeof err === 'string' ? err.trim() : ''
        setError(detail
          ? `无法连接本机 SIL 宿主 WebSocket Bridge（${detail}），请确认 .NET 后端正在运行。`
          : '无法连接本机 SIL 宿主 WebSocket Bridge，请确认 .NET 后端正在运行。')
      }
    })
    return()=>{cancelled=true;cleanup?.()}
  },[bridgeUrl,attempt])
  if(error)return <ProductionBoot error={error} onRetry={()=>setAttempt(n=>n+1)}/>
  if(!adapter)return <ProductionBoot/>
  return <ProductionShell adapter={adapter}/>
}

export function ProductionApp(){
  const [mode]=useState(()=>(window as unknown as {__paletaleMode?:string}).__paletaleMode)
  const [bridgeUrl]=useState(()=>import.meta.env.DEV&&!(window as unknown as {chrome?:{webview?:unknown}}).chrome?.webview?resolveDevBridgeUrl():null)
  const [shellAdapter]=useState(()=>{if(mode!=='shell')return null;try{return new WebView2Adapter(requireWebView2Transport(),requireContext())}catch{return null}})
  if(bridgeUrl)return <DevBridgeShell bridgeUrl={bridgeUrl}/>
  if(mode==='shell')return shellAdapter?<ProductionShell adapter={shellAdapter}/>:<ProductionBoot error="未连接真实 Windows 宿主。"/>
  return <ReadOnlyLibrary/>
}
