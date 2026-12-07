// p5s1–p5s6 动效对照条：标准版式（一行 21 格设计稿 + 一行 21 格 app，单格 288x180）+ app 实录 mp4
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openFixture } from '../e2e/p5-fixture.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoDir = path.resolve(scriptDir, '../../..')
const docsDir = 'D:/2/dev/dm/docs/ui-redesign'
const outDir = path.join(repoDir, 'parity-out')
const times = Array.from({ length: 21 }, (_, index) => index * 400)
const ids = ['p5s1', 'p5s2', 'p5s3', 'p5s4', 'p5s5', 'p5s6']

function shrink(source, target, dx, dy = 0) {
  const tileWidth = 288
  const tileHeight = 180
  for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
    const from = ((y * 4) * source.width + x * 4) * 4
    const to = ((dy + y) * target.width + dx + x) * 4
    target.data.set(source.data.subarray(from, from + 4), to)
  }
}

async function hold(page, locator, durationMs) {
  const box = await locator.boundingBox()
  if (!box) return
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(durationMs)
  await page.mouse.up()
}

async function act(page, id, time) {
  if (id === 'p5s1' && time === 1200) await page.getByRole('button', { name: /以太网/ }).click()
  if (id === 'p5s1' && time === 4000) await page.getByRole('button', { name: '复制' }).click()
  if (id === 'p5s2' && time === 800) await page.getByRole('button', { name: '平板', exact: true }).click()
  if (id === 'p5s2' && time === 2000) await page.getByRole('button', { name: '主持人', exact: true }).click()
  if (id === 'p5s2' && time === 3200) await page.getByRole('button', { name: '试听' }).click()
  if (id === 'p5s2' && time === 4800) await page.getByRole('slider').first().fill('65536')
  if (id === 'p5s3' && time === 1200) await page.getByRole('button', { name: '日场' }).click()
  if (id === 'p5s3' && time === 2800) await page.getByRole('button', { name: '手动按住开关' }).click()
  if (id === 'p5s3' && time === 4200) await page.getByRole('button', { name: '测试麦克风' }).click()
  if (id === 'p5s4' && time === 1200) await page.getByRole('button', { name: '设为管理员' }).first().click()
  if (id === 'p5s4' && time === 2600) await hold(page, page.getByRole('button', { name: '按住撤销' }).first(), 1000)
  if (id === 'p5s4' && time === 4400) await page.getByRole('switch').nth(1).click()
  if (id === 'p5s5' && time === 1200) await page.getByRole('button', { name: '全部检查' }).click()
  if (id === 'p5s6' && time === 1200) await page.getByRole('button', { name: /主持开场与控场/ }).click()
  if (id === 'p5s6' && time === 2800) await page.getByRole('button', { name: '复制' }).first().click()
  if (id === 'p5s6' && time === 4000) await page.getByRole('button', { name: /流程推进与纠偏/ }).click()
}

await mkdir(outDir, { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  for (const id of ids) {
    const { context, page } = await openFixture(browser, id, { motion: true })
    const video = page.video()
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
    await page.waitForTimeout(400)
    await context.close()
    if (video) {
      const webm = await video.path()
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-vf', 'scale=1152:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', path.join(outDir, `${id}-motion.mp4`)])
    }
    process.stdout.write(`${id}: 动效对照与 mp4 已生成\n`)
  }
} finally {
  await browser.close()
}
