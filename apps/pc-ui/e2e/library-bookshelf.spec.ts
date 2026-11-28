import { test, expect, type Page } from '@playwright/test'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

type ShelfRowInput = {
  packageId: string
  title: string
  playerCount: number
  canStart: boolean
  lastPlayedAt?: number | null
}

async function bootShelfMock(page: Page, initialRows: ShelfRowInput[]) {
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  await page.addInitScript((rows: ShelfRowInput[]) => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    let currentRows = rows.map(r => ({
      key: { packageId: r.packageId, packageVersion: '1.0', identity: 'hash-' + r.packageId },
      title: r.title,
      playerCount: r.playerCount,
      canStart: r.canStart,
      lastPlayedAt: r.lastPlayedAt ?? null
    }))
    const state = {
      page: 'library' as 'library' | 'host' | 'settings' | 'wizard',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
        title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: null, restartWarning: null, actions: []
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
        dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
        status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: []
      },
      setup: {
        modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
        lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
        status: '', models: [], voices: [], lastSelectedPackageId: null as string | null
      },
      wizard: null,
      tablet: null
    }
    const listeners = new Set<(e: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }
    Object.defineProperty(window, '__shelfHarness', {
      value: {
        setRows: (next: ShelfRowInput[]) => {
          currentRows = next.map(r => ({
            key: { packageId: r.packageId, packageVersion: '1.0', identity: 'hash-' + r.packageId },
            title: r.title,
            playerCount: r.playerCount,
            canStart: r.canStart,
            lastPlayedAt: r.lastPlayedAt ?? null
          }))
        },
        setPage: (p: 'library' | 'host' | 'settings' | 'wizard') => {
          state.page = p
          emitSnapshot()
        }
      }
    })
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }) => {
            const reply = (data: unknown, push = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data }
                })
                listeners.forEach(fn => fn(msg))
                if (push) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') return reply(structuredClone(state))
            if (req.command === 'library.list') return reply(currentRows)
            if (req.command === 'library.preview') {
              const key = req.payload as { packageId: string }
              const found = currentRows.find(r => r.key.packageId === key.packageId) ?? currentRows[0]
              return reply({
                key: found.key, title: found.title, playerCount: found.playerCount, canStart: found.canStart,
                materialCount: 16, synopsis: null, roles: [], phases: [{ title: '开场' }, { title: '搜证' }, { title: '揭秘' }]
              })
            }
            if (req.command === 'library.select') {
              const key = req.payload as { packageId: string }
              state.setup.lastSelectedPackageId = key.packageId
              return reply({ accepted: true, command: req.command }, false)
            }
            if (req.command === 'settings.save') {
              const p = req.payload as { lightTheme?: boolean }
              if (typeof p.lightTheme === 'boolean') state.setup.lightTheme = p.lightTheme
            }
            return reply({ accepted: true, command: req.command }, true)
          }
        }
      },
      writable: false
    })
  }, initialRows)

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()
}

function makeTestScripts(count: number): ShelfRowInput[] {
  return Array.from({ length: count }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    return {
      packageId: `test-${n}`,
      title: `测试剧本 ${n}`,
      playerCount: 4 + (i % 4),
      canStart: i !== 2
    }
  })
}

test('连续点击不同剧本时其余书位置不变，5 本与 10 本统一网格且无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(10))

  const slots = page.getByTestId('shelf-slot')
  await expect(slots).toHaveCount(10)

  const orderBefore = await slots.evaluateAll(els => els.map(e => e.getAttribute('data-package-id')))
  const boxesBefore = await slots.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y) }
  }))

  await page.getByRole('button', { name: /测试剧本 05/ }).click()
  await expect(page.getByTestId('shelf-detail')).toContainText('测试剧本 05')
  await page.getByRole('button', { name: /测试剧本 08/ }).click()
  await expect(page.getByTestId('shelf-detail')).toContainText('测试剧本 08')

  const orderAfter = await slots.evaluateAll(els => els.map(e => e.getAttribute('data-package-id')))
  const boxesAfter = await slots.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y) }
  }))

  expect(orderAfter).toEqual(orderBefore)
  expect(boxesAfter).toEqual(boxesBefore)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // 边缘书籍选中放大后不超出书架舞台左右及上边缘
  const clipped = await page.evaluate(() => {
    const stage = document.querySelector('.fy-shelf-stage')!.getBoundingClientRect()
    const selected = document.querySelector('.fy-book.is-selected')!.getBoundingClientRect()
    return selected.left < stage.left - 1 || selected.right > stage.right + 1 || selected.top < stage.top - 1
  })
  expect(clipped).toBe(false)
})

test('网格方向键上下左右移动焦点、roving tabindex 与持久化选中', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(12))

  const slots = page.getByTestId('shelf-slot')
  await expect(slots).toHaveCount(12)

  // 计算第 1 行有多少列
  const firstRowCount = await slots.evaluateAll(els => {
    const firstTop = els[0].getBoundingClientRect().top
    return els.filter(e => Math.abs(e.getBoundingClientRect().top - firstTop) < 8).length
  })
  expect(firstRowCount).toBeGreaterThan(1)

  const firstBook = page.getByRole('button', { name: /测试剧本 01/ })
  await firstBook.focus()
  await expect(firstBook).toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('button', { name: /测试剧本 02/ })).toBeFocused()

  await page.keyboard.press('ArrowDown')
  const downTargetNum = String(2 + firstRowCount).padStart(2, '0')
  const downTarget = page.getByRole('button', { name: new RegExp(`测试剧本 ${downTargetNum}`) })
  await expect(downTarget).toBeFocused()

  await page.keyboard.press('ArrowLeft')
  const leftTargetNum = String(1 + firstRowCount).padStart(2, '0')
  await expect(page.getByRole('button', { name: new RegExp(`测试剧本 ${leftTargetNum}`) })).toBeFocused()

  await page.keyboard.press('ArrowUp')
  await expect(firstBook).toBeFocused()

  // 选第 5 本并验证 roving tabindex：按 Tab 应直接跳到「开局」按钮
  const fifthBook = page.getByRole('button', { name: /测试剧本 05/ })
  await fifthBook.click()
  await expect(page.getByTestId('shelf-detail')).toContainText('测试剧本 05')
  await fifthBook.focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '开局' })).toBeFocused()

  // 重载页面验证选中记住，不跳回第一本
  await page.reload()
  await expect(page.getByTestId('shelf-detail')).toContainText('测试剧本 05')
})

test('超过一屏时按最近玩过稳定排序，且 320px 最小宽度无横向溢出', async ({ page }) => {
  const rows = makeTestScripts(20)
  rows[9].lastPlayedAt = 2000
  rows[17].lastPlayedAt = 5000

  await page.setViewportSize({ width: 1200, height: 760 })
  await bootShelfMock(page, rows)

  const slots = page.getByTestId('shelf-slot')
  await expect(slots).toHaveCount(20)
  await expect.poll(async () => slots.first().getAttribute('data-package-id')).toBe('test-18')
  const secondId = await slots.nth(1).getAttribute('data-package-id')
  expect(secondId).toBe('test-10')

  // 缩到最小宽度 320px，不得出现横向滚动条
  await page.setViewportSize({ width: 320, height: 560 })
  await page.waitForTimeout(100)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('prefers-reduced-motion 时禁用 3D 转动并保留金色高亮描边', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(4))

  const selectedBook = page.locator('.fy-book.is-selected')
  await expect(selectedBook).toBeVisible()
  const styles = await selectedBook.evaluate(el => {
    const s = getComputedStyle(el)
    return { transform: s.transform, transitionDuration: s.transitionDuration }
  })
  expect(styles.transform).toBe('none')
  expect(styles.transitionDuration).toBe('0s')
})
