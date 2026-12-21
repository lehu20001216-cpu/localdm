// 在网页版样张里真的拖一遍书页，读每张纸的角度：跟手、弹回、连翻、半路抓回、放大翻页、拆页。
// 先起样张：node scripts/v2-demo.mjs ../../.local/design/第三版/图 --v3 --web
// 再跑：node scripts/v3-flip-check.mjs
// 只能证明逻辑对；iPad 上顺不顺要真机看。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../pc-ui/package.json', import.meta.url))('@playwright/test');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1194, height: 834 } });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => m.type() === 'error' && errors.push(m.text().slice(0, 300)));

const open = async s => {
  await page.goto(`http://localhost:8091/?s=${s}`, { timeout: 180000 });
  await page.getByTestId('v3-book').waitFor();
  await page.waitForTimeout(1500);
};
/** 看得见的每张纸：转了多少度；左右最上面那两张是什么 */
const see = () => page.evaluate(() => {
  const sheets = [...document.querySelectorAll('[data-testid=v3-book] > div')]
    .filter(d => d.style.transform.includes('rotateY') && Number(getComputedStyle(d).opacity) > 0.5)
    .map(d => ({
      name: decodeURIComponent(d.querySelector('img')?.src.split('/').pop() ?? '封页').replace('.webp', ''),
      angle: Number(d.style.transform.match(/rotateY\((-?[\d.e-]+)deg/)[1]),
      back: d.style.transformOrigin.startsWith('right'),
    }));
  return { moving: sheets.filter(s => Math.abs(s.angle) > 0.5), left: sheets.filter(s => s.back).at(-1)?.name, right: sheets.filter(s => !s.back).at(-1)?.name };
});
const settled = async (left, right, why) => {
  await page.waitForTimeout(1200);
  const now = await see();
  assert.deepEqual([now.moving.length, now.left, now.right], [0, left, right], why);
};
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 4, `${why}：${a} 应接近 ${b}`);

await open('t10');
const box = await page.getByTestId('v3-book').boundingBox();
const y = box.y + 400, R = box.x + box.width - 60, L = box.x + 60;
await settled('本0-4', '本1-0', '起始');

await page.evaluate(() => {
  window.changed = 0;
  new MutationObserver(list => { window.changed += list.length; }).observe(document.querySelector('[data-testid=v3-main]'), { childList: true, subtree: true });
});
await page.mouse.move(R, y);
await page.mouse.down();
await page.mouse.move(R - 10, y);
await page.mouse.move(R - 260, y, { steps: 8 });
near((await see()).moving[0].angle, -58, '拖半页');
await page.mouse.move(R - 700, y, { steps: 10 });
let now = await see();
near(now.moving[0].angle, 72, '拖过中线露出背面');
assert.equal(now.moving[0].back, true);
await page.mouse.move(R - 120, y, { steps: 10 });
await page.waitForTimeout(120);
assert.equal(await page.evaluate(() => window.changed), 0, '拖动中不能增删任何节点');
await page.mouse.up();
await settled('本0-4', '本1-0', '拖回来松手要弹回');

const flick = async (from, dx) => {
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + dx / 2, y, { steps: 3 });
  await page.mouse.move(from + dx, y, { steps: 3 });
  await page.mouse.up();
};
await flick(R, -200);
await page.waitForTimeout(50);
await flick(R, -200);
assert.ok((await see()).moving.length >= 1);
await settled('本1-3', '本1-4', '连着甩两次正好翻两张');
await flick(L, 220);
await settled('本1-1', '本1-2', '往回翻一张');

await flick(R, -200);
await page.waitForTimeout(90);
await page.mouse.move(L + 300, y);
await page.mouse.down();
await page.mouse.move(L + 320, y);
await page.mouse.move(L + 600, y, { steps: 5 });
assert.ok((await see()).moving.length >= 1, '半路能抓住');
await page.waitForTimeout(150);
await page.mouse.move(L + 880, y, { steps: 4 });
await page.mouse.up();
await settled('本1-1', '本1-2', '抓回来放下');

// 从书边起手拖，松手那一下点击不能再多翻一页
await flick(box.x + box.width - 12, -240);
await settled('本1-3', '本1-4', '从书边拖只翻一张');
await page.getByTestId('page-prev').click();
await settled('本1-1', '本1-2', '点左边书口');
await page.getByTestId('page-next').click();
await settled('本1-3', '本1-4', '点右边书口');

await page.mouse.dblclick(R - 200, y);
await page.getByTestId('reader-zoom').waitFor();
await page.waitForTimeout(400);
await page.mouse.move(400, 400);
await page.mouse.down();
await page.mouse.move(1000, 400, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(900);
assert.equal(await page.getByTestId('reader-zoom').count(), 1, '放大时翻页要保持放大');
await page.getByTestId('zoom-exit').click();
await settled('本1-3', '本1-4', '放大时往回翻一页，正好是这一对的左页');

await open('t11');
const seal = await page.getByTestId('seal-one').boundingBox();
await flick(R, -300);
await settled('本0-4', '封页', '没拆的页翻不过去');
await page.mouse.move(seal.x + 40, seal.y + 30);
await page.mouse.down();
await page.waitForTimeout(500);
await page.mouse.up();
await page.waitForTimeout(400);
assert.equal(await page.getByTestId('seal-one').count(), 1, '没按满不能拆');
await page.mouse.down();
await page.waitForTimeout(1000);
await page.mouse.up();
await page.waitForTimeout(1000);
await settled('本0-4', '本1-0', '按满才拆开');

assert.deepEqual(errors, []);
await browser.close();
console.log('翻页检查通过');
