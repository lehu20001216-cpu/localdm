import { TIMELINE_INK_COLORS } from '../components/TimelineStrokeSurface';
import type { BoardStrokePoint } from '../data/personalBoardStore';
import { computeCellGeometry, timelineCellKey, type TimelineCellGeometry, type TimelineCellStroke, type TimelineEvent, type TimelineTick } from '../data/personalTimelineStore';
import { INK } from './colors';

/** 格子里的留白 */
export const GAP = 9;
const MAX_LINES = 4;

export interface Cell { at: number; span: number; left: number; width: number; strokes: readonly TimelineCellStroke[]; geo: TimelineCellGeometry; /** 笔迹最低到哪 */ inked: number }
export interface Block { event: TimelineEvent; from: number; to: number; left: number; width: number; top: number; height: number }
export interface Row { cells: Cell[]; blocks: Block[]; height: number }

/** 旧笔记把地点和内容分开存，新的只有一句话 */
export const eventText = (e: TimelineEvent) => [e.place, e.text].filter(Boolean).join(' ');

/** 估行数，不等排版量完。中文按一个字宽，其余按半个多一点 */
export function textLines(text: string, width: number, size: number) {
  return Math.min(MAX_LINES, text.split('\n').reduce((sum, line) => {
    const wide = [...line].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 1 : 0.6), 0);
    return sum + Math.max(1, Math.ceil((wide * size) / Math.max(size, width)));
  }, 0));
}

/** 一个人的一行：笔迹在上，打的字和线索依次往下放，放不下就长高。 */
export function layoutRow({ ticks, laneId, events, strokes, spans, colW, minH, font }: {
  ticks: readonly TimelineTick[]; laneId: string; events: readonly TimelineEvent[];
  strokes: Readonly<Record<string, readonly TimelineCellStroke[]>>; spans: Readonly<Record<string, number>>;
  colW: number; minH: number; font: number;
}): Row {
  const colWidths = Object.fromEntries(ticks.map(t => [t.id, colW]));
  const floor = ticks.map(() => 0);
  const cells: Cell[] = [];
  for (let at = 0; at < ticks.length;) {
    const key = timelineCellKey(laneId, ticks[at]!.id), list = strokes[key] ?? [];
    const geo = computeCellGeometry({ ticks, startTickIndex: at, span: spans[key] ?? 1, colWidths, strokes: list });
    geo.cols.forEach((col, i) => { floor[at + i] = col.bottom * col.scale; });
    cells.push({ at, span: geo.span, left: at * colW, width: geo.totalWidth, strokes: list, geo, inked: Math.max(...floor.slice(at, at + geo.span)) });
    at += geo.span;
  }
  const order = new Map(ticks.map((t, i) => [t.id, i]));
  const mine = events.filter(e => e.laneIds.includes(laneId)).map(event => {
    const a = order.get(event.startTickId) ?? order.get(event.endTickId) ?? -1, b = order.get(event.endTickId) ?? a;
    return { event, from: Math.min(a, b), to: Math.max(a, b) };
  }).filter(x => x.from >= 0).sort((x, y) => x.from - y.from || x.event.createdAt - y.event.createdAt);
  const blocks = mine.map((x): Block => {
    const width = (x.to - x.from + 1) * colW - GAP * 2;
    const top = Math.max(...floor.slice(x.from, x.to + 1)) + GAP;
    const height = x.event.kind === 'card' ? font * 5 : textLines(eventText(x.event), width - 24, font) * Math.round(font * 1.45) + 16;
    floor.fill(top + height, x.from, x.to + 1);
    return { ...x, left: x.from * colW + GAP, width, top, height };
  });
  const height = Math.ceil(Math.max(minH, ...floor.map(y => y + GAP)));
  // 下面没别的东西就铺到格子底
  blocks.forEach((b, i) => { if (!blocks.some((o, j) => j > i && o.from <= b.to && o.to >= b.from)) b.height = height - GAP - b.top; });
  return { cells, blocks, height };
}

/** 整格放大，笔迹跟着放大 */
export const zoom = (geo: TimelineCellGeometry, k: number): TimelineCellGeometry =>
  ({ ...geo, totalWidth: geo.totalWidth * k, cols: geo.cols.map(x => ({ ...x, left: x.left * k, width: x.width * k, scale: x.scale * k })) });

/** 屏上的一笔换回存档用的坐标：从哪一列落笔就归哪一列 */
export function toCell(geo: TimelineCellGeometry, points: readonly BoardStrokePoint[]) {
  const x0 = points[0]?.x ?? 0;
  const col = geo.cols.find(x => x0 < x.left + x.width) ?? geo.cols.at(-1)!;
  return { anchorTickId: col.tickId, points: points.map(p => ({ x: (p.x - col.left) / col.scale, y: p.y / col.scale })) };
}

/** 橡皮碰到的整笔擦掉，没碰到就返回原数组 */
export function erase(geo: TimelineCellGeometry, strokes: readonly TimelineCellStroke[], x: number, y: number, reach = 16) {
  const kept = strokes.filter(s => {
    const col = geo.cols.find(g => g.tickId === s.anchorTickId) ?? geo.cols[0]!;
    return !s.points.some(p => Math.hypot(col.left + p.x * col.scale - x, p.y * col.scale - y) <= reach);
  });
  return kept.length === strokes.length ? strokes : kept;
}

const ON_PAPER: Record<string, string> = {
  [TIMELINE_INK_COLORS.chalk]: INK, [TIMELINE_INK_COLORS.yellow]: '#8a6400', [TIMELINE_INK_COLORS.red]: '#a8352a',
  [TIMELINE_INK_COLORS.blue]: '#2b5797', [TIMELINE_INK_COLORS.green]: '#2c6839',
};
/** 笔色按深底存；落到黄纸或亮灯底上换成看得清的深色 */
export function inkOn(color: string, light: boolean) {
  if (!light) return color;
  const known = ON_PAPER[color.toLowerCase()];
  if (known) return known;
  const n = /^#[0-9a-f]{6}$/i.test(color) ? parseInt(color.slice(1), 16) : 0;
  return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 170 ? INK : color;
}
