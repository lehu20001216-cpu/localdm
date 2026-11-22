// 压测：模拟 N 台平板。心跳每 2 秒（catalog → public/ui），单请求 6 秒超时 = 平板端判定失败。
// 卡图模式：
//   old    11.15：进线索墙只拉可见的 12 张正面（SliverGrid 懒加载）
//   main   11-21 起：一进游戏 Flutter 并发拉全部正面；iPad 原生画布再拉一遍全部（iOS 每主机 4 连接）
//   gpt    9d8f1a6：Flutter 每批 3 张、串行批次；不再原生重复
// 只输出统计数字，不输出任何卡名或内容。
import { Agent, request } from 'undici';

const [base, N, mode, durationS, label, parallelUi] = [
  process.argv[2], +process.argv[3], process.argv[4], +(process.argv[5] ?? 30), process.argv[6] ?? '', process.argv[7] === 'par'];
const HB_TIMEOUT = 6000;
const pct = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };

async function get(agent, path, dev, timeout) {
  const t = performance.now();
  try {
    const r = await request(base + path, { dispatcher: agent, headers: { 'X-LocalDm-Device': dev },
      signal: timeout ? AbortSignal.timeout(timeout) : undefined });
    const body = await r.body.arrayBuffer();
    return { ok: r.statusCode < 400, status: r.statusCode, ms: performance.now() - t, bytes: body.byteLength, body };
  } catch (e) { return { ok: false, status: e.name, ms: performance.now() - t, bytes: 0 }; }
}

const hb = [], hbCat = [], img = [];
let hbFail = 0, hbTotal = 0, imgFail = 0, imgBytes = 0;
const perTabletMaxStreak = [];
let stop = false;

async function tablet(i, cards) {
  const dev = 'benchdevice' + String(i).padStart(8, '0');
  const pollAgent = new Agent({ keepAliveTimeout: 30000, connections: 4 }); // App 自己的 http 客户端
  const imgAgent = new Agent({ connections: null });                          // NetworkImage 共享 HttpClient，不限连接
  const nativeAgent = new Agent({ connections: 4 });                           // iOS URLSession
  await request(base + `/tablet/claim?roleId=${encodeURIComponent(cards.roles[i % cards.roles.length])}`,
    { method: 'POST', dispatcher: pollAgent, headers: { 'X-LocalDm-Device': dev } }).then(r => r.body.dump()).catch(() => {});
  let streak = 0, maxStreak = 0;
  const loop = (async () => {
    while (!stop) {
      const t0 = performance.now();
      const c = await get(pollAgent, '/tablet/catalog', dev, HB_TIMEOUT);
      hbCat.push(c.ms);
      let ok = c.ok;
      if (ok) {
        const rest = parallelUi
          ? await Promise.all([get(pollAgent, '/tablet/public?after=0', dev, HB_TIMEOUT), get(pollAgent, '/tablet/ui', dev, HB_TIMEOUT)])
          : [await get(pollAgent, '/tablet/public?after=0', dev, HB_TIMEOUT), await get(pollAgent, '/tablet/ui', dev, HB_TIMEOUT)];
        ok = rest.every(r => r.status !== 'TimeoutError' && r.status !== 'AbortError' && typeof r.status === 'number');
      }
      const ms = performance.now() - t0;
      hb.push(ms); hbTotal++;
      if (!ok) { hbFail++; streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0;
      const wait = 2000 - ms;
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
    }
  })();
  await new Promise(r => setTimeout(r, 2000)); // 第一轮心跳后进游戏
  const fronts = cards.ids;
  const one = async (agent, id) => {
    const r = await get(agent, `/tablet/cards/${encodeURIComponent(id)}/front?v=bench${i}`, dev, 0);
    img.push(r.ms); imgBytes += r.bytes; if (!r.ok) imgFail++;
  };
  if (mode === 'old') {
    await Promise.all(fronts.slice(0, 12).map(id => one(imgAgent, id)));
  } else if (mode === 'main') {
    await Promise.all([...fronts.map(id => one(imgAgent, id)), ...fronts.map(id => one(nativeAgent, id))]);
  } else if (mode === 'gpt') {
    for (let s = 0; s < fronts.length; s += 3) await Promise.all(fronts.slice(s, s + 3).map(id => one(imgAgent, id)));
  }
  await loop;
  perTabletMaxStreak.push(maxStreak);
  await Promise.all([pollAgent.close(), imgAgent.close(), nativeAgent.close()]);
}

const probeAgent = new Agent();
const cat = await get(probeAgent, '/tablet/catalog', 'benchprobe000000001', 10000);
const j = JSON.parse(Buffer.from(cat.body).toString('utf8'));
const cards = { roles: j.roles.map(r => r.roleId), ids: j.cards.filter(c => c.isAvailable !== false).map(c => c.cardId) };
const t0 = performance.now();
setTimeout(() => { stop = true; }, durationS * 1000);
await Promise.all(Array.from({ length: N }, (_, i) => tablet(i, cards)));
await probeAgent.close();
const f = x => Number.isFinite(x) ? x.toFixed(0) : '-';
console.log(JSON.stringify({ label, N, mode, roles: cards.roles.length, cards: cards.ids.length,
  hb_p50: f(pct(hb, 50)), hb_p99: f(pct(hb, 99)), hb_max: f(Math.max(...hb)), cat_p99: f(pct(hbCat, 99)),
  hb_fail: hbFail, hb_total: hbTotal, max_consecutive_fail: Math.max(...perTabletMaxStreak),
  img_ok: img.length - imgFail, img_total: img.length, img_p99: f(pct(img, 99)), img_MB: (imgBytes / 1e6).toFixed(0),
  wall_s: ((performance.now() - t0) / 1000).toFixed(1) }));
