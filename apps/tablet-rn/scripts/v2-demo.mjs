// 看第二版原生界面的样例：起一个只读文件服务发样例图，再开 Metro。样例含剧本内容，只在本机目录里。
// 用法（在 apps/tablet-rn 下）：
//   node scripts/v2-demo.mjs <样例目录>          iPad 用 Expo Go 打开终端里的 exp:// 地址
//   node scripts/v2-demo.mjs <样例目录> --web    电脑浏览器开 http://localhost:8091/?page=clues
//   node scripts/v2-demo.mjs ../../.local/design/第三版/图 --v3 --web    第三版样张，http://localhost:8091/?s=t10
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, join, resolve } from 'node:path';

const [dir, ...flags] = process.argv.slice(2);
const root = resolve(dir ?? '.');
const web = flags.includes('--web');
const v3 = flags.includes('--v3');
if (!v3 && !existsSync(join(root, 'demo.json'))) {
  console.error(`${root} 里没有 demo.json，先在主目录跑 .local/design/第二版/工具/样例RN.py`);
  process.exit(2);
}
const lan = Object.entries(networkInterfaces())
  .filter(([name]) => !/vEthernet|Tailscale|Loopback|WSL/i.test(name))
  .flatMap(([, list]) => list ?? []).find(a => a.family === 'IPv4' && !a.internal)?.address;
const host = web ? '127.0.0.1' : lan;
if (!host) throw new Error('没找到局域网地址');
const FILES = 8099;
const METRO = 8091;

createServer((req, res) => {
  // 只发样例目录里的单层文件
  const file = join(root, basename(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)));
  if (!/\.(json|webp)$/.test(file) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'content-type': file.endsWith('.json') ? 'application/json; charset=utf-8' : 'image/webp',
    'access-control-allow-origin': web ? `http://localhost:${METRO}` : '*',
    'cache-control': 'no-cache',
  });
  createReadStream(file).pipe(res);
}).listen(FILES, host);

const metro = spawn('npx', ['expo', 'start', '--port', String(METRO), ...(web ? ['--web'] : ['--lan', '--go'])], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, [v3 ? 'EXPO_PUBLIC_V3_DEMO' : 'EXPO_PUBLIC_V2_DEMO']: `http://${host}:${FILES}`, REACT_NATIVE_PACKAGER_HOSTNAME: host, ...(web ? { BROWSER: 'none' } : {}) },
});
metro.on('exit', code => process.exit(code ?? 0));
