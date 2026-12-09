// 压测：模拟 N 台平板。心跳每 2 秒（catalog → public/ui），单请求 6 秒超时 = 平板端判定失败。
// 卡图模式：
//   old    11.15：进线索墙只拉可见的 12 张正面（SliverGrid 懒加载）
//   main   11-21 起：一进游戏 Flutter 并发拉全部正面；iPad 原生画布再拉一遍全部（iOS 每主机 4 连接）
//   gpt    9d8f1a6：Flutter 每批 3 张、串行批次；不再原生重复
//   rn     11-30 起：RN 全量流程——开启 SSE 长连接 + 6 并发 HEAD 测全量大小（角色页/手册/真相/卡正反）+ 串行下载全量
// 只输出统计数字，不输出任何卡名或内容。
import { Agent, request } from 'undici';

const [base, N, mode, durationS, label, parallelUi, jitterArg] = [
  process.argv[2], +process.argv[3], process.argv[4], +(process.argv[5] ?? 30), process.argv[6] ?? '', process.argv[7] === 'par', +(process.argv[8] ?? 0)];
const HB_TIMEOUT = 6000;
const pct = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };

async function sendReq(method, agent, path, dev, timeout) {
  const t = performance.now();
  try {
    const r = await request(base + path, { method, dispatcher: agent, headers: { 'X-LocalDm-Device': dev },
      signal: timeout ? AbortSignal.timeout(timeout) : undefined });
    const body = method === 'HEAD' ? new ArrayBuffer(0) : await r.body.arrayBuffer();
    if (method === 'HEAD') await r.body.dump().catch(() => {});
    return { ok: r.statusCode < 400, status: r.statusCode, ms: performance.now() - t, bytes: body.byteLength, body };
  } catch (e) { return { ok: false, status: e.name, ms: performance.now() - t, bytes: 0 }; }
}
const get = (agent, path, dev, timeout) => sendReq('GET', agent, path, dev, timeout);

const hb = [], hbCat = [], img = [], headMs = [];
let hbFail = 0, hbTotal = 0, imgFail = 0, imgBytes = 0, headFail = 0, sseOk = 0;
const perTabletMaxStreak = [];
let stop = false;

async function tablet(i, cards) {
  const dev = 'benchdevice' + String(i).padStart(8, '0');
  const pollAgent = new Agent({ keepAliveTimeout: 30000, connections: 4 }); // App 自己的 http 客户端
  const imgAgent = new Agent({ connections: null });                          // NetworkImage 共享 HttpClient，不限连接
  const nativeAgent = new Agent({ connections: 4 });                           // iOS URLSession
  const sseAbort = new AbortController();
  await request(base + `/tablet/claim?roleId=${encodeURIComponent(cards.roles[i % cards.roles.length])}`,
    { method: 'POST', dispatcher: pollAgent, headers: { 'X-LocalDm-Device': dev } }).then(r => r.body.dump()).catch(() => {});
  let sseTask = Promise.resolve();
  if (mode === 'rn' || mode === 'rn-pyramid') {
    sseTask = (async () => {
      try {
        const r = await request(base + '/tablet/events', {
          dispatcher: nativeAgent,
          headers: { 'X-LocalDm-Device': dev, Accept: 'text/event-stream' },
          signal: sseAbort.signal,
        });
        if (r.statusCode === 200) sseOk++;
        for await (const _chunk of r.body) { if (stop) break; }
      } catch { /* aborted on stop */ }
    })();
  }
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
    sseAbort.abort();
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
  } else if (mode === 'rn' || mode === 'rn-pyramid') {
    const bookRes = await get(pollAgent, '/tablet/role/book', dev, HB_TIMEOUT);
    const book = bookRes.ok ? JSON.parse(Buffer.from(bookRes.body).toString('utf8')) : {};
    const paths = [];
    for (let p = 1; p <= (book.sourcePageCount ?? 0); p++) paths.push(`/tablet/role/source/${p}`);
    for (let p = 1; p <= (book.publicHandbookPageCount ?? book.handbookPageCount ?? 0); p++) paths.push(`/tablet/handbook/source/${p}`);
    for (let p = 1; p <= (book.truthPageCount ?? 0); p++) paths.push(`/tablet/truth/source/${p}`);
    for (const c of cards.all) {
      const cardBase = `/tablet/cards/${encodeURIComponent(c.cardId)}`;
      paths.push(mode === 'rn-pyramid' ? `${cardBase}/front?thumb=1` : `${cardBase}/front`);
      if (c.hasBack) paths.push(mode === 'rn-pyramid' ? `${cardBase}/back?thumb=1` : `${cardBase}/back`);
    }
    for (let s = 0; s < paths.length && !stop; s += 6) {
      await Promise.all(paths.slice(s, s + 6).map(async (p) => {
        const r = await sendReq('HEAD', imgAgent, p, dev, 8000);
        headMs.push(r.ms); if (!r.ok) headFail++;
      }));
    }
    for (let s = 0; s < paths.length && !stop; s += 2) {
      if (jitterArg > 0) {
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * jitterArg)));
      }
      await Promise.all(paths.slice(s, s + 2).map(async (p) => {
        const r = await get(imgAgent, p, dev, 30000);
        img.push(r.ms); imgBytes += r.bytes; if (!r.ok) imgFail++;
      }));
    }
  }
  await Promise.all([loop, sseTask]);
  perTabletMaxStreak.push(maxStreak);
  await Promise.all([pollAgent.close(), imgAgent.close(), nativeAgent.close()]);
}

const probeAgent = new Agent();
const cat = await get(probeAgent, '/tablet/catalog', 'benchprobe000000001', 10000);
const j = JSON.parse(Buffer.from(cat.body).toString('utf8'));
const availCards = j.cards.filter(c => c.isAvailable !== false);
const cards = { roles: j.roles.map(r => r.roleId), ids: availCards.map(c => c.cardId), all: availCards };
const t0 = performance.now();
setTimeout(() => { stop = true; }, durationS * 1000);
await Promise.all(Array.from({ length: N }, (_, i) => tablet(i, cards)));
await probeAgent.close();
const f = x => Number.isFinite(x) ? x.toFixed(0) : '-';
console.log(JSON.stringify({ label, N, mode, roles: cards.roles.length, cards: cards.ids.length,
  hb_p50: f(pct(hb, 50)), hb_p99: f(pct(hb, 99)), hb_max: f(Math.max(...hb)), cat_p99: f(pct(hbCat, 99)),
  hb_fail: hbFail, hb_total: hbTotal, max_consecutive_fail: Math.max(...perTabletMaxStreak),
  head_ok: headMs.length - headFail, head_total: headMs.length, head_p99: f(pct(headMs, 99)), sse_ok: sseOk,
  img_ok: img.length - imgFail, img_total: img.length, img_p99: f(pct(img, 99)), img_MB: (imgBytes / 1e6).toFixed(0),
  wall_s: ((performance.now() - t0) / 1000).toFixed(1) }));
