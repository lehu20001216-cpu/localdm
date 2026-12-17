import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import { usePendingActions } from './usePendingActions'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { PcLibraryRow, WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

function deferred<T = boolean>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeLibraryRow(overrides?: Partial<PcLibraryRow>): PcLibraryRow {
  return {
    key: { packageId: 'pkg-01', packageVersion: '1.0', identity: 'id-01' },
    title: '迷雾山庄',
    playerCount: 6,
    canStart: true,
    ...overrides,
  }
}

function makeHostSnapshot(): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-1',
      revision: 1,
      state: 'Playing',
      label: '1:12',
      title: '迷雾山庄',
      phaseTitle: '第一轮搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '' }],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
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
      messages: [],
      actions: [],
      proactiveSpeechEnabled: false,
      tabletMentionOnly: false,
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
      models: [{ id: 'sonnet', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function makeSettingsSnapshot(overrides?: Partial<PcShellSnapshot['setup']>): PcShellSnapshot {
  return {
    page: 'settings',
    session: {
      hasSession: false,
      sessionId: null,
      revision: 1,
      state: 'None',
      label: '',
      title: '',
      phaseTitle: '',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: false,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '',
      contextUsage: '',
      pendingCorrection: null,
      messages: [],
      actions: [],
    },
    setup: {
      modelId: 'sonnet',
      voiceId: 'local-kokoro',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '就绪',
      models: [{ id: 'sonnet', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
      voices: [{ id: 'local-kokoro', label: '本地音色' }],
      recordingVoice: true,
      voiceStep: '正在录音',
      ...overrides,
    },
    wizard: null,
    tablet: null,
  }
}

describe('usePendingActions 单飞锁 Hook', () => {
  it('并发触发同一 key 时只执行一次，并在 resolve 与 reject 后恢复', async () => {
    const { result } = renderHook(() => usePendingActions())

    const first = deferred<boolean>()
    const task1 = vi.fn(() => first.promise)
    act(() => {
      result.current.fireLocked('save', task1)
      result.current.fireLocked('save', task1)
    })
    expect(task1).toHaveBeenCalledTimes(1)
    expect(result.current.isPending('save')).toBe(true)

    await act(async () => {
      first.resolve(true)
      await first.promise
    })
    expect(result.current.isPending('save')).toBe(false)

    const second = deferred<boolean>()
    const task2 = vi.fn(() => second.promise)
    act(() => {
      result.current.fireLocked('save', task2)
    })
    expect(task2).toHaveBeenCalledTimes(1)
    expect(result.current.isPending('save')).toBe(true)

    await act(async () => {
      second.reject(new Error('host-timeout'))
      await second.promise.catch(() => {})
    })
    expect(result.current.isPending('save')).toBe(false)
  })
})

describe('ProductionLibraryScreen 异步按钮防重入与忙碌态', () => {
  it('#gocta 与抽屉 .cta.go1 在慢请求期间单飞且设置 disabled 与 aria-busy="true"，并在 resolve / reject 后恢复', async () => {
    const row = makeLibraryRow()
    const adapter = {
      listLibrary: vi.fn(async () => [row]),
      previewLibrary: vi.fn(async () => ({
        key: row.key,
        title: row.title,
        playerCount: row.playerCount,
        canStart: row.canStart,
        materialCount: 4,
        synopsis: '简介',
        roles: [],
        phases: [{ title: '开场' }],
      })),
      getIntroReview: vi.fn(async () => ({
        synopsis: { status: 'confirmed', text: '简介', sources: [] },
        synopsisSources: [],
        roles: [],
        clueSources: [],
      })),
    } as unknown as WebView2Adapter

    let current = deferred<boolean>()
    const run = vi.fn(() => current.promise)

    render(
      <div id="dm-v2">
        <ProductionLibrary adapter={adapter} run={run} lastSelectedPackageId={null} />
      </div>,
    )

    const gocta = await screen.findByTestId('shelf-detail-cta')
    expect(gocta).toHaveAttribute('id', 'gocta')
    expect(gocta).not.toBeDisabled()
    expect(gocta).not.toHaveAttribute('aria-busy')

    // Rapid double click while pending -> only 1 dispatch
    fireEvent.click(gocta)
    fireEvent.click(gocta)

    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith({ command: 'library.open', payload: row.key })
    expect(gocta).toBeDisabled()
    expect(gocta).toHaveAttribute('aria-busy', 'true')

    // Resolve clears disabled and aria-busy
    await act(async () => {
      current.resolve(true)
      await current.promise
    })
    await waitFor(() => {
      expect(gocta).not.toBeDisabled()
      expect(gocta).not.toHaveAttribute('aria-busy')
    })

    // Open detail drawer and test .cta.go1 with rejection path
    fireEvent.click(screen.getByTestId('shelf-detail-source'))
    const drawerCta = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>('.cta.go1')
      expect(el).not.toBeNull()
      return el!
    })

    current = deferred<boolean>()
    fireEvent.click(drawerCta)
    fireEvent.click(drawerCta)

    expect(run).toHaveBeenCalledTimes(2)
    expect(drawerCta).toBeDisabled()
    expect(drawerCta).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      current.reject(new Error('open-failed'))
      await current.promise.catch(() => {})
    })
    await waitFor(() => {
      expect(drawerCta).not.toBeDisabled()
      expect(drawerCta).not.toHaveAttribute('aria-busy')
    })
  })
})

describe('ProductionShell 更多菜单开关单飞与忙碌态', () => {
  it('host.set-proactive 与 host.set-mention-only 在请求期间锁定并设置 aria-busy="true"，结算后恢复', async () => {
    const snapshot = makeHostSnapshot()
    const pendingByCommand = new Map<string, ReturnType<typeof deferred<{ accepted: boolean; command: string }>>>()
    const sent: PcActionRequest[] = []

    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: vi.fn(async () => []),
      dispose: () => {},
      command: vi.fn((request: PcActionRequest) => {
        sent.push(request)
        const d = deferred<{ accepted: boolean; command: string }>()
        pendingByCommand.set(request.command, d)
        return d.promise
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    const moreTrigger = screen.getByRole('button', { name: '更多主持操作' })
    fireEvent.click(moreTrigger)

    const proactiveItem = await screen.findByRole('menuitemcheckbox', { name: 'AI 主动说话' })
    const mentionItem = screen.getByRole('menuitemcheckbox', { name: '只在被 @ 时回应' })

    // Rapid double click on host.set-proactive -> single dispatch
    fireEvent.click(proactiveItem)
    fireEvent.click(proactiveItem)

    expect(sent.filter(r => r.command === 'host.set-proactive')).toHaveLength(1)
    expect(proactiveItem).toHaveAttribute('aria-busy', 'true')
    expect(proactiveItem).toHaveAttribute('aria-disabled', 'true')

    await act(async () => {
      const d = pendingByCommand.get('host.set-proactive')!
      d.resolve({ accepted: true, command: 'host.set-proactive' })
      await d.promise
    })
    await waitFor(() => {
      expect(proactiveItem).not.toHaveAttribute('aria-busy')
      expect(proactiveItem).not.toHaveAttribute('aria-disabled')
    })

    // Rapid double click on host.set-mention-only with rejection -> single dispatch & restored
    fireEvent.click(mentionItem)
    fireEvent.click(mentionItem)

    expect(sent.filter(r => r.command === 'host.set-mention-only')).toHaveLength(1)
    expect(mentionItem).toHaveAttribute('aria-busy', 'true')
    expect(mentionItem).toHaveAttribute('aria-disabled', 'true')

    await act(async () => {
      const d = pendingByCommand.get('host.set-mention-only')!
      d.reject(new Error('bridge-error'))
      await d.promise.catch(() => {})
    })
    await waitFor(() => {
      expect(mentionItem).not.toHaveAttribute('aria-busy')
      expect(mentionItem).not.toHaveAttribute('aria-disabled')
    })
  })
})

describe('语音与播报单飞锁与打断守卫', () => {
  it('麦克风连点只派发一次 voice.toggle，并设置 disabled 与 aria-busy="true"', async () => {
    const snapshot = makeHostSnapshot()
    snapshot.host.dictationAvailable = true
    const pending: Array<ReturnType<typeof deferred<{ accepted: boolean; command: string }>>> = []
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: vi.fn(async () => []),
      dispose: () => {},
      command: vi.fn((request: PcActionRequest) => {
        sent.push(request)
        const d = deferred<{ accepted: boolean; command: string }>()
        pending.push(d)
        return d.promise
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    const micBtn = screen.getByRole('button', { name: '开始听写' })
    fireEvent.click(micBtn)
    fireEvent.click(micBtn)

    expect(sent.filter(r => r.command === 'voice.toggle')).toHaveLength(1)
    expect(micBtn).toBeDisabled()
    expect(micBtn).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      pending[0].resolve({ accepted: true, command: 'voice.toggle' })
      await pending[0].promise
    })
    await waitFor(() => {
      expect(micBtn).not.toBeDisabled()
      expect(micBtn).not.toHaveAttribute('aria-busy')
    })
  })

  it('打断播报时 voice.stop-reading 失败则中止而不派发 voice.toggle', async () => {
    const snapshot = makeHostSnapshot()
    snapshot.host.dictationAvailable = true
    snapshot.host.isSpeaking = true
    const stopDeferred = deferred<{ accepted: boolean; command: string }>()
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: vi.fn(async () => []),
      dispose: () => {},
      command: vi.fn((request: PcActionRequest) => {
        sent.push(request)
        if (request.command === 'voice.stop-reading') return stopDeferred.promise
        return Promise.resolve({ accepted: true, command: request.command })
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    const micBtn = screen.getByRole('button', { name: '打断播报并语音输入' })
    fireEvent.click(micBtn)

    expect(sent.map(r => r.command)).toEqual(['voice.stop-reading'])
    expect(micBtn).toBeDisabled()
    expect(micBtn).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      stopDeferred.reject(new Error('host-rejected'))
      await stopDeferred.promise.catch(() => {})
    })
    await waitFor(() => {
      expect(micBtn).not.toBeDisabled()
      expect(micBtn).not.toHaveAttribute('aria-busy')
    })
    expect(sent.map(r => r.command)).toEqual(['voice.stop-reading'])
  })

  it('按住空格打断播报期间提前松开空格，停止播报完成后不派发 voice.toggle', async () => {
    const snapshot = makeHostSnapshot()
    snapshot.host.dictationAvailable = true
    snapshot.host.isSpeaking = true
    const stopDeferred = deferred<{ accepted: boolean; command: string }>()
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: vi.fn(async () => []),
      dispose: () => {},
      command: vi.fn((request: PcActionRequest) => {
        sent.push(request)
        if (request.command === 'voice.stop-reading') return stopDeferred.promise
        return Promise.resolve({ accepted: true, command: request.command })
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    fireEvent.keyDown(window, { code: 'Space' })
    expect(sent.map(r => r.command)).toEqual(['voice.stop-reading'])

    fireEvent.keyUp(window, { code: 'Space' })

    await act(async () => {
      stopDeferred.resolve({ accepted: true, command: 'voice.stop-reading' })
      await stopDeferred.promise
    })
    expect(sent.map(r => r.command)).toEqual(['voice.stop-reading'])
  })

  it('取消听写按钮与舞台播报条停止/重播按钮均单飞锁定并设置 aria-busy', async () => {
    const snapshot = makeHostSnapshot()
    snapshot.host.dictationAvailable = true
    snapshot.host.isListening = true
    snapshot.host.isSpeaking = true
    snapshot.host.messages = [{ id: 'm1', author: '主持', text: '测试台词', speechState: 'Done', speechNote: '', canReplay: true }]

    const pendingByCmd = new Map<string, ReturnType<typeof deferred<{ accepted: boolean; command: string }>>>()
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: vi.fn(async () => []),
      dispose: () => {},
      command: vi.fn((request: PcActionRequest) => {
        sent.push(request)
        const d = deferred<{ accepted: boolean; command: string }>()
        pendingByCmd.set(request.command, d)
        return d.promise
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    const cancelBtn = screen.getByRole('button', { name: '取消' })
    fireEvent.click(cancelBtn)
    fireEvent.click(cancelBtn)
    expect(sent.filter(r => r.command === 'voice.cancel')).toHaveLength(1)
    expect(cancelBtn).toBeDisabled()
    expect(cancelBtn).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      pendingByCmd.get('voice.cancel')!.resolve({ accepted: true, command: 'voice.cancel' })
      await pendingByCmd.get('voice.cancel')!.promise
    })
    await waitFor(() => expect(cancelBtn).not.toBeDisabled())

    const stopReadingBtn = screen.getByTestId('host-speech-wave')
    fireEvent.click(stopReadingBtn)
    fireEvent.click(stopReadingBtn)
    expect(sent.filter(r => r.command === 'voice.stop-reading')).toHaveLength(1)
    expect(stopReadingBtn).toBeDisabled()
    expect(stopReadingBtn).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      pendingByCmd.get('voice.stop-reading')!.resolve({ accepted: true, command: 'voice.stop-reading' })
      await pendingByCmd.get('voice.stop-reading')!.promise
    })
    await waitFor(() => expect(stopReadingBtn).not.toBeDisabled())

    const replayBtn = screen.getByRole('button', { name: '重播这一段' })
    fireEvent.click(replayBtn)
    fireEvent.click(replayBtn)
    expect(sent.filter(r => r.command === 'host.replay')).toHaveLength(1)
    expect(replayBtn).toBeDisabled()
    expect(replayBtn).toHaveAttribute('aria-busy', 'true')
    await act(async () => {
      pendingByCmd.get('host.replay')!.resolve({ accepted: true, command: 'host.replay' })
      await pendingByCmd.get('host.replay')!.promise
    })
    await waitFor(() => expect(replayBtn).not.toBeDisabled())
  })
})

describe('P5Settings 取消录音按钮单飞与忙碌态', () => {
  it('settings.cancel-enrollment 快速连点只发一次，请求中置为 disabled + aria-busy="true"，resolve/reject 均恢复', async () => {
    let current = deferred<boolean>()
    const run = vi.fn(() => current.promise)

    render(
      <TooltipProvider>
        <ProductionSettings state={makeSettingsSnapshot()} run={run} />
      </TooltipProvider>,
    )

    const cancelBtn = screen.getByRole('button', { name: '取消录音' })
    expect(cancelBtn).not.toBeDisabled()
    expect(cancelBtn).not.toHaveAttribute('aria-busy')

    fireEvent.click(cancelBtn)
    fireEvent.click(cancelBtn)

    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith({ command: 'settings.cancel-enrollment', payload: {} })
    expect(cancelBtn).toBeDisabled()
    expect(cancelBtn).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      current.resolve(true)
      await current.promise
    })
    await waitFor(() => {
      expect(cancelBtn).not.toBeDisabled()
      expect(cancelBtn).not.toHaveAttribute('aria-busy')
    })

    // Rejection path must also restore button state
    current = deferred<boolean>()
    fireEvent.click(cancelBtn)
    expect(run).toHaveBeenCalledTimes(2)
    expect(cancelBtn).toBeDisabled()
    expect(cancelBtn).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      current.reject(new Error('cancel-failed'))
      await current.promise.catch(() => {})
    })
    await waitFor(() => {
      expect(cancelBtn).not.toBeDisabled()
      expect(cancelBtn).not.toHaveAttribute('aria-busy')
    })
  })
})

describe('PC v2 样式表按压反馈与忙碌态守卫', () => {
  const srcRoot = path.resolve(import.meta.dirname)
  const v2Stylesheets = [
    'generated/v2-pc.css',
    'styles/v2-boot.css',
    'styles/v2-import.css',
    'styles/v2-settings.css',
    'styles/live-dispatch.css',
    'styles/live-recap.css',
  ]

  it('全部六份 PC v2 样式表均定义 :active、:disabled、[aria-busy="true"] 与 prefers-reduced-motion 规则', () => {
    for (const rel of v2Stylesheets) {
      const css = readFileSync(path.join(srcRoot, rel), 'utf8')
      expect(css, `${rel} 应包含 :active 按压规则`).toMatch(/:active\b/)
      expect(css, `${rel} 应包含 :disabled 状态规则`).toMatch(/:disabled\b/)
      expect(css, `${rel} 应包含 [aria-busy="true"] 忙碌态规则`).toContain('[aria-busy="true"]')
      expect(css, `${rel} 应包含 prefers-reduced-motion 保护`).toMatch(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/)
    }
  })

  it('v2-pc.css 不再使用 scale:none!important 阻断 #dm-v2 .rg .o 的按压缩放', () => {
    const v2Css = readFileSync(path.join(srcRoot, 'generated/v2-pc.css'), 'utf8')
    expect(v2Css).toContain('#dm-v2 .rg:active .o{scale:.94}')
    expect(v2Css).not.toMatch(/#dm-v2\s+\.rg\s+\.o[^{]*\{[^}]*scale\s*:\s*none\s*!important/i)
  })
})
