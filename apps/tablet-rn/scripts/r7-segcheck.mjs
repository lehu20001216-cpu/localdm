import { createRequire } from 'node:module';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const browser = await chromium.launch({ executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe' });
for (const scene of ['t7s2', 't7s5']) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  await page.goto(`http://localhost:8095/?parity=${scene}&settled=1&theme=dark`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
  await page.waitForTimeout(2200);
  const before = await page.locator('[data-testid="t7-mode-seg"]').count();
  if (scene === 't7s5') {
    // t7s5 母本状态：点面板行「暂停 / 继续」→ 右上分段器与确认面板同屏
    await page.getByText('暂停 / 继续', { exact: false }).first().click();
    await page.waitForTimeout(900);
  } else {
    await page.getByText('进入下一环', { exact: false }).first().click();
    await page.waitForTimeout(900);
  }
  const after = await page.locator('[data-testid="t7-mode-seg"]').count();
  const lab = await page.locator('[data-testid="t7-mode-seg"]').first().innerText().catch(() => '');
  console.log(`${scene}: 未开确认面板时 modeseg=${before}，打开后 modeseg=${after} ${JSON.stringify(lab)}`);
  await page.close();
}
await browser.close();
