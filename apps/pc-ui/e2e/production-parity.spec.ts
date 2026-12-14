import { test, expect, type Page } from '@playwright/test'

// 代理字体等大文件的路由回调可能在测试结束后才返回，结束时放掉在途路由
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

type HostTestHarness = {
  setSnapshot: (patch: {
    page?: 'library' | 'host' | 'settings' | 'wizard'
    session?: Record<string, unknown>
    host?: Record<string, unknown>
    setup?: Record<string, unknown>
  tablet?: Record<string, unknown>
  }) => void
  getCommands: () => Array<{ command: string; payload: Record<string, unknown> }>
}

async function setupProductionMock(page: Page) {
  const external: string[] = []
  const failedResponses: Array<{ url: string; status: number }> = []
  const fontRequests: string[] = []

  page.on('response', res => {
    const url = res.url()
    if (res.status() >= 400 && (url.startsWith('https://paletale.local') || url.startsWith('http://127.0.0.1:4173'))) {
      failedResponses.push({ url, status: res.status() })
    }
  })

  await page.route('**/*', async route => {
    const rawUrl = route.request().url()
    const u = new URL(rawUrl)
    if (u.pathname.endsWith('.woff') || u.pathname.endsWith('.woff2')) {
      fontRequests.push(rawUrl)
    }
    if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      external.push(rawUrl)
      await route.abort()
    }
  })

  await page.addInitScript(() => {
    const epoch = '22222222-2222-4222-8222-222222222222'
    let revision = 1
    const commands: Array<{ command: string; payload: Record<string, unknown> }> = []

    const libraryRows = [
      { key: { packageId: 'script-01', packageVersion: '1.0', identity: 'h1' }, title: '示例剧目一', playerCount: 6, canStart: true },
      { key: { packageId: 'script-02', packageVersion: '1.0', identity: 'h2' }, title: '示例剧目二', playerCount: 5, canStart: false }
    ]

    const previews: Record<string, unknown> = {
      'script-01': {
        key: libraryRows[0].key,
        title: '示例剧目一',
        playerCount: 6,
        canStart: true,
        materialCount: 48,
        synopsis: '合成测试剧目简介：用于校验公开资料展示。',
        roles: [
          { name: '一号位', description: '公开角色设定示例' },
          { name: '二号位', description: null },
          { name: '三号位', description: null },
          { name: '四号位', description: null },
          { name: '五号位', description: null },
          { name: '六号位', description: null }
        ],
        phases: [
          { title: '开场' },
          { title: '阅读剧本' },
          { title: '第一轮搜证' },
          { title: '公开讨论' },
          { title: '第二轮搜证' },
          { title: '投票' },
          { title: '揭秘' }
        ]
      }
    }

    const state = {
      page: 'library' as 'library' | 'host' | 'settings' | 'wizard',
      session: {
        hasSession: true,
        sessionId: 'sess-1',
        revision: 1,
        state: 'Running',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '第一轮搜证', isCurrent: true, isPast: false, status: '46%' },
          { number: 3, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' }
        ],
        conditions: [],
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: [],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '进入公开讨论', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true }
        ]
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
        contextUsage: '上下文 41%',
        pendingCorrection: null as string | null,
        messages: [
          { id: 'm1', author: 'DM', text: '第一轮搜证开始，请选择地点。', speechState: 'Done', speechNote: '朗读完', canReplay: true }
        ],
        actions: [],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false
      },
      setup: {
        modelId: 'claude/sonnet-5.5',
        voiceId: 'zh-CN-XiaoxiaoNeural',
        autoRead: true,
        lightTheme: false,
        zoom: 1,
        contextTokens: 32768,
        busy: false,
        discovering: false,
        status: '已保存',
        models: [
          { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
          { id: 'codex/gpt-6-luna', provider: 'Codex CLI', label: 'GPT-6 Luna（模拟不可用）', availability: 'Unavailable', supportedReasoningEfforts: [] }
        ],
        voices: [
          { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' }
        ],
        chatWidth: 'Standard',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '示例主持提示词',
        flowPrompt: '示例流程提示词',
        canExportLogs: true
      },
      wizard: {
        step: 'Groups',
        label: '分清材料',
        folderSelected: true,
        title: '示例剧目一',
        playerCount: 6,
        status: '每组材料归到一类，平板据此分发。',
        progress: '62%',
        readiness: '还有 1 组没归类',
        busy: false,
        groups: [
          { name: '角色本 · 一号位', pageCount: 24, kind: 'Role', options: [{ value: 'Role', label: '角色本' }, { value: 'Clue', label: '线索卡' }] }
        ],
        flow: [],
        layers: [],
        draftPages: [],
        cards: [],
        hasBlankFiles: false,
        blankFilesConfirmed: false,
        publicLayerReviewConfirmed: false,
        actions: [
          { command: 'wizard.back', label: '上一步', enabled: true },
          { command: 'wizard.next', label: '下一步', enabled: true },
          { command: 'wizard.cancel', label: '取消导入', enabled: true }
        ]
      },
      tablet: {
        running: true,
        summary: '已加入 5 / 6',
        status: '已开 · 192.168.1.20:5180',
        error: null,
        localUrl: 'http://192.168.1.20:5180',
        joinedRoles: ['一号位'],
        addresses: ['http://192.168.1.20:5180'],
        selectedAddress: 'http://192.168.1.20:5180',
        roles: [],
        grantStatus: ''
      }
    }

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__parityHarness', {
      value: {
        setSnapshot: (patch: { page?: 'library' | 'host' | 'settings' | 'wizard'; session?: Record<string, unknown>; host?: Record<string, unknown>; setup?: Record<string, unknown>; tablet?: Record<string, unknown> }) => {
          if (patch.page) state.page = patch.page
          if (patch.session) Object.assign(state.session, patch.session)
          if (patch.host) Object.assign(state.host, patch.host)
          if (patch.setup) Object.assign(state.setup, patch.setup)
          if (patch.tablet) Object.assign(state.tablet, patch.tablet)
          emitSnapshot()
        },
        getCommands: () => commands.slice()
      },
      writable: false
    })

    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }) => {
            if (req.command !== 'state.get' && req.command !== 'library.list' && req.command !== 'library.preview') {
              commands.push({ command: req.command, payload: req.payload })
            }
            const reply = (data: unknown, pushSnapshot = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data }
                })
                listeners.forEach(fn => fn(msg))
                if (pushSnapshot) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') {
              reply(structuredClone(state))
              return
            }
            if (req.command === 'library.list') {
              reply(libraryRows)
              return
            }
            if (req.command === 'library.preview') {
              const key = req.payload as { packageId: string }
              reply(previews[key.packageId] ?? previews['script-01'])
              return
            }
            if (req.command === 'nav.library') state.page = 'library'
            else if (req.command === 'nav.host') state.page = 'host'
            else if (req.command === 'nav.settings') state.page = 'settings'
            else if (req.command === 'wizard.open') state.page = 'wizard'
            else if (req.command === 'wizard.cancel') state.page = 'library'
            else if (req.command === 'voice.toggle') {
              if (!state.host.dictationProcessing && !state.host.isListening) {
                state.host.isListening = true
                state.host.dictationPartial = '请把地点甲的线索卡发给三号位。'
              } else if (!state.host.dictationProcessing) {
                state.host.isListening = false
                state.host.dictationPartial = ''
                state.host.dictationProcessing = true
                emitSnapshot()
                window.setTimeout(() => {
                  state.host.dictationProcessing = false
                  state.host.inputText = '请把地点甲的线索卡发给三号位。'
                  emitSnapshot()
                }, 900)
              }
            } else if (req.command === 'host.send') {
              const payload = req.payload as { text: string }
              state.host.messages.push({
                id: `m${state.host.messages.length + 1}`,
                author: '主持',
                text: payload.text,
                speechState: 'Done',
                speechNote: '朗读完',
                canReplay: true
              })
              state.host.inputText = ''
              state.host.status = '就绪'
              emitSnapshot()
            }
            else if (req.command === 'voice.cancel') {
              state.host.isListening = false
              state.host.dictationPartial = ''
              state.host.dictationProcessing = false
            } else if (req.command === 'host.stop') {
              state.host.isGenerating = false
              state.host.isBusy = false
            } else if (req.command === 'voice.stop-reading') {
              state.host.isSpeaking = false
            }
            reply({ accepted: true, command: req.command }, true)
          }
        }
      },
      writable: false
    })
  })

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()

  return { external, failedResponses, fontRequests }
}

test('生产界面无可见未封装原生控件泄漏且离线资源零 404 仅加载 WOFF2', async ({ page }) => {
  const { external, failedResponses, fontRequests } = await setupProductionMock(page)

  const assertCleanSurface = async () => {
    await expect(page.locator('select:not([aria-hidden="true"]):visible, input[type=checkbox]:not([aria-hidden="true"]):visible, dialog:visible')).toHaveCount(0)
    const hiddenNativesAreVisuallyHidden = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('select[aria-hidden="true"], input[type="checkbox"][aria-hidden="true"]')]
      return nodes.every(el => {
        const s = getComputedStyle(el)
        const rect = el.getBoundingClientRect()
        const isSrOnly = (rect.width <= 1 && rect.height <= 1) || s.clip === 'rect(0px, 0px, 0px, 0px)'
        const isTransparent = s.opacity === '0'
        return (el as HTMLElement).tabIndex === -1 && (isSrOnly || isTransparent)
      })
    })
    expect(hiddenNativesAreVisuallyHidden).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }

  await assertCleanSurface()

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
  await assertCleanSurface()
  const modelTrigger = page.getByRole('combobox', { name: '模型选择' })
  await expect(modelTrigger).toHaveAttribute('data-slot', 'select-trigger')
  const autoReadSwitch = page.locator('#actual-autoread')
  await expect(autoReadSwitch).toHaveAttribute('data-slot', 'switch')
  expect(await autoReadSwitch.getAttribute('aria-label')).toBeNull()

  await page.getByRole('button', { name: '主持', exact: true }).click()
  await expect(page.getByText('第二环 第一轮搜证', { exact: true })).toBeVisible()
  await expect(page.getByTitle('仅当前环节计时')).toHaveText(/\d+:\d{2}/)
  await assertCleanSurface()

  // 历史记录已并入对话流。无更早消息时不占位，有时只请求一次。
  const earlier = page.getByRole('button', { name: '读取更早记录', exact: true })
  await expect(earlier).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { __parityHarness: HostTestHarness })
    .__parityHarness.setSnapshot({ host: { hasEarlierMessages: true } }))
  await earlier.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __parityHarness: HostTestHarness })
    .__parityHarness.getCommands().filter(c => c.command === 'host.load-earlier-messages').length)).toBe(1)
  await page.evaluate(() => (window as unknown as { __parityHarness: HostTestHarness })
    .__parityHarness.setSnapshot({ host: { hasEarlierMessages: false } }))
  await expect(earlier).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '主持输入' })).toBeVisible()
  await assertCleanSurface()

  await page.getByRole('button', { name: '剧本库', exact: true }).click()
  await page.getByRole('button', { name: '导入剧本', exact: true }).click()
  await expect(page.getByRole('heading', { name: '分清材料' })).toBeVisible()
  const catBtn = page.getByRole('button', { name: '角色本 · 一号位 分类' })
  await expect(catBtn).toHaveAttribute('aria-expanded', 'false')
  await catBtn.click()
  await expect(page.getByRole('menu', { name: '角色本 · 一号位 分类选项' })).toBeVisible()
  await catBtn.click()
  await assertCleanSurface()
  await page.getByRole('button', { name: '取消导入', exact: true }).click()

  expect(external).toEqual([])
  expect(failedResponses).toEqual([])
  expect(fontRequests.filter(u => /\.woff(?:$|\?)/i.test(u))).toEqual([])
  expect(fontRequests.some(u => /\.woff2(?:$|\?)/i.test(u))).toBe(true)
})

test('模型不可用或未选模型时的禁用态提示与交互保护', async ({ page }) => {
  await setupProductionMock(page)
  await page.getByRole('button', { name: '主持', exact: true }).click()

  const picker = page.getByRole('button', { name: '模型与思考档位' })
  await picker.click()
  await expect(page.getByRole('menuitem', { name: /GPT[ -]6 Luna/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Extra High', exact: true })).toBeDisabled()
  const effort = page.getByRole('slider', { name: '思考档位' })
  await expect(effort).toHaveValue('2')
  await effort.press('End')
  await expect(effort).toHaveValue('3')
  await expect(page.getByRole('button', { name: 'High', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      setup: { modelId: 'none' }
    })
  })
  await expect(picker).toContainText('未选模型')

  const input = page.getByRole('textbox', { name: '主持输入' })
  await input.fill('无模型时禁止发送')
  const sendBtn = page.getByRole('button', { name: '发送', exact: true })
  await expect(sendBtn).toBeDisabled()
  await input.press('Enter')
  const sentWithoutModel = await page.evaluate(() =>
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness
      .getCommands()
      .some(c => c.command === 'host.send')
  )
  expect(sentWithoutModel).toBe(false)

  await picker.click()
  await page.getByRole('menuitem', { name: /Sonnet 5\.5/ }).click()
  await page.keyboard.press('Escape')
  await expect(sendBtn).toBeEnabled()

  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      page: 'host',
      session: {
        state: 'Prepared',
        status: '模型通道尚未就绪',
        statusIsSuccess: false,
        actions: [{ command: 'session.start', label: '开始这一局', enabled: false }]
      }
    })
  })
  await expect(page.getByText('模型通道尚未就绪')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始这一局', exact: true })).toBeDisabled()

  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      page: 'settings',
      setup: { modelId: 'none' }
    })
  })
  await expect(page.getByRole('button', { name: '保存设置' })).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('尚未选择模型或音色：常规外观、字幕与听写设置仍会自动保存。')
  await page.locator('#actual-autoread').click()
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness
      .getCommands()
      .some(c => c.command === 'settings.save')
  )).toBe(true)
})

test('听写中 isListening 与 dictationPartial 实时反馈、取消及结果填入', async ({ page }) => {
  await setupProductionMock(page)
  await page.getByRole('button', { name: '主持', exact: true }).click()

  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      host: {
        isListening: true,
        dictationPartial: '第一轮先搜哪一处',
        dictationLevel: 0.6,
        dictationProcessing: false
      }
    })
  })

  // 第七轮起听写条照设计稿 #p4s1：口语碎片在 .cmp-txt 里逐块浮现，状态在 .cmp-tag。
  const partial = page.locator('.cmp-txt')
  await expect(partial).toBeVisible()
  await expect(partial).toHaveText('第一轮先搜哪一处')
  await expect(partial).toHaveAttribute('aria-live', 'polite')
  await expect(page.locator('.cmp-tag')).toContainText('正在听写')
  await expect(page.getByRole('button', { name: /听写中/ })).toBeVisible()
  // 设计稿的麦克风脉冲是 CSS 动画（.listen .mic-btn::before → p4PulseRing），不是内联 transform。
  const ringAnimations = await page.locator('.cmp-dict-acts .mic-btn').evaluate(el => {
    const names: string[] = []
    for (const pseudo of ['::before', '::after']) {
      for (const animation of document.getAnimations()) {
        const effect = animation.effect as KeyframeEffect | null
        if (effect?.pseudoElement === pseudo && effect.target === el) {
          const named = animation as Animation & { animationName?: string }
          names.push(named.animationName ?? '')
        }
      }
    }
    return names
  })
  expect(ringAnimations).toEqual(['p4PulseRing', 'p4PulseRing'])

  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.locator('.cmp-txt')).toBeHidden()
  await expect(page.locator('.cmp-dict-acts')).toBeHidden()
  const cancelled = await page.evaluate(() =>
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness
      .getCommands()
      .some(c => c.command === 'voice.cancel')
  )
  expect(cancelled).toBe(true)

  const input = page.getByRole('textbox', { name: '主持输入' })
  await input.fill('草稿：')
  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      host: { inputText: '我先去钟楼看看' }
    })
  })
  await expect(page.getByRole('button', { name: '填入听写结果' })).toHaveCount(0)
  await expect(page.getByTestId('dictation-status')).toHaveText('已整理')
  await expect(input).toHaveValue('草稿： 我先去钟楼看看')
  await input.fill('草稿： 我先去钟楼看看，顺便核对线索')
  await expect(input).toHaveValue('草稿： 我先去钟楼看看，顺便核对线索')
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(input).toHaveValue('草稿：')
  await expect(page.getByTestId('dictation-status')).toHaveText('')
})

test('整理后的听写结果填入并通过 host.send 回显到主持台', async ({ page }) => {
  await setupProductionMock(page)
  await page.getByRole('button', { name: '主持', exact: true }).click()

  await page.getByRole('button', { name: '开始听写' }).click()
  await page.getByRole('button', { name: '听写中 · 点击结束' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness
    .getCommands().filter(command => command.command === 'voice.toggle').length)).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('button', { name: '填入听写结果' })).toHaveCount(0)

  const input = page.getByRole('textbox', { name: '主持输入' })
  await expect(page.getByTestId('dictation-status')).toHaveText('已整理')
  await expect(input).toHaveValue('请把地点甲的线索卡发给三号位。')
  await input.fill('请把地点甲的线索卡发给三号位，顺便检查书桌。')
  await page.getByRole('button', { name: '发送', exact: true }).click()

  await expect(page.getByTestId('current-subtitle')).toContainText('请把地点甲的线索卡发给三号位，顺便检查书桌。')
  const sent = await page.evaluate(() => (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness
    .getCommands().find(command => command.command === 'host.send'))
  expect(sent?.payload).toMatchObject({ text: '请把地点甲的线索卡发给三号位，顺便检查书桌。' })
})

test('p4s5 窄窗场控把手与抽屉沿设计稿几何开合', async ({ page }) => {
  await setupProductionMock(page)
  await page.setViewportSize({ width: 900, height: 720 })
  await page.getByRole('button', { name: '主持', exact: true }).click()
  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      tablet: {
        running: true,
        summary: '已加入 1 / 6',
        status: '已开启',
        error: null,
        localUrl: '',
        joinedRoles: ['一号位'],
        addresses: [],
        selectedAddress: null,
        roles: [],
        grantStatus: '',
        adminCount: 0,
        qrCodeDataUrl: null,
        devices: []
      }
    })
  })

  await expect(page.getByRole('button', { name: '展开场控抽屉' })).toBeVisible()
  const script = page.locator('.script-stack .script')
  const geometry = await script.evaluate(element => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    const ancestors: Array<{ tag: string; className: string; width: number; x: number; position: string }> = []
    let node: Element | null = element
    while (node && ancestors.length < 8) {
      const currentStyle = getComputedStyle(node)
      const currentRect = node.getBoundingClientRect()
      ancestors.push({ tag: node.tagName, className: typeof node.className === 'string' ? node.className : '', width: currentRect.width, x: currentRect.x, position: currentStyle.position })
      node = node.parentElement
    }
    const scroll = element.closest('.fy-stage-scroll')
    const scrollRect = scroll?.getBoundingClientRect()
    return { position: style.position, width: style.width, x: rect.x, scrollWidth: scrollRect?.width ?? 0, rootClass: element.closest('.fy-host')?.className ?? '', ancestors }
  })
  expect(geometry.rootClass).toContain('is-narrow-drawer')
  expect(geometry.position).toBe('relative')
  expect(geometry.scrollWidth).toBe(900)
  expect(geometry.width).toBe('720px')
  expect(geometry.x).toBeCloseTo(90, 0)
  expect(await page.locator('.phase').evaluate(element => element.getBoundingClientRect().width)).toBe(900)

  await page.getByRole('button', { name: '展开场控抽屉' }).click()
  const drawer = page.getByTestId('host-control-drawer')
  await expect(page.getByRole('complementary', { name: '场控抽屉' })).toBeVisible()
  await page.getByRole('button', { name: /场控（1 项待发）/ }).click()
  await expect(drawer).toHaveAttribute('aria-hidden', 'true')
})

test('流式生成与朗读状态反馈及独立停止入口', async ({ page }) => {
  await setupProductionMock(page)
  await page.getByRole('button', { name: '主持', exact: true }).click()

  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      host: { isGenerating: true, isBusy: true, isSpeaking: false }
    })
  })
  await expect(page.locator('.fy-caret')).toBeVisible()
  const stopGenerating = page.getByRole('button', { name: '停止', exact: true })
  await expect(stopGenerating).toBeVisible()
  await stopGenerating.click()
  await expect(page.locator('.fy-caret')).toHaveCount(0)

  await page.evaluate(() => {
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.setSnapshot({
      host: { isGenerating: false, isBusy: false, isSpeaking: true }
    })
  })
  await expect(page.locator('.fy-caret.speaking')).toBeVisible()
  const stopSpeaking = page.getByRole('button', { name: '停止朗读' })
  await expect(stopSpeaking).toBeVisible()
  await expect(stopSpeaking).toHaveAttribute('title', '正在朗读，点击停止')
  await expect(page.getByRole('button', { name: '打断播报并语音输入' })).toBeVisible()
  await stopSpeaking.click()
  await expect(stopSpeaking).toHaveCount(0)

  const commands = await page.evaluate(() =>
    (window as unknown as { __parityHarness: HostTestHarness }).__parityHarness.getCommands().map(c => c.command)
  )
  expect(commands).toContain('host.stop')
  expect(commands).toContain('voice.stop-reading')
})

test('剧本库原件右侧玻璃侧板与角色详情共享元素交互可见', async ({ page }) => {
  await setupProductionMock(page)
  await page.getByTestId('shelf-book-1').click()
  const trigger = page.getByRole('button', { name: '看原件', exact: true })
  await expect(trigger).toBeVisible()
  await trigger.click()

  const sheet = page.getByTestId('shelf-detail')
  await expect(sheet).toBeVisible()
  await page.waitForTimeout(700)
  const box = (await sheet.boundingBox())!
  const vp = page.viewportSize()!
  expect(box.x).toBe(vp.width - 18 - 640)
  expect(box.y).toBe(66)
  expect(box.width).toBe(640)
  expect(box.height).toBe(vp.height - 84)
  expect(await sheet.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).isIdentity)).toBe(true)

  await expect(sheet).toContainText('示例剧目一')
  await expect(sheet).toContainText('本机剧本库')
  await expect(sheet).toContainText('合成测试剧目简介：用于校验公开资料展示。')

  const tabs = sheet.getByRole('tablist', { name: '剧本详情分区' })
  await tabs.getByRole('tab', { name: '角色' }).click()
  await expect(sheet.locator('.preview-role')).toHaveCount(6)
  const firstRole = sheet.locator('.preview-role').first()
  await firstRole.click()
  const roleDetail = sheet.locator('.rdetail.on')
  await expect(roleDetail).toBeVisible()
  await expect(roleDetail).toContainText('一号位')
  await expect(roleDetail).toContainText('暂无已授权介绍')
  await sheet.getByRole('button', { name: '角色列表' }).click()
  await expect(firstRole).toBeFocused()

  await tabs.getByRole('tab', { name: '流程' }).click()
  await expect(sheet.getByTestId('preview-phase')).toHaveCount(7)

  await sheet.getByRole('button', { name: '收起详情' }).click()
  await expect(sheet).toHaveAttribute('aria-hidden', 'true')
})
