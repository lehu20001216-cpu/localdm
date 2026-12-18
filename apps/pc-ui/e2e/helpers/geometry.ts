import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

export interface WheelScrollResult {
  beforeTop: number
  afterTop: number
  beforeLeft: number
  afterLeft: number
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
}

/**
 * Wait for two animation frames plus document fonts so layout settles without fixed timeouts.
 */
export async function waitForLayoutSettle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts) await document.fonts.ready
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    )
  })
}

/**
 * Scroll a container using real Playwright mouse.wheel() events after hovering over its center.
 */
export async function wheelScroll(
  page: Page,
  container: Locator,
  options: { deltaY?: number; deltaX?: number; steps?: number } = {},
): Promise<WheelScrollResult> {
  const { deltaY = 240, deltaX = 0, steps = 3 } = options
  const box = await container.boundingBox()
  expect(box).not.toBeNull()
  const cx = Math.max(1, Math.min(box!.x + box!.width / 2, (page.viewportSize()?.width ?? 1440) - 2))
  const cy = Math.max(1, Math.min(box!.y + box!.height / 2, (page.viewportSize()?.height ?? 900) - 2))

  const before = await container.evaluate(el => ({
    top: el.scrollTop,
    left: el.scrollLeft,
  }))

  await page.mouse.move(cx, cy)
  const stepY = deltaY / Math.max(1, steps)
  const stepX = deltaX / Math.max(1, steps)
  for (let i = 0; i < Math.max(1, steps); i++) {
    await page.mouse.wheel(stepX, stepY)
    await waitForLayoutSettle(page)
  }

  const after = await container.evaluate(el => ({
    top: el.scrollTop,
    left: el.scrollLeft,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }))

  return {
    beforeTop: before.top,
    afterTop: after.top,
    beforeLeft: before.left,
    afterLeft: after.left,
    scrollHeight: after.scrollHeight,
    clientHeight: after.clientHeight,
    scrollWidth: after.scrollWidth,
    clientWidth: after.clientWidth,
  }
}

/**
 * Scroll a container to its top or bottom edge using real Playwright mouse.wheel() events.
 */
export async function wheelScrollToEdge(
  page: Page,
  container: Locator,
  edge: 'top' | 'bottom',
  options: { maxSteps?: number; stepDelta?: number } = {},
): Promise<{ beforeTop: number; afterTop: number }> {
  const { maxSteps = 25, stepDelta = 700 } = options
  const box = await container.boundingBox()
  expect(box).not.toBeNull()
  const vp = page.viewportSize() ?? { width: 1440, height: 900 }
  const cx = Math.max(2, Math.min(box!.x + box!.width / 2, vp.width - 2))
  const cy = Math.max(2, Math.min(box!.y + box!.height / 2, vp.height - 2))
  const beforeTop = await container.evaluate(el => el.scrollTop)
  await page.mouse.move(cx, cy)

  const dir = edge === 'bottom' ? 1 : -1
  let afterTop = beforeTop
  for (let step = 0; step < maxSteps; step++) {
    const metrics = await container.evaluate(el => ({
      top: el.scrollTop,
      gap: el.scrollHeight - el.scrollTop - el.clientHeight,
    }))
    afterTop = metrics.top
    if (edge === 'top' && metrics.top <= 0) break
    if (edge === 'bottom' && metrics.gap <= 1) break
    await page.mouse.wheel(0, dir * stepDelta)
    await waitForLayoutSettle(page)
  }
  afterTop = await container.evaluate(el => el.scrollTop)
  return { beforeTop, afterTop }
}

/**
 * Scroll a container with real mouse.wheel() until a target locator is visible inside the viewport.
 */
export async function wheelScrollToTarget(
  page: Page,
  container: Locator,
  target: Locator,
  options: { maxSteps?: number; stepDelta?: number } = {},
): Promise<void> {
  const { maxSteps = 28, stepDelta = 360 } = options
  const box = await container.boundingBox()
  expect(box).not.toBeNull()
  const vp = page.viewportSize() ?? { width: 1440, height: 900 }
  const cx = Math.max(2, Math.min(box!.x + box!.width / 2, vp.width - 2))
  const cy = Math.max(2, Math.min(box!.y + box!.height / 2, vp.height - 2))
  await page.mouse.move(cx, cy)

  for (let step = 0; step < maxSteps; step++) {
    const tBox = await target.boundingBox()
    const cBox = await container.boundingBox()
    if (tBox && cBox) {
      const topLimit = Math.max(0, cBox.y)
      const bottomLimit = Math.min(vp.height, cBox.y + cBox.height)
      const inView = tBox.y >= topLimit - 1 && tBox.y + tBox.height <= bottomLimit + 1
      if (inView) return
      const dir = tBox.y + tBox.height > bottomLimit ? 1 : -1
      const delta = Math.max(stepDelta, Math.min(800, Math.abs(tBox.y - topLimit)))
      await page.mouse.wheel(0, dir * delta)
      await waitForLayoutSettle(page)
    } else {
      await page.mouse.wheel(0, stepDelta)
      await waitForLayoutSettle(page)
    }
  }
}

/**
 * Assert zero horizontal overflow on documentElement.
 */
export async function assertNoHorizontalOverflow(page: Page, tolerance = 1): Promise<void> {
  await expect
    .poll(async () =>
      page.evaluate(
        tol => document.documentElement.scrollWidth <= document.documentElement.clientWidth + tol,
        tolerance,
      ),
    )
    .toBe(true)
}

/**
 * Assert that a locator has a non-empty bounding box completely within the viewport.
 */
export async function assertElementInViewport(page: Page, locator: Locator, tolerance = 1): Promise<void> {
  await expect(locator).toBeVisible()
  const vp = page.viewportSize()
  expect(vp).not.toBeNull()
  await expect
    .poll(async () => {
      const box = await locator.boundingBox()
      if (!box || box.width <= 0 || box.height <= 0) return false
      return (
        box.x >= -tolerance &&
        box.y >= -tolerance &&
        box.x + box.width <= vp!.width + tolerance &&
        box.y + box.height <= vp!.height + tolerance
      )
    })
    .toBe(true)
}

/**
 * Assert that a set of bounding boxes have no pairwise overlap (beyond tolerance px).
 */
export function assertNoPairwiseOverlap(
  boxes: Array<{ x: number; y: number; width: number; height: number }>,
  tolerance = 1,
): void {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      expect(overlapX > tolerance && overlapY > tolerance).toBe(false)
    }
  }
}
