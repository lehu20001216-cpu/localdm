import {
  deriveFallbackMineruReadiness,
  isIdempotentRetrySafeCommand,
  isMineruReadinessProbeData,
  isReceipt,
  isSerializedSettingsOrZoomCommand,
  isShellSnapshot,
} from './pc-shell-contract'
import type {
  PcActionRequest,
  PcCommandReceipt,
  PcMineruReadinessResult,
  PcQuarantinedPackage,
  PcShellSnapshot,
} from './pc-shell-contract'
// Read-only production transport foundation. Never fall back to MockAdapter.
export type PcContext=Readonly<{epoch:string;revision:number}>
export type PcPackageKey=Readonly<{packageId:string;packageVersion:string;identity:string}>
export type PcLibraryRow=Readonly<{key:PcPackageKey;title:string;playerCount:number;canStart:boolean;lastPlayedAt?:number|null;coverUrl?:string|null;accentColor?:string|null;readinessSummary?:string|null}>
export type PcInventoryEntry=Readonly<{fileName:string;relativePath:string;disposition:string;dispositionLabel:string;reason:string;duplicateSources?:readonly string[]|null;assignedRoleId?:string|null;isUnused?:boolean|null}>
export type PcImportInventory=Readonly<{folderFileCount:number;uniqueZipMemberCount:number;entries:readonly PcInventoryEntry[]}>
export type PcErrataDocument=Readonly<{title:string;plainText:string;relativePath:string}>
export type PcBgmTrackDetail=Readonly<{order:number;title:string;artist:string|null;matchedAudioPath:string|null;usedInPhases:readonly string[];isUnused:boolean;previewAudioUrl?:string|null}>
export type PcBgmSummary=Readonly<{tracks:readonly PcBgmTrackDetail[];unmatchedTrackTitles:readonly string[];simpleVersionRawText?:string|null}>
export type PcLibraryPreview=PcLibraryRow&Readonly<{materialCount:number;synopsis:string|null;roles:readonly {name:string;description:string|null}[];phases:readonly {title:string}[];readinessBlockers?:readonly string[]|null;importInventory?:PcImportInventory|null;errataDocuments?:readonly PcErrataDocument[]|null;bgmSummary?:PcBgmSummary|null}>
export type PcIntroSource=Readonly<{fileId:string;fileName:string;pageNumber:number;thumbnailUrl?:string|null;groupName?:string|null}>
export type PcIntroStatus='confirmed'|'pending'|'missing'
export type PcIntroRoleReview=Readonly<{roleId:string;displayName:string;description:string|null;status:PcIntroStatus;imageUrl:string|null;sources:readonly PcIntroSource[]}>
export type PcRoleStageItem=Readonly<{stageIndex:number;label:string;startPage:number;endPage:number;stopEvidence?:string|null}>
export type PcRoleStagePlan=Readonly<{roleId:string;totalPages:number;source:'ai'|'reviewed'|'undetermined';stages:readonly PcRoleStageItem[]}>
export type PcLibraryIntroReview=Readonly<{key:PcPackageKey;synopsisText:string|null;synopsisStatus:PcIntroStatus;synopsisSources:readonly PcIntroSource[];clueSources?:readonly PcIntroSource[];handbookSources?:readonly PcIntroSource[]|null;truthSources?:readonly PcIntroSource[]|null;roleBookSources?:readonly PcIntroSource[]|null;roles:readonly PcIntroRoleReview[];roleReadingStages?:readonly PcRoleStagePlan[]|null}>
export type PcSourceThumbnail=Readonly<{url:string}>
export type PcConfirmIntroInput=Readonly<{package:PcPackageKey;kind:'synopsis'|'role';roleId:string;text:string;clearImage:boolean}>
export type PcSaveStopPointsInput=Readonly<{package:PcPackageKey;roleId:string;endPages:readonly number[]}>
export type PcReplaceRoleAvatarInput=Readonly<{package:PcPackageKey;roleId:string;dataUrl:string}>
export type PcCoverInput=Readonly<{package:PcPackageKey;action:'browse'|'pick'|'apply'|'reset';index:number;ticket:string}>
export type PcCoverResult=Readonly<{key:PcPackageKey;external:boolean;coverUrl:string|null;accentColor:string|null;preview:string|null;ticket:string|null;index:number;count:number}>
type Command='library.cover'|'library.list'|'library.preview'|'library.intro-review'|'library.preview-source'|'library.confirm-intro'|'library.save-stop-points'|'library.reanalyze-stop-points'|'library.replace-role-avatar'|'library.select'|'state.get'|PcActionRequest['command']
export type PcEnvelope=Readonly<PcContext&{version:1;requestId:string;command:Command;payload:Record<string,never>|PcPackageKey|PcActionRequest['payload']|{package:PcPackageKey}|{package:PcPackageKey;fileId:string;pageNumber:number}|PcConfirmIntroInput|PcSaveStopPointsInput|PcReplaceRoleAvatarInput|PcCoverInput}>
export interface PcTransport {send(message:PcEnvelope):void;sendWithAdditionalObjects?(message:PcEnvelope,additionalObjects:readonly unknown[]):void;subscribe(listener:(data:unknown)=>void):()=>void}
type Pending={context:PcContext;command:Command;key?:PcPackageKey;selectionSequence?:number;resolve:(value:unknown)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}
const MAX_SAFE_RETRY_ATTEMPTS=3
const MAX_COVER_DATA_URL_LENGTH = 2_000_000
const SELECTION_SCOPED_COMMANDS=new Set<Command>(['library.preview','library.intro-review','library.cover'])
const LONG_DIALOG_COMMANDS=new Set<Command>(['settings.pick-mineru','settings.pick-ocr','settings.export-logs','settings.export-experience','wizard.choose-folder'])
class HostRejectedError extends Error{
  readonly hostError:string
  constructor(hostError:string){
    super('host-rejected')
    this.name='HostRejectedError'
    this.hostError=hostError
  }
}
export function isUnsupportedHostError(error:unknown):boolean{
  return error instanceof HostRejectedError&&/(?:unsupported|unknown[-_ ]?command|invalid[-_ ]?command|not[-_ ]?implemented|not[-_ ]?supported|unrecognized[-_ ]?command)/i.test(error.hostError)
}
export function canAutoRetryCommand(command:string):boolean{
  return isIdempotentRetrySafeCommand(command)
}
const own=(o:unknown,keys:readonly string[]):o is Record<string,unknown>=>typeof o==='object'&&o!==null&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
const text=(n:unknown):n is string=>typeof n==='string'
const nullableText=(n:unknown):n is string|null=>n===null||text(n)
function isKey(k:unknown):k is PcPackageKey{return own(k,['packageId','packageVersion','identity'])&&text(k.packageId)&&text(k.packageVersion)&&text(k.identity)}
function sameKey(a:PcPackageKey,b:PcPackageKey){return a.packageId===b.packageId&&a.packageVersion===b.packageVersion&&a.identity===b.identity}
function isRow(o:unknown):o is PcLibraryRow{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['key','title','playerCount','canStart']
  const optional=['lastPlayedAt','coverUrl','accentColor','readinessSummary']
  const keys=Object.keys(r)
  if(!required.every(k=>Object.hasOwn(r,k)))return false
  if(!keys.every(k=>required.includes(k)||optional.includes(k)))return false
  if(!isKey(r.key)||!text(r.title)||!integer(r.playerCount)||typeof r.canStart!=='boolean')return false
  if(Object.hasOwn(r,'lastPlayedAt')&&r.lastPlayedAt!==null&&!integer(r.lastPlayedAt))return false
  if(Object.hasOwn(r,'coverUrl')&&!nullableText(r.coverUrl))return false
  if(Object.hasOwn(r,'accentColor')&&!nullableText(r.accentColor))return false
  if(Object.hasOwn(r,'readinessSummary')&&!nullableText(r.readinessSummary))return false
  return true
}
function isCoverResult(o:unknown):o is PcCoverResult{
  const jpeg=(v:unknown)=>v===null||(text(v)&&v.length<=MAX_COVER_DATA_URL_LENGTH&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(v))
  return own(o,['key','external','coverUrl','accentColor','preview','ticket','index','count'])&&isKey(o.key)&&
    typeof o.external==='boolean'&&jpeg(o.coverUrl)&&jpeg(o.preview)&&
    (o.accentColor===null||(text(o.accentColor)&&/^#[a-f0-9]{6}$/i.test(o.accentColor)))&&
    (o.preview===null?o.ticket===null:text(o.ticket)&&/^[a-f0-9]{32}$/.test(o.ticket))&&
    integer(o.index)&&integer(o.count)&&o.index<Math.max(1,o.count)
}
function isQuarantinedPackage(o:unknown):o is PcQuarantinedPackage{
  return own(o,['fileName','reasonCode','publicReason'])&&text(o.fileName)&&text(o.reasonCode)&&text(o.publicReason)
}
function isInventoryEntry(o:unknown):o is PcInventoryEntry{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['fileName','relativePath','disposition','dispositionLabel','reason']
  const optional=['duplicateSources','assignedRoleId','isUnused']
  if(!required.every(k=>Object.hasOwn(r,k))||!Object.keys(r).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(r,'duplicateSources')&&r.duplicateSources!==null&&(!Array.isArray(r.duplicateSources)||!r.duplicateSources.every(text)))return false
  if(Object.hasOwn(r,'assignedRoleId')&&!nullableText(r.assignedRoleId))return false
  if(Object.hasOwn(r,'isUnused')&&r.isUnused!==null&&typeof r.isUnused!=='boolean')return false
  return text(r.fileName)&&text(r.relativePath)&&text(r.disposition)&&text(r.dispositionLabel)&&text(r.reason)
}
function isImportInventory(o:unknown):o is PcImportInventory{
  return own(o,['folderFileCount','uniqueZipMemberCount','entries'])&&integer(o.folderFileCount)&&integer(o.uniqueZipMemberCount)&&Array.isArray(o.entries)&&o.entries.every(isInventoryEntry)
}
function isErrataDocument(o:unknown):o is PcErrataDocument{
  return own(o,['title','plainText','relativePath'])&&text(o.title)&&text(o.plainText)&&text(o.relativePath)
}
function isBgmTrackDetail(o:unknown):o is PcBgmTrackDetail{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['order','title','artist','matchedAudioPath','usedInPhases','isUnused']
  const optional=['previewAudioUrl']
  if(!required.every(k=>Object.hasOwn(r,k))||!Object.keys(r).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(r,'previewAudioUrl')&&r.previewAudioUrl!==null&&(!text(r.previewAudioUrl)||!r.previewAudioUrl.startsWith('/audio/library/')))return false
  return integer(r.order)&&text(r.title)&&nullableText(r.artist)&&nullableText(r.matchedAudioPath)&&Array.isArray(r.usedInPhases)&&r.usedInPhases.every(text)&&typeof r.isUnused==='boolean'
}
function isBgmSummary(o:unknown):o is PcBgmSummary{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['tracks','unmatchedTrackTitles']
  const optional=['simpleVersionRawText']
  if(!required.every(k=>Object.hasOwn(r,k))||!Object.keys(r).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(r,'simpleVersionRawText')&&!nullableText(r.simpleVersionRawText))return false
  return Array.isArray(r.tracks)&&r.tracks.every(isBgmTrackDetail)&&Array.isArray(r.unmatchedTrackTitles)&&r.unmatchedTrackTitles.every(text)
}
function isPreview(o:unknown):o is PcLibraryPreview{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['key','title','playerCount','canStart','materialCount','synopsis','roles','phases']
  const optional=['readinessBlockers','importInventory','errataDocuments','bgmSummary']
  if(!required.every(k=>Object.hasOwn(r,k))||!Object.keys(r).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(r,'readinessBlockers')&&r.readinessBlockers!==null&&(!Array.isArray(r.readinessBlockers)||!r.readinessBlockers.every(text)))return false
  if(Object.hasOwn(r,'importInventory')&&r.importInventory!==null&&!isImportInventory(r.importInventory))return false
  if(Object.hasOwn(r,'errataDocuments')&&r.errataDocuments!==null&&(!Array.isArray(r.errataDocuments)||!r.errataDocuments.every(isErrataDocument)))return false
  if(Object.hasOwn(r,'bgmSummary')&&r.bgmSummary!==null&&!isBgmSummary(r.bgmSummary))return false
  return isKey(r.key)&&text(r.title)&&integer(r.playerCount)&&typeof r.canStart==='boolean'&&integer(r.materialCount)&&nullableText(r.synopsis)&&
    Array.isArray(r.roles)&&r.roles.every(role=>own(role,['name','description'])&&text(role.name)&&nullableText(role.description))&&
    Array.isArray(r.phases)&&r.phases.every(p=>own(p,['title'])&&text(p.title))
}
function isIntroStatus(s:unknown):s is PcIntroStatus{return s==='confirmed'||s==='pending'||s==='missing'}
function isIntroSource(s:unknown):s is PcIntroSource{
  if(typeof s!=='object'||s===null||Array.isArray(s))return false
  const o=s as Record<string,unknown>
  const required=['fileId','fileName','pageNumber']
  const optional=['thumbnailUrl','groupName']
  if(!required.every(k=>Object.hasOwn(o,k))||!Object.keys(o).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(o,'thumbnailUrl')&&!nullableText(o.thumbnailUrl))return false
  if(Object.hasOwn(o,'groupName')&&!nullableText(o.groupName))return false
  return text(o.fileId)&&text(o.fileName)&&integer(o.pageNumber)&&o.pageNumber>=1
}
function isRoleStagePlan(o:unknown):o is PcRoleStagePlan{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const p=o as Record<string,unknown>
  if(!own(p,['roleId','totalPages','source','stages']))return false
  if(!text(p.roleId)||!integer(p.totalPages)||p.totalPages<0)return false
  if(p.source!=='ai'&&p.source!=='reviewed'&&p.source!=='undetermined')return false
  return Array.isArray(p.stages)&&p.stages.every(s=>{
    if(typeof s!=='object'||s===null||Array.isArray(s))return false
    const st=s as Record<string,unknown>
    const req=['stageIndex','label','startPage','endPage']
    if(!req.every(k=>Object.hasOwn(st,k))||!Object.keys(st).every(k=>req.includes(k)||k==='stopEvidence'))return false
    if(Object.hasOwn(st,'stopEvidence')&&!nullableText(st.stopEvidence))return false
    return integer(st.stageIndex)&&text(st.label)&&integer(st.startPage)&&integer(st.endPage)
  })
}
function isIntroReview(o:unknown):o is PcLibraryIntroReview{
  if(typeof o!=='object'||o===null||Array.isArray(o))return false
  const r=o as Record<string,unknown>
  const required=['key','synopsisText','synopsisStatus','synopsisSources','roles']
  const optional=['clueSources','handbookSources','truthSources','roleBookSources','roleReadingStages']
  if(!required.every(k=>Object.hasOwn(r,k))||!Object.keys(r).every(k=>required.includes(k)||optional.includes(k)))return false
  if(Object.hasOwn(r,'clueSources')&&(!Array.isArray(r.clueSources)||!r.clueSources.every(isIntroSource)))return false
  if(Object.hasOwn(r,'handbookSources')&&r.handbookSources!==null&&(!Array.isArray(r.handbookSources)||!r.handbookSources.every(isIntroSource)))return false
  if(Object.hasOwn(r,'truthSources')&&r.truthSources!==null&&(!Array.isArray(r.truthSources)||!r.truthSources.every(isIntroSource)))return false
  if(Object.hasOwn(r,'roleBookSources')&&r.roleBookSources!==null&&(!Array.isArray(r.roleBookSources)||!r.roleBookSources.every(isIntroSource)))return false
  if(Object.hasOwn(r,'roleReadingStages')&&r.roleReadingStages!==null&&(!Array.isArray(r.roleReadingStages)||!r.roleReadingStages.every(isRoleStagePlan)))return false
  return isKey(r.key)&&nullableText(r.synopsisText)&&isIntroStatus(r.synopsisStatus)&&
    Array.isArray(r.synopsisSources)&&r.synopsisSources.every(isIntroSource)&&
    Array.isArray(r.roles)&&r.roles.every(role=>own(role,['roleId','displayName','description','status','imageUrl','sources'])&&
      text(role.roleId)&&text(role.displayName)&&nullableText(role.description)&&isIntroStatus(role.status)&&nullableText(role.imageUrl)&&
      Array.isArray(role.sources)&&role.sources.every(isIntroSource))
}
function isSourceThumbnail(o:unknown):o is PcSourceThumbnail{return own(o,['url'])&&text(o.url)&&o.url.startsWith('https://thumbs.paletale.local/')}
function validateContext(context:PcContext){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(context.epoch)||!integer(context.revision))throw new Error('invalid-context')
  return Object.freeze({...context})
}
export class WebView2Adapter {
  // WebView2 的选书回执仍带旧版本；紧随其后的快照才是可用于下次请求的版本。
  // 只延后本页尚未发出的请求，不重放已发送命令，不跨代次发出排队的操作。
  private selection?:{id:string;ready:Promise<void>;release:()=>void;ack:boolean;fallbackTimer?:ReturnType<typeof setTimeout>}
  private selectionSequence=0
  private activeSelectionKey:PcPackageKey|null=null
  private settingsZoomQueue:Promise<void>|null=null
  private settingsZoomQueued=0
  private context:PcContext
  private readonly pending=new Map<string,Pending>()
  private readonly unsubscribe:()=>void
  private disposed=false
  private shellState:PcShellSnapshot|null=null
  private stateRevision=-1
  private readonly stateListeners=new Set<()=>void>()
  private lastQuarantinedCount=0
  private lastQuarantinedPackages:readonly PcQuarantinedPackage[]=[]
  constructor(private readonly transport:PcTransport,context:PcContext){
    this.context=validateContext(context)
    this.unsubscribe=transport.subscribe(data=>this.receive(data))
  }
  updateContext(context:PcContext){
    if(this.disposed)throw new Error('disposed')
    const next=validateContext(context)
    if(next.epoch===this.context.epoch&&next.revision<this.context.revision)throw new Error('stale-context')
    if(next.epoch!==this.context.epoch||next.revision!==this.context.revision){this.rejectAll('context-changed');this.context=next}
  }
  getShellState=()=>this.shellState
  subscribeShell=(listener:()=>void)=>{this.stateListeners.add(listener);return()=>{this.stateListeners.delete(listener)}}
  supportsHostDropObjects():boolean{
    return !this.disposed&&typeof this.transport.sendWithAdditionalObjects==='function'
  }
  dropImportFolder(files:readonly unknown[]):Promise<PcCommandReceipt>{
    if(this.disposed)return Promise.reject(new Error('disposed'))
    const sendObjects=this.transport.sendWithAdditionalObjects
    if(typeof sendObjects!=='function'||files.length===0)return Promise.reject(new Error('drop-unsupported'))
    if(this.pending.size+this.settingsZoomQueued>=32)return Promise.reject(new Error('capacity'))
    const requestId=crypto.randomUUID(),context=this.context
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.reject(requestId,'timeout'),10000)
      this.pending.set(requestId,{context,command:'wizard.drop-folder',resolve:value=>resolve(value as PcCommandReceipt),reject,timer})
      try{sendObjects(Object.freeze({version:1,requestId,...context,command:'wizard.drop-folder',payload:{}}),files)}
      catch{this.reject(requestId,'transport-failed')}
    })
  }
  command(request:PcActionRequest):Promise<PcCommandReceipt>{
    const execute=async():Promise<PcCommandReceipt>=>{
      const startEpoch=this.context.epoch
      const maxAttempts=isIdempotentRetrySafeCommand(request.command)?MAX_SAFE_RETRY_ATTEMPTS:1
      for(let attempt=1;;attempt++){
        try{
          return await this.request(request.command,request.payload) as PcCommandReceipt
        }catch(err:unknown){
          const msg=err instanceof Error?err.message:''
          if(attempt<maxAttempts&&msg==='context-changed'&&!this.disposed&&this.context.epoch===startEpoch){
            continue
          }
          throw err
        }
      }
    }
    return isSerializedSettingsOrZoomCommand(request.command)?this.enqueueSettingsZoom(execute):execute()
  }
  checkMineruReadiness():Promise<PcMineruReadinessResult>{
    return this.enqueueSettingsZoom(async()=>{
      const startEpoch=this.context.epoch
      for(let attempt=1;;attempt++){
        try{
          const raw=await this.request('settings.check-mineru',{})
          if(isMineruReadinessProbeData(raw)){
            return Object.freeze({
              status:raw.available?'ready':'unavailable',
              available:raw.available,
              verified:true,
              source:'live',
              supported:true,
              summary:raw.summary??(raw.available?'MinerU 实时探测可用':'MinerU 实时探测不可用'),
              detail:raw.detail,
              errorCode:raw.errorCode,
              executablePath:Object.hasOwn(raw,'executablePath')?(raw.executablePath??null):(this.shellState?.setup.mineruExecutable??null),
              ocrPythonPath:Object.hasOwn(raw,'ocrPythonPath')?(raw.ocrPythonPath??null):(this.shellState?.setup.ocrPythonPath??null),
              elapsedMs:raw.elapsedMs,
            })
          }
          return deriveFallbackMineruReadiness(this.shellState?.setup)
        }catch(err:unknown){
          if(isUnsupportedHostError(err)){
            return deriveFallbackMineruReadiness(this.shellState?.setup)
          }
          const msg=err instanceof Error?err.message:''
          if(attempt<MAX_SAFE_RETRY_ATTEMPTS&&msg==='context-changed'&&!this.disposed&&this.context.epoch===startEpoch){
            continue
          }
          throw err
        }
      }
    })
  }
  private enqueueSettingsZoom<T>(fn:()=>Promise<T>):Promise<T>{
    if(this.disposed)return Promise.reject(new Error('disposed'))
    if(this.pending.size+this.settingsZoomQueued>=32)return Promise.reject(new Error('capacity'))
    const startEpoch=this.context.epoch
    const previous=this.settingsZoomQueue
    let release!:()=>void
    const current=new Promise<void>(resolve=>{release=resolve})
    this.settingsZoomQueue=current
    const finish=()=>{
      if(this.settingsZoomQueue===current)this.settingsZoomQueue=null
      release()
    }
    if(!previous){
      try{
        return fn().finally(finish)
      }catch(err){
        finish()
        return Promise.reject(err)
      }
    }
    this.settingsZoomQueued++
    return (async()=>{
      let dequeued=false
      const dequeue=()=>{
        if(!dequeued){
          dequeued=true
          this.settingsZoomQueued--
        }
      }
      try{
        await previous
        dequeue()
        if(this.disposed)throw new Error('disposed')
        if(this.context.epoch!==startEpoch)throw new Error('context-changed')
        return await fn()
      }finally{
        dequeue()
        finish()
      }
    })()
  }
  async readShellState(){
    // 宿主在 NavigationCompleted 推送首帧；文档创建与首帧间服务状态可能已变。
    // 等首帧而非用安装脚本时的 revision 抢读。兼容不主动推送的旧宿主。
    if(!this.shellState&&!this.disposed){
      const initial=await new Promise<PcShellSnapshot|null>(resolve=>{
        const unsubscribe=this.subscribeShell(()=>{
          clearTimeout(timer)
          unsubscribe()
          resolve(this.shellState)
        })
        const timer=setTimeout(()=>{unsubscribe();resolve(null)},500)
      })
      if(initial)return initial
    }
    const context=this.context
    const state=await this.request('state.get',{}) as PcShellSnapshot
    if(context===this.context)this.applyShellState(state,context.revision)
    return state
  }
  private applyShellState(state:PcShellSnapshot,revision:number){
    if(revision<=this.stateRevision)return
    this.stateRevision=revision
    const prev=this.shellState as Record<string,unknown>|null
    if(prev&&typeof prev==='object'&&typeof state==='object'&&state!==null){
      const next=state as unknown as Record<string,unknown>
      const merged:Record<string,unknown>={}
      for(const key of Object.keys(next)){
        const prevSlice=prev[key]
        const nextSlice=next[key]
        merged[key]=prevSlice!==undefined&&JSON.stringify(prevSlice)===JSON.stringify(nextSlice)?prevSlice:nextSlice
      }
      this.shellState=merged as unknown as PcShellSnapshot
    }else{
      this.shellState=state
    }
    this.stateListeners.forEach(listener=>listener())
  }
  listLibrary():Promise<readonly PcLibraryRow[]>{return this.request('library.list',{}) as Promise<readonly PcLibraryRow[]>}
  getQuarantinedCount=()=>this.lastQuarantinedCount
  getQuarantinedPackages=()=>this.lastQuarantinedPackages
  previewLibrary(key:PcPackageKey):Promise<PcLibraryPreview>{
    if(!isKey(key))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.preview',Object.freeze({...key})) as Promise<PcLibraryPreview>
  }
  async getIntroReview(key:PcPackageKey):Promise<PcLibraryIntroReview>{
    if(!isKey(key))throw new Error('invalid-package-key')
    const frozenKey=Object.freeze({...key})
    const startEpoch=this.context.epoch
    const targetSequence=this.selectionSequence
    if(this.activeSelectionKey&&!sameKey(frozenKey,this.activeSelectionKey)){
      throw new Error('selection-superseded')
    }
    for(let attempt=1;;attempt++){
      try{
        return await this.request('library.intro-review',frozenKey,targetSequence) as PcLibraryIntroReview
      }catch(err:unknown){
        if(this.disposed)throw err
        if(this.selectionSequence!==targetSequence||(this.activeSelectionKey&&!sameKey(frozenKey,this.activeSelectionKey))){
          throw new Error('selection-superseded')
        }
        if(isUnsupportedHostError(err))throw err
        const msg=err instanceof Error?err.message:''
        if(attempt<MAX_SAFE_RETRY_ATTEMPTS&&(msg==='context-changed'||msg==='host-rejected')&&this.context.epoch===startEpoch){
          await Promise.resolve()
          if(this.disposed)throw new Error('disposed')
          if(this.selectionSequence!==targetSequence||(this.activeSelectionKey&&!sameKey(frozenKey,this.activeSelectionKey))){
            throw new Error('selection-superseded')
          }
          if(this.context.epoch!==startEpoch)throw new Error('context-changed')
          continue
        }
        throw err
      }
    }
  }
  previewSourceThumbnail(key:PcPackageKey,fileId:string,pageNumber:number):Promise<PcSourceThumbnail>{
    if(!isKey(key))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.preview-source',Object.freeze({package:Object.freeze({...key}),fileId,pageNumber})) as Promise<PcSourceThumbnail>
  }
  cover(input:PcCoverInput):Promise<PcCoverResult>{
    if(!isKey(input.package))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.cover',Object.freeze({...input,package:Object.freeze({...input.package})})) as Promise<PcCoverResult>
  }
  confirmIntro(input:PcConfirmIntroInput):Promise<PcLibraryIntroReview>{
    if(!isKey(input.package))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.confirm-intro',Object.freeze({...input,package:Object.freeze({...input.package})})) as Promise<PcLibraryIntroReview>
  }
  saveStopPoints(input:PcSaveStopPointsInput):Promise<PcLibraryIntroReview>{
    if(!isKey(input.package))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.save-stop-points',Object.freeze({package:Object.freeze({...input.package}),roleId:input.roleId,endPages:Object.freeze([...input.endPages])})) as Promise<PcLibraryIntroReview>
  }
  reanalyzeStopPoints(key:PcPackageKey):Promise<PcLibraryIntroReview>{
    if(!isKey(key))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.reanalyze-stop-points',Object.freeze({package:Object.freeze({...key})})) as Promise<PcLibraryIntroReview>
  }
  replaceRoleAvatar(input:PcReplaceRoleAvatarInput):Promise<PcLibraryIntroReview>{
    if(!isKey(input.package))return Promise.reject(new Error('invalid-package-key'))
    return this.request('library.replace-role-avatar',Object.freeze({...input,package:Object.freeze({...input.package})})) as Promise<PcLibraryIntroReview>
  }
  private packageKeyForCommand(command:Command,payload:PcEnvelope['payload']):PcPackageKey|undefined{
    if(command==='library.cover')return (payload as PcCoverInput).package
    if(command==='library.confirm-intro'||command==='library.save-stop-points'||command==='library.replace-role-avatar')return (payload as {package:PcPackageKey}).package
    if(command==='library.reanalyze-stop-points')return (payload as {package:PcPackageKey}).package
    if(command==='library.preview'||command==='library.intro-review'||command==='library.select')return payload as PcPackageKey
    return undefined
  }
  private supersedeStaleLibraryRequests(activeSequence:number){
    for(const [id,pending] of this.pending.entries()){
      if(SELECTION_SCOPED_COMMANDS.has(pending.command)&&pending.selectionSequence!==activeSequence){
        this.reject(id,'selection-superseded')
      }
    }
  }
  private async request(command:Command,payload:PcEnvelope['payload'],boundSelectionSequence?:number):Promise<unknown>{
    const targetKey=this.packageKeyForCommand(command,payload)
    const isSelectionScoped=SELECTION_SCOPED_COMMANDS.has(command)
    let sequence=boundSelectionSequence??this.selectionSequence
    if(command.startsWith('library.')){
      const epoch=this.context.epoch
      if(command==='library.select'){
        sequence=++this.selectionSequence
        if(isKey(payload))this.activeSelectionKey=Object.freeze({...payload})
        this.supersedeStaleLibraryRequests(sequence)
      }else if(isSelectionScoped){
        if(sequence!==this.selectionSequence||(this.activeSelectionKey&&targetKey&&!sameKey(targetKey,this.activeSelectionKey))){
          throw new Error('selection-superseded')
        }
      }
      while(this.selection){
        await this.selection.ready
        if(epoch!==this.context.epoch||sequence!==this.selectionSequence)throw new Error('selection-superseded')
      }
      if(isSelectionScoped&&this.activeSelectionKey&&targetKey&&!sameKey(targetKey,this.activeSelectionKey)){
        throw new Error('selection-superseded')
      }
    }
    if(this.disposed)return Promise.reject(new Error('disposed'))
    if(this.pending.size+this.settingsZoomQueued>=32)return Promise.reject(new Error('capacity'))
    const requestId=crypto.randomUUID(),context=this.context
    if(command==='library.select'){
      let done!:()=>void
      const ready=new Promise<void>(resolve=>{done=resolve})
      const release=()=>{
        if(this.selection?.id===requestId){
          if(this.selection.fallbackTimer!==undefined)clearTimeout(this.selection.fallbackTimer)
          this.selection=undefined
        }
        done()
      }
      this.selection={id:requestId,ready,release,ack:false}
    }
    return new Promise((resolve,reject)=>{
      const timeout=LONG_DIALOG_COMMANDS.has(command)||(command==='library.cover'&&(payload as PcCoverInput).action==='pick')?180_000:10000
      const timer=setTimeout(()=>this.reject(requestId,'timeout'),timeout)
      this.pending.set(requestId,{context,command,key:targetKey,selectionSequence:isSelectionScoped?sequence:undefined,resolve,reject,timer})
      try{this.transport.send(Object.freeze({version:1,requestId,...context,command,payload}))}
      catch{this.reject(requestId,'transport-failed')}
    })
  }
  private receive(data:unknown){
    if(this.disposed||typeof data!=='object'||data===null)return
    const result=data as Record<string,unknown>
    if(result.kind==='context-rotated'){
      if(!own(result,['kind','version','previousEpoch','epoch','revision'])||result.version!==1||
         result.previousEpoch!==this.context.epoch||!text(result.epoch)||result.epoch===this.context.epoch||
         !integer(result.revision)||result.revision<this.context.revision)return
      try{this.updateContext({epoch:result.epoch,revision:result.revision})}catch{return}
      // Do not retry mutations automatically. A new snapshot may have the same revision.
      this.stateRevision=-1
      this.activeSelectionKey=null
      this.selectionSequence++
      this.selection?.release()
      return
    }
    if(result.kind==='snapshot'){
      if(!own(result,['kind','version','epoch','revision','data'])||result.version!==1||result.epoch!==this.context.epoch||
         !integer(result.revision)||result.revision<this.context.revision||!isShellSnapshot(result.data))return
      this.updateContext({epoch:this.context.epoch,revision:result.revision})
      this.applyShellState(result.data,result.revision)
      if(this.selection?.ack)this.selection.release()
      return
    }
    if(!text(result.requestId))return
    const pending=this.pending.get(result.requestId)
    if(!pending||result.version!==1||result.epoch!==pending.context.epoch||result.revision!==pending.context.revision)return
    if(SELECTION_SCOPED_COMMANDS.has(pending.command)){
      if(pending.selectionSequence!==this.selectionSequence||(this.activeSelectionKey&&pending.key&&!sameKey(pending.key,this.activeSelectionKey))){
        this.reject(result.requestId,'selection-superseded');return
      }
    }
    if(result.ok===false&&own(result,['version','requestId','epoch','revision','ok','error'])&&text(result.error)){
      this.reject(result.requestId,new HostRejectedError(result.error));return
    }
    // Ignore reflected requests or unknown envelope shapes; they cannot produce success.
    const isLibraryListEnvelope=pending.command==='library.list'&&result.ok===true&&(()=>{
      const required=['version','requestId','epoch','revision','ok','data']
      const optional=['quarantinedCount','quarantinedPackages']
      const keys=Object.keys(result)
      if(!required.every(k=>Object.hasOwn(result,k)))return false
      if(!keys.every(k=>required.includes(k)||optional.includes(k)))return false
      if(Object.hasOwn(result,'quarantinedCount')&&!integer(result.quarantinedCount))return false
      if(Object.hasOwn(result,'quarantinedPackages')&&(!Array.isArray(result.quarantinedPackages)||!result.quarantinedPackages.every(isQuarantinedPackage)))return false
      return true
    })()
    if(result.ok!==true||(!isLibraryListEnvelope&&!own(result,['version','requestId','epoch','revision','ok','data'])))return
    const valid=pending.command==='library.list'?Array.isArray(result.data)&&result.data.every(isRow):
      pending.command==='library.cover'?isCoverResult(result.data)&&!!pending.key&&sameKey(result.data.key,pending.key):
      pending.command==='library.preview'?isPreview(result.data)&&!!pending.key&&sameKey(result.data.key,pending.key):
      pending.command==='library.intro-review'||pending.command==='library.confirm-intro'||pending.command==='library.save-stop-points'||pending.command==='library.reanalyze-stop-points'||pending.command==='library.replace-role-avatar'?isIntroReview(result.data)&&(!pending.key||sameKey(result.data.key,pending.key)):
      pending.command==='library.preview-source'?isSourceThumbnail(result.data):
      pending.command==='settings.check-mineru'?isMineruReadinessProbeData(result.data)||isReceipt(result.data):
      pending.command==='state.get'?isShellSnapshot(result.data):isReceipt(result.data)
    if(!valid){this.reject(result.requestId,'invalid-response');return}
    if(pending.command==='library.list'){
      const pkgs=Array.isArray(result.quarantinedPackages)?Object.freeze([...result.quarantinedPackages]):[]
      const count=typeof result.quarantinedCount==='number'?result.quarantinedCount:pkgs.length
      this.lastQuarantinedPackages=pkgs
      this.lastQuarantinedCount=count
    }
    if(this.selection?.id===result.requestId){
      this.selection.ack=true
      // 部分旧宿主对重复选择不推送相同快照；不要无限阻塞书架。
      this.selection.fallbackTimer=setTimeout(this.selection.release,500)
    }
    clearTimeout(pending.timer);this.pending.delete(result.requestId);pending.resolve(result.data)
  }
  private reject(id:string,reason:string|Error){
    const pending=this.pending.get(id);if(!pending)return
    if(this.selection?.id===id)this.selection.release()
    clearTimeout(pending.timer);this.pending.delete(id);pending.reject(reason instanceof Error?reason:new Error(reason))
  }
  private rejectAll(reason:string){for(const id of this.pending.keys())this.reject(id,reason)}
  dispose(){if(this.disposed)return;this.disposed=true;this.selection?.release();this.unsubscribe();this.rejectAll('disposed');this.stateListeners.clear()}
}
type NativeWebView={postMessage(message:PcEnvelope):void;postMessageWithAdditionalObjects?(message:PcEnvelope,additionalObjects:unknown[]):void;addEventListener(type:'message',listener:(event:MessageEvent)=>void):void;removeEventListener(type:'message',listener:(event:MessageEvent)=>void):void}
export function requireWebView2Transport():PcTransport{
  const native=(window as unknown as {chrome?:{webview?:NativeWebView}}).chrome?.webview
  if(!native)throw new Error('webview2-host-unavailable')
  const transport:PcTransport={send:message=>native.postMessage(message),subscribe:listener=>{
    const handle=(event:MessageEvent)=>listener(event.data)
    native.addEventListener('message',handle)
    return ()=>native.removeEventListener('message',handle)
  }}
  if(typeof native.postMessageWithAdditionalObjects==='function'){
    transport.sendWithAdditionalObjects=(message,additionalObjects)=>native.postMessageWithAdditionalObjects!(message,[...additionalObjects])
  }
  return transport
}
