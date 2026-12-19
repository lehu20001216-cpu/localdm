import { paletteVariables, readPack } from './runtimePack'
import { BackdropControl } from './HostBackdrop'
import { HostModelMark, displayHostModel } from './HostModelMark'
import { ExperiencePanel } from './ExperiencePanel'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { HoldButton } from './components/ui'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './components/primitives/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/primitives/select'
import { isUiSoundEnabled, playUiSound, setUiSoundEnabled } from './ui-sound'
import type { PcActionRequest, PcMineruReadinessResult, PcSettingsInput, PcShellSnapshot } from './pc-shell-contract'
import { durationMs } from './styles/designSpec.generated'
import './generated/v2-pc.css'
import './styles/v2-settings.css'
import { V2Icon } from './components/V2Icon'
import { seatImages } from './SeatArc'
import { usePendingActions } from './usePendingActions'
import { NARRATION_SIZE_OPTIONS, NARRATION_SIZE_PX, useNarrationSize } from './narration-size'

// 设置页的滑轨由 .rul 绘制，只取消旧文本框的边线、内边距，保留原生焦点环。
const settingsRangeStyle: CSSProperties = { border: 0, padding: 0 }
const levels = { default: '默认', low: '快速', medium: '均衡', high: '深度', xhigh: '极深' }
type Effort = keyof typeof levels
type EffortProps = {
  effort?: Effort
  onSelectEffort?: (value: Effort) => void
}

type Section = 'host' | 'dictation' | 'appearance' | 'tablet' | 'diagnostics' | 'prompts'
type Run = (request: PcActionRequest) => Promise<boolean>
type P5SettingsProps = EffortProps & {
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

const sections: { id: Section; label: string }[] = [
  { id: 'host', label: '主持人' },
  { id: 'dictation', label: '语音听写' },
  { id: 'appearance', label: '外观' },
  { id: 'tablet', label: '平板' },
  { id: 'diagnostics', label: '诊断' },
  { id: 'prompts', label: '提示词' },
]

const VOICE_READ_LINE = '今天的天气很好，清晨的阳光照进窗子。我整理好桌面的物品，给自己倒了一杯水，准备开始新的一天。'

const ICON_RE = '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" />'
const ICON_EAR = '<path d="M2 10v3" /><path d="M6 6v11" /><path d="M10 3v18" /><path d="M14 8v7" /><path d="M18 5v13" /><path d="M22 10v3" />'
const ICON_DOWN = '<path d="m6 9 6 6 6-6" />'
const ICON_UP = '<path d="m18 15-6-6-6 6" />'
const ICON_MIC = '<path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="13" rx="3" />'
const ICON_GRID = '<rect width="7" height="7" x="3" y="3" rx="1" /><rect width="7" height="7" x="14" y="3" rx="1" /><rect width="7" height="7" x="14" y="14" rx="1" /><rect width="7" height="7" x="3" y="14" rx="1" />'
const ICON_FIND = '<path d="m21 21-4.34-4.34" /><circle cx="11" cy="11" r="8" />'
const ICON_BOOK = '<path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />'
const ICON_NET = '<rect x="16" y="16" width="6" height="6" rx="1" /><rect x="2" y="16" width="6" height="6" rx="1" /><rect x="9" y="2" width="6" height="6" rx="1" /><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" /><path d="M12 12V8" />'
const ICON_X = '<path d="M18 6 6 18" /><path d="m6 6 12 12" />'
const ICON_BIN = '<path d="M10 11v6" /><path d="M14 11v6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />'
const ICON_COPY = '<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />'

const OPENAI_LOGO: [string, string] = [
  '100 100 411 411',
  'M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z',
]
const CLAUDE_LOGO: [string, string] = [
  '0 0 256 257',
  'm50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z',
]

function V2Svg({ path, className = 'i li' }: { path: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: path }} />
    </svg>
  )
}

function BrandLogo({ id, decorative = false }: { id: string; decorative?: boolean }) {
  const lower = id.toLowerCase()
  const a11y = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': '模型图标' }
  if (lower.includes('claude')) {
    return (
      <svg className="lg claude" viewBox={CLAUDE_LOGO[0]} {...a11y}>
        <path fillRule="evenodd" d={CLAUDE_LOGO[1]} />
      </svg>
    )
  }
  if (lower.includes('codex') || lower.includes('gpt') || lower.includes('openai')) {
    return (
      <svg className="lg codex" viewBox={OPENAI_LOGO[0]} {...a11y}>
        <path fillRule="evenodd" d={OPENAI_LOGO[1]} />
      </svg>
    )
  }
  return null
}

function hasBrandLogo(id: string): boolean {
  const lower = id.toLowerCase()
  return lower.includes('claude') || lower.includes('codex') || lower.includes('gpt') || lower.includes('openai')
}

function ModelItemMark({ id, rawName, decorative = false }: { id: string; rawName: string; decorative?: boolean }) {
  if (hasBrandLogo(id)) {
    return (
      <span className="host-model-mark">
        <BrandLogo id={id} decorative={decorative} />
        <span>{displayHostModel(rawName)}</span>
      </span>
    )
  }
  return <HostModelMark label={rawName} decorative={decorative} />
}

function wavBars(seed: number, count: number, amp = 1) {
  return Array.from({ length: count }, (_, k) => {
    const env = Math.sin(Math.PI * (k + 0.6) / (count + 0.2))
    const a = Math.round(8 + amp * 86 * env * Math.abs(Math.sin(k * seed * 0.37 + seed) * 0.75 + 0.25 * Math.cos(k * 1.7)))
    const slot = (k * seed) % 13
    return <i key={k} style={{ '--k': slot, '--a': a } as CSSProperties} />
  })
}

function voiceSeed(id: string, index: number): number {
  let acc = index + 3
  for (let i = 0; i < id.length; i++) acc = (acc * 31 + id.charCodeAt(i)) % 97
  return Math.max(3, acc)
}

const zoomOptions = [
  { value: '0.8', label: '80%' },
  { value: '1', label: '100%' },
  { value: '1.25', label: '125%' },
  { value: '1.5', label: '150%' },
] as const

function isModelVoiceSelected(v: PcSettingsInput): boolean {
  return !!v.modelId && v.modelId !== 'none' && !!v.voiceId && v.voiceId !== 'none'
}

function formatContextTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens < 10000 || (tokens < 100000 && tokens % 1024 === 0)) {
    return `${Math.round(tokens / 1024)}K`
  }
  const wan = tokens / 10000
  return Number.isInteger(wan) ? `${wan} 万` : `${wan.toFixed(1)} 万`
}

function V2PopupSelect({ id, label, value, options, disabled = false, onChange }: {
  id?: string
  label: string
  value: string
  options: { value: string; label: string }[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const current = options.find(o => o.value === value)
  return (
    <div className="sel">
      <Select
        value={value}
        disabled={disabled}
        onValueChange={next => {
          onChange(next)
          playUiSound('tap')
        }}
      >
        <SelectTrigger id={id} unstyled hideIcon aria-label={label} disabled={disabled}>
          <SelectValue>{current?.label ?? value}</SelectValue>
          <V2Svg path={ICON_DOWN} className="i" />
        </SelectTrigger>
        <SelectContent unstyled className="pop" aria-label={label} position="popper" sideOffset={6}>
          {options.map(option => (
            <SelectItem
              key={option.value}
              value={option.value}
              unstyled
              className={value === option.value ? 'on' : ''}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function V2ModelPicker({
  effort, onSelectEffort, supported,
  value,
  options,
  disabled,
  onChange,
}: {
  effort?: Effort
  onSelectEffort?: (value: Effort) => void
  supported?: string[] | null
  value: string
  options: { value: string; label: string; rawName: string; provider: string; disabled?: boolean }[]
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [prov, setProv] = useState('')
  const [query, setQuery] = useState('')
  const [panelStyle, setPanelStyle] = useState<CSSProperties | undefined>(undefined)
  const listboxId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    const updatePosition = () => {
      const trigger = triggerRef.current
      const rect = trigger?.getBoundingClientRect()
      if (!trigger || !rect || (rect.width === 0 && rect.height === 0)) return
      const margin = 12
      const portalEl = trigger.closest('#dm-v2') as HTMLElement | null
      if (portalEl && portalEl.offsetWidth > 0 && portalEl.offsetHeight > 0) {
        const portalRect = portalEl.getBoundingClientRect()
        const scaleX = portalRect.width / portalEl.offsetWidth || 1
        const scaleY = portalRect.height / portalEl.offsetHeight || 1
        const stageW = portalEl.offsetWidth
        const stageH = portalEl.offsetHeight
        const localRight = (rect.right - portalRect.left) / scaleX
        const localTop = (rect.top - portalRect.top) / scaleY
        const localBottom = (rect.bottom - portalRect.top) / scaleY
        const panelWidth = Math.min(610, Math.max(320, stageW - margin * 2))
        const panelHeight = Math.min(372, Math.max(240, stageH - margin * 2))
        const left = Math.max(margin, Math.min(stageW - panelWidth - margin, localRight - panelWidth))
        const belowTop = localBottom + margin
        const aboveTop = localTop - margin - panelHeight
        const top = belowTop + panelHeight <= stageH - margin
          ? belowTop
          : aboveTop >= margin
            ? aboveTop
            : Math.max(margin, Math.min(stageH - panelHeight - margin, belowTop))
        setPanelStyle({
          position: 'absolute',
          top: Math.round(top),
          left: Math.round(left),
          right: 'auto',
          bottom: 'auto',
          width: Math.round(panelWidth),
          maxHeight: Math.round(panelHeight),
          zIndex: 60,
        })
        return
      }
      const vw = window.innerWidth || 1600
      const vh = window.innerHeight || 900
      const panelWidth = Math.min(610, Math.max(320, vw - margin * 2))
      const panelHeight = Math.min(372, Math.max(240, vh - margin * 2))
      const left = Math.max(margin, Math.min(vw - panelWidth - margin, rect.right - panelWidth))
      const belowTop = rect.bottom + margin
      const aboveTop = rect.top - margin - panelHeight
      const top = belowTop + panelHeight <= vh - margin
        ? belowTop
        : aboveTop >= margin
          ? aboveTop
          : Math.max(margin, Math.min(vh - panelHeight - margin, belowTop))
      setPanelStyle({
        position: 'fixed',
        top: Math.round(top),
        left: Math.round(left),
        right: 'auto',
        bottom: 'auto',
        width: Math.round(panelWidth),
        maxHeight: Math.round(panelHeight),
        zIndex: 60,
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  const current = options.find(o => o.value === value)
  const providers = useMemo(() => {
    const seen = new Set<string>()
    for (const o of options) {
      if (o.provider) seen.add(o.provider)
    }
    return [...seen]
  }, [options])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return options.filter(o => {
      if (prov && o.provider !== prov) return false
      if (q && !o.label.toLowerCase().includes(q) && !o.rawName.toLowerCase().includes(q)) return false
      return true
    })
  }, [options, prov, query])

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
    }
  }

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])]
    const currentIndex = items.findIndex(el => el === document.activeElement)
    if (event.target instanceof HTMLInputElement && event.key !== 'ArrowDown') return
    if (event.key === 'ArrowDown') {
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
    }
  }

  return (
    <div className="sel ms" ref={rootRef}>
      <Dialog open={open} onOpenChange={next => { if (!disabled) setOpen(next) }} modal={false}>
        <DialogTrigger asChild>
          <button
            ref={triggerRef}
            id="actual-model"
            type="button"
            className="mt"
            data-slot="select-trigger"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            disabled={disabled}
            onKeyDown={event => { if (!disabled) handleTriggerKeyDown(event) }}
          >
            {current?.value === 'none' || !current ? (
              <span>未选择</span>
            ) : (
              <>
                <ModelItemMark id={current.value} rawName={current.rawName} decorative />
                {current.disabled ? <em>（当前不可用）</em> : <em>{levels[effort ?? 'default']}</em>}
              </>
            )}
            <span className="sr-only">，模型选择</span>
            <V2Svg path={ICON_DOWN} className="i" />
          </button>
        </DialogTrigger>

        <DialogContent
          unstyled
          hideOverlay
          showCloseButton={false}
          aria-describedby={undefined}
          className="mp"
          style={panelStyle}
          aria-label="模型选择"
          onOpenAutoFocus={event => {
            event.preventDefault()
            requestAnimationFrame(() => focusOption('selected'))
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            triggerRef.current?.focus()
          }}
          onInteractOutside={event => {
            if (rootRef.current?.contains(event.target as Node)) event.preventDefault()
          }}
          onKeyDown={handleListKeyDown}
        >
          <DialogTitle className="sr-only">选择模型与思考深度</DialogTitle>
          <nav aria-label="模型提供方">
            <button type="button" className={prov === '' ? 'on' : ''} aria-label="全部" onClick={() => setProv('')}>
              <V2Svg path={ICON_GRID} className="i li" />
            </button>
            {providers.map(p => (
              <button
                key={p}
                type="button"
                className={prov === p ? 'on' : ''}
                aria-label={p}
                onClick={() => setProv(p)}
              >
                <BrandLogo id={p} decorative />
                {!hasBrandLogo(p) ? <span>{p.slice(0, 2)}</span> : null}
              </button>
            ))}
          </nav>
          <div className="ml">
            <label>
              <V2Svg path={ICON_FIND} className="i li" />
              <input
                id="mq"
                type="search"
                placeholder="找模型"
                aria-label="搜索模型"
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
            </label>
            <div ref={listRef} id={listboxId} role="listbox" aria-label="模型列表" tabIndex={-1} className="ml-list">
              {filtered.length === 0 ? (
                <p className="ml-empty" role="status" data-testid="model-picker-empty">没找到符合条件的模型</p>
              ) : (
                filtered.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-label={option.value === 'none' ? '未选择' : option.label}
                    aria-selected={value === option.value}
                    disabled={option.disabled}
                    className={value === option.value ? 'on' : ''}
                    onClick={() => {
                      onChange(option.value)
                      setOpen(false)
                      playUiSound('tap')
                    }}
                  >
                    {option.value === 'none' ? (
                      <span>未选择</span>
                    ) : (
                      <>
                        <ModelItemMark id={option.value} rawName={option.rawName} decorative />
                        {option.disabled ? <span>（当前不可用）</span> : null}
                      </>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
          <div className="me">
            <p>思考深度</p>
            {(Object.keys(levels) as Effort[]).map(level => (
              <button
                key={level}
                type="button"
                className={effort === level ? 'on' : ''}
                aria-pressed={level === (effort ?? 'default')}
                disabled={!onSelectEffort || disabled || (level !== 'default' && !supported?.includes(level))}
                onClick={() => { onSelectEffort?.(level); setOpen(false) }}
              >
                {levels[level]}
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function V2Row({ label, description, children, testId }: {
  label: string
  description?: string
  children: ReactNode
  testId?: string
}) {
  return (
    <div className="line">
      <b data-testid={testId}>
        {label}
        {description ? <small>{description}</small> : null}
      </b>
      {children}
    </div>
  )
}

export function P5Settings({
  state,
  run,
  value,
  activeLightTheme,
  activeMic,
  micOptions,
  micLevel,
  validationMessage,
  saveError: saveErrorProp,
  generalSaved,
  updateImmediate,
  updateNumber,
  flushNumber,
  soundEnabled,
  onToggleUiSound,
  checkMineruReadiness,
  onOpenQr, effort, onSelectEffort,
}: P5SettingsProps) {
  const setup = state.setup
  const [consent, setConsent] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [litChars, setLitChars] = useState(0)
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

  const sceneRef = useRef<HTMLDivElement>(null)
  const waveCanvasRef = useRef<HTMLCanvasElement>(null)
  const underRef = useRef<HTMLElement | null>(null)
  const [localTheme, setLocalTheme] = useState<'night' | 'day'>(activeLightTheme ? 'day' : 'night')
  const [voicePreviewingId, setVoicePreviewingId] = useState<string | null>(null)
  const voicePreviewSeenSpeakingRef = useRef(false)
  const voiceTimerRef = useRef<number | null>(null)
  const [voiceDeleteError, setVoiceDeleteError] = useState('')
  const [checking, setChecking] = useState(false)
  const [diagRequested, setDiagRequested] = useState(false)
  const [hostDiagFailed, setHostDiagFailed] = useState(false)
  const [mineruProbeResult, setMineruProbeResult] = useState<{ status: 'ok' | 'warn'; detail: string; ms: number } | null>(null)
  const lastHostDiagCheckedAtRef = useRef<string | null | undefined>(setup.diagnostics?.checkedAt)
  const [copiedRecovery, setCopiedRecovery] = useState<string | null>(null)
  const [openPrompts, setOpenPrompts] = useState<string[]>([])
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const [narrationSize, setNarrationSize] = useNarrationSize()
  const [localSaveError, setLocalSaveError] = useState('')
  const [tabletError, setTabletError] = useState('')
  const dirtyNumberRef = useRef<'contextTokens' | 'dictationVadSilenceMs' | null>(null)
  const latestInputRef = useRef({ value, activeMic, setup, micOptions })
  latestInputRef.current = { value, activeMic, setup, micOptions }
  const flushNumberRef = useRef(flushNumber)
  flushNumberRef.current = flushNumber
  const runRef = useRef(run)
  runRef.current = run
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
  const [brokenSeat, setBrokenSeat] = useState('')
  const seats = state.tablet?.seats ?? []
  const images = seatImages(seats, !!brokenSeat && seats.some(seat => seat.image === brokenSeat))
  const previews = images.filter((url): url is string => !!url)
  const [showGrants, setShowGrants] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0
    if (section !== 'appearance') setAdvanced(false)
  }, [section, advanced])
  useEffect(() => {
    if (!inVoiceView || setup.recordingVoice) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      setVoiceOpen(false)
      setConsent(false)
      requestAnimationFrame(() => sceneRef.current?.querySelector<HTMLButtonElement>('.vo.me')?.focus())
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [inVoiceView, setup.recordingVoice])

  // The host measures room noise before asking the user to speak.
  const reading = setup.recordingVoice && setup.voiceStep?.startsWith('请朗读')
  useEffect(() => {
    if (!reading) {
      setLitChars(0)
      return
    }
    setLitChars(0)
    const timer = window.setInterval(() => {
      setLitChars(c => (c < VOICE_READ_LINE.length ? c + 1 : c))
    }, Math.round(14000 / VOICE_READ_LINE.length))
    return () => window.clearInterval(timer)
  }, [reading])

  useEffect(() => {
    if (!inVoiceView) return
    const canvas = waveCanvasRef.current
    if (!canvas) return
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
    if (!ctx) return

    const reduced = document.querySelector('[data-motion="off"]') !== null ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const levels = /音量\s*(-?\d+)\s*分贝\s*底噪\s*(-?\d+)/.exec(setup.voiceStep ?? '')
    const amplitude = levels ? Math.min(1, Math.max(0, (Number(levels[1]) - Number(levels[2])) / 24)) : 0
    let raf = 0
    const drawWave = (t: number) => {
      const amp = setup.recordingVoice
        ? (reading ? 2 + 42 * amplitude : 2)
        : setup.ownVoice
          ? 14
          : /小/.test(setup.voiceStep ?? '') ? 8 : 5
      const acc = getComputedStyle(canvas).getPropertyValue('--acc').trim() || getComputedStyle(canvas).color
      ctx.clearRect(0, 0, 1600, 120)
      for (let l = 0; l < 3; l++) {
        ctx.beginPath()
        ctx.strokeStyle = acc
        ctx.globalAlpha = [0.9, 0.45, 0.22][l]
        ctx.lineWidth = [2, 1.3, 1][l]
        for (let p = 0; p <= 1600; p += 6) {
          const e = Math.pow(Math.sin(Math.PI * p / 1600), 2)
          const y = 60 + amp * e * (Math.sin(p * 0.013 * (1 + l * 0.3) + t * 0.004) + 0.6 * Math.sin(p * 0.037 + t * 0.007 + l)) * (0.7 + 0.3 * Math.sin(t * 0.005))
          if (p === 0) ctx.moveTo(p, y)
          else ctx.lineTo(p, y)
        }
        ctx.stroke()
      }
      if (!reduced) raf = requestAnimationFrame(drawWave)
    }

    drawWave(0)
    return () => { if (raf) cancelAnimationFrame(raf) }
  }, [inVoiceView, setup.recordingVoice, setup.ownVoice, setup.voiceStep, reading])

  useEffect(() => {
    setLocalTheme(activeLightTheme ? 'day' : 'night')
  }, [activeLightTheme])

  useEffect(() => {
    speedMountedRef.current = true
    return () => {
      speedMountedRef.current = false
      speedDraggingRef.current = false
      if (voiceTimerRef.current !== null) window.clearTimeout(voiceTimerRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      underRef.current?.remove()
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

  const isAppearance = section === 'appearance'
  const { isPending, fireLocked } = usePendingActions()
  const scenePalette = useMemo(() => {
    const t = isAppearance && readPack(setup.experienceJson)?.themes
    if (!t) return undefined
    const vars = paletteVariables(localTheme === 'day' ? t.light : t.dark)
    return { ...vars, '--acc': vars['--brass'], '--on': vars['--on-brass'] } as CSSProperties
  }, [isAppearance, localTheme, setup.experienceJson])

  const availableModels = setup.models.filter(model => model.availability !== 'Unavailable')
  const unavailableSelected = value.modelId && value.modelId !== 'none' && !availableModels.some(m => m.id === value.modelId)
    ? setup.models.find(m => m.id === value.modelId)
    : undefined

  const modelOptions = [
    { value: 'none', label: '未选择', rawName: 'none', provider: '' },
    ...availableModels.map((model, index) => {
      const name = displayHostModel(model.label)
      const suffix = name === '当前模型' ? ` ${index + 1}` : ''
      return { value: model.id, label: name + suffix, rawName: model.label, provider: model.provider }
    }),
    ...(value.modelId && value.modelId !== 'none' && !availableModels.some(m => m.id === value.modelId)
      ? [{
          value: value.modelId,
          label: `${displayHostModel(unavailableSelected?.label ?? value.modelId)}（当前不可用）`,
          rawName: unavailableSelected?.label ?? value.modelId,
          provider: unavailableSelected?.provider ?? '',
          disabled: true,
        }]
      : []),
  ]

  const contextMin = 8192
  const contextMax = 2000000
  const contextValue = Math.min(contextMax, Math.max(contextMin, value.contextTokens))
  const contextLabel = formatContextTokens(value.contextTokens)
  const contextPct = `${((contextValue - contextMin) / (contextMax - contextMin)) * 100}%`
  const vadValue = value.dictationVadSilenceMs ?? 420
  const vadMin = 300
  const vadMax = 3000
  const vadPct = `${((Math.min(vadMax, Math.max(vadMin, vadValue)) - vadMin) / (vadMax - vadMin)) * 100}%`
  const meterAmp = setup.micTesting ? Math.max(0, Math.min(1, micLevel / 100)) : 0.35
  const widthValue = value.chatWidth ?? 'Standard'
  const dictationMode = value.dictationMode ?? 'Vad'
  const activeZoom = zoomOptions.find(option => Math.abs(Number(option.value) - value.zoom) < 0.01)?.value ?? ''
  const hasSelection = isModelVoiceSelected(value)
  const effectiveSaveError = saveErrorProp || localSaveError
  const fallbackStatus = !hasSelection
    ? (generalSaved
        ? '常规外观、字幕与听写设置已自动保存；开局前需先选择模型与音色。'
        : '尚未选择模型或音色：常规外观、字幕与听写设置仍会自动保存。')
    : setup.status && setup.status !== '就绪' && setup.status !== '已就绪' && setup.status !== '已保存' ? setup.status : ''
  const roles = state.tablet?.roles ?? []
  const hasValidVoiceSelected = Boolean(value.voiceId && value.voiceId !== 'none' && setup.voices.some(v => v.id === value.voiceId))
  const voiceOptions = setup.voices.some(v => v.id === 'none')
    ? (hasValidVoiceSelected ? setup.voices.filter(v => v.id !== 'none') : setup.voices)
    : (hasValidVoiceSelected ? setup.voices : [...setup.voices, { id: 'none', label: '未选择' }])
  const devices = state.tablet?.devices ?? []
  const promptItems = [
    { id: 'host', title: '主持开场与控场', path: 'prompts/host_system.md', text: setup.hostPrompt ?? '' },
    { id: 'flow', title: '流程推进与纠偏', path: 'prompts/phase_flow.md', text: setup.flowPrompt ?? '' },
  ]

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

  function spreadTheme(target: 'night' | 'day', event: ReactMouseEvent<HTMLButtonElement>) {
    if (target === localTheme) return
    const scene = sceneRef.current
    const card = event.currentTarget
    const reduced = document.querySelector('[data-motion="off"]') !== null || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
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
      scene.style.clipPath = `circle(2200px at ${cx}px ${cy}px)`
    })
    window.setTimeout(() => {
      under.remove()
      if (underRef.current === under) underRef.current = null
      scene.style.clipPath = ''
      scene.style.transition = ''
    }, 900)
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

  function selectVoice(voiceId: string) {
    commitImmediate('voiceId', voiceId)
    playUiSound('tap')
  }

  const [voicePreviewBusy, setVoicePreviewBusy] = useState(false)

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

  async function handleDeleteEnrollment() {
    setVoiceDeleteError('')
    try {
      const ok = await run({ command: 'settings.delete-enrollment', payload: {} })
      if (!ok) setVoiceDeleteError('删除云端音色未能完成，请稍后重试。')
    } catch {
      setVoiceDeleteError('删除云端音色失败，请稍后重试。')
    }
  }

  function toggleTabletEdit(
    operation:
      | 'device-admin'
      | 'grant'
      | 'release-role'
      | 'clear-admins'
      | 'generate-takeover-pin'
      | 'revoke-takeover-pin'
      | 'check-firewall'
      | 'configure-firewall'
      | 'copy-firewall-command'
      | 'open-firewall-settings',
    row = 0,
    column = 0,
    desired = true,
  ): Promise<boolean> {
    setTabletError('')
    return run({ command: 'tablet.edit', payload: { operation, row, column, desired } }).then(ok => {
      if (!ok) {
        setTabletError('平板操作未生效，请重试。')
      }
      return ok
    }, () => {
      setTabletError('平板操作未生效，请重试。')
      return false
    })
  }

  const currentModel = setup.models.find(model => model.id === value.modelId && model.availability !== 'Unavailable')
  const modelCheckDescription = currentModel ? `${displayHostModel(currentModel.label)} 响应测试` : '检查本机模型通道'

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
        return { status: (ok ? 'ok' : 'warn') as 'ok' | 'warn', detail, ms }
      } catch {
        return { status: 'warn' as const, detail: 'MinerU 实时探测未通过', ms: Math.max(0, Math.round(performance.now() - start)) }
      }
    }

    let hostOk = false
    let mineruProbe: { status: 'ok' | 'warn'; detail: string; ms: number } | null = null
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

  async function copyRecoveryText(key: string, text: string) {
    if (!text) return
    if (!navigator.clipboard?.writeText) {
      setLocalSaveError('当前环境不支持自动复制，请手动复制。')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopiedRecovery(key)
      playUiSound('done')
      window.setTimeout(() => setCopiedRecovery(prev => (prev === key ? null : prev)), 1600)
    } catch {
      setLocalSaveError('剪贴板写入失败，请手动复制。')
    }
  }

  async function copyPrompt(id: string, text: string) {
    if (!text) return
    if (!navigator.clipboard?.writeText) {
      setLocalSaveError('当前环境不支持自动复制，请手动复制。')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopiedPrompt(id)
      playUiSound('done')
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedPrompt(null), 1500)
    } catch {
      setLocalSaveError('剪贴板写入失败，请手动复制。')
    }
  }

  const diagIcons = [ICON_FIND, ICON_BOOK, ICON_EAR, ICON_MIC, ICON_NET]
  const diagRows = [
    ['OCR 文字识别', '扫描件与图片剧本提取'],
    ['PDF 解析', '页码拆分与版面读取'],
    ['语音合成', '主持人台词朗读通道'],
    ['听写', '本地语音转文字引擎'],
    ['模型连接', modelCheckDescription],
  ] as const

  return (
    <div
      className={'sc on settings-screen' + (isAppearance ? ' sc-layer sc-main' : '')}
      data-p5-section={section}
      data-local={isAppearance ? localTheme : undefined}
      style={scenePalette}
      ref={sceneRef}
    >
      <div className="settings-content">
        <div className="bd" aria-hidden="true" />
        <h1 className="sr-only" data-testid="settings-title">设置</h1>
        <div className="v2-pc-stage">
          {inVoiceView ? (
            <>
              <canvas ref={waveCanvasRef} className="wave" width={1600} height={120} aria-hidden="true" />
              <div className="rec">
                <div role="region" aria-label="录音朗读稿">
                <p
                  className={'hint' + (/小|失败|错误|拒绝|重/.test(setup.voiceStep ?? '') ? ' err' : '')}
                  role="status"
                >
                  {setup.voiceStep?.replace('可点上方“试听”检查效果。', '可返回设置，在主持人的音色里点选试听。') || (!setup.ownVoice ? '使用默认麦克风，第一秒保持安静，然后连续朗读至少五秒，停顿不超过两秒。' : '')}
                </p>
                <p className="read">
                  {[...VOICE_READ_LINE].map((ch, k) => (
                    <span key={k} className={setup.ownVoice || (setup.recordingVoice && k < litChars) ? 'l' : ''}>
                      {ch}
                    </span>
                  ))}
                </p>
                </div>
              </div>
              <div className="rb">
                {setup.recordingVoice ? (
                  <button
                    type="button"
                    className="rg"
                    disabled={isPending('settings.cancel-enrollment')}
                    aria-busy={isPending('settings.cancel-enrollment') || undefined}
                    onClick={() => fireLocked('settings.cancel-enrollment', () => run({ command: 'settings.cancel-enrollment', payload: {} }))}
                  >
                    <span className="o"><V2Svg path={ICON_X} /></span>
                    <span>取消录音</span>
                  </button>
                ) : setup.ownVoice ? (
                  <>
                    <div className="mid">
                      <HoldButton
                        className="rg"
                        variant="ghost"
                        tone="warning"
                        durationMs={900}
                        srSuffix="局后删除云端音色"
                        disabled={setup.busy || ['Playing', 'Paused'].includes(state.session.state)}
                        onHoldComplete={() => handleDeleteEnrollment()}
                      >
                        <span className="o"><V2Svg path={ICON_BIN} /></span>
                        <span>按住删除</span>
                      </HoldButton>
                      <button
                        type="button"
                        className="cta"
                        disabled={setup.busy || isPending('settings.refresh-enrollment')}
                        aria-busy={isPending('settings.refresh-enrollment') || undefined}
                        onClick={() => fireLocked('settings.refresh-enrollment', () => run({ command: 'settings.refresh-enrollment', payload: {} }))}
                      >
                        启用
                      </button>
                      <button type="button" className="tx" onClick={() => setVoiceOpen(false)}>
                        返回设置
                      </button>
                    </div>
                    {voiceDeleteError && <p role="alert" className="v2-line-note">{voiceDeleteError}</p>}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ok"
                      role="checkbox"
                      aria-checked={consent}
                      disabled={setup.busy}
                      onClick={() => setConsent(prev => !prev)}
                    >
                      <span className="box" aria-hidden="true" />
                      <span>这是我本人的声音。同意把这十五秒发给阿里云百炼生成音色，可能产生费用；本机不留录音，云端音色局后由我删除。</span>
                    </button>
                    <div className="mid">
                      <button
                        type="button"
                        className="rg"
                        onClick={() => { setConsent(false); setVoiceOpen(false) }}
                      >
                        <span className="o"><V2Svg path={ICON_X} /></span>
                        <span>不录了</span>
                      </button>
                      <button
                        type="button"
                        className="cta"
                        disabled={!consent || setup.busy || setup.micTesting || state.host.isBusy || isPending('settings.enroll')}
                        aria-busy={isPending('settings.enroll') || undefined}
                        onClick={() => {
                          fireLocked('settings.enroll', () => {
                            setConsent(false)
                            return run({ command: 'settings.enroll', payload: { consent: true } })
                          })
                        }}
                      >
                        {/小|失败/.test(setup.voiceStep ?? '') ? '重录' : '录音'}
                      </button>
                      <i aria-hidden="true" />
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <nav className="side" aria-label="设置分类">
                {sections.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={`settings-nav-${id}`}
                    aria-pressed={section === id}
                    className={section === id ? 'on' : ''}
                    onClick={() => { setSection(id); playUiSound('tap') }}
                  >
                    {label}
                  </button>
                ))}
              </nav>

              <div ref={pane} className="pane sb">
                {section === 'host' && (
                  <>
                    <div
                      className="voices"
                      role="group"
                      aria-label="朗读音色"
                    >
                      {voiceOptions.map((voice, index) => {
                        const [name, detail] = voice.label.split(/\s+·\s+/, 2)
                        const selectableOnly = voice.id === 'none' || voice.id === 'local-captions'
                        const isSelected = (value.voiceId || 'none') === voice.id
                        const isSpeaking = voicePreviewingId === voice.id && (state.host.isSpeaking || !voicePreviewSeenSpeakingRef.current)
                        return (
                          <div
                            key={voice.id}
                            className={'vo' + (isSelected ? ' on' : '') + (isSpeaking ? ' spk' : '')}
                          >
                            <button
                              type="button"
                              className="vo-select"
                              aria-pressed={isSelected}
                              title={voice.label}
                              disabled={setup.busy}
                              onClick={() => selectVoice(voice.id)}
                            >
                              <div className="w" aria-hidden="true">
                                {wavBars(voiceSeed(voice.id, index), 15)}
                              </div>
                              <b data-extended={Array.from(name).length > 4 ? Math.min(Array.from(name).length, 6) : undefined}>{name}</b>
                              <span aria-live={isSpeaking ? 'polite' : undefined}>
                                {isSpeaking ? '试听中' : detail || (isSelected ? '当前音色' : selectableOnly ? '仅选用' : '点击选用')}
                              </span>
                            </button>
                            {!selectableOnly && (
                              <button
                                type="button"
                                className="vo-preview tx"
                                disabled={!isSpeaking && (setup.busy || state.host.isBusy || voicePreviewBusy)}
                                onClick={() => previewVoiceOnly(voice.id)}
                              >
                                {isSpeaking ? '停止试听' : '试听'}
                                <span className="sr-only"> {name}</span>
                              </button>
                            )}
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        className="vo me"
                        disabled={setup.feedback === undefined && !setup.ownVoice}
                        onClick={() => { setVoiceOpen(true); playUiSound('tap') }}
                      >
                        <div className="w" aria-hidden="true"><V2Svg path={ICON_MIC} /></div>
                        <b>你的声音</b>
                        <span>{setup.ownVoice ? '已建档' : '录十五秒'}</span>
                      </button>
                    </div>

                    <V2Row label="模型" description="主持台词生成与场控决策" testId="settings-row-model">
                      <button
                        type="button"
                        className="ib"
                        data-testid="settings-row-refresh"
                        aria-label="刷新模型"
                        title="刷新模型"
                        disabled={setup.busy || setup.discovering || isPending('settings.refresh-models')}
                        aria-busy={isPending('settings.refresh-models') || undefined}
                        onClick={() => fireLocked('settings.refresh-models', () => run({ command: 'settings.refresh-models', payload: {} }))}
                      >
                        <V2Svg path={ICON_RE} />
                      </button>
                      <V2ModelPicker
                        effort={effort} onSelectEffort={onSelectEffort} supported={currentModel?.supportedReasoningEfforts}
                        value={value.modelId || 'none'}
                        options={modelOptions}
                        disabled={setup.busy}
                        onChange={v => commitImmediate('modelId', v)}
                      />
                    </V2Row>

                    <V2Row label="自动朗读" description="生成新台词后自动播报">
                      <button
                        type="button"
                        className="ib"
                        aria-label="检测声音"
                        title="检测声音"
                        disabled={setup.busy || isPending('settings.check-voices')}
                        aria-busy={isPending('settings.check-voices') || undefined}
                        onClick={() => fireLocked('settings.check-voices', () => run({ command: 'settings.check-voices', payload: {} }))}
                      >
                        <V2Svg path={ICON_EAR} />
                      </button>
                      <button
                        id="actual-autoread"
                        type="button"
                        className="sw"
                        role="switch"
                        aria-label="自动朗读"
                        aria-checked={value.autoRead}
                        onClick={() => commitImmediate('autoRead', !value.autoRead)}
                      >
                        <i />
                      </button>
                    </V2Row>

                    <V2Row label="朗读语速" description="实时调节主持人朗读速度，下一句起生效" testId="settings-row-speech-speed">
                      {(() => {
                        const speedPct = `${((speedDraft - 0.8) / (1.5 - 0.8)) * 100}%`
                        const speedLabel = `${speedDraft.toFixed(2).replace(/0$/, '')}x`
                        return (
                          <>
                            <span className="rul" style={{ '--p': speedPct } as CSSProperties}>
                              <input
                                aria-label="朗读语速"
                                aria-valuetext={speedLabel}
                                data-testid="settings-speech-speed-slider"
                                type="range"
                                style={settingsRangeStyle}
                                min={0.8}
                                max={1.5}
                                step={0.05}
                                value={speedDraft}
                                onPointerDown={() => { speedDraggingRef.current = true }}
                                onPointerUp={flushSpeechSpeed}
                                onPointerCancel={flushSpeechSpeed}
                                onBlur={flushSpeechSpeed}
                                onKeyUp={flushSpeechSpeed}
                                onChange={event => handleSpeedDraftChange(Number(event.currentTarget.value))}
                              />
                            </span>
                            <span className="val num" data-testid="settings-speech-speed-value" style={{ whiteSpace: 'nowrap' }}>{speedLabel}</span>
                          </>
                        )
                      })()}
                    </V2Row>

                    <V2Row label="等待提示音" description="等待超过六百毫秒，响一次轻柔短音">
                      <button
                        type="button"
                        className="sw"
                        role="switch"
                        aria-label="等待提示音"
                        aria-checked={Boolean(setup.feedback)}
                        disabled={setup.busy || setup.feedback === undefined || isPending('settings.toggle-feedback')}
                        aria-busy={isPending('settings.toggle-feedback') || undefined}
                        onClick={() => fireLocked('settings.toggle-feedback', () => run({ command: 'settings.toggle-feedback', payload: {} }))}
                      >
                        <i />
                      </button>
                    </V2Row>

                    <V2Row label="按键声">
                      <button
                        id="actual-uisound"
                        type="button"
                        className="sw"
                        role="switch"
                        aria-label="按键声"
                        aria-checked={resolvedSoundEnabled}
                        data-sound-skip
                        onClick={handleToggleUiSound}
                      >
                        <i />
                      </button>
                    </V2Row>

                    <V2Row label="记得多少对话" description="每局保留的最近对话" testId="settings-row-context">
                      <span className="rul" style={{ '--p': contextPct } as CSSProperties}>
                        <input
                          aria-label="上下文长度"
                          aria-valuetext={`${contextLabel}（${value.contextTokens}）`}
                          type="range"
                          style={settingsRangeStyle}
                          min={contextMin}
                          max={contextMax}
                          step={4096}
                          value={contextValue}
                          onChange={event => commitNumber('contextTokens', Number(event.currentTarget.value))}
                          onBlur={() => commitFlushNumber('contextTokens')}
                        />
                      </span>
                      <span className="val num" title={String(value.contextTokens)} style={{ whiteSpace: 'nowrap' }}>{contextLabel}</span>
                    </V2Row>
                  </>
                )}

                {section === 'dictation' && (
                  <>
                    <div className="mic-hero">
                      <div
                        className={'mic' + (setup.micTesting ? '' : ' off')}
                        role="progressbar"
                        aria-label="麦克风电平"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(micLevel)}
                      >
                        {wavBars(5, 74, meterAmp)}
                      </div>
                      <button
                        type="button"
                        className="cta s"
                        data-testid="dictation-mic-test"
                        aria-label={setup.micTesting ? '停止测试麦克风' : '试音，测试麦克风'}
                        disabled={setup.busy || setup.dictationAvailable === false || isPending('settings.toggle-mic-test')}
                        aria-busy={isPending('settings.toggle-mic-test') || undefined}
                        onClick={() => fireLocked('settings.toggle-mic-test', () => run({ command: 'settings.toggle-mic-test', payload: { device: activeMic } }))}
                      >
                        {setup.micTesting ? '停' : '试音'}
                      </button>
                    </div>

                    <V2Row label="听写方式" description="自动断句或按住说话">
                      <div className="tabs" role="group" aria-label="听写方式">
                        <button
                          type="button"
                          data-testid="dictation-seg-auto"
                          aria-pressed={dictationMode === 'Vad'}
                          className={dictationMode === 'Vad' ? 'on' : ''}
                          onClick={() => { commitImmediate('dictationMode', 'Vad'); playUiSound('tap') }}
                        >
                          免按住
                        </button>
                        <button
                          type="button"
                          data-testid="dictation-seg-hold"
                          aria-pressed={dictationMode === 'PushToTalk'}
                          className={dictationMode === 'PushToTalk' ? 'on' : ''}
                          onClick={() => { commitImmediate('dictationMode', 'PushToTalk'); playUiSound('tap') }}
                        >
                          按住说话
                        </button>
                      </div>
                    </V2Row>

                    <V2Row
                      label="停多久算说完"
                      description={dictationMode === 'PushToTalk' ? '当前为按住说话模式，停顿分段阈值不生效' : '说话停顿超过该时长即收句'}
                      testId="dictation-pause-threshold"
                    >
                      <span className={'rul' + (dictationMode === 'PushToTalk' ? ' is-disabled' : '')} style={{ '--p': vadPct } as CSSProperties}>
                        <input
                          aria-label="停顿分段阈值（毫秒）"
                          type="range"
                          style={settingsRangeStyle}
                          min={vadMin}
                          max={vadMax}
                          step={10}
                          value={vadValue}
                          disabled={dictationMode === 'PushToTalk'}
                          onChange={event => commitNumber('dictationVadSilenceMs', Number(event.currentTarget.value))}
                          onBlur={() => commitFlushNumber('dictationVadSilenceMs')}
                        />
                      </span>
                      <span className="val num">{dictationMode === 'PushToTalk' ? '未启用' : `${(vadValue / 1000).toFixed(2)} 秒`}</span>
                    </V2Row>

                    <V2Row label="麦克风" description="选择桌上收音使用的设备">
                      <button
                        type="button"
                        className="ib"
                        aria-label="刷新"
                        title="刷新麦克风"
                        disabled={setup.busy || isPending('settings.refresh-microphones')}
                        aria-busy={isPending('settings.refresh-microphones') || undefined}
                        onClick={() => fireLocked('settings.refresh-microphones', () => run({ command: 'settings.refresh-microphones', payload: {} }))}
                      >
                        <V2Svg path={ICON_RE} />
                      </button>
                      <V2PopupSelect
                        id="actual-mic"
                        label="麦克风设备"
                        value={activeMic}
                        options={micOptions.map(option => ({ value: option, label: option }))}
                        disabled={setup.busy}
                        onChange={v => commitImmediate('dictationDevice', v)}
                      />
                    </V2Row>
                  </>
                )}

                {section === 'appearance' && (
                  <>
                    {!advanced && <div className="two" role="group" aria-label="主题">
                      {(['night', 'day'] as const).map(theme => (
                        <button
                          key={theme}
                          type="button"
                          aria-label={theme === 'night' ? '夜场' : '日场'}
                          aria-pressed={localTheme === theme}
                          className={'th' + (theme === 'day' ? ' d' : '') + (localTheme === theme ? ' on' : '')}
                          onClick={event => spreadTheme(theme, event)}
                        >
                          {(theme === 'night' ? [0, 3, 5] : [1, 2, 4]).map(index => previews[index] ? (
                            <img key={index} src={previews[index]} alt="" draggable={false} onError={() => setBrokenSeat(seats[index].image || '')} />
                          ) : null)}
                          <b>{theme === 'night' ? '夜场' : '日场'}</b>
                        </button>
                      ))}
                    </div>}

                    <ExperiencePanel setup={state.setup} run={run} onExpand={setAdvanced} />
                    {!advanced && <>

                    <div className="line">
                      <b className={`song preview-fs-${NARRATION_SIZE_PX[narrationSize]}`}>第一轮搜证开始。</b>
                      <div className="opt" role="group" aria-label="主持字幕字号">
                        {NARRATION_SIZE_OPTIONS.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`appearance-narration-${opt.px}`}
                            aria-label={`字号 ${opt.settingsLabel}`}
                            aria-pressed={narrationSize === opt.value}
                            className={`gz gz-${opt.px}` + (narrationSize === opt.value ? ' on' : '')}
                            onClick={() => { setNarrationSize(opt.value); playUiSound('tap') }}
                          >
                            字
                          </button>
                        ))}
                      </div>
                    </div>

                    <V2Row label="主持背景画面" description="仅对可用的公开封面生效，调到零可完全关闭">
                      <BackdropControl inline />
                    </V2Row>

                    <V2Row label="对话宽度" description="字幕与记录栏宽度">
                      <div className="opt" role="group" aria-label="对话宽度">
                        {([
                          ['Standard', '标准', 30],
                          ['Wide', '宽', 46],
                          ['Full', '全宽', 64],
                        ] as const).map(([val, label, w]) => (
                          <button
                            key={val}
                            type="button"
                            aria-label={label}
                            aria-pressed={widthValue === val}
                            className={'wd' + (widthValue === val ? ' on' : '')}
                            onClick={() => { commitImmediate('chatWidth', val); playUiSound('tap') }}
                          >
                            <i style={{ width: `${w}px` }} />
                          </button>
                        ))}
                      </div>
                    </V2Row>

                    <V2Row label="界面缩放" description="调整桌面端整体界面比例">
                      <div className="tabs" role="group" aria-label="界面缩放">
                        {zoomOptions.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`appearance-zoom-${Math.round(Number(opt.value) * 100)}`}
                            aria-pressed={activeZoom === opt.value}
                            className={activeZoom === opt.value ? 'on' : ''}
                            onClick={() => { changeZoom(opt.value); playUiSound('tap') }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </V2Row>

                    <V2Row label="动效">
                      <button
                        id="actual-motion"
                        type="button"
                        className="sw"
                        role="switch"
                        aria-label="动效"
                        aria-checked={value.motion ?? true}
                        onClick={() => commitImmediate('motion', !(value.motion ?? true))}
                      >
                        <i />
                      </button>
                    </V2Row>
                    </>}
                  </>
                )}

                {section === 'tablet' && (
                  <>
                    {devices.length > 0 && (
                      <div className="ppl">
                        {devices.map((device, index) => {
                          const imageIndex = seats.findIndex(seat => seat.deviceId === device.id)
                          const photo = images[imageIndex]
                          return (
                          <div
                            key={device.id}
                            className={'pp' + (device.admin ? ' ad' : '') + (device.online ? '' : ' off')}
                          >
                            {photo ? <img src={photo} alt="" draggable={false} onError={() => setBrokenSeat(seats[imageIndex].image || '')} />
                              : <div className="pp-av" aria-hidden="true">{[...(device.roleName || device.label)][0] ?? '桌'}</div>}
                            <b data-testid={`tablet-device-${index + 1}`}>{device.label}</b>
                            <small><span>{device.roleName || '还没选角色'}</span>{' · '}<span>{device.online ? '在线' : '离线'}</span></small>
                            {device.online && (device.admin ? (
                              <HoldButton
                                key={device.id}
                                className="tx p5-hold"
                                data-testid="tablet-revoke-hold"
                                variant="ghost"
                                tone="warning"
                                size="sm"
                                durationMs={900}
                                onHoldComplete={() => toggleTabletEdit('device-admin', index, 0, false)}
                              >
                                按住撤销
                              </HoldButton>
                            ) : (
                              <button
                                type="button"
                                className="tx"
                                data-testid="tablet-grant-admin"
                                onClick={() => void toggleTabletEdit('device-admin', index, 0, true)}
                              >
                                设为管理员
                              </button>
                            ))}
                          </div>
                        )})}
                      </div>
                    )}

                    <V2Row label={`已连平板 · ${devices.length}`} description="撤销管理员需按住">
                      <span className="v2-line-note">
                        {state.tablet?.running ? (state.tablet.status || '服务已开启') : '平板连接服务未开启'}
                      </span>
                      {onOpenQr && <button type="button" className="ib" aria-label="连接平板" onClick={onOpenQr}><V2Icon name="qr" /></button>}
                      <button
                        type="button"
                        className="sw"
                        role="switch"
                        aria-label="平板连接"
                        aria-checked={Boolean(state.tablet?.running)}
                        disabled={isPending('tablet.toggle')}
                        aria-busy={isPending('tablet.toggle') || undefined}
                        onClick={() => fireLocked('tablet.toggle', () => run({ command: 'tablet.toggle', payload: {} }))}
                      >
                        <i />
                      </button>
                    </V2Row>

                    {(state.tablet?.adminCount || devices.some(d => d.admin)) ? (
                      <V2Row label="全部管理员">
                        <HoldButton className="tx" variant="ghost" durationMs={900} onHoldComplete={() => toggleTabletEdit('clear-admins', 0, 0, false)}>按住撤销全部</HoldButton>
                      </V2Row>
                    ) : null}

                    {state.tablet?.running && state.tablet.takeoverPin && (
                      <section className="p5-recovery-card p5-takeover-card" aria-label="管理员接管码" data-testid="settings-takeover-card">
                        <div className="p5-recovery-head">
                          <strong>管理员接管码</strong>
                          {state.tablet.takeoverPin.isActive && state.tablet.takeoverPin.countdown && (
                            <span className="p5-recovery-code" data-testid="settings-takeover-countdown">
                              剩余 {state.tablet.takeoverPin.countdown}
                            </span>
                          )}
                        </div>
                        {state.tablet.takeoverPin.isActive && state.tablet.takeoverPin.activePin && (
                          <output className="p5-takeover-pin" data-testid="settings-takeover-pin" aria-label={`管理员接管码 ${state.tablet.takeoverPin.activePin}`}>
                            {state.tablet.takeoverPin.activePin}
                          </output>
                        )}
                        <p className="p5-takeover-status" data-testid="settings-takeover-status">
                          {state.tablet.takeoverPin.statusText}
                        </p>
                        {state.tablet.takeoverPin.isLockedOut && (
                          <p role="alert" className="p5-takeover-lockout" data-testid="settings-takeover-lockout">
                            接管码已因连续输错 5 次被锁定，请重新生成。
                          </p>
                        )}
                        <div className="p5-recovery-actions">
                          <button
                            type="button"
                            className="tx"
                            data-testid="settings-takeover-generate"
                            onClick={() => toggleTabletEdit('generate-takeover-pin', 0, 0, true)}
                          >
                            {state.tablet.takeoverPin.isActive ? '重新生成接管码' : '生成接管码'}
                          </button>
                          <button
                            type="button"
                            className="tx"
                            data-testid="settings-takeover-revoke"
                            disabled={!state.tablet.takeoverPin.isActive && !state.tablet.takeoverPin.isLockedOut}
                            onClick={() => toggleTabletEdit('revoke-takeover-pin', 0, 0, false)}
                          >
                            撤销接管码
                          </button>
                        </div>
                      </section>
                    )}

                    {state.tablet?.running && state.tablet.firewall && (
                      <section className="p5-recovery-card p5-firewall-card" aria-label="局域网防火墙状态" data-testid="settings-firewall-card">
                        <div className="p5-recovery-head">
                          <strong>局域网防火墙状态</strong>
                          <span className="p5-recovery-code" data-testid="settings-firewall-state">
                            {state.tablet.firewall.state === 'Ready'
                              ? '已放行'
                              : state.tablet.firewall.state === 'Checking'
                                ? '检测中'
                                : state.tablet.firewall.state === 'UnsupportedPlatform'
                                  ? '非 Windows'
                                  : state.tablet.firewall.state === 'BlockedOrMissing' || state.tablet.firewall.state === 'Error'
                                    ? '需处理'
                                    : '未检测'}
                          </span>
                        </div>
                        {state.tablet.firewall.statusText && (
                          <p data-testid="settings-firewall-status">{state.tablet.firewall.statusText}</p>
                        )}
                        {state.tablet.firewall.hintText && (
                          <p className="p5-firewall-hint" data-testid="settings-firewall-hint">{state.tablet.firewall.hintText}</p>
                        )}
                        {state.tablet.firewall.commandText && (
                          <div className="p5-recovery-cmd">
                            <code data-testid="settings-firewall-command">{state.tablet.firewall.commandText}</code>
                            <button
                              type="button"
                              className="tx"
                              data-testid="settings-firewall-copy"
                              onClick={() => {
                                toggleTabletEdit('copy-firewall-command', 0, 0, true)
                                if (state.tablet?.firewall?.commandText) {
                                  void navigator.clipboard?.writeText(state.tablet.firewall.commandText).catch(() => {})
                                }
                              }}
                            >
                              复制放行命令
                            </button>
                          </div>
                        )}
                        <div className="p5-recovery-actions">
                          <button
                            type="button"
                            className="tx"
                            data-testid="settings-firewall-check"
                            disabled={state.tablet.firewall.isBusy}
                            aria-busy={state.tablet.firewall.isBusy || undefined}
                            onClick={() => toggleTabletEdit('check-firewall', 0, 0, true)}
                          >
                            {state.tablet.firewall.isBusy ? '检测中…' : '检测防火墙'}
                          </button>
                          {state.tablet.firewall.canConfigure && (
                            <button
                              type="button"
                              className="tx"
                              data-testid="settings-firewall-configure"
                              disabled={state.tablet.firewall.isBusy}
                              aria-busy={state.tablet.firewall.isBusy || undefined}
                              onClick={() => toggleTabletEdit('configure-firewall', 0, 0, true)}
                            >
                              一键放行端口
                            </button>
                          )}
                          <button
                            type="button"
                            className="tx"
                            data-testid="settings-firewall-open-settings"
                            onClick={() => toggleTabletEdit('open-firewall-settings', 0, 0, true)}
                          >
                            防火墙设置
                          </button>
                        </div>
                      </section>
                    )}

                    {tabletError && <p role="alert" className="v2-line-note">{tabletError}</p>}

                    <V2Row label="手机解锁后的专属卡" description="控制各角色手机解锁后的专属线索卡">
                      {roles.length > 0 && <button type="button" className="tx" aria-expanded={showGrants} onClick={() => setShowGrants(!showGrants)}>{showGrants ? '收起设置' : '逐个设置'}</button>}
                      <span className="v2-line-note">
                        {roles.length > 0 ? `${roles.length} 个席位` : '角色席位将在平板入座后显示'}
                      </span>
                    </V2Row>

                    {roles.length > 0 && showGrants && (
                      <div className="grt">
                        {roles.map((role, roleIndex) => (
                          <div key={roleIndex} className="grant-role">
                            <div className="grant-name">
                              <span>{role.label}</span>
                              <HoldButton className="tx" variant="ghost" durationMs={900} onHoldComplete={() => toggleTabletEdit('release-role', roleIndex)}>
                                按住释放角色
                              </HoldButton>
                            </div>
                            {role.cards.map((card, cardIndex) => (
                              <div key={`${role.label}-${card.label}`} className="grant-line">
                                <span>{card.label} 授权</span>
                                <button
                                  type="button"
                                  className="sw"
                                  role="switch"
                                  aria-label={`${role.label} ${card.label} 授权`}
                                  aria-checked={card.granted}
                                  onClick={() => toggleTabletEdit('grant', roleIndex, cardIndex, !card.granted)}
                                >
                                  <i />
                                </button>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                    {state.tablet?.grantStatus && <p role="status" className="v2-line-note">{state.tablet.grantStatus}</p>}
                  </>
                )}

                {section === 'diagnostics' && (() => {
                  const hostChecking = Boolean(setup.diagnostics?.checking)
                  const activeChecking = hostChecking || checking
                  const runningDetails = [
                    '正在检查 OCR 解释器…',
                    '正在检查 MinerU 4.0.1 隐私预检…',
                    '正在检查可用音色…',
                    '正在检查本机听写与麦克风…',
                    '正在检查模型通道…',
                  ] as const
                  const resolvedChecks = diagRows.map(([, description], index) => {
                    const liveItem = index === 0
                      ? setup.diagnostics?.ocr
                      : index === 1
                        ? setup.diagnostics?.mineru
                        : index === 2
                          ? setup.diagnostics?.voices
                          : index === 3
                            ? setup.diagnostics?.dictation
                            : setup.diagnostics?.models
                    if (index === 1 && mineruProbeResult && !activeChecking) {
                      return { ...mineruProbeResult, description }
                    }
                    if (liveItem && !hostDiagFailed) {
                      const summaryText = index === 1 && liveItem.errorCode && liveItem.errorCode !== 'OK'
                        ? `${liveItem.summary} (${liveItem.errorCode})`
                        : index === 3 && micOptions.length > 0 && !liveItem.summary.includes('麦克风')
                          ? `${liveItem.summary} · ${micOptions.length} 个麦克风`
                          : liveItem.summary
                      return {
                        status: (liveItem.status === 'ok' ? 'ok' : liveItem.status === 'idle' ? 'idle' : 'warn') as 'idle' | 'ok' | 'warn',
                        detail: summaryText,
                        ms: liveItem.elapsedMs,
                        description,
                      }
                    }
                    if (activeChecking) {
                      return {
                        status: 'running' as const,
                        detail: runningDetails[index],
                        ms: undefined as number | undefined,
                        description,
                      }
                    }
                    if (hostDiagFailed) {
                      return {
                        status: 'warn' as const,
                        detail: '宿主诊断未完成',
                        ms: undefined as number | undefined,
                        description,
                      }
                    }
                    if (diagRequested) {
                      if (index === 0) {
                        const ok = Boolean(setup.ocrPythonPath)
                        return {
                          status: (ok ? 'ok' : 'warn') as 'ok' | 'warn',
                          detail: ok ? `已指定 OCR 解释器：${setup.ocrPythonPath}` : '未单独指定 OCR 解释器（扫描件将尝试 MinerU 或系统 python）',
                          ms: undefined as number | undefined,
                          description,
                        }
                      }
                      if (index === 1) {
                        const ok = Boolean(setup.mineruAvailable ?? setup.mineruExecutable)
                        return {
                          status: (ok ? 'ok' : 'warn') as 'ok' | 'warn',
                          detail: ok
                            ? `MinerU ${setup.mineruExecutable ? '自定义路径' : '默认路径'}可用`
                            : setup.mineruExecutable ? '指定路径下未找到 MinerU' : '默认位置未找到 MinerU 4.0.1；可指定文档工具路径',
                          ms: undefined as number | undefined,
                          description,
                        }
                      }
                      if (index === 2) {
                        const ok = setup.voices.length > 0
                        return {
                          status: (ok ? 'ok' : 'warn') as 'ok' | 'warn',
                          detail: ok ? `${setup.voices.length} 个可用音色已列出` : '未发现可用音色',
                          ms: undefined as number | undefined,
                          description,
                        }
                      }
                      if (index === 3) {
                        const ok = setup.dictationAvailable !== false
                        return {
                          status: (ok ? 'ok' : 'warn') as 'ok' | 'warn',
                          detail: ok ? `${micOptions.length} 个麦克风设备` : '宿主报告当前不可用（请检查 Qwen3-ASR 0.6B 模型）',
                          ms: undefined as number | undefined,
                          description,
                        }
                      }
                      const hasAvailableModel = setup.models.some(model => model.availability !== 'Unavailable')
                      return {
                        status: (hasAvailableModel ? 'ok' : 'warn') as 'ok' | 'warn',
                        detail: hasAvailableModel ? '发现可用模型通道' : '未发现可用模型',
                        ms: undefined as number | undefined,
                        description,
                      }
                    }
                    return {
                      status: 'idle' as const,
                      detail: index === 3 && setup.dictationAvailable === false ? '未发现可用模型' : '待检查',
                      ms: undefined as number | undefined,
                      description,
                    }
                  })
                  const hasMeasured = resolvedChecks.some(item => item.status === 'ok' || item.status === 'warn')
                  const okCount = resolvedChecks.filter(item => item.status === 'ok').length
                  const warnCount = resolvedChecks.filter(item => item.status === 'warn').length
                  const checkedAt = setup.diagnostics?.checkedAt
                  const headerSummary = activeChecking
                    ? '正在检查本机依赖…'
                    : hasMeasured
                      ? `${okCount} 项正常 · ${warnCount} 项需关注${checkedAt ? ` · ${checkedAt}` : ''}`
                      : '尚未运行检查'
                  return (
                  <>
                    <div className="p5-dhead-bar">
                      <h2 data-testid="diagnostics-title">依赖与连接诊断</h2>
                      <span data-testid="diagnostics-summary">{headerSummary}</span>
                    </div>

                    <div className="chk">
                      {diagRows.map(([label, description], index) => {
                        const check = resolvedChecks[index]
                        const detailLine = check.status === 'warn' || check.status === 'ok' ? `${description} · ${check.detail}` : description
                        const cls = check.status === 'ok' ? 'ok' : check.status === 'running' ? 'run' : check.status === 'warn' ? 'bad' : ''
                        return (
                          <div key={label} className={cls}>
                            <div className="d0">
                              <V2Svg path={diagIcons[index]} />
                            </div>
                            <strong data-testid="diagnostics-check-name">{label}</strong>
                            <span data-testid="diagnostics-check-detail" title={detailLine}>{check.status === 'idle' ? check.detail : detailLine}</span>
                            <span>
                              <span>{check.status === 'idle' ? '' : check.status === 'running' ? '检测中' : check.status === 'ok' ? '正常' : '未就绪'}</span>
                              {check.ms !== undefined ? ` · ${check.ms} ms` : ''}
                            </span>
                          </div>
                        )
                      })}
                    </div>

                    {setup.diagnostics?.mineru && setup.diagnostics.mineru.status !== 'ok' && (
                      <section className="p5-recovery-card" aria-label="文档识别组件引导修复">
                        <div className="p5-recovery-head">
                          <strong>文档识别组件修复指引</strong>
                        </div>
                        <p>{setup.diagnostics.mineru.summary} — {setup.diagnostics.mineru.detail}</p>
                        <div className="p5-recovery-actions">
                          <button type="button" className="tx" disabled={activeChecking} onClick={() => void runDiagnostics()}>
                            重新检查
                          </button>
                        </div>
                        {(setup.diagnostics.mineru.errorCode || setup.diagnostics.mineru.setupCommand) && (
                          <details className="p5-recovery-details">
                            <summary>查看技术详情与修复命令</summary>
                            {setup.diagnostics.mineru.errorCode && (
                              <p className="p5-recovery-code">错误代码：{setup.diagnostics.mineru.errorCode}</p>
                            )}
                            {setup.diagnostics.mineru.setupCommand && (
                              <div className="p5-recovery-cmd">
                                <code>{setup.diagnostics.mineru.setupCommand}</code>
                                <button
                                  type="button"
                                  className="tx"
                                  onClick={() => void copyRecoveryText('mineru-cmd', setup.diagnostics?.mineru?.setupCommand ?? '')}
                                >
                                  {copiedRecovery === 'mineru-cmd' ? '已复制命令' : '复制命令'}
                                </button>
                              </div>
                            )}
                          </details>
                        )}
                      </section>
                    )}

                    {setup.diagnostics?.dictation && setup.diagnostics.dictation.status !== 'ok' && (
                      <section className="p5-recovery-card" aria-label="本机语音识别引导修复">
                        <div className="p5-recovery-head">
                          <strong>本机听写模型修复指引</strong>
                          <span className="p5-recovery-code">{setup.diagnostics.dictation.errorCode}</span>
                        </div>
                        <p>{setup.diagnostics.dictation.summary} — {setup.diagnostics.dictation.detail}</p>
                        {setup.diagnostics.dictation.missingItems && setup.diagnostics.dictation.missingItems.length > 0 && (
                          <p className="v2-line-note">缺失文件：{setup.diagnostics.dictation.missingItems.join('、')}</p>
                        )}
                        <div className="p5-recovery-actions">
                          <button
                            type="button"
                            className="tx"
                            disabled={isPending('settings.open-dictation-folder')}
                            aria-busy={isPending('settings.open-dictation-folder') || undefined}
                            onClick={() => fireLocked('settings.open-dictation-folder', () => run({ command: 'settings.open-dictation-folder', payload: {} }))}
                          >
                            打开模型目录
                          </button>
                          {setup.diagnostics.dictation.folderPath && (
                            <button
                              type="button"
                              className="tx"
                              onClick={() => void copyRecoveryText('dictation-path', setup.diagnostics?.dictation?.folderPath ?? '')}
                            >
                              {copiedRecovery === 'dictation-path' ? '已复制路径' : '复制路径'}
                            </button>
                          )}
                          <button type="button" className="tx" disabled={activeChecking} onClick={() => void runDiagnostics()}>
                            重新检查
                          </button>
                        </div>
                      </section>
                    )}

                    <V2Row label="文字识别">
                      {setup.ocrPythonPath && (
                        <>
                          <span className="v2-line-note">{setup.ocrPythonPath}</span>
                          <button
                            type="button"
                            className="tx"
                            data-testid="diagnostics-clear-ocr"
                            disabled={setup.busy || isPending('settings.clear-ocr')}
                            aria-busy={isPending('settings.clear-ocr') || undefined}
                            onClick={() => fireLocked('settings.clear-ocr', () => run({ command: 'settings.clear-ocr', payload: {} }))}
                          >
                            清除 OCR
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="tx"
                        data-testid="diagnostics-ocr-path"
                        disabled={setup.busy || isPending('settings.pick-ocr')}
                        aria-busy={isPending('settings.pick-ocr') || undefined}
                        onClick={() => fireLocked('settings.pick-ocr', () => run({ command: 'settings.pick-ocr', payload: {} }))}
                      >
                        指定 OCR 路径
                      </button>
                    </V2Row>

                    <V2Row label="文档工具">
                      {setup.mineruExecutable && (
                        <>
                          <span className="v2-line-note">{setup.mineruExecutable}</span>
                          <button
                            type="button"
                            className="tx"
                            data-testid="diagnostics-clear-mineru"
                            disabled={setup.busy || isPending('settings.clear-mineru')}
                            aria-busy={isPending('settings.clear-mineru') || undefined}
                            onClick={() => fireLocked('settings.clear-mineru', () => run({ command: 'settings.clear-mineru', payload: {} }))}
                          >
                            清除文档工具
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="tx"
                        data-testid="diagnostics-mineru-path"
                        disabled={setup.busy || isPending('settings.pick-mineru')}
                        aria-busy={isPending('settings.pick-mineru') || undefined}
                        onClick={() => fireLocked('settings.pick-mineru', () => run({ command: 'settings.pick-mineru', payload: {} }))}
                      >
                        指定文档工具
                      </button>
                    </V2Row>

                    <V2Row label="运行日志">
                      <button
                        type="button"
                        className="tx"
                        disabled={!setup.canExportLogs || setup.busy || isPending('settings.export-logs')}
                        aria-busy={isPending('settings.export-logs') || undefined}
                        onClick={() => fireLocked('settings.export-logs', () => run({ command: 'settings.export-logs', payload: {} }))}
                      >
                        导出日志
                      </button>
                    </V2Row>

                    <V2Row label="软件版本">
                      <span role="status" className="v2-line-note" data-testid="update-check-status">
                        {setup.updateStatus ?? '尚未检查'}
                      </span>
                      {setup.updateCheckBusy ? (
                        <button
                          type="button"
                          className="tx"
                          disabled={isPending('settings.cancel-update-check')}
                          aria-busy={isPending('settings.cancel-update-check') || undefined}
                          onClick={() => fireLocked('settings.cancel-update-check', () => run({ command: 'settings.cancel-update-check', payload: {} }))}
                        >
                          取消检查
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="tx"
                          disabled={setup.busy || isPending('settings.check-updates')}
                          aria-busy={isPending('settings.check-updates') || undefined}
                          onClick={() => fireLocked('settings.check-updates', () => run({ command: 'settings.check-updates', payload: {} }))}
                        >
                          检查更新
                        </button>
                      )}
                    </V2Row>

                    <div className="p5-diag-cta-row">
                      <button
                        type="button"
                        className="cta"
                        data-testid="diagnostics-rerun"
                        disabled={activeChecking}
                        onClick={runDiagnostics}
                      >
                        {activeChecking ? '检查中…' : hasMeasured ? '重新检查' : '全部检查'}
                      </button>
                    </div>
                  </>
                  )
                })()}

                {section === 'prompts' && (
                  <>
                    {promptItems.map((item, promptIndex) => {
                      const open = openPrompts.includes(item.id)
                      const lines = item.text ? item.text.split(/\r?\n/) : []
                      return (
                        <div key={item.id} className="settings-prompt">
                          <div className="line">
                            <button
                              type="button"
                              aria-expanded={open}
                              disabled={!item.text}
                              onClick={() => {
                                setOpenPrompts(current => open ? current.filter(id => id !== item.id) : [...current, item.id])
                                playUiSound('tap')
                              }}
                              style={{ flex: 1, textAlign: 'left' }}
                            >
                              <strong className="song" data-testid={`prompt-item-${promptIndex + 1}`}>{item.title}</strong>
                              <span className="v2-line-note"> · {item.path} · {item.text ? `${lines.length} 行` : '宿主暂未提供内容'}</span>
                            </button>
                            {open && (
                              <button
                                type="button"
                                className={'tx' + (copiedPrompt === item.id ? ' on' : '')}
                                disabled={!item.text}
                                onClick={() => void copyPrompt(item.id, item.text)}
                              >
                                <V2Svg path={ICON_COPY} />
                                {copiedPrompt === item.id ? '已复制' : '复制'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="ib"
                              aria-label={open ? '收起源码' : '展开源码'}
                              disabled={!item.text}
                              onClick={() => {
                                setOpenPrompts(current => open ? current.filter(id => id !== item.id) : [...current, item.id])
                                playUiSound('tap')
                              }}
                            >
                              <V2Svg path={open ? ICON_UP : ICON_DOWN} />
                            </button>
                          </div>
                          {open && (
                            <div className="src0">
                              {lines.map((line, index) => (
                                <div key={index} className="v2-cline">
                                  <em>{String(index + 1).padStart(2, '0')}</em>
                                  <span data-testid={index === 0 ? 'prompt-code-line-1' : undefined}>{line}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {!inVoiceView && (
          validationMessage ? (
            <p role="alert" className="p5-validation">{validationMessage}</p>
          ) : effectiveSaveError ? (
            <p role="alert" className="p5-validation">{effectiveSaveError}</p>
          ) : fallbackStatus ? (
            <p role="status" className="p5-validation is-status">
              <span>{fallbackStatus}</span>
              {!hasSelection && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="tx"
                    data-testid="settings-goto-host"
                    onClick={() => setSection('host')}
                  >
                    前往主持人页选择
                  </button>
                </>
              )}
            </p>
          ) : null
        )}
      </div>
    </div>
  )
}
