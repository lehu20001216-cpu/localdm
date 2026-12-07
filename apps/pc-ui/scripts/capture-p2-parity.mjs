/* global document */
// p2s1–p2s5 动效对照条：标准版式（一行 21 格设计稿 + 一行 21 格 app，单格 288x180）
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoDir = path.resolve(scriptDir, '../../..')
const docsDir = 'D:/2/dev/dm/docs/ui-redesign'
const outDir = path.join(repoDir, 'parity-out')
const port = process.env.PARITY_PORT ?? '5184'
const times = Array.from({ length: 21 }, (_, index) => index * 400)
const scenes = {
  p2s1: 'Folder',
  p2s2: 'Groups',
  p2s3: 'Flow',
  p2s4: 'Done',
  p2s5: 'Assign',
}

function shrink(source, target, dx, dy = 0) {
  const tileWidth = 288
  const tileHeight = 180
  for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
    const from = ((y * 4) * source.width + x * 4) * 4
    const to = ((dy + y) * target.width + dx + x) * 4
    target.data.set(source.data.subarray(from, from + 4), to)
  }
}

async function act(page, id, time) {
  if (id === 'p2s1' && time === 1600) await page.getByText('拖入剧本文件夹').click()
  if (id === 'p2s1' && time === 3600) await page.getByRole('button', { name: '减少人数' }).click()
  if (id === 'p2s1' && time === 4200) await page.getByRole('button', { name: '增加人数' }).click()
  if (id === 'p2s2' && time === 1200) await page.getByRole('button', { name: '线索卡 第一轮.pdf 分类' }).click()
  if (id === 'p2s2' && time === 1800) await page.getByRole('button', { name: '归类为流程手册' }).click()
  if (id === 'p2s2' && time === 3600) await page.getByRole('button', { name: '未命名 07.pdf 分类' }).click()
  if (id === 'p2s2' && time === 4200) await page.getByRole('button', { name: '归类为线索卡' }).click()
  if (id === 'p2s3' && time === 1200) await page.getByRole('button', { name: '查看阅读剧本依据' }).click()
  if (id === 'p2s3' && time === 2800) await page.getByRole('button', { name: '将第一轮搜证上移' }).click()
  if (id === 'p2s4' && time === 1200) await page.getByRole('button', { name: '增加行数' }).click()
  if (id === 'p2s4' && time === 2400) await page.getByRole('button', { name: '增加列数' }).click()
  if (id === 'p2s4' && time === 3600) await page.getByRole('button', { name: '左右镜像' }).click()
  if (id === 'p2s5' && time === 1200) await page.getByRole('button', { name: '选择线索 01' }).click()
  if (id === 'p2s5' && time === 1800) await page.getByRole('button', { name: '分配到一号位' }).click()
  if (id === 'p2s5' && time === 3000) await page.getByRole('button', { name: '选择线索 02' }).click()
  if (id === 'p2s5' && time === 3600) await page.getByRole('button', { name: '分配到二号位' }).click()
  if (id === 'p2s5' && time === 5200) {
    const finish = page.getByRole('button', { name: '完成导入' })
    if (await finish.isEnabled().catch(() => false)) await finish.click()
  }
}

const browser = await chromium.launch({ headless: true })
await mkdir(outDir, { recursive: true })
try {
  for (const [id, scene] of Object.entries(scenes)) {
    const page = await browser.newPage({ viewport: { width: 1152, height: 720 }, deviceScaleFactor: 1 })
    page.on('pageerror', error => process.stderr.write(`页面错误 ${id}: ${error.message}\n`))
    await page.goto(`http://127.0.0.1:${port}/p2-production-preview.html?scene=${scene}&theme=night`)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(900)
    const appFrames = []
    const started = Date.now()
    for (const time of times) {
      const elapsed = Date.now() - started
      if (time > elapsed) await page.waitForTimeout(time - elapsed)
      await act(page, id, time)
      appFrames.push(PNG.sync.read(await page.screenshot()))
    }
    const strip = new PNG({ width: 288 * times.length, height: 360 })
    for (let index = 0; index < times.length; index++) {
      const stamp = String(times[index]).padStart(4, '0')
      const baseline = PNG.sync.read(await readFile(path.join(docsDir, 'parity', 'frames', id, `night-${stamp}.png`)))
      shrink(baseline, strip, index * 288)
      shrink(appFrames[index], strip, index * 288, 180)
    }
    await writeFile(path.join(outDir, `${id}-motion.png`), PNG.sync.write(strip, { deflateLevel: 9 }))
    await page.close()
    process.stdout.write(`${id}: 动效对照已生成\n`)
  }
} finally {
  await browser.close()
}
