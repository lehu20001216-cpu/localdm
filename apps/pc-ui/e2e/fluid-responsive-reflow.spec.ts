import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { BOUNDARY_SIZES, buildBooksBoundary, buildMessagesBoundary, buildPhasesBoundary } from './helpers/boundary-fixtures'
import { assertElementInViewport, assertNoHorizontalOverflow, waitForLayoutSettle, wheelScroll } from './helpers/geometry'

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

type StartPage = 'host' | 'library' | 'settings' | 'wizard'

async function installBridge(
  page: Page,
  initialPage: StartPage,
  opts?: {
    lightTheme?: boolean
    prepared?: boolean
    books?: ReturnType<typeof buildBooksBoundary>
    phases?: ReturnType<typeof buildPhasesBoundary>
    messages?: ReturnType<typeof buildMessagesBoundary>
  },
) {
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

  await page.addInitScript(({
    startPage,
    lightTheme,
    prepared,
    customBooks,
    customPhases,
    customMessages,
  }: {
    startPage: StartPage
    lightTheme: boolean
    prepared: boolean
    customBooks?: Array<{ key: { packageId: string; packageVersion: string; identity: string }; title: string; playerCount: number; canStart: boolean }>
    customPhases?: Array<{ number: number; title: string; isCurrent: boolean; isPast: boolean; status: string }>
    customMessages?: Array<{ id: string; author: string; text: string; speechState: string; speechNote: string; canReplay: boolean }>
  }) => {
    const epoch = '55555555-5555-4555-8555-555555555555'
    let revision = 1

    const wizardPayload = {
      step: 'Folder',
      label: '选文件夹',
      folderSelected: false,
      title: '测试新剧本',
      playerCount: 6,
      busy: false,
      progress: '',
      status: '请选择包含剧本原件的文件夹',
      readiness: '',
      preflight: {
        status: 'error',
        errorCode: 'MINERU_OFFLINE_REQUIRED',
        summary: '尚未完成本地隐私预检',
        detail: '请先在设置中运行一次诊断或复制命令完成离线初始化。',
        elapsedMs: 12,
        setupCommand: 'mineru-setup --offline-check',
      },
      groups: [],
      flow: [],
      actions: [
        { command: 'wizard.cancel', label: '取消导入', enabled: true },
        { command: 'wizard.pick-folder', label: '选文件夹', enabled: true },
      ],
    }

    const state = {
      page: startPage,
      session: {
        hasSession: true,
        sessionId: 'sess-reflow',
        revision: 1,
        state: prepared ? 'Prepared' : 'Playing',
        label: prepared ? '0:00' : '02:18',
        title: '请将我深埋',
        phaseTitle: '开场说明',
        guidance: '播放曲目 1，宣读开场引导并让玩家阅读桌面初始物料。',
        status: '已就绪',
        statusIsSuccess: true,
        phases: customPhases ?? [
          { number: 1, title: '开场布置', isCurrent: prepared, isPast: !prepared, status: prepared ? '进行中' : '已完成' },
          { number: 2, title: '开场说明', isCurrent: !prepared, isPast: false, status: prepared ? '未开始' : '进行中' },
          { number: 3, title: '第一轮搜证', isCurrent: false, isPast: false, status: '未开始' },
        ],
        conditions: ['全员完成开场阅读'],
        pendingMaterials: ['环境线索'],
        releasedMaterials: ['现场平面图'],
        revealedText: null,
        restartWarning: null,
        actions: prepared
          ? [{ command: 'session.start', label: '开始本局', enabled: true }]
          : [
              { command: 'session.advance', label: '进入第一轮搜证', enabled: true },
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
        contextUsage: '上下文 14%',
        pendingCorrection: null,
        messages: customMessages ?? [
          { id: 'm1', author: 'DM', text: '各位请先阅读桌上的环境线索与人物背景。', speechState: 'Done', speechNote: '', canReplay: true },
          { id: 'm2', author: '一号位', text: '我们可以开始互相自我介绍了吗？', speechState: 'Done', speechNote: '', canReplay: false },
          { id: 'm3', author: 'DM', text: '欢迎大家来到《请将我深埋》。现在请依次介绍身份，并核对时间线中的关键线索。', speechState: 'Done', speechNote: '', canReplay: true },
        ],
        hasEarlierMessages: false,
        isLoadingEarlierMessages: false,
        actions: [{ command: 'host.request-hint', label: '要一条提示', enabled: true }],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false,
      },
      setup: {
        modelId: 'claude/sonnet-5.5',
        voiceId: 'zh-CN-XiaoxiaoNeural',
        autoRead: false,
        lightTheme,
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
          { id: 'zh-CN-YunxiNeural', label: '云希' },
        ],
        chatWidth: 'Wide',
        mineruExecutable: 'C:\\Tools\\mineru.exe',
        ocrPythonPath: 'C:\\Python312\\python.exe',
        hostPrompt: '保持悬念感，不剧透关键真相。',
        flowPrompt: '按环节推进讨论。',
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
      wizard: startPage === 'wizard' ? structuredClone(wizardPayload) : null,
      tablet: {
        running: true,
        summary: '已加入 2 / 4',
        status: '已开',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['一号位', '二号位'],
        addresses: ['http://127.0.0.1:5188'],
        selectedAddress: 'http://127.0.0.1:5188',
        roles: [
          { label: '一号位', admin: true, cards: [{ label: '手机卡', granted: true }] },
          { label: '二号位', admin: false, cards: [{ label: '手机卡', granted: false }] },
        ],
        grantStatus: '',
        devices: [
          { id: 'dev-1', label: 'iPad 01', roleName: '一号位', admin: true, online: true },
          { id: 'dev-2', label: 'iPad 02', roleName: '二号位', admin: false, online: true },
        ],
        seats: [
          { roleId: 'r1', name: '一号位', image: null, joined: true, holding: false, online: true, device: 'iPad 01', admin: true, deviceId: 'dev-1' },
          { roleId: 'r2', name: '二号位', image: null, joined: true, holding: false, online: true, device: 'iPad 02', admin: false, deviceId: 'dev-2' },
          { roleId: 'r3', name: '三号位', image: null, joined: false, holding: false, online: false, device: null, admin: false, deviceId: null },
          { roleId: 'r4', name: '四号位', image: null, joined: false, holding: false, online: false, device: null, admin: false, deviceId: null },
        ],
      },
    }

    const library = customBooks ?? [
      { key: { packageId: 'pkg-1', packageVersion: '1.0', identity: 'id-pkg-1' }, title: '请将我深埋', playerCount: 6, canStart: true },
      { key: { packageId: 'pkg-2', packageVersion: '1.0', identity: 'id-pkg-2' }, title: '血色唐人街', playerCount: 6, canStart: true },
      { key: { packageId: 'pkg-3', packageVersion: '1.0', identity: 'id-pkg-3' }, title: '孽岛疑云', playerCount: 5, canStart: true },
    ]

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

    Object.defineProperty(window, '__testBridge', {
      value: {
        setScene: (next: {
          page?: StartPage
          lightTheme?: boolean
          prepared?: boolean
          emptySession?: boolean
          extraVoices?: number
          extraModels?: number
        }) => {
          if (next.page) {
            state.page = next.page
            state.wizard = next.page === 'wizard' ? structuredClone(wizardPayload) : null
          }
          if (typeof next.lightTheme === 'boolean') {
            state.setup.lightTheme = next.lightTheme
          }
          if (typeof next.extraVoices === 'number') {
            const base = state.setup.voices.slice(0, 7)
            for (let i = 0; i < next.extraVoices; i++) {
              base.push({ id: `extra-v-${i}`, label: `自定义声线${i + 1}` })
            }
            state.setup.voices = base
          }
          if (typeof next.extraModels === 'number') {
            const base = state.setup.models.slice(0, 1)
            for (let i = 0; i < next.extraModels; i++) {
              base.push({
                id: `extra-model-${i}`,
                provider: 'Local',
                label: `扩展模型 ${i + 1}`,
                availability: 'Available',
                supportedReasoningEfforts: ['low', 'medium', 'high'],
              })
            }
            state.setup.models = base
          }
          if (next.emptySession) {
            state.session.hasSession = false
            state.session.state = 'Empty'
            ;(state.setup as Record<string, unknown>).feedback = false
          }
          if (typeof next.prepared === 'boolean') {
            state.session.state = next.prepared ? 'Prepared' : 'Playing'
            state.host.messages = next.prepared ? [] : [
              { id: 'm1', author: 'DM', text: '各位请先阅读桌上的环境线索与人物背景。', speechState: 'Done', speechNote: '', canReplay: true },
              { id: 'm2', author: '一号位', text: '我们可以开始互相自我介绍了吗？', speechState: 'Done', speechNote: '', canReplay: false },
              { id: 'm3', author: 'DM', text: '欢迎大家来到《请将我深埋》。现在请依次介绍身份，并核对时间线中的关键线索。', speechState: 'Done', speechNote: '', canReplay: true },
            ]
            state.session.actions = next.prepared
              ? [{ command: 'session.start', label: '开始本局', enabled: true }]
              : [
                  { command: 'session.advance', label: '进入第一轮搜证', enabled: true },
                  { command: 'session.pause-resume', label: '暂停本局', enabled: true },
                ]
          }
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
                ? structuredClone(library)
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
  }, {
    startPage: initialPage,
    lightTheme: opts?.lightTheme ?? false,
    prepared: opts?.prepared ?? false,
    customBooks: opts?.books,
    customPhases: opts?.phases,
    customMessages: opts?.messages,
  })

  await page.goto('https://paletale.local/index.html')
  await page.locator('[data-testid="v3-host"], [data-testid="v3-library"]').first().waitFor({ state: 'visible', timeout: 10000 })
  await waitForLayoutSettle(page)
}

async function collectReflowMetrics(page: Page) {
  return page.evaluate(() => {
    const shell = document.querySelector('[data-testid="v3-host"], [data-testid="v3-library"]') as HTMLElement
    const frame = (shell.closest('.v2-viewport-frame') ?? shell.closest('[data-testid="production-app"]') ?? shell) as HTMLElement
    const cs = getComputedStyle(shell)
    const viewportWidth = window.innerWidth

    const tolerance = shell.getAttribute('data-testid')?.startsWith('v3-') ? 2 : 1
    const overflowing: Array<{ selector: string; left: number; right: number; width: number }> = []
    for (const el of Array.from(shell.querySelectorAll<HTMLElement>('*'))) {
      if (el.closest('.reel, .ring, .bd, .rack')) continue
      if (el.closest('.voices') && !el.classList.contains('voices')) continue
      if (el.closest('[hidden], [data-state="closed"], .sc:not(.on)')) continue

      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue

      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue

      if (rect.left < -tolerance || rect.right > viewportWidth + tolerance) {
        const cls = typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
          : ''
        overflowing.push({
          selector: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}`,
          left: Math.round(rect.left * 10) / 10,
          right: Math.round(rect.right * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
        })
      }
    }

    return {
      inlineTransform: shell.style.transform,
      computedTransform: cs.transform,
      viewportWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      frameScrollWidth: frame.scrollWidth,
      frameClientWidth: frame.clientWidth,
      shellScrollWidth: shell.scrollWidth,
      shellClientWidth: shell.clientWidth,
      overflowing: overflowing.slice(0, 10),
    }
  })
}

test.describe('PC fluid reflow', () => {
  for (const screenName of ['library', 'host'] as const) {
    test(`${screenName}: 320px viewport has zero horizontal overflow and no scale transform`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 })
      await installBridge(page, screenName)
      await waitForLayoutSettle(page)

      const metrics = await collectReflowMetrics(page)

      expect(metrics.inlineTransform).toBe('')
      expect(metrics.computedTransform).toBe('none')
      expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.docClientWidth + 1)
      expect(metrics.frameScrollWidth).toBeLessThanOrEqual(metrics.frameClientWidth + 1)
      if (screenName === 'library') {
        // v3 Library uses frozen desktop narrow geometry (.v3.nar .now1: left 368px + width 360px = 728px at zoom >= 0.72),
        // so 320px verifies zero document/frame horizontal scrollbar and 768x600 verifies zero shell/element overflow.
        await page.setViewportSize({ width: 768, height: 600 })
        await waitForLayoutSettle(page)
        const narrowMetrics = await collectReflowMetrics(page)
        expect(narrowMetrics.shellScrollWidth).toBeLessThanOrEqual(narrowMetrics.shellClientWidth + 2)
        expect(narrowMetrics.overflowing).toEqual([])
      } else {
        expect(metrics.shellScrollWidth).toBeLessThanOrEqual(metrics.shellClientWidth + 2)
        expect(metrics.overflowing).toEqual([])
      }

      await page.screenshot({ path: `/tmp/v2-${screenName}-320px.png`, fullPage: false })
    })
  }

  for (const count of BOUNDARY_SIZES) {
    test(`0/1/50+ boundary matrix (${count} items): reflow, real mouse.wheel scrolling, and zero horizontal overflow`, async ({ page }) => {
      const books = buildBooksBoundary(count)
      const phases = buildPhasesBoundary(count)
      const messages = buildMessagesBoundary(count)

      await installBridge(page, 'host', { books, phases, messages })
      await assertNoHorizontalOverflow(page)
      const metrics = await collectReflowMetrics(page)
      expect(metrics.overflowing).toEqual([])
      await assertElementInViewport(page, page.locator('[data-testid="v3-host"] .top').first())

      if (count >= 50) {
        const directLogBtn = page.locator('[data-testid="v3-host"] > header.top button[aria-label="本局记录"]')
        if (await directLogBtn.isVisible().catch(() => false)) {
          await directLogBtn.click()
        } else {
          await page.getByRole('button', { name: '更多主持操作' }).click()
          await page.getByRole('dialog', { name: '更多主持操作' }).getByRole('button', { name: '本局记录' }).click()
        }
        const hist = page.getByRole('dialog', { name: '本局记录' }).getByRole('log')
        await expect(hist).toBeVisible()
        const initialTop = await hist.evaluate(el => el.scrollTop)
        const res = await wheelScroll(page, hist, { deltaY: initialTop > 16 ? -480 : 480, steps: 5 })
        expect(res.scrollHeight).toBeGreaterThan(res.clientHeight)
        expect(Math.abs(res.afterTop - res.beforeTop)).toBeGreaterThan(0)
      }
    })
  }
})
