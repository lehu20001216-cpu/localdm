import { useEffect, useRef, useState } from 'react'
import { ExperiencePanel } from './ExperiencePanel'
import { setHostBackdropStrength, useHostBackdropStrength } from './HostBackdrop'
import { displayHostModel } from './HostModelMark'
import { seatImages } from './seat-images'
import { toV2CnNum } from './components/V2Icon'
import { NARRATION_SIZE_OPTIONS, useNarrationSize, type NarrationSizeKey } from './narration-size'
import type { PcActionRequest, PcMineruReadinessResult, PcSettingsInput, PcShellSnapshot } from './pc-shell-contract'
import { isUiSoundEnabled, playUiSound, setUiSoundEnabled } from './ui-sound'
import { usePendingActions } from './usePendingActions'
import { Hold, IconButton, Mark, ModelMark, Icon, Seg, Slider, Toggle } from './v3/kit'
import {
  Consent, Drop, Line, MicTest, ModelSheet, Peek, Prompts, RecordPage, SettingsFrame, StagePreview, TabletLines, Troubles, VoiceCards,
  type SettingsSection, type SettingsTop, type Trouble,
} from './v3/Settings'

const LEVELS = { default: '默认', low: '快', medium: '适中', high: '慢想', xhigh: '最慢' }
type Effort = keyof typeof LEVELS
type Run = (request: PcActionRequest) => Promise<boolean>
type P5SettingsProps = {
  /** 打开就停在哪一页 */
  startAt?: SettingsSection
  effort?: Effort
  onSelectEffort?: (value: Effort) => void
  top?: SettingsTop
  onOpenQr?: () => void
  state: PcShellSnapshot
  run: Run
  value: PcSettingsInput
  activeLightTheme: boolean
  activeMic: string
  micOptions: string[]
  micLevel: number
  validationMessage?: string
  saveError?: string
  generalSaved?: boolean
  updateImmediate: <K extends keyof PcSettingsInput>(key: K, value: PcSettingsInput[K]) => void
  updateNumber: (key: 'contextTokens' | 'dictationVadSilenceMs', value: number) => void
  flushNumber: (key: 'contextTokens' | 'dictationVadSilenceMs') => void
  soundEnabled?: boolean
  onToggleUiSound?: () => void
  checkMineruReadiness?: () => Promise<PcMineruReadinessResult>
}

const VOICE_READ_LINE = '今天的天气很好，清晨的阳光照进窗子。我整理好桌面的物品，给自己倒了一杯水，准备开始新的一天。'
const ZOOMS = [{ id: '0.8', label: '80%' }, { id: '1', label: '100%' }, { id: '1.25', label: '125%' }, { id: '1.5', label: '150%' }]
/** 记住多少对话：够用是出厂值。以前手动拖出来的数归到最近的一档，不点就不改。 */
const MEMORY = [{ id: 'less', label: '少', tokens: 200_000 }, { id: 'normal', label: '够用', tokens: 1_000_000 }, { id: 'more', label: '很多', tokens: 2_000_000 }]
const CHECKS = ['文字识别', '读 PDF', '朗读', '听写', '主持模型']
const BROKEN = ['扫描件上的字读不了', 'PDF 读不了', '朗读用不了', '本机听写用不了', '主持模型连不上']
const NOWHERE: SettingsTop = { onPage: () => {}, onTablets: () => {}, onLight: () => {}, onWindow: () => {} }
const count = (n: number) => n === 2 ? '两' : toV2CnNum(n)
const took = (ms?: number) => ms === undefined ? '' : ms < 1000 ? `，${ms} 毫秒` : `，${(ms / 1000).toFixed(1)} 秒`

/** 设置页（p41 到 p49）。这里只管数据和命令，画面都在 v3/Settings。 */
export function P5Settings({
  top = NOWHERE, startAt = 'host', state, run, value, activeLightTheme, activeMic, micOptions, micLevel, validationMessage, saveError, generalSaved,
  updateImmediate, updateNumber, flushNumber, soundEnabled, onToggleUiSound, checkMineruReadiness, onOpenQr, effort, onSelectEffort,
}: P5SettingsProps) {
  const setup = state.setup
  const tablet = state.tablet
  const [section, setSection] = useState<SettingsSection>(startAt)
  const [consent, setConsent] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [litChars, setLitChars] = useState(0)
  const [localSoundEnabled, setLocalSoundEnabled] = useState(isUiSoundEnabled)
  const sound = soundEnabled ?? localSoundEnabled
  const toggleSound = () => {
    if (onToggleUiSound) return onToggleUiSound()
    setUiSoundEnabled(!localSoundEnabled)
    setLocalSoundEnabled(!localSoundEnabled)
  }
  const recordButton = useRef<HTMLButtonElement>(null)
  const [voicePreviewingId, setVoicePreviewingId] = useState<string | null>(null)
  const voicePreviewSeenSpeakingRef = useRef(false)
  const voiceTimerRef = useRef<number | null>(null)
  const [voicePreviewBusy, setVoicePreviewBusy] = useState(false)
  const [voiceDeleteError, setVoiceDeleteError] = useState('')
  const [checking, setChecking] = useState(false)
  const [diagRequested, setDiagRequested] = useState(false)
  const [hostDiagFailed, setHostDiagFailed] = useState(false)
  const [mineruProbeResult, setMineruProbeResult] = useState<{ status: 'ok' | 'warn'; detail: string; ms: number; verified: boolean } | null>(null)
  const lastHostDiagCheckedAtRef = useRef<string | null | undefined>(setup.diagnostics?.checkedAt)
  const [copied, setCopied] = useState<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const [narrationSize, setNarrationSize] = useNarrationSize()
  const backdropStrength = useHostBackdropStrength()
  const [localSaveError, setLocalSaveError] = useState('')
  const [tabletError, setTabletError] = useState('')
  const [granting, setGranting] = useState(false)
  const [showGrants, setShowGrants] = useState(false)
  const [freeing, setFreeing] = useState(false)
  const dirtyNumberRef = useRef<'contextTokens' | 'dictationVadSilenceMs' | null>(null)
  const latestInputRef = useRef({ value, activeMic, setup, micOptions })
  latestInputRef.current = { value, activeMic, setup, micOptions }
  const flushNumberRef = useRef(flushNumber)
  flushNumberRef.current = flushNumber
  const runRef = useRef(run)
  runRef.current = run
  const { isPending, fireLocked } = usePendingActions()
  type Bare = Extract<PcActionRequest, { payload: Record<string, never> }>['command']
  /** 不带参数的命令：点过就锁住，回来再放开 */
  const once = (command: Bare) => ({
    disabled: setup.busy || isPending(command),
    'aria-busy': isPending(command) || undefined,
    onClick: () => { fireLocked(command, () => run({ command, payload: {} } as PcActionRequest)) },
  })
  const serverSpeechSpeed = typeof setup.speechSpeed === 'number' && Number.isFinite(setup.speechSpeed)
    ? Math.round(Math.min(1.5, Math.max(0.8, setup.speechSpeed)) * 100) / 100
    : 1
  const [speedDraft, setSpeedDraft] = useState(serverSpeechSpeed)
  const serverSpeechSpeedRef = useRef(serverSpeechSpeed)
  serverSpeechSpeedRef.current = serverSpeechSpeed
  const speedDraggingRef = useRef(false)
  const speedTimerRef = useRef<number | null>(null)
  const speedInFlightRef = useRef(false)
  const speedPendingRef = useRef<number | null>(null)
  const speedLastSentRef = useRef<number | null>(serverSpeechSpeed)
  const speedMountedRef = useRef(true)

  const dispatchSpeechSpeed = (speed: number) => {
    speedInFlightRef.current = true
    speedLastSentRef.current = speed
    void runRef.current({ command: 'host.set-speech-speed', payload: { speed } }).then(ok => {
      speedInFlightRef.current = false
      if (!ok) {
        speedLastSentRef.current = null
      }
      if (speedPendingRef.current !== null && speedTimerRef.current === null) {
        const next = speedPendingRef.current
        speedPendingRef.current = null
        if (next !== speedLastSentRef.current) {
          dispatchSpeechSpeed(next)
          return
        }
      }
      if (!ok && speedMountedRef.current && !speedDraggingRef.current && speedPendingRef.current === null) {
        setSpeedDraft(serverSpeechSpeedRef.current)
      }
    }).catch(() => {
      speedInFlightRef.current = false
      speedLastSentRef.current = null
      if (speedPendingRef.current !== null && speedTimerRef.current === null) {
        const next = speedPendingRef.current
        speedPendingRef.current = null
        dispatchSpeechSpeed(next)
        return
      }
      if (speedMountedRef.current && !speedDraggingRef.current && speedPendingRef.current === null) {
        setSpeedDraft(serverSpeechSpeedRef.current)
      }
    })
  }

  const handleSpeedDraftChange = (next: number) => {
    const clamped = Math.round(Math.min(1.5, Math.max(0.8, next)) * 100) / 100
    setSpeedDraft(clamped)
    speedPendingRef.current = clamped
    if (speedTimerRef.current !== null) {
      window.clearTimeout(speedTimerRef.current)
    }
    speedTimerRef.current = window.setTimeout(() => {
      speedTimerRef.current = null
      if (!speedInFlightRef.current && speedPendingRef.current !== null) {
        const target = speedPendingRef.current
        speedPendingRef.current = null
        if (target !== speedLastSentRef.current) {
          dispatchSpeechSpeed(target)
        }
      }
    }, 160)
  }

  const flushSpeechSpeed = () => {
    speedDraggingRef.current = false
    if (speedTimerRef.current !== null) {
      window.clearTimeout(speedTimerRef.current)
      speedTimerRef.current = null
    }
    if (!speedInFlightRef.current && speedPendingRef.current !== null) {
      const target = speedPendingRef.current
      speedPendingRef.current = null
      if (target !== speedLastSentRef.current) {
        dispatchSpeechSpeed(target)
      }
    }
  }

  useEffect(() => {
    if (speedDraggingRef.current || speedTimerRef.current !== null || speedInFlightRef.current || speedPendingRef.current !== null) {
      return
    }
    setSpeedDraft(serverSpeechSpeed)
    speedLastSentRef.current = serverSpeechSpeed
  }, [serverSpeechSpeed])

  const inVoiceView = voiceOpen || Boolean(setup.recordingVoice)
  const leaveRecord = () => { setConsent(false); setVoiceOpen(false); requestAnimationFrame(() => recordButton.current?.focus()) }
  useEffect(() => {
    if (!inVoiceView || setup.recordingVoice) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) leaveRecord() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [inVoiceView, setup.recordingVoice])

  // 前一秒在量房间的底噪，提示「请朗读」以后才逐字点亮
  const reading = Boolean(setup.recordingVoice && setup.voiceStep?.startsWith('请朗读'))
  useEffect(() => {
    setLitChars(0)
    if (!reading) return
    const timer = window.setInterval(() => setLitChars(at => Math.min(VOICE_READ_LINE.length, at + 1)), Math.round(14000 / VOICE_READ_LINE.length))
    return () => window.clearInterval(timer)
  }, [reading])

  useEffect(() => {
    speedMountedRef.current = true
    return () => {
      speedMountedRef.current = false
      speedDraggingRef.current = false
      if (voiceTimerRef.current !== null) window.clearTimeout(voiceTimerRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (speedTimerRef.current !== null) {
        window.clearTimeout(speedTimerRef.current)
        speedTimerRef.current = null
      }
      if (speedPendingRef.current !== null && speedPendingRef.current !== speedLastSentRef.current) {
        const finalSpeed = speedPendingRef.current
        speedPendingRef.current = null
        speedLastSentRef.current = finalSpeed
        void runRef.current({ command: 'host.set-speech-speed', payload: { speed: finalSpeed } })
      }
      if (dirtyNumberRef.current !== null) {
        flushNumberRef.current(dirtyNumberRef.current)
      }
    }
  }, [])

  function commitImmediate<K extends keyof PcSettingsInput>(key: K, nextVal: PcSettingsInput[K]) {
    dirtyNumberRef.current = null
    const next = { ...latestInputRef.current.value, [key]: nextVal }
    latestInputRef.current.value = next
    setLocalSaveError('')
    updateImmediate(key, nextVal)
  }

  function commitNumber(key: 'contextTokens' | 'dictationVadSilenceMs', nextVal: number) {
    const next = { ...latestInputRef.current.value, [key]: nextVal }
    latestInputRef.current.value = next
    dirtyNumberRef.current = key
    setLocalSaveError('')
    updateNumber(key, nextVal)
  }

  function commitFlushNumber(key: 'contextTokens' | 'dictationVadSilenceMs') {
    dirtyNumberRef.current = null
    flushNumber(key)
  }

  function changeZoom(nextZoomValue: string) {
    const nextZoom = Number(nextZoomValue)
    if (!Number.isFinite(nextZoom)) return
    void run({ command: 'window.zoom', payload: { zoom: nextZoom } })
    commitImmediate('zoom', nextZoom)
  }

  useEffect(() => {
    if (!voicePreviewingId) {
      voicePreviewSeenSpeakingRef.current = false
      return
    }
    if (state.host.isSpeaking) {
      voicePreviewSeenSpeakingRef.current = true
    } else if (voicePreviewSeenSpeakingRef.current) {
      voicePreviewSeenSpeakingRef.current = false
      setVoicePreviewingId(null)
    }
  }, [state.host.isSpeaking, voicePreviewingId])


  function previewVoiceOnly(voiceId: string) {
    if (voicePreviewingId === voiceId) {
      if (voiceTimerRef.current !== null) { window.clearTimeout(voiceTimerRef.current); voiceTimerRef.current = null }
      voicePreviewSeenSpeakingRef.current = false
      setVoicePreviewingId(null)
      void run({ command: 'voice.stop-reading', payload: {} })
      return
    }
    if (!voiceId || voiceId === 'none' || voiceId === 'local-captions' || setup.busy || state.host.isBusy || voicePreviewBusy) return
    setVoicePreviewBusy(true)
    setLocalSaveError('')
    void run({ command: 'settings.preview-selected-voice', payload: { text: voiceId } })
      .then(ok => {
        if (!ok) {
          setLocalSaveError('语音试听失败，请检查语音配置后重试。')
          return
        }
        voicePreviewSeenSpeakingRef.current = false
        setVoicePreviewingId(voiceId)
        if (voiceTimerRef.current !== null) window.clearTimeout(voiceTimerRef.current)
        voiceTimerRef.current = window.setTimeout(() => {
          if (!voicePreviewSeenSpeakingRef.current) setVoicePreviewingId(null)
        }, 6000)
      })
      .catch(() => {
        setLocalSaveError('语音试听失败，请检查语音配置后重试。')
      })
      .finally(() => {
        setVoicePreviewBusy(false)
      })
  }

  async function deleteVoice() {
    setVoiceDeleteError('')
    const ok = await run({ command: 'settings.delete-enrollment', payload: {} }).catch(() => false)
    if (!ok) setVoiceDeleteError('没删掉，过一会儿再试。')
  }

  async function tabletEdit(operation: Extract<PcActionRequest, { command: 'tablet.edit' }>['payload']['operation'], row = 0, column = 0, desired = true) {
    setTabletError('')
    const ok = await run({ command: 'tablet.edit', payload: { operation, row, column, desired } }).catch(() => false)
    if (!ok) setTabletError('刚才那一下没生效，再试一次。')
    return ok
  }

  async function grantAll(desired: boolean) {
    setGranting(true)
    try {
      for (const [row, role] of roles.entries()) for (const [column, card] of role.cards.entries()) {
        if (card.granted !== desired && !await tabletEdit('grant', row, column, desired)) return
      }
    } finally { setGranting(false) }
  }

  useEffect(() => {
    const nextCheckedAt = setup.diagnostics?.checkedAt
    if (nextCheckedAt && nextCheckedAt !== lastHostDiagCheckedAtRef.current) {
      lastHostDiagCheckedAtRef.current = nextCheckedAt
      setHostDiagFailed(false)
      setMineruProbeResult(null)
    }
  }, [setup.diagnostics?.checkedAt])

  async function runDiagnostics() {
    if (checking || setup.diagnostics?.checking) return
    setChecking(true)
    setHostDiagFailed(false)
    setMineruProbeResult(null)
    lastHostDiagCheckedAtRef.current = latestInputRef.current.setup.diagnostics?.checkedAt
    playUiSound('tap')

    const measureMineru = async () => {
      if (!checkMineruReadiness) return null
      const start = performance.now()
      try {
        const result = await checkMineruReadiness()
        const ms = result.elapsedMs ?? Math.max(0, Math.round(performance.now() - start))
        const ok = result.status === 'ready' && result.verified
        const detail = `${result.summary}${result.errorCode && result.errorCode !== 'OK' ? ` (${result.errorCode})` : ''}`
        return { status: (ok ? 'ok' : 'warn') as 'ok' | 'warn', detail, ms, verified: result.verified }
      } catch {
        return { status: 'warn' as const, detail: 'MinerU 实时探测未通过', ms: Math.max(0, Math.round(performance.now() - start)), verified: false }
      }
    }

    let hostOk = false
    let mineruProbe: Awaited<ReturnType<typeof measureMineru>> = null
    try {
      const [ok, probe] = await Promise.all([
        run({ command: 'settings.check-diagnostics', payload: {} }).catch(() => false),
        measureMineru(),
      ])
      hostOk = ok
      mineruProbe = probe
    } finally {
      setHostDiagFailed(!hostOk)
      if (hostOk) {
        setDiagRequested(true)
      }
      if (mineruProbe) {
        setMineruProbeResult(mineruProbe)
      }
      setChecking(false)
      playUiSound('done')
    }
  }

  async function copy(id: string, text: string) {
    if (!text) return
    if (!navigator.clipboard?.writeText) return setLocalSaveError('这里不能自动复制，请手动选中再复制。')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(id)
      playUiSound('done')
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(null), 1500)
    } catch { setLocalSaveError('没复制上，请手动选中再复制。') }
  }

  const tone = activeLightTheme ? 'lit' as const : 'dim' as const
  const roles = tablet?.roles ?? []
  const devices = tablet?.devices ?? []
  const inPlay = ['Playing', 'Paused'].includes(state.session.state)

  if (inVoiceView) {
    const sample = /(\d+)\/15 秒.*音量\s*(-?\d+).*底噪\s*(-?\d+)/.exec(setup.voiceStep ?? '')
    const level = sample ? Math.min(1, Math.max(0, (Number(sample[2]) - Number(sample[3])) / 24)) : 0
    const step = setup.voiceStep?.startsWith('复刻完成') ? '录好了，主持人现在用你的声音。' : setup.voiceStep
    const working = setup.busy && !setup.recordingVoice
    const bad = !working && /小|失败|错误|拒绝|重|未/.test(step ?? '') && !setup.recordingVoice
    const hint = voiceDeleteError || (sample ? '用平时说话的声音，念这一段' : step) || (setup.ownVoice ? '你的声音已经录好了' : '用平时说话的声音，念这一段，一共十五秒')
    return <RecordPage tone={tone} onWindow={top.onWindow} hint={hint} bad={Boolean(voiceDeleteError) || bad} words={VOICE_READ_LINE}
      lit={setup.recordingVoice ? litChars : working ? 0 : VOICE_READ_LINE.length} onBack={setup.recordingVoice ? undefined : { label: setup.ownVoice ? '返回设置' : '不录了', onPress: leaveRecord }}
      meter={setup.recordingVoice ? { seconds: Number(sample?.[1] ?? 0), level: reading ? level : 0, verdict: !reading ? '先别说话，听一下房间' : level < 0.3 ? '大声一点' : <Mark>音量正好</Mark> } : undefined}>
      {setup.recordingVoice
        ? <button type="button" className="bt q" {...once('settings.cancel-enrollment')} disabled={isPending('settings.cancel-enrollment')}>取消录音</button>
        : working ? null : setup.ownVoice ? <>
          <button type="button" className="bt" {...once('settings.refresh-enrollment')}>用这个声音</button>
          <Hold className="mini" label="按住删除" aria-label="按住删除云端的声音" disabled={setup.busy || inPlay} onDone={() => void deleteVoice()} />
          {inPlay && <span className="t2">玩着的时候不能删</span>}
        </> : <>
          <button type="button" className="bt" disabled={!consent || setup.busy || setup.micTesting || state.host.isBusy || isPending('settings.enroll')} aria-busy={isPending('settings.enroll') || undefined}
            onClick={() => fireLocked('settings.enroll', () => { setConsent(false); return run({ command: 'settings.enroll', payload: { consent: true } }) })}>{bad ? '重录' : '开始录'}</button>
          <Consent on={consent} disabled={setup.busy} onToggle={() => setConsent(on => !on)}>这是我本人的声音。同意把这十五秒发给阿里云百炼生成音色，可能产生费用；本机不留录音，云端的声音局后由我删除。</Consent>
        </>}
    </RecordPage>
  }

  const usable = setup.models.filter(model => model.availability !== 'Unavailable')
  const picked = value.modelId && value.modelId !== 'none' ? value.modelId : ''
  const missing = picked && !usable.some(model => model.id === picked)
  const currentModel = usable.find(model => model.id === picked)
  const models = [
    ...usable.map((model, index) => ({ id: model.id, name: displayHostModel(model.label) === '当前模型' ? `当前模型 ${index + 1}` : displayHostModel(model.label) })),
    ...(missing ? [{ id: picked, name: displayHostModel(setup.models.find(model => model.id === picked)?.label ?? picked), disabled: true }] : []),
  ]
  const modelName = models.find(model => model.id === picked)?.name
  const voices = setup.voices.filter(voice => voice.id !== 'none').map(voice => {
    const [name, note] = voice.label.split(/\s+·\s+/, 2)
    return voice.id === 'local-captions' ? { id: voice.id, name: '不念，只出字', silent: true } : { id: voice.id, name, note }
  })
  const ready = Boolean(picked) && Boolean(value.voiceId) && value.voiceId !== 'none'
  // 「发现几个候选」每次检测完都会有，不是要处理的事
  const status = setup.status && !['就绪', '已就绪', '已保存'].includes(setup.status) && !/^发现 \d+ 个候选/.test(setup.status) ? setup.status : ''
  const note = !ready ? {
    text: `开局前要先选好${picked ? '' : '主持模型'}${!picked && !(value.voiceId && value.voiceId !== 'none') ? '和' : ''}${value.voiceId && value.voiceId !== 'none' ? '' : '声音'}。${generalSaved ? '别的设置已经存好了。' : ''}`,
    action: section === 'host' ? undefined : { label: '去选', onPress: () => setSection('host') },
  } : status ? { text: status } : undefined
  const holdToTalk = (value.dictationMode ?? 'Vad') === 'PushToTalk'
  const vad = value.dictationVadSilenceMs ?? 420
  const memory = MEMORY.reduce((best, item) => Math.abs(item.tokens - value.contextTokens) < Math.abs(best.tokens - value.contextTokens) ? item : best).id
  const cover = state.session.publicCoverHash

  const firewall = tablet?.running ? tablet.firewall : null
  const blocked = firewall?.state === 'BlockedOrMissing' || firewall?.state === 'Error'
  const online = devices.filter(device => device.online).length
  const lost = devices.length - online

  const activeChecking = Boolean(setup.diagnostics?.checking) || checking
  const checks = CHECKS.map((_, index): { status: 'ok' | 'warn' | 'idle' | 'running'; detail: string; ms?: number } => {
    const live = [setup.diagnostics?.ocr, setup.diagnostics?.mineru, setup.diagnostics?.voices, setup.diagnostics?.dictation, setup.diagnostics?.models][index]
    // 电脑端没接这条实时检查时，用体检自己查出来的结果，不拿「没核实」盖住它
    if (index === 1 && mineruProbeResult && !activeChecking && (mineruProbeResult.verified || !live)) return mineruProbeResult
    if (live && !hostDiagFailed) return {
      status: live.status === 'ok' ? 'ok' : live.status === 'idle' ? 'idle' : 'warn', ms: live.elapsedMs,
      detail: index === 3 && live.status === 'ok' && micOptions.length > 0 && !live.summary.includes('麦克风') ? `${live.summary}，${micOptions.length} 个麦克风` : live.summary,
    }
    if (activeChecking) return { status: 'running', detail: '正在检查' }
    if (hostDiagFailed) return { status: 'warn', detail: '这次没检查成，再点一次重新检查' }
    if (!diagRequested) return { status: 'idle', detail: index === 3 && setup.dictationAvailable === false ? '没找到听写模型' : '还没检查' }
    const [ok, good, poor] = [
      [Boolean(setup.ocrPythonPath), '已指定识别程序', '没有指定识别程序，扫描件会试着用别的办法读'],
      [Boolean(setup.mineruAvailable ?? setup.mineruExecutable), 'MinerU 可用', setup.mineruExecutable ? '指定的位置找不到 MinerU' : '找不到 MinerU 4.0.1，可以自己指定位置'],
      [setup.voices.length > 0, `${setup.voices.length} 个声音`, '一个能用的声音都没有'],
      [setup.dictationAvailable !== false, `${micOptions.length} 个麦克风`, '缺少 Qwen3-ASR 0.6B 模型'],
      [usable.length > 0, '连得上', '一个能用的模型都没有'],
    ][index] as [boolean, string, string]
    return { status: ok ? 'ok' : 'warn', detail: ok ? good : poor }
  })
  const pathTools = (index: number) => {
    const [path, clear, pick, clearLabel, pickLabel] = index === 0
      ? [setup.ocrPythonPath, 'settings.clear-ocr', 'settings.pick-ocr', '不用这个识别程序', '指定识别程序'] as const
      : [setup.mineruExecutable, 'settings.clear-mineru', 'settings.pick-mineru', '不用这个文档工具', '指定文档工具'] as const
    return <>{path && <><span className="t2 path" title={path}>{path}</span><button type="button" className="tx" data-testid={index ? 'diagnostics-clear-mineru' : 'diagnostics-clear-ocr'} aria-label={clearLabel} {...once(clear)}>清掉</button></>}
      <button type="button" className="tx" data-testid={index ? 'diagnostics-mineru-path' : 'diagnostics-ocr-path'} aria-label={pickLabel} {...once(pick)}>{path ? '换一个' : '指定位置'}</button></>
  }
  const mineru = setup.diagnostics?.mineru
  const dictation = setup.diagnostics?.dictation
  const troubles: Trouble[] = [
    ...checks.flatMap((check, index) => check.status !== 'warn' ? [] : [{
      id: CHECKS[index], label: `${CHECKS[index]}要处理`, title: BROKEN[index],
      text: index === 1 && mineru?.detail && !mineruProbeResult?.verified ? `${check.detail}，${mineru.detail}` : index === 3 && dictation?.detail && !hostDiagFailed ? `${check.detail}，${dictation.detail}` : check.detail,
      children: index < 2 ? pathTools(index)
        : index === 2 ? <button type="button" className="bt q" {...once('settings.check-voices')}>找声音</button>
        : index === 3 ? <>{dictation?.folderPath && <button type="button" className="tx" onClick={() => void copy('folder', dictation.folderPath ?? '')}>{copied === 'folder' ? '已复制' : '复制位置'}</button>}
          <button type="button" className="bt q" {...once('settings.open-dictation-folder')} disabled={isPending('settings.open-dictation-folder')}>打开模型文件夹</button></>
        : <button type="button" className="bt q" onClick={() => { setSection('host'); setModelOpen(true) }}>去选模型</button>,
      more: index === 1 && (mineru?.setupCommand || mineru?.errorCode) && mineru.status !== 'ok' ? <details><summary>怎么装</summary>
          {mineru.setupCommand && <div className="r"><code>{mineru.setupCommand}</code><button type="button" className="tx" onClick={() => void copy('setup', mineru.setupCommand ?? '')}>{copied === 'setup' ? '已复制' : '复制命令'}</button></div>}
          {mineru.errorCode && <p className="t2 sm">错误代码 {mineru.errorCode}</p>}</details>
        : index === 3 && dictation?.missingItems?.length ? <details><summary>缺哪些文件</summary><p className="t2">{dictation.missingItems.join('、')}</p></details> : undefined,
    }]),
    ...(blocked && firewall ? [{ id: 'firewall', label: '防火墙要处理', title: '平板可能连不进来', text: firewall.statusText || '防火墙没有放行',
      children: <button type="button" className="bt q" onClick={() => setSection('tablet')}>去放行</button> }] : []),
  ]
  const measured = checks.some(check => check.status === 'ok' || check.status === 'warn')

  const titles: Record<SettingsSection, React.ReactNode> = {
    preset: '今晚是哪种桌', host: '谁来主持', dictation: '说一句试试', appearance: '隔着桌子看得清吗', prompts: '主持人照着什么说话',
    tablet: !tablet?.running ? '平板现在连不进来' : !devices.length ? '还没有平板连上' : lost && online ? `${count(online)}台连着，${count(lost)}台断了`
      : lost ? `${count(lost)}台都断了` : online === 1 ? '连着一台' : `${count(online)}台都连着`,
    diagnostics: activeChecking ? '正在检查' : troubles.length ? <><Mark>{count(troubles.length)}处</Mark> 要处理</> : measured ? '都正常' : '还没检查过',
  }

  return <SettingsFrame tone={tone} top={top} section={section} onSection={next => { setSection(next); setLocalSaveError('') }} title={titles[section]} note={note} error={validationMessage || saveError || localSaveError}
    aside={section === 'tablet' && onOpenQr ? <button type="button" className="bt q" onClick={onOpenQr}>{devices.length ? '再连一台' : '连一台'}</button>
      : section === 'diagnostics' ? <button type="button" className={measured ? 'bt q' : 'bt'} data-testid="diagnostics-rerun" disabled={activeChecking} onClick={() => void runDiagnostics()}>{activeChecking ? '检查中' : measured ? '重新检查' : '全部检查'}</button> : undefined}
    sheet={modelOpen && <ModelSheet models={models} current={picked} loading={setup.discovering} refreshing={setup.busy || setup.discovering || isPending('settings.refresh-models')}
      effort={{ options: (Object.keys(LEVELS) as Effort[]).filter(id => id === 'default' || currentModel?.supportedReasoningEfforts?.includes(id)).map(id => ({ id, label: LEVELS[id], disabled: !onSelectEffort })), value: effort ?? 'default', onPick: id => onSelectEffort?.(id as Effort) }}
      onRefresh={once('settings.refresh-models').onClick} onPick={id => { commitImmediate('modelId', id); setModelOpen(false) }} onClose={() => setModelOpen(false)} />}>
    {section === 'preset' && <ExperiencePanel setup={setup} run={run} />}

    {section === 'host' && <>
      <VoiceCards voices={voices} value={value.voiceId} playing={voicePreviewingId !== null && (state.host.isSpeaking || !voicePreviewSeenSpeakingRef.current) ? voicePreviewingId : null}
        canTry={!setup.busy && !state.host.isBusy && !voicePreviewBusy} disabled={setup.busy} onPick={id => commitImmediate('voiceId', id)} onTry={previewVoiceOnly} />
      <Line name="录自己的声音"><button ref={recordButton} type="button" className="bt q" aria-label={setup.ownVoice ? '管理自己的声音' : '去录自己的声音'} disabled={setup.feedback === undefined && !setup.ownVoice} onClick={() => setVoiceOpen(true)}>{setup.ownVoice ? '管理' : '去录'}</button></Line>
      <Line name="模型" testId="settings-row-model"><button id="actual-model" type="button" className="bt q" aria-label={`${modelName ?? '还没选'}${missing ? '，现在用不了' : ''}，换模型`} aria-haspopup="dialog" aria-expanded={modelOpen} disabled={setup.busy} onClick={() => setModelOpen(true)}>
        {modelName ? <><ModelMark name={modelName} />{modelName}{missing && <small>用不了</small>}</> : '选一个'}<Icon name="down" /></button></Line>
      <Line name="语速" testId="settings-row-speech-speed"><span className="sld"><Slider label="朗读语速" testId="settings-speech-speed-slider" min={0.8} max={1.5} step={0.05} value={speedDraft} text={`${speedDraft.toFixed(2)} 倍`}
        onStart={() => { speedDraggingRef.current = true }} onChange={handleSpeedDraftChange} onCommit={flushSpeechSpeed} /></span>
        <span className="val num" data-testid="settings-speech-speed-value">{speedDraft.toFixed(2).replace(/0$/, '')}×</span></Line>
      <Toggle label="写好就念" on={value.autoRead} onToggle={on => commitImmediate('autoRead', on)} />
      <Toggle label="等太久响一声" on={Boolean(setup.feedback)} disabled={setup.feedback === undefined || once('settings.toggle-feedback').disabled} onToggle={once('settings.toggle-feedback').onClick} />
      <div data-sound-skip><Toggle label="按键声" on={sound} onToggle={toggleSound} /></div>
      <Line name="记住多少对话" testId="settings-row-context"><Seg label="记住多少对话" options={MEMORY} value={memory} onPick={id => commitImmediate('contextTokens', MEMORY.find(item => item.id === id)!.tokens)} /></Line>
    </>}

    {section === 'dictation' && <>
      <MicTest testing={Boolean(setup.micTesting)} level={micLevel} busy={isPending('settings.toggle-mic-test')} disabled={setup.busy || setup.dictationAvailable === false || isPending('settings.toggle-mic-test')}
        onToggle={() => fireLocked('settings.toggle-mic-test', () => run({ command: 'settings.toggle-mic-test', payload: { device: activeMic } }))} />
      <Line name="麦克风"><IconButton icon="refresh" label="重新找麦克风" {...once('settings.refresh-microphones')} /><Drop label="麦克风设备" value={activeMic} options={micOptions} disabled={setup.busy} onPick={id => commitImmediate('dictationDevice', id)} /></Line>
      <Line name="怎么开始听"><Seg label="怎么开始听" options={[{ id: 'Vad', label: '说完自动停' }, { id: 'PushToTalk', label: '按住说话' }]} value={holdToTalk ? 'PushToTalk' : 'Vad'} onPick={id => commitImmediate('dictationMode', id as 'Vad' | 'PushToTalk')} /></Line>
      {!holdToTalk && <Line name="停多久算说完" testId="dictation-pause-threshold"><span className="sld"><Slider label="停多久算说完" min={300} max={3000} step={10} value={Math.min(3000, Math.max(300, vad))} text={`${(vad / 1000).toFixed(2)} 秒`}
        onChange={next => commitNumber('dictationVadSilenceMs', next)} onCommit={() => { if (dirtyNumberRef.current) commitFlushNumber('dictationVadSilenceMs') }} /></span><span className="val num">{(vad / 1000).toFixed(2)} 秒</span></Line>}
    </>}

    {section === 'appearance' && <>
      <StagePreview scale={NARRATION_SIZE_OPTIONS.find(option => option.value === narrationSize)?.scale ?? 1} strength={backdropStrength} art={cover && /^[a-f0-9]{64}$/.test(cover) ? `/public-cover/${cover}` : null} />
      <Line name="主持字幕"><Seg label="主持字幕" options={NARRATION_SIZE_OPTIONS.map(option => ({ id: option.value, label: option.label }))} value={narrationSize} onPick={id => setNarrationSize(id as NarrationSizeKey)} /></Line>
      <Line name="背景画面"><span className="sld"><Slider label="主持背景画面浓淡" step={5} value={backdropStrength} text={backdropStrength ? `${backdropStrength}%` : '已关闭'} onChange={setHostBackdropStrength} /></span><span className="val num">{backdropStrength ? `${backdropStrength}%` : '关'}</span></Line>
      <Line name="灯光"><Seg label="灯光" options={[{ id: 'lit', label: '开局自动熄灯' }, { id: 'dim', label: '一直暗' }]} value={tone} onPick={id => commitImmediate('lightTheme', id === 'lit')} /></Line>
      <Line name="整体大小"><Seg label="整体大小" options={ZOOMS} value={ZOOMS.find(option => Math.abs(Number(option.id) - value.zoom) < 0.01)?.id ?? ''} onPick={changeZoom} /></Line>
      <Toggle label="动效" on={value.motion ?? true} onToggle={on => commitImmediate('motion', on)} />
    </>}

    {section === 'tablet' && <>
      {tabletError && <p className="err" role="alert">{tabletError}</p>}
      <TabletLines tablets={devices.map((device, index) => {
        const seats = tablet?.seats ?? []
        return { id: device.id, name: device.roleName || '还没选角色', device: device.label, admin: device.admin, online: device.online, face: seatImages(seats, false)[seats.findIndex(seat => seat.deviceId === device.id)] ?? null,
          action: !device.online ? undefined : device.admin ? <Hold className="mini" label="按住撤下" aria-label={`按住撤下${device.label}的管理员`} data-testid="tablet-revoke-hold" onDone={() => void tabletEdit('device-admin', index, 0, false)} />
            : <button type="button" className="tx" data-testid="tablet-grant-admin" aria-label={`把${device.label}设为管理员`} onClick={() => void tabletEdit('device-admin', index)}>设为管理员</button> }
      })} />
      <Toggle label="让平板连进来" on={Boolean(tablet?.running)} disabled={isPending('tablet.toggle')} onToggle={() => fireLocked('tablet.toggle', () => run({ command: 'tablet.toggle', payload: {} }))} />
      {tablet?.error && <p className="err" role="alert">{tablet.error}</p>}
      {roles.some(role => role.cards.length) && (() => {
        const cards = roles.flatMap(role => role.cards)
        const now = showGrants ? 'each' : cards.every(card => card.granted) ? 'all' : cards.some(card => card.granted) ? 'each' : 'none'
        return <><Line name="允许看解锁后的手机卡"><Seg label="允许看解锁后的手机卡" options={[{ id: 'all', label: '全部', disabled: granting }, { id: 'each', label: '逐个定' }, { id: 'none', label: '先不给', disabled: granting }]} value={now}
          onPick={id => { setShowGrants(id === 'each'); if (id !== 'each') void grantAll(id === 'all') }} /></Line>
          {now === 'each' && <div className="each">{roles.map((role, row) => role.cards.length > 0 && <div key={role.label}><b className="s">{role.label}</b>{role.cards.map((card, column) =>
            <Toggle key={card.label} label={card.label} on={card.granted} disabled={granting} onToggle={on => void tabletEdit('grant', row, column, on)} />)}</div>)}</div>}</>
      })()}
      {tablet?.grantStatus && <p role="status" className="t2 tip">{tablet.grantStatus}</p>}
      {roles.length > 0 && <Line name="请人离座" note={freeing ? '按住名字，把那个位子空出来' : '坐错了或者平板坏了'}><button type="button" className="tx" aria-expanded={freeing} onClick={() => setFreeing(on => !on)}>{freeing ? '收起' : '选人'}</button></Line>}
      {freeing && <div className="wrap">{roles.map((role, row) =>
        <Hold key={role.label} className="mini" label={role.label} aria-label={`按住让${role.label}离座`} onDone={() => void tabletEdit('release-role', row)} />)}</div>}
      {devices.filter(device => device.admin).length > 1 && <Line name="撤下所有管理员"><Hold className="mini" label="按住全撤" onDone={() => void tabletEdit('clear-admins', 0, 0, false)} /></Line>}
      {tablet?.running && tablet.takeoverPin && <Line name="管理员接管码" testId="settings-takeover-card" note={tablet.takeoverPin.isLockedOut ? <span role="alert" data-testid="settings-takeover-lockout">连着输错五次，锁住了，换一个新的</span>
        : tablet.takeoverPin.isActive ? <span data-testid="settings-takeover-countdown">还能用 {tablet.takeoverPin.countdown}，剩 {tablet.takeoverPin.remainingAttempts} 次机会</span> : '管理员的平板坏了，用它换一台'}>
        {tablet.takeoverPin.isActive && <Peek text={tablet.takeoverPin.activePin} label="按住看" testId="settings-takeover-pin" />}
        {(tablet.takeoverPin.isActive || tablet.takeoverPin.isLockedOut) && <button type="button" className="tx" data-testid="settings-takeover-revoke" onClick={() => void tabletEdit('revoke-takeover-pin', 0, 0, false)}>作废</button>}
        <button type="button" className="tx" data-testid="settings-takeover-generate" onClick={() => void tabletEdit('generate-takeover-pin')}>{tablet.takeoverPin.isActive || tablet.takeoverPin.isLockedOut ? '换一个' : '生成'}</button></Line>}
      {firewall && <Line name="防火墙" testId="settings-firewall-card" note={<span data-testid="settings-firewall-status">{firewall.state === 'Ready' ? '已放行' : firewall.statusText || '还没检查'}</span>}>
        {blocked && firewall.canConfigure && <button type="button" className="bt" data-testid="settings-firewall-configure" disabled={firewall.isBusy} aria-busy={firewall.isBusy || undefined} onClick={() => void tabletEdit('configure-firewall')}>一键放行</button>}
        <button type="button" className="tx" data-testid="settings-firewall-check" disabled={firewall.isBusy} onClick={() => void tabletEdit('check-firewall')}>{firewall.isBusy ? '检查中' : '检查'}</button>
        <button type="button" className="tx" data-testid="settings-firewall-open-settings" onClick={() => void tabletEdit('open-firewall-settings')}>系统设置</button></Line>}
      {blocked && firewall && (firewall.hintText || firewall.commandText) && <div className="todo">{firewall.hintText && <p className="t2">{firewall.hintText}</p>}
        {firewall.commandText && <div className="r"><code data-testid="settings-firewall-command">{firewall.commandText}</code><button type="button" className="tx" data-testid="settings-firewall-copy"
          onClick={() => { void tabletEdit('copy-firewall-command'); void copy('firewall', firewall.commandText) }}>{copied === 'firewall' ? '已复制' : '复制命令'}</button></div>}</div>}
    </>}

    {section === 'prompts' && <Prompts copied={copied} onCopy={(id, text) => void copy(id, text)} items={[
      { id: 'host', title: '开场与控场', text: setup.hostPrompt ?? '' }, { id: 'flow', title: '流程推进与纠偏', text: setup.flowPrompt ?? '' }]} />}

    {section === 'diagnostics' && <>
      <Troubles items={troubles} />
      {checks.map((check, index) => check.status !== 'warn' && <Line key={CHECKS[index]} name={CHECKS[index]} testId={`diagnostics-${check.status}`}>
        <span className="t2" data-testid="diagnostics-check-detail">{check.detail}{took(check.ms)}</span>{index < 2 && pathTools(index)}</Line>)}
      <Line name="平板连接"><span className="t2">{!tablet?.running ? '没有打开' : `${online} 台${firewall?.state === 'Ready' ? '，防火墙已放行' : ''}`}</span></Line>
      <Line name="软件版本"><span className="t2" role="status" data-testid="update-check-status">{setup.updateStatus ?? '尚未检查'}</span>
        {setup.updateCheckBusy ? <button type="button" className="tx" {...once('settings.cancel-update-check')} disabled={isPending('settings.cancel-update-check')}>取消检查</button>
          : <button type="button" className="tx" {...once('settings.check-updates')}>检查更新</button>}</Line>
      <Line name="运行日志"><button type="button" className="tx" {...once('settings.export-logs')} disabled={!setup.canExportLogs || once('settings.export-logs').disabled}>导出</button></Line>
    </>}
  </SettingsFrame>
}
