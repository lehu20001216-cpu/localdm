import { useEffect, useState, useSyncExternalStore } from 'react'
import { BookOpen, MessageSquare, Moon, RotateCcw, Settings, Sun } from 'lucide-react'
import { Button, Choice, Toggle, Hint } from './components/ui'
import { TooltipProvider } from './components/primitives/tooltip'
import logoUrl from './assets/paletale.ico?url'
import { Host } from './Host'
import { Library } from './Library'
import { SettingsPage } from './Settings'
import { Wizard } from './Wizard'
import { MockAdapter, phases } from './mock-adapter'
import type { Phase, TabletState } from './mock-adapter'
type Page='host'|'library'|'settings'|'wizard'
export function App(){
  const [adapter]=useState(()=>new MockAdapter())
  const state=useSyncExternalStore(adapter.subscribe,adapter.getSnapshot,adapter.getSnapshot)
  const [page,setPage]=useState<Page>('host')
  const [theme,setTheme]=useState<'dark'|'light'>('dark')
  const [draft,setDraft]=useState('')
  const [resetId,setResetId]=useState(0)
  useEffect(()=>()=>adapter.dispose(),[adapter])
  useEffect(()=>{document.documentElement.dataset.theme=theme;return()=>{delete document.documentElement.dataset.theme}},[theme])
  const nav=[{id:'library' as const,label:'剧本库',Icon:BookOpen},{id:'host' as const,label:'主持台',Icon:MessageSquare},{id:'settings' as const,label:'设置',Icon:Settings}]
  function reset(){adapter.reset();setDraft('');setResetId(i=>i+1);setPage('host')}
  return <TooltipProvider delayDuration={400}><div className="app-shell" data-testid="app" data-theme={theme} data-motion={state.settings.motion?'on':'off'}>
    <header className="app-bar"><div className="brand"><img className="brand-mark" src={logoUrl} alt="绘合 Paletale"/><span className="brand-text" data-testid="brand-name" aria-hidden="true">绘合 <span>Paletale</span></span></div>
      <nav className="app-nav" aria-label="主导航">{nav.map(({id,label,Icon})=><Button key={id} variant={page===id||(page==='wizard'&&id==='library')?'secondary':'ghost'} className="nav-button" aria-current={page===id?'page':undefined} onClick={()=>setPage(id)}><Icon size={16}/><span>{label}</span></Button>)}</nav>
      <div className="app-actions"><span className="prototype-tag">合成数据原型</span><Button variant="ghost" size="icon" aria-label="重置预览" title="重置预览" onClick={reset}><RotateCcw size={16}/></Button><Hint label="切换主题"><Button variant="ghost" size="icon" aria-label="切换主题" onClick={()=>setTheme(t=>t==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={18}/>:<Moon size={18}/>}</Button></Hint></div>
    </header>
    <div className="preview-bar" role="region" aria-label="模拟状态控制"><span className="preview-title"><span className="preview-indicator"/>原型预览</span><Choice label="模拟会话状态" value={state.phase} onChange={v=>adapter.setPhase(v as Phase)} options={phases}/><Choice label="模拟平板状态" value={state.tablet} onChange={v=>adapter.setTablet(v as TabletState)} options={[{value:"zero",label:"零接入"},{value:"multi",label:"多设备"},{value:"unknown",label:"未知"},{value:"offline",label:"失联"},{value:"reconnecting",label:"重连"}]}/><Toggle className="preview-check" kind="checkbox" label="模拟开局阻塞" checked={state.blocked} onChange={v=>adapter.setBlocked(v)}/><Toggle className="preview-check" kind="checkbox" label="模拟 CLI 失败" checked={state.cliFailed} onChange={v=>adapter.setCliFailed(v)}/></div>
      <main className="app-main" key={resetId}>{page==='host'?<Host state={state} adapter={adapter} draft={draft} setDraft={setDraft}/>:page==='settings'?<SettingsPage initial={state.settings} adapter={adapter}/>:page==='library'?<Library state={state} adapter={adapter} onImport={()=>setPage('wizard')} onOpen={()=>{setDraft('');setPage('host')}}/>:<Wizard theme={theme} onThemeChange={setTheme} onCancel={()=>setPage('library')} onFinish={()=>{adapter.importProject();setPage('library')}}/>}</main>
  </div></TooltipProvider>
}
