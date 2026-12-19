import { FIXTURE_WHISPER } from './fixtures';
import {
  parsePrivateMessages,
  type PackageSummary,
  type PublicMessage,
  type TabletSubmissionsSnapshot,
  ClueCard,
} from './models';
import type { TabletApi } from './api';
import type { AppState } from './appState';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

export interface ParityDriver {
  app: AppState;
  scene: string;
  trigger?: (action: string) => void;
}

declare global {
  interface Window {
    __tabletShowcase?: AppState;
    __tabletParity?: ParityDriver;
  }
}

/**
 * 为 parity 对比脚本提供的场景状态驱动入口。
 * 默认不激活；仅当浏览器 URL 带 `?parity=<sceneId>` 时进入特定场景的初始/终态或演示事件。
 */
const PARITY_PATTERNS = [
  [88, 94, 72, 92, 60, 90, 84, 68],
  [92, 86, 95, 58, 90, 82, 94, 64],
  [84, 96, 78, 90, 52, 88, 92, 70],
  [94, 76, 90, 86, 62, 92, 80, 66],
  [86, 92, 82, 66, 94, 78, 88, 56],
];

interface PaperSvgSpec {
  w: number;
  h: number;
  padX: number;
  padTop: number;
  hH: number;
  hMb: number;
  hPct?: number;
  hAlpha?: number;
  lH: number;
  lMb: number;
  gAdd: number;
  count: number;
  fixedWidths?: number[];
  zeroBasedSeed?: boolean;
  bgOverride?: string;
  inkOverride?: string;
}

const DEFAULT_PAPER_SPEC: PaperSvgSpec = {
  w: 600,
  h: 840,
  padX: 56,
  padTop: 58,
  hH: 22,
  hMb: 34,
  lH: 9,
  lMb: 20,
  gAdd: 14,
  count: 14,
};

const T4_FIXED_WIDTHS = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 60];

const PAPER_SVG_SPECS: Record<string, PaperSvgSpec> = {
  t3xs1: { w: 460, h: 640, padX: 46, padTop: 52, hH: 18, hMb: 26, lH: 8, lMb: 16, gAdd: 10, count: 11, zeroBasedSeed: true },
  t3xs2: { w: 400, h: 588, padX: 38, padTop: 44, hH: 16, hMb: 24, lH: 7, lMb: 14, gAdd: 10, count: 11, zeroBasedSeed: true },
  t3xs3: { w: 560, h: 800, padX: 54, padTop: 60, hH: 22, hMb: 32, lH: 9, lMb: 19, gAdd: 13, count: 15, zeroBasedSeed: true },
  t3s2: { w: 732, h: 942, padX: 56, padTop: 58, hH: 22, hMb: 34, lH: 9, lMb: 20, gAdd: 14, count: 14, zeroBasedSeed: true },
  t3s5: { w: 400, h: 560, padX: 38, padTop: 44, hH: 16, hMb: 24, lH: 7, lMb: 14, gAdd: 10, count: 11, zeroBasedSeed: true },
  t3s6: {
    w: 316,
    h: 432,
    padX: 26,
    padTop: 30,
    hH: 13,
    hMb: 18,
    lH: 5.5,
    lMb: 10,
    gAdd: 8,
    count: 10,
    zeroBasedSeed: true,
    bgOverride: COLORS.day.eyePaper,
    inkOverride: COLORS.day.eyePaperInk,
  },
  t3s7: { w: 340, h: 476, padX: 30, padTop: 34, hH: 14, hMb: 20, lH: 6, lMb: 12, gAdd: 8, count: 10, zeroBasedSeed: true },
  sK: { w: 400, h: 560, padX: 38, padTop: 44, hH: 18, hMb: 26, hPct: 0.22, hAlpha: 0.5, lH: 7, lMb: 14, gAdd: 12, count: 11, fixedWidths: T4_FIXED_WIDTHS, zeroBasedSeed: true },
  t4s1: { w: 400, h: 560, padX: 38, padTop: 44, hH: 18, hMb: 26, hAlpha: 0.5, lH: 7, lMb: 14, gAdd: 12, count: 11, fixedWidths: T4_FIXED_WIDTHS },
  t4s2: { w: 400, h: 560, padX: 38, padTop: 44, hH: 18, hMb: 26, hAlpha: 0.5, lH: 7, lMb: 14, gAdd: 12, count: 11, fixedWidths: T4_FIXED_WIDTHS },
  t4s3: { w: 400, h: 560, padX: 38, padTop: 44, hH: 18, hMb: 26, hAlpha: 0.5, lH: 7, lMb: 14, gAdd: 12, count: 11, fixedWidths: T4_FIXED_WIDTHS },
  t4s4: { w: 400, h: 560, padX: 38, padTop: 44, hH: 18, hMb: 26, hAlpha: 0.5, lH: 7, lMb: 14, gAdd: 12, count: 11, fixedWidths: T4_FIXED_WIDTHS },
  t7s1: { w: 380, h: 540, padX: 36, padTop: 42, hH: 16, hMb: 24, hAlpha: 0.46, lH: 7, lMb: 14, gAdd: 0, count: 9, zeroBasedSeed: true },
  t7s2: { w: 380, h: 540, padX: 36, padTop: 42, hH: 16, hMb: 24, hAlpha: 0.46, lH: 7, lMb: 14, gAdd: 0, count: 9, zeroBasedSeed: true },
  t7s3: { w: 380, h: 540, padX: 36, padTop: 42, hH: 16, hMb: 24, hAlpha: 0.46, lH: 7, lMb: 14, gAdd: 0, count: 9, zeroBasedSeed: true },
  t7s4: { w: 380, h: 540, padX: 36, padTop: 42, hH: 16, hMb: 24, hAlpha: 0.46, lH: 7, lMb: 14, gAdd: 0, count: 9, zeroBasedSeed: true },
  t7s5: { w: 380, h: 540, padX: 36, padTop: 42, hH: 16, hMb: 24, hAlpha: 0.46, lH: 7, lMb: 14, gAdd: 0, count: 9, zeroBasedSeed: true },
};

function parityPaperSvgUri(
  seed: number,
  isDay: boolean,
  spec: PaperSvgSpec = DEFAULT_PAPER_SPEC,
): string {
  const bg = spec.bgOverride ?? (isDay ? COLORS.day.paper : COLORS.night.paper);
  const ink = spec.inkOverride ?? (isDay ? COLORS.day.paperInk : COLORS.night.paperInk);
  const strong = designAlpha(ink, spec.hAlpha ?? 0.48);
  const line = designAlpha(ink, 0.2);
  const w = PARITY_PATTERNS[Math.abs(seed) % PARITY_PATTERNS.length]!;
  const contentW = spec.w - spec.padX * 2;
  let y = spec.padTop;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${spec.w} ${spec.h}">`,
    `<rect width="${spec.w}" height="${spec.h}" fill="${bg}"/>`,
    `<rect x="${spec.padX}" y="${y}" width="${Math.round(contentW * (spec.hPct ?? 0.24))}" height="${spec.hH}" rx="4" fill="${strong}"/>`,
  ];
  y += spec.hH + spec.hMb;
  for (let i = 0; i < spec.count; i++) {
    if (i === 5) y += spec.gAdd;
    const pct = spec.fixedWidths ? spec.fixedWidths[i % spec.fixedWidths.length]! : w[i % w.length]!;
    const lw = Math.round((contentW * pct) / 100);
    parts.push(`<rect x="${spec.padX}" y="${y}" width="${lw}" height="${spec.lH}" rx="4" fill="${line}"/>`);
    y += spec.lH + spec.lMb;
  }
  parts.push('</svg>');
  return `data:image/svg+xml;utf8,${encodeURIComponent(parts.join(''))}`;
}

function parityCardSvgUri(isBack: boolean, isDay: boolean, parityId?: string): string {
  const paperInk = isDay ? COLORS.day.paperInk : COLORS.night.paperInk;
  const bg = isBack ? APP_COLORS.nightPanel : isDay ? COLORS.day.paper : COLORS.night.paper;
  const border = isBack
    ? designAlpha(COLORS.night.ink, 0.16)
    : designAlpha(paperInk, parityId === 'sG' ? 0.7 : 0.65);
  const strong = isBack
    ? designAlpha(COLORS.night.ink, 0.12)
    : designAlpha(paperInk, 0.55);
  const line = isBack
    ? designAlpha(COLORS.night.ink, 0.12)
    : designAlpha(paperInk, 0.22);

  const isFs = parityId === 't5s6';
  const isPortraitWall = parityId === 't5s2';
  const w = isFs ? 780 : isPortraitWall ? 580 : 500;
  const h = isFs ? 500 : isPortraitWall ? 386 : 330;
  const inset = isFs ? 24 : 16;
  const padX = isFs ? 40 : 26;
  const padY = isFs ? 34 : 22;
  // `.art` 的 box-sizing 是 border-box：内容盒要再让出一条描边（设计稿 1.5px 在 DPR 1 下取整成 1px）。
  const bx = 1;
  const x = inset + bx + padX;
  const cw = w - (inset + bx + padX) * 2;
  const kY = inset + bx + padY;
  const kH = isFs ? 9 : 7;
  const kW = Math.round(cw * (isFs ? 0.16 : 0.18));
  const hY = kY + kH + (isFs ? 22 : 16);
  const hH = isFs ? 48 : 34;
  const hW = Math.round(cw * (isFs ? 0.32 : parityId === 'sG' ? 0.34 : 0.36));
  const lY0 = hY + hH + (isFs ? 36 : 26);
  const lH = isFs ? 10 : 8;
  const lStep = lH + (isFs ? 18 : 12);
  const lRx = isFs ? 5 : 4;
  const lastPct = parityId === 't5s6' ? 0.62 : parityId === 't5s2' ? 0.68 : parityId === 't5s1' ? 0.72 : 0.7;

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">`,
    isBack
      ? `<defs><linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0%" stop-color="${APP_COLORS.nightHigh}"/><stop offset="100%" stop-color="${APP_COLORS.nightBg}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#bg)"/>`
      : `<rect width="${w}" height="${h}" fill="${bg}"/>`,
    `<rect x="${inset + 0.5}" y="${inset + 0.5}" width="${w - inset * 2 - 1}" height="${h - inset * 2 - 1}" rx="4" fill="none" stroke="${border}" stroke-width="1"/>`,
    `<rect x="${x}" y="${kY}" width="${kW}" height="${kH}" rx="${kH / 2}" fill="${line}"/>`,
    `<rect x="${x}" y="${hY}" width="${hW}" height="${hH}" rx="${lRx}" fill="${strong}"/>`,
    `<rect x="${x}" y="${lY0}" width="${cw}" height="${lH}" rx="${lRx}" fill="${line}"/>`,
    `<rect x="${x}" y="${lY0 + lStep}" width="${cw}" height="${lH}" rx="${lRx}" fill="${line}"/>`,
    `<rect x="${x}" y="${lY0 + lStep * 2}" width="${cw}" height="${lH}" rx="${lRx}" fill="${line}"/>`,
    `<rect x="${x}" y="${lY0 + lStep * 3}" width="${Math.round(cw * lastPct)}" height="${lH}" rx="${lRx}" fill="${line}"/>`,
    '</svg>',
  ];
  return `data:image/svg+xml;utf8,${encodeURIComponent(parts.join(''))}`;
}

function parityPlaceholderImage(reqPath: string, isDay: boolean, parityId?: string): { uri: string } | null {
  const clean = reqPath.split('?')[0] ?? reqPath;
  const pageM = /^\/tablet\/(role|handbook|truth)\/source\/(\d+)$/.exec(clean);
  if (pageM) {
    const kind = pageM[1]!;
    const pageNum = Number.parseInt(pageM[2]!, 10);
    const spec = parityId ? (PAPER_SVG_SPECS[parityId] ?? DEFAULT_PAPER_SPEC) : DEFAULT_PAPER_SPEC;
    const seed = spec.zeroBasedSeed || kind === 'role' ? pageNum - 1 : pageNum + 2;
    return { uri: parityPaperSvgUri(seed, isDay, spec) };
  }
  const cardM = /^\/tablet\/cards\/([^/]+)\/(front|back)$/.exec(clean);
  if (cardM) {
    // sG 的占位卡面改用 AbstractClueFace (View/CSS) 与设计稿 .art div 同构，不再走 SVG 栅格化。
    if (parityId === 'sG') return null;
    return { uri: parityCardSvgUri(cardM[2] === 'back', isDay, parityId) };
  }
  return null;
}

const SHOWCASE_AUDIO_SAMPLE_RATE = 8000;
const SHOWCASE_AUDIO_DURATION_SECONDS = 13;
const silentWavCache = new Map<number, string>();

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      BASE64_ALPHABET[(triple >> 18) & 0x3f]!,
      BASE64_ALPHABET[(triple >> 12) & 0x3f]!,
      has1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f]! : '=',
      has2 ? BASE64_ALPHABET[triple & 0x3f]! : '=',
    );
  }
  return chunks.join('');
}

function silentWavDataUri(durationSeconds = SHOWCASE_AUDIO_DURATION_SECONDS): string {
  const seconds = Math.max(1, Math.round(durationSeconds));
  const cached = silentWavCache.get(seconds);
  if (cached) return cached;

  const sampleRate = SHOWCASE_AUDIO_SAMPLE_RATE;
  const dataSize = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate (8-bit mono)
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  bytes.fill(0x80, 44); // 8-bit unsigned PCM silence

  const uri = `data:audio/wav;base64,${encodeBase64(bytes)}`;
  silentWavCache.set(seconds, uri);
  return uri;
}

function makeShowcaseApi(overrides: Record<string, unknown> = {}): TabletApi {
  return {
    base: 'http://192.168.1.20:5188',
    device: 'demo',
    secret: 'demo',
    audioSource: () => ({ uri: silentWavDataUri(SHOWCASE_AUDIO_DURATION_SECONDS), headers: {} }),
    close: () => {},
    imageSource: () => null,
    json: async () => ({ ok: true }),
    post: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ...overrides,
  } as unknown as TabletApi;
}

export function applyParitySceneQuery(
  app: AppState,
  params: URLSearchParams,
): { active: boolean; forceCameraUnavailable: boolean } {
  const parityId = params.get('parity');
  if (!parityId) {
    return { active: false, forceCameraUnavailable: false };
  }

  const settled = params.get('settled') === '1';
  const theme = params.get('theme');

  app.loadFixtures();
  // `loadFixtures` 带一条入门提示，会让每个对话场景都弹出「主持建议」浮条（设计稿只有 t6s1/t6s2/sL 有）。
  // 场景自己在下面按设计稿设置；其余场景没有建议就没有这条。
  app.ui = { ...app.ui, hint: null };
  app.showDemoMode = true;
  app.serverAddress = '192.168.1.20:5188';
  app.online = true;
  app.isAdmin = false;
  app.downloadSkipped = true;
  app.themePref = theme === 'light' ? 'light' : 'dark';
  app.night = 'off';
  app.paperTone = 'orig';
  app.whisperMessages = parsePrivateMessages(FIXTURE_WHISPER);

  app.catalog = {
    ...app.catalog,
    storyTitle: '雨停之前',
    devices: [
      { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: false, isSelf: true, roleName: '合成角色 3', online: true },
      { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 2', online: true },
      { id: 'd3', label: '3号 · 阿木的 iPad', isAdmin: true, isSelf: false, roleName: '合成角色 1', online: true },
      { id: 'd4', label: '4号 · 朵拉的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 4', online: true },
      { id: 'd5', label: '5号 · 迟夏的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 5', online: true },
      { id: 'd6', label: '6号 · 白芷的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 6', online: true },
    ],
  };

  let forceCameraUnavailable = false;
  const driver: ParityDriver = { app, scene: parityId };

  switch (parityId) {
    case 't1s1':
    case 't1s2': {
      app.stage = 'connect';
      app.api = null;
      break;
    }

    case 't1s3': {
      if (settled) app.applyDownloadShowcase('done');
      app.stage = 'waitingStory';
      app.api = null;
      app.serverAddress = '192.168.1.20:5188';
      app.catalog = { ...app.catalog, storyState: 'Preparing', storyTitle: '雨停之前' };
      break;
    }

    case 't1s4': {
      app.stage = 'waitingStory';
      app.online = true;
      app.isAdmin = true;
      app.serverAddress = '192.168.1.20:5188';
      const demoPkgs: PackageSummary[] = [
        {
          id: 'pkg-0',
          title: '海港钟声',
          playerCount: 5,
          durationMinutes: 180,
          synopsis: '雾夜灯塔下的钟声停在三点整，五位旧友各怀秘密而来。',
          roles: [
            { name: '林栖', description: '', imageUrl: null },
            { name: '沈诺', description: '', imageUrl: null },
            { name: '江潮', description: '', imageUrl: null },
            { name: '陆屿', description: '', imageUrl: null },
            { name: '程帆', description: '', imageUrl: null },
          ],
        },
        {
          id: 'pkg-1',
          title: '雨停之前',
          playerCount: 6,
          durationMinutes: 240,
          synopsis: '暴雨封山的老宅里，每个人都有一句不能在天亮前说出口的话。',
          roles: [
            { name: '沈知微', description: '', imageUrl: null },
            { name: '顾言', description: '', imageUrl: null },
            { name: '陆明', description: '', imageUrl: null },
            { name: '苏晚', description: '', imageUrl: null },
            { name: '周泊', description: '', imageUrl: null },
            { name: '温岚', description: '', imageUrl: null },
          ],
        },
        {
          id: 'pkg-2',
          title: '白夜微光',
          playerCount: 6,
          durationMinutes: 210,
          synopsis: '极昼尽头的科研站断联第三天，门外雪地只有去向无人的脚印。',
          roles: [
            { name: '谢淮', description: '', imageUrl: null },
            { name: '叶远', description: '', imageUrl: null },
            { name: '陈汐', description: '', imageUrl: null },
            { name: '秦澜', description: '', imageUrl: null },
            { name: '唐墨', description: '', imageUrl: null },
            { name: '许澄', description: '', imageUrl: null },
          ],
        },
      ];
      app.api = makeShowcaseApi({
        json: async (p: string) => (p === '/tablet/packages' ? { packages: demoPkgs } : { ok: true }),
      });
      app.catalog = {
        ...app.catalog,
        storyState: 'None',
        storyTitle: '雨停之前',
        devices: [
          { id: 'd1', label: '林夕的 iPad', isAdmin: true, isSelf: true, roleName: null, online: true },
          { id: 'd2', label: '陈默的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
          { id: 'd3', label: '阿木的 iPad', isAdmin: true, isSelf: false, roleName: null, online: true },
          { id: 'd4', label: '朵拉的 iPad', isAdmin: false, isSelf: false, roleName: null, online: false },
        ],
      };
      break;
    }

    case 't1s5': {
      app.stage = 'waitingStory';
      app.online = true;
      app.isAdmin = true;
      app.serverAddress = '192.168.1.20:5188';
      app.api = makeShowcaseApi({
        json: async (p: string) => (p === '/tablet/packages' ? { packages: [] } : { ok: true }),
      });
      app.catalog = {
        ...app.catalog,
        storyState: 'None',
        devices: [
          { id: 'd1', label: '林夕的 iPad', isAdmin: true, isSelf: true, roleName: null, online: true },
          { id: 'd2', label: '陈默的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
          { id: 'd3', label: '阿木的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
        ],
      };
      break;
    }

    case 'sH': {
      app.stage = 'waitingStory';
      app.api = null;
      app.catalog = {
        ...app.catalog,
        storyState: 'None',
        storyTitle: '雨停之前',
        devices: [
          { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: false, isSelf: true, roleName: null, online: true },
          { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
          { id: 'd3', label: '3号 · 阿木的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
        ],
      };
      driver.trigger = (action: string) => {
        if (action === 'storyReady') {
          // 只注入数据：主持人开本（storyState: Ready + 剧名），揭晓与停留由前端真实路径完成
          app.catalog = { ...app.catalog, storyState: 'Ready', storyTitle: '雨停之前' };
          app.notify();
        }
      };
      break;
    }

    case 'sF':
    case 't2s1':
    case 't2s2': {
      app.stage = 'pickRole';
      app.myRoleId = null;
      const intros = [
        parityId === 't2s2'
          ? '站在廊下躲雨的旅人，手里提着一只旧皮箱。雨水顺着帽檐滴落，你在等一班永远不会准点到达的夜车，也不打算向任何人解释箱子里装的是什么。'
          : '站在廊下躲雨的旅人，手里提着一只旧皮箱。',
        '',
        '镇上唯一的钟表匠，说话很慢。',
        '来收账的人，衣服上全是雨水。',
        '寄住在楼上的学生，总在写信。',
        '老宅的管家，钥匙从不离身。',
      ];
      app.catalog = {
        ...app.catalog,
        roles: app.catalog.roles.map((r, i) => ({
          ...r,
          displayName: `合成角色 ${i + 1}`,
          publicDescription: intros[i] ?? r.publicDescription,
          publicImageUrl: null,
        })),
        claimedRoles: new Set(['role-2']),
        devices: [
          { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: false, isSelf: true, roleName: '合成角色 2', online: true },
          { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: null, online: true },
        ],
      };
      if (settled && (parityId === 'sF' || parityId === 't2s1')) {
      } else {
      }
      break;
    }

    case 't2s3':
    case 't2s4':
    case 't2s5': {
      app.applyDownloadShowcase(
        parityId === 't2s3'
          ? (settled ? 'done' : 'running')
          : parityId === 't2s4'
            ? (settled ? 'done' : 'space')
            : (settled ? 'running' : 'offline'),
      );
      app.stage = 'inGame';
      app.myRoleId = 'role-1';
      app.downloadSkipped = false;
      app.downloadDisabled = false;
      app.online = parityId !== 't2s5' || settled;
      if (parityId === 't2s5' && settled) {
        // 设计稿 t2s5 终态是「已重新连上」但仍停在断点续传页（`#t2s5.online` + `.status` 金点），
        // 真实流程重连后会切到 progress 页；为对齐母本按设计稿各类比例注入 ready 前缀
        // （角色本 15/15、流程手册 8/10、真相 3/8、线索卡 24/24），并保留 downloadFailed 让界面留在断点视图。
        const per = 512 * 1024;
        const rolePaths = Array.from({ length: 15 }, (_, i) => `/tablet/role/role-3/page/${i + 1}`);
        const handPaths = Array.from({ length: 10 }, (_, i) => `/tablet/handbook/page/${i + 1}`);
        const truthPaths = Array.from({ length: 8 }, (_, i) => `/tablet/truth/page/${i + 1}`);
        const cardPaths = Array.from({ length: 24 }, (_, i) => `/tablet/cards/card-${i + 1}/front`);
        const ordered = [
          ...rolePaths,
          ...handPaths.slice(0, 8),
          ...truthPaths.slice(0, 3),
          ...cardPaths,
          ...handPaths.slice(8),
          ...truthPaths.slice(3),
        ];
        app.readerCache.seedShowcase(ordered, 50, per, {
          busy: false,
          error: '和电脑断开了，请重试。',
        });
        app.online = true;
        app.downloadFailed = true;
      }
      if (parityId === 't2s4') {
        app.downloadSpaceShortage = settled
          ? { requiredBytes: 84 * 1024 * 1024, availableBytes: 120 * 1024 * 1024 }
          : { requiredBytes: 84 * 1024 * 1024, availableBytes: 38 * 1024 * 1024 };
      }
      break;
    }

    case 'sG': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const mkCard = (
        id: string,
        name: string,
        group: string,
        order: number,
        available: boolean,
        hasBack = false,
      ) => ({
        cardId: id,
        displayName: name,
        groupName: group,
        sourceOrder: order,
        isAvailable: available,
        hasBack,
        frontImageUrl: null,
        backImageUrl: null,
        frontRatio: 1.5,
      });
      // 目录顺序即分组顺序（orderCards 按 groupName 首次出现分组）。设计稿 sG 缩略条的正/背节奏是
      // 1 正 2 背 3 正 4 背 5 正 6 背 7 新（frags/b1tab.html:155），而新到的那张永远落在它分组末尾，
      // 所以把「地点」这一组放在目录最后，到达事件之后第 7 张才是新卡。
      const baseCards = [
        mkCard('sg-3', '染雨的船票', '回忆', 3, true, true),
        mkCard('sg-5', '铜怀表', '随身物品', 5, true, true),
        mkCard('sg-1', '站台旧信箱', '地点', 1, true, true),
        mkCard('sg-2', '廊下伞桶', '地点', 2, true, true),
        mkCard('sg-4', '阁楼门锁', '地点', 4, true, true),
        mkCard('sg-6', '花房木窗', '地点', 6, true, true),
        mkCard('sg-8', '地下室暗门', '第二轮搜证', 8, false, false),
      ];
      const extraCard = mkCard('sg-7', '钟楼铁钥', '地点', 7, true, true);
      // 设计稿 sG 是「刚收到新卡」那一刻：卡不是一开始就在目录里，而是挂载后由后端目录新增事件推来。
      // 这里以同样路径离开初态（先 6 张可用），由 `pushCards` 触发真实到达，app 才会亮起
      // 第 7 张缩略图的 .th.new、顶部 toast 与「全部」计数滚动——到达状态由数据决定，不靠场景名。
      app.catalog = {
        ...app.catalog,
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: settled ? [...baseCards.slice(0, 6), baseCards[6]!] : baseCards,
      };
      // 缩略条 1 正 2 背 3 正 4 背 5 正 6 背 7 新：背面对应第 2/4/6 张（sg-5 / sg-2 / sg-6）
      app.cardViews.set('sg-5', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('sg-2', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('sg-6', { seen: false, showBack: true, version: 0 });
      driver.trigger = (action: string) => {
        if (action === 'pushCards') {
          app.catalog = {
            ...app.catalog,
            cards: [...baseCards.slice(0, 6), extraCard, baseCards[6]!],
          };
          app.cardViews.set('sg-5', { seen: false, showBack: true, version: 0 });
          app.cardViews.set('sg-2', { seen: false, showBack: true, version: 0 });
          app.cardViews.set('sg-6', { seen: false, showBack: true, version: 0 });
          app.notify();
        }
      };
      break;
    }

    case 'sK': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = settled ? 3 : 2;
      // 封印页居中（设计稿 sK 900ms 槽位左移后的状态；正常路径受「未拆封页不可翻入」守卫约束，
      // 真机上封印页停在右侧槽位，按住同样可拆封）
      app.page = 3;
      app.catalog = {
        ...app.catalog,
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      driver.trigger = (action: string) => {
        if (action === 'goto3') {
          app.setPage(3);
          app.notify();
        }
      };
      break;
    }

    case 'sL': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.myRoleId = 'role-3';
      app.isAdmin = true;
      app.hasNewCards = true;
      app.catalog.claimedRoles.add('role-3');
      const slCards = [
        { cardId: 'sl-1', displayName: '站台信箱', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontImageUrl: null, backImageUrl: null, frontRatio: 1.4 },
        { cardId: 'sl-2', displayName: '旧船票', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: true, frontImageUrl: null, backImageUrl: null, frontRatio: 1.4 },
        { cardId: 'sl-3', displayName: '钟楼门锁', groupName: '地点', sourceOrder: 3, isAvailable: true, hasBack: true, frontImageUrl: null, backImageUrl: null, frontRatio: 1.4 },
      ];
      app.catalog = {
        ...app.catalog,
        cards: slCards,
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.api = makeShowcaseApi();
      app.ui = {
        ...app.ui,
        phaseTitle: settled ? '集中讨论' : '第一轮搜证',
        phaseIndex: settled ? 4 : 3,
        phaseCount: 7,
      };
      const baseMsgs: PublicMessage[] = [
        {
          sequence: 1,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '我想先去看看站台那边的信箱，这张封条的折痕有点奇怪。',
          createdAt: new Date(),
        },
        {
          sequence: 2,
          author: 'Host',
          kind: 'HostReply',
          text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。',
          createdAt: new Date(),
          blocks: [
            { kind: 'text', text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。' },
            {
              kind: 'clue_card',
              cards: slCards.map((c) => ({ cardId: c.cardId, label: c.displayName })),
            },
            { kind: 'entity_link', targetType: 'card', targetId: 'sl-1', label: '信箱封条' },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-3', label: '角色本', page: 2 },
            { kind: 'entity_link', targetType: 'manual_page', targetId: 'handbook', label: '流程手册', page: 1 },
          ],
        },
      ];
      app.messages = settled
        ? [
            ...baseMsgs,
            { sequence: 4, author: 'System', kind: 'FlowEvent', text: '第四环 · 集中讨论', createdAt: new Date() },
          ]
        : baseMsgs;
      app.ui = {
        ...app.ui,
        hint: settled ? null : '推进到「集中讨论」',
      };
      break;
    }

    case 'sM': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.messages = [];
      app.catalog = {
        ...app.catalog,
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = {
        ...app.ui,
        sessionId: 'parity-sm',
        contentGeneration: 1,
        phaseId: 'phase-sm',
        revision: 1,
        phaseTitle: '第一轮搜证',
        phaseIndex: 2,
        phaseCount: 7,
      };

      let snap: TabletSubmissionsSnapshot = {
        sessionId: 'parity-sm',
        generation: 1,
        phaseId: 'phase-sm',
        revision: 1,
        items: [
          {
            submissionId: 'sm-choice',
            kind: 'SecretChoice',
            title: '这一轮你去哪里？',
            options: ['查书房', '查走廊'],
            allowMultiple: false,
            requiredCount: 6,
            submittedCount: settled ? 6 : 2,
            allCollected: settled,
            revealed: false,
            mySubmission: settled ? { values: ['查书房'], submittedAt: '2026-12-04T20:00:00Z' } : null,
          },
          {
            submissionId: 'sm-code',
            kind: 'Passcode',
            title: '暗号',
            options: [],
            allowMultiple: false,
            requiredCount: 6,
            submittedCount: settled ? 6 : 2,
            allCollected: settled,
            revealed: false,
            mySubmission: settled ? { values: ['2741'], submittedAt: '2026-12-04T20:00:00Z' } : null,
          },
        ],
      };

      app.api = makeShowcaseApi({
        readSubmissions: async () => ({ status: 200, body: snap }),
        submitSubmission: async (_id: string, _ctx: unknown, values: readonly string[]) => {
          snap = {
            ...snap,
            items: snap.items.map((it) => ({
              ...it,
              submittedCount: 3,
              mySubmission: { values: [...values], submittedAt: '2026-12-04T20:01:00Z' },
            })),
          };
          return { status: 200, body: { ok: true, message: '已提交' } };
        },
      });

      driver.trigger = (action: string) => {
        if (action.startsWith('ring:')) {
          const count = Number(action.slice(5));
          snap = {
            ...snap,
            items: snap.items.map((it) => ({
              ...it,
              submittedCount: count,
              allCollected: count >= 6,
            })),
          };
          // 轻微递进 revision 触发 SecretSubmissionCard 立即刷新
          app.ui = { ...app.ui, revision: app.ui.revision + 1 };
          app.notify();
        }
      };
      break;
    }

    case 't3xs1': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 12;
      app.openedPages = 7;
      app.page = settled ? 6 : 4;
      app.bookViewOpen = settled;
      app.bookMorphProgress = settled ? 1 : 0;

      driver.trigger = (action: string) => {
        const dbg = (window as unknown as {
          __tabletBookDebug?: {
            enter: () => void;
            exit: () => void;
            setMorph: (p: number | null, m?: 'enter' | 'exit') => void;
            animateMorph: (
              from: number,
              to: number,
              dur: number,
              m: 'enter' | 'exit',
              endSpread: boolean | null,
              pinchEase?: boolean,
            ) => void;
            setSpread: (opened: boolean) => void;
          };
        }).__tabletBookDebug;

        if (action.startsWith('pinch:')) {
          const [, dir, fStr, tStr, dStr] = action.split(':');
          dbg?.animateMorph(
            Number(fStr),
            Number(tStr),
            Number(dStr),
            dir === 'exit' ? 'exit' : 'enter',
            null,
            true,
          );
        } else if (action.startsWith('morphEnter:')) {
          dbg?.setMorph(Number(action.slice(11)), 'enter');
        } else if (action.startsWith('morphExit:')) {
          dbg?.setMorph(Number(action.slice(10)), 'exit');
        } else if (action.startsWith('settleEnter:')) {
          const [, fStr, dStr] = action.split(':');
          dbg?.animateMorph(Number(fStr), 1, Number(dStr ?? 680), 'enter', true, false);
        } else if (action.startsWith('settleExit:')) {
          const [, fStr, dStr] = action.split(':');
          dbg?.animateMorph(Number(fStr), 0, Number(dStr ?? 620), 'exit', false, false);
        } else if (action.startsWith('setPage:')) {
          app.setPage(Number(action.slice(8)));
        }
      };
      break;
    }

    case 't3xs2':
    case 't3xs3': {
      app.stage = 'inGame';
      app.section = 'manual';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.handbookPageCount = 12;
      app.truthPageCount = 6;
      app.truthUnlocked = true;
      app.viewingTruthInHandbook = false;
      app.handbookPage = settled ? (parityId === 't3xs2' ? 9 : 8) : 4;
      app.truthPage = 1;

      driver.trigger = (action: string) => {
        const dbg = (window as unknown as {
          __tabletBookDebug?: { setScrub: (p: number | null) => void };
        }).__tabletBookDebug;
        if (action.startsWith('setPage:')) {
          const p = Number(action.slice(8));
          if (app.viewingTruthInHandbook) app.setTruthPage(p);
          else app.setHandbookPage(p);
        } else if (action === 'scrub:off') {
          dbg?.setScrub(null);
        } else if (action.startsWith('scrub:')) {
          dbg?.setScrub(Number(action.slice(6)));
        }
      };
      break;
    }

    case 't3s2': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 15;
      app.page = settled ? 3 : 2;
      break;
    }

    case 't3s5': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 12;
      app.openedPages = 4;
      app.page = settled ? 2 : 4;
      app.readerJumpOpen = false;
      break;
    }

    case 't3s6': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 15;
      app.page = 2;
      app.themePref = settled ? 'light' : 'dark';
      app.readingLayout = settled ? 'spread' : 'orig';
      app.paperTone = settled ? 'eye' : 'orig';
      app.flipMode = 'slide';
      app.readingSheetOpen = settled;
      break;
    }

    case 't3s7': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 15;
      app.page = 2;
      app.online = false;

      driver.trigger = (action: string) => {
        if (action === 'reconnect') {
          app.online = true;
          app.notify();
          [7, 8, 99].forEach((nextFrom, idx) => {
            setTimeout(() => {
              app.notify();
            }, 180 + idx * 160);
          });
          setTimeout(() => {
            app.notify();
          }, 1400);
        }
      };
      break;
    }

    case 't4s1': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 2;
      app.page = 2;
      app.readerPenOpen = true;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      app.readerNotes.setShowcaseInMemory(true);
      app.readerNotes.tool = settled ? 'highlighter' : 'pen';
      app.readerNotes.penColorKey = settled ? 'brass' : 'ink';
      app.readerNotes.penWidthRatio = settled ? 0.68 : 0.45;
      app.readerNotes.setPageStrokes(2, []);


      const s1Pts = [
        { x: 0.088, y: 0.354 },
        { x: 0.245, y: 0.358 },
        { x: 0.48, y: 0.355 },
        { x: 0.675, y: 0.362 },
        { x: 0.815, y: 0.357 },
      ];
      const s2Pts = Array.from({ length: 17 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        return { x: 0.805 + Math.cos(a) * 0.036, y: 0.464 + Math.sin(a) * 0.025 };
      });
      const s3Pts = [
        { x: 0.092, y: 0.546 },
        { x: 0.32, y: 0.544 },
        { x: 0.625, y: 0.548 },
      ];
      const s4Pts = [
        { x: 0.078, y: 0.72 },
        { x: 0.34, y: 0.718 },
        { x: 0.65, y: 0.722 },
        { x: 0.865, y: 0.724 },
      ];

      driver.trigger = (action: string) => {
        if (action === 'drawInitial') {
          const strokes = [
            { tool: 'pen' as const, color: APP_COLORS.nightText, width: 0.006, points: s1Pts },
          ];
          app.readerNotes.setPageStrokes(2, strokes);
          setTimeout(() => {
            app.readerNotes.setPageStrokes(2, [
              ...strokes,
              { tool: 'pen', color: APP_COLORS.nightText, width: 0.006, points: s2Pts },
            ]);
          }, 550);
          setTimeout(() => {
            app.readerNotes.setPageStrokes(2, [
              ...strokes,
              { tool: 'pen', color: APP_COLORS.nightText, width: 0.006, points: s2Pts },
              { tool: 'pen', color: APP_COLORS.nightText, width: 0.006, points: s3Pts },
            ]);
          }, 1150);
          setTimeout(() => {
            app.readerNotes.tool = 'highlighter';
            app.readerNotes.penColorKey = 'brass';
            app.readerNotes.penWidthRatio = 0.68;
            app.notify();
          }, 1900);
          setTimeout(() => {
            app.readerNotes.setPageStrokes(2, [
              ...strokes,
              { tool: 'pen', color: APP_COLORS.nightText, width: 0.006, points: s2Pts },
              { tool: 'pen', color: APP_COLORS.nightText, width: 0.006, points: s3Pts },
              { tool: 'highlighter', color: designAlpha(COLORS.night.brass, 0.42), width: 0.045, points: s4Pts },
            ]);
          }, 2700);
        } else if (action === 'clearAbort') {
          const t0 = performance.now();
          const dur = 580;
          const stepUp = (now: number) => {
            const p = Math.min(1, (now - t0) / dur) * 0.5;
            app.notify();
            if (now - t0 < dur) {
              requestAnimationFrame(stepUp);
            } else {
              const r0 = performance.now();
              const stepDown = (rNow: number) => {
                const rp = 0.5 * Math.max(0, 1 - (rNow - r0) / 220);
                app.notify();
                if (rNow - r0 < 220) requestAnimationFrame(stepDown);
                else {
                  app.notify();
                }
              };
              requestAnimationFrame(stepDown);
            }
          };
          requestAnimationFrame(stepUp);
        } else if (action === 'clearCommit') {
          const t0 = performance.now();
          const dur = 1150;
          const step = (now: number) => {
            const p = Math.min(1, (now - t0) / dur);
            app.notify();
            if (p < 1) {
              requestAnimationFrame(step);
            } else {
              app.readerNotes.clearPageStrokes(2);
              app.notify();
            }
          };
          requestAnimationFrame(step);
        }
      };
      break;
    }

    case 't4s2': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 2;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      app.readerNotes.setShowcaseInMemory(true);
      app.scratchpadPageCount = settled ? 2 : 1;
      app.scratchpadPage = settled ? 2 : 1;
      app.readerNotes.setScratchStrokes(1, []);
      app.readerNotes.setScratchStrokes(2, []);


      const ovalPts = Array.from({ length: 21 }, (_, i) => {
        const a = (i / 20) * Math.PI * 2;
        return { x: (110 + Math.cos(a) * 42) / 540, y: (116 + Math.sin(a) * 24) / 560 };
      });
      const arcConnectorPts = [
        { x: 152 / 540, y: 112 / 560 },
        { x: 210 / 540, y: 116 / 560 },
        { x: 256 / 540, y: 128 / 560 },
        { x: 292 / 540, y: 148 / 560 },
      ];
      const boxPts = [
        { x: 294 / 540, y: 146 / 560 },
        { x: 374 / 540, y: 146 / 560 },
        { x: 374 / 540, y: 196 / 560 },
        { x: 294 / 540, y: 196 / 560 },
        { x: 294 / 540, y: 146 / 560 },
      ];
      const tailPts = [
        { x: 398 / 540, y: 162 / 560 },
        { x: 458 / 540, y: 164 / 560 },
        { x: 508 / 540, y: 176 / 560 },
        { x: 528 / 540, y: 184 / 560 },
      ];

      driver.trigger = (action: string) => {
        if (action === 'sketchSeq') {
          const all = [
            { tool: 'pen' as const, color: COLORS.night.brass, width: 0.0048, points: ovalPts },
            { tool: 'pen' as const, color: COLORS.night.ink, width: 0.0044, points: arcConnectorPts },
            { tool: 'pen' as const, color: COLORS.night.ink, width: 0.0044, points: boxPts },
            { tool: 'pen' as const, color: COLORS.night.brass, width: 0.0044, points: tailPts },
          ];
          app.readerNotes.setScratchStrokes(1, [all[0]!]);
          setTimeout(() => app.readerNotes.setScratchStrokes(1, all.slice(0, 2)), 420);
          setTimeout(() => app.readerNotes.setScratchStrokes(1, all.slice(0, 3)), 840);
          setTimeout(() => app.readerNotes.setScratchStrokes(1, all), 1250);
          setTimeout(() => {
            const t0 = performance.now();
            const dur = 1100;
            const step = (now: number) => {
              const t = Math.min(1, (now - t0) / dur);
              const e = 1 - Math.pow(1 - t, 3);
              app.notify();
              if (t < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          }, 1900);
          setTimeout(() => {
            app.addScratchpadPage();
          }, 3550);
        }
      };
      break;
    }

    case 't4s3': {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 15;
      app.openedPages = 2;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      app.readerNotes.setShowcaseInMemory(true);

      const initialEntries = [
        { id: 'n3', page: 2, text: '时间线核对：八点半之前他还在廊下。', createdAt: '20:14', phaseTitle: '第一轮搜证' },
        { id: 'n2', page: 1, text: '车站管理员提到镇上的图书室在大树后面。', createdAt: '19:52', phaseTitle: '开场' },
        { id: 'n1', page: 1, text: '白瓷杯边缘有淡淡的茶渍，与到达时间对不上。', createdAt: '19:46', phaseTitle: '开场' },
      ];
      if (settled) {
        const added = {
          id: 'n4',
          page: 2,
          text: '管家八点半还在书房门口。',
          createdAt: '20:18',
          phaseTitle: '第一轮搜证',
        };
        app.readerNotes.seedEntries([added, ...initialEntries]);
        app.readerNotes.triggerNoteFlash('n4');
      } else {
        app.readerNotes.seedEntries(initialEntries);
        app.readerNotes.activeNoteEntryId = null;
      }


      driver.trigger = (action: string) => {
        if (action === 'noteFlow') {
          const fullText = '管家八点半还在书房门口。';
          let idx = 0;
          const timer = setInterval(() => {
            idx += 1;
            app.readerNotes.setDraftText(fullText.slice(0, idx));
            if (idx >= fullText.length) {
              clearInterval(timer);
              setTimeout(() => {
                app.readerNotes.setDraftText('');
                app.readerNotes.seedEntries([
                  { id: 'n4', page: 2, text: fullText, createdAt: '20:18', phaseTitle: '第一轮搜证' },
                  ...initialEntries,
                ]);
              }, 350);
              setTimeout(() => {
                app.setPage(2);
                app.readerNotes.triggerNoteFlash('n4');
              }, 1150);
            }
          }, 70);
        }
      };
      break;
    }

    case 't4s4': {
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        devices: [
          { id: 'd1', label: '1号 · 林夕的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 1', online: true },
          { id: 'd2', label: '2号 · 陈默的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 2', online: true },
          { id: 'd4', label: '4号 · 阿木的 iPad', isAdmin: false, isSelf: false, roleName: '合成角色 4', online: true },
        ],
      };
      app.serverAddress = '192.168.1.20:5188';
      app.rolePageCount = 15;
      app.openedPages = 2;
      app.page = 2;
      app.catalog.claimedRoles.clear();
      app.catalog.claimedRoles.add('role-1');
      app.catalog.claimedRoles.add('role-2');
      app.catalog.claimedRoles.add('role-4');


      if (settled) {
        app.stage = 'pickRole';
        app.myRoleId = null;
        app.roleSheetOpen = false;
        app.releasedSeatNotice = '已退回选角界面 · 3 号座现可重新认领';
        app.releasedRoleId = 'role-3';
      } else {
        app.catalog.claimedRoles.add('role-3');
        app.stage = 'inGame';
        app.section = 'book';
        app.myRoleId = 'role-3';
        app.roleSheetOpen = true;
      }

      driver.trigger = (action: string) => {
        if (action === 'exportPdf') {
          app.notify();
          const t0 = performance.now();
          const dur = 1500;
          const step = (now: number) => {
            const p = Math.min(1, (now - t0) / dur);
            app.notify();
            if (p < 1) {
              requestAnimationFrame(step);
            } else {
              app.notify();
            }
          };
          requestAnimationFrame(step);
        } else if (action === 'holdAbort') {
          const t0 = performance.now();
          const dur = 600;
          const stepUp = (now: number) => {
            const p = Math.min(1, (now - t0) / dur) * 0.52;
            app.notify();
            if (now - t0 < dur) {
              requestAnimationFrame(stepUp);
            } else {
              const r0 = performance.now();
              const stepDown = (rNow: number) => {
                const rp = 0.52 * Math.max(0, 1 - (rNow - r0) / 240);
                app.notify();
                if (rNow - r0 < 240) requestAnimationFrame(stepDown);
                else {
                  app.notify();
                }
              };
              requestAnimationFrame(stepDown);
            }
          };
          requestAnimationFrame(stepUp);
        } else if (action === 'holdExit') {
          const t0 = performance.now();
          const dur = 1100;
          const step = (now: number) => {
            const p = Math.min(1, (now - t0) / dur);
            app.notify();
            if (p < 1) {
              requestAnimationFrame(step);
            } else {
              app.roleSheetOpen = false;
              app.setReleasedNotice('已退回选角界面 · 3 号座现可重新认领', 'role-3');
              app.release();
              if (app.stage !== 'pickRole') {
                app.stage = 'pickRole';
                app.myRoleId = null;
                app.catalog.claimedRoles.delete('role-3');
                app.notify();
              }
            }
          };
          requestAnimationFrame(step);
        }
      };
      break;
    }

    case 't5s1': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const c1: ClueCard = {
        cardId: 't5-1-card',
        displayName: '站台纸条',
        groupName: '地点',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      };
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: settled ? [c1] : [],
      };
      app.cardViews.clear();
      app.cardViews.set(c1.cardId, { seen: false, showBack: false, version: 0 });

      driver.trigger = (action: string) => {
        if (action === 'dropFirst') {
          app.catalog = {
            ...app.catalog,
            cards: [c1],
          };
          app.notify();
        }
      };
      break;
    }

    case 't5s2': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const mk = (id: string, name: string, group: string, order: number, avail = true): ClueCard => ({
        cardId: id,
        displayName: name,
        groupName: group,
        sourceOrder: order,
        isAvailable: avail,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      });
      const cards: ClueCard[] = [
        mk('t5-c1', '书房', '地点', 1, true),
        mk('t5-c2', '窗台水迹', '地点', 2, true),
        mk('t5-c3', '书桌手记', '地点', 3, true),
        mk('t5-c4', '长廊', '地点', 4, true),
        mk('t5-c5', '旧照片', '回忆', 1, true),
        mk('t5-c6', '铜钥匙', '随身物品', 1, true),
        mk('t5-c7', '八点半', '时间线', 1, false),
        mk('t5-c8', '主仆关系', '人物关系', 1, false),
        mk('t5-c9', '阁楼锁', '第二轮搜证', 1, false),
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards,
      };
      app.cardViews.clear();
      app.cardViews.set('t5-c2', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-c4', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-c6', { seen: false, showBack: true, version: 0 });
      break;
    }

    case 't5s3':
    case 't5s4': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      app.pendingFocusCardId = parityId === 't5s4' ? 't5-g1' : null;
      const mk = (id: string, name: string, group: string, order: number): ClueCard => ({
        cardId: id,
        displayName: name,
        groupName: group,
        sourceOrder: order,
        isAvailable: true,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      });
      const cards: ClueCard[] = [
        mk('t5-g1', '书房', '地点', 1),
        mk('t5-g2', '窗台水迹', '地点', 2),
        mk('t5-g3', '书桌手记', '地点', 3),
        mk('t5-g4', '长廊', '地点', 4),
        mk('t5-g5', '旧照片', '回忆', 1),
        mk('t5-g6', '铜钥匙', '随身物品', 1),
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards,
      };
      app.cardViews.clear();
      app.cardViews.set('t5-g1', {
        seen: settled,
        showBack: false,
        version: 0,
      });
      app.cardViews.set('t5-g2', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-g3', { seen: false, showBack: false, version: 0 });
      app.cardViews.set('t5-g4', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-g5', { seen: false, showBack: false, version: 0 });
      app.cardViews.set('t5-g6', { seen: false, showBack: true, version: 0 });

      break;
    }

    case 't5s5': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const mk = (id: string, name: string, group: string, order: number): ClueCard => ({
        cardId: id,
        displayName: name,
        groupName: group,
        sourceOrder: order,
        isAvailable: true,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      });
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: [
          mk('t5-z1', '书房', '地点', 1),
          mk('t5-z2', '窗台水迹', '地点', 2),
          mk('t5-z3', '书桌手记', '地点', 3),
          mk('t5-z4', '长廊', '地点', 4),
          mk('t5-z5', '旧照片', '回忆', 1),
          mk('t5-z6', '铜钥匙', '随身物品', 1),
        ],
      };
      app.cardViews.clear();
      app.cardViews.set('t5-z2', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-z4', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-z6', { seen: false, showBack: true, version: 0 });

      driver.trigger = (action: string) => {
        if (action === 'pinchIn') {
          app.notify();
        } else if (action === 'pinchOut') {
          app.notify();
        }
      };
      break;
    }

    case 't5s6': {
      app.stage = 'inGame';
      app.section = 'cards';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 1;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const mk = (id: string, name: string, group: string, order: number, hasBack = true): ClueCard => ({
        cardId: id,
        displayName: name,
        groupName: group,
        sourceOrder: order,
        isAvailable: true,
        hasBack,
        frontWidth: 150,
        frontHeight: 100,
      });
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: [
          mk('t5-single', '信箱字条', '地点', 1, false),
          mk('t5-s2', '窗台水迹', '地点', 2, true),
          mk('t5-s3', '书桌手记', '地点', 3, true),
          mk('t5-s4', '长廊', '地点', 4, true),
          mk('t5-s5', '旧照片', '回忆', 1, true),
          mk('t5-s6', '铜钥匙', '随身物品', 1, true),
        ],
      };
      app.cardViews.clear();
      app.cardViews.set('t5-single', { seen: false, showBack: false, version: 0 });
      app.cardViews.set('t5-s2', { seen: false, showBack: true, version: 0 });
      app.cardViews.set('t5-s4', { seen: false, showBack: false, version: 0 });
      app.cardViews.set('t5-s6', { seen: false, showBack: true, version: 0 });

      break;
    }

    case 't7s1': {
      app.stage = 'inGame';
      app.section = 'book';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 3;
      app.openedPages = 3;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: Array.from({ length: 6 }, (_, i) => ({
          roleId: `role-${i + 1}`,
          displayName: `合成角色 ${i + 1}`,
          isAvailable: true,
        })),
      };
      const t7Phases = [
        '开场说明',
        '读第一幕',
        '第一轮搜证',
        '集中讨论',
        '第二轮搜证',
        '投票指认',
        '真相揭秘',
      ].map((title, idx) => ({
        title,
        status: (idx < 2 ? 'Done' : idx === 2 ? 'Current' : 'Upcoming') as 'Done' | 'Current' | 'Upcoming',
      }));
      app.ui = {
        ...app.ui,
        hint: null,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
        releasedMaterialCount: 2,
        pendingMaterialCount: 0,
        phases: t7Phases,
      };
      app.phaseSheetOpen = settled;
      break;
    }

    case 't7s2': {
      app.stage = 'inGame';
      app.section = 'book';
      app.isAdmin = true;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 3;
      app.openedPages = 3;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        devices: [
          { id: 'd1', label: '平板 1', isAdmin: true, isSelf: true, online: true },
          { id: 'd2', label: '平板 2', isAdmin: false, isSelf: false, online: true },
          { id: 'd3', label: '平板 3', isAdmin: true, isSelf: false, online: true },
        ],
      };
      const t7Phases = [
        '开场说明',
        '读第一幕',
        '第一轮搜证',
        '集中讨论',
        '第二轮搜证',
        '投票指认',
        '真相揭秘',
      ].map((title, idx) => ({
        title,
        status: (idx < 2 ? 'Done' : idx === 2 ? 'Current' : 'Upcoming') as 'Done' | 'Current' | 'Upcoming',
      }));
      app.ui = {
        ...app.ui,
        hint: null,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
        releasedMaterialCount: settled ? 4 : 2,
        pendingMaterialCount: 0,
        phases: t7Phases,
        controls: [
          { kind: 'Advance', label: '进入下一环 · 集中讨论', visible: true, enabled: true },
          { kind: 'RevertPhase', label: '退回上一环', visible: true, enabled: true },
          { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
          { kind: 'Complete', label: '结束推进 · 复盘', visible: true, enabled: true },
          { kind: 'PauseResume', label: '暂停', visible: true, enabled: true },
        ],
      };
      app.phaseSheetOpen = settled;
      app.executeFlow = async () => {
        return { ok: true, message: '' };
      };
      break;
    }

    case 't7s3': {
      app.stage = 'inGame';
      app.section = 'book';
      app.isAdmin = true;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 3;
      app.openedPages = 3;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        devices: [
          { id: 'dev1', label: '1号 · 林夕的 iPad', roleName: '沈知微', isAdmin: true, isSelf: true, online: true },
          { id: 'dev2', label: '2号 · 陈默的 iPad', roleName: '顾言', isAdmin: settled, isSelf: false, online: true },
          { id: 'dev3', label: '3号 · 阿木的 iPad', roleName: '陆明', isAdmin: !settled, isSelf: false, online: true },
          { id: 'dev4', label: '4号 · 朵拉的 iPad', roleName: '庄朵拉', isAdmin: false, isSelf: false, online: false },
        ],
      };
      app.ui = {
        ...app.ui,
        hint: null,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
      };
      app.adminAction = async () => {
        return { ok: true, message: '' };
      };
      break;
    }

    case 't7s4': {
      app.stage = 'inGame';
      app.section = 'book';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 3;
      app.openedPages = 3;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      const t7Phases = [
        '开场说明',
        '读第一幕',
        '第一轮搜证',
        '集中讨论',
        '第二轮搜证',
        '投票指认',
        '真相揭秘',
      ].map((title, idx) => ({
        title,
        status: (idx < 2 ? 'Done' : idx === 2 ? 'Current' : 'Upcoming') as 'Done' | 'Current' | 'Upcoming',
      }));
      app.ui = {
        ...app.ui,
        hint: null,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
        releasedMaterialCount: 2,
        pendingMaterialCount: 0,
        phases: t7Phases,
      };
      app.phaseSheetOpen = settled;
      break;
    }

    case 't7s5': {
      app.stage = 'inGame';
      app.section = 'book';
      app.isAdmin = true;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.rolePageCount = 3;
      app.openedPages = 3;
      app.page = 2;
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      const t7Phases = [
        '开场说明',
        '读第一幕',
        '第一轮搜证',
        '集中讨论',
        '第二轮搜证',
        '投票指认',
        '真相揭秘',
      ].map((title, idx) => ({
        title,
        status: (idx < 2 ? 'Done' : idx === 2 ? 'Current' : 'Upcoming') as 'Done' | 'Current' | 'Upcoming',
      }));
      app.ui = {
        ...app.ui,
        hint: null,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
        phases: t7Phases,
        // 管理与场控入口来自真实快照：三种二次确认（推进 / 公开真相 / 暂停）都要能点到
        controls: [
          { kind: 'Advance', label: '进入下一环 · 集中讨论', visible: true, enabled: true },
          { kind: 'RevertPhase', label: '退回上一环', visible: true, enabled: true },
          { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
          { kind: 'Complete', label: '结束推进 · 复盘', visible: true, enabled: true },
          { kind: 'PauseResume', label: '暂停 / 继续', visible: true, enabled: true },
        ],
      };
      app.phaseSheetOpen = true;
      app.executeFlow = async () => ({ ok: true, message: '' });
      break;
    }

    case 't7s6': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.messages = [];
      app.catalog = {
        ...app.catalog,
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
      };
      app.ui = {
        ...app.ui,
        sessionId: 'parity-t7s6',
        contentGeneration: 1,
        phaseId: 'phase-t7s6',
        revision: 1,
        phaseTitle: '第一轮搜证',
        phaseIndex: 3,
        phaseCount: 7,
      };

      let snap: TabletSubmissionsSnapshot = {
        sessionId: 'parity-t7s6',
        generation: 1,
        phaseId: 'phase-t7s6',
        revision: 1,
        items: [
          {
            submissionId: 't7-short',
            kind: 'SecretText',
            title: '你最后一次看见怀表是在哪里？',
            options: [],
            allowMultiple: false,
            requiredCount: 6,
            submittedCount: settled ? 6 : 2,
            allCollected: settled,
            revealed: false,
            mySubmission: settled
              ? { values: ['在钟楼二层的窗台上，表链压着半张车票。'], submittedAt: '2026-12-04T20:00:00Z' }
              : null,
          },
        ],
      };
      app.api = makeShowcaseApi({
        readSubmissions: async () => ({ status: 200, body: snap }),
        submitSubmission: async (_id: string, _ctx: unknown, values: readonly string[]) => {
          snap = {
            ...snap,
            items: snap.items.map((it) => ({
              ...it,
              submittedCount: 3,
              mySubmission: { values: [...values], submittedAt: '2026-12-04T20:01:00Z' },
            })),
          };
          return { status: 200, body: { ok: true, message: '已提交' } };
        },
      });
      driver.trigger = (action: string) => {
        if (action.startsWith('ring:')) {
          const count = Number(action.slice(5));
          snap = {
            ...snap,
            items: snap.items.map((it) => ({
              ...it,
              submittedCount: count,
              allCollected: count >= 6,
            })),
          };
          app.ui = { ...app.ui, revision: app.ui.revision + 1 };
          app.notify();
        }
      };
      break;
    }

    case 't6s1': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = true;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      const t6Cards: ClueCard[] = [
        { cardId: 't6-f1', displayName: '信箱封条', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-f2', displayName: '站台长椅', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-f3', displayName: '半张车票', groupName: '随身物品', sourceOrder: 3, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: t6Cards,
      };
      app.cardViews.clear();
      app.cardViews.set('t6-f1', { seen: true, showBack: true, version: 0 });
      app.cardViews.set('t6-f2', { seen: true, showBack: false, version: 0 });
      app.cardViews.set('t6-f3', { seen: true, showBack: false, version: 0 });

      const baseMessages: PublicMessage[] = [
        {
          sequence: 1,
          author: '合成角色 1',
          speakerName: '合成角色 1',
          speakerSeat: 1,
          isPeer: true,
          kind: 'PlayerSpeech',
          text: '站台长椅下面压着半张车票，时间写着六点一刻。',
          enterDelayMs: settled ? undefined : 180,
          createdAt: new Date('2026-12-04T20:00:00Z'),
        },
        {
          sequence: 2,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '我想先去看看站台那边的信箱，这张折痕有点奇怪。',
          enterDelayMs: settled ? undefined : 500,
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
        {
          sequence: 3,
          author: 'Host',
          kind: 'HostReply',
          text: '',
          enterDelayMs: settled ? undefined : 820,
          createdAt: new Date('2026-12-04T20:00:20Z'),
          blocks: [
            { kind: 'text', text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。' },
            { kind: 'clue_card', layout: 'fan', cards: [{ cardId: 't6-f1', label: '信箱封条', side: 'back' }, { cardId: 't6-f2', label: '站台长椅' }, { cardId: 't6-f3', label: '半张车票' }] },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-f1', label: '信箱封条' },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-3', label: '角色本 · 第 2 页', page: 2 },
            { kind: 'entity_link', targetType: 'manual_page', targetId: 'manual', label: '流程手册 · 第 1 页', page: 1 },
          ],
        },
      ];

      if (settled) {
        app.ui = { ...app.ui, phaseTitle: '集中讨论', phaseIndex: 4, phaseCount: 7 };
        app.messages = [
          ...baseMessages,
          { sequence: 4, author: 'System', kind: 'FlowEvent', text: '第四环 · 集中讨论', isGoldDivider: true, createdAt: new Date('2026-12-04T20:00:40Z') },
        ];
      } else {
        app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
        app.messages = baseMessages;
      }

      app.ui = {
        ...app.ui,
        hint: settled ? null : '推进到「集中讨论」',
      };
      break;
    }

    case 't6s2': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const t6Cards: ClueCard[] = [
        { cardId: 't6-f1', displayName: '信箱封条', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-f2', displayName: '站台长椅', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-f3', displayName: '半张车票', groupName: '随身物品', sourceOrder: 3, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: t6Cards,
      };
      app.cardViews.clear();
      app.cardViews.set('t6-f1', { seen: true, showBack: true, version: 0 });
      app.cardViews.set('t6-f2', { seen: true, showBack: false, version: 0 });
      app.cardViews.set('t6-f3', { seen: true, showBack: false, version: 0 });
      app.messages = [
        {
          sequence: 1,
          author: '合成角色 2',
          speakerName: '合成角色 2',
          speakerSeat: 2,
          isPeer: true,
          kind: 'PlayerSpeech',
          text: '廊下的雨衣袖口还是湿的，刚刚有人出去过。',
          enterDelayMs: settled ? undefined : 180,
          createdAt: new Date('2026-12-04T20:00:00Z'),
        },
        {
          sequence: 2,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '我想先去看看站台那边的信箱，这张折痕有点奇怪。',
          enterDelayMs: settled ? undefined : 520,
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
        {
          sequence: 3,
          author: 'Host',
          kind: 'HostReply',
          text: '',
          enterDelayMs: settled ? undefined : 860,
          createdAt: new Date('2026-12-04T20:00:20Z'),
          blocks: [
            { kind: 'text', text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。' },
            { kind: 'clue_card', layout: 'fan', cards: [{ cardId: 't6-f1', label: '信箱封条', side: 'back' }, { cardId: 't6-f2', label: '站台长椅' }, { cardId: 't6-f3', label: '半张车票' }] },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-f1', label: '信箱封条' },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-3', label: '角色本 · 第 2 页', page: 2 },
            { kind: 'entity_link', targetType: 'manual_page', targetId: 'manual', label: '流程手册 · 第 1 页', page: 1 },
          ],
        },
      ];

      app.ui = {
        ...app.ui,
        hint: '推进到「集中讨论」',
      };
      break;
    }

    case 't6s3': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: [],
      };
      app.messages = [
        {
          sequence: 1,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '',
          enterDelayMs: settled ? undefined : 180,
          createdAt: new Date('2026-12-04T20:00:00Z'),
          blocks: [
            {
              kind: 'audio_clip',
              cueId: 't6s3-0',
              label: '我 · 玩家原声',
              url: '/tablet/audio/recording/t6s3-0',
              durationSeconds: 13,
              metaLabel: '我 · 玩家原声',
              alignment: 'right',
              demoFraction: settled ? 8 / 13 : 0,
            },
          ],
        },
        {
          sequence: 2,
          author: 'Host',
          kind: 'HostReply',
          text: '',
          enterDelayMs: settled ? undefined : 420,
          createdAt: new Date('2026-12-04T20:00:10Z'),
          blocks: [
            {
              kind: 'audio_clip',
              cueId: 't6s3-1',
              label: '主持人 · 私聊专属',
              url: '/tablet/audio/recording/t6s3-1',
              durationSeconds: 13,
              targetRoleId: 'role-3',
              isPrivate: true,
              metaLabel: '主持人 · 私聊专属',
              alignment: 'left',
            },
          ],
        },
        {
          sequence: 3,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '',
          enterDelayMs: settled ? undefined : 660,
          createdAt: new Date('2026-12-04T20:00:20Z'),
          blocks: [
            {
              kind: 'audio_clip',
              cueId: 't6s3-2',
              label: '稍早记录',
              url: '/tablet/audio/recording/t6s3-2',
              durationSeconds: 13,
              isExpired: true,
              metaLabel: '稍早记录',
              alignment: 'right',
            },
          ],
        },
      ];


      break;
    }

    case 't6s4': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const t6Cards: ClueCard[] = [
        { cardId: 't6-g1', displayName: '书房记事', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-g2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-g3', displayName: '长廊足印', groupName: '地点', sourceOrder: 3, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: t6Cards,
      };
      app.cardViews.clear();
      app.cardViews.set('t6-g1', { seen: true, showBack: false, version: 0 });
      app.cardViews.set('t6-g2', { seen: true, showBack: false, version: 0 });
      app.cardViews.set('t6-g3', { seen: true, showBack: false, version: 0 });
      app.messages = [
        {
          sequence: 1,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '我想先去看看站台那边的信箱，这张折痕有点奇怪。',
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
        {
          sequence: 2,
          author: 'Host',
          kind: 'HostReply',
          text: '',
          createdAt: new Date('2026-12-04T20:00:20Z'),
          blocks: [
            { kind: 'text', text: '信箱周边的几张公开线索已经放在桌面，你可以点开这组卡片翻看正反两面。' },
            { kind: 'clue_card', layout: 'fan', cards: [{ cardId: 't6-g1', label: '书房记事' }, { cardId: 't6-g2', label: '窗台水迹' }, { cardId: 't6-g3', label: '长廊足印' }] },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-g1', label: '书房记事' },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-g2', label: '窗台水迹' },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-g3', label: '长廊足印' },
          ],
        },
      ];

      if (settled) {
      }
      break;
    }

    case 't6s5': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const t6PickCards: ClueCard[] = [
        { cardId: 't6-p1', displayName: '书房记事', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-p2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-p3', displayName: '长廊足印', groupName: '地点', sourceOrder: 3, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
        { cardId: 't6-p4', displayName: '旧照片', groupName: '回忆', sourceOrder: 4, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: t6PickCards,
      };
      app.cardViews.clear();
      app.messages = [
        {
          sequence: 1,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '我想先去看看站台那边的信箱，这张折痕有点奇怪。',
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
        {
          sequence: 2,
          author: 'Host',
          kind: 'HostReply',
          text: '已为你在桌面展开全部线索缩略图，可多选后一并引用到发言里。',
          createdAt: new Date('2026-12-04T20:00:20Z'),
        },
      ];

      if (settled) {
      }
      break;
    }

    case 't6s6': {
      app.stage = 'inGame';
      app.section = 'whisper';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const photoCard: ClueCard = {
        cardId: 't6-photo',
        displayName: '旧照片',
        groupName: '回忆',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      };
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: [photoCard],
      };
      app.cardViews.clear();
      app.cardViews.set('t6-photo', { seen: true, showBack: true, version: 0 });
      const hostPhotoMsg = {
        sequence: 2,
        role: 'assistant' as const,
        text: '',
        createdAt: new Date('2026-12-04T20:00:10Z'),
        blocks: [
          { kind: 'text' as const, text: '建议先翻看 **旧照片背面** 的手写日期，再对照你角色本第 2 页在图书馆停留的记录。' },
          { kind: 'clue_card' as const, layout: 'photo' as const, cards: [{ cardId: 't6-photo', label: '旧照片', side: 'back' as const, hasBack: true, badge: '旧照片 · 背面' }] },
        ],
      };
      const userPhotoMsg = {
        sequence: 1,
        role: 'user' as const,
        text: '主持人，这张旧照片背面写着的时间跟我剧本里对不上。',
        createdAt: new Date('2026-12-04T20:00:00Z'),
      };
      app.whisperMessages = settled ? [userPhotoMsg, hostPhotoMsg] : [userPhotoMsg];


      driver.trigger = (action: string) => {
        if (action === 'hostArrive') {
          if (!app.whisperMessages.some((m) => m.sequence === 2)) {
            app.whisperMessages = [userPhotoMsg, hostPhotoMsg];
            app.notify();
          }
        }
      };
      break;
    }

    case 't6s7': {
      app.stage = 'inGame';
      app.section = 'whisper';
      app.isAdmin = false;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const photoCard: ClueCard = {
        cardId: 't6-photo',
        displayName: '旧照片',
        groupName: '回忆',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: true,
        frontWidth: 150,
        frontHeight: 100,
      };
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: [photoCard],
      };
      app.cardViews.clear();
      app.cardViews.set('t6-photo', { seen: true, showBack: true, version: 0 });
      app.whisperMessages = [
        {
          sequence: 1,
          role: 'user',
          text: '主持人，这张旧照片背面写着的时间跟我剧本里对不上。',
          enterDelayMs: settled ? undefined : 200,
          createdAt: new Date('2026-12-04T20:00:00Z'),
        },
        {
          sequence: 2,
          role: 'assistant',
          text: '',
          enterDelayMs: settled ? undefined : 620,
          createdAt: new Date('2026-12-04T20:00:10Z'),
          blocks: [
            { kind: 'text', text: '建议先翻看 **旧照片背面** 的手写日期，再对照你角色本第 2 页在图书馆停留的记录。' },
            { kind: 'clue_card', layout: 'clue', cards: [{ cardId: 't6-photo', label: '旧照片', side: 'back', hasBack: true, badge: '旧照片（背面）', meta: '回忆线索 · 仅你已读' }] },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-3', label: '回到角色本第 2 页', page: 2 },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-photo', label: '查看铜钥匙' },
          ],
        },
      ];

      driver.trigger = (action: string) => {
        if (action === 'start') {
          app.notify();
        }
      };
      break;
    }

    case 't6s8': {
      app.stage = 'inGame';
      app.section = 'talk';
      app.isAdmin = false;
      app.online = settled;
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      app.unreadTalk = 0;
      app.ui = { ...app.ui, phaseTitle: '第一轮搜证', phaseIndex: 3, phaseCount: 7 };
      const t6OfflineCards: ClueCard[] = [
        { cardId: 't6-f1', displayName: '信箱封条', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 150, frontHeight: 100 },
      ];
      app.catalog = {
        ...app.catalog,
        storyTitle: '雨停之前',
        roles: app.catalog.roles.map((r, i) => ({ ...r, displayName: `合成角色 ${i + 1}` })),
        cards: t6OfflineCards,
      };
      app.messages = [
        {
          sequence: 1,
          author: 'Host',
          kind: 'HostReply',
          text: '',
          createdAt: new Date('2026-12-04T20:00:00Z'),
          blocks: [
            { kind: 'text', text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 核对时间线。' },
            { kind: 'entity_link', targetType: 'card', targetId: 't6-f1', label: '信箱封条' },
            { kind: 'entity_link', targetType: 'role_page', targetId: 'role-3', label: '角色本 · 第 2 页', page: 2 },
          ],
        },
        {
          sequence: 2,
          author: 'Player',
          kind: 'PlayerSpeech',
          text: '站台时钟停在六点一刻，我再核对一下车票背面。',
          pending: !settled,
          settled: false,
          enterDelayMs: settled ? undefined : 350,
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
      ];
      app.whisperMessages = [
        {
          sequence: 1,
          role: 'assistant',
          text: '建议先翻看 **旧照片背面** 的手写日期，再对照你角色本第 2 页记录。',
          createdAt: new Date('2026-12-04T20:00:00Z'),
        },
        {
          sequence: 2,
          role: 'user',
          text: '主持人，我的角色本第 2 页写的是六点半。',
          pending: !settled,
          settled: false,
          createdAt: new Date('2026-12-04T20:00:10Z'),
        },
      ];


      driver.trigger = (action: string) => {
        if (action === 'start') {
          app.notify();
        } else if (action === 'reconnect') {
          app.online = true;
          app.messages = app.messages.map((m) =>
            m.pending ? { ...m, pending: false, settled: true } : m,
          );
          app.whisperMessages = app.whisperMessages.map((m) =>
            m.pending ? { ...m, pending: false, settled: true } : m,
          );
          app.notify();
          setTimeout(() => {
            app.messages = app.messages.map((m) =>
              m.settled ? { ...m, settled: false } : m,
            );
            app.whisperMessages = app.whisperMessages.map((m) =>
              m.settled ? { ...m, settled: false } : m,
            );
            app.notify();
          }, 900);
        } else if (action === 'mode:priv') {
          app.select('whisper');
        } else if (action === 'mode:pub') {
          app.select('talk');
        }
      };
      break;
    }

    default: {
      app.stage = 'inGame';
      app.section = 'book';
      app.myRoleId = 'role-3';
      app.catalog.claimedRoles.add('role-3');
      break;
    }
  }

  if (typeof window !== 'undefined') {
    window.__tabletShowcase = app;
    window.__tabletParity = driver;
  }

  // 为所有 ?parity= 场景统一注入与设计稿一致的灰线占位图（不影响真实流程）
  const isDay = app.themePref === 'light';
  const prevApi = app.api;
  const prevImageSource = prevApi?.imageSource?.bind(prevApi);
  const placeholderImageSource = (reqPath: string) => {
    const custom = prevImageSource ? prevImageSource(reqPath) : null;
    if (custom) return custom;
    if (parityId === 't3s7') {
      const m = /\/source\/(\d+)/.exec(reqPath);
      const p = m ? Number.parseInt(m[1]!, 10) : 1;
      if (!app.online && p > 6) return null;
    }
    return parityPlaceholderImage(reqPath, isDay, parityId);
  };
  if (prevApi) {
    app.api = Object.assign(Object.create(Object.getPrototypeOf(prevApi)), prevApi, {
      imageSource: placeholderImageSource,
    });
  } else if (!['sH', 't1s1', 't1s2', 't1s3', 't1s4', 't1s5'].includes(parityId)) {
    app.api = makeShowcaseApi({ imageSource: placeholderImageSource });
  }

  return { active: true, forceCameraUnavailable };
}
