import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AudioProgressPill } from './AudioProgressPill'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcHostMessage, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

function createHostSnapshot(messages: PcHostMessage[], dictationClip?: PcShellSnapshot['host']['dictationClip']): PcShellSnapshot {
  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'session-1',
      revision: 1,
      state: 'Playing',
      label: '进行中',
      title: '合成剧本',
      phaseTitle: '搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: [{ number: 1, title: '搜证', isCurrent: true, isPast: false, status: '' }],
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
      messages,
      actions: [],
      ...(dictationClip !== undefined ? { dictationClip } : {}),
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: '',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available' }],
      voices: [],
    },
    wizard: null,
    tablet: null,
  }
}

function renderHost(snapshot: PcShellSnapshot) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return { accepted: true, command: req.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

describe('生产主持台单行语音胶囊', () => {
  it('音频不可用时只高亮最新字幕，保留原文与重播入口', () => {
    const { sent } = renderHost(createHostSnapshot(['a','b'].map(id => ({
      id, author: '主持', text: '合成测试文本 ' + id, speechState: 'Failed',
      speechNote: '语音暂不可用', canReplay: true,
    }))))
    const subtitle = screen.getByTestId('current-subtitle')
    expect(subtitle).toHaveClass('caption-fallback')
    expect(subtitle).toHaveTextContent('合成测试文本 b')
    expect(within(subtitle).getByRole('status')).toHaveTextContent('语音暂不可用，请看字幕')
    expect(screen.getAllByText('语音暂不可用，请看字幕')).toHaveLength(1)
    const replayButtons = screen.getAllByRole('button', { name: '重播这一段' })
    fireEvent.click(replayButtons[replayButtons.length - 1])
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'b' } })
  })

  it('主持回复在对话流中只保留单枚 24px 音控图标，点击即可重播同一条', () => {
    const { sent } = renderHost(createHostSnapshot([
      {
        id: 'm1',
        author: '主持',
        text: '雨点敲在窗上。',
        speechState: 'Ready',
        speechNote: '尚未朗读',
        canReplay: true,
        audio: { kind: 'replay', label: '主持语音', url: '', durationSeconds: 0 },
      },
    ]))

    const replayBtn = screen.getByRole('button', { name: '重播这一段' })
    expect(replayBtn).toBeVisible()
    fireEvent.click(replayBtn)
    expect(sent).toContainEqual({ command: 'host.replay', payload: { text: 'm1' } })
  })

  it('玩家原声在对话流气泡内渲染真实音频胶囊：带时长刻度、播放不触发宿主指令', () => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    const messages: PcHostMessage[] = [
      {
        id: 'm2',
        author: '玩家',
        text: '【甲】我先说一句',
        speechState: 'Idle',
        speechNote: '',
        canReplay: false,
        audio: { kind: 'recording', label: '甲 的原声', url: '/audio/recording/rec-1', durationSeconds: 13 },
      },
    ]
    const { sent } = renderHost(createHostSnapshot(messages))

    const pill = screen.getByTestId('msg-audio-m2')
    expect(pill.textContent).toContain('甲 的原声')
    expect(pill.textContent).toContain('0:13')
    expect(pill.querySelectorAll('.vc-row i').length).toBeGreaterThan(0)

    fireEvent.click(within(pill).getByRole('button', { name: '播放这段语音' }))
    expect(play).toHaveBeenCalled()
    expect(sent).toEqual([])
    play.mockRestore()
  })

  it('对话流内无法回放玩家原声时显示原因', async () => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('Unavailable'))
    try {
      renderHost(createHostSnapshot([{
        id: 'expired', author: '玩家', text: '公屏发言', speechState: 'Idle', speechNote: '', canReplay: false,
        audio: { kind: 'recording', label: '玩家原声', url: '/audio/recording/expired', durationSeconds: 3 },
      }]))
      const pill = within(screen.getByTestId('msg-audio-expired'))
      fireEvent.click(pill.getByRole('button', { name: '播放这段语音' }))
      expect(await pill.findByText('语音已过期')).toBeVisible()
    } finally {
      play.mockRestore()
    }
  })

  it('输入栏上方的听写胶囊可试听、可移除，且不影响直接打字发送', async () => {
    const { sent } = renderHost(createHostSnapshot([], {
      id: 'clip-1',
      url: '/audio/dictation/clip-1',
      durationSeconds: 7,
    }))

    const composer = within(screen.getByTestId('composer'))
    const clip = screen.getByTestId('dictation-clip')
    // 语音胶囊在设计稿里挂在输入条外侧（.fy-composer-dock 里、.composer 之外），所以不再从 composer 里取。
    expect(screen.getByTestId('dictation-clip')).toBeVisible()
    expect(clip.textContent).toContain('刚录好的语音')
    expect(clip.textContent).toContain('0:07')
    expect(within(clip).getByRole('button', { name: '播放这段语音' })).toBeVisible()

    fireEvent.click(within(clip).getByRole('button', { name: '移除这段语音' }))
    expect(sent).toContainEqual({ command: 'voice.discard-clip', payload: {} })

    const input = composer.getByRole('textbox', { name: '主持输入' })
    fireEvent.change(input, { target: { value: '照着念也行' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toHaveValue(''))
    expect(sent).toContainEqual({
      command: 'host.send',
      payload: { text: '照着念也行', modelId: 'claude/sonnet-5.5', effort: 'default' },
    })
  })

  it('capsule 态支持方向键与指针拖动跳转，且已过期胶囊仍保留移除按钮', () => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    const onRemove = vi.fn()
    render(
      <AudioProgressPill
        testId="capsule-seek"
        ariaLabel="玩家原声"
        title="甲的原声"
        url="/audio/recording/rec-2"
        durationSeconds={100}
        presentation="capsule"
        onRemove={onRemove}
      />,
    )

    const pill = screen.getByTestId('capsule-seek')
    const slider = within(pill).getByRole('slider', { name: '点击或拖动跳转播放位置' })
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 200, bottom: 22, width: 200, height: 22, x: 0, y: 0, toJSON: () => ({}),
    })

    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(slider).toHaveAttribute('aria-valuenow', '5')
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider).toHaveAttribute('aria-valuenow', '0')

    fireEvent.pointerDown(slider, { button: 0, clientX: 50, pointerId: 1 })
    fireEvent.pointerMove(slider, { clientX: 100, pointerId: 1 })
    fireEvent.pointerUp(slider, { pointerId: 1 })
    expect(slider).toHaveAttribute('aria-valuenow', '50')
    expect(play).toHaveBeenCalled()

    const { rerender } = render(
      <AudioProgressPill
        testId="capsule-expired"
        ariaLabel="已过期语音"
        title="过期条"
        presentation="capsule"
        onRemove={onRemove}
      />,
    )
    const expired = screen.getByTestId('capsule-expired')
    fireEvent.click(within(expired).getByRole('button', { name: '移除这段语音' }))
    expect(onRemove).toHaveBeenCalledOnce()
    rerender(<></>)
    play.mockRestore()
  })

  it('重播中点暂停不会误触发重播，且优先调用 onStopReplay', () => {
    const onReplay = vi.fn()
    const onStopReplay = vi.fn()
    const { rerender } = render(
      <AudioProgressPill
        testId="replay-pill"
        ariaLabel="主持语音"
        title="主持语音"
        presentation="capsule"
        speaking
        onReplay={onReplay}
      />,
    )
    const pauseWithoutStop = within(screen.getByTestId('replay-pill')).getByRole('button', { name: '暂停这段语音' })
    expect(pauseWithoutStop).toBeDisabled()
    fireEvent.click(pauseWithoutStop)
    expect(onReplay).not.toHaveBeenCalled()

    rerender(
      <AudioProgressPill
        testId="replay-pill"
        ariaLabel="主持语音"
        title="主持语音"
        presentation="capsule"
        speaking
        onReplay={onReplay}
        onStopReplay={onStopReplay}
      />,
    )
    const pauseWithStop = within(screen.getByTestId('replay-pill')).getByRole('button', { name: '暂停这段语音' })
    expect(pauseWithStop).not.toBeDisabled()
    fireEvent.click(pauseWithStop)
    expect(onReplay).not.toHaveBeenCalled()
    expect(onStopReplay).toHaveBeenCalledOnce()
  })

  it('linear / waveform 音频加载损坏态禁用点击并展示明确提示', async () => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('Decode error'))
    render(
      <AudioProgressPill
        testId="broken-linear"
        ariaLabel="试听语音"
        title="刚录好的语音"
        url="/audio/dictation/broken"
        durationSeconds={5}
      />,
    )
    const pill = screen.getByTestId('broken-linear')
    fireEvent.click(within(pill).getByRole('button', { name: '播放这段语音' }))
    expect(await within(pill).findByText('语音已过期或无法播放')).toBeVisible()
    expect(within(pill).getByRole('button', { name: '语音已过期或无法播放' })).toBeDisabled()
    expect(within(pill).getByRole('slider')).toBeDisabled()
    play.mockRestore()
  })
})
