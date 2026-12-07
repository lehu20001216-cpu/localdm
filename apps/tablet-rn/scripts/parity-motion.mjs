// 平板动效取证：用真实操作在 app 里触发场景动效，按 400ms 采 21 帧，
// 再按 motion_audit.py 的平板版式（220px 单格、2 块 × 11 列、上设计下 app）拼成
// parity-out/<id>-motion.png，同时录一段 <id>-motion.mp4。
//
// 用法：先在 apps/tablet-rn 下 `npx expo start --web --port 8090`，然后
//   node scripts/parity-motion.mjs <sceneId> [baseUrl]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');

const scene = process.argv[2];
const base = process.argv[3] ?? 'http://localhost:8090';
if (!scene) throw new Error('用法: node scripts/parity-motion.mjs <sceneId>');

const PARITY = 'D:/2/dev/dm/docs/ui-redesign/parity';
const OUT = join(here, '../../../parity-out');
const FRAMES = join(OUT, '_tmp/frames', scene);
mkdirSync(FRAMES, { recursive: true });
mkdirSync(join(OUT, '_tmp/video'), { recursive: true });

const PORTRAIT = new Set(['t1s2', 't2s1', 't3xs3', 't3s2', 't5s2', 't6s2', 't6s7']);
const [vw, vh] = PORTRAIT.has(scene) ? [820, 1180] : [1180, 820];

// 场景动作小工具：真实点击 / 按住 / 拖拽（全部走 app 的真实手势与事件）
const trigger = (page, action) =>
  page.evaluate((name) => window.__tabletParity?.trigger?.(name), action);

async function holdOn(page, selector, ms) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`hold target missing: ${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

async function dragOn(page, selector, dx, dy, durationMs, steps = 24) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`drag target missing: ${selector}`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(sx + (dx * i) / steps, sy + (dy * i) / steps);
    await page.waitForTimeout(Math.round(durationMs / steps));
  }
  await page.mouse.up();
}

async function dragTo(page, selector, xRatio, durationMs, steps = 24) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`drag target missing: ${selector}`);
  const sx = box.x + box.width * 0.12;
  const sy = box.y + box.height / 2;
  const tx = box.x + box.width * xRatio;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(sx + ((tx - sx) * i) / steps, sy);
    await page.waitForTimeout(Math.round(durationMs / steps));
  }
  await page.mouse.up();
}

const returnToManualTab = async (page) => {
  await page.locator('[data-testid="tab-cards"]').click({ force: true });
  await page.waitForTimeout(260);
  await page.locator('[data-testid="tab-manual"]').click({ force: true });
};

const closeDialog = async (page) => {
  const cancel = page.getByText('取消', { exact: true }).first();
  if (await cancel.count()) await cancel.click({ force: true });
};

const tap = async (page, selector, opts = {}) => {
  const locator = page.locator(selector).first();
  await locator.click({ force: true, ...opts });
};

// 每个场景的「真实操作脚本」：时间点（ms）→ 动作
// 注：动作时间与 frags/*.html 的 scene 时间轴逐条一致（frames/*.png 也按同一 t=0 采样）。
const scripts = {
  sH: async (page, at) => {
    // 同伴胶囊由真实设备列表驱动（500 + i*700ms 自动弹入），开本由真实快照变化触发
    await at(4000, async () => {
      await trigger(page, 'storyReady');
    });
  },
  sK: async (page, at) => {
    // 2200ms 起按住封印页 1.1s（设计稿 hold(seal, 1100)）
    await at(2200, async () => {
      await holdOn(page, '[data-testid="reader-page-seal-3"]', 1500);
    });
  },
  t5s1: async (page, at) => {
    // 首张线索到达（真实快照新增卡），前端按 2500ms 固定节奏落卡
    await at(2500, async () => {
      await trigger(page, 'dropFirst');
    });
  },
  t3xs2: Object.assign(async (page, at) => {
    // 800ms 横滑 4 -> 5
    await at(1600, async () => {
      await dragOn(page, '[data-testid="reader-page-seal-4"]', -520, 0, 690);
    });
    // 2000..3000ms 按住刻度条拖到第 9 页
    await at(2800, async () => {
      await dragTo(page, '[data-testid="manual-tickbar"]', 0.78, 1000);
    });
    // 4000ms 切到真相复盘
    await at(4800, async () => {
      await tap(page, '[data-testid="reader-manual-seg-truth"]');
    });
    // 5500ms 切回流程手册
    await at(6300, async () => {
      await tap(page, '[data-testid="reader-manual-seg-public"]');
    });
  }, { pre: returnToManualTab }),
  t3xs3: Object.assign(async (page, at) => {
    await at(1400, async () => {
      await dragOn(page, '[data-testid="reader-page-seal-4"]', -420, 0, 620);
    });
    await at(2600, async () => {
      await dragTo(page, '[data-testid="manual-tickbar"]', 0.66, 1000);
    });
    await at(4600, async () => {
      await tap(page, '[data-testid="reader-manual-seg-truth"]');
    });
    await at(6000, async () => {
      await tap(page, '[data-testid="reader-manual-seg-public"]');
    });
  }, { pre: returnToManualTab }),
  t7s1: async (page, at) => {
    // 200ms 点环节胶囊开面板
    await at(1000, async () => {
      await tap(page, '[data-testid="phase-pill-btn"]');
    });
    // 2000ms 选第二位候选人
    await at(2000, async () => {
      await tap(page, '[data-testid="vote-cand-role-2"]');
    });
    // 3000ms 按住投出 1s（设计稿 hold(cast, 1000)）
    await at(3000, async () => {
      await holdOn(page, '[data-testid="vote-cast-btn"]', 1050);
    });
  },
  t7s2: async (page, at) => {
    await at(350, async () => {
      await tap(page, '[data-testid="phase-pill-btn"]');
    });
    // 1500ms 点「发材料」走行内进度
    await at(1500, async () => {
      await tap(page, '[data-testid="phase-ctrl-ReleaseMaterials"]');
    });
    // 2700ms 按住「退回上一环」到一半松手（设计稿 hold 1200ms，半程退回）
    await at(3500, async () => {
      await holdOn(page, '[data-testid="phase-ctrl-RevertPhase"]', 600);
    });
  },
  t7s5: async (page, at) => {
    // 面板初始即为打开态（真实快照里的 admin 场控），三种确认都在面板内
    // 1400ms 推进环节：行内细线连环轻确认（单击即确认）
    await at(1400, async () => {
      await tap(page, '[data-testid="phase-ctrl-Advance"]');
    });
    await at(1520, async () => {
      await tap(page, '[data-testid="t7-ok-next"]');
    });
    await at(2000, async () => {
      await closeDialog(page);
    });
    // 1800ms 切到公开真相（warn 按住确认），2600ms 起按住 1s
    await at(2600, async () => {
      await tap(page, '[data-testid="phase-ctrl-Reveal"]');
    });
    await at(3400, async () => {
      await holdOn(page, '[data-testid="t7-ok-truth"]', 1050);
    });
    await at(4700, async () => {
      await closeDialog(page);
    });
    // 4500ms 暂停 / 继续轻量切换，5500ms 单击
    await at(5300, async () => {
      await tap(page, '[data-testid="phase-ctrl-PauseResume"]');
    });
    await at(6300, async () => {
      await tap(page, '[data-testid="t7-ok-pause"]');
    });
  },
  sM: async (page, at) => {
    // 设计稿 sM：900ms 选去向，1700 + i*260ms 逐格敲 4 位暗号（500ms 后掩码），3200ms 私密提交
    await at(900, async () => {
      await page.getByText('查书房', { exact: true }).first().click({ force: true });
    });
    const code = ['2', '7', '4', '1'];
    for (let i = 0; i < code.length; i += 1) {
      await at(1700 + i * 260, async () => {
        await tap(page, '[aria-label="输入密码"]');
        await page.keyboard.type(code[i]);
      });
    }
    await at(3200, async () => {
      await tap(page, '[data-testid="secret-submit-btn"]');
    });
    await at(4600, async () => trigger(page, 'ring:4'));
    await at(5500, async () => trigger(page, 'ring:5'));
    await at(6400, async () => trigger(page, 'ring:6'));
  },
  t7s6: async (page, at) => {
    // 600ms 聚焦输入区，900ms 起逐字实打（设计稿 900 + i*95ms）
    await at(600, async () => {
      await tap(page, '[aria-label="秘密回答"]');
    });
    const sample = '在钟楼二层的窗台上，表链压着半张车票。';
    for (let i = 0; i < sample.length; i += 1) {
      await at(900 + i * 95, async () => {
        await page.keyboard.type(sample[i]);
      });
    }
    // 3200ms 提交（设计稿 at(3200, submit)），随后进度环 3 -> 4 -> 5 -> 6
    await at(3200, async () => {
      await tap(page, '[data-testid="secret-submit-btn"]');
    });
    await at(4300, async () => trigger(page, 'ring:4'));
    await at(5200, async () => trigger(page, 'ring:5'));
    await at(6100, async () => trigger(page, 'ring:6'));
  },
  t6s1: async (page, at) => {
    // 1000ms 切「全体」（设计稿 1000ms）
    await at(1000, async () => {
      await tap(page, '[data-testid="talk-scope-all"]');
    });
    // 1400ms 建议条上浮，2500ms 点「确认执行」（真实 ui.hint 推导）
    await at(2500, async () => {
      await tap(page, '[data-testid="proposal-confirm-btn"]');
    });
  },
  t6s2: async (page, at) => {
    // 2000ms 展开扇形线索（设计稿 hover/click 展开），3100ms 合拢
    await at(2000, async () => {
      await page.locator('[data-testid="chat-fan-stack"]').first().hover();
    });
    await at(3100, async () => {
      await page.mouse.move(4, 4);
    });
  },
};

const action = scripts[scene];
if (!action) throw new Error(`场景 ${scene} 还没有真实操作脚本`);

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});
const context = await browser.newContext({
  viewport: { width: vw, height: vh },
  deviceScaleFactor: 1,
  recordVideo: { dir: join(OUT, '_tmp/video'), size: { width: vw, height: vh } },
});
const page = await context.newPage();
await page.goto(`${base}/?parity=${scene}&theme=dark`, { waitUntil: 'load', timeout: 180000 });
await page.waitForTimeout(4000);

// 采集前预热（可选）：t3x 手册场景先离开再回到「手册」，让开场发牌弹入落在第 0 帧
if (scripts[scene]?.pre) await scripts[scene].pre(page);

const t0 = Date.now();
let pending = Promise.resolve();
// 动作按绝对时间对齐 t0：真正执行时才计算还需等多久，长动作（拖动/按住）不会把后续动作往后推。
const at = (ms, fn) => {
  pending = pending.then(async () => {
    const wait = Math.max(0, ms - (Date.now() - t0));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await fn();
  });
  return pending;
};

const shots = [];
for (let i = 0; i < 21; i += 1) {
  const ms = i * 400;
  const wait = Math.max(0, ms - (Date.now() - t0));
  await page.waitForTimeout(wait);
  const path = join(FRAMES, `app-${String(ms).padStart(4, '0')}.png`);
  await page.screenshot({ path });
  shots.push({ ms, path });
  if (i === 0) void action(page, at);
}
await pending.catch(() => {});
await browser.close();

// 拼成 motion_audit 能解析的版式（与 t3xs1 相同）
const tiles = await Promise.all(shots.map(async ({ path }) => {
  const { PNG: P } = require('pngjs');
  const src = P.sync.read(require('node:fs').readFileSync(path));
  return src;
}));
const tw = 220;
const th = Math.round((tw * vh) / vw);
const block = 30 + 2 * th + 15;
const width = 2516;
const height = 2 * block + 40;
const sheet = new PNG({ width, height });
sheet.data.fill(18);
const blit = (src, x, y, w, h) => {
  for (let yy = 0; yy < h; yy += 1) {
    const sy = Math.min(src.height - 1, Math.floor((yy * src.height) / h));
    for (let xx = 0; xx < w; xx += 1) {
      const sx = Math.min(src.width - 1, Math.floor((xx * src.width) / w));
      const si = (sy * src.width + sx) * 4;
      const di = ((y + yy) * width + (x + xx)) * 4;
      sheet.data[di] = src.data[si];
      sheet.data[di + 1] = src.data[si + 1];
      sheet.data[di + 2] = src.data[si + 2];
      sheet.data[di + 3] = 255;
    }
  }
};
const designPath = (ms) => `${PARITY}/frames/${scene}/night-${String(ms).padStart(4, '0')}.png`;
for (let i = 0; i < 21; i += 1) {
  const ms = i * 400;
  const b = i < 11 ? 0 : 1;
  const k = i < 11 ? i : i - 11;
  const x = 8 + 228 * k;
  const y = b * block + 30;
  const design = PNG.sync.read(require('node:fs').readFileSync(designPath(ms)));
  blit(design, x, y, tw, th);
  blit(tiles[i], x, y + th + 10, tw, th);
}
require('node:fs').writeFileSync(join(OUT, `${scene}-motion.png`), PNG.sync.write(sheet));

const video = await page.video?.()?.path?.();
if (video) {
  require('node:fs').copyFileSync(video, join(OUT, `${scene}-motion.mp4`));
}
console.log('done', scene, `${scene}-motion.png`);
