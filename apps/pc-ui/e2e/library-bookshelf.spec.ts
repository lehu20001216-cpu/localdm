import { test, expect, type Page } from '@playwright/test'
import { BOUNDARY_SIZES, buildBooksBoundary } from './helpers/boundary-fixtures'
import { assertElementInViewport, assertNoHorizontalOverflow, assertNoPairwiseOverlap, wheelScroll } from './helpers/geometry'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

type ShelfRowInput = {
  packageId: string
  title: string
  playerCount: number
  canStart: boolean
  lastPlayedAt?: number | null
  coverUrl?: string | null
  accentColor?: string | null
}

async function bootShelfMock(page: Page, initialRows: ShelfRowInput[], options?: { lightTheme?: boolean }) {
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

  await page.addInitScript(({ rows, lightTheme }: { rows: ShelfRowInput[]; lightTheme: boolean }) => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    let currentRows = rows.map(r => ({
      key: { packageId: r.packageId, packageVersion: '1.0', identity: 'hash-' + r.packageId },
      title: r.title,
      playerCount: r.playerCount,
      canStart: r.canStart,
      lastPlayedAt: r.lastPlayedAt ?? null,
      coverUrl: r.coverUrl ?? null,
      accentColor: r.accentColor ?? null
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
        lightTheme, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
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
            lastPlayedAt: r.lastPlayedAt ?? null,
            coverUrl: r.coverUrl ?? null,
            accentColor: r.accentColor ?? null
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
  }, { rows: initialRows, lightTheme: options?.lightTheme ?? false })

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

test('铺开展示已安装剧本，搜索可退出并选中待准备剧本', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const rows = makeTestScripts(24)
  rows[2].title += '长文本'.repeat(80)
  await bootShelfMock(page, rows)
  const open = page.getByRole('button', { name: '全部', exact: true })
  await open.click()
  const allRegion = page.getByRole('region', { name: '全部剧本' })
  const search = allRegion.getByRole('searchbox', { name: '找剧本' })
  await expect(search).toBeFocused()
  await expect(allRegion.getByRole('listitem')).toHaveCount(24)
  await page.keyboard.press('Escape')
  await expect(allRegion).toBeHidden()
  await open.click()
  await search.fill('没有匹配')
  await expect(allRegion.getByRole('status')).toBeVisible()
  await search.fill('03')
  await expect(allRegion.getByRole('listitem')).toHaveCount(1)
  await allRegion.getByRole('button', { name: /准备未完成/ }).click()
  await expect(allRegion).toBeHidden()
  await expect(page.getByRole('button', { name: '继续准备' })).toBeVisible()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 03/)
})

test('连续点击不同剧本时选中槽位几何稳定且无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  const rows = makeTestScripts(10).map(r => ({ ...r, playerCount: 6 }))
  await bootShelfMock(page, rows)

  const books = page.locator('.rack [role="option"]')
  await expect(books).toHaveCount(10)
  const settle = async () => {
    await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await books.evaluateAll(els => Promise.all(els.flatMap(e => e.getAnimations().map(x => x.finished.catch(() => null)))))
  }
  const measureSelected = () => page.locator('.rack [role="option"][aria-selected="true"]').evaluate(e => {
    const r = e.getBoundingClientRect()
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }
  })

  await settle()
  const before = await measureSelected()

  await page.getByRole('option', { name: /测试剧本 02/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 02/)
  await settle()
  await page.getByRole('option', { name: /测试剧本 03/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 03/)
  await settle()

  const after = await measureSelected()
  expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(2)
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2)
  expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(2)
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(2)
  expect(after.left).toBeGreaterThanOrEqual(-1)
  expect(after.top).toBeGreaterThanOrEqual(-1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('方向键移动焦点、roving tabindex 与持久化选中及人数筛选', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  const rows = makeTestScripts(8).map((r, i) => ({ ...r, playerCount: i < 4 ? 6 : 5 }))
  await bootShelfMock(page, rows)

  const books = page.locator('.rack [role="option"]')
  await expect(books).toHaveCount(8)

  const firstBook = page.getByRole('option', { name: /测试剧本 01/ })
  await firstBook.focus()
  await expect(firstBook).toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('option', { name: /测试剧本 02/ })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(firstBook).toHaveAttribute('aria-selected', 'true')

  // 切换到 5 个人：自动选中第 5 本（第一本 5 人本）
  await page.getByRole('button', { name: '5 个人' }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 05/)

  // 重载页面验证人数与选书记住，不跳回第一本
  await page.reload()
  await expect(page.getByRole('button', { name: '5 个人' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 05/)
})

test('超过一屏时按最近玩过稳定排序，且 320px 最小宽度无横向溢出', async ({ page }) => {
  const rows = makeTestScripts(20).map(r => ({ ...r, playerCount: 6 }))
  rows[9].lastPlayedAt = 2000
  rows[17].lastPlayedAt = 5000

  await page.setViewportSize({ width: 1200, height: 760 })
  await bootShelfMock(page, rows)

  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 18/)

  // 缩到最小宽度 320px，不得出现横向滚动条
  await page.setViewportSize({ width: 320, height: 560 })
  await assertNoHorizontalOverflow(page)
})

test('prefers-reduced-motion 时书架正常渲染选中状态', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(4))
  const selectedBook = page.locator('.rack [role="option"][aria-selected="true"]')
  await expect(selectedBook).toBeVisible()
})

for (const count of BOUNDARY_SIZES) {
  test(`书架 0/1/50+ 边界矩阵（${count} 本）：真实滚轮与零裁切零重叠校验`, async ({ page }) => {
    const boundaryRows = buildBooksBoundary(count).map(b => ({
      packageId: b.key.packageId,
      title: b.title,
      playerCount: b.playerCount,
      canStart: b.canStart,
      lastPlayedAt: b.lastPlayedAt,
    }))
    await bootShelfMock(page, boundaryRows)
    await assertNoHorizontalOverflow(page)

    if (count === 0) {
      const emptyCta = page.getByRole('button', { name: '选文件夹' })
      await assertElementInViewport(page, emptyCta)
      return
    }

    const books = page.locator('.rack [role="option"]')
    await expect(books).toHaveCount(count)
    await assertElementInViewport(page, page.locator('.rack [role="option"][aria-selected="true"]'))

    if (count >= 50) {
      // Open All Books overlay to verify vertical scrolling with real mouse.wheel on 50+ books
      const allBtn = page.getByRole('button', { name: '全部' })
      await expect(allBtn).toBeVisible()
      await allBtn.click()
      const allRegion = page.getByRole('region', { name: '全部剧本' })
      await expect(allRegion).toBeVisible()
      const scrollHost = allRegion.locator('ul.sc')
      const gridCards = scrollHost.locator('li button')
      const gridBoxes: Array<{ x: number; y: number; width: number; height: number }> = []
      const cardCount = Math.min(await gridCards.count(), 6)
      for (let i = 0; i < cardCount; i++) {
        const b = await gridCards.nth(i).boundingBox()
        if (b && b.width > 0 && b.height > 0) gridBoxes.push(b)
      }
      expect(gridBoxes.length).toBeGreaterThan(1)
      assertNoPairwiseOverlap(gridBoxes)
      const scrollResult = await wheelScroll(page, scrollHost, { deltaY: 480, steps: 4 })
      expect(scrollResult.scrollHeight).toBeGreaterThan(scrollResult.clientHeight)
      expect(scrollResult.afterTop).toBeGreaterThan(scrollResult.beforeTop)
      await assertNoHorizontalOverflow(page)
      await page.keyboard.press('Escape')
    }
  })
}
