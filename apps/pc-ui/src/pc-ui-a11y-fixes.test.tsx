import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionLibrary } from './ProductionLibraryScreen'
import { ProductionSettings, ProductionShell } from './ProductionShell'
import type { PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function makeHostSnapshot(overrides?: Partial<{
  countdown: PcShellSnapshot['host']['countdown']
  countdownStatus: string
  tablet: PcShellSnapshot['tablet']
  host: Partial<PcShellSnapshot['host']>
  session: Partial<PcShellSnapshot['session']>
  setup: Partial<PcShellSnapshot['setup']>
}>): PcShellSnapshot {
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
      phases: [
        { number: 1, title: '开场', isCurrent: true, isPast: false, status: '' },
        { number: 2, title: '搜证', isCurrent: false, isPast: false, status: '' },
      ],
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [{ command: 'session.advance', label: '进入下一环', enabled: true }],
      ...overrides?.session,
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: '',
      pendingCorrection: null,
      messages: [
        { id: 'm1', author: '主持', text: '各位请先翻开第一幕剧本。', speechState: 'Ready', speechNote: '', canReplay: true },
      ],
      actions: [],
      ...(overrides?.countdown !== undefined ? { countdown: overrides.countdown } : {}),
      ...(overrides?.countdownStatus !== undefined ? { countdownStatus: overrides.countdownStatus } : {}),
      ...overrides?.host,
    },
    setup: {
      modelId: 'codex/gpt-6.2-sol',
      voiceId: '',
      autoRead: false,
      lightTheme: false,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [
        { id: 'codex/gpt-6.2-sol', provider: 'Codex CLI', label: 'GPT 6.2 Sol', availability: 'Available', supportedReasoningEfforts: ['medium'] },
      ],
      voices: [],
      ...overrides?.setup,
    },
    wizard: null,
    tablet: overrides?.tablet ?? null,
  }
}

function makeAdapter(getSnapshot: () => PcShellSnapshot, listeners: Set<() => void>, onCommand?: (req: { command: string; payload?: unknown }) => Promise<{ accepted: boolean; command: string }>) {
  return {
    getShellState: () => getSnapshot(),
    subscribeShell: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    readShellState: async () => getSnapshot(),
    dispose: () => {},
    command: onCommand ?? (async (req: { command: string }) => ({ accepted: true, command: req.command })),
  } as unknown as WebView2Adapter
}

describe('PC UI 无障碍修复回归测试', () => {
  it('席位设管理员弹窗打开时将焦点移入主操作按钮，Tab 留在弹窗内，Escape 与确认后焦点返回触发席位按钮', async () => {
    const tablet: PcShellSnapshot['tablet'] = {
      running: true,
      summary: '2 / 2',
      status: '已开',
      error: null,
      localUrl: 'http://10.0.12.8:5189/',
      joinedRoles: ['一号位', '二号位'],
      addresses: ['http://10.0.12.8:5189/'],
      selectedAddress: 'http://10.0.12.8:5189/',
      roles: [],
      grantStatus: '',
      devices: [
        { id: 'dev-1', label: '平板 1', roleName: '一号位', admin: false, online: true },
        { id: 'dev-2', label: '平板 2', roleName: '二号位', admin: true, online: true },
      ],
      seats: [
        { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, device: '平板 1', deviceId: 'dev-1', admin: false, online: true },
        { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, device: '平板 2', deviceId: 'dev-2', admin: true, online: true },
      ],
    }
    const snapshot = makeHostSnapshot({ tablet })
    const listeners = new Set<() => void>()
    const adapter = makeAdapter(() => snapshot, listeners)

    render(<ProductionShell adapter={adapter} />)

    const seat1 = screen.getByTestId('ctrl-seat-1') as HTMLButtonElement
    const seat2 = screen.getByTestId('ctrl-seat-2') as HTMLButtonElement
    seat1.focus()
    fireEvent.click(seat1)

    const popover = screen.getByTestId('seat-admin-popover')
    const grantBtn = screen.getByTestId('seat-admin-grant')
    expect(popover).toBeVisible()
    expect(document.activeElement).toBe(grantBtn)

    // Tab 停留在弹窗内，不跳到下一个席位按钮
    fireEvent.keyDown(window, { key: 'Tab' })
    expect(popover.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(seat2)

    // Escape 关闭弹窗并将焦点还原至触发席位按钮
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())
    expect(document.activeElement).toBe(seat1)

    // 再次打开并点击设为管理员，成功后关闭并还原焦点
    fireEvent.click(seat1)
    expect(document.activeElement).toBe(screen.getByTestId('seat-admin-grant'))
    fireEvent.click(screen.getByTestId('seat-admin-grant'))
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())
    expect(document.activeElement).toBe(seat1)

    // 管理员席位打开后焦点落到 900ms 长按撤销按钮，Escape 还原至 seat2
    seat2.focus()
    fireEvent.click(seat2)
    expect(document.activeElement).toBe(screen.getByTestId('seat-admin-revoke'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('seat-admin-popover')).toBeNull())
    expect(document.activeElement).toBe(seat2)
  })

  it('停靠倒计时移除逐秒 live-region，改为里程碑与状态变化播报', async () => {
    let snapshot = makeHostSnapshot()
    const listeners = new Set<() => void>()
    const adapter = makeAdapter(() => snapshot, listeners)
    const push = (next: PcShellSnapshot) => {
      snapshot = next
      act(() => {
        listeners.forEach(fn => fn())
      })
    }

    render(<ProductionShell adapter={adapter} />)

    const announcer = screen.getByTestId('countdown-announcer')
    expect(announcer).toHaveClass('sr-only')
    expect(announcer).toHaveAttribute('role', 'status')
    expect(announcer).toHaveAttribute('aria-live', 'polite')
    expect(announcer.textContent).toBe('')

    // 启动 10 分钟倒计时
    push(makeHostSnapshot({
      countdown: { version: 1, status: 'Running', totalSeconds: 600, remainingSeconds: 600, targetUtc: null },
    }))
    const ring = screen.getByTestId('countdown-ring')
    expect(ring).not.toHaveAttribute('role', 'status')
    expect(ring).not.toHaveAttribute('aria-live')
    expect(announcer.textContent).toBe('倒计时已开始，剩余 10 分钟')

    // 逐秒倒数不触发播报更新
    push(makeHostSnapshot({
      countdown: { version: 1, status: 'Running', totalSeconds: 600, remainingSeconds: 599, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时已开始，剩余 10 分钟')

    // 跨过 5 分钟里程碑
    push(makeHostSnapshot({
      countdown: { version: 1, status: 'Running', totalSeconds: 600, remainingSeconds: 300, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时剩余 5 分钟')

    // 5 分钟后逐秒不刷屏
    push(makeHostSnapshot({
      countdown: { version: 1, status: 'Running', totalSeconds: 600, remainingSeconds: 299, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时剩余 5 分钟')

    // 暂停与继续
    push(makeHostSnapshot({
      countdown: { version: 2, status: 'Paused', totalSeconds: 600, remainingSeconds: 299, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时已暂停')

    push(makeHostSnapshot({
      countdown: { version: 3, status: 'Running', totalSeconds: 600, remainingSeconds: 299, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时已继续')

    // 跨过 1 分钟里程碑
    push(makeHostSnapshot({
      countdown: { version: 3, status: 'Running', totalSeconds: 600, remainingSeconds: 60, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时剩余 1 分钟')

    // 到期
    push(makeHostSnapshot({
      countdown: { version: 4, status: 'Expired', totalSeconds: 600, remainingSeconds: 0, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('阅读时间到')

    // 从 Expired 直接延长 (+5 分钟) 或重开预设，不经过 Idle，仍应播报新倒计时并可再次触发里程碑与到期
    push(makeHostSnapshot({
      countdown: { version: 5, status: 'Running', totalSeconds: 300, remainingSeconds: 300, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时已开始，剩余 5 分钟')

    push(makeHostSnapshot({
      countdown: { version: 5, status: 'Running', totalSeconds: 300, remainingSeconds: 60, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时剩余 1 分钟')

    push(makeHostSnapshot({
      countdown: { version: 6, status: 'Expired', totalSeconds: 300, remainingSeconds: 0, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('阅读时间到')

    // 取消 / 归零
    push(makeHostSnapshot({
      countdown: { version: 7, status: 'Idle', totalSeconds: 0, remainingSeconds: 0, targetUtc: null },
    }))
    expect(announcer.textContent).toBe('倒计时已取消')
  })

  it('配对弹窗提示文字与虚拟网卡 .p5-nic.dim 在日夜主题下对比度均达到 WCAG AA >= 4.5:1', () => {
    const srcDir = path.resolve(import.meta.dirname)
    const p5Css = readFileSync(path.join(srcDir, 'styles/p5.css'), 'utf8')
    const stylesCss = readFileSync(path.join(srcDir, 'styles.css'), 'utf8')
    const tokens = JSON.parse(readFileSync(path.resolve(srcDir, '../../../design/tokens/paletale.tokens.json'), 'utf8'))

    // 不再对虚拟网卡整行施加低透明度 .44 / .82，且浅底色限定于 :not(.sel):not(:hover) 避免覆盖选中黄铜底与悬停态
    expect(p5Css).not.toMatch(/p5-nic\.dim\s*\{\s*opacity:\s*\.44/)
    expect(p5Css).toMatch(/#p5s1 \.nic\.dim\s*\{\s*opacity:\s*1;\s*border-style:\s*dashed;\s*\}/)
    expect(p5Css).toMatch(/\.fy-qr-dialog\.is-address \.p5-nic\.dim:not\(\.sel\):not\(:hover\),\s*#p5s1 \.nic\.dim:not\(\.sel\):not\(:hover\)\s*\{[^}]*background:/)
    expect(p5Css).toMatch(/#p5s1 \.nic\.dim\.sel\s*\{[^}]*opacity:\s*1/)
    expect(p5Css).toMatch(/\.fy-qr-dialog\.is-address \.p5-nic \.rec,\s*#p5s1 \.nic \.rec\s*\{[^}]*background:\s*var\(--panel\)/)
    expect(stylesCss).toMatch(/\.fy-pair-hint\s*\{[^}]*color:\s*var\(--ink2\)/)
    expect(stylesCss).toMatch(/\.fy-pair-qrhint\s*\{[^}]*color:\s*var\(--ink2\)/)

    const rgb = (hex: string) => hex.slice(1).match(/../g)!.map(pair => Number.parseInt(pair, 16))
    const blend = (f: number[], b: number[], a: number) => f.map((c, i) => c * a + b[i] * (1 - a))
    const lum = (c: number[]) => {
      const w = [0.2126729, 0.7151522, 0.072175]
      return c.reduce((sum, ch, i) => {
        const v = ch / 255
        return sum + w[i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      }, 0)
    }
    const ratio = (a: number[], b: number[]) => {
      const l1 = lum(a)
      const l2 = lum(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    for (const theme of ['dark', 'light'] as const) {
      const panel = rgb(tokens[theme].panel.$value.hex)
      const ink = rgb(tokens[theme].ink.$value.hex)
      const ink2 = rgb(tokens[theme].ink2.$value.hex)
      const ink3 = rgb(tokens[theme].ink3.$value.hex)
      const brass = rgb(tokens[theme].brass.$value.hex)
      const dimNicBg = blend(ink, panel, 0.02)
      // .rec uses opaque var(--panel) so it does not double-tint over .nic.sel
      const selNicRecBg = panel

      expect(ratio(ink2, panel)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(ink2, dimNicBg)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(ink3, dimNicBg)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(brass, selNicRecBg)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('Host 与 Settings 关键按钮满足 WCAG 2.5.3 Label in Name（可见文案包含于可访问名称中）', () => {
    const snapshot = makeHostSnapshot({
      host: {
        currentBgmId: 'bgm-1',
        currentBgmName: '雨夜低语',
        bgmTracks: [{ id: 'bgm-1', title: '雨夜低语', phaseTitle: '第一幕' }],
      },
      session: {
        submissionProgress: [
          { submissionId: 's1', title: '凶手投票', submittedCount: 2, requiredCount: 2, allCollected: true, revealed: true, unlockMaterialIds: [] },
        ],
      },
    })
    const listeners = new Set<() => void>()
    const adapter = makeAdapter(() => snapshot, listeners)

    render(<ProductionShell adapter={adapter} />)

    // HostDial 推进按钮
    const flowCta = screen.getByTestId('flow-cta')
    expect(flowCta).toHaveTextContent('推进')
    expect(flowCta).toHaveAccessibleName(/推进/)

    // Host 模型选择器按钮及其选项：图标为装饰性，不以「模型图标」前缀污染可访问名称
    const modelPill = screen.getByTestId('composer-model-pill')
    expect(modelPill).toHaveTextContent('GPT 6.2 Sol')
    expect(modelPill).toHaveAccessibleName(/^GPT 6\.2 Sol/)
    expect(modelPill.querySelector('.host-model-mark svg')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(modelPill)
    const hostModelOption = screen.getByRole('option', { name: /^GPT 6\.2 Sol/ })
    expect(hostModelOption.querySelector('.host-model-mark svg')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.keyDown(hostModelOption, { key: 'Escape' })

    // BGM 切歌按钮
    const bgmToggle = screen.getByTestId('bgm-list-toggle')
    expect(bgmToggle).toHaveTextContent('雨夜低语')
    expect(bgmToggle).toHaveAccessibleName(/雨夜低语/)

    // 私密提交已揭晓按钮
    fireEvent.click(screen.getByRole('button', { name: '私密提交' }))
    const revealedBtn = screen.getByRole('button', { name: '已揭晓' })
    expect(revealedBtn).toHaveTextContent('已揭晓')
    expect(revealedBtn).toHaveAccessibleName(/已揭晓/)

    // Host 更多菜单字幕字号按钮（4 档，stage 模式下显示「字」）
    fireEvent.keyDown(screen.getByRole('button', { name: '更多主持操作' }), { key: 'Enter' })
    for (const { value, label } of [
      { value: 'compact', label: '紧凑' },
      { value: 'standard', label: '标准' },
      { value: 'comfort', label: '舒适' },
      { value: 'theater', label: '剧场' },
    ]) {
      const hostSizeBtn = screen.getByTestId(`narration-size-${value}`)
      expect(hostSizeBtn).toHaveTextContent('字')
      expect(hostSizeBtn).toHaveAccessibleName(`字号 ${label}`)
    }

    cleanup()

    // Settings 页面按钮
    const settingsSnap = makeHostSnapshot({
      setup: {
        dictationAvailable: true,
        micTesting: false,
        microphones: ['系统默认'],
        dictationDevice: '系统默认',
      },
    })
    render(
      <TooltipProvider>
        <ProductionSettings state={settingsSnap} run={async () => true} />
      </TooltipProvider>,
    )

    // Settings 模型选择按钮及其选项：图标为装饰性，可访问名称直接以模型名开头
    const settingsModelTrigger = screen.getByRole('button', { name: /^GPT 6\.2 Sol.*模型选择/ })
    expect(settingsModelTrigger).toHaveTextContent('GPT 6.2 Sol')
    expect(settingsModelTrigger.querySelector('.host-model-mark svg')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(settingsModelTrigger)
    const settingsModelOption = screen.getByRole('option', { name: /^GPT 6\.2 Sol$/ })
    expect(settingsModelOption.querySelector('.host-model-mark svg')).toHaveAttribute('aria-hidden', 'true')
    fireEvent.keyDown(settingsModelOption, { key: 'Escape' })

    // Settings 试音按钮
    fireEvent.click(screen.getByRole('button', { name: '语音听写' }))
    const micBtn = screen.getByTestId('dictation-mic-test')
    expect(micBtn).toHaveTextContent('试音')
    expect(micBtn).toHaveAccessibleName(/试音/)

    // Settings 字幕字号按钮（4 档）
    fireEvent.click(screen.getByRole('button', { name: '外观' }))
    for (const px of ['16', '20', '24', '30']) {
      const sizeBtn = screen.getByTestId(`appearance-narration-${px}`)
      expect(sizeBtn).toHaveTextContent('字')
      expect(sizeBtn).toHaveAccessibleName(/^字/)
    }
  })

  it('剧本库被动锁定主按钮与原件切换按钮满足 WCAG 2.5.3 Label in Name', async () => {
    const libraryRow = {
      key: { packageId: 'pkg-a11y', packageVersion: '1.0', identity: 'id-a11y' },
      title: '合成无障碍剧本',
      playerCount: 5,
      canStart: true,
    }
    const adapter = {
      listLibrary: async () => [libraryRow],
      previewLibrary: async () => ({
        ...libraryRow,
        materialCount: 4,
        synopsis: '一段测试简介',
        roles: [{ name: '林医生', description: '值班医生' }],
        phases: [{ title: '开场' }],
      }),
      getIntroReview: async () => ({
        key: libraryRow.key,
        synopsisText: '一段测试简介',
        synopsisStatus: 'confirmed' as const,
        synopsisSources: [{ fileId: 'f1', pageNumber: 1, fileName: '公开.pdf' }],
        clueSources: [],
        roles: [{ roleId: 'r1', displayName: '林医生', description: '值班医生', status: 'confirmed' as const, imageUrl: null, sources: [] }],
      }),
      previewSourceThumbnail: async () => ({ url: 'https://thumbs.paletale.local/aabbccdd-p1-s760.jpg' }),
      selectLibrary: async () => ({ accepted: true, command: 'library.select' }),
      command: async (req: { command: string }) => ({ accepted: true, command: req.command }),
    } as unknown as WebView2Adapter

    const tablet: PcShellSnapshot['tablet'] = {
      running: true,
      storyControlMode: 'tablet-primary',
      summary: '1 / 5',
      status: '已开',
      error: null,
      localUrl: 'http://10.0.12.8:5189/',
      joinedRoles: [],
      addresses: ['http://10.0.12.8:5189/'],
      selectedAddress: 'http://10.0.12.8:5189/',
      roles: [],
      grantStatus: '',
      devices: [],
      seats: [],
    }

    render(
      <ProductionLibrary
        adapter={adapter}
        run={async () => true}
        tablet={tablet}
      />,
    )

    // passiveLocked 状态下，#gocta 可见文案为「平板主控」，可访问名称以「平板主控」开头
    const ctaBtn = await screen.findByTestId('shelf-detail-cta')
    expect(ctaBtn).toHaveTextContent('平板主控')
    expect(ctaBtn).toHaveAccessibleName('平板主控，由平板端选本开局')

    // 打开剧本详情抽屉并切换「原件」按钮，两种状态下可访问名称均包含可见文案「原件」
    fireEvent.click(screen.getByTestId('shelf-detail-source'))
    const sourceToggle = await screen.findByRole('button', { name: '查看原件源页' })
    expect(sourceToggle).toHaveTextContent('原件')
    expect(sourceToggle).toHaveAccessibleName(/原件/)

    fireEvent.click(sourceToggle)
    await waitFor(() => {
      expect(sourceToggle).toHaveAttribute('aria-pressed', 'true')
      expect(sourceToggle).toHaveAccessibleName('原件，返回剧本详情')
    })
    expect(sourceToggle).toHaveTextContent('原件')
  })
})
