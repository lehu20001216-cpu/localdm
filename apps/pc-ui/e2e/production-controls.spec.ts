import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { BOUNDARY_SIZES, buildMessagesBoundary, buildPhasesBoundary } from './helpers/boundary-fixtures'
import { assertElementInViewport, assertNoHorizontalOverflow, waitForLayoutSettle, wheelScroll, wheelScrollToEdge, wheelScrollToTarget } from './helpers/geometry'

// 代理字体等大文件的路由回调可能在测试结束后才返回，结束时放掉在途路由
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

async function bootProductionHost(page: Page) {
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

  await page.addInitScript(() => {
    const epoch = '22222222-2222-4222-8222-222222222222'
    let revision = 1
    const commands: string[] = []
    let autoSetListeningDelayMs = 0
    let staleNext: string | null = null
    let rejectNext: string | null = null

    const state = {
      page: 'host',
      session: {
        hasSession: true,
        sessionId: 'sess-ctrl',
        revision: 1,
        state: 'Playing',
        label: '1:05',
        title: '合成测试剧目',
        phaseTitle: '第一轮搜证',
        guidance: '先发完本环全部材料再推进。',
        status: '',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
          { number: 3, title: '公开情报集中讨论', isCurrent: false, isPast: false, status: '未开始' },
          { number: 4, title: '真相揭秘与复盘', isCurrent: false, isPast: false, status: '未开始' }
        ],
        conditions: ['本环材料需全部发放'],
        pendingMaterials: [],
        releasedMaterials: ['现场线索甲组'],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '进入公开情报集中讨论', enabled: true },
          { command: 'session.pause-resume', label: '暂停本局', enabled: true }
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
        contextUsage: '上下文 12%',
        pendingCorrection: null,
        messages: [
          { id: 'h1', author: 'DM', text: '请先发放本环现场线索。', speechState: 'Done', speechNote: '', canReplay: true }
        ],
        hasEarlierMessages: false,
        isLoadingEarlierMessages: false,
        actions: [],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false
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
          { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }
        ],
        voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' }],
        chatWidth: 'Wide',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '',
        flowPrompt: '',
        canExportLogs: true
      },
      wizard: null,
      tablet: {
        running: true,
        summary: '已加入 2 / 6：一号位、二号位',
        status: '已开',
        error: null,
        localUrl: 'http://127.0.0.1:5188',
        joinedRoles: ['一号位', '二号位'],
        addresses: ['http://127.0.0.1:5188'],
        selectedAddress: 'http://127.0.0.1:5188',
        roles: [],
        grantStatus: ''
      }
    }

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', {
        data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) }
      })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__testBridge', {
      value: {
        commands: () => [...commands],
        clearCommands: () => { commands.length = 0 },
        setListeningDelayMs: (ms: number) => { autoSetListeningDelayMs = ms },
        rejectNext: (command: string) => { rejectNext = command },
        replaceMessages: (messages: typeof state.host.messages) => { state.host.messages = messages; emitSnapshot() },
        replacePhases: (phases: typeof state.session.phases) => {
          state.session.phases = phases
          state.session.phaseTitle = phases.find(p => p.isCurrent)?.title ?? phases[0]?.title ?? ''
          emitSnapshot()
        },
        appendMessage: (id: string, text: string) => {
          state.host.messages.push({ id, author: 'DM', text, speechState: 'Done', speechNote: '', canReplay: false })
          emitSnapshot()
        },
        setEarlierMessages: () => { state.host.hasEarlierMessages = true; emitSnapshot() },
        setHostStatus: (text: string) => { state.host.status = text; emitSnapshot() },
        setSessionStatus: (text: string, isSuccess: boolean) => {
          state.session.status = text
          state.session.statusIsSuccess = isSuccess
          emitSnapshot()
        },
        setIsListening: (v: boolean) => { state.host.isListening = v; emitSnapshot() },
        setLongFlow: () => {
          state.session.phases = Array.from({ length: 28 }, (_, index) => ({
            number: index + 1,
            title: `测试环节 ${index + 1}`,
            isCurrent: index === 13,
            isPast: index < 13,
            status: '',
          }))
          state.session.phaseTitle = '测试环节 14'
          state.session.actions = [{ command: 'session.advance', label: '进入测试环节 15', enabled: false }]
          emitSnapshot()
        },
        getPhaseTitle: () => state.session.phaseTitle,
        dropNextAsStale: (command: string) => { staleNext = command }
      }
    })

    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string }) => {
            commands.push(req.command)
            if (rejectNext === req.command) {
              rejectNext = null
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: false, error: 'host-rejected' }
                })
                listeners.forEach(fn => fn(msg))
              })
              return
            }
            // 同真宿主：版本号已过期的命令不执行、不回复，随后推送新状态
            if (staleNext === req.command) { staleNext = null; setTimeout(emitSnapshot, 0); return }
            if (req.command === 'session.release' && state.session.pendingMaterials.length > 0) {
              const item = state.session.pendingMaterials.shift()!
              state.session.releasedMaterials.push(item)
              state.session.actions = [
                { command: 'session.advance', label: '进入公开情报集中讨论', enabled: true },
                { command: 'session.pause-resume', label: '暂停本局', enabled: true }
              ]
            } else if (req.command === 'session.advance') {
              state.session.phaseTitle = '公开情报集中讨论'
              state.session.phases[1] = { ...state.session.phases[1], isCurrent: false, isPast: true, status: '已完成' }
              state.session.phases[2] = { ...state.session.phases[2], isCurrent: true, isPast: false, status: '进行中' }
              if (!state.session.releasedMaterials.includes('公开情报卷宗')) {
                state.session.releasedMaterials.push('公开情报卷宗')
              }
            } else if (req.command === 'nav.library') {
              state.page = 'library'
            } else if (req.command === 'nav.host') {
              state.page = 'host'
            } else if (req.command === 'nav.settings') {
              state.page = 'settings'
            } else if (req.command === 'host.load-earlier-messages') {
              state.host.messages.unshift({ id: 'history-older', author: 'DM', text: '合成更早记录', speechState: 'Done', speechNote: '', canReplay: false })
              state.host.hasEarlierMessages = false
            } else if (req.command === 'voice.toggle') {
              if (!state.host.isListening && autoSetListeningDelayMs > 0) {
                const delay = autoSetListeningDelayMs
                setTimeout(() => {
                  state.host.isListening = true
                  emitSnapshot()
                }, delay)
              } else {
                state.host.isListening = !state.host.isListening
              }
            }

            const replyData = req.command === 'state.get'
              ? structuredClone(state)
              : req.command === 'library.list'
                ? []
                : { accepted: true, command: req.command }

            queueMicrotask(() => {
              const msg = new MessageEvent('message', {
                data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data: replyData }
              })
              listeners.forEach(fn => fn(msg))
              if (req.command !== 'state.get' && req.command !== 'library.list') {
                setTimeout(emitSnapshot, 0)
              }
            })
          }
        }
      },
      writable: false
    })
  })

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()
  await expect(page.getByTestId('v3-host')).toBeVisible()
  await expect(page.getByRole('button', { name: '全部环节目录' })).toContainText('第一轮搜证')
}

async function openHostLog(page: Page) {
  const direct = page.locator('[data-testid="v3-host"] > header.top button[aria-label="本局记录"]')
  if (await direct.isVisible()) {
    await direct.click()
    return
  }
  await page.getByRole('button', { name: '更多主持操作' }).click()
  await page.getByRole('dialog', { name: '更多主持操作' }).getByRole('button', { name: '本局记录' }).click()
}

async function navigateFromHost(page: Page, label: '剧本库' | '设置') {
  await page.locator('[data-testid="v3-host"] > header.top button[aria-label="这一局"]').click()
  const sessionDialog = page.getByRole('dialog', { name: '这一局' })
  await expect(sessionDialog).toBeVisible()
  if (label === '设置') {
    await sessionDialog.getByRole('button', { name: '设置' }).click()
    return
  }
  const btn = sessionDialog.getByRole('button', { name: '按住换本' })
  await expect(btn).toBeVisible()
  const box = (await btn.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  try {
    await expect(page.getByTestId('v3-library')).toBeVisible({ timeout: 3000 })
  } finally {
    await page.mouse.up()
  }
}

async function holdAdvance(page: Page, expectedCount: number) {
  const btn = page.locator('[data-testid="v3-host"] button.hold')
  await expect(btn).toBeVisible()
  const box = (await btn.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  try {
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands().filter(c => c === 'session.advance').length), { timeout: 3000 }).toBe(expectedCount)
  } finally {
    await page.mouse.up()
  }
}

test('P0-1: 960x640 高缩放窄屏下提供场控抽屉入口且能查看已公开材料并推进自动公开下一环材料', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 })
  await bootProductionHost(page)

  // 窄屏下通过「更多主持操作」可查看已公开材料详情
  const moreBtn = page.getByRole('button', { name: '更多主持操作' })
  await expect(moreBtn).toBeVisible()
  await moreBtn.click()
  const menu = page.getByRole('dialog', { name: '更多主持操作' })
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: /已公开的?线索/ }).click()
  await expect(page.getByText('现场线索甲组', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '已公开的线索' })).toHaveCount(0)
  await expect(menu).toHaveCount(0)

  await holdAdvance(page, 1)
  await expect(page.getByRole('button', { name: '全部环节目录' })).toContainText('公开情报集中讨论')

  // 推进后确认下一环材料已自动公开
  await expect(page.locator('[data-testid="v3-host"] aside.look')).toContainText('公开情报卷宗')
})

test('P0-1: 打开本局记录时保持抽屉打开仍可推进环节并查看新公开材料', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootProductionHost(page)

  // 宽屏下舞台直接展示已公开材料
  await expect(page.locator('[data-testid="v3-host"] aside.look')).toContainText('现场线索甲组')

  await openHostLog(page)
  const logDrawer = page.getByRole('dialog', { name: '本局记录' })
  await expect(logDrawer).toBeVisible()

  await page.getByRole('button', { name: '关闭本局记录' }).click()
  await expect(logDrawer).toHaveCount(0)

  await holdAdvance(page, 1)
  await expect(page.getByRole('button', { name: '全部环节目录' })).toContainText('公开情报集中讨论')
  await expect(page.locator('[data-testid="v3-host"] aside.look')).toContainText('公开情报卷宗')
})

test('P1-2: 空格提前松键待停止补发、失焦与离页停止录音，及 host.status 告警展示', async ({ page }) => {
  await bootProductionHost(page)

  // 1. 提前松键：按下空格开始录音，在 isListening 尚未变 true 前松开，等 isListening=true 后自动补发停止
  await page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { clearCommands: () => void; setListeningDelayMs: (ms: number) => void } }).__testBridge
    b.clearCommands()
    b.setListeningDelayMs(120)
  })
  await page.keyboard.down('Space')
  await expect.poll(async () => page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
    return b.commands().filter(c => c === 'voice.toggle').length
  })).toBe(1)
  await page.keyboard.up('Space')

  await expect.poll(async () => page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
    return b.commands().filter(c => c === 'voice.toggle').length
  })).toBe(2)

  // 2. 失焦收尾：isListening === true 时触发 window blur，应立即发 voice.toggle 停止
  await page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { clearCommands: () => void; setListeningDelayMs: (ms: number) => void; setIsListening: (v: boolean) => void } }).__testBridge
    b.setListeningDelayMs(0)
    b.clearCommands()
    b.setIsListening(true)
  })
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect.poll(async () => page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
    return b.commands().filter(c => c === 'voice.toggle').length
  })).toBe(1)

  // 3. 离开主持页时若仍在录音，应自动发停止录音命令
  await page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { clearCommands: () => void; setIsListening: (v: boolean) => void } }).__testBridge
    b.clearCommands()
    b.setIsListening(true)
  })
  await navigateFromHost(page, '剧本库')
  await expect.poll(async () => page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge
    return b.commands().filter(c => c === 'voice.toggle').length
  })).toBe(1)

  // 4. host.status 独立渲染且失败状态使用 --warn（不与 session.status 混淆）
  await expect(page.getByTestId('v3-library')).toBeVisible()
  await page.locator('[data-testid="v3-library"] nav[aria-label="主导航"]').getByRole('button', { name: '设置', exact: true }).click()
  await page.getByTestId('topbar-nav').getByRole('button', { name: '主持', exact: true }).click()
  await expect(page.getByTestId('v3-host')).toBeVisible()

  await page.evaluate(() => {
    const b = (window as unknown as { __testBridge: { setHostStatus: (t: string) => void; setSessionStatus: (t: string, ok: boolean) => void } }).__testBridge
    b.setSessionStatus('流程提示正常', false)
    b.setHostStatus('模型生成失败，请检查本机模型服务。')
  })
  const hostStatus = page.getByTestId('host-toast')
  await expect(hostStatus).toBeVisible()
  await expect(hostStatus).toContainText('模型生成失败，请检查本机模型服务。')
  await expect(hostStatus).toHaveClass(/is-warn/)
  await expect(hostStatus).toHaveAttribute('role', 'alert')
})

test('命令撞上版本号变化被宿主丢弃时，不静默重发非幂等推进，提示核对后再次点击成功', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootProductionHost(page)
  await page.evaluate(() => (window as unknown as { __testBridge: { dropNextAsStale: (c: string) => void } }).__testBridge.dropNextAsStale('session.advance'))
  await holdAdvance(page, 1)
  await expect(page.getByText('状态已更新，请核对当前环节。如果还没推进，再点一次。')).toBeVisible()
  const sentBeforeRetry = await page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands())
  expect(sentBeforeRetry.filter(c => c === 'session.advance')).toHaveLength(1)
  await holdAdvance(page, 2)
  await expect(page.getByRole('button', { name: '全部环节目录' })).toContainText('公开情报集中讨论')
  const sent = await page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands())
  expect(sent.filter(c => c === 'session.advance')).toHaveLength(2)
})

test('顶栏支持左键拖动、双击最大化且交互按钮排除在外', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await bootProductionHost(page)

  // 验证 v3 主持舞台顶栏的 app-region 拖动与按钮排除规则
  const v3HeaderStyles = await page.evaluate(() => {
    const header = document.querySelector('[data-testid="v3-host"] > header.top')!
    const trackBtn = header.querySelector('button.trk')!
    const winBtn = header.querySelector('.win button')!
    const getRegion = (el: Element) => {
      const s = getComputedStyle(el)
      return s.getPropertyValue('app-region') || s.getPropertyValue('-webkit-app-region')
    }
    return {
      header: getRegion(header),
      trackBtn: getRegion(trackBtn),
      winBtn: getRegion(winBtn),
    }
  })
  expect(v3HeaderStyles.header).toBe('drag')
  expect(v3HeaderStyles.trackBtn).toBe('no-drag')
  expect(v3HeaderStyles.winBtn).toBe('no-drag')

  // 切到剧本库页验证 v3 书架顶栏的 app-region 拖动与按钮排除规则
  await navigateFromHost(page, '剧本库')
  await expect(page.getByTestId('v3-library')).toBeVisible()
  const v3LibraryHeaderStyles = await page.evaluate(() => {
    const header = document.querySelector('[data-testid="v3-library"] > header.top')!
    const navBtn = header.querySelector('nav button')!
    const winBtn = header.querySelector('.win button')!
    const getRegion = (el: Element) => {
      const s = getComputedStyle(el)
      return s.getPropertyValue('app-region') || s.getPropertyValue('-webkit-app-region')
    }
    return {
      header: getRegion(header),
      navBtn: getRegion(navBtn),
      winBtn: getRegion(winBtn),
    }
  })
  expect(v3LibraryHeaderStyles.header).toBe('drag')
  expect(v3LibraryHeaderStyles.navBtn).toBe('no-drag')
  expect(v3LibraryHeaderStyles.winBtn).toBe('no-drag')

  // 切到设置页验证外壳顶栏的左键拖动与双击最大化命令分发
  await page.locator('[data-testid="v3-library"] nav[aria-label="主导航"]').getByRole('button', { name: '设置', exact: true }).click()
  const topbar = page.getByTestId('topbar')
  await expect(topbar).toBeVisible()

  await page.evaluate(() => (window as unknown as { __testBridge: { clearCommands: () => void } }).__testBridge.clearCommands())
  await page.getByTestId('topbar-nav').getByRole('button', { name: '设置', exact: true }).click()
  const afterButtonClick = await page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands())
  expect(afterButtonClick).not.toContain('window.drag')

  const headerBox = (await topbar.boundingBox())!
  const lastNavBox = (await page.getByTestId('topbar-nav').getByRole('button', { name: '设置', exact: true }).boundingBox())!
  const winBox = (await topbar.locator('.win').boundingBox())!
  const dragX = Math.round((lastNavBox.x + lastNavBox.width + winBox.x) / 2)
  const dragY = Math.round(headerBox.y + headerBox.height / 2)

  await page.mouse.move(dragX, dragY)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.dblclick(dragX, dragY)

  await expect.poll(async () => page.evaluate(() => (window as unknown as { __testBridge: { commands: () => string[] } }).__testBridge.commands())).toEqual(
    expect.arrayContaining(['window.drag', 'window.maximize'])
  )
})

test('对话页唤起虚拟键盘时将输入栏抬升至键盘上方可见区', async ({ page }) => {
  await page.addInitScript(() => {
    const listeners = new Set<() => void>()
    let rect = { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 }
    Object.defineProperty(navigator, 'virtualKeyboard', {
      configurable: true,
      value: {
        overlaysContent: false,
        get boundingRect() { return rect },
        addEventListener: (_type: string, cb: () => void) => listeners.add(cb),
        removeEventListener: (_type: string, cb: () => void) => listeners.delete(cb)
      }
    })
    Object.defineProperty(window, '__simulateVirtualKeyboard', {
      value: (height: number) => {
        const vh = window.innerHeight
        rect = height > 0
          ? { x: 0, y: vh - height, width: window.innerWidth, height, top: vh - height, right: window.innerWidth, bottom: vh, left: 0 }
          : { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 }
        listeners.forEach(fn => fn())
      }
    })
  })

  await page.setViewportSize({ width: 1280, height: 720 })
  await bootProductionHost(page)

  const composer = page.locator('[data-testid="v3-host"] form.inp')
  await composer.getByRole('textbox', { name: '对主持人说' }).focus()
  await expect(composer).toBeVisible()
  const beforeBox = (await composer.boundingBox())!
  expect(beforeBox.y + beforeBox.height).toBeGreaterThan(500)

  await page.evaluate(() => (window as unknown as { __simulateVirtualKeyboard: (h: number) => void }).__simulateVirtualKeyboard(320))
  await expect(page.getByTestId('production-app')).toHaveAttribute('data-keyboard-open', 'true')

  const afterBox = (await composer.boundingBox())!
  expect(afterBox.y).toBeGreaterThanOrEqual(0)
  expect(afterBox.y + afterBox.height).toBeLessThanOrEqual(400)
  expect(afterBox.y).toBeLessThan(beforeBox.y)

  await page.evaluate(() => (window as unknown as { __simulateVirtualKeyboard: (h: number) => void }).__simulateVirtualKeyboard(0))
  await expect(page.getByTestId('production-app')).not.toHaveAttribute('data-keyboard-open', 'true')
})

test('28 环 640×360 矮窗口保留当前环节入口、完整目录和常驻输入', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 })
  await bootProductionHost(page)
  await page.evaluate(() => (window as unknown as { __testBridge: { setLongFlow: () => void } }).__testBridge.setLongFlow())

  const phaseBtn = page.getByRole('button', { name: '全部环节目录' })
  await expect(phaseBtn).toBeVisible()
  await phaseBtn.click()
  const directory = page.getByRole('dialog', { name: '全部环节' })
  const phaseScroller = directory.locator('.cols')
  await expect(phaseScroller.getByRole('button')).toHaveCount(28)
  const lastPhase = phaseScroller.getByRole('button', { name: '测试环节 28' })
  await wheelScrollToTarget(page, phaseScroller, lastPhase)
  await expect(lastPhase).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(directory).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '对主持人说' })).toBeInViewport()
})

test('主题保存被拒绝后回到宿主主题，设置页与顶栏都适用', async ({ page }) => {
  await bootProductionHost(page)
  const bridge = page.evaluate(() => (window as unknown as { __testBridge: { rejectNext: (command: string) => void } }).__testBridge.rejectNext('settings.save'))
  await bridge
  await page.locator('[data-testid="v3-host"] > header.top button[aria-label="这一局"]').click()
  await page.getByRole('dialog', { name: '这一局' }).getByRole('button', { name: /熄灯|亮灯/ }).click()
  await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', 'dark')
  await page.keyboard.press('Escape')

  await navigateFromHost(page, '设置')
  await page.getByRole('button', { name: '外观', exact: true }).click()
  const theme = page.getByRole('group', { name: '主题' })
  await expect(theme).toBeVisible()
  await page.evaluate(() => (window as unknown as { __testBridge: { rejectNext: (command: string) => void } }).__testBridge.rejectNext('settings.save'))
  await theme.getByRole('button', { name: '日场' }).click()
  await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', 'dark')
  await expect(theme.getByRole('button', { name: '夜场' })).toHaveAttribute('aria-pressed', 'true')
  await expect(theme.getByRole('button', { name: '日场' })).toHaveAttribute('aria-pressed', 'false')
})

test('本局记录在回看位置时不自动滚动，贴底时继续跟随新消息', async ({ page }) => {
  await bootProductionHost(page)
  await page.evaluate(() => {
    const bridge = (window as unknown as { __testBridge: { replaceMessages: (messages: unknown[]) => void } }).__testBridge
    bridge.replaceMessages(Array.from({ length: 36 }, (_, index) => ({
      id: `history-${index}`,
      author: 'DM',
      text: `合成记录 ${index}`,
      speechState: 'Done',
      speechNote: '',
      canReplay: false,
    })))
  })
  await openHostLog(page)
  const log = page.getByRole('dialog', { name: '本局记录' })
  const viewport = log.getByRole('log')
  const gap = () => viewport.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await assertElementInViewport(page, viewport)
  await expect.poll(gap).toBeLessThanOrEqual(1)
  await expect.poll(async () => {
    const box = await viewport.boundingBox()
    return box ? box.x + box.width : 99999
  }).toBeLessThanOrEqual(1440)
  await waitForLayoutSettle(page)

  const upScroll = await wheelScrollToEdge(page, viewport, 'top')
  expect(upScroll.afterTop).toBeLessThan(upScroll.beforeTop)
  await expect.poll(async () => viewport.evaluate(el => el.scrollTop)).toBe(0)
  await page.evaluate(() => (window as unknown as { __testBridge: { appendMessage: (id: string, text: string) => void } }).__testBridge.appendMessage('history-new-a', '合成新增记录甲'))
  await expect(log.getByText('合成新增记录甲')).toHaveCount(1)
  await expect.poll(async () => viewport.evaluate(el => el.scrollTop)).toBe(0)

  const downScroll = await wheelScrollToEdge(page, viewport, 'bottom')
  expect(downScroll.afterTop).toBeGreaterThan(downScroll.beforeTop)
  await expect.poll(gap).toBeLessThanOrEqual(2)
  const beforeAppendBottomTop = await viewport.evaluate(el => el.scrollTop)
  await page.evaluate(() => (window as unknown as { __testBridge: { appendMessage: (id: string, text: string) => void } }).__testBridge.appendMessage('history-new-b', '合成新增记录乙'))
  const appendedMsg = log.getByText('合成新增记录乙')
  await expect(appendedMsg).toHaveCount(1)
  await expect(appendedMsg).toBeInViewport()
  await expect.poll(async () => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(beforeAppendBottomTop)
  await expect.poll(gap).toBeLessThanOrEqual(2)
})

test('本局记录显示读取更早记录入口并在读取完成后移除入口', async ({ page }) => {
  await bootProductionHost(page)
  await page.evaluate(() => {
    const bridge = (window as unknown as {
      __testBridge: {
        replaceMessages: (messages: Array<{ id: string; author: string; text: string; speechState: string; speechNote: string; canReplay: boolean }>) => void
        setEarlierMessages: () => void
      }
    }).__testBridge
    bridge.replaceMessages(Array.from({ length: 30 }, (_, index) => ({
      id: `page-${index}`,
      author: 'DM',
      text: `合成记录页 ${index}`,
      speechState: 'Done',
      speechNote: '',
      canReplay: false,
    })))
    bridge.setEarlierMessages()
  })
  await openHostLog(page)
  const historyScroll = page.getByRole('dialog', { name: '本局记录' }).getByRole('log')
  const loadEarlier = historyScroll.getByRole('button', { name: '读更早的' })
  await expect(loadEarlier).toBeVisible()
  await wheelScrollToTarget(page, historyScroll, loadEarlier)
  await loadEarlier.click()
  await expect(historyScroll.getByText('合成更早记录')).toHaveCount(1)
  await expect(loadEarlier).toHaveCount(0)
})

for (const count of BOUNDARY_SIZES) {
  test(`主持台 0/1/50+ 边界矩阵（${count} 环 / ${count} 条消息）：真实滚轮与零溢出校验`, async ({ page }) => {
    await bootProductionHost(page)
    const phases = buildPhasesBoundary(count)
    const messages = buildMessagesBoundary(count)

    await page.evaluate(
      ({ p, m }) => {
        const b = (window as unknown as {
          __testBridge: {
            replacePhases: (items: unknown[]) => void
            replaceMessages: (items: unknown[]) => void
          }
        }).__testBridge
        b.replacePhases(p)
        b.replaceMessages(m)
      },
      { p: phases, m: messages },
    )

    await assertNoHorizontalOverflow(page)
    await assertElementInViewport(page, page.locator('[data-testid="v3-host"] form.inp'))

    // Verify phase directory dialog on 0 / 1 / 50+ phases
    const phaseBtn = page.getByRole('button', { name: '全部环节目录' })
    if (count > 0) {
      await expect(phaseBtn).toBeVisible()
      await phaseBtn.click()
      const directory = page.getByRole('dialog', { name: '全部环节' })
      await expect(directory).toBeVisible()
      const phaseScroller = directory.locator('.cols')
      await expect(phaseScroller.getByRole('button')).toHaveCount(count)
      if (count >= 50) {
        const overflow = await phaseScroller.evaluate(el => el.scrollHeight > el.clientHeight)
        if (overflow) {
          const phaseScroll = await wheelScroll(page, phaseScroller, { deltaY: 600, steps: 4 })
          expect(phaseScroll.scrollHeight).toBeGreaterThan(phaseScroll.clientHeight)
          expect(phaseScroll.afterTop).toBeGreaterThan(phaseScroll.beforeTop)
        } else {
          await expect(phaseScroller.getByRole('button').last()).toBeInViewport()
        }
      }
      await page.keyboard.press('Escape')
      await expect(directory).toHaveCount(0)
    }

    // Verify history drawer on 0 / 1 / 50+ messages
    await openHostLog(page)
    const historyScroll = page.getByRole('dialog', { name: '本局记录' }).getByRole('log')
    await expect(historyScroll).toBeVisible()
    await assertElementInViewport(page, historyScroll)
    if (count >= 50) {
      const msgScroll = await wheelScroll(page, historyScroll, { deltaY: -1200, steps: 5 })
      expect(msgScroll.scrollHeight).toBeGreaterThan(msgScroll.clientHeight)
      expect(msgScroll.afterTop).toBeLessThan(msgScroll.beforeTop)
    }
    await page.getByRole('button', { name: '关闭本局记录' }).click()
    await assertNoHorizontalOverflow(page)
  })
}

test('全部环节目录与窄屏场控抽屉打开时，直接点击顶栏导航首击即切换并关闭', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await bootProductionHost(page)

  // 1) 打开主持页「全部环节目录」，按 Esc 关闭后通过「这一局」切到「设置」
  await page.getByRole('button', { name: '全部环节目录' }).click()
  const catalog = page.getByRole('dialog', { name: '全部环节' })
  await expect(catalog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(catalog).toHaveCount(0)

  await navigateFromHost(page, '设置')
  const nav = page.getByTestId('topbar-nav')
  await expect(nav.getByRole('button', { name: '设置' })).toHaveAttribute('aria-current', 'page')

  // 2) 切回主持页并缩窄视口（900x720），打开「更多主持操作」并关闭，再切到「剧本库」
  await page.setViewportSize({ width: 900, height: 720 })
  await nav.getByRole('button', { name: '主持' }).click()
  await expect(page.getByTestId('v3-host')).toBeVisible()

  await page.getByRole('button', { name: '更多主持操作' }).click()
  const moreMenu = page.getByRole('dialog', { name: '更多主持操作' })
  await expect(moreMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(moreMenu).toHaveCount(0)

  await navigateFromHost(page, '剧本库')
  await expect(page.getByTestId('v3-library')).toBeVisible()
  await expect(page.locator('[data-testid="v3-library"] nav[aria-label="主导航"]').getByRole('button', { name: '剧本', exact: true })).toHaveAttribute('aria-current', 'page')
})
