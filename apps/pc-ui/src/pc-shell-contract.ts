import { readPalette, type PalettePair } from '../../../design/tokens/runtimePalette'
import type { PcPackageKey } from './webview2-adapter'
export const emptyCommands=[
  'nav.library','nav.host','nav.settings','host.stop','host.ask-status','host.ask-rules','host.opening','host.toggle-bgm','host.toggle-bgm-play','host.toggle-phase-audio','host.replay-script','host.skip-script','host.resume-script','host.skip-one-script','host.pause-script','host.countdown-pause','host.countdown-resume','host.countdown-cancel','host.export-log','host.compact',
  'host.confirm-correction','host.dismiss-correction','host.load-earlier-messages','session.start','session.advance','session.revert','session.pause-resume',
  'session.reveal','session.complete','session.restart','session.confirm-restart','session.cancel-restart','settings.refresh-models',
  'settings.cancel-enrollment','settings.refresh-enrollment','settings.delete-enrollment','settings.toggle-feedback',
  'settings.check-voices','settings.check-updates','settings.cancel-update-check','settings.preview-voice','settings.refresh-microphones','settings.pick-mineru','settings.pick-ocr','settings.clear-mineru','settings.clear-ocr','settings.export-logs','settings.check-diagnostics','settings.check-mineru','settings.open-dictation-folder','settings.open-logs-folder','wizard.open','wizard.choose-folder','wizard.drop-folder','wizard.next','wizard.back','wizard.cancel',
  'wizard.build','wizard.finish','wizard.confirm-public','wizard.save-cards','wizard.add-step','wizard.redraft','tablet.toggle','tablet.copy','tablet.open',
  'voice.toggle','voice.cancel','voice.stop-reading','voice.pause-reading','voice.discard-clip','window.minimize','window.maximize','window.close','window.drag'
] as const
export type EmptyCommand=typeof emptyCommands[number]
export type PcSettingsInput={modelId:string;voiceId:string;autoRead:boolean;lightTheme:boolean;zoom:number;contextTokens:number;chatWidth?:'Standard'|'Wide'|'Full';dictationMode?:'Vad'|'PushToTalk';dictationVadSilenceMs?:number;dictationDevice?:string;motion?:boolean}
export type PcPreferencesInput=Omit<PcSettingsInput,'modelId'|'voiceId'>
export type PcWizardEdit={operation:'title'|'players'|'folder-path'|'group-kind'|'flow-title'|'flow-kind'|'flow-hint'|'flow-conditions'|'flow-material'|'flow-delete'|'flow-move'|'layer'|'draft-page'|'blank-confirm'|'role-poster'|'bgm-tracklist-ocr'|'bgm-usage-ocr'|'bgm-track-audio'|'card-grant'|'card-flip'|'card-rows'|'card-columns'|'card-mirror'|'card-present'|'card-recipient';row:number;column:number;cell:number;value:string}
export type PcActionRequest=
  |{command:EmptyCommand;payload:Record<string,never>}
  |{command:'library.select'|'library.open'|'library.resume';payload:PcPackageKey}
  |{command:'host.send';payload:{text:string;modelId:string;effort:'default'|'low'|'medium'|'high'|'xhigh'}}
  |{command:'host.request-hint';payload:{topic?:string}}
  |{command:'host.set-checkpoint';payload:{index:number;topic:string;solved:boolean}}
  |{command:'host.set-proactive';payload:{enabled:boolean}}
  |{command:'host.set-mention-only';payload:{enabled:boolean}}
  |{command:'host.replay';payload:{text:string}}
  |{command:'host.select-bgm';payload:{trackId:string}}
  |{command:'host.set-bgm-volume';payload:{volume:number}}
  |{command:'host.countdown-start';payload:{minutes:number}}
  |{command:'host.countdown-extend';payload:{minutes:number}}
  |{command:'host.countdown-reduce';payload:{minutes?:number}}
  |{command:'host.set-speech-speed';payload:{speed:number}}
  |{command:'session.advance';payload:{overrideCheckpointGate?:boolean}}
  |{command:'session.reveal-submission';payload:{submissionId:string;allowPartial?:boolean}}
  |{command:'session.confirm-restart';payload:{keepSeats?:boolean}}
  |{command:'session.dispatch-private-audio';payload:{roleId?:string}}
  |{command:'session.send-private-clue';payload:{roleId:string;cardId:string}}
  |{command:'window.zoom';payload:{zoom:number}}
  |{command:'settings.experience'|'settings.export-experience';payload:{text:string}}
  |{command:'settings.enroll';payload:{consent:true}}
  |{command:'settings.save';payload:PcSettingsInput}
  |{command:'settings.save-preferences';payload:PcPreferencesInput}
  |{command:'settings.theme';payload:{lightTheme:boolean}}
  |{command:'wizard.edit';payload:PcWizardEdit}
  |{command:'settings.preview-selected-voice';payload:{text:string}}
  |{command:'settings.toggle-mic-test';payload:{device:string}}
  |{command:'tablet.edit';payload:{operation:'address'|'release-role'|'admin'|'grant'|'clear-admins'|'device-admin'|'generate-takeover-pin'|'revoke-takeover-pin'|'check-firewall'|'configure-firewall'|'copy-firewall-command'|'open-firewall-settings';row:number;column:number;desired:boolean}}
export type PcAction={command:string;label:string;enabled:boolean}
export type PcPhase={number:number;title:string;isCurrent:boolean;isPast:boolean;status:string}
export type PcPrivateClueOption={cardId:string;label:string;groupName:string;recipientRoleId?:string|null;imageUrl?:string;ratio?:number}
export type PcReleasedMaterialImage={materialId:string;imageUrl?:string}
export type PcPhaseClueGroup={groupName:string;displayName:string;cardCount?:number}
export type PcPrivateClueReceipt={roleId:string;cardId:string;label:string;phaseId:string}
export type PcSubmissionSeatStatus={roleIndex:number;roleId:string;submitted:boolean}
export type PcSubmissionProgress={submissionId:string;title:string;submittedCount:number;requiredCount:number;allCollected:boolean;revealed:boolean;unlockMaterialIds:string[];choiceResults?:{label:string;count:number}[];passcodes?:{roleIndex:number;code:string}[];textAnswers?:{roleIndex:number;answer:string}[];seatStatuses?:PcSubmissionSeatStatus[]}
export type PcSessionState={hasSession:boolean;sessionId:string|null;revision:number;state:string;label:string;title:string;phaseTitle:string;guidance:string;status:string;statusIsSuccess:boolean;phases:PcPhase[];conditions:string[];pendingMaterials:string[];releasedMaterials:string[];revealedText:string|null;restartWarning:string|null;actions:PcAction[];privateAudio?:string;submissionProgress?:PcSubmissionProgress[];checkpointGateBlocked?:boolean;roleIds?:string[];privateClueCards?:PcPrivateClueOption[];privateClueReceipts?:PcPrivateClueReceipt[];phaseElapsedSeconds?:number;publicCoverHash?:string;paletteOverrides?:PalettePair;releasedMaterialImages?:PcReleasedMaterialImage[];seatedCount?:number;unsealedPagesCount?:number;messageCount?:number;sessionElapsedBaseSeconds?:number;sessionClockRunning?:boolean;sessionActiveSinceUtc?:string|null;phaseClockBaseElapsedSeconds?:number;phaseNewClueGroups?:PcPhaseClueGroup[]}
export type PcMessageAudio={kind:'recording'|'replay';label:string;url:string;durationSeconds:number}
export type PcDictationClip={id:string;url:string;durationSeconds:number}
export type PcHostMessage={id:string;author:string;text:string;speechState:string;speechNote:string;canReplay:boolean;audio?:PcMessageAudio;isError?:boolean;phaseTitle?:string}
export type PcBgmTrack={id:string;title:string;phaseTitle:string}
export type PcCheckpointItem={index:number;label:string;solved:boolean}
export type PcHintTopicState={topicLabel:string;hintLevelGiven:number;maxHintLevel:number;isExhausted:boolean;isSolved:boolean}
export type PcCuePlayheadStatus='Standby'|'Running'|'Paused'|'Faulted'|'Completed'|'Skipped'
export type PcCuePlaybackCursor={phaseId:string;currentIndex:number;playheadStatus:PcCuePlayheadStatus;committedSpeechIndices:number[];lastError?:string|null}
export type PcCountdownStatus='Idle'|'Running'|'Paused'|'Expired'
export type PcCountdownState={status:PcCountdownStatus;totalSeconds:number;remainingSeconds:number;targetUtc?:string|null;version:number}
export type PcHostState={isBusy:boolean;isGenerating:boolean;isSpeaking:boolean;canSend:boolean;dictationAvailable:boolean;isListening:boolean;dictationHint:string;dictationPartial?:string;dictationLevel?:number;dictationProcessing?:boolean;countdownStatus?:string;countdown?:PcCountdownState|null;currentSpeechSentenceIndex?:number|null;currentSpeechSentenceText?:string|null;currentSpeechSentenceStart?:number|null;speakingMessageId?:string|null;hintTopics?:string[];hintTopicStates?:PcHintTopicState[];checkpointItems?:PcCheckpointItem[];proactiveSpeechEnabled?:boolean;tabletMentionOnly?:boolean;speechPaused?:boolean;currentBgmId?:string|null;currentBgmName?:string|null;bgmMuted?:boolean;bgmPaused?:boolean;bgmVolume?:number;bgmTracks?:PcBgmTrack[];scriptedPerformanceActive?:boolean;canReplayScript?:boolean;canSkipScript?:boolean;cuePlaybackCursor?:PcCuePlaybackCursor|null;canResumeScript?:boolean;canSkipOneScriptStep?:boolean;canPauseScript?:boolean;canToggleBgmMute?:boolean;inputText:string;status:string;contextUsage:string;pendingCorrection:string|null;messages:PcHostMessage[];actions:PcAction[];dictationClip?:PcDictationClip|null;hasEarlierMessages?:boolean;isLoadingEarlierMessages?:boolean;activeModelId?:string|null}
export type PcModel={id:string;provider:string;label:string;availability:string;supportedReasoningEfforts?:string[]|null}
export type PcVoice={id:string;label:string}
export type PcDiagnosticItem={status:'ok'|'warn'|'error'|'idle';errorCode:string;summary:string;detail:string;elapsedMs:number;setupCommand?:string;folderPath?:string;missingItems?:string[]}
export type PcDiagnosticsState={checking:boolean;checkedAt?:string|null;mineru?:PcDiagnosticItem|null;ocr?:PcDiagnosticItem|null;dictation?:PcDiagnosticItem|null;voices?:PcDiagnosticItem|null;models?:PcDiagnosticItem|null}
export type PcSetupState=PcSettingsInput&{busy:boolean;discovering:boolean;status:string;models:PcModel[];voices:PcVoice[];mineruExecutable?:string;ocrPythonPath?:string;mineruAvailable?:boolean;hostPrompt?:string;flowPrompt?:string;canExportLogs?:boolean;dictationAvailable?:boolean;microphones?:string[];micTesting?:boolean;micLevel?:number;lastSelectedPackageId?:string|null;cloudVoiceNote?:string|null;voiceStep?:string;recordingVoice?:boolean;ownVoice?:boolean;feedback?:boolean;experienceJson?:string|null;experienceStatus?:string;presets?:string[];updateStatus?:string;updateCheckBusy?:boolean;diagnostics?:PcDiagnosticsState|null;speechSpeed?:number}
type PcChoice={value:string;label:string}
type PcCheckedRow={label:string;checked:boolean}
type PcWizardGroup={name:string;pageCount:number;kind:string;options?:PcChoice[];imageUrl?:string|null;note?:string|null}
type PcWizardFlow={title:string;kind:string;hint:string;editable:boolean;conditions?:string;conditionsRemoved?:boolean;canDelete?:boolean;options?:PcChoice[];materials?:PcCheckedRow[];sourceRef?:string|null;sourceImageUrl?:string|null}
type PcCardGroup={name:string;requiresGrant:boolean;flipped:boolean;roles:string[];sheets:{name:string;rows:number;columns:number;mirrored:boolean;hasFace:boolean;imageUrl?:string|null;cells:{label:string;present:boolean;recipient:string;imageUrl?:string|null}[]}[]}
export type PcWizardRolePoster={relativePath:string;fileName:string;assignedRoleId:string|null;roleOptions:string[];imageUrl?:string|null}
export type PcWizardBgmTrack={order:number;title:string;artist:string|null;matchedAudioPath:string|null}
export type PcWizardBgmReview={tracklistOcrText:string|null;usageOcrText:string|null;tracks:PcWizardBgmTrack[];audioOptions:string[]}
export type PcWizardPreviewPage={id:string;label:string;imageUrl:string|null;now:boolean}
export type PcWizardBuiltBook={packageId:string;packageVersion:string;identity:string;title:string;playerCount:number;coverUrl:string|null;tone:string|null;canStart:boolean;lacks:string[];note:string}
export type PcWizardState={step:string;label:string;folderSelected:boolean;title:string;playerCount:number;status:string;progress:string;readiness:string;busy:boolean;groups:PcWizardGroup[];flow:PcWizardFlow[];actions:PcAction[];layers?:{label:string;value:string;options:string[]}[];draftPages?:PcCheckedRow[];cards?:PcCardGroup[];hasBlankFiles?:boolean;blankFilesConfirmed?:boolean;publicLayerReviewConfirmed?:boolean;preflight?:PcDiagnosticItem|null;rolePosters?:PcWizardRolePoster[]|null;bgmReview?:PcWizardBgmReview|null;donePages?:number|null;totalPages?:number|null;estimatedRemaining?:string|null;failedPagesText?:string|null;previewPages?:PcWizardPreviewPage[]|null;builtBook?:PcWizardBuiltBook|null}
export type PcTabletDevice={id:string;label:string;roleName:string;admin:boolean;online:boolean}
export type PcTabletAddressKind='wifi'|'ethernet'|'virtual'|'other'
export type PcTabletAddress={url:string;kind:PcTabletAddressKind;adapterName:string;hasGateway:boolean;rank:number;recommended:boolean}
export type PcSeat={roleId:string;name:string;image:string|null;joined:boolean;holding:boolean;device:string|null;deviceId?:string|null;admin:boolean;online:boolean;readPage?:number|null;totalPages?:number|null;stopPointReady?:boolean|null}
export type PcTabletTakeoverPin={activePin:string;countdown:string;statusText:string;isActive:boolean;isLockedOut:boolean;remainingAttempts:number}
export type PcTabletFirewallState='Unknown'|'Checking'|'Ready'|'BlockedOrMissing'|'UnsupportedPlatform'|'Error'
export type PcTabletFirewall={state:PcTabletFirewallState;statusText:string;hintText:string;commandText:string;isBusy:boolean;canConfigure:boolean}
export type PcTabletState={seats?:PcSeat[]|null;running:boolean;summary:string;status:string;error:string|null;localUrl:string;joinedRoles:string[];addresses?:string[];addressItems?:PcTabletAddress[]|null;selectedAddress?:string|null;roles?:{label:string;admin:boolean;cards:{label:string;granted:boolean}[]}[];grantStatus?:string;adminCount?:number;qrCodeDataUrl?:string|null;devices?:PcTabletDevice[];takeoverPin?:PcTabletTakeoverPin|null;firewall?:PcTabletFirewall|null}
export type PcQuarantinedPackage=Readonly<{fileName:string;reasonCode:string;publicReason:string}>
export type PcLibraryListMeta=Readonly<{quarantinedCount?:number;quarantinedPackages?:readonly PcQuarantinedPackage[]}>
export type PcShellSnapshot={page:'library'|'host'|'settings'|'wizard';session:PcSessionState;host:PcHostState;setup:PcSetupState;wizard:PcWizardState|null;tablet:PcTabletState|null}
export type PcCommandReceipt={accepted:true;command:string}
export const idempotentRetrySafeCommands=[
  'state.get',
  'nav.library','nav.host','nav.settings',
  'host.load-earlier-messages',
  'library.list','library.preview','library.intro-review','library.preview-source',
  'settings.refresh-models','settings.refresh-enrollment','settings.check-voices',
  'settings.check-updates','settings.refresh-microphones','settings.check-diagnostics',
  'settings.check-mineru',
] as const
export type IdempotentRetrySafeCommand=typeof idempotentRetrySafeCommands[number]
export type CommandRetrySafety='safe-idempotent'|'non-idempotent'
export type PcReadinessVerification='live'|'cached'|'unverified'
export type PcReadinessStatus='ready'|'unavailable'|'unverified'
export type PcMineruReadinessProbeData=Readonly<{
  available:boolean
  status?:'ok'|'warn'|'error'|'idle'
  errorCode?:string
  summary?:string
  detail?:string
  executablePath?:string|null
  ocrPythonPath?:string|null
  elapsedMs?:number
}>
export type PcMineruReadinessResult=Readonly<{
  status:PcReadinessStatus
  available:boolean|null
  verified:boolean
  source:PcReadinessVerification
  supported:boolean
  summary:string
  detail?:string
  errorCode?:string
  executablePath?:string|null
  ocrPythonPath?:string|null
  elapsedMs?:number
}>
type Validator=(value:unknown)=>boolean
const str:Validator=v=>typeof v==='string'
const bool:Validator=v=>typeof v==='boolean'
const num:Validator=v=>typeof v==='number'&&Number.isFinite(v)
const int:Validator=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
const nullable=(test:Validator):Validator=>v=>v===null||test(v)
const array=(test:Validator):Validator=>v=>Array.isArray(v)&&v.every(test)
const object=(fields:Record<string,Validator>):Validator=>v=>{
  if(!v||typeof v!=='object'||Array.isArray(v))return false
  const r=v as Record<string,unknown>,keys=Object.keys(fields)
  return Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k)&&fields[k](r[k]))
}
const action=object({command:str,label:str,enabled:bool})
const phase=object({number:int,title:str,isCurrent:bool,isPast:bool,status:str})
const sessionFields={hasSession:bool,sessionId:nullable(str),revision:int,state:str,label:str,title:str,phaseTitle:str,guidance:str,status:str,statusIsSuccess:bool,phases:array(phase),conditions:array(str),pendingMaterials:array(str),releasedMaterials:array(str),revealedText:nullable(str),restartWarning:nullable(str),actions:array(action)}
const submissionSeatStatus=object({roleIndex:int,roleId:str,submitted:bool})
const submissionProgress=strictObject(
  {submissionId:str,title:str,submittedCount:int,requiredCount:int,allCollected:bool,revealed:bool,unlockMaterialIds:array(str)},
  {choiceResults:array(object({label:str,count:int})),passcodes:array(object({roleIndex:int,code:str})),textAnswers:array(object({roleIndex:int,answer:str})),seatStatuses:array(submissionSeatStatus)}
)
const privateClueOption=strictObject({cardId:str,label:str,groupName:str},{recipientRoleId:nullable(str),imageUrl:v=>typeof v==='string'&&/^\/card-image\/[a-f0-9]{64}$/.test(v),ratio:v=>typeof v==='number'&&Number.isFinite(v)&&v>0.2&&v<4})
const privateClueReceipt=object({roleId:str,cardId:str,label:str,phaseId:str})
const releasedMaterialImage=strictObject({materialId:str},{imageUrl:v=>typeof v==='string'&&/^\/public-card-image\/[a-f0-9]{64}$/.test(v)})
const phaseClueGroup=strictObject({groupName:str,displayName:str},{cardCount:int})
const isoUtcTimestamp:Validator=v=>typeof v==='string'&&v.length>0&&Number.isFinite(Date.parse(v))
const session:Validator=strictObject(sessionFields,{privateAudio:str,submissionProgress:array(submissionProgress),checkpointGateBlocked:bool,roleIds:array(str),privateClueCards:array(privateClueOption),privateClueReceipts:array(privateClueReceipt),phaseElapsedSeconds:int,
  releasedMaterialImages:array(releasedMaterialImage),
  publicCoverHash:v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v),
  paletteOverrides:v=>readPalette(v)!==undefined,
  seatedCount:int,
  unsealedPagesCount:int,
  messageCount:int,
  sessionElapsedBaseSeconds:int,
  sessionClockRunning:bool,
  sessionActiveSinceUtc:nullable(isoUtcTimestamp),
  phaseClockBaseElapsedSeconds:int,
  phaseNewClueGroups:array(phaseClueGroup)
})
const messageAudio=object({kind:x=>x==='recording'||x==='replay',label:str,url:str,durationSeconds:num})
const messageFields={id:str,author:str,text:str,speechState:str,speechNote:str,canReplay:bool}
const message:Validator=v=>strictObject(messageFields,{audio:nullable(messageAudio),isError:bool,phaseTitle:str})(v)
const hostFields={isBusy:bool,isGenerating:bool,isSpeaking:bool,canSend:bool,dictationAvailable:bool,isListening:bool,dictationHint:str,inputText:str,status:str,contextUsage:str,pendingCorrection:nullable(str),messages:array(message),actions:array(action)}

const modelFields={id:str,provider:str,label:str,availability:str}
const model:Validator=v=>object(modelFields)(v)||object({...modelFields,supportedReasoningEfforts:x=>x===null||array(y=>y==='low'||y==='medium'||y==='high'||y==='xhigh')(x)})(v)
const setupFields:Record<string,Validator>={modelId:str,voiceId:str,autoRead:bool,lightTheme:bool,zoom:num,contextTokens:int,busy:bool,discovering:bool,status:str,models:array(model),voices:array(object({id:str,label:str}))}
const setupExtendedFields:Record<string,Validator>={...setupFields,chatWidth:x=>x==='Standard'||x==='Wide'||x==='Full',mineruExecutable:str,ocrPythonPath:str,hostPrompt:str,flowPrompt:str,canExportLogs:bool}
const setupDictationFields:Record<string,Validator>={...setupExtendedFields,dictationAvailable:bool,dictationMode:x=>x==='Vad'||x==='PushToTalk',dictationVadSilenceMs:x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=300&&x<=3000,dictationDevice:str,microphones:array(str),micTesting:bool,micLevel:x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=100}
const diagnosticItem:Validator=strictObject(
  {status:x=>x==='ok'||x==='warn'||x==='error'||x==='idle',errorCode:str,summary:str,detail:str,elapsedMs:int},
  {setupCommand:str,folderPath:str,missingItems:array(str)}
)
const diagnosticsState:Validator=strictObject(
  {checking:bool},
  {checkedAt:nullable(str),mineru:nullable(diagnosticItem),ocr:nullable(diagnosticItem),dictation:nullable(diagnosticItem),voices:nullable(diagnosticItem),models:nullable(diagnosticItem)}
)
const setupLegacy:Validator=v=>object(setupFields)(v)||object({...setupFields,lastSelectedPackageId:nullable(str)})(v)||object(setupExtendedFields)(v)||object({...setupExtendedFields,lastSelectedPackageId:nullable(str)})(v)||strictObject(setupDictationFields,{lastSelectedPackageId:nullable(str),cloudVoiceNote:nullable(str),voiceStep:str,recordingVoice:bool,ownVoice:bool,feedback:bool,experienceJson:nullable(str),experienceStatus:str,presets:array(str),updateStatus:str,updateCheckBusy:bool,diagnostics:nullable(diagnosticsState),speechSpeed:x=>typeof x==='number'&&Number.isFinite(x)&&x>=0.8&&x<=1.5})(v)
const setup:Validator=v=>{
  if(!isRecord(v))return false
  let rest=v
  if(Object.hasOwn(rest,'motion')){
    const {motion,...withoutMotion}=rest
    if(!bool(motion))return false
    rest=withoutMotion
  }
  if(Object.hasOwn(rest,'speechSpeed')){
    const {speechSpeed,...withoutSpeed}=rest
    if(typeof speechSpeed!=='number'||!Number.isFinite(speechSpeed)||speechSpeed<0.8||speechSpeed>1.5)return false
    rest=withoutSpeed
  }
  if(!Object.hasOwn(rest,'mineruAvailable'))return setupLegacy(rest)
  const {mineruAvailable,...legacy}=rest
  return bool(mineruAvailable)&&setupLegacy(legacy)
}
const wizardFields={step:str,label:str,folderSelected:bool,title:str,playerCount:int,status:str,progress:str,readiness:str,busy:bool,actions:array(action)}
const choice=object({value:str,label:str}),checked=object({label:str,checked:bool})
const wizardImageUrl:Validator=v=>typeof v==='string'&&/^\/wizard-image\/[a-f0-9]{64}$/.test(v)
const wizardCardCell=strictObject({label:str,present:bool,recipient:str},{imageUrl:nullable(wizardImageUrl)})
const wizardCardSheet=strictObject({name:str,rows:int,columns:int,mirrored:bool,hasFace:bool,cells:array(wizardCardCell)},{imageUrl:nullable(wizardImageUrl)})
const card=object({name:str,requiresGrant:bool,flipped:bool,roles:array(str),sheets:array(wizardCardSheet)})
const wizardRolePoster=strictObject({relativePath:str,fileName:str,assignedRoleId:nullable(str),roleOptions:array(str)},{imageUrl:nullable(wizardImageUrl)})
const wizardBgmTrack=object({order:int,title:str,artist:nullable(str),matchedAudioPath:nullable(str)})
const wizardBgmReview=object({tracklistOcrText:nullable(str),usageOcrText:nullable(str),tracks:array(wizardBgmTrack),audioOptions:array(str)})
const wizardPreviewPage=object({id:str,label:str,imageUrl:nullable(wizardImageUrl),now:bool})
const wizardBuiltBook=object({packageId:str,packageVersion:str,identity:str,title:str,playerCount:int,coverUrl:nullable(wizardImageUrl),tone:nullable(str),canStart:bool,lacks:array(str),note:str})
const wizardGroupLegacy=strictObject({name:str,pageCount:int,kind:str},{imageUrl:nullable(wizardImageUrl),note:nullable(str)})
const wizardGroupExtended=strictObject({name:str,pageCount:int,kind:str,options:array(choice)},{imageUrl:nullable(wizardImageUrl),note:nullable(str)})
const wizardFlowLegacy=strictObject({title:str,kind:str,hint:str,editable:bool},{sourceRef:nullable(str),sourceImageUrl:nullable(wizardImageUrl)})
const wizardFlowExtended=strictObject({title:str,kind:str,hint:str,editable:bool,conditions:str,conditionsRemoved:bool,canDelete:bool,options:array(choice),materials:array(checked)},{sourceRef:nullable(str),sourceImageUrl:nullable(wizardImageUrl)})
const wizard:Validator=v=>{
  if(!isRecord(v))return false
  let rest=v
  const stripOptional=(key:string,validator:Validator)=>{
    if(!Object.hasOwn(rest,key))return true
    const {[key]:val,...without}=rest
    if(!validator(val))return false
    rest=without
    return true
  }
  if(!stripOptional('preflight',nullable(diagnosticItem)))return false
  if(!stripOptional('rolePosters',nullable(array(wizardRolePoster))))return false
  if(!stripOptional('bgmReview',nullable(wizardBgmReview)))return false
  if(!stripOptional('donePages',nullable(int)))return false
  if(!stripOptional('totalPages',nullable(int)))return false
  if(!stripOptional('estimatedRemaining',nullable(str)))return false
  if(!stripOptional('failedPagesText',nullable(str)))return false
  if(!stripOptional('previewPages',nullable(array(wizardPreviewPage))))return false
  if(!stripOptional('builtBook',nullable(wizardBuiltBook)))return false
  return object({...wizardFields,groups:array(wizardGroupLegacy),flow:array(wizardFlowLegacy)})(rest)||
    object({...wizardFields,groups:array(wizardGroupExtended),flow:array(wizardFlowExtended),layers:array(object({label:str,value:str,options:array(str)})),draftPages:array(checked),cards:array(card),hasBlankFiles:bool,blankFilesConfirmed:bool,publicLayerReviewConfirmed:bool})(rest)
}
function strictObject(required:Record<string,Validator>,optional:Record<string,Validator>):Validator {
  return v => {
  if(!v||typeof v!=='object'||Array.isArray(v))return false
  const r=v as Record<string,unknown>,reqKeys=Object.keys(required)
  if(!reqKeys.every(k=>Object.hasOwn(r,k)&&required[k](r[k])))return false
  return Object.keys(r).every(k=>Object.hasOwn(required,k)||(Object.hasOwn(optional,k)&&optional[k](r[k])))
  }
}
function isRecord(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v)}
const cuePlayheadStatus:Validator=x=>x==='Standby'||x==='Running'||x==='Paused'||x==='Faulted'||x==='Completed'||x==='Skipped'
const cuePlaybackCursor:Validator=strictObject(
  {phaseId:str,currentIndex:int,playheadStatus:cuePlayheadStatus,committedSpeechIndices:array(int)},
  {lastError:nullable(str)}
)
const countdownStatus:Validator=x=>x==='Idle'||x==='Running'||x==='Paused'||x==='Expired'
const countdownState:Validator=strictObject(
  {status:countdownStatus,totalSeconds:int,remainingSeconds:int,version:int},
  {targetUtc:nullable(isoUtcTimestamp)}
)
const host:Validator=strictObject(hostFields,{
  dictationPartial:str,
  dictationLevel:x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1,
  dictationProcessing:bool,
  countdownStatus:str,
  countdown:nullable(countdownState),
  currentSpeechSentenceIndex:nullable(int),
  currentSpeechSentenceText:nullable(str),
  currentSpeechSentenceStart:nullable(int),
  hintTopics:array(str),
  hintTopicStates:array(object({topicLabel:str,hintLevelGiven:int,maxHintLevel:int,isExhausted:bool,isSolved:bool})),
  checkpointItems:array(object({index:int,label:str,solved:bool})),
  proactiveSpeechEnabled:bool,
  tabletMentionOnly:bool,
  speechPaused:bool,
  speakingMessageId:nullable(str),
  currentBgmId:nullable(str),
  currentBgmName:nullable(str),
  bgmMuted:bool,
  bgmPaused:bool,
  bgmVolume:x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=100,
  bgmTracks:array(object({id:str,title:str,phaseTitle:str})),
  scriptedPerformanceActive:bool,
  canReplayScript:bool,
  canSkipScript:bool,
  cuePlaybackCursor:nullable(cuePlaybackCursor),
  canResumeScript:bool,
  canSkipOneScriptStep:bool,
  canPauseScript:bool,
  canToggleBgmMute:bool,
  dictationClip:nullable(object({id:str,url:str,durationSeconds:num})),
  hasEarlierMessages:bool,
  isLoadingEarlierMessages:bool,
  activeModelId:nullable(str),
})
const qrDataUrl:Validator=v=>typeof v==='string'&&v.startsWith('data:image/png;base64,')
const tabletFields={running:bool,summary:str,status:str,error:nullable(str),localUrl:str,joinedRoles:array(str)}
const tabletExtendedFields={...tabletFields,addresses:array(str),selectedAddress:nullable(str),roles:array(object({label:str,admin:bool,cards:array(object({label:str,granted:bool}))})),grantStatus:str}
const tabletDevice=object({id:str,label:str,roleName:str,admin:bool,online:bool})
const tabletAddressKind:Validator=v=>v==='wifi'||v==='ethernet'||v==='virtual'||v==='other'
const tabletAddress=object({url:str,kind:tabletAddressKind,adapterName:str,hasGateway:bool,rank:int,recommended:bool})
const seatImage:Validator=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)
// PcSeats.Project 始终序列化 deviceId（未占用时为 null）；仍严格拒收未知属性。
const seat=strictObject({roleId:str,name:str,image:nullable(seatImage),joined:bool,holding:bool,device:nullable(str),admin:bool,online:bool},{deviceId:nullable(str),readPage:nullable(int),totalPages:nullable(int),stopPointReady:nullable(bool)})
const tabletTakeoverPin=object({activePin:str,countdown:str,statusText:str,isActive:bool,isLockedOut:bool,remainingAttempts:int})
const tabletFirewallState:Validator=v=>v==='Unknown'||v==='Checking'||v==='Ready'||v==='BlockedOrMissing'||v==='UnsupportedPlatform'||v==='Error'
const tabletFirewall=object({state:tabletFirewallState,statusText:str,hintText:str,commandText:str,isBusy:bool,canConfigure:bool})
const tablet:Validator=v=>object(tabletFields)(v)||strictObject(tabletExtendedFields,{adminCount:int,qrCodeDataUrl:nullable(qrDataUrl),devices:array(tabletDevice),seats:nullable(array(seat)),addressItems:nullable(array(tabletAddress)),takeoverPin:nullable(tabletTakeoverPin),firewall:nullable(tabletFirewall)})(v)
const snapshot=object({page:v=>v==='library'||v==='host'||v==='settings'||v==='wizard',session,host,setup,wizard:nullable(wizard),tablet:nullable(tablet)})
const mineruReadinessProbeData:Validator=strictObject(
  {available:bool},
  {
    status:x=>x==='ok'||x==='warn'||x==='error'||x==='idle',
    errorCode:str,
    summary:str,
    detail:str,
    executablePath:nullable(str),
    ocrPythonPath:nullable(str),
    elapsedMs:int,
  },
)
export function isShellSnapshot(v:unknown):v is PcShellSnapshot{return snapshot(v)}
export function isReceipt(v:unknown):v is PcCommandReceipt{return object({accepted:x=>x===true,command:str})(v)}
export function isEmptyCommand(v:string):v is EmptyCommand{return (emptyCommands as readonly string[]).includes(v)}
export function isIdempotentRetrySafeCommand(v:string):v is IdempotentRetrySafeCommand{return (idempotentRetrySafeCommands as readonly string[]).includes(v)}
export function getCommandRetrySafety(v:string):CommandRetrySafety{return isIdempotentRetrySafeCommand(v)?'safe-idempotent':'non-idempotent'}
export function isSerializedSettingsOrZoomCommand(v:string):boolean{return v.startsWith('settings.')||v==='window.zoom'||v==='host.set-bgm-volume'||v==='host.set-speech-speed'}
export function isMineruReadinessProbeData(v:unknown):v is PcMineruReadinessProbeData{return mineruReadinessProbeData(v)}
export function deriveFallbackMineruReadiness(
  setup?:Pick<PcSetupState,'mineruAvailable'|'mineruExecutable'|'ocrPythonPath'|'diagnostics'>|null,
):PcMineruReadinessResult{
  const executablePath=setup?.mineruExecutable??null
  const ocrPythonPath=setup?.ocrPythonPath??null
  const diag=setup?.diagnostics?.mineru
  if(diag&&diag.status!=='idle'){
    const available=diag.status==='ok'
    return Object.freeze({
      status:available?'ready':'unavailable',
      available,
      verified:false,
      source:'cached',
      supported:false,
      summary:diag.summary,
      detail:diag.detail,
      errorCode:diag.errorCode,
      executablePath,
      ocrPythonPath,
      elapsedMs:diag.elapsedMs,
    })
  }
  if(typeof setup?.mineruAvailable==='boolean'){
    const available=setup.mineruAvailable
    return Object.freeze({
      status:available?'ready':'unavailable',
      available,
      verified:false,
      source:'cached',
      supported:false,
      summary:available?'宿主不支持实时探测，沿用上次缓存状态：MinerU 可用':'宿主不支持实时探测，沿用上次缓存状态：MinerU 不可用',
      executablePath,
      ocrPythonPath,
    })
  }
  return Object.freeze({
    status:'unverified',
    available:null,
    verified:false,
    source:'unverified',
    supported:false,
    summary:'宿主不支持 MinerU 实时探测，当前 OCR/PDF 就绪状态未验证',
    executablePath,
    ocrPythonPath,
  })
}
