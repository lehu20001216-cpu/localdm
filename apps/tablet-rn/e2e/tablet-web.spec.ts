import { expect, test, type Locator, type Page } from '@playwright/test';

async function assertNoHorizontalOverflow(page: Page) {
  await expect.poll(async () => {
    return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  }, { timeout: 10_000 }).toBe(true);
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
    const modal = page.getByTestId('settings');
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await assertWithinViewport(page, modal);

    const closeBtn = page.getByTestId('settings-close');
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
      document.querySelectorAll('[data-e2e-scroll-target]').forEach((el) => {
        el.removeAttribute('data-e2e-scroll-target');
      });
      const all = Array.from(document.querySelectorAll<HTMLElement>('*'));
      const candidates = all.filter((el) => {
        const style = window.getComputedStyle(el);
        const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll';
        return scrollable && el.scrollHeight > el.clientHeight + 16 && el.clientHeight > 80;
      });
      candidates.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
      const best = candidates[0];
      if (!best) return null;
      best.setAttribute('data-e2e-scroll-target', 'true');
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
        const el = document.querySelector<HTMLElement>('[data-e2e-scroll-target="true"]');
        if (!el) return false;
        return Math.abs(el.scrollTop - prevTop) > 1;
      }, target.initialTop);
    }, { timeout: 10_000 }).toBe(true);

    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test('renders board route and switches between personal and shared subtabs cleanly', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&stage=inGame&section=board', { waitUntil: 'domcontentloaded' });
    const subtabBar = page.getByTestId('board-subtab-bar');
    await expect(subtabBar).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, subtabBar);

    const mineContainer = page.getByTestId('board-mine-container');
    await expect(mineContainer).toBeVisible({ timeout: 15_000 });
    await assertWithinViewport(page, mineContainer);
    await assertNoHorizontalOverflow(page);

    const sharedTab = page.getByTestId('board-subtab-shared');
    await assertWithinViewport(page, sharedTab);
    await sharedTab.click();

    const sharedContainer = page.getByTestId('board-shared-container');
    await expect(sharedContainer).toBeVisible({ timeout: 15_000 });
    await assertWithinViewport(page, sharedContainer);
    await assertNoHorizontalOverflow(page);

    await page.screenshot({
      path: `/tmp/tablet-board-${testInfo.project.name}.png`,
      fullPage: false,
    });
    expect(errors).toEqual([]);
  });

  test('renders timeline route cleanly within viewport bounds', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&stage=inGame&section=timeline', { waitUntil: 'domcontentloaded' });
    const rows = page.getByTestId('line-rows');
    await expect(rows).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, rows);

    const selfLane = page.getByTestId('line-name-lane-me');
    await expect(selfLane).toBeVisible({ timeout: 15_000 });
    await assertWithinViewport(page, selfLane);

    const cells = page.getByTestId('line-cells');
    await expect(cells).toBeVisible({ timeout: 15_000 });
    await assertWithinViewport(page, cells);
    await assertNoHorizontalOverflow(page);

    await page.screenshot({
      path: `/tmp/tablet-timeline-${testInfo.project.name}.png`,
      fullPage: false,
    });

    const firstCell = page.getByTestId('line-cell-lane-me-0');
    await expect(firstCell).toBeVisible({ timeout: 10_000 });
    await firstCell.click();
    const cellCard = page.getByTestId('line-card');
    await expect(cellCard).toBeVisible({ timeout: 10_000 });
    await assertWithinViewport(page, cellCard);
    await page.screenshot({
      path: `/tmp/tablet-timeline-card-${testInfo.project.name}.png`,
      fullPage: false,
    });

    const backdrop = page.getByTestId('line-card-out');
    const backdropBox = await backdrop.boundingBox();
    expect(backdropBox).not.toBeNull();
    await backdrop.click({
      position: {
        x: Math.max(8, Math.floor(backdropBox!.width - 16)),
        y: Math.max(8, Math.floor(backdropBox!.height - 16)),
      },
    });
    await expect(cellCard).toBeHidden({ timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('opens minigame lobby from lobby screen and returns cleanly', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/?demo=1&lobby=1', { waitUntil: 'domcontentloaded' });
    const entryBtn = page.getByTestId('lobby-minigame-entry-btn');
    await expect(entryBtn).toBeVisible({ timeout: 20_000 });
    await assertWithinViewport(page, entryBtn);

    await entryBtn.click();
    const hostOverlay = page.getByTestId('minigame-host-overlay');
    const lobby = page.getByTestId('minigame-lobby');
    await expect(hostOverlay).toBeVisible({ timeout: 15_000 });
    await expect(lobby).toBeVisible({ timeout: 15_000 });
    await assertWithinViewport(page, lobby);
    await assertNoHorizontalOverflow(page);

    await page.screenshot({
      path: `/tmp/tablet-minigame-${testInfo.project.name}.png`,
      fullPage: false,
    });

    // 玩一步再回来，卡片上写着玩到哪了
    await page.getByTestId('minigame-card-sudoku').click();
    await page.locator('[data-testid^="sudoku-cell-"][aria-label$="空格"]').first().click();
    await page.getByTestId('sudoku-tool-hint').click();
    await assertNoHorizontalOverflow(page);
    await page.getByTestId('minigame-header-more-btn').click();
    await page.getByTestId('minigame-header-lobby-btn').click();
    await expect(page.getByTestId('minigame-card-sudoku')).toContainText('上次玩到一半');

    const returnBtn = page.getByTestId('minigame-return-main-btn');
    await assertWithinViewport(page, returnBtn);
    await returnBtn.click();
    await expect(hostOverlay).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 10_000 });
    await assertNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });
});
