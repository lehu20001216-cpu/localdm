import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

const here = dirname(fileURLToPath(import.meta.url))
const p3CssSource = readFileSync(resolve(here, './styles/p3.css'), 'utf8')
const hostCssSource = readFileSync(resolve(here, './styles/ported/host.css'), 'utf8')
const stageCssSource = readFileSync(resolve(here, './styles/ported/stage.css'), 'utf8')
const libraryCssSource = readFileSync(resolve(here, './styles/ported/library.css'), 'utf8')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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
    listLibrary: vi.fn(async () => []),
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
  it('准备开局页用真实入座数绘制可操作座位', () => {
    const snapshot = makeSnapshot()
    snapshot.session.state = 'Prepared'
    snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
    snapshot.tablet = {
      running: true, summary: '已加入 5 / 6', status: '', error: null, localUrl: '', joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      roles: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].map(label => ({ label, admin: false, cards: [] })),
    }

    renderHost(snapshot)

    expect(screen.getByRole('region', { name: '开局准备' })).toBeVisible()
    expect(screen.getByRole('group', { name: '已入座 5 人，共 6 个座位' })).toBeVisible()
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

  it('主持目录与揭晓后的回顾共用终局分段，所有环节仍可按原编号查看', () => {
    const snapshot = makeSnapshot()
    const titles = ['开场', '上篇 · 阅读', '讨论', '下篇 · 阅读', '终局挑战', '阶段复盘', '讨论', '终章', '全局复盘']
    snapshot.session.phases = titles.map((title, i) => ({
      number: i + 1, title, isCurrent: i === 4, isPast: i < 4, status: '',
    }))
    renderHost(snapshot)
    fireEvent.click(screen.getByRole('button', { name: /^终局/ }))
    const catalog = screen.getByRole('region', { name: '全部环节目录' })
    expect(within(catalog).getByRole('heading', { name: /终局\s*3/ })).toBeVisible()
    expect(within(catalog).getByRole('heading', { name: /终章\s*2/ })).toBeVisible()
    expect(within(catalog).getAllByRole('button', { name: /^第 \d+ 环，/ })).toHaveLength(titles.length)
    cleanup()
    vi.useFakeTimers()
    try {
      snapshot.session.revealedText = '公开摘录'
      renderHost(snapshot)
      act(() => vi.advanceTimersByTime(6000))
      const recap = screen.getByRole('group', { name: '复盘环节' })
      expect(within(recap).getAllByRole('button', { name: /回顾环节/ })).toHaveLength(titles.length)
      expect(within(recap).getByText('终局')).toBeVisible()
      fireEvent.click(within(recap).getByRole('button', { name: /回顾环节 6：阶段复盘，终局/ }))
      expect(screen.getByRole('region', { name: '全部环节目录' })).toBeVisible()
    } finally { vi.useRealTimers() }
  })

  it('打开 28 环目录后明确呈只读预览，无禁用假按钮且支持 Light Dismiss 与点击推进自动收起', () => {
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
    snapshot.session.actions = [{ command: 'session.advance', label: '进入开场交流', enabled: true }]
    const { sent } = renderHost(snapshot)

    const pill = screen.getByRole('button', { name: /打开全剧目录/ })
    fireEvent.click(pill)
    const catalog = screen.getByRole('region', { name: '全部环节目录' })
    expect(catalog).toBeVisible()
    expect(within(catalog).getByText('全剧流程预览')).toBeVisible()
    expect(within(catalog).queryByText('点击任意环节可跳转')).toBeNull()
    expect(screen.getAllByTestId('phase-directory-item')).toHaveLength(28)
    expect(screen.getByRole('button', { name: '第 1 环，开场介绍' })).toBeVisible()
    expect(document.querySelector('.fy-directory-act h3')).toHaveTextContent('第一幕')

    const node15 = screen.getByRole('button', { name: '第 15 环，搜证环节' })
    fireEvent.click(node15)
    const detail = screen.getByRole('dialog', { name: '第 15 环详情' })
    expect(detail).toBeVisible()
    expect(detail).toHaveTextContent('仅支持预览')
    expect(screen.queryByRole('button', { name: '跳过去' })).toBeNull()

    // 全局 Esc 先关内层详情弹窗并把焦点还给触发节点，再关目录并把焦点还给目录开关
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '第 15 环详情' })).toBeNull()
    expect(node15).toHaveFocus()
    expect(catalog).toHaveClass('open')

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(catalog).not.toHaveClass('open')
    expect(pill).toHaveFocus()

    // 点击目录外部区域（如舞台区）关闭目录和详情弹窗
    fireEvent.click(pill)
    fireEvent.click(node15)
    expect(screen.getByTestId('catalog-jump')).toHaveClass('show')
    fireEvent.pointerDown(document.querySelector('.fy-stage-wrap')!)
    expect(screen.getByTestId('catalog-jump')).not.toHaveClass('show')
    expect(catalog).not.toHaveClass('open')

    // 点击底部主推进按钮（flow-cta）时立即收起目录和详情弹窗
    fireEvent.click(pill)
    fireEvent.click(node15)
    fireEvent.click(screen.getByTestId('flow-cta'))
    expect(sent).toContainEqual({ command: 'session.advance', payload: {} })
    expect(screen.getByTestId('catalog-jump')).not.toHaveClass('show')
    expect(catalog).not.toHaveClass('open')
  })

  it('prefers-reduced-motion 下关闭态目录与弹窗保持不可见，且舞台滚动区与底部进度条隔离并保留 focus-visible', () => {
    const reducedBlock = p3CssSource.slice(p3CssSource.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reducedBlock).not.toMatch(/\.fy-phase-directory\s*,\s*\.p3-jump-confirm\s*\{[^}]*opacity\s*:\s*1/s)
    expect(reducedBlock).toMatch(/\.fy-phase-directory\.open,\s*\.p3-jump-confirm\.show\s*\{[^}]*opacity\s*:\s*1/s)

    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\)\s+\.fy-stage-wrap\s*\{[^}]*display:\s*flex;\s*flex-direction:\s*column/s)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\):has\(\.fy-timeline:not\(\.is-reveal\)\)\s+\.fy-stage-wrap[^{]*\{[^}]*padding-bottom:\s*112px/s)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\)\s+\.fy-stage-scroll\s*\{[^}]*flex:\s*1 1 0;[^}]*width:\s*100%;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*scrollbar-color:[^}]*mask-image:/s)
    expect(p3CssSource).not.toMatch(/\.fy-stage-scroll\s*\{[^}]*width:\s*min\(660px/s)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\)\s+\.script-stack\s*\{[^}]*max-width:\s*min\(720px,\s*calc\(100% - 64px\)\);[^}]*margin-inline:\s*auto/s)
    expect(hostCssSource).not.toMatch(/left:\s*150px/)
    expect(stageCssSource).not.toMatch(/left:\s*120px/)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\)\s+\.fy-stage-wrap\s*>\s*\.fy-host-status\s*\{[^}]*position:\s*relative;[^}]*flex:\s*0 0 auto/s)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host:not\(\.is-prepared\)\s+\.fy-composer-dock\s*\{[^}]*position:\s*relative;[^}]*flex:\s*0 0 auto/s)
    expect(p3CssSource).toMatch(/\.dg-host\.fy-host\s+\.fy-timeline\s*\{[^}]*z-index:\s*10/s)
    expect(hostCssSource).toMatch(/\.dg\s+\.composer:has\(\.cmp-input:focus-visible\)\s*\{[^}]*outline:\s*2px solid var\(--brass\)/s)
    expect(libraryCssSource).toMatch(/\.p1-stage\s+\.edbox:has\(\.p1-edbox-input:focus-visible\)\s*\{[^}]*outline:\s*2px solid var\(--brass\)/s)
    expect(libraryCssSource).toMatch(/\.p1-stage:not\(\.is-empty\)\s+\.src-pill:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--brass\)/s)

    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))

    const snapshot = makeSnapshot()
    snapshot.session.phases = Array.from({ length: 12 }, (_, index) => ({
      number: index + 1, title: `测试环节 ${index + 1}`, isCurrent: index === 0, isPast: false, status: '',
    }))
    renderHost(snapshot)

    const catalog = screen.getByTestId('catalog')
    const jump = screen.getByTestId('catalog-jump')
    expect(catalog).not.toHaveClass('open')
    expect(catalog).toHaveAttribute('aria-hidden', 'true')
    expect(jump).not.toHaveClass('show')
    expect(jump).toHaveAttribute('aria-hidden', 'true')
  })

  it('模型菜单默认选 Medium 并保留手动档位选择', () => {
    const snapshot = makeSnapshot()
    renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '模型与思考档位' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    const slider = within(menu).getByRole('slider', { name: '思考档位' })
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('Medium')
    fireEvent.change(slider, { target: { value: '3' } })

    expect(slider).toHaveValue('3')
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('High')
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Opus 4.6/ }))
    expect(menu.querySelector('.p3-effort-value')).toHaveTextContent('High')
  })

  it('未手动调整时，主持 IPC 发送 Medium 档位', async () => {
    const snapshot = makeSnapshot()
    const { sent } = renderHost(snapshot)
    const textarea = screen.getByRole('textbox', { name: '主持输入' })
    fireEvent.change(textarea, { target: { value: '合成测试消息' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(sent).toContainEqual({
      command: 'host.send', payload: { text: '合成测试消息', modelId: 'sonnet', effort: 'medium' },
    }))
  })

  it('档位能力未知和明确无档位时分别说明原因并禁用不可用档位', () => {
    const snapshot = makeSnapshot()
    snapshot.setup.models[0] = { ...snapshot.setup.models[0], supportedReasoningEfforts: null }
    renderHost(snapshot)
    fireEvent.keyDown(screen.getByRole('button', { name: '模型与思考档位' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('status')).toHaveTextContent('档位能力未知')
    expect(within(menu).getByRole('button', { name: 'Default' })).toBeEnabled()
    expect(within(menu).getByRole('button', { name: 'Medium' })).toBeDisabled()

    cleanup()
    const unsupported = makeSnapshot()
    unsupported.setup.models[0] = { ...unsupported.setup.models[0], supportedReasoningEfforts: [] }
    renderHost(unsupported)
    fireEvent.keyDown(screen.getByRole('button', { name: '模型与思考档位' }), { key: 'Enter' })
    expect(within(screen.getByRole('menu')).getByRole('status')).toHaveTextContent('没有可确认的可调档位')
  })

  it('右侧 Inspector 背景音乐胶囊支持左弹曲库切歌/播放暂停/静音/音量调节，更多菜单保留上下文百分比', () => {
    const snapshot = makeSnapshot()
    snapshot.host.currentBgmId = 'bgm-1-continue'
    snapshot.host.currentBgmName = '雨夜低语'
    snapshot.host.bgmPaused = false
    snapshot.host.bgmMuted = false
    snapshot.host.bgmVolume = 75
    snapshot.host.bgmTracks = [
      { id: 'bgm-1-continue', title: '雨夜低语', phaseTitle: '第一幕' },
      { id: 'bgm-2-reveal', title: '真相揭晓', phaseTitle: '终幕' },
    ]
    snapshot.host.canToggleBgmMute = true
    snapshot.host.contextUsage = '上下文 84%'
    const { sent } = renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', '84')
    expect(within(menu).queryByRole('menuitem', { name: '静音背景音乐' })).toBeNull()

    const bgmStrip = screen.getByTestId('bgm-channel-strip')
    expect(bgmStrip).not.toHaveTextContent('bgm-1-continue')
    fireEvent.click(within(bgmStrip).getByTestId('bgm-mute-toggle'))
    expect(sent).toContainEqual({ command: 'host.toggle-bgm', payload: {} })
    fireEvent.click(within(bgmStrip).getByTestId('bgm-play-toggle'))
    expect(sent).toContainEqual({ command: 'host.toggle-bgm-play', payload: {} })
    fireEvent.click(within(bgmStrip).getByTestId('bgm-list-toggle'))
    const pop = screen.getByTestId('bgm-popover')
    fireEvent.click(within(pop).getByRole('option', { name: /真相揭晓/ }))
    expect(sent).toContainEqual({ command: 'host.select-bgm', payload: { trackId: 'bgm-2-reveal' } })
    fireEvent.change(within(bgmStrip).getByRole('slider', { name: '背景音乐音量' }), { target: { value: '42' } })
    expect(sent).toContainEqual({ command: 'host.set-bgm-volume', payload: { volume: 42 } })
  })

  it.each([
    [79, ''],
    [80, '接近上下文上限'],
    [89, '接近上下文上限'],
    [90, '上下文即将用尽'],
  ])('上下文用量 %i%% 显示对应预警档位', (percent, warning) => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = `上下文 ${percent}%`
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: true }]
    renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('progressbar', { name: '上下文用量' })).toHaveAttribute('aria-valuenow', String(percent))
    if (warning) expect(within(menu).getByRole('status')).toHaveTextContent(warning)
    else expect(within(menu).queryByText(/接近上下文上限|上下文即将用尽/)).not.toBeInTheDocument()
  })

  it('上下文整理入口使用宿主真实动作和启用状态', () => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = '上下文 90%'
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: true }]
    const { sent } = renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    const compact = within(screen.getByRole('menu')).getByRole('menuitem', { name: '整理上下文' })
    expect(compact).toBeEnabled()
    fireEvent.click(compact)
    expect(sent).toContainEqual({ command: 'host.compact', payload: {} })
  })

  it('上下文整理入口在宿主不可整理时禁用', () => {
    const snapshot = makeSnapshot()
    snapshot.host.contextUsage = '上下文 90%'
    snapshot.host.actions = [{ command: 'host.compact', label: '整理上下文', enabled: false }]
    const { sent } = renderHost(snapshot)

    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    const compact = within(screen.getByRole('menu')).getByRole('menuitem', { name: '整理上下文' })
    expect(compact).toBeDisabled()
    fireEvent.click(compact)
    expect(sent).toEqual([])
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

  it('识别分位玩家发言、展示流程已调整铭牌并在右栏展示清晰背景音乐状态而不污染输入区', () => {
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

    expect(screen.queryByTestId('host-status')).toBeNull()
    expect(screen.queryByTestId('host-toast')).toBeNull()
    expect(screen.getByTestId('inspector-sec-bgm')).toHaveTextContent('已静音')
    expect(document.querySelector('.fy-host')).toHaveClass('is-bgm-muted')
    expect(screen.getByTestId('current-subtitle')).toHaveTextContent('新主句')
    expect(document.querySelector('.script .plr .who')).toHaveTextContent('二号位')
    expect(screen.getByTestId('chat-scroll')).toHaveTextContent('旧主句')
    expect(document.querySelector('.fy-transcript-flow')).toHaveTextContent('流程已调整')
    expect(screen.getByTestId('host-ctrl')).toBeVisible()
  })

  it('主舞台区移除大号标题与静态状态栏，改为顶栏环节计时、右上角 Toast、居中滚动列与外部底栏时间轴', () => {
    const snapshot = makeSnapshot()
    snapshot.session.phaseElapsedSeconds = 90
    snapshot.host.status = '已恢复《请将我深埋》进度至『开场说明』。'
    snapshot.host.pendingCorrection = '请把「第一轮搜证」调整为「公开讨论」。'
    snapshot.host.actions = [{ command: 'host.confirm-correction', label: '同意', enabled: true }]
    snapshot.host.messages = [
      { id: 'm1', author: 'DM', text: '旧旁白内容', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm2', author: '二号位', text: '我想查看大厅线索', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '大厅线索已准备好。', speechState: 'Done', speechNote: '', canReplay: true },
    ]
    renderHost(snapshot)

    const hostRoot = document.querySelector('.fy-host')!
    expect(hostRoot).toHaveClass('dg', 'dg-host')
    expect(hostRoot).not.toHaveClass('is-prepared')

    expect(screen.getByTestId('topbar-timer')).toHaveTextContent('第三环 第一轮搜证')
    expect(screen.getByTestId('topbar-timer')).toHaveTextContent('01:30')

    const stageWrap = document.querySelector('.fy-stage-wrap')!
    const children = [...stageWrap.children]
    const toast = stageWrap.querySelector(':scope > .fy-host-toast')!
    const propose = stageWrap.querySelector(':scope > .fy-propose')!
    const scroll = stageWrap.querySelector(':scope > .fy-stage-scroll')!
    const dock = stageWrap.querySelector(':scope > .fy-composer-dock')!

    expect(stageWrap.querySelector(':scope > .fy-chapter.phase')).toBeNull()
    expect(stageWrap.querySelector(':scope > .fy-host-status')).toBeNull()
    expect(toast).toHaveTextContent('已恢复《请将我深埋》进度至『开场说明』。')
    expect(propose).toBeTruthy()
    expect(scroll).toBeTruthy()
    expect(dock.querySelector('.composer')).toBeTruthy()
    expect(scroll.querySelector('.script-stack > .script')).toBeTruthy()
    expect(children.indexOf(propose)).toBeLessThan(children.indexOf(scroll))
    expect(children.indexOf(scroll)).toBeLessThan(children.indexOf(dock))
    expect(stageWrap.querySelector('.fy-timeline')).toBeNull()
    expect(document.querySelector('.main-wrap > .fy-timeline')).toBeTruthy()
  })

  it('听写完成后直接写入可编辑输入框，整理中禁用麦克风且取消/Esc 原子退出', async () => {
    let snapshot = makeSnapshot()
    snapshot.host.dictationAvailable = true
    snapshot.host.dictationProcessing = true
    snapshot.host.dictationPartial = '先去大厅搜证'
    const listeners = new Set<() => void>()
    const sent: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => {
        sent.push(request)
        if (request.command === 'voice.cancel') {
          snapshot = { ...snapshot, host: { ...snapshot.host, isListening: false, dictationProcessing: false, inputText: '' } }
          listeners.forEach(fn => fn())
        }
        return { accepted: true, command: request.command }
      }),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    expect(document.querySelector('.composer .mic-btn')).toBeDisabled()

    snapshot = {
      ...snapshot,
      host: { ...snapshot.host, dictationProcessing: false, inputText: '请打开大厅线索。' },
    }
    listeners.forEach(fn => fn())

    const textarea = await screen.findByRole('textbox', { name: '主持输入' }) as HTMLTextAreaElement
    await waitFor(() => expect(textarea.value).toBe('请打开大厅线索。'))
    const dgState = document.querySelector('.fy-composer-dock > .dg-state')!
    expect(dgState).toHaveClass('polished', 'is-dictating')
    expect(dgState).not.toHaveClass('dict')

    fireEvent.change(textarea, { target: { value: '请打开大厅线索，再发手机卡。' } })
    expect(textarea.value).toBe('请打开大厅线索，再发手机卡。')

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(sent).toContainEqual({ command: 'voice.cancel', payload: {} }))
    expect(dgState).not.toHaveClass('is-dictating')
    expect(dgState).not.toHaveClass('polished')
    expect(document.querySelectorAll('.cmp-txt .clean-ch')).toHaveLength(0)
  })

  it('窄窗抽屉保留揭晓真相与复盘操作，私密提交已揭晓按钮禁用，暂停态不锁顶栏控制', async () => {
    const origMatchMedia = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: query === '(max-width: 1100px)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }))
    try {
      const snapshot = makeSnapshot()
      snapshot.session.actions = [
        { command: 'session.reveal', label: '揭示真相', enabled: true },
        { command: 'session.pause-resume', label: '恢复本局', enabled: true },
      ]
      snapshot.session.submissionProgress = [{
        submissionId: 'sub-1', title: '密室口令', submittedCount: 6, requiredCount: 6,
        allCollected: true, revealed: true, unlockMaterialIds: [],
      }]
      const { sent } = renderHost(snapshot)
      fireEvent.click(screen.getByRole('button', { name: '展开场控抽屉' }))
      const drawer = screen.getByRole('complementary', { name: '场控抽屉' })
      expect(within(drawer).getByRole('button', { name: '揭示真相' })).toBeVisible()
      expect(within(drawer).getByRole('button', { name: '该项已完成' })).toBeDisabled()

      cleanup()
      snapshot.session.state = 'Paused'
      const paused = renderHost(snapshot)
      fireEvent.click(screen.getByRole('button', { name: '关闭' }))
      fireEvent.click(screen.getByRole('button', { name: '剧本库' }))
      expect(paused.sent).toContainEqual({ command: 'window.close', payload: {} })
      expect(paused.sent).toContainEqual({ command: 'nav.library', payload: {} })
      void sent
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it('支持可调字幕字号、chatWidth 宽度类、Ctrl 缩放快捷键及静态句 span 原位渲染', async () => {
    localStorage.setItem('localdm.pc.narrationSize', 'comfort')
    const snapshot = makeSnapshot()
    snapshot.setup.chatWidth = 'Wide'
    snapshot.host.isSpeaking = true
    snapshot.host.messages = [{
      id: 'long-1',
      author: 'DM',
      text: '「第一句。」' + '甲'.repeat(240) + '。',
      speechState: 'Speaking',
      speechNote: '',
      canReplay: false,
    }]
    const { sent } = renderHost(snapshot)

    const hostEl = document.querySelector('.fy-host') as HTMLElement
    expect(hostEl).toHaveClass('is-width-wide')
    expect(hostEl.style.getPropertyValue('--narration-fs')).toBe('var(--fs-24)')

    const sentenceSpans = [...document.querySelectorAll('[data-testid="current-subtitle"] span.fy-sent')] as HTMLElement[]
    expect(sentenceSpans.length).toBeGreaterThanOrEqual(2)
    expect(sentenceSpans.map(s => s.textContent).join('')).toBe('「第一句。」' + '甲'.repeat(240) + '。')

    fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
    fireEvent.click(screen.getByTestId('narration-size-theater'))
    expect(hostEl.style.getPropertyValue('--narration-fs')).toBe('var(--fs-30)')
    expect(localStorage.getItem('localdm.pc.narrationSize')).toBe('theater')

    fireEvent.keyDown(window, { key: '=', ctrlKey: true })
    await waitFor(() => expect(sent).toContainEqual({ command: 'window.zoom', payload: { zoom: 1.1 } }))
    fireEvent.keyDown(window, { key: '0', ctrlKey: true })
    await waitFor(() => expect(sent).toContainEqual({ command: 'window.zoom', payload: { zoom: 1 } }))
    localStorage.removeItem('localdm.pc.narrationSize')
  })

  it('全站错误横幅支持手动关闭，平板扫码 seats 视图含关闭按钮且开始本局后关闭弹窗', async () => {
    const snapshot = makeSnapshot()
    snapshot.session.state = 'Prepared'
    snapshot.session.actions = [{ command: 'session.start', label: '开始本局', enabled: true }]
    snapshot.tablet = {
      running: true, summary: '2 / 2', status: '已开', error: null, localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位', '二号位'],
      roles: ['一号位', '二号位'].map(label => ({ label, admin: false, cards: [] })),
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      devices: [],
    }
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      dispose: () => {},
      command: vi.fn(async (request: PcActionRequest) => {
        if (request.command === 'window.minimize') throw new Error('timeout')
        return { accepted: true, command: request.command }
      }),
    } as unknown as WebView2Adapter
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    const errBanner = await screen.findByTestId('production-error')
    expect(errBanner).toHaveTextContent('宿主响应超时')
    fireEvent.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByTestId('production-error')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '平板扫码' }))
    expect(screen.getByRole('button', { name: '关闭平板扫码' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '开始本局' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '平板扫码连接' })).toBeNull())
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

  it('Live Transcript 支持全量历史、加载更早记录、Sticky Auto-Scroll 锁定与回到底部，右栏多区独立折叠且永不隐藏发牌按钮', () => {
    const snapshot = makeSnapshot()
    snapshot.host.hasEarlierMessages = true
    snapshot.host.messages = Array.from({ length: 8 }, (_, index) => ({
      id: `msg-${index + 1}`,
      author: index % 2 === 0 ? 'DM' : '二号位',
      text: `历史对话第 ${index + 1} 条内容`,
      speechState: 'Done',
      speechNote: '',
      canReplay: index % 2 === 0,
    }))
    snapshot.session.releasedMaterials = ['线索卡 A']
    snapshot.session.actions = [{ command: 'session.reveal', label: '公开真相', enabled: true }]
    snapshot.session.privateAudio = '只给一号位的录音：已送达 · 已听完 0/1'
    snapshot.tablet = {
      running: true,
      summary: '2 / 4',
      status: '运行中',
      error: null,
      localUrl: 'http://127.0.0.1:5188',
      joinedRoles: ['一号位', '二号位'],
    }
    const { sent } = renderHost(snapshot)

    // 1. 全量消息均在中央对话流渲染，且带加载更早记录入口
    const chatScroll = screen.getByTestId('chat-scroll')
    for (let i = 1; i <= 8; i++) {
      expect(chatScroll).toHaveTextContent(`历史对话第 ${i} 条内容`)
    }
    fireEvent.click(screen.getByTestId('transcript-load-earlier'))
    expect(sent).toContainEqual({ command: 'host.load-earlier-messages', payload: {} })

    // 2. 向上滚动回看历史时锁定视角并出现「回到底部」按钮，点击后恢复跟随
    Object.defineProperty(chatScroll, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(chatScroll, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(chatScroll, 'scrollTop', { value: 800, writable: true, configurable: true })
    fireEvent.scroll(chatScroll)
    expect(screen.queryByTestId('scroll-to-bottom')).toBeNull()
    // A small wheel movement must be enough to hold the viewport during a stream.
    chatScroll.scrollTop = 776
    fireEvent.scroll(chatScroll)
    expect(screen.getByTestId('scroll-to-bottom')).toBeVisible()
    chatScroll.scrollTop = 100
    fireEvent.scroll(chatScroll)
    const jumpBtn = screen.getByTestId('scroll-to-bottom')
    expect(jumpBtn).toBeVisible()
    fireEvent.click(jumpBtn)
    expect(chatScroll.scrollTop).toBe(1200)
    expect(screen.queryByTestId('scroll-to-bottom')).toBeNull()

    // Retain independent folding of simultaneous sections.
    const inspector = screen.getByTestId('stage-inspector')
    expect(screen.queryByTestId('inspector-sec-floor-queue')).toBeNull()
    const toggle = within(screen.getByTestId('inspector-sec-materials')).getByRole('button', { name: /本环材料/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(within(inspector).getByRole('button', { name: '公开真相' })).toBeVisible()
  })
})
