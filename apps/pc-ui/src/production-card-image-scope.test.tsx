import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { isShellSnapshot } from './pc-shell-contract'
import type { PcSessionState, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
})

const TOKEN_A = 'a'.repeat(64)
const TOKEN_B = 'b'.repeat(64)

function baseSnapshot(patch: Partial<PcSessionState>): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'session-1', revision: 3, state: 'Playing', label: '01:30',
      title: '示例剧目', phaseTitle: '第一环', guidance: '', status: '', statusIsSuccess: true,
      phases: [
        { number: 1, title: '开场', isCurrent: true, isPast: false, status: '进行中' },
      ],
      conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入下一环', enabled: true },
        { command: 'session.reveal', label: '公开真相', enabled: true },
      ],
      ...patch,
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '',
      pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: 'gpt-6.2', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '', models: [], voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderShell(snapshot: PcShellSnapshot) {
  const commands: string[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: async (request: { command: string }) => {
      commands.push(request.command)
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { commands }
}

describe('PC 卡面授权范围', () => {
  it('私发卡面只走 /card-image/，公屏已公开材料走 /public-card-image/，两套地址不混用', () => {
    const snapshot = baseSnapshot({
      releasedMaterials: ['现场照片'],
      releasedMaterialImages: [{ materialId: '现场照片', imageUrl: `/public-card-image/${TOKEN_A}` }],
      privateClueCards: [
        { cardId: 'clue-1', label: '线索 01', groupName: '现场照片', imageUrl: `/card-image/${TOKEN_B}` },
      ],
      privateClueReceipts: [],
      roleIds: ['一号位'],
      privateAudio: '',
    })
    renderShell(snapshot)

    // 公屏材料缩略图：真图
    const groupsAside = screen.getByRole('complementary', { name: '这一环看的线索' })
    const publicImage = groupsAside.querySelector(`img[src="/public-card-image/${TOKEN_A}"]`) as HTMLImageElement | null
    expect(publicImage?.getAttribute('src')).toBe(`/public-card-image/${TOKEN_A}`)
    expect(document.querySelector(`img[src="/card-image/${TOKEN_B}"]`)).toBeNull()

    // 私发弹层：先打开更多主持操作 -> 按住打开解锁主持专用区 -> 点击私发线索；卡面走 /card-image/
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    const hold = screen.getByRole('button', { name: '按住打开' })
    fireEvent.pointerDown(hold, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(hold, { pointerId: 1 })
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: '私发线索' }))
    const dialog = screen.getByRole('dialog', { name: '私下给谁一张' })
    const privateImage = dialog.querySelector(`img[src="/card-image/${TOKEN_B}"]`)
    expect(privateImage).not.toBeNull()
    expect(dialog.querySelector(`img[src^="/public-card-image/"]`)).toBeNull()
  })

  it('公屏材料缺图时展示文字，不拿私发卡面顶替', () => {
    const snapshot = baseSnapshot({
      releasedMaterials: ['现场照片', '人物关系'],
      releasedMaterialImages: [{ materialId: '现场照片', imageUrl: `/public-card-image/${TOKEN_A}` }],
      privateClueCards: [
        { cardId: 'clue-1', label: '线索 01', groupName: '人物关系', imageUrl: `/card-image/${TOKEN_B}` },
      ],
      roleIds: ['一号位'],
      privateAudio: '',
    })
    renderShell(snapshot)

    const strip = screen.getByRole('complementary', { name: '这一环看的线索' })
    const image = strip.querySelector(`img[src="/public-card-image/${TOKEN_A}"]`) as HTMLImageElement
    expect(image).not.toBeNull()
    expect(within(strip).getByText('现场照片')).toBeTruthy()
    expect(within(strip).getByText('人物关系')).toBeTruthy()
    // 人物关系没有公屏图，不拿私发卡面顶替
    expect(strip.querySelectorAll('img')).toHaveLength(1)
    expect(strip.querySelector(`img[src="/card-image/${TOKEN_B}"]`)).toBeNull()
  })

  it('契约只接受两套合法地址，其它路径一律拒绝', () => {
    const snapshot = baseSnapshot({
      releasedMaterials: ['现场照片'],
      releasedMaterialImages: [{ materialId: '现场照片', imageUrl: `/public-card-image/${TOKEN_A}` }],
      privateClueCards: [{ cardId: 'clue-1', label: '线索 01', groupName: '现场照片', imageUrl: `/card-image/${TOKEN_B}` }],
    })
    expect(isShellSnapshot(snapshot)).toBe(true)

    for (const bad of [
      `/card-image/${TOKEN_B}`,
      '/public-card-image/short',
      '/card-image/../clue-1',
      `https://example.com/card-image/${TOKEN_B}`,
      '',
    ]) {
      const broken = structuredClone(snapshot)
      broken.session = { ...broken.session, releasedMaterialImages: [{ materialId: '现场照片', imageUrl: bad }] }
      expect(isShellSnapshot(broken)).toBe(false)
    }

    const privateBroken = structuredClone(snapshot)
    privateBroken.session = {
      ...privateBroken.session,
      privateClueCards: [{ cardId: 'clue-1', label: '线索 01', groupName: '现场照片', imageUrl: `/public-card-image/${TOKEN_B}` }],
    }
    expect(isShellSnapshot(privateBroken)).toBe(false)
  })
})
