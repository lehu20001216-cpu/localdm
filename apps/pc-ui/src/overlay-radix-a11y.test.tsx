import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

function makeHostSnapshot(): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'sess-radix-a11y',
      revision: 1,
      state: 'Playing',
      label: '进行中',
      title: '迷雾山庄',
      phaseTitle: '开场读本',
      guidance: '请各位先阅读开场线索。',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '第一幕 · 开场读本', isCurrent: true, isPast: false, status: '进行中' },
        { number: 2, title: '第一轮搜证', isCurrent: false, isPast: false, status: '未开始' },
        { number: 3, title: '终幕 · 真相揭晓', isCurrent: false, isPast: false, status: '未开始' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.advance', label: '进入第一轮搜证', enabled: true }],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: false,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '上下文 20%',
      pendingCorrection: null,
      messages: [],
      actions: [],
      currentBgmId: 'bgm-1',
      currentBgmName: '雨夜低语',
      bgmPaused: false,
      bgmMuted: false,
      bgmVolume: 80,
      canToggleBgmMute: true,
      bgmTracks: [
        { id: 'bgm-1', title: '雨夜低语', phaseTitle: '第一幕' },
        { id: 'bgm-2', title: '钟楼回响', phaseTitle: '第二幕' },
        { id: 'bgm-3', title: '真相揭晓', phaseTitle: '终幕' },
      ],
    },
    setup: {
      modelId: 'sonnet',
      voiceId: '',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'sonnet', provider: 'Claude CLI', label: 'Sonnet', availability: 'Available' }],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function makeWizardGroupsSnapshot(): PcShellSnapshot {
  return {
    page: 'wizard',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'None', label: '', title: '', phaseTitle: '',
      guidance: '', status: '', statusIsSuccess: true, phases: [], conditions: [], pendingMaterials: [],
      releasedMaterials: [], revealedText: null, restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '', pendingCorrection: null,
      messages: [], actions: [],
    },
    setup: {
      modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: {
      step: 'Groups',
      label: '分清材料',
      folderSelected: true,
      title: '迷雾山庄',
      playerCount: 6,
      status: '',
      progress: '',
      readiness: '',
      busy: false,
      groups: [
        {
          name: '未命名 07.pdf',
          pageCount: 2,
          kind: 'Unknown',
          options: [
            { value: 'Role', label: '角色本' },
            { value: 'Clue', label: '线索卡' },
            { value: 'Handbook', label: '流程手册' },
            { value: 'Unknown', label: '未归类' },
          ],
        },
      ],
      flow: [],
      actions: [
        { command: 'wizard.back', label: '上一步', enabled: true },
        { command: 'wizard.next', label: '下一步', enabled: false },
        { command: 'wizard.cancel', label: '取消导入', enabled: true },
      ],
    },
    tablet: null,
  }
}

function renderWithMockAdapter(initial: PcShellSnapshot) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const commands: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => snapshot,
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      if (request.command === 'wizard.edit' && snapshot.wizard) {
        const { operation, value, row } = request.payload
        const nextWizard = structuredClone(snapshot.wizard)
        if (operation === 'group-kind' && nextWizard.groups[row]) {
          nextWizard.groups[row].kind = value
        }
        snapshot = { ...snapshot, wizard: nextWizard }
        listeners.forEach(listener => listener())
      }
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { commands }
}

describe('Radix UI overlay keyboard navigation, focus management, and ARIA structure', () => {
  it('MusicPanel supports opening, selecting track, and Escape dismiss inside production-app', async () => {
    const { commands } = renderWithMockAdapter(makeHostSnapshot())
    const appRoot = screen.getByTestId('production-app')
    const trigger = screen.getByRole('button', { name: '曲目' })
    fireEvent.click(trigger)

    const panel = screen.getByRole('dialog', { name: '曲目' })
    expect(appRoot.contains(panel)).toBe(true)

    const track1 = within(panel).getAllByRole('listitem')[0]
    expect(track1).toHaveAttribute('aria-current', 'true')
    expect(track1).toHaveTextContent('雨夜低语')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '曲目' })).toBeNull()

    fireEvent.click(trigger)
    const reopened = screen.getByRole('dialog', { name: '曲目' })
    fireEvent.click(within(reopened).getByRole('button', { name: /真相揭晓/ }))
    expect(commands).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-3' } })
  })

  it('ProductionWizardP2 SortStep radiogroup reclassifies group and QuitSheet modal supports Escape dismiss inside production-app', async () => {
    const { commands } = renderWithMockAdapter(makeWizardGroupsSnapshot())
    const appRoot = screen.getByTestId('production-app')

    // 未归类材料展示在 SortStep 的问句队列中
    expect(screen.getByText('未命名 07.pdf')).toBeTruthy()
    const clueBtn = screen.getByRole('button', { name: '线索卡' })
    fireEvent.click(clueBtn)

    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'group-kind', value: 'Clue', row: 0, column: 0, cell: 0 },
      })
    })

    // 点击顶栏「不导了」弹出 QuitSheet 模态框，Escape 关闭
    fireEvent.click(screen.getByRole('button', { name: '不导了' }))
    const quitDialog = screen.getByRole('dialog', { name: '不导了' })
    expect(quitDialog).toHaveAttribute('aria-modal', 'true')
    expect(appRoot.contains(quitDialog)).toBe(true)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '不导了' })).toBeNull()
  })

  it('PhaseIndex modal dialog opens from 全部环节目录, shows phases, and closes on Escape', async () => {
    renderWithMockAdapter(makeHostSnapshot())
    const appRoot = screen.getByTestId('production-app')
    const pill = screen.getByRole('button', { name: '全部环节目录' })

    pill.focus()
    fireEvent.click(pill)

    const catalog = screen.getByRole('dialog', { name: '全部环节' })
    expect(catalog).toHaveAttribute('aria-modal', 'true')
    expect(appRoot.contains(catalog)).toBe(true)

    const phase2Btn = within(catalog).getAllByRole('button', { name: /第一轮搜证/ })[0]
    fireEvent.click(phase2Btn)
    expect(catalog).toHaveTextContent('第一轮搜证')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '全部环节' })).toBeNull()
  })
})
