import { getPref, setPref } from './storage';

// No strings from the wire, ink points, IDs or user-entered content may enter a report.
const labels = {
  rage_tap: '同区无效连点',
  gesture_cancelled_by_second_finger: '第二指撤回书写',
  mode_bounce: '模式反复开关',
  http_409_503_retry: '冲突或忙碌后重试',
  scroll_fight: '流式跟随与上滑冲突',
} as const;
type Kind = keyof typeof labels;
const kinds = Object.keys(labels) as Kind[];
const zones = ['sealed', 'claim', 'send', 'finger', 'book', 'pen', 'catalog', 'public', 'ui', 'talk', 'whisper', 'unseal', 'speech', 'progress'] as const;
type Zone = typeof zones[number];
type Mode = 'finger' | 'book' | 'pen';
type Tap = 'sealed' | 'claim' | 'send';
type Route = 'catalog' | 'public' | 'ui' | 'unseal' | 'speech' | 'progress' | 'claim';
type Entry = { event: Kind; area: Zone; at: number };
type Env = { model: string; os: string; build: string; runtime: string };
const key = 'localdm.ux.v1';
const capacity = 256;
const freshId = () => Array.from({ length: 4 }, () =>
  Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0')).join('');

function environment(): Env {
  const clean = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9 ._(),+-]{1,60}$/.test(s) ? s : 'unknown';
  try {
    const { Platform } = require('react-native') as typeof import('react-native');
    const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
    const hardware = requireOptionalNativeModule<{ model?: string; build?: string; runtime?: string }>('LocalDmMetrics');
    return {
      model: clean(hardware?.model),
      os: clean(Platform.OS + ' ' + (Platform.Version ?? 'unknown')),
      build: clean(hardware?.build),
      runtime: clean(hardware?.runtime),
    };
  } catch {
    return { model: 'unknown', os: 'unknown', build: 'unknown', runtime: 'unknown' };
  }
}

async function token(id: string, salt: string) {
  try {
    const crypto = require('expo-crypto') as typeof import('expo-crypto');
    const value = await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, salt + id);
    if (/^[a-f0-9]{64}$/.test(value)) return value;
  } catch { /* start a separate local run instead of storing an unprotected identifier */ }
  return '';
}

class Run {
  id = freshId();
  fingerprint = '';
  entries: Entry[] = [];
  position = 0;
  activeMs = 0;
  hitchMs = 0;
  intervals = 0;
  totals = new Map<string, number>();
  taps = new Map<Tap, number[]>();
  modes = new Map<Mode, { on: boolean; times: number[]; counted: boolean }>();
  lastTap: Tap | null = null;
  pending = new Map<Route, { at: number; target: number }>();
  latest = new Map<Route, number>();
  insert(entry: Entry) {
    this.entries[this.position] = entry;
    this.position = (this.position + 1) % capacity;
  }
  recent() {
    return this.entries.slice(this.position).concat(this.entries.slice(0, this.position));
  }
  restore(data: string) {
    const prior = JSON.parse(data);
    if (!this.fingerprint || prior.fingerprint !== this.fingerprint || typeof prior.id !== 'string' || !/^[a-f0-9]{32}$/.test(prior.id)) return;
    this.id = prior.id;
    if (validFrames(prior.activeMs, prior.hitchMs, prior.intervals)) {
      this.activeMs += prior.activeMs;
      this.hitchMs += prior.hitchMs;
      this.intervals += prior.intervals;
    }
    const early = this.recent();
    this.position = 0;
    this.entries = [];
    if (Array.isArray(prior.recent)) for (const row of prior.recent.slice(-capacity)) {
      if (row && kinds.includes(row.event) && zones.includes(row.area) && Number.isSafeInteger(row.at)) {
        this.insert({ event: row.event, area: row.area, at: row.at });
      }
    }
    for (const row of early) this.insert(row);
    for (const k of kinds) for (const zone of zones) {
      const field = k + ':' + zone;
      const n = prior.totals?.[field];
      if (Number.isSafeInteger(n) && n > 0) this.totals.set(field, n + (this.totals.get(field) ?? 0));
    }
  }
}

function validFrames(elapsed: number, stalled: number, count: number) {
  return Number.isFinite(elapsed) && elapsed > 0 && elapsed <= Number.MAX_SAFE_INTEGER &&
    Number.isFinite(stalled) && stalled >= 0 && stalled <= elapsed && Number.isSafeInteger(count) && count > 0;
}

export class FrictionProbe {
  private sequence = 0;
  get epoch() { return this.sequence; }
  frames(epoch: number, elapsed: number, stalled: number, count: number) {
    if (!epoch || this.sequence !== epoch || !validFrames(elapsed, stalled, count)) return;
    this.run.activeMs += elapsed;
    this.run.hitchMs += stalled;
    this.run.intervals += count;
    this.schedule();
  }
  async snapshot() {
    const run = this.run;
    if (!this.identity) return;
    await this.flush();
    if (run !== this.run) return;
    try {
      await setPref(key + '.report', JSON.stringify(this.report()));
    } catch { /* a diagnostic write must not interrupt a session */ }
  }
  private run = new Run();
  private identity = '';
  private task = Promise.resolve();
  private flushTimer?: ReturnType<typeof setTimeout>;
  constructor(private readonly digest = token, private readonly env = environment) {}

  // Session comparison uses an installation-local salt. Never persist the input.
  bind(session: string | null, generation: number) {
    if (!session) return;
    const identity = JSON.stringify([session, generation]);
    if (identity === this.identity) return;
    if (this.identity) {
      void this.flush();
      this.run = new Run();
    }
    this.sequence += 1;
    this.identity = identity;
    const run = this.run;
    this.task = this.task.then(async () => {
      const saltKey = key + '.salt';
      const saved = await getPref(saltKey);
      const salt = saved || freshId();
      if (!saved) await setPref(saltKey, salt);
      run.fingerprint = await this.digest(identity, salt);
      const raw = await getPref(key);
      if (raw) run.restore(raw);
    }).catch(() => undefined);
    this.schedule();
  }

  private schedule() {
    if (this.flushTimer || !this.identity) return;
    this.flushTimer = setTimeout(() => { void this.flush(); }, 5000);
    (this.flushTimer as { unref?: () => void }).unref?.();
  }
  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (!this.identity) return this.task;
    const run = this.run;
    this.task = this.task.then(() => setPref(key, JSON.stringify({
      activeMs: run.activeMs, hitchMs: run.hitchMs, intervals: run.intervals,
      id: run.id, fingerprint: run.fingerprint, recent: run.recent(), totals: Object.fromEntries(run.totals),
    }))).catch(() => undefined);
    return this.task;
  }
  private record(event: Kind, area: Zone, at: number) {
    const field = event + ':' + area;
    this.run.totals.set(field, (this.run.totals.get(field) ?? 0) + 1);
    this.run.insert({ event, area, at });
    this.schedule();
  }
  tap(zone: Tap, accepted: boolean, at = Date.now()) {
    if (this.run.lastTap !== zone || accepted) this.run.taps.clear();
    this.run.lastTap = zone;
    if (accepted) return;
    const times = (this.run.taps.get(zone) ?? []).filter(t => t <= at && t >= at - 1500);
    if (times.length === 2) this.record('rage_tap', zone, at);
    times.push(at);
    this.run.taps.set(zone, times.slice(-3));
  }
  cancelInk() { this.record('gesture_cancelled_by_second_finger', 'finger', Date.now()); }
  mode(zone: Mode, on: boolean, at = Date.now()) {
    const prev = this.run.modes.get(zone);
    if (prev?.on === on) return;
    const times = (prev?.times ?? []).filter(t => t <= at && t >= at - 5000);
    const counted = times.length >= 2 && !!prev?.counted;
    if (times.length >= 2 && !counted) this.record('mode_bounce', zone, at);
    times.push(at);
    this.run.modes.set(zone, { on, times: times.slice(-2), counted: times.length >= 3 });
  }
  // Count a real new request, never just a response (or a denied 403).
  request(zone: Route, at = Date.now(), target = 0) {
    const run = this.run;
    const attempt = (run.latest.get(zone) ?? 0) + 1;
    run.latest.set(zone, attempt);
    const prev = run.pending.get(zone);
    run.pending.delete(zone);
    if (prev && prev.target === target && at >= prev.at && at - prev.at <= 30000) this.record('http_409_503_retry', zone, at);
    return (status: number) => {
      if (run !== this.run || run.latest.get(zone) !== attempt) return;
      if (status === 503 || status === 409) run.pending.set(zone, { at: Date.now(), target });
      else run.pending.delete(zone);
    };
  }
  fight(zone: 'talk' | 'whisper') { this.record('scroll_fight', zone, Date.now()); }
  report() {
    const run = this.run;
    const ranked = kinds.map(event => {
      const areas = zones.map(area => ({ area, count: run.totals.get(event + ':' + area) ?? 0 }))
        .filter(x => x.count > 0).sort((a, b) => b.count - a.count);
      return { event, title: labels[event], count: areas.reduce((n, r) => n + r.count, 0), areas };
    }).filter(row => row.count > 0).sort((a, b) => b.count - a.count);
    const performance = {
      source: 'ui-interval-60hz-estimate',
      activeMs: Math.round(run.activeMs), intervals: run.intervals,
      hitchRateMsPerSec: run.activeMs >= 1000 ? Math.round(100000 * run.hitchMs / run.activeMs) / 100 : null,
    };
    return { header: { ...this.env(), session: run.id }, performance, ranked, recent: run.recent() };
  }
}

export const friction = new FrictionProbe();

export async function shareFriction(format: 'md' | 'json', probe = friction) {
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const sharing = require('expo-sharing') as typeof import('expo-sharing');
  if (!(await sharing.isAvailableAsync())) throw new Error('暂时无法分享');
  await probe.flush();
  const report = probe.report();
  const h = report.header;
  const md = ['# 本局体验记录', '', '设备：' + h.model + ' / ' + h.os + ' / 构建 ' + h.build + ' / ' + h.runtime,
    '本机局号：' + h.session,
    '前台界面帧间隔估算（按 60 帧预算，非系统报告）：' + (report.performance.hitchRateMsPerSec == null
      ? '采样不足' : report.performance.hitchRateMsPerSec + ' ms/s，累计 ' + report.performance.activeMs + ' ms'),
    '', '按触发次数排序，未必是故障。', '',
    ...report.ranked.map((r, i) => (i + 1) + '. ' + r.title + '：' + r.count + ' 次'),
    ...(report.ranked.length ? [] : ['未记录到这五类事件。'])].join('\n');
  const file = new File(Paths.cache, 'localdm-experience.' + format);
  file.create({ overwrite: true });
  file.write(format === 'md' ? md : JSON.stringify(report, null, 2));
  await sharing.shareAsync(file.uri, { dialogTitle: '导出本局体验记录', mimeType: format === 'md' ? 'text/markdown' : 'application/json' });
}
