import { useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './styles/p2.css'
import { ProductionWizardP2 } from './ProductionWizardP2'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

const query = new URLSearchParams(location.search)
const scene = query.get('scene') ?? 'Folder'
const lightTheme = query.get('theme') === 'day'
const categories = [
  { value: 'Unknown', label: '未归类' },
  { value: 'Role', label: '角色本' },
  { value: 'Clue', label: '线索卡' },
  { value: 'Handbook', label: '流程手册' },
]
const groups = [
  { name: '角色本 · 1-3号位.pdf', pageCount: 12, kind: 'Role', options: categories },
  { name: '角色本 · 4-6号位.pdf', pageCount: 12, kind: 'Role', options: categories },
  { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: categories },
  { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: categories },
  { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: categories },
]
const folderFiles = [
  { name: '角色本 · 全六位.pdf', pageCount: 24, kind: 'Role', options: categories },
  { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: categories },
  { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: categories },
  { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: categories },
]
const flowTitles = ['阅读剧本', '开场陈述', '集中讨论', '第一轮搜证', '投票揭秘']
const flowKinds = ['阅读', '陈述', '讨论', '搜证', '投票']
const flow = flowTitles.map((title, index) => ({
  title, kind: flowKinds[index], hint: '按组织者手册说明进行。', editable: true,
  conditions: '', conditionsRemoved: false, canDelete: true,
  options: flowKinds.map(label => ({ value: label, label })),
  materials: [],
}))
const roles = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位']
const cardCells = Array.from({ length: 6 }, (_, index) => ({
  label: `线索 ${String(index + 1).padStart(2, '0')}`,
  present: true,
  recipient: index < 2 ? '' : roles[index],
}))
const initialStep = scene === 'Groups' ? 'Groups' : scene === 'Flow' ? 'Flow' : scene === 'Done' || scene === 'Assign' ? 'Done' : 'Folder'
const initialDonePane = scene === 'Assign' ? 'assign' : 'layout'
let state: PcShellSnapshot = {
  page: 'wizard',
  session: { hasSession: false, sessionId: null, revision: 1, state: 'None', label: '', title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true, phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null, restartWarning: null, actions: [] },
  host: { isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false, isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [] },
  setup: { modelId: '', voiceId: '', autoRead: false, lightTheme, zoom: 1, contextTokens: 32768, busy: false, discovering: false, status: '', models: [], voices: [] },
  wizard: {
    step: initialStep, label: initialStep, folderSelected: scene !== 'Folder', title: '示例剧目一', playerCount: 6,
    status: '', progress: '', readiness: '', busy: false,
    groups: scene === 'Folder' ? [] : groups.map(group => ({ ...group })),
    flow: flow.map(phase => ({ ...phase })), actions: [
      { command: 'wizard.choose-folder', label: '选择目录', enabled: initialStep === 'Folder' },
      { command: 'wizard.back', label: '上一步', enabled: initialStep !== 'Folder' },
      { command: 'wizard.next', label: '下一步', enabled: true },
      { command: 'wizard.cancel', label: '取消导入', enabled: true },
      { command: 'wizard.finish', label: '完成导入', enabled: true },
    ],
    draftPages: [1, 2, 3, 4, 5].map(page => ({ label: `第 ${page} 页`, checked: page === 2 })),
    cards: [{ name: '线索卡 第一轮', requiresGrant: true, flipped: false, roles, sheets: [{ name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true, cells: cardCells }] }],
  },
  tablet: null,
}
const listeners = new Set<() => void>()
const adapter = {
  getShellState: () => state,
  subscribeShell: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
  readShellState: async () => state,
  dispose: () => {},
  command: async (request: PcActionRequest) => {
    console.log('command', request.command, request.command === 'wizard.edit' ? request.payload : '')
    if (request.command === 'settings.theme') {
      state.setup.lightTheme = request.payload.lightTheme
      document.documentElement.dataset.theme = request.payload.lightTheme ? 'light' : 'dark'
    }
    if (request.command === 'wizard.choose-folder' && state.wizard) {
      state.wizard.folderSelected = true
      state.wizard.groups = folderFiles.map(group => ({ ...group }))
      const next = state.wizard.actions.find(action => action.command === 'wizard.next')
      if (next) next.enabled = true
    }
    if (request.command === 'wizard.edit' && state.wizard) {
      const { operation, value, row, column, cell } = request.payload
      if (operation === 'players') state.wizard.playerCount = Number(value)
      if (operation === 'group-kind') state.wizard.groups[row].kind = value
      if (operation === 'flow-move') {
        const [phase] = state.wizard.flow.splice(row, 1)
        state.wizard.flow.splice(row + (value === 'down' ? 1 : -1), 0, phase)
      }
      if (operation === 'flow-title' && state.wizard.flow[row]) state.wizard.flow[row].title = value
      if (operation === 'flow-kind' && state.wizard.flow[row]) state.wizard.flow[row].kind = value
      if (operation === 'card-rows' && state.wizard.cards?.[row]?.sheets[column]) state.wizard.cards[row].sheets[column].rows = Number(value)
      if (operation === 'card-columns' && state.wizard.cards?.[row]?.sheets[column]) state.wizard.cards[row].sheets[column].columns = Number(value)
      if (operation === 'card-mirror' && state.wizard.cards?.[row]?.sheets[column]) state.wizard.cards[row].sheets[column].mirrored = value === 'true'
      if (operation === 'card-recipient' && state.wizard.cards?.[row]?.sheets[column]?.cells[cell]) state.wizard.cards[row].sheets[column].cells[cell].recipient = value
    }
    state = {
      ...state,
      setup: { ...state.setup },
      wizard: state.wizard ? { ...state.wizard, actions: [...state.wizard.actions], groups: [...state.wizard.groups], flow: [...state.wizard.flow], cards: state.wizard.cards?.map(card => ({ ...card, sheets: card.sheets.map(sheet => ({ ...sheet, cells: sheet.cells.map(cell => ({ ...cell })) })) })) } : null,
    }
    listeners.forEach(listener => listener())
    return { accepted: true, command: request.command }
  },
} as unknown as WebView2Adapter

document.documentElement.dataset.theme = lightTheme ? 'light' : 'dark'
function Preview() {
  const current = useSyncExternalStore(adapter.subscribeShell, adapter.getShellState, adapter.getShellState)
  if (!current) return null
  return (
    <div className="p2-stage">
      <ProductionWizardP2 state={current} initialDonePane={initialDonePane} run={request => adapter.command(request).then(result => result.accepted)} />
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Preview />)
