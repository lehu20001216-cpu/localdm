import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

interface MockMessage {
  id: string
  author: string
  text: string
  speechState: 'Done' | 'Speaking' | 'Pending' | 'Failed'
  speechNote: string
  canReplay: boolean
}

function buildConversationMessages(historyCount: number): MockMessage[] {
  const messages: MockMessage[] = []
  for (let i = 1; i <= historyCount; i++) {
    if (i % 3 === 0) {
      messages.push({
        id: `hist-p-${i}`,
        author: i % 2 === 0 ? '一号位' : '二号位',
        text: `第 ${i} 条玩家发言：我在书房门外听到钟声响起，随后看到走廊尽头闪过一道人影，记录编号 EVIDENCE-ARCHIVE-2026-SECTION-${i}-VERIFIED。`,
        speechState: 'Done',
        speechNote: '',
        canReplay: false,
      })
    } else {
      messages.push({
        id: `hist-dm-${i}`,
        author: 'DM',
        text: `第 ${i} 条历史播报：夜色渐深，礼堂内的烛火微微摇曳，请各位结合手中线索核对时间线与动机细节。`,
        speechState: 'Done',
        speechNote: '',
        canReplay: true,
      })
    }
  }
  messages.push({
    id: 'latest-broadcast',
    author: 'DM',
    text: '最新主持人播报：各位请立刻回到大厅集合，第一轮搜证的隐藏机关已经触发，核验编码 EVIDENCE_ARCHIVE_2026_UNBROKEN_TOKEN_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_VERIFICATION_HASH_99887766554433221100，请在倒计时结束前确认你们的最终推理结论。',
    speechState: 'Done',
    speechNote: '',
    canReplay: true,
  })
  return messages
}

interface HostBridgeOptions {
  countdownStatus?: string
}

async function installHostBridge(page: Page, messages: MockMessage[], options: HostBridgeOptions = {}) {
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      try {
        const res = await page.request.get('http://127.0.0.1:4173' + u.pathname + u.search)
        await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
      } catch {
        await route.abort().catch(() => {})
      }
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  await page.addInitScript(({ initialMessages, countdownStatus }: { initialMessages: MockMessage[]; countdownStatus?: string }) => {
    const epoch = '77777777-7777-4777-8777-777777777777'
    let revision = 1

    const state = {
      page: 'host',
      session: {
        hasSession: true,
        sessionId: 'sess-host-viewport',
        revision: 1,
        state: 'Playing',
        label: '03:42',
        title: '请将我深埋',
        phaseTitle: '开场说明',
        guidance: '播放曲目 1，宣读开场引导并让玩家阅读桌面初始物料。',
        status: '已就绪',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '开场布置', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '开场说明', isCurrent: true, isPast: false, status: '进行中' },
          { number: 3, title: '第一轮搜证', isCurrent: false, isPast: false, status: '未开始' },
          { number: 4, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' },
        ],
        conditions: ['全员完成开场阅读'],
        pendingMaterials: ['环境线索'],
        releasedMaterials: ['现场平面图', '值班表'],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '推进', enabled: true },
          { command: 'session.pause-resume', label: '暂停本局', enabled: true },
        ],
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
        contextUsage: '上下文 18%',
        pendingCorrection: null,
        messages: initialMessages,
        hasEarlierMessages: false,
        isLoadingEarlierMessages: false,
        actions: [{ command: 'host.request-hint', label: '要一条提示', enabled: true }],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false,
        ...(countdownStatus !== undefined ? { countdownStatus } : {}),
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
        status: '已保存',
        models: [
          { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        ],
        voices: [
          { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' },
        ],
        chatWidth: 'Wide',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '',
        flowPrompt: '',
        canExportLogs: true,
        dictationAvailable: true,
        dictationMode: 'Vad',
        dictationVadSilenceMs: 700,
        dictationDevice: '系统默认',
        microphones: ['系统默认'],
        micTesting: false,
        micLevel: 0,
        lastSelectedPackageId: null,
        cloudVoiceNote: null,
      },
      wizard: null,
      tablet: {
        running: true,
        summary: '已加入 4 / 6',
        status: '已开',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['一号位', '二号位', '三号位', '四号位'],
        addresses: ['http://127.0.0.1:5188'],
        selectedAddress: 'http://127.0.0.1:5188',
        roles: [
          { label: '一号位', admin: true, cards: [] },
          { label: '二号位', admin: false, cards: [] },
          { label: '三号位', admin: false, cards: [] },
          { label: '四号位', admin: false, cards: [] },
        ],
        grantStatus: '',
        devices: [
          { id: 'dev-1', label: 'iPad 01', roleName: '一号位', admin: true, online: true },
          { id: 'dev-2', label: 'iPad 02', roleName: '二号位', admin: false, online: true },
          { id: 'dev-3', label: 'iPad 03', roleName: '三号位', admin: false, online: true },
          { id: 'dev-4', label: 'iPad 04', roleName: '四号位', admin: false, online: true },
        ],
        seats: [
          { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, online: true, device: 'iPad 01', admin: true, deviceId: 'dev-1' },
          { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, online: true, device: 'iPad 02', admin: false, deviceId: 'dev-2' },
          { roleId: 'r3', name: '三号位', image: null, joined: true, holding: false, online: true, device: 'iPad 03', admin: false, deviceId: 'dev-3' },
          { roleId: 'r4', name: '四号位', image: null, joined: true, holding: false, online: true, device: 'iPad 04', admin: false, deviceId: 'dev-4' },
          { roleId: 'r5', name: '五号位', image: null, joined: false, holding: false, online: false, device: null, admin: false, deviceId: null },
          { roleId: 'r6', name: '六号位', image: null, joined: false, holding: false, online: false, device: null, admin: false, deviceId: null },
        ],
      },
    }

    const listeners = new Set<(event: MessageEvent) => void>()

    const emitSnapshot = () => {
      revision += 1
      const msg = new MessageEvent('message', {
        data: {
          kind: 'snapshot',
          version: 1,
          epoch,
          revision,
          data: structuredClone(state),
        },
      })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__hostTestBridge', {
      value: {
        pushMessage: (msg: MockMessage) => {
          state.host.messages = [...state.host.messages, msg]
          emitSnapshot()
        },
        setGenerating: (generating: boolean) => {
          state.host.isGenerating = generating
          state.host.isBusy = generating
          emitSnapshot()
        },
      },
    })

    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener(_type: string, fn: (event: MessageEvent) => void) {
            listeners.add(fn)
          },
          removeEventListener(_type: string, fn: (event: MessageEvent) => void) {
            listeners.delete(fn)
          },
          postMessage(req: { requestId?: string; epoch?: string; revision?: number; command?: string }) {
            const cmd = req?.command
            const data = cmd === 'state.get'
              ? structuredClone(state)
              : cmd === 'library.list'
                ? []
                : { accepted: true, command: cmd }
            const resp = new MessageEvent('message', {
              data: { version: 1, requestId: req.requestId, epoch: req.epoch ?? epoch, revision: req.revision ?? revision, ok: true, data },
            })
            queueMicrotask(() => listeners.forEach(fn => fn(resp)))
          },
        },
      },
      writable: false,
    })
  }, { initialMessages: messages, countdownStatus: options.countdownStatus })

  await page.goto('https://paletale.local/index.html')
  await page.locator('#dm-v2 .sc.on[data-live-scene="host"]').waitFor({ state: 'visible', timeout: 10000 })
  await page.evaluate(() => document.fonts.ready)
}

test.describe('PC Host View: Unified Scrollable Chat Feed & Viewport-Adaptive Layout', () => {
  const desktopViewports = [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1440, height: 820 },
    { width: 1920, height: 1000 },
  ] as const

  for (const vp of desktopViewports) {
    test(`anti-clipping & zero outer vertical overflow at ${vp.width}x${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp)
      await installHostBridge(page, buildConversationMessages(32))

      const phaseBar = page.getByTestId('catalog-pill')
      const advanceBtn = page.getByTestId('flow-cta')
      const composer = page.getByTestId('composer')
      const chatFeed = page.getByTestId('chat-scroll')

      await expect(phaseBar).toBeVisible()
      await expect(phaseBar).toContainText('开场说明')
      await expect(advanceBtn).toBeVisible()
      await expect(advanceBtn).toContainText('推进')
      await expect(composer).toBeVisible()
      await expect(chatFeed).toBeVisible()

      for (const [label, locator] of [
        ['phase progress bar (.now)', phaseBar],
        ['advance button (推进)', advanceBtn],
        ['chat input box (composer)', composer],
        ['unified chat feed (chat-scroll)', chatFeed],
      ] as const) {
        const box = await locator.boundingBox()
        expect(box, `${label} must have a boundingBox`).not.toBeNull()
        expect(box!.height, `${label} height must be > 0`).toBeGreaterThan(0)
        expect(box!.y, `${label} top must be >= 0`).toBeGreaterThanOrEqual(0)
        expect(box!.y + box!.height, `${label} bottom must be <= viewport height ${vp.height}`).toBeLessThanOrEqual(vp.height + 1)
      }

      const overflowMetrics = await page.evaluate(() => {
        const shell = document.getElementById('dm-v2')!
        const frame = shell.closest('.v2-viewport-frame') as HTMLElement
        return {
          innerHeight: window.innerHeight,
          docScrollHeight: document.documentElement.scrollHeight,
          frameScrollHeight: frame.scrollHeight,
          frameClientHeight: frame.clientHeight,
          shellScrollHeight: shell.scrollHeight,
          shellClientHeight: shell.clientHeight,
        }
      })

      expect(overflowMetrics.docScrollHeight).toBeLessThanOrEqual(overflowMetrics.innerHeight + 1)
      expect(overflowMetrics.frameScrollHeight).toBeLessThanOrEqual(overflowMetrics.frameClientHeight + 1)
      expect(overflowMetrics.shellScrollHeight).toBeLessThanOrEqual(overflowMetrics.shellClientHeight + 1)
    })
  }

  test('real mouse wheel scrolls history and latest broadcast together, prevents text clipping, and toggles 回到最新', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await installHostBridge(page, buildConversationMessages(32))

    const chatFeed = page.getByTestId('chat-scroll')
    const latestBroadcast = page.getByTestId('current-subtitle')
    const backToLatest = page.getByTestId('scroll-to-bottom')

    await expect(chatFeed).toBeVisible()
    await expect(latestBroadcast).toBeVisible()
    await expect(latestBroadcast).toContainText('最新主持人播报')
    await expect(latestBroadcast).toContainText('EVIDENCE_ARCHIVE_2026_UNBROKEN_TOKEN')

    // 1. Verify latest broadcast lives INSIDE the exact same scroll container as historical messages
    // and long unbroken alphanumeric token inside .say wraps without horizontal overflow
    const containmentAndWrapping = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const latest = document.querySelector('[data-testid="current-subtitle"]') as HTMLElement
      const histItem = feed.querySelector('[data-msg-id="hist-dm-31"]') as HTMLElement
      const allItems = Array.from(feed.querySelectorAll<HTMLElement>('p, .say'))
      const clippedItems = allItems
        .filter(el => el.scrollWidth > el.clientWidth + 1)
        .map(el => ({ text: (el.textContent ?? '').slice(0, 30), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))

      return {
        latestInsideFeed: feed.contains(latest),
        histInsideFeed: Boolean(histItem && feed.contains(histItem)),
        feedScrollHeight: feed.scrollHeight,
        feedClientHeight: feed.clientHeight,
        feedScrollTop: feed.scrollTop,
        feedScrollWidth: feed.scrollWidth,
        feedClientWidth: feed.clientWidth,
        latestScrollWidth: latest.scrollWidth,
        latestClientWidth: latest.clientWidth,
        clippedItems,
      }
    })

    expect(containmentAndWrapping.latestInsideFeed).toBe(true)
    expect(containmentAndWrapping.histInsideFeed).toBe(true)
    expect(containmentAndWrapping.feedScrollHeight).toBeGreaterThan(containmentAndWrapping.feedClientHeight + 200)
    // Auto-scrolled to bottom on initial load
    expect(
      containmentAndWrapping.feedScrollHeight - containmentAndWrapping.feedScrollTop - containmentAndWrapping.feedClientHeight,
    ).toBeLessThanOrEqual(4)
    // No horizontal text clipping anywhere in the feed (including unbroken token in .say)
    expect(containmentAndWrapping.feedScrollWidth).toBeLessThanOrEqual(containmentAndWrapping.feedClientWidth + 1)
    expect(containmentAndWrapping.latestScrollWidth).toBeLessThanOrEqual(containmentAndWrapping.latestClientWidth + 1)
    expect(containmentAndWrapping.clippedItems).toEqual([])
    // Back-to-latest button is hidden at bottom
    await expect(backToLatest).toHaveCount(0)

    // 2. Real mouse wheel UP over the chat feed
    const feedBox = (await chatFeed.boundingBox())!
    const wheelX = feedBox.x + feedBox.width / 2
    const wheelY = feedBox.y + feedBox.height / 2

    const beforeWheel = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const latest = document.querySelector('[data-testid="current-subtitle"]') as HTMLElement
      const histItem = feed.querySelector('[data-msg-id="hist-dm-31"]') as HTMLElement
      return {
        scrollTop: feed.scrollTop,
        latestTop: latest.getBoundingClientRect().top,
        histTop: histItem.getBoundingClientRect().top,
      }
    })

    await page.mouse.move(wheelX, wheelY)
    await page.mouse.wheel(0, -240)
    await expect
      .poll(
        async () =>
          page.evaluate(() => (document.querySelector('[data-testid="chat-scroll"]') as HTMLElement).scrollTop),
        { timeout: 3000 },
      )
      .toBeLessThan(beforeWheel.scrollTop - 40)

    const afterFirstWheelUp = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const latest = document.querySelector('[data-testid="current-subtitle"]') as HTMLElement
      const histItem = feed.querySelector('[data-msg-id="hist-dm-31"]') as HTMLElement
      return {
        scrollTop: feed.scrollTop,
        latestTop: latest.getBoundingClientRect().top,
        histTop: histItem.getBoundingClientRect().top,
      }
    })

    // Both history item and latest broadcast moved down together by the exact same vertical delta
    const scrollDelta = beforeWheel.scrollTop - afterFirstWheelUp.scrollTop
    expect(scrollDelta).toBeGreaterThan(40)
    const latestDelta = afterFirstWheelUp.latestTop - beforeWheel.latestTop
    const histDelta = afterFirstWheelUp.histTop - beforeWheel.histTop
    expect(latestDelta).toBeGreaterThan(40)
    expect(Math.abs(latestDelta - histDelta)).toBeLessThanOrEqual(2)
    expect(Math.abs(latestDelta - scrollDelta)).toBeLessThanOrEqual(2)

    // Wheel further up into older history
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -320)
    }

    await expect
      .poll(
        async () =>
          page.evaluate(() => (document.querySelector('[data-testid="chat-scroll"]') as HTMLElement).scrollTop),
        { timeout: 3000 },
      )
      .toBeLessThan(beforeWheel.scrollTop - 400)

    // 「回到最新」button must now be visible
    await expect(backToLatest).toBeVisible()
    await expect(backToLatest).toContainText('回到最新')

    const scrollTopWhileReadingHistory = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      return feed.scrollTop
    })
    expect(scrollTopWhileReadingHistory).toBeLessThan(beforeWheel.scrollTop - 400)

    // 3. Incoming message while scrolled up must NOT hijack the user's scroll position
    await page.evaluate(() => {
      const bridge = (window as unknown as { __hostTestBridge: { pushMessage: (m: Record<string, unknown>) => void } }).__hostTestBridge
      bridge.pushMessage({
        id: 'incoming-while-scrolled-up',
        author: 'DM',
        text: '补充提示：请继续检查走廊尽头的壁炉，不要遗漏隐藏的钥匙。',
        speechState: 'Done',
        speechNote: '',
        canReplay: true,
      })
    })
    await expect(latestBroadcast).toContainText('补充提示')

    const scrollTopAfterIncoming = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      return feed.scrollTop
    })
    expect(Math.abs(scrollTopAfterIncoming - scrollTopWhileReadingHistory)).toBeLessThanOrEqual(5)
    await expect(backToLatest).toBeVisible()

    // 4. Real mouse wheel DOWN partially moves feed downward
    await page.mouse.wheel(0, 200)
    await expect
      .poll(
        async () =>
          page.evaluate(() => (document.querySelector('[data-testid="chat-scroll"]') as HTMLElement).scrollTop),
        { timeout: 3000 },
      )
      .toBeGreaterThan(scrollTopAfterIncoming + 40)

    // 5. Real click on 「回到最新」 (NO force: true) smoothly scrolls back to bottom and hides button
    await backToLatest.click()
    await expect(backToLatest).toHaveCount(0, { timeout: 3000 })

    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
            return feed.scrollHeight - feed.scrollTop - feed.clientHeight
          }),
        { timeout: 3000 },
      )
      .toBeLessThanOrEqual(4)

    // Verify latest incoming message is visible inside the feed viewport
    const latestVisibleInFeed = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const latest = document.querySelector('[data-testid="current-subtitle"]') as HTMLElement
      const feedRect = feed.getBoundingClientRect()
      const latestRect = latest.getBoundingClientRect()
      return {
        text: latest.textContent ?? '',
        topVisible: latestRect.top >= feedRect.top - 2,
        bottomVisible: latestRect.bottom <= feedRect.bottom + 2,
      }
    })
    expect(latestVisibleInFeed.text).toContain('补充提示')
    expect(latestVisibleInFeed.topVisible).toBe(true)
    expect(latestVisibleInFeed.bottomVisible).toBe(true)
  })

  test('preserves chronological DOM order when player message arrives after host broadcast and shows thinking indicator while generating', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await installHostBridge(page, buildConversationMessages(8))

    const latestBroadcast = page.getByTestId('current-subtitle')
    await expect(latestBroadcast).toHaveCount(1)
    await expect(latestBroadcast).toContainText('最新主持人播报')

    // Player sends a message after the latest host broadcast, and host starts generating
    await page.evaluate(() => {
      const bridge = (window as unknown as {
        __hostTestBridge: {
          pushMessage: (m: Record<string, unknown>) => void
          setGenerating: (generating: boolean) => void
        }
      }).__hostTestBridge
      bridge.pushMessage({
        id: 'player-after-broadcast',
        author: '一号位',
        text: '我申请检查壁炉后面的暗格。',
        speechState: 'Done',
        speechNote: '',
        canReplay: false,
      })
      bridge.setGenerating(true)
    })

    const thinkingIndicator = page.locator('[data-testid="chat-scroll"] [role="status"][aria-label="主持人正在想"]')
    await expect(thinkingIndicator).toBeVisible()
    await expect(page.getByTestId('current-subtitle')).toHaveCount(1)

    const orderWhileGenerating = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const prevHost = feed.querySelector('[data-msg-id="latest-broadcast"]') as HTMLElement
      const playerMsg = feed.querySelector('[data-msg-id="player-after-broadcast"]') as HTMLElement
      const thinking = feed.querySelector('[role="status"][aria-label="主持人正在想"]') as HTMLElement
      return {
        hostBeforePlayer: Boolean(prevHost && playerMsg && (prevHost.compareDocumentPosition(playerMsg) & Node.DOCUMENT_POSITION_FOLLOWING)),
        playerBeforeThinking: Boolean(playerMsg && thinking && (playerMsg.compareDocumentPosition(thinking) & Node.DOCUMENT_POSITION_FOLLOWING)),
      }
    })
    expect(orderWhileGenerating.hostBeforePlayer).toBe(true)
    expect(orderWhileGenerating.playerBeforeThinking).toBe(true)

    // Host finishes generating a new reply: thinking disappears and new reply appears after the player message
    await page.evaluate(() => {
      const bridge = (window as unknown as {
        __hostTestBridge: {
          pushMessage: (m: Record<string, unknown>) => void
          setGenerating: (generating: boolean) => void
        }
      }).__hostTestBridge
      bridge.pushMessage({
        id: 'host-reply-after-player',
        author: 'DM',
        text: '暗格中藏着一封未寄出的信件，火漆印尚未完全凝固。',
        speechState: 'Done',
        speechNote: '',
        canReplay: true,
      })
      bridge.setGenerating(false)
    })

    await expect(thinkingIndicator).toHaveCount(0)
    await expect(page.getByTestId('current-subtitle')).toHaveCount(1)
    await expect(page.getByTestId('current-subtitle')).toContainText('暗格中藏着一封未寄出的信件')

    const orderAfterReply = await page.evaluate(() => {
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const playerMsg = feed.querySelector('[data-msg-id="player-after-broadcast"]') as HTMLElement
      const newHost = feed.querySelector('[data-msg-id="host-reply-after-player"]') as HTMLElement
      return Boolean(playerMsg && newHost && (playerMsg.compareDocumentPosition(newHost) & Node.DOCUMENT_POSITION_FOLLOWING))
    })
    expect(orderAfterReply).toBe(true)
  })

  test('active docked countdown banner stays within column 1 at 1280x720 without overlapping aside.ans', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await installHostBridge(page, buildConversationMessages(12), { countdownStatus: '倒计时 04:59' })

    const countdown = page.getByTestId('countdown-ring')
    const asideAns = page.locator('#dm-v2 .sc.on[data-live-scene="host"] > aside.ans')

    await expect(countdown).toBeVisible()
    await expect(asideAns).toBeVisible()
    await expect(countdown).toContainText('04:59')

    const layout = await page.evaluate(() => {
      const cdn = document.querySelector('[data-testid="countdown-ring"]') as HTMLElement
      const ans = document.querySelector('#dm-v2 .sc.on[data-live-scene="host"] > aside.ans') as HTMLElement
      const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      const cdnRect = cdn.getBoundingClientRect()
      const ansRect = ans.getBoundingClientRect()
      const feedRect = feed.getBoundingClientRect()
      return {
        cdnLeft: cdnRect.left,
        cdnRight: cdnRect.right,
        cdnBottom: cdnRect.bottom,
        cdnScrollWidth: cdn.scrollWidth,
        cdnClientWidth: cdn.clientWidth,
        ansLeft: ansRect.left,
        feedLeft: feedRect.left,
        feedRight: feedRect.right,
        feedTop: feedRect.top,
      }
    })

    expect(layout.cdnLeft).toBeGreaterThanOrEqual(0)
    expect(layout.cdnRight).toBeLessThanOrEqual(layout.ansLeft + 1)
    expect(layout.cdnRight).toBeLessThanOrEqual(layout.feedRight + 2)
    expect(layout.cdnBottom).toBeLessThanOrEqual(layout.feedTop + 2)
    expect(layout.cdnScrollWidth).toBeLessThanOrEqual(layout.cdnClientWidth + 1)
  })

  const messageCountMatrix = [
    { label: '0 messages', totalCount: 0, build: () => [] as MockMessage[] },
    { label: '1 message', totalCount: 1, build: () => buildConversationMessages(0) },
    { label: '52 messages', totalCount: 52, build: () => buildConversationMessages(51) },
  ] as const

  const lockViewports = [
    { width: 1280, height: 720 },
    { width: 1440, height: 820 },
  ] as const

  for (const vp of lockViewports) {
    for (const scenario of messageCountMatrix) {
      test(`viewport lock & real mouse wheel isolation (${scenario.label}) at ${vp.width}x${vp.height}`, async ({ page }) => {
        await page.setViewportSize(vp)
        await installHostBridge(page, scenario.build())

        const phaseBar = page.getByTestId('catalog-pill')
        const advanceBtn = page.getByTestId('flow-cta')
        const composer = page.getByTestId('composer')
        const chatFeed = page.getByTestId('chat-scroll')

        await expect(phaseBar).toBeVisible()
        await expect(advanceBtn).toBeVisible()
        await expect(composer).toBeVisible()
        await expect(chatFeed).toBeVisible()

        // Bottom controls (.now, 推进, composer) remain 100% inside the viewport
        for (const [label, locator] of [
          ['phase progress bar (.now)', phaseBar],
          ['advance button (推进)', advanceBtn],
          ['composer', composer],
        ] as const) {
          const box = await locator.boundingBox()
          expect(box, `${label} must have a boundingBox`).not.toBeNull()
          expect(box!.height, `${label} height must be > 0`).toBeGreaterThan(0)
          expect(box!.y, `${label} top must be >= 0`).toBeGreaterThanOrEqual(0)
          expect(box!.y + box!.height, `${label} bottom must be <= viewport height ${vp.height}`).toBeLessThanOrEqual(vp.height)
        }

        const readScrollMetrics = () =>
          page.evaluate(() => {
            const shell = document.getElementById('dm-v2')!
            const frame = shell.closest('.v2-viewport-frame') as HTMLElement
            const feed = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
            return {
              frameScrollHeight: frame.scrollHeight,
              frameClientHeight: frame.clientHeight,
              frameScrollTop: frame.scrollTop,
              docScrollTop: document.documentElement.scrollTop,
              docScrollHeight: document.documentElement.scrollHeight,
              innerHeight: window.innerHeight,
              feedScrollHeight: feed.scrollHeight,
              feedClientHeight: feed.clientHeight,
              feedScrollTop: feed.scrollTop,
            }
          })

        const before = await readScrollMetrics()
        expect(Math.abs(before.frameScrollHeight - before.frameClientHeight)).toBeLessThanOrEqual(1)
        expect(before.frameScrollTop).toBe(0)
        expect(before.docScrollTop).toBe(0)
        expect(before.docScrollHeight).toBeLessThanOrEqual(before.innerHeight + 1)

        // Wheel over the host stage (outside .hist, e.g. over .now / stage bottom) and over .hist
        const feedBox = (await chatFeed.boundingBox())!
        const stageBox = (await page.locator('#dm-v2 .sc.on[data-live-scene="host"]').boundingBox())!
        const nowBox = (await phaseBar.boundingBox())!

        // First wheel over the non-scrollable host stage chrome (.now area)
        await page.mouse.move(nowBox.x + nowBox.width / 2, nowBox.y + nowBox.height / 2)
        await page.mouse.wheel(0, 320)
        await page.mouse.wheel(0, -320)

        const afterStageWheel = await readScrollMetrics()
        expect(Math.abs(afterStageWheel.frameScrollHeight - afterStageWheel.frameClientHeight)).toBeLessThanOrEqual(1)
        expect(afterStageWheel.frameScrollTop).toBe(0)
        expect(afterStageWheel.docScrollTop).toBe(0)

        // Now wheel over the chat feed (.hist)
        await page.mouse.move(feedBox.x + feedBox.width / 2, feedBox.y + feedBox.height / 2)
        if (scenario.totalCount >= 50) {
          expect(before.feedScrollHeight).toBeGreaterThan(before.feedClientHeight + 200)
          const initialFeedTop = afterStageWheel.feedScrollTop
          await page.mouse.wheel(0, -360)
          await expect
            .poll(async () => (await readScrollMetrics()).feedScrollTop, { timeout: 3000 })
            .toBeLessThan(initialFeedTop - 40)

          const afterFeedWheelUp = await readScrollMetrics()
          expect(Math.abs(afterFeedWheelUp.frameScrollHeight - afterFeedWheelUp.frameClientHeight)).toBeLessThanOrEqual(1)
          expect(afterFeedWheelUp.frameScrollTop).toBe(0)
          expect(afterFeedWheelUp.docScrollTop).toBe(0)

          await page.mouse.wheel(0, 200)
          await expect
            .poll(async () => (await readScrollMetrics()).feedScrollTop, { timeout: 3000 })
            .toBeGreaterThan(afterFeedWheelUp.feedScrollTop + 20)
        } else {
          await page.mouse.wheel(0, -240)
          await page.mouse.wheel(0, 240)
        }

        // Also wheel near the top-left of the host stage to ensure outer frame never moves
        await page.mouse.move(stageBox.x + 12, stageBox.y + 12)
        await page.mouse.wheel(0, 240)

        const afterAll = await readScrollMetrics()
        expect(Math.abs(afterAll.frameScrollHeight - afterAll.frameClientHeight)).toBeLessThanOrEqual(1)
        expect(afterAll.frameScrollTop).toBe(0)
        expect(afterAll.docScrollTop).toBe(0)
      })
    }
  }

  test('narrow viewport (<= 1100px) preserves default outer scroll and does not squash .hist to 11rem', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await installHostBridge(page, buildConversationMessages(20))

    const narrowMetrics = await page.evaluate(() => {
      const shell = document.getElementById('dm-v2')!
      const frame = shell.closest('.v2-viewport-frame') as HTMLElement
      const hist = document.querySelector('[data-testid="chat-scroll"]') as HTMLElement
      return {
        frameOverflowY: getComputedStyle(frame).overflowY,
        histMaxHeight: getComputedStyle(hist).maxHeight,
        histHeight: hist.getBoundingClientRect().height,
      }
    })

    expect(narrowMetrics.frameOverflowY).toBe('auto')
    expect(narrowMetrics.histMaxHeight).toBe('none')
    expect(narrowMetrics.histHeight).toBeGreaterThan(200)
  })
})
