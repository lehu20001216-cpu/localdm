import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcTransport } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

const SRC_ROOT = path.resolve(import.meta.dirname)
const epoch = '44444444-4444-4444-8444-444444444444'

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const maxMatch = /\(max-width:\s*(\d+)px\)/.exec(query)
      const matches = maxMatch ? width <= Number(maxMatch[1]) : false
      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }
    },
  })
}

function createSnapshot(page: PcShellSnapshot['page']): PcShellSnapshot {
  return {
    page,
    session: {
      hasSession: true,
      sessionId: 'sess-fluid-1',
      revision: 1,
      state: 'Playing',
      label: '01:20',
      title: '测试剧目',
      phaseTitle: '第一环',
      guidance: '请按流程引导。',
      status: '',
      statusIsSuccess: true,
      phases: [
        { number: 1, title: '序章', isCurrent: true, isPast: false, status: '当前' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.advance', label: '进入下一环', enabled: true }],
      phaseElapsedSeconds: 80,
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
      status: '',
      contextUsage: '10%',
      pendingCorrection: null,
      messages: [
        { id: 'm1', author: '主持人', text: '欢迎开始推理。', speechState: 'Done', speechNote: '', canReplay: true },
      ],
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' }],
    },
    wizard: page === 'wizard' ? {
      step: 'Folder',
      label: '选文件夹',
      folderSelected: false,
      title: '测试导入',
      playerCount: 6,
      busy: false,
      progress: '',
      status: '',
      readiness: '',
      groups: [],
      flow: [],
      actions: [{ command: 'wizard.cancel', label: '取消导入', enabled: true }],
    } : null,
    tablet: {
      running: true,
      summary: '1 / 2',
      status: '已开',
      error: null,
      localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位'],
      addresses: ['http://127.0.0.1:5188'],
      selectedAddress: 'http://127.0.0.1:5188',
      roles: [],
      grantStatus: '',
      devices: [{ id: 'd1', label: 'iPad 1', roleName: '一号位', admin: true, online: true }],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, online: true, device: 'iPad 1', admin: true, deviceId: 'd1' },
      ],
    },
  }
}

function mountShell(initial: PcShellSnapshot) {
  const sent: Array<{ command: string; payload: Record<string, unknown> }> = []
  let receive: (data: unknown) => void = () => {}
  const transport: PcTransport = {
    send(message: PcEnvelope) {
      sent.push({ command: message.command, payload: (message.payload ?? {}) as Record<string, unknown> })
      if (message.command === 'state.get') {
        queueMicrotask(() => receive({ version: 1, requestId: message.requestId, epoch, revision: message.revision, ok: true, data: initial }))
      } else if (message.command === 'library.list') {
        queueMicrotask(() => receive({ version: 1, requestId: message.requestId, epoch, revision: message.revision, ok: true, data: [] }))
      } else {
        queueMicrotask(() => receive({ version: 1, requestId: message.requestId, epoch, revision: message.revision, ok: true, data: { accepted: true, command: message.command } }))
      }
    },
    subscribe(listener) {
      receive = listener
      return () => {
        receive = () => {}
      }
    },
  }
  const adapter = new WebView2Adapter(transport, { epoch, revision: 1 })
  render(<ProductionShell adapter={adapter} />)
  return { adapter, sent }
}

afterEach(() => {
  cleanup()
})

describe('PC v2 流式响应式布局与缩放回归守卫 (WCAG 2.2 SC 1.4.4 / 1.4.10 / 2.5.8)', () => {
  it.each(['library', 'settings', 'host', 'wizard'] as const)(
    'ProductionShell 在 %s 页面调整窗口尺寸时不写入 inline transform scale()',
    async page => {
      setViewport(1600, 900)
      mountShell(createSnapshot(page))
      const getShell = () => document.querySelector<HTMLElement>('[data-testid="production-app"]')
      await waitFor(() => expect(getShell()).not.toBeNull())
      const shell = getShell()!
      expect(shell.style.transform).toBe('')

      for (const [w, h] of [[1280, 800], [1024, 768], [640, 400], [320, 568]]) {
        act(() => {
          setViewport(w, h)
          window.dispatchEvent(new Event('resize'))
        })
        expect(shell.style.transform).toBe('')
      }
    },
  )

  it('键盘缩放快捷键仍向宿主派发 window.zoom 且不触发画布缩放抵消', async () => {
    setViewport(1280, 800)
    const { sent } = mountShell(createSnapshot('host'))
    const getShell = () => document.querySelector<HTMLElement>('[data-testid="production-app"]')
    await waitFor(() => expect(getShell()).not.toBeNull())

    fireEvent.keyDown(window, { key: '=', code: 'Equal', ctrlKey: true })
    await waitFor(() => {
      expect(sent.some(item => item.command === 'window.zoom' && item.payload.zoom === 1.1)).toBe(true)
    })

    fireEvent.keyDown(window, { key: '0', code: 'Digit0', ctrlKey: true })
    await waitFor(() => {
      expect(sent.some(item => item.command === 'window.zoom' && item.payload.zoom === 1)).toBe(true)
    })

    expect(getShell()!.style.transform).toBe('')
  })

  it('CSS 样式表移除 1600x860 / 1040 固定锁死尺寸，定义 rem 令牌、响应式断点与 >=24px 最小点击目标', () => {
    const tokensCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-tokens.css'), 'utf8')
    const pcCss = readFileSync(path.join(SRC_ROOT, 'generated/v2-pc.css'), 'utf8')
    const settingsCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-settings.css'), 'utf8')
    const importCss = readFileSync(path.join(SRC_ROOT, 'styles/v2-import.css'), 'utf8')

    // Relative rem tokens in v2-tokens.css
    expect(tokensCss).toContain('--v2-fs-base: 1rem;')
    expect(tokensCss).toContain('--v2-target-min: 1.5rem;')
    expect(tokensCss).toContain('--v2-target-icon: 2rem;')
    expect(tokensCss).toContain('--v2-pad-x:')

    // No fixed 1600x860 or 1040px canvas lock on #dm-v2 / .v2-viewport-frame
    expect(pcCss).not.toMatch(/#dm-v2\{[^}]*width:1600px;height:860px/)
    expect(pcCss).not.toMatch(/#dm-v2\.nw\s*\{[^}]*width:1040px/)
    expect(pcCss).toMatch(/\.v2-viewport-frame\{[^}]*overflow-y:auto/)
    expect(pcCss).toMatch(/#dm-v2\{[^}]*width:100%;min-height:100dvh/)
    expect(pcCss).not.toMatch(/#dm-v2\{[^}]*overflow-x:hidden;overflow-y:visible/)
    expect(pcCss).toMatch(/#dm-v2\{[^}]*overflow-x:clip;overflow-y:visible/)
    expect(settingsCss).not.toMatch(/#dm-v2 \.settings-screen \.pane\{[^}]*overflow-x:hidden;overflow-y:visible/)
    expect(settingsCss).toMatch(/#dm-v2 \.settings-screen \.pane\{[^}]*overflow-x:clip;overflow-y:visible/)

    // Responsive breakpoints, unfixed sticky header on <=640px, media scaling, word wrapping
    expect(pcCss).toContain('@media (max-width: 1100px)')
    expect(pcCss).toContain('@media (max-width: 640px)')
    expect(pcCss).toMatch(/@media \(max-width: 640px\)[\s\S]*#dm-v2 \.top\{[^}]*position:static/)
    expect(pcCss).toContain('overflow-wrap:anywhere')
    expect(pcCss).toContain('max-width:100%')

    // Minimum target size (>= 24x24px via --v2-target-icon: 2rem = 32px)
    expect(pcCss).toMatch(/#dm-v2 \.hist \.ib\{[^}]*min-width:var\(--v2-target-icon\);min-height:var\(--v2-target-icon\)/)
    expect(pcCss).toMatch(/#dm-v2 \.prep \.st0 \.tx\{[^}]*min-width:var\(--v2-target-icon\);min-height:var\(--v2-target-icon\)/)
    expect(importCss).toMatch(/#dm-v2 \.import-screen \.wz-preflight \.tx\{[^}]*min-height:var\(--v2-target-icon\);min-width:var\(--v2-target-icon\)/)

    // Settings & Import responsive breakpoints
    expect(settingsCss).toContain('@media (max-width: 1100px)')
    expect(settingsCss).toContain('@media (max-width: 640px)')
    expect(importCss).toContain('@media (max-width: 1100px)')
    expect(importCss).toContain('@media (max-width: 640px)')
  })
})
