import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { isShellSnapshot, type PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => cleanup())

function makeSnapshot(patch: Partial<PcShellSnapshot['session']> = {}): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 's-guidance',
      revision: 1,
      state: 'Playing',
      label: '进行中',
      title: '合成剧本',
      phaseTitle: '第二环',
      guidance: '查看新线索',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '第一环', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '第二环', isCurrent: true, isPast: false, status: '进行中' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: ['2.线索/上 10/甲组', '2.线索/下 20/乙组'],
      revealedText: null,
      restartWarning: null,
      actions: [],
      ...patch,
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
      contextUsage: '',
      pendingCorrection: null,
      messages: [{ id: 'm1', author: '主持', text: '继续。', speechState: 'Ready', speechNote: '', canReplay: false }],
      actions: [],
    },
    setup: {
      modelId: 'test-model',
      voiceId: '',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function adapterOf(snapshot: PcShellSnapshot): WebView2Adapter {
  return {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: async () => ({ accepted: true, command: 'noop' }),
  } as unknown as WebView2Adapter
}

describe('PC 端只列本环新增线索组并统一显示名', () => {
  it('有 phaseNewClueGroups 时只渲染本环新增组并使用显示名', () => {
    const snap = makeSnapshot({
      phaseNewClueGroups: [{ groupName: '2.线索/下 20/乙组', displayName: '第二轮乙组', cardCount: 2 }],
    })
    expect(isShellSnapshot(snap)).toBe(true)

    render(<ProductionShell adapter={adapterOf(snap)} />)
    expect(screen.getByText('第二轮乙组')).toBeInTheDocument()
    expect(screen.queryByText('2.线索/上 10/甲组')).toBeNull()
    expect(screen.queryByText('2.线索/下 20/乙组')).toBeNull()
  })

  it('phaseNewClueGroups 为空时隐藏「这一环看这几组」区块', () => {
    const snap = makeSnapshot({ phaseNewClueGroups: [] })
    expect(isShellSnapshot(snap)).toBe(true)

    render(<ProductionShell adapter={adapterOf(snap)} />)
    expect(screen.queryByLabelText('这一环看的线索')).toBeNull()
  })

  it('旧快照缺 phaseNewClueGroups 字段时仍合法', () => {
    const snap = makeSnapshot()
    expect(isShellSnapshot(snap)).toBe(true)
  })
})
