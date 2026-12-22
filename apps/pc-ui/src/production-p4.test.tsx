import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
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
  it('p50 听写时大字实时写出来，能停能取消', async () => {
    const snapshot = createSnapshot()
    snapshot.host = { ...snapshot.host, isListening: true, dictationPartial: '先把地点甲，发给三号位' }
    const { sent } = renderHost(snapshot)
    const scene = await screen.findByRole('region', { name: '听你说' })
    expect(scene).toHaveTextContent('先把地点甲，发给三号位')
    fireEvent.click(within(scene).getByRole('button', { name: '说完点这里' }))
    await waitFor(() => expect(sent.map(command => command.command)).toContain('voice.toggle'))
    fireEvent.click(within(scene).getByRole('button', { name: '不发了' }))
    await waitFor(() => expect(sent.map(command => command.command)).toContain('voice.cancel'))
  })

  it('p50 写好以后倒数几秒自己发，点进字里改就不再自己发', async () => {
    const base = createSnapshot()
    base.host = { ...base.host, canSend: true }
    base.setup = { ...base.setup, modelId: base.setup.models[0]?.id ?? 'model-a' }
    const host = renderHost({ ...base, host: { ...base.host, isListening: true, dictationPartial: '查大门' } })
    await screen.findByRole('region', { name: '听你说' })
    act(() => host.publish({ ...base, host: { ...base.host, dictationProcessing: true, inputText: '' } }))
    expect(await screen.findByText('正在写成字')).toBeVisible()
    act(() => host.publish({ ...base, host: { ...base.host, inputText: '查大门' } }))
    const words = await screen.findByRole('textbox', { name: '听到的话' })
    expect(words).toHaveValue('查大门')
    expect(screen.getByRole('button', { name: /秒后发/ })).toBeEnabled()
    fireEvent.change(words, { target: { value: '查后门' } })
    fireEvent.click(await screen.findByRole('button', { name: '发给主持人' }))
    await waitFor(() => expect(host.sent.find(command => command.command === 'host.send')?.payload).toMatchObject({ text: '查后门' }))
  })

  it('p51 模型出错时能再问一次，先不问了就收起', async () => {
    const snapshot = createSnapshot()
    snapshot.setup = { ...snapshot.setup, modelId: snapshot.setup.models[0]?.id ?? 'model-a' }
    snapshot.host = { ...snapshot.host, canSend: true, messages: [
      { id: 'ask', author: '玩家', text: '能查大门吗', speechState: 'Idle', speechNote: '', canReplay: false },
      { id: 'bad', author: '', text: '模型服务没有回应', speechState: 'Idle', speechNote: '', canReplay: false, isError: true },
    ] }
    const { sent } = renderHost(snapshot)
    expect(await screen.findByText('没连上模型')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '再问一次' }))
    await waitFor(() => expect(sent.find(command => command.command === 'host.send')?.payload).toMatchObject({ text: '能查大门吗' }))
    fireEvent.click(screen.getByRole('button', { name: '先不问了' }))
    expect(screen.queryByText('没连上模型')).toBeNull()
  })

  it('p51 主持人在想的时候能叫停', async () => {
    const snapshot = createSnapshot()
    snapshot.host = { ...snapshot.host, isBusy: true, isGenerating: true, messages: [] }
    const { sent } = renderHost(snapshot)
    fireEvent.click(await screen.findByRole('button', { name: '先别想了' }))
    await waitFor(() => expect(sent.map(command => command.command)).toContain('host.stop'))
  })

  it('p52 新发了专属音频才请大家各自听，主持人又说话就让开', async () => {
    const snapshot = createSnapshot()
    const at = (played: number, delivered: boolean): PcShellSnapshot => ({ ...snapshot, session: { ...snapshot.session, privateAudio: `甲：${delivered ? '已送达' : '待发送'} · 已听完 ${played}/1` } })
    const host = renderHost(at(0, false))
    await screen.findByTestId('v3-host')
    expect(screen.queryByText('点开了自己那条，请先别出声')).toBeNull()
    act(() => host.publish(at(0, true)))
    expect(await screen.findByText('点开了自己那条，请先别出声')).toBeVisible()
    act(() => host.publish(at(1, true)))
    await waitFor(() => expect(screen.queryByText('点开了自己那条，请先别出声')).toBeNull())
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
    const scene = await screen.findByRole('region', { name: '收私密答案' })
    expect(scene).toHaveTextContent('暗号，还差六位')
    expect(within(scene).queryByRole('button', { name: /按住揭晓/ })).toBeNull()

    const complete = createSnapshot()
    complete.session.submissionProgress = [{ ...initial, submittedCount: 6, allCollected: true }]
    publish(complete)

    await waitFor(() => expect(screen.getByRole('region', { name: '收私密答案' })).toHaveTextContent('都写好了'))
    expect(screen.getByRole('button', { name: /按住揭晓/ })).toBeEnabled()
  })

  it('p4s6 只在揭晓后展示真实暗号数字', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    const progress = {
      submissionId: 'secret-code', title: '暗号', submittedCount: 6, requiredCount: 6,
      allCollected: true, revealed: false, unlockMaterialIds: [],
      passcodes: [{ roleIndex: 0, code: '0419' }],
    }
    snapshot.session.submissionProgress = [progress]
    const { sent, publish } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '私密提交' }))
    const scene = await screen.findByRole('region', { name: '收私密答案' })
    expect(scene).not.toHaveTextContent('0419')

    vi.useFakeTimers()
    const revealBtn = within(scene).getByRole('button', { name: /按住揭晓/ })
    fireEvent.pointerDown(revealBtn, { button: 0, pointerId: 1 })
    vi.advanceTimersByTime(950)
    fireEvent.pointerUp(revealBtn, { pointerId: 1 })
    vi.useRealTimers()
    await waitFor(() => expect(sent.some(command => command.command === 'session.reveal-submission')).toBe(true))

    const revealed = createSnapshot()
    revealed.session.submissionProgress = [{ ...progress, revealed: true }]
    publish(revealed)

    await waitFor(() => expect(screen.getByRole('region', { name: '收私密答案' })).toHaveTextContent('0419'))
  })

  it('p4s7 逐条显示真实送达和已播放回执', async () => {
    setViewport(false)
    const snapshot = createSnapshot()
    snapshot.session.privateAudio = '只给一号位的录音：已送达 · 已听完 0/1；只给三号位的录音：已送达 · 已听完 1/1'
    const { publish } = renderHost(snapshot)

    fireEvent.click(await screen.findByRole('button', { name: '更多主持操作' }))
    fireEvent.click(await screen.findByRole('button', { name: '私密音频' }))
    const scene = await screen.findByRole('region', { name: '发专属音频' })
    const items = within(scene).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('一号位')
    expect(items[0]).toHaveTextContent('到了，还没听')
    expect(items[1]).toHaveTextContent('三号位')
    expect(items[1]).toHaveTextContent('听过了')

    const played = createSnapshot()
    played.session.privateAudio = '只给一号位的录音：已送达 · 已听完 1/1；只给三号位的录音：已送达 · 已听完 1/1'
    publish(played)
    await waitFor(() => {
      const updated = within(screen.getByRole('region', { name: '发专属音频' })).getAllByRole('listitem')
      expect(updated[0]).toHaveTextContent('听过了')
    })
  })
})
