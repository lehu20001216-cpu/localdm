import type {
  BoardInkType,
  BoardStroke,
  BoardStrokeColor,
  BoardStrokeDocument,
  BoardStrokeMaskElement,
  BoardStrokeMaskOp,
  BoardStrokePoint,
} from '../../../modules/localdm-pencil-kit/src';

export const EMPTY_STROKE_DOCUMENT_JSON = '{"version":1,"strokes":[]}';

const VALID_INK_TYPES: ReadonlySet<BoardInkType> = new Set<BoardInkType>([
  'pen',
  'pencil',
  'marker',
  'monoline',
  'fountainPen',
  'watercolor',
  'crayon',
]);

export interface StrokeDocumentStats {
  strokeCount: number;
  pointCount: number;
  byteLength: number;
}

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeInkType(value: unknown): BoardInkType {
  if (typeof value === 'string' && VALID_INK_TYPES.has(value as BoardInkType)) {
    return value as BoardInkType;
  }
  return 'pen';
}

function normalizeColor(raw: unknown): BoardStrokeColor {
  if (!raw || typeof raw !== 'object') {
    return { r: 1, g: 1, b: 1, a: 1 };
  }
  const obj = raw as Record<string, unknown>;
  return {
    r: clamp01(obj.r, 1),
    g: clamp01(obj.g, 1),
    b: clamp01(obj.b, 1),
    a: clamp01(obj.a, 1),
  };
}

function normalizeTransform(raw: unknown): [number, number, number, number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 6) {
    return [1, 0, 0, 1, 0, 0];
  }
  return [
    finiteNumber(raw[0], 1),
    finiteNumber(raw[1], 0),
    finiteNumber(raw[2], 0),
    finiteNumber(raw[3], 1),
    finiteNumber(raw[4], 0),
    finiteNumber(raw[5], 0),
  ];
}

const MASK_OP_POINT_COUNTS: Record<BoardStrokeMaskOp, number> = {
  M: 2,
  L: 2,
  Q: 4,
  C: 6,
  Z: 0,
};

function normalizeMask(raw: unknown): BoardStrokeMaskElement[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const elements: BoardStrokeMaskElement[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const op = obj.op;
    if (op !== 'M' && op !== 'L' && op !== 'Q' && op !== 'C' && op !== 'Z') continue;
    const requiredLen = MASK_OP_POINT_COUNTS[op];
    if (requiredLen === 0) {
      elements.push({ op, points: [] });
      continue;
    }
    if (!Array.isArray(obj.points) || obj.points.length < requiredLen) continue;
    const pts: number[] = [];
    let valid = true;
    for (let i = 0; i < requiredLen; i += 1) {
      const n = obj.points[i];
      if (typeof n !== 'number' || !Number.isFinite(n)) {
        valid = false;
        break;
      }
      pts.push(n);
    }
    if (valid) {
      elements.push({ op, points: pts });
    }
  }
  return elements.length > 0 ? elements : undefined;
}

function normalizeRandomSeed(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const truncated = Math.trunc(raw);
  if (truncated < 0) return 0;
  if (truncated > 0xffffffff) return 0xffffffff;
  return truncated;
}

function normalizePoint(raw: unknown): BoardStrokePoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.x !== 'number' || !Number.isFinite(obj.x)) return null;
  if (typeof obj.y !== 'number' || !Number.isFinite(obj.y)) return null;
  const point: BoardStrokePoint = {
    x: obj.x,
    y: obj.y,
    timeOffset: Math.max(0, finiteNumber(obj.timeOffset, 0)),
    width: Math.max(0.1, finiteNumber(obj.width, 1)),
    height: Math.max(0.1, finiteNumber(obj.height, 1)),
    opacity: clamp01(obj.opacity, 1),
    force: Math.max(0, finiteNumber(obj.force, 0)),
    azimuth: finiteNumber(obj.azimuth, 0),
    altitude: finiteNumber(obj.altitude, Math.PI * 0.5),
  };
  if (typeof obj.secondaryScale === 'number' && Number.isFinite(obj.secondaryScale)) {
    point.secondaryScale = Math.max(0, obj.secondaryScale);
  }
  return point;
}

function normalizeStroke(raw: unknown): BoardStroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.points)) return null;
  const points: BoardStrokePoint[] = [];
  for (const item of obj.points) {
    const pt = normalizePoint(item);
    if (pt) points.push(pt);
  }
  if (points.length === 0) return null;
  const stroke: BoardStroke = {
    inkType: normalizeInkType(obj.inkType),
    color: normalizeColor(obj.color),
    transform: normalizeTransform(obj.transform),
    creationTime: finiteNumber(obj.creationTime, 0),
    points,
  };
  const randomSeed = normalizeRandomSeed(obj.randomSeed);
  if (randomSeed !== undefined) {
    stroke.randomSeed = randomSeed;
  }
  const mask = normalizeMask(obj.mask);
  if (mask !== undefined) {
    stroke.mask = mask;
  }
  return stroke;
}

export function createEmptyStrokeDocument(): BoardStrokeDocument {
  return { version: 1, strokes: [] };
}

export function normalizeBoardStrokeDocument(raw: unknown): BoardStrokeDocument {
  if (!raw || typeof raw !== 'object') {
    return createEmptyStrokeDocument();
  }
  const obj = raw as Record<string, unknown>;
  const rawStrokes = Array.isArray(obj.strokes) ? obj.strokes : [];
  const strokes: BoardStroke[] = [];
  for (const item of rawStrokes) {
    const normalized = normalizeStroke(item);
    if (normalized) strokes.push(normalized);
  }
  return {
    version: 1,
    strokes,
  };
}

export function parseBoardStrokeDocument(json: string): BoardStrokeDocument {
  if (!json || typeof json !== 'string') {
    return createEmptyStrokeDocument();
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return normalizeBoardStrokeDocument(parsed);
  } catch {
    return createEmptyStrokeDocument();
  }
}

export function serializeBoardStrokeDocument(doc: BoardStrokeDocument): string {
  const normalized = normalizeBoardStrokeDocument(doc);
  return JSON.stringify(normalized);
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function measureStrokeDocumentStats(docOrJson: BoardStrokeDocument | string): StrokeDocumentStats {
  const json = typeof docOrJson === 'string' ? docOrJson : serializeBoardStrokeDocument(docOrJson);
  const doc = typeof docOrJson === 'string' ? parseBoardStrokeDocument(docOrJson) : normalizeBoardStrokeDocument(docOrJson);
  let pointCount = 0;
  for (const stroke of doc.strokes) {
    pointCount += stroke.points.length;
  }
  return {
    strokeCount: doc.strokes.length,
    pointCount,
    byteLength: utf8ByteLength(json),
  };
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function createSampleStrokeDocument(): BoardStrokeDocument {
  return {
    version: 1,
    strokes: [
      {
        inkType: 'pen',
        color: { r: 0.96, g: 0.95, b: 0.9, a: 1 },
        transform: [1, 0, 0, 1, 0, 0],
        creationTime: 1700000000,
        points: [
          { x: 120, y: 180, timeOffset: 0, width: 3.6, height: 3.6, opacity: 1, force: 0.45, azimuth: 0.4, altitude: 1.1 },
          { x: 180, y: 170, timeOffset: 0.04, width: 4.8, height: 4.8, opacity: 1, force: 0.72, azimuth: 0.42, altitude: 1.05 },
          { x: 250, y: 195, timeOffset: 0.09, width: 4.2, height: 4.2, opacity: 0.95, force: 0.58, azimuth: 0.45, altitude: 1.08 },
          { x: 310, y: 185, timeOffset: 0.14, width: 2.8, height: 2.8, opacity: 0.85, force: 0.25, azimuth: 0.48, altitude: 1.15 },
        ],
      },
      {
        inkType: 'marker',
        color: { r: 0.93, g: 0.82, b: 0.6, a: 0.55 },
        transform: [1, 0, 0, 1, 12, 6],
        creationTime: 1700000005,
        points: [
          { x: 140, y: 260, timeOffset: 0, width: 16, height: 16, opacity: 0.55, force: 0.5, azimuth: 0.2, altitude: 0.95 },
          { x: 290, y: 260, timeOffset: 0.12, width: 16, height: 16, opacity: 0.55, force: 0.5, azimuth: 0.2, altitude: 0.95 },
        ],
      },
    ],
  };
}
