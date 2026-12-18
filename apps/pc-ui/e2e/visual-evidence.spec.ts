import { test, expect } from '@playwright/test'
import { waitForLayoutSettle } from './helpers/geometry'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

// 代理字体等大文件的路由回调可能在测试结束后才返回，结束时放掉在途路由
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })
import { join, resolve } from 'node:path'
import { installPcParityFixture } from './pc-parity-fixture'

const REDESIGN_PARITY = process.env.PARITY_BASELINE_DIR ?? resolve(process.cwd(), '../..', 'docs/ui-redesign/parity')

function saveTriad(scene: string, theme: 'night' | 'day', appBytes: Buffer, outputDir: string) {
  const baselinePath = join(REDESIGN_PARITY, 'baseline', `${scene}-${theme}.png`)
  const path = join(outputDir, `${scene}-${theme}.png`)
  if (!existsSync(baselinePath)) {
    writeFileSync(path, appBytes)
    return { path, mismatchPercent: -1 }
  }
  const baseline = PNG.sync.read(readFileSync(baselinePath))
  const app = PNG.sync.read(appBytes)
  if (app.width !== baseline.width || app.height !== baseline.height) throw new Error(`${scene}-${theme}: app ${app.width}x${app.height}, baseline ${baseline.width}x${baseline.height}`)
  const diff = new PNG({ width: baseline.width, height: baseline.height })
  const mismatchedPixels = pixelmatch(baseline.data, app.data, diff.data, baseline.width, baseline.height, { threshold: .1, includeAA: true, diffColor: [255, 0, 0] })
  const triad = new PNG({ width: baseline.width * 3, height: baseline.height })
  for (let y = 0; y < baseline.height; y++) {
    const rowBytes = baseline.width * 4
    const sourceStart = y * rowBytes
    triad.data.set(baseline.data.subarray(sourceStart, sourceStart + rowBytes), y * triad.width * 4)
    triad.data.set(app.data.subarray(sourceStart, sourceStart + rowBytes), (y * triad.width + baseline.width) * 4)
    triad.data.set(diff.data.subarray(sourceStart, sourceStart + rowBytes), (y * triad.width + baseline.width * 2) * 4)
  }
  writeFileSync(path, PNG.sync.write(triad))
  return { path, mismatchPercent: Number((mismatchedPixels / (baseline.width * baseline.height) * 100).toFixed(2)) }
}

function quarterScale(source: PNG) {
  const width = Math.floor(source.width / 4), height = Math.floor(source.height / 4)
  const result = new PNG({ width, height })
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sourceOffset = ((y * 4) * source.width + x * 4) * 4
    const targetOffset = (y * width + x) * 4
    result.data.set(source.data.subarray(sourceOffset, sourceOffset + 4), targetOffset)
  }
  return result
}

function saveMotionStrip(scene: string, appFrames: readonly Buffer[], outputDir: string) {
  const times = Array.from({ length: 21 }, (_, index) => index * 400)
  const tileWidth = 288, tileHeight = 180, width = tileWidth * times.length
  const firstBaseline = join(REDESIGN_PARITY, 'frames', scene, 'night-0000.png')
  const hasBaseline = existsSync(firstBaseline)
  const strip = new PNG({ width, height: hasBaseline ? tileHeight * 2 : tileHeight })
  for (let index = 0; index < times.length; index++) {
    const app = quarterScale(PNG.sync.read(appFrames[index]))
    const baseline = hasBaseline
      ? quarterScale(PNG.sync.read(readFileSync(join(REDESIGN_PARITY, 'frames', scene, `night-${String(times[index]).padStart(4, '0')}.png`))))
      : null
    for (let y = 0; y < tileHeight; y++) {
      const sourceStart = y * tileWidth * 4
      if (baseline) {
        const targetStart = (y * width + index * tileWidth) * 4
        strip.data.set(baseline.data.subarray(sourceStart, sourceStart + tileWidth * 4), targetStart)
        strip.data.set(app.data.subarray(sourceStart, sourceStart + tileWidth * 4), ((y + tileHeight) * width + index * tileWidth) * 4)
      } else {
        const targetStart = (y * width + index * tileWidth) * 4
        strip.data.set(app.data.subarray(sourceStart, sourceStart + tileWidth * 4), targetStart)
      }
    }
  }
  const path = join(outputDir, `${scene}-motion.png`)
  writeFileSync(path, PNG.sync.write(strip))
  return path
}

function makeQrFixture() {
  const image = new PNG({ width: 29, height: 29 })
  let seed = 7
  const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const draw = (x: number, y: number, width: number, height: number, color: readonly number[]) => {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
      if (column < 0 || row < 0 || column >= image.width || row >= image.height) continue
      const offset = (row * image.width + column) * 4
      image.data.set(color, offset)
    }
  }
  draw(0, 0, image.width, image.height, [251, 246, 238, 255])
  for (let y = 0; y < 29; y++) for (let x = 0; x < 29; x++) if (random() > .52) draw(x, y, 1, 1, [9, 12, 11, 255])
  for (const [x, y] of [[0, 0], [22, 0], [0, 22]]) {
    draw(x - 1, y - 1, 9, 9, [251, 246, 238, 255])
    draw(x, y, 7, 7, [9, 12, 11, 255])
    draw(x + 1, y + 1, 5, 5, [251, 246, 238, 255])
    draw(x + 2, y + 2, 3, 3, [9, 12, 11, 255])
  }
  return 'data:image/png;base64,' + PNG.sync.write(image).toString('base64')
}

test('PC 生产界面离线实测与12个改造场景对照证据', async ({ page }, info) => {
  test.setTimeout(300000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const dir = info.outputPath('visual-' + sha)
  mkdirSync(dir, { recursive: true })
  const parityDir = resolve(process.cwd(), '../..', 'parity-out')
  mkdirSync(parityDir, { recursive: true })
  const responsiveDir = join(parityDir, 'responsive')
  mkdirSync(responsiveDir, { recursive: true })
  const sourceDataUrl = 'data:image/png;base64,' + readFileSync(resolve(process.cwd(), '../../fixtures/synthetic/images/02-clue.png')).toString('base64')
  const qrCodeDataUrl = makeQrFixture()

  const external: string[] = []
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      external.push(route.request().url())
      await route.abort()
    }
  })

  await page.addInitScript(installPcParityFixture, { sourceDataUrl, qrCodeDataUrl })

  page.setDefaultTimeout(8000)
  const shots: string[] = []
  const parityOnly = process.env.PARITY_ONLY === '1'
  if (!parityOnly) {
    await page.goto('https://paletale.local/index.html')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()
    const capture = async (name: string) => {
      await waitForLayoutSettle(page)
      await expect(page.locator('.production-error')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const file = name + '.png'
      await page.screenshot({ path: join(dir, file), animations: 'disabled' })
      shots.push(join(dir, file))
    }

    for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.getByRole('button', { name: '切换主题' }).click()
      await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', 'light')
    }

    // 1. 剧本库（sA 初态未选书，先点第一本书以展示详情底栏与截图）
    await page.getByRole('button', { name: '剧本库', exact: true }).click()
    await page.getByTestId('shelf-book-1').click()
    await expect(page.locator('#dm-v2 .ttl')).toContainText('示例剧目一')
    await capture(`${theme}-01-library`)

    // 2. 主持台默认态（记录按需展开，确认条关闭）
    await page.evaluate(() => {
      const w = window as unknown as { __setWorstCase: (on: boolean) => void; __setPendingCorrection: (t: string | null) => void }
      w.__setWorstCase(false)
      w.__setPendingCorrection(null)
    })
    await page.getByRole('button', { name: '主持', exact: true }).click()
    const title = page.getByTestId('topbar-timer').locator('strong')
    const transcript = page.getByTestId('chat-scroll')
    await expect(title).toBeVisible()
    await expect(title).toContainText('第一轮搜证')
    await expect(page.getByTestId('current-subtitle')).toBeVisible()
    await expect(transcript.getByTestId('transcript-load-earlier')).toBeVisible()
    // 视觉锚点守护：防止功能开发或局部 UI 改版时意外改掉主题底色、右侧玻璃场控卡或中央大字幕。
    // 如本次已获用户批准调整视觉风格并确认过前后对比图，请同步更新下方基线常量或传 ALLOW_VISUAL_BASELINE_CHANGE=1。
    if (process.env.ALLOW_VISUAL_BASELINE_CHANGE !== '1') {
      const anchor = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement)
        const inspector = document.querySelector('[data-testid="stage-inspector"]')
        const now = document.querySelector('[data-testid="current-subtitle"]')
        return {
          bg: rootStyle.getPropertyValue('--bg').trim().toLowerCase(),
          inspectorWidth: inspector ? Math.round(inspector.getBoundingClientRect().width) : 0,
          nowFont: now ? getComputedStyle(now).fontFamily : ''
        }
      })
      const expectedBg = theme === 'dark' ? '#090c0b' : '#ebe8e1'
      expect(anchor.bg, `检测到 ${theme} 主题底色漂移（若已获用户批准改色并确认前后对比图，请更新基线）`).toBe(expectedBg)
      expect(anchor.inspectorWidth, '右侧场控面板宽度异常偏窄（未批准不得压扁）').toBeGreaterThanOrEqual(200)
      expect(anchor.nowFont, '中央字幕应保持原有衬线体（未批准不得改字体）').toMatch(/ZCOOL XiaoWei|serif/i)
    }
    await capture(`${theme}-02-host`)

    // 3. 主持台记录 + 打字 + 确认条
    await page.evaluate(() => (window as unknown as { __setPendingCorrection: (t: string | null) => void }).__setPendingCorrection('把「第二轮搜证」并入「公开讨论」，当前时间偏紧。'))
    await transcript.getByTestId('transcript-load-earlier').click()
    await expect(transcript.locator('[data-msg-id="history-1"]')).toBeVisible()
    await expect(transcript.getByTestId('transcript-load-earlier')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: '主持输入' })).toBeVisible()
    await expect(page.getByRole('region', { name: '流程调整确认' })).toBeVisible()
    await capture(`${theme}-03-host-log-type-propose`)

    // 3b. 主持台最坏情况文案（18字标题 / 260字主持词 / 9环×8字 / 6角色×6字 / 5已公开材料）
    await page.evaluate(() => (window as unknown as { __setWorstCase: (on: boolean) => void }).__setWorstCase(true))
    await expect(title).toContainText('第一轮现场搜证期')
    await expect(title).toBeVisible()
    expect((await page.getByTestId('current-subtitle').innerText()).length).toBeGreaterThanOrEqual(200)
    await expect(page.locator('[data-testid^="ctrl-seat-"]')).toHaveCount(6)
    await expect(page.getByTestId('ctrl-seat-6')).toBeVisible()
    await expect(page.getByRole('button', { name: '看已公开的 5 项线索' })).toBeVisible()
    await expect(page.getByText('现场线索戊组')).toBeVisible()
    await capture(`${theme}-06-host-worst`)
    await page.evaluate(() => (window as unknown as { __setWorstCase: (on: boolean) => void }).__setWorstCase(false))

    // 4. 设置
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await capture(`${theme}-04-settings`)

    // 5. 导入向导
    await page.getByRole('button', { name: '剧本库', exact: true }).click()
    await page.getByRole('button', { name: '导入剧本', exact: true }).click()
    await expect(page.getByRole('heading', { name: /分清材料/ })).toBeVisible()
    await capture(`${theme}-05-wizard`)
    await page.getByRole('button', { name: '取消导入', exact: true }).click()
    }
  }

  const allSceneIds = ['sA', 'sB', 'sC', 'sD', 'sE', 'sI', 'sJ', 'p1s1', 'p1s2', 'p1s3', 'p1s4', 'p1s5'] as const
  const sceneIds: Array<typeof allSceneIds[number]> = process.env.PARITY_SCENES
    ? process.env.PARITY_SCENES.split(',').filter((scene): scene is typeof allSceneIds[number] => (allSceneIds as readonly string[]).includes(scene))
    : [...allSceneIds]
  const sceneEvidence: Array<{ scene: string; static: Array<{ theme: string; path: string; mismatchPercent: number }>; motion: string; responsive: string[] }> = []
  const openScene = async (scene: string, theme: 'night' | 'day', motion = false) => {
    await page.setViewportSize({ width: 1152, height: 720 })
    if (scene !== 'p1s1') {
      await page.evaluate(() => { try { sessionStorage.removeItem('paletale-pc-library-count') } catch { /* ignore */ } }).catch(() => {})
    }
    await page.goto(`https://paletale.local/index.html?scene=${scene}&theme=${theme}${motion ? '&motion=1' : ''}`)
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('production-app')).toBeVisible()
    await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', theme === 'night' ? 'dark' : 'light')
    await expect(page.locator('.production-error')).toHaveCount(0)
    const fixture = await page.evaluate(() => (window as Window & { __visualFixture?: { scene: string | null; libraryCount: number } }).__visualFixture)
    expect(fixture?.scene).toBe(scene)
    if (scene === 'p1s2' || scene === 'p1s3' || scene === 'p1s4' || scene === 'p1s5') expect(fixture?.libraryCount).toBe(3)
  }
  let clockInstalled = false
  let clockPaused = false
  const captureResponsive = async (scene: string) => {
    const outputs: string[] = []
    for (const [width, height, label] of [[1366, 768, '1366x768'], [1920, 1080, '1920x1080']] as const) {
      await page.setViewportSize({ width, height })
      await expect.poll(async () => page.evaluate(() => window.innerWidth)).toBe(width)
      await waitForLayoutSettle(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const path = join(responsiveDir, `${scene}-${label}.png`)
      writeFileSync(path, await page.screenshot({ animations: 'disabled' }))
      outputs.push(path)
    }
    await page.setViewportSize({ width: 1152, height: 720 })
    await page.evaluate(() => { document.documentElement.style.zoom = '125%' })
    await waitForLayoutSettle(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const zoomPath = join(responsiveDir, `${scene}-125pct.png`)
    writeFileSync(zoomPath, await page.screenshot({ animations: 'disabled' }))
    outputs.push(zoomPath)
    await page.evaluate(() => { document.documentElement.style.zoom = '' })
    return outputs
  }
  const openPreview = async () => {
    await page.getByTestId('shelf-book-1').click()
    await page.getByRole('button', { name: '看详情' }).click()
    await expect(page.getByTestId('shelf-detail')).toBeVisible()
  }
  const activateBook = async (name: RegExp) => {
    const book = page.getByRole('option', { name })
    await book.focus()
    await book.press('Enter')
  }
  // The host no longer collects votes. A stale vote action must not block a zero-vote reveal.
  const advanceOffline = async () => {
    await expect(page.getByRole('textbox', { name: '投票汇总' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '提交投票汇总' })).toHaveCount(0)
    await expect(page.locator('.fy-vote-board, .fy-vote-control')).toHaveCount(0)
    const advance = page.getByTestId('flow-cta')
    await expect(advance).toHaveAccessibleName('进入 · 揭秘')
    await expect(advance).toBeEnabled()
    await advance.click()
    await expect(page.getByRole('button', { name: '公开真相' })).toBeEnabled()
  }
  const holdButtonUntil = async (locator: ReturnType<typeof page.getByRole>, waitUntilComplete: () => Promise<void>) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('长按按钮没有可见盒')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    try {
      if (clockPaused) {
        await page.clock.runFor(1050)
      }
      await waitUntilComplete()
    } finally {
      await page.mouse.up()
    }
  }
  const revealOffline = async () => {
    await holdButtonUntil(page.getByRole('button', { name: '公开真相' }), async () => {
      await expect(page.getByTestId('truth-reveal')).toBeVisible({ timeout: 5000 })
    })
    const commands = await page.evaluate(() =>
      (window as unknown as { __visualFixture: { sessionCommands: string[] } }).__visualFixture.sessionCommands)
    expect(commands).toEqual(['session.advance', 'session.reveal'])
  }
  const finishStaticScene = async (scene: typeof sceneIds[number]) => {
    if (scene === 'sA') {
      await expect(page.locator('#dm-v2 .ttl')).toContainText('示例剧目一')
    } else if (scene === 'sB') {
      await waitForLayoutSettle(page)
    } else if (scene === 'sC') {
      await page.getByRole('button', { name: /^退回上一环/ }).click()
      await expect(page.locator('.fy-revert-dialog')).toBeVisible()
      const hold = page.locator('.fy-revert-hold')
      const holdBox = await hold.boundingBox()
      if (!holdBox) throw new Error('退回确认按钮没有可见盒')
      await page.mouse.move(holdBox.x + holdBox.width / 2, holdBox.y + holdBox.height / 2)
      await page.mouse.down()
      try {
        await expect(page.locator('.fy-revert-dialog')).toHaveCount(0, { timeout: 5000 })
      } finally {
        await page.mouse.up()
      }
      await waitForLayoutSettle(page)
    } else if (scene === 'sD') {
      await page.getByRole('button', { name: /连接平板|平板扫码/ }).first().click()
      await expect(page.getByRole('dialog', { name: '平板扫码连接' })).toBeVisible()
      await waitForLayoutSettle(page)
    } else if (scene === 'sE') {
      await waitForLayoutSettle(page)
    } else if (scene === 'sI') {
      await expect(page.getByTestId('extract-pages')).toContainText('100%')
    } else if (scene === 'sJ') {
      await advanceOffline()
      await revealOffline()
    } else if (scene === 'p1s1') {
      await page.getByTestId('shelf-empty-cta').click()
      await expect(page.getByRole('heading', { name: /分清材料/ })).toBeVisible()
      await page.evaluate(() => (window as unknown as { __completeImport: () => void }).__completeImport())
      await expect(page.getByTestId('shelf-empty')).toContainText('示例剧目一')
      await waitForLayoutSettle(page)
    } else if (scene === 'p1s2') {
      await openPreview()
      await waitForLayoutSettle(page)
    } else if (scene === 'p1s3') {
      await openPreview()
      await page.getByRole('button', { name: '改写' }).click()
      const save = page.getByRole('button', { name: '保存并公开' })
      await expect(save).toBeEnabled({ timeout: 5000 })
      await save.click()
      await expect(page.getByTestId('preview-intro-status-synopsis')).toHaveText('已公开')
      await waitForLayoutSettle(page)
    } else if (scene === 'p1s4') {
      await openPreview()
      const sheet = page.getByTestId('shelf-detail')
      await sheet.getByRole('tablist', { name: '剧本详情分区' }).getByRole('tab', { name: '角色' }).click()
      await sheet.getByRole('button', { name: /一号位/ }).first().click()
      await expect(sheet).toContainText('一号位')
      await sheet.getByRole('button', { name: '改写' }).click()
      const save = sheet.getByRole('button', { name: '保存并公开' })
      await expect(save).toBeEnabled({ timeout: 5000 })
      await save.click()
      await expect(page.getByTestId('preview-intro-status-role')).toHaveText('已公开')
      await waitForLayoutSettle(page)
    } else if (scene === 'p1s5') {
      await openPreview()
      await page.getByRole('button', { name: '查看原件源页' }).click()
      await expect(page.getByRole('button', { name: '公开资料 · 第 1 页' })).toBeEnabled()
      await waitForLayoutSettle(page)
    }
  }

  for (const scene of sceneIds) {
    const statics: Array<{ theme: string; path: string; mismatchPercent: number }> = []
    let responsive: string[] = []
    for (const theme of ['night', 'day'] as const) {
      await openScene(scene, theme)
      await finishStaticScene(scene)
      await expect(page.locator('.production-error')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      statics.push({ theme, ...saveTriad(scene, theme, await page.screenshot({ animations: 'disabled' }), parityDir) })
      if (theme === 'night') responsive = await captureResponsive(scene)
    }

    if (!clockInstalled) {
      await page.clock.install()
      clockInstalled = true
    }
    await openScene(scene, 'night', true)
    const actions: Array<{ at: number; run: () => Promise<void> }> = []
    const schedule = (at: number, run: () => Promise<void>) => actions.push({ at, run })
    const setSceneHook = (name: string) => page.evaluate((hookName) => {
      const hooks = window as unknown as Record<string, (() => void) | undefined>
      hooks[hookName]?.()
    }, name)

    if (scene === 'sA') {
      schedule(1100, async () => { await activateBook(/示例剧目二/) })
      schedule(3000, async () => { await activateBook(/示例剧目三/) })
      schedule(4800, async () => { await activateBook(/示例剧目一/) })
    } else if (scene === 'sB') {
      await setSceneHook('__startSpeech')
    } else if (scene === 'sC') {
      schedule(500, async () => {
        await page.getByRole('button', { name: /^退回上一环/ }).click()
      })
      schedule(2600, async () => {
        const hold = page.locator('.fy-revert-hold')
        await hold.waitFor({ timeout: 5000 })
        const box = await hold.boundingBox()
        if (!box) throw new Error('退回确认按钮没有可见盒')
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
      })
      schedule(3800, async () => { await page.mouse.up() })
    } else if (scene === 'sD') {
      await page.getByRole('button', { name: /连接平板|平板扫码/ }).first().click()
      for (const at of [900, 1750, 2600, 3450, 4300]) schedule(at, async () => { await setSceneHook('__joinNextSeat') })
      schedule(5000, async () => { await setSceneHook('__setPairReady') })
      schedule(6000, async () => { await page.getByRole('button', { name: '复制' }).click() })
    } else if (scene === 'sE') {
      await holdButtonUntil(page.getByRole('button', { name: '揭示真相' }), async () => {
        await expect(page.getByTestId('truth-reveal')).toBeVisible({ timeout: 5000 })
      })
    } else if (scene === 'sI') {
      await setSceneHook('__startExtraction')
    } else if (scene === 'sJ') {
      schedule(900, advanceOffline)
      schedule(4500, revealOffline)
    } else if (scene === 'p1s1') {
      schedule(2500, async () => {
        await page.getByTestId('shelf-empty-cta').click()
        await expect(page.getByRole('heading', { name: /分清材料/ })).toBeVisible()
        await setSceneHook('__completeImport')
      })
    } else if (scene === 'p1s2') {
      schedule(500, openPreview)
      schedule(2500, async () => { await page.getByTestId('shelf-detail').getByRole('tab', { name: '角色' }).click() })
      schedule(4500, async () => { await page.getByTestId('shelf-detail').getByRole('tab', { name: '流程' }).click() })
      schedule(6500, async () => { await page.getByTestId('shelf-detail').getByRole('tab').nth(0).click() })
    } else if (scene === 'p1s3') {
      // 与设计稿同一起点：进入画面时侧板已打开，悬停出处胶囊浮出原页，再原地改写
      await openPreview()
      await waitForLayoutSettle(page)
      schedule(600, async () => { await page.getByTestId('shelf-detail').getByRole('button', { name: /\.pdf 第 \d+ 页/ }).first().hover() })
      schedule(1600, async () => { await page.mouse.move(200, 660) })
      schedule(2000, async () => { await page.getByRole('button', { name: '改写' }).click() })
      schedule(4400, async () => { await page.getByRole('button', { name: '保存并公开' }).click() })
    } else if (scene === 'p1s4') {
      await openPreview()
      const sheet = page.getByTestId('shelf-detail')
      await sheet.getByRole('tablist', { name: '剧本详情分区' }).getByRole('tab', { name: '角色' }).click()
      await sheet.getByRole('button', { name: /一号位/ }).first().click()
      await expect(sheet).toContainText('一号位')
      await waitForLayoutSettle(page)
      schedule(600, async () => { await sheet.getByRole('button', { name: /\.pdf 第 \d+ 页/ }).first().hover() })
      schedule(1600, async () => { await page.mouse.move(200, 660) })
      schedule(2400, async () => { await sheet.getByRole('button', { name: '改写' }).click() })
      schedule(4600, async () => { await sheet.getByRole('button', { name: '保存并公开' }).click() })
    } else if (scene === 'p1s5') {
      await openPreview()
      await page.getByRole('button', { name: '查看原件源页' }).click()
      await expect(page.getByRole('button', { name: '公开资料 · 第 1 页' })).toBeEnabled()
      schedule(600, async () => { await page.getByRole('button', { name: '公开资料 · 第 1 页' }).hover() })
      schedule(1250, async () => { await page.getByRole('button', { name: '角色本 · 一号位 · 第 1 页' }).hover() })
      schedule(1850, async () => { await page.getByRole('button', { name: '公开资料 · 第 1 页' }).hover() })
      schedule(2500, async () => { await page.getByRole('button', { name: '公开资料 · 第 1 页' }).click() })
      schedule(4500, async () => { await page.getByRole('button', { name: '关闭原件页' }).click() })
    }

    actions.sort((a, b) => a.at - b.at)
    await page.clock.pauseAt(Date.now())
    clockPaused = true
    const appFrames: Buffer[] = []
    let currentMs = 0
    let actionIndex = 0
    try {
      for (let frameIndex = 0; frameIndex <= 20; frameIndex++) {
        const at = frameIndex * 400
        while (actionIndex < actions.length && actions[actionIndex].at <= at) {
          const delta = actions[actionIndex].at - currentMs
          if (delta > 0) {
            await page.clock.runFor(delta)
            currentMs = actions[actionIndex].at
          }
          await actions[actionIndex].run()
          actionIndex++
        }
        const delta = at - currentMs
        if (delta > 0) {
          await page.clock.runFor(delta)
          currentMs = at
        }
        appFrames.push(await page.screenshot({ animations: 'allow' }))
      }
    } finally {
      clockPaused = false
      await page.clock.resume()
    }
    const motion = saveMotionStrip(scene, appFrames, parityDir)
    sceneEvidence.push({ scene, static: statics, motion, responsive })
  }

  expect(external).toEqual([])
  if (!parityOnly) {
    expect(shots).toHaveLength(12)
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({ sha, viewport: page.viewportSize(), browser: info.project.use.browserName, shots, sceneEvidence, external }, null, 2)
    )
  }
  writeFileSync(join(parityDir, 'scene-evidence.json'), JSON.stringify({ sha, viewport: { width: 1152, height: 720 }, scenes: sceneEvidence }, null, 2))
})
