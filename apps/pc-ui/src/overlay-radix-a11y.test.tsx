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
  it('bgm-popover supports keyboard open, arrow/Home/End navigation, selection, Escape, and focus restoration inside OverlayRootProvider', async () => {
    const { commands } = renderWithMockAdapter(makeHostSnapshot())
    const appRoot = screen.getByTestId('production-app')
    fireEvent.click(screen.getByRole('button', { name: '曲目' }))
    const toggle = screen.getByTestId('bgm-list-toggle')

    toggle.focus()
    fireEvent.keyDown(toggle, { key: 'Enter' })

    const menu = screen.getByTestId('bgm-popover')
    expect(menu).toHaveAttribute('role', 'menu')
    expect(menu).toHaveAttribute('aria-label', '本剧曲库')
    expect(appRoot.contains(menu)).toBe(true)

    const items = within(menu).getAllByRole('menuitemradio')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveAttribute('aria-checked', 'true')

    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))

    // ArrowDown, End, Home, ArrowUp navigation
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    await waitFor(() => expect(items[2]).toHaveFocus())
    fireEvent.keyDown(items[2], { key: 'ArrowUp' })
    await waitFor(() => expect(items[1]).toHaveFocus())
    fireEvent.keyDown(items[1], { key: 'Home' })
    await waitFor(() => expect(items[0]).toHaveFocus())
    fireEvent.keyDown(items[0], { key: 'ArrowDown' })
    await waitFor(() => expect(items[1]).toHaveFocus())

    // Escape closes menu and restores focus to bgm-list-toggle
    fireEvent.keyDown(items[1], { key: 'Escape' })
    expect(screen.queryByTestId('bgm-popover')).toBeNull()
    await waitFor(() => expect(toggle).toHaveFocus())

    // Reopen with Space, select track with Enter, and restore focus to bgm-list-toggle
    fireEvent.keyDown(toggle, { key: ' ' })
    const reopened = screen.getByTestId('bgm-popover')
    const reopenedItems = within(reopened).getAllByRole('menuitemradio')
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    await waitFor(() => expect(reopenedItems[2]).toHaveFocus())
    fireEvent.click(reopenedItems[2])

    expect(commands).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-3' } })
    expect(screen.queryByTestId('bgm-popover')).toBeNull()
    await waitFor(() => expect(toggle).toHaveFocus())
  })

  it('ProductionWizardP2 category menu supports keyboard navigation, Escape focus return, and restores focus after reclassifying a group', async () => {
    const { commands } = renderWithMockAdapter(makeWizardGroupsSnapshot())
    const appRoot = screen.getByTestId('production-app')
    const groupBtn = screen.getByRole('button', { name: /未命名 07\.pdf/ })

    groupBtn.focus()
    fireEvent.keyDown(groupBtn, { key: 'Enter' })

    const menu = screen.getByRole('menu', { name: /未命名 07\.pdf/ })
    expect(appRoot.contains(menu)).toBe(true)

    const items = within(menu).getAllByRole('menuitemradio')
    expect(items).toHaveLength(4)
    expect(items[3]).toHaveAttribute('aria-checked', 'true')

    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))

    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    await waitFor(() => expect(items[0]).toHaveFocus())
    fireEvent.keyDown(items[0], { key: 'ArrowDown' })
    await waitFor(() => expect(items[1]).toHaveFocus())

    // Escape closes menu and restores focus to triggering group button
    fireEvent.keyDown(items[1], { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: /未命名 07\.pdf/ })).toBeNull()
    await waitFor(() => expect(groupBtn).toHaveFocus())

    // Reopen, select 线索卡, and verify focus returns to the reclassified group button
    fireEvent.keyDown(groupBtn, { key: 'ArrowDown' })
    const reopened = screen.getByRole('menu', { name: /未命名 07\.pdf/ })
    fireEvent.click(within(reopened).getByRole('menuitemradio', { name: '线索卡' }))

    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'group-kind', value: 'Clue', row: 0, column: 0, cell: 0 },
      })
      const movedGroupBtn = screen.getByRole('button', { name: /未命名 07\.pdf/ })
      expect(movedGroupBtn).toHaveFocus()
    })
  })

  it('.cat phase directory and nested catalog-jump dialogs handle focus entry, nested Escape, and trigger focus restoration', async () => {
    renderWithMockAdapter(makeHostSnapshot())
    const appRoot = screen.getByTestId('production-app')
    const pill = screen.getByRole('button', { name: '全部环节目录' })

    pill.focus()
    fireEvent.click(pill)

    const catalog = screen.getByTestId('catalog')
    expect(catalog).toHaveAttribute('role', 'dialog')
    expect(catalog).not.toHaveAttribute('aria-modal', 'true')
    expect(catalog).toHaveAccessibleName('全部环节目录')
    expect(appRoot.contains(catalog)).toBe(true)
    await waitFor(() => expect(catalog.contains(document.activeElement)).toBe(true))

    const phaseItems = within(catalog).getAllByTestId('phase-directory-item')
    expect(phaseItems).toHaveLength(3)

    // Click phase 2 to open nested catalog-jump modal dialog
    fireEvent.click(phaseItems[1])
    const jumpDialog = screen.getByTestId('catalog-jump')
    expect(jumpDialog).toHaveAttribute('role', 'dialog')
    expect(jumpDialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByTestId('catalog-jump-title')).toHaveTextContent('第 02 环')
    expect(screen.getByTestId('catalog-jump-hint')).toHaveTextContent('仅支持预览')

    const cancelBtn = screen.getByTestId('catalog-jump-cancel')
    await waitFor(() => expect(cancelBtn).toHaveFocus())

    // First Escape closes ONLY catalog-jump and restores focus to triggering phase-directory-item
    fireEvent.keyDown(cancelBtn, { key: 'Escape' })
    expect(screen.queryByTestId('catalog-jump')).toBeNull()
    expect(screen.getByTestId('catalog')).toBeVisible()
    await waitFor(() => expect(phaseItems[1]).toHaveFocus())

    // Reopen and close via cancel button, verifying focus restoration again
    fireEvent.click(phaseItems[1])
    const cancelBtn2 = screen.getByTestId('catalog-jump-cancel')
    await waitFor(() => expect(cancelBtn2).toHaveFocus())
    fireEvent.click(cancelBtn2)
    expect(screen.queryByTestId('catalog-jump')).toBeNull()
    await waitFor(() => expect(phaseItems[1]).toHaveFocus())

    // Second Escape closes .cat and restores focus to catalog-pill
    fireEvent.keyDown(phaseItems[1], { key: 'Escape' })
    expect(screen.queryByTestId('catalog')).toBeNull()
    await waitFor(() => expect(pill).toHaveFocus())
  })
})
