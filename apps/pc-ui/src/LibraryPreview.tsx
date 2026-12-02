import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, Edit3, Eye, FileText, ListOrdered, ShieldCheck, UserRound, UsersRound, X } from 'lucide-react'
import { Button, Status } from './components/ui'
import { Textarea } from './components/primitives/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/primitives/tabs'
import { ScrollArea } from './components/primitives/scroll-area'
import { getLibraryPreview } from './library-preview'
import type { PreviewRole } from './library-preview'
import type { Project } from './mock-adapter'
import type { PcIntroRoleReview, PcIntroSource, PcIntroStatus, PcLibraryIntroReview } from './webview2-adapter'
import { groupPhases } from './phase-groups'
export type PreviewTab='overview'|'roles'|'flow'
type PreviewData=ReturnType<typeof getLibraryPreview>
function RolePortrait({role,large=false}:{role:PreviewRole;large?:boolean}){
  const [failed,setFailed]=useState(false)
  return <span className={'preview-portrait'+(large?' large':'')}>{role.imageUrl&&!failed?<img src={role.imageUrl} alt="" onError={()=>setFailed(true)}/>:<span data-testid="role-placeholder"><UserRound size={large?32:22}/></span>}</span>
}
function introStatusLabel(status:PcIntroStatus){
  return status==='confirmed'?'已确认':status==='pending'?'待确认':'未抽取'
}
function introStatusTone(status:PcIntroStatus):'success'|'warning'{
  return status==='confirmed'?'success':'warning'
}
function SourceChips({sources,onOpen}:{sources:readonly PcIntroSource[];onOpen?:(src:PcIntroSource)=>void}){
  if(!sources.length)return null
  return <div className="preview-sources" aria-label="原件出处">
    {sources.map(src=><button key={`${src.fileId}-${src.pageNumber}`} type="button" className="preview-source-chip" onClick={()=>onOpen?.(src)}><FileText size={13}/><span>{src.fileName} · 第 {src.pageNumber} 页</span><Eye size={13}/></button>)}
  </div>
}
function PreviewFlow({ phases }: { phases: PreviewData['phases'] }) {
  const [selectedStart, setSelectedStart] = useState<number | null>(null)
  const groups = groupPhases(phases)
  const active = groups.find(group => group.start === selectedStart)

  if (!phases.length) return <p className="preview-empty">暂无已确认的流程资料</p>

  return (
    <div className="preview-flow-layout">
      <nav className="preview-flow-filters" aria-label="幕次筛选">
        <button type="button" aria-label={`全部幕次 · ${phases.length} 环`} aria-pressed={!active} onClick={() => setSelectedStart(null)}>
          <span>全部幕次</span><span>{phases.length}</span>
        </button>
        {groups.map(({ label, start, end }) => (
          <button type="button" key={start} aria-label={`${label} · ${end - start} 环`} aria-pressed={active?.start === start} onClick={() => setSelectedStart(start)}>
            <span>{label}</span><span>{end - start}</span>
          </button>
        ))}
      </nav>
      <div className="preview-flow-sections">
        {(active ? [active] : groups).map(({ label, start, end }) => (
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

export function LibraryPreview({project,preview:externalPreview,introReview,onConfirmIntro,onPreviewSource,sourceLabel='合成示例',safetyLabel='公开资料预览',flowCaption='公开流程预览',tab,onTab,onOpen}:{project:Project;preview?:PreviewData;introReview?:PcLibraryIntroReview|null;onConfirmIntro?:(kind:'synopsis'|'role',roleId:string,text:string,clearImage?:boolean)=>Promise<void>;onPreviewSource?:(src:PcIntroSource)=>Promise<string|null>;sourceLabel?:string;safetyLabel?:string;flowCaption?:string;tab:PreviewTab;onTab:(tab:PreviewTab)=>void;onOpen:()=>void}){
  const preview=externalPreview??getLibraryPreview(project.id)
  const [roleId,setRoleId]=useState<string|null>(null)
  const [editingSynopsis,setEditingSynopsis]=useState(false)
  const [synopsisDraft,setSynopsisDraft]=useState('')
  const [editingRole,setEditingRole]=useState(false)
  const [roleDraft,setRoleDraft]=useState('')
  const [clearRoleImage,setClearRoleImage]=useState(false)
  const [saving,setSaving]=useState(false)
  const [actionError,setActionError]=useState('')
  const [thumbPreview,setThumbPreview]=useState<{title:string;dataUrl:string}|null>(null)
  const [thumbLoading,setThumbLoading]=useState(false)
  const roleButtons=useRef(new Map<string,HTMLButtonElement>())
  const returnRole=useRef<string|null>(null)
  const detailHeading=useRef<HTMLHeadingElement>(null)
  const viewport=useRef<HTMLDivElement>(null)

  const displayRoles:PreviewRole[]=introReview
    ?introReview.roles.map(r=>({id:r.roleId,name:r.displayName,description:r.description??undefined,imageUrl:r.imageUrl??undefined}))
    :[...preview.roles]
  const role=displayRoles.find(r=>r.id===roleId)
  const roleReview:PcIntroRoleReview|undefined=introReview&&role?introReview.roles.find(r=>r.roleId===role.id):undefined

  useEffect(()=>{
    if(viewport.current)viewport.current.scrollTop=0
    if(roleId)detailHeading.current?.focus()
    else if(returnRole.current){roleButtons.current.get(returnRole.current)?.focus();returnRole.current=null}
  },[tab,roleId])
  useEffect(()=>{
    setEditingSynopsis(false);setSynopsisDraft(introReview?.synopsisText??'')
  },[introReview?.synopsisText,project.id])
  useEffect(()=>{
    setEditingRole(false);setClearRoleImage(false);setRoleDraft(roleReview?.description??'');setActionError('')
  },[roleId,roleReview?.description])
  function changeTab(value:string){returnRole.current=null;setRoleId(null);onTab(value as PreviewTab)}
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
    try{await onConfirmIntro('synopsis','',text.trim(),false);setEditingSynopsis(false)}
    catch{setActionError('保存简介失败，请重试。')}
    finally{setSaving(false)}
  }
  async function handleConfirmRole(targetRoleId:string,text:string){
    if(!onConfirmIntro||!text.trim())return
    setSaving(true);setActionError('')
    try{await onConfirmIntro('role',targetRoleId,text.trim(),clearRoleImage);setEditingRole(false);setClearRoleImage(false)}
    catch{setActionError('保存角色介绍失败，请重试。')}
    finally{setSaving(false)}
  }
  const stats=[{label:'玩家',value:preview.playerCount??'—'},{label:'角色',value:displayRoles.length||'—'},{label:'流程',value:preview.phases.length||'—'},{label:'材料',value:preview.materialCount??'—'}]
  const confirmedRoleCount=introReview?introReview.roles.filter(r=>r.status==='confirmed').length:0
  return <section className="library-preview" data-testid="library-preview" aria-label="剧本详情">
    <div className="preview-identity">
      <span className="preview-cover"><BookOpen size={28}/></span>
      <div><h2>{project.title}</h2><Status tone={project.status==='已准备'?'success':'warning'}>{project.status==='已准备'?'可以开局':'需要复核'}</Status><p>{project.detail}</p></div>
      <Button size="sm" className="preview-open-cta" disabled={project.status!=='已准备'} onClick={onOpen}>进入主持台<ArrowRight size={15}/></Button>
    </div>
    <div className="preview-stats">{stats.map(stat=><div key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}</div>
    {actionError&&<p role="alert" className="preview-action-error">{actionError}</p>}
    {thumbLoading&&<p role="status" className="preview-caption" style={{padding:'0 var(--s4) var(--s2)'}}>正在渲染原件缩略图…</p>}
    {thumbPreview&&<div className="preview-thumb-viewer" role="region" aria-label="原件页缩略图">
      <div className="preview-thumb-bar"><strong>{thumbPreview.title}</strong><Button variant="ghost" size="icon" aria-label="关闭原件缩略图" onClick={()=>setThumbPreview(null)}><X size={16}/></Button></div>
      <img src={thumbPreview.dataUrl} alt={thumbPreview.title}/>
    </div>}
    <Tabs value={tab} onValueChange={changeTab} className="preview-tabs">
      <TabsList aria-label="剧本预览分页" className="preview-tab-list"><TabsTrigger value="overview"><BookOpen size={15}/>概览</TabsTrigger><TabsTrigger value="roles"><UsersRound size={15}/>角色</TabsTrigger><TabsTrigger value="flow"><ListOrdered size={15}/>流程</TabsTrigger></TabsList>
      <ScrollArea className="preview-scroll" viewportRef={viewport} viewportTestId="preview-scroll">
        <TabsContent value="overview" className="preview-tab-content">
          <section>
            <div className="preview-section-head"><h3>剧本简介</h3>{introReview&&<Status tone={introStatusTone(introReview.synopsisStatus)}>{introStatusLabel(introReview.synopsisStatus)}</Status>}</div>
            {introReview?(
              editingSynopsis?(
                <div className="preview-intro-editor">
                  <Textarea aria-label="编辑剧本公开简介" rows={4} value={synopsisDraft} onChange={e=>setSynopsisDraft(e.target.value)}/>
                  <div className="preview-intro-actions">
                    <Button size="sm" disabled={saving||!synopsisDraft.trim()} onClick={()=>void handleConfirmSynopsis(synopsisDraft)}><Check size={14}/>保存并确认公开</Button>
                    <Button size="sm" variant="ghost" disabled={saving} onClick={()=>{setEditingSynopsis(false);setSynopsisDraft(introReview.synopsisText??'')}}>取消</Button>
                  </div>
                </div>
              ):(
                <>
                  <p>{introReview.synopsisText??'暂无已抽取的公开简介'}</p>
                  <SourceChips sources={introReview.synopsisSources} onOpen={src=>void openSource(src)}/>
                  {onConfirmIntro&&<div className="preview-intro-actions">
                    {introReview.synopsisText&&introReview.synopsisStatus!=='confirmed'&&<Button size="sm" disabled={saving} onClick={()=>void handleConfirmSynopsis(introReview.synopsisText!)}><Check size={14}/>确认公开</Button>}
                    <Button size="sm" variant="outline" disabled={saving} onClick={()=>{setSynopsisDraft(introReview.synopsisText??'');setEditingSynopsis(true)}}><Edit3 size={14}/>{introReview.synopsisText?'改字后确认':'手动填写并确认'}</Button>
                  </div>}
                </>
              )
            ):<p>{preview.synopsis??'暂无经确认的公开简介'}</p>}
          </section>
          <section><h3>准备情况</h3><Status tone={project.status==='已准备'?'success':'warning'}>{project.status==='已准备'?'已准备 · 可以开局':'待复核 · 暂不能进入主持台'}</Status></section>
          <section><h3>资料信息</h3><div className="detail-meta"><span>来源</span><strong>{sourceLabel}</strong><span>最近更新</span><strong>{project.date}</strong></div></section>
        </TabsContent>
        <TabsContent value="roles" className="preview-tab-content">
          {role?<section data-testid="role-detail" className="role-detail">
            <Button variant="ghost" size="sm" onClick={()=>{returnRole.current=role.id;setRoleId(null)}}><ArrowLeft size={15}/>返回角色列表</Button>
            {!(clearRoleImage)&&<RolePortrait key={role.id} role={role} large/>}
            <div className="preview-section-head"><h3 ref={detailHeading} tabIndex={-1}>{role.name}</h3>{roleReview&&<Status tone={introStatusTone(roleReview.status)}>{introStatusLabel(roleReview.status)}</Status>}</div>
            {roleReview?(
              editingRole?(
                <div className="preview-intro-editor" style={{width:'100%'}}>
                  <Textarea aria-label="编辑角色公开介绍" rows={4} value={roleDraft} onChange={e=>setRoleDraft(e.target.value)}/>
                  {roleReview.imageUrl&&<label className="preview-clear-image"><input type="checkbox" checked={clearRoleImage} onChange={e=>setClearRoleImage(e.target.checked)}/>不向平板展示该角色立绘</label>}
                  <div className="preview-intro-actions">
                    <Button size="sm" disabled={saving||!roleDraft.trim()} onClick={()=>void handleConfirmRole(roleReview.roleId,roleDraft)}><Check size={14}/>保存并确认公开</Button>
                    <Button size="sm" variant="ghost" disabled={saving} onClick={()=>{setEditingRole(false);setClearRoleImage(false);setRoleDraft(roleReview.description??'')}}>取消</Button>
                  </div>
                </div>
              ):(
                <>
                  <p>{roleReview.description??'暂无经批准的公开角色介绍'}</p>
                  <SourceChips sources={roleReview.sources} onOpen={src=>void openSource(src)}/>
                  {onConfirmIntro&&<div className="preview-intro-actions">
                    {roleReview.description&&roleReview.status!=='confirmed'&&<Button size="sm" disabled={saving} onClick={()=>void handleConfirmRole(roleReview.roleId,roleReview.description!)}><Check size={14}/>确认公开</Button>}
                    <Button size="sm" variant="outline" disabled={saving} onClick={()=>{setRoleDraft(roleReview.description??'');setEditingRole(true)}}><Edit3 size={14}/>{roleReview.description?'改字后确认':'手动填写并确认'}</Button>
                  </div>}
                </>
              )
            ):<p>{role.description??'暂无经批准的公开角色介绍'}</p>}
          </section>:<><p className="preview-caption">{introReview?`已确认 ${confirmedRoleCount} / ${introReview.roles.length} 个角色的选角公开介绍（仅已确认内容会进入平板）。`:'仅展示允许在选角前公开的角色资料。'}</p>{displayRoles.length?<div className="preview-role-grid">{displayRoles.map((r,i)=>{const rr=introReview?.roles[i];return <button key={r.id} ref={el=>{if(el)roleButtons.current.set(r.id,el);else roleButtons.current.delete(r.id)}} data-testid="preview-role" className="preview-role" onClick={()=>setRoleId(r.id)}><RolePortrait role={r}/><span><strong>{r.name}</strong><small>{rr?`${introStatusLabel(rr.status)}${rr.description?' · '+rr.description:''}`:(r.description?'查看公开介绍':'暂无公开介绍')}</small></span><ChevronRight size={14}/></button>})}</div>:<p className="preview-empty">暂无可预览的角色资料</p>}</>}
        </TabsContent>
        <TabsContent value="flow" className="preview-tab-content"><p className="preview-caption">{flowCaption}</p><PreviewFlow key={project.id} phases={preview.phases}/></TabsContent>
      </ScrollArea>
    </Tabs>
    <footer className="preview-footer"><span className="preview-safety"><ShieldCheck size={15}/>{safetyLabel}</span></footer>
  </section>
}
