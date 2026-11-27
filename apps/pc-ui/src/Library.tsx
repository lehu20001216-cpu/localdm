import { useRef, useState, useSyncExternalStore } from 'react'
import { BookOpen, FolderOpen, Import, Maximize2, Plus, Search, X } from 'lucide-react'
import { Button, Status, Choice } from './components/ui'
import { Input } from './components/primitives/input'
import { LibraryPreview } from './LibraryPreview'
import type { PreviewTab } from './LibraryPreview'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogDescription } from './components/primitives/dialog'
import { Sheet, SheetContent, SheetClose, SheetTitle, SheetDescription } from './components/primitives/sheet'
import type { PrototypeAdapter, Snapshot } from './mock-adapter'
const narrowSnapshot=()=>typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 850px)').matches
function subscribe(listener:()=>void){if(typeof window.matchMedia!=='function')return()=>{};const media=window.matchMedia('(max-width: 850px)');media.addEventListener('change',listener);return()=>media.removeEventListener('change',listener)}
export function Library({state,adapter,onImport,onOpen}:{state:Snapshot;adapter:PrototypeAdapter;onImport:()=>void;onOpen:()=>void}){
  const [search,setSearch]=useState('')
  const [previewId,setPreviewId]=useState(state.selected)
  const narrow=useSyncExternalStore(subscribe,narrowSnapshot,()=>false)
  const [modal,setModal]=useState(false)
  const [tab,setTab]=useState<PreviewTab>('overview')
  const trigger=useRef<HTMLElement|null>(null)
  function showPreview(element:HTMLElement){trigger.current=element;setModal(true)}
  function restoreFocus(event:Event){event.preventDefault();if(trigger.current?.isConnected)trigger.current.focus();else document.querySelector<HTMLElement>('.project-row[aria-pressed=true]')?.focus()}
  function enter(){if(!selected||selected.status!=='已准备')return;adapter.selectProject(selected.id);if(adapter.openProject())onOpen()}
  const [mode,setMode]=useState<'all'|'ready'|'empty'>('all')
  const projects=state.projects.filter(p=>mode!=='empty'&&(mode!=='ready'||p.status==='已准备')&&p.title.toLowerCase().includes(search.toLowerCase()))
  const selected=projects.find(p=>p.id===previewId)
  return <div className="library-page">
    <header className="library-heading"><div className="page-heading"><span className="eyebrow">项目工作区</span><h1>剧本库</h1><p>选择已有项目，或从合成目录体验导入流程。</p></div><Button onClick={onImport}><Plus size={17}/>导入</Button></header>
    <div className="library-tools"><div className="search-field"><Search size={17}/><Input type="search" aria-label="搜索项目" placeholder="搜索项目…" value={search} onChange={e=>setSearch(e.target.value)}/></div><Choice label="项目筛选" value={mode} onChange={v=>setMode(v as typeof mode)} options={[{value:"all",label:"全部项目"},{value:"ready",label:"已准备"},{value:"empty",label:"预览空库"}]}/><span className="muted">{projects.length} 个项目</span>{narrow&&selected&&<Button variant="outline" onClick={e=>showPreview(e.currentTarget)}>预览选中剧本</Button>}</div>
    <div className="library-grid">
      <section className="project-list" aria-label="项目列表">{projects.length===0?<div className="library-empty"><FolderOpen size={34}/><h2>{search?'没有匹配的项目':'项目库为空'}</h2><p>清除筛选条件，或导入一个合成项目。</p><Button variant="outline" onClick={()=>{setSearch('');setMode('all')}}>清除筛选</Button><Button onClick={onImport}><Import size={16}/>导入</Button></div>:projects.map(p=><button type="button" className={'project-row '+(selected?.id===p.id?'selected':'')} key={p.id} aria-pressed={selected?.id===p.id} onClick={e=>{if(p.id!==previewId)setTab("overview");setPreviewId(p.id);if(narrow)showPreview(e.currentTarget)}}><span className="project-icon"><BookOpen size={23}/></span><span className="project-text"><strong>{p.title}</strong><span>{p.detail}</span></span><span className="project-status"><Status tone={p.status==='已准备'?'success':'warning'}>{p.status}</Status><span>{p.date}</span></span></button>)}</section>
      {!narrow&&selected&&<aside className="project-detail preview-panel"><div className="preview-panel-header"><span>剧本预览</span><Button variant="ghost" size="sm" onClick={e=>showPreview(e.currentTarget)}><Maximize2 size={15}/>完整预览</Button></div>{!modal&&<LibraryPreview key={selected.id} project={selected} tab={tab} onTab={setTab} onOpen={enter}/>}</aside>}

    </div>
    {selected&&modal&&(narrow?
      <Sheet open onOpenChange={setModal}><SheetContent className="sheet library-preview-sheet" showCloseButton={false} onCloseAutoFocus={restoreFocus}><header className="sheet-header"><SheetTitle>剧本预览</SheetTitle><SheetClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18}/></Button></SheetClose></header><SheetDescription className="sr-only">只读剧本预览</SheetDescription><LibraryPreview key={selected.id} project={selected} tab={tab} onTab={setTab} onOpen={enter}/></SheetContent></Sheet>:
      <Dialog open onOpenChange={setModal}><DialogContent className="library-preview-dialog" showCloseButton={false} onCloseAutoFocus={restoreFocus}><header className="sheet-header"><DialogTitle>完整预览</DialogTitle><DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18}/></Button></DialogClose></header><DialogDescription className="sr-only">只读剧本预览</DialogDescription><LibraryPreview key={selected.id} project={selected} tab={tab} onTab={setTab} onOpen={enter}/></DialogContent></Dialog>)}
  </div>
}
