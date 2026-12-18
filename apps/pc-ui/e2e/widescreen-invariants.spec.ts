import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

type StartPage = 'host' | 'library' | 'settings'

async function installProductionBridge(page: Page, initialPage: StartPage) {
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

  await page.addInitScript((startPage: StartPage) => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    const commands: string[] = []

    const phases = Array.from({ length: 28 }, (_, i) => ({
      number: i + 1,
      title: i === 0 ? '开场布置' : i === 1 ? '开场说明' : i === 2 ? '开场交流' : `第${i + 1}环流程`,
      isCurrent: i === 1,
      isPast: i < 1,
      status: i < 1 ? '已完成' : i === 1 ? '进行中' : '未开始',
    }))

    // 220+ 字长开场白，覆盖宽屏居中阅读列与滚动区几何测试
    const longOpening =
      '欢迎大家来玩《请将我深埋》。这是一个以本格推理小说形式写成的剧本推理游戏。过程中如果我扮演某个角色，会先告诉大家我是谁；其他时候，我会以主持人的身份陪大家阅读与推理。我的表情和动作不用当作线索。那么，各位读者朋友，我们的故事现在开始。请打开面前的环境线索和手机卡，先各自仔细阅读一遍桌面上的公开案情与时间线记录，确认自己手里的人物背景与关系图谱，再互相核对细节并进入自由交流环节，过程中如有疑问可以随时向我提问。'

    const state = {
      page: startPage,
      session: {
        hasSession: true,
        sessionId: 'sess-wide',
        revision: 1,
        state: 'Playing',
        label: '0:12',
        title: '请将我深埋',
        phaseTitle: '开场说明',
        guidance: '播放曲目 1，宣读开场引导并让玩家阅读桌面初始物料。',
        status: '已恢复《请将我深埋》进度至「开场说明」。',
        statusIsSuccess: true,
        phases,
        conditions: ['玩家完成首批材料阅读。'],
        pendingMaterials: ['环境线索与手机卡'],
        releasedMaterials: [] as string[],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '进入开场交流', enabled: true },
          { command: 'session.release', label: '发放材料 环境线索与手机卡', enabled: true },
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
        pendingCorrection: null as string | null,
        messages: [
          {
            id: 'm1',
            author: 'DM',
            text: '请操作者先把故事简介海报、六份环境线索和六张未解锁的手机卡摆上桌。每位玩家面前各放一份环境和一张手机卡，准备好后点击进入下一环节。',
            speechState: 'Done',
            speechNote: '',
            canReplay: false,
          },
          { id: 'm2', author: '玩家', text: '现在这个环节需要做什么？', speechState: 'Done', speechNote: '', canReplay: false },
          { id: 'm3', author: 'DM', text: longOpening, speechState: 'Done', speechNote: '', canReplay: true },
        ],
        hasEarlierMessages: false,
        isLoadingEarlierMessages: false,
        actions: [
          { command: 'host.request-hint', label: '要一条提示', enabled: true },
        ],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false,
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
          { id: 'codex/gpt-5.4', provider: 'Codex CLI', label: 'GPT-5.4', availability: 'Available', supportedReasoningEfforts: ['medium', 'high', 'xhigh'] },
        ],
        voices: [
          { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' },
          { id: 'zh-CN-YunxiNeural', label: '云希' },
        ],
        chatWidth: 'Wide' as const,
        mineruExecutable: 'C:\\Tools\\mineru.exe',
        ocrPythonPath: 'C:\\Python312\\python.exe',
        hostPrompt: '你是资深剧本推理主持人，负责引导流程与把控节奏。\n保持悬念感，不剧透关键真相。',
        flowPrompt: '按环节推进桌面材料发放与玩家讨论。',
        canExportLogs: true,
        dictationAvailable: true,
        dictationMode: 'Vad' as const,
        dictationVadSilenceMs: 700,
        dictationDevice: '系统默认',
        microphones: ['系统默认', '桌面麦克风 (USB Audio)'],
        micTesting: false,
        micLevel: 0,
        lastSelectedPackageId: null as string | null,
        cloudVoiceNote: null as string | null,
      },
      wizard: null,
      tablet: {
        running: true,
        summary: '已加入 2 / 6：一号位、二号位',
        status: '已开',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['一号位', '二号位'],
        addresses: ['http://127.0.0.1:5188', 'http://192.168.1.24:5188'],
        selectedAddress: 'http://127.0.0.1:5188',
        roles: [
          { label: '一号位', admin: true, cards: [{ label: '手机卡', granted: true }] },
          { label: '二号位', admin: false, cards: [{ label: '手机卡', granted: false }] },
        ],
        grantStatus: '',
        devices: [
          { id: 'dev-1', label: 'iPad Pro 01', roleName: '一号位', admin: true, online: true },
          { id: 'dev-2', label: 'Galaxy Tab 02', roleName: '二号位', admin: false, online: true },
        ],
      },
    }

    const library = [
      { key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-pkg-1' }, title: '请将我深埋', playerCount: 6, canStart: true },
      { key: { packageId: 'pkg-2', packageVersion: '1.0', identity: 'id-pkg-2' }, title: 'K16-血色唐人街', playerCount: 6, canStart: true },
      { key: { packageId: 'pkg-3', packageVersion: '1.0', identity: 'id-pkg-3' }, title: '孽岛疑云', playerCount: 5, canStart: true },
      { key: { packageId: 'pkg-4', packageVersion: '1.0', identity: 'id-pkg-4' }, title: '瑾园孤花', playerCount: 6, canStart: true },
      { key: { packageId: 'pkg-5', packageVersion: '1.0', identity: 'id-pkg-5' }, title: '加个v呗', playerCount: 4, canStart: true },
    ]

    const buildPreview = (pkg?: { packageId?: string }) => {
      const row = library.find(item => item.key.packageId === pkg?.packageId) ?? library[0]
      return {
        key: row.key,
        title: row.title,
        playerCount: row.playerCount,
        canStart: row.canStart,
        materialCount: 18,
        synopsis: `《${row.title}》是一部 ${row.playerCount} 人沉浸式推理剧本，包含多轮搜证与线索核验。`,
        roles: Array.from({ length: row.playerCount }, (_, idx) => ({
          name: `${row.title}·角色${idx + 1}`,
          description: `第 ${idx + 1} 号位公开人物简介。`,
        })),
        phases: [
          { title: '开场说明' },
          { title: '第一轮搜证' },
          { title: '集中讨论' },
          { title: '指认投票' },
          { title: '真相复盘' },
        ],
      }
    }

    const buildIntroReview = (pkg?: { packageId?: string }) => {
      const row = library.find(item => item.key.packageId === pkg?.packageId) ?? library[0]
      return {
        key: row.key,
        synopsisText: `《${row.title}》公开背景：雨夜老宅内发现一封未署名遗嘱，各怀心思的客人聚集于此。`,
        synopsisStatus: 'confirmed' as const,
        synopsisSources: [{ fileId: 'src-1', fileName: '主持人手册.pdf', pageNumber: 1 }],
        roles: Array.from({ length: row.playerCount }, (_, idx) => ({
          roleId: `role-${idx + 1}`,
          displayName: `角色${idx + 1}`,
          description: `这是《${row.title}》第 ${idx + 1} 位角色的公开身份说明。`,
          status: 'confirmed' as const,
          imageUrl: null,
          sources: [{ fileId: `role-src-${idx + 1}`, fileName: `角色本${idx + 1}.pdf`, pageNumber: 1 }],
        })),
      }
    }

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', {
        data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) },
      })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__testBridge', {
      value: {
        commands: () => [...commands],
        clearCommands: () => { commands.length = 0 },
        getDictationState: () => ({
          isListening: state.host.isListening,
          dictationProcessing: state.host.dictationProcessing,
          inputText: state.host.inputText,
        }),
        applyPatch: (patch: {
          page?: StartPage | 'wizard'
          session?: Record<string, unknown>
          host?: Record<string, unknown>
          setup?: Record<string, unknown>
          tablet?: Record<string, unknown>
          wizard?: Record<string, unknown> | null
        }) => {
          const assignDefined = (target: Record<string, unknown>, src?: Record<string, unknown>) => {
            if (!src) return
            for (const [k, v] of Object.entries(src)) {
              if (v === undefined) delete target[k]
              else target[k] = v
            }
          }
          if (patch.page !== undefined) (state as unknown as Record<string, unknown>).page = patch.page
          if (patch.wizard !== undefined) (state as unknown as Record<string, unknown>).wizard = patch.wizard
          assignDefined(state.session as unknown as Record<string, unknown>, patch.session)
          assignDefined(state.host as unknown as Record<string, unknown>, patch.host)
          assignDefined(state.setup as unknown as Record<string, unknown>, patch.setup)
          assignDefined(state.tablet as unknown as Record<string, unknown>, patch.tablet)
          emitSnapshot()
        },
      },
    })

    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: {
            version: number
            requestId: string
            epoch: string
            revision: number
            command: string
            payload?: Record<string, unknown>
          }) => {
            commands.push(req.command)

            let shouldEmitSnapshot = true
            if (req.command === 'host.load-earlier-messages') {
              state.host.messages.unshift({ id: 'm0', author: 'DM', text: '已载入更早的消息', canReplay: false, speechState: 'Done', speechNote: '' })
              state.host.hasEarlierMessages = false
            } else if (req.command === 'nav.library') {
              state.page = 'library'
            } else if (req.command === 'nav.host') {
              state.page = 'host'
            } else if (req.command === 'nav.settings') {
              state.page = 'settings'
            } else if (req.command === 'voice.toggle') {
              if (!state.host.isListening && !state.host.dictationProcessing) {
                state.host.isListening = true
                state.host.dictationProcessing = false
                state.host.dictationPartial = '嗯那个帮我把现场线索'
                state.host.inputText = ''
              } else if (state.host.isListening) {
                state.host.isListening = false
                state.host.dictationProcessing = true
                setTimeout(() => {
                  state.host.dictationProcessing = false
                  state.host.dictationPartial = ''
                  state.host.inputText = '帮我把现场线索发给每位玩家。'
                  emitSnapshot()
                }, 40)
              }
            } else if (req.command === 'voice.cancel') {
              // 真实宿主清空听写状态与已整理草稿
              state.host.isListening = false
              state.host.dictationProcessing = false
              state.host.dictationPartial = ''
              state.host.inputText = ''
            } else if (req.command === 'library.select') {
              const pkg = req.payload as { packageId?: string } | undefined
              if (pkg?.packageId) state.setup.lastSelectedPackageId = pkg.packageId
            } else if (req.command === 'settings.save') {
              Object.assign(state.setup, req.payload ?? {})
            } else if (req.command === 'settings.theme') {
              const p = req.payload as { lightTheme?: boolean } | undefined
              if (typeof p?.lightTheme === 'boolean') state.setup.lightTheme = p.lightTheme
            } else if (
              req.command === 'state.get' ||
              req.command === 'library.list' ||
              req.command === 'library.preview' ||
              req.command === 'library.intro-review'
            ) {
              shouldEmitSnapshot = false
            }

            const replyData = req.command === 'state.get'
              ? structuredClone(state)
              : req.command === 'library.list'
                ? structuredClone(library)
                : req.command === 'library.preview'
                  ? buildPreview(req.payload as { packageId?: string } | undefined)
                  : req.command === 'library.intro-review'
                    ? buildIntroReview(req.payload as { packageId?: string } | undefined)
                    : { accepted: true, command: req.command }

            queueMicrotask(() => {
              const msg = new MessageEvent('message', {
                data: {
                  version: 1,
                  requestId: req.requestId,
                  epoch: req.epoch,
                  revision: req.revision,
                  ok: true,
                  data: replyData,
                },
              })
              listeners.forEach(fn => fn(msg))
              if (shouldEmitSnapshot) {
                setTimeout(emitSnapshot, 0)
              }
            })
          },
        },
      },
      writable: false,
    })
  }, initialPage)
}

test('P3 主持台实景：日夜强光底图不淹没字幕，零浓淡切局不再取图', async ({ page }) => {
  const { PNG } = await import('pngjs')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await installProductionBridge(page, 'host')
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 144
    const ctx = canvas.getContext('2d')!
    for (let x = 0; x < canvas.width; x += 16) {
      ctx.fillStyle = x % 32 ? 'white' : 'black'
      ctx.fillRect(x, 0, 16, canvas.height)
    }
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const requested: string[] = []
  await page.route('https://paletale.local/public-cover/*', async route => {
    requested.push(new URL(route.request().url()).pathname)
    await route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(jpeg, 'base64'), headers: { 'cache-control': 'no-store' } })
  })
  await page.goto('https://paletale.local/index.html')
  const app = page.getByTestId('production-app')
  const caption = page.getByTestId('current-subtitle')
  const toggle = page.getByRole('button', { name: '背景画面浓淡', exact: true })
  const slider = page.getByRole('slider', { name: '主持背景画面浓淡' })
  const art = page.locator('img[src^="/public-cover/"]')
  await expect(caption).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await expect(toggle).toHaveCount(0)

  async function setStrength(key: 'Home' | 'End') {
    await toggle.click()
    await slider.press(key)
    await expect(slider).toHaveValue(key === 'Home' ? '0' : '100')
    await slider.press('Escape')
    await expect(toggle).toBeFocused()
  }
  async function marginPixels() {
    const box = await page.getByTestId('chat-scroll').boundingBox()
    if (!box) throw new Error('主持区未显示')
    const clip = { x: box.x + box.width * .78, y: box.y + box.height * .4, width: box.width * .15, height: box.height * .2 }
    return PNG.sync.read(await page.screenshot({ clip, animations: 'disabled' })).data
  }
  for (const [lightTheme, hash] of [[false, 'a'.repeat(64)], [true, 'b'.repeat(64)]] as const) {
    await page.evaluate(({ lightTheme, hash }) => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ session: { sessionId: hash.slice(0, 6), publicCoverHash: hash }, setup: { lightTheme } })
    }, { lightTheme, hash })
    await expect(app).toHaveAttribute('data-theme', lightTheme ? 'light' : 'dark')
    await expect(toggle).toBeVisible()
    if (lightTheme) {
      await expect(art).toHaveCount(0)
      expect(requested).not.toContain('/public-cover/' + hash)
    }
    await setStrength('End')
    await expect(art).toHaveAttribute('src', '/public-cover/' + hash)
    await art.evaluate(el => (el as HTMLImageElement).decode())
    const on = await marginPixels()
    const ink = await caption.evaluate(el => getComputedStyle(el.firstElementChild ?? el).color)
    const rgb = ink.match(/[\d.]+/g)!.map(Number)
    const hidden = await page.addStyleTag({ content: '[data-testid=current-subtitle], [data-testid=current-subtitle] * { -webkit-text-fill-color:transparent !important; text-shadow:none !important; }' })
    const pixels = PNG.sync.read(await caption.screenshot({ animations: 'disabled' })).data
    await hidden.evaluate(el => { el.parentNode?.removeChild(el) })
    const lum = (r: number, g: number, b: number) => {
      const channel = (v: number) => v <= 255 * .04045 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4
      return .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b)
    }
    let minimum = Infinity
    for (let i = 0; i < pixels.length; i += 4) {
      const composite = (c: number) => pixels[i + c] + (rgb[c] - pixels[i + c]) * (rgb[3] ?? 1)
      const fg = lum(composite(0), composite(1), composite(2))
      const bg = lum(pixels[i], pixels[i + 1], pixels[i + 2])
      minimum = Math.min(minimum, (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05))
    }
    console.log('P3', lightTheme ? '日' : '夜', minimum.toFixed(2))
    expect(minimum).toBeGreaterThanOrEqual(4.5)
    await setStrength('Home')
    await expect(art).toHaveCount(0)
    const off = await marginPixels()
    expect(on.some((byte, i) => byte !== off[i])).toBe(true)
  }
})

test.describe('宽屏真实数据几何不变量（1920x1080 + reducedMotion）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
  })

  test('主持台私发拖放与点选保留同一入口，锁定卡不能改投', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await expect(page.getByTestId('production-app')).toBeVisible()
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ session: {
        roleIds: ['一号位', '二号位'],
        privateClueCards: [
          { cardId: 'item-1', label: '卡片一', groupName: '第一组', recipientRoleId: '二号位' },
          { cardId: 'item-2', label: '卡片二', groupName: '第二组' },
        ],
      } })
    })
    await page.getByTestId('emergency-dm-toggle').click()
    await page.getByTestId('emergency-dm-unlock').click()
    await page.getByRole('button', { name: '私发线索', exact: true }).click()
    await expect(page.getByTestId('private-clue-section')).toBeVisible()
    const count = () => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } })
      .__testBridge.commands().filter(name => name === 'session.send-private-clue').length)
    const target = page.getByRole('button', { name: '私发目标：一号位' })
    await expect(target).toBeDisabled()
    await page.getByRole('button', { name: '第二组' }).click()
    const card2 = page.getByRole('button', { name: /第二组第1张，卡片二/ })
    await card2.click()
    const second = page.getByRole('button', { name: '私发目标：二号位' })
    await second.click()
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(count).toBe(0)
    await card2.dragTo(target)
    await expect.poll(count).toBe(1)
    await page.getByTestId('private-clue-section').getByRole('button', { name: '私发线索', exact: true }).click()
    await expect.poll(count).toBe(2)
  })

  test('1. 主持台长开场白（200+ 字）几何不变量：关闭态透明、滚动区占满且无溢出、上下不重叠、阅读列对称', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()
    await expect(page.getByTestId('chat-scroll')).toBeVisible()
    await expect(page.getByTestId('current-subtitle')).toContainText('自由交流环节')

    // 1. reducedMotion: reduce 下关闭态目录、更多菜单、模型菜单均不挂载或保持隐藏
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
    await expect(page.getByTestId('catalog')).toHaveCount(0)
    for (const id of ['more-menu', 'composer-model-menu']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }

    // 真实场控与字体渲染，不依赖某个字体名或 CSS 类。
    const panel = page.getByRole('complementary', { name: '主持状态栏' })
    await expect(panel).toBeVisible()
    const paint = await panel.evaluate(async el => {
      const surface = getComputedStyle(el)
      const title = getComputedStyle(el.querySelector('button')!)
      const body = getComputedStyle(document.querySelector('[data-testid="current-subtitle"]')!)
      await Promise.all([title, body].map(style => document.fonts.load(style.fontSize + ' ' + style.fontFamily, '主持')))
      await document.fonts.ready
      return {
        readable: body.color !== surface.backgroundColor,
        fontReady: [title, body].every(style => document.fonts.check(style.fontSize + ' ' + style.fontFamily, '主持')),
      }
    })
    expect(paint).toEqual({ readable: true, fontReady: true })
    await expect(page.getByTestId('topbar-timer')).toBeVisible()
    await expect(page.getByTestId('topbar-timer')).toContainText('开场说明')
    // 2. 滚动区无横向溢出、阅读列与状态栏不重叠
    const geo = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="stage-inspector"]')!.getBoundingClientRect()
      const scroll = document.querySelector('[data-testid="chat-scroll"]')!
      const scrollRect = scroll.getBoundingClientRect()
      const header = document.querySelector('[data-testid="topbar"]')!.getBoundingClientRect()
      const composer = document.querySelector('[data-testid="composer"]')!.getBoundingClientRect()
      const subtitleTextLen = document.querySelector('[data-testid="current-subtitle"]')?.textContent?.length ?? 0
      return {
        subtitleTextLen,
        scrollClientW: scroll.clientWidth,
        scrollScrollW: scroll.scrollWidth,
        scrollRight: scrollRect.right,
        scrollTop: scrollRect.top,
        scrollBottom: scrollRect.bottom,
        panelLeft: panel.left,
        headerBottom: header.bottom,
        composerTop: composer.top,
      }
    })

    expect(geo.subtitleTextLen).toBeGreaterThanOrEqual(200)
    expect(geo.scrollScrollW).toBeLessThanOrEqual(geo.scrollClientW + 1)
    expect(geo.scrollRight).toBeLessThanOrEqual(geo.panelLeft + 1)
    expect(geo.headerBottom).toBeLessThanOrEqual(geo.scrollTop + 2)
    expect(geo.scrollBottom).toBeLessThanOrEqual(geo.composerTop + 2)
  })

  test('2. 主持台交互扫雷：目录/预览/更多/模型/记录/听写已整理取消与输入恢复', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()

    // 2A. 展开目录 -> 点击节点查看只读提示 -> 点击收起目录 -> 再展开并点外部收起
    const catalogPill = page.getByTestId('catalog-pill')
    await catalogPill.click()
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'true')
    const catalog = page.getByRole('dialog', { name: '全部环节目录' })
    await expect(catalog).toBeVisible()

    const nodeBtn = catalog.getByRole('button', { name: /^第 5 环，/ })
    await nodeBtn.click()
    await expect(catalog).toBeVisible()
    await expect(page.getByTestId('catalog-jump')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('catalog-jump')).toHaveCount(0)
    await expect(catalog).toBeVisible()

    await page.getByRole('button', { name: '收起目录' }).click()
    await expect(page.getByRole('dialog', { name: '全部环节目录' })).toHaveCount(0)
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'false')

    // 展开目录并点外部收起
    await catalogPill.click()
    await expect(page.getByRole('dialog', { name: '全部环节目录' })).toBeVisible()
    await page.mouse.click(960, 100)
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('dialog', { name: '全部环节目录' })).toHaveCount(0)

    // 2B. 打开「…」更多菜单 -> 点外部关闭
    const moreBtn = page.getByRole('button', { name: '更多主持操作' })
    const moreMenu = page.getByTestId('more-menu')
    await moreBtn.click()
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(moreMenu).toBeVisible()
    await expect(moreMenu.getByRole('menuitem').or(moreMenu.getByRole('menuitemcheckbox')).first()).toBeVisible()
    await expect(moreMenu).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(moreMenu).toHaveCount(0)

    await moreBtn.focus()
    await moreBtn.press('ArrowDown')
    await expect(moreMenu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(moreMenu).toHaveCount(0)
    await expect(moreBtn).toBeFocused()

    // 2C. 打开模型选择菜单 -> 点外部关闭
    const modelBtn = page.getByTestId('composer').getByTestId('composer-model-pill')
    const modelPop = page.getByTestId('composer-model-menu')
    await modelBtn.click()
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(modelPop).toBeVisible()
    await expect(modelPop.getByRole('option').first()).toBeVisible()
    await expect(modelPop).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(modelPop).toHaveCount(0)

    await modelBtn.focus()
    await modelBtn.press('ArrowDown')
    const firstOption = modelPop.getByRole('option').first()
    await expect(firstOption).toBeVisible()
    await firstOption.focus()
    await page.keyboard.press('Escape')
    await expect(modelPop).toHaveCount(0)
    await expect(modelBtn).toBeFocused()

    // 2D. 记录已移入对话流。检查按需加载、请求次数、历史内容和读完后的收口。
    const history = page.getByTestId('chat-scroll').getByTestId('transcript-load-earlier')
    await expect(history).toHaveCount(0)
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ host: { hasEarlierMessages: true } })
    })
    await expect(history).toBeVisible()
    await history.click()
    await expect(page.getByTestId('chat-scroll').getByText('已载入更早的消息')).toBeVisible()
    await expect(history).toHaveCount(0)
    await expect(page.getByTestId('current-subtitle')).toContainText('自由交流环节')
    expect(await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
      return bridge.commands().filter(command => command === 'host.load-earlier-messages').length
    })).toBe(1)

    // 2E. 触发听写进入「已整理」态（写入可编辑 textarea，不再锁死）-> 点击「取消」退出并恢复可输入
    const startMic = page.getByRole('button', { name: '开始听写' })
    await startMic.click()
    await expect(page.getByTestId('dictation-wave')).toBeVisible()

    await page.getByRole('button', { name: '听写中 · 点击结束' }).click()
    await expect(page.getByTestId('dictation-wave')).toBeHidden()

    const input = page.getByRole('textbox', { name: '主持输入' })
    await expect(input).toBeVisible()
    await expect(input).toBeEditable()
    await expect(input).toHaveValue('帮我把现场线索发给每位玩家。')
    const cancelBtn = page.getByTestId('composer').getByRole('button', { name: '取消', exact: true })
    await cancelBtn.click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')
    await expect(cancelBtn).toHaveCount(0)
    await expect(startMic).toBeVisible()
    await expect.poll(async () => page.evaluate(() => {
      const b = (window as unknown as { __testBridge: { getDictationState: () => { isListening: boolean; dictationProcessing: boolean; inputText: string } } }).__testBridge
      return b.getDictationState()
    })).toEqual({ isListening: false, dictationProcessing: false, inputText: '' })

    // 取消后不但能继续输入，焦点和按钮都必须可达，且只发送一次。
    await input.click()
    await input.fill('测试取消后继续输入')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('测试取消后继续输入')
    const send = page.getByTestId('composer').getByRole('button', { name: '发送', exact: true })
    await expect(send).toBeEnabled()
    await send.click()
    await expect.poll(() => page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
      return bridge.commands().filter(command => command === 'host.send').length
    })).toBe(1)
    await expect(input).toHaveValue('')
  })

  test('3. 剧本库：选书、看原件与分区切换无横向溢出，关闭回到选书视图', async ({ page }) => {
    await installProductionBridge(page, 'library')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    const trigger = page.getByTestId('shelf-detail-source').or(page.getByRole('button', { name: '看原件' })).first()
    const startBtn = page.getByTestId('shelf-detail-cta').or(page.getByRole('button', { name: /^(开局|继续|由平板端选本开局)$/ })).first()
    const k16Book = page.getByRole('option', { name: /^K16-/ }).or(page.getByRole('button', { name: /K16-血色唐人街/ })).first()
    await expect(k16Book).toBeVisible()
    await k16Book.click()

    const inBounds = async () => {
      const [source, start] = await Promise.all([trigger.boundingBox(), startBtn.boundingBox()])
      const viewport = page.viewportSize()!
      return [source, start].every(r => r && r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 &&
        r.x + r.width <= viewport.width + 2 && r.y + r.height <= viewport.height + 2)
    }
    await expect.poll(inBounds).toBe(true)
    await trigger.click()

    const detailRoot = page.getByRole('complementary', { name: '剧本详情' }).or(page.locator('.dt')).first()
    await expect(detailRoot).toBeVisible()
    expect(await detailRoot.evaluate(el => el.scrollWidth <= el.clientWidth + 2)).toBe(true)

    for (const name of ['角色', '流程', '概览']) {
      const tab = detailRoot.getByRole('tab', { name, exact: true }).or(detailRoot.getByRole('button', { name, exact: true })).first()
      await tab.click()
    }
    const closeBtn = page.getByRole('button', { name: /^(收起详情|返回剧本库)$/ }).first()
    await closeBtn.click()
    await expect.poll(inBounds).toBe(true)
  })

  test('4. 设置页（page: settings）：滚动区无横向溢出且所有可见控件互不遮挡', async ({ page }) => {
    await installProductionBridge(page, 'settings')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('settings-nav-host')).toBeVisible()

    const tabs = ['host', 'dictation', 'appearance', 'tablet', 'diagnostics', 'prompts'] as const
    const findings: Array<{ tab: string; scrollW: number; clientW: number; overlaps: string[]; clipped: string[] }> = []

    for (const tab of tabs) {
      await page.getByTestId(`settings-nav-${tab}`).click()
      await expect(page.getByTestId(`settings-nav-${tab}`)).toHaveAttribute('aria-pressed', 'true')

      const audit = await page.evaluate(() => {
        const scroller = (document.querySelector('#dm-v2 .pane, .v2-pc-viewport, .p5-settings, main.app-main') as HTMLElement)
        const scrollerRect = scroller.getBoundingClientRect()

        // 收集可见交互控件（同时兼容第一代 .p5-* 与第二版 .side/.pane 结构）
        const selector = [
          '.p5-snav button',
          '.p5-main button',
          '.p5-main [role="combobox"]',
          '.p5-main [role="switch"]',
          '.p5-main input[type="range"]',
          '.p5-main .p5-lbl strong',
          '.p5-main .p5-num',
          '.side button',
          '.pane button',
          '.pane [role="switch"]',
          '.pane input[type="range"]',
        ].join(',')

        const visibleItems: Array<{ el: HTMLElement; label: string; rect: DOMRect }> = []
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
          if (el.closest('[inert], [aria-hidden="true"]')) continue
          const cs = getComputedStyle(el)
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue
          const rect = el.getBoundingClientRect()
          if (rect.width < 2 || rect.height < 2) continue
          const label = (
            el.getAttribute('aria-label') ||
            el.getAttribute('data-testid') ||
            el.textContent?.trim() ||
            el.tagName
          ).replace(/\s+/g, ' ').slice(0, 36)
          visibleItems.push({ el, label, rect })
        }

        const overlaps: string[] = []
        for (let i = 0; i < visibleItems.length; i++) {
          for (let j = i + 1; j < visibleItems.length; j++) {
            const a = visibleItems[i]
            const b = visibleItems[j]
            if (a.el.contains(b.el) || b.el.contains(a.el)) continue
            const ix = Math.max(0, Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left))
            const iy = Math.max(0, Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top))
            if (ix > 2 && iy > 2) {
              overlaps.push(`${a.label} <-> ${b.label} (${Math.round(ix)}x${Math.round(iy)})`)
            }
          }
        }

        const clipped: string[] = []
        for (const item of visibleItems) {
          const bounds = item.el.closest('.side') ? { left: 0, right: window.innerWidth } : scrollerRect
          if (item.rect.left < bounds.left - 2 || item.rect.right > bounds.right + 2) {
            clipped.push(`${item.label} (left=${Math.round(item.rect.left)}, right=${Math.round(item.rect.right)}, bounds=[${Math.round(bounds.left)},${Math.round(bounds.right)}])`)
          }
        }

        const topbar = document.querySelector('[data-testid="topbar"]')?.getBoundingClientRect()
        if (topbar && scrollerRect.top < topbar.bottom - 1) {
          clipped.push(`topbar-overlap (scroller.top=${Math.round(scrollerRect.top)} < topbar.bottom=${Math.round(topbar.bottom)})`)
        }

        return {
          scrollW: scroller.scrollWidth,
          clientW: scroller.clientWidth,
          overlaps,
          clipped,
        }
      })

      findings.push({ tab, ...audit })
    }

    // 额外交互态检查：展开「提示词」与「模型选择」浮层均不超出视口
    await page.getByTestId('prompt-item-1').click()
    const promptOverflow = await page.evaluate(() => {
      const s = document.querySelector('#dm-v2 .pane, #dm-v2, .v2-pc-viewport, .p5-settings, main.app-main') as HTMLElement
      return { scrollW: s.scrollWidth, clientW: s.clientWidth }
    })
    expect(promptOverflow.scrollW).toBeLessThanOrEqual(promptOverflow.clientW + 1)

    await page.getByTestId('settings-nav-host').click()
    const modelTrigger = page.getByRole('combobox', { name: '模型选择' }).or(page.locator('.mt')).first()
    await modelTrigger.click()
    const modelPopRect = await page.locator('#actual-model + .p5-pop, .mp').first().evaluate(el => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight }
    })
    expect(modelPopRect.left).toBeGreaterThanOrEqual(0)
    expect(modelPopRect.right).toBeLessThanOrEqual(modelPopRect.vw)
    expect(modelPopRect.bottom).toBeLessThanOrEqual(modelPopRect.vh)

    console.log('[SETTINGS_AUDIT]', JSON.stringify(findings))
    test.info().annotations.push({ type: 'settings-audit', description: JSON.stringify(findings) })

    for (const f of findings) {
      expect(f.scrollW, `设置页 [${f.tab}] 存在横向溢出`).toBeLessThanOrEqual(f.clientW + 1)
      expect(f.overlaps, `设置页 [${f.tab}] 存在控件互相遮挡: ${f.overlaps.join('; ')}`).toEqual([])
      expect(f.clipped, `设置页 [${f.tab}] 存在控件横向裁切或顶栏遮挡: ${f.clipped.join('; ')}`).toEqual([])
    }
  })

  test('5. 主持台行内音控尾随与右侧面板避让不重叠（1920x1032 及缩放视口）', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1032 })
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()

    const multiParagraphLong =
      '各位，欢迎来到《年轮》。多年前，一场大火烧毁了山谷里的村庄。今天，你们五个人来到了这片废墟。\n\n' +
      '先说一条搜证家规。平板的线索页从开局起就能看到全部卡牌分组，请大家遵守规则，未消耗点数搜查的卡千万不要提前点开。\n\n' +
      '搜证共两轮，每人每轮有四点行动点。搜一处或深入查一条线索，各扣一点。同一处每人每轮最多搜两次。请各自记好剩余点数，每轮搜证开始和结束时，我都会跟大家核对。'

    await page.evaluate((longText: string) => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        host: {
          messages: [
            { id: 'm-past', author: 'DM', text: longText, speechState: 'Done', speechNote: '', canReplay: true },
            { id: 'p-1', author: '玩家', text: '明白，我们开始吧。', speechState: 'Done', speechNote: '', canReplay: false },
            { id: 'm-now', author: 'DM', text: longText, speechState: 'Done', speechNote: '', canReplay: true },
          ],
        },
      })
    }, multiParagraphLong)

    const pastReplayBtn = page.locator('[data-msg-id="m-past"] button[aria-label="重播这一段"]')
    await expect(pastReplayBtn).toBeVisible()
    await expect(page.locator('[data-msg-id="m-now"]')).toHaveAttribute('data-testid', 'current-subtitle')

    await pastReplayBtn.click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands().includes('host.replay'))).toBe(true)

    // 1B. 朗读态：右栏停止朗读按钮可见且可点击
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void; clearCommands: () => void } }).__testBridge
      bridge.clearCommands()
      bridge.applyPatch({
        host: {
          isSpeaking: true,
          speakingMessageId: 'm-now',
          currentSpeechSentenceIndex: 0,
          currentSpeechSentenceText: '各位，欢迎来到《年轮》。',
          currentSpeechSentenceStart: 0,
        },
      })
    })
    await expect(page.getByTestId('host-speech-wave')).toBeVisible()
    await page.getByTestId('host-speech-wave').click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands().includes('voice.stop-reading'))).toBe(true)

    // 2. 右侧状态栏与主舞台滚动区避让（正常 / 倒计时 / 私密进度，含 1920x1032 与缩放视口）
    const assertDrawerClearance = async (label: string) => {
      const geo = await page.evaluate(() => {
        const scroll = (document.querySelector('[data-testid="chat-scroll"]') ?? document.querySelector('[data-testid="countdown-ring"]'))!
        const drawer = document.querySelector('[data-testid="stage-inspector"]') as HTMLElement | null
        const scrollRect = scroll.getBoundingClientRect()
        const drawerRect = drawer ? drawer.getBoundingClientRect() : null
        return {
          scrollClientW: scroll.clientWidth,
          scrollScrollW: scroll.scrollWidth,
          scrollRight: scrollRect.right,
          drawerLeft: drawerRect?.left ?? null,
        }
      })
      expect(geo.drawerLeft, `${label}: 缺少右侧状态栏`).not.toBeNull()
      expect(geo.scrollScrollW, `${label}: 出现横向溢出`).toBeLessThanOrEqual(geo.scrollClientW + 1)
      expect(geo.scrollRight, `${label}: 滚动区侵入右侧状态栏`).toBeLessThanOrEqual(geo.drawerLeft! + 1)
    }

    await assertDrawerClearance('normal@1920x1032')

    // 倒计时
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ host: { isSpeaking: false, speakingMessageId: null, countdownStatus: '倒计时 04:30' } })
    })
    await expect(page.getByTestId('countdown-ring')).toBeVisible()
    await assertDrawerClearance('has-countdown@1920x1032')

    // 私密提交进度
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
          host: { countdownStatus: '' },
        session: {
          submissionProgress: [
            {
              submissionId: 'sub-1',
              title: '第一题',
              submittedCount: 1,
              requiredCount: 2,
              allCollected: false,
              revealed: false,
              unlockMaterialIds: [],
              choiceResults: [{ label: 'A', count: 1 }],
            },
          ],
        },
      })
    })
    await expect(page.getByRole('button', { name: '私密提交' })).toBeVisible()
    await assertDrawerClearance('has-private-progress@1920x1032')

    // 私密音频分发进度
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        session: {
          submissionProgress: [],
          privateAudio: '秘密录音 · 已送达 1 / 2',
        },
      })
    })
    await expect(page.getByRole('button', { name: '私密音频' })).toBeVisible()
    await assertDrawerClearance('has-private-audio@1920x1032')

    // 恢复正常并在 125% (1536x826) 与 150% (1280x688) 有效视口复验
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ session: { privateAudio: undefined } })
    })
    for (const vp of [{ width: 1536, height: 826 }, { width: 1280, height: 688 }]) {
      await page.setViewportSize(vp)
      await assertDrawerClearance(`normal@${vp.width}x${vp.height}`)
    }

    // 3. 窄屏抽屉保持原有布局
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(page.getByTestId('host-control-edge')).toBeVisible()
  })

  test('Round 2 修复不变量：预检卡零遮挡可点击、暂停/空态胶囊按钮单行不溢出、Codex 图标无重复字、Extra High 单行', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/')
    await expect(page.locator('#dm-v2')).toBeVisible()

    // 1. Host 模型菜单 Extra High 单行不折行
    await page.getByTestId('composer-model-pill').click()
    const modelMenu = page.getByTestId('composer-model-menu')
    await expect(modelMenu).toBeVisible()
    const xhighMetrics = await modelMenu.getByRole('button', { name: 'Extra High' }).evaluate(el => {
      const rect = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return { height: rect.height, whiteSpace: cs.whiteSpace, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
    })
    expect(xhighMetrics.whiteSpace).toBe('nowrap')
    expect(xhighMetrics.height).toBeLessThanOrEqual(32)
    expect(xhighMetrics.scrollWidth).toBeLessThanOrEqual(xhighMetrics.clientWidth + 1)
    await page.keyboard.press('Escape')

    // 2. Host 暂停态「恢复」圆形主按钮居中不溢出
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        session: {
          state: 'Paused',
          actions: [{ command: 'session.pause-resume', label: '恢复本局', enabled: true }],
        },
      })
    })
    const pauseResume = page.getByTestId('pause-overlay').getByRole('button', { name: '恢复本局' })
    await expect(pauseResume).toBeVisible()
    const pauseMetrics = await pauseResume.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(el)
      const textWidth = range.getBoundingClientRect().width
      return { width: rect.width, height: rect.height, textWidth, clientWidth: el.clientWidth }
    })
    expect(pauseMetrics.width).toBeGreaterThanOrEqual(100)
    expect(pauseMetrics.height).toBeGreaterThanOrEqual(100)
    expect(Math.abs(pauseMetrics.width - pauseMetrics.height)).toBeLessThanOrEqual(4)
    expect(pauseMetrics.textWidth).toBeLessThanOrEqual(pauseMetrics.clientWidth)

    // 3. Host 空态「去剧本库」胶囊按钮单行居中不溢出
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        session: { hasSession: false, state: 'Prepared', actions: [] },
      })
    })
    const emptyCta = page.getByTestId('empty-cta')
    await expect(emptyCta).toBeVisible()
    const emptyMetrics = await emptyCta.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return { width: rect.width, height: rect.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
    })
    expect(emptyMetrics.width).toBeGreaterThanOrEqual(140)
    expect(emptyMetrics.height).toBeLessThanOrEqual(60)
    expect(emptyMetrics.scrollWidth).toBeLessThanOrEqual(emptyMetrics.clientWidth + 1)

    // 4. 导入向导 MinerU 预检卡与 .drop 零重叠，真实点击「重新检查」和「前往设置诊断」不被拦截
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { clearCommands: () => void; applyPatch: (p: unknown) => void } }).__testBridge
      bridge.clearCommands()
      bridge.applyPatch({
        page: 'wizard',
        wizard: {
          step: 'Folder',
          label: '选文件夹',
          title: '测试剧本',
          playerCount: 5,
          folderSelected: false,
          busy: false,
          progress: '',
          status: '',
          readiness: '',
          groups: [],
          flow: [],
          actions: [{ command: 'wizard.choose-folder', label: '选文件夹', enabled: true }],
          preflight: {
            status: 'warn',
            errorCode: 'MINERU_NOT_FOUND',
            summary: '未检测到 MinerU 4.0.1',
            detail: '请先安装 MinerU 4.0.1 并关闭遥测',
            elapsedMs: 12,
            setupCommand: 'pip install mineru==4.0.1',
          },
        },
      })
    })
    const preflight = page.locator('.wz-preflight')
    const drop = page.locator('button.drop')
    await expect(preflight).toBeVisible()
    await expect(drop).toBeVisible()
    const preflightBox = await preflight.boundingBox()
    const dropBox = await drop.boundingBox()
    expect(preflightBox).not.toBeNull()
    expect(dropBox).not.toBeNull()
    expect(dropBox!.y).toBeGreaterThanOrEqual(preflightBox!.y + preflightBox!.height - 0.5)

    await preflight.getByRole('button', { name: '重新检查' }).click()
    await preflight.getByRole('button', { name: '前往设置诊断' }).click()
    const cmds = await page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands())
    expect(cmds).toContain('settings.check-diagnostics')
    expect(cmds).toContain('nav.settings')

    // 5. 设置页模型选择器 Codex CLI 仅显示图标，无重复 "Co" 文案
    await expect(page.getByRole('button', { name: '模型选择' })).toBeVisible()
    await page.getByRole('button', { name: '模型选择' }).click()
    const codexBtn = page.getByRole('button', { name: 'Codex CLI' })
    await expect(codexBtn).toBeVisible()
    const codexText = await codexBtn.evaluate(el => el.textContent?.trim() ?? '')
    expect(codexText).toBe('')
  })
})
