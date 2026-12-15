import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertActiveCandidate,
  getGitProvenance,
  renderProvenanceMetaTag,
  stampPngProvenance,
  writeProvenanceManifest,
} from './provenance.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const argv = process.argv.slice(2);
if (!argv.includes('--skip-ssot')) {
  assertActiveCandidate(root, {
    allowDirty: argv.includes('--allow-dirty') ? true : undefined,
    requireSsot: argv.includes('--require-ssot'),
  });
}
const provenance = { ...getGitProvenance(root), tool: 'compare-1130' };
const outDir = join(root, '.local', 'compare-1130');
mkdirSync(outDir, { recursive: true });

const require = createRequire(join(root, 'apps', 'pc-ui', 'package.json'));
const { chromium } = require('@playwright/test');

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
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

function startStaticServer(dir) {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let filePath = join(dir, decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname));
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(dir, 'index.html');
      }
      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePromise({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const tabletServer = await startStaticServer(join(outDir, 'tablet-web'));
const pcServer = await startStaticServer(join(root, 'apps', 'pc-ui', 'dist'));

const browser = await chromium.launch({ executablePath: CHROME_EXE });

try {
  // 1. 静态页面截图（日夜双主题）
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (err) => console.log('PAGEERROR:', err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('CONSOLE ERR:', msg.text());
  });

  const staticShots = [
    ['lobby', 'stage=waitingStory&lobby=1&admin=1', 900],
    ['lobby-empty', 'stage=waitingStory&lobby=1&empty=1&admin=1', 900],
    ['download-running', 'stage=inGame&download=running', 500],
    ['download-space', 'stage=inGame&download=space', 500],
    ['download-done', 'stage=inGame&download=done', 350],
    ['download-offline', 'stage=inGame&download=offline', 500],
    ['book-spread', 'stage=inGame&section=book&book=1&opened=5&page=4', 800],
  ];

  for (const [name, query, waitMs] of staticShots) {
    for (const [suffix, theme] of [['night', 'dark'], ['day', 'light']]) {
      await page.goto(`${tabletServer.baseUrl}/?${query}&theme=${theme}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(waitMs);
      await page.screenshot({ path: join(outDir, `${name}-${suffix}.png`) });
      console.log(`captured ${name}-${suffix}.png`);
    }
  }

  // 2. 大厅设备弹窗与游戏顶栏「管理员」弹窗
  for (const [suffix, theme] of [['night', 'dark'], ['day', 'light']]) {
    await page.goto(`${tabletServer.baseUrl}/?stage=waitingStory&lobby=1&admin=1&theme=${theme}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.getByText(/\d+\s*台平板/).first().click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(outDir, `lobby-devices-${suffix}.png`) });
    console.log(`captured lobby-devices-${suffix}.png`);

    await page.goto(`${tabletServer.baseUrl}/?stage=inGame&section=book&admin=1&opened=12&theme=${theme}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(outDir, `debug-ingame-before-${suffix}.png`) });
    const hasAdminText = await page.evaluate(() => document.body.innerText);
    console.log(`ingame body text (${suffix}):`, JSON.stringify(hasAdminText.slice(0, 200)));
    await page.getByText('管理员').first().click({ force: true });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(outDir, `ingame-admin-${suffix}.png`) });
    console.log(`captured ingame-admin-${suffix}.png`);
  }

  // 3. PC 设置 > 平板列表真实渲染（通过 route 映射 https://paletale.local 到 apps/pc-ui/dist 触发 ProductionApp）
  const pcDistDir = join(root, 'apps', 'pc-ui', 'dist');
  const pcContext = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 });
  const pcPage = await pcContext.newPage();
  await pcPage.route('https://paletale.local/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    let filePath = join(pcDistDir, decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname));
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = join(pcDistDir, 'index.html');
    }
    const ext = extname(filePath).toLowerCase();
    await route.fulfill({
      status: 200,
      contentType: MIME[ext] || 'application/octet-stream',
      body: readFileSync(filePath),
    });
  });
  await pcPage.addInitScript(() => {
    const epoch = '11111111-1111-4111-8111-111111111111';
    window.__paletaleMode = 'shell';
    window.__paletaleContext = { epoch, revision: 1 };
    const listeners = [];
    const snapshot = {
      page: 'settings',
      session: {
        hasSession: true, sessionId: 's1', revision: 1, state: 'Running', label: '进行中',
        title: '雨停之前', phaseTitle: '第一幕 · 相逢', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
        dictationAvailable: true, isListening: false, dictationHint: '', inputText: '',
        status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
        dictationPartial: '', dictationLevel: 0, dictationProcessing: false,
      },
      setup: {
        modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
        lightTheme: true, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
        status: '就绪',
        models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
        voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' }],
        chatWidth: 'Wide', mineruExecutable: '', ocrPythonPath: '', hostPrompt: '', flowPrompt: '',
        canExportLogs: false, dictationAvailable: true, dictationMode: 'Vad',
        dictationVadSilenceMs: 700, dictationDevice: '系统默认', microphones: ['系统默认'],
        micTesting: false, micLevel: 0, lastSelectedPackageId: null,
      },
      wizard: null,
      tablet: {
        running: true,
        summary: '已加入 2 / 6',
        status: '平板可以加入',
        error: null,
        localUrl: 'http://127.0.0.1:5188/',
        joinedRoles: ['沈知微', '顾言'],
        addresses: ['http://192.168.1.20:5188/'],
        selectedAddress: 'http://192.168.1.20:5188/',
        roles: [{ label: '沈知微', admin: true, cards: [{ label: '加密信件', granted: true }] }],
        grantStatus: '',
        adminCount: 2,
        qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        devices: [
          { id: 'd1', label: '1号 · 林夕的 iPad', roleName: '沈知微', admin: true, online: true },
          { id: 'd2', label: '2号 · 陈默的 iPad', roleName: '还没选角色', admin: false, online: true },
          { id: 'd3', label: '3号 · 阿木的 iPad', roleName: '顾言', admin: true, online: false },
        ],
      },
    };
    window.chrome = {
      webview: {
        addEventListener: (_type, fn) => listeners.push(fn),
        removeEventListener: (fn) => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        },
        postMessage: (raw) => {
          const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (msg?.command === 'state.get') {
            setTimeout(() => {
              listeners.forEach((fn) => fn({ data: { kind: 'snapshot', version: 1, epoch, revision: 1, data: snapshot } }));
            }, 10);
          }
        },
      },
    };
  });
  await pcPage.goto('https://paletale.local/', { waitUntil: 'networkidle' });
  await pcPage.waitForTimeout(600);
  const deviceBox = pcPage.getByLabel('已连接平板列表');
  await deviceBox.scrollIntoViewIfNeeded();
  await pcPage.waitForTimeout(250);
  await pcPage.screenshot({ path: join(outDir, 'pc-settings-tablet.png') });
  console.log('captured pc-settings-tablet.png');
  await pcContext.close();

  // 4. 参考动画关键帧与视频：D:\2\dev\dm\.local\design\reader-book-anim.html
  const refVidDir = join(outDir, 'vid-ref');
  mkdirSync(refVidDir, { recursive: true });
  const refCtx = await browser.newContext({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 1,
    recordVideo: { dir: refVidDir, size: { width: 1180, height: 820 } },
  });
  const refPage = await refCtx.newPage();
  const refTimestamps = [300, 1300, 2500, 3500, 5000, 6100, 7350, 8000, 9000];
  await refPage.goto('file:///D:/2/dev/dm/.local/design/reader-book-anim.html', { waitUntil: 'load' });
  const t0 = Date.now();
  for (const ms of refTimestamps) {
    const elapsed = Date.now() - t0;
    if (ms > elapsed) await refPage.waitForTimeout(ms - elapsed);
    await refPage.screenshot({ path: join(outDir, `ref-anim-${ms}.png`) });
    console.log(`captured ref-anim-${ms}.png`);
  }
  const refVidPath = await refPage.video().path();
  await refCtx.close();
  renameSync(refVidPath, join(outDir, 'ref-book.webm'));

  // 5. 我方桌面摊开书本动画关键帧与视频（墙面 -> 展开 -> 翻页 -> 拖拽页点 -> 合上）
  const implVidDir = join(outDir, 'vid-impl');
  mkdirSync(implVidDir, { recursive: true });
  const implCtx = await browser.newContext({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 1,
    recordVideo: { dir: implVidDir, size: { width: 1180, height: 820 } },
  });
  const implPage = await implCtx.newPage();
  await implPage.goto(`${tabletServer.baseUrl}/?stage=inGame&section=book&opened=5&page=3&theme=dark`, { waitUntil: 'networkidle' });
  await implPage.waitForTimeout(700);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-wall.png') });

  // 进入开本（700ms 形变展开）
  await implPage.evaluate(() => window.__tabletBookDebug?.enter());
  await implPage.waitForTimeout(350);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-enter-mid.png') });
  await implPage.waitForTimeout(600);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-open.png') });

  // 点击右页翻到下组对开（320ms 双面 3D 叶子）
  await implPage.mouse.click(760, 360);
  await implPage.waitForTimeout(160);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-flip-mid.png') });
  await implPage.waitForTimeout(450);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-flipped.png') });

  // 拖拽底栏页点条（from right to left）
  await implPage.mouse.move(480, 676);
  await implPage.mouse.down();
  await implPage.mouse.move(340, 676, { steps: 10 });
  await implPage.waitForTimeout(150);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-scrub.png') });
  await implPage.mouse.up();
  await implPage.waitForTimeout(450);

  // 点击「× 合上」退回三页墙面
  await implPage.getByText('× 合上').first().click();
  await implPage.waitForTimeout(350);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-exit-mid.png') });
  await implPage.waitForTimeout(600);
  await implPage.screenshot({ path: join(outDir, 'impl-anim-closed.png') });

  const implVidPath = await implPage.video().path();
  await implCtx.close();
  renameSync(implVidPath, join(outDir, 'impl-book.webm'));

  await context.close();

  // 为所有生成的 PNG 写入 Git HEAD 与工作区状态溯源，并输出带溯源 meta 的 HTML 对照页
  const pngFiles = readdirSync(outDir).filter((f) => f.endsWith('.png')).sort();
  for (const name of pngFiles) {
    const full = join(outDir, name);
    writeFileSync(full, stampPngProvenance(readFileSync(full), provenance));
  }
  const reportHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  ${renderProvenanceMetaTag(provenance)}
  <title>Compare 1130 (${provenance.branch}@${provenance.shortHead})</title>
  <style>body{margin:0;padding:24px;background:#111;color:#eee;font-family:sans-serif}figure{margin:0 0 24px}img{max-width:100%;border:1px solid #333;border-radius:6px}</style>
</head>
<body>
  <h1>Compare 1130 截图对照</h1>
  <p>分支：<code>${provenance.branch}</code> ｜ HEAD：<code>${provenance.gitHead}</code> ｜ 状态：<code>${provenance.dirty ? `dirty(${provenance.dirtyCount})` : 'clean'}</code> ｜ 时间：<code>${provenance.capturedAt}</code></p>
  ${pngFiles.map((f) => `<figure><figcaption>${f}</figcaption><img src="${f}" alt="${f}"></figure>`).join('\n  ')}
</body>
</html>
`;
  writeFileSync(join(outDir, 'compare-1130.html'), reportHtml, 'utf8');
  writeProvenanceManifest(outDir, provenance, [...pngFiles, 'compare-1130.html']);
} finally {
  await browser.close();
  tabletServer.server.close();
  pcServer.server.close();
}
