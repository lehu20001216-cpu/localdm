import { describe, expect, it } from 'vitest'
import {
  deriveFallbackMineruReadiness,
  getCommandRetrySafety,
  isEmptyCommand,
  isIdempotentRetrySafeCommand,
  isMineruReadinessProbeData,
  isSerializedSettingsOrZoomCommand,
  isShellSnapshot,
} from './pc-shell-contract'
import { WebView2Adapter } from './webview2-adapter'
import type { PcTransport } from './webview2-adapter'

const epoch='11111111-1111-4111-8111-111111111111'
const snapshot={
  page:'host',
  session:{hasSession:true,sessionId:'synthetic',revision:1,state:'Running',label:'进行中',title:'合成项目',phaseTitle:'测试环节',guidance:'',status:'',statusIsSuccess:true,phases:[],conditions:[],pendingMaterials:[],releasedMaterials:[],revealedText:null,restartWarning:null,actions:[]},
  host:{isBusy:false,isGenerating:false,isSpeaking:false,canSend:true,dictationAvailable:false,isListening:false,dictationHint:'',inputText:'',status:'',contextUsage:'',pendingCorrection:null,messages:[],actions:[],dictationPartial:'',dictationLevel:0,dictationProcessing:false},
  setup:{modelId:'',voiceId:'',autoRead:false,lightTheme:true,zoom:1,contextTokens:32768,busy:false,discovering:false,status:'',models:[{id:'claude/sonnet-5.5',provider:'Claude CLI',label:'候选模型',availability:'Unverified',supportedReasoningEfforts:[]}],voices:[],chatWidth:'Standard',mineruExecutable:'',ocrPythonPath:'',hostPrompt:'固定模板',flowPrompt:'固定模板',canExportLogs:false},
  wizard:null,tablet:null
}
describe('生产宿主快照契约',()=>{
  it('P3 只接收摘要，不收路径、URL、非法主题或任何附加原始图片',()=>{
    const check = (art: Record<string, unknown>) => isShellSnapshot({...snapshot, session:{...snapshot.session,...art}})
    expect(check({publicCoverHash:'a'.repeat(64)})).toBe(true)
    for (const publicCoverHash of ['../asset','file:///denied','https://example.invalid/art','a'.repeat(63),42])
      expect(check({publicCoverHash})).toBe(false)
    expect(check({publicCoverHash:'a'.repeat(64),coverUrl:'original'})).toBe(false)
    expect(check({paletteOverrides:{dark:{css:'unsafe'},light:{}}})).toBe(false)
  })
  it('接受当前完整宿主快照，并拒绝未知字段和错误类型',()=>{
    expect(isShellSnapshot(snapshot)).toBe(true)
    expect(isShellSnapshot({...snapshot,setup:{...snapshot.setup,mineruAvailable:true}})).toBe(true)
    expect(isShellSnapshot({...snapshot,setup:{...snapshot.setup,mineruAvailable:'yes'}})).toBe(false)
    expect(isShellSnapshot({...snapshot,setup:{...snapshot.setup,models:[{...snapshot.setup.models[0],supportedReasoningEfforts:null}]}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,submissionProgress:[{submissionId:'s1',title:'秘密抉择',submittedCount:2,requiredCount:2,allCollected:true,revealed:false,unlockMaterialIds:['M1']}]}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,submissionProgress:[{submissionId:'s1',title:'秘密抉择',submittedCount:'2',requiredCount:2,allCollected:true,revealed:false,unlockMaterialIds:['M1']}]}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,submissionProgress:[{submissionId:'s1',title:'简答',submittedCount:1,requiredCount:1,allCollected:true,revealed:true,unlockMaterialIds:[],textAnswers:[{roleIndex:0,answer:'回答'}]}]}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,roleIds:['小野可可'],privateClueCards:[{cardId:'c1',label:'卡1',groupName:'搜索结果',recipientRoleId:null}],privateClueReceipts:[{roleId:'小野可可',cardId:'c1',label:'卡1',phaseId:'step-1.5'}]}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,privateClueCards:[{cardId:'c1',label:123,groupName:'搜索结果'}]}})).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,countdownStatus:'倒计时 04:59'}})).toBe(true)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,countdownStatus:5}})).toBe(false)
    expect(isShellSnapshot({...snapshot,tablet:{running:true,summary:'1 / 2',status:'ok',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:['甲'],addresses:[],selectedAddress:null,roles:[],grantStatus:''}})).toBe(true)
    expect(isShellSnapshot({...snapshot,tablet:{running:true,summary:'1 / 2',status:'ok',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:['甲'],addresses:['http://192.168.1.101:5188/'],selectedAddress:'http://192.168.1.101:5188/',roles:[],grantStatus:'',adminCount:0,qrCodeDataUrl:'data:image/png;base64,iVBORw0KGgo='}})).toBe(true)
    expect(isShellSnapshot({...snapshot,tablet:{running:true,summary:'1 / 2',status:'ok',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:['甲'],addresses:['http://192.168.1.101:5188/'],selectedAddress:'http://192.168.1.101:5188/',roles:[],grantStatus:'',adminCount:1,qrCodeDataUrl:'data:image/png;base64,iVBORw0KGgo=',devices:[{id:'d1',label:'平板 1',roleName:'甲',admin:true,online:true}]}})).toBe(true)
    expect(isShellSnapshot({...snapshot,tablet:{running:true,summary:'1 / 2',status:'ok',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:['甲'],addresses:[],selectedAddress:null,roles:[],grantStatus:'',qrCodeDataUrl:null}})).toBe(true)
    expect(isShellSnapshot({...snapshot,tablet:{running:true,summary:'1 / 2',status:'ok',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:['甲'],addresses:[],selectedAddress:null,roles:[],grantStatus:'',qrCodeDataUrl:'http://evil'}})).toBe(false)
    const withDictation={...snapshot,setup:{...snapshot.setup,dictationAvailable:true,dictationMode:'PushToTalk',dictationVadSilenceMs:1200,dictationDevice:'USB Mic',microphones:['系统默认','USB Mic'],micTesting:true,micLevel:42.5}}
    expect(isShellSnapshot(withDictation)).toBe(true)
    expect(isShellSnapshot({...withDictation,setup:{...withDictation.setup,dictationMode:'Invalid'}})).toBe(false)
    expect(isShellSnapshot({...withDictation,setup:{...withDictation.setup,dictationVadSilenceMs:200}})).toBe(false)
    expect(isShellSnapshot({...withDictation,setup:{...withDictation.setup,micLevel:101}})).toBe(false)
    expect(isShellSnapshot({...snapshot,setup:{...snapshot.setup,unexpected:true}})).toBe(false)
    expect(isShellSnapshot({...snapshot,setup:{...snapshot.setup,chatWidth:'unknown'}})).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,dictationLevel:2}})).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,currentBgmId:'bgm-1-continue',currentBgmName:'雨夜低语',bgmMuted:true,bgmPaused:true,bgmVolume:45,bgmTracks:[{id:'bgm-1-continue',title:'雨夜低语',phaseTitle:'第一幕'}],scriptedPerformanceActive:true,canReplayScript:false,canSkipScript:true,canToggleBgmMute:true,speakingMessageId:'m1'}})).toBe(true)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,speakingMessageId:null}})).toBe(true)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,speakingMessageId:123}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,phaseElapsedSeconds:90}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,phaseElapsedSeconds:-1}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,sessionElapsedBaseSeconds:120,sessionClockRunning:true,sessionActiveSinceUtc:'2026-12-16T10:00:00.000Z',phaseClockBaseElapsedSeconds:60}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,sessionElapsedBaseSeconds:120,sessionClockRunning:false,sessionActiveSinceUtc:null,phaseClockBaseElapsedSeconds:60}})).toBe(true)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,sessionElapsedBaseSeconds:-1}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,sessionClockRunning:'yes'}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,sessionActiveSinceUtc:'not-a-date'}})).toBe(false)
    expect(isShellSnapshot({...snapshot,session:{...snapshot.session,phaseClockBaseElapsedSeconds:-5}})).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,bgmMuted:'yes'}})).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,bgmVolume:101}})).toBe(false)
    const withMessage=(msg:unknown)=>({...snapshot,host:{...snapshot.host,messages:[msg]}})
    const baseMessage={id:'m1',author:'主持',text:'先说一句',speechState:'Ready',speechNote:'',canReplay:true}
    // 宿主对没有声音的消息会序列化 audio: null；不能因此把整份快照判成非法。
    expect(isShellSnapshot(withMessage({...baseMessage,audio:null}))).toBe(true)
    expect(isShellSnapshot(withMessage({...baseMessage,audio:null,isError:false}))).toBe(true)
    expect(isShellSnapshot(withMessage({...baseMessage,phaseTitle:'第一轮搜证'}))).toBe(true)
    expect(isShellSnapshot(withMessage({...baseMessage,phaseTitle:123}))).toBe(false)
    expect(isShellSnapshot(withMessage({...baseMessage,audio:{kind:'replay',label:'主持语音',url:'',durationSeconds:0}}))).toBe(true)
    expect(isShellSnapshot(withMessage({...baseMessage,audio:{kind:'recording',label:'甲 的原声',url:'/audio/recording/rec-1',durationSeconds:13}}))).toBe(true)
    expect(isShellSnapshot(withMessage({...baseMessage,audio:{kind:'bogus',label:'甲 的原声',url:'/audio/recording/rec-1',durationSeconds:13}}))).toBe(false)
    expect(isShellSnapshot(withMessage({...baseMessage,audio:{kind:'recording',label:'甲 的原声',url:'/audio/recording/rec-1'}}))).toBe(false)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,dictationClip:{id:'clip-1',url:'/audio/dictation/clip-1',durationSeconds:7}}})).toBe(true)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,dictationClip:null}})).toBe(true)
    expect(isShellSnapshot({...snapshot,host:{...snapshot.host,dictationClip:{id:'clip-1',url:'/audio/dictation/clip-1',durationSeconds:'7'}}})).toBe(false)
    expect(isEmptyCommand('host.request-hint')).toBe(false)
    expect(isEmptyCommand('host.countdown-reduce')).toBe(false)
    expect(isEmptyCommand('host.export-log')).toBe(true)
    expect(isEmptyCommand('host.toggle-bgm')).toBe(true)
    expect(isEmptyCommand('host.toggle-bgm-play')).toBe(true)
    expect(isEmptyCommand('host.replay-script')).toBe(true)
    expect(isEmptyCommand('host.skip-script')).toBe(true)
  })
  it('接收当前宿主快照后发布真实主持状态',()=>{
    let receive:(data:unknown)=>void=()=>{}
    const transport:PcTransport={send:()=>{},subscribe:listener=>{receive=listener;return()=>{}}}
    const adapter=new WebView2Adapter(transport,{epoch,revision:1})
    try{
      receive({kind:'snapshot',version:1,epoch,revision:1,data:snapshot})
      expect(adapter.getShellState()).toEqual(snapshot)
      receive({kind:'snapshot',version:1,epoch,revision:2,data:{...snapshot,setup:{...snapshot.setup,unexpected:true}}})
      expect(adapter.getShellState()).toEqual(snapshot)
    }finally{adapter.dispose()}
  })
})

it('只接受白名单座位字段及缩略图摘要',()=>{
  const seat = {roleId:'r2',name:'乙',image:'a'.repeat(64),joined:false,holding:true,device:null,admin:false,online:false}
  const tablet = {running:true,summary:'0 / 1',status:'',error:null,localUrl:'',joinedRoles:[],addresses:[],
    selectedAddress:null,roles:[],grantStatus:'',seats:[seat]}
  expect(isShellSnapshot({...snapshot,tablet})).toBe(true)
  expect(isShellSnapshot({...snapshot,tablet:{...tablet,seats:[{...seat,image:'file:///secret'}]}})).toBe(false)
  expect(isShellSnapshot({...snapshot,tablet:{...tablet,seats:[{...seat,roleBook:'secret'}]}})).toBe(false)
})

it('严格校验可选的 tablet.addressItems 结构化网卡元数据并兼容缺省快照',()=>{
  const baseTablet = {
    running:true,summary:'0 / 2',status:'已开',error:null,localUrl:'http://127.0.0.1:5188/',joinedRoles:[],
    addresses:['http://10.0.12.8:5189/','http://192.168.56.1:5189/'],selectedAddress:'http://10.0.12.8:5189/',roles:[],grantStatus:'',
  }
  const validItems = [
    {url:'http://10.0.12.8:5189/',kind:'wifi',adapterName:'Intel(R) Wi-Fi 6E AX211',hasGateway:true,rank:0,recommended:true},
    {url:'http://192.168.56.1:5189/',kind:'virtual',adapterName:'VirtualBox Host-Only',hasGateway:false,rank:1,recommended:false},
  ]
  expect(isShellSnapshot({...snapshot,tablet:baseTablet})).toBe(true)
  expect(isShellSnapshot({...snapshot,tablet:{...baseTablet,addressItems:null}})).toBe(true)
  expect(isShellSnapshot({...snapshot,tablet:{...baseTablet,addressItems:validItems}})).toBe(true)
  expect(isShellSnapshot({...snapshot,tablet:{...baseTablet,addressItems:[{...validItems[0],kind:'bluetooth'}]}})).toBe(false)
  expect(isShellSnapshot({...snapshot,tablet:{...baseTablet,addressItems:[{...validItems[0],rank:-1}]}})).toBe(false)
  expect(isShellSnapshot({...snapshot,tablet:{...baseTablet,addressItems:[{...validItems[0],extra:'bad'}]}})).toBe(false)
})

it('校验可选的 session.checkpointGateBlocked 布尔字段并保持缺省兼容',()=>{
  expect(isShellSnapshot(snapshot)).toBe(true)
  expect(isShellSnapshot({...snapshot,session:{...snapshot.session,checkpointGateBlocked:true}})).toBe(true)
  expect(isShellSnapshot({...snapshot,session:{...snapshot.session,checkpointGateBlocked:false}})).toBe(true)
  expect(isShellSnapshot({...snapshot,session:{...snapshot.session,checkpointGateBlocked:'yes'}})).toBe(false)
})

it('严格校验 v3 导入向导扩展字段与 /wizard-image/<64-hex> 令牌图片路径',()=>{
  const validImg = `/wizard-image/${'a'.repeat(64)}`
  const baseWizard = {
    step: 'Done',
    label: '完成',
    folderSelected: true,
    title: '合成剧本',
    playerCount: 6,
    status: '',
    progress: '100%',
    readiness: '',
    busy: false,
    groups: [{ name: '角色本', pageCount: 12, kind: 'Role', options: [{ value: 'Role', label: '角色本' }], imageUrl: validImg, note: '12 页' }],
    flow: [{ title: '第一幕', kind: 'Read', hint: '先读本', editable: true, conditions: '', conditionsRemoved: false, materials: [], options: [{ value: 'Read', label: '读本' }], canDelete: true, sourceRef: '手册.pdf 第 1 页', sourceImageUrl: validImg }],
    layers: [],
    draftPages: [],
    hasBlankFiles: false,
    blankFilesConfirmed: true,
    publicLayerReviewConfirmed: true,
    cards: [{
      name: '线索一',
      requiresGrant: true,
      flipped: false,
      roles: ['甲'],
      sheets: [{
        name: '卡版 1',
        rows: 2,
        columns: 2,
        mirrored: false,
        hasFace: true,
        imageUrl: validImg,
        cells: [{ label: '卡 1', present: true, recipient: '甲', imageUrl: validImg }],
      }],
    }],
    rolePosters: [{ relativePath: 'posters/a.png', fileName: 'a.png', assignedRoleId: '甲', roleOptions: ['甲'], imageUrl: validImg }],
    donePages: 12,
    totalPages: 12,
    estimatedRemaining: null,
    failedPagesText: null,
    previewPages: [{ id: 'p-1', label: '角色本 · 第 1 页', imageUrl: validImg, now: true }],
    builtBook: {
      packageId: 'pkg-1',
      packageVersion: '1.0.0',
      identity: 'id-1',
      title: '合成剧本',
      playerCount: 6,
      coverUrl: validImg,
      tone: '#b8945e',
      canStart: true,
      lacks: [],
      note: '6 人 · 已就绪',
    },
    actions: [],
  }
  expect(isShellSnapshot({ ...snapshot, page: 'wizard', wizard: baseWizard })).toBe(true)
  expect(isShellSnapshot({ ...snapshot, page: 'wizard', wizard: { ...baseWizard, groups: [{ ...baseWizard.groups[0], imageUrl: 'file:///secret.png' }] } })).toBe(false)
  expect(isShellSnapshot({ ...snapshot, page: 'wizard', wizard: { ...baseWizard, flow: [{ ...baseWizard.flow[0], sourceImageUrl: '/wizard-image/not-hex' }] } })).toBe(false)
  expect(isShellSnapshot({ ...snapshot, page: 'wizard', wizard: { ...baseWizard, previewPages: [{ id: 'p-1', label: 'p1', imageUrl: 'https://evil.invalid/a.png' }] } })).toBe(false)
  expect(isShellSnapshot({ ...snapshot, page: 'wizard', wizard: { ...baseWizard, donePages: -1 } })).toBe(false)
})

describe('命令重试安全分类、设置串行判定与 MinerU 探测契约',()=>{
  it('显式白名单仅允许只读或幂等刷新命令自动重试，变更类命令一律归为非幂等',()=>{
    for (const cmd of [
      'state.get','nav.library','nav.host','nav.settings','host.load-earlier-messages',
      'library.list','library.preview','library.intro-review','library.preview-source',
      'settings.refresh-models','settings.refresh-enrollment','settings.check-voices',
      'settings.check-updates','settings.refresh-microphones','settings.check-diagnostics',
      'settings.check-mineru',
    ]) {
      expect(isIdempotentRetrySafeCommand(cmd)).toBe(true)
      expect(getCommandRetrySafety(cmd)).toBe('safe-idempotent')
    }
    for (const cmd of [
      'session.advance','session.revert','session.start','session.complete','session.restart',
      'session.confirm-restart','session.send-private-clue','session.reveal-submission',
      'host.send','host.request-hint','host.toggle-bgm','voice.toggle','voice.cancel',
      'settings.save','settings.theme','settings.preview-voice','settings.preview-selected-voice',
      'window.zoom','library.select','library.open','library.cover','library.confirm-intro',
      'wizard.build','tablet.toggle',
    ]) {
      expect(isIdempotentRetrySafeCommand(cmd)).toBe(false)
      expect(getCommandRetrySafety(cmd)).toBe('non-idempotent')
    }
    expect(isEmptyCommand('settings.check-mineru')).toBe(true)
  })

  it('将 settings.*、window.zoom 与 host.set-bgm-volume 识别为需串行 FIFO 执行的命令',async ()=>{
    expect(isSerializedSettingsOrZoomCommand('settings.save')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('settings.check-diagnostics')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('settings.check-mineru')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('window.zoom')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('host.set-bgm-volume')).toBe(true)
    expect(isSerializedSettingsOrZoomCommand('window.minimize')).toBe(false)
    expect(isSerializedSettingsOrZoomCommand('host.send')).toBe(false)
    expect(isSerializedSettingsOrZoomCommand('session.advance')).toBe(false)

    let receive:(data:unknown)=>void=()=>{}
    const sent:Array<{requestId:string;command:string;payload:unknown}>=[]
    const transport:PcTransport={
      send:msg=>{sent.push({requestId:msg.requestId,command:msg.command,payload:msg.payload})},
      subscribe:listener=>{receive=listener;return()=>{}},
    }
    const adapter=new WebView2Adapter(transport,{epoch,revision:1})
    try{
      const p1=adapter.command({command:'host.set-bgm-volume',payload:{volume:20}})
      const p2=adapter.command({command:'host.set-bgm-volume',payload:{volume:80}})
      expect(sent).toHaveLength(1)
      expect(sent[0].payload).toEqual({volume:20})
      receive({version:1,requestId:sent[0].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'host.set-bgm-volume'}})
      await p1
      expect(sent).toHaveLength(2)
      expect(sent[1].payload).toEqual({volume:80})
      receive({version:1,requestId:sent[1].requestId,epoch,revision:1,ok:true,data:{accepted:true,command:'host.set-bgm-volume'}})
      await p2
    }finally{adapter.dispose()}
  })

  it('严格校验 MinerU 实时探测载荷，并诚实降级未验证状态而不伪造可用',()=>{
    expect(isMineruReadinessProbeData({ available: true })).toBe(true)
    expect(isMineruReadinessProbeData({
      available: false,
      status: 'warn',
      errorCode: 'MINERU_MISSING',
      summary: '未找到 MinerU',
      detail: '请检查路径',
      executablePath: null,
      ocrPythonPath: '/usr/bin/python3',
      elapsedMs: 42,
    })).toBe(true)
    expect(isMineruReadinessProbeData({ available: 'yes' })).toBe(false)
    expect(isMineruReadinessProbeData({ available: true, extraField: 1 })).toBe(false)

    // 仅有可执行路径字符串时绝不能伪造为可用或已验证
    const unverified = deriveFallbackMineruReadiness({
      mineruExecutable: 'C:\\tools\\mineru.exe',
      ocrPythonPath: 'C:\\Python312\\python.exe',
    })
    expect(unverified).toMatchObject({
      status: 'unverified',
      available: null,
      verified: false,
      source: 'unverified',
      supported: false,
      executablePath: 'C:\\tools\\mineru.exe',
      ocrPythonPath: 'C:\\Python312\\python.exe',
    })

    // 有快照布尔缓存时明确标注 cached + verified: false
    const cachedBool = deriveFallbackMineruReadiness({
      mineruAvailable: true,
      mineruExecutable: 'C:\\tools\\mineru.exe',
    })
    expect(cachedBool).toMatchObject({
      status: 'ready',
      available: true,
      verified: false,
      source: 'cached',
      supported: false,
    })

    // 有诊断缓存时明确标注 cached + verified: false
    const cachedDiag = deriveFallbackMineruReadiness({
      diagnostics: {
        checking: false,
        mineru: { status: 'error', errorCode: 'MISSING', summary: '缺失依赖', detail: '缺包', elapsedMs: 18 },
      },
    })
    expect(cachedDiag).toMatchObject({
      status: 'unavailable',
      available: false,
      verified: false,
      source: 'cached',
      supported: false,
      errorCode: 'MISSING',
      summary: '缺失依赖',
      elapsedMs: 18,
    })

    // diagnostics.mineru.status === 'idle' 表示尚未执行诊断，不应误报为 unavailable
    const idleWithoutBool = deriveFallbackMineruReadiness({
      mineruExecutable: 'C:\\tools\\mineru.exe',
      diagnostics: {
        checking: false,
        mineru: { status: 'idle', errorCode: '', summary: '未检测', detail: '', elapsedMs: 0 },
      },
    })
    expect(idleWithoutBool).toMatchObject({
      status: 'unverified',
      available: null,
      verified: false,
      source: 'unverified',
      supported: false,
      executablePath: 'C:\\tools\\mineru.exe',
    })

    const idleWithBool = deriveFallbackMineruReadiness({
      mineruAvailable: true,
      mineruExecutable: 'C:\\tools\\mineru.exe',
      diagnostics: {
        checking: false,
        mineru: { status: 'idle', errorCode: '', summary: '未检测', detail: '', elapsedMs: 0 },
      },
    })
    expect(idleWithBool).toMatchObject({
      status: 'ready',
      available: true,
      verified: false,
      source: 'cached',
      supported: false,
      executablePath: 'C:\\tools\\mineru.exe',
    })
  })

  it('严格校验可选的 tablet.takeoverPin 与 tablet.firewall 字段并拒收非法状态', () => {
    const baseTablet = {
      running: true,
      summary: '1 / 4',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: ['甲'],
      addresses: ['http://192.168.1.10:5188/'],
      selectedAddress: 'http://192.168.1.10:5188/',
      roles: [],
      grantStatus: '',
    }
    const takeoverPin = {
      activePin: '482910',
      countdown: '02:58',
      statusText: '接管码已生效，剩余 02:58（剩余尝试 5 次）。',
      isActive: true,
      isLockedOut: false,
      remainingAttempts: 5,
    }
    const firewall = {
      state: 'BlockedOrMissing',
      statusText: '未检测到端口 5188 的防火墙放行规则',
      hintText: '点击一键放行端口',
      commandText: 'netsh advfirewall firewall add rule name="LocalDm Tablet (TCP 5188)" dir=in action=allow protocol=TCP localport=5188 profile=private,domain',
      isBusy: false,
      canConfigure: true,
    }
    expect(isShellSnapshot({ ...snapshot, tablet: { ...baseTablet, takeoverPin, firewall } })).toBe(true)
    expect(isShellSnapshot({ ...snapshot, tablet: { ...baseTablet, takeoverPin: null, firewall: null } })).toBe(true)
    expect(isShellSnapshot({ ...snapshot, tablet: { ...baseTablet, takeoverPin: { ...takeoverPin, remainingAttempts: -1 } } })).toBe(false)
    expect(isShellSnapshot({ ...snapshot, tablet: { ...baseTablet, firewall: { ...firewall, state: 'BogusState' } } })).toBe(false)
    expect(isShellSnapshot({ ...snapshot, tablet: { ...baseTablet, firewall: { ...firewall, extra: true } } })).toBe(false)
  })
})
