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
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:[row]})
    await expect(next).resolves.toEqual([row])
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
})
