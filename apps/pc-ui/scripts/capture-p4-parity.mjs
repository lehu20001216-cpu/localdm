import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openFixture } from '../e2e/p4-fixture.mjs'

const ids = ['p4s1', 'p4s2', 'p4s3', 'p4s4', 'p4s5', 'p4s6', 'p4s7']
const times = Array.from({ length: 21 }, (_, index) => index * 400)
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(scriptDir, '..')
const repoDir = path.resolve(appDir, '../..')
const docsDir = 'D:/2/dev/dm/docs/ui-redesign'
const outDir = path.join(repoDir, 'parity-out')
function copyImage(source, target, offsetX, offsetY) {
  for (let y = 0; y < source.height; y++) {
    const sourceStart = y * source.width * 4
    const targetStart = ((offsetY + y) * target.width + offsetX) * 4
    target.data.set(source.data.subarray(sourceStart, sourceStart + source.width * 4), targetStart)
  }
}

function compositeTriptych(baseline, app) {
  if (baseline.width !== app.width || baseline.height !== app.height) throw new Error(`static size mismatch: baseline ${baseline.width}x${baseline.height}, app ${app.width}x${app.height}`)
  const diff = new PNG({ width: baseline.width, height: baseline.height })
  const mismatch = pixelmatch(baseline.data, app.data, diff.data, baseline.width, baseline.height, { threshold: .12, includeAA: false, alpha: .72 })
  const composite = new PNG({ width: baseline.width * 3, height: baseline.height })
  copyImage(baseline, composite, 0, 0)
  copyImage(app, composite, baseline.width, 0)
  copyImage(diff, composite, baseline.width * 2, 0)
  return { image: PNG.sync.write(composite, { deflateLevel: 9 }), mismatch }
}

// 标准版式：一行 21 格设计稿 + 一行 21 格 app，单格 288x180
function compositeMotion(baselines, apps) {
  const tileWidth = 288
  const tileHeight = 180
  const composite = new PNG({ width: tileWidth * baselines.length, height: tileHeight * 2 })
  const shrink = (image, dx, dy = 0) => {
    const source = PNG.sync.read(PNG.sync.write(image))
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const from = ((y * 4) * source.width + x * 4) * 4
      const to = ((dy + y) * composite.width + dx + x) * 4
      composite.data.set(source.data.subarray(from, from + 4), to)
    }
  }
  baselines.forEach((image, index) => shrink(image, index * tileWidth))
  apps.forEach((image, index) => shrink(image, index * tileWidth, tileHeight))
  return PNG.sync.write(composite, { deflateLevel: 9 })
}

async function saveStatic(browser, id, theme) {
  const { context, page } = await openFixture(browser, id, { lightTheme: theme === 'day' })
  const screenshot = await page.screenshot({ animations: 'disabled' })
  const baselinePath = path.join(docsDir, 'parity', 'baseline', `${id}-${theme}.png`)
  const baseline = PNG.sync.read(await readFile(baselinePath))
  const app = PNG.sync.read(screenshot)
  const { image, mismatch } = compositeTriptych(baseline, app)
  await writeFile(path.join(outDir, `${id}-${theme}.png`), image)
  await context.close()
  globalThis.console.log(`${id}-${theme}: ${mismatch} diff pixels`)
}

async function setFixtureSnapshot(page, patch) {
  await page.evaluate(value => globalThis.__parityHarness.setSnapshot(value), patch)
}

async function advanceMotionAt(page, id, time) {
  if (id === 'p4s1' && time === 400) {
    await page.getByRole('button', { name: '语音输入' }).click()
  } else if (id === 'p4s1' && [800, 1200, 1600, 2000, 2400].includes(time)) {
    const chunks = ['嗯那个', '嗯那个，把线索', '嗯那个，把线索先发给', '嗯那个，把线索先发给三号位吧', '嗯那个，把线索先发给三号位吧，就是地点甲那张']
    await setFixtureSnapshot(page, { host: { isListening: true, dictationPartial: chunks[[800, 1200, 1600, 2000, 2400].indexOf(time)], dictationLevel: .62 } })
  } else if (id === 'p4s1' && time === 3200) {
    await setFixtureSnapshot(page, { host: { isListening: false, dictationProcessing: true, inputText: '嗯那个，把线索先发给三号位吧，就是地点甲那张' } })
  } else if (id === 'p4s1' && time === 4000) {
    await setFixtureSnapshot(page, { host: { dictationProcessing: false } })
  } else if (id === 'p4s1' && time === 5600) {
    await page.getByRole('button', { name: '填入听写结果' }).click()
    await page.getByRole('button', { name: '发送' }).click()
  } else if (id === 'p4s2' && time === 800) {
    await page.getByTestId('log-audio-voice-host').getByRole('button').click()
  } else if (id === 'p4s2' && time === 3600) {
    await setFixtureSnapshot(page, { host: { isSpeaking: false } })
  } else if (id === 'p4s3' && time === 3200) {
    await page.getByRole('button', { name: '恢复本局' }).last().click()
  } else if (id === 'p4s4' && time === 2000) {
    await setFixtureSnapshot(page, { tablet: { floorQueue: ['一号位', '二号位', '三号位', '四号位'] } })
  } else if (id === 'p4s4' && time === 2800) {
    await page.locator('.fy-auth-sw').first().click()
  } else if (id === 'p4s4' && time === 4000) {
    await setFixtureSnapshot(page, { tablet: { floorQueue: ['二号位', '三号位', '四号位', '一号位'] } })
  } else if (id === 'p4s5' && time === 1600) {
    await page.getByRole('button', { name: '展开场控抽屉' }).click()
  } else if (id === 'p4s5' && time === 4800) {
    await page.getByRole('button', { name: '发地点甲的卡' }).click()
    await page.waitForTimeout(300)
  } else if (id === 'p4s6' && time === 1200) {
    await setFixtureSnapshot(page, { session: { submissionProgress: [
      { submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 1, requiredCount: 2, allCollected: false, revealed: false, unlockMaterialIds: ['地点甲'] },
      { submissionId: 'secret-code', title: '暗号', submittedCount: 1, requiredCount: 6, allCollected: false, revealed: false, unlockMaterialIds: [] },
    ] } })
  } else if (id === 'p4s6' && time === 2000) {
    await setFixtureSnapshot(page, { session: { submissionProgress: [
      { submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 2, requiredCount: 2, allCollected: true, revealed: false, unlockMaterialIds: ['地点甲'] },
      { submissionId: 'secret-code', title: '暗号', submittedCount: 4, requiredCount: 6, allCollected: false, revealed: false, unlockMaterialIds: [] },
    ] } })
  } else if (id === 'p4s6' && time === 2800) {
    await setFixtureSnapshot(page, { session: { submissionProgress: [
      { submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 2, requiredCount: 2, allCollected: true, revealed: false, unlockMaterialIds: ['地点甲'] },
      { submissionId: 'secret-code', title: '暗号', submittedCount: 6, requiredCount: 6, allCollected: true, revealed: false, unlockMaterialIds: [] },
    ] } })
  } else if (id === 'p4s6' && time === 3600) {
    await page.getByRole('button', { name: '揭晓并让 DM 播报' }).first().click()
  } else if (id === 'p4s6' && time === 4400) {
    await page.getByRole('button', { name: '揭晓并让 DM 播报' }).click()
  } else if (id === 'p4s7' && time === 800) {
    await page.getByRole('button', { name: '分发私密音频' }).click()
  } else if (id === 'p4s7' && time === 3600) {
    await setFixtureSnapshot(page, { session: { privateAudio: '只给一号位的录音：已听完 1/1；只给二号位的录音：已听完 0/1；只给四号位的录音：已听完 0/1' } })
  } else if (id === 'p4s7' && time === 5200) {
    await setFixtureSnapshot(page, { session: { privateAudio: '只给一号位的录音：已听完 1/1；只给二号位的录音：已听完 1/1；只给四号位的录音：已听完 0/1' } })
  }
}

async function saveMotion(browser, id) {
  const { context, page } = await openFixture(browser, id, { motion: true })
  const video = page.video()
  const appFrames = []
  for (const time of times) {
    if (time > 0) await page.waitForTimeout(400)
    await advanceMotionAt(page, id, time)
    appFrames.push(PNG.sync.read(await page.screenshot()))
  }
  const baselineFrames = []
  for (const time of times) {
    baselineFrames.push(PNG.sync.read(await readFile(path.join(docsDir, 'parity', 'frames', id, `night-${String(time).padStart(4, '0')}.png`))))
  }
  await writeFile(path.join(outDir, `${id}-motion.png`), compositeMotion(baselineFrames, appFrames))
  await page.waitForTimeout(400)
  await context.close()
  if (video) {
    const webm = await video.path()
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-vf', 'scale=1152:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', path.join(outDir, `${id}-motion.mp4`)])
  }
  globalThis.console.log(`${id}-motion: captured ${times[0]}-${times.at(-1)} ms / 400 ms`)
}

await mkdir(outDir, { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  for (const id of ids) {
    await saveStatic(browser, id, 'night')
    await saveStatic(browser, id, 'day')
  }
  for (const id of ids) await saveMotion(browser, id)
} finally {
  await browser.close()
}
