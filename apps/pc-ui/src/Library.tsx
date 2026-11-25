import { useState } from 'react'
import { ArrowRight, BookOpen, FolderOpen, Import, Plus, Search } from 'lucide-react'
import { Button, Status, Choice } from './components/ui'
import { Input } from './components/primitives/input'
import type { PrototypeAdapter, Snapshot } from './mock-adapter'
export function Library({state,adapter,onImport,onOpen}:{state:Snapshot;adapter:PrototypeAdapter;onImport:()=>void;onOpen:()=>void}){
  const [search,setSearch]=useState('')
  const [mode,setMode]=useState<'all'|'ready'|'empty'>('all')
  const projects=state.projects.filter(p=>mode!=='empty'&&(mode!=='ready'||p.status==='已准备')&&p.title.toLowerCase().includes(search.toLowerCase()))
  const selected=projects.find(p=>p.id===state.selected)
  return <div className="library-page">
    <header className="library-heading"><div className="page-heading"><span className="eyebrow">项目工作区</span><h1>剧本库</h1><p>选择已有项目，或从合成目录体验导入流程。</p></div><Button onClick={onImport}><Plus size={17}/>导入</Button></header>
    <div className="library-tools"><div className="search-field"><Search size={17}/><Input type="search" aria-label="搜索项目" placeholder="搜索项目…" value={search} onChange={e=>setSearch(e.target.value)}/></div><Choice label="项目筛选" value={mode} onChange={v=>setMode(v as typeof mode)} options={[{value:"all",label:"全部项目"},{value:"ready",label:"已准备"},{value:"empty",label:"预览空库"}]}/><span className="muted">{projects.length} 个项目</span></div>
    <div className="library-grid">
      <section className="project-list" aria-label="项目列表">{projects.length===0?<div className="library-empty"><FolderOpen size={34}/><h2>{search?'没有匹配的项目':'项目库为空'}</h2><p>清除筛选条件，或导入一个合成项目。</p><Button variant="outline" onClick={()=>{setSearch('');setMode('all')}}>清除筛选</Button><Button onClick={onImport}><Import size={16}/>导入</Button></div>:projects.map(p=><button type="button" className={'project-row '+(selected?.id===p.id?'selected':'')} key={p.id} aria-pressed={selected?.id===p.id} onClick={()=>adapter.selectProject(p.id)}><span className="project-icon"><BookOpen size={23}/></span><span className="project-text"><strong>{p.title}</strong><span>{p.detail}</span></span><span className="project-status"><Status tone={p.status==='已准备'?'success':'warning'}>{p.status}</Status><span>{p.date}</span></span></button>)}</section>
      {selected&&<aside className="project-detail"><span className="project-icon large"><BookOpen size={30}/></span><h2>{selected.title}</h2><Status tone={selected.status==='已准备'?'success':'warning'}>{selected.status}</Status><p>{selected.detail}</p><div className="detail-meta"><span>来源</span><strong>合成示例</strong><span>最近更新</span><strong>{selected.date}</strong></div><Button disabled={selected.status!=='已准备'} onClick={()=>{if(adapter.openProject())onOpen()}}>打开项目<ArrowRight size={16}/></Button></aside>}
    </div>
  </div>
}
