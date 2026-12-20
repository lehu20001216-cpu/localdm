import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import { Minus, Moon, Square, Sun, X } from 'lucide-react'
import { V2Icon, toV2CnNum } from './components/V2Icon'
import { HoldButton } from './components/ui'
import { Dialog, DialogContent, DialogTitle } from './components/primitives/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './components/primitives/dropdown-menu'
type Theme = 'dark' | 'light'
import { playUiSound } from './ui-sound'
import type { PcActionRequest, PcShellSnapshot, PcWizardEdit, PcWizardState } from './pc-shell-contract'
import { usePendingActions } from './usePendingActions'
import './styles/v2-import.css'

type Run = (request: PcActionRequest) => Promise<boolean>
const UNASSIGNED_ROLE = '（开局时选）'
const WIZARD_STEPS = ['选文件夹', '分清材料', '提取文本', '核对流程', '完成导入']
const categoryLabels = {
  Role: '角色本', Material: '线索卡', Organizer: '流程手册', Truth: '真相', OpeningMaterial: '开本资料', Unconfirmed: '未归类', Ignore: '不进包',
}
type Kind = keyof typeof categoryLabels

// Legacy labels and current host enum values use separate names for the same columns.
function materialKind(kind: string): Kind {
  switch (kind) {
    case 'Role': case 'Truth': case 'OpeningMaterial': case 'Ignore': return kind
    case 'Material': case 'Clue': return 'Material'
    case 'Organizer': case 'Handbook': return 'Organizer'
    default: return 'Unconfirmed'
  }
}

function extractionProgress(wizard: PcWizardState) {
  const match = /(\d+)\s*\/\s*(?:共\s*)?(\d+)/.exec(wizard.progress)
  const total = match ? Number(match[2]) : wizard.groups.reduce((n, group) => n + (group.kind === 'Ignore' || group.kind === 'OpeningMaterial' ? 0 : group.pageCount), 0)
  const progress = match && total > 0 ? 100 * Number(match[1]) / total : Number(wizard.progress.match(/(\d+(?:\.\d+)?)\s*%/)?.[1] ?? 0)
  const percent = Math.max(0, Math.min(100, Math.round(progress)))
  return { percent, total, completed: match ? Math.min(Number(match[1]), total) : Math.round(total * percent / 100) }
}

function FlowTitleInput({
  title,
  index,
  disabled,
  onCommit,
}: {
  title: string
  index: number
  disabled: boolean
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
      className="t0"
      aria-label={`环节${index + 1}标题`}
      defaultValue={title}
      disabled={disabled}
      maxLength={256}
      onFocus={() => {
        focusedRef.current = true
      }}
      onBlur={event => {
        focusedRef.current = false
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
  isPending,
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
  isPending: (key: string) => boolean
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
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Desktop window drag titlebar region
    <header className="topbar" aria-label="应用工具栏" data-testid="wizard-topbar" onMouseDown={handleMouseDown} onDoubleClick={handleDoubleClick}>
      <i className="logo" aria-hidden="true" />
      <nav aria-label="主导航">
        <button type="button" className="on" aria-current="page" disabled={busy || isPending('nav.library')} aria-busy={isPending('nav.library') || undefined} onClick={() => onNavigate('library')}>剧本库</button>
        <button type="button" disabled={busy || isPending('nav.host')} aria-busy={isPending('nav.host') || undefined} onClick={() => onNavigate('host')}>主持</button>
        <button type="button" disabled={busy || isPending('nav.settings')} aria-busy={isPending('nav.settings') || undefined} onClick={() => onNavigate('settings')}>设置</button>
      </nav>
      <span className="ctr" />
      <button className="pill p2-top-action" type="button" disabled={!cancelEnabled || isPending('wizard.cancel')} aria-busy={isPending('wizard.cancel') || undefined} onClick={onCancel}>取消导入</button>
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

type WizardProps = {
  state: PcShellSnapshot
  run: Run
  onOpenQr?: () => void
  initialDonePane?: 'layout' | 'assign'
  sharedHeader?: boolean
}

export function ProductionWizardP2(props: WizardProps) {
  const wizard = props.state.wizard
  if (!wizard) return <p role="alert" className="production-error">导入服务未连接。</p>
  return <WizardBody {...props} wizard={wizard} />
}

// Original final PC design: wizard(), markup of the five steps, actions supplied by the production bridge.
function WizardBody({ state, wizard, run, onOpenQr, initialDonePane = 'layout', sharedHeader = false }: WizardProps & { wizard: PcWizardState }) {
  const [openGroup, setOpenGroup] = useState<number | null>(null)
  const [flowIndex, setFlowIndex] = useState(0)
  const [evidenceExpanded, setEvidenceExpanded] = useState(false)
  const [donePane, setDonePane] = useState(initialDonePane)
  const [groupIndex, setGroupIndex] = useState(0)
  const [sheetIndex, setSheetIndex] = useState(0)
  const [selectedCard, setSelectedCard] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [copiedPreflight, setCopiedPreflight] = useState(false)
  const [assignmentTarget, setAssignmentTarget] = useState<string | null>(null)
  const { isPending, runLocked, fireLocked } = usePendingActions()
  const groupButtons = useRef(new Map<number, HTMLButtonElement>())
  const pendingFocusGroup = useRef<number | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const evidenceButton = useRef<HTMLButtonElement>(null)
  const assignmentButton = useRef<HTMLButtonElement | null>(null)
  const edit = (operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) =>
    runLocked(`wizard.edit:${operation}`, () => run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } }))
      .then(ok => Boolean(ok), () => false)
  const command = (name: 'wizard.cancel' | 'wizard.next' | 'wizard.back' | 'wizard.finish' | 'wizard.save-cards' | 'wizard.choose-folder' | 'wizard.add-step' | 'wizard.redraft' | 'wizard.confirm-public' | 'wizard.build') =>
    runLocked(name, () => run({ command: name, payload: {} }))
      .then(ok => Boolean(ok), () => false)
  const action = (name: string) => wizard.actions.find(item => item.command === name)
  const nextAction = action('wizard.next')
  const backAction = action('wizard.back')
  const finishAction = action('wizard.finish')
  const saveAction = action('wizard.save-cards')
  const confirmAction = action('wizard.confirm-public')
  const addAction = action('wizard.add-step')
  const redraftAction = action('wizard.redraft')
  const busy = wizard.busy || finishing
  const theme: Theme = state.setup.lightTheme ? 'light' : 'dark'

  useEffect(() => {
    setOpenGroup(null)
    setFlowIndex(0)
    setEvidenceExpanded(false)
    setDonePane(initialDonePane)
    setGroupIndex(0)
    setSheetIndex(0)
    setSelectedCard(null)
    setAssignmentTarget(null)
    setFinishing(false)
  }, [wizard.step, initialDonePane])

  useEffect(() => {
    if (pendingFocusGroup.current === null) return
    const target = groupButtons.current.get(pendingFocusGroup.current)
    if (target) {
      pendingFocusGroup.current = null
      target.focus()
    }
  }, [wizard.groups])

  const { step, groups, flow } = wizard
  const folder = step === 'Folder'
  const grouping = step === 'Groups'
  const extracting = step === 'Extracting' || step === 'Extract'
  const reviewing = step === 'Flow'
  const done = step === 'Done'
  const railStep = folder ? 0 : grouping ? 1 : extracting ? 2 : reviewing ? 3 : 4
  const counts = extractionProgress(wizard)
  const kinds: Kind[] = ['Role', 'Material', 'Organizer', 'Truth', 'OpeningMaterial', 'Unconfirmed']
  if (groups.some(group => group.kind === 'Ignore')) kinds.push('Ignore')
  const pending = groups.filter(group => materialKind(group.kind) === 'Unconfirmed').length
  const phaseIndex = Math.max(0, Math.min(flowIndex, flow.length - 1))
  const phase = flow[phaseIndex]
  const evidence = phase?.materials?.length ? phase.materials : wizard.draftPages ?? []
  const reference = evidence.find(page => page.checked) ?? evidence[0]
  const cardGroups = wizard.cards ?? []
  const gi = Math.max(0, Math.min(groupIndex, cardGroups.length - 1))
  const activeGroup = cardGroups[gi]
  const si = Math.max(0, Math.min(sheetIndex, (activeGroup?.sheets.length ?? 0) - 1))
  const sheet = activeGroup?.sheets[si]
  const rows = sheet?.rows ?? 1
  const columns = sheet?.columns ?? 1
  const scale = Math.min(1, 700 / (150 * columns), 520 / (210 * rows))
  const cards = cardGroups.flatMap((group, g) => group.requiresGrant ? group.sheets.flatMap((item, s) =>
    item.cells.map((card, c) => ({ ...card, g, s, c, key: `${g}:${s}:${c}`, roles: group.roles })).filter(card => card.present)) : [])
  const slots = (activeGroup?.roles ?? []).filter(role => role && role !== UNASSIGNED_ROLE)
  const assigned = cards.filter(card => card.g === gi)
  const chosen = cards.find(card => card.key === selectedCard)
  const remaining = cards.filter(card => !card.recipient || card.recipient === UNASSIGNED_ROLE).length
  const assigning = done && donePane === 'assign' && cards.length > 0
  const layout = done && !assigning && !!sheet
  const sceneNumber = folder ? 1 : grouping ? 2 : extracting ? 0 : reviewing ? 3 : assigning ? 5 : 4
  const hasBlank = reviewing && wizard.hasBlankFiles
  const statusText = wizard.status.trim()
  const readinessText = wizard.readiness.trim()
  const blocked = !wizard.busy && !nextAction?.enabled

  const extractionDoneRef = useRef(false)
  useEffect(() => {
    if (!extracting) {
      extractionDoneRef.current = false
      return
    }
    if (counts.percent >= 100 && !extractionDoneRef.current) {
      extractionDoneRef.current = true
      playUiSound('done')
    }
  }, [extracting, counts.percent])

  const [preflightCopyError, setPreflightCopyError] = useState('')
  const [importActionTip, setImportActionTip] = useState('')
  const [tracklistOcrDraft, setTracklistOcrDraft] = useState(wizard.bgmReview?.tracklistOcrText ?? '')
  const [usageOcrDraft, setUsageOcrDraft] = useState(wizard.bgmReview?.usageOcrText ?? '')
  const [bgmOcrError, setBgmOcrError] = useState('')

  useEffect(() => {
    setTracklistOcrDraft(wizard.bgmReview?.tracklistOcrText ?? '')
  }, [wizard.bgmReview?.tracklistOcrText])

  useEffect(() => {
    setUsageOcrDraft(wizard.bgmReview?.usageOcrText ?? '')
  }, [wizard.bgmReview?.usageOcrText])

  async function finishImport() {
    if (busy) return
    if (!finishAction?.enabled && !saveAction?.enabled) {
      setImportActionTip('当前无可执行的导入操作，请先完成必要步骤。')
      return
    }
    setImportActionTip('')
    setFinishing(true)
    try {
      if (finishAction?.enabled) {
        await command('wizard.finish')
      } else if (saveAction?.enabled) {
        await command('wizard.save-cards')
      }
    } finally {
      setFinishing(false)
    }
  }

  async function movePhase(from: number, to: number) {
    if (busy || to < 0 || to >= flow.length || from < 0 || from >= flow.length || from === to) return
    await runLocked('wizard.edit:flow-move', async () => {
      const dir = to > from ? 1 : -1
      for (let i = from; i !== to; i += dir) {
        const ok = await run({ command: 'wizard.edit', payload: { operation: 'flow-move', value: dir > 0 ? 'down' : 'up', row: i, column: 0, cell: 0 } })
        if (!ok) return
        setFlowIndex(i + dir)
      }
      playUiSound('land')
    }).catch(() => {})
  }

  async function assign(card: typeof cards[number], role: string) {
    if (!card.roles.includes(role) || busy) return
    if (await edit('card-recipient', role, card.g, card.s, card.c)) {
      setSelectedCard(null)
      setAssignmentTarget(null)
      assignmentButton.current?.focus()
      playUiSound('land')
    }
  }


  const evidenceControls = (
    <>
      {(wizard.draftPages?.length ?? 0) > 0 && <fieldset disabled={busy}>
        <legend>起草引用页</legend>
        {wizard.draftPages?.map((page, i) => <label key={i}>
          <input type="checkbox" checked={page.checked} onChange={() => void edit('draft-page', String(!page.checked), i)} /> {page.label}
        </label>)}
      </fieldset>}
      {(phase?.materials?.length ?? 0) > 0 && <fieldset disabled={busy}>
        <legend>本环材料</legend>
        {phase.materials?.map((material, i) => <label key={i}>
          <input type="checkbox" checked={material.checked} onChange={() => void edit('flow-material', String(!material.checked), phaseIndex, i)} /> {material.label}
        </label>)}
      </fieldset>}
      {(wizard.layers?.length ?? 0) > 0 && <fieldset disabled={busy}>
        <legend>分层审核</legend>
        {wizard.layers?.map((page, i) => <div key={i} role="group" aria-label={page.label}>
          <span>{page.label}</span>
          {page.options.map(option => <button key={option} type="button" className={page.value === option ? 'tx on' : 'tx'} aria-pressed={page.value === option} onClick={() => void edit('layer', option, i)}>{option}</button>)}
        </div>)}
      </fieldset>}
    </>
  )

  return (
    <div ref={stage} className="sc on import-screen">
      <div className="bd" aria-hidden="true" />
      {!sharedHeader && <WizardTopbar
        theme={theme}
        busy={busy}
        cancelEnabled={Boolean(action('wizard.cancel')?.enabled)}
        isPending={isPending}
        showQr={Boolean(state.tablet?.running && state.tablet.qrCodeDataUrl)}
        onNavigate={page => fireLocked(`nav.${page}`, () => run({ command: `nav.${page}`, payload: {} }))}
        onCancel={() => void command('wizard.cancel')}
        onOpenQr={onOpenQr}
        onToggleTheme={() => void run({ command: 'settings.theme', payload: { lightTheme: theme !== 'light' } })}
        onWindowCommand={cmd => void run({ command: cmd, payload: {} })}
      />}
      <div id={`p2s${sceneNumber}`} data-testid="p2-stage" className="wz">
        {(folder || grouping || extracting || reviewing) && <h1 className="sr-only">导入剧本 · {WIZARD_STEPS[railStep]}</h1>}
        <div className="stp" role="group" aria-label="导入步骤">{WIZARD_STEPS.map((name, i) =>
          <span key={name} data-testid={i === railStep ? 'wizard-title' : undefined} aria-current={i === railStep ? 'step' : undefined} className={i === railStep ? 'on' : i < railStep ? 'p' : ''}>{name}</span>
        )}</div>
        {!extracting && (!folder || wizard.folderSelected) && <label className="nam">
          <input key={wizard.title} defaultValue={wizard.title} readOnly={!folder} disabled={busy} aria-label="剧本名称" maxLength={256}
            title={folder ? '剧本名称' : '请返回选文件夹步骤修改名称'}
            onBlur={event => {
              if (folder && event.target.value !== wizard.title) void edit('title', event.target.value)
            }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.currentTarget.blur() }}
          />{toV2CnNum(wizard.playerCount)}人
        </label>}
        <div className="pn">
          {folder && <>
            <div className="wz-drop-col">
              {wizard.preflight && wizard.preflight.status !== 'ok' && (
                <section className="wz-preflight" role="region" aria-label="MinerU 隐私预检指引">
                  <div className="wz-preflight-head">
                    <strong>导入前需先完成文档识别组件准备</strong>
                  </div>
                  <p>{wizard.preflight.summary} — {wizard.preflight.detail}</p>
                  <div className="wz-preflight-actions">
                    <button
                      type="button"
                      className="tx"
                      disabled={isPending('nav.settings')}
                      aria-busy={isPending('nav.settings') || undefined}
                      onClick={() => fireLocked('nav.settings', () => run({ command: 'nav.settings', payload: {} }))}
                    >
                      前往设置诊断
                    </button>
                    <button
                      type="button"
                      className="tx"
                      disabled={isPending('settings.check-diagnostics')}
                      aria-busy={isPending('settings.check-diagnostics') || undefined}
                      onClick={() => fireLocked('settings.check-diagnostics', () => run({ command: 'settings.check-diagnostics', payload: {} }))}
                    >
                      重新检查
                    </button>
                  </div>
                  {(wizard.preflight.errorCode || wizard.preflight.setupCommand) && (
                    <details className="wz-preflight-details">
                      <summary>查看技术详情与修复命令</summary>
                      {wizard.preflight.errorCode && (
                        <p className="wz-preflight-code">错误代码：{wizard.preflight.errorCode}</p>
                      )}
                      {wizard.preflight.setupCommand && (
                        <div className="wz-preflight-cmd">
                          <code>{wizard.preflight.setupCommand}</code>
                          <button
                            type="button"
                            className="tx"
                            onClick={() => {
                              const cmd = wizard.preflight?.setupCommand
                              if (!cmd) return
                              if (!navigator.clipboard?.writeText) {
                                setPreflightCopyError('当前环境不支持自动复制，请手动复制。')
                                return
                              }
                              setPreflightCopyError('')
                              void navigator.clipboard.writeText(cmd).then(() => {
                                setCopiedPreflight(true)
                                window.setTimeout(() => setCopiedPreflight(false), 1600)
                              }).catch(() => {
                                setPreflightCopyError('剪贴板写入失败，请手动复制。')
                              })
                            }}
                          >
                            {copiedPreflight ? '已复制命令' : '复制命令'}
                          </button>
                        </div>
                      )}
                      {preflightCopyError && (
                        <p className="wz-preflight-code" role="alert" data-testid="preflight-copy-error">{preflightCopyError}</p>
                      )}
                    </details>
                  )}
                </section>
              )}
              {(() => {
                const canChooseFolder = !busy && Boolean(action('wizard.choose-folder')?.enabled)
                const stackCount = 9
                const visibleGroups = groups.slice(0, stackCount)
                const decorativeCount = Math.max(0, stackCount - visibleGroups.length)
                const sheets: Array<{ key: string; name?: string; testId?: string; decorative: boolean }> = [
                  ...Array.from({ length: decorativeCount }, (_, idx) => ({
                    key: `paper-${idx}`,
                    decorative: true,
                  })),
                  ...visibleGroups.map((group, idx) => ({
                    key: `group-${idx}`,
                    name: group.name,
                    testId: idx < 4 ? `import-file-name-${idx + 1}` : undefined,
                    decorative: false,
                  })),
                ]
                return (
                  <button
                    type="button"
                    className="drop"
                    disabled={!canChooseFolder || isPending('wizard.choose-folder')}
                    aria-busy={isPending('wizard.choose-folder') || undefined}
                    style={{ '--sp': wizard.folderSelected ? 6.5 : 1.6 } as CSSProperties}
                    onClick={() => void command('wizard.choose-folder')}
                  >
                    <span className="pg0-stack" data-testid="import-paper-stack">
                      {sheets.map((sheet, i) => (
                        <span
                          className={sheet.decorative ? 'pg0 pg0-paper' : 'pg0 pg0-paper pg0-group'}
                          key={sheet.key}
                          aria-hidden={sheet.decorative || undefined}
                          style={{ '--d': i - (sheets.length - 1) / 2 } as CSSProperties}
                        >
                          <span className="pg0-head" aria-hidden="true" />
                          {sheet.name && (
                            <span className="pg0-title" data-testid={sheet.testId}>{sheet.name}</span>
                          )}
                          <span className="pg0-lines" aria-hidden="true">
                            <i className="w85" />
                            <i className="w100" />
                            <i className="w92" />
                            <i className="w70" />
                            <i className="w96 hi" />
                            <i className="w88" />
                            <i className="w64" />
                            <i className="w94" />
                            <i className="w78 hi" />
                            <i className="w82" />
                          </span>
                        </span>
                      ))}
                    </span>
                    <span className="fdr">
                      <span>{wizard.folderSelected ? wizard.title || '已选择文件夹' : '选一个剧本文件夹'}</span>
                      <small>{wizard.folderSelected ? (groups.length ? `已扫描 ${groups.length} 组材料` : '继续后扫描材料') : '点击打开文件夹选择窗口'}</small>
                      {wizard.folderSelected && <span className="sr-only">（重新选择剧本文件夹）</span>}
                    </span>
                  </button>
                )
              })()}
            </div>
            <div className="cnt"><b>{toV2CnNum(wizard.playerCount)}</b><div>
              <button type="button" className="ib" aria-label="减少人数" disabled={busy || isPending('wizard.edit:players') || wizard.playerCount <= 4} aria-busy={isPending('wizard.edit:players') || undefined} onClick={() => void edit('players', String(wizard.playerCount - 1))}><V2Icon name="min" /></button>
              位玩家
              <button type="button" className="ib" aria-label="增加人数" disabled={busy || isPending('wizard.edit:players') || wizard.playerCount >= 6} aria-busy={isPending('wizard.edit:players') || undefined} onClick={() => void edit('players', String(wizard.playerCount + 1))}><V2Icon name="plus" /></button>
            </div></div>
          </>}

          {grouping && <div className="cols" style={{ gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))` }}>
            {kinds.map(kind => <div key={kind} className={kind === 'Unconfirmed' && pending ? 'un' : ''}>
              <h2>{categoryLabels[kind]}</h2>
              <div className="sb" onScroll={() => setOpenGroup(null)}>
                {groups.map((group, i) => materialKind(group.kind) === kind && <div key={i} className="item-anchor">
                  <DropdownMenu
                    open={openGroup === i}
                    onOpenChange={open => setOpenGroup(open ? i : null)}
                    modal={false}
                  >
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="it" title={group.name}
                        ref={node => { if (node) groupButtons.current.set(i, node); else groupButtons.current.delete(i) }}
                        disabled={busy || !group.options?.length}>
                        <span className="meta-page">{group.pageCount} 页</span><span>{group.name}</span><span className="sr-only">（修改分类）</span>
                      </button>
                    </DropdownMenuTrigger>
                    {group.options?.length ? (
                      <DropdownMenuContent
                        unstyled
                        side="bottom"
                        align="start"
                        sideOffset={4}
                        collisionPadding={12}
                        className="mnu sb"
                        aria-label={`${group.name} 分类选项`}
                      >
                        <DropdownMenuRadioGroup
                          value={group.kind}
                          onValueChange={async value => {
                            pendingFocusGroup.current = i
                            setOpenGroup(null)
                            if (await edit('group-kind', value, i)) playUiSound('land')
                            groupButtons.current.get(i)?.focus()
                          }}
                        >
                          {group.options.map(option => (
                            <DropdownMenuRadioItem
                              key={option.value}
                              unstyled
                              value={option.value}
                              className={group.kind === option.value ? 'on' : ''}
                              disabled={busy || isPending('wizard.edit:group-kind')}
                            >
                              {option.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    ) : null}
                  </DropdownMenu>
                </div>)}
              </div>
            </div>)}
          </div>}

          {extracting && <div data-testid="extraction-panel" data-complete={counts.percent >= 100}>
            <div className="pct" data-testid="extraction-title" aria-label="文本提取进度" role="progressbar"
              aria-valuenow={counts.percent} aria-valuemin={0} aria-valuemax={100}>{counts.percent}<small>%</small></div>
            <p data-testid="extract-pages">{wizard.progress || '正在读取材料'}{counts.total > 0 && !wizard.progress.includes('/') ? `\u3000${counts.completed} / ${counts.total} 页` : ''}</p>
            <div className="stk">
              {kinds.slice(0, 4).map(kind => {
                const total = groups.filter(group => materialKind(group.kind) === kind).reduce((n, group) => n + group.pageCount, 0)
                return <div key={kind} className={counts.percent === 100 ? 'ok' : ''}>
                  <div className="m" style={{ '--q': `${counts.percent}%`, '--o': total && counts.percent > 0 && counts.percent < 100 ? 1 : 0 } as CSSProperties}>
                    <span className="sheet-meta">{total} 页</span>
                  </div>{categoryLabels[kind]}
                </div>
              })}
            </div>
          </div>}

          {reviewing && <div className="fe">
            <ol className="sb">{flow.map((item, index) =>
              <li key={index} className={(index === phaseIndex ? 'n' : '') + (item.conditionsRemoved || !item.editable ? ' w' : '')}
                draggable={!busy} onDragStart={event => event.dataTransfer.setData('application/x-localdm-phase', String(index))}
                onDragOver={event => event.preventDefault()} onDrop={event => {
                  event.preventDefault()
                  const value = event.dataTransfer.getData('application/x-localdm-phase')
                  if (/^\d+$/.test(value)) void movePhase(Number(value), index)
                }}>
                <em>{index < 99 ? toV2CnNum(index + 1) : index + 1}</em>
                <button type="button" title={item.title} aria-pressed={index === phaseIndex} onClick={() => setFlowIndex(index)}>{item.title || '未命名环节'}</button>
              </li>
            )}</ol>
            <div className="sb">
              {phase ? <div key={phaseIndex}>
                <FlowTitleInput title={phase.editable ? phase.title : ''} index={phaseIndex} disabled={busy}
                  onCommit={value => void edit('flow-title', value, phaseIndex)} />
                <div className="tabs" role="group" aria-label={`环节${phaseIndex + 1}类别`}>
                  {phase.options?.map(option => {
                    const active = phase.kind === option.label || phase.kind === option.value
                    return <button key={option.value} type="button" className={active ? 'on' : ''} aria-pressed={active} disabled={busy || isPending('wizard.edit:flow-kind')} aria-busy={isPending('wizard.edit:flow-kind') || undefined}
                      onClick={() => void edit('flow-kind', option.value, phaseIndex)}>{option.label}</button>
                  })}
                </div>
                {!phase.editable && <p role="alert">{phase.hint}</p>}
                <label htmlFor="wizard-hint">指引</label>
                <textarea key={`hint-${phase.hint}`} id="wizard-hint" rows={5} disabled={busy} maxLength={4096}
                  defaultValue={phase.editable ? phase.hint : ''}
                  onBlur={event => { if (event.target.value !== (phase.editable ? phase.hint : '')) void edit('flow-hint', event.target.value, phaseIndex) }} />
                <label htmlFor="wizard-conditions">{phase.conditionsRemoved ? '条件已移除，请复核' : '进入下一环的条件'}</label>
                <span id="wizard-conditions-hint" className="sr-only">每行一条</span>
                <textarea key={`conditions-${phase.conditions ?? ''}`} id="wizard-conditions" rows={2}
                  aria-describedby="wizard-conditions-hint" placeholder="每行一条" disabled={busy}
                  maxLength={4096} defaultValue={phase.conditions ?? ''} onBlur={event => {
                    if (event.target.value !== (phase.conditions ?? '')) void edit('flow-conditions', event.target.value, phaseIndex)
                  }} />
                <div className="tb">
                  <div className="cap">
                    <button className="ib" type="button" aria-label={`将${phase.title}上移`} disabled={busy || isPending('wizard.edit:flow-move') || !phaseIndex} aria-busy={isPending('wizard.edit:flow-move') || undefined} onClick={() => void movePhase(phaseIndex, phaseIndex - 1)}><V2Icon name="up" /></button>
                    <button className="ib" type="button" aria-label={`将${phase.title}下移`} disabled={busy || isPending('wizard.edit:flow-move') || phaseIndex >= flow.length - 1} aria-busy={isPending('wizard.edit:flow-move') || undefined} onClick={() => void movePhase(phaseIndex, phaseIndex + 1)}><V2Icon name="down" /></button>
                    <button className="ib" type="button" aria-label="添加环节" disabled={busy || isPending('wizard.add-step') || !addAction?.enabled} aria-busy={isPending('wizard.add-step') || undefined} onClick={() => void command('wizard.add-step')}><V2Icon name="plus" /></button>
                    <HoldButton
                      key={`${phaseIndex}-${flow.length}`}
                      className="ib"
                      variant="ghost"
                      size="icon"
                      tone="warning"
                      durationMs={900}
                      aria-label={`删除${phase.title}`}
                      title="按住 0.9 秒删除此环节"
                      armedLabel="确认"
                      disabled={busy || isPending('wizard.edit:flow-delete') || !phase.canDelete}
                      aria-busy={isPending('wizard.edit:flow-delete') || undefined}
                      onHoldComplete={() => void edit('flow-delete', '', phaseIndex)}
                    >
                      <V2Icon name="bin" />
                    </HoldButton>
                  </div>
                  {phase.conditionsRemoved && <button className="tx on" type="button" disabled={busy || isPending('wizard.edit:flow-conditions')} aria-busy={isPending('wizard.edit:flow-conditions') || undefined} onClick={() => void edit('flow-conditions', phase.conditions ?? '', phaseIndex)}>确认条件</button>}
                </div>
              </div> : <button className="tx on" type="button" disabled={busy || isPending('wizard.add-step') || !addAction?.enabled} aria-busy={isPending('wizard.add-step') || undefined} onClick={() => void command('wizard.add-step')}>添加环节</button>}
            </div>
            <div className="ev">
              <button ref={evidenceButton} type="button" className="source-list" disabled={busy} onClick={() => setEvidenceExpanded(true)}>
                {reference?.label ?? '分层审核与引用页'}<span className="sr-only">{phase ? `（查看${phase.title}依据）` : '（查看依据页）'}</span>
              </button>
              <p>{reference?.label ?? '起草依据页'}{redraftAction && <button type="button" className="tx" disabled={busy || isPending('wizard.redraft') || !redraftAction.enabled} aria-busy={isPending('wizard.redraft') || undefined} onClick={() => void command('wizard.redraft')}>重新起草</button>}</p>
              {wizard.rolePosters && wizard.rolePosters.length > 0 && (
                <div className="v2-wizard-extras" data-testid="wizard-role-posters">
                  <p className="v2-wizard-extras-title">角色海报归属</p>
                  {wizard.rolePosters.map((poster, idx) => (
                    <label key={poster.relativePath} className="v2-wizard-extras-row">
                      <img
                        src={poster.relativePath}
                        alt={poster.fileName}
                        width={40}
                        height={56}
                        style={{ objectFit: 'cover', borderRadius: 4, flexShrink: 0 }}
                        onError={event => { event.currentTarget.style.display = 'none' }}
                      />
                      <span>{poster.fileName}</span>
                      <select
                        aria-label={`为${poster.fileName}指定角色`}
                        disabled={busy || isPending('wizard.edit:role-poster')}
                        value={poster.assignedRoleId ?? ''}
                        onChange={event => void edit('role-poster', event.target.value, idx)}
                      >
                        <option value="">不绑定角色（保留为封面候选）</option>
                        {poster.roleOptions.map(roleName => (
                          <option key={roleName} value={roleName}>{roleName}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              {wizard.bgmReview && (
                <div className="v2-wizard-extras" data-testid="wizard-bgm-review">
                  <p className="v2-wizard-extras-title">BGM 歌单与用法识别</p>
                  <label>
                    <span>歌单识别文本</span>
                    <textarea
                      rows={3}
                      disabled={busy}
                      maxLength={16384}
                      value={tracklistOcrDraft}
                      onChange={event => {
                        const next = event.target.value
                        setTracklistOcrDraft(next)
                        setBgmOcrError(next.length > 16384 ? '识别文本超过 16384 字上限，请精简后再保存。' : '')
                      }}
                      onBlur={() => {
                        if (tracklistOcrDraft.length > 16384) {
                          setBgmOcrError('歌单识别文本超过 16384 字上限，未保存。')
                          return
                        }
                        if (tracklistOcrDraft !== (wizard.bgmReview?.tracklistOcrText ?? '')) {
                          setBgmOcrError('')
                          void edit('bgm-tracklist-ocr', tracklistOcrDraft, 0)
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span>用法说明文本</span>
                    <textarea
                      rows={3}
                      disabled={busy}
                      maxLength={16384}
                      value={usageOcrDraft}
                      onChange={event => {
                        const next = event.target.value
                        setUsageOcrDraft(next)
                        setBgmOcrError(next.length > 16384 ? '识别文本超过 16384 字上限，请精简后再保存。' : '')
                      }}
                      onBlur={() => {
                        if (usageOcrDraft.length > 16384) {
                          setBgmOcrError('用法说明文本超过 16384 字上限，未保存。')
                          return
                        }
                        if (usageOcrDraft !== (wizard.bgmReview?.usageOcrText ?? '')) {
                          setBgmOcrError('')
                          void edit('bgm-usage-ocr', usageOcrDraft, 0)
                        }
                      }}
                    />
                  </label>
                  {bgmOcrError && (
                    <p role="alert" data-testid="wizard-bgm-ocr-error">{bgmOcrError}</p>
                  )}
                  {wizard.bgmReview.tracks.map(track => (
                    <label key={track.order} className="v2-wizard-extras-row">
                      <span>{track.order}. {track.title}</span>
                      <select
                        aria-label={`为第 ${track.order} 首指定音频`}
                        disabled={busy || isPending('wizard.edit:bgm-track-audio')}
                        value={track.matchedAudioPath ?? ''}
                        onChange={event => void edit('bgm-track-audio', event.target.value, track.order)}
                      >
                        <option value="">未匹配</option>
                        {wizard.bgmReview?.audioOptions.map(audio => (
                          <option key={audio} value={audio}>{audio}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>}


          {layout && <>
            <div className="sht">
              <div className="pp0" data-testid="card-side" data-sheet-side={sheet.mirrored ? 'back' : 'front'} style={{
                width: 150 * columns * scale, height: 210 * rows * scale,
                gridTemplate: `repeat(${rows}, minmax(0, 1fr)) / repeat(${columns}, minmax(0, 1fr))`,
                transform: `${sheet.mirrored ? 'scaleX(-1)' : ''} ${activeGroup.flipped ? 'rotate(180deg)' : ''}`,
              }}>
                {sheet.cells.map((cell, i) => <button key={i} type="button" className="card-cell" disabled={busy || isPending('wizard.edit:card-present')} aria-busy={isPending('wizard.edit:card-present') || undefined} aria-pressed={cell.present}
                  title={cell.label}
                  onClick={() => void edit('card-present', String(!cell.present), gi, si, i)}>
                  <span style={{ transform: `${activeGroup.flipped ? 'rotate(180deg)' : ''} ${sheet.mirrored ? 'scaleX(-1)' : ''}` }}>{cell.present ? cell.label : '空'}</span>
                  <span className="sr-only">{cell.present ? '（有卡）' : `（${cell.label}，无卡）`}</span>
                </button>)}
                {Array.from({ length: columns - 1 }, (_, i) => <i key={`v${i}`} style={{ left: `${(i + 1) / columns * 100}%` }} />)}
                {Array.from({ length: rows - 1 }, (_, i) => <i key={`h${i}`} style={{ top: `${(i + 1) / rows * 100}%` }} />)}
              </div>
            </div>
            <div className="opts sb">
              <h1 className="h" data-testid="sheet-config-title"><span>{activeGroup.name}</span><span className="g" />
                <button type="button" className="ib" aria-label="上一组卡" disabled={busy || gi <= 0} onClick={() => { setGroupIndex(gi - 1); setSheetIndex(0) }}><V2Icon name="prv" /></button>
                <button type="button" className="ib" aria-label="下一组卡" disabled={busy || gi >= cardGroups.length - 1} onClick={() => { setGroupIndex(gi + 1); setSheetIndex(0) }}><V2Icon name="nx2" /></button>
              </h1>
              {activeGroup.sheets.length > 1 && <div className="tabs sb" role="group" aria-label="同组卡版">{activeGroup.sheets.map((item, i) =>
                <button type="button" key={i} className={si === i ? 'on' : ''} disabled={busy} onClick={() => setSheetIndex(i)}>{item.name}</button>
              )}</div>}
              {(['rows', 'columns'] as const).map(dimension => {
                const label = dimension === 'rows' ? '行数' : '列数'
                const value = sheet[dimension]
                const operation = dimension === 'rows' ? 'card-rows' : 'card-columns'
                const pendingKey = `wizard.edit:${operation}`
                return <div key={dimension} className="ln"><b>{label}</b>
                  <button type="button" className="ib" aria-label={`减少${label}`} disabled={busy || isPending(pendingKey) || value <= 1} aria-busy={isPending(pendingKey) || undefined} onClick={() => void edit(operation, String(value - 1), gi, si)}><V2Icon name="min" /></button>
                  <span className="num">{value}</span>
                  <button type="button" className="ib" aria-label={`增加${label}`} disabled={busy || isPending(pendingKey) || value >= 8} aria-busy={isPending(pendingKey) || undefined} onClick={() => void edit(operation, String(value + 1), gi, si)}><V2Icon name="plus" /></button>
                </div>
              })}
              {([['左右镜像', 'card-mirror', sheet.mirrored], ['翻转版面', 'card-flip', activeGroup.flipped], ['按角色领取', 'card-grant', activeGroup.requiresGrant]] as const).map(([label, op, checked]) =>
                <div className="ln" key={op}><b>{label}</b>
                  <button type="button" className="sw" role="switch" aria-label={label} aria-checked={checked} disabled={busy || isPending(`wizard.edit:${op}`) || (op === 'card-mirror' && !sheet.hasFace)} aria-busy={isPending(`wizard.edit:${op}`) || undefined}
                    onClick={() => void edit(op, String(!checked), gi, si)}><i /></button>
                </div>)}
            </div>
          </>}

          {done && !assigning && !sheet && <div className="fin"><h1>{wizard.title}</h1>
            {cardGroups.length > 1 && <div className="tabs sb">{cardGroups.map((group, i) => <button key={i} type="button" onClick={() => { setGroupIndex(i); setSheetIndex(0) }}>{group.name}</button>)}</div>}
          </div>}
          {assigning && <>
            <h1 className="h">{activeGroup?.name}{'\u3000'}谁来领</h1>
            <div className="asg sb">
              {slots.map(role => {
                const mine = assigned.filter(item => item.recipient === role)
                return <div key={role} className="sl0">
                  <span className="initial" aria-hidden="true">{Array.from(role)[0]}</span>{role}
                  <button type="button" className={mine.length ? 'cd0' : 'emp'}
                    disabled={busy || isPending('wizard.edit:card-recipient') || (!!chosen && !chosen.roles.includes(role))}
                    aria-busy={isPending('wizard.edit:card-recipient') || undefined} onClick={event => {
                      if (chosen) void assign(chosen, role)
                      else { assignmentButton.current = event.currentTarget; setAssignmentTarget(role) }
                    }}>{mine.length ? mine.map(card => card.label).join('、') : '选一张'}<span className="sr-only">（分配到{role}）</span></button>
                </div>
              })}
            </div>
            <div className="tabs sb assignment-groups" role="group" aria-label="卡组">
              {cardGroups.map((group, i) => cards.some(card => card.g === i) && <button type="button" key={i} aria-pressed={i === gi} className={i === gi ? 'on' : ''} onClick={() => { setGroupIndex(i); setSheetIndex(0); setSelectedCard(null) }}>{group.name}</button>)}
            </div>
            <div className="tabs sb assignment-cards" role="group" aria-label="逐张分配">
              {assigned.map(card => <button type="button" key={card.key} aria-pressed={selectedCard === card.key} disabled={busy}
                className={selectedCard === card.key ? 'on' : ''} onClick={() => setSelectedCard(current => current === card.key ? null : card.key)}>{card.label}{card.recipient && card.recipient !== UNASSIGNED_ROLE ? ` · ${card.recipient}` : ''}</button>)}
              {chosen && <button type="button" className="on" disabled={busy || isPending('wizard.edit:card-recipient')} aria-busy={isPending('wizard.edit:card-recipient') || undefined} onClick={() => void assign(chosen, UNASSIGNED_ROLE)}>开局时选</button>}
            </div>
          </>}
        </div>

        <div className={blocked ? 'msg warn' : 'msg'} role="status" data-testid="wizard-blockers">
          {grouping && <span>{pending ? `还有 ${pending} 组没归类` : '都归好类了'}</span>}
          {statusText && <span data-testid="wizard-status">{statusText}</span>}
          {readinessText && <span data-testid="wizard-readiness">{readinessText}</span>}
          {hasBlank && <label data-testid="wizard-blank-confirm"><input type="checkbox" checked={Boolean(wizard.blankFilesConfirmed)} disabled={busy || isPending('wizard.edit:blank-confirm')}
            onChange={event => void edit('blank-confirm', String(event.target.checked))} /> 确认空白/纯插图文件不入包</label>}
          {reviewing && confirmAction && <button type="button" className="tx on" disabled={busy || isPending('wizard.confirm-public') || !confirmAction.enabled} aria-busy={isPending('wizard.confirm-public') || undefined} onClick={() => void command('wizard.confirm-public')}>{wizard.publicLayerReviewConfirmed ? '公共层已审核' : '确认公共层审核'}</button>}
          {assigning && remaining > 0 && <span>还有 {remaining} 张没有领取者，空着的开局时选</span>}
          {importActionTip && <span role="alert" data-testid="wizard-import-tip">{importActionTip}</span>}
          {finishing && <span>正在处理…</span>}
        </div>
        <div className="ft1">
          {(backAction || assigning) && !folder && <button type="button" className="tx" data-testid="wizard-prev" disabled={busy || (!assigning && (isPending('wizard.back') || !backAction?.enabled))} aria-busy={(!assigning && isPending('wizard.back')) || undefined}
            onClick={() => { if (assigning) { setDonePane('layout'); setSelectedCard(null) } else void command('wizard.back') }}>上一步</button>}
          {done && !assigning && cards.length > 0
            ? <button type="button" className="cta" data-testid="wizard-next" disabled={busy} onClick={() => {
              if (!assigned.length) { setGroupIndex(cards[0].g); setSheetIndex(cards[0].s) }
              setDonePane('assign')
            }}>继续<span className="sr-only"> · 分配领取者</span></button>
            : done ? <button type="button" className="cta" data-testid="wizard-next"
              disabled={busy || isPending('wizard.save-cards') || isPending('wizard.finish') || !(finishAction?.enabled || saveAction?.enabled)}
              aria-busy={(finishing || isPending('wizard.save-cards') || isPending('wizard.finish')) || undefined}
              onClick={() => void finishImport()}>{finishAction?.enabled ? '收入' : '保存'}<span className="sr-only">{finishAction?.enabled ? '（完成导入）' : '（保存卡版）'}</span></button>
            : <button type="button" className="cta" data-testid="wizard-next"
              disabled={busy || isPending('wizard.next') || !nextAction?.enabled}
              aria-busy={isPending('wizard.next') || undefined}
              onClick={() => void command('wizard.next')}>继续<span className="sr-only">，下一步 {WIZARD_STEPS[railStep + 1]}</span></button>}
        </div>
      </div>

      <Dialog modal={false} open={evidenceExpanded} onOpenChange={open => { if (!open) { setEvidenceExpanded(false); evidenceButton.current?.focus() } }}>
        {evidenceExpanded && (
          <DialogContent
            unstyled
            hideOverlay
            showCloseButton={false}
            container={stage.current}
            className="lb p2-subview"
            aria-label="核对依据页"
            aria-describedby={undefined}
            onClick={event => {
              if (event.target === event.currentTarget) { setEvidenceExpanded(false); evidenceButton.current?.focus() }
            }}
          >
            <DialogTitle className="sr-only">核对依据页</DialogTitle>
            <div className="evidence-list sb">{evidenceControls}
              {evidence.length === 0 && !wizard.layers?.length && <p>没有可用依据页</p>}
              {redraftAction && <button type="button" className="tx on" disabled={busy || isPending('wizard.redraft') || !redraftAction.enabled} aria-busy={isPending('wizard.redraft') || undefined} onClick={() => void command('wizard.redraft')}>重新起草</button>}
            </div>
            <button type="button" className="ib" aria-label="关闭依据页" autoFocus onClick={() => { setEvidenceExpanded(false); evidenceButton.current?.focus() }}><V2Icon name="x" /></button>
          </DialogContent>
        )}
      </Dialog>
      <Dialog modal={false} open={assignmentTarget !== null} onOpenChange={open => { if (!open) { setAssignmentTarget(null); assignmentButton.current?.focus() } }}>
        {assignmentTarget !== null && (
          <DialogContent
            unstyled
            hideOverlay
            showCloseButton={false}
            container={stage.current}
            className="lb p2-subview"
            aria-label="选一张"
            aria-describedby={undefined}
            onClick={event => {
              if (event.target === event.currentTarget) { setAssignmentTarget(null); assignmentButton.current?.focus() }
            }}
          >
            <DialogTitle className="sr-only">为{assignmentTarget}选一张线索卡</DialogTitle>
            <div className="evidence-list sb">{assigned.map(card =>
              <button type="button" key={card.key} className="tx" disabled={busy || isPending('wizard.edit:card-recipient')} aria-busy={isPending('wizard.edit:card-recipient') || undefined}
                onClick={() => void assign(card, card.recipient === assignmentTarget ? UNASSIGNED_ROLE : assignmentTarget)}>
                {card.label}{card.recipient === assignmentTarget ? ' · 取消领取' : card.recipient && card.recipient !== UNASSIGNED_ROLE ? ` · ${card.recipient}` : ''}
              </button>)}</div>
            <button type="button" className="ib" aria-label="关闭分配" autoFocus onClick={() => { setAssignmentTarget(null); assignmentButton.current?.focus() }}><V2Icon name="x" /></button>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
