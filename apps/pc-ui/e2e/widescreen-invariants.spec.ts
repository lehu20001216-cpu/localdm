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
          session?: Record<string, unknown>
          host?: Record<string, unknown>
          setup?: Record<string, unknown>
          tablet?: Record<string, unknown>
        }) => {
          const assignDefined = (target: Record<string, unknown>, src?: Record<string, unknown>) => {
            if (!src) return
            for (const [k, v] of Object.entries(src)) {
              if (v === undefined) delete target[k]
              else target[k] = v
            }
          }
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
    const count = () => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } })
      .__testBridge.commands().filter(name => name === 'session.send-private-clue').length)
    const source = page.getByRole('img', { name: /拖动已选线索/ })
    const target = page.getByRole('button', { name: '私发目标：一号位' })
    await expect(target).toBeDisabled()
    await page.getByRole('combobox', { name: '选择私发线索卡' }).selectOption('item-2')
    const second = page.getByRole('button', { name: '私发目标：二号位' })
    await second.click()
    await expect(page.getByRole('combobox', { name: '选择私发目标角色' })).toHaveValue('二号位')
    await expect.poll(count).toBe(0)
    await source.dragTo(target)
    await expect.poll(count).toBe(1)
    await expect(page.getByRole('combobox', { name: '选择私发目标角色' })).toHaveValue('一号位')
    await page.getByRole('button', { name: '私发线索', exact: true }).click()
    await expect.poll(count).toBe(2)
  })

  test('1. 主持台长开场白（200+ 字）几何不变量：关闭态透明、滚动区占满且无溢出、上下不重叠、阅读列对称', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()
    await expect(page.getByTestId('chat-scroll')).toBeVisible()
    await expect(page.getByTestId('current-subtitle')).toContainText('自由交流环节')

    // 1. reducedMotion: reduce 下关闭态目录、节点预览弹窗、更多菜单、模型菜单必须保持 opacity: 0
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
    for (const id of ['catalog', 'catalog-jump', 'more-menu', 'composer-model-menu']) {
      const layer = page.getByTestId(id)
      await expect(layer).toHaveAttribute('aria-hidden', 'true')
      await expect(layer).toHaveCSS('opacity', '0')
      await expect(layer.getByRole('button')).toHaveCount(0)
      await expect(layer.getByRole('menuitem')).toHaveCount(0)
    }

    // 真实场控与字体渲染，不依赖某个字体名或 CSS 类。
    const panel = page.getByRole('complementary', { name: '场控面板' })
    await expect(panel).toBeVisible()
    const paint = await panel.evaluate(el => {
      const surface = getComputedStyle(el)
      const title = getComputedStyle(el.querySelector('button')!)
      const body = getComputedStyle(document.querySelector('[data-testid="current-subtitle"]')!)
      return {
        readable: body.color !== surface.backgroundColor,
        painted: surface.backgroundColor !== 'rgba(0, 0, 0, 0)' || surface.backgroundImage !== 'none',
        fontReady: [title, body].every(style => document.fonts.check(style.fontSize + ' ' + style.fontFamily, '主持')),
      }
    })
    expect(paint).toEqual({ readable: true, painted: true, fontReady: true })
    await expect(page.getByTestId('topbar-timer')).toBeVisible()
    await expect(page.getByTestId('topbar-timer')).toContainText('开场说明')
    // 2. 滚动区占满主舞台、无横向溢出、居中阅读列对称、章节头/滚动区/状态栏/输入框无重叠
    const geo = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="host-ctrl"]')!.getBoundingClientRect()
      const scroll = document.querySelector('[data-testid="chat-scroll"]')!
      const scrollRect = scroll.getBoundingClientRect()
      const chapter = document.querySelector('[data-testid="topbar-timer"]')!.getBoundingClientRect()
      const header = document.querySelector('[data-testid="topbar"]')!.getBoundingClientRect()
      const stack = document.querySelector('[data-testid="host-reading-column"]')!.getBoundingClientRect()
      const composer = document.querySelector('[data-testid="composer"]')!.getBoundingClientRect()
      const status = document.querySelector('[data-testid="host-status"]')?.getBoundingClientRect() ?? null
      const subtitleTextLen = document.querySelector('[data-testid="current-subtitle"]')?.textContent?.length ?? 0
      return {
        subtitleTextLen,
        scrollClientW: scroll.clientWidth,
        scrollScrollW: scroll.scrollWidth,
        scrollLeft: scrollRect.left,
        scrollRight: scrollRect.right,
        scrollTop: scrollRect.top,
        scrollBottom: scrollRect.bottom,
        panelLeft: panel.left,
        availableWidth: window.innerWidth,
        chapterBottom: chapter.bottom,
        headerBottom: header.bottom,
        stackCenterOffset: Math.abs((stack.left + stack.width / 2) - (scrollRect.left + scrollRect.width / 2)),
        composerCenterOffset: Math.abs((composer.left + composer.width / 2) - (scrollRect.left + scrollRect.width / 2)),
        composerTop: composer.top,
        statusBottom: status ? status.bottom : null,
      }
    })

    expect(geo.subtitleTextLen).toBeGreaterThanOrEqual(200)
    expect(geo.scrollScrollW).toBeLessThanOrEqual(geo.scrollClientW + 1)
    expect(geo.scrollClientW).toBeGreaterThan(geo.availableWidth * .55)
    expect(geo.scrollRight).toBeLessThanOrEqual(geo.panelLeft + 1)
    expect(geo.headerBottom).toBeLessThanOrEqual(geo.scrollTop + 2)
    expect(geo.chapterBottom).toBeLessThanOrEqual(geo.scrollTop + 2)
    expect(geo.scrollBottom).toBeLessThanOrEqual(geo.composerTop + 2)
    if (geo.statusBottom !== null) {
      expect(geo.statusBottom).toBeLessThanOrEqual(geo.composerTop + 2)
    }
    expect(geo.stackCenterOffset).toBeLessThan(8)
    expect(geo.composerCenterOffset).toBeLessThan(8)
  })

  test('2. 主持台交互扫雷：目录/预览/更多/模型/记录/听写已整理取消与输入恢复', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()

    // 2A. 展开目录 -> 点击节点查看预览 -> 点「关闭」收起预览 -> 再点击节点 -> 按 Esc 收起预览、再 Esc 收起目录 -> 再展开并点外部收起
    const catalogPill = page.getByTestId('catalog-pill')
    const catalog = page.getByTestId('catalog')
    const jumpPopup = page.getByTestId('catalog-jump')

    await catalogPill.click()
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('region', { name: '全部环节目录' })).toBeVisible()
    await expect(catalog).toHaveCSS('opacity', '1')

    const nodeBtn = catalog.getByRole('button', { name: /^第 5 环，/ })
    await nodeBtn.click()
    await expect(page.getByRole('dialog', { name: '第 5 环详情' })).toBeVisible()
    await expect(jumpPopup).toContainText('仅支持预览')
    await expect(jumpPopup).toHaveCSS('opacity', '1')

    await page.getByTestId('catalog-jump-cancel').click()
    await expect(jumpPopup).toHaveAttribute('aria-hidden', 'true')
    await expect(nodeBtn).toBeFocused()
    await expect(jumpPopup).toHaveCSS('opacity', '0')

    // 再次打开节点预览 -> Esc 先关闭预览 -> 再 Esc 关闭目录
    await nodeBtn.click()
    await expect(page.getByRole('dialog', { name: '第 5 环详情' })).toBeVisible()
    await expect(jumpPopup).toContainText('仅支持预览')
    await page.keyboard.press('Escape')
    await expect(jumpPopup).toHaveAttribute('aria-hidden', 'true')
    await expect(nodeBtn).toBeFocused()
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('region', { name: '全部环节目录' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('region', { name: '全部环节目录' })).toHaveCount(0)
    await expect(catalog).toHaveCSS('opacity', '0')

    await expect(catalogPill).toBeFocused()

    // 展开目录并点外部收起
    await catalogPill.click()
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('region', { name: '全部环节目录' })).toBeVisible()
    await page.mouse.click(960, 100)
    await expect(catalogPill).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('region', { name: '全部环节目录' })).toHaveCount(0)
    await expect(catalog).toHaveCSS('opacity', '0')

    // 2B. 打开「…」更多菜单 -> 点外部关闭
    const moreBtn = page.getByRole('button', { name: '更多主持操作' })
    const moreMenu = page.getByTestId('more-menu')
    await moreBtn.click()
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(moreMenu.getByRole('menuitem').first()).toBeVisible()
    await expect(moreMenu).toHaveAttribute('aria-hidden', 'false')
    await expect(moreMenu).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(moreMenu.getByRole('menuitem')).toHaveCount(0)
    await expect(moreMenu).toHaveAttribute('aria-hidden', 'true')
    await expect(moreMenu).toHaveCSS('opacity', '0')

    await moreBtn.press('ArrowDown')
    await moreMenu.getByRole('menuitem').first().focus()
    await page.keyboard.press('Escape')
    await expect(moreMenu).toHaveCSS('opacity', '0')
    await expect(moreBtn).toBeFocused()

    // 2C. 打开模型选择菜单 -> 点外部关闭
    const modelBtn = page.getByTestId('composer').getByTestId('composer-model-pill')
    const modelPop = page.getByTestId('composer-model-menu')
    await modelBtn.click()
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(modelPop.getByRole('menuitem').first()).toBeVisible()
    await expect(modelPop).toHaveAttribute('aria-hidden', 'false')
    await expect(modelPop).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'false')
    await expect(modelPop.getByRole('menuitem')).toHaveCount(0)
    await expect(modelPop).toHaveAttribute('aria-hidden', 'true')
    await expect(modelPop).toHaveCSS('opacity', '0')

    await modelBtn.focus()
    await modelBtn.press('ArrowDown')
    const firstOption = modelPop.getByRole('menuitem').first()
    await expect(firstOption).toBeVisible()
    await firstOption.focus()
    await page.keyboard.press('Escape')
    await expect(modelPop).toHaveCSS('opacity', '0')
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

    // 2E. 触发听写进入「已整理」态（Direct Manipulation：写入可编辑 textarea，不再锁死）-> 点击「清空/取消」检查是否能退出并让输入框可聚焦打字
    const startMic = page.getByRole('button', { name: '开始听写' })
    await startMic.click()
    await expect(page.getByTestId('dictation-status')).toHaveText('正在听写')

    await page.getByRole('button', { name: '听写中 · 点击结束' }).click()
    await expect(page.getByTestId('dictation-status')).toHaveText('已整理')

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
    await expect(page.getByTestId('dictation-status')).not.toBeVisible()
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

  test('3. 剧本库：选书、看原件与三个分区互不遮挡，关闭回到选书位置', async ({ page }) => {
    await installProductionBridge(page, 'library')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    const shelf = page.getByRole('listbox', { name: '剧本架' })
    const trigger = page.getByRole('button', { name: '看原件' })
    const drawer = page.getByRole('complementary', { name: '剧本详情' })
    const choice = shelf.getByRole('option', { name: /^K16-/ })
    await expect(shelf.getByRole('option')).toHaveCount(5)
    await expect(drawer).toHaveCount(0)
    await expect(choice).toBeInViewport()
    const title = (await choice.getAttribute('aria-label'))!.split('，')[0]
    await choice.click()
    await expect(choice).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('shelf-scene-details')).toContainText(title)

    // 三个操作区在可视范围内，各自有可点击的空间；不要求书架永远固定居中。
    const inBounds = async () => {
      const area = await shelf.boundingBox()
      const actions = [trigger, page.getByRole('button', { name: '开局', exact: true })]
      const [source, start] = await Promise.all(actions.map(node => node.boundingBox()))
      const viewport = page.viewportSize()!
      const rects = [area, source, start]
      return rects.every(r => r && r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 &&
        r.x + r.width <= viewport.width && r.y + r.height <= viewport.height) &&
        area!.y + area!.height <= Math.min(source!.y, start!.y) && source!.x + source!.width <= start!.x
    }
    await expect.poll(inBounds).toBe(true)
    await trigger.click()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect.poll(async () => {
      const [books, detail] = await Promise.all([shelf.boundingBox(), drawer.boundingBox()])
      return !!books && !!detail && books.x + books.width <= detail.x &&
        detail.x + detail.width <= page.viewportSize()!.width &&
        await drawer.evaluate(el => el.scrollWidth <= el.clientWidth)
    }).toBe(true)
    const tabs = drawer.getByRole('tablist', { name: '剧本详情分区' })
    await expect(tabs.getByRole('tab')).toHaveCount(3)
    const show = async (name: string) => {
      const tab = tabs.getByRole('tab', { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(tabs.getByRole('tab', { selected: true })).toHaveCount(1)
    }
    await show('角色')
    await expect(drawer.getByRole('tabpanel', { name: '角色' }).getByRole('button')).toHaveCount(6)
    await show('流程')
    await expect(drawer.getByRole('tabpanel', { name: '流程' }).getByTestId('preview-phase')).toHaveCount(5)
    await show('概览')
    await expect(drawer.getByRole('tabpanel', { name: '概览' }).getByTestId('preview-intro-synopsis')).toBeVisible()
    await page.getByRole('button', { name: '收起详情' }).click()
    await expect(drawer).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(choice).toHaveAttribute('aria-selected', 'true')
    await expect.poll(inBounds).toBe(true)
  })

  test('4. 设置页（page: settings）：滚动区无横向溢出且所有可见控件互不遮挡', async ({ page }) => {
    await installProductionBridge(page, 'settings')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('settings-title')).toBeVisible()

    const tabs = ['host', 'dictation', 'appearance', 'tablet', 'diagnostics', 'prompts'] as const
    const findings: Array<{ tab: string; scrollW: number; clientW: number; overlaps: string[]; clipped: string[] }> = []

    for (const tab of tabs) {
      await page.getByTestId(`settings-nav-${tab}`).click()
      await expect(page.getByTestId(`settings-nav-${tab}`)).toHaveAttribute('aria-pressed', 'true')

      const audit = await page.evaluate(() => {
        const scroller = document.querySelector('.p5-settings') as HTMLElement
        const scrollerRect = scroller.getBoundingClientRect()

        // 收集可见交互控件与卡片标题/文本标签（排除 aria-hidden/inert 及隐藏说明）
        const selector = [
          '.p5-snav button',
          '.p5-main button',
          '.p5-main [role="combobox"]',
          '.p5-main [role="switch"]',
          '.p5-main input[type="range"]',
          '.p5-main .p5-lbl strong',
          '.p5-main .p5-num',
        ].join(',')

        const visibleItems: Array<{ label: string; rect: DOMRect }> = []
        for (const el of document.querySelectorAll<HTMLElement>(selector)) {
          if (el.closest('[inert], [aria-hidden="true"]')) continue
          const cs = getComputedStyle(el)
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue
          const rect = el.getBoundingClientRect()
          if (rect.width < 2 || rect.height < 2) continue
          const label = (
            el.getAttribute('aria-label') ||
            el.getAttribute('data-testid') ||
            el.textContent?.trim() ||
            el.tagName
          ).replace(/\s+/g, ' ').slice(0, 36)
          visibleItems.push({ label, rect })
        }

        const overlaps: string[] = []
        for (let i = 0; i < visibleItems.length; i++) {
          for (let j = i + 1; j < visibleItems.length; j++) {
            const a = visibleItems[i]
            const b = visibleItems[j]
            const ix = Math.max(0, Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left))
            const iy = Math.max(0, Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top))
            // 忽略滑块 input 与其外层/相邻元素的刻意覆盖（range input 覆盖 .track，但这里没有收集 .track，所以检查真实冲突）
            if (ix > 2 && iy > 2) {
              overlaps.push(`${a.label} <-> ${b.label} (${Math.round(ix)}x${Math.round(iy)})`)
            }
          }
        }

        const clipped: string[] = []
        for (const item of visibleItems) {
          if (item.rect.left < scrollerRect.left - 2 || item.rect.right > scrollerRect.right + 2) {
            clipped.push(`${item.label} (left=${Math.round(item.rect.left)}, right=${Math.round(item.rect.right)}, scroller=[${Math.round(scrollerRect.left)},${Math.round(scrollerRect.right)}])`)
          }
        }

        // 检查 appearance tab 的 #p5s3.sc-layer 是否越位遮挡顶栏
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

    // 额外交互态检查：展开「提示词」手风琴与「模型选择」下拉框均不引发横向溢出或超出视口
    await page.getByTestId('prompt-item-1').click()
    await expect(page.locator('.p5-pitem.open')).toHaveCount(1)
    const promptOverflow = await page.evaluate(() => {
      const s = document.querySelector('.p5-settings') as HTMLElement
      return { scrollW: s.scrollWidth, clientW: s.clientWidth }
    })
    expect(promptOverflow.scrollW).toBeLessThanOrEqual(promptOverflow.clientW + 1)

    await page.getByTestId('settings-nav-host').click()
    await page.getByRole('combobox', { name: '模型选择' }).click()
    const modelPopRect = await page.locator('#actual-model + .p5-pop').evaluate(el => {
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

    await expect(page.locator('[data-msg-id="m-past"] .dm-audio-ic')).toBeVisible()
    await expect(page.locator('[data-msg-id="m-now"] .dm-audio-ic')).toBeVisible()

    const measureInlineButton = async (msgId: string, expectCaret: boolean) => {
      return page.evaluate(({ id, withCaret }) => {
        const row = document.querySelector(`[data-msg-id="${id}"]`) as HTMLElement
        const p = row.querySelector('p.dm-text') as HTMLElement
        const sents = [...p.querySelectorAll('span.fy-sent')]
        const firstSent = sents[0]
        const lastSent = sents[sents.length - 1]
        const firstRange = document.createRange()
        firstRange.setStart(firstSent.firstChild!, 0)
        firstRange.setEnd(firstSent.firstChild!, 1)
        const firstCharRect = firstRange.getBoundingClientRect()

        const lastText = lastSent.firstChild!
        const len = (lastText.textContent ?? '').length
        const lastRange = document.createRange()
        lastRange.setStart(lastText, Math.max(0, len - 1))
        lastRange.setEnd(lastText, len)
        const lastCharRect = lastRange.getBoundingClientRect()

        const btn = p.querySelector('.dm-audio-ic') as HTMLButtonElement
        const btnRect = btn.getBoundingClientRect()
        const btnStyle = getComputedStyle(btn)
        const caret = p.querySelector('.fy-caret') as HTMLElement | null
        const caretRect = caret ? caret.getBoundingClientRect() : null
        const miniBars = btn.querySelector('.mini-bars') as HTMLElement | null
        const miniBarsStyle = miniBars ? getComputedStyle(miniBars) : null
        const scroll = document.querySelector('.fy-stage-scroll')!
        const scrollRect = scroll.getBoundingClientRect()

        return {
          inParagraph: btn.parentElement === p,
          btnDisplay: btnStyle.display,
          miniBarsDisplay: miniBarsStyle?.display ?? null,
          miniBarsOpacity: miniBarsStyle?.opacity ?? null,
          firstLineTop: firstCharRect.top,
          lastLineTop: lastCharRect.top,
          lastLineBottom: lastCharRect.bottom,
          lastCharRight: lastCharRect.right,
          caretLeft: caretRect?.left ?? null,
          caretRight: caretRect?.right ?? null,
          btnLeft: btnRect.left,
          btnRight: btnRect.right,
          btnTop: btnRect.top,
          btnBottom: btnRect.bottom,
          scrollRight: scrollRect.right,
          hasCaret: Boolean(caret),
          expectCaret: withCaret,
        }
      }, { id: msgId, withCaret: expectCaret })
    }

    // 1A. 历史与当前长文：重播按钮都在最后一行末尾（绝不在第一行），且可点击触发命令
    for (const id of ['m-past', 'm-now']) {
      const m = await measureInlineButton(id, false)
      expect(m.inParagraph).toBe(true)
      expect(m.btnDisplay).toBe('inline-grid')
      expect(m.lastLineTop).toBeGreaterThan(m.firstLineTop + 60)
      expect(Math.abs(m.btnTop - m.lastLineTop)).toBeLessThan(24)
      expect(m.btnLeft).toBeGreaterThanOrEqual(m.lastCharRight - 1)
      expect(m.btnRight).toBeLessThanOrEqual(m.scrollRight)
    }
    await page.locator('[data-msg-id="m-past"] .dm-audio-ic').click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands().includes('host.replay'))).toBe(true)

    // 1B. 朗读态（停止按钮 + .fy-caret.speaking）：按钮紧跟最后一句及光标之后，.mini-bars 不被 ink 动画吞掉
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
    const speakingMeasure = await measureInlineButton('m-now', true)
    expect(speakingMeasure.inParagraph).toBe(true)
    expect(speakingMeasure.hasCaret).toBe(true)
    expect(['flex', 'inline-flex']).toContain(speakingMeasure.miniBarsDisplay)
    expect(speakingMeasure.miniBarsOpacity).toBe('1')
    expect(speakingMeasure.caretLeft!).toBeGreaterThanOrEqual(speakingMeasure.lastCharRight - 1)
    expect(speakingMeasure.btnLeft).toBeGreaterThanOrEqual(speakingMeasure.caretRight! - 1)
    expect(Math.abs(speakingMeasure.btnTop - speakingMeasure.lastLineTop)).toBeLessThan(24)
    await page.locator('[data-msg-id="m-now"] [data-testid="host-speech-wave"]').click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands().includes('voice.stop-reading'))).toBe(true)

    // 2. 右侧抽屉与主舞台滚动条避让（正常 / 开日志 / 倒计时 / 私密进度 / 音频进度，含 1920x1032 与 125%/150% 缩放有效宽度）
    const assertDrawerClearance = async (label: string) => {
      const geo = await page.evaluate(() => {
        const wrap = document.querySelector('.fy-stage-wrap')!
        const scroll = document.querySelector('.fy-stage-scroll')!
        const drawer = document.querySelector('.ctrl.fy-drawer') as HTMLElement | null
        const scrollRect = scroll.getBoundingClientRect()
        const drawerRect = drawer ? drawer.getBoundingClientRect() : null
        const wrapCs = getComputedStyle(wrap)
        const drawerCs = drawer ? getComputedStyle(drawer) : null
        return {
          scrollClientW: scroll.clientWidth,
          scrollScrollW: scroll.scrollWidth,
          scrollRight: scrollRect.right,
          drawerLeft: drawerRect?.left ?? null,
          drawerWidth: drawerRect?.width ?? null,
          wrapPaddingRight: parseFloat(wrapCs.paddingRight),
          drawerRight: drawerCs ? parseFloat(drawerCs.right) : null,
        }
      })
      expect(geo.drawerLeft, `${label}: 缺少右侧抽屉`).not.toBeNull()
      expect(geo.scrollScrollW, `${label}: 出现横向溢出`).toBeLessThanOrEqual(geo.scrollClientW + 1)
      expect(geo.scrollRight, `${label}: 滚动条侵入右侧抽屉`).toBeLessThanOrEqual(geo.drawerLeft! - 12)
      expect(geo.wrapPaddingRight, `${label}: paddingRight 未与侧栏宽/偏移保持一致`).toBeGreaterThanOrEqual(geo.drawerRight! + geo.drawerWidth! + 12)
    }

    await assertDrawerClearance('normal@1920x1032')

    // 开日志（验证 .has-log 与 .has-drawer 共存时左右避让）
    await page.evaluate(() => document.querySelector('.fy-host')?.classList.add('has-log', 'is-logged'))
    await assertDrawerClearance('has-log@1920x1032')
    await page.evaluate(() => document.querySelector('.fy-host')?.classList.remove('has-log', 'is-logged'))

    // 倒计时
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ host: { isSpeaking: false, speakingMessageId: null, countdownStatus: '倒计时 04:30' } })
    })
    await expect(page.locator('.fy-host.has-countdown')).toBeVisible()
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
    await expect(page.locator('.fy-host.has-private-progress')).toBeVisible()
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
    await expect(page.locator('.fy-host.has-private-audio')).toBeVisible()
    await assertDrawerClearance('has-private-audio@1920x1032')

    // 恢复正常并在 125% (1536x826) 与 150% (1280x688) 有效视口复验
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ session: { privateAudio: undefined } })
    })
    for (const vp of [{ width: 1536, height: 826 }, { width: 1280, height: 688 }]) {
      await page.setViewportSize(vp)
      await assertDrawerClearance(`normal@${vp.width}x${vp.height}`)
      await page.evaluate(() => document.querySelector('.fy-host')?.classList.add('has-log', 'is-logged'))
      await assertDrawerClearance(`has-log@${vp.width}x${vp.height}`)
      await page.evaluate(() => document.querySelector('.fy-host')?.classList.remove('has-log', 'is-logged'))
    }

    // 3. 窄屏抽屉保持原有布局
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(page.locator('.fy-host.is-narrow-drawer')).toBeVisible()
    await expect(page.locator('.ctrl.fy-drawer')).toHaveCount(0)
    await expect(page.locator('.edge-handle')).toBeVisible()
    const narrowPadR = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.fy-stage-wrap')!).paddingRight))
    expect(narrowPadR).toBe(0)
  })
})
