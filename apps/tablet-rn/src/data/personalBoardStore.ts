import { nextBoardSpot } from '../components/boardConstants';
import { getPref, removePref, setPref } from './storage';
import {
  buildIsolationScopeKey,
  type AppClipboardItem,
  type BoardClipboardElementPayload,
  type BoardClipboardStrokePayload,
  type BoardIsolationScope,
} from './appClipboard';
import {
  defaultBoardFrameForEntry,
  formatRolePageSourceLabel,
  type NotebookCropRect,
  type NotebookEntry,
  type ReaderNotes,
} from './readerNotes';

export interface BoardStrokePoint {
  x: number;
  y: number;
  width?: number;
  opacity?: number;
  timeOffset?: number;
}

export interface BoardStroke {
  id: string;
  color: string;
  width: number;
  highlighter?: boolean;
  points: BoardStrokePoint[];
  boundEntryId?: string | null;
  authorRoleId?: string | null;
}

export interface BoardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SourceJumpValidationResult {
  allowed: boolean;
  reason?: 'role-mismatch' | 'page-locked' | 'invalid-page';
  message?: string;
}

export type PersonalBoardCommand =
  | { kind: 'add-stroke'; stroke: BoardStroke }
  | { kind: 'erase-strokes'; removed: Array<{ index: number; stroke: BoardStroke }> }
  | {
      kind: 'replace-strokes';
      removed: Array<{ index: number; stroke: BoardStroke }>;
      added: BoardStroke[];
    }
  | { kind: 'add-entry'; entry: NotebookEntry }
  | {
      kind: 'move-entry';
      entryId: string;
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      boundStrokeIds: string[];
    }
  | {
      kind: 'resize-entry';
      entryId: string;
      from: BoardRect & { autoWidth?: boolean | null };
      to: BoardRect & { autoWidth?: boolean | null };
    }
  | {
      kind: 'batch-paste';
      entries: NotebookEntry[];
      strokes: BoardStroke[];
    }
  | { kind: 'move-selection'; entries: Array<{ id: string; x: number; y: number }>; strokeIds: string[]; dx: number; dy: number }
  | { kind: 'update-entry-text'; entryId: string; fromText: string; toText: string }
  | {
      kind: 'delete-entry';
      entry: NotebookEntry;
      entryIndex: number;
      removedStrokes: Array<{ index: number; stroke: BoardStroke }>;
    }
  | {
      kind: 'clear-board';
      previousStrokes: BoardStroke[];
      previousEntries: NotebookEntry[];
    };

let nextBoardStrokeSeq = 0;

export function isStrokeFullyInsideRect(stroke: Pick<BoardStroke, 'points'>, rect: BoardRect): boolean {
  if (!stroke.points.length) return false;
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;
  for (const pt of stroke.points) {
    if (pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) {
      return false;
    }
  }
  return true;
}

export function translateBoardStroke(stroke: BoardStroke, dx: number, dy: number): BoardStroke {
  return {
    ...stroke,
    points: stroke.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
  };
}

/**
 * 出处跳回权限校验：核对当前角色身份与该页是否已拆封解锁，越权或未解锁不翻页。
 */
export function validateSourceJumpBack(params: {
  entry: Pick<NotebookEntry, 'page' | 'sourceRoleId'>;
  currentRoleId: string | null;
  openedPages: number;
  totalPages: number;
}): SourceJumpValidationResult {
  const { entry, currentRoleId, openedPages, totalPages } = params;
  if (entry.sourceRoleId && currentRoleId && entry.sourceRoleId !== currentRoleId) {
    return {
      allowed: false,
      reason: 'role-mismatch',
      message: '该出处属于其他角色，当前身份无法跳转',
    };
  }
  if (!Number.isSafeInteger(entry.page) || entry.page <= 0 || entry.page > totalPages) {
    return {
      allowed: false,
      reason: 'invalid-page',
      message: '该条目没有可跳回的角色本页码',
    };
  }
  if (entry.page > openedPages) {
    return {
      allowed: false,
      reason: 'page-locked',
      message: `第 ${entry.page} 页尚未拆封，请先拆封后再查看`,
    };
  }
  return { allowed: true };
}

/**
 * 把底层 NotebookEntry（含旧侧边文字笔记）无损映射为个人黑板上的元素排布：
 * 未设置坐标的旧笔记按页码升序纵向排开，保留原始 id、页码、文字与出处，一条不丢。
 */
export function resolveBoardEntriesWithLayout(
  entries: readonly NotebookEntry[],
): Array<{ entry: NotebookEntry; frame: BoardRect }> {
  const legacyOrdered = entries
    .filter((e) => typeof e.boardX !== 'number' || typeof e.boardY !== 'number')
    .slice()
    .sort((a, b) => {
      const pa = a.page > 0 ? a.page : Number.MAX_SAFE_INTEGER;
      const pb = b.page > 0 ? b.page : Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      return a.id.localeCompare(b.id);
    });
  const legacyRank = new Map<string, number>();
  legacyOrdered.forEach((e, idx) => legacyRank.set(e.id, idx));

  return entries.map((entry, idx) => {
    const rank = legacyRank.get(entry.id) ?? idx;
    const frame = defaultBoardFrameForEntry(entry, rank);
    return { entry, frame };
  });
}

function cloneStroke(stroke: BoardStroke): BoardStroke {
  return {
    ...stroke,
    points: stroke.points.map((pt) => ({ ...pt })),
  };
}

interface NativeBoardColorDTO {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface NativeBoardStrokePointDTO {
  x: number;
  y: number;
  timeOffset: number;
  width: number;
  height: number;
  opacity: number;
  force: number;
  azimuth: number;
  altitude: number;
}

interface NativeBoardStrokeDTO {
  id: string;
  inkType: string;
  color: NativeBoardColorDTO;
  points: NativeBoardStrokePointDTO[];
  boundEntryId?: string | null;
  authorRoleId?: string | null;
}

interface NativeBoardStrokeDocumentDTO {
  version: number;
  strokes: NativeBoardStrokeDTO[];
}

function hexToRgbaDTO(hex: string): NativeBoardColorDTO {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 6 || cleaned.length === 8) {
    const r = parseInt(cleaned.slice(0, 2), 16) / 255;
    const g = parseInt(cleaned.slice(2, 4), 16) / 255;
    const b = parseInt(cleaned.slice(4, 6), 16) / 255;
    const a = cleaned.length === 8 ? parseInt(cleaned.slice(6, 8), 16) / 255 : 1;
    if ([r, g, b, a].every(Number.isFinite)) {
      return { r, g, b, a };
    }
  }
  return { r: 0.957, g: 0.945, b: 0.902, a: 1 };
}

function rgbaDTOToHex(color: Partial<NativeBoardColorDTO> | undefined): string {
  const toByte = (v: unknown, fallback: number) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${toByte(color?.r, 0.957)}${toByte(color?.g, 0.945)}${toByte(color?.b, 0.902)}`;
}

export function serializeBoardStrokesToNativeJson(strokes: readonly BoardStroke[]): string {
  const doc: NativeBoardStrokeDocumentDTO = {
    version: 1,
    strokes: strokes.map((stroke) => {
      const color = hexToRgbaDTO(stroke.color);
      const width = Number.isFinite(stroke.width) && stroke.width > 0 ? stroke.width : 2.6;
      return {
        id: stroke.id,
        inkType: stroke.highlighter ? 'marker' : 'pen',
        color,
        points: stroke.points.map((pt, idx) => ({
          x: pt.x,
          y: pt.y,
          timeOffset: pt.timeOffset ?? idx * 0.016,
          width: pt.width ?? width,
          height: pt.width ?? width,
          opacity: pt.opacity ?? (stroke.highlighter ? 0.35 : 1),
          force: 1,
          azimuth: 0,
          altitude: 1.57,
        })),
        boundEntryId: stroke.boundEntryId ?? null,
        authorRoleId: stroke.authorRoleId ?? null,
      };
    }),
  };
  return JSON.stringify(doc);
}

export function parseNativeBoardStrokesJson(json: string): BoardStroke[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as Partial<NativeBoardStrokeDocumentDTO>;
    if (!Array.isArray(parsed.strokes)) return [];
    const result: BoardStroke[] = [];
    for (const item of parsed.strokes) {
      if (!item || !Array.isArray(item.points) || item.points.length === 0) continue;
      const points: BoardStrokePoint[] = [];
      for (const pt of item.points) {
        if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') continue;
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        points.push({
          x: pt.x,
          y: pt.y,
          width: typeof pt.width === 'number' && Number.isFinite(pt.width) ? pt.width : undefined,
          opacity: typeof pt.opacity === 'number' && Number.isFinite(pt.opacity) ? pt.opacity : undefined,
          timeOffset: typeof pt.timeOffset === 'number' && Number.isFinite(pt.timeOffset) ? pt.timeOffset : undefined,
        });
      }
      if (!points.length) continue;
      const firstWidth = points[0]?.width;
      result.push({
        id: typeof item.id === 'string' && item.id ? item.id : `bs-native-${++nextBoardStrokeSeq}`,
        color: rgbaDTOToHex(item.color),
        width: typeof firstWidth === 'number' && firstWidth > 0 ? firstWidth : 2.6,
        highlighter: item.inkType === 'marker',
        points,
        boundEntryId: typeof item.boundEntryId === 'string' ? item.boundEntryId : null,
        authorRoleId: typeof item.authorRoleId === 'string' ? item.authorRoleId : null,
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function computeBoardStrokesRenderSignature(strokes: readonly BoardStroke[]): string {
  if (!strokes.length) return '';
  return strokes
    .map((stroke) => {
      const tool = stroke.highlighter ? 'marker' : 'pen';
      const color = (stroke.color || '#f4f1e6').trim().toLowerCase();
      const width = Number.isFinite(stroke.width) && stroke.width > 0 ? Math.round(stroke.width * 100) : 260;
      const pts = stroke.points.map((pt) => `${Math.round(pt.x * 100)},${Math.round(pt.y * 100)}`).join(';');
      return `${tool}|${color}|${width}|${pts}`;
    })
    .join('\n');
}

export function strokeGeometryFingerprint(
  stroke: Pick<BoardStroke, 'color' | 'width' | 'points'>,
): string {
  const first = stroke.points[0];
  const last = stroke.points[stroke.points.length - 1];
  return `${stroke.color}|${Math.round((stroke.width ?? 2.6) * 10)}|${stroke.points.length}|${Math.round(first?.x ?? 0)},${Math.round(first?.y ?? 0)}|${Math.round(last?.x ?? 0)},${Math.round(last?.y ?? 0)}`;
}

export function diffStrokesByFingerprint<T extends Pick<BoardStroke, 'color' | 'width' | 'points'>>(
  prev: readonly T[],
  next: readonly BoardStroke[],
): {
  kept: T[];
  removed: Array<{ index: number; stroke: T }>;
  added: BoardStroke[];
} {
  const prevMap = new Map<string, Array<{ index: number; stroke: T }>>();
  prev.forEach((stroke, index) => {
    const fp = strokeGeometryFingerprint(stroke);
    const bucket = prevMap.get(fp);
    if (bucket) bucket.push({ index, stroke });
    else prevMap.set(fp, [{ index, stroke }]);
  });

  const added: BoardStroke[] = [];
  const matchedIndices = new Set<number>();
  for (const s of next) {
    const fp = strokeGeometryFingerprint(s);
    const bucket = prevMap.get(fp);
    if (bucket && bucket.length > 0) {
      const matched = bucket.shift()!;
      matchedIndices.add(matched.index);
    } else if (s.points.length > 0) {
      added.push(s);
    }
  }

  const kept: T[] = [];
  const removed: Array<{ index: number; stroke: T }> = [];
  prev.forEach((stroke, index) => {
    if (matchedIndices.has(index)) kept.push(stroke);
    else removed.push({ index, stroke });
  });
  return { kept, removed, added };
}

function sanitizeStoredBoardStrokes(raw: unknown): BoardStroke[] {
  if (!Array.isArray(raw)) return [];
  const result: BoardStroke[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!Array.isArray(rec.points)) continue;
    const points: BoardStrokePoint[] = [];
    for (const pt of rec.points) {
      if (!pt || typeof pt !== 'object') continue;
      const p = pt as Record<string, unknown>;
      if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      points.push({
        x: p.x,
        y: p.y,
        width: typeof p.width === 'number' && Number.isFinite(p.width) ? p.width : undefined,
        opacity: typeof p.opacity === 'number' && Number.isFinite(p.opacity) ? p.opacity : undefined,
        timeOffset: typeof p.timeOffset === 'number' && Number.isFinite(p.timeOffset) ? p.timeOffset : undefined,
      });
    }
    if (!points.length) continue;
    result.push({
      id: typeof rec.id === 'string' && rec.id ? rec.id : `bs-${++nextBoardStrokeSeq}`,
      color: typeof rec.color === 'string' && rec.color ? rec.color : '#f4f1e6',
      width: typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0 ? rec.width : 2.6,
      highlighter: Boolean(rec.highlighter),
      points,
      boundEntryId: typeof rec.boundEntryId === 'string' ? rec.boundEntryId : null,
      authorRoleId: typeof rec.authorRoleId === 'string' ? rec.authorRoleId : null,
    });
  }
  return result;
}

/**
 * 个人黑板画布状态库：
 * - 笔记/贴图/文字框读写底层 ReaderNotes（单一数据源，绝不另建第二套笔记库）
 * - 黑板笔迹独立按「局次 + 代数 + 角色」落盘，绝不污染角色本 PDF 导出
 * - 统一自做命令栈：笔画、贴图、文字框的增/删/挪/改/清空全部进同一条栈
 * - 整笔落在贴图内的笔画自动绑定到该图，挪图一起走，删图只带走该图上属于自己的笔画
 */
export class PersonalBoardStore {
  private readonly readerNotes: ReaderNotes;
  private scope: BoardIsolationScope = { sessionId: null, generation: null, roleId: null };
  private scopeKey: string | null = null;
  private epoch = 0;
  private _strokes: BoardStroke[] = [];
  private undoStack: PersonalBoardCommand[] = [];
  private redoStack: PersonalBoardCommand[] = [];
  private readonly listeners = new Set<() => void>();
  private _revision = 0;
  private pendingWrites: Promise<void> = Promise.resolve();

  constructor(readerNotes: ReaderNotes) {
    this.readerNotes = readerNotes;
  }

  get revision(): number {
    return this._revision;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this._revision += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }

  get currentScope(): BoardIsolationScope {
    return this.scope;
  }

  get currentScopeKey(): string | null {
    return this.scopeKey;
  }

  get isBound(): boolean {
    return this.scopeKey !== null || Boolean(this.readerNotes.isShowcaseInMemory);
  }

  get strokes(): readonly BoardStroke[] {
    return this._strokes;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private storageKey(scopeKey: string): string {
    return `localdm.personal-board-strokes.v1.${encodeURIComponent(scopeKey)}`;
  }

  async bind(
    sessionId: string | null,
    roleId: string | null,
    generation?: number | null,
  ): Promise<void> {
    const nextScope: BoardIsolationScope = {
      sessionId: sessionId && sessionId.length > 0 ? sessionId : null,
      generation: typeof generation === 'number' && Number.isFinite(generation) ? Math.trunc(generation) : null,
      roleId: roleId && roleId.length > 0 ? roleId : null,
    };
    const nextKey = buildIsolationScopeKey(nextScope);
    if (nextKey === this.scopeKey) return;

    const myEpoch = ++this.epoch;
    this.scope = nextScope;
    this.scopeKey = nextKey;
    this._strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.notify();

    if (!nextKey) return;
    await this.pendingWrites.catch(() => {});
    const raw = await getPref(this.storageKey(nextKey)).catch(() => null);
    if (myEpoch !== this.epoch) return;
    if (raw) {
      try {
        this._strokes = sanitizeStoredBoardStrokes(JSON.parse(raw));
      } catch {
        this._strokes = [];
      }
      this.notify();
    }
  }

  flush(): Promise<void> {
    return this.pendingWrites;
  }

  private persistStrokes(): void {
    const key = this.scopeKey;
    if (!key) return;
    const prefKey = this.storageKey(key);
    const snapshot = this._strokes.map(cloneStroke);
    this.pendingWrites = this.pendingWrites
      .catch(() => {})
      .then(() => (snapshot.length > 0 ? setPref(prefKey, JSON.stringify(snapshot)) : removePref(prefKey)))
      .catch(() => {});
  }

  private pushCommand(cmd: PersonalBoardCommand): void {
    this.undoStack.push(cmd);
    this.redoStack = [];
    this.notify();
  }

  /**
   * 检测整笔是否完全落在某张贴图矩形内；若重叠多张，优先绑定到最上层（数组靠前/最新）。
   */
  private findBindingStickerId(stroke: Pick<BoardStroke, 'points'>): string | null {
    const laidOut = resolveBoardEntriesWithLayout(this.readerNotes.entries);
    for (const item of laidOut) {
      const isSticker = item.entry.kind === 'capture' || Boolean(item.entry.imageDataUri);
      if (!isSticker) continue;
      if (isStrokeFullyInsideRect(stroke, item.frame)) {
        return item.entry.id;
      }
    }
    return null;
  }

  commitStroke(input: {
    color: string;
    width: number;
    highlighter?: boolean;
    points: BoardStrokePoint[];
    authorRoleId?: string | null;
  }): BoardStroke | null {
    if (!input.points.length) return null;
    const boundEntryId = this.findBindingStickerId(input);
    const stroke: BoardStroke = {
      id: `bs-${Date.now()}-${++nextBoardStrokeSeq}`,
      color: input.color,
      width: input.width,
      highlighter: input.highlighter,
      points: input.points.map((pt) => ({ ...pt })),
      boundEntryId,
      authorRoleId: input.authorRoleId ?? this.scope.roleId,
    };
    this._strokes = [...this._strokes, stroke];
    this.persistStrokes();
    this.pushCommand({ kind: 'add-stroke', stroke: cloneStroke(stroke) });
    return stroke;
  }

  /**
   * 从 iOS 原生 PencilKit `onDrawingCommitted` 同步笔画：
   * 按几何指纹双向比对增删，覆盖落笔、整笔擦除、像素橡皮拆段与套索挪动/缩放；
   * 同一次回调里同时存在删除与新增时合并为单条 replace-strokes 命令，撤销可一次性还原。
   */
  syncFromNativeStrokes(nativeStrokes: readonly BoardStroke[]): boolean {
    const { kept, removed, added } = diffStrokesByFingerprint(this._strokes, nativeStrokes);
    if (removed.length === 0 && added.length === 0) return false;

    if (removed.length === 0) {
      let changed = false;
      for (const s of added) {
        const committed = this.commitStroke({
          color: s.color,
          width: s.width,
          highlighter: s.highlighter,
          points: s.points,
          authorRoleId: s.authorRoleId ?? this.scope.roleId,
        });
        if (committed) changed = true;
      }
      return changed;
    }

    if (added.length === 0) {
      const removedClones = removed.map((r) => ({ index: r.index, stroke: cloneStroke(r.stroke) }));
      this._strokes = kept;
      this.persistStrokes();
      this.pushCommand({ kind: 'erase-strokes', removed: removedClones });
      return true;
    }

    const created: BoardStroke[] = added.map((s) => ({
      id: `bs-${Date.now()}-${++nextBoardStrokeSeq}`,
      color: s.color,
      width: s.width,
      highlighter: s.highlighter,
      points: s.points.map((pt) => ({ ...pt })),
      boundEntryId: this.findBindingStickerId(s),
      authorRoleId: s.authorRoleId ?? this.scope.roleId,
    }));
    const removedClones = removed.map((r) => ({ index: r.index, stroke: cloneStroke(r.stroke) }));
    this._strokes = [...kept, ...created];
    this.persistStrokes();
    this.pushCommand({
      kind: 'replace-strokes',
      removed: removedClones,
      added: created.map(cloneStroke),
    });
    return true;
  }

  eraseStrokesAt(x: number, y: number, radius = 18): boolean {
    const r2 = radius * radius;
    const removed: Array<{ index: number; stroke: BoardStroke }> = [];
    const remaining: BoardStroke[] = [];
    this._strokes.forEach((stroke, index) => {
      const hit = stroke.points.some((pt) => (pt.x - x) ** 2 + (pt.y - y) ** 2 <= r2);
      if (hit) removed.push({ index, stroke: cloneStroke(stroke) });
      else remaining.push(stroke);
    });
    if (!removed.length) return false;
    this._strokes = remaining;
    this.persistStrokes();
    this.pushCommand({ kind: 'erase-strokes', removed });
    return true;
  }

  addTextBox(options: {
    text: string;
    page: number;
    phaseTitle?: string | null;
    sourceLabel?: string | null;
    sourceRoleId?: string | null;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    autoWidth?: boolean;
    allowEmpty?: boolean;
  }): NotebookEntry | null {
    const trimmed = options.text.trim();
    if (!options.allowEmpty && !trimmed) return null;
    const spot = nextBoardSpot(resolveBoardEntriesWithLayout(this.readerNotes.entries).map((x) => x.frame), options.width ?? 300);
    const entry = this.readerNotes.addText(trimmed, options.page, options.phaseTitle ?? null, {
      sourceRoleId: options.sourceRoleId ?? this.scope.roleId,
      sourceLabel: options.sourceLabel ?? (options.page > 0 ? formatRolePageSourceLabel(options.page) : null),
      boardX: options.x ?? spot.x,
      boardY: options.y ?? spot.y,
      boardW: options.width ?? (options.autoWidth ? 180 : 272),
      boardH: options.height ?? (options.autoWidth ? 60 : 108),
      boardAutoWidth: options.autoWidth ?? false,
      allowEmpty: options.allowEmpty,
    });
    if (!entry) return null;
    this.pushCommand({ kind: 'add-entry', entry: { ...entry } });
    return entry;
  }

  pasteCard(options: {
    cardId: string;
    sourceLabel?: string | null;
    sourcePage?: number;
    sourceRoleId?: string | null;
    phaseTitle?: string | null;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): NotebookEntry | null {
    const spot = nextBoardSpot(resolveBoardEntriesWithLayout(this.readerNotes.entries).map((x) => x.frame), options.width ?? 300);
    const entry = this.readerNotes.addBoardCardEntry({
      cardId: options.cardId,
      sourceLabel: options.sourceLabel ?? options.cardId,
      sourcePage: options.sourcePage ?? 0,
      sourceRoleId: options.sourceRoleId ?? this.scope.roleId,
      phaseTitle: options.phaseTitle ?? null,
      boardX: options.x ?? spot.x,
      boardY: options.y ?? spot.y,
      boardW: options.width ?? 186,
      boardH: options.height ?? 240,
    });
    if (!entry) return null;
    this.pushCommand({ kind: 'add-entry', entry: { ...entry } });
    return entry;
  }

  resizeEntry(entryId: string, nextFrame: BoardRect, autoWidth = false): boolean {
    const laidOut = resolveBoardEntriesWithLayout(this.readerNotes.entries);
    const found = laidOut.find((item) => item.entry.id === entryId);
    if (!found) return false;
    const from = {
      ...found.frame,
      autoWidth: found.entry.boardAutoWidth ?? false,
    };
    const to = {
      x: Math.round(nextFrame.x),
      y: Math.round(nextFrame.y),
      width: Math.max(72, Math.round(nextFrame.width)),
      height: Math.max(40, Math.round(nextFrame.height)),
      autoWidth,
    };
    this.readerNotes.updateEntry(entryId, {
      boardX: to.x,
      boardY: to.y,
      boardW: to.width,
      boardH: to.height,
      boardAutoWidth: to.autoWidth,
    });
    this.pushCommand({ kind: 'resize-entry', entryId, from, to });
    return true;
  }

  buildClipboardBundle(selection: {
    entryIds: readonly string[];
    strokeIds: readonly string[];
  }): Omit<AppClipboardItem, 'id' | 'createdAt'> | null {
    const laidOut = resolveBoardEntriesWithLayout(this.readerNotes.entries);
    const entrySet = new Set(selection.entryIds);
    const strokeSet = new Set(selection.strokeIds);
    const selectedEntries = laidOut.filter((item) => entrySet.has(item.entry.id));
    const selectedStrokes = this._strokes.filter((s) => strokeSet.has(s.id));
    if (selectedEntries.length === 0 && selectedStrokes.length === 0) return null;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (const item of selectedEntries) {
      if (item.frame.x < minX) minX = item.frame.x;
      if (item.frame.y < minY) minY = item.frame.y;
    }
    for (const s of selectedStrokes) {
      for (const pt of s.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
      }
    }
    if (!Number.isFinite(minX)) minX = 0;
    if (!Number.isFinite(minY)) minY = 0;

    const elements: BoardClipboardElementPayload[] = selectedEntries.map(({ entry, frame }) => {
      const kind: 'text' | 'sticker' | 'card' =
        entry.kind === 'card' && entry.cardId
          ? 'card'
          : entry.kind === 'capture' || Boolean(entry.imageDataUri)
            ? 'sticker'
            : 'text';
      return {
        kind,
        offsetX: frame.x - minX,
        offsetY: frame.y - minY,
        width: frame.width,
        height: frame.height,
        autoWidth: Boolean(entry.boardAutoWidth),
        text: entry.text || null,
        imageDataUri: entry.imageDataUri ?? null,
        cardId: entry.cardId ?? null,
        sourceLabel: entry.sourceLabel ?? null,
        sourcePage: entry.page > 0 ? entry.page : null,
        sourceRoleId: entry.sourceRoleId ?? null,
      };
    });

    const strokes: BoardClipboardStrokePayload[] = selectedStrokes.map((s) => ({
      color: s.color,
      width: s.width,
      highlighter: s.highlighter,
      points: s.points.map((pt) => ({
        x: pt.x - minX,
        y: pt.y - minY,
        width: pt.width,
        opacity: pt.opacity,
        timeOffset: pt.timeOffset,
      })),
    }));

    return {
      kind: 'board-selection',
      sourcePage: 0,
      sourceRoleId: this.scope.roleId,
      sourceLabel: '个人黑板选中内容',
      selection: { elements, strokes },
    };
  }

  pasteFromClipboard(
    item: AppClipboardItem,
    targetX = 48,
    targetY = 64,
    phaseTitle?: string | null,
  ): { entries: NotebookEntry[]; strokes: BoardStroke[] } {
    if (item.kind === 'board-selection' && item.selection) {
      const createdEntries: NotebookEntry[] = [];
      const createdStrokes: BoardStroke[] = [];
      for (const el of item.selection.elements) {
        const px = Math.round(targetX + el.offsetX);
        const py = Math.round(targetY + el.offsetY);
        let created: NotebookEntry | null = null;
        if (el.kind === 'card' && el.cardId) {
          created = this.readerNotes.addBoardCardEntry({
            cardId: el.cardId,
            sourceLabel: el.sourceLabel ?? el.cardId,
            sourcePage: el.sourcePage ?? 0,
            sourceRoleId: el.sourceRoleId ?? this.scope.roleId,
            phaseTitle: phaseTitle ?? null,
            boardX: px,
            boardY: py,
            boardW: el.width,
            boardH: el.height,
          });
        } else if (el.kind === 'sticker' && el.imageDataUri) {
          created = this.readerNotes.addCaptureNote({
            page: el.sourcePage ?? 0,
            imageDataUri: el.imageDataUri,
            sourceRoleId: el.sourceRoleId ?? this.scope.roleId,
            sourceLabel: el.sourceLabel ?? '粘贴贴图',
            phaseTitle: phaseTitle ?? null,
            boardX: px,
            boardY: py,
            boardW: el.width,
            boardH: el.height,
          });
        } else if (el.text && el.text.trim()) {
          created = this.readerNotes.addText(el.text, el.sourcePage ?? 0, phaseTitle ?? null, {
            sourceRoleId: el.sourceRoleId ?? this.scope.roleId,
            sourceLabel: el.sourceLabel ?? null,
            boardX: px,
            boardY: py,
            boardW: el.width,
            boardH: el.height,
            boardAutoWidth: el.autoWidth ?? false,
          });
        }
        if (created) createdEntries.push(created);
      }
      for (const s of item.selection.strokes) {
        if (!s.points.length) continue;
        const stroke: BoardStroke = {
          id: `bs-${Date.now()}-${++nextBoardStrokeSeq}`,
          color: s.color,
          width: s.width,
          highlighter: s.highlighter,
          points: s.points.map((pt) => ({
            ...pt,
            x: Math.round(targetX + pt.x),
            y: Math.round(targetY + pt.y),
          })),
          boundEntryId: null,
          authorRoleId: this.scope.roleId,
        };
        createdStrokes.push(stroke);
      }
      if (createdStrokes.length > 0) {
        this._strokes = [...this._strokes, ...createdStrokes];
        this.persistStrokes();
      }
      if (createdEntries.length > 0 || createdStrokes.length > 0) {
        this.pushCommand({
          kind: 'batch-paste',
          entries: createdEntries.map((e) => ({ ...e })),
          strokes: createdStrokes.map(cloneStroke),
        });
      }
      return { entries: createdEntries, strokes: createdStrokes };
    }

    if (item.kind === 'card') {
      const cardId = item.cardId?.trim() || item.text?.trim() || '';
      if (cardId) {
        const entry = this.pasteCard({
          cardId,
          sourceLabel: item.sourceLabel || cardId,
          sourcePage: item.sourcePage,
          sourceRoleId: item.sourceRoleId,
          phaseTitle: phaseTitle ?? null,
          x: targetX,
          y: targetY,
          width: item.width,
          height: item.height,
        });
        return { entries: entry ? [entry] : [], strokes: [] };
      }
    }

    if (item.imageDataUri) {
      const entry = this.pasteSticker({
        page: item.sourcePage,
        imageDataUri: item.imageDataUri,
        cropRect: item.cropRect ?? null,
        sourceRoleId: item.sourceRoleId,
        sourceLabel: item.sourceLabel,
        phaseTitle: phaseTitle ?? null,
        x: targetX,
        y: targetY,
        width: item.width,
        height: item.height,
      });
      return { entries: entry ? [entry] : [], strokes: [] };
    }

    if (item.text) {
      const entry = this.addTextBox({
        text: item.text,
        page: item.sourcePage,
        sourceLabel: item.sourceLabel,
        sourceRoleId: item.sourceRoleId,
        phaseTitle: phaseTitle ?? null,
        x: targetX,
        y: targetY,
        width: item.width ? Math.min(380, Math.max(180, item.width)) : undefined,
        height: item.height ? Math.min(340, Math.max(60, item.height)) : undefined,
        autoWidth: item.autoWidth ?? false,
      });
      return { entries: entry ? [entry] : [], strokes: [] };
    }

    return { entries: [], strokes: [] };
  }

  pasteSticker(options: {
    page: number;
    imageDataUri: string;
    cropRect?: NotebookCropRect | null;
    sourceRoleId?: string | null;
    sourceLabel?: string | null;
    phaseTitle?: string | null;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): NotebookEntry | null {
    const spot = nextBoardSpot(resolveBoardEntriesWithLayout(this.readerNotes.entries).map((x) => x.frame), options.width ?? 300);
    const entry = this.readerNotes.addCaptureNote({
      page: options.page,
      imageDataUri: options.imageDataUri,
      cropRect: options.cropRect ?? null,
      sourceRoleId: options.sourceRoleId ?? this.scope.roleId,
      sourceLabel: options.sourceLabel ?? (options.page > 0 ? formatRolePageSourceLabel(options.page) : '截取片段'),
      phaseTitle: options.phaseTitle ?? null,
      boardX: options.x ?? spot.x,
      boardY: options.y ?? spot.y,
      boardW: options.width ?? 300,
      boardH: options.height ?? 148,
    });
    if (!entry) return null;
    this.pushCommand({ kind: 'add-entry', entry: { ...entry } });
    return entry;
  }

  moveEntry(entryId: string, toX: number, toY: number): boolean {
    const laidOut = resolveBoardEntriesWithLayout(this.readerNotes.entries);
    const found = laidOut.find((item) => item.entry.id === entryId);
    if (!found) return false;
    const fromX = found.frame.x;
    const fromY = found.frame.y;
    const dx = toX - fromX;
    const dy = toY - fromY;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return false;

    this.readerNotes.updateEntry(entryId, {
      boardX: toX,
      boardY: toY,
      boardW: found.frame.width,
      boardH: found.frame.height,
    });

    const boundStrokeIds: string[] = [];
    this._strokes = this._strokes.map((stroke) => {
      if (stroke.boundEntryId === entryId) {
        boundStrokeIds.push(stroke.id);
        return translateBoardStroke(stroke, dx, dy);
      }
      return stroke;
    });
    if (boundStrokeIds.length > 0) {
      this.persistStrokes();
    }
    this.pushCommand({
      kind: 'move-entry',
      entryId,
      fromX,
      fromY,
      toX,
      toY,
      boundStrokeIds,
    });
    return true;
  }

  /** 框起来的一起挪，算一步。贴图上绑着的字也跟着走。 */
  moveSelection(selection: { entryIds: readonly string[]; strokeIds: readonly string[] }, dx: number, dy: number): boolean {
    const rdx = Math.round(dx);
    const rdy = Math.round(dy);
    const ids = new Set(selection.entryIds);
    const entries = resolveBoardEntriesWithLayout(this.readerNotes.entries)
      .filter((item) => ids.has(item.entry.id))
      .map(({ entry, frame }) => ({ id: entry.id, x: frame.x, y: frame.y }));
    const picked = new Set(selection.strokeIds);
    const strokeIds = this._strokes
      .filter((s) => picked.has(s.id) || (s.boundEntryId && ids.has(s.boundEntryId)))
      .map((s) => s.id);
    if ((rdx === 0 && rdy === 0) || (entries.length === 0 && strokeIds.length === 0)) return false;
    const cmd = { kind: 'move-selection' as const, entries, strokeIds, dx: rdx, dy: rdy };
    this.applyMoveSelection(cmd, true);
    this.pushCommand(cmd);
    return true;
  }

  private applyMoveSelection(cmd: Extract<PersonalBoardCommand, { kind: 'move-selection' }>, forward: boolean): void {
    for (const e of cmd.entries) {
      this.readerNotes.updateEntry(e.id, { boardX: forward ? e.x + cmd.dx : e.x, boardY: forward ? e.y + cmd.dy : e.y });
    }
    const ids = new Set(cmd.strokeIds);
    const sign = forward ? 1 : -1;
    this._strokes = this._strokes.map((s) => (ids.has(s.id) ? translateBoardStroke(s, cmd.dx * sign, cmd.dy * sign) : s));
    this.persistStrokes();
  }

  updateEntryText(entryId: string, nextText: string): boolean {
    const existing = this.readerNotes.entries.find((e) => e.id === entryId);
    if (!existing) return false;
    const trimmed = nextText.trim();
    if (trimmed === existing.text) return false;
    this.readerNotes.updateEntry(entryId, { text: trimmed });
    this.pushCommand({
      kind: 'update-entry-text',
      entryId,
      fromText: existing.text,
      toText: trimmed,
    });
    return true;
  }

  deleteEntry(entryId: string): boolean {
    const idx = this.readerNotes.entries.findIndex((e) => e.id === entryId);
    if (idx < 0) return false;
    const entry = { ...this.readerNotes.entries[idx]! };
    const myRole = this.scope.roleId;

    // 删图只带走该图上属于自己的笔画，其他笔画留在原地
    const removedStrokes: Array<{ index: number; stroke: BoardStroke }> = [];
    const keptStrokes: BoardStroke[] = [];
    this._strokes.forEach((stroke, sIdx) => {
      const ownedByMe = !stroke.authorRoleId || !myRole || stroke.authorRoleId === myRole;
      if (stroke.boundEntryId === entryId && ownedByMe) {
        removedStrokes.push({ index: sIdx, stroke: cloneStroke(stroke) });
      } else {
        keptStrokes.push(
          stroke.boundEntryId === entryId ? { ...stroke, boundEntryId: null } : stroke,
        );
      }
    });

    this.readerNotes.removeEntry(entryId);
    if (removedStrokes.length > 0 || keptStrokes.length !== this._strokes.length) {
      this._strokes = keptStrokes;
      this.persistStrokes();
    }
    this.pushCommand({
      kind: 'delete-entry',
      entry,
      entryIndex: idx,
      removedStrokes,
    });
    return true;
  }

  clearBoard(): boolean {
    if (this._strokes.length === 0 && this.readerNotes.entries.length === 0) return false;
    const previousStrokes = this._strokes.map(cloneStroke);
    const previousEntries = this.readerNotes.entries.map((e) => ({ ...e }));
    this._strokes = [];
    this.readerNotes.replaceEntries([]);
    this.persistStrokes();
    this.pushCommand({
      kind: 'clear-board',
      previousStrokes,
      previousEntries,
    });
    return true;
  }

  undo(): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    switch (cmd.kind) {
      case 'add-stroke': {
        this._strokes = this._strokes.filter((s) => s.id !== cmd.stroke.id);
        this.persistStrokes();
        break;
      }
      case 'erase-strokes': {
        const next = this._strokes.slice();
        const sorted = [...cmd.removed].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          next.splice(Math.min(item.index, next.length), 0, cloneStroke(item.stroke));
        }
        this._strokes = next;
        this.persistStrokes();
        break;
      }
      case 'replace-strokes': {
        const addedIds = new Set(cmd.added.map((s) => s.id));
        const next = this._strokes.filter((s) => !addedIds.has(s.id));
        const sorted = [...cmd.removed].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          next.splice(Math.min(item.index, next.length), 0, cloneStroke(item.stroke));
        }
        this._strokes = next;
        this.persistStrokes();
        break;
      }
      case 'add-entry': {
        this.readerNotes.removeEntry(cmd.entry.id);
        break;
      }
      case 'move-entry': {
        const dx = cmd.fromX - cmd.toX;
        const dy = cmd.fromY - cmd.toY;
        this.readerNotes.updateEntry(cmd.entryId, { boardX: cmd.fromX, boardY: cmd.fromY });
        if (cmd.boundStrokeIds.length > 0) {
          const idSet = new Set(cmd.boundStrokeIds);
          this._strokes = this._strokes.map((s) => (idSet.has(s.id) ? translateBoardStroke(s, dx, dy) : s));
          this.persistStrokes();
        }
        break;
      }
      case 'move-selection': {
        this.applyMoveSelection(cmd, false);
        break;
      }
      case 'resize-entry': {
        this.readerNotes.updateEntry(cmd.entryId, {
          boardX: cmd.from.x,
          boardY: cmd.from.y,
          boardW: cmd.from.width,
          boardH: cmd.from.height,
          boardAutoWidth: cmd.from.autoWidth ?? false,
        });
        break;
      }
      case 'batch-paste': {
        for (const e of cmd.entries) {
          this.readerNotes.removeEntry(e.id);
        }
        if (cmd.strokes.length > 0) {
          const removeIds = new Set(cmd.strokes.map((s) => s.id));
          this._strokes = this._strokes.filter((s) => !removeIds.has(s.id));
          this.persistStrokes();
        }
        break;
      }
      case 'update-entry-text': {
        this.readerNotes.updateEntry(cmd.entryId, { text: cmd.fromText });
        break;
      }
      case 'delete-entry': {
        this.readerNotes.restoreEntry(cmd.entry, cmd.entryIndex);
        if (cmd.removedStrokes.length > 0) {
          const next = this._strokes.slice();
          const sorted = [...cmd.removedStrokes].sort((a, b) => a.index - b.index);
          for (const item of sorted) {
            next.splice(Math.min(item.index, next.length), 0, cloneStroke(item.stroke));
          }
          this._strokes = next;
          this.persistStrokes();
        }
        break;
      }
      case 'clear-board': {
        this._strokes = cmd.previousStrokes.map(cloneStroke);
        this.readerNotes.replaceEntries(cmd.previousEntries);
        this.persistStrokes();
        break;
      }
    }
    this.redoStack.push(cmd);
    this.notify();
    return true;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    switch (cmd.kind) {
      case 'add-stroke': {
        this._strokes = [...this._strokes, cloneStroke(cmd.stroke)];
        this.persistStrokes();
        break;
      }
      case 'erase-strokes': {
        const removeIds = new Set(cmd.removed.map((r) => r.stroke.id));
        this._strokes = this._strokes.filter((s) => !removeIds.has(s.id));
        this.persistStrokes();
        break;
      }
      case 'replace-strokes': {
        const removeIds = new Set(cmd.removed.map((r) => r.stroke.id));
        this._strokes = [
          ...this._strokes.filter((s) => !removeIds.has(s.id)),
          ...cmd.added.map(cloneStroke),
        ];
        this.persistStrokes();
        break;
      }
      case 'add-entry': {
        this.readerNotes.restoreEntry(cmd.entry, 0);
        break;
      }
      case 'move-entry': {
        const dx = cmd.toX - cmd.fromX;
        const dy = cmd.toY - cmd.fromY;
        this.readerNotes.updateEntry(cmd.entryId, { boardX: cmd.toX, boardY: cmd.toY });
        if (cmd.boundStrokeIds.length > 0) {
          const idSet = new Set(cmd.boundStrokeIds);
          this._strokes = this._strokes.map((s) => (idSet.has(s.id) ? translateBoardStroke(s, dx, dy) : s));
          this.persistStrokes();
        }
        break;
      }
      case 'move-selection': {
        this.applyMoveSelection(cmd, true);
        break;
      }
      case 'resize-entry': {
        this.readerNotes.updateEntry(cmd.entryId, {
          boardX: cmd.to.x,
          boardY: cmd.to.y,
          boardW: cmd.to.width,
          boardH: cmd.to.height,
          boardAutoWidth: cmd.to.autoWidth ?? false,
        });
        break;
      }
      case 'batch-paste': {
        for (const e of cmd.entries) {
          this.readerNotes.restoreEntry(e, 0);
        }
        if (cmd.strokes.length > 0) {
          this._strokes = [...this._strokes, ...cmd.strokes.map(cloneStroke)];
          this.persistStrokes();
        }
        break;
      }
      case 'update-entry-text': {
        this.readerNotes.updateEntry(cmd.entryId, { text: cmd.toText });
        break;
      }
      case 'delete-entry': {
        this.readerNotes.removeEntry(cmd.entry.id);
        if (cmd.removedStrokes.length > 0) {
          const removeIds = new Set(cmd.removedStrokes.map((r) => r.stroke.id));
          this._strokes = this._strokes.filter((s) => !removeIds.has(s.id));
          this.persistStrokes();
        }
        break;
      }
      case 'clear-board': {
        this._strokes = [];
        this.readerNotes.replaceEntries([]);
        this.persistStrokes();
        break;
      }
    }
    this.undoStack.push(cmd);
    this.notify();
    return true;
  }
}
