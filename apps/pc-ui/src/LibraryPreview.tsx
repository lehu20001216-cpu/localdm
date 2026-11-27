import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, ListOrdered, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { Button, Status } from './components/ui'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/primitives/tabs'
import { ScrollArea } from './components/primitives/scroll-area'
import { getLibraryPreview } from './library-preview'
import type { PreviewRole } from './library-preview'
import type { Project } from './mock-adapter'
export type PreviewTab='overview'|'roles'|'flow'
type PreviewData=ReturnType<typeof getLibraryPreview>
function RolePortrait({role,large=false}:{role:PreviewRole;large?:boolean}){
  const [failed,setFailed]=useState(false)
  return <span className={'preview-portrait'+(large?' large':'')}>{role.imageUrl&&!failed?<img src={role.imageUrl} alt="" onError={()=>setFailed(true)}/>:<span data-testid="role-placeholder"><UserRound size={large?32:22}/></span>}</span>
}
export function LibraryPreview({project,preview:externalPreview,sourceLabel='合成示例',safetyLabel='公开资料预览',flowCaption='公开流程预览',tab,onTab,onOpen}:{project:Project;preview?:PreviewData;sourceLabel?:string;safetyLabel?:string;flowCaption?:string;tab:PreviewTab;onTab:(tab:PreviewTab)=>void;onOpen:()=>void}){
  const preview=externalPreview??getLibraryPreview(project.id)
  const [roleId,setRoleId]=useState<string|null>(null)
  const role=preview.roles.find(r=>r.id===roleId)
  const roleButtons=useRef(new Map<string,HTMLButtonElement>())
  const returnRole=useRef<string|null>(null)
  const detailHeading=useRef<HTMLHeadingElement>(null)
  const viewport=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(viewport.current)viewport.current.scrollTop=0
    if(roleId)detailHeading.current?.focus()
    else if(returnRole.current){roleButtons.current.get(returnRole.current)?.focus();returnRole.current=null}
  },[tab,roleId])
  function changeTab(value:string){returnRole.current=null;setRoleId(null);onTab(value as PreviewTab)}
  const stats=[{label:'玩家',value:preview.playerCount??'—'},{label:'角色',value:preview.roles.length||'—'},{label:'流程',value:preview.phases.length||'—'},{label:'材料',value:preview.materialCount??'—'}]
  return <section className="library-preview" data-testid="library-preview" aria-label="剧本详情">
    <div className="preview-identity">
      <span className="preview-cover"><BookOpen size={28}/></span>
      <div><h2>{project.title}</h2><Status tone={project.status==='已准备'?'success':'warning'}>{project.status==='已准备'?'可以开局':'需要复核'}</Status><p>{project.detail}</p></div>
      <Button size="sm" className="preview-open-cta" disabled={project.status!=='已准备'} onClick={onOpen}>进入主持台<ArrowRight size={15}/></Button>
    </div>
    <div className="preview-stats">{stats.map(stat=><div key={stat.label}><strong>{stat.value}</strong><span>{stat.label}</span></div>)}</div>
    <Tabs value={tab} onValueChange={changeTab} className="preview-tabs">
      <TabsList aria-label="剧本预览分页" className="preview-tab-list"><TabsTrigger value="overview"><BookOpen size={15}/>概览</TabsTrigger><TabsTrigger value="roles"><UsersRound size={15}/>角色</TabsTrigger><TabsTrigger value="flow"><ListOrdered size={15}/>流程</TabsTrigger></TabsList>
      <ScrollArea className="preview-scroll" viewportRef={viewport} viewportTestId="preview-scroll">
        <TabsContent value="overview" className="preview-tab-content">
          <section><h3>剧本简介</h3><p>{preview.synopsis??'暂无经确认的公开简介'}</p></section>
          <section><h3>准备情况</h3><Status tone={project.status==='已准备'?'success':'warning'}>{project.status==='已准备'?'已准备 · 可以开局':'待复核 · 暂不能进入主持台'}</Status></section>
          <section><h3>资料信息</h3><div className="detail-meta"><span>来源</span><strong>{sourceLabel}</strong><span>最近更新</span><strong>{project.date}</strong></div></section>
        </TabsContent>
        <TabsContent value="roles" className="preview-tab-content">
          {role?<section data-testid="role-detail" className="role-detail"><Button variant="ghost" size="sm" onClick={()=>{returnRole.current=role.id;setRoleId(null)}}><ArrowLeft size={15}/>返回角色列表</Button><RolePortrait key={role.id} role={role} large/><h3 ref={detailHeading} tabIndex={-1}>{role.name}</h3><p>{role.description??'暂无经批准的公开角色介绍'}</p></section>:<><p className="preview-caption">仅展示允许在选角前公开的角色资料。</p>{preview.roles.length?<div className="preview-role-grid">{preview.roles.map(r=><button key={r.id} ref={el=>{if(el)roleButtons.current.set(r.id,el);else roleButtons.current.delete(r.id)}} data-testid="preview-role" className="preview-role" onClick={()=>setRoleId(r.id)}><RolePortrait role={r}/><span><strong>{r.name}</strong><small>{r.description?'查看公开介绍':'暂无公开介绍'}</small></span><ChevronRight size={14}/></button>)}</div>:<p className="preview-empty">暂无可预览的角色资料</p>}</>}
        </TabsContent>
        <TabsContent value="flow" className="preview-tab-content"><p className="preview-caption">{flowCaption}</p>{preview.phases.length?<ol className="preview-flow">{preview.phases.map((p,i)=><li key={p.id} data-testid="preview-phase"><span>{String(i+1).padStart(2,'0')}</span><strong>{p.title}</strong></li>)}</ol>:<p className="preview-empty">暂无已确认的流程资料</p>}</TabsContent>
      </ScrollArea>
    </Tabs>
    <footer className="preview-footer"><span className="preview-safety"><ShieldCheck size={15}/>{safetyLabel}</span></footer>
  </section>
}
