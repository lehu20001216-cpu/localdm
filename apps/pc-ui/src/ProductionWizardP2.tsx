import { useCallback, useEffect, useMemo, useState } from 'react'
import { Library } from './v3/Library'
import type { Book, LibraryProps } from './v3/Library'
import {
  CutStep,
  FlowStep,
  FolderStep,
  GiveStep,
  MatchSheet,
  QuitSheet,
  ReadStep,
  Shelved,
  SortStep,
} from './v3/Import'
import type { CutSheet, GiveCard, Phase, Rail, SortGroup } from './v3/Import'
import type { Choice } from './v3/kit'
import type { PcActionRequest, PcShellSnapshot, PcWizardEdit, PcWizardState } from './pc-shell-contract'
import type { PcPackageKey, WebView2Adapter } from './webview2-adapter'
import { usePendingActions } from './usePendingActions'

type Run = (request: PcActionRequest) => Promise<boolean>

const UNASSIGNED_ROLE = '（开局时选）'
const DEFAULT_SORT_KINDS: readonly Choice[] = [
  { id: 'Organizer', label: '组织者手册' },
  { id: 'Truth', label: '真相手册' },
  { id: 'Role', label: '角色本' },
  { id: 'Material', label: '线索卡' },
  { id: 'OpeningMaterial', label: '开本资料' },
  { id: 'Ignore', label: '不进包' },
]
const DEFAULT_FLOW_KINDS: readonly Choice[] = [
  { id: 'Read', label: '读本' },
  { id: 'Talk', label: '讨论' },
  { id: 'Search', label: '搜证' },
  { id: 'Vote', label: '投票' },
  { id: 'Reveal', label: '复盘' },
]
const NO_BOOKS: readonly Book[] = []

export type WizardResumeTarget = Readonly<{
  title: string
  note?: string
  key: PcPackageKey
}>

export type WizardProps = {
  state: PcShellSnapshot
  run: Run
  adapter?: WebView2Adapter
  top?: LibraryProps['top']
  lightTheme?: boolean
  resume?: WizardResumeTarget | null
  onBackground?: () => void
  onLook?: (bookKey: PcPackageKey | null) => void
  onShelf?: () => void
  onOpenSettings?: () => void
  onOpenQr?: () => void
  initialDonePane?: 'layout' | 'assign'
  sharedHeader?: boolean
}

function parseExtractionProgress(wizard: PcWizardState): { done: number; total: number } {
  if (typeof wizard.donePages === 'number' && typeof wizard.totalPages === 'number') {
    return {
      done: Math.max(0, wizard.donePages),
      total: Math.max(0, wizard.totalPages),
    }
  }
  const slashMatch = /(\d+)\s*\/\s*(?:共\s*)?(\d+)/.exec(wizard.progress)
  if (slashMatch) {
    return {
      done: Math.max(0, Number(slashMatch[1])),
      total: Math.max(0, Number(slashMatch[2])),
    }
  }
  const groupTotal = wizard.groups.reduce(
    (sum, group) => sum + (group.kind === 'Ignore' || group.kind === 'OpeningMaterial' ? 0 : group.pageCount),
    0,
  )
  const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(wizard.progress)
  if (pctMatch && groupTotal > 0) {
    const pct = Math.max(0, Math.min(100, Number(pctMatch[1])))
    return { done: Math.round((groupTotal * pct) / 100), total: groupTotal }
  }
  return { done: 0, total: groupTotal }
}

function isErrorStatus(text: string): boolean {
  return /(?:失败|出错|未通过|被拦|停下|找不到|无效|超过|拒绝)/.test(text)
}

function resolveFlowKindId(rawKind: string, options?: readonly { value: string; label: string }[]): string {
  if (!options || options.length === 0) return rawKind
  const byValue = options.find(opt => opt.value === rawKind)
  if (byValue) return byValue.value
  const byLabel = options.find(opt => opt.label === rawKind)
  return byLabel ? byLabel.value : rawKind
}

export function ProductionWizardP2(props: WizardProps) {
  const wizard = props.state.wizard
  if (!wizard) return <p role="alert" className="production-error">导入服务未连接。</p>
  return <WizardV3Body {...props} wizard={wizard} />
}

type ActiveSheet = 'posters' | 'bgm' | 'layers' | 'redraft' | 'blank' | null
type DoneStage = 'cut' | 'give' | 'shelved'

function WizardV3Body({
  state,
  wizard,
  run,
  adapter,
  top,
  lightTheme,
  resume,
  onBackground,
  onLook,
  onShelf,
  onOpenSettings,
  onOpenQr,
  initialDonePane = 'layout',
}: WizardProps & { wizard: PcWizardState }) {
  const { isPending, runLocked } = usePendingActions()
  const [localError, setLocalError] = useState('')
  const [sheetError, setSheetError] = useState('')
  const [quitOpen, setQuitOpen] = useState(false)
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null)
  const [activePhaseId, setActivePhaseId] = useState<string | null>(null)
  const [doneStage, setDoneStage] = useState<DoneStage>(initialDonePane === 'assign' ? 'give' : 'cut')
  const [groupIndex, setGroupIndex] = useState(0)
  const [sheetIndex, setSheetIndex] = useState(0)
  const [batchBusy, setBatchBusy] = useState(false)

  const step = wizard.step
  const isFolder = step === 'Folder'
  const isGroups = step === 'Groups'
  const isExtracting = step === 'Extracting' || step === 'Extract'
  const isFlow = step === 'Flow'
  const isDone = step === 'Done'
  const cardGroups = useMemo(() => wizard.cards ?? [], [wizard.cards])
  const hasCards = cardGroups.length > 0

  useEffect(() => {
    setLocalError('')
    setSheetError('')
    setActiveSheet(null)
    setQuitOpen(false)
    setGroupIndex(0)
    setSheetIndex(0)
    if (step === 'Done') {
      if (!hasCards) {
        setDoneStage('shelved')
      } else {
        setDoneStage(initialDonePane === 'assign' ? 'give' : 'cut')
      }
    }
  }, [step, hasCards, initialDonePane])

  useEffect(() => {
    if (!isFlow) {
      setActivePhaseId(null)
      return
    }
    if (wizard.flow.length === 0) {
      setActivePhaseId(null)
      return
    }
    setActivePhaseId(prev => {
      if (prev !== null) {
        const idx = Number(prev)
        if (Number.isInteger(idx) && idx >= 0 && idx < wizard.flow.length) return prev
      }
      const firstDoubt = wizard.flow.findIndex(f => f.conditionsRemoved || !f.editable)
      return String(firstDoubt >= 0 ? firstDoubt : 0)
    })
  }, [isFlow, wizard.flow])

  const edit = useCallback(
    async (operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) => {
      setLocalError('')
      const ok = await runLocked(`wizard.edit:${operation}:${row}:${column}:${cell}`, () =>
        run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } }),
      ).then(res => Boolean(res), () => false)
      return ok
    },
    [run, runLocked],
  )

  const command = useCallback(
    async (
      name:
        | 'wizard.cancel'
        | 'wizard.next'
        | 'wizard.back'
        | 'wizard.finish'
        | 'wizard.save-cards'
        | 'wizard.choose-folder'
        | 'wizard.add-step'
        | 'wizard.redraft'
        | 'wizard.confirm-public'
        | 'wizard.build'
        | 'settings.check-diagnostics',
    ) => {
      setLocalError('')
      return runLocked(name, () => run({ command: name, payload: {} })).then(res => Boolean(res), () => false)
    },
    [run, runLocked],
  )

  const action = (name: string) => wizard.actions.find(item => item.command === name)
  const nextAction = action('wizard.next')
  const backAction = action('wizard.back')
  const buildAction = action('wizard.build')
  const saveCardsAction = action('wizard.save-cards')
  const finishAction = action('wizard.finish')
  const confirmAction = action('wizard.confirm-public')
  const addAction = action('wizard.add-step')
  const redraftAction = action('wizard.redraft')

  const busy = wizard.busy || batchBusy || isPending('wizard.next') || isPending('wizard.build') || isPending('wizard.save-cards') || isPending('wizard.finish')
  const v3Tone: 'lit' | 'dim' = lightTheme === undefined
    ? (state.setup.lightTheme === false ? 'dim' : 'lit')
    : (lightTheme ? 'lit' : 'dim')

  const resolvedTop: LibraryProps['top'] = useMemo(
    () =>
      top ?? {
        onPage: page => {
          void run({ command: page === 'settings' ? 'nav.settings' : 'nav.library', payload: {} })
        },
        onTablets: () => {
          if (onOpenQr) onOpenQr()
          else void run({ command: 'tablet.toggle', payload: {} })
        },
        onLight: () => {
          void run({ command: 'settings.theme', payload: { lightTheme: !state.setup.lightTheme } })
        },
        onWindow: winCmd => {
          void run({ command: winCmd, payload: {} })
        },
      },
    [top, run, onOpenQr, state.setup.lightTheme],
  )

  const railNotes = useMemo(() => {
    const totalGroupPages = wizard.groups.reduce((sum, g) => sum + g.pageCount, 0)
    const folderNote = wizard.folderSelected ? (wizard.title || '已选目录') : undefined
    const sortNote = wizard.groups.length > 0 ? `${wizard.groups.length} 组` : undefined
    const readNote = totalGroupPages > 0 ? `${totalGroupPages} 页` : undefined
    const flowNote = wizard.flow.length > 0 ? `${wizard.flow.length} 环` : undefined
    const cutNote = hasCards ? `${cardGroups.length} 组卡` : undefined
    return [folderNote, sortNote, readNote, flowNote, cutNote] as const
  }, [wizard.folderSelected, wizard.title, wizard.groups, wizard.flow.length, hasCards, cardGroups.length])

  const handleRequestQuit = useCallback(() => {
    if (isDone && doneStage === 'shelved') {
      if (onShelf) onShelf()
      else void command('wizard.cancel')
      return
    }
    if (isFolder && !wizard.folderSelected) {
      void command('wizard.cancel')
      return
    }
    setQuitOpen(true)
  }, [isDone, doneStage, onShelf, command, isFolder, wizard.folderSelected])

  const handleConfirmQuit = useCallback(() => {
    setQuitOpen(false)
    void command('wizard.cancel')
  }, [command])

  // p16: 宿主原生拖放仅在通道可用时提供
  const handleFolderDrop = useMemo(() => {
    if (!adapter || typeof adapter.supportsHostDropObjects !== 'function' || !adapter.supportsHostDropObjects()) {
      return undefined
    }
    return (data: DataTransfer) => {
      const dropped = Array.from(data.files ?? [])
      if (dropped.length === 0) return
      setLocalError('')
      void adapter.dropImportFolder(dropped).catch(() => {
        setLocalError('拖放的文件夹无法读取，请改用「选文件夹」或「粘贴路径」。')
      })
    }
  }, [adapter])

  const handleFolderPath = useCallback(
    async (rawPath: string) => {
      const ok = await edit('folder-path', rawPath)
      if (!ok) {
        setLocalError('找不到这个文件夹，请核对路径后再试。')
      }
    },
    [edit],
  )

  // p19: 跨多格顺序连发 flow-move
  const handleMovePhase = useCallback(
    async (id: string, to: number) => {
      const from = Number(id)
      if (!Number.isInteger(from) || from === to || from < 0 || to < 0 || from >= wizard.flow.length || to >= wizard.flow.length) {
        return
      }
      const stepDir = to > from ? 1 : -1
      const direction = stepDir > 0 ? 'down' : 'up'
      const steps = Math.abs(to - from)
      setBatchBusy(true)
      setLocalError('')
      try {
        for (let k = 0; k < steps; k += 1) {
          const currentRow = from + k * stepDir
          const ok = await edit('flow-move', direction, currentRow)
          if (!ok) {
            setLocalError('调整环节顺序未完成，请重试。')
            return
          }
        }
        setActivePhaseId(String(to))
      } finally {
        setBatchBusy(false)
      }
    },
    [edit, wizard.flow.length],
  )

  const gi = Math.max(0, Math.min(groupIndex, Math.max(0, cardGroups.length - 1)))
  const activeCardGroup = cardGroups[gi]
  const si = Math.max(0, Math.min(sheetIndex, Math.max(0, (activeCardGroup?.sheets.length ?? 1) - 1)))
  const activeCardSheet = activeCardGroup?.sheets[si]

  // p20: 「对，全部这样切」批量套用，中途失败立刻停止并报告停在哪一组
  const handleApplyCutToAll = useCallback(async () => {
    if (!activeCardGroup || !activeCardSheet) {
      setDoneStage('give')
      return
    }
    setBatchBusy(true)
    setLocalError('')
    try {
      for (let gIdx = 0; gIdx < cardGroups.length; gIdx += 1) {
        const targetGroup = cardGroups[gIdx]
        if (gIdx !== gi && targetGroup.flipped !== activeCardGroup.flipped) {
          const ok = await edit('card-flip', String(activeCardGroup.flipped), gIdx, 0, 0)
          if (!ok) {
            setLocalError(`套用到「${targetGroup.name}」翻面设置失败，已停在这一组。`)
            setGroupIndex(gIdx)
            setSheetIndex(0)
            return
          }
        }
        for (let sIdx = 0; sIdx < targetGroup.sheets.length; sIdx += 1) {
          if (gIdx === gi && sIdx === si) continue
          const targetSheet = targetGroup.sheets[sIdx]
          if (targetSheet.rows !== activeCardSheet.rows) {
            const ok = await edit('card-rows', String(activeCardSheet.rows), gIdx, sIdx, 0)
            if (!ok) {
              setLocalError(`套用到「${targetGroup.name}」第 ${sIdx + 1} 版行数失败，已停在这一组。`)
              setGroupIndex(gIdx)
              setSheetIndex(sIdx)
              return
            }
          }
          if (targetSheet.columns !== activeCardSheet.columns) {
            const ok = await edit('card-columns', String(activeCardSheet.columns), gIdx, sIdx, 0)
            if (!ok) {
              setLocalError(`套用到「${targetGroup.name}」第 ${sIdx + 1} 版列数失败，已停在这一组。`)
              setGroupIndex(gIdx)
              setSheetIndex(sIdx)
              return
            }
          }
          if (targetSheet.hasFace && activeCardSheet.hasFace && targetSheet.mirrored !== activeCardSheet.mirrored) {
            const ok = await edit('card-mirror', String(activeCardSheet.mirrored), gIdx, sIdx, 0)
            if (!ok) {
              setLocalError(`套用到「${targetGroup.name}」第 ${sIdx + 1} 版镜像设置失败，已停在这一组。`)
              setGroupIndex(gIdx)
              setSheetIndex(sIdx)
              return
            }
          }
        }
      }
      setDoneStage('give')
    } finally {
      setBatchBusy(false)
    }
  }, [activeCardGroup, activeCardSheet, cardGroups, edit, gi, si])

  // p21: 「收入书架」先保存卡片，失败则留在 p21，成功才进 p22
  const handleSaveCardsAndShelve = useCallback(async () => {
    setLocalError('')
    if (!saveCardsAction?.enabled && !finishAction?.enabled) {
      setLocalError(wizard.status || '当前还不能收入书架，请先完成必要核对。')
      return
    }
    if (saveCardsAction?.enabled) {
      const ok = await command('wizard.save-cards')
      if (!ok) {
        setLocalError(wizard.status || '保存卡片设置失败，请重试。')
        return
      }
      setDoneStage('shelved')
      return
    }
    const ok = await command('wizard.finish')
    if (!ok) {
      setLocalError(wizard.status || '完成导入失败，请重试。')
    }
  }, [command, finishAction?.enabled, saveCardsAction?.enabled, wizard.status])

  const builtBookKey: PcPackageKey | null = useMemo(() => {
    if (!wizard.builtBook) return null
    return {
      packageId: wizard.builtBook.packageId,
      packageVersion: wizard.builtBook.packageVersion,
      identity: wizard.builtBook.identity,
    }
  }, [wizard.builtBook])

  const renderPage = () => {
    // p16: 选文件夹
    if (isFolder) {
      const rail: Rail = {
        notes: railNotes,
        busy,
        error: localError
          ? { text: localError }
          : isErrorStatus(wizard.status)
            ? { text: wizard.status }
            : undefined,
      }
      const lacking = wizard.preflight && wizard.preflight.status !== 'ok'
        ? {
            text: wizard.preflight.summary || wizard.preflight.detail || '读文字工具未就绪，请先检查配置。',
            actions: [
              {
                label: '去设置',
                onPress: () => {
                  if (onOpenSettings) onOpenSettings()
                  else void run({ command: 'nav.settings', payload: {} })
                },
              },
              {
                label: '重试',
                onPress: () => {
                  void command('settings.check-diagnostics')
                },
              },
            ],
          }
        : undefined

      return (
        <FolderStep
          rail={rail}
          picked={
            wizard.folderSelected
              ? {
                  name: wizard.title || '已选文件夹',
                  note: !isErrorStatus(wizard.status) && wizard.status ? wizard.status : undefined,
                }
              : undefined
          }
          onChoose={() => {
            void command('wizard.choose-folder')
          }}
          onDrop={handleFolderDrop}
          onPath={path => {
            void handleFolderPath(path)
          }}
          players={{
            options: [4, 5, 6],
            value: wizard.playerCount,
            onPick: count => {
              void edit('players', String(count))
            },
          }}
          lacking={lacking}
          resume={
            resume
              ? {
                  title: resume.title,
                  note: resume.note,
                  onPress: () => {
                    void run({ command: 'library.resume', payload: resume.key })
                  },
                }
              : undefined
          }
          onNext={
            nextAction?.enabled
              ? () => {
                  void command('wizard.next')
                }
              : undefined
          }
        />
      )
    }

    // p17: 归类
    if (isGroups) {
      const rawOptions = wizard.groups[0]?.options
      const kinds: readonly Choice[] = rawOptions && rawOptions.length > 0
        ? rawOptions.filter(opt => opt.value !== 'Unconfirmed' && opt.value !== 'Unknown').map(opt => ({ id: opt.value, label: opt.label }))
        : DEFAULT_SORT_KINDS
      const groups: readonly SortGroup[] = wizard.groups.map((group, idx) => ({
        id: String(idx),
        name: group.name,
        note: group.note ?? `${group.pageCount} 页`,
        image: group.imageUrl,
        kind: !group.kind || group.kind === 'Unconfirmed' || group.kind === 'Unknown' ? '' : group.kind,
      }))
      const rail: Rail = {
        notes: railNotes,
        busy,
        onBack: backAction?.enabled ? () => { void command('wizard.back') } : undefined,
        error: localError
          ? { text: localError }
          : isErrorStatus(wizard.status)
            ? { text: wizard.status }
            : undefined,
      }
      return (
        <SortStep
          rail={rail}
          groups={groups}
          kinds={kinds}
          onKind={(id, kind) => {
            void edit('group-kind', kind, Number(id))
          }}
          blank={
            wizard.hasBlankFiles
              ? {
                  text: '已确认空白页或纯插图文件可跳过',
                  ok: Boolean(wizard.blankFilesConfirmed),
                  onToggle: ok => {
                    void edit('blank-confirm', String(ok))
                  },
                }
              : undefined
          }
          onNext={() => {
            void command('wizard.next')
          }}
        />
      )
    }

    // p18: 读文字
    if (isExtracting) {
      const { done, total } = parseExtractionProgress(wizard)
      const previewPages = wizard.previewPages && wizard.previewPages.some(p => p.imageUrl)
        ? wizard.previewPages.map(p => ({
            id: p.id,
            label: p.label,
            image: p.imageUrl,
            now: p.now,
          }))
        : undefined
      const errText = localError
        || (wizard.failedPagesText
          ? `${wizard.status || '部分页面识别出错'}（${wizard.failedPagesText}）`
          : isErrorStatus(wizard.status)
            ? wizard.status
            : '')
      const rail: Rail = {
        notes: railNotes,
        busy: false,
        error: errText
          ? {
              text: errText,
              onRetry: () => {
                void command('wizard.next')
              },
            }
          : undefined,
      }
      return (
        <ReadStep
          rail={rail}
          done={done}
          total={total}
          pages={previewPages}
          onBackground={onBackground}
          onStop={() => {
            void command('wizard.cancel')
          }}
        />
      )
    }

    // p19: 核对流程
    if (isFlow) {
      const rawFlowOptions = wizard.flow[0]?.options
      const flowKinds: readonly Choice[] = rawFlowOptions && rawFlowOptions.length > 0
        ? rawFlowOptions.map(opt => ({ id: opt.value, label: opt.label }))
        : DEFAULT_FLOW_KINDS
      const phases: readonly Phase[] = wizard.flow.map((f, idx) => ({
        id: String(idx),
        title: f.title,
        kind: resolveFlowKindId(f.kind, f.options ?? rawFlowOptions),
        hint: f.hint,
        conditions: f.conditions ?? '',
        doubt: f.conditionsRemoved
          ? { text: '这一环的条件曾被删掉，请补写或修改一次以确认。' }
          : !f.editable
            ? { text: '这一环含剧透提示已被隐藏，请删掉后重新加一环。' }
            : undefined,
        locked: !f.editable,
        materials: f.materials?.map(m => ({ label: m.label, on: m.checked })),
        canDelete: f.canDelete ?? true,
      }))

      const extras: { label: string; note?: string; onOpen: () => void }[] = []
      if (wizard.rolePosters && wizard.rolePosters.length > 0) {
        const assigned = wizard.rolePosters.filter(p => Boolean(p.assignedRoleId)).length
        extras.push({
          label: '角色海报',
          note: `已配 ${assigned}/${wizard.rolePosters.length}`,
          onOpen: () => {
            setSheetError('')
            setActiveSheet('posters')
          },
        })
      }
      if (wizard.bgmReview) {
        extras.push({
          label: '背景音乐',
          note: `${wizard.bgmReview.tracks.length} 首`,
          onOpen: () => {
            setSheetError('')
            setActiveSheet('bgm')
          },
        })
      }
      if (wizard.layers && wizard.layers.length > 0) {
        extras.push({
          label: '公开材料审核',
          note: wizard.publicLayerReviewConfirmed ? '已确认' : '待确认',
          onOpen: () => {
            setSheetError('')
            setActiveSheet('layers')
          },
        })
      }
      if (wizard.hasBlankFiles) {
        extras.push({
          label: '空白文件确认',
          note: wizard.blankFilesConfirmed ? '已确认' : '待确认',
          onOpen: () => {
            setSheetError('')
            setActiveSheet('blank')
          },
        })
      }

      const activeIdx = activePhaseId !== null ? Number(activePhaseId) : 0
      const activeFlow = wizard.flow[activeIdx] ?? wizard.flow[0]
      const canRedraft = Boolean((wizard.draftPages && wizard.draftPages.length > 0) || redraftAction?.enabled)
      const source = activeFlow
        ? {
            image: activeFlow.sourceImageUrl ?? null,
            label: activeFlow.sourceRef || '手册依据页',
            onRedraft: canRedraft
              ? () => {
                  setSheetError('')
                  setActiveSheet('redraft')
                }
              : undefined,
          }
        : undefined

      let blocked: string | undefined
      if (!buildAction?.enabled) {
        if (wizard.hasBlankFiles && !wizard.blankFilesConfirmed) {
          blocked = '还有空白或纯插图文件未确认，请先在右侧「空白文件确认」里确认。'
        } else if (wizard.layers && wizard.layers.length > 0 && !wizard.publicLayerReviewConfirmed) {
          blocked = '公开材料还没确认，请先在右侧「公开材料审核」里确认。'
        } else if (wizard.flow.some(f => !f.editable)) {
          blocked = '还有带剧透的隐藏环节未处理，请删掉后重新加一环。'
        } else if (wizard.flow.some(f => f.conditionsRemoved)) {
          blocked = '有环节的条件曾被删掉，请补写或修改一次以确认。'
        } else if (wizard.flow.some(f => f.materials && f.materials.length > 0 && resolveFlowKindId(f.kind, f.options) === 'Search' && !f.materials.some(m => m.checked))) {
          blocked = '有搜证环节还没勾上要发的线索。'
        } else if (wizard.status) {
          blocked = wizard.status
        }
      }

      const rail: Rail = {
        notes: railNotes,
        busy,
        onBack: backAction?.enabled ? () => { void command('wizard.back') } : undefined,
        error: localError
          ? { text: localError }
          : isErrorStatus(wizard.status)
            ? { text: wizard.status }
            : undefined,
        extras: extras.length > 0 ? extras : undefined,
      }

      return (
        <FlowStep
          rail={rail}
          phases={phases}
          kinds={flowKinds}
          at={activePhaseId}
          onAt={setActivePhaseId}
          onEdit={(id, field, value) => {
            const opMap = {
              title: 'flow-title',
              kind: 'flow-kind',
              hint: 'flow-hint',
              conditions: 'flow-conditions',
            } as const
            void edit(opMap[field], value, Number(id))
          }}
          onMaterial={(id, index, on) => {
            void edit('flow-material', String(on), Number(id), index)
          }}
          onMove={(id, to) => {
            void handleMovePhase(id, to)
          }}
          onDelete={id => {
            void edit('flow-delete', '', Number(id))
          }}
          onAdd={
            addAction?.enabled
              ? () => {
                  void command('wizard.add-step')
                }
              : undefined
          }
          source={source}
          blocked={blocked}
          onNext={() => {
            void command('wizard.build')
          }}
        />
      )
    }

    // p20: 卡片裁切
    if (isDone && hasCards && doneStage === 'cut' && activeCardGroup && activeCardSheet) {
      const cutSheet: CutSheet = {
        name: activeCardGroup.name,
        image: activeCardSheet.imageUrl ?? null,
        rows: activeCardSheet.rows,
        columns: activeCardSheet.columns,
        mirrored: activeCardSheet.mirrored,
        flipped: activeCardGroup.flipped,
        canMirror: activeCardSheet.hasFace,
        cells: activeCardSheet.cells.map(c => ({ name: c.label, on: c.present })),
      }
      const cardCount = activeCardSheet.cells.filter(c => c.present).length
      const rail: Rail = {
        notes: railNotes,
        busy,
        error: localError
          ? { text: localError }
          : isErrorStatus(wizard.status)
            ? { text: wizard.status }
            : undefined,
      }
      return (
        <CutStep
          rail={rail}
          sheet={cutSheet}
          sheets={activeCardGroup.sheets.map(s => s.name)}
          at={si}
          onAt={setSheetIndex}
          note={`本版 ${cardCount} 张卡，共 ${cardGroups.length} 组。点格子可标为空格。`}
          onChange={change => {
            if (typeof change.rows === 'number') void edit('card-rows', String(change.rows), gi, si, 0)
            if (typeof change.columns === 'number') void edit('card-columns', String(change.columns), gi, si, 0)
            if (typeof change.mirrored === 'boolean') void edit('card-mirror', String(change.mirrored), gi, si, 0)
            if (typeof change.flipped === 'boolean') void edit('card-flip', String(change.flipped), gi, 0, 0)
          }}
          onCell={(index, on) => {
            void edit('card-present', String(on), gi, si, index)
          }}
          onNextGroup={
            gi < cardGroups.length - 1
              ? () => {
                  setGroupIndex(gi + 1)
                  setSheetIndex(0)
                }
              : () => {
                  setDoneStage('give')
                }
          }
          onAll={() => {
            void handleApplyCutToAll()
          }}
        />
      )
    }

    // p21: 分给谁
    if (isDone && hasCards && doneStage === 'give' && activeCardGroup) {
      const giveCards: GiveCard[] = activeCardGroup.sheets.flatMap((s, sIdx) =>
        s.cells
          .map((c, cIdx) => ({
            id: `${sIdx}:${cIdx}`,
            name: `${s.name} ${c.label}`,
            image: c.imageUrl ?? null,
            present: c.present,
            owner: !c.recipient || c.recipient === UNASSIGNED_ROLE ? null : c.recipient,
          }))
          .filter(c => c.present)
          .map(({ id, name, image, owner }) => ({ id, name, image, owner })),
      )
      const people = (activeCardGroup.roles ?? [])
        .filter(role => role && role !== UNASSIGNED_ROLE)
        .map(role => ({ id: role, name: role, face: null as string | null }))
      const rail: Rail = {
        notes: railNotes,
        busy,
        onBack: () => setDoneStage('cut'),
        error: localError
          ? { text: localError }
          : isErrorStatus(wizard.status)
            ? { text: wizard.status }
            : undefined,
      }
      return (
        <GiveStep
          rail={rail}
          cards={giveCards}
          people={people}
          groups={cardGroups.map((g, idx) => ({ id: String(idx), label: g.name }))}
          group={String(gi)}
          onGroup={id => setGroupIndex(Number(id))}
          own={activeCardGroup.requiresGrant}
          onOwn={next => {
            void edit('card-grant', String(next), gi)
          }}
          onGive={(cardId, person) => {
            const [sIdxStr, cIdxStr] = cardId.split(':')
            void edit('card-recipient', person ?? UNASSIGNED_ROLE, gi, Number(sIdxStr), Number(cIdxStr))
          }}
          onNext={() => {
            void handleSaveCardsAndShelve()
          }}
        />
      )
    }

    // p22: 收好了
    const built = wizard.builtBook
    const book: Book = built
      ? {
          id: built.packageId,
          title: built.title,
          players: built.playerCount,
          cover: built.coverUrl,
          tone: built.tone,
        }
      : {
          id: wizard.title || 'built',
          title: wizard.title || '新剧本',
          players: wizard.playerCount,
          cover: null,
        }
    const lacks: readonly string[] = built
      ? built.lacks
      : !finishAction?.enabled && wizard.readiness
        ? [wizard.readiness]
        : []
    const canStart = (built ? built.canStart : Boolean(finishAction?.enabled)) && lacks.length === 0
    const note = built?.note || wizard.readiness || `${book.players} 人本，已经放进书架。`

    return (
      <Shelved
        book={book}
        note={note}
        lacks={lacks.length > 0 ? lacks : undefined}
        busy={busy}
        onStart={
          canStart
            ? () => {
                if (finishAction?.enabled) {
                  void command('wizard.finish')
                } else if (builtBookKey) {
                  void run({ command: 'library.open', payload: builtBookKey })
                }
              }
            : undefined
        }
        onLook={() => {
          if (onLook) onLook(builtBookKey)
          else void command('wizard.cancel')
        }}
        onShelf={() => {
          if (onShelf) onShelf()
          else void command('wizard.cancel')
        }}
      />
    )
  }

  const renderMatchSheet = () => {
    if (!activeSheet) return null
    if (activeSheet === 'posters' && wizard.rolePosters) {
      return (
        <MatchSheet
          title="角色海报归谁"
          none="不分配角色"
          busy={busy}
          error={sheetError || undefined}
          rows={wizard.rolePosters.map((poster, idx) => ({
            id: String(idx),
            label: poster.fileName,
            image: poster.imageUrl ?? null,
            value: poster.assignedRoleId ?? '',
            options: poster.roleOptions.map(role => ({ id: role, label: role })),
          }))}
          onPick={(id, value) => {
            void edit('role-poster', value, Number(id)).then(ok => {
              if (!ok) setSheetError('保存角色海报分配失败，请重试。')
              else setSheetError('')
            })
          }}
          onClose={() => setActiveSheet(null)}
        />
      )
    }

    if (activeSheet === 'bgm' && wizard.bgmReview) {
      const bgm = wizard.bgmReview
      return (
        <MatchSheet
          title="背景音乐配对"
          none="未配音频"
          busy={busy}
          error={sheetError || undefined}
          rows={bgm.tracks.map(track => ({
            id: String(track.order),
            label: track.artist ? `${track.title} · ${track.artist}` : track.title,
            value: track.matchedAudioPath ?? '',
            options: bgm.audioOptions.map(audio => ({ id: audio, label: audio })),
          }))}
          texts={[
            {
              label: '歌单识别文字',
              value: bgm.tracklistOcrText ?? '',
              onSave: value => {
                void edit('bgm-tracklist-ocr', value).then(ok => {
                  if (!ok) setSheetError('保存歌单文字失败（内容可能过长）。')
                  else setSheetError('')
                })
              },
            },
            {
              label: '用法说明识别文字',
              value: bgm.usageOcrText ?? '',
              onSave: value => {
                void edit('bgm-usage-ocr', value).then(ok => {
                  if (!ok) setSheetError('保存用法说明失败（内容可能过长）。')
                  else setSheetError('')
                })
              },
            },
          ]}
          onPick={(id, value) => {
            void edit('bgm-track-audio', value, Number(id)).then(ok => {
              if (!ok) setSheetError('保存音频配对失败，请重试。')
              else setSheetError('')
            })
          }}
          onClose={() => setActiveSheet(null)}
        />
      )
    }

    if (activeSheet === 'layers' && wizard.layers) {
      return (
        <MatchSheet
          title="公开材料审核"
          busy={busy}
          error={sheetError || undefined}
          rows={wizard.layers.map((layer, idx) => ({
            id: String(idx),
            label: layer.label,
            value: layer.value,
            options: layer.options.map(opt => ({ id: opt, label: opt })),
          }))}
          onPick={(id, value) => {
            void edit('layer', value, Number(id)).then(ok => {
              if (!ok) setSheetError('更新公开层失败，请重试。')
              else setSheetError('')
            })
          }}
          action={{
            label: wizard.publicLayerReviewConfirmed ? '已确认公开材料' : '确认公开材料审核',
            disabled: Boolean(wizard.publicLayerReviewConfirmed) || !confirmAction?.enabled,
            onPress: () => {
              void command('wizard.confirm-public').then(ok => {
                if (ok) setActiveSheet(null)
                else setSheetError('确认公开材料失败，请重试。')
              })
            },
          }}
          onClose={() => setActiveSheet(null)}
        />
      )
    }

    if (activeSheet === 'redraft') {
      const draftPages = wizard.draftPages ?? []
      return (
        <MatchSheet
          title="选依据页重新认流程"
          busy={busy}
          error={sheetError || undefined}
          rows={draftPages.map((page, idx) => ({
            id: String(idx),
            label: page.label,
            value: page.checked ? 'true' : 'false',
            options: [
              { id: 'true', label: '纳入起草' },
              { id: 'false', label: '不纳入' },
            ],
          }))}
          onPick={(id, value) => {
            void edit('draft-page', value, Number(id)).then(ok => {
              if (!ok) setSheetError('更新依据页失败，请重试。')
              else setSheetError('')
            })
          }}
          action={{
            label: '按选页重新认一遍',
            disabled: !redraftAction?.enabled,
            onPress: () => {
              void command('wizard.redraft').then(ok => {
                if (ok) setActiveSheet(null)
                else setSheetError('重新识别流程失败，请重试。')
              })
            },
          }}
          onClose={() => setActiveSheet(null)}
        />
      )
    }

    if (activeSheet === 'blank') {
      return (
        <MatchSheet
          title="空白或纯插图文件确认"
          busy={busy}
          error={sheetError || undefined}
          rows={[
            {
              id: '0',
              label: '确认这些没识别出文字的文件可以跳过',
              value: wizard.blankFilesConfirmed ? 'true' : 'false',
              options: [
                { id: 'true', label: '已确认跳过' },
                { id: 'false', label: '未确认' },
              ],
            },
          ]}
          onPick={(itemId, value) => {
            if (!itemId) return
            void edit('blank-confirm', value).then(ok => {
              if (ok && value === 'true') setActiveSheet(null)
              else if (!ok) setSheetError('保存确认状态失败，请重试。')
            })
          }}
          onClose={() => setActiveSheet(null)}
        />
      )
    }

    return null
  }

  return (
    <Library
      tone={v3Tone}
      top={resolvedTop}
      books={NO_BOOKS}
      picked=""
      onPick={() => {}}
      people={wizard.playerCount}
      onPeople={() => {}}
      actions={[]}
      all={{ open: false, onToggle: () => {} }}
      onImport={() => {}}
      page={renderPage()}
      onBack={handleRequestQuit}
      backLabel={isDone && doneStage === 'shelved' ? '回书架' : '不导了'}
    >
      {quitOpen && (
        <QuitSheet
          note={
            isExtracting
              ? '现在停下来，已经读完的页会留在缓存里，下次接着来。'
              : '退出后未保存的改动不会生效，原文件夹里的文件不会动。'
          }
          onStay={() => setQuitOpen(false)}
          onQuit={handleConfirmQuit}
        />
      )}
      {renderMatchSheet()}
    </Library>
  )
}
