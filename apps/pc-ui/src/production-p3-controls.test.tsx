import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

function makeSnapshot(): PcShellSnapshot {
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
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
      isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
      pendingCorrection: null, messages: [], actions: [],
    },
    setup: {
      modelId: 'sonnet', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
      busy: false, discovering: false, status: '',
      models: [
        { id: 'sonnet', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'opus', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
      ],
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
    command: vi.fn(async (request: PcActionRequest) => {
      sent.push(request)
      return { accepted: true, command: request.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return { sent }
}

describe('生产主持台 P3', () => {
  it('准备开局页用真实平板连接数绘制圆桌', () => {
    const snapshot = makeSnapshot()
    snapshot.session.state = 'Prepared'
    snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
    snapshot.tablet = {
      running: true, summary: '已加入 5 / 6', status: '', error: null, localUrl: '', joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      roles: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].map(label => ({ label, admin: false, cards: [] })),
    }

    renderHost(snapshot)

    expect(screen.getByRole('region', { name: '开局准备' })).toBeVisible()
    expect(screen.getByRole('img', { name: '已连接 5 台平板，共 6 个座位' })).toBeVisible()
    expect(screen.getByRole('button', { name: '开始本局' })).toBeVisible()
  })

  it('开局后保留首环的开局场景和已开局状态', () => {
    const snapshot = makeSnapshot()
    snapshot.session.label = '0:00'
    snapshot.session.phases[0].number = 1
    snapshot.session.phases[0].title = '阅读剧本'
    snapshot.session.phaseTitle = '阅读剧本'

    renderHost(snapshot)

    expect(screen.getByRole('region', { name: '开局准备' })).toBeVisible()
    expect(screen.getByText('已开局')).toBeVisible()
  })

  it('把倒计时置于环内，并在 30 秒内切换警示状态', () => {
    const snapshot = makeSnapshot()
    snapshot.host.countdownStatus = '倒计时 00:28'
    renderHost(snapshot)

    expect(screen.getByText('00:28')).toBeVisible()
    expect(document.querySelector('.p3-countdown-hero')).toHaveClass('is-warn')
  })

  it('打开 28 环目录并为目标环节显示跳转确认', () => {
    const snapshot = makeSnapshot()
    const acts = [
      ['第一幕', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['上篇', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['下篇', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['第三幕', ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息']],
      ['终幕', ['终幕开场', '终幕阅本', '投票指认', '真相复盘']],
    ] as const
    snapshot.session.phases = acts.flatMap(([act, titles], actIndex) => titles.map((title, index) => {
      const number = acts.slice(0, actIndex).reduce((sum, item) => sum + item[1].length, 0) + index + 1
      return {
        number,
        title: index === 0 ? `${act} · ${title}` : title,
        isCurrent: number === 11,
        isPast: number < 11,
        status: '',
      }
    }))
    renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: /打开全剧目录/ }))
    expect(screen.getByRole('region', { name: '全部环节目录' })).toBeVisible()
    expect(screen.getAllByTestId('phase-directory-item')).toHaveLength(28)
    expect(screen.getByRole('button', { name: '第 1 环，开场介绍' })).toBeVisible()
    expect(document.querySelector('.fy-directory-act h3')).toHaveTextContent('第一幕')
    fireEvent.click(screen.getByRole('button', { name: '第 15 环，搜证环节' }))
    expect(screen.getByRole('dialog', { name: '跳到第 15 环' })).toBeVisible()
    expect(screen.getByRole('button', { name: '跳过去' })).toBeDisabled()
  })

  it('模型菜单用五档滑块更新思考档位', () => {
    const snapshot = makeSnapshot()
    renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '模型与思考档位' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    const slider = within(menu).getByRole('slider', { name: '思考档位' })
    fireEvent.change(slider, { target: { value: '3' } })

    expect(slider).toHaveValue('3')
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('深度')
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Opus 4.6/ }))
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('深度')
  })

  it('切换静音后让菜单保持打开并展示上下文百分比', () => {
    const snapshot = makeSnapshot()
    snapshot.host.currentBgmName = '示例环境音'
    snapshot.host.canToggleBgmMute = true
    snapshot.host.contextUsage = '上下文 84%'
    const { sent } = renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', '84')
    fireEvent.click(within(menu).getByRole('menuitem', { name: '静音背景音乐' }))

    expect(screen.getByRole('menu')).toBeVisible()
    expect(sent).toContainEqual({ command: 'host.toggle-bgm', payload: {} })
  })

  it('更正提议把两个阶段显示为起点与目标', () => {
    const snapshot = makeSnapshot()
    snapshot.session.phases[0].number = 3
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    renderHost(snapshot)

    const route = document.querySelector('.p3-correction-route')
    expect(route).toHaveTextContent('第一轮搜证')
    expect(route).toHaveTextContent('公开讨论')
  })

  it('确认更正时将提议卡收拢', async () => {
    const snapshot = makeSnapshot()
    snapshot.session.phases[0].number = 3
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    renderHost(snapshot)

    fireEvent.click(screen.getByRole('button', { name: '同意' }))

    await waitFor(() => expect(document.querySelector('.fy-propose')).toHaveClass('is-merging'))
  })

  it('倒计时推进时更新圆环进度并在结束时保持警示色与阅读时间到', () => {
    const snapshot = makeSnapshot()
    snapshot.host.countdownStatus = '倒计时 02:35'
    snapshot.session.actions = [{ command: 'session.advance', label: '进入第一轮搜证', enabled: true }]
    snapshot.session.phases = [
      { number: 1, title: '阅读剧本', isCurrent: true, isPast: false, status: '' },
      { number: 2, title: '开场', isCurrent: false, isPast: false, status: '' },
    ]
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: async () => ({ accepted: true, command: '' }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    const ring = document.querySelector('.p3-ring-progress') as SVGCircleElement | null
    expect(ring).not.toBeNull()
    const total = 2 * Math.PI * 116
    expect(Number(ring?.style.strokeDashoffset)).toBeGreaterThan(0)
    expect(Number(ring?.style.strokeDashoffset)).toBeLessThan(total)
    expect(screen.getByRole('button', { name: '进入第一轮搜证' })).toBeVisible()

    cleanup()
    const ended = makeSnapshot()
    ended.host.countdownStatus = '倒计时结束。'
    renderHost(ended)
    expect(document.querySelector('.p3-countdown-hero')).toHaveClass('is-warn', 'is-done')
    expect(screen.getByText('阅读时间到')).toBeVisible()
  })

  it('识别分位玩家发言、展示流程已调整卡片并在静音后更新状态文案', () => {
    const snapshot = makeSnapshot()
    snapshot.host.currentBgmName = '示例环境音'
    snapshot.host.bgmMuted = true
    snapshot.host.messages = [
      { id: 'm1', author: 'DM', text: '旧主句', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '二号位', text: '先查地点甲', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '新主句', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm4', author: '流程已调整', text: '由「第一轮搜证」调至「公开讨论」。', speechState: 'Done', speechNote: '', canReplay: false },
    ]
    renderHost(snapshot)

    expect(screen.getByTestId('host-status')).toHaveTextContent('背景音乐：已静音')
    expect(document.querySelector('.fy-host')).toHaveClass('is-bgm-muted')
    expect(screen.getByTestId('current-subtitle')).toHaveTextContent('新主句')
    expect(document.querySelector('.script .plr .who')).toHaveTextContent('二号位')

    fireEvent.click(screen.getByRole('button', { name: '记录' }))
    expect(document.querySelector('.fy-log-m.is-fresh')).toHaveTextContent('流程已调整')
  })

  it('UI-12：去掉硬编码阅读进度条、28 环写死台词、固定 2 号位发声与假空座', () => {
    const snapshot = makeSnapshot()
    snapshot.host.isSpeaking = true
    snapshot.host.countdownStatus = '倒计时 03:20'
    snapshot.tablet = {
      running: true,
      summary: '4 / 4',
      status: '',
      error: null,
      localUrl: '',
      joinedRoles: ['一号位', '二号位', '三号位', '四号位'],
      roles: ['一号位', '二号位', '三号位', '四号位'].map(label => ({ label, admin: false, cards: [] })),
    }
    snapshot.session.phases = Array.from({ length: 28 }, (_, index) => ({
      number: index + 1,
      title: `环节 ${index + 1}`,
      isCurrent: index === 8,
      isPast: index < 8,
      status: '',
    }))
    renderHost(snapshot)

    // 倒计时下不显示假 --/0% 阅读进度条
    expect(document.querySelector('.p3-seats-reading')).toBeNull()
    expect(screen.queryByText('--')).toBeNull()

    // 主持说话时不写死高亮二号位或显示 +3
    expect(screen.getByTestId('ctrl-seat-2')).not.toHaveClass('talk')
    expect(document.querySelector('.fy-seat-plus')).toBeNull()

    // 28 环目录不含写死的第 9/11/15/27 环台词
    fireEvent.click(screen.getByRole('button', { name: /打开全剧目录/ }))
    const dir = screen.getByRole('region', { name: '全部环节目录' })
    expect(dir.innerHTML).not.toContain('开放一楼大厅与书房搜证')
    expect(dir.innerHTML).not.toContain('解锁二楼密室与阁楼')
  })
})
