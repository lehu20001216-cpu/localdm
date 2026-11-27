import portrait from './assets/preview-role.svg?url'
type CandidateRole={id:string;name:string;approvedForSelection:boolean;description?:string;imageAssetId?:string}
type CandidatePhase={id:string;title:string;approvedForPreview:boolean}
type CandidatePreview={playerCount?:number;materialCount?:number;approvedSynopsis?:string;roles:readonly CandidateRole[];phases:readonly CandidatePhase[]}
export type PreviewRole={id:string;name:string;description?:string;imageUrl?:string}
export type LibraryPreview={playerCount?:number;materialCount?:number;synopsis?:string;roles:readonly PreviewRole[];phases:readonly {id:string;title:string}[]}
const localImages:Readonly<Record<string,string>>=Object.freeze({'synthetic-portrait':portrait})
// Explicit allowlist. The browser prototype only holds synthetic candidates.
// Production must project authorized fields in .NET before crossing IPC.
export function projectPublicPreview(candidate:CandidatePreview):LibraryPreview{
  return {
    ...(candidate.playerCount===undefined?{}:{playerCount:candidate.playerCount}),
    ...(candidate.materialCount===undefined?{}:{materialCount:candidate.materialCount}),
    ...(candidate.approvedSynopsis?{synopsis:candidate.approvedSynopsis}:{}),
    roles:candidate.roles.map(r=>({id:r.id,name:r.name,
      ...(r.approvedForSelection&&r.description?{description:r.description}:{}),
      ...(r.approvedForSelection&&r.imageAssetId&&Object.hasOwn(localImages,r.imageAssetId)?{imageUrl:localImages[r.imageAssetId]}:{})
    })),
    phases:candidate.phases.map((p,i)=>({id:p.id,title:p.approvedForPreview?p.title:'流程环节 '+(i+1)}))
  }
}
function roles(count:number):CandidateRole[]{return Array.from({length:count},(_,i)=>({id:'r'+(i+1),name:i===count-1?'角色 '+String(i+1).padStart(2,'0')+' · 长名称显示测试':'角色 '+String(i+1).padStart(2,'0'),approvedForSelection:i===0,description:i===0?'合成公开角色介绍 · 已确认可用于预览。':i===1?'SYNTHETIC_UNAPPROVED_SENTINEL':undefined,imageAssetId:i<2?'synthetic-portrait':undefined}))}
function phases(count:number):CandidatePhase[]{return Array.from({length:count},(_,i)=>({id:'p'+(i+1),title:'流程环节 '+(i+1),approvedForPreview:false}))}
const samples:Readonly<Record<string,CandidatePreview>>=Object.freeze({
  'sample-a':{playerCount:6,materialCount:8,approvedSynopsis:'合成公开简介 · 用于验证剧本资料的只读预览，不对应任何真实剧本。',roles:roles(6),phases:phases(4)},
  'sample-b':{playerCount:4,roles:roles(4).map(r=>({...r,approvedForSelection:false})),phases:phases(3)},
  'sample-c':{roles:[],phases:[]}
})
export function getLibraryPreview(id:string):LibraryPreview{
  return Object.hasOwn(samples,id)?projectPublicPreview(samples[id]):{roles:[],phases:[]}
}
