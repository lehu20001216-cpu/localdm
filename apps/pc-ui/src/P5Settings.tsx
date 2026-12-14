import { paletteVariables, readPack } from './runtimePack'
import { BackdropControl } from './HostBackdrop'
import { HostModelMark, displayHostModel } from './HostModelMark'
import { ExperiencePanel } from './ExperiencePanel'
import './experience.css'
import './styles/voice-session.css'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { Activity, BookText, ChevronDown, Mic, Sun, Tablet, UserRound } from 'lucide-react'
import { HoldButton } from './components/ui'
import { isUiSoundEnabled, playUiSound, setUiSoundEnabled } from './ui-sound'
import type { PcActionRequest, PcSettingsInput, PcShellSnapshot } from './pc-shell-contract'
import { durationMs } from './styles/designSpec.generated'

type Section = 'host' | 'dictation' | 'appearance' | 'tablet' | 'diagnostics' | 'prompts'
type Run = (request: PcActionRequest) => Promise<boolean>
type P5SettingsProps = {
  state: PcShellSnapshot
  run: Run
  value: PcSettingsInput
  activeLightTheme: boolean
  activeMic: string
  micOptions: string[]
  micLevel: number
  validationMessage?: string
  updateImmediate: <K extends keyof PcSettingsInput>(key: K, value: PcSettingsInput[K]) => void
  updateNumber: (key: 'contextTokens' | 'dictationVadSilenceMs', value: number) => void
  flushNumber: (key: 'contextTokens' | 'dictationVadSilenceMs') => void
  soundEnabled?: boolean
  onToggleUiSound?: () => void
}

const sections: { id: Section; label: string; Icon: typeof UserRound }[] = [
  { id: 'host', label: '主持人', Icon: UserRound },
  { id: 'dictation', label: '语音听写', Icon: Mic },
  { id: 'appearance', label: '外观', Icon: Sun },
  { id: 'tablet', label: '平板', Icon: Tablet },
  { id: 'diagnostics', label: '诊断', Icon: Activity },
  { id: 'prompts', label: '提示词', Icon: BookText },
]

const NARRATION_SIZE_KEY = 'localdm.pc.narrationSize'
const NARRATION_SIZE_EVENT = 'localdm:narration-size'
type NarrationSize = '16' | '20' | '24' | '30'
const narrationSizeOptions: { value: NarrationSize; label: string }[] = [
  { value: '16', label: '紧凑 16px' },
  { value: '20', label: '标准 20px' },
  { value: '24', label: '舒适 24px' },
  { value: '30', label: '剧场 30px' },
]
const zoomOptions = [
  { value: '0.8', label: '80%' },
  { value: '1', label: '100%' },
  { value: '1.25', label: '125%' },
  { value: '1.5', label: '150%' },
] as const

function normalizeNarrationSize(raw: string | null): NarrationSize {
  if (!raw) return '20'
  const v = raw.trim().toLowerCase()
  if (v === '16' || v === '16px' || v === 'compact') return '16'
  if (v === '24' || v === '24px' || v === 'comfortable') return '24'
  if (v === '30' || v === '30px' || v === 'theater') return '30'
  return '20'
}

function readNarrationSize(): NarrationSize {
  try {
    return typeof window !== 'undefined' ? normalizeNarrationSize(window.localStorage.getItem(NARRATION_SIZE_KEY)) : '20'
  } catch {
    return '20'
  }
}

function isModelVoiceSelected(v: PcSettingsInput): boolean {
  return !!v.modelId && v.modelId !== 'none' && !!v.voiceId && v.voiceId !== 'none'
}

function hasValidNumbers(v: PcSettingsInput): boolean {
  const vad = v.dictationVadSilenceMs ?? 420
  return Number.isSafeInteger(v.contextTokens) && v.contextTokens >= 8192 && v.contextTokens <= 2000000 &&
    Number.isSafeInteger(vad) && vad >= 300 && vad <= 3000
}

function P5Select({ id, label, value, options, disabled = false, onChange }: {
  id?: string
  label: string
  value: string
  options: { value: string; label: string; content?: ReactNode; disabled?: boolean }[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const listboxId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const current = options.find(option => option.value === value)

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [])

  function focusOption(target: 'selected' | 'first' | 'last' | number) {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])]
    if (!items.length) return
    let next: HTMLButtonElement | undefined
    if (target === 'selected') next = items.find(el => el.getAttribute('aria-selected') === 'true') ?? items[0]
    else if (target === 'first') next = items[0]
    else if (target === 'last') next = items[items.length - 1]
    else next = items[(target + items.length) % items.length]
    next?.focus()
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setOpen(true)
      const target = event.key === 'End' ? 'last' : event.key === 'Home' ? 'first' : 'selected'
      requestAnimationFrame(() => focusOption(target))
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    }
  }

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])]
    const currentIndex = items.findIndex(el => el === document.activeElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusOption(currentIndex < 0 ? 0 : currentIndex + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusOption(currentIndex < 0 ? items.length - 1 : currentIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusOption('first')
    } else if (event.key === 'End') {
      event.preventDefault()
      focusOption('last')
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="p5-select" ref={rootRef}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        data-slot="select-trigger"
        className={'p5-selbtn selbtn' + (open ? ' open' : '')}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        onClick={() => {
          if (disabled) return
          const next = !open
          setOpen(next)
          if (next) requestAnimationFrame(() => focusOption('selected'))
        }}
        onKeyDown={event => { if (!disabled) handleTriggerKeyDown(event) }}
      >
        <span>{current?.content ?? current?.label ?? value}</span><ChevronDown size={14} aria-hidden="true" />
      </button>
      <div
        ref={listRef}
        id={listboxId}
        className={'p5-pop pop glass' + (open ? ' open' : '')}
        role="listbox"
        aria-label={label}
        aria-hidden={!open}
        inert={!open}
        onKeyDown={handleListKeyDown}
      >
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-label={option.content ? option.label : undefined}
            tabIndex={open ? 0 : -1}
            aria-selected={value === option.value}
            disabled={option.disabled}
            className={'p5-opt opt' + (value === option.value ? ' on' : '')}
            onClick={() => {
              onChange(option.value)
              setOpen(false)
              playUiSound('tap')
              triggerRef.current?.focus()
            }}
          >
            <span>{option.content ?? option.label}</span><i aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  )
}

function P5Segmented<T extends string>({ label, value, options, onChange, testIds }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  testIds?: Partial<Record<T, string>>
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [indicator, setIndicator] = useState({ left: 0, width: 0 })

  useLayoutEffect(() => {
    const root = rootRef.current
    const active = root?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (active) setIndicator({ left: active.offsetLeft, width: active.offsetWidth })
    else setIndicator({ left: 0, width: 0 })
  }, [value, options.length])

  return (
    <div className="p5-segx segx" role="group" aria-label={label} ref={rootRef}>
      <i aria-hidden="true" style={{ left: indicator.left, width: indicator.width }} />
      {options.map(option => (
        <button key={option.value} type="button" data-testid={testIds?.[option.value]} aria-pressed={value === option.value} className={value === option.value ? 'on' : ''} onClick={() => { onChange(option.value); playUiSound('tap') }}>{option.label}</button>
      ))}
    </div>
  )
}

function P5Row({ label, description, children, className = '', ctrlClassName = '', labelId, testId }: { label: string; description?: string; children: ReactNode; className?: string; ctrlClassName?: string; labelId?: string; testId?: string }) {
  return (
    <div className={'p5-row row ' + className}>
      <div className="p5-lbl lbl"><strong id={labelId} data-testid={testId}>{label}</strong>{description ? <span>{description}</span> : null}</div>
      <div className={'p5-ctrls ctrls' + (ctrlClassName ? ` ${ctrlClassName}` : '')}>{children}</div>
    </div>
  )
}

// 选项名只走公开显示名。未识别的模型加序号区分，提交时仍用原始 ID。
function modelOption(value: string, rawName: string, index: number, disabled = false) {
  const name = displayHostModel(rawName)
  const suffix = disabled ? '（当前不可用）' : name === '当前模型' ? ` ${index + 1}` : ''
  return {
    value, disabled,
    label: name + suffix,
    content: <><HostModelMark label={rawName} />{suffix}</>,
  }
}

export function P5Settings({ state, run, value, activeLightTheme, activeMic, micOptions, micLevel, validationMessage, updateImmediate, updateNumber, flushNumber, soundEnabled, onToggleUiSound }: P5SettingsProps) {
  const setup = state.setup
  const [consent, setConsent] = useState(false)
  const autoReadLabelId = useId()
  const uiSoundLabelId = useId()
  const motionLabelId = useId()
  const [localSoundEnabled, setLocalSoundEnabled] = useState(isUiSoundEnabled)
  const resolvedSoundEnabled = soundEnabled ?? localSoundEnabled
  const handleToggleUiSound = () => {
    if (onToggleUiSound) {
      onToggleUiSound()
      return
    }
    const next = !localSoundEnabled
    setUiSoundEnabled(next)
    setLocalSoundEnabled(next)
  }
  const [section, setSection] = useState<Section>('host')
  useEffect(() => { if (section !== 'host') setConsent(false) }, [section])
  const [indicatorTop, setIndicatorTop] = useState(8)
  const [indicatorHeight, setIndicatorHeight] = useState(40)
  const navRef = useRef<HTMLElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const underRef = useRef<HTMLElement | null>(null)
  const [localTheme, setLocalTheme] = useState<'night' | 'day'>(activeLightTheme ? 'day' : 'night')
  const [voicePreviewing, setVoicePreviewing] = useState(false)
  const voiceTimerRef = useRef<number | null>(null)
  const [checks, setChecks] = useState<{ status: 'idle' | 'running' | 'ok' | 'warn'; detail: string; ms?: number; duration?: number }[]>([])
  const [checking, setChecking] = useState(false)
  const [checkSummary, setCheckSummary] = useState('尚未运行检查')
  const checkTimersRef = useRef<number[]>([])
  const [openPrompts, setOpenPrompts] = useState<string[]>([])
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const [narrationSize, setNarrationSize] = useState<NarrationSize>(readNarrationSize)
  const [saveError, setSaveError] = useState('')
  const [tabletError, setTabletError] = useState('')
  const [holdAttemptKeys, setHoldAttemptKeys] = useState<Record<string, number>>({})
  const fallbackNumTimerRef = useRef<number | null>(null)
  const dirtyNumberRef = useRef<'contextTokens' | 'dictationVadSilenceMs' | null>(null)
  const latestInputRef = useRef({ value, activeMic, setup, micOptions })
  latestInputRef.current = { value, activeMic, setup, micOptions }
  const flushNumberRef = useRef(flushNumber)
  flushNumberRef.current = flushNumber
  const runRef = useRef(run)
  runRef.current = run

  const measuredOnce = useRef(false)
  useEffect(() => {
    const nav = navRef.current
    const active = nav?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (!active) return
    // 设计稿 p5Nav 用 requestAnimationFrame 做首次定位：先以 CSS 默认 top/height 上屏，
    // 再在下一帧移到当前项，于是有 top/height .42s 过渡；后续切换同步赋值。
    if (!measuredOnce.current) {
      measuredOnce.current = true
      const raf = requestAnimationFrame(() => {
        setIndicatorTop(active.offsetTop)
        setIndicatorHeight(active.offsetHeight)
      })
      return () => cancelAnimationFrame(raf)
    }
    setIndicatorTop(active.offsetTop)
    setIndicatorHeight(active.offsetHeight)
  }, [section])

  useEffect(() => {
    setLocalTheme(activeLightTheme ? 'day' : 'night')
  }, [activeLightTheme])

  useEffect(() => {
    const onExternalNarrationSize = () => setNarrationSize(readNarrationSize())
    window.addEventListener(NARRATION_SIZE_EVENT, onExternalNarrationSize)
    return () => window.removeEventListener(NARRATION_SIZE_EVENT, onExternalNarrationSize)
  }, [])

  useEffect(() => () => {
    if (voiceTimerRef.current !== null) window.clearTimeout(voiceTimerRef.current)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    checkTimersRef.current.forEach(timer => window.clearTimeout(timer))
    underRef.current?.remove()
    if (fallbackNumTimerRef.current !== null) {
      window.clearTimeout(fallbackNumTimerRef.current)
      fallbackNumTimerRef.current = null
      const latest = latestInputRef.current
      if (!isModelVoiceSelected(latest.value) && !latest.setup.busy && hasValidNumbers(latest.value)) {
        const mic = latest.micOptions.includes(latest.value.dictationDevice ?? '') ? (latest.value.dictationDevice ?? '系统默认') : latest.activeMic
        void runRef.current({ command: 'settings.save', payload: { ...latest.value, dictationDevice: mic } })
      }
    } else if (dirtyNumberRef.current !== null) {
      flushNumberRef.current(dirtyNumberRef.current)
    }
  }, [])

  const pageId = section === 'host' ? 'p5s2' : section === 'dictation' || section === 'appearance' ? 'p5s3' : section === 'tablet' ? 'p5s4' : section === 'diagnostics' ? 'p5s5' : 'p5s6'
  const isAppearance = section === 'appearance'
  // Each half of the day/night reveal needs its own colors, including the
  // cloned underlay; the original day scene overrides inherited root tokens.
  const scenePalette = useMemo(() => {
    const t = isAppearance && readPack(setup.experienceJson)?.themes
    return t ? paletteVariables(localTheme === 'day' ? t.light : t.dark) as CSSProperties : undefined
  }, [isAppearance, localTheme, setup.experienceJson])
  const availableModels = setup.models.filter(model => model.availability !== 'Unavailable')
  const unavailableSelected = value.modelId && value.modelId !== 'none' && !availableModels.some(m => m.id === value.modelId)
    ? setup.models.find(m => m.id === value.modelId)
    : undefined
  const modelOptions = [
    { value: 'none', label: '未选择' },
    ...availableModels.map((model, index) => modelOption(model.id, model.label, index)),
    ...(value.modelId && value.modelId !== 'none' && !availableModels.some(m => m.id === value.modelId)
      ? [modelOption(value.modelId, unavailableSelected?.label ?? value.modelId, 0, true)]
      : []),
  ]
  const voiceOptions = [
    { value: 'none', label: '未选择' },
    ...setup.voices.map(voice => ({ value: voice.id, label: voice.label })),
  ]
  const contextMin = 8192
  const contextMax = 2000000
  const contextValue = Math.min(contextMax, Math.max(contextMin, value.contextTokens))
  const contextPct = `${((contextValue - contextMin) / (contextMax - contextMin)) * 100}%`
  const vadValue = value.dictationVadSilenceMs ?? 420
  const vadMin = 300
  const vadMax = 3000
  const vadPct = `${((Math.min(vadMax, Math.max(vadMin, vadValue)) - vadMin) / (vadMax - vadMin)) * 100}%`
  // 设计稿 `#p5s3 .meters i` 的 `--mh` 是写死的 9/14/…/22px（关键帧 100% 的终点值）。
  // 这里同样写死设计稿值，真实电平只用于 `--mlevel` 的整体纵向缩放（满电平=1，几何与设计稿一致）；
  // 若把电平乘进 `--mh`，采样器在动画结束后再读 `getKeyframes()` 时元素已回到静态高度，
  // 关键帧会被读成 4px→4px，与设计稿配不上（p5s3 的 14 条 p5meter 曾因此 outOfTol）。
  const meterScale = Math.min(1, Math.max(0, micLevel / 100))
  const widthValue = value.chatWidth ?? 'Standard'
  const dictationMode = value.dictationMode ?? 'Vad'
  const activeZoom = zoomOptions.find(option => Math.abs(Number(option.value) - value.zoom) < 0.01)?.value ?? ''
  const hasSelection = isModelVoiceSelected(value)
  const fallbackStatus = !hasSelection
    ? '尚未选择模型或音色：常规外观、字幕与听写设置仍会自动保存。'
    : setup.status && setup.status !== '就绪' && setup.status !== '已就绪' ? setup.status : ''
  const roles = state.tablet?.roles ?? []
  const devices = state.tablet?.devices ?? []
  const promptItems = [
    { id: 'host', title: '主持开场与控场', path: 'prompts/host_system.md', text: setup.hostPrompt ?? '' },
    { id: 'flow', title: '流程推进与纠偏', path: 'prompts/phase_flow.md', text: setup.flowPrompt ?? '' },
  ]

  function saveDirect(next: PcSettingsInput) {
    const mic = micOptions.includes(next.dictationDevice ?? '') ? (next.dictationDevice ?? '系统默认') : activeMic
    void run({ command: 'settings.save', payload: { ...next, dictationDevice: mic } }).then(ok => {
      setSaveError(ok ? '' : '设置未能保存到宿主，请检查状态后重试。')
    })
  }

  function commitImmediate<K extends keyof PcSettingsInput>(key: K, nextVal: PcSettingsInput[K]) {
    if (fallbackNumTimerRef.current !== null) {
      window.clearTimeout(fallbackNumTimerRef.current)
      fallbackNumTimerRef.current = null
    }
    dirtyNumberRef.current = null
    const next = { ...latestInputRef.current.value, [key]: nextVal }
    latestInputRef.current.value = next
    setSaveError('')
    updateImmediate(key, nextVal)
    if (!isModelVoiceSelected(next) && !setup.busy && hasValidNumbers(next)) {
      saveDirect(next)
    }
  }

  function commitNumber(key: 'contextTokens' | 'dictationVadSilenceMs', nextVal: number) {
    const next = { ...latestInputRef.current.value, [key]: nextVal }
    latestInputRef.current.value = next
    dirtyNumberRef.current = key
    updateNumber(key, nextVal)
    if (fallbackNumTimerRef.current !== null) {
      window.clearTimeout(fallbackNumTimerRef.current)
      fallbackNumTimerRef.current = null
    }
    if (!isModelVoiceSelected(next) && !setup.busy && hasValidNumbers(next)) {
      fallbackNumTimerRef.current = window.setTimeout(() => {
        fallbackNumTimerRef.current = null
        dirtyNumberRef.current = null
        saveDirect(latestInputRef.current.value)
      }, 350)
    }
  }

  function commitFlushNumber(key: 'contextTokens' | 'dictationVadSilenceMs') {
    dirtyNumberRef.current = null
    if (fallbackNumTimerRef.current !== null) {
      window.clearTimeout(fallbackNumTimerRef.current)
      fallbackNumTimerRef.current = null
      const next = latestInputRef.current.value
      if (!isModelVoiceSelected(next) && !setup.busy && hasValidNumbers(next)) {
        saveDirect(next)
      }
    }
    flushNumber(key)
  }

  function changeNarrationSize(nextSize: NarrationSize) {
    setNarrationSize(nextSize)
    try {
      window.localStorage.setItem(NARRATION_SIZE_KEY, nextSize)
    } catch { /* 忽略无持久化存储的环境 */ }
    window.dispatchEvent(new Event(NARRATION_SIZE_EVENT))
  }

  function changeZoom(nextZoomValue: string) {
    const nextZoom = Number(nextZoomValue)
    if (!Number.isFinite(nextZoom)) return
    void run({ command: 'window.zoom', payload: { zoom: nextZoom } })
    commitImmediate('zoom', nextZoom)
  }

  function spreadTheme(target: 'night' | 'day', event: ReactMouseEvent<HTMLButtonElement>) {
    if (target === localTheme) return
    const scene = sceneRef.current
    const card = event.currentTarget
    const reduced = document.querySelector('.fy-shell')?.getAttribute('data-motion') === 'off' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!scene || reduced) {
      setLocalTheme(target)
      commitImmediate('lightTheme', target === 'day')
      return
    }
    underRef.current?.remove()
    const under = scene.cloneNode(true) as HTMLElement
    under.classList.remove('sc-main')
    under.classList.add('sc-under')
    under.setAttribute('aria-hidden', 'true')
    under.inert = true
    scene.parentElement?.insertBefore(under, scene)
    underRef.current = under
    const cr = card.getBoundingClientRect()
    const sr = scene.getBoundingClientRect()
    const scale = sr.width / scene.offsetWidth || 1
    const cx = (cr.left + cr.width / 2 - sr.left) / scale
    const cy = (cr.top + cr.height / 2 - sr.top) / scale
    setLocalTheme(target)
    commitImmediate('lightTheme', target === 'day')
    scene.style.transition = 'none'
    scene.style.clipPath = `circle(0px at ${cx}px ${cy}px)`
    void scene.offsetWidth
    requestAnimationFrame(() => {
      scene.style.transition = `clip-path ${durationMs('--dur-850')}ms var(--ease-0d22-0d8-0d25-1)`
      scene.style.clipPath = `circle(1450px at ${cx}px ${cy}px)`
    })
    window.setTimeout(() => {
      under.remove()
      if (underRef.current === under) underRef.current = null
      scene.style.clipPath = ''
      scene.style.transition = ''
    }, 900)
  }

  function previewVoice() {
    // 设计稿 `#p5aud` 是开关（`toggleAud`）：试听中点一次就停（声纹收起、按钮 `.on` 摘下）。
    if (voicePreviewing) {
      if (voiceTimerRef.current !== null) { window.clearTimeout(voiceTimerRef.current); voiceTimerRef.current = null }
      setVoicePreviewing(false)
      void run({ command: 'voice.stop-reading', payload: {} })
      return
    }
    if (!value.voiceId || value.voiceId === 'none' || value.voiceId === 'local-captions' || setup.busy || state.host.isBusy) return
    void run({ command: 'settings.preview-selected-voice', payload: { text: value.voiceId } }).then(ok => {
      if (!ok) return
      setVoicePreviewing(true)
      if (voiceTimerRef.current !== null) window.clearTimeout(voiceTimerRef.current)
      voiceTimerRef.current = window.setTimeout(() => setVoicePreviewing(false), 3500)
    })
  }

  function toggleTabletEdit(operation: 'device-admin' | 'grant' | 'release-role', row: number, column = 0, desired = true, deviceId?: string) {
    setTabletError('')
    void run({ command: 'tablet.edit', payload: { operation, row, column, desired } }).then(ok => {
      if (!ok) {
        if (operation === 'device-admin' && !desired && deviceId) {
          setHoldAttemptKeys(prev => ({ ...prev, [deviceId]: (prev[deviceId] ?? 0) + 1 }))
        }
        setTabletError('平板操作未生效，请重试。')
      }
    })
  }

  const currentModel = setup.models.find(model => model.id === value.modelId && model.availability !== 'Unavailable')
  const modelCheckDescription = currentModel ? `${displayHostModel(currentModel.label)} 响应测试` : '检查本机模型通道'

  function runDiagnostics() {
    if (checking) return
    const reduced = document.querySelector('.fy-shell')?.getAttribute('data-motion') === 'off' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const checkMineruExecutable = () => {
      const currentSetup = latestInputRef.current.setup
      const available = currentSetup.mineruAvailable ?? !!currentSetup.mineruExecutable
      const source = currentSetup.mineruExecutable ? '自定义路径' : '默认路径'
      return available
        ? { ok: true, detail: `MinerU ${source}可用；导入仍检查版本、专用目录和遥测` }
        : { ok: false, detail: currentSetup.mineruExecutable ? '指定路径下未找到 MinerU' : '默认位置未找到 MinerU；可指定文档工具路径' }
    }
    const rows = [
      {
        name: 'OCR 文字识别',
        description: '扫描件与图片剧本提取',
        runCheck: async () => true,
        evaluate: checkMineruExecutable,
      },
      {
        name: 'PDF 解析',
        description: '页码拆分与版面读取',
        runCheck: async () => true,
        evaluate: checkMineruExecutable,
      },
      {
        name: '语音合成',
        description: '主持人台词朗读通道',
        runCheck: () => run({ command: 'settings.check-voices', payload: {} }),
        evaluate: (ranOk: boolean) => {
          const currentSetup = latestInputRef.current.setup
          if (!ranOk) return { ok: false, detail: '音色检测请求未通过' }
          return { ok: currentSetup.voices.length > 0, detail: currentSetup.voices.length > 0 ? '可用音色已列出' : '未发现可用音色' }
        },
      },
      {
        name: '听写',
        description: '本地语音转文字引擎',
        runCheck: () => run({ command: 'settings.refresh-microphones', payload: {} }),
        evaluate: (ranOk: boolean) => {
          const { setup: currentSetup, micOptions: currentMics } = latestInputRef.current
          if (!ranOk) return { ok: false, detail: '麦克风刷新请求未通过' }
          return { ok: currentSetup.dictationAvailable !== false, detail: currentSetup.dictationAvailable === false ? '宿主报告当前不可用' : `${currentMics.length} 个麦克风设备` }
        },
      },
      {
        name: '模型连接',
        description: modelCheckDescription,
        runCheck: () => run({ command: 'settings.refresh-models', payload: {} }),
        evaluate: (ranOk: boolean) => {
          const currentSetup = latestInputRef.current.setup
          if (!ranOk) return { ok: false, detail: '模型刷新请求未通过' }
          const hasAvailable = currentSetup.models.some(model => model.availability !== 'Unavailable')
          return { ok: hasAvailable, detail: hasAvailable ? '发现可用模型通道' : '未发现可用模型' }
        },
      },
    ]
    setChecking(true)
    setCheckSummary('正在逐项检查本地依赖与接口')
    setChecks(rows.map(() => ({ status: 'idle', detail: '排队中' })))
    checkTimersRef.current.forEach(timer => window.clearTimeout(timer))
    checkTimersRef.current = []
    const results = Array<boolean>(rows.length).fill(false)
    let completed = 0
    rows.forEach((row, index) => {
      const duration = 500 + (index % 3) * 260 + index * 110
      const startTimer = window.setTimeout(() => {
        setChecks(current => current.map((item, i) => i === index ? { ...item, status: 'running', detail: '检测中', duration } : item))
        const start = performance.now()
        const settle = (ranOk: boolean, elapsed: number, errorDetail?: string) => {
          const ms = Math.max(0, Math.round(elapsed))
          const remain = reduced ? 0 : Math.max(0, duration - elapsed)
          const finish = () => {
            const evaluated = errorDetail ? { ok: false, detail: errorDetail } : row.evaluate(ranOk)
            results[index] = evaluated.ok
            setChecks(current => current.map((item, i) => i === index ? { status: evaluated.ok ? 'ok' : 'warn', detail: evaluated.detail, ms, duration } : item))
            completed += 1
            if (completed === rows.length) {
              const okCount = results.filter(Boolean).length
              setCheckSummary(`${okCount} 项正常 · ${rows.length - okCount} 项需关注`)
              setChecking(false)
              playUiSound('done')
            }
          }
          if (remain <= 0) finish()
          else checkTimersRef.current.push(window.setTimeout(finish, remain))
        }
        void row.runCheck().then(
          ranOk => settle(ranOk, performance.now() - start),
          () => settle(false, performance.now() - start, '宿主检查未完成'),
        )
      }, reduced ? 0 : index * 180)
      checkTimersRef.current.push(startTimer)
    })
    playUiSound('tap')
  }

  async function copyPrompt(id: string, text: string) {
    if (!text || !navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedPrompt(id)
      playUiSound('done')
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedPrompt(null), 1500)
    } catch {
      setSaveError('剪贴板写入失败，请手动复制。')
    }
  }

  const scene = (
    <div id={pageId} className={'p5-scene p5-settings' + (isAppearance ? ' sc-layer sc-main' : '')} data-local={isAppearance ? localTheme : undefined} style={scenePalette} ref={sceneRef}>
      <div className="bgx" aria-hidden="true" />
      <div className="p5-settings-shell shell">
        <div className="p5-side side">
          <h1 className="p5-title stitle disp" data-testid="settings-title">设置</h1>
          <nav className="p5-snav snav glass" aria-label="设置分类" ref={navRef}>
            <i className="p5-nav-indicator ind" aria-hidden="true" style={{ top: indicatorTop, height: indicatorHeight }} />
            {sections.map(({ id, label, Icon }) => (
              <button key={id} type="button" data-testid={`settings-nav-${id}`} aria-pressed={section === id} className={section === id ? 'on' : ''} onClick={() => { setSection(id); playUiSound('tap') }}>
                <Icon size={16} strokeWidth={1.6} aria-hidden="true" />{label}
              </button>
            ))}
          </nav>
        </div>

        <div className="p5-main main">
          {section === 'host' && (
            <section className="p5-card card glass">
              <div className="p5-ch ch"><span>主持人</span><span>悬停每行看说明</span></div>
              <P5Row label="模型" description="用于主持台词生成与场控决策" testId="settings-row-model">
                <button type="button" className="p5-pbtn pbtn" data-testid="settings-row-refresh" disabled={setup.busy || setup.discovering} onClick={() => void run({ command: 'settings.refresh-models', payload: {} })}>刷新模型</button>
                <P5Select id="actual-model" label="模型选择" value={value.modelId || 'none'} options={modelOptions} disabled={setup.busy} onChange={v => commitImmediate('modelId', v)} />
              </P5Row>
              <P5Row label="朗读音色" description="主持人开口时的合成声音">
                <div className={'p5-vwave vwave' + (voicePreviewing ? ' go' : '')} aria-label={voicePreviewing ? '试听中' : undefined} aria-hidden={!voicePreviewing}>
                  {[8, 17, 11, 19, 13, 9].map((height, i) => <i key={i} style={{ '--h': `${height}px`, animationDelay: `${[0, .1, .22, .06, .18, .28][i]}s` } as CSSProperties} />)}
                </div>
                <button type="button" className={'p5-pbtn pbtn' + (voicePreviewing ? ' on' : '')} disabled={setup.busy || (!voicePreviewing && (state.host.isBusy || !value.voiceId || value.voiceId === 'none' || value.voiceId === 'local-captions'))} onClick={previewVoice}>试听</button>
                <button type="button" className="p5-pbtn pbtn" disabled={setup.busy} onClick={() => void run({ command: 'settings.check-voices', payload: {} })}>检测</button>
                <P5Select id="actual-voice" label="朗读音色" value={value.voiceId || 'none'} options={voiceOptions} disabled={setup.busy} onChange={v => commitImmediate('voiceId', v)} />
              </P5Row>
              {setup.feedback !== undefined && <details className="p5-voice-options" onToggle={event => { if (!event.currentTarget.open) setConsent(false) }}>
                <summary>声音进阶设置</summary>
                <P5Row label="等待提示音" description="等待语音超过六百毫秒，播放一次轻柔短音">
                  <button type="button" className={'p5-sw sw' + (setup.feedback ? ' on' : '')} role="switch" aria-label="等待提示音"
                    aria-checked={setup.feedback} disabled={setup.busy} onClick={() => void run({command:'settings.toggle-feedback',payload:{}})}><i /></button>
                </P5Row>
                {(!setup.ownVoice || setup.recordingVoice) && (
                  <section className="voice-reading" aria-label="录音朗读稿">
                    <p>使用默认麦克风，第一秒保持安静，然后连续朗读至少五秒，停顿不超过两秒。</p>
                    <blockquote>今天的天气很好，清晨的阳光照进窗子。我整理好桌面的物品，给自己倒了一杯水，准备开始新的一天。</blockquote>
                  </section>
                )}
                {!setup.ownVoice && !setup.recordingVoice && <>
                  <label><input type="checkbox" checked={consent} disabled={setup.busy} onChange={event => setConsent(event.target.checked)} />
                    我只录本人的声音，同意将通过质检的十五秒录音发送给阿里云百炼建立可合成语音的音色，可能产生费用。本机不留录音，云端音色将在局后由我删除。</label>
                </>}
                <p role="status">{setup.voiceStep}</p>
                {setup.recordingVoice ? <button className="p5-pbtn pbtn" type="button" onClick={()=>void run({command:'settings.cancel-enrollment',payload:{}})}>取消录音</button>
                : setup.ownVoice ? <>
                  <button type="button" className="p5-pbtn pbtn" disabled={setup.busy} onClick={()=>void run({command:'settings.refresh-enrollment',payload:{}})}>查询并使用</button>
                  <button type="button" className="p5-pbtn pbtn" disabled={setup.busy || ['Playing','Paused'].includes(state.session.state)} onClick={()=>void run({command:'settings.delete-enrollment',payload:{}})}>局后删除云端音色</button>
                </> : <button className="p5-pbtn pbtn" type="button" disabled={!consent || setup.busy || setup.micTesting || state.host.isBusy} onClick={() => {
                  setConsent(false)
                  void run({command:'settings.enroll',payload:{consent:true}})
                }}>开始录音并建档</button>}
              </details>}
              {/* 设计稿 #p5s2 主持人卡只有四行（模型 / 朗读音色 / 自动朗读 / 上下文长度）。
                * 「按键声」是产品保留的功能，不单占一行：并进「自动朗读」行右侧的小开关，
                * 卡片高度与设计稿四行一致（12-06 裁决）。 */}
              <P5Row label="自动朗读" description="生成新台词后自动播报语音" labelId={autoReadLabelId}>
                <span className="p5-sound-lbl" id={uiSoundLabelId}>按键声</span>
                <button id="actual-uisound" data-slot="switch" type="button" className={'p5-sw sw' + (resolvedSoundEnabled ? ' on' : '')} role="switch" aria-labelledby={uiSoundLabelId} aria-checked={resolvedSoundEnabled} data-sound-skip onClick={handleToggleUiSound}><i /></button>
                <button id="actual-autoread" data-slot="switch" type="button" className={'p5-sw sw' + (value.autoRead ? ' on' : '')} role="switch" aria-labelledby={autoReadLabelId} aria-checked={value.autoRead} onClick={() => commitImmediate('autoRead', !value.autoRead)}><i /></button>
              </P5Row>
              <P5Row label="上下文长度" description="每局保留的最近对话记忆上限" className="p5-context-row" ctrlClassName="sldr" testId="settings-row-context">
                <div className="p5-slider track" style={{ '--pct': contextPct } as CSSProperties}>
                  <div className="p5-rail railx"><div className="p5-fill fill" /><i className="p5-knob knob" /></div>
                  <input aria-label="上下文长度" type="range" min={contextMin} max={contextMax} step={4096} value={contextValue} onChange={event => commitNumber('contextTokens', Number(event.currentTarget.value))} onBlur={() => commitFlushNumber('contextTokens')} />
                </div>
                <span className="p5-num num">{value.contextTokens}</span>
              </P5Row>
            </section>
          )}

          {section === 'dictation' && (
            <section className="p5-card card glass">
              <h2 className="p5-ch ch">语音听写</h2>
              <P5Row label="听写方式" description="自动断句或按住说话">
                <P5Segmented label="听写方式" value={dictationMode} options={[{ value: 'Vad', label: '免按住自动分段' }, { value: 'PushToTalk', label: '手动按住开关' }]} testIds={{ Vad: 'dictation-seg-auto', PushToTalk: 'dictation-seg-hold' }} onChange={v => commitImmediate('dictationMode', v)} />
              </P5Row>
              <P5Row label="停顿分段阈值" description="说话停顿超过该时长即收句" ctrlClassName="sldr" testId="dictation-pause-threshold">
                <div className="p5-slider track" style={{ '--pct': vadPct } as CSSProperties}>
                  <div className="p5-rail railx"><div className="p5-fill fill" /><i className="p5-knob knob" /></div>
                  <input aria-label="停顿分段阈值（毫秒）" type="range" min={vadMin} max={vadMax} step={10} value={vadValue} onChange={event => commitNumber('dictationVadSilenceMs', Number(event.currentTarget.value))} onBlur={() => commitFlushNumber('dictationVadSilenceMs')} />
                </div>
                <span className="p5-num num">{vadValue} ms</span>
              </P5Row>
              <P5Row label="麦克风电平" description="确认收音设备工作正常" className="p5-mic-row" ctrlClassName="micwrap">
                <div className={'p5-meters meters' + (setup.micTesting ? ' on' : '')} role="progressbar" aria-label="麦克风电平" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(micLevel)}>
                  {[9, 14, 18, 12, 20, 16, 11, 21, 15, 19, 13, 22, 17, 12].map((height, i) => <i key={i} style={{ '--mh': `${height}px`, '--mlevel': meterScale, animationDelay: `${[0, .07, .14, .21, .05, .19, .11, .25, .09, .16, .04, .13, .22, .08][i]}s` } as CSSProperties} />)}
                </div>
                <button type="button" className={'p5-mbtn mbtn' + (setup.micTesting ? ' on' : '')} data-testid="dictation-mic-test" disabled={setup.busy || setup.dictationAvailable === false} onClick={() => void run({ command: 'settings.toggle-mic-test', payload: { device: activeMic } })}>{setup.micTesting ? '停止测试' : '测试麦克风'}</button>
              </P5Row>
              <P5Row label="麦克风设备" description="选择桌上收音使用的设备">
                <button type="button" className="p5-pbtn pbtn" disabled={setup.busy} onClick={() => void run({ command: 'settings.refresh-microphones', payload: {} })}>刷新</button>
                <P5Select id="actual-mic" label="麦克风设备" value={activeMic} options={micOptions.map(option => ({ value: option, label: option }))} disabled={setup.busy} onChange={v => commitImmediate('dictationDevice', v)} />
              </P5Row>
            </section>
          )}

          {section === 'appearance' && (
            <section className="p5-card card glass">
              <div className="p5-ch ch"><span>外观与主题</span><span>点击缩略台面切换</span></div>
              <div className="p5-themes themes" role="group" aria-label="主题">
                {(['night', 'day'] as const).map(theme => (
                  <button key={theme} type="button" aria-label={theme === 'night' ? '夜场' : '日场'} className={'p5-tcard tcard' + (localTheme === theme ? ' on' : '')} onClick={event => spreadTheme(theme, event)} aria-pressed={localTheme === theme}>
                    <div className={'p5-mini-stage mini-stage ' + theme}>
                      <div className="p5-mini-top mini-top"><i /><b /></div><div className="p5-mini-title mini-title"><i /><b /><em /></div>
                      <div className="p5-mini-ctrl mini-ctrl"><i className="lit" /><i className="lit" /><i className="lit" /><i className="lit" /><i /><i /></div><div className="p5-mini-rail mini-rail"><i /></div>
                    </div>
                    <div className="p5-tfoot tfoot"><span>{theme === 'night' ? (state.setup.experienceJson ? '夜场' : '夜场 · 暗红铜金') : (state.setup.experienceJson ? '日场' : '日场 · 暖纸朱红')}</span><i /></div>
                  </button>
                ))}
              </div>
              <ExperiencePanel setup={state.setup} run={run} />
              <P5Row label="主持背景画面" description="仅对可用的公开封面生效，调到零可完全关闭">
                <BackdropControl inline />
              </P5Row>
              <P5Row label="对话宽度" description="字幕与记录栏宽度" className="p5-width-row">
                <P5Segmented label="对话宽度" value={widthValue} options={[{ value: 'Standard', label: '标准' }, { value: 'Wide', label: '宽' }, { value: 'Full', label: '全宽' }]} onChange={v => commitImmediate('chatWidth', v)} />
              </P5Row>
              <P5Row label="主持字幕字号" description="调整主持台中央主字幕字号" className="p5-narration-size-row">
                <P5Segmented label="主持字幕字号" value={narrationSize} options={narrationSizeOptions} testIds={{ '16': 'appearance-narration-16', '20': 'appearance-narration-20', '24': 'appearance-narration-24', '30': 'appearance-narration-30' }} onChange={changeNarrationSize} />
              </P5Row>
              <P5Row label="界面缩放" description="调整桌面端整体界面比例" className="p5-zoom-row">
                <P5Segmented label="界面缩放" value={activeZoom} options={[...zoomOptions]} testIds={{ '0.8': 'appearance-zoom-80', '1': 'appearance-zoom-100', '1.25': 'appearance-zoom-125', '1.5': 'appearance-zoom-150' }} onChange={changeZoom} />
              </P5Row>
              <P5Row label="动效" labelId={motionLabelId} className="p5-motion-row">
                <button id="actual-motion" data-slot="switch" type="button" className={'p5-sw sw' + ((value.motion ?? true) ? ' on' : '')} role="switch" aria-labelledby={motionLabelId} aria-checked={value.motion ?? true} onClick={() => commitImmediate('motion', !(value.motion ?? true))}><i /></button>
              </P5Row>
            </section>
          )}

          {section === 'tablet' && (
            <>
              <section className="p5-card card glass">
                <div className="p5-ch ch"><span>已连平板 · {devices.length}</span><span>撤销管理员需按住</span></div>
                {devices.length > 0 ? <div className="p5-devs devs devs">
                  {devices.map((device, index) => (
                    <div key={device.id} className={'p5-dev dev' + (device.admin ? ' admin' : '')}>
                      <div className="p5-devtop devtop devtop"><span className="p5-devico devico devico"><Tablet size={20} strokeWidth={1.6} /></span>
                        <div className="p5-devinfo devinfo devinfo"><strong data-testid={`tablet-device-${index + 1}`}>{device.label}</strong><small><span>{device.roleName || '还没选角色'}</span><span className="p5-online online"><i />{device.online ? '在线' : '离线'}</span></small></div>
                        <span className="p5-abadge abadge" aria-hidden={!device.admin}>管理员</span>
                      </div>
                      <div className="p5-devact devact devact">
                        {device.online && (device.admin
                          ? <HoldButton key={`${device.id}-${holdAttemptKeys[device.id] ?? 0}`} className="p5-hold hold" data-testid="tablet-revoke-hold" variant="outline" tone="warning" size="sm" durationMs={900} onHoldComplete={() => toggleTabletEdit('device-admin', index, 0, false, device.id)}>按住撤销</HoldButton>
                          : <button type="button" className="p5-grant grant" data-testid="tablet-grant-admin" onClick={() => toggleTabletEdit('device-admin', index, 0, true)}>设为管理员</button>)}
                      </div>
                    </div>
                  ))}
                </div> : <p className="p5-empty">平板连接服务未开启，在线设备会显示在这里。</p>}
                {tabletError && <p role="alert" className="p5-empty">{tabletError}</p>}
              </section>
              <section className="p5-card card glass">
                <div className="p5-ch ch"><span>角色专属卡授权</span></div>
                {roles.length > 0 ? <div className="p5-roles roles">
                  {roles.map((role, roleIndex) => (
                    <div key={role.label} className="p5-role-group rgrp">
                      <div className="p5-role-head rhead"><div className="p5-role-title rtitle"><span className="p5-rord rord">{['壹', '贰', '叁', '肆', '伍', '陆'][roleIndex] ?? String(roleIndex + 1)}</span>{role.label}</div><button type="button" className="p5-release rel" onClick={() => toggleTabletEdit('release-role', roleIndex)}>释放角色</button></div>
                      {role.cards.map((card, cardIndex) => (
                        <div key={`${role.label}-${card.label}`} className="p5-rrow rrow"><span>{card.label} 授权</span><button type="button" role="switch" aria-label={`${role.label} ${card.label} 授权`} aria-checked={card.granted} className={'p5-sw sw' + (card.granted ? ' on' : '')} onClick={() => toggleTabletEdit('grant', roleIndex, cardIndex, !card.granted)}><i /></button></div>
                      ))}
                    </div>
                  ))}
                </div> : <p className="p5-empty">角色席位将在平板入座后显示。</p>}
                {state.tablet?.grantStatus && <p role="status" className="p5-empty">{state.tablet.grantStatus}</p>}
              </section>
            </>
          )}

          {section === 'diagnostics' && (
            <>
              <section className="p5-card card glass">
                <div className="p5-dhead dhead">
                  <div className="p5-dmeta dmeta"><h3 data-testid="diagnostics-title">依赖与连接诊断</h3><p className="p5-dsummary dsummary">{checkSummary}</p></div>
                  <button type="button" className="p5-cta cta" data-testid="diagnostics-rerun" disabled={checking} onClick={runDiagnostics}>{checking ? '检查中…' : checks.length ? '重新检查' : '全部检查'}</button>
                </div>
                <div className="p5-chklist chklist">
                  {[
                    ['OCR 文字识别', '扫描件与图片剧本提取'], ['PDF 解析', '页码拆分与版面读取'], ['语音合成', '主持人台词朗读通道'], ['听写', setup.dictationAvailable === false ? '本地语音转文字引擎 · 未发现可用模型' : '本地语音转文字引擎'], ['模型连接', modelCheckDescription],
                  ].map(([label, description], index) => {
                    const check = checks[index] ?? { status: 'idle' as const, detail: '待检查' }
                    const detailLine = check.status === 'warn' || check.status === 'ok' ? `${description} · ${check.detail}` : description
                    return <div key={label} className={'p5-chk chk ' + check.status}>
                      <div className="p5-nm nm"><strong data-testid="diagnostics-check-name">{label}</strong><span data-testid="diagnostics-check-detail">{detailLine}</span></div>
                      <div className="p5-res res"><span className="p5-ms ms">{check.ms !== undefined ? `${check.ms} ms` : ''}</span><span className="p5-st st"><i /><b>{check.status === 'idle' ? check.detail : check.status === 'running' ? '检测中' : check.status === 'ok' ? '正常' : '未就绪'}</b></span></div>
                      <div className="p5-pbar pbar" style={{ '--dur': `${check.duration ?? 700}ms` } as CSSProperties}><i /></div>
                    </div>
                  })}
                </div>
              </section>
              <section className="p5-card card glass p5-dfoot dfoot">
                <div>
                  <span>工具路径与运行日志</span>
                  {(setup.ocrPythonPath || setup.mineruExecutable) && (
                    <p className="p5-dpaths">
                      {setup.ocrPythonPath ? `OCR: ${setup.ocrPythonPath}` : ''}
                      {setup.ocrPythonPath && setup.mineruExecutable ? ' · ' : ''}
                      {setup.mineruExecutable ? `文档工具: ${setup.mineruExecutable}` : ''}
                    </p>
                  )}
                </div>
                <div className="p5-actions actions">
                  <button type="button" data-testid="diagnostics-ocr-path" disabled={setup.busy} onClick={() => void run({ command: 'settings.pick-ocr', payload: {} })}>指定 OCR 路径</button>
                  {setup.ocrPythonPath && (
                    <button type="button" data-testid="diagnostics-clear-ocr" disabled={setup.busy} onClick={() => void run({ command: 'settings.clear-ocr', payload: {} })}>清除 OCR</button>
                  )}
                  <button type="button" data-testid="diagnostics-mineru-path" disabled={setup.busy} onClick={() => void run({ command: 'settings.pick-mineru', payload: {} })}>指定文档工具</button>
                  {setup.mineruExecutable && (
                    <button type="button" data-testid="diagnostics-clear-mineru" disabled={setup.busy} onClick={() => void run({ command: 'settings.clear-mineru', payload: {} })}>清除文档工具</button>
                  )}
                  <button type="button" disabled={!setup.canExportLogs || setup.busy} onClick={() => void run({ command: 'settings.export-logs', payload: {} })}>导出日志</button>
                  <span role="status" data-testid="update-check-status">{setup.updateStatus ?? '尚未检查'}</span>
                  {setup.updateCheckBusy ? (
                    <button type="button" onClick={() => void run({ command: 'settings.cancel-update-check', payload: {} })}>取消检查</button>
                  ) : (
                    <button type="button" disabled={setup.busy} onClick={() => void run({ command: 'settings.check-updates', payload: {} })}>检查更新</button>
                  )}
                </div>
              </section>
            </>
          )}

          {section === 'prompts' && (
            <section className="p5-card card glass">
              <div className="p5-ch ch"><span>固定提示词位置</span><span>点击展开源码 · {promptItems.length} 项</span></div>
              <div className="p5-plist plist">
                {promptItems.map((item, promptIndex) => {
                  const open = openPrompts.includes(item.id)
                  const lines = item.text ? item.text.split(/\r?\n/) : []
                  return <div key={item.id} className={'p5-pitem pitem' + (open ? ' open' : '')}>
                    <button type="button" className="p5-phead phead" aria-expanded={open} disabled={!item.text} onClick={() => { setOpenPrompts(current => open ? current.filter(id => id !== item.id) : [...current, item.id]); playUiSound('tap') }}>
                      <i className="p5-pdot pdot" /><span className="p5-ptxt ptxt"><strong data-testid={`prompt-item-${promptIndex + 1}`}>{item.title}</strong><small>{item.path} · {item.text ? `${lines.length} 行` : '宿主暂未提供内容'}</small></span><ChevronDown className="p5-chevron chev" size={16} />
                    </button>
                    <div className="p5-pbody pbody" aria-hidden={!open} inert={!open}><div className="p5-pinner pinner"><div className="p5-viewer viewer">
                      <div className="p5-vbar vbar"><span>{item.path}</span><button type="button" className={'cp' + (copiedPrompt === item.id ? ' ok' : '')} disabled={!item.text || !open} onClick={() => void copyPrompt(item.id, item.text)}>{copiedPrompt === item.id ? '已复制' : '复制'}</button></div>
                      <div className="p5-code code">{lines.map((line, index) => <div key={index} className="p5-cline cline"><em>{String(index + 1).padStart(2, '0')}</em><span data-testid={index === 0 ? 'prompt-code-line-1' : undefined}>{line}</span></div>)}</div>
                    </div></div></div>
                  </div>
                })}
              </div>
            </section>
          )}
        </div>
      </div>
      {validationMessage ? <p role="alert" className="p5-validation">{validationMessage}</p> : saveError ? <p role="alert" className="p5-validation">{saveError}</p> : fallbackStatus && <p role="status" className="p5-validation">{fallbackStatus}</p>}
    </div>
  )

  return scene
}
