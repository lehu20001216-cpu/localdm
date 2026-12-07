// 第七轮平板验收取证：expo web 下按场景截夜/日两张图、遮文字（设计稿与 app 文字框并集）后与黄金母本逐像素比、出热力图，
// 同时把 `document.getAnimations()` 的读数（名字/时长/缓动/迭代/方向/fill/关键帧文本）落成 JSON。
//
// 口径对齐 `docs/ui-redesign/parity/tools/r7/static-diff.mjs`：
//   - 遮罩取设计稿与 app 两侧终态文字矩形的并集（pad=1, 涂白）
//   - pixelmatch(threshold: 0.1, includeAA: false, diffMask: true)
//   - 热力图：底图浅灰阶 + 差异像素洋红 [214, 40, 96, 255]
//   - summary.json 报出遮罩矩形数与遮罩面积百分比 unionAreaPct
//
// 用法（先在 apps/tablet-rn 下起 `npx expo start --web --port 8095`）：
//   node scripts/r7-shots.mjs [base] [--refresh-design] <scene> [scene...]
//   node scripts/r7-shots.mjs http://localhost:8095 --all
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const pixelmatchModule = require('pixelmatch');
const pixelmatch = pixelmatchModule.default ?? pixelmatchModule;

const BASELINE = 'D:/2/dev/dm/docs/ui-redesign/parity/baseline';
const DESIGN_HTML = 'D:/2/dev/dm/docs/ui-redesign/LocalDM-界面改造-PC与平板.html';
const LEDGER_DIR = 'D:/2/dev/dm/docs/ui-redesign/parity/ledger';

const ALL_SCENES = [
  'sH', 'sF', 'sG', 'sK', 'sL', 'sM',
  't1s1', 't1s2', 't1s3', 't1s4', 't1s5',
  't2s1', 't2s2', 't2s3', 't2s4', 't2s5',
  't3xs1', 't3xs2', 't3xs3', 't3s2', 't3s5', 't3s6', 't3s7',
  't4s1', 't4s2', 't4s3', 't4s4',
  't5s1', 't5s2', 't5s3', 't5s4', 't5s5', 't5s6',
  't6s1', 't6s2', 't6s3', 't6s4', 't6s5', 't6s6', 't6s7', 't6s8',
  't7s1', 't7s2', 't7s3', 't7s4', 't7s5', 't7s6',
];

const rawArgs = process.argv.slice(2);
const refreshDesign = rawArgs.includes('--refresh-design');
const useAll = rawArgs.includes('--all');
const posArgs = rawArgs.filter((a) => !a.startsWith('--'));
const base = posArgs[0]?.startsWith('http') ? posArgs[0] : 'http://localhost:8095';
const sceneArgs = posArgs[0]?.startsWith('http') ? posArgs.slice(1) : posArgs;
const scenes = useAll ? ALL_SCENES : sceneArgs;
if (!scenes.length) throw new Error('用法: node scripts/r7-shots.mjs [base] [--refresh-design] (--all | <scene...>)');

// 少数场景的母本落在「同一次操作之后」的帧（例如 t7s5 的分段器停在暂停态），
// 为了和母本比同一时刻，截图前按设计稿驱动脚本的同一动作点一次。
const ACTIONS = {
  sF: [['按住文本', '按住认领']],
  sG: [['触发', 'pushCards'], ['等待', 3100]],
  t2s1: [['按住文本', '按住认领']],
  t1s1: [['点击文本', '输入地址'], ['填输入', '192|168|1|20|5188'], ['点击文本', '连接']],
  t1s2: [['点击文本', '输入地址'], ['填输入', '192|168|1|20|5188'], ['点击文本', '连接']],
  t1s4: [['按住文本', '按住选定，开始选角']],
  t5s3: [['点击标签', '网格总览']],
  t5s4: [['点击标签', '网格总览']],
  t5s6: [['点击标签', '翻面'], ['点击标签', '放大']],
  t7s1: [['点击文本', '合成角色 2'], ['按住文本', '按住投出', 1300]],
  t7s3: [['点击文本', '管理员']],
  t7s5: [['点击文本', '暂停 / 继续'], ['点击文本', '暂停本局']],
};

const out = join(here, '../docs/shots/r7');
mkdirSync(out, { recursive: true });
mkdirSync(join(out, 'diff'), { recursive: true });
mkdirSync(join(out, 'motion'), { recursive: true });

const designRectsCachePath = join(out, 'design-text-rects.json');
let designRectsCache = {};
if (!refreshDesign && existsSync(designRectsCachePath)) {
  try {
    designRectsCache = JSON.parse(readFileSync(designRectsCachePath, 'utf8'));
  } catch {
    designRectsCache = {};
  }
}

function collectTextRectsInPage(rootSelector, clipBox = null) {
  const root = rootSelector ? document.querySelector(rootSelector) : (document.querySelector('#root') || document.body);
  if (!root) return [];
  const frameRect = clipBox ? root.closest('.frame')?.getBoundingClientRect() : null;
  const ox = frameRect ? frameRect.left : 0;
  const oy = frameRect ? frameRect.top : 0;
  const sx = frameRect && clipBox ? clipBox.w / frameRect.width : 1;
  const sy = frameRect && clipBox ? clipBox.h / frameRect.height : 1;
  const maxW = clipBox ? clipBox.w : window.innerWidth;
  const maxH = clipBox ? clipBox.h : window.innerHeight;

  const rects = [];
  const pushRect = (r) => {
    if (r.width < 1 || r.height < 1) return;
    const x = (r.x - ox) * sx;
    const y = (r.y - oy) * sy;
    const w = r.width * sx;
    const h = r.height * sy;
    if (x + w <= 0 || y + h <= 0 || x >= maxW || y >= maxH) return;
    rects.push({ x, y, w, h });
  };

  const isVisible = (el) => {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const st = getComputedStyle(cur);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      if (cur === root) break;
      cur = cur.parentElement;
    }
    return true;
  };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.textContent;
    if (!text || !text.trim()) continue;
    if (node.parentElement && !isVisible(node.parentElement)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) pushRect(r);
  }
  for (const el of root.querySelectorAll('input,textarea,[contenteditable="true"]')) {
    if (!isVisible(el)) continue;
    pushRect(el.getBoundingClientRect());
  }
  return rects;
}

function designSettleMs(scene) {
  try {
    const ledger = JSON.parse(readFileSync(join(LEDGER_DIR, `${scene}.json`), 'utf8'));
    let maxMs = 0;
    for (const a of ledger.animations ?? []) {
      const end = (a.onsetMs ?? 0) + (a.delay ?? 0) + (a.duration ?? 0);
      if (Number.isFinite(end) && end > maxMs) maxMs = end;
    }
    return Math.min(8500, Math.max(2500, maxMs + 600));
  } catch {
    return 3500;
  }
}

function paintRects(png, rects, { pad = 1, color = [255, 255, 255, 255] } = {}) {
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x) - pad);
    const y0 = Math.max(0, Math.floor(r.y) - pad);
    const x1 = Math.min(png.width, Math.ceil(r.x + r.w) + pad);
    const y1 = Math.min(png.height, Math.ceil(r.y + r.h) + pad);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        png.data.set(color, (y * png.width + x) * 4);
      }
    }
  }
  return png;
}

function maskArea(rects, width, height) {
  const grid = new Uint8Array(width * height);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x) - 1);
    const y0 = Math.max(0, Math.floor(r.y) - 1);
    const x1 = Math.min(width, Math.ceil(r.x + r.w) + 1);
    const y1 = Math.min(height, Math.ceil(r.y + r.h) + 1);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) grid[y * width + x] = 1;
    }
  }
  let area = 0;
  for (let i = 0; i < grid.length; i++) area += grid[i];
  return +((area / (width * height)) * 100).toFixed(2);
}

function heatmapPng(baseImg, diffOut, width, height) {
  const heat = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    const s = i * 4;
    const lum = Math.round(0.299 * baseImg.data[s] + 0.587 * baseImg.data[s + 1] + 0.114 * baseImg.data[s + 2]);
    const gray = 235 - Math.round((235 - lum) * 0.35);
    const isDiff = diffOut.data[s + 3] > 0;
    const px = isDiff ? [214, 40, 96, 255] : [gray, gray, gray, 255];
    heat.data.set(px, s);
  }
  return heat;
}

function clonePng(src) {
  const copy = new PNG({ width: src.width, height: src.height });
  src.data.copy(copy.data);
  return copy;
}

function diffCount(actualPath, baselinePath, heatPath, dRects, aRects) {
  const actualRaw = PNG.sync.read(readFileSync(actualPath));
  const expectRaw = PNG.sync.read(readFileSync(baselinePath));
  if (actualRaw.width !== expectRaw.width || actualRaw.height !== expectRaw.height) {
    return { error: `size ${actualRaw.width}x${actualRaw.height} vs ${expectRaw.width}x${expectRaw.height}` };
  }
  const { width, height } = actualRaw;
  const unionRects = [...dRects, ...aRects];
  const actual = paintRects(clonePng(actualRaw), unionRects);
  const expect = paintRects(clonePng(expectRaw), unionRects);

  const diffOut = new PNG({ width, height });
  const pixels = pixelmatch(actual.data, expect.data, diffOut.data, width, height, {
    threshold: 0.1,
    includeAA: false,
    diffMask: true,
  });
  const heat = heatmapPng(expect, diffOut, width, height);
  writeFileSync(heatPath, PNG.sync.write(heat));
  return {
    pixels,
    ratio: +((pixels / (width * height)) * 100).toFixed(3),
    width,
    height,
    textMask: {
      designRects: dRects.length,
      appRects: aRects.length,
      unionRects: unionRects.length,
      unionAreaPct: maskArea(unionRects, width, height),
      designOnlyAreaPct: maskArea(dRects, width, height),
      appOnlyAreaPct: maskArea(aRects, width, height),
    },
  };
}

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});

// 1) 若设计稿文字框缓存缺失或指定 --refresh-design，从设计稿 HTML 一次性采集缺失场景的 textRects
const missingDesign = scenes.filter(
  (s) => refreshDesign || !designRectsCache[`${s}-night`] || !designRectsCache[`${s}-day`],
);
if (missingDesign.length) {
  console.log(`正在从设计稿采集 ${missingDesign.length} 个场景的文字遮罩框...`);
  const dPage = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
  await dPage.emulateMedia({ reducedMotion: 'no-preference' });
  await dPage.goto('file:///' + DESIGN_HTML.replace(/\\/g, '/'), { waitUntil: 'load', timeout: 180000 });
  await dPage.addStyleTag({
    content: '.cols>.col:first-child,.lab,.notes{display:none!important}.cols{display:block!important}',
  });
  await dPage.evaluate(() => document.fonts.ready);
  await dPage.waitForTimeout(300);

  for (const scene of missingDesign) {
    const baselineNight = join(BASELINE, `${scene}-night.png`);
    let size = { w: 1180, h: 820 };
    try {
      const png = PNG.sync.read(readFileSync(baselineNight));
      size = { w: png.width, h: png.height };
    } catch {}
    const waitMs = designSettleMs(scene);

    for (const theme of ['night', 'day']) {
      await dPage.evaluate((t) => {
        document.documentElement.dataset.scene = t;
        for (const img of document.querySelectorAll('img[data-night]')) {
          img.src = img.dataset[t === 'day' ? 'day' : 'night'];
        }
      }, theme);
      await dPage.waitForTimeout(60);
      await dPage.evaluate((sid) => {
        const root = document.getElementById(sid);
        const sec = root.closest('section');
        root.scrollIntoView({ block: 'center', behavior: 'instant' });
        sec.querySelector('.replay')?.click();
      }, scene);
      await dPage.waitForTimeout(waitMs);
      const rects = await dPage.evaluate(
        ({ sel, clip, fnSrc }) => {
          const fn = new Function('return (' + fnSrc + ')')();
          return fn(sel, clip);
        },
        { sel: `#${scene}`, clip: size, fnSrc: collectTextRectsInPage.toString() },
      );
      designRectsCache[`${scene}-${theme}`] = rects;
    }
    writeFileSync(designRectsCachePath, JSON.stringify(designRectsCache), 'utf8');
    console.log(`design-rects ${scene}: night=${designRectsCache[`${scene}-night`].length}, day=${designRectsCache[`${scene}-day`].length}`);
  }
  await dPage.close();
}

// 2) 采集 app 侧截图、文字框、动画读数，并与母本做文字并集遮罩比对
//    每个 <scene>-<theme> 写独立 JSON，避免多进程并发覆盖；结束时读取全部独立文件合并生成 summary.json。
const diffDir = join(out, 'diff');
const summaryPath = join(diffDir, 'summary.json');

function rebuildSummary() {
  const merged = {};
  for (const s of ALL_SCENES) {
    for (const t of ['night', 'day']) {
      const p = join(diffDir, `${s}-${t}.json`);
      if (!existsSync(p)) continue;
      try {
        merged[`${s}-${t}`] = JSON.parse(readFileSync(p, 'utf8'));
      } catch {}
    }
  }
  const tmpPath = `${summaryPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(merged, null, 2), 'utf8');
  renameSync(tmpPath, summaryPath);
}

for (const scene of scenes) {
  const baselineNight = join(BASELINE, `${scene}-night.png`);
  let viewport = { width: 1180, height: 820 };
  try {
    const png = PNG.sync.read(readFileSync(baselineNight));
    viewport = { width: png.width, height: png.height };
  } catch {}
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  for (const [theme, qTheme] of [['night', 'dark'], ['day', 'light']]) {
    await page.goto(`${base}/?parity=${scene}&settled=1&theme=${qTheme}`, {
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
        for (let i = 0; i < parts.length; i++) {
          await inputs.nth(i).fill(parts[i]);
        }
        await page.waitForTimeout(200);
      } else if (kind === '按住文本') {
        const btn = page.getByText(value, { exact: false }).first();
        const box = await btn.boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          // 部分长按阈值（如 t7s1 投票 1020ms）离默认 1050ms 太近，场景可传第三项自定义按住时长
          await page.waitForTimeout(holdMs ?? 1050);
          await page.mouse.up();
          await page.waitForTimeout(1400);
        }
      } else if (kind === '触发') {
        // 走 `window.__tabletParity.trigger`，与动效脚本同一条真实驱动入口
        await page.evaluate((name) => window.__tabletParity?.trigger?.(name), value);
        await page.waitForTimeout(300);
      } else if (kind === '等待') {
        await page.waitForTimeout(Number(value));
      }
    }
    const shot = join(out, `${scene}-${theme}.png`);
    await page.screenshot({ path: shot });

    const aRects = await page.evaluate(
      ({ fnSrc }) => {
        const fn = new Function('return (' + fnSrc + ')')();
        return fn(null, null);
      },
      { fnSrc: collectTextRectsInPage.toString() },
    );
    const dRects = designRectsCache[`${scene}-${theme}`] ?? [];

    const animations = await page.evaluate(() =>
      document.getAnimations().map((a) => {
        const timing = a.effect?.getComputedTiming?.() ?? {};
        const frames = a.effect?.getKeyframes?.() ?? [];
        return {
          kind: a.constructor?.name ?? '',
          name: a.animationName ?? null,
          property: a.transitionProperty ?? null,
          duration: timing.duration ?? null,
          delay: timing.delay ?? null,
          easing: timing.easing ?? null,
          iterations: timing.iterations ?? null,
          direction: timing.direction ?? null,
          fill: timing.fill ?? null,
          keyframes: frames.map((f) => {
            const copy = { ...f };
            delete copy.offset;
            delete copy.computedOffset;
            delete copy.easing;
            delete copy.composite;
            return { offset: f.computedOffset, easing: f.easing, style: copy };
          }),
        };
      }),
    );
    writeFileSync(
      join(out, 'motion', `${scene}-${theme}.json`),
      JSON.stringify({ scene, theme, animations }, null, 2),
      'utf8',
    );

    const baseline = join(BASELINE, `${scene}-${theme}.png`);
    let entry;
    try {
      entry = diffCount(shot, baseline, join(out, 'diff', `${scene}-${theme}-heat.png`), dRects, aRects);
    } catch (e) {
      entry = { error: e?.message || 'no-baseline' };
    }
    const entryWithTs = { ...entry, updatedAt: new Date().toISOString() };
    const perScenePath = join(diffDir, `${scene}-${theme}.json`);
    const perSceneTmp = `${perScenePath}.${process.pid}.tmp`;
    writeFileSync(perSceneTmp, JSON.stringify(entryWithTs, null, 2), 'utf8');
    renameSync(perSceneTmp, perScenePath);
    console.log(
      `${scene}-${theme}`,
      entry.error ? entry.error : `${entry.ratio.toFixed(2)}% (mask=${entry.textMask.unionAreaPct}%)`,
      `anims=${animations.length}`,
    );
  }
  await page.close();
}
rebuildSummary();
await browser.close();
