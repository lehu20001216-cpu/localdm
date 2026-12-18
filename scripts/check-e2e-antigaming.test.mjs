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

test('Red: catches inline style.minHeight mutation and setProperty("min-height") including template literals', () => {
  const res = checkSource(`
    await page.evaluate(() => {
      const el = document.querySelector('.scene') as HTMLElement
      el.style.minHeight = '1400px'
      el.style.setProperty('min-height', '1400px')
      el.style.setProperty(\`min-height\`, '1400px')
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 3)
  assert.deepEqual(res.map(v => v.rule), [
    'no-inline-min-height-mutation',
    'no-inline-min-height-mutation',
    'no-inline-min-height-mutation',
  ])
})

test('Red: catches performance.now() and Date.now() busy-wait sleeps inside waitForFunction', () => {
  const res = checkSource(`
    async function sleep(page, ms) {
      const target = await page.evaluate(d => performance.now() + d, ms)
      await page.waitForFunction(t => performance.now() >= t, target)
      await page.waitForFunction(t => Date.now() >= t, Date.now() + ms)
    }
  `, 'sample.spec.ts')
  assert.equal(res.length, 2)
  assert.deepEqual(res.map(v => v.rule), ['no-wait-for-timeout', 'no-wait-for-timeout'])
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

test('Red: catches screenshot() when geometric assertion occurs AFTER screenshot()', () => {
  const res = checkSource(`
    test('assertion after screenshot', async ({ page }) => {
      await page.goto('/')
      await page.screenshot({ path: '/tmp/after.png' })
      await expect(page.getByTestId('hero')).toBeVisible()
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 1)
  assert.equal(res[0].rule, 'no-unasserted-screenshot')
})

test('Red: catches screenshot() when only bare boundingBox() or const inspect = true appears without an assertion', () => {
  const res = checkSource(`
    test('bare geometry read without assertion', async ({ page }) => {
      const inspect = true
      const box = await page.getByTestId('hero').boundingBox()
      void inspect
      void box
      await page.screenshot({ path: '/tmp/bare.png' })
    })
  `, 'sample.spec.ts')
  assert.equal(res.length, 1)
  assert.equal(res[0].rule, 'no-unasserted-screenshot')
})

test('Green: passes screenshot() when geometric assertion precedes screenshot() and waitForFunction checks real DOM state', () => {
  const res = checkSource(`
    import fs from 'node:fs'

    test('real mouse wheel and geometric screenshot check', async ({ page }) => {
      fs.rmSync('/tmp/out', { recursive: true, force: true })
      await page.waitForFunction(() => document.querySelectorAll('.book').length > 0)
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
