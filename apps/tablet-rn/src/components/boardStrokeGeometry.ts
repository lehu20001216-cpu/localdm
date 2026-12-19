import type { BoardRect, BoardStroke, BoardStrokePoint } from '../data/personalBoardStore';
import type { SharedBoardElement, SharedBoardLassoSelection, SharedBoardStroke } from '../data/sharedBoardStore';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SmoothedStrokeSample extends Vec2 {
  width: number;
}

export interface StrokeWidthOptions {
  /** 传入与 points 等长的真实触控笔压力数组（0..1）；有效值优先于速度模拟 */
  pressures?: readonly (number | undefined)[];
  /** 最小线宽倍率，默认 0.45 */
  minScale?: number;
  /** 最大线宽倍率，默认 1.65 */
  maxScale?: number;
  /** 无 timeOffset 时的默认采样间隔（秒），默认 0.016 */
  defaultDtSeconds?: number;
  /** 速度上限（px/s），达到此速度时按最细处理，默认 1400 */
  maxSpeedPxPerSec?: number;
  /** 起止笔锋轻收（仅在无显式 width 且速度模拟时生效），默认 true */
  taperEnds?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function normalizePressure(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  if (raw <= 0) return undefined;
  return clamp(raw, 0.05, 1);
}

/**
 * 计算每个采样点的渲染线宽：
 * 1. 若点本身已带有效 width（如来自 iPad PencilKit 同步），直接保留。
 * 2. 若提供了真实触控笔 pressure，按压力线性映射并做平滑滤波。
 * 3. 否则按书写速度模拟压力：慢写粗、快写细，并做 EMA 平滑避免突变。
 */
export function computePointWidths(
  points: readonly BoardStrokePoint[],
  baseWidth: number,
  options: StrokeWidthOptions = {},
): number[] {
  const count = points.length;
  if (count === 0) return [];
  const safeBase = Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 3.2;
  const minScale = options.minScale ?? 0.45;
  const maxScale = options.maxScale ?? 1.65;
  const defaultDt = options.defaultDtSeconds ?? 0.016;
  const maxSpeed = options.maxSpeedPxPerSec ?? 1400;
  const taperEnds = options.taperEnds ?? true;
  const pressures = options.pressures;

  const hasExplicitWidths = points.some((pt) => typeof pt.width === 'number' && Number.isFinite(pt.width) && pt.width > 0);
  if (hasExplicitWidths) {
    return points.map((pt) =>
      typeof pt.width === 'number' && Number.isFinite(pt.width) && pt.width > 0
        ? clamp(pt.width, safeBase * 0.25, safeBase * 4)
        : safeBase,
    );
  }

  const hasPressureData =
    Array.isArray(pressures) &&
    pressures.length === count &&
    pressures.some((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);

  const widths: number[] = [];
  if (hasPressureData) {
    let smoothed = normalizePressure(pressures[0]) ?? 0.5;
    for (let i = 0; i < count; i++) {
      const p = normalizePressure(pressures[i]) ?? smoothed;
      smoothed = smoothed * 0.45 + p * 0.55;
      const scale = minScale + (maxScale - minScale) * smoothed;
      widths.push(safeBase * scale);
    }
    return widths;
  }

  // Velocity-simulated pressure: slow -> thick, fast -> thin.
  let smoothedScale = 1.0;
  for (let i = 0; i < count; i++) {
    let rawScale = 1.0;
    if (i > 0) {
      const prev = points[i - 1]!;
      const curr = points[i]!;
      const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      const tPrev = typeof prev.timeOffset === 'number' && Number.isFinite(prev.timeOffset) ? prev.timeOffset : (i - 1) * defaultDt;
      const tCurr = typeof curr.timeOffset === 'number' && Number.isFinite(curr.timeOffset) ? curr.timeOffset : i * defaultDt;
      const dt = Math.max(0.004, tCurr - tPrev);
      const speed = dist / dt;
      // Nonlinear curve makes slow strokes noticeably fuller and fast flicks crisper.
      const normalized = clamp(speed / maxSpeed, 0, 1);
      const eased = 1 - Math.pow(normalized, 0.72);
      rawScale = minScale + (maxScale - minScale) * eased;
    } else if (count > 1) {
      const first = points[0]!;
      const second = points[1]!;
      const dist = Math.hypot(second.x - first.x, second.y - first.y);
      const t0 = typeof first.timeOffset === 'number' && Number.isFinite(first.timeOffset) ? first.timeOffset : 0;
      const t1 = typeof second.timeOffset === 'number' && Number.isFinite(second.timeOffset) ? second.timeOffset : defaultDt;
      const dt = Math.max(0.004, t1 - t0);
      const normalized = clamp(dist / dt / maxSpeed, 0, 1);
      rawScale = minScale + (maxScale - minScale) * (1 - Math.pow(normalized, 0.72));
      smoothedScale = rawScale;
    }
    smoothedScale = smoothedScale * 0.68 + rawScale * 0.32;
    widths.push(safeBase * smoothedScale);
  }

  if (taperEnds && count >= 3) {
    widths[0] = widths[0]! * 0.72;
    widths[count - 1] = widths[count - 1]! * 0.68;
  }
  return widths;
}

/**
 * 在提交笔迹时把计算好的宽度写回 points[].width，保持 BoardStrokePoint 数据格式不变。
 */
export function attachComputedWidthsToPoints(
  points: readonly BoardStrokePoint[],
  baseWidth: number,
  options: StrokeWidthOptions = {},
): BoardStrokePoint[] {
  const widths = computePointWidths(points, baseWidth, options);
  return points.map((pt, idx) => ({
    ...pt,
    width: Math.round((widths[idx] ?? baseWidth) * 100) / 100,
  }));
}

function dedupeClosePoints(points: readonly BoardStrokePoint[], widths: readonly number[], minDist = 0.5): SmoothedStrokeSample[] {
  const out: SmoothedStrokeSample[] = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const w = widths[i] ?? 3.2;
    if (out.length === 0) {
      out.push({ x: pt.x, y: pt.y, width: w });
      continue;
    }
    const prev = out[out.length - 1]!;
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= minDist || i === points.length - 1) {
      out.push({ x: pt.x, y: pt.y, width: w });
    }
  }
  return out;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * 对原始点列执行 Catmull-Rom 样条插值平滑，同时平滑插值线宽。
 */
export function smoothStrokeSamples(
  samples: readonly SmoothedStrokeSample[],
  subdivisionsPerSegment = 4,
): SmoothedStrokeSample[] {
  const n = samples.length;
  if (n <= 2) return samples.map((s) => ({ ...s }));
  const steps = Math.max(1, Math.min(8, Math.round(subdivisionsPerSegment)));
  const out: SmoothedStrokeSample[] = [{ ...samples[0]! }];

  for (let i = 0; i < n - 1; i++) {
    const p0 = samples[Math.max(0, i - 1)]!;
    const p1 = samples[i]!;
    const p2 = samples[i + 1]!;
    const p3 = samples[Math.min(n - 1, i + 2)]!;
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const localSteps = segLen < 2 ? 1 : segLen < 8 ? Math.min(2, steps) : steps;

    for (let s = 1; s <= localSteps; s++) {
      const t = s / localSteps;
      out.push({
        x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRom(p0.y, p1.y, p2.y, p3.y, t),
        width: Math.max(0.4, catmullRom(p0.width, p1.width, p2.width, p3.width, t)),
      });
    }
  }
  return out;
}

function appendCapArc(
  target: Vec2[],
  center: Vec2,
  radius: number,
  startAngle: number,
  endAngle: number,
  segments = 6,
): void {
  let delta = endAngle - startAngle;
  while (delta <= -Math.PI) delta += Math.PI * 2;
  while (delta > Math.PI) delta -= Math.PI * 2;
  for (let i = 1; i < segments; i++) {
    const a = startAngle + (delta * i) / segments;
    target.push({
      x: center.x + Math.cos(a) * radius,
      y: center.y + Math.sin(a) * radius,
    });
  }
}

/**
 * 将原始笔迹点生成闭合变宽外轮廓多边形（圆头圆角），可直接送入 Skia Path 填充绘制。
 */
export function buildVariableWidthOutline(
  points: readonly BoardStrokePoint[],
  baseWidth: number,
  options: StrokeWidthOptions = {},
): Vec2[] {
  if (points.length === 0) return [];
  const rawWidths = computePointWidths(points, baseWidth, options);
  const samples = dedupeClosePoints(points, rawWidths);
  if (samples.length === 0) return [];

  if (samples.length === 1) {
    const only = samples[0]!;
    const r = Math.max(0.8, only.width / 2);
    const circle: Vec2[] = [];
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      circle.push({ x: only.x + Math.cos(a) * r, y: only.y + Math.sin(a) * r });
    }
    return circle;
  }

  const smooth = smoothStrokeSamples(samples, 4);
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  const normals: Vec2[] = [];

  for (let i = 0; i < smooth.length; i++) {
    const prev = smooth[Math.max(0, i - 1)]!;
    const next = smooth[Math.min(smooth.length - 1, i + 1)]!;
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len < 1e-5) {
      normals.push(normals[normals.length - 1] ?? { x: 0, y: 1 });
    } else {
      tx /= len;
      ty /= len;
      normals.push({ x: -ty, y: tx });
    }
    const n = normals[i]!;
    const r = Math.max(0.35, smooth[i]!.width / 2);
    left.push({ x: smooth[i]!.x + n.x * r, y: smooth[i]!.y + n.y * r });
    right.push({ x: smooth[i]!.x - n.x * r, y: smooth[i]!.y - n.y * r });
  }

  const lastCenter = smooth[smooth.length - 1]!;
  const lastNormal = normals[normals.length - 1]!;
  const lastRadius = Math.max(0.35, lastCenter.width / 2);
  const lastLeftAngle = Math.atan2(lastNormal.y, lastNormal.x);
  const lastRightAngle = Math.atan2(-lastNormal.y, -lastNormal.x);

  const firstCenter = smooth[0]!;
  const firstNormal = normals[0]!;
  const firstRadius = Math.max(0.35, firstCenter.width / 2);
  const firstLeftAngle = Math.atan2(firstNormal.y, firstNormal.x);
  const firstRightAngle = Math.atan2(-firstNormal.y, -firstNormal.x);

  const outline: Vec2[] = [...left];
  // End cap from left to right around forward tangent
  appendCapArc(outline, lastCenter, lastRadius, lastLeftAngle, lastRightAngle, 6);
  for (let i = right.length - 1; i >= 0; i--) {
    outline.push(right[i]!);
  }
  // Start cap from right back to left around backward tangent
  appendCapArc(outline, firstCenter, firstRadius, firstRightAngle, firstLeftAngle, 6);
  return outline;
}

/**
 * 将闭合轮廓点转为二次贝塞尔平滑 SVG 路径字符串，供 Skia Path.MakeFromSVGString 使用。
 */
export function outlineToSvgPath(outline: readonly Vec2[]): string {
  const n = outline.length;
  if (n < 3) return '';
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  const mid = (a: Vec2, b: Vec2) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(outline[n - 1]!, outline[0]!);
  const parts: string[] = [`M ${fmt(start.x)} ${fmt(start.y)}`];
  for (let i = 0; i < n; i++) {
    const curr = outline[i]!;
    const next = outline[(i + 1) % n]!;
    const m = mid(curr, next);
    parts.push(`Q ${fmt(curr.x)} ${fmt(curr.y)} ${fmt(m.x)} ${fmt(m.y)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

// ---- Freehand Lasso Polygon Geometry ----

export function simplifyPolygon(points: readonly Vec2[], minDist = 4): Vec2[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  const out: Vec2[] = [{ x: points[0]!.x, y: points[0]!.y }];
  const minSq = minDist * minDist;
  for (let i = 1; i < points.length; i++) {
    const pt = points[i]!;
    const prev = out[out.length - 1]!;
    const dx = pt.x - prev.x;
    const dy = pt.y - prev.y;
    if (dx * dx + dy * dy >= minSq || i === points.length - 1) {
      out.push({ x: pt.x, y: pt.y });
    }
  }
  return out;
}

export function computePolygonBounds(polygon: readonly Vec2[]): BoardRect | null {
  if (polygon.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * 射线法判定点是否在自由多边形内部（支持凹多边形）。
 */
export function pointInPolygon(px: number, py: number, polygon: readonly Vec2[]): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i]!.x;
    const yi = polygon[i]!.y;
    const xj = polygon[j]!.x;
    const yj = polygon[j]!.y;
    const crossesY = yi > py !== yj > py;
    if (!crossesY) continue;
    const intersectX = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (px < intersectX) {
      inside = !inside;
    }
  }
  return inside;
}

function orientation(a: Vec2, b: Vec2, c: Vec2): number {
  const val = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(val) < 1e-6) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(a: Vec2, b: Vec2, c: Vec2): boolean {
  return (
    b.x <= Math.max(a.x, c.x) + 1e-6 &&
    b.x >= Math.min(a.x, c.x) - 1e-6 &&
    b.y <= Math.max(a.y, c.y) + 1e-6 &&
    b.y >= Math.min(a.y, c.y) - 1e-6
  );
}

export function segmentsIntersect(p1: Vec2, q1: Vec2, p2: Vec2, q2: Vec2): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

function pointInRect(pt: Vec2, rect: BoardRect): boolean {
  return pt.x >= rect.x && pt.x <= rect.x + rect.width && pt.y >= rect.y && pt.y <= rect.y + rect.height;
}

function rectsOverlap(a: BoardRect, b: BoardRect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

/**
 * 判断画板元素矩形是否与自由套索闭合路径相交或被其包含。
 */
export function elementIntersectsPolygon(rect: BoardRect, polygon: readonly Vec2[]): boolean {
  if (polygon.length < 3) return false;
  const polyBounds = computePolygonBounds(polygon);
  if (!polyBounds || !rectsOverlap(rect, polyBounds)) return false;

  // Center or any corner inside polygon
  const corners: Vec2[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
  const center: Vec2 = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  if (pointInPolygon(center.x, center.y, polygon)) return true;
  for (const c of corners) {
    if (pointInPolygon(c.x, c.y, polygon)) return true;
  }

  // Any polygon vertex inside element rect
  for (const pt of polygon) {
    if (pointInRect(pt, rect)) return true;
  }

  // Any polygon edge intersects any rect edge
  const rectEdges: Array<[Vec2, Vec2]> = [
    [corners[0]!, corners[1]!],
    [corners[1]!, corners[2]!],
    [corners[2]!, corners[3]!],
    [corners[3]!, corners[0]!],
  ];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    for (const [r1, r2] of rectEdges) {
      if (segmentsIntersect(a, b, r1, r2)) return true;
    }
  }
  return false;
}

/**
 * 判断笔迹是否落在自由套索闭合路径内（任一采样点在内，或线段穿越边界）。
 */
export function strokeIntersectsPolygon(
  stroke: Pick<BoardStroke, 'points'>,
  polygon: readonly Vec2[],
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) return false;
  for (const pt of stroke.points) {
    if (pointInPolygon(pt.x, pt.y, polygon)) return true;
  }
  for (let i = 0; i < stroke.points.length - 1; i++) {
    const s1 = stroke.points[i]!;
    const s2 = stroke.points[i + 1]!;
    for (let j = 0; j < polygon.length; j++) {
      const p1 = polygon[j]!;
      const p2 = polygon[(j + 1) % polygon.length]!;
      if (segmentsIntersect(s1, s2, p1, p2)) return true;
    }
  }
  return false;
}

/**
 * 基于自由套索闭合路径执行选区命中（不改数据模型与同步协议）。
 */
export function selectInPolygon(
  elements: readonly SharedBoardElement[],
  strokes: readonly SharedBoardStroke[],
  polygon: readonly Vec2[],
): SharedBoardLassoSelection {
  const simplified = simplifyPolygon(polygon, 3);
  const rect = computePolygonBounds(simplified) ?? { x: 0, y: 0, width: 1, height: 1 };
  const elementIds = elements
    .filter((el) => elementIntersectsPolygon(el, simplified))
    .map((el) => el.id);
  const boundElementSet = new Set(elementIds);
  const strokeIds = strokes
    .filter((s) => !s.boundElementId || !boundElementSet.has(s.boundElementId))
    .filter((s) => strokeIntersectsPolygon(s, simplified))
    .map((s) => s.id);
  return { rect, elementIds, strokeIds, ownStrokeIds: strokeIds };
}
