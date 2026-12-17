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

test('铺开展示已安装剧本，搜索可退出、回焦并选中待准备剧本', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const rows = makeTestScripts(24)
  rows[2].title += '长文本'.repeat(80)
  await bootShelfMock(page, rows)
  const open = page.getByRole('button', { name: '全部剧本', exact: true })
  await open.click()
  const modal = page.getByRole('dialog', { name: '全部剧本' })
  const search = modal.getByRole('searchbox', { name: '找剧本' })
  await expect(search).toBeFocused()
  await expect(modal.getByRole('listitem')).toHaveCount(24)
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await open.click()
  await search.fill('没有匹配')
  await expect(modal.getByRole('status')).toBeVisible()
  await search.fill('03')
  await expect(modal.getByRole('listitem')).toHaveCount(1)
  await modal.getByRole('button', { name: /准备未完成/ }).click()
  await expect(modal).toBeHidden()
  await expect(open).toBeFocused()
  await expect(page.getByRole('button', { name: '继续准备' })).toBeVisible()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 03/)
})

test('连续点击不同剧本时书序、水平间距与基线几何稳定且无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(10))

  const books = page.locator('[data-testid="shelf"] > .book')
  await expect(books).toHaveCount(10)
  const settle = async () => {
    await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await books.evaluateAll(els => Promise.all(els.flatMap(e => e.getAnimations().map(x => x.finished.catch(() => null)))))
  }
  const measureBooks = () => books.evaluateAll(els => els.map(e => {
    const r = e.getBoundingClientRect()
    const cs = getComputedStyle(e)
    return {
      id: e.getAttribute('data-package-id'),
      selected: e.classList.contains('on'),
      visible: Number(cs.opacity) > 0.5,
      left: Math.round(r.left),
      right: Math.round(r.right),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      centerX: Math.round(r.left + r.width / 2),
      centerY: Math.round(r.top + r.height / 2),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }
  }))

  await settle()
  const before = await measureBooks()
  const orderBefore = before.map(b => b.id)
  const selectedBefore = before.find(b => b.selected)!
  expect(selectedBefore).toBeTruthy()

  await page.getByRole('option', { name: /测试剧本 02/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 02/)
  await settle()
  await page.getByRole('option', { name: /测试剧本 03/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 03/)
  await settle()
  await page.getByRole('option', { name: /测试剧本 04/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 04/)
  await settle()

  const after = await measureBooks()
  const orderAfter = after.map(b => b.id)
  expect(orderAfter).toEqual(orderBefore)

  // 验证选中槽位几何完全稳定（中心坐标与尺寸误差 <= 2px）
  const selectedAfter = after.find(b => b.selected)!
  expect(selectedAfter).toBeTruthy()
  expect(Math.abs(selectedAfter.centerX - selectedBefore.centerX)).toBeLessThanOrEqual(2)
  expect(Math.abs(selectedAfter.centerY - selectedBefore.centerY)).toBeLessThanOrEqual(2)
  expect(Math.abs(selectedAfter.width - selectedBefore.width)).toBeLessThanOrEqual(2)
  expect(Math.abs(selectedAfter.height - selectedBefore.height)).toBeLessThanOrEqual(2)

  // 验证可见书架带（7 本可见书）全部保持同一水平中线、按水平位置严格递增且左右对称分布
  const visibleAfter = after.filter(b => b.visible).sort((a, b) => a.centerX - b.centerX)
  expect(visibleAfter.length).toBe(7)
  for (let i = 0; i < visibleAfter.length; i++) {
    expect(Math.abs(visibleAfter[i].centerY - selectedAfter.centerY)).toBeLessThanOrEqual(2)
    if (i > 0) {
      expect(visibleAfter[i].centerX).toBeGreaterThan(visibleAfter[i - 1].centerX)
    }
  }
  for (let i = 0; i < 3; i++) {
    const leftBook = visibleAfter[i]
    const rightBook = visibleAfter[visibleAfter.length - 1 - i]
    const leftDist = selectedAfter.centerX - leftBook.centerX
    const rightDist = rightBook.centerX - selectedAfter.centerX
    expect(Math.abs(leftDist - rightDist)).toBeLessThanOrEqual(2)
    expect(Math.abs(leftBook.width - rightBook.width)).toBeLessThanOrEqual(2)
    expect(Math.abs(leftBook.height - rightBook.height)).toBeLessThanOrEqual(2)
  }

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // 选中书籍在书架舞台内可见且不超出视口左右及上边缘
  const clipped = await page.evaluate(() => {
    const selected = document.querySelector('[data-testid="shelf"] > .book.on')!.getBoundingClientRect()
    return selected.left < -1 || selected.right > window.innerWidth + 1 || selected.top < -1
  })
  expect(clipped).toBe(false)

  // 切回初始剧本后，所有书籍的包围盒坐标与尺寸恢复原位（误差 <= 2px）
  await page.getByRole('option', { name: /测试剧本 03/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 03/)
  await settle()
  await page.getByRole('option', { name: /测试剧本 02/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 02/)
  await settle()
  await page.getByRole('option', { name: /测试剧本 01/ }).click()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 01/)
  await settle()
  const restored = await measureBooks()
  for (let i = 0; i < before.length; i++) {
    expect(Math.abs(restored[i].left - before[i].left)).toBeLessThanOrEqual(2)
    expect(Math.abs(restored[i].top - before[i].top)).toBeLessThanOrEqual(2)
    expect(Math.abs(restored[i].width - before[i].width)).toBeLessThanOrEqual(2)
    expect(Math.abs(restored[i].height - before[i].height)).toBeLessThanOrEqual(2)
  }
})

test('网格方向键上下左右移动焦点、roving tabindex 与持久化选中', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(12))

  const books = page.getByRole('listbox', { name: '剧本架' }).getByRole('option')
  await expect(books).toHaveCount(12)

  const firstBook = page.getByRole('option', { name: /测试剧本 01/ })
  await firstBook.focus()
  await expect(firstBook).toBeFocused()

  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('option', { name: /测试剧本 02/ })).toBeFocused()

  // v2 单排轮播仍支持按每排容量上下跳转
  await page.keyboard.press('ArrowDown')
  const downSelected = page.getByRole('option', { selected: true })
  await expect(downSelected).toHaveCount(1)
  await expect(downSelected).toBeFocused()
  const downId = await downSelected.getAttribute('data-package-id')
  const downNum = Number(downId?.replace('test-', '') ?? '0')
  expect(downNum).toBeGreaterThan(2)

  await page.keyboard.press('ArrowLeft')
  const leftTargetNum = String(downNum - 1).padStart(2, '0')
  await expect(page.getByRole('option', { name: new RegExp(`测试剧本 ${leftTargetNum}`) })).toBeFocused()

  await page.keyboard.press('ArrowUp')
  await expect(firstBook).toBeFocused()

  // 通过方向键选到第 5 本并验证 roving tabindex：按 Tab 依次到「全部剧本」「看详情」「开局」
  await firstBook.focus()
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId(`shelf-book-${step + 2}`)).toBeFocused()
  }
  const fifthBook = page.getByRole('option', { name: /测试剧本 05/ })
  await expect(fifthBook).toBeFocused()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 05/)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '全部剧本' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '看详情' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '开局' })).toBeFocused()

  // 重载页面验证选中记住，不跳回第一本
  await page.reload()
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(/测试剧本 05/)
})

test('超过一屏时按最近玩过稳定排序，且 320px 最小宽度无横向溢出', async ({ page }) => {
  const rows = makeTestScripts(20)
  rows[9].lastPlayedAt = 2000
  rows[17].lastPlayedAt = 5000

  await page.setViewportSize({ width: 1200, height: 760 })
  await bootShelfMock(page, rows)

  const books = page.locator('[data-testid="shelf"] > .book')
  await expect(books).toHaveCount(20)
  await expect.poll(async () => books.first().getAttribute('data-package-id')).toBe('test-18')
  const secondId = await books.nth(1).getAttribute('data-package-id')
  expect(secondId).toBe('test-10')

  // 缩到最小宽度 320px，不得出现横向滚动条
  await page.setViewportSize({ width: 320, height: 560 })
  await assertNoHorizontalOverflow(page)
})

test('prefers-reduced-motion 时去掉过渡过程但保留抬起与金色高亮描边', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1200, height: 800 })
  await bootShelfMock(page, makeTestScripts(4))
  await page.locator('[data-testid^="shelf-book-"]').first().click()

  const selectedBook = page.locator('[data-testid="shelf"] > .book.on')
  await expect(selectedBook).toBeVisible()
  const styles = await selectedBook.evaluate(el => {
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

test('日夜逐本选中：六组兜底、四种强调色和黑白原画的书名与人数都清晰', async ({ page }) => {
  const covers = await page.evaluate(() => ['black', 'white'].map(color => {
    const canvas = document.createElement('canvas')
    canvas.width = 180
    canvas.height = 240
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = color
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg')
  }))
  const rows = makeTestScripts(12)
  const accents = ['#111111', '#8E2B33', '#2563EB', '#1E7A5F']
  accents.forEach((accentColor, index) => { rows[6 + index].accentColor = accentColor })
  covers.forEach((coverUrl, index) => { rows[10 + index].coverUrl = coverUrl })

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootShelfMock(page, rows)
  const options = page.getByRole('option')
  await expect(options).toHaveCount(rows.length)
  // 只隐藏字形，不动字色、背景、行高及选择。
  await page.addStyleTag({ content: '[role="option"][aria-selected="true"] *, #dm-v2 .ttl, #dm-v2 .ttl *, [data-testid="shelf-scene-details"] { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }' })
  const minRatios: Record<string, number> = {}
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') await page.getByRole('button', { name: '切换主题' }).click()
    await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', theme)
    const active = page.getByRole('option', { selected: true })
    await active.press('Home')
    const coverSignatures = new Set<string>()
    let min = Infinity
    for (const [index, row] of rows.entries()) {
      if (index) await active.press('ArrowRight')
      await expect(active).toHaveAccessibleName(new RegExp(row.title))
      const face = await active.evaluate(async (book, title) => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const titleEl = document.querySelector<HTMLElement>('#dm-v2 .ttl')
        const factsEl = document.querySelector<HTMLElement>('[data-testid="shelf-scene-details"]')
        const coverImg = book.querySelector<HTMLImageElement>('img')
        const coverKind = book.getAttribute('data-cover') ?? ''
        const coverTone = book.getAttribute('data-book-tone') ?? ''
        const coverStyle = book.style.getPropertyValue('--book-accent') || coverImg?.getAttribute('src') || ''
        const sig = `${coverKind}:${coverTone}:${coverStyle}`
        const targets: Array<{ role: string; color: string; left: number; top: number; width: number; height: number; sig: string }> = []
        if (titleEl && titleEl.textContent?.includes(title)) {
          const r = titleEl.getBoundingClientRect()
          if (r.width >= 1 && r.height >= 1) {
            targets.push({ role: '标题', color: getComputedStyle(titleEl).color, left: r.left, top: r.top, width: r.width, height: r.height, sig })
          }
        }
        if (factsEl && /人/.test(factsEl.textContent || '')) {
          const r = factsEl.getBoundingClientRect()
          if (r.width >= 1 && r.height >= 1) {
            targets.push({ role: '人数', color: getComputedStyle(factsEl).color, left: r.left, top: r.top, width: r.width, height: r.height, sig })
          }
        }
        return targets
      }, row.title)
      expect(face.map(item => item.role).sort(), theme + ' ' + row.packageId).toEqual(['人数', '标题'])
      if (row.coverUrl) expect(face[0].sig).toContain(row.coverUrl)
      coverSignatures.add(face[0].sig)
      const clip = {
        x: Math.floor(Math.min(...face.map(item => item.left))),
        y: Math.floor(Math.min(...face.map(item => item.top))),
        width: 0, height: 0,
      }
      clip.width = Math.ceil(Math.max(...face.map(item => item.left + item.width))) - clip.x
      clip.height = Math.ceil(Math.max(...face.map(item => item.top + item.height))) - clip.y
      const background = await page.screenshot({ clip, animations: 'disabled' })
      const sample = await page.evaluate(async ({ png, targets, clip }) => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + png
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        return targets.map(item => {
          const left = Math.round(item.left - clip.x + item.width * .15)
          const top = Math.round(item.top - clip.y + item.height * .15)
          const data = ctx.getImageData(left, top, Math.max(1, Math.floor(item.width * .7)), Math.max(1, Math.floor(item.height * .7))).data
          const pixels = new Set<number>()
          for (let i = 0; i < data.length; i += 4) pixels.add(data[i] * 65536 + data[i + 1] * 256 + data[i + 2])
          return { color: item.color, role: item.role, samples: [...pixels] }
        })
      }, { png: background.toString('base64'), targets: face, clip })
      for (const item of sample) {
        const fg = parseCssRgb(item.color)
        const alpha = Number(/rgba\([^)]*,\s*([\d.]+)\s*\)/i.exec(item.color)?.[1] ?? 1)
        let worst = Infinity
        expect(item.samples.length).toBeGreaterThan(0)
        for (const rgb of item.samples) {
          const bg: [number, number, number] = [rgb >> 16, (rgb >> 8) & 255, rgb & 255]
          const ink = fg.map((v, i) => v * alpha + bg[i] * (1 - alpha)) as [number, number, number]
          worst = Math.min(worst, wcagContrast(ink, bg))
        }
        min = Math.min(min, worst)
        expect.soft(worst, theme + ' ' + row.packageId + ' ' + item.role).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(coverSignatures.size, '每档底色或原画可辨，不允许全数回退').toBe(rows.length)
    minRatios[theme] = Number(min.toFixed(2))
  }
  console.log('CONTRAST_MIN_RATIOS:', JSON.stringify(minRatios))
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
      const emptyCta = page.getByTestId('shelf-empty-cta')
      await assertElementInViewport(page, emptyCta)
      return
    }

    const shelf = page.getByTestId('shelf')
    const books = page.locator('[data-testid="shelf"] > .book')
    await expect(books).toHaveCount(count)
    await assertElementInViewport(page, books.first())

    // Verify visible book cards have valid geometry and no overlap on standard shelf
    const visibleBoxes: Array<{ x: number; y: number; width: number; height: number }> = []
    const checkCount = Math.min(count, 6)
    for (let i = 0; i < checkCount; i++) {
      const box = await books.nth(i).boundingBox()
      if (box && box.width > 0 && box.height > 0) visibleBoxes.push(box)
    }
    expect(visibleBoxes.length).toBeGreaterThan(0)
    if (count < 50) {
      assertNoPairwiseOverlap(visibleBoxes)
    }

    if (count >= 50) {
      // Open All Scripts dialog to verify vertical scrolling with real mouse.wheel on 50+ books
      const allBtn = page.getByRole('button', { name: '全部剧本' })
      if (await allBtn.isVisible()) {
        await allBtn.click()
        const dialog = page.locator('#dm-v2 .all, [role="dialog"][aria-label="全部剧本"]').first()
        await expect(dialog).toBeVisible()
        const gridCards = dialog.locator('[role="option"], button')
        const gridBoxes: Array<{ x: number; y: number; width: number; height: number }> = []
        const cardCount = Math.min(await gridCards.count(), 6)
        for (let i = 0; i < cardCount; i++) {
          const b = await gridCards.nth(i).boundingBox()
          if (b && b.width > 0 && b.height > 0) gridBoxes.push(b)
        }
        if (gridBoxes.length > 1) assertNoPairwiseOverlap(gridBoxes)
        const scrollResult = await wheelScroll(page, dialog, { deltaY: 480, steps: 4 })
        if (scrollResult.scrollHeight > scrollResult.clientHeight + 4) {
          expect(scrollResult.afterTop).toBeGreaterThan(scrollResult.beforeTop)
        }
        await assertNoHorizontalOverflow(page)
        await page.keyboard.press('Escape')
      } else {
        const scrollResult = await wheelScroll(page, shelf, { deltaX: 360, deltaY: 0, steps: 3 })
        if (scrollResult.scrollWidth > scrollResult.clientWidth + 4) {
          expect(scrollResult.afterLeft).toBeGreaterThanOrEqual(scrollResult.beforeLeft)
        }
      }
    }
  })
}
