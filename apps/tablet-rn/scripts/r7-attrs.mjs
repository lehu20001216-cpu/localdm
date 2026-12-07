// 第七轮属性级取证：把设计稿与 app（?parity=）同场景的「可见盒」都采出来（文字/背景/阴影/圆角/边框/字体），
// 按文本或最近邻配对，只打印差异项，便于把 1px 差落到具体 CSS 属性上。
//
// 用法: node scripts/r7-attrs.mjs <scene> <night|day> [--region=x,y,w,h] [--all]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');

const DESIGN_HTML = 'D:/2/dev/dm/docs/ui-redesign/LocalDM-界面改造-PC与平板.html';
const BASELINE = 'D:/2/dev/dm/docs/ui-redesign/parity/baseline';

const args = process.argv.slice(2);
const scene = args[0];
const theme = args[1] === 'day' ? 'day' : 'night';
const region = args.find((a) => a.startsWith('--region='))?.slice(9).split(',').map(Number) ?? null;
const showAll = args.includes('--all');
if (!scene) throw new Error('用法: node scripts/r7-attrs.mjs <scene> <night|day> [--region=x,y,w,h] [--all]');

const size = (() => {
  try {
    const png = PNG.sync.read(readFileSync(`${BASELINE}/${scene}-night.png`));
    return { width: png.width, height: png.height };
  } catch {
    return { width: 1180, height: 820 };
  }
})();


const ACTIONS = {
  sF: [['按住文本', '按住认领']],
  t2s1: [['按住文本', '按住认领']],
  t1s1: [['点击文本', '输入地址'], ['填输入', '192|168|1|20|5188'], ['点击文本', '连接']],
  t1s2: [['点击文本', '输入地址'], ['填输入', '192|168|1|20|5188'], ['点击文本', '连接']],
  t1s4: [['按住文本', '按住选定，开始选角']],
  t5s3: [['点击标签', '网格总览']],
  t5s4: [['点击标签', '网格总览']],
  t5s6: [['点击标签', '翻面'], ['点击标签', '放大']],
  t7s3: [['点击文本', '管理员']],
  t7s5: [['点击文本', '暂停 / 继续'], ['点击文本', '暂停本局']],
};

const COLLECT = `(rootSel, ox, oy, sx, sy, maxW, maxH, region) => {
  const root = rootSel ? document.querySelector(rootSel) : (document.querySelector('#root') || document.body);
  if (!root) return [];
  const out = [];
  const seen = new Set();
  const push = (el, r) => {
    if (!r || r.width < 1 || r.height < 1) return;
    const x = +((r.left - ox) * sx).toFixed(1);
    const y = +((r.top - oy) * sy).toFixed(1);
    const w = +(r.width * sx).toFixed(1);
    const h = +(r.height * sy).toFixed(1);
    if (x + w < 0 || y + h < 0 || x > maxW || y > maxH) return;
    if (region && (x + w < region[0] || y + h < region[1] || x > region[0] + region[2] || y > region[1] + region[3])) return;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return;
    const text = (el.children.length === 0 ? (el.textContent || '').trim() : '').slice(0, 20);
    const bg = st.backgroundColor;
    const hasBg = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
    const hasShadow = st.boxShadow && st.boxShadow !== 'none';
    const hasBorder = parseFloat(st.borderTopWidth) > 0;
    if (!text && !hasBg && !hasShadow && !hasBorder) return;
    const key = text + '|' + x + '|' + y + '|' + w + '|' + h;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      text, x, y, w, h,
      bg: hasBg ? bg : null,
      shadow: hasShadow ? st.boxShadow : null,
      radius: st.borderTopLeftRadius,
      borderColor: hasBorder ? st.borderTopColor : null,
      borderWidth: hasBorder ? st.borderTopWidth : null,
      color: st.color,
      fontSize: st.fontSize,
      lineHeight: st.lineHeight,
      letterSpacing: st.letterSpacing,
      opacity: st.opacity,
      filter: st.filter && st.filter !== 'none' ? st.filter : null,
      backdrop: st.backdropFilter && st.backdropFilter !== 'none' ? st.backdropFilter : null,
    });
  };
  for (const el of root.querySelectorAll('*')) {
    push(el, el.getBoundingClientRect());
  }
  return out;
}`;

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});

const designRows = (() => null)();
let dRows = [];
let aRows = [];

{
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('file:///' + DESIGN_HTML.replace(/\\/g, '/'), { waitUntil: 'load', timeout: 180000 });
  await page.addStyleTag({ content: '.cols>.col:first-child,.lab,.notes{display:none!important}.cols{display:block!important}' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate((t) => {
    document.documentElement.dataset.scene = t;
    for (const img of document.querySelectorAll('img[data-night]')) img.src = img.dataset[t === 'day' ? 'day' : 'night'];
  }, theme);
  await page.evaluate((sid) => {
    const root = document.getElementById(sid);
    root.scrollIntoView({ block: 'center', behavior: 'instant' });
    root.closest('section').querySelector('.replay')?.click();
  }, scene);
  await page.waitForTimeout(5200);
  dRows = await page.evaluate(
    ({ sel, W, H, fnSrc, region }) => {
      const root = document.querySelector(sel);
      const frame = root.closest('.frame');
      const fr = frame.getBoundingClientRect();
      const s = W / fr.width;
      const fn = new Function('return (' + fnSrc + ')')();
      return fn(sel, fr.left, fr.top, s, s, W, H, region);
    },
    { sel: `#${scene}`, W: size.width, H: size.height, fnSrc: COLLECT, region },
  );
  await page.close();
}

{
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:8095/?parity=${scene}&settled=1&theme=${theme === 'day' ? 'light' : 'dark'}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
  await page.waitForTimeout(2200);
  for (const [kind, value, holdMs] of ACTIONS[scene] ?? []) {
    if (kind === '点击文本') {
      await page.getByText(value, { exact: false }).first().click();
      await page.waitForTimeout(1400);
    } else if (kind === '点击标签') {
      await page.getByLabel(value).first().click();
      await page.waitForTimeout(1400);
    } else if (kind === '填输入') {
      const parts = value.split('|');
      const inputs = page.locator('input');
      for (let i = 0; i < parts.length; i += 1) await inputs.nth(i).fill(parts[i]);
      await page.waitForTimeout(200);
    } else if (kind === '按住文本') {
      const btn = page.getByText(value, { exact: false }).first();
      const box = await btn.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(holdMs ?? 1050);
        await page.mouse.up();
        await page.waitForTimeout(1400);
      }
    }
  }
  await page.waitForTimeout(600);
  aRows = await page.evaluate(
    ({ W, H, fnSrc, region }) => {
      const fn = new Function('return (' + fnSrc + ')')();
      return fn(null, 0, 0, 1, 1, W, H, region);
    },
    { W: size.width, H: size.height, fnSrc: COLLECT, region },
  );
  await page.close();
}
await browser.close();

const fmt = (r) =>
  `${r.text ? `"${r.text}" ` : ''}[${r.x},${r.y} ${r.w}x${r.h}]` +
  `${r.bg ? ` bg=${r.bg}` : ''}${r.radius && r.radius !== '0px' ? ` r=${r.radius}` : ''}` +
  `${r.borderColor ? ` bd=${r.borderWidth} ${r.borderColor}` : ''}` +
  `${r.shadow ? ` sh=${r.shadow}` : ''}${r.filter ? ` fl=${r.filter}` : ''}${r.backdrop ? ` bf=${r.backdrop}` : ''}` +
  `${r.fontSize ? ` f=${r.fontSize}/${r.lineHeight}/${r.letterSpacing} ${r.color}` : ''}`;

// 配对：先按文本唯一匹配，再按 rect 最近邻
const used = new Set();
const pairs = [];
for (const d of dRows) {
  if (!d.text) continue;
  const cands = aRows.filter((a, i) => !used.has(i) && a.text && (a.text === d.text || a.text.includes(d.text) || d.text.includes(a.text)));
  if (!cands.length) continue;
  cands.sort((p, q) => Math.hypot(p.x - d.x, p.y - d.y) - Math.hypot(q.x - d.x, q.y - d.y));
  const idx = aRows.indexOf(cands[0]);
  used.add(idx);
  pairs.push([d, cands[0]]);
}
for (let i = 0; i < dRows.length; i += 1) {
  const d = dRows[i];
  if (d.text) continue;
  const cands = aRows
    .map((a, j) => ({ a, j }))
    .filter(({ a, j }) => !used.has(j) && !a.text && Math.abs(a.w - d.w) < 40 && Math.abs(a.h - d.h) < 40)
    .map(({ a, j }) => ({ a, j, dist: Math.hypot(a.x - d.x, a.y - d.y) }))
    .sort((p, q) => p.dist - q.dist);
  if (cands.length && cands[0].dist < 24) {
    used.add(cands[0].j);
    pairs.push([d, cands[0].a]);
  } else {
    pairs.push([d, null]);
  }
}
const unmatchedApp = aRows.filter((a, i) => !used.has(i));

pairs.sort((p, q) => p[0].y - q[0].y || p[0].x - q[0].x);
console.log(`\n===== ${scene} ${theme} 设计稿=${dRows.length} app=${aRows.length} 配对=${pairs.length} =====`);
for (const [d, a] of pairs) {
  const diffs = [];
  if (!a) {
    console.log(`D  ${fmt(d)}\n   ⟶ app 无对应`);
    continue;
  }
  if (Math.abs(a.x - d.x) >= 1) diffs.push(`x ${d.x}→${a.x}`);
  if (Math.abs(a.y - d.y) >= 1) diffs.push(`y ${d.y}→${a.y}`);
  if (Math.abs(a.w - d.w) >= 1) diffs.push(`w ${d.w}→${a.w}`);
  if (Math.abs(a.h - d.h) >= 1) diffs.push(`h ${d.h}→${a.h}`);
  if ((d.bg || a.bg) && d.bg !== a.bg) diffs.push(`bg ${d.bg}→${a.bg}`);
  if ((d.radius || a.radius) && d.radius !== a.radius) diffs.push(`r ${d.radius}→${a.radius}`);
  if ((d.borderColor || a.borderColor) && d.borderColor !== a.borderColor) diffs.push(`bd ${d.borderColor}→${a.borderColor}`);
  if ((d.shadow || a.shadow) && d.shadow !== a.shadow) diffs.push(`sh ${d.shadow}→${a.shadow}`);
  if ((d.filter || a.filter) && d.filter !== a.filter) diffs.push(`fl ${d.filter}→${a.filter}`);
  if ((d.backdrop || a.backdrop) && d.backdrop !== a.backdrop) diffs.push(`bf ${d.backdrop}→${a.backdrop}`);
  if (d.fontSize && (d.fontSize !== a.fontSize || d.lineHeight !== a.lineHeight || d.letterSpacing !== a.letterSpacing || d.color !== a.color))
    diffs.push(`font ${d.fontSize}/${d.lineHeight}/${d.letterSpacing} ${d.color} → ${a.fontSize}/${a.lineHeight}/${a.letterSpacing} ${a.color}`);
  if (diffs.length || showAll) {
    console.log(`D  ${fmt(d)}`);
    console.log(`A  ${fmt(a)}`);
    if (diffs.length) console.log(`   Δ ${diffs.join(' | ')}`);
    console.log('');
  }
}
if (unmatchedApp.length) {
  console.log(`--- app 独有 ${unmatchedApp.length} 条`);
  for (const a of unmatchedApp.slice(0, 40)) console.log(`A+ ${fmt(a)}`);
}
