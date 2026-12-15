import { describe, expect, it } from 'vitest'
import { isShellSnapshot } from './pc-shell-contract'

const envelope = {
  page:'host',
  session:{
    hasSession:true, sessionId:'probe', revision:1, state:'Prepared', label:'', title:'', phaseTitle:'',
    guidance:'', status:'', statusIsSuccess:true, phases:[], conditions:[], pendingMaterials:[],
    releasedMaterials:[], revealedText:null, restartWarning:null, actions:[],
  },
  host:{
    isBusy:false, isGenerating:false, isSpeaking:false, canSend:false, dictationAvailable:false,
    isListening:false, dictationHint:'', inputText:'', status:'', contextUsage:'', pendingCorrection:null,
    messages:[], actions:[],
  },
  setup:{
    modelId:'', voiceId:'', autoRead:false, lightTheme:false, zoom:1, contextTokens:32768,
    busy:false, discovering:false, status:'', models:[], voices:[],
  },
  wizard:null,
  tablet:{
    running:true, summary:'', status:'', error:null, localUrl:'', joinedRoles:[], addresses:[],
    selectedAddress:null, roles:[], grantStatus:'',
  },
}
const seat={roleId:'r', name:'一号位', image:null, joined:false, holding:false, device:null, admin:false, online:false}
function withSeat(additions: Record<string,unknown>) {
  return {...envelope,tablet:{...envelope.tablet,seats:[{...seat,...additions}]}}
}
describe('桌面入座宿主快照兼容',()=>{
  it('未入座、已入座及旧宿主快照均可接收',()=>{
    expect(isShellSnapshot(withSeat({}))).toBe(true)
    expect(isShellSnapshot(withSeat({deviceId:null}))).toBe(true)
    expect(isShellSnapshot(withSeat({joined:true,online:true,device:'平板',deviceId:'seat-device-01'}))).toBe(true)
  })
  it('拒绝错误类型、额外字段和未授权的头像地址',()=>{
    expect(isShellSnapshot(withSeat({deviceId:11}))).toBe(false)
    expect(isShellSnapshot(withSeat({deviceId:null,extra:true}))).toBe(false)
    expect(isShellSnapshot(withSeat({deviceId:null,image:'file:///tmp'}))).toBe(false)
  })
})
