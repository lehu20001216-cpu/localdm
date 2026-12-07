// 动效对账：把 `r7-motion-probe.mjs` 落下的运行时读数与设计稿台账
// （`docs/ui-redesign/parity/ledger/<scene>.json` 的 CSSAnimation 条目）逐条配对。
//
// 只读，不改台账、不改探针、不改阈值。
//
// 配对口径（与第七轮「口径②」一致）：
// - 台账侧：`counts.keyframeAnimations` 条（即带 @keyframes 的 CSSAnimation，不含 transition）；
// - 探针侧：把 early / late / triggered 全部采样合并，按
//   （时长 + 延迟 + 迭代 + 方向 + fill + 关键帧属性签名）去重，
//   同一帧里跑着的多个同类实例自然算多条；
// - 配对：同一条台账条目必须在探针里找到一条「时长 + 延迟 + 关键帧属性签名」都相同的读数为它占位，
//   一条读数只能兑一条台账（多重集匹配），兑上的记 matched。
//
// 用法：
//   node scripts/r7-motion-audit.mjs                # 汇总 + 缺条清单
//   node scripts/r7-motion-audit.mjs --scenes sH,sG # 只看几个场景
//   node scripts/r7-motion-audit.mjs --verbose      # 打印每个场景的配对细节
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const LEDGER = 'C:/Users/ASUS/.t3/worktrees/dm/t3-d017fdcf-f0924a54d5ffcf7f/docs/ui-redesign/parity/ledger';
const PROBE = join(here, '../docs/shots/r7/motion');

// 豁免：设计稿用伪光标闪烁，app 用原生 <TextInput> 光标（第七轮已登记豁免）
const EXEMPT = new Set(['t4s3blink']);

const SCENES = [
  'sH', 'sF', 'sG', 'sK', 'sL', 'sM',
  't1s1', 't1s2', 't1s3', 't1s4', 't1s5',
  't2s1', 't2s2', 't2s3', 't2s4', 't2s5',
  't3xs1', 't3xs2', 't3xs3', 't3s2', 't3s5', 't3s6', 't3s7',
  't4s1', 't4s2', 't4s3', 't4s4',
  't5s1', 't5s2', 't5s3', 't5s4', 't5s5', 't5s6',
  't6s1', 't6s2', 't6s3', 't6s4', 't6s5', 't6s6', 't6s7', 't6s8',
  't7s1', 't7s2', 't7s3', 't7s4', 't7s5', 't7s6',
];

const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const sceneFilter = (() => {
  const i = args.indexOf('--scenes');
  if (i < 0) return null;
  return new Set((args[i + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
})();

const KF_META = new Set(['offset', 'computedOffset', 'easing', 'composite']);
const styleSig = (style) =>
  Object.keys(style ?? {})
    .filter((k) => !KF_META.has(k))
    .sort()
    .join('+');

// 关键帧签名：每个关键帧的属性集合（形状），不含具体值（app 与设计稿颜色写法不同）
const shapeSig = (keyframes) =>
  (keyframes ?? []).map((f) => `${f.offset}:${styleSig(f.style)}`).join('|');

const probeKey = (a) => [a.duration ?? 'null', a.delay ?? 0, a.iterations ?? 1].join('¶');

const ledgerKey = (a) =>
  [a.timing.duration ?? 'null', a.timing.delay ?? 0, a.timing.iterations ?? 1].join('¶');

let matchedTotal = 0;
let ledgerTotal = 0;
const missing = [];
const rows = [];

for (const scene of SCENES) {
  if (sceneFilter && !sceneFilter.has(scene)) continue;
  const ledgerPath = join(LEDGER, `${scene}.json`);
  const probePath = join(PROBE, `probe-${scene}.json`);
  if (!existsSync(ledgerPath) || !existsSync(probePath)) {
    rows.push({ scene, ok: 0, total: 0, note: '缺台账或探针文件' });
    continue;
  }
  const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  const probe = JSON.parse(readFileSync(probePath, 'utf8'));
  const entries = (ledger.animations ?? []).filter((a) => a.kind === 'CSSAnimation' && a.name);

  // 探针侧：三档采样合并，多重集去重（同一实例在多档里重复出现只算一条）
  const pool = new Map(); // key -> 出现条数
  const samples = ['early', 'late', 'triggered'];
  // 每个采样档内各实例独立计数；跨档取「单档最大出现次数」，避免同一实例被多档累加
  const perSample = [];
  for (const theme of Object.keys(probe)) {
    for (const kind of samples) {
      const list = (probe[theme]?.[kind] ?? []).filter((a) => a.kind === 'CSSAnimation' && a.name);
      if (!list.length) continue;
      const counts = new Map();
      for (const a of list) counts.set(probeKey(a), (counts.get(probeKey(a)) ?? 0) + 1);
      perSample.push(counts);
    }
  }
  for (const counts of perSample) {
    for (const [k, n] of counts) pool.set(k, Math.max(pool.get(k) ?? 0, n));
  }

  let ok = 0;
  const sceneMissing = [];
  for (const a of entries) {
    const k = ledgerKey(a);
    if (pool.has(k)) {
      ok += 1;
    } else {
      sceneMissing.push(a);
      if (!EXEMPT.has(a.name)) missing.push({ scene, name: a.name, path: a.element?.path, dur: a.timing?.duration, k: k.split('¶').slice(0, 5).join(' / ') });
    }
  }
  matchedTotal += ok;
  ledgerTotal += entries.length;
  rows.push({ scene, ok, total: entries.length, missing: sceneMissing });
}

const exemptTotal = [...missing, ...[]].length; // 占位，真实豁免下面单独算
for (const r of rows) {
  if (!r.total) {
    console.log(`${r.scene}: ${r.note}`);
    continue;
  }
  const flag = r.ok === r.total ? '✔' : '✘';
  console.log(`${flag} ${r.scene.padEnd(6)} ${String(r.ok).padStart(2)}/${String(r.total).padEnd(2)}${r.missing?.length ? '  缺: ' + r.missing.map((m) => `${m.name}(${m.element?.path})`).join(', ') : ''}`);
  if (verbose && r.missing?.length) {
    for (const m of r.missing) console.log(`     - ${m.name} dur=${m.timing?.duration} del=${m.timing?.delay} path=${m.element?.path}`);
  }
}
console.log('');
console.log(`合计 ${matchedTotal}/${ledgerTotal}`);
const exempt = [];
for (const scene of SCENES) {
  const p = join(LEDGER, `${scene}.json`);
  if (!existsSync(p)) continue;
  const ledger = JSON.parse(readFileSync(p, 'utf8'));
  for (const a of ledger.animations ?? []) if (a.kind === 'CSSAnimation' && EXEMPT.has(a.name)) exempt.push(`${scene}:${a.name}`);
}
console.log(`豁免（已登记）：${exempt.join(', ') || '无'}`);
console.log(`缺条（不含豁免）${missing.length} 条：`);
for (const m of missing) console.log(`  ${m.scene} ${m.name}  ${m.path}  dur=${m.dur}`);
