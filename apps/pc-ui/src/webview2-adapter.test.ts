import { describe, it, expect, vi } from 'vitest'
import { canAutoRetryCommand, isUnsupportedHostError, WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'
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
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:[{...row,lastPlayedAt:1700000000000,readinessSummary:'待确认公开层'}]})
    await expect(next).resolves.toEqual([{...row,lastPlayedAt:1700000000000,readinessSummary:'待确认公开层'}])
    const badSummary=adapter.listLibrary()
    receive({version:1,requestId:sent[2].requestId,epoch,revision:1,ok:true,data:[{...row,readinessSummary:123}]})
    await expect(badSummary).rejects.toThrow('invalid-response')
    const previewOk=adapter.previewLibrary(row.key)
    const previewData={key:row.key,title:row.title,playerCount:4,canStart:false,materialCount:1,synopsis:null,roles:[],phases:[],readinessBlockers:['公开层审核尚未确认','尚未声明剧本流程环节']}
    receive({version:1,requestId:sent[3].requestId,epoch,revision:1,ok:true,data:previewData})
    await expect(previewOk).resolves.toEqual(previewData)
    const previewBad=adapter.previewLibrary(row.key)
    receive({version:1,requestId:sent[4].requestId,epoch,revision:1,ok:true,data:{...previewData,readinessBlockers:[123]}})
    await expect(previewBad).rejects.toThrow('invalid-response')
    const previewExtra=adapter.previewLibrary(row.key)
    receive({version:1,requestId:sent[5].requestId,epoch,revision:1,ok:true,data:{...previewData,privatePath:'C:\\secret'}})
    await expect(previewExtra).rejects.toThrow('invalid-response')
    const resumePending=adapter.command({command:'library.resume',payload:row.key})
    expect(sent[6].command).toBe('library.resume')
    expect(sent[6].payload).toEqual(row.key)
    receive({version:1,requestId:sent[6].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'LibraryResume'}})
    await expect(resumePending).resolves.toEqual({accepted:true,command:'LibraryResume'})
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
    receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:{url:'https://thumbs.paletale.local/0123abcd-p1-s760.jpg'}})
    await expect(p2).resolves.toEqual({url:'https://thumbs.paletale.local/0123abcd-p1-s760.jpg'})
    const p3=adapter.confirmIntro({package:key,kind:'synopsis',roleId:'',text:'已确认简介',clearImage:false})
    const confirmed={...reviewPayload,synopsisText:'已确认简介',synopsisStatus:'confirmed'}
    receive({version:1,requestId:sent[2].requestId,epoch,revision:1,ok:true,data:confirmed})
    await expect(p3).resolves.toEqual(confirmed)
    adapter.dispose()
  })
  it('选书后等待快照更新版本再发后续书架查询，避免以旧版本触发 stale-context',async()=>{
    const {adapter,sent,receive}=setup()
    const key={packageId:'pkg-2',packageVersion:'1',identity:'hash-2'}
    const selectPromise=adapter.command({command:'library.select',payload:key})
    const previewPromise=adapter.previewLibrary(key)
    expect(sent).toHaveLength(1)
    expect(sent[0].command).toBe('library.select')
    expect(sent[0].revision).toBe(1)

    // 选书回执仍带旧版本 1；在快照推进到版本 2 之前，preview 不应以旧版本 1 抢发
    receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'library.select'}})
    await expect(selectPromise).resolves.toEqual({accepted:true,command:'library.select'})
    await Promise.resolve()
    expect(sent).toHaveLength(1)

    // 宿主推送版本 2 的快照后，排队中的 preview 应携带最新 revision=2 发出
    receive({
      kind:'snapshot',version:1,epoch,revision:2,
      data:{
        page:'library',
        session:{hasSession:false,sessionId:null,revision:2,state:'None',label:'',title:'',phaseTitle:'',guidance:'',status:'',statusIsSuccess:true,phases:[],conditions:[],pendingMaterials:[],releasedMaterials:[],revealedText:null,restartWarning:null,actions:[]},
        host:{isBusy:false,isGenerating:false,isSpeaking:false,canSend:false,dictationAvailable:false,isListening:false,dictationHint:'',inputText:'',status:'',contextUsage:'',pendingCorrection:null,messages:[],actions:[]},
        setup:{modelId:'claude/sonnet',voiceId:'v1',autoRead:false,lightTheme:false,zoom:1,contextTokens:32768,busy:false,discovering:false,status:'',models:[],voices:[]},
        wizard:null,tablet:null,
      },
    })
    await Promise.resolve()
    expect(sent).toHaveLength(2)
    expect(sent[1].command).toBe('library.preview')
    expect(sent[1].revision).toBe(2)

    const previewPayload={key,title:'第二本',playerCount:6,canStart:true,materialCount:3,synopsis:'简介',roles:[],phases:[]}
    receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:true,data:previewPayload})
    await expect(previewPromise).resolves.toEqual(previewPayload)
    adapter.dispose()
  })
})

function makeSnapshot(revision:number,setupPatch:Partial<PcShellSnapshot['setup']>={}):PcShellSnapshot{
  return {
    page:'library',
    session:{hasSession:false,sessionId:null,revision,state:'None',label:'',title:'',phaseTitle:'',guidance:'',status:'',statusIsSuccess:true,phases:[],conditions:[],pendingMaterials:[],releasedMaterials:[],revealedText:null,restartWarning:null,actions:[]},
    host:{isBusy:false,isGenerating:false,isSpeaking:false,canSend:false,dictationAvailable:false,isListening:false,dictationHint:'',inputText:'',status:'',contextUsage:'',pendingCorrection:null,messages:[],actions:[]},
    setup:{modelId:'claude/sonnet',voiceId:'v1',autoRead:false,lightTheme:false,zoom:1,contextTokens:32768,busy:false,discovering:false,status:'',models:[],voices:[],chatWidth:'Standard',mineruExecutable:'',ocrPythonPath:'',hostPrompt:'',flowPrompt:'',canExportLogs:false,...setupPatch},
    wizard:null,
    tablet:null,
  }
}
async function flushMicrotasks(){for(let i=0;i<6;i++)await Promise.resolve()}

describe('命令重试安全、选书栅栏、设置串行与 MinerU 探测',()=>{
  it('非幂等不可逆命令遇到 context-changed 绝不自动重试',async()=>{
    const nonIdempotentRequests=[
      {command:'session.advance',payload:{}},
      {command:'session.revert',payload:{}},
      {command:'host.send',payload:{text:'你好',modelId:'claude/sonnet',effort:'default'}},
      {command:'voice.toggle',payload:{}},
      {command:'session.send-private-clue',payload:{roleId:'r1',cardId:'c1'}},
      {command:'session.reveal-submission',payload:{submissionId:'s1'}},
    ] as const
    for (const req of nonIdempotentRequests) {
      expect(canAutoRetryCommand(req.command)).toBe(false)
      const {adapter,sent,receive}=setup()
      try {
        const pending=adapter.command(req)
        expect(sent).toHaveLength(1)
        const rejected=expect(pending).rejects.toThrow('context-changed')
        receive({kind:'snapshot',version:1,epoch,revision:2,data:makeSnapshot(2)})
        await rejected
        expect(sent).toHaveLength(1)
      } finally {
        adapter.dispose()
      }
    }
  })

  it('白名单幂等命令在同代次 context-changed 后按上限自动重试，跨代次轮换不重试',async()=>{
    const {adapter,sent,receive}=setup()
    try {
      expect(canAutoRetryCommand('settings.refresh-models')).toBe(true)
      const p=adapter.command({command:'settings.refresh-models',payload:{}})
      expect(sent).toHaveLength(1)
      expect(sent[0].revision).toBe(1)

      // 第一次同代次快照推进触发自动重试
      receive({kind:'snapshot',version:1,epoch,revision:2,data:makeSnapshot(2)})
      await flushMicrotasks()
      expect(sent).toHaveLength(2)
      expect(sent[1].revision).toBe(2)

      receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:true,data:{accepted:true,command:'settings.refresh-models'}})
      await expect(p).resolves.toEqual({accepted:true,command:'settings.refresh-models'})

      // 连续 3 次同代次 context-changed 达到上限后停止重试
      const bounded=adapter.command({command:'nav.host',payload:{}})
      const boundedReject=expect(bounded).rejects.toThrow('context-changed')
      receive({kind:'snapshot',version:1,epoch,revision:3,data:makeSnapshot(3)})
      await flushMicrotasks()
      receive({kind:'snapshot',version:1,epoch,revision:4,data:makeSnapshot(4)})
      await flushMicrotasks()
      receive({kind:'snapshot',version:1,epoch,revision:5,data:makeSnapshot(5)})
      await boundedReject
      expect(sent.filter(m=>m.command==='nav.host')).toHaveLength(3)

      // 代次轮换（context-rotated）绝不自动重试
      const rotated=adapter.command({command:'host.load-earlier-messages',payload:{}})
      const rotatedReject=expect(rotated).rejects.toThrow('context-changed')
      receive({kind:'context-rotated',version:1,previousEpoch:epoch,epoch:'22222222-2222-4222-8222-222222222222',revision:5})
      await rotatedReject
      expect(sent.filter(m=>m.command==='host.load-earlier-messages')).toHaveLength(1)
    } finally {
      adapter.dispose()
    }
  })

  it('快速切换 library.select 会以 selection-superseded 围栏取消在途 preview / intro-review / cover',async()=>{
    const {adapter,sent,receive}=setup()
    const bookA={packageId:'book-a',packageVersion:'1',identity:'hash-a'}
    const bookB={packageId:'book-b',packageVersion:'1',identity:'hash-b'}
    try {
      // 先选中 A 并完成快照切换
      const selA=adapter.command({command:'library.select',payload:bookA})
      receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'library.select'}})
      receive({kind:'snapshot',version:1,epoch,revision:2,data:makeSnapshot(2)})
      await selA

      // 为 A 发出 preview、intro-review、cover 三个在途请求
      const previewA=adapter.previewLibrary(bookA)
      const introA=adapter.getIntroReview(bookA)
      const coverA=adapter.cover({package:bookA,action:'browse',index:0,ticket:''})
      await flushMicrotasks()
      expect(sent.map(m=>m.command)).toEqual(['library.select','library.preview','library.intro-review','library.cover'])

      const previewRejected=expect(previewA).rejects.toThrow('selection-superseded')
      const introRejected=expect(introA).rejects.toThrow('selection-superseded')
      const coverRejected=expect(coverA).rejects.toThrow('selection-superseded')

      // 用户迅速切换到 B，A 的所有在途请求必须立即被 selection-superseded 拒绝
      const selB=adapter.command({command:'library.select',payload:bookB})
      await Promise.all([previewRejected,introRejected,coverRejected])

      // 即使宿主晚到返回了 A 的结果，也不得污染或触发成功
      receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:true,data:{key:bookA,title:'A',playerCount:4,canStart:true,materialCount:1,synopsis:null,roles:[],phases:[]}})
      receive({version:1,requestId:sent[2].requestId,epoch,revision:2,ok:true,data:{key:bookA,synopsisText:'A',synopsisStatus:'confirmed',synopsisSources:[],roles:[]}})
      receive({version:1,requestId:sent[3].requestId,epoch,revision:2,ok:true,data:{key:bookA,external:false,coverUrl:null,accentColor:null,preview:null,ticket:null,index:0,count:0}})

      // 对已非当前选中的 A 发起新请求也立即被 selection-superseded 拒绝
      await expect(adapter.previewLibrary(bookA)).rejects.toThrow('selection-superseded')
      await expect(adapter.getIntroReview(bookA)).rejects.toThrow('selection-superseded')
      await expect(adapter.cover({package:bookA,action:'apply',index:0,ticket:'a'.repeat(32)})).rejects.toThrow('selection-superseded')

      // 完成 B 的选择，B 的请求正常通过
      const selBMsg=sent.find(m=>m.command==='library.select'&&m.requestId!==sent[0].requestId)!
      receive({version:1,requestId:selBMsg.requestId,epoch,revision:2,ok:true,data:{accepted:true,command:'library.select'}})
      receive({kind:'snapshot',version:1,epoch,revision:3,data:makeSnapshot(3)})
      await selB

      const coverB=adapter.cover({package:bookB,action:'browse',index:0,ticket:''})
      await flushMicrotasks()
      const coverBMsg=sent.at(-1)!
      expect(coverBMsg.command).toBe('library.cover')
      const coverBPayload={key:bookB,external:false,coverUrl:null,accentColor:'#112233',preview:null,ticket:null,index:0,count:0}
      receive({version:1,requestId:coverBMsg.requestId,epoch,revision:3,ok:true,data:coverBPayload})
      await expect(coverB).resolves.toEqual(coverBPayload)
    } finally {
      adapter.dispose()
    }
  })

  it('getIntroReview 在选中序列保持活跃时对瞬态 context-changed / host-rejected 最多重试 3 次，且不对 unsupported 报错重试',async()=>{
    const {adapter,sent,receive}=setup()
    const book={packageId:'pkg-intro',packageVersion:'1',identity:'hash-intro'}
    const reviewPayload={key:book,synopsisText:'简介',synopsisStatus:'confirmed' as const,synopsisSources:[],roles:[]}
    try {
      const p=adapter.getIntroReview(book)
      await flushMicrotasks()
      expect(sent).toHaveLength(1)

      // 第 1 次遇到同代次 context-changed -> 自动重试（第 2 次）
      receive({kind:'snapshot',version:1,epoch,revision:2,data:makeSnapshot(2)})
      await flushMicrotasks()
      expect(sent).toHaveLength(2)
      expect(sent[1].revision).toBe(2)

      // 第 2 次遇到瞬态 host-rejected（busy） -> 自动重试（第 3 次）
      receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:false,error:'host-busy'})
      await flushMicrotasks()
      expect(sent).toHaveLength(3)

      // 第 3 次成功
      receive({version:1,requestId:sent[2].requestId,epoch,revision:2,ok:true,data:reviewPayload})
      await expect(p).resolves.toEqual(reviewPayload)

      // 宿主明确返回 unsupported-command 或 invalid-command 时均不重试，立即洁净拒绝
      for (const hostError of ['unsupported-command', 'invalid-command']) {
        const beforeCount=sent.length
        const unsupported=adapter.getIntroReview(book)
        await flushMicrotasks()
        const unsupportedMsg=sent.at(-1)!
        receive({version:1,requestId:unsupportedMsg.requestId,epoch,revision:2,ok:false,error:hostError})
        try {
          await unsupported
          expect.unreachable('should reject')
        } catch (err: unknown) {
          expect(err).toBeInstanceOf(Error)
          expect((err as Error).message).toBe('host-rejected')
          expect(isUnsupportedHostError(err)).toBe(true)
        }
        expect(sent).toHaveLength(beforeCount+1)
      }
    } finally {
      adapter.dispose()
    }
  })

  it('并发 settings.* 与 window.zoom 命令严格按 FIFO 顺序串行执行，避免宿主 revision 冲突',async()=>{
    const {adapter,sent,receive}=setup()
    const order:string[]=[]
    try {
      const p1=adapter.command({command:'window.zoom',payload:{zoom:1.1}}).then(r=>{order.push('zoom-1.1');return r})
      const p2=adapter.command({command:'settings.save',payload:{modelId:'m1',voiceId:'v2',autoRead:true,lightTheme:false,zoom:1.1,contextTokens:32768}}).then(r=>{order.push('save');return r})
      const p3=adapter.command({command:'settings.preview-selected-voice',payload:{text:'v2'}}).then(r=>{order.push('preview');return r})
      const p4=adapter.command({command:'settings.check-diagnostics',payload:{}}).then(r=>{order.push('diag');return r})

      // 同一时刻只有队首命令发出
      expect(sent).toHaveLength(1)
      expect(sent[0].command).toBe('window.zoom')
      expect(sent[0].revision).toBe(1)

      // 第 1 条完成后宿主推送 revision=2 快照，第 2 条以 revision=2 发出
      receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'window.zoom'}})
      receive({kind:'snapshot',version:1,epoch,revision:2,data:makeSnapshot(2,{zoom:1.1})})
      await p1
      await Promise.resolve()
      expect(sent).toHaveLength(2)
      expect(sent[1].command).toBe('settings.save')
      expect(sent[1].revision).toBe(2)

      // 第 2 条失败也不阻塞第 3 条继续按序执行
      receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:false,error:'busy'})
      await expect(p2).rejects.toThrow('host-rejected')
      await Promise.resolve()
      expect(sent).toHaveLength(3)
      expect(sent[2].command).toBe('settings.preview-selected-voice')
      expect(sent[2].revision).toBe(2)

      receive({version:1,requestId:sent[2].requestId,epoch,revision:2,ok:true,data:{accepted:true,command:'settings.preview-selected-voice'}})
      await p3
      await Promise.resolve()
      expect(sent).toHaveLength(4)
      expect(sent[3].command).toBe('settings.check-diagnostics')

      receive({version:1,requestId:sent[3].requestId,epoch,revision:2,ok:true,data:{accepted:true,command:'settings.check-diagnostics'}})
      await p4
      expect(order).toEqual(['zoom-1.1','preview','diag'])
    } finally {
      adapter.dispose()
    }
  })

  it('checkMineruReadiness 支持实时宿主探测，并在旧宿主不支持探测命令时诚实降级而不伪造可用',async()=>{
    const {adapter,sent,receive}=setup()
    try {
      // 1. 宿主支持实时探测
      const livePromise=adapter.checkMineruReadiness()
      expect(sent).toHaveLength(1)
      expect(sent[0].command).toBe('settings.check-mineru')
      receive({
        version:1,
        requestId:sent[0].requestId,
        epoch,
        revision:1,
        ok:true,
        data:{
          available:true,
          status:'ok',
          errorCode:'OK',
          summary:'MinerU 4.0.1 实时探测通过',
          executablePath:'C:\\tools\\mineru.exe',
          elapsedMs:25,
        },
      })
      await expect(livePromise).resolves.toEqual({
        status:'ready',
        available:true,
        verified:true,
        source:'live',
        supported:true,
        summary:'MinerU 4.0.1 实时探测通过',
        detail:undefined,
        errorCode:'OK',
        executablePath:'C:\\tools\\mineru.exe',
        ocrPythonPath:null,
        elapsedMs:25,
      })

      // 2. 旧宿主缺少探测命令且仅有路径配置时，不得伪造 available: true
      receive({
        kind:'snapshot',
        version:1,
        epoch,
        revision:2,
        data:makeSnapshot(2,{mineruExecutable:'C:\\tools\\mineru.exe',ocrPythonPath:'C:\\py\\python.exe'}),
      })
      const unsupportedPromise=adapter.checkMineruReadiness()
      expect(sent).toHaveLength(2)
      receive({version:1,requestId:sent[1].requestId,epoch,revision:2,ok:false,error:'unsupported-command'})
      await expect(unsupportedPromise).resolves.toMatchObject({
        status:'unverified',
        available:null,
        verified:false,
        source:'unverified',
        supported:false,
        executablePath:'C:\\tools\\mineru.exe',
        ocrPythonPath:'C:\\py\\python.exe',
      })

      // 3. 旧宿主返回 unknown-command / invalid-command 且快照带缓存 mineruAvailable 时，诚实返回 cached + verified: false
      receive({
        kind:'snapshot',
        version:1,
        epoch,
        revision:3,
        data:makeSnapshot(3,{mineruAvailable:true,mineruExecutable:'C:\\tools\\mineru.exe',ocrPythonPath:'C:\\py\\python.exe'}),
      })
      const cachedPromise=adapter.checkMineruReadiness()
      expect(sent).toHaveLength(3)
      receive({version:1,requestId:sent[2].requestId,epoch,revision:3,ok:false,error:'unknown-command'})
      await expect(cachedPromise).resolves.toMatchObject({
        status:'ready',
        available:true,
        verified:false,
        source:'cached',
        supported:false,
      })

      // 4. 真实 C# 宿主对未实现命令返回 invalid-command 时同样触发诚实降级
      const invalidCmdPromise=adapter.checkMineruReadiness()
      expect(sent).toHaveLength(4)
      receive({version:1,requestId:sent[3].requestId,epoch,revision:3,ok:false,error:'invalid-command'})
      await expect(invalidCmdPromise).resolves.toMatchObject({
        status:'ready',
        available:true,
        verified:false,
        source:'cached',
        supported:false,
        executablePath:'C:\\tools\\mineru.exe',
        ocrPythonPath:'C:\\py\\python.exe',
      })

      // 5. 实时探测显式返回 executablePath: null 时不得回退到旧快照缓存路径，而省略 ocrPythonPath 时仍可回退到快照路径
      const explicitNullPromise=adapter.checkMineruReadiness()
      expect(sent).toHaveLength(5)
      receive({
        version:1,
        requestId:sent[4].requestId,
        epoch,
        revision:3,
        ok:true,
        data:{
          available:false,
          status:'warn',
          errorCode:'MINERU_CLEARED',
          summary:'未配置 MinerU',
          executablePath:null,
        },
      })
      await expect(explicitNullPromise).resolves.toMatchObject({
        status:'unavailable',
        available:false,
        verified:true,
        source:'live',
        supported:true,
        executablePath:null,
        ocrPythonPath:'C:\\py\\python.exe',
      })
    } finally {
      adapter.dispose()
    }
  })

  it('保留 32 个在途请求上限保护（含 settings.* / window.zoom 排队请求）',async()=>{
    const {adapter}=setup()
    try {
      const pending=Array.from({length:32},()=>adapter.listLibrary())
      await expect(adapter.listLibrary()).rejects.toThrow('capacity')
      await expect(adapter.command({command:'window.zoom',payload:{zoom:1.1}})).rejects.toThrow('capacity')
      adapter.dispose()
      await Promise.allSettled(pending)
    } finally {
      adapter.dispose()
    }

    // settings.* / window.zoom 并发入队同样受 32 上限约束，队满后拒绝并在排空后恢复
    const q=setup()
    try {
      const queued=Array.from({length:32},(_,i)=>
        i%2===0
          ? q.adapter.command({command:'window.zoom',payload:{zoom:1+i*0.01}})
          : q.adapter.command({command:'settings.check-diagnostics',payload:{}}),
      )
      expect(q.sent).toHaveLength(1)
      await expect(q.adapter.command({command:'window.zoom',payload:{zoom:1.5}})).rejects.toThrow('capacity')
      await expect(q.adapter.listLibrary()).rejects.toThrow('capacity')

      // 依次响应所有 32 个排队命令，验证队列排空且后续请求恢复可用
      for (let i=0;i<32;i++) {
        await flushMicrotasks()
        const msg=q.sent[i]
        expect(msg).toBeDefined()
        q.receive({version:1,requestId:msg.requestId,epoch,revision:1,ok:true,data:{accepted:true,command:msg.command}})
      }
      await expect(Promise.all(queued)).resolves.toHaveLength(32)

      const afterDrain=q.adapter.command({command:'window.zoom',payload:{zoom:1.25}})
      await flushMicrotasks()
      const lastMsg=q.sent.at(-1)!
      expect(lastMsg.command).toBe('window.zoom')
      q.receive({version:1,requestId:lastMsg.requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'window.zoom'}})
      await expect(afterDrain).resolves.toEqual({accepted:true,command:'window.zoom'})
    } finally {
      q.adapter.dispose()
    }
  })

  it('兼容并校验 v3 原件扩展字段（previewAudioUrl、groupName、handbookSources、truthSources、roleBookSources）',async()=>{
    const {adapter,sent,receive}=setup()
    const book={packageId:'pkg-v3',packageVersion:'1.0',identity:'a'.repeat(64)}
    try {
      const previewPromise=adapter.previewLibrary(book)
      await flushMicrotasks()
      receive({
        version:1,
        requestId:sent[0].requestId,
        epoch,
        revision:1,
        ok:true,
        data:{
          key:book,
          title:'扩展测试剧本',
          playerCount:6,
          canStart:true,
          materialCount:3,
          synopsis:'公开简介',
          roles:[{name:'甲',description:'甲简介'}],
          phases:[{title:'开场'}],
          bgmSummary:{
            tracks:[
              {order:1,title:'有效曲',artist:'乐师',matchedAudioPath:'audio/a.mp3',previewAudioUrl:'/audio/library/pkg-v3/'+'a'.repeat(64)+'/1',usedInPhases:['开场'],isUnused:false},
              {order:2,title:'缺音频曲',artist:null,matchedAudioPath:null,previewAudioUrl:null,usedInPhases:[],isUnused:true},
            ],
            unmatchedTrackTitles:['缺音频曲'],
          },
        },
      })
      const previewResult=await previewPromise
      expect(previewResult.bgmSummary?.tracks[0].previewAudioUrl).toBe('/audio/library/pkg-v3/'+'a'.repeat(64)+'/1')
      expect(previewResult.bgmSummary?.tracks[1].previewAudioUrl).toBeNull()

      // 非 /audio/library/ 前缀的试听地址必须被 fail-closed 拒绝
      const badPreviewPromise=adapter.previewLibrary(book)
      await flushMicrotasks()
      receive({
        version:1,
        requestId:sent[1].requestId,
        epoch,
        revision:1,
        ok:true,
        data:{
          key:book,
          title:'扩展测试剧本',
          playerCount:6,
          canStart:true,
          materialCount:3,
          synopsis:'公开简介',
          roles:[{name:'甲',description:'甲简介'}],
          phases:[{title:'开场'}],
          bgmSummary:{
            tracks:[
              {order:1,title:'非法外链曲',artist:null,matchedAudioPath:'audio/b.mp3',previewAudioUrl:'https://evil.example/b.mp3',usedInPhases:[],isUnused:true},
            ],
            unmatchedTrackTitles:[],
          },
        },
      })
      await expect(badPreviewPromise).rejects.toThrow('invalid-response')

      const introPromise=adapter.getIntroReview(book)
      await flushMicrotasks()
      receive({
        version:1,
        requestId:sent[2].requestId,
        epoch,
        revision:1,
        ok:true,
        data:{
          key:book,
          synopsisText:'公开简介',
          synopsisStatus:'confirmed',
          synopsisSources:[{fileId:'f-syn',fileName:'手册.pdf',pageNumber:1}],
          handbookSources:[{fileId:'f-hb',fileName:'组织者手册.pdf',pageNumber:1},{fileId:'f-hb',fileName:'组织者手册.pdf',pageNumber:2}],
          truthSources:[{fileId:'f-tr',fileName:'真相手册.pdf',pageNumber:1}],
          roleBookSources:[{fileId:'f-rb',fileName:'甲角色本.pdf',pageNumber:1,groupName:'甲'}],
          clueSources:[{fileId:'f-cl',fileName:'线索卡.pdf',pageNumber:1,groupName:'第一轮搜证'}],
          roles:[{roleId:'r1',displayName:'甲',description:'甲简介',status:'confirmed',imageUrl:null,sources:[]}],
        },
      })
      const introResult=await introPromise
      expect(introResult.handbookSources).toHaveLength(2)
      expect(introResult.truthSources).toHaveLength(1)
      expect(introResult.roleBookSources?.[0].groupName).toBe('甲')
      expect(introResult.clueSources?.[0].groupName).toBe('第一轮搜证')
    } finally {
      adapter.dispose()
    }
  })
})
