import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Check, Edit3, Eye, FileText, ShieldCheck, X } from 'lucide-react'
import { Button, SegmentedControl, Status } from './components/ui'
import { Textarea } from './components/primitives/textarea'
import { Tabs, TabsContent } from './components/primitives/tabs'
import { Dialog, DialogContent, DialogTitle } from './components/primitives/dialog'
import { overlayContainer, useOverlayRoot } from './components/primitives/overlay-root'
import { ScrollArea } from './components/primitives/scroll-area'
import { getLibraryPreview } from './library-preview'
import type { PreviewRole } from './library-preview'
import type { Project } from './mock-adapter'
import type { PcIntroRoleReview, PcIntroSource, PcIntroStatus, PcLibraryIntroReview } from './webview2-adapter'
import { groupPhases } from './phase-groups'
import { playUiSound } from './ui-sound'
import { durationMs, ease as designEase } from './styles/designSpec.generated'
export type PreviewTab='overview'|'roles'|'flow'
type PreviewData=ReturnType<typeof getLibraryPreview>
function introStatusLabel(status:PcIntroStatus){
  return status==='confirmed'?'已确认':status==='pending'?'待确认':'未抽取'
}
function introStatusTone(status:PcIntroStatus):'success'|'warning'{
  return status==='confirmed'?'success':'warning'
}
function SourceChips({ sources, onOpen, onPreview, testId }: { sources: readonly PcIntroSource[]; onOpen?: (src: PcIntroSource) => void; onPreview?: (src: PcIntroSource) => Promise<string | null>; testId?: string }) {
  const overlayRoot = useOverlayRoot()
  const [hovered, setHovered] = useState<PcIntroSource | null>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null)
  const [preview, setPreview] = useState<{ fileId: string; pageNumber: number; dataUrl: string } | null>(null)
  useEffect(() => {
    if (!hovered || !onPreview) { setPreview(null); return }
    let live = true
    setPreview(null)
    void onPreview(hovered).then(dataUrl => { if (live && dataUrl) setPreview({ fileId: hovered.fileId, pageNumber: hovered.pageNumber, dataUrl }) }).catch(() => {})
    return () => { live = false }
  }, [hovered, onPreview])
  if (!sources.length) return null
  const show = (src: PcIntroSource, chip: HTMLElement) => {
    const rect = chip.getBoundingClientRect()
    setAnchor({ left: rect.left, top: rect.top })
    setHovered(src)
  }
  const active = hovered && preview && preview.fileId === hovered.fileId && preview.pageNumber === hovered.pageNumber ? hovered : null
  return <div className="preview-sources" role="group" aria-label="原件出处">
    {sources.map(src => <span key={`${src.fileId}-${src.pageNumber}`} className="preview-source-wrap" onPointerEnter={event => show(src, event.currentTarget.querySelector('button') ?? event.currentTarget)} onPointerLeave={() => setHovered(null)}>
      <button type="button" className="preview-source-chip" data-testid={testId && sources.length === 1 ? testId : undefined} onFocus={event => show(src, event.currentTarget)} onBlur={() => setHovered(null)} onClick={() => onOpen?.(src)}><FileText size={13} /><span>{src.fileName} · 第 {src.pageNumber} 页</span><Eye size={13} /></button>
    </span>)}
    {active && anchor && preview && createPortal(
      <span className="preview-source-pop-host" aria-hidden="true" style={{ left: anchor.left, top: anchor.top }}>
        <span className="preview-source-pop">
          <img src={preview.dataUrl} alt="" />
          <span>{active.fileName} · 第 {active.pageNumber} 页</span>
        </span>
      </span>, overlayContainer(overlayRoot) ?? document.body)}
  </div>
}
function PreviewFlow({ phases, isActive }: { phases: PreviewData['phases']; isActive:boolean }) {
  const [selectedStart, setSelectedStart] = useState<number | null>(null)
  const [visibleNodes, setVisibleNodes] = useState(0)
  const reducedMotion=typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const groups = groupPhases(phases)
  const activeGroup = groups.find(group => group.start === selectedStart)

  useEffect(()=>{
    setVisibleNodes(0)
    if(!isActive||phases.length>7)return
    if(reducedMotion){setVisibleNodes(phases.length);return}
    const timers=Array.from({length:phases.length},(_,index)=>window.setTimeout(()=>setVisibleNodes(index+1),120+index*95))
    return()=>timers.forEach(window.clearTimeout)
  },[isActive,phases.length,reducedMotion])

  if (!phases.length) return <p className="preview-empty">暂无已确认的流程资料</p>

  if(phases.length<=7)return <div className="preview-timeline" role="list" aria-label="流程时间线">
    <div className="preview-timeline-track"><i style={{height:isActive?'100%':'0%'}}/></div>
    {phases.map((phase,index)=><div key={phase.id} className={'preview-timeline-node'+(index<visibleNodes?' is-visible':'')} data-testid="preview-phase" role="listitem" aria-current={index===phases.length-1?'step':undefined}>
      <b aria-hidden="true"/><span className="preview-timeline-index">{String(index+1).padStart(2,'0')}</span><strong data-testid={`preview-timeline-node-${index+1}`}>{phase.title}</strong><span className="preview-timeline-tag">第 {index+1} 环</span>
    </div>)}
  </div>

  return (
    <div className="preview-flow-layout">
      <nav className="preview-flow-filters" aria-label="幕次筛选">
        <button type="button" aria-label={`全部幕次 · ${phases.length} 环`} aria-pressed={!activeGroup} onClick={() => setSelectedStart(null)}>
          <span>全部幕次</span><span>{phases.length}</span>
        </button>
        {groups.map(({ label, start, end }) => (
          <button type="button" key={start} aria-label={`${label} · ${end - start} 环`} aria-pressed={activeGroup?.start === start} onClick={() => setSelectedStart(start)}>
            <span>{label}</span><span>{end - start}</span>
          </button>
        ))}
      </nav>
      <div className="preview-flow-sections">
        {(activeGroup ? [activeGroup] : groups).map(({ label, start, end }) => (
          <section key={start}>
            <header><h3>{label}</h3><span>{end - start === 1 ? `第 ${end} 环` : `第 ${start + 1}–${end} 环`}</span></header>
            <ol className="preview-flow" start={start + 1}>
              {phases.slice(start, end).map((phase, index) => (
                <li key={phase.id} data-testid="preview-phase">
                  <span>{String(start + index + 1).padStart(2, '0')}</span><strong>{phase.title}</strong>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  )
}

type SourcePage={category:string;source:PcIntroSource}
function sourcePageKey(page:SourcePage){return `${page.category}:${page.source.fileId}:${page.source.pageNumber}`}
function SourcePageGallery({pages,onPreview,onClose}:{pages:readonly SourcePage[];onPreview:(src:PcIntroSource)=>Promise<string|null>;onClose:()=>void}){
  const [images,setImages]=useState<Map<string,string>>(new Map())
  const [loading,setLoading]=useState(true)
  const [hovered,setHovered]=useState<SourcePage|null>(null)
  const [loupe,setLoupe]=useState({left:0,top:0})
  const [selected,setSelected]=useState<SourcePage|null>(null)
  const [closing,setClosing]=useState(false)
  const gallery=useRef<HTMLDivElement>(null)
  const thumbs=useRef(new Map<string,HTMLButtonElement>())
  const lightboxPage=useRef<HTMLDivElement>(null)
  const selectedImage=selected?images.get(sourcePageKey(selected)):undefined

  useEffect(()=>{
    let live=true
    setLoading(true)
    void Promise.all(pages.map(async page=>{
      try{return [sourcePageKey(page),await onPreview(page.source)] as const}catch{return [sourcePageKey(page),null] as const}
    })).then(results=>{
      if(!live)return
      setImages(new Map(results.filter((entry):entry is readonly [string,string]=>entry[1]!==null)))
      setLoading(false)
    })
    return()=>{live=false}
  },[pages,onPreview])

  useLayoutEffect(()=>{
    if(!selected||closing)return
    const thumb=thumbs.current.get(sourcePageKey(selected))
    const page=lightboxPage.current
    if(!thumb||!page||!page.animate||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
    const from=thumb.getBoundingClientRect(),to=page.getBoundingClientRect()
    page.animate([
      {transform:`translate(${from.left+from.width/2-to.left-to.width/2}px,${from.top+from.height/2-to.top-to.height/2}px) scale(${from.width/to.width},${from.height/to.height})`,opacity:.5},
      {transform:'none',opacity:1}
    ],{duration:durationMs('--dur-420'),easing: designEase('--ease-0d22-1-0d36-1')})
  },[selected,closing])

  function moveLoupe(event:ReactPointerEvent<HTMLButtonElement>){
    const root=gallery.current
    if(!root)return
    const rect=root.getBoundingClientRect(),scale=rect.width/root.offsetWidth||1
    const x=(event.clientX-rect.left)/scale,y=(event.clientY-rect.top)/scale
    const width=176,height=264
    let left=x+22,top=y-34
    if(left+width>root.offsetWidth-14)left=x-width-22
    if(top+height>root.offsetHeight-14)top=root.offsetHeight-height-14
    if(top<14)top=14
    setLoupe({left,top})
  }
  function openPage(page:SourcePage){setHovered(null);setSelected(page);playUiSound('land')}
  const closePage=useCallback(()=>{
    if(!selected||closing)return
    const thumb=thumbs.current.get(sourcePageKey(selected)),page=lightboxPage.current
    if(!thumb||!page||!page.animate||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){setSelected(null);playUiSound('tap');return}
    const from=thumb.getBoundingClientRect(),to=page.getBoundingClientRect()
    setClosing(true)
    const animation=page.animate([
      {transform:'none',opacity:1},
      {transform:`translate(${from.left+from.width/2-to.left-to.width/2}px,${from.top+from.height/2-to.top-to.height/2}px) scale(${from.width/to.width},${from.height/to.height})`,opacity:.35}
    ],{duration:durationMs('--dur-340'),easing: designEase('--ease-0d4-0-0d2-1')})
    animation.onfinish=()=>{setSelected(null);setClosing(false);thumb.focus()}
    playUiSound('tap')
  },[selected,closing])

  const groups=useMemo(()=>Array.from(new Set(pages.map(page=>page.category))),[pages])
  return <div ref={gallery} className="source-gallery" role="region" aria-label="原件源页浏览">
    <header className="source-gallery-head"><div><h3>原件源页</h3><span>按分类浏览 · {pages.length} 页</span></div><Button variant="ghost" size="sm" onClick={onClose}>返回剧本详情</Button></header>
    {loading&&<p role="status" className="preview-caption">正在渲染原件缩略图…</p>}
    {!loading&&!images.size&&<p className="preview-empty">暂无可展示的已引用原件页</p>}
    <div className="source-gallery-groups">
      {groups.map(category=>{
        const groupPages=pages.filter(page=>page.category===category)
        return <section className="source-gallery-group" key={category}>
          <h4><span>{category}</span><em>{groupPages.length} 页</em></h4>
          <div className="source-gallery-grid">
            {groupPages.map(page=>{
              const key=sourcePageKey(page),image=images.get(key)
              return <button key={key} ref={element=>{if(element)thumbs.current.set(key,element);else thumbs.current.delete(key)}} type="button" className="source-page-thumb" aria-label={`${category} · 第 ${page.source.pageNumber} 页`} disabled={!image} onPointerEnter={event=>{if(image){setHovered(page);moveLoupe(event)}}} onPointerMove={moveLoupe} onPointerLeave={()=>setHovered(null)} onFocus={()=>image&&setHovered(page)} onBlur={()=>setHovered(null)} onClick={()=>openPage(page)}>
                {image?<img src={image} alt=""/>:<span className="source-page-loading">{loading?'正在加载':'暂不可用'}</span>}
                <b>{String(page.source.pageNumber).padStart(2,'0')}</b>
              </button>
            })}
          </div>
        </section>
      })}
    </div>
    {hovered&&images.get(sourcePageKey(hovered))&&<div className="source-page-loupe" data-testid="loupe-page" style={{left:loupe.left,top:loupe.top}} aria-hidden="true"><img src={images.get(sourcePageKey(hovered))} alt=""/><span data-testid="loupe-caption">{hovered.category} · 第 {hovered.source.pageNumber} 页</span></div>}
    <Dialog open={Boolean(selected && selectedImage)} onOpenChange={open => { if (!open) closePage() }}>
      {selected && selectedImage && (
        <DialogContent
          unstyled
          hideOverlay
          showCloseButton={false}
          className={'source-lightbox'+(closing?'':' is-open')}
          aria-describedby={undefined}
          onEscapeKeyDown={event => { event.preventDefault(); closePage() }}
          onPointerDownOutside={event => { event.preventDefault(); closePage() }}
          onClick={event=>{if(event.target===event.currentTarget)closePage()}}
        >
          <DialogTitle className="sr-only">{selected.category} · 第 {selected.source.pageNumber} 页</DialogTitle>
          <div ref={lightboxPage} className="source-lightbox-page"><img src={selectedImage} alt={`${selected.category} · 第 ${selected.source.pageNumber} 页`}/><span>{String(selected.source.pageNumber).padStart(2,'0')}</span></div>
          <div className="source-lightbox-bar"><strong data-testid="lightbox-caption">{selected.category} · 第 {selected.source.pageNumber} 页</strong><Button variant="ghost" size="icon" aria-label="关闭原件页" onClick={closePage}><X size={16}/></Button></div>
        </DialogContent>
      )}
    </Dialog>
  </div>
}

export function LibraryPreview({project,preview:externalPreview,introReview,onConfirmIntro,onPreviewSource,sourceLabel='合成示例',safetyLabel='公开资料预览',flowCaption='公开流程预览',tab,onTab,onOpen}:{project:Project;preview?:PreviewData;introReview?:PcLibraryIntroReview|null;onConfirmIntro?:(kind:'synopsis'|'role',roleId:string,text:string,clearImage?:boolean)=>Promise<void>;onPreviewSource?:(src:PcIntroSource)=>Promise<string|null>;sourceLabel?:string;safetyLabel?:string;flowCaption?:string;tab:PreviewTab;onTab:(tab:PreviewTab)=>void;onOpen:()=>void}){
  const preview=externalPreview??getLibraryPreview(project.id)
  const [roleId,setRoleId]=useState<string|null>(null)
  const [editingSynopsis,setEditingSynopsis]=useState(false)
  const [synopsisDraft,setSynopsisDraft]=useState('')
  const [editingRole,setEditingRole]=useState(false)
  const [roleDraft,setRoleDraft]=useState('')
  const [clearRoleImage,setClearRoleImage]=useState(false)
  const [typingTarget,setTypingTarget]=useState<string|null>(null)
  const [typedCharacters,setTypedCharacters]=useState(0)
  const [flashSynopsis,setFlashSynopsis]=useState(false)
  const [flashRole,setFlashRole]=useState(false)
  const [synopsisConfirmed,setSynopsisConfirmed]=useState(false)
  const [roleConfirmed,setRoleConfirmed]=useState(false)
  const [sourcePagesOpen,setSourcePagesOpen]=useState(false)
  const [saving,setSaving]=useState(false)
  const [actionError,setActionError]=useState('')
  const [thumbPreview,setThumbPreview]=useState<{title:string;dataUrl:string}|null>(null)
  const [thumbLoading,setThumbLoading]=useState(false)
  const typingTimers=useRef<number[]>([])
  const roleButtons=useRef(new Map<string,HTMLButtonElement>())
  const roleDetail=useRef<HTMLElement>(null)
  const roleOrdinal=useRef<HTMLSpanElement>(null)
  const closingRole=useRef(false)
  const returnRole=useRef<string|null>(null)
  const detailHeading=useRef<HTMLHeadingElement>(null)
  const viewport=useRef<HTMLDivElement>(null)

  const displayRoles:PreviewRole[]=introReview
    ?introReview.roles.map(r=>({id:r.roleId,name:r.displayName,description:r.description??undefined,imageUrl:r.imageUrl??undefined}))
    :[...preview.roles]
  const role=displayRoles.find(r=>r.id===roleId)
  const roleReview:PcIntroRoleReview|undefined=introReview&&role?introReview.roles.find(r=>r.roleId===role.id):undefined
  const synopsisIsConfirmed=synopsisConfirmed||introReview?.synopsisStatus==='confirmed'
  const roleIsConfirmed=roleConfirmed||roleReview?.status==='confirmed'

  function clearTyping(){typingTimers.current.forEach(window.clearTimeout);typingTimers.current=[];setTypingTarget(null)}
  function typeText(text:string){
    clearTyping()
    setTypedCharacters(0)
    const characters=[...text]
    if(!characters.length||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
    setTypingTarget(text)
    characters.forEach((_,index)=>typingTimers.current.push(window.setTimeout(()=>{
      setTypedCharacters(index+1)
      if(index===characters.length-1)setTypingTarget(null)
    },300+index*85)))
  }
  function closeRole(){
    if(!role||closingRole.current)return
    const source=roleButtons.current.get(role.id)
    const panel=roleDetail.current
    if(!source||!panel||!panel.animate||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){returnRole.current=role.id;setRoleId(null);return}
    const root=panel.closest<HTMLElement>('.preview-tab-content')
    const scale=(root?.getBoundingClientRect().width??panel.offsetWidth)/(root?.offsetWidth??panel.offsetWidth)||1
    const from=source.getBoundingClientRect(),to=panel.getBoundingClientRect()
    closingRole.current=true
    const animation=panel.animate([
      {transform:'none',opacity:1},
      {transform:`translate(${(from.left-to.left)/scale}px,${(from.top-to.top)/scale}px) scale(${from.width/to.width},${from.height/to.height})`,opacity:0}
    ],{duration:durationMs('--dur-340'),easing: designEase('--ease-0d4-0-0d2-1')})
    animation.onfinish=()=>{closingRole.current=false;returnRole.current=role.id;setRoleId(null)}
  }

  useLayoutEffect(()=>{
    if(!role)return
    const source=roleButtons.current.get(role.id)
    const panel=roleDetail.current
    const sourceOrdinal=source?.querySelector<HTMLElement>('.preview-role-ordinal')
    const targetOrdinal=roleOrdinal.current
    if(!source||!panel||!sourceOrdinal||!targetOrdinal||!panel.animate||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return
    const root=panel.closest<HTMLElement>('.preview-tab-content')
    const scale=(root?.getBoundingClientRect().width??panel.offsetWidth)/(root?.offsetWidth??panel.offsetWidth)||1
    const from=source.getBoundingClientRect(),to=panel.getBoundingClientRect()
    panel.animate([
      {transform:`translate(${(from.left-to.left)/scale}px,${(from.top-to.top)/scale}px) scale(${from.width/to.width},${from.height/to.height})`,opacity:.55},
      {transform:'none',opacity:1}
    ],{duration:durationMs('--dur-420'),easing: designEase('--ease-0d22-1-0d36-1')})
    const ordFrom=sourceOrdinal.getBoundingClientRect(),ordTo=targetOrdinal.getBoundingClientRect()
    targetOrdinal.animate([
      {transform:`translate(${(ordFrom.left+ordFrom.width/2-ordTo.left-ordTo.width/2)/scale}px,${(ordFrom.top+ordFrom.height/2-ordTo.top-ordTo.height/2)/scale}px) scale(${ordFrom.height/ordTo.height})`},
      {transform:'none'}
    ],{duration:durationMs('--dur-450'),easing: designEase('--ease-0d22-1-0d36-1')})
  },[role])

  useEffect(()=>{
    if(viewport.current)viewport.current.scrollTop=0
    if(roleId)detailHeading.current?.focus()
    else if(returnRole.current){roleButtons.current.get(returnRole.current)?.focus();returnRole.current=null}
  },[tab,roleId])
  useEffect(()=>{
    setEditingSynopsis(false);setSynopsisDraft(introReview?.synopsisText??'')
  },[introReview?.synopsisText,project.id])
  useEffect(()=>{
    setEditingRole(false);setClearRoleImage(false);setRoleDraft(roleReview?.description??'');setRoleConfirmed(roleReview?.status==='confirmed');setActionError('')
  },[roleId,roleReview?.description,roleReview?.status])
  useEffect(()=>setSynopsisConfirmed(introReview?.synopsisStatus==='confirmed'),[project.id,introReview?.key.identity,introReview?.synopsisStatus])
  useEffect(()=>()=>typingTimers.current.forEach(window.clearTimeout),[])
  function changeTab(value:string){clearTyping();returnRole.current=null;setRoleId(null);onTab(value as PreviewTab)}
  async function openSource(src:PcIntroSource){
    if(!onPreviewSource)return
    setThumbLoading(true);setActionError('')
    try{
      const dataUrl=await onPreviewSource(src)
      if(dataUrl)setThumbPreview({title:`${src.fileName} · 第 ${src.pageNumber} 页`,dataUrl})
      else setActionError('无法打开该原件页缩略图，请检查原文件是否存在。')
    }catch{setActionError('原件缩略图加载失败。')}
    finally{setThumbLoading(false)}
  }
  async function handleConfirmSynopsis(text:string){
    if(!onConfirmIntro||!text.trim())return
    setSaving(true);setActionError('')
    try{await onConfirmIntro('synopsis','',text.trim(),false);setEditingSynopsis(false);setSynopsisConfirmed(true);setFlashSynopsis(true);window.setTimeout(()=>setFlashSynopsis(false),950);playUiSound('done')}
    catch{setActionError('保存简介失败，请重试。')}
    finally{setSaving(false)}
  }
  async function handleConfirmRole(targetRoleId:string,text:string){
    if(!onConfirmIntro||!text.trim())return
    setSaving(true);setActionError('')
    try{await onConfirmIntro('role',targetRoleId,text.trim(),clearRoleImage);setEditingRole(false);setClearRoleImage(false);setRoleConfirmed(true);setFlashRole(true);window.setTimeout(()=>setFlashRole(false),950);playUiSound('done')}
    catch{setActionError('保存角色介绍失败，请重试。')}
    finally{setSaving(false)}
  }
  const playerCount=preview.playerCount??null
  const roleCount=displayRoles.length||null
  const phaseCount=preview.phases.length||null
  const materialCount=preview.materialCount??null
  const [statValues,setStatValues]=useState([0,0,0,0])
  useEffect(()=>{
    const targets=[playerCount??0,roleCount??0,phaseCount??0,materialCount??0]
    if(typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches){setStatValues(targets);return}
    const start=performance.now()
    let raf=0
    const step=(now:number)=>{
      const progress=Math.min(1,(now-start)/750)
      const eased=1-Math.pow(1-progress,3)
      setStatValues(targets.map(target=>Math.round(target*eased)))
      if(progress<1)raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
    return()=>cancelAnimationFrame(raf)
  },[project.id,playerCount,roleCount,phaseCount,materialCount])
  const stats=[
    {label:'玩家',value:playerCount===null?'—':statValues[0]},
    {label:'角色',value:roleCount===null?'—':statValues[1]},
    {label:'环节',value:phaseCount===null?'—':statValues[2]},
    {label:'材料',value:materialCount===null?'—':statValues[3]},
  ]
  const sourcePages=useMemo(()=>{
    if(!introReview)return []
    const groups=[
      {category:'公开资料',sources:introReview.synopsisSources},
      {category:'角色本',sources:introReview.roles.flatMap(item=>item.sources)}
    ]
    const seen=new Set<string>()
    return groups.flatMap(group=>group.sources.flatMap(source=>{
      const key=`${group.category}:${source.fileId}:${source.pageNumber}`
      if(seen.has(key))return []
      seen.add(key)
      return [{category:group.category,source}]
    }))
  },[introReview])
  const previewMeta=[playerCount===null?project.detail:`${playerCount} 人`,sourceLabel].filter(Boolean).join(' · ')
  return <section className="library-preview" data-testid="library-preview" aria-label="剧本详情">
    <div className="preview-identity">
      <div><h2 data-testid="preview-title">{project.title}</h2><p data-testid="preview-meta">{sourcePagesOpen?'原件源页 · 按分类浏览':previewMeta}</p></div>
      {!sourcePagesOpen&&sourcePages.length>0&&onPreviewSource&&<Button size="sm" variant="outline" onClick={()=>setSourcePagesOpen(true)}>查看原件源页</Button>}
      <Button size="sm" className="preview-open-cta" data-testid="preview-cta" disabled={project.status!=='已准备'} onClick={onOpen}>进入主持台</Button>
    </div>
    {!sourcePagesOpen&&<div className="preview-stats">{stats.map((stat,index)=><div key={stat.label}><strong data-testid={`preview-stat-${index+1}`}>{stat.value}</strong><span>{stat.label}</span></div>)}</div>}
    {actionError&&<p role="alert" className="preview-action-error">{actionError}</p>}
    {thumbLoading&&<p role="status" className="preview-caption" style={{padding:'0 var(--s4) var(--s2)'}}>正在渲染原件缩略图…</p>}
    {thumbPreview&&<div className="preview-thumb-viewer" role="region" aria-label="原件页缩略图">
      <div className="preview-thumb-bar"><strong>{thumbPreview.title}</strong><Button variant="ghost" size="icon" aria-label="关闭原件缩略图" onClick={()=>setThumbPreview(null)}><X size={16}/></Button></div>
      <img src={thumbPreview.dataUrl} alt={thumbPreview.title}/>
    </div>}
      {sourcePagesOpen&&onPreviewSource?<ScrollArea className="preview-scroll" viewportRef={viewport} viewportTestId="preview-scroll"><SourcePageGallery pages={sourcePages} onPreview={onPreviewSource} onClose={()=>setSourcePagesOpen(false)}/></ScrollArea>:<Tabs value={tab} onValueChange={changeTab} className="preview-tabs">
      <SegmentedControl label="剧本预览分页" value={tab} testIds={{ overview: 'preview-seg-overview', roles: 'preview-seg-roles', flow: 'preview-seg-flow' }} options={[{ value: 'overview', label: '概览' }, { value: 'roles', label: '角色' }, { value: 'flow', label: '流程' }]} onChange={changeTab} />
      <ScrollArea className="preview-scroll" viewportRef={viewport} viewportTestId="preview-scroll">
        <TabsContent value="overview" className="preview-tab-content">
          {introReview?<section className={'preview-intro-card'+(flashSynopsis?' is-flashing':'')}>
            <div className="preview-section-head"><h3 data-testid="preview-overview-head">剧本简介</h3><span className="preview-intro-status" data-public={synopsisIsConfirmed}><Status tone={synopsisIsConfirmed?'success':introStatusTone(introReview.synopsisStatus)}>{synopsisIsConfirmed?'已确认':introStatusLabel(introReview.synopsisStatus)}</Status></span></div>
            {editingSynopsis?(
                <div className="preview-intro-editor">
                  <Textarea aria-label="编辑剧本公开简介" rows={4} value={typingTarget===synopsisDraft?synopsisDraft.slice(0,typedCharacters):synopsisDraft} readOnly={typingTarget!==null} onChange={e=>{setTypingTarget(null);setSynopsisDraft(e.target.value)}}/>
                  <div className="preview-intro-actions">
                    <Button size="sm" disabled={saving||typingTarget!==null||!synopsisDraft.trim()} onClick={()=>void handleConfirmSynopsis(synopsisDraft)}><Check size={14}/>保存并确认公开</Button>
                    <Button size="sm" variant="ghost" disabled={saving} onClick={()=>{clearTyping();setEditingSynopsis(false);setSynopsisDraft(introReview.synopsisText??'')}}>取消</Button>
                  </div>
                </div>
              ):(
                <>
                  <p data-testid="preview-overview-text">{introReview.synopsisText??'暂无已抽取的公开简介'}</p>
                  <SourceChips testId="intro-source-pill" sources={introReview.synopsisSources} onOpen={src=>void openSource(src)} onPreview={onPreviewSource}/>
                  {onConfirmIntro&&<div className="preview-intro-actions">
                    {introReview.synopsisText&&(synopsisIsConfirmed
                      ?<Button size="sm" variant="outline" className="preview-intro-confirmed" disabled>已公开</Button>
                      :<Button size="sm" disabled={saving} onClick={()=>void handleConfirmSynopsis(introReview.synopsisText!)}><Check size={14}/>确认公开</Button>)}
                    <Button size="sm" variant="outline" disabled={saving} onClick={()=>{const text=introReview.synopsisText??'';setSynopsisDraft(text);setEditingSynopsis(true);typeText(text)}}><Edit3 size={14}/>{introReview.synopsisText?'改写':'手动填写并确认'}</Button>
                  </div>}
                </>
              )}
          </section>:<section className="preview-overview-section"><h3 data-testid="preview-overview-head">剧本简介</h3><p data-testid="preview-overview-text">{preview.synopsis??'暂无经确认的公开简介'}</p></section>}
          <section className="preview-overview-section"><h3 data-testid="preview-readiness-head">准备情况</h3><Status tone={project.status==='已准备'?'success':'warning'}>{project.status==='已准备'?'已准备 · 可以开局':'待复核 · 暂不能进入主持台'}</Status></section>
          <section className="preview-overview-section"><h3>资料信息</h3><div className="detail-meta"><span>来源</span><strong>{sourceLabel}</strong><span>最近更新</span><strong>{project.date}</strong></div></section>
        </TabsContent>
        <TabsContent value="roles" className="preview-tab-content">
          {displayRoles.length?<div className={'preview-role-grid'+(role?' is-hidden':'')}>{displayRoles.map((r,i)=>{const rr=introReview?.roles[i];return <button key={r.id} ref={el=>{if(el)roleButtons.current.set(r.id,el);else roleButtons.current.delete(r.id)}} data-testid="preview-role" className="preview-role" onClick={()=>{closingRole.current=false;setRoleId(r.id)}}><span className="preview-role-ordinal" aria-hidden="true">{['壹','贰','叁','肆','伍','陆'][i]??String(i+1).padStart(2,'0')}</span><span><strong>{r.name}</strong><small>{rr?`${introStatusLabel(rr.status)}${rr.description?' · '+rr.description:''}`:(r.description?'查看公开介绍':'暂无公开介绍')}</small></span></button>})}</div>:<p className="preview-empty">暂无可预览的角色资料</p>}
          {role&&<section ref={roleDetail} data-testid="role-detail" className="role-detail">
            <Button variant="ghost" size="sm" onClick={closeRole}>角色列表</Button>
            <div className="role-detail-hero"><span ref={roleOrdinal} className="role-detail-ordinal">{['壹','贰','叁','肆','伍','陆'][displayRoles.findIndex(item=>item.id===role.id)]??'壹'}</span><div className="preview-section-head"><h3 ref={detailHeading} tabIndex={-1}>{role.name}</h3>{roleReview&&<span className="preview-intro-status" data-public={roleIsConfirmed}><Status tone={roleIsConfirmed?'success':introStatusTone(roleReview.status)}>{roleIsConfirmed?'已确认':introStatusLabel(roleReview.status)}</Status></span>}</div></div>
            {roleReview?<div className={'preview-intro-card'+(flashRole?' is-flashing':'')}>
              <span className="preview-intro-label">公开角色介绍</span>
              {editingRole?(
                <div className="preview-intro-editor" style={{width:'100%'}}>
                  <Textarea aria-label="编辑角色公开介绍" rows={4} value={typingTarget===roleDraft?roleDraft.slice(0,typedCharacters):roleDraft} readOnly={typingTarget!==null} onChange={e=>{setTypingTarget(null);setRoleDraft(e.target.value)}}/>
                  {roleReview.imageUrl&&<label className="preview-clear-image"><input type="checkbox" checked={clearRoleImage} onChange={e=>setClearRoleImage(e.target.checked)}/>不向平板展示该角色立绘</label>}
                  <div className="preview-intro-actions">
                    <Button size="sm" disabled={saving||typingTarget!==null||!roleDraft.trim()} onClick={()=>void handleConfirmRole(roleReview.roleId,roleDraft)}><Check size={14}/>保存并确认公开</Button>
                    <Button size="sm" variant="ghost" disabled={saving} onClick={()=>{clearTyping();setEditingRole(false);setClearRoleImage(false);setRoleDraft(roleReview.description??'')}}>取消</Button>
                  </div>
                </div>
              ):(
                <>
                  <p>{roleReview.description??'暂无经批准的公开角色介绍'}</p>
                  <SourceChips testId="role-detail-source-pill" sources={roleReview.sources} onOpen={src=>void openSource(src)} onPreview={onPreviewSource}/>
                  {onConfirmIntro&&<div className="preview-intro-actions">
                    {roleReview.description&&(roleIsConfirmed
                      ?<Button size="sm" variant="outline" className="preview-intro-confirmed" disabled>已公开</Button>
                      :<Button size="sm" disabled={saving} onClick={()=>void handleConfirmRole(roleReview.roleId,roleReview.description!)}><Check size={14}/>确认公开</Button>)}
                    <Button size="sm" variant="outline" disabled={saving} onClick={()=>{const text=roleReview.description??'';setRoleDraft(text);setEditingRole(true);typeText(text)}}><Edit3 size={14}/>{roleReview.description?'改写':'手动填写并确认'}</Button>
                  </div>}
                </>
              )}
            </div>:<p>{role.description??'暂无经批准的公开角色介绍'}</p>}
          </section>}
        </TabsContent>
        <TabsContent value="flow" className="preview-tab-content">{preview.phases.length>7&&<p className="preview-caption">{flowCaption}</p>}<PreviewFlow key={project.id} phases={preview.phases} isActive={tab==='flow'}/></TabsContent>
      </ScrollArea>
    </Tabs>}
    <footer className="preview-footer"><span className="preview-safety"><ShieldCheck size={15}/>{safetyLabel}</span></footer>
  </section>
}
