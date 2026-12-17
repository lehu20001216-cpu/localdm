import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSource } from './check-e2e-antigaming.mjs'

test('Red: catches waitForTimeout', () => {
  const res = checkSource(`
    async function run(page) {
      await page.waitForTimeout(250)
    }
  `, 'sample.spec.ts')
  assert.equal(res.length, 1)
  assert.equal(res[0].rule, 'no-wait-for-timeout')
})

test('Red: catches direct scrollTop and scrollLeft assignments', () => {
  const res = checkSource(`
    await page.evaluate(() => {
      const el = document.querySelector('.list')!
      el.scrollTop = 240
      el.scrollLeft += 100
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-direct-scroll-assign', 'no-direct-scroll-assign'])
})

test('Red: catches scrollIntoView and scrollIntoViewIfNeeded', () => {
  const res = checkSource(`
    async function run(locator) {
      await locator.scrollIntoViewIfNeeded()
      await locator.evaluate(el => el.scrollIntoView())
    }
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-scroll-into-view', 'no-scroll-into-view'])
})

test('Red: catches inline style.minHeight mutation and setProperty("min-height")', () => {
  const res = checkSource(`
    await page.evaluate(() => {
      const el = document.querySelector('.scene') as HTMLElement
      el.style.minHeight = '1400px'
      el.style.setProperty('min-height', '1400px')
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-inline-min-height-mutation', 'no-inline-min-height-mutation'])
})

test('Red: catches Playwright { force: true } on actions', () => {
  const res = checkSource(`
    async function run(page) {
      await page.getByRole('button').click({ force: true })
      await page.locator('input').fill('abc', { force: true })
    }
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-force-true', 'no-force-true'])
})

test('Red: catches raw DOM .click() inside evaluate callbacks', () => {
  const res = checkSource(`
    async function run(page, cards) {
      await cards.nth(0).evaluate(el => el.click())
      await page.evaluate(() => {
        document.querySelector('button')?.click()
      })
    }
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-dom-click-in-evaluate', 'no-dom-click-in-evaluate'])
})

test('Red: catches unasserted screenshot() calls', () => {
  const res = checkSource(`
    test('screenshot only', async ({ page }) => {
      await page.goto('/')
      await page.screenshot({ path: '/tmp/unasserted.png' })
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 1)
  assert.equal(res[0].rule, 'no-unasserted-screenshot')
})

test('Green: passes clean real-input Playwright code with mouse.wheel, expect.poll, fs.rmSync, and geometric assertions', () => {
  const res = checkSource(`
    import fs from 'node:fs'

    test('real mouse wheel and geometric screenshot check', async ({ page }) => {
      fs.rmSync('/tmp/out', { recursive: true, force: true })
      const list = page.getByTestId('history-scroll')
      const box = await list.boundingBox()
      expect(box).not.toBeNull()
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
      await page.mouse.wheel(0, 320)
      await expect.poll(async () => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
      await expect(list).toBeVisible()
      await page.screenshot({ path: '/tmp/asserted.png' })
    })
  `, 'sample.spec.ts')
  assert.deepEqual(res, [])
})
