// 动效读数取证：把 expo web 里 `document.getAnimations()` 的 CSS 动画（关键帧、时长、延迟、
// 缓动、迭代数、方向、fill）落成 JSON，用来核对「设计稿 @keyframes 真的按原文下发」。
//
// 用法（app 侧 `npx expo start --web --port 8095`）：
//   node scripts/r7-motion-probe.mjs [base] (--all | <scene...>)
// 产物：docs/shots/r7/motion/probe-<scene>.json
// 说明：按入场过程（300ms / 1200ms）+ 台账交互动作（点击/输入/长按/重连）采样，
//       同一帧内可能正在跑多个一次性短动画，因此在动作后分多个时间点采样并合并去重。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');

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
const useAll = rawArgs.includes('--all');
const posArgs = rawArgs.filter((a) => !a.startsWith('--'));
const base = posArgs[0]?.startsWith('http') ? posArgs[0] : 'http://localhost:8095';
const sceneArgs = posArgs[0]?.startsWith('http') ? posArgs.slice(1) : posArgs;
const scenes = useAll ? ALL_SCENES : sceneArgs;
if (!scenes.length) throw new Error('用法: node scripts/r7-motion-probe.mjs <base> (--all | <scene...>)');

const out = join(here, '../docs/shots/r7/motion');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});

const readAnimations = (page) =>
  page.evaluate(() =>
    document.getAnimations().map((animation) => {
      const timing = animation.effect?.getComputedTiming?.() ?? {};
      const frames = (animation.effect?.getKeyframes?.() ?? []).map((frame) => {
        const style = { ...frame };
        delete style.offset;
        delete style.computedOffset;
        delete style.easing;
        delete style.composite;
        return { offset: frame.computedOffset, easing: frame.easing, style };
      });
      return {
        kind: animation.animationName ? 'CSSAnimation' : animation.transitionProperty ? 'CSSTransition' : 'other',
        name: animation.animationName ?? null,
        property: animation.transitionProperty ?? null,
        duration: timing.duration ?? null,
        delay: timing.delay ?? null,
        easing: timing.easing ?? null,
        iterations: timing.iterations ?? null,
        direction: timing.direction ?? null,
        fill: timing.fill ?? null,
        keyframes: frames,
      };
    }),
  );

// 按台账 ledger/<scene>.json 驱动真实交互（点击/输入/长按/触发），抓齐交互态动效
const SCENE_DRIVERS = {
  sG: async (page) => {
    const samples = [];
    await page.evaluate(() => window.__tabletParity?.trigger?.('pushCards'));
    for (const ms of [120, 350, 750]) {
      await page.waitForTimeout(ms === 120 ? 120 : ms === 350 ? 230 : 400);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  sL: async (page) => {
    const samples = [];
    await page.getByText('推进', { exact: true }).first().click();
    for (const dt of [800, 200]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  sM: async (page) => {
    const samples = [];
    await page.getByText('查书房', { exact: false }).first().click();
    await page.waitForTimeout(80);
    await page.getByTestId('secret-code').click();
    for (const ch of ['2', '7', '4', '1']) {
      await page.keyboard.type(ch);
      await page.waitForTimeout(90);
      samples.push(...(await readAnimations(page)));
    }
    await page.getByTestId('secret-submit-btn').click();
    for (const dt of [80, 200, 400]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t1s1: async (page) => {
    await page.getByTestId('connect-vf-demo-scan').click();
    await page.waitForTimeout(150);
    return readAnimations(page);
  },
  t1s2: async (page) => {
    await page.getByTestId('connect-vf-demo-scan').click();
    await page.waitForTimeout(150);
    return readAnimations(page);
  },
  t1s4: async (page) => {
    const btn = page.getByText('按住选定，开始选角', { exact: false }).first();
    const box = await btn.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(1050);
      await page.mouse.up();
      await page.waitForTimeout(950);
    }
    return readAnimations(page);
  },
  t1s5: async (page) => {
    await page.getByText('刷新', { exact: false }).first().click();
    await page.waitForTimeout(120);
    return readAnimations(page);
  },
  t2s3: async (page) => {
    await page.evaluate(() => {
      window.__tabletShowcase?.applyDownloadShowcase?.('done');
      window.__tabletShowcase?.notify?.();
    });
    await page.waitForTimeout(200);
    return readAnimations(page);
  },
  t3xs1: async (page) => {
    await page.evaluate(() => window.__tabletBookDebug?.setSpread?.(true));
    await page.waitForTimeout(200);
    return readAnimations(page);
  },
  t3s7: async (page) => {
    const samples = [];
    await page.evaluate(() => window.__tabletParity?.trigger?.('reconnect'));
    for (const dt of [150, 250, 1200]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t4s3: async (page) => {
    const samples = [];
    const noteBox = page.locator('input, textarea').first();
    await noteBox.click();
    await noteBox.fill('管家八点半还在书房门口。');
    await page.waitForTimeout(60);
    await page.getByText('记下', { exact: false }).first().click();
    await page.waitForTimeout(150);
    samples.push(...(await readAnimations(page)));
    await page.evaluate(() => window.__tabletParity?.trigger?.('noteFlow'));
    await page.waitForTimeout(2450);
    samples.push(...(await readAnimations(page)));
    return samples;
  },
  t5s1: async (page) => {
    const samples = [];
    await page.evaluate(() => window.__tabletParity?.trigger?.('dropFirst'));
    for (const dt of [150, 600, 750, 450]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t5s5: async (page) => {
    // t5pulse（750ms）在网格点卡打开 FocusSlot 时触发
    const samples = [];
    await page.locator('[aria-label="网格总览"]').first().click();
    await page.waitForTimeout(300);
    await page.mouse.click(220, 340);
    for (const dt of [120, 250]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t6s1: async (page) => {
    const samples = [];
    await page.getByText('推进', { exact: true }).first().click();
    for (const dt of [800, 200]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t6s3: async (page) => {
    const btn = page.locator('[aria-label="播放这段音频"]').first();
    await btn.click({ timeout: 5000 });
    await page.waitForTimeout(180);
    return readAnimations(page);
  },
  t6s5: async (page) => {
    const samples = [];
    await page.locator('[aria-label="更多操作"]').first().click();
    await page.waitForTimeout(150);
    await page.locator('[aria-label="引用线索"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[aria-label="引用 书房记事"]').first().click();
    await page.waitForTimeout(80);
    await page.locator('[aria-label="引用 窗台水迹"]').first().click();
    await page.waitForTimeout(80);
    await page.getByTestId('clue-picker-confirm').click();
    for (const dt of [150, 350, 250]) {
      await page.waitForTimeout(dt);
      samples.push(...(await readAnimations(page)));
    }
    return samples;
  },
  t6s8: async (page) => {
    await page.evaluate(() => window.__tabletParity?.trigger?.('reconnect'));
    await page.waitForTimeout(150);
    return readAnimations(page);
  },
  t7s1: async (page) => {
    await page.getByText('第一轮搜证', { exact: false }).first().click();
    await page.waitForTimeout(300);
    await page.getByText('匿名投票', { exact: false }).first().click();
    await page.waitForTimeout(200);
    await page.getByText('合成角色 1', { exact: false }).first().click();
    await page.waitForTimeout(150);
    const cast = page.getByText('按住投出', { exact: false }).first();
    const box = await cast.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(1150);
      await page.mouse.up();
    }
    await page.waitForTimeout(150);
    return readAnimations(page);
  },
  t7s4: async (page) => {
    await page.getByText('第一轮搜证', { exact: false }).first().click();
    await page.waitForTimeout(200);
    return readAnimations(page);
  },
  t7s5: async (page) => {
    await page.getByText('暂停 / 继续', { exact: false }).first().click();
    await page.waitForTimeout(150);
    return readAnimations(page);
  },
};

const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });

for (const scene of scenes) {
  const result = {};
  const isPortrait = scene === 't1s2' || scene === 't3s2';
  await page.setViewportSize(isPortrait ? { width: 820, height: 1180 } : { width: 1180, height: 820 });

  for (const [theme, qTheme] of [['night', 'dark'], ['day', 'light']]) {
    await page.goto(`${base}/?parity=${scene}&theme=${qTheme}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
    await page.waitForTimeout(300);
    const early = await readAnimations(page);
    await page.waitForTimeout(900);
    const late = await readAnimations(page);

    let triggered = [];
    const fn = SCENE_DRIVERS[scene];
    if (fn) {
      try {
        triggered = await fn(page);
      } catch (e) {
        console.log(`  [${scene}-${theme}] 交互驱动异常:`, e?.message?.split('\n')[0]);
      }
    }

    result[theme] = { early, late, ...(triggered.length ? { triggered } : {}) };
    const names = [...new Set([...early, ...late, ...triggered].map((a) => a.name ?? a.property))];
    console.log(`${scene}-${theme}: ${early.length}/${late.length}/${triggered.length} → ${names.join(', ')}`);
  }
  writeFileSync(join(out, `probe-${scene}.json`), JSON.stringify(result, null, 2), 'utf8');
}
await browser.close();
