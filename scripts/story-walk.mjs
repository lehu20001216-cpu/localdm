// 真实剧本走查：把本机剧本库里的一本复制到隔离目录，真开一局从大厅走到复盘，逐环节截图并查遮挡、出屏和手势。
//   node scripts/story-walk.mjs --story 年轮                 起环境、走完、关环境；有问题退出码 1
//   node scripts/story-walk.mjs --story 年轮 --keep          走完不关，留着人工看
//   node scripts/story-walk.mjs --story 年轮 --up            只起环境
//   node scripts/story-walk.mjs --attach                     用已经起好的环境再走一遍（对局从头开始需重新起）
//   node scripts/story-walk.mjs --check                  这份界面代码是否已走查通过（dev-deploy.ps1 用）
//   --theme dark   夜间主题
// 截图和 report.json 在 .dev-data/walk/<剧本号>/shots（含剧透，不入库）。不调用主持模型，不碰正式数据。
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(repo, 'apps/pc-ui/package.json'))('@playwright/test');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const value = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);

const story = value('story', '年轮');
const theme = value('theme', 'light');
const PORT = { backend: 5388, ws: 5389, vite: 4373, proxy: 8196, expo: 8195 };
const TABLET = `http://127.0.0.1:${PORT.proxy}`;
const PC = `http://127.0.0.1:${PORT.vite}/?pcBridge=ws://127.0.0.1:${PORT.ws}/pc-ws`;
const seat = (n) => ({ device: String.fromCharCode(97 + n).repeat(32), secret: String(n).repeat(64) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));

const live = path.join(process.env.LOCALAPPDATA, 'LocalDm');
const pkgFile = readdirSync(path.join(live, 'packages')).find((f) => /^pkg-\w+-\d+\.json$/.test(f) && readJson(path.join(live, 'packages', f)).Title.includes(story));
if (!pkgFile) throw new Error(`剧本库里没有「${story}」`);
const pkg = readJson(path.join(live, 'packages', pkgFile));
const data = path.join(repo, '.dev-data/walk', pkg.PackageId);
const shots = path.join(data, 'shots');

// 两端界面源码的内容指纹（含未提交改动，不含测试）。
function uiHash() {
  const h = createHash('sha256');
  const ls = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '--', 'apps/pc-ui/src', 'apps/tablet-rn/src', 'apps/tablet-rn/App.tsx'], { cwd: repo, encoding: 'utf8' }).stdout;
  for (const f of ls.split('\n').filter((x) => x && !x.includes('.test.')).sort()) if (existsSync(path.join(repo, f))) h.update(f).update(readFileSync(path.join(repo, f)));
  return h.digest('hex').slice(0, 16);
}
// 放在各工作树共用的 git 目录，和 check.ps1 的通过记号同一处。
const passFile = () => path.join(spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim(), 'check-pass', `walk-${uiHash()}`);
if (flag('check')) {
  const ok = existsSync(passFile());
  console.log(ok ? '这份界面代码已走完真实剧本' : '这份界面代码还没走过真实剧本：node scripts/story-walk.mjs --story 年轮');
  process.exit(ok ? 0 : 1);
}

// ---------- 起环境 ----------
const children = [];
function start(name, cmd, cwd, env = {}) {
  const log = openSync(path.join(data, `${name}.log`), 'w');
  const p = spawn(cmd, { cwd, shell: true, windowsHide: true, detached: true, env: { ...process.env, CI: undefined, ...env }, stdio: ['ignore', log, log] });
  p.unref(); children.push(p);
}
function stopAll() {
  for (const port of Object.values(PORT)) {
    const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout ?? '';
    for (const l of out.split('\n')) if (l.includes(`:${port} `) && l.includes('LISTENING')) spawnSync('taskkill', ['/F', '/T', '/PID', l.trim().split(/\s+/).pop()]);
  }
  for (const p of children) spawnSync('taskkill', ['/F', '/T', '/PID', String(p.pid)]);
}
async function waitHttp(url, seconds, opts) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    try { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(90_000) }); if (r.status < 500) return; } catch { /* 还没起来 */ }
  }
  throw new Error(`${url} ${seconds} 秒内没有就绪，日志在 ${data}`);
}
async function up() {
  stopAll();
  rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  mkdirSync(path.join(data, 'packages'), { recursive: true });
  mkdirSync(path.join(data, 'assets'), { recursive: true });
  for (const f of readdirSync(path.join(live, 'packages'))) if (f.startsWith(pkg.PackageId) && f.endsWith('.json')) cpSync(path.join(live, 'packages', f), path.join(data, 'packages', f));
  const tabletManifestPath = path.join(live, 'assets', `${pkg.PackageId}.tablet.json`);
  const manifest = existsSync(tabletManifestPath) ? readFileSync(tabletManifestPath, 'utf8') : JSON.stringify(pkg.Tablet ?? {});
  const assetFp = pkg.Tablet?.AssetRootFingerprint;
  for (const f of readdirSync(path.join(live, 'assets'), { withFileTypes: true })) {
    if (f.isDirectory() ? f.name === assetFp || manifest.includes(f.name) || JSON.stringify(pkg).includes(f.name) : f.name.startsWith(pkg.PackageId) || f.name === 'card-layouts.json')
      cpSync(path.join(live, 'assets', f.name), path.join(data, 'assets', f.name), { recursive: true });
  }
  const settings = { ...readJson(path.join(live, 'settings.json')), ModelId: 'codex/story-walk-offline', AutoRead: false, ProactiveSpeechEnabled: false, UiScale: 1, LightTheme: theme === 'light' };
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify(settings));
  const hash = (v) => createHash('sha256').update(v).digest('hex').toUpperCase();
  writeFileSync(path.join(data, 'tablet-admins.json'), JSON.stringify({ [hash(`app-${seat(0).device}`)]: hash(seat(0).secret) }));

  console.log('构建电脑端…');
  const proj = path.join(repo, 'src/LocalDm.App');
  const b = spawnSync('dotnet', ['build', proj, '-c', 'Debug', '-p:SkipPcUiBuild=true', '-v', 'q', '--nologo'], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error(`构建失败\n${b.stdout.slice(-2000)}`);
  const binCandidates = [
    process.env.LOCALDM_ARTIFACTS_ROOT ? path.join(process.env.LOCALDM_ARTIFACTS_ROOT, 'bin', 'LocalDm.App', 'debug') : null,
    path.join(repo, 'artifacts', 'bin', 'LocalDm.App', 'debug'),
    path.join(proj, 'bin', 'Debug'),
  ].filter((d) => d && existsSync(d));
  let exe = null;
  for (const bin of binCandidates) {
    if (existsSync(path.join(bin, 'LocalDm.exe'))) { exe = path.join(bin, 'LocalDm.exe'); break; }
    const sub = readdirSync(bin).find((d) => existsSync(path.join(bin, d, 'LocalDm.exe')));
    if (sub) { exe = path.join(bin, sub, 'LocalDm.exe'); break; }
  }
  if (!exe) throw new Error(`未找到 LocalDm.exe，已检查：${binCandidates.join(', ')}`);

  spawnSync('node', ['apps/tablet-rn/scripts/setup-canvaskit.cjs'], { cwd: repo, stdio: 'inherit' });
  start('vite', `npx vite --host 127.0.0.1 --port ${PORT.vite} --strictPort`, path.join(repo, 'apps/pc-ui'));
  start('expo', `npx expo start --web --port ${PORT.expo}`, path.join(repo, 'apps/tablet-rn'), { BROWSER: 'none', EXPO_NO_TELEMETRY: '1' });
  start('proxy', `node scripts/sil-dev-proxy.mjs --port ${PORT.proxy} --backend http://127.0.0.1:${PORT.backend} --expo http://127.0.0.1:${PORT.expo}`, repo);
  await waitHttp(`http://127.0.0.1:${PORT.vite}/`, 60);
  start('app', `"${exe}"`, path.dirname(exe), {
    LOCALDM_DATA_ROOT: data, LOCALDM_TABLET_BIND: '127.0.0.1', LOCALDM_TABLET_PORT: `${PORT.backend}`, LOCALDM_PC_WS_PORT: `${PORT.ws}`,
    LOCALDM_PC_DEV_URL: `http://127.0.0.1:${PORT.vite}/`, LOCALDM_DEV_CORS: '1',
  });
  await waitHttp(`http://127.0.0.1:${PORT.backend}/tablet/identify`, 90);
  await waitHttp(`http://localhost:${PORT.expo}/`, 240);
}

// ---------- 主机接口 ----------
async function api(p, body, n = 0) {
  const r = await fetch(`${TABLET}/tablet/${p}`, {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'X-LocalDm-Device': seat(n).device, 'X-LocalDm-Secret': seat(n).secret, 'Content-Type': 'application/json' },
  });
  const t = await r.text();
  try { return { status: r.status, ...JSON.parse(t || '{}') }; } catch { return { status: r.status, text: t }; }
}
const canDo = (u, kind) => u.controls?.some((c) => c.kind === kind && c.visible && c.enabled)
  || (kind === 'Advance' && u.canOverrideCheckpointGate && u.remainingCheckpoints > 0);
async function flow(kind, extra = {}) {
  for (let i = 0; i < 30; i++) {
    const u = await api('ui');
    if (!canDo(u, kind)) { await sleep(1000); continue; }
    const payload = { kind, operationId: randomUUID(), sessionId: u.sessionId, contentGeneration: u.contentGeneration, phaseId: u.phaseId, expectedRevision: u.revision, ...extra };
    if (kind === 'Advance' && payload.overrideCheckpointGate && !(u.canOverrideCheckpointGate && u.remainingCheckpoints > 0)) {
      delete payload.overrideCheckpointGate;
    }
    const r = await api('flow', payload);
    if (r.ok) return true;
    if (r.code !== 'STALE_CONTEXT') { fail('流程', `${kind} 失败：${r.code} ${r.message}`); return false; }
  }
  return false;
}

// ---------- 页面检查 ----------
const problems = [];
const notes = [];
function fail(where, what) { problems.push({ where, what }); console.log(`问题 ${where}：${what}`); }

// 在页面里跑：按钮中心被别的东西盖住、两个按钮互相压住、按钮或文字伸出屏幕、文字被截断。
const inspect = () => {
  const W = innerWidth, H = innerHeight, hard = [], soft = [];
  const visible = (e) => { for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity < 0.1) return false; } return true; };
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.dataset.testid || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 24);
  // 取元素真正露出来的矩形：被可滚动或裁切的祖先切掉的部分不算。
  const shown = (e) => {
    const r = e.getBoundingClientRect(); let [l, t, R, b] = [r.left, r.top, r.right, r.bottom];
    for (let x = e.parentElement; x; x = x.parentElement) {
      const s = getComputedStyle(x); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const c = x.getBoundingClientRect(); l = Math.max(l, c.left); t = Math.max(t, c.top); R = Math.min(R, c.right); b = Math.min(b, c.bottom);
    }
    return { l, t, r: R, b, w: R - l, h: b - t, full: r };
  };
  const modals = [...document.querySelectorAll('[role=dialog],[aria-modal=true]')].filter(visible);
  const scope = modals.at(-1) ?? document;
  const buttons = [...scope.querySelectorAll('button,[role=button],[role=tab],[role=switch],input,textarea,[tabindex="0"]')]
    .filter((e) => visible(e) && getComputedStyle(e).pointerEvents !== 'none').map((e) => ({ e, r: shown(e), n: name(e) })).filter((b) => b.r.w > 2 && b.r.h > 2);
  const reach = buttons.filter(({ e, r }) => {
    const x = (r.l + r.r) / 2, y = (r.t + r.b) / 2; if (x < 0 || y < 0 || x > W || y > H) return false;
    const t = document.elementFromPoint(x, y); return t && (e.contains(t) || t.contains(e));
  });
  // 面板盖住底下的按钮是正常的；按钮被另一个按钮盖住才算坏。面板自己是否点得到由走查步骤断言。
  const scrim = (b) => b.r.w * b.r.h > W * H * 0.4 || /^(DIV|关闭.*)$/.test(b.n);
  for (const b of buttons) {
    if (reach.includes(b) || scrim(b)) continue;
    const x = (b.r.l + b.r.r) / 2, y = (b.r.t + b.r.b) / 2; if (x < 0 || y < 0 || x > W || y > H) continue;
    const over = reach.find((o) => !scrim(o) && o.e.contains(document.elementFromPoint(x, y)));
    if (over && over.n !== b.n && b.n !== 'DIV' && !/线索|第.轮/.test(over.n + b.n)) hard.push(`遮挡：${b.n} 被 ${over.n} 盖住`);
  }
  for (let i = 0; i < reach.length; i++) for (let j = i + 1; j < reach.length; j++) {
    const a = reach[i], b = reach[j]; if (a.e.contains(b.e) || b.e.contains(a.e) || scrim(a) || scrim(b)) continue;
    if (/第\s*\d+\s*张/.test(a.n) && /第\s*\d+\s*张/.test(b.n)) continue;
    const w = Math.min(a.r.r, b.r.r) - Math.max(a.r.l, b.r.l), h = Math.min(a.r.b, b.r.b) - Math.max(a.r.t, b.r.t);
    if (w > 4 && h > 4) hard.push(`重叠：${a.n} / ${b.n} ${Math.round(w)}x${Math.round(h)}`);
  }
  for (const b of reach) if (b.r.full.right > W + 2 || b.r.full.left < -2 || b.r.full.bottom > H + 2 || b.r.full.top < -2) soft.push(`按钮出屏：${b.n}`);
  for (const e of scope.querySelectorAll('*')) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !visible(e)) continue;
    const r = shown(e), s = getComputedStyle(e), t = e.textContent.trim().slice(0, 18); if (r.w < 2 || r.h < 2) continue;
    if (e.clientWidth && e.scrollWidth > e.clientWidth + 2 && s.overflow !== 'visible') soft.push(`截断：${t}`);
    if (parseFloat(s.fontSize) < 11) soft.push(`字小：${t} ${s.fontSize}`);
    if (r.r > W + 2 || r.l < -2) hard.push(`文字出屏：${t}`);
  }
  return { hard: [...new Set(hard)], soft: [...new Set(soft)] };
};

async function waitForUiSettle(page) {
  await page.evaluate(async () => {
    if (document.fonts) await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function assertRenderedBounds(page, label) {
  const geom = await page.evaluate(() => {
    const doc = document.documentElement;
    const rect = document.body.getBoundingClientRect();
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      bodyWidth: rect.width,
      bodyHeight: rect.height,
    };
  });
  if (geom.bodyWidth <= 0 || geom.bodyHeight <= 0) {
    throw new Error(`${label}: rendered body boundingBox is empty (${geom.bodyWidth}x${geom.bodyHeight})`);
  }
  return geom;
}

async function openTablet(browser, view, n = 0) {
  const context = await browser.newContext({ viewport: view, hasTouch: true });
  await context.addInitScript(([s, t]) => { localStorage.setItem('device', s.device); localStorage.setItem('device_secret', s.secret); localStorage.setItem('theme', t); localStorage.setItem('localdm.themePref', t); }, [seat(n), theme]);
  const page = await context.newPage();
  const tag = view.width > view.height ? '横' : '竖';
  page.on('pageerror', (e) => fail(`${tag}屏`, `页面报错 ${e.message.slice(0, 160)}`));
  await page.goto(TABLET, { waitUntil: 'load', timeout: 240_000 });
  await page.waitForFunction(() => document.body && document.body.innerText.trim().length > 0, null, { timeout: 30_000 });
  await waitForUiSettle(page);
  const cdp = await context.newCDPSession(page);
  const loc = (t, exact) => page.getByLabel(t, { exact }).or(page.getByText(t, { exact })).or(page.getByTestId(t)).filter({ visible: true }).first();
  return {
    page, tag, view,
    has: (t, exact = false) => loc(t, exact).isVisible().catch(() => false),
    async tap(t, { exact = false, must = true } = {}) {
      try { await loc(t, exact).click({ timeout: 4000 }); } catch { if (must) fail(`${tag}屏`, `点不到「${t}」`); return false; }
      await waitForUiSettle(page); return true;
    },
    async touch(x, y) { await page.touchscreen.tap(x, y); await waitForUiSettle(page); },
    async swipe(x0, y0, x1, y1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
      for (let i = 1; i <= 12; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / 12, y: y0 + ((y1 - y0) * i) / 12 }] });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await waitForUiSettle(page);
    },
    async hold(t, ms = 2600) {
      const target = loc(t, false);
      const r = await target.boundingBox().catch(() => null); if (!r) return fail(`${tag}屏`, `没有「${t}」`);
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await page.mouse.down();
      await target.waitFor({ state: 'hidden', timeout: Math.max(4000, ms + 2000) }).catch(() => {});
      await page.mouse.up();
      await waitForUiSettle(page);
    },
    shot: (n) => capture(page, `${tag}-${n}`),
  };
}
let index = 0;
async function capture(page, name) {
  await waitForUiSettle(page);
  if ((await page.evaluate(() => document.body.innerText)).includes('正在连接宿主服务')) fail(name, '电脑页连不上宿主');
  const file = `${String(++index).padStart(3, '0')}-${name}.png`;
  await assertRenderedBounds(page, file);
  const r = await page.evaluate(inspect);
  for (const h of r.hard) fail(file, h);
  if (r.soft.length) notes.push({ where: file, what: r.soft });
  await page.screenshot({ path: path.join(shots, file) });
}

// ---------- 走查 ----------
async function join(t, role, idx = 0) {
  await t.shot('进场');
  await t.tap('lobby-pick', { must: false }); await t.tap('waiting-enter-pick', { must: false });
  await t.shot('选角');
  if (!(await t.tap(`role-seat-${idx}`, { must: false }))) await t.tap(role);
  if (await t.tap('role-open-intro', { must: false })) { await t.shot('人物介绍'); await t.tap('role-intro-close', { must: false }); }
  await t.hold('role-hold-claim'); await t.shot('认领后');
  await t.tap('seat-skip', { must: false });
  const enter = t.page.getByTestId('download-enter').first();
  await enter.or(t.page.getByTestId('v3-main').first()).first().waitFor({ state: 'visible', timeout: 45_000 }).catch(() => {});
  await t.shot('下载完成');
  await t.tap('download-enter', { must: false });
}

const esc = async (t) => { await t.page.keyboard.press('Escape'); await sleep(700); };

async function everyPage(t, label) {
  for (const [nav, sub, name] of [['nav-read', 'sub-book', '角色本'], ['nav-read', 'sub-manual', '手册'], ['nav-read', 'sub-truth', '真相'],
    ['nav-look', 'sub-cards', '线索'], ['nav-look', 'sub-board', '黑板'], ['nav-look', 'sub-timeline', '时间线'], ['nav-say', null, '对话']]) {
    await t.tap(nav); if (sub) await t.tap(sub);
    await sleep(700); await t.shot(`${label}-${name}`);
    if (sub === 'sub-cards' && (await t.has('clues-layout'))) { await t.tap('clues-layout'); await sleep(700); await t.shot(`${label}-线索铺开`); await t.tap('clues-layout'); }
  }
  await t.tap('nav-phase'); await sleep(700); await t.shot(`${label}-环节面板`); await esc(t);
}

// 手势是用户定过的行为，删掉任何一个都算坏。
async function gestures(t) {
  const { width: w, height: h } = t.view;
  const expect = async (what, want, id) => { await sleep(700); if ((await t.has(id)) !== want) fail(`${t.tag}屏手势`, what); };
  await t.tap('tool-settings-btn'); await expect('设置没有打开', true, 'settings'); await t.shot('手势-设置');
  await t.swipe(w - 300, h * 0.5, w - 10, h * 0.5); await expect('设置右滑没有关闭', false, 'settings'); await esc(t);
  await t.tap('nav-read'); await t.tap('sub-book'); await t.tap('reader-pen'); await t.tap('pen-notes');
  await expect('笔记没有打开', true, 'notes'); await t.shot('手势-笔记'); await esc(t); await t.tap('reader-pen', { must: false });
}

// 开局前手里没有卡，等第一批线索发下来再试。返回这一环有没有卡可试。
async function cardGestures(t) {
  const { width: w, height: h } = t.view;
  await t.tap('nav-look'); await t.tap('sub-cards'); await sleep(900);
  const card = t.page.locator('[data-testid^="clue-"]').first();
  if (!(await card.isVisible().catch(() => false))) return false;
  const expect = async (what, want) => { await sleep(700); if ((await t.has('clue-viewer')) !== want) fail(`${t.tag}屏手势`, what); };
  await card.click({ timeout: 4000 }).catch(() => {}); await expect('点线索卡没有放大', true); await t.shot('手势-线索放大');
  await t.touch(w / 2, h * 0.45); await expect('放大后点卡却关掉了', true); await t.shot('手势-线索翻面');
  await t.touch(10, h * 0.5); await expect('放大后点空白没有关闭', false); await esc(t);
  return true;
}

async function pcPages(browser) {
  const page = await browser.newPage({ viewport: { width: 1536, height: 864 } });
  page.on('pageerror', (e) => fail('电脑', `页面报错 ${e.message.slice(0, 160)}`));
  await page.goto(PC, { timeout: 90_000 });
  await page.waitForFunction(() => document.body && document.body.innerText.trim().length > 0, null, { timeout: 30_000 });
  await waitForUiSettle(page);
  return page;
}

async function walk() {
  rmSync(shots, { recursive: true, force: true }); mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch();
  try {
    const pc = await pcPages(browser); await capture(pc, '电脑-开局前');
    const c = await api('catalog');
    if (c.storyState !== 'Ready') {
      const i = c.taskIdentity;
      const r = await api('administration', { action: 'open', packageId: pkg.PackageId, sessionId: i.sessionId, contentGeneration: i.generation, phaseId: '', expectedRevision: 0, operationId: randomUUID(), roleId: i.roleId, claimEpoch: i.claimEpoch, transitionEpoch: i.transitionEpoch, instanceId: i.instanceId });
      if (r.status >= 400) throw new Error(`打不开剧本：${JSON.stringify(r).slice(0, 300)}`);
      await sleep(3000);
    }
    // 六台以内按剧本人数坐满：第一台横屏、第二台竖屏走界面，其余直接认领。
    const roles = (await api('catalog')).roles ?? [];
    const land = await openTablet(browser, { width: 1194, height: 834 }, 0);
    const port = await openTablet(browser, { width: 834, height: 1194 }, 1);
    await join(land, roles[0].displayName, 0); await join(port, roles[1].displayName, 1);
    for (let n = 2; n < roles.length; n++) { const r = await api(`claim?roleId=${encodeURIComponent(roles[n].roleId)}`, null, n); if (!r.claimed) fail('认领', `${n + 1} 号平板认领失败`); }
    await capture(pc, '电脑-全员就位');
    await gestures(land); await gestures(port);

    await flow('Start');
    let tried = false;
    for (let step = 1; step <= pkg.Phases.length; step++) {
      await sleep(2500);
      const phase = pkg.Phases[step - 1];
      const label = `环节${String(step).padStart(2, '0')}`;
      await capture(pc, `电脑-${label}`);
      if (phase.AudioCues?.some((x) => x.Kind === 'spoiler') && !(await pc.getByText('播放本幕音频').count()) && !(await pc.getByLabel('更多').count())) {
        fail('电脑', `${phase.Title}：找不到本幕音频入口`);
      }
      await everyPage(land, label); await everyPage(port, label);
      if (!tried) { const a = await cardGestures(land), b = await cardGestures(port); tried = a && b; }
      if (phase.IsRevealPhase) {
        if (!(await flow('Reveal'))) fail('流程', '真相公开不了');
        await sleep(2500); await capture(pc, `电脑-${label}-真相`);
        // 正在朗读时顶栏多一枚「主持人正在说」，每页都看一眼有没有压住别的；看完停掉，不从音箱念完整篇真相。
        for (const t of [land, port]) for (const [tab, name] of [['nav-read', '读'], ['nav-look', '查'], ['nav-say', '说']]) { await t.tap(tab); await t.shot(`${label}-朗读中-${name}`); }
        if (!(await land.tap('talk-playback-stop', { must: false }))) await land.tap('shell-stop-speaking-btn', { must: false });
        await sleep(1500);
        await everyPage(land, `${label}-真相`); await everyPage(port, `${label}-真相`);
      }
      // 公开真相后没有「推进」，走「进入复盘」，引擎会把局面带到最后一环。
      if (step < pkg.Phases.length && !(await (phase.IsRevealPhase ? flow('Complete') : flow('Advance', { overrideCheckpointGate: true })))) { fail('流程', `第 ${step} 环推不动`); break; }
    }
    if (!tried) fail('手势', '整局都没有线索卡可点');
    // 断线重连：刷新后要回到本局。
    await land.page.reload({ waitUntil: 'load' });
    await land.page.getByTestId(/^(v3-main|download-enter)$/).first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {});
    await land.shot('刷新后');
    if (!(await land.has('v3-main')) && !(await land.has('download-enter'))) fail('重连', '刷新后没有回到本局');
  } finally { await browser.close(); }
  writeFileSync(path.join(data, 'report.json'), JSON.stringify({ story: pkg.Title, theme, at: new Date().toISOString(), shots: index, problems, notes }, null, 1));
  // 通过记号按界面代码的内容认，dev-deploy.ps1 据此放行。
  if (!problems.length) writeFileSync(passFile(), `${pkg.Title} ${new Date().toISOString()}`);
  console.log(`${index} 张截图，${problems.length} 个问题。截图：${shots}`);
}

let code = 0;
try {
  if (!flag('attach')) await up();
  if (!flag('up')) await walk();
  code = problems.length ? 1 : 0;
} catch (e) { console.error(e); code = 2; }
if (!flag('keep') && !flag('up') && !flag('attach')) stopAll();
process.exitCode = code;
