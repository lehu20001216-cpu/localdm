// 在电脑上模拟 iPad Air 4（触摸、横竖屏）跑平板网页版的关键操作，每步用页面里的无障碍文字断言。
// 先构建：pwsh apps/tablet/tool/flutter.ps1 build web --release --no-web-resources-cdn --base-href /app/
// 再跑：node scripts/sim-ipad.mjs [截图目录]      （不连电脑软件，用原型假数据 ?stage=inGame…）
// 做不了的：相机扫码、iOS 本地网络权限、触感、Safari 渲染、真手指的惯性手感。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const root = resolve('apps/tablet/build/web');
if (!existsSync(join(root, 'main.dart.js'))) throw new Error('先构建网页版（见文件头）');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.otf': 'font/otf', '.ttf': 'font/ttf' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 网页版用 --base-href /app/ 构建，所以把 build/web 挂在 /app/ 下。
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/app\//, '');
  const file = join(root, path === '' || path.endsWith('/') ? 'index.html' : path);
  if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/app/`;

const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=9334', '--window-size=1200,900',
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'sim-ipad-'))}`, 'about:blank'], { stdio: 'ignore' });
let failed = 0;
try {
  let targets;
  for (let i = 0; i < 40 && !targets; i++) {
    await sleep(250);
    targets = await fetch('http://127.0.0.1:9334/json/list').then((r) => r.json()).catch(() => null);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text.slice(0, 160));
  });
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const text = async () => (await send('Runtime.evaluate', { expression: `[...document.querySelectorAll('flt-semantics')].map(e => e.getAttribute('aria-label') || e.textContent).join('|')`, returnByValue: true })).result.value ?? '';
  const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await sleep(60); await touch('touchEnd'); await sleep(450); };
  // 手写 touchMove 序列 Flutter 网页版不认，用 Chrome 自带的触摸滑动手势。
  const swipe = async (x1, y1, x2, y2) => {
    await send('Input.synthesizeScrollGesture', { x: x1, y: y1, xDistance: x2 - x1, yDistance: y2 - y1, gestureSourceType: 'touch', speed: 1200 });
    await sleep(800);
  };
  const open = async (w, h, query) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Page.navigate', { url: `${base}?${query}` });
    await sleep(4500);
    // Flutter 网页版默认不生成无障碍树，点它的占位元素打开，之后才能按文字断言。
    await send('Runtime.evaluate', { expression: `document.querySelector('flt-semantics-placeholder')?.click()` });
    await sleep(800);
  };
  const shot = async (name) => {
    if (!shots) return;
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const check = async (name, cond) => {
    const ok = typeof cond === 'function' ? await cond(await text()) : cond;
    if (!ok) failed++;
    console.log(ok ? '通过' : '失败', name);
    await shot(`${ok ? 'ok' : 'FAIL'}-${name}`);
  };

  await open(1180, 820, 'stage=inGame&section=book&page=1&opened=12&text=0&clean=1');
  await check('横屏进入阅读页，显示控件', (t) => t.includes('第 1–2 页'));
  await tap(420, 400);
  await check('横屏点左页进单页全屏', (t) => t.includes('关闭'));
  await swipe(900, 400, 200, 400);
  await swipe(900, 400, 200, 400);
  await check('全屏里左滑两次到第 3 页', (t) => t.includes('第 3 页'));
  await tap(40, 40);
  await check('点关闭回到阅读页', (t) => !t.includes('关闭'));
  await swipe(900, 400, 200, 400);
  await tap(24, 24);
  await check('横屏双栏左滑翻到第 3–4 页', (t) => t.includes('第 3–4 页'));
  await tap(24, 24);
  await tap(1160, 400);
  await check('横屏翻页后控件收起，出现调回按钮', (t) => t.includes('显示导航和控件'));
  await tap(24, 24);
  await check('点调回按钮后按钮消失', (t) => !t.includes('显示导航和控件'));

  await open(820, 1180, 'stage=inGame&section=book&page=1&opened=12&text=0&clean=1');
  await tap(410, 600);
  await check('竖屏点中间收起控件', (t) => !t.includes('收起控件'));
  await tap(410, 600);
  await check('竖屏再点中间调回控件', (t) => t.includes('收起控件'));

  console.log(errors.length ? `页面异常 ${errors.length} 条：${errors.join(' / ')}` : '页面没有抛异常');
  if (errors.length) failed++;
} finally {
  chrome.kill();
  server.close();
}
process.exit(failed ? 1 : 0);
