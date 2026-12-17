import { test, expect, type Page } from '@playwright/test'
import { waitForLayoutSettle } from './helpers/geometry'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

const TINY_THUMB_DATA_URL =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="168" viewBox="0 0 120 168">'
      + '<rect width="120" height="168" rx="6" fill="#2b2621"/>'
      + '<rect x="10" y="10" width="100" height="148" rx="4" fill="none" stroke="#c89b5a" stroke-width="2"/>'
      + '<text x="60" y="90" text-anchor="middle" fill="#f0e6d2" font-size="14">原件</text>'
      + '</svg>'
  )

async function bootLibraryHarness(page: Page) {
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

  await page.addInitScript((thumbUrl: string) => {
    const epoch = '55555555-5555-4555-8555-555555555555'
    let revision = 1

    const rows = Array.from({ length: 6 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0')
      return {
        key: { packageId: `book-${n}`, packageVersion: '1.0', identity: `hash-${n}` },
        title: `测试剧目 ${n}`,
        playerCount: 6,
        canStart: true,
        lastPlayedAt: null,
        coverUrl: null,
        accentColor: null,
      }
    })

    const longSynopsis = Array.from(
      { length: 24 },
      (_, i) => `第 ${i + 1} 段公开简介：深秋雨夜的古堡钟声回荡，六位受邀前来的宾客在壁炉大厅聚集，每个人都在等待黎明前的真相浮出水面。`
    ).join('\n\n')

    const manyRoles = Array.from({ length: 18 }, (_, i) => ({
      roleId: `role-${i + 1}`,
      displayName: `角色 ${String(i + 1).padStart(2, '0')}`,
      status: 'confirmed' as const,
      description: `角色 ${i + 1} 的公开介绍文本。`,
      imageUrl: null,
      sources: [{ fileId: `role-file-${i + 1}`, fileName: `角色${i + 1}.pdf`, pageNumber: 1 }],
    }))

    const manyPhases = Array.from({ length: 36 }, (_, i) => ({
      title: `第 ${i + 1} 环 · 线索梳理与讨论`,
    }))

    const clueSources = Array.from({ length: 56 }, (_, i) => ({
      fileId: `pc-clue:one:clue-${i + 1}`,
      fileName: `线索卡 ${String(i + 1).padStart(2, '0')} · 现场证物`,
      pageNumber: 1,
    }))

    const state = {
      page: 'library' as 'library' | 'host' | 'settings' | 'wizard',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
        title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: null, restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
        dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
        status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
        lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
        status: '', models: [], voices: [], lastSelectedPackageId: null as string | null,
      },
      wizard: null,
      tablet: null,
    }

    const listeners = new Set<(e: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', {
        data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) },
      })
      listeners.forEach(fn => fn(msg))
    }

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
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data },
                })
                listeners.forEach(fn => fn(msg))
                if (push) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') return reply(structuredClone(state))
            if (req.command === 'library.list') return reply(rows)
            if (req.command === 'library.preview') {
              const key = req.payload as { packageId: string }
              const found = rows.find(r => r.key.packageId === key.packageId) ?? rows[0]
              return reply({
                key: found.key,
                title: found.title,
                playerCount: found.playerCount,
                canStart: found.canStart,
                materialCount: 56,
                synopsis: longSynopsis,
                roles: manyRoles.map(r => ({ name: r.displayName, description: r.description })),
                phases: manyPhases,
              })
            }
            if (req.command === 'library.intro-review') {
              const key = req.payload as { packageId: string }
              const found = rows.find(r => r.key.packageId === key.packageId) ?? rows[0]
              return reply({
                key: found.key,
                synopsisStatus: 'confirmed',
                synopsisText: longSynopsis,
                synopsisSources: [{ fileId: 'handbook-1', fileName: '组织者手册.pdf', pageNumber: 1 }],
                roles: manyRoles,
                clueSources,
              })
            }
            if (req.command === 'library.preview-source') {
              return reply({ dataUrl: thumbUrl })
            }
            if (req.command === 'library.select') {
              const key = req.payload as { packageId: string }
              state.setup.lastSelectedPackageId = key.packageId
              return reply({ accepted: true, command: req.command }, false)
            }
            if (req.command === 'nav.library') {
              state.page = 'library'
              return reply({ accepted: true, command: req.command }, true)
            }
            if (req.command === 'nav.host') {
              state.page = 'host'
              return reply({ accepted: true, command: req.command }, true)
            }
            if (req.command === 'nav.settings') {
              state.page = 'settings'
              return reply({ accepted: true, command: req.command }, true)
            }
            return reply({ accepted: true, command: req.command }, true)
          },
        },
      },
      writable: false,
    })
  }, TINY_THUMB_DATA_URL)

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()
  await expect(page.getByTestId('shelf-book-1')).toBeVisible()
}

async function verifyRealWheelScrollOnBd1(page: Page, tabLabel: string, screenshotPath?: string) {
  const detail = page.getByTestId('shelf-detail')
  const bd1 = detail.locator('.bd1')
  const cover = detail.locator('.dt-aside .cover')
  const frame = page.locator('.v2-viewport-frame')

  await expect(bd1).toBeVisible()
  const coverBefore = await cover.boundingBox()
  expect(coverBefore, `${tabLabel}: left cover boundingBox`).not.toBeNull()

  const frameScrollBefore = await frame.evaluate(el => el.scrollTop)
  const initialMetrics = await bd1.evaluate(el => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollTop: el.scrollTop,
  }))

  expect(initialMetrics.scrollHeight, `${tabLabel}: .bd1 must overflow vertically`).toBeGreaterThan(initialMetrics.clientHeight + 80)

  const box = await bd1.boundingBox()
  expect(box, `${tabLabel}: .bd1 boundingBox`).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)

  let prevScrollTop = initialMetrics.scrollTop
  let strictlyIncreasedCount = 0
  for (let step = 0; step < 18; step++) {
    await page.mouse.wheel(0, 600)
    await waitForLayoutSettle(page)
    const cur = await bd1.evaluate(el => ({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }))
    if (cur.scrollTop > prevScrollTop) {
      strictlyIncreasedCount++
      prevScrollTop = cur.scrollTop
    }
    if (cur.scrollTop + cur.clientHeight >= cur.scrollHeight - 2) {
      break
    }
  }

  const finalMetrics = await bd1.evaluate(el => ({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }))
  expect(strictlyIncreasedCount, `${tabLabel}: scrollTop must strictly increase via real mouse.wheel`).toBeGreaterThanOrEqual(2)
  expect(
    finalMetrics.scrollTop + finalMetrics.clientHeight,
    `${tabLabel}: real mouse.wheel must reach the bottom of .bd1`
  ).toBeGreaterThanOrEqual(finalMetrics.scrollHeight - 4)

  const coverAfter = await cover.boundingBox()
  expect(coverAfter, `${tabLabel}: left cover boundingBox after scroll`).not.toBeNull()
  expect(Math.abs(coverAfter!.y - coverBefore!.y), `${tabLabel}: left cover top must stay pinned`).toBeLessThanOrEqual(1)

  const frameScrollAfter = await frame.evaluate(el => el.scrollTop)
  expect(frameScrollAfter, `${tabLabel}: .v2-viewport-frame must not scroll`).toBe(frameScrollBefore)

  if (screenshotPath) {
    await page.screenshot({ path: screenshotPath })
  }
}

test('Test 1: 剧本详情四分区（含 56 张原件线索卡）真实鼠标滚轮滚到底，左封面与外层书架纹丝不动', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)

  await page.getByTestId('shelf-detail-source').click()
  const detail = page.getByTestId('shelf-detail')
  await expect(detail).toBeVisible()

  // 1) 原件（56 张线索卡）
  await detail.locator('#preview-seg-source').click()
  await expect(detail.locator('.pgs .rw button')).toHaveCount(75) // 1 公开 + 18 角色 + 56 线索卡
  await verifyRealWheelScrollOnBd1(page, '原件', '/tmp/detail-source-scrolled.png')

  // 2) 概览
  await detail.getByRole('tab', { name: '概览' }).click()
  await expect(detail.getByRole('tab', { name: '概览' })).toHaveAttribute('aria-selected', 'true')
  await waitForLayoutSettle(page)
  await verifyRealWheelScrollOnBd1(page, '概览', '/tmp/detail-overview-scrolled.png')

  // 3) 角色
  await detail.getByRole('tab', { name: '角色' }).click()
  await expect(detail.getByRole('tab', { name: '角色' })).toHaveAttribute('aria-selected', 'true')
  await waitForLayoutSettle(page)
  await verifyRealWheelScrollOnBd1(page, '角色')

  // 4) 流程
  await detail.getByRole('tab', { name: '流程' }).click()
  await expect(detail.getByRole('tab', { name: '流程' })).toHaveAttribute('aria-selected', 'true')
  await waitForLayoutSettle(page)
  await verifyRealWheelScrollOnBd1(page, '流程')
})

test('Test 2: 剧本详情（含原件页）打开时，直接点击顶栏「设置」「主持」「剧本库」首击即切走并关闭详情', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)

  const nav = page.getByTestId('topbar-nav')
  const detail = page.getByTestId('shelf-detail')

  // 打开详情并切到原件页，不点 × 也不按 Esc，直接点「设置」
  await page.getByTestId('shelf-detail-source').click()
  await expect(detail).toBeVisible()
  await detail.locator('#preview-seg-source').click()
  await expect(detail.locator('#preview-panel-source')).toBeVisible()

  await nav.getByRole('button', { name: '设置' }).click()
  await expect(detail).toBeHidden()
  await expect(nav.getByRole('button', { name: '设置' })).toHaveAttribute('aria-current', 'page')

  // 回到剧本库 -> 再打开详情并切到原件页 -> 直接点「主持」
  await nav.getByRole('button', { name: '剧本库' }).click()
  await expect(page.getByTestId('shelf-detail-source')).toBeVisible()
  await page.getByTestId('shelf-detail-source').click()
  await expect(detail).toBeVisible()
  await detail.locator('#preview-seg-source').click()

  await nav.getByRole('button', { name: '主持' }).click()
  await expect(detail).toBeHidden()
  await expect(nav.getByRole('button', { name: '主持' })).toHaveAttribute('aria-current', 'page')

  // 回到剧本库 -> 再打开详情并切到原件页 -> 直接再次点「剧本库」回到书架
  await nav.getByRole('button', { name: '剧本库' }).click()
  await expect(page.getByTestId('shelf-detail-source')).toBeVisible()
  await page.getByTestId('shelf-detail-source').click()
  await expect(detail).toBeVisible()
  await detail.locator('#preview-seg-source').click()

  await nav.getByRole('button', { name: '剧本库' }).click()
  await expect(detail).toBeHidden()
  await expect(page.getByTestId('shelf')).toBeVisible()
})

test('Test 3: 书架快速连点相邻剧本绝不误弹详情，点击「看详情」按钮正常打开', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)

  const detail = page.getByTestId('shelf-detail')
  const clickSequence = [2, 3, 2, 1, 2]

  for (let i = 0; i < clickSequence.length; i++) {
    const book = page.getByTestId(`shelf-book-${clickSequence[i]}`)
    await book.click()
    await expect(detail).toBeHidden()
    await waitForLayoutSettle(page)
  }

  // 即使快速连点同一本书也不误弹详情
  await page.getByTestId('shelf-book-2').click()
  await waitForLayoutSettle(page)
  await page.getByTestId('shelf-book-2').click()
  await expect(detail).toBeHidden()

  // 点击右下角「看详情」正常打开
  await page.getByTestId('shelf-detail-source').click()
  await expect(detail).toBeVisible()
})

test('Test 4: 全部剧本网格打开时，直接点击顶栏「设置」「主持」「剧本库」首击即切换并关闭', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)

  const nav = page.getByTestId('topbar-nav')
  const allGrid = page.getByRole('dialog', { name: '全部剧本' })

  // 打开「全部剧本」-> 直接点击顶栏「设置」
  await page.getByRole('button', { name: '全部剧本' }).click()
  await expect(allGrid).toBeVisible()
  await nav.getByRole('button', { name: '设置' }).click()
  await expect(allGrid).toBeHidden()
  await expect(nav.getByRole('button', { name: '设置' })).toHaveAttribute('aria-current', 'page')

  // 回到剧本库 -> 打开「全部剧本」-> 直接点击顶栏「主持」
  await nav.getByRole('button', { name: '剧本库' }).click()
  await page.getByRole('button', { name: '全部剧本' }).click()
  await expect(allGrid).toBeVisible()
  await nav.getByRole('button', { name: '主持' }).click()
  await expect(allGrid).toBeHidden()
  await expect(nav.getByRole('button', { name: '主持' })).toHaveAttribute('aria-current', 'page')

  // 回到剧本库 -> 打开「全部剧本」-> 直接点击顶栏「剧本库」关闭网格回到书架
  await nav.getByRole('button', { name: '剧本库' }).click()
  await page.getByRole('button', { name: '全部剧本' }).click()
  await expect(allGrid).toBeVisible()
  await nav.getByRole('button', { name: '剧本库' }).click()
  await expect(allGrid).toBeHidden()
  await expect(page.getByTestId('shelf')).toBeVisible()
})
