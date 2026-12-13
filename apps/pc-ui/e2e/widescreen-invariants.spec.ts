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
            if (req.command === 'nav.library') {
              state.page = 'library'
            } else if (req.command === 'nav.host') {
              state.page = 'host'
            } else if (req.command === 'nav.settings') {
              state.page = 'settings'
            } else if (req.command === 'host.load-earlier-messages' && state.host.hasEarlierMessages) {
              state.host.messages.unshift({ id: 'm0', author: 'DM', text: '已载入早前的主持记录。', speechState: 'Done', speechNote: '', canReplay: false })
              state.host.hasEarlierMessages = false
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

test.describe('宽屏真实数据几何不变量（1920x1080 + reducedMotion）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
  })

  test('1. 主持台长开场白（200+ 字）几何不变量：关闭态透明、滚动区占满且无溢出、上下不重叠、阅读列对称', async ({ page }) => {
    await installProductionBridge(page, 'host')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()
    await expect(page.locator('.fy-stage-scroll')).toBeVisible()
    await expect(page.getByTestId('current-subtitle')).toContainText('自由交流环节')

    // 1. reducedMotion: reduce 下关闭态目录、节点预览弹窗、更多菜单、模型菜单必须保持 opacity: 0
    const closedOpacity = await page.evaluate(() => {
      const cat = document.querySelector('.fy-phase-directory')
      const jump = document.querySelector('.p3-jump-confirm')
      const more = document.querySelector('.more-menu')
      const mdl = document.querySelector('.mdl-pop')
      return {
        catalog: cat ? getComputedStyle(cat).opacity : 'missing',
        jump: jump ? getComputedStyle(jump).opacity : 'missing',
        more: more ? getComputedStyle(more).opacity : 'missing',
        mdl: mdl ? getComputedStyle(mdl).opacity : 'missing',
      }
    })
    expect(closedOpacity.catalog).toBe('0')
    expect(closedOpacity.jump).toBe('0')
    expect(closedOpacity.more).toBe('0')
    expect(closedOpacity.mdl).toBe('0')

    // 2. 滚动区占满主舞台、无横向溢出、居中阅读列对称、顶栏环节/滚动区/状态栏/输入框无重叠
    const topbar = page.getByTestId('topbar')
    await expect(topbar.getByTestId('topbar-timer').locator('strong')).toHaveText('第二环 开场说明')
    await expect(page.getByTestId('chat-scroll').locator('.script-stack')).toBeVisible()
    await expect(page.getByTestId('composer')).toBeVisible()
    const geo = await page.evaluate(() => {
      const stage = document.querySelector('.fy-stage-wrap')!
      const wrap = stage.getBoundingClientRect()
      const padding = getComputedStyle(stage)
      const scroll = stage.querySelector('[data-testid="chat-scroll"]')!
      const scrollRect = scroll.getBoundingClientRect()
      const bar = document.querySelector('[data-testid="topbar"]')!.getBoundingClientRect()
      const phase = document.querySelector('[data-testid="topbar-timer"] strong')!.getBoundingClientRect()
      const stack = scroll.querySelector('.script-stack')!.getBoundingClientRect()
      const composer = document.querySelector('.composer')!.getBoundingClientRect()
      const status = document.querySelector('.fy-host-status')?.getBoundingClientRect() ?? null
      const subtitleTextLen = document.querySelector('[data-testid="current-subtitle"]')?.textContent?.length ?? 0
      return {
        subtitleTextLen,
        scrollClientW: scroll.clientWidth,
        scrollScrollW: scroll.scrollWidth,
        scrollLeft: scrollRect.left,
        scrollRight: scrollRect.right,
        scrollTop: scrollRect.top,
        scrollBottom: scrollRect.bottom,
        wrapLeft: wrap.left + parseFloat(padding.paddingLeft),
        wrapRight: wrap.right - parseFloat(padding.paddingRight),
        topbarBottom: bar.bottom,
        phaseBottom: phase.bottom,
        stackCenterOffset: Math.abs((stack.left + stack.width / 2) - (scrollRect.left + scrollRect.width / 2)),
        composerCenterOffset: Math.abs((composer.left + composer.width / 2) - (scrollRect.left + scrollRect.width / 2)),
        composerTop: composer.top,
        statusBottom: status ? status.bottom : null,
      }
    })

    expect(geo.subtitleTextLen).toBeGreaterThanOrEqual(200)
    expect(geo.scrollScrollW).toBeLessThanOrEqual(geo.scrollClientW + 1)
    expect(geo.scrollClientW).toBeGreaterThan(1000)
    expect(Math.abs(geo.scrollLeft - geo.wrapLeft)).toBeLessThanOrEqual(1)
    expect(Math.abs(geo.scrollRight - geo.wrapRight)).toBeLessThanOrEqual(1)
    expect(geo.topbarBottom).toBeLessThanOrEqual(geo.scrollTop + 2)
    expect(geo.phaseBottom).toBeLessThanOrEqual(geo.scrollTop + 2)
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
    await expect(catalog).toHaveClass(/open/)
    await expect(catalog).toHaveCSS('opacity', '1')

    const nodeBtn = catalog.locator('.p3-directory-node').nth(4)
    await nodeBtn.click()
    await expect(jumpPopup).toHaveClass(/show/)
    await expect(jumpPopup).toHaveCSS('opacity', '1')

    await page.getByTestId('catalog-jump-cancel').click()
    await expect(jumpPopup).not.toHaveClass(/show/)
    await expect(jumpPopup).toHaveCSS('opacity', '0')

    // 再次打开节点预览 -> Esc 先关闭预览 -> 再 Esc 关闭目录
    await nodeBtn.click()
    await expect(jumpPopup).toHaveClass(/show/)
    await page.keyboard.press('Escape')
    await expect(jumpPopup).not.toHaveClass(/show/)
    await expect(catalog).toHaveClass(/open/)
    await page.keyboard.press('Escape')
    await expect(catalog).not.toHaveClass(/open/)
    await expect(catalog).toHaveCSS('opacity', '0')

    // 展开目录并点外部收起
    await catalogPill.click()
    await expect(catalog).toHaveClass(/open/)
    await page.mouse.click(960, 100)
    await expect(catalog).not.toHaveClass(/open/)
    await expect(catalog).toHaveCSS('opacity', '0')

    // 2B. 打开「…」更多菜单 -> 点外部关闭
    const moreBtn = page.getByRole('button', { name: '更多主持操作' })
    const moreMenu = page.getByTestId('more-menu')
    await moreBtn.click()
    await expect(moreMenu).toHaveClass(/open/)
    await expect(moreMenu).toHaveAttribute('aria-hidden', 'false')
    await expect(moreMenu).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(moreMenu).not.toHaveClass(/open/)
    await expect(moreMenu).toHaveAttribute('aria-hidden', 'true')
    await expect(moreMenu).toHaveCSS('opacity', '0')

    // 2C. 打开模型选择菜单 -> 点外部关闭
    const composer = page.getByTestId('composer')
    const modelBtn = composer.getByTestId('composer-model-pill')
    const modelPop = composer.locator('.mdl-pop[role="menu"]')
    await expect(modelBtn).toHaveAccessibleName('模型与思考档位')
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'false')
    await modelBtn.click()
    await expect(modelBtn).toHaveAttribute('aria-expanded', 'true')
    await expect(modelPop).toHaveClass(/open/)
    await expect(modelPop).toHaveAttribute('aria-hidden', 'false')
    await expect(modelPop).toHaveCSS('opacity', '1')
    await page.mouse.click(960, 200)
    await expect(modelPop).not.toHaveClass(/open/)
    await expect(modelPop).toHaveAttribute('aria-hidden', 'true')
    await expect(modelPop).toHaveCSS('opacity', '0')

    await expect(modelBtn).toHaveAttribute('aria-expanded', 'false')

    // 2D. 本局记录已并入对话流。读取更早记录后保留当前台词，读完撤下入口。
    const transcript = page.getByTestId('chat-scroll')
    const earlier = transcript.getByTestId('transcript-load-earlier')
    await expect(earlier).toHaveCount(0)
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({ host: { hasEarlierMessages: true } })
    })
    await expect(earlier).toHaveText('读取更早记录')
    await earlier.click()
    await expect(transcript.getByText('已载入早前的主持记录。')).toBeVisible()
    await expect(transcript.getByTestId('current-subtitle')).toContainText('自由交流环节')
    await expect(earlier).toHaveCount(0)

    // 2E. 录音中使用可见的取消按钮，整理完毕后使用编辑态的 Esc 退出。
    const startMic = page.getByRole('button', { name: '开始听写' })
    const cancelBtn = composer.getByRole('button', { name: '取消', exact: true })
    await startMic.click()
    await expect(page.getByTestId('dictation-status')).toHaveText('正在听写')
    await expect(cancelBtn).toBeVisible()
    await cancelBtn.click()
    await expect(startMic).toBeVisible()
    await expect(composer.getByRole('textbox', { name: '主持输入' })).toHaveValue('')

    await startMic.click()
    await expect(page.getByTestId('dictation-status')).toHaveText('正在听写')

    await page.getByRole('button', { name: '听写中 · 点击结束' }).click()
    await expect(page.getByTestId('dictation-status')).toHaveText('已整理')

    const dgState = page.locator('.fy-composer-dock > .dg-state')
    await expect(dgState).toHaveClass(/polished/)
    await expect(dgState).toHaveClass(/is-dictating/)
    await expect(dgState).not.toHaveClass(/\bdict\b/)

    const input = page.getByRole('textbox', { name: '主持输入' })
    await expect(input).toBeVisible()
    await expect(input).toHaveValue('帮我把现场线索发给每位玩家。')

    await expect(cancelBtn).toBeHidden()
    await expect(input).toBeEditable()
    await page.keyboard.press('Escape')
    await expect(input).toHaveValue('')

    // 检查宿主快照与前端 DOM 状态
    await expect.poll(async () => page.evaluate(() => {
      const b = (window as unknown as { __testBridge: { getDictationState: () => { isListening: boolean; dictationProcessing: boolean; inputText: string } } }).__testBridge
      return b.getDictationState()
    })).toEqual({ isListening: false, dictationProcessing: false, inputText: '' })

    const postCancelProbe = await page.evaluate(() => {
      const stateEl = document.querySelector('.fy-composer-dock > .dg-state')!
      const composer = document.querySelector('.composer')!
      const cmpTop = composer.querySelector('.cmp-top')!
      const cmpBot = composer.querySelector('.cmp-bot')!
      const textarea = composer.querySelector('textarea.cmp-input') as HTMLTextAreaElement
      const cleanChars = composer.querySelectorAll('.cmp-txt .clean-ch').length
      const csState = getComputedStyle(composer)
      const csTop = getComputedStyle(cmpTop)
      const csInput = getComputedStyle(textarea)
      return {
        dgStateClasses: stateEl.className,
        hasIsDictating: stateEl.classList.contains('is-dictating'),
        hasDict: stateEl.classList.contains('dict'),
        hasPolished: stateEl.classList.contains('polished'),
        composerRect: composer.getBoundingClientRect().toJSON(),
        composerBorderRadius: csState.borderRadius,
        composerHeight: csState.height,
        cmpTopRect: cmpTop.getBoundingClientRect().toJSON(),
        cmpTopOpacity: csTop.opacity,
        cmpBotRect: cmpBot.getBoundingClientRect().toJSON(),
        cleanCharCount: cleanChars,
        inputDisplay: csInput.display,
        inputRect: textarea.getBoundingClientRect().toJSON(),
      }
    })

    // 尝试聚焦并打字
    let canFocusAndType = false
    let typedValue = ''
    let focusError = ''
    try {
      await input.click({ timeout: 2000 })
      await input.fill('测试取消后继续输入')
      typedValue = await input.inputValue()
      const isFocused = await input.evaluate(el => document.activeElement === el)
      canFocusAndType = isFocused && typedValue === '测试取消后继续输入'
    } catch (err) {
      focusError = err instanceof Error ? err.message : String(err)
    }

    const reportSummary = JSON.stringify({
      postCancelProbe,
      canFocusAndType,
      typedValue,
      focusError,
    })
    console.log('[DICTATION_CANCEL_PROBE]', reportSummary)
    test.info().annotations.push({
      type: 'dictation-cancel-probe',
      description: reportSummary,
    })

    // 如实断言关键异常：如果 is-dictating/dict/polished/clean-ch 残留导致状态卡死或输入框受阻，将真实暴露出来
    expect(postCancelProbe.hasIsDictating, `取消听写后 .dg-state 仍残留 is-dictating: ${postCancelProbe.dgStateClasses}`).toBe(false)
    expect(postCancelProbe.hasDict, `取消听写后 .dg-state 仍残留 dict: ${postCancelProbe.dgStateClasses}`).toBe(false)
    expect(postCancelProbe.hasPolished, `取消听写后 .dg-state 仍残留 polished: ${postCancelProbe.dgStateClasses}`).toBe(false)
    expect(postCancelProbe.cleanCharCount, '取消听写后 .cmp-txt .clean-ch 仍残留在 DOM 中').toBe(0)
    expect(postCancelProbe.composerBorderRadius, '取消听写后 .composer 未恢复 999px 圆角').toBe('999px')
    expect(canFocusAndType, `取消听写后输入框无法正常聚焦打字: ${focusError}`).toBe(true)
  })

  test('3. 剧本库 5 本真实剧本（含 K16-血色唐人街）：居中书架 -> 看原件滑出抽屉 -> 切换三标签 -> 收起恢复居中', async ({ page }) => {
    await installProductionBridge(page, 'library')
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)

    const stage = page.locator('.p1-stage')
    await expect(stage).toBeVisible()
    await expect(stage).not.toHaveClass(/open/)
    await expect(page.locator('[data-testid^="shelf-book-"]')).toHaveCount(5)
    await expect(stage.getByRole('option', { name: /K16-血色唐人街/ })).toBeVisible()

    // 抽屉关闭时书架居中
    const shelfBefore = await page.evaluate(() => {
      const stageRect = document.querySelector('.p1-stage')!.getBoundingClientRect()
      const shelfRect = document.querySelector('.p1-stage .shelf')!.getBoundingClientRect()
      return {
        centerOffset: Math.abs((shelfRect.left + shelfRect.width / 2) - (stageRect.left + stageRect.width / 2)),
        shelfWidth: shelfRect.width,
      }
    })
    expect(shelfBefore.shelfWidth).toBeGreaterThan(700)
    expect(shelfBefore.centerOffset).toBeLessThan(24)

    // 选中 K16-血色唐人街，点击「看原件」滑出右侧详情抽屉
    await stage.getByRole('option', { name: /K16-血色唐人街/ }).click()
    await expect(page.getByTestId('shelf-scene-details')).toContainText('K16-血色唐人街')

    await page.getByTestId('shelf-detail-source').click()
    const drawer = page.getByTestId('shelf-detail')
    await expect(stage).toHaveClass(/open/)
    await expect(drawer).toHaveAttribute('aria-hidden', 'false')
    await expect(drawer).toBeVisible()
    await expect(page.getByTestId('shelf-detail-title')).toHaveText('K16-血色唐人街')

    // 校验抽屉在右侧且书架左移不与抽屉重叠
    const openGeo = await page.evaluate(() => {
      const stageRect = document.querySelector('.p1-stage')!.getBoundingClientRect()
      const shelfRect = document.querySelector('.p1-stage .shelf')!.getBoundingClientRect()
      const drawerRect = document.querySelector('[data-testid="shelf-detail"]')!.getBoundingClientRect()
      return {
        stageWidth: stageRect.width,
        shelfRight: shelfRect.right,
        drawerLeft: drawerRect.left,
        drawerRight: drawerRect.right,
        drawerWidth: drawerRect.width,
      }
    })
    expect(openGeo.drawerWidth).toBeGreaterThan(500)
    expect(openGeo.drawerLeft).toBeGreaterThan(openGeo.stageWidth / 2)
    expect(openGeo.shelfRight).toBeLessThanOrEqual(openGeo.drawerLeft + 4)

    // 切换 概览 / 角色 / 流程
    await page.locator('#preview-seg-roles').click()
    await expect(page.locator('#preview-seg-roles')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.pane[data-pane="roles"]')).toHaveClass(/on/)
    await expect(page.locator('.pane[data-pane="roles"] .rcard')).toHaveCount(6)

    await page.locator('#preview-seg-flow').click()
    await expect(page.locator('#preview-seg-flow')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.pane[data-pane="flow"]')).toHaveClass(/on/)
    await expect(page.getByTestId('preview-phase')).toHaveCount(5)

    await page.locator('#preview-seg-overview').click()
    await expect(page.locator('#preview-seg-overview')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.pane[data-pane="ov"]')).toHaveClass(/on/)
    await expect(page.getByTestId('preview-intro-synopsis')).toBeVisible()

    // 点击「收起」恢复居中书架
    await page.getByRole('button', { name: '收起详情' }).click()
    await expect(stage).not.toHaveClass(/open/)
    await expect(drawer).toHaveAttribute('aria-hidden', 'true')

    const shelfAfter = await page.evaluate(() => {
      const stageRect = document.querySelector('.p1-stage')!.getBoundingClientRect()
      const shelfRect = document.querySelector('.p1-stage .shelf')!.getBoundingClientRect()
      return {
        centerOffset: Math.abs((shelfRect.left + shelfRect.width / 2) - (stageRect.left + stageRect.width / 2)),
      }
    })
    expect(shelfAfter.centerOffset).toBeLessThan(24)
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

    // 2. 右侧抽屉与主舞台滚动条避让（正常 / 开日志 / 倒计时 / 举手 / 私密进度 / 音频进度，含 1920x1032 与 125%/150% 缩放有效宽度）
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

    // 举手发言队列
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        host: { countdownStatus: '' },
        tablet: { floorQueue: ['一号位', '二号位'] },
      })
    })
    await expect(page.locator('.fy-host.has-speaker-queue')).toBeVisible()
    await assertDrawerClearance('has-speaker-queue@1920x1032')

    // 私密提交进度
    await page.evaluate(() => {
      const bridge = (window as unknown as { __testBridge: { applyPatch: (p: unknown) => void } }).__testBridge
      bridge.applyPatch({
        tablet: { floorQueue: null },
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
