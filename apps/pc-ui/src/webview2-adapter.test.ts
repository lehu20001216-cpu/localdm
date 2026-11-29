import { describe, it, expect, vi } from 'vitest'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcTransport } from './webview2-adapter'
const epoch='11111111-1111-4111-8111-111111111111'
function setup(){
  let receive:(data:unknown)=>void=()=>{}
  const sent:PcEnvelope[]=[]
  const transport:PcTransport={send:message=>sent.push(message),subscribe:listener=>{receive=listener;return()=>{receive=()=>{}}}}
  const adapter=new WebView2Adapter(transport,{epoch,revision:1})
  return {adapter,sent,receive:(data:unknown)=>receive(data)}
}
const row={key:{packageId:'synthetic',packageVersion:'1',identity:'synthetic-hash'},title:'合成项目',playerCount:4,canStart:true}
describe('生产只读适配器',()=>{
  it('仅接受同一请求及代次的合法结果，拒绝附加字段',async()=>{
    const {adapter,sent,receive}=setup()
    const pending=adapter.listLibrary()
    const envelope=sent[0]
    receive({...envelope,ok:true,data:[row]})
    // A reflected request is not a valid response.
    receive({version:1,requestId:envelope.requestId,epoch,revision:0,ok:true,data:[row]})
    receive({version:1,requestId:envelope.requestId,epoch,revision:1,ok:true,data:[{...row,privatePath:'SYNTHETIC'}]})
    await expect(pending).rejects.toThrow('invalid-response')
    const next=adapter.listLibrary()
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:[{...row,lastPlayedAt:1700000000000}]})
    await expect(next).resolves.toEqual([{...row,lastPlayedAt:1700000000000}])
    adapter.dispose()
  })
  it('上下文变化与关闭均拒绝未完成请求，旧回应不能覆盖新请求',async()=>{
    const {adapter,sent,receive}=setup()
    const first=adapter.listLibrary()
    const rejected=expect(first).rejects.toThrow('context-changed')
    adapter.updateContext({epoch,revision:2})
    await rejected
    const next=adapter.listLibrary()
    receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:[row]})
    const closed=expect(next).rejects.toThrow('disposed')
    adapter.dispose()
    await closed
    await expect(adapter.listLibrary()).rejects.toThrow('disposed')
  })
  it('宿主轮换代次后拒绝旧待处理请求且不自动重发',async()=>{
    const {adapter,sent,receive}=setup()
    const first=adapter.listLibrary()
    const rejected=expect(first).rejects.toThrow('context-changed')
    const nextEpoch='22222222-2222-4222-8222-222222222222'
    receive({kind:'context-rotated',version:1,previousEpoch:epoch,epoch:nextEpoch,revision:1})
    await rejected
    expect(sent).toHaveLength(1)
    receive({kind:'context-rotated',version:1,previousEpoch:epoch,epoch:'33333333-3333-4333-8333-333333333333',revision:1})
    const next=adapter.listLibrary()
    expect(sent[1].epoch).toBe(nextEpoch)
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:[row]})
    receive({version:1,requestId:sent[1].requestId,epoch:nextEpoch,revision:1,ok:true,data:[row]})
    await expect(next).resolves.toEqual([row])
    adapter.dispose()
  })
  it('未接收宿主结果不得产生假成功，超时后忽略晚到响应',async()=>{
    vi.useFakeTimers()
    const {adapter,sent,receive}=setup()
    try{
      const pending=adapter.listLibrary()
      const rejected=expect(pending).rejects.toThrow('timeout')
      await vi.advanceTimersByTimeAsync(10001)
      await rejected
      receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:[row]})
    }finally{adapter.dispose();vi.useRealTimers()}
  })
  it('支持读取公开介绍审核视图、原件缩略图与确认提交',async()=>{
    const {adapter,sent,receive}=setup()
    const key={packageId:'pkg-1',packageVersion:'1',identity:'hash-1'}
    const reviewPayload={key,synopsisText:'待确认简介',synopsisStatus:'pending',synopsisSources:[{fileId:'org-1',fileName:'手册.pdf',pageNumber:1}],roles:[{roleId:'r1',displayName:'一号位',description:'待确认角色介绍',status:'pending',imageUrl:null,sources:[{fileId:'r1-1',fileName:'r1.pdf',pageNumber:1}]}]}
    const p1=adapter.getIntroReview(key)
    receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:reviewPayload})
    await expect(p1).resolves.toEqual(reviewPayload)
    const p2=adapter.previewSourceThumbnail(key,'org-1',1)
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:{dataUrl:'data:image/jpeg;base64,AAAA'}})
    await expect(p2).resolves.toEqual({dataUrl:'data:image/jpeg;base64,AAAA'})
    const p3=adapter.confirmIntro({package:key,kind:'synopsis',roleId:'',text:'已确认简介',clearImage:false})
    const confirmed={...reviewPayload,synopsisText:'已确认简介',synopsisStatus:'confirmed'}
    receive({version:1,requestId:sent[2].requestId,epoch,revision:1,ok:true,data:confirmed})
    await expect(p3).resolves.toEqual(confirmed)
    adapter.dispose()
  })
})
