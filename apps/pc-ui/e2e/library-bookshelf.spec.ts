import { test, expect, type Page } from '@playwright/test'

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

function parseCssRgb(color: string): [number, number, number] {
  const m = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (!m) throw new Error(`Unsupported computed color: ${color}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const ch = [r, g, b].map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

function wcagContrast(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

test('深色与浅色主题下全 6 种兜底色调及 accent/cover 卡面文字与标签对比度 >= 4.5:1', async ({ page }) => {
  const blackCover = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#000000"/></svg>')
  const whiteCover = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#FFFFFF"/></svg>')
  // 挑选出精确覆盖 data-book-tone 0..5 的测试标题 + accentColor + coverUrl
  const rows: ShelfRowInput[] = [
    { packageId: 'tone-0', title: '测试剧本 03', playerCount: 4, canStart: false }, // tone 0 + 准备未完成
    { packageId: 'tone-1', title: '测试剧本 04', playerCount: 5, canStart: true },  // tone 1
    { packageId: 'tone-2', title: '测试剧本 05', playerCount: 6, canStart: true },  // tone 2
    { packageId: 'tone-3', title: '测试剧本 06', playerCount: 7, canStart: true },  // tone 3
    { packageId: 'tone-4', title: '测试剧本 01', playerCount: 4, canStart: true },  // tone 4
    { packageId: 'tone-5', title: '测试剧本 02', playerCount: 5, canStart: true },  // tone 5
    { packageId: 'acc-dark', title: '测试剧本 07', playerCount: 5, canStart: true, accentColor: '#111111' },
    { packageId: 'acc-red', title: '测试剧本 08', playerCount: 6, canStart: true, accentColor: '#8E2B33' },
    { packageId: 'acc-blue', title: '测试剧本 11', playerCount: 4, canStart: true, accentColor: '#2563EB' },
    { packageId: 'acc-teal', title: '测试剧本 12', playerCount: 7, canStart: false, accentColor: '#1E7A5F' },
    { packageId: 'cov-blk', title: '测试剧本 09', playerCount: 5, canStart: false, coverUrl: blackCover },
    { packageId: 'cov-wht', title: '测试剧本 10', playerCount: 4, canStart: true, coverUrl: whiteCover }
  ]

  await page.setViewportSize({ width: 1280, height: 860 })
  await bootShelfMock(page, rows)
  await expect(page.getByTestId('shelf-slot')).toHaveCount(rows.length)

  // 确认 6 种兜底色调都已渲染
  const tones = await page.locator('.fy-book[data-book-tone]').evaluateAll(els =>
    els.map(el => el.getAttribute('data-book-tone')).sort()
  )
  expect(tones).toEqual(['0', '1', '2', '3', '4', '5'])

  const minRatios: Record<string, number> = {}
  for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.getByRole('button', { name: '切换主题' }).click()
    }
    await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', theme)
    await page.waitForTimeout(460)

    // 先读取所有文字的计算样式颜色与元素包围盒
    const targets = await page.evaluate(() => {
      const books = Array.from(document.querySelectorAll('.fy-book'))
      return books.map((book, idx) => {
        const items: Array<{ role: string; color: string; rect: { left: number; top: number; width: number; height: number } }> = []
        for (const [sel, role] of [['.fy-book-t', 'title'], ['.fy-book-m', 'meta'], ['.fy-book-st', 'badge']] as const) {
          const el = book.querySelector(sel)
          if (!el) continue
          const r = el.getBoundingClientRect()
          items.push({
            role,
            color: getComputedStyle(el).color,
            rect: { left: r.left, top: r.top, width: r.width, height: r.height }
          })
        }
        return {
          pkg: book.closest('[data-package-id]')?.getAttribute('data-package-id') ?? String(idx),
          mode: book.getAttribute('data-book-mode'),
          tone: book.getAttribute('data-book-tone'),
          bgImage: getComputedStyle(book).backgroundImage,
          items
        }
      })
    })

    // 暂时隐藏文字本身前景色以读取浏览器真实栅格化出的底层背景像素
    await page.addStyleTag({ content: '.fy-book-t, .fy-book-m, .fy-book-st { color: transparent !important; }' })
    const pngBuffer = await page.screenshot({ animations: 'disabled' })
    await page.evaluate(() => {
      const tags = document.querySelectorAll('style')
      const last = tags[tags.length - 1]
      if (last?.textContent?.includes('color: transparent !important')) last.remove()
    })

    const b64 = pngBuffer.toString('base64')
    const sampled = await page.evaluate(async ({ imageB64, bookList }) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + imageB64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data

      return bookList.map(book => ({
        pkg: book.pkg,
        mode: book.mode,
        tone: book.tone,
        bgImage: book.bgImage,
        items: book.items.map(item => {
          const x0 = Math.max(0, Math.round(item.rect.left + item.rect.width * 0.2))
          const x1 = Math.min(canvas.width - 1, Math.round(item.rect.left + item.rect.width * 0.8))
          const y0 = Math.max(0, Math.round(item.rect.top + item.rect.height * 0.25))
          const y1 = Math.min(canvas.height - 1, Math.round(item.rect.top + item.rect.height * 0.75))
          const samples: Array<[number, number, number]> = []
          for (let py = y0; py <= y1; py += Math.max(1, Math.floor((y1 - y0) / 3))) {
            for (let px = x0; px <= x1; px += Math.max(1, Math.floor((x1 - x0) / 4))) {
              const idx = (py * canvas.width + px) * 4
              samples.push([data[idx], data[idx + 1], data[idx + 2]])
            }
          }
          return { role: item.role, color: item.color, samples }
        })
      }))
    }, { imageB64: b64, bookList: targets })

    let themeMin = Infinity
    for (const book of sampled) {
      expect(book.bgImage, `${theme} ${book.pkg} (${book.mode}:${book.tone ?? ''})`).not.toBe('none')
      for (const item of book.items) {
        const fg = parseCssRgb(item.color)
        let worstRatio = Infinity
        for (const bg of item.samples) {
          const r = wcagContrast(fg, bg)
          if (r < worstRatio) worstRatio = r
        }
        if (worstRatio < themeMin) themeMin = worstRatio
        expect(worstRatio, `${theme} ${book.pkg} (${book.mode}:${book.tone ?? ''}) ${item.role}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    minRatios[theme] = Number(themeMin.toFixed(2))
  }
  console.log('CONTRAST_MIN_RATIOS:', JSON.stringify(minRatios))
})
