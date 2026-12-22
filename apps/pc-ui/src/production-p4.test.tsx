import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import { WebView2Adapter } from './webview2-adapter'
import type { PcTransport } from './webview2-adapter'

const originalMatchMedia = window.matchMedia
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia })
})

function createSnapshot(): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '1:12',
      title: '示例剧目一', phaseTitle: '第一轮搜证', guidance: '', status: '', statusIsSuccess: true,
      phases: [{ number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '' }],
      conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
      restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: true,
      isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
      pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
      lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
      status: '', models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderHost(snapshot: PcShellSnapshot) {
  let currentSnapshot = snapshot
  let revision = 1
  const sent: Array<{ command: string; payload: unknown }> = []
  const listeners = new Set<(data: unknown) => void>()
  const transport: PcTransport = {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    send(message) {
      if (message.command !== 'state.get') sent.push({ command: message.command, payload: message.payload })
      const data = message.command === 'state.get'
        ? currentSnapshot
        : { accepted: true, command: message.command }
      queueMicrotask(() => {
        listeners.forEach(listener => listener({
          version: 1,
          requestId: message.requestId,
          epoch: message.epoch,
          revision: message.revision,
          ok: true,
          data,
        }))
      })
    },
  }
  const adapter = new WebView2Adapter(transport, {
    epoch: '11111111-1111-4111-8111-111111111111',
    revision: 1,
  })
  render(<ProductionShell adapter={adapter} />)
  return {
    sent,
    publish(next: PcShellSnapshot) {
      currentSnapshot = next
      revision += 1
      listeners.forEach(listener => listener({
        kind: 'snapshot', version: 1, epoch: '11111111-1111-4111-8111-111111111111', revision, data: next,
      }))
    },
  }
}

function setViewport(narrow: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: query === '(max-width: 1100px)' && narrow,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true },
    }),
  })
}

describe('主持台 p4 场景', () => {
  it('p4s1 听写时同时显示实时状态与取消入口', async () => {
    const snapshot = createSnapshot()
    snapshot.host = { ...snapshot.host, isListening: true, dictationPartial: '先把地点甲发给三号位' }
    renderHost(snapshot)

    const status = await screen.findByTestId('dictation-status')
    expect(status).toBeVisible()
    expect(status).toHaveTextContent('先把地点甲发给三号位')
    expect(screen.getByRole('button', { name: '取消' })).toBeVisible()
  })

  it('p4s1 整理中保留收到的听写碎片并暂不显示填入按钮', async () => {
    const snapshot = createSnapshot()
    snapshot.host = { ...snapshot.host, isListening: true, dictationPartial: '把地点甲的线索卡发给三号位' }
    const host = renderHost(snapshot)
    await screen.findByTestId('dictation-status')
    host.publish({ ...snapshot, host: { ...snapshot.host, isListening: false, dictationProcessing: true, inputText: '把地点甲的线索卡发给三号位' } })

    const dictation = await screen.findByTestId('dictation-status')
    expect(dictation).toHaveTextContent('整理中')
    expect(screen.queryByRole('button', { name: '填入听写结果' })).toBeNull()
  })

  it('p4s2 本局记录中的真实录音显示声纹柱并保留播放控制', async () => {
    const snapshot = createSnapshot()
    snapshot.host.messages = [{
      id: 'voice-1', author: '玩家', text: '我先去钟楼。', speechState: 'Idle', speechNote: '', canReplay: false,
      audio: { kind: 'recording', label: '玩家原声', url: '/audio/recording/voice-1', durationSeconds: 13 },
    }]
    renderHost(snapshot)
    await screen.findByTestId('v3-host')
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))

    const capsule = await screen.findByTestId('log-audio-voice-1')
    expect(within(capsule).getByRole('img', { name: '语音声纹' })).toBeVisible()
    expect(within(capsule).getByRole('button', { name: '播放这段语音' })).toBeVisible()
  })

  it('p4s2 播放失败后把语音声纹压暗并标明已过期', async () => {
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('Unavailable'))
    const snapshot = createSnapshot()
    snapshot.host.messages = [{
      id: 'expired-voice', author: '玩家', text: '语音记录', speechState: 'Idle', speechNote: '', canReplay: false,
      audio: { kind: 'recording', label: '玩家原声', url: '/audio/recording/expired', durationSeconds: 13 },
    }]
    renderHost(snapshot)
    await screen.findByTestId('v3-host')
    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByRole('button', { name: '本局记录' }))

    const capsule = await screen.findByTestId('log-audio-expired-voice')
    fireEvent.click(within(capsule).getByRole('button', { name: '播放这段语音' }))
    expect(await within(capsule).findByText('语音已过期')).toBeVisible()
    expect(capsule).toHaveClass('exp')
  })

  it('p4s3 暂停态展示中央恢复操作并调用宿主恢复', async () => {
    const snapshot = createSnapshot()
    snapshot.session = {
      ...snapshot.session,
      state: 'Paused',
      actions: [{ command: 'session.pause-resume', label: '恢复本局', enabled: true }],
    }
    const { sent } = renderHost(snapshot)

    const overlay = await screen.findByTestId('v3-pause')
    fireEvent.click(within(overlay).getByRole('button', { name: '接着玩' }))
    await waitFor(() => expect(sent.map(command => command.command)).toContain('session.pause-resume'))
  })

  it('p4s4 没有发言队列，保留专属卡授权', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    snapshot.tablet = {
      running: true, summary: '5 / 6', status: '', error: null, localUrl: '', joinedRoles: ['一号位', '二号位'],
      addresses: [], selectedAddress: null,
      roles: [{ label: '二号位', admin: false, cards: [{ label: '专属卡', granted: false }] }],
      grantStatus: '', adminCount: 0, qrCodeDataUrl: null,
      devices: [{ id: 'd2', label: '陈默的 iPad', roleName: '二号位', admin: false, online: true }],
    }
    const { sent } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '专属卡授权' }))
    const toggle = await screen.findByRole('switch', { name: /陈默的 iPad/ })
    expect(screen.queryByRole('region', {name:'发言队列'})).toBeNull()
    expect(screen.queryByTestId('inspector-sec-floor-queue')).toBeNull()
    fireEvent.click(toggle)
    await waitFor(() => expect(sent).toContainEqual(expect.objectContaining({
      command: 'tablet.edit', payload: { operation: 'grant', row: 0, column: 0, desired: true },
    })))

  })

  it('p4s5 窄窗口能查看已公开材料并关闭弹窗', async () => {
    const prevWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true })
    try {
      const snapshot = createSnapshot()
      snapshot.session.releasedMaterials = ['地点甲 · 3 张']
      snapshot.tablet = {
        running: true, summary: '5 / 6', status: '', error: null, localUrl: '', joinedRoles: ['一号位'],
        addresses: [], selectedAddress: null, roles: [], grantStatus: '', adminCount: 0,
        qrCodeDataUrl: null, devices: [],
      }
      renderHost(snapshot)

      fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
      fireEvent.click(await screen.findByRole('button', { name: /已公开的线索/ }))
      const dialog = await screen.findByRole('dialog', { name: '已公开的线索' })
      expect(dialog).toBeVisible()
      expect(within(dialog).getByText('地点甲 · 3 张')).toBeVisible()
      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已公开的线索' })).toBeNull())
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true })
    }
  })

  it('p4s6 逐个回填六人提交并在收齐后开放揭晓', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    const initial = {
      submissionId: 'secret-code', title: '暗号', submittedCount: 0, requiredCount: 6,
      allCollected: false, revealed: false, unlockMaterialIds: [],
    }
    snapshot.session.submissionProgress = [initial]
    const { publish } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '私密提交' }))
    const row = await screen.findByRole('group', { name: '暗号，已提交 0 / 6 人' })
    expect(within(row).getAllByTestId('submission-dot')).toHaveLength(6)
    expect(within(row).getAllByTestId('submission-dot').every(dot => !dot.classList.contains('on'))).toBe(true)
    expect(within(row).queryByRole('button', { name: '揭晓' })).toBeNull()

    const complete = createSnapshot()
    complete.session.submissionProgress = [{ ...initial, submittedCount: 6, allCollected: true }]
    publish(complete)

    const fullRow = await screen.findByRole('group', { name: '暗号，已提交 6 / 6 人' })
    expect(within(fullRow).getAllByTestId('submission-dot').every(dot => dot.classList.contains('on'))).toBe(true)
    expect(within(fullRow).getByRole('button', { name: '揭晓' })).toBeEnabled()
  })

  it('p4s6 只在揭晓后逐位翻出真实暗号数字', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    const progress = {
      submissionId: 'secret-code', title: '暗号', submittedCount: 6, requiredCount: 6,
      allCollected: true, revealed: false, unlockMaterialIds: [],
    }
    snapshot.session.submissionProgress = [progress]
    const { sent, publish } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '私密提交' }))
    const row = await screen.findByRole('group', { name: '暗号，已提交 6 / 6 人' })
    expect(within(row).queryByTestId('submission-passcodes')).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: '揭晓' }))
    await waitFor(() => expect(sent.some(command => command.command === 'session.reveal-submission')).toBe(true))

    const revealed = createSnapshot()
    const result = Object.assign({ ...progress, revealed: true }, { passcodes: [{ roleIndex: 0, code: '0419' }] })
    revealed.session.submissionProgress = [result]
    publish(revealed)

    const digits = await within(row).findByTestId('submission-passcodes')
    await waitFor(() => expect(within(digits).getAllByTestId('passcode-digit').every(digit => digit.classList.contains('flip'))).toBe(true))
    expect(digits).toHaveTextContent('0419')
  })

  it('p4s7 逐条显示真实送达和已播放回执', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    snapshot.session.privateAudio = '只给一号位的录音：已送达 · 已听完 0/1；只给三号位的录音：已送达 · 已听完 1/1'
    const { publish } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '私密音频' }))
    const graph = await screen.findByRole('group', { name: '私密音频送达进度' })
    const nodes = within(graph).getAllByRole('listitem')
    expect(nodes).toHaveLength(2)
    expect(screen.getByText('已播放')).toBeVisible()
    expect(nodes[0]).toHaveAttribute('aria-label', '一号位，等待收听')
    expect(nodes[1]).toHaveAttribute('aria-label', '三号位，已播放')
    expect(screen.getByTestId('ctrl-distributed')).toHaveTextContent('已分发')

    const played = createSnapshot()
    played.session.privateAudio = '只给一号位的录音：已送达 · 已听完 1/1；只给三号位的录音：已送达 · 已听完 1/1'
    publish(played)
    await waitFor(() => expect(graph.querySelector('[data-testid="private-audio-node-1"]')?.classList.contains('play')).toBe(true))
  })
})
