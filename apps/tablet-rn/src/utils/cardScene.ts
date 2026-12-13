import { groupPath } from './clueIndex';
import { cardFrontAspectRatio, type ClueCard } from '../data/models';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface SceneItem extends Box {
  card: ClueCard;
}
export interface Scene {
  group: string;
  cy: number;
  widest: number;
  items: SceneItem[];
}
export type Tilt = { x: number; y: number };
export type Section = { name: string; cards: ClueCard[] };

export function splitTitle(name: string) {
  const { round, category, person } = groupPath(name);
  return { round, pre: person ? [round, category].filter(Boolean).join(' · ') : round, main: person || category };
}

export function titleSize(name: string, w: number, h: number) {
  const count = Math.max(1, Array.from(name).length);
  return Math.min(w < h ? 80 : 88, h * 0.13, (w - 60) / (count + (count - 1) * 0.14));
}

export function clamp(v: number, a: number, b: number) {
  'worklet';
  return Math.max(a, Math.min(b, v));
}
export function density(v: number) {
  return clamp(Math.round(v), 90, 340);
}
function ratio(card: ClueCard) {
  const r = cardFrontAspectRatio(card);
  return r && Number.isFinite(r) && r > 0 ? r : 1.5;
}
export function seenFraction(cards: readonly ClueCard[], seen: (id: string) => boolean) {
  const available = cards.filter((c) => c.isAvailable);
  return available.length ? available.filter((c) => seen(c.cardId)).length / available.length : 0;
}

export function buildScenes(groups: Section[], w: number, h: number, target: number): Scene[] {
  const portrait = h > w;
  const roomW = Math.max(1, w - Math.min(w * 0.24, portrait ? 150 : 210));
  const top = Math.min(portrait ? 340 : 290, h * 0.35);
  const roomH = Math.max(90, h - Math.min(portrait ? 190 : 150, h * 0.25) - top - 30);
  const gap = portrait ? 20 : 18;
  function fit(group: string, cards: ClueCard[]): Scene {
    let best = -1;
    let per = cards.length;
    for (let rows = 1; rows <= 3; rows++) {
      const n = Math.ceil(cards.length / rows);
      const lines = Math.ceil(cards.length / n);
      let hh = Math.min((roomH - (lines - 1) * 44) / lines, density(target) * 1.38);
      for (let i = 0; i < cards.length; i += n) {
        const row = cards.slice(i, i + n);
        hh = Math.min(hh, (roomW - (row.length - 1) * gap) / row.reduce((sum, c) => sum + ratio(c), 0));
      }
      if (hh > best + 8 || (best < 90 && hh >= 90) || rows === 1) {
        best = hh;
        per = n;
      }
    }
    const lines = Math.ceil(cards.length / per);
    const cy = top + roomH / 2;
    const items: SceneItem[] = [];
    let y = cy - ((lines - 1) * (best + 44)) / 2;
    for (let i = 0; i < cards.length; i += per) {
      const row = cards.slice(i, i + per);
      let x = w / 2 - (row.reduce((sum, c) => sum + ratio(c) * best, 0) + (row.length - 1) * gap) / 2;
      for (const card of row) {
        const width = ratio(card) * best;
        items.push({ card, x: x + width / 2, y, w: width, h: best });
        x += width + gap;
      }
      y += best + 44;
    }
    return { group, cy, items, widest: Math.max(...items.map((o) => o.w)) };
  }
  const scenes: Scene[] = [];
  for (const { name, cards } of groups) {
    const list = cards.filter((c) => c.isAvailable);
    for (let start = 0; start < list.length;) {
      // 无解时只拆这一组，不改变卡的相邻顺序或进度分母。
      let end = Math.min(list.length, start + Math.ceil(roomW / gap) * 3);
      let page = fit(name, list.slice(start, end));
      while (page.items[0]!.h < 90 && end > start + 1) {
        page = fit(name, list.slice(start, --end));
      }
      scenes.push(page);
      start = end;
    }
  }
  return scenes;
}

export function projectPoint(x: number, y: number, z: number, width: number, height: number, tilt: Tilt) {
  'worklet';
  const cx = width / 2,
    cy = height * 0.46;
  const rx = (tilt.y * Math.PI) / 180,
    ry = (tilt.x * Math.PI) / 180;
  const sx = (x - cx) * Math.cos(ry) + z * Math.sin(ry);
  const depth = z * Math.cos(ry) - (x - cx) * Math.sin(ry);
  const sy = (y - cy) * Math.cos(rx) - depth * Math.sin(rx);
  const sz = depth * Math.cos(rx) + (y - cy) * Math.sin(rx);
  const scale = 1250 / (1250 - sz);
  return { x: cx + sx * scale, y: cy + sy * scale, z: sz, scale };
}

export function projectCard(
  o: Box,
  k: number,
  count: number,
  cy: number,
  widest: number,
  width: number,
  height: number,
  d: number,
  tilt: Tilt,
  lift: number,
) {
  'worklet';
  const order = d > 0 ? k : count - 1 - k;
  const f = clamp((1 - Math.abs(d) * 1.7) * 1.45 - (order * 0.45) / Math.max(1, count - 1), 0, 1);
  const u = f * f * (3 - 2 * f),
    v = 1 - u;
  const mid = k - (count - 1) / 2,
    hop = Math.sin(Math.PI * u);
  const q = (o.x - width / 2) / (width / 2);
  const edge = width / 2 + (width / 2 + widest * 0.4 - 34) * clamp(d, -1.5, 1.5);
  const x = edge + mid * 2 + (o.x - edge - mid * 2) * u;
  const y = cy + (o.y - cy) * u - hop * 34;
  const z =
    (q * q * 150 - 40) * u + (-60 + (d > 0 ? count - k : k) * 7) * v + hop * (120 + order * 16) + lift * 70;
  const ry = -q * 34 * u - clamp(d * 1.6, -1, 1) * 52 * v;
  const point = projectPoint(x, y, z, width, height, tilt);
  return {
    ...point,
    ry: ry + tilt.x,
    rz: mid * 2.6 * v,
    seen: clamp(u * 3 - 2, 0, 1),
    glare: clamp(50 + (ry + tilt.x * 2.2) * 2.4, -30, 130) / 100,
  };
}

// 同屏行数优先，其次最小化每行宽度的平方和，最后一行不拉宽。
export function flatRows(cards: ClueCard[], width: number, target: number) {
  const list = cards.filter((c) => c.isAvailable);
  const gap = 26,
    h = density(target);
  const cost = [{ count: 0, score: 0, start: 0 }];
  for (let end = 1; end <= list.length; end++) {
    let used = 0,
      best = { count: Infinity, score: Infinity, start: 0 };
    for (let start = end - 1; start >= 0; start--) {
      used += ratio(list[start]!) * h + (start === end - 1 ? 0 : gap);
      if (used > width && start !== end - 1) break;
      const prev = cost[start]!,
        count = prev.count + 1,
        score = prev.score + used * used;
      if (count < best.count || (count === best.count && score < best.score)) best = { count, score, start };
    }
    cost.push(best);
  }
  const rows: Array<Array<{ card: ClueCard; width: number; height: number }>> = [];
  for (let end = list.length; end > 0;) {
    const start = cost[end]!.start;
    const height = Math.min(h, Math.max(1, width) / ratio(list[start]!));
    rows.unshift(list.slice(start, end).map((card) => ({ card, width: ratio(card) * height, height })));
    end = start;
  }
  return rows;
}
