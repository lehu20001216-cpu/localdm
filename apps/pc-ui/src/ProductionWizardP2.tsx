import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import { ChevronDown, FolderOpen, Minus, Moon, Plus, Square, Sun, Trash2, X } from 'lucide-react'
import { playUiSound } from './ui-sound'
import { PageThumb, StageRail } from './Wizard'
import type { Theme } from './Wizard'
import type { PcActionRequest, PcShellSnapshot, PcWizardEdit, PcWizardState } from './pc-shell-contract'
import { durationMs, ease as designEase } from './styles/designSpec.generated'

type Run = (request: PcActionRequest) => Promise<boolean>
type Category = { kind: string; label: string }
type AssignableCell = { key: string; group: number; sheet: number; cell: number; label: string; recipient: string; roles: string[]; present: boolean }
const UNASSIGNED_ROLE = '（开局时选）'

const categoryDefaults: Category[] = [
  { kind: 'Unknown', label: '未归类' },
  { kind: 'Role', label: '角色本' },
  { kind: 'Clue', label: '线索卡' },
  { kind: 'Handbook', label: '流程手册' },
]
const durationByTitle: Record<string, string> = {
  阅读剧本: '15 分钟',
  开场陈述: '10 分钟',
  集中讨论: '25 分钟',
  第一轮搜证: '20 分钟',
  投票揭秘: '15 分钟',
}
const seatDefaults = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位']

function categoryLabel(kind: string, categories: Category[]) {
  if (kind === 'Unknown') return '未归类'
  return categories.find(category => category.kind === kind)?.label ?? kind
}

function categoryId(kind: string) {
  return kind === 'Unknown' ? 'unclassified' : kind === 'Handbook' ? 'manual' : kind.toLowerCase()
}

function isAssignedRecipient(recipient: string) {
  return Boolean(recipient) && recipient !== UNASSIGNED_ROLE
}

function reduceMotion() {
  return (typeof document !== 'undefined' && document.querySelector('.fy-shell')?.getAttribute('data-motion') === 'off') ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

function FlowTitleInput({
  title,
  index,
  disabled,
  onFocusChange,
  onCommit,
}: {
  title: string
  index: number
  disabled: boolean
  onFocusChange: (focused: boolean) => void
  onCommit: (nextTitle: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const focusedRef = useRef(false)

  useEffect(() => {
    const input = inputRef.current
    if (input && !focusedRef.current && input.value !== title) {
      input.value = title
    }
  }, [title])

  return (
    <input
      ref={inputRef}
      className="p2-flow-title"
      size={Math.min(16, Math.max(4, title.length))}
      style={{ width: `${Math.min(180, Math.max(60, Array.from(title).length * 15))}px` }}
      aria-label={`环节${index + 1}标题`}
      defaultValue={title}
      disabled={disabled}
      onFocus={() => {
        focusedRef.current = true
        onFocusChange(true)
      }}
      onBlur={event => {
        focusedRef.current = false
        onFocusChange(false)
        if (!disabled && event.currentTarget.value !== title) {
          onCommit(event.currentTarget.value)
        }
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function WizardTopbar({
  theme,
  busy,
  cancelEnabled,
  showQr,
  onNavigate,
  onCancel,
  onOpenQr,
  onToggleTheme,
  onWindowCommand,
}: {
  theme: Theme
  busy: boolean
  cancelEnabled: boolean
  showQr: boolean
  onNavigate: (page: 'library' | 'host' | 'settings') => void
  onCancel: () => void
  onOpenQr?: () => void
  onToggleTheme: () => void
  onWindowCommand: (command: 'window.minimize' | 'window.maximize' | 'window.close' | 'window.drag') => void
}) {
  const isInteractiveTarget = (target: EventTarget | null) =>
    target instanceof Element && !!target.closest('button, input, select, textarea, [role="button"], .win')

  const handleMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.detail > 1 || isInteractiveTarget(event.target)) return
    onWindowCommand('window.drag')
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (isInteractiveTarget(event.target)) return
    onWindowCommand('window.maximize')
  }

  return (
    <header className="topbar" aria-label="应用工具栏" data-testid="wizard-topbar" onMouseDown={handleMouseDown} onDoubleClick={handleDoubleClick}>
      <i className="logo" aria-hidden="true" />
      <nav aria-label="主导航">
        <button type="button" className="on" aria-current="page" disabled={busy} onClick={() => onNavigate('library')}>剧本库</button>
        <button type="button" disabled={busy} onClick={() => onNavigate('host')}>主持</button>
        <button type="button" disabled={busy} onClick={() => onNavigate('settings')}>设置</button>
      </nav>
      <span className="ctr" />
      <button className="pill p2-top-action" type="button" disabled={!cancelEnabled} onClick={onCancel}>取消导入</button>
      {showQr && onOpenQr && (
        <button className="pill p2-top-action" type="button" aria-label="平板扫码" onClick={onOpenQr}>平板扫码</button>
      )}
      <button className="pill p2-top-action" type="button" aria-label={theme === 'dark' ? '切换到日间主题' : '切换到夜间主题'} onClick={onToggleTheme}>
        {theme === 'dark' ? <Sun size={14} strokeWidth={1.6} /> : <Moon size={14} strokeWidth={1.6} />}
      </button>
      <span className="win">
        <button type="button" aria-label="最小化" onClick={() => onWindowCommand('window.minimize')}><Minus size={13} /></button>
        <button type="button" aria-label="最大化或还原" onClick={() => onWindowCommand('window.maximize')}><Square size={11} /></button>
        <button type="button" className="window-close" aria-label="关闭" onClick={() => onWindowCommand('window.close')}><X size={14} /></button>
      </span>
    </header>
  )
}

export function ProductionWizardP2({ state, run, onOpenQr, initialDonePane = 'layout' }: { state: PcShellSnapshot; run: Run; onOpenQr?: () => void; initialDonePane?: 'layout' | 'assign' }) {
  const wizard = state.wizard
  if (!wizard) return <p role="alert" className="production-error">导入服务未连接。</p>
  return <ProductionWizardP2Body state={state} wizard={wizard} run={run} onOpenQr={onOpenQr} initialDonePane={initialDonePane} />
}

function ProductionWizardP2Body({ state, wizard, run, onOpenQr, initialDonePane }: { state: PcShellSnapshot; wizard: PcWizardState; run: Run; onOpenQr?: () => void; initialDonePane: 'layout' | 'assign' }) {
  const [folderPhase, setFolderPhase] = useState<'idle' | 'flying' | 'loaded'>(() => wizard.folderSelected ? 'loaded' : 'idle')
  const [folderReady, setFolderReady] = useState(() => wizard.folderSelected)
  const [visibleFileCount, setVisibleFileCount] = useState(() => wizard.folderSelected ? wizard.groups.length : 0)
  const [playerPop, setPlayerPop] = useState(false)
  const [playerButton, setPlayerButton] = useState<'minus' | 'plus' | null>(null)
  const [openGroup, setOpenGroup] = useState<number | null>(null)
  const [openFlowKind, setOpenFlowKind] = useState<number | null>(null)
  const [bumpKind, setBumpKind] = useState<string | null>(null)
  const [evidenceFor, setEvidenceFor] = useState<number | null>(null)
  const [editingFlowIndex, setEditingFlowIndex] = useState<number | null>(null)
  const [activePhaseKey, setActivePhaseKey] = useState<string | null>(null)
  // 设计稿 syncOrder 每次重排都 tl.innerHTML 重建（新节点 → .hl 的 color 不会过渡）；
  // React 复用节点会让它多出一条 color 过渡，用代次当 key 还原「重建」语义。
  const [tlGeneration, setTlGeneration] = useState(0)
  const [pickedPhaseKey, setPickedPhaseKey] = useState<string | null>(null)
  const [donePane, setDonePane] = useState<'layout' | 'assign'>(initialDonePane)
  const [selectedGroupIndex, setSelectedGroupIndex] = useState(0)
  const [selectedSheetIndex, setSelectedSheetIndex] = useState(0)
  const [selectedCard, setSelectedCard] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const [pulsingSeat, setPulsingSeat] = useState<string | null>(null)
  const [growingHorizontal, setGrowingHorizontal] = useState<number | null>(null)
  const [growingVertical, setGrowingVertical] = useState<number | null>(null)
  const [poppedDimension, setPoppedDimension] = useState<'rows' | 'columns' | null>(null)
  const [hitDimension, setHitDimension] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const groupTriggerRefs = useRef(new Map<number, HTMLButtonElement>())
  const flowKindTriggerRefs = useRef(new Map<number, HTMLButtonElement>())
  const groupRefs = useRef(new Map<number, HTMLDivElement>())
  const phaseRefs = useRef(new Map<string, HTMLDivElement>())
  const cardRefs = useRef(new Map<string, HTMLButtonElement>())
  const slotRefs = useRef(new Map<string, HTMLButtonElement>())
  const previousGroupPositions = useRef(new Map<number, number>())
  const groupMovedSeq = useRef(new Map<number, number>())
  const groupSeqCounter = useRef(0)
  const pendingBumpKind = useRef<string | null>(null)
  const previousPhasePositions = useRef(new Map<string, number>())
  const movedPhaseKey = useRef<string | null>(null)
  const pickedToken = useRef(0)
  const timers = useRef<number[]>([])
  const wasFolderSelected = useRef(wizard.folderSelected)

  const schedule = (callback: () => void, delay: number) => {
    const timer = window.setTimeout(callback, delay)
    timers.current.push(timer)
    return timer
  }
  const edit = (operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) =>
    run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } })
  const command = (name: 'wizard.cancel' | 'wizard.next' | 'wizard.back' | 'wizard.finish' | 'wizard.save-cards' | 'wizard.choose-folder' | 'wizard.add-step' | 'wizard.redraft' | 'wizard.confirm-public' | 'wizard.build') =>
    run({ command: name, payload: {} })

  const groupCount = wizard.groups.length

  useEffect(() => {
    const activeTimers = timers.current
    return () => {
      activeTimers.forEach(window.clearTimeout)
    }
  }, [])

  useEffect(() => {
    if (wizard.folderSelected && !wasFolderSelected.current) {
      if (reduceMotion()) {
        setFolderPhase('loaded')
        setVisibleFileCount(groupCount)
        setFolderReady(true)
      } else {
        setFolderPhase('flying')
        setFolderReady(false)
        playUiSound('tap')
        schedule(() => {
          setFolderPhase('loaded')
          playUiSound('land')
          if (groupCount === 0) {
            schedule(() => setFolderReady(true), 450)
          } else {
            for (let index = 0; index < groupCount; index += 1) {
              schedule(() => {
                setVisibleFileCount(index + 1)
                playUiSound('tap')
              }, 120 + index * 110)
            }
            schedule(() => setFolderReady(true), 120 + (groupCount - 1) * 110 + 450)
          }
        }, 700)
      }
    } else if (!wizard.folderSelected) {
      setFolderPhase('idle')
      setVisibleFileCount(0)
      setFolderReady(false)
    } else {
      setFolderPhase('loaded')
      setVisibleFileCount(groupCount)
      setFolderReady(true)
    }
    wasFolderSelected.current = wizard.folderSelected
  }, [wizard.folderSelected, groupCount])

  useEffect(() => {
    setDonePane(initialDonePane)
    setFinished(false)
    setSelectedCard(null)
    setSelectedGroupIndex(0)
    setSelectedSheetIndex(0)
    setOpenGroup(null)
    setOpenFlowKind(null)
    setEvidenceFor(null)
    setEditingFlowIndex(null)
    setActivePhaseKey(null)
    groupMovedSeq.current.clear()
  }, [wizard.step, wizard.folderSelected, initialDonePane])

  useEffect(() => {
    if (openGroup === null && openFlowKind === null) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (openGroup !== null && !target?.closest('.cat-wrap')) {
        setOpenGroup(null)
      }
      if (openFlowKind !== null && !target?.closest('.kind-wrap')) {
        setOpenFlowKind(null)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (openGroup !== null) {
        const idx = openGroup
        setOpenGroup(null)
        groupTriggerRefs.current.get(idx)?.focus()
      }
      if (openFlowKind !== null) {
        const idx = openFlowKind
        setOpenFlowKind(null)
        flowKindTriggerRefs.current.get(idx)?.focus()
      }
    }
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [openGroup, openFlowKind])

  useLayoutEffect(() => {
    if (pendingBumpKind.current) {
      const kind = pendingBumpKind.current
      pendingBumpKind.current = null
      setBumpKind(kind)
      schedule(() => setBumpKind(null), 700)
    }
    if (!previousGroupPositions.current.size || reduceMotion()) return
    const scale = stageRef.current ? stageRef.current.getBoundingClientRect().width / stageRef.current.offsetWidth || 1 : 1
    groupRefs.current.forEach((element, index) => {
      const oldTop = previousGroupPositions.current.get(index)
      if (oldTop === undefined) return
      const dy = (oldTop - element.getBoundingClientRect().top) / scale
      if (Math.abs(dy) > .5) element.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: durationMs('--dur-520'), easing: designEase('--ease-0d25-1d3-0d4-1') })
    })
    previousGroupPositions.current.clear()
  }, [wizard.groups])

  useLayoutEffect(() => {
    if (!previousPhasePositions.current.size || reduceMotion()) return
    const scale = stageRef.current ? stageRef.current.getBoundingClientRect().width / stageRef.current.offsetWidth || 1 : 1
    phaseRefs.current.forEach((element, key) => {
      const oldTop = previousPhasePositions.current.get(key)
      if (oldTop === undefined) return
      const dy = (oldTop - element.getBoundingClientRect().top) / scale
      if (Math.abs(dy) > .5) {
        if (movedPhaseKey.current === key) {
          element.animate(
            [{ transform: `translateY(${dy}px) scale(1.022)` }, { transform: 'scale(1.022)' }],
            { duration: durationMs('--dur-480'), easing: designEase('--ease-0d3-1d3-0d45-1') },
          )
        } else {
          element.animate(
            [{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
            { duration: durationMs('--dur-480'), easing: designEase('--ease-0d2-0d8-0d2-1') },
          )
        }
      }
    })
    previousPhasePositions.current.clear()
    movedPhaseKey.current = null
  }, [wizard.flow])

  const categorySet: Category[] = [...categoryDefaults]
  for (const group of wizard.groups) {
    for (const option of group.options ?? []) {
      if (!categorySet.some(category => category.kind === option.value)) categorySet.push({ kind: option.value, label: option.value === 'Truth' ? '真相' : option.label })
    }
  }
  const unclassifiedCount = wizard.groups.filter(group => group.kind === 'Unknown').length
  const roleGroupCount = wizard.groups.filter(group => group.kind === 'Role').length
  const categoriesForSummary = categorySet.filter(category => category.kind !== 'Unknown').concat(categorySet[0])
  const nextAction = wizard.actions.find(action => action.command === 'wizard.next')
  const backAction = wizard.actions.find(action => action.command === 'wizard.back')
  const finishAction = wizard.actions.find(action => action.command === 'wizard.finish')
  const saveCardsAction = wizard.actions.find(action => action.command === 'wizard.save-cards')
  const cancelAction = wizard.actions.find(action => action.command === 'wizard.cancel')
  const folderAction = wizard.actions.find(action => action.command === 'wizard.choose-folder')
  const addStepAction = wizard.actions.find(action => action.command === 'wizard.add-step')
  const redraftAction = wizard.actions.find(action => action.command === 'wizard.redraft')
  const confirmPublicAction = wizard.actions.find(action => action.command === 'wizard.confirm-public')
  const cardGroups = wizard.cards ?? []
  const safeGroupIndex = cardGroups.length ? Math.min(selectedGroupIndex, cardGroups.length - 1) : 0
  const activeCardGroup = cardGroups[safeGroupIndex]
  const activeSheets = activeCardGroup?.sheets ?? []
  const safeSheetIndex = activeSheets.length ? Math.min(selectedSheetIndex, activeSheets.length - 1) : 0
  const activeSheet = activeSheets[safeSheetIndex]
  const sceneNumber = wizard.step === 'Folder' ? 1 : wizard.step === 'Groups' ? 2 : wizard.step === 'Flow' ? 3 : donePane === 'assign' && activeSheet ? 5 : 4
  const railStep = wizard.step === 'Folder' ? 0 : wizard.step === 'Groups' ? 1 : wizard.step === 'Flow' ? 3 : 4
  const titleCounts = new Map<string, number>()
  const flowItems = wizard.flow.map((phase, index) => {
    const count = (titleCounts.get(phase.title) ?? 0) + 1
    titleCounts.set(phase.title, count)
    return { phase, index, key: `${index}-${count}` }
  })
  const rows = activeSheet?.rows ?? 2
  const columns = activeSheet?.columns ?? 2
  const totalCells = rows * columns
  const assignableCards: AssignableCell[] = cardGroups.flatMap((card, groupIndex) => card.sheets.flatMap((sheet, sheetIndex) => sheet.cells.map((cardCell, cellIndex) => ({
    key: `${groupIndex}-${sheetIndex}-${cellIndex}`,
    group: groupIndex,
    sheet: sheetIndex,
    cell: cellIndex,
    label: cardCell.label,
    recipient: isAssignedRecipient(cardCell.recipient) ? cardCell.recipient : '',
    roles: card.roles,
    present: cardCell.present,
  })).filter(cardCell => cardCell.present)))
  const remainingCount = assignableCards.filter(card => !card.recipient).length
  const roles = [...new Set(cardGroups.flatMap(card => card.roles))].filter(role => role !== UNASSIGNED_ROLE)
  const seatNames = roles.length ? roles : seatDefaults.slice(0, wizard.playerCount)
  const theme: Theme = state.setup.lightTheme ? 'light' : 'dark'
  const evidenceLabel = wizard.groups.find(group => group.kind === 'Handbook')?.name.replace(/\.pdf$/i, '') || '组织者手册'
  const statusText = wizard.status.trim()
  const readinessText = wizard.readiness.trim()
  const isNextBlocked = !wizard.busy && !nextAction?.enabled
  const groupsFallbackReason = unclassifiedCount > 0
    ? `还有 ${unclassifiedCount} 组材料未归类，请先选择分类。`
    : roleGroupCount > wizard.playerCount
      ? `角色本数量（${roleGroupCount}）超过当前人数（${wizard.playerCount}），请调整分组或返回修改人数。`
      : wizard.groups.length === 0
        ? '未识别到有效材料，请检查文件夹内容。'
        : ''
  const flowFallbackReason = wizard.hasBlankFiles && !wizard.blankFilesConfirmed
    ? '存在未识别出文字的文件，请勾选确认不入包后再继续。'
    : wizard.flow.some(phase => phase.conditionsRemoved)
      ? '部分环节条件已被移除，请复核并确认条件。'
      : wizard.flow.some(phase => !phase.title.trim())
        ? '请为所有流程环节填写标题。'
        : ''
  const activeFallbackReason = wizard.step === 'Groups' ? groupsFallbackReason : wizard.step === 'Flow' ? flowFallbackReason : ''
  const showBlockers = Boolean(statusText || readinessText || (isNextBlocked && activeFallbackReason))

  function chooseFolder() {
    if (folderAction?.enabled) void command('wizard.choose-folder')
  }

  function changePlayers(delta: number, button: 'minus' | 'plus') {
    const next = Math.max(4, Math.min(6, wizard.playerCount + delta))
    if (next === wizard.playerCount) return
    setPlayerPop(true)
    setPlayerButton(button)
    schedule(() => setPlayerPop(false), 280)
    schedule(() => setPlayerButton(null), 220)
    playUiSound('tap')
    void edit('players', String(next))
  }

  async function changeGroupKind(index: number, kind: string) {
    previousGroupPositions.current = new Map([...groupRefs.current].map(([row, element]) => [row, element.getBoundingClientRect().top]))
    groupMovedSeq.current.set(index, ++groupSeqCounter.current)
    pendingBumpKind.current = kind
    setOpenGroup(null)
    playUiSound('land')
    await edit('group-kind', kind, index)
  }

  async function moveFlow(sourceIndex: number, targetIndex: number) {
    if (sourceIndex === targetIndex || !flowItems[sourceIndex]) return
    const movedKey = flowItems[sourceIndex].key
    const token = ++pickedToken.current
    previousPhasePositions.current = new Map([...phaseRefs.current].map(([key, element]) => [key, element.getBoundingClientRect().top]))
    movedPhaseKey.current = movedKey
    setOpenFlowKind(null)
    setActivePhaseKey(movedKey)
    setTlGeneration(generation => generation + 1)
    setPickedPhaseKey(movedKey)
    schedule(() => { if (pickedToken.current === token) setPickedPhaseKey(null) }, 700)
    playUiSound('land')
    const direction = sourceIndex > targetIndex ? 'up' : 'down'
    const steps = Math.abs(sourceIndex - targetIndex)
    for (let step = 0; step < steps; step += 1) {
      const row = sourceIndex > targetIndex ? sourceIndex - step : sourceIndex + step
      await edit('flow-move', direction, row)
    }
  }

  function changeDimension(dimension: 'rows' | 'columns', delta: number, control: string) {
    const current = dimension === 'rows' ? rows : columns
    const next = Math.max(1, Math.min(4, current + delta))
    if (next === current) return
    if (dimension === 'rows') {
      setGrowingHorizontal(delta > 0 ? next - 2 : null)
      setGrowingVertical(null)
    } else {
      setGrowingVertical(delta > 0 ? next - 2 : null)
      setGrowingHorizontal(null)
    }
    setPoppedDimension(dimension)
    setHitDimension(control)
    schedule(() => setPoppedDimension(null), 280)
    schedule(() => setHitDimension(null), 220)
    schedule(() => { setGrowingHorizontal(null); setGrowingVertical(null) }, 560)
    playUiSound('tap')
    void edit(dimension === 'rows' ? 'card-rows' : 'card-columns', String(next), safeGroupIndex, safeSheetIndex)
  }

  function toggleMirror() {
    if (!activeSheet) return
    playUiSound('land')
    void edit('card-mirror', String(!activeSheet.mirrored), safeGroupIndex, safeSheetIndex)
  }

  function assignCard(card: AssignableCell, role: string) {
    const stage = stageRef.current
    const source = cardRefs.current.get(card.key)
    const target = slotRefs.current.get(role)
    const assign = async () => {
      setSelectedCard(null)
      const accepted = await edit('card-recipient', role, card.group, card.sheet, card.cell)
      if (!accepted) setSelectedCard(card.key)
      else {
        setPulsingSeat(role)
        schedule(() => setPulsingSeat(null), 320)
        playUiSound('land')
      }
    }
    if (reduceMotion() || !stage || !source || !target || typeof Element.prototype.animate !== 'function') { void assign(); return }
    const stageRect = stage.getBoundingClientRect()
    const scale = stageRect.width / stage.offsetWidth || 1
    const sourceRect = source.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const x0 = (sourceRect.left - stageRect.left) / scale
    const y0 = (sourceRect.top - stageRect.top) / scale
    const x1 = (targetRect.left - stageRect.left + (targetRect.width - sourceRect.width) / 2) / scale
    const y1 = (targetRect.top - stageRect.top + (targetRect.height - sourceRect.height) / 2) / scale
    const cx = (x0 + x1) / 2
    const cy = Math.min(y0, y1) - 108
    const flyer = document.createElement('div')
    flyer.className = 'fly-card'
    const page = document.createElement('div')
    page.className = 'mini-p'
    for (let index = 0; index < 3; index += 1) page.appendChild(document.createElement('i'))
    const label = document.createElement('div')
    label.className = 'cname'
    label.textContent = card.label
    flyer.append(page, label)
    stage.appendChild(flyer)
    const frames = Array.from({ length: 9 }, (_, index) => {
      const t = index / 8, u = 1 - t
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1
      const y = u * u * y0 + 2 * u * t * cy + t * t * y1
      const size = 1 + Math.sin(t * Math.PI) * .14 - t * .16
      const rotation = Math.sin(t * Math.PI) * -6
      return { transform: `translate(${x}px,${y}px) scale(${size}) rotate(${rotation}deg)`, opacity: index === 8 ? .35 : 1 }
    })
    const animation = flyer.animate(frames, { duration: durationMs('--dur-600'), easing: designEase('--ease-0d25-0d8-0d3-1'), fill: 'forwards' })
    animation.onfinish = () => { flyer.remove(); void assign() }
  }

  function finishImport() {
    if (!finishAction?.enabled) return
    setFinished(true)
    playUiSound('done')
    const complete = async () => {
      if (saveCardsAction?.enabled) {
        const saved = await command('wizard.save-cards')
        if (!saved) {
          setFinished(false)
          return
        }
      }
      const accepted = await command('wizard.finish')
      if (!accepted) setFinished(false)
    }
    if (reduceMotion()) {
      void complete()
    } else {
      schedule(() => { void complete() }, 900)
    }
  }

  return <div className="p2-wizard">
    <div ref={stageRef} id={`p2s${sceneNumber}`} className={`stage p2-stage${wizard.step === 'Folder' && folderPhase !== 'idle' ? ` ${folderPhase}` : ''}${finished ? ' done' : ''}`} data-testid="p2-stage">
      <div className="bgx" />
      <WizardTopbar
        theme={theme}
        busy={wizard.busy}
        cancelEnabled={Boolean(cancelAction?.enabled)}
        showQr={Boolean(state.tablet?.running && state.tablet.qrCodeDataUrl)}
        onNavigate={page => { void run({ command: `nav.${page}`, payload: {} }) }}
        onCancel={() => { if (cancelAction?.enabled) void command('wizard.cancel') }}
        onOpenQr={onOpenQr}
        onToggleTheme={() => { void run({ command: 'settings.theme', payload: { lightTheme: theme !== 'light' } }) }}
        onWindowCommand={cmd => { void run({ command: cmd, payload: {} }) }}
      />
      <StageRail active={railStep} />

      {wizard.step === 'Folder' && <>
        <div className="work glass">
          <h3 className="disp" data-testid="wizard-title">选文件夹 <small>{wizard.folderSelected ? `已扫描 ${wizard.groups.length} 组材料` : '等待选入材料'}</small></h3>
          <div className="drop" role="button" tabIndex={0} aria-label="选择示例文件夹" onClick={chooseFolder} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseFolder() } }}>
            <div className="drop-head"><div className="fslot"><FolderOpen className="ghost-ic" size={28} strokeWidth={1.6} /><div className="fly-folder"><FolderOpen size={30} strokeWidth={1.6} /></div></div><div className="fmeta"><b>{wizard.folderSelected ? wizard.title : '拖入剧本文件夹'}</b><span data-testid="import-files-summary">{wizard.folderSelected ? `${wizard.groups.length} 份文件 · 共 ${wizard.groups.reduce((sum, group) => sum + group.pageCount, 0)} 页` : '自动扫描角色本、线索与手册'}</span></div></div>
            <div className="files">{wizard.groups.map((group, index) => <div key={`${group.name}-${index}`} className={`frow${index < visibleFileCount ? ' in' : ''}`}><i /><span className="fn" data-testid={index < 4 ? `import-file-name-${index + 1}` : undefined}>{group.name}</span><span className="fp">{group.pageCount} 页</span></div>)}</div>
          </div>
        </div>
        <aside className="side glass"><div className="slab"><span>人数设定</span><span>{wizard.playerCount} 人局</span></div><div className="stepper">
          <button type="button" className={`cbtn press${playerButton === 'minus' ? ' hit' : ''}`} aria-label="减少人数" disabled={wizard.busy || wizard.playerCount <= 4} onClick={() => changePlayers(-1, 'minus')}><Minus size={18} strokeWidth={1.6} /></button>
          <div className={`pnum${playerPop ? ' pop' : ''}`}>{wizard.playerCount}</div>
          <button type="button" className={`cbtn press${playerButton === 'plus' ? ' hit' : ''}`} aria-label="增加人数" disabled={wizard.busy || wizard.playerCount >= 6} onClick={() => changePlayers(1, 'plus')}><Plus size={18} strokeWidth={1.6} /></button>
        </div><div className="punit">位玩家</div><div className="pdots">{Array.from({ length: wizard.playerCount }, (_, index) => <i key={`${wizard.playerCount}-${index}`} />)}</div><div className="foot"><span>已识别</span><span>{wizard.folderSelected ? `${wizard.groups.length} 组 · ${wizard.groups.reduce((sum, group) => sum + group.pageCount, 0)} 页` : '0 组 · 0 页'}</span></div></aside>
      </>}

      {wizard.step === 'Groups' && <>
        <div className="work glass" onClick={event => { if (!(event.target as HTMLElement).closest('.cpill,.dd')) setOpenGroup(null) }}>
          <div className="whead"><h3 className="disp" data-testid="wizard-title">分清材料</h3><div className={`stat${unclassifiedCount ? ' warn' : ''}`}><i /><span>{unclassifiedCount ? `还有 ${unclassifiedCount} 组没归类` : '都归好类了'}</span></div></div>
          {showBlockers && (
            <div className={`p2-blockers${isNextBlocked ? ' warn' : ''}`} role="status" data-testid="wizard-blockers">
              {statusText && <span data-testid="wizard-status">{statusText}</span>}
              {readinessText && <span data-testid="wizard-readiness">{readinessText}</span>}
              {!statusText && !readinessText && activeFallbackReason && <span data-testid="wizard-fallback-reason">{activeFallbackReason}</span>}
            </div>
          )}
          <div className="groups">{categorySet.map(category => {
            const rows = wizard.groups
              .map((group, index) => ({ group, index }))
              .filter(item => item.group.kind === category.kind)
              .sort((a, b) => (groupMovedSeq.current.get(a.index) ?? 0) - (groupMovedSeq.current.get(b.index) ?? 0))
            return <div key={category.kind} className={`mgrp${rows.length ? '' : ' empty'}`} data-grp={categoryId(category.kind)}>
              <div className="mgrp-h" data-testid={`material-group-${({role:'roles',clue:'clues',handbook:'flow',truth:'truth'} as Record<string,string>)[categoryId(category.kind)] ?? 'flow'}`}>{category.label} <em>{rows.length}</em></div><div className="mgrp-list">{rows.map(({ group, index }) => <div key={index} ref={element => { if (element) groupRefs.current.set(index, element); else groupRefs.current.delete(index) }} className={`mrow${openGroup === index ? ' open' : ''}`} data-cat={categoryId(group.kind)} data-pages={group.pageCount}>
                <span className="mn" data-testid={rows.findIndex(item => item.group === group) < 2 ? `material-row-${rows.findIndex(item => item.group === group) + 1}` : undefined}>{group.name}</span><span className="mp">{group.pageCount} 页</span><div className="cat-wrap"><button ref={element => { if (element) groupTriggerRefs.current.set(index, element); else groupTriggerRefs.current.delete(index) }} className="cpill press" type="button" data-cat={categoryId(group.kind)} aria-label={`${group.name} 分类`} aria-expanded={openGroup === index} disabled={wizard.busy} onClick={event => { event.stopPropagation(); setOpenGroup(current => current === index ? null : index); playUiSound('tap') }}><i /><span>{categoryLabel(group.kind, categorySet)}</span><ChevronDown size={12} strokeWidth={1.6} /></button>
                  <div className="dd glass" role="menu" aria-hidden={openGroup !== index} inert={openGroup !== index} aria-label={`${group.name} 分类选项`}>{(group.options ?? categorySet.map(option => ({ value: option.kind, label: option.label }))).map(option => <button key={option.value} className={`dd-item${group.kind === option.value ? ' cur' : ''}`} type="button" role="menuitem" tabIndex={openGroup === index ? 0 : -1} aria-label={`归类为${categoryLabel(option.value, categorySet)}`} onClick={event => { event.stopPropagation(); void changeGroupKind(index, option.value) }}><span>{categoryLabel(option.value, categorySet)}</span><i className="cur-dot" /></button>)}</div>
                </div></div>)}</div>
            </div>
          })}</div>
        </div>
        <aside className="side glass"><div className="nm"><span>{wizard.title || '新剧本'}</span><span>{wizard.playerCount} 人</span></div><div className="sum-list">{categoriesForSummary.map(category => {
          const rows = wizard.groups.filter(group => group.kind === category.kind)
          const pages = rows.reduce((sum, group) => sum + group.pageCount, 0)
          const color = category.kind === 'Unknown' ? 'var(--warn)' : category.kind === 'Role' ? 'color-mix(in srgb,var(--brass) 58%,var(--ink))' : category.kind === 'Clue' ? 'var(--brass)' : 'var(--ink2)'
          return <div key={category.kind} className={`sum-row${bumpKind === category.kind ? ' bump' : ''}`} data-sum={categoryId(category.kind)}><span className="sl"><i style={{ background: color }} />{category.label}</span><span className="sr"><b>{rows.length}</b>组 · {pages} 页</span></div>
        })}</div><div className="tip" data-testid="wizard-side-tip">每组材料归入对应分类，提取文本后将按类别分发给主持人与玩家平板。</div></aside>
      </>}

      {wizard.step === 'Flow' && <>
        <div className="work glass" onClick={event => { if (!(event.target as HTMLElement).closest('.kind-wrap')) setOpenFlowKind(null) }}><div className="whead"><h3 className="disp" data-testid="wizard-title">核对流程</h3><span>共 {wizard.flow.length} 环</span></div>
          {showBlockers && (
            <div className={`p2-blockers${isNextBlocked ? ' warn' : ''}`} role="status" data-testid="wizard-blockers">
              {statusText && <span data-testid="wizard-status">{statusText}</span>}
              {readinessText && <span data-testid="wizard-readiness">{readinessText}</span>}
              {!statusText && !readinessText && activeFallbackReason && <span data-testid="wizard-fallback-reason">{activeFallbackReason}</span>}
            </div>
          )}
          {(wizard.hasBlankFiles || addStepAction || confirmPublicAction || (redraftAction && (wizard.draftPages?.length ?? 0) > 0)) && (
            <div className="p2-flow-bar">
              {wizard.hasBlankFiles && (
                <label className={`p2-blank-confirm${wizard.blankFilesConfirmed ? ' ok' : ''}`} data-testid="wizard-blank-confirm">
                  <input
                    type="checkbox"
                    checked={Boolean(wizard.blankFilesConfirmed)}
                    disabled={wizard.busy}
                    onChange={event => { void edit('blank-confirm', String(event.currentTarget.checked)) }}
                  />
                  <span>{wizard.blankFilesConfirmed ? '已确认空白/纯插图文件不入包' : '确认空白/纯插图文件不入包'}</span>
                </label>
              )}
              {addStepAction && (
                <button type="button" className="p2-tool-btn press" disabled={wizard.busy || !addStepAction.enabled} onClick={() => void command('wizard.add-step')}>
                  <Plus size={13} strokeWidth={1.6} />{addStepAction.label}
                </button>
              )}
              {confirmPublicAction && (
                <button
                  type="button"
                  className="p2-tool-btn press"
                  disabled={wizard.busy || !confirmPublicAction.enabled || Boolean(wizard.publicLayerReviewConfirmed)}
                  onClick={() => void command('wizard.confirm-public')}
                >
                  {wizard.publicLayerReviewConfirmed ? '已确认公共层审核' : confirmPublicAction.label}
                </button>
              )}
              {redraftAction && (wizard.draftPages?.length ?? 0) > 0 && (
                <button type="button" className="p2-tool-btn press" disabled={wizard.busy || !redraftAction.enabled} onClick={() => void command('wizard.redraft')}>
                  {redraftAction.label}
                </button>
              )}
            </div>
          )}
          {redraftAction && (wizard.draftPages?.length ?? 0) > 0 && (
            <div className="p2-draft-pages" aria-label="起草引用页">
              <span>起草页：</span>
              {(wizard.draftPages ?? []).map((page, pageIndex) => (
                <button
                  key={`${page.label}-${pageIndex}`}
                  type="button"
                  aria-pressed={page.checked}
                  className={`p2-draft-chip${page.checked ? ' on' : ''}`}
                  disabled={wizard.busy}
                  onClick={() => void edit('draft-page', String(!page.checked), pageIndex)}
                >
                  {page.label}
                </button>
              ))}
            </div>
          )}
          <div className="plist">{flowItems.map(({ phase, index, key }) => <div key={key} ref={element => { if (element) phaseRefs.current.set(key, element); else phaseRefs.current.delete(key) }} className={`pcard${pickedPhaseKey === key ? ' picked' : ''}${evidenceFor === index ? ' ev-open' : ''}${openFlowKind === index ? ' kind-open' : ''}`} data-pid={index} draggable={!wizard.busy && editingFlowIndex !== index} onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); pickedToken.current += 1; setPickedPhaseKey(key); playUiSound('tap') }} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move' }} onDrop={event => { event.preventDefault(); const source = Number(event.dataTransfer.getData('text/plain')); if (Number.isInteger(source)) void moveFlow(source, index) }} onDragEnd={() => { const token = pickedToken.current; schedule(() => { if (pickedToken.current === token) setPickedPhaseKey(null) }, 700) }}>
          <div className="prow"><button className="grip" type="button" aria-label={`将${phase.title}上移`} disabled={wizard.busy || index === 0} onPointerDown={() => { pickedToken.current += 1; setPickedPhaseKey(key) }} onPointerUp={() => { const token = pickedToken.current; schedule(() => { if (pickedToken.current === token) setPickedPhaseKey(null) }, 120) }} onClick={() => void moveFlow(index, index - 1)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M5 7h14M5 12h14M5 17h14" /></svg></button><span className="pidx">{String(index + 1).padStart(2, '0')}</span><div className="pinfo"><FlowTitleInput title={phase.title} index={index} disabled={wizard.busy || !phase.editable} onFocusChange={focused => setEditingFlowIndex(focused ? index : current => (current === index ? null : current))} onCommit={nextTitle => void edit('flow-title', nextTitle, index)} /><div className="kind-wrap"><button ref={element => { if (element) flowKindTriggerRefs.current.set(index, element); else flowKindTriggerRefs.current.delete(index) }} className="ptag p2-flow-kind" type="button" aria-label={`环节${index + 1}类别`} aria-haspopup="menu" aria-expanded={openFlowKind === index} disabled={wizard.busy || !phase.editable} onClick={event => { event.stopPropagation(); setOpenFlowKind(current => current === index ? null : index); playUiSound('tap') }}>{phase.kind}</button><div className="dd glass kind-dd" role="menu" aria-hidden={openFlowKind !== index} inert={openFlowKind !== index} aria-label={`环节${index + 1}类别选项`}>{(phase.options ?? [{ value: phase.kind, label: phase.kind }]).map(option => <button key={option.value} className={`dd-item${phase.kind === option.label || phase.kind === option.value ? ' cur' : ''}`} type="button" role="menuitem" tabIndex={openFlowKind === index ? 0 : -1} onClick={event => { event.stopPropagation(); setOpenFlowKind(null); playUiSound('land'); void edit('flow-kind', option.value, index) }}><span>{option.label}</span><i className="cur-dot" /></button>)}</div></div></div><span className="pdur">{durationByTitle[phase.title] ?? '待定'}</span><div className="p2-phase-actions"><button className="press ev-btn" data-testid={`phase-card-evidence-button-${index + 1}`} type="button" aria-label={`查看${phase.title}依据`} aria-expanded={evidenceFor === index} onClick={() => { setEvidenceFor(current => current === index ? null : index); setActivePhaseKey(key); playUiSound('tap') }}>依据</button>{phase.canDelete && <button className="p2-phase-del press" type="button" aria-label={`删除${phase.title || `环节${index + 1}`}`} disabled={wizard.busy} onClick={() => void edit('flow-delete', '', index)}><Trash2 size={14} strokeWidth={1.6} /></button>}</div></div>
          {(phase.conditionsRemoved || (phase.conditions && phase.conditions.trim())) && (
            <div className={`p2-cond-row${phase.conditionsRemoved ? ' warn' : ''}`}>
              <span>{phase.conditionsRemoved ? '条件已移除，请复核：' : '条件：'}</span>
              <input
                className="p2-cond-input"
                aria-label={`环节${index + 1}条件`}
                defaultValue={phase.conditions ?? ''}
                disabled={wizard.busy || !phase.editable}
                onBlur={event => {
                  if (phase.editable && (event.currentTarget.value !== (phase.conditions ?? '') || phase.conditionsRemoved)) {
                    void edit('flow-conditions', event.currentTarget.value, index)
                  }
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                    event.currentTarget.blur()
                  }
                }}
              />
              {phase.conditionsRemoved && (
                <button type="button" className="p2-tool-btn press" disabled={wizard.busy} onClick={() => void edit('flow-conditions', phase.conditions ?? '', index)}>
                  确认条件
                </button>
              )}
            </div>
          )}
          <div className="ev-wrap"><div className="ev-inner"><div className="ev-strip"><span className="ev-label">{evidenceLabel}</span>{(phase.materials?.length ? phase.materials : wizard.draftPages ?? []).map((page, pageIndex) => <PageThumb key={page.label} page={Number(page.label.match(/\d+/)?.[0] ?? pageIndex + 1)} cited={page.checked} />)}</div></div></div>
        </div>)}</div></div>
        <aside className="side glass"><div className="nm"><span>{wizard.title || '新剧本'}</span><span>{wizard.playerCount} 人</span></div><div className="mini-tl">{flowItems.map(({ phase, index, key }) => <div key={`${tlGeneration}-${key}`} className={`tl-item${(activePhaseKey === null ? index === 2 : activePhaseKey === key) ? ' hl' : ''}`}><span>{phase.title}</span><small>{durationByTitle[phase.title] ?? '待定'}</small></div>)}</div><div className="ev-note" data-testid="wizard-side-note">拖动左侧三条细线可调整环节顺序；点「依据」可在原位核对起草所引用的原稿页码。</div></aside>
      </>}

      {wizard.step === 'Done' && donePane === 'layout' && activeSheet && <>
        <div className="cfg glass"><h3 className="disp" data-testid="sheet-config-title">成包与卡版</h3><div className="sub" data-testid="sheet-config-sub">{activeCardGroup?.name ?? '线索卡'} · {activeSheet.name}</div>
          {(cardGroups.length > 1 || activeSheets.length > 1) && (
            <div className="p2-sheet-tabs" role="tablist" aria-label="切换卡组与卡版">
              {cardGroups.flatMap((group, gIdx) => group.sheets.map((sheet, sIdx) => {
                const active = gIdx === safeGroupIndex && sIdx === safeSheetIndex
                return (
                  <button
                    key={`${group.name}-${sheet.name}-${gIdx}-${sIdx}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`p2-sheet-tab${active ? ' on' : ''}`}
                    onClick={() => { setSelectedGroupIndex(gIdx); setSelectedSheetIndex(sIdx); playUiSound('tap') }}
                  >
                    {cardGroups.length > 1 ? `${group.name} · ${sheet.name}` : sheet.name}
                  </button>
                )
              }))}
            </div>
          )}
          <div className="opt-row"><div className="lb" data-testid="sheet-config-rows">行数<small>纵向等分裁切</small></div><div className="step"><button className={`sbtn press${hitDimension === 'rows-minus' ? ' hit' : ''}`} type="button" aria-label="减少行数" disabled={wizard.busy || rows <= 1} onClick={() => changeDimension('rows', -1, 'rows-minus')}><Minus size={16} strokeWidth={1.6} /></button><span className={`sval${poppedDimension === 'rows' ? ' pop' : ''}`} data-testid="row-count">{rows}</span><button className={`sbtn press${hitDimension === 'rows-plus' ? ' hit' : ''}`} type="button" aria-label="增加行数" disabled={wizard.busy || rows >= 4} onClick={() => changeDimension('rows', 1, 'rows-plus')}><Plus size={16} strokeWidth={1.6} /></button></div></div>
          <div className="opt-row"><div className="lb" data-testid="sheet-config-columns">列数<small>横向等分裁切</small></div><div className="step"><button className={`sbtn press${hitDimension === 'columns-minus' ? ' hit' : ''}`} type="button" aria-label="减少列数" disabled={wizard.busy || columns <= 1} onClick={() => changeDimension('columns', -1, 'columns-minus')}><Minus size={16} strokeWidth={1.6} /></button><span className={`sval${poppedDimension === 'columns' ? ' pop' : ''}`} data-testid="column-count">{columns}</span><button className={`sbtn press${hitDimension === 'columns-plus' ? ' hit' : ''}`} type="button" aria-label="增加列数" disabled={wizard.busy || columns >= 4} onClick={() => changeDimension('columns', 1, 'columns-plus')}><Plus size={16} strokeWidth={1.6} /></button></div></div>
          <div className="opt-row"><div className="lb" data-testid="sheet-config-mirror">左右镜像<small>双面卡版背面水平翻转</small></div><button className="sw press" type="button" aria-label="左右镜像" aria-pressed={activeSheet.mirrored} disabled={wizard.busy || !activeSheet.hasFace} onClick={toggleMirror}><i /></button></div><div className="cfg-stat"><span>单页切出</span><span><b data-testid="card-total">{totalCells}</b> 张卡片</span></div>
        </div>
        <div className="preview glass"><div className="pbadge"><i /><span data-testid="card-side" data-sheet-side={activeSheet.mirrored ? 'back' : 'front'}>{activeSheet.mirrored ? '背面卡背 · 左右镜像网格' : '正面卡面 · 裁切网格'}</span></div><div className={`sheet${activeSheet.mirrored ? ' flipped' : ''}`}>
          <div className="sface front"><div className="cells" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>{Array.from({ length: totalCells }, (_, index) => <div key={index} className="cell"><span className="cid">{String(index + 1).padStart(2, '0')}</span><div className="cln"><i /><i /><i /></div></div>)}</div><div className="cuts">{Array.from({ length: rows - 1 }, (_, index) => <i key={`h${index}`} className={`cut-h${growingHorizontal === index ? ' grow' : ''}`} style={{ top: `${(index + 1) / rows * 100}%` }} />)}{Array.from({ length: columns - 1 }, (_, index) => <i key={`v${index}`} className={`cut-v${growingVertical === index ? ' grow' : ''}`} style={{ left: `${(index + 1) / columns * 100}%` }} />)}</div></div>
          <div className="sface back"><div className="cells" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>{Array.from({ length: totalCells }, (_, index) => { const row = Math.floor(index / columns), column = index % columns, mirrored = row * columns + (columns - column); return <div key={index} className="cell"><span className="cid">{String(mirrored).padStart(2, '0')}</span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 20 12 12 21 4 12z" /><circle cx="12" cy="12" r="2.5" /></svg></div> })}</div><div className="cuts">{Array.from({ length: rows - 1 }, (_, index) => <i key={`h${index}`} className={`cut-h${growingHorizontal === index ? ' grow' : ''}`} style={{ top: `${(index + 1) / rows * 100}%` }} />)}{Array.from({ length: columns - 1 }, (_, index) => <i key={`v${index}`} className={`cut-v${growingVertical === index ? ' grow' : ''}`} style={{ left: `${(index + 1) / columns * 100}%` }} />)}</div></div>
        </div></div>
      </>}

      {wizard.step === 'Done' && !activeSheet && <>
        <div className="cfg glass"><h3 className="disp" data-testid="sheet-config-title">成包就绪</h3><div className="sub" data-testid="sheet-config-sub">{wizard.title || '新剧本'} · {wizard.playerCount} 人局</div>
          <p className="p2-blockers" role="status">{wizard.readiness || wizard.status || '已完成材料整理与流程核对，可直接完成导入并进入剧本库。'}</p>
        </div>
        <div className="preview glass"><div className="pbadge"><i /><span>剧本包已生成</span></div></div>
      </>}

      {wizard.step === 'Done' && donePane === 'assign' && activeSheet && <>
        <div className="cards-pane glass"><div className="pane-h"><h3 className="disp" data-testid="cards-pane-title">{activeCardGroup?.name ?? '卡片分配'}</h3><small data-testid="remaining-cards">{remainingCount ? `待分配 ${remainingCount} 张` : '已全部分配'}</small></div><div className="cgrid">{assignableCards.map(card => <button key={card.key} ref={element => { if (element) cardRefs.current.set(card.key, element); else cardRefs.current.delete(card.key) }} className={`ccard press${card.recipient ? ' sent' : ''}${selectedCard === card.key ? ' lift' : ''}`} type="button" aria-label={card.recipient ? `${card.label}，已分配给${card.recipient}` : `选择${card.label}`} disabled={wizard.busy} onClick={() => { setSelectedCard(current => current === card.key ? null : card.key); playUiSound('tap') }}><div className="ctop"><div className="mini-p"><i /><i /><i /></div><span className="stag">{card.recipient || '待分配'}</span></div><div className="cname" data-testid={`card-${assignableCards.indexOf(card) + 1}`}>{card.label}</div></button>)}</div></div>
        <div className="slots-pane glass"><div className="pane-h"><h3 className="disp" data-testid="slots-pane-title">座位槽</h3><small>{wizard.playerCount} 人局 · 按角色领取</small></div><div className="sgrid">{seatNames.map((role, seatIndex) => { const owned = assignableCards.filter(card => card.recipient === role); return <button key={role} ref={element => { if (element) slotRefs.current.set(role, element); else slotRefs.current.delete(role) }} className={`sslot${owned.length ? ' lit' : ''}${pulsingSeat === role ? ' pulse' : ''}`} type="button" aria-label={`分配到${role}`} disabled={wizard.busy || !selectedCard} onClick={() => { const card = assignableCards.find(item => item.key === selectedCard); if (card) assignCard(card, role) }}><div className="sh"><span>{role}</span><span className="scnt" data-testid={`seat-count-${seatIndex}`}>{owned.length}</span></div><div className="schips">{owned.map(card => <span key={card.key} className="chip">{card.label}</span>)}</div></button> })}</div></div>
        <div className="shelf-dock glass" data-testid="shelf-dock"><span className="shelf-cap">{finished ? '已收入剧本架' : '即将收入剧本架'}</span><div className="mbooks"><div className="mbook dim" style={{ '--c1': 'var(--book-tone-1-hi)', '--c2': 'var(--book-tone-1-lo)' } as CSSProperties}><span>示例剧目二</span></div><div className="mbook dim" style={{ '--c1': 'var(--book-tone-3-hi)', '--c2': 'var(--book-tone-3-lo)' } as CSSProperties}><span>示例剧目四</span></div><div className="mbook new" style={{ '--c1': 'var(--book-tone-0-hi)', '--c2': 'var(--book-tone-0-lo)' } as CSSProperties}><span>{wizard.title}</span></div></div><div className="mplank" /></div>
      </>}

      <button className="ghost press prev" data-testid="wizard-prev" type="button" disabled={wizard.busy || (wizard.step === 'Done' && donePane === 'assign' && activeSheet ? false : !backAction?.enabled)} onClick={() => { if (wizard.step === 'Done' && donePane === 'assign' && activeSheet) { setDonePane('layout'); playUiSound('tap') } else if (backAction?.enabled) void command('wizard.back') }}>上一步</button>
      {wizard.step === 'Done' && donePane === 'layout' && activeSheet ? <button className="cta press next" data-testid="wizard-next" type="button" disabled={wizard.busy} onClick={() => { setDonePane('assign'); playUiSound('tap') }}>下一步 · 分配领取者</button> : wizard.step === 'Done' ? <button className={`cta press next${remainingCount ? ' off' : ''}`} type="button" disabled={wizard.busy || !finishAction?.enabled || remainingCount > 0 || finished} onClick={() => void finishImport()}>{finished ? '已收入剧本架' : '完成导入'}</button> : <button className={`cta press next${!(Boolean(nextAction?.enabled) && (wizard.step !== 'Folder' || folderReady)) ? ' off' : ''}`} type="button" disabled={wizard.busy || !nextAction?.enabled} onClick={() => void command('wizard.next')}>{wizard.step === 'Folder' ? '下一步 · 分清材料' : wizard.step === 'Groups' ? '下一步 · 提取文本' : '下一步 · 完成导入'}</button>}
    </div>
  </div>
}
