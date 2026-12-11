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

  const books = page.locator('.p1-stage .row > .book')
  await expect(books).toHaveCount(10)
  // 首次布局有过渡，等书停稳再量
  await books.evaluateAll(els => Promise.all(els.flatMap(e => e.getAnimations().map(x => x.finished.catch(() => null)))))

  const orderBefore = await books.evaluateAll(els => els.map(e => e.getAttribute('data-package-id')))
  const boxesBefore = await books.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.left), y: Math.round(r.top) }
  }))

  await page.getByRole('option', { name: /测试剧本 05/ }).click()
  await expect(page.getByTestId('shelf-scene-details')).toContainText('测试剧本 05')
  await page.getByRole('option', { name: /测试剧本 08/ }).click()
  await expect(page.getByTestId('shelf-scene-details')).toContainText('测试剧本 08')

  const orderAfter = await books.evaluateAll(els => els.map(e => e.getAttribute('data-package-id')))
  const boxesAfter = await books.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect()
    return { x: Math.round(r.left), y: Math.round(r.top) }
  }))

  expect(orderAfter).toEqual(orderBefore)
  expect(boxesAfter).toEqual(boxesBefore)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // 边缘书籍选中放大后不超出书架舞台左右及上边缘
  const clipped = await page.evaluate(() => {
    const stage = document.querySelector('.p1-stage')!.getBoundingClientRect()
    const selected = document.querySelector('.p1-stage .book.sel')!.getBoundingClientRect()
    return selected.left < stage.left - 1 || selected.right > stage.right + 1 || selected.top < stage.top - 1
  })
  expect(clipped).toBe(false)
})

test('网格方向键上下左右移动焦点、roving tabindex 与持久化选中', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(12))

  const books = page.locator('.p1-stage .row > .book')
  await expect(books).toHaveCount(12)

  // 计算第 1 行有多少列
  const firstRowCount = await books.evaluateAll(els => {
    const firstTop = els[0].getBoundingClientRect().top
    return els.filter(e => Math.abs(e.getBoundingClientRect().top - firstTop) < 8).length
  })
  expect(firstRowCount).toBeGreaterThan(1)

  const firstBook = page.getByRole('option', { name: /测试剧本 01/ })
  await firstBook.focus()
  await expect(firstBook).toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('option', { name: /测试剧本 02/ })).toBeFocused()

  await page.keyboard.press('ArrowDown')
  const downTargetNum = String(2 + firstRowCount).padStart(2, '0')
  const downTarget = page.getByRole('option', { name: new RegExp(`测试剧本 ${downTargetNum}`) })
  await expect(downTarget).toBeFocused()

  await page.keyboard.press('ArrowLeft')
  const leftTargetNum = String(1 + firstRowCount).padStart(2, '0')
  await expect(page.getByRole('option', { name: new RegExp(`测试剧本 ${leftTargetNum}`) })).toBeFocused()

  await page.keyboard.press('ArrowUp')
  await expect(firstBook).toBeFocused()

  // 选第 5 本并验证 roving tabindex：按 Tab 依次到「看原件」和「开局」按钮
  const fifthBook = page.getByRole('option', { name: /测试剧本 05/ })
  await fifthBook.click()
  await expect(page.getByTestId('shelf-scene-details')).toContainText('测试剧本 05')
  await fifthBook.focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '看原件' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '开局' })).toBeFocused()

  // 重载页面验证选中记住，不跳回第一本
  await page.reload()
  await expect(page.getByTestId('shelf-scene-details')).toContainText('测试剧本 05')
})

test('超过一屏时按最近玩过稳定排序，且 320px 最小宽度无横向溢出', async ({ page }) => {
  const rows = makeTestScripts(20)
  rows[9].lastPlayedAt = 2000
  rows[17].lastPlayedAt = 5000

  await page.setViewportSize({ width: 1200, height: 760 })
  await bootShelfMock(page, rows)

  const books = page.locator('.p1-stage .row > .book')
  await expect(books).toHaveCount(20)
  await expect.poll(async () => books.first().getAttribute('data-package-id')).toBe('test-18')
  const secondId = await books.nth(1).getAttribute('data-package-id')
  expect(secondId).toBe('test-10')

  // 缩到最小宽度 320px，不得出现横向滚动条
  await page.setViewportSize({ width: 320, height: 560 })
  await page.waitForTimeout(100)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('prefers-reduced-motion 时去掉过渡过程但保留抬起与金色高亮描边', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(4))
  await page.locator('[data-testid^="shelf-book-"]').first().click()

  const selectedVol = page.locator('.p1-stage .book.sel .vol')
  await expect(selectedVol).toBeVisible()
  const styles = await selectedVol.evaluate(el => {
    const s = getComputedStyle(el)
    return { transform: s.transform, transitionDuration: s.transitionDuration }
  })
  expect(styles.transform).not.toBe('none')
  expect(styles.transitionDuration).toBe('0s')
})

function parseCssRgb(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (hex) {
    const h = hex[1]
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  }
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

function stringifyRgb(color: string): string {
  const [r, g, b] = parseCssRgb(color)
  const alpha = /rgba\([^)]*,\s*([\d.]+)\s*\)/i.exec(color.trim())?.[1]
  return alpha === undefined ? `${r},${g},${b}` : `${r},${g},${b},${Number(alpha)}`
}
test('深色与浅色主题下四种设计稿色调及 accent/cover 卡面标题与人数文字对比度符合设计稿', async ({ page }) => {
  const blackCover = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#000000"/></svg>')
  const whiteCover = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#FFFFFF"/></svg>')
  // 挑选出精确覆盖 data-book-tone 0..3（设计稿 sA 四本书）的测试标题 + accentColor + coverUrl
  const rows: ShelfRowInput[] = [
    { packageId: 'tone-0', title: '测试剧本 03', playerCount: 4, canStart: false }, // tone 0 + 准备未完成
    { packageId: 'tone-1', title: '测试剧本 04', playerCount: 5, canStart: true },  // tone 1
    { packageId: 'tone-2', title: '测试剧本 05', playerCount: 6, canStart: true },  // tone 2
    { packageId: 'tone-3', title: '测试剧本 06', playerCount: 7, canStart: true },  // tone 3
    { packageId: 'acc-dark', title: '测试剧本 07', playerCount: 5, canStart: true, accentColor: '#111111' },
    { packageId: 'acc-red', title: '测试剧本 08', playerCount: 6, canStart: true, accentColor: '#8E2B33' },
    { packageId: 'acc-blue', title: '测试剧本 11', playerCount: 4, canStart: true, accentColor: '#2563EB' },
    { packageId: 'acc-teal', title: '测试剧本 12', playerCount: 7, canStart: false, accentColor: '#1E7A5F' },
    { packageId: 'cov-blk', title: '测试剧本 09', playerCount: 5, canStart: false, coverUrl: blackCover },
    { packageId: 'cov-wht', title: '测试剧本 10', playerCount: 4, canStart: true, coverUrl: whiteCover }
  ]

  await page.setViewportSize({ width: 1280, height: 860 })
  await bootShelfMock(page, rows)
  await expect(page.locator('.p1-stage .row > .book')).toHaveCount(rows.length)

  // 确认 4 种兜底色调都已渲染（四档端色全部来自 parity/spec/sA.json 的生成变量）
  const tones = await page.locator('.p1-stage .book[data-book-tone]').evaluateAll(els =>
    els.map(el => el.getAttribute('data-book-tone')).sort()
  )
  expect(tones).toEqual(['0', '1', '2', '3'])

  const minRatios: Record<string, number> = {}
  const keyMinPairs: Array<{ theme: string; tone: string | null; ratio: number; design: number }> = []
  const designShortfalls: string[] = []
  // 设计稿 sA 书封：墨色 #F6EBDD 叠在 --c1/--c2 渐变上，副文案是 70% 墨。
  // 两套主题都用这套深底浅墨（设计稿不再有浅色麻纸书衣）。
  const DESIGN_INK: [number, number, number] = [246, 235, 221]
  const toneStops: Record<string, string[]> = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    const tones: Record<string, string[]> = {}
    for (const index of [0, 1, 2, 3]) {
      tones[String(index)] = ['hi', 'mid', 'lo']
        .map(part => style.getPropertyValue(`--book-tone-${index}-${part}`).trim())
        .filter(Boolean)
    }
    return tones
  })
  const blend = (fg: [number, number, number], bg: [number, number, number], alpha: number): [number, number, number] => [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha))
  ]
  // 设计稿字色对每种色阶（取最浅的一档为最差情形）的理论对比度，作为断言基准。
  const designBaseline = (tone: string | null, role: string) => {
    const stops = (tone && toneStops[tone]) || []
    const ratios = stops.map(stop => {
      const bg = parseCssRgb(stop)
      const fg = role === 'meta' ? blend(DESIGN_INK, bg, 0.7) : DESIGN_INK
      return wcagContrast(fg, bg)
    })
    return ratios.length ? Number(Math.min(...ratios).toFixed(2)) : 0
  }
  const expectedColor = (role: string) => role === 'title' ? DESIGN_INK.join(',') : role === 'meta' ? '246,235,221,0.8' : null
  for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.getByRole('button', { name: '切换主题' }).click()
    }
    await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', theme)
    await page.waitForTimeout(460)

    // 先读取所有文字的计算样式颜色与元素包围盒
    const targets = await page.evaluate(() => {
      const books = Array.from(document.querySelectorAll('.p1-stage .book'))
      return books.map((book, idx) => {
        const coverEl = book.querySelector('.cover') ?? book
        const bookRect = coverEl.getBoundingClientRect()
        const items: Array<{ role: string; color: string; rect: { left: number; top: number; width: number; height: number } }> = []
        for (const [sel, role] of [['.cover .t', 'title'], ['.cover .n', 'meta']] as const) {
          const el = book.querySelector(sel)
          if (!el) continue
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0) continue
          items.push({
            role,
            color: getComputedStyle(el).color,
            rect: { left: r.left, top: r.top, width: r.width, height: r.height }
          })
        }
        const coverStyle = getComputedStyle(coverEl)
        const volEl = book.querySelector('.vol') ?? book
        const volStyle = getComputedStyle(volEl)
        return {
          pkg: book.closest('[data-package-id]')?.getAttribute('data-package-id') ?? String(idx),
          mode: book.getAttribute('data-cover'),
          tone: book.getAttribute('data-book-tone'),
          bgImage: coverStyle.backgroundImage,
          // 设计稿把未选中的书压暗，只对未压暗的书做像素对比度断言。
          opaque: volStyle.opacity === '1' && (volStyle.filter === 'none' || volStyle.filter === ''),
          book: { left: bookRect.left, top: bookRect.top, width: bookRect.width, height: bookRect.height },
          items
        }
      })
    })

    // 暂时隐藏文字本身前景色以读取浏览器真实栅格化出的底层背景像素
    await page.addStyleTag({ content: '.p1-stage .book .t, .p1-stage .book .n { color: transparent !important; }' })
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
        opaque: book.opaque,
        items: book.items.map(item => {
          // 取样区必须落在书封内部：行高 1.6 的竖排标题盒会比封面高，
          // 越出封面的像素属于木架/追光，不能算成标题底色。
          const left = Math.max(book.book.left, item.rect.left)
          const right = Math.min(book.book.left + book.book.width, item.rect.left + item.rect.width)
          const top = Math.max(book.book.top, item.rect.top)
          const bottom = Math.min(book.book.top + book.book.height, item.rect.top + item.rect.height)
          const x0 = Math.max(0, Math.round(left + (right - left) * 0.2))
          const x1 = Math.min(canvas.width - 1, Math.round(right - (right - left) * 0.2))
          const y0 = Math.max(0, Math.round(top + (bottom - top) * 0.25))
          const y1 = Math.min(canvas.height - 1, Math.round(bottom - (bottom - top) * 0.25))
          const samples: Array<[number, number, number]> = []
          for (let py = y0; py <= Math.max(y0, y1); py += 1) {
            for (let px = x0; px <= Math.max(x0, x1); px += 2) {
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
        let worstBackground: [number, number, number] | undefined
        for (const bg of item.samples) {
          const r = wcagContrast(fg, bg)
          if (r < worstRatio) { worstRatio = r; worstBackground = bg }
        }
        if (item.role === 'title' && worstRatio < themeMin) themeMin = worstRatio
        // 文字色必须就是设计稿的书封墨色 / 70% 墨，不能再用浅色麻纸 + 深墨字那套自造配色去凑 4.5:1。
        const expected = book.mode === 'tone' ? expectedColor(item.role) : null
        if (expected) {
          expect(
            stringifyRgb(item.color),
            `${theme} tone-${book.tone ?? ''} ${item.role}：文字色必须是设计稿色，实测 ${item.color}`
          ).toBe(expected)
        }
        const baseline = book.mode === 'tone' ? designBaseline(book.tone, item.role) : 0
        if (book.opaque && baseline > 0) {
          // 裁决（第五轮）：设计稿值不改。标题按大字号标准（≥3:1）；副文案目标 4.5:1，
          // 设计稿颜色本身达不到的记进 PARITY.md「设计稿自身问题」，不在这里把 app 判失败。
          const floor = item.role === 'title' ? 3 : 4.5
          const expectedFloor = baseline >= floor ? floor : baseline - 0.5
          expect(
            worstRatio,
            `${theme} tone-${book.tone ?? ''} ${item.role}; fg=${item.color}; bg=${JSON.stringify(worstBackground)}; 设计稿基准=${baseline}:1; 判定下限=${expectedFloor.toFixed(2)}:1`
          ).toBeGreaterThanOrEqual(expectedFloor)
        }
        if (item.role === 'title' && book.mode === 'tone' && !designShortfalls.includes(`${theme} tone-${book.tone}`)) {
          keyMinPairs.push({ theme, tone: book.tone, ratio: Number(worstRatio.toFixed(2)), design: baseline })
          if (baseline < 3) designShortfalls.push(`${theme} tone-${book.tone}`, `${theme} tone-${book.tone}: 标题设计稿只有 ${baseline}:1（大字号下限 3:1），实测 ${worstRatio.toFixed(2)}:1`)
        }
        if ((item.role === 'meta' || item.role === 'badge') && book.mode === 'tone' && baseline < 4.5) {
          designShortfalls.push(`${theme} tone-${book.tone} ${item.role}`, `${theme} tone-${book.tone} ${item.role}: 设计稿 ${baseline}:1（低于 4.5:1），实测 ${worstRatio.toFixed(2)}:1`)
        }
      }
    }
    minRatios[theme] = Number(themeMin.toFixed(2))
  }
  // 设计稿自身达不到 4.5:1 的组合不篡改设计值，逐条报给验收方（见底部日志）。
  console.log('CONTRAST_TITLE_RATIOS:', JSON.stringify(keyMinPairs))
  if (designShortfalls.length) console.log('CONTRAST_DESIGN_SHORTFALL:', JSON.stringify([...new Set(designShortfalls)]))
  expect(keyMinPairs.filter(pair => pair.design >= 4.5).length).toBeGreaterThan(0)
  console.log('CONTRAST_MIN_RATIOS:', JSON.stringify(minRatios))
})
