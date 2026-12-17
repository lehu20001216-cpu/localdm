import { expect, test, type Locator, type Page } from '@playwright/test';

async function assertNoHorizontalOverflow(page: Page) {
  await expect.poll(async () => {
    return page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
  }).toEqual(expect.objectContaining({
    innerWidth: expect.any(Number),
  }));

  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertWithinViewport(page: Page, locator: Locator, tolerance = 2) {
  await expect(locator).toBeVisible();
  const vp = page.viewportSize();
  expect(vp).not.toBeNull();

  await expect.poll(async () => {
    const box = await locator.boundingBox();
    if (!box || box.width <= 0 || box.height <= 0 || !vp) return false;
    return (
      box.x >= -tolerance
      && box.y >= -tolerance
      && box.x + box.width <= vp.width + tolerance
      && box.y + box.height <= vp.height + tolerance
    );
  }, { timeout: 10_000 }).toBe(true);
}

test.describe('Tablet Expo Web Layout & Interaction Gate', () => {
  test('renders lobby and empty lobby without horizontal overflow or clipping', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&lobby=1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('lobby-story-title')).toBeVisible({ timeout: 15_000 });

    await assertWithinViewport(page, page.getByTestId('lobby-tbar'));
    await assertWithinViewport(page, page.getByTestId('lobby-story-title'));
    await assertWithinViewport(page, page.getByTestId('lobby-carousel'));
    await assertNoHorizontalOverflow(page);

    const tbarBox = await page.getByTestId('lobby-tbar').boundingBox();
    const titleBox = await page.getByTestId('lobby-story-title').boundingBox();
    expect(tbarBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    if (tbarBox && titleBox) {
      expect(tbarBox.y + tbarBox.height).toBeLessThanOrEqual(titleBox.y + 1);
    }

    await page.screenshot({
      path: `/tmp/tablet-lobby-${testInfo.project.name}.png`,
      fullPage: false,
    });

    await page.goto('/?demo=1&lobby=1&empty=1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('lobby-empty')).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, page.getByTestId('lobby-empty-title'));
    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test('opens and closes settings modal without clipping or viewport overflow', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&lobby=1', { waitUntil: 'domcontentloaded' });
    const settingsBtn = page.getByTestId('lobby-settings-btn');
    await expect(settingsBtn).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, settingsBtn);

    await settingsBtn.click();
    const modal = page.getByTestId('reading-settings-modal');
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await assertWithinViewport(page, modal);

    const closeBtn = page.getByTestId('rset-close-btn');
    await assertWithinViewport(page, closeBtn);
    await assertNoHorizontalOverflow(page);

    await page.screenshot({
      path: `/tmp/tablet-modal-${testInfo.project.name}.png`,
      fullPage: false,
    });

    await closeBtn.click();
    await expect(modal).toBeHidden({ timeout: 10_000 });
    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test('renders reader spread cleanly within viewport bounds', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&book=1&opened=5&page=4', { waitUntil: 'domcontentloaded' });
    const content = page.getByTestId('section-content');
    await expect(content).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, content);
    await assertNoHorizontalOverflow(page);

    await expect.poll(async () => {
      return page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('img'));
        return imgs.some((img) => {
          const r = img.getBoundingClientRect();
          return r.width > 80 && r.height > 80;
        });
      });
    }, { timeout: 15_000 }).toBe(true);

    await page.screenshot({
      path: `/tmp/tablet-reader-${testInfo.project.name}.png`,
      fullPage: false,
    });
    expect(errors).toEqual([]);
  });

  test('responds to real mouse.wheel scrolling in scrollable view', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&stage=inGame&section=talk', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('section-content')).toBeVisible({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page);

    await expect.poll(async () => {
      return page.evaluate(() => {
        const all = Array.from(document.querySelectorAll<HTMLElement>('*'));
        return all.some((el) => {
          const style = window.getComputedStyle(el);
          const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
          return scrollable && el.scrollHeight > el.clientHeight + 16 && el.clientHeight > 80;
        });
      });
    }, { timeout: 15_000 }).toBe(true);

    const target = await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll<HTMLElement>('*'));
      const candidates = all.filter((el) => {
        const style = window.getComputedStyle(el);
        const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
        return scrollable && el.scrollHeight > el.clientHeight + 16 && el.clientHeight > 80;
      });
      candidates.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
      const best = candidates[0];
      if (!best) return null;
      const r = best.getBoundingClientRect();
      return {
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        initialTop: best.scrollTop,
        maxScroll: best.scrollHeight - best.clientHeight,
      };
    });

    expect(target).not.toBeNull();
    if (!target) return;

    await page.mouse.move(target.cx, target.cy);
    const wheelDelta = target.initialTop > 16 ? -240 : 240;

    await expect.poll(async () => {
      await page.mouse.wheel(0, wheelDelta);
      return page.evaluate((prevTop) => {
        const all = Array.from(document.querySelectorAll<HTMLElement>('*'));
        return all.some((el) => {
          const style = window.getComputedStyle(el);
          const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
          return scrollable && el.scrollHeight > el.clientHeight + 16 && Math.abs(el.scrollTop - prevTop) > 1;
        });
      }, target.initialTop);
    }, { timeout: 10_000 }).toBe(true);

    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });
});
