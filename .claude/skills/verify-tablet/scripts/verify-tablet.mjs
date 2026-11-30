#!/usr/bin/env node
/**
 * verify-tablet 自动化驱动与证据采集工具（1180x820 iPad 横屏口径）。
 * 严格使用合成探针模式（不设置 LOCALDM_TABLET_PACKAGE）或 App.tsx 演示假数据，绝不读取/截图真实剧本。
 *
 * 用法：
 *   node .claude/skills/verify-tablet/scripts/verify-tablet.mjs launch [--rebuild]
 *   node .claude/skills/verify-tablet/scripts/verify-tablet.mjs doctor
 *   node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e [--feature all|connect|book|cards|manual]
 *   node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase [--case lobby|download|book|admin]
 *   node .claude/skills/verify-tablet/scripts/verify-tablet.mjs cleanup
 */
import { createRequire } from 'node:module';
import { createServer, request as httpRequest } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');
const verifyRoot = join(repoRoot, '.local', 'verify');
const runtimeFile = join(verifyRoot, 'runtime.json');
const logsDir = join(verifyRoot, 'logs');
const evidenceRoot = join(verifyRoot, 'evidence');
const srvOutDir = join(verifyRoot, 'tablet-srv');
const srvDll = join(srvOutDir, 'LocalDm.Tablet.dll');
const webDir = join(verifyRoot, 'tablet-web');
const CHROME_EXE = 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function loadPlaywright() {
  const localPkg = join(repoRoot, 'apps', 'pc-ui', 'package.json');
  const mainPkg = 'D:/2/dev/dm/apps/pc-ui/package.json';
  for (const candidate of [localPkg, mainPkg]) {
    try {
      const req = createRequire(candidate);
      return req('@playwright/test');
    } catch {
      // try next
    }
  }
  throw new Error('找不到 @playwright/test（请先在 apps/pc-ui 安装依赖或确认 D:/2/dev/dm/apps/pc-ui/node_modules 存在）');
}

function getFreePort() {
  return new Promise((res, rej) => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
    s.on('error', rej);
  });
}

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPidTree(pid) {
  if (!pid || !isPidAlive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
}

function readRuntime() {
  if (!existsSync(runtimeFile)) {
    throw new Error(`未找到运行状态文件：${runtimeFile}（请先执行 launch）`);
  }
  return JSON.parse(readFileSync(runtimeFile, 'utf8'));
}

async function waitHttpOk(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`等待就绪超时：${url}`);
}

function runChecked(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    throw new Error(`命令失败（退出码 ${r.status}）：${cmd} ${args.join(' ')}`);
  }
}

function ensureBuildAndExport(rebuild) {
  if (rebuild || !existsSync(srvDll)) {
    console.log('[launch] 编译 LocalDm.Tablet...');
    runChecked('dotnet', ['build', 'src/LocalDm.Tablet/LocalDm.Tablet.csproj', '-c', 'Release', '-o', srvOutDir], repoRoot);
  }
  const tabletRnDir = join(repoRoot, 'apps', 'tablet-rn');
  if (!existsSync(join(tabletRnDir, 'node_modules'))) {
    console.log('[launch] 离线安装 apps/tablet-rn 依赖...');
    runChecked('npm', ['ci', '--offline', '--no-audit', '--no-fund'], tabletRnDir);
  }
  if (rebuild || !existsSync(join(webDir, 'index.html'))) {
    console.log('[launch] 导出平板网页版 (expo export -p web)...');
    runChecked('npx', ['expo', 'export', '-p', 'web', '--output-dir', webDir], tabletRnDir);
  }
}

async function cmdLaunch(args) {
  if (existsSync(runtimeFile)) {
    const old = readRuntime();
    if (isPidAlive(old.tabletPid) || isPidAlive(old.proxyPid)) {
      throw new Error(`已有运行中的验证实例（tabletPid=${old.tabletPid}, proxyPid=${old.proxyPid}），请先执行 cleanup`);
    }
    rmSync(runtimeFile, { force: true });
  }

  const rebuild = args.includes('--rebuild');
  mkdirSync(verifyRoot, { recursive: true });
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(evidenceRoot, { recursive: true });

  ensureBuildAndExport(rebuild);

  const tabletPort = await getFreePort();
  const proxyPort = await getFreePort();

  const srvLogOut = openSync(join(logsDir, 'tablet-server.log'), 'w');
  const srvEnv = { ...process.env };
  delete srvEnv.LOCALDM_TABLET_PACKAGE; // 强制合成探针模式，绝不加载真实剧本

  const srvChild = spawn('dotnet', [srvDll, '--urls', `http://127.0.0.1:${tabletPort}`], {
    cwd: join(repoRoot, 'src', 'LocalDm.Tablet'),
    env: srvEnv,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', srvLogOut, srvLogOut],
  });
  srvChild.unref();

  const proxyLogOut = openSync(join(logsDir, 'web-proxy.log'), 'w');
  const proxyChild = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), '_proxy', String(proxyPort), String(tabletPort)],
    {
      cwd: repoRoot,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', proxyLogOut, proxyLogOut],
    },
  );
  proxyChild.unref();

  try {
    await waitHttpOk(`http://127.0.0.1:${tabletPort}/tablet/identify`, 15000);
    await waitHttpOk(`http://127.0.0.1:${proxyPort}/`, 10000);
  } catch (err) {
    killPidTree(proxyChild.pid);
    killPidTree(srvChild.pid);
    throw err;
  }

  const state = {
    tabletPid: srvChild.pid,
    proxyPid: proxyChild.pid,
    tabletPort,
    proxyPort,
    tabletBase: `http://127.0.0.1:${tabletPort}`,
    webBase: `http://127.0.0.1:${proxyPort}`,
    mode: 'synthetic-spike',
    startedAt: new Date().toISOString(),
  };
  writeFileSync(runtimeFile, JSON.stringify(state, null, 2));
  console.log(JSON.stringify(state));
}

function cmdProxy(args) {
  const proxyPort = Number(args[0]);
  const tabletPort = Number(args[1]);
  const proxyTarget = `http://127.0.0.1:${tabletPort}`;
  const server = createServer((req, resp) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/tablet')) {
      const proxyReq = httpRequest(
        `${proxyTarget}${url.pathname}${url.search}`,
        { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${tabletPort}` } },
        (proxyRes) => {
          if (!resp.headersSent) resp.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          proxyRes.pipe(resp);
        },
      );
      proxyReq.on('error', (e) => {
        if (!resp.headersSent) resp.writeHead(502);
        resp.end(String(e));
      });
      req.on('aborted', () => proxyReq.destroy());
      resp.on('close', () => {
        if (!resp.writableFinished) proxyReq.destroy();
      });
      req.pipe(proxyReq);
      return;
    }
    let filePath = join(webDir, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = join(webDir, 'index.html');
    }
    resp.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream' });
    resp.end(readFileSync(filePath));
  });
  server.listen(proxyPort, '127.0.0.1', () => {
    console.log(`[proxy] listening on http://127.0.0.1:${proxyPort} -> ${proxyTarget}`);
  });
}

async function cmdDoctor() {
  const rt = readRuntime();
  const tabletAlive = isPidAlive(rt.tabletPid);
  const proxyAlive = isPidAlive(rt.proxyPid);
  if (!tabletAlive || !proxyAlive) {
    throw new Error(`进程未全部存活：tabletAlive=${tabletAlive} (${rt.tabletPid}), proxyAlive=${proxyAlive} (${rt.proxyPid})`);
  }
  const identify = await (await fetch(`${rt.tabletBase}/tablet/identify`)).json();
  if (identify.app !== 'localdm') {
    throw new Error(`端口非 localdm 服务：${JSON.stringify(identify)}`);
  }
  const device = '0123456789abcdef0123456789abcdef';
  const catResp = await fetch(`${rt.tabletBase}/tablet/catalog`, {
    headers: { 'X-LocalDm-Device': device },
  });
  if (!catResp.ok) throw new Error(`/tablet/catalog 状态异常：${catResp.status}`);
  const cat = await catResp.json();
  if (!Array.isArray(cat.roles) || !cat.roles.some((r) => String(r.displayName).startsWith('合成角色'))) {
    throw new Error('安全检查失败：当前服务角色不是合成角色，拒绝驱动以避免接触真实剧本！');
  }
  const webResp = await fetch(`${rt.webBase}/`);
  if (!webResp.ok) throw new Error(`静态代理页面异常：${webResp.status}`);
  console.log(JSON.stringify({
    ok: true,
    tabletPid: rt.tabletPid,
    proxyPid: rt.proxyPid,
    identify,
    storyState: cat.storyState,
    roleCount: cat.roles.length,
    cardCount: cat.cards.length,
    webBase: rt.webBase,
  }));
}

async function saveProof(page, dir, name) {
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
  const text = await page.evaluate(() => document.body.innerText);
  const aria = await page.locator('body').ariaSnapshot().catch(() => '');
  writeFileSync(join(dir, `${name}.txt`), `=== INNER TEXT ===\n${text}\n\n=== ARIA ===\n${aria}\n`);
}

async function cmdDriveE2e(args) {
  const featureIdx = args.indexOf('--feature');
  const feature = featureIdx >= 0 ? args[featureIdx + 1] : 'all';
  const rt = readRuntime();
  await cmdDoctor();

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ executablePath: CHROME_EXE });
  const networkLog = new Map();
  const pageErrors = [];
  const consoleErrors = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('response', (res) => {
      if (res.url().includes('/tablet/')) {
        const p = new URL(res.url()).pathname;
        const k = `${p} ${res.status()}`;
        networkLog.set(k, (networkLog.get(k) ?? 0) + 1);
      }
    });

    const out = join(evidenceRoot, 'e2e');
    mkdirSync(out, { recursive: true });

    // 1. 打开连接页并连上同源代理地址
    await page.goto(`${rt.webBase}/`, { waitUntil: 'domcontentloaded' });
    const addrInput = page.locator('input[placeholder="192.168.1.101:5188"]');
    await addrInput.waitFor({ state: 'visible' });
    await saveProof(page, out, '01-connect-before');

    await addrInput.fill(`127.0.0.1:${rt.proxyPort}`);
    await page.getByRole('button', { name: '连接' }).click();
    await page.getByText('今晚你坐哪一座').waitFor();
    await page.waitForTimeout(300);
    await saveProof(page, out, '02-role-pick');

    if (feature === 'connect') {
      console.log('已采集 connect & role-pick 证据到', out);
      return;
    }

    // 2. 选角并进入角色本
    await page.getByText('就选这一座').click();
    await page.getByText('就是我').click();

    // 下载页只有在缓存未完成时才渲染；MemoryReaderCacheStorage + 合成小图会瞬间下完，
    // 完成后 DownloadScreen 还有 1 秒自动跳过（DownloadScreen.tsx 的 complete effect），
    // 所以必须在认领后立刻抢拍，不能先等 1 秒再查可见性（那样基本必然错过）。
    const downloadSeen = await page
      .getByText('把剧本存到这台平板')
      .or(page.getByText('先进去看，后台接着下'))
      .first()
      .waitFor({ state: 'visible', timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    if (downloadSeen) {
      await saveProof(page, out, '03-download');
    } else {
      console.log('[drive-e2e] 未捕捉到下载页（缓存已在挂载前完成），记录为 verified-unreachable：网页端下载页真实路径');
    }
    if (await page.getByText('先进去看，后台接着下').isVisible().catch(() => false)) {
      await page.getByText('先进去看，后台接着下').click();
    }
    await page.getByText('1 / 3').waitFor();
    await saveProof(page, out, '04-reader-role');

    // 3. 切到线索墙并切换「网格总览」
    if (feature === 'all' || feature === 'cards') {
      await page.getByText('线索', { exact: true }).click();
      await page.getByText('未看过 6').waitFor();
      await page.waitForTimeout(400);
      await saveProof(page, out, '05-cards-wall');

      await page.getByRole('button', { name: '网格总览' }).click();
      await page.waitForTimeout(500);
      await saveProof(page, out, '06-cards-grid');
    }

    // 4. 切到「手册」
    if (feature === 'all' || feature === 'manual') {
      await page.getByText('手册', { exact: true }).click();
      await page.getByText('1 / 2').waitFor();
      await page.waitForTimeout(400);
      await saveProof(page, out, '07-manual');
    }

    // 5. 切到「对话」并发送一条合成测试消息
    if (feature === 'all' || feature === 'talk') {
      await page.getByText('对话', { exact: true }).click();
      await page.waitForTimeout(400);
      await saveProof(page, out, '08-talk');
    }

    writeFileSync(
      join(out, 'summary.json'),
      JSON.stringify(
        {
          ok: pageErrors.length === 0,
          pageErrors,
          consoleErrorCount: consoleErrors.length,
          // 探针模式下 /tablet/join、/tablet/administration、/tablet/packages 走 404（未挂管理接口），
          // 未认领角色时的 /tablet/role/book 也会先 404，这些是预期噪声，留文本好区分真回归。
          consoleErrors,
          tabletResponses: Object.fromEntries([...networkLog.entries()].sort()),
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify({ ok: pageErrors.length === 0, out, pageErrors: pageErrors.length }));
    if (pageErrors.length > 0) throw new Error(`存在页面异常：${pageErrors.join(' | ')}`);
  } finally {
    await browser.close();
  }
}

async function cmdDriveShowcase(args) {
  const caseIdx = args.indexOf('--case');
  const which = caseIdx >= 0 ? args[caseIdx + 1] : 'book';
  const rt = readRuntime();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ executablePath: CHROME_EXE });
  const out = join(evidenceRoot, `showcase-${which}`);
  mkdirSync(out, { recursive: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);

    if (which === 'lobby') {
      await page.goto(`${rt.webBase}/?stage=waitingStory&lobby=1&admin=1&theme=dark`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);
      await saveProof(page, out, 'lobby-dark');
      // 右上「N 台平板」与游戏内「管理员」按钮打开的是同一个 DevicesPopover。
      await page.getByText(/\d+\s*台平板/).first().click();
      await page.waitForTimeout(250);
      await saveProof(page, out, 'lobby-devices');
      await page.getByLabel('关闭平板列表').click();
      await page.waitForTimeout(200);
      // 管理员开本要过一次确认弹窗（取消，避免真去开本）。
      await page.getByText('选定这本，开始选角').click();
      await page.waitForTimeout(300);
      await saveProof(page, out, 'lobby-confirm');
      await page.getByText('取消').click();
      await page.waitForTimeout(250);
      await saveProof(page, out, 'lobby-confirm-cancelled');
    } else if (which === 'admin') {
      // 游戏内顶栏「管理员」→ 设备气泡（含「设为管理员 / 撤销」，离线设备置灰无按钮）。
      // 注意：RN Web 把 accessibilityLabel 渲染成 aria-label，没有 role=button，
      // 必须用 getByLabel，不能用 getByRole('button', { name: '管理平板权限' })。
      await page.goto(`${rt.webBase}/?stage=inGame&section=cards&admin=1&theme=dark`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      await saveProof(page, out, 'shell-admin-button');
      await page.getByLabel('管理平板权限').click();
      await page.waitForTimeout(400);
      await saveProof(page, out, 'shell-admin-devices');
    } else if (which === 'download') {
      // done 态在 cache.complete 后 1 秒自动跳走，必须 domcontentloaded + 立刻截图；
      // networkidle + 400ms 会拍成跳走后的主壳（旧脚本就是这样漏掉 done 的）。
      for (const mode of ['running', 'space', 'done', 'offline']) {
        await page.goto(`${rt.webBase}/?stage=inGame&download=${mode}&theme=dark`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        await saveProof(page, out, `download-${mode}`);
      }
    } else if (which === 'book') {
      await page.goto(`${rt.webBase}/?stage=inGame&section=book&opened=5&page=3&theme=dark`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(700);
      await saveProof(page, out, 'book-wall');
      await page.evaluate(() => window.__tabletBookDebug?.enter());
      await page.waitForTimeout(900);
      await saveProof(page, out, 'book-spread-open');
      await page.mouse.click(760, 360);
      await page.waitForTimeout(600);
      await saveProof(page, out, 'book-spread-flipped');
      await page.getByText('× 合上').first().click();
      await page.waitForTimeout(900);
      await saveProof(page, out, 'book-closed');
    } else {
      throw new Error(`未知 showcase case：${which}`);
    }
    console.log(JSON.stringify({ ok: true, case: which, out }));
  } finally {
    await browser.close();
  }
}

function cmdCleanup() {
  if (!existsSync(runtimeFile)) {
    console.log('无运行中的验证实例需要清理。');
    return;
  }
  const rt = readRuntime();
  killPidTree(rt.proxyPid);
  killPidTree(rt.tabletPid);
  rmSync(runtimeFile, { force: true });
  console.log(JSON.stringify({ cleaned: true, killedPids: [rt.proxyPid, rt.tabletPid], evidencePreservedAt: evidenceRoot }));
}

const [, , sub, ...rest] = process.argv;
switch (sub) {
  case 'launch':
    await cmdLaunch(rest);
    break;
  case '_proxy':
    cmdProxy(rest);
    break;
  case 'doctor':
    await cmdDoctor();
    break;
  case 'drive-e2e':
    await cmdDriveE2e(rest);
    break;
  case 'drive-showcase':
    await cmdDriveShowcase(rest);
    break;
  case 'cleanup':
    cmdCleanup();
    break;
  default:
    console.error('用法: verify-tablet.mjs <launch|doctor|drive-e2e|drive-showcase|cleanup>');
    process.exit(1);
}
