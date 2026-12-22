import {
  buildIsolationScopeKey,
  type AppClipboardItem,
  type BoardIsolationScope,
} from './appClipboard';
import type { BoardStroke, BoardStrokePoint } from './personalBoardStore';
import { getPref, removePref, setPref } from './storage';

const TIMELINE_STORAGE_PREFIX = 'localdm:personal-timeline:v1:';
const MAX_COMMAND_HISTORY = 120;

export const TIMELINE_NAME_COL_W = 176;
export const TIMELINE_HEADER_H = 68;
export const TIMELINE_DEFAULT_COL_W = 244;
export const TIMELINE_MIN_COL_W = 120;
export const TIMELINE_DEFAULT_ROW_H = 140;
export const TIMELINE_MIN_ROW_H = 140;
export const TIMELINE_AUTO_GROW_PAD = 46;

export interface TimelineCellStroke extends BoardStroke {
  /** 单格锚定：落笔时所在列的 tickId，点坐标相对该列左上角 */
  anchorTickId: string;
}

export interface TimelineCellColGeo {
  tickId: string;
  left: number;
  width: number;
  right: number;
  bottom: number;
  scale: number;
}

export interface TimelineCellGeometry {
  startTickId: string;
  span: number;
  cols: TimelineCellColGeo[];
  totalWidth: number;
}

export function timelineCellKey(laneId: string, tickId: string): string {
  return `${laneId}|${tickId}`;
}

export function cloneBoardStroke(stroke: BoardStroke): BoardStroke {
  return {
    ...stroke,
    points: stroke.points.map((pt: BoardStrokePoint) => ({ ...pt })),
  };
}

export function cloneCellStroke(stroke: TimelineCellStroke): TimelineCellStroke {
  return {
    ...stroke,
    points: stroke.points.map((pt: BoardStrokePoint) => ({ ...pt })),
  };
}

export function computeStrokesExtent(
  strokes: readonly Pick<BoardStroke, 'width' | 'points'>[],
): { right: number; bottom: number } {
  let right = 0;
  let bottom = 0;
  for (const s of strokes) {
    const pad = Number.isFinite(s.width) && s.width > 0 ? s.width : 2.6;
    for (const pt of s.points) {
      if (pt.x + pad > right) right = pt.x + pad;
      if (pt.y + pad > bottom) bottom = pt.y + pad;
    }
  }
  return { right, bottom };
}

export function fitScaleForWidth(colWidth: number, maxRight: number): number {
  if (!(maxRight > 0)) return 1;
  return Math.min(1, Math.max(0.1, (colWidth - 14) / maxRight));
}

export function computeCellGeometry(params: {
  ticks: readonly TimelineTick[];
  startTickIndex: number;
  span: number;
  colWidths: Readonly<Record<string, number>>;
  strokes: readonly TimelineCellStroke[];
  extraFirstColRight?: number;
  extraFirstColBottom?: number;
}): TimelineCellGeometry {
  const { ticks, startTickIndex, colWidths, strokes, extraFirstColRight = 0, extraFirstColBottom = 0 } = params;
  const maxSpan = Math.max(1, ticks.length - startTickIndex);
  const clampedSpan = Math.max(1, Math.min(params.span || 1, maxSpan));
  const startTickId = ticks[startTickIndex]?.id ?? '';

  const cols: TimelineCellColGeo[] = [];
  let left = 0;
  for (let k = 0; k < clampedSpan; k++) {
    const t = ticks[startTickIndex + k];
    const tickId = t?.id ?? startTickId;
    const width = Math.max(TIMELINE_MIN_COL_W, colWidths[tickId] || TIMELINE_DEFAULT_COL_W);
    cols.push({ tickId, left, width, right: 0, bottom: 0, scale: 1 });
    left += width;
  }

  for (const stroke of strokes) {
    const anchor = stroke.anchorTickId || startTickId;
    const col = cols.find((c) => c.tickId === anchor) ?? cols[0];
    if (!col) continue;
    const ext = computeStrokesExtent([stroke]);
    if (ext.right > col.right) col.right = ext.right;
    if (ext.bottom > col.bottom) col.bottom = ext.bottom;
  }

  if (cols[0]) {
    if (extraFirstColRight > cols[0].right) cols[0].right = extraFirstColRight;
    if (extraFirstColBottom > cols[0].bottom) cols[0].bottom = extraFirstColBottom;
  }

  for (const col of cols) {
    col.scale = fitScaleForWidth(col.width, col.right);
  }

  return {
    startTickId,
    span: clampedSpan,
    cols,
    totalWidth: left,
  };
}

export function computeAutoRowHeight(params: {
  laneId: string;
  ticks: readonly TimelineTick[];
  colWidths: Readonly<Record<string, number>>;
  rowHeights: Readonly<Record<string, number>>;
  cellStrokes: Readonly<Record<string, TimelineCellStroke[]>>;
  cellSpans: Readonly<Record<string, number>>;
  getCellExtraBounds?: (laneId: string, tickId: string) => { right: number; bottom: number };
}): number {
  const { laneId, ticks, colWidths, rowHeights, cellStrokes, cellSpans, getCellExtraBounds } = params;
  let height = Math.max(TIMELINE_MIN_ROW_H, rowHeights[laneId] || 0);
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i]!;
    const key = timelineCellKey(laneId, tick.id);
    const strokes = cellStrokes[key] ?? [];
    const span = cellSpans[key] ?? 1;
    const extra = getCellExtraBounds ? getCellExtraBounds(laneId, tick.id) : { right: 0, bottom: 0 };
    if (strokes.length === 0 && extra.bottom <= 0 && span <= 1) continue;
    const geo = computeCellGeometry({
      ticks,
      startTickIndex: i,
      span,
      colWidths,
      strokes,
      extraFirstColRight: extra.right,
      extraFirstColBottom: extra.bottom,
    });
    for (const col of geo.cols) {
      const needed = col.bottom * col.scale + TIMELINE_AUTO_GROW_PAD;
      if (needed > height) height = needed;
    }
    i += geo.span - 1;
  }
  return Math.ceil(height);
}

export interface TimelineTick {
  id: string;
  label: string;
}

export interface TimelineLane {
  id: string;
  /** 剧本角色 ID；自定义手写角色（死者、NPC）为 null */
  roleId: string | null;
  name: string;
  isSelf: boolean;
  isCustom: boolean;
  hidden: boolean;
}

export type TimelineEventKind = 'event' | 'card';

export interface TimelineEvent {
  id: string;
  kind: TimelineEventKind;
  /** 挂载的所有泳道 ID（挂多人共用同一份内容与批注） */
  laneIds: string[];
  /** 固定时间点编号（起） */
  startTickId: string;
  /** 固定时间点编号（止） */
  endTickId: string;
  /** 地点（21px） */
  place: string;
  /** 事件内容（16px） */
  text: string;
  /** 可选出处文案（如「线索 · 案发现场」「高海敏说的」「角色本 12」） */
  sourceLabel?: string | null;
  /** 可选出处页码（用于 validateSourceJumpBack） */
  sourcePage?: number | null;
  /** 可选出处所属角色 ID */
  sourceRoleId?: string | null;
  /** 粘贴进格子的线索卡编号（按编号实时引用） */
  cardId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface TimelineSnapshot {
  ticks: TimelineTick[];
  lanes: TimelineLane[];
  events: TimelineEvent[];
  cellStrokes: Record<string, TimelineCellStroke[]>;
  tickStrokes: Record<string, BoardStroke[]>;
  laneNameStrokes: Record<string, BoardStroke[]>;
  cellSpans: Record<string, number>;
  colWidths: Record<string, number>;
  rowHeights: Record<string, number>;
}

export interface TimelineRangeSelection {
  laneIds: string[];
  tickIds: string[];
}

export interface TimelineRangeExport {
  title: string;
  sourceLabel: string;
  summaryText: string;
  width: number;
  height: number;
}

export interface TimelineMutationFeedback {
  toast?: string | null;
  undoableToast?: boolean;
}

export interface PositionedLaneEvent {
  event: TimelineEvent;
  /** 渲染起点时间点索引（在当前 ticks 顺序中） */
  startIndex: number;
  /** 渲染终点时间点索引（在当前 ticks 顺序中） */
  endIndex: number;
  /** 同一泳道同一时段叠放行号：0 在横线上用实心点，>=1 在下方叠放用空心点 */
  track: number;
}

interface TimelineCommand {
  label: string;
  before: TimelineSnapshot;
  after: TimelineSnapshot;
}

interface PersistedTimelinePayload {
  version: 1;
  ticks: TimelineTick[];
  lanes: TimelineLane[];
  events: TimelineEvent[];
  cellStrokes?: Record<string, TimelineCellStroke[]>;
  tickStrokes?: Record<string, BoardStroke[]>;
  laneNameStrokes?: Record<string, BoardStroke[]>;
  cellSpans?: Record<string, number>;
  colWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
}

let timelineSeq = 0;

function nextId(prefix: string): string {
  timelineSeq += 1;
  return `${prefix}-${Date.now()}-${timelineSeq}`;
}

function cloneCellStrokesMap(
  src: Readonly<Record<string, TimelineCellStroke[]>>,
): Record<string, TimelineCellStroke[]> {
  const out: Record<string, TimelineCellStroke[]> = {};
  for (const [k, list] of Object.entries(src)) {
    if (Array.isArray(list) && list.length > 0) {
      out[k] = list.map(cloneCellStroke);
    }
  }
  return out;
}

function cloneBoardStrokesMap(
  src: Readonly<Record<string, BoardStroke[]>>,
): Record<string, BoardStroke[]> {
  const out: Record<string, BoardStroke[]> = {};
  for (const [k, list] of Object.entries(src)) {
    if (Array.isArray(list) && list.length > 0) {
      out[k] = list.map(cloneBoardStroke);
    }
  }
  return out;
}

function cloneSnapshot(snap: TimelineSnapshot): TimelineSnapshot {
  return {
    ticks: snap.ticks.map((t) => ({ ...t })),
    lanes: snap.lanes.map((l) => ({ ...l })),
    events: snap.events.map((e) => ({ ...e, laneIds: [...e.laneIds] })),
    cellStrokes: cloneCellStrokesMap(snap.cellStrokes),
    tickStrokes: cloneBoardStrokesMap(snap.tickStrokes),
    laneNameStrokes: cloneBoardStrokesMap(snap.laneNameStrokes),
    cellSpans: { ...snap.cellSpans },
    colWidths: { ...snap.colWidths },
    rowHeights: { ...snap.rowHeights },
  };
}

function createSelfLane(roleId: string | null): TimelineLane {
  return {
    id: 'lane-me',
    roleId,
    name: '我',
    isSelf: true,
    isCustom: false,
    hidden: false,
  };
}

/**
 * 计算单条泳道上所有可见事件的起止列索引与纵向叠放槽位（track）。
 * - 事件按固定时间点编号解析，时间点重排后自动取较小索引为左端、较大索引为右端，绝不悬空。
 * - 不对时间点做自动排序，也不做冲突标红。
 */
export function computeLaneEventRows(
  ticks: readonly TimelineTick[],
  laneId: string,
  events: readonly TimelineEvent[],
): { items: PositionedLaneEvent[]; trackCount: number } {
  const tickIndexMap = new Map<string, number>();
  ticks.forEach((t, idx) => tickIndexMap.set(t.id, idx));

  const raw: Array<{ event: TimelineEvent; startIndex: number; endIndex: number }> = [];
  for (const event of events) {
    if (!event.laneIds.includes(laneId)) continue;
    const sIdx = tickIndexMap.get(event.startTickId);
    const eIdx = tickIndexMap.get(event.endTickId);
    if (sIdx === undefined && eIdx === undefined) continue;
    const a = sIdx ?? eIdx!;
    const b = eIdx ?? sIdx!;
    raw.push({
      event,
      startIndex: Math.min(a, b),
      endIndex: Math.max(a, b),
    });
  }

  raw.sort((a, b) => {
    if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
    if (a.event.createdAt !== b.event.createdAt) return a.event.createdAt - b.event.createdAt;
    return a.event.id.localeCompare(b.event.id);
  });

  const trackEnds: number[] = [];
  const items: PositionedLaneEvent[] = [];
  for (const item of raw) {
    let track = trackEnds.findIndex((lastEnd) => lastEnd < item.startIndex);
    if (track < 0) {
      track = trackEnds.length;
      trackEnds.push(-1);
    }
    trackEnds[track] = item.endIndex;
    items.push({ ...item, track });
  }

  return { items, trackCount: Math.max(1, trackEnds.length) };
}

/**
 * 将框选的「几条泳道 × 几列」合成为清晰排版的结构化文本卡片（不使用 SVG Data URI），
 * 供写入 AppClipboard 或经 SharedBoardPendingQueue 贴到共享黑板，在 Web 与 iPad 原生端均可清晰展示。
 * - 按完整 snapshot.ticks 索引计算事件区间 [startIdx, endIdx] 与选区 [colStart, colEnd] 的相交，
 *   确保跨过整个选区的长事件不会被漏掉，并裁剪展示到选区边界。
 * - 按 computeLaneEventRows 的 track 顺序分行排版同格叠放事件。
 */
export function buildTimelineRangeExport(
  snapshot: TimelineSnapshot,
  selection: TimelineRangeSelection,
  resolveCardLabel?: (cardId: string) => string,
): TimelineRangeExport {
  const fullTickIndexMap = new Map<string, number>();
  snapshot.ticks.forEach((t, idx) => fullTickIndexMap.set(t.id, idx));

  const selectedIndices = selection.tickIds
    .map((id) => fullTickIndexMap.get(id))
    .filter((idx): idx is number => idx !== undefined);
  const colStart = selectedIndices.length > 0 ? Math.min(...selectedIndices) : 0;
  const colEnd = selectedIndices.length > 0 ? Math.max(...selectedIndices) : -1;
  const selectedTicks =
    colEnd >= colStart ? snapshot.ticks.slice(colStart, colEnd + 1) : [];

  const selectedLaneSet = new Set(selection.laneIds);
  const selectedLanes = snapshot.lanes.filter((l) => !l.hidden && selectedLaneSet.has(l.id));

  const firstTick = selectedTicks[0]?.label || '时间线';
  const lastTick = selectedTicks[selectedTicks.length - 1]?.label || firstTick;
  const title =
    selectedTicks.length > 1
      ? `时间线 · ${firstTick} 至 ${lastTick}`
      : `时间线 · ${firstTick}`;
  const sourceLabel = '时间线 · 框选';

  const lines: string[] = [title];

  if (colEnd >= colStart) {
    for (const lane of selectedLanes) {
      const { items } = computeLaneEventRows(snapshot.ticks, lane.id, snapshot.events);
      const intersecting = items.filter(
        (item) => item.startIndex <= colEnd && item.endIndex >= colStart,
      );
      if (intersecting.length === 0) continue;

      const byTrack = new Map<number, PositionedLaneEvent[]>();
      for (const item of intersecting) {
        const list = byTrack.get(item.track) ?? [];
        list.push(item);
        byTrack.set(item.track, list);
      }
      const sortedTracks = Array.from(byTrack.keys()).sort((a, b) => a - b);

      sortedTracks.forEach((track, trackIdx) => {
        const trackItems = (byTrack.get(track) ?? []).sort(
          (a, b) => a.startIndex - b.startIndex,
        );
        const parts: string[] = [];
        for (const item of trackItems) {
          const ev = item.event;
          const clippedStart = Math.max(item.startIndex, colStart);
          const clippedEnd = Math.min(item.endIndex, colEnd);
          const startLabel = snapshot.ticks[clippedStart]?.label || '未命名时间';
          const endLabel = snapshot.ticks[clippedEnd]?.label || '未命名时间';
          const spanLabel =
            clippedEnd > clippedStart ? `${startLabel}～${endLabel}` : startLabel;

          const heading =
            ev.kind === 'card'
              ? ev.sourceLabel ||
                (ev.cardId && resolveCardLabel ? resolveCardLabel(ev.cardId) : '线索卡')
              : ev.place || (ev.text ? '' : '事件');
          const detail = ev.kind === 'card' ? ev.text || '线索卡引用' : ev.text;
          const entryText = [spanLabel, heading, detail].filter(Boolean).join(' ');
          if (entryText) parts.push(entryText);
        }

        if (parts.length > 0) {
          const prefix = trackIdx === 0 ? `${lane.name}：` : '  · ';
          lines.push(`${prefix}${parts.join('；')}`);
        }
      });
    }
  }

  const width = 320;
  const height = Math.min(340, Math.max(120, 44 + lines.length * 24));

  return {
    title,
    sourceLabel,
    summaryText: lines.join('\n'),
    width,
    height,
  };
}

/**
 * 个人时间线状态仓库（泳道版，只存本机）。
 * - 严格按 (sessionId, generation, roleId) 隔离持久化，换局、换代、换角不可见上一份。
 * - 统一自做命令栈，支持一步撤销/重做。
 * - 绝不做从角色本自动抽取，绝不做冲突标红。
 */
export class PersonalTimelineStore {
  private scopeKey: string | null = null;
  private bindEpoch = 0;
  private currentRoleId: string | null = null;
  private _persisting = false;
  private _persistQueued: { storageKey: string; serialized: string } | null = null;
  private ticks: TimelineTick[] = [];
  private lanes: TimelineLane[] = [];
  private events: TimelineEvent[] = [];
  private cellStrokes: Record<string, TimelineCellStroke[]> = {};
  private tickStrokes: Record<string, BoardStroke[]> = {};
  private laneNameStrokes: Record<string, BoardStroke[]> = {};
  private cellSpans: Record<string, number> = {};
  private colWidths: Record<string, number> = {};
  private rowHeights: Record<string, number> = {};
  private undoStack: TimelineCommand[] = [];
  private redoStack: TimelineCommand[] = [];
  private _revision = 0;
  private readonly listeners = new Set<() => void>();

  get revision(): number {
    return this._revision;
  }

  get isBound(): boolean {
    return this.scopeKey !== null;
  }

  get currentScopeKey(): string | null {
    return this.scopeKey;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get lastUndoLabel(): string | null {
    return this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1]!.label : null;
  }

  get isEmpty(): boolean {
    return (
      this.ticks.length === 0 &&
      this.events.length === 0 &&
      Object.keys(this.cellStrokes).length === 0 &&
      Object.keys(this.tickStrokes).length === 0
    );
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

  getSnapshot(): TimelineSnapshot {
    return cloneSnapshot({
      ticks: this.ticks,
      lanes: this.lanes,
      events: this.events,
      cellStrokes: this.cellStrokes,
      tickStrokes: this.tickStrokes,
      laneNameStrokes: this.laneNameStrokes,
      cellSpans: this.cellSpans,
      colWidths: this.colWidths,
      rowHeights: this.rowHeights,
    });
  }

  getCellStrokes(laneId: string, tickId: string): readonly TimelineCellStroke[] {
    return this.cellStrokes[timelineCellKey(laneId, tickId)] ?? [];
  }

  getAllCellStrokes(): Readonly<Record<string, TimelineCellStroke[]>> {
    return this.cellStrokes;
  }

  getTickStrokes(tickId: string): readonly BoardStroke[] {
    return this.tickStrokes[tickId] ?? [];
  }

  getLaneNameStrokes(laneId: string): readonly BoardStroke[] {
    return this.laneNameStrokes[laneId] ?? [];
  }

  getCellSpan(laneId: string, tickId: string): number {
    return this.cellSpans[timelineCellKey(laneId, tickId)] ?? 1;
  }

  getAllCellSpans(): Readonly<Record<string, number>> {
    return this.cellSpans;
  }

  getColWidth(tickId: string): number {
    return Math.max(TIMELINE_MIN_COL_W, this.colWidths[tickId] || TIMELINE_DEFAULT_COL_W);
  }

  getAllColWidths(): Readonly<Record<string, number>> {
    return this.colWidths;
  }

  getRowHeight(laneId: string): number {
    return Math.max(TIMELINE_MIN_ROW_H, this.rowHeights[laneId] || 0);
  }

  getAllRowHeights(): Readonly<Record<string, number>> {
    return this.rowHeights;
  }

  getTicks(): readonly TimelineTick[] {
    return this.ticks;
  }

  getAllLanes(): readonly TimelineLane[] {
    return this.lanes;
  }

  getVisibleLanes(): TimelineLane[] {
    return this.lanes.filter((l) => !l.hidden);
  }

  getEvents(): readonly TimelineEvent[] {
    return this.events;
  }

  private storageKeyFor(scopeKey: string): string {
    return `${TIMELINE_STORAGE_PREFIX}${scopeKey}`;
  }

  private ensureSelfLane(): void {
    if (!this.lanes.some((l) => l.isSelf)) {
      this.lanes = [createSelfLane(this.currentRoleId), ...this.lanes];
    } else {
      this.lanes = this.lanes.map((l) =>
        l.isSelf ? { ...l, roleId: this.currentRoleId, hidden: false } : l,
      );
    }
  }

  async bind(
    sessionId: string | null,
    roleId: string | null,
    generation: number | null | undefined = null,
  ): Promise<void> {
    const scope: BoardIsolationScope = {
      sessionId,
      generation: generation ?? null,
      roleId,
    };
    const nextKey = buildIsolationScopeKey(scope);
    if (nextKey === this.scopeKey) {
      if (nextKey && this.lanes.length === 0) {
        this.ensureSelfLane();
        this.notify();
      }
      return;
    }

    const myEpoch = ++this.bindEpoch;
    this.scopeKey = nextKey;
    this.currentRoleId = roleId?.trim() || null;
    this.undoStack = [];
    this.redoStack = [];
    this.ticks = [];
    this.lanes = [];
    this.events = [];
    this.cellStrokes = {};
    this.tickStrokes = {};
    this.laneNameStrokes = {};
    this.cellSpans = {};
    this.colWidths = {};
    this.rowHeights = {};
    this.notify();

    if (!nextKey) {
      return;
    }

    let loaded: PersistedTimelinePayload | null = null;
    try {
      const raw = await getPref(this.storageKeyFor(nextKey));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedTimelinePayload>;
        if (parsed && parsed.version === 1) {
          loaded = {
            version: 1,
            ticks: Array.isArray(parsed.ticks) ? parsed.ticks : [],
            lanes: Array.isArray(parsed.lanes) ? parsed.lanes : [],
            events: Array.isArray(parsed.events) ? parsed.events : [],
            cellStrokes: parsed.cellStrokes && typeof parsed.cellStrokes === 'object' ? parsed.cellStrokes : {},
            tickStrokes: parsed.tickStrokes && typeof parsed.tickStrokes === 'object' ? parsed.tickStrokes : {},
            laneNameStrokes: parsed.laneNameStrokes && typeof parsed.laneNameStrokes === 'object' ? parsed.laneNameStrokes : {},
            cellSpans: parsed.cellSpans && typeof parsed.cellSpans === 'object' ? parsed.cellSpans : {},
            colWidths: parsed.colWidths && typeof parsed.colWidths === 'object' ? parsed.colWidths : {},
            rowHeights: parsed.rowHeights && typeof parsed.rowHeights === 'object' ? parsed.rowHeights : {},
          };
        }
      }
    } catch {
      loaded = null;
    }

    // Prevent stale async bind race if scope or bindEpoch changed while awaiting getPref
    if (myEpoch !== this.bindEpoch || this.scopeKey !== nextKey) return;

    if (loaded) {
      this.ticks = loaded.ticks;
      this.lanes = loaded.lanes;
      this.events = loaded.events;
      this.cellStrokes = cloneCellStrokesMap(loaded.cellStrokes ?? {});
      this.tickStrokes = cloneBoardStrokesMap(loaded.tickStrokes ?? {});
      this.laneNameStrokes = cloneBoardStrokesMap(loaded.laneNameStrokes ?? {});
      this.cellSpans = { ...(loaded.cellSpans ?? {}) };
      this.colWidths = { ...(loaded.colWidths ?? {}) };
      this.rowHeights = { ...(loaded.rowHeights ?? {}) };
    } else {
      this.ticks = [];
      this.lanes = [createSelfLane(this.currentRoleId)];
      this.events = [];
      this.cellStrokes = {};
      this.tickStrokes = {};
      this.laneNameStrokes = {};
      this.cellSpans = {};
      this.colWidths = {};
      this.rowHeights = {};
    }
    this.ensureSelfLane();
    this.notify();
  }

  private persist(): void {
    if (!this.scopeKey) return;
    const payload: PersistedTimelinePayload = {
      version: 1,
      ticks: this.ticks,
      lanes: this.lanes,
      events: this.events,
      cellStrokes: this.cellStrokes,
      tickStrokes: this.tickStrokes,
      laneNameStrokes: this.laneNameStrokes,
      cellSpans: this.cellSpans,
      colWidths: this.colWidths,
      rowHeights: this.rowHeights,
    };
    this._persistQueued = {
      storageKey: this.storageKeyFor(this.scopeKey),
      serialized: JSON.stringify(payload),
    };
    if (this._persisting) return;
    void this.drainPersistQueue();
  }

  private async drainPersistQueue(): Promise<void> {
    this._persisting = true;
    try {
      while (this._persistQueued) {
        const next = this._persistQueued;
        this._persistQueued = null;
        try {
          await setPref(next.storageKey, next.serialized);
        } catch {
          // Ignore storage quota issues.
        }
      }
    } finally {
      this._persisting = false;
    }
  }

  private commitCommand(label: string, mutator: () => void): void {
    const before = this.getSnapshot();
    mutator();
    this.ensureSelfLane();
    const after = this.getSnapshot();
    this.undoStack.push({ label, before, after });
    if (this.undoStack.length > MAX_COMMAND_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.persist();
    this.notify();
  }

  private applySnapshot(snap: TimelineSnapshot): void {
    const cloned = cloneSnapshot(snap);
    this.ticks = cloned.ticks;
    this.lanes = cloned.lanes;
    this.events = cloned.events;
    this.cellStrokes = cloned.cellStrokes;
    this.tickStrokes = cloned.tickStrokes;
    this.laneNameStrokes = cloned.laneNameStrokes;
    this.cellSpans = cloned.cellSpans;
    this.colWidths = cloned.colWidths;
    this.rowHeights = cloned.rowHeights;
  }

  undo(): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    this.redoStack.push(cmd);
    this.applySnapshot(cmd.before);
    this.ensureSelfLane();
    this.persist();
    this.notify();
    return true;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    this.undoStack.push(cmd);
    this.applySnapshot(cmd.after);
    this.ensureSelfLane();
    this.persist();
    this.notify();
    return true;
  }

  // ---- 时间点操作 ----

  insertTick(options: { label?: string; index?: number } = {}): TimelineTick {
    const tick: TimelineTick = {
      id: nextId('tk'),
      label: (options.label ?? '').trim(),
    };
    this.commitCommand('新增时间点', () => {
      const next = [...this.ticks];
      const idx =
        typeof options.index === 'number'
          ? Math.max(0, Math.min(next.length, options.index))
          : next.length;
      next.splice(idx, 0, tick);
      this.ticks = next;
    });
    return tick;
  }

  insertTickRelative(anchorTickId: string, position: 'before' | 'after', label = ''): TimelineTick {
    const idx = this.ticks.findIndex((t) => t.id === anchorTickId);
    const targetIdx = idx < 0 ? this.ticks.length : position === 'before' ? idx : idx + 1;
    return this.insertTick({ label, index: targetIdx });
  }

  updateTickLabel(tickId: string, label: string): boolean {
    const existing = this.ticks.find((t) => t.id === tickId);
    if (!existing) return false;
    const trimmed = label.trim();
    if (existing.label === trimmed) return false;
    this.commitCommand('修改时间点', () => {
      this.ticks = this.ticks.map((t) => (t.id === tickId ? { ...t, label: trimmed } : t));
    });
    return true;
  }

  private splitCellStrokesOutsideKept(key: string, keepTickIds: readonly string[]): void {
    const sepIdx = key.indexOf('|');
    if (sepIdx < 0) return;
    const laneId = key.slice(0, sepIdx);
    const startTickId = key.slice(sepIdx + 1);
    const existing = this.cellStrokes[key];
    if (!existing || existing.length === 0) return;

    const kept: TimelineCellStroke[] = [];
    const movedByTick = new Map<string, TimelineCellStroke[]>();
    for (const stroke of existing) {
      const anchor = stroke.anchorTickId || startTickId;
      if (anchor === startTickId || keepTickIds.includes(anchor)) {
        kept.push(stroke);
      } else if (this.ticks.some((t) => t.id === anchor)) {
        const list = movedByTick.get(anchor) ?? [];
        list.push({ ...cloneCellStroke(stroke), anchorTickId: anchor });
        movedByTick.set(anchor, list);
      }
    }

    if (kept.length > 0) {
      this.cellStrokes[key] = kept;
    } else {
      delete this.cellStrokes[key];
    }

    for (const [targetTickId, strokes] of movedByTick.entries()) {
      const destKey = timelineCellKey(laneId, targetTickId);
      const prev = this.cellStrokes[destKey] ?? [];
      this.cellStrokes[destKey] = [...prev, ...strokes];
    }
  }

  private splitAllMergedCells(): void {
    for (const key of Object.keys(this.cellSpans)) {
      if ((this.cellSpans[key] ?? 1) > 1) {
        this.splitCellStrokesOutsideKept(key, []);
      }
      delete this.cellSpans[key];
    }
  }

  reorderTick(tickId: string, toIndex: number): boolean {
    const fromIndex = this.ticks.findIndex((t) => t.id === tickId);
    if (fromIndex < 0) return false;
    const clamped = Math.max(0, Math.min(this.ticks.length - 1, toIndex));
    if (fromIndex === clamped) return false;
    this.commitCommand('重排时间点', () => {
      // 重排前把合并格按单格锚定拆回各自原列，确保每笔回到原格
      this.splitAllMergedCells();
      const next = [...this.ticks];
      const [moved] = next.splice(fromIndex, 1);
      if (moved) {
        next.splice(clamped, 0, moved);
      }
      this.ticks = next;
    });
    return true;
  }

  /**
   * 删时间点（12-18 拍板）：
   * - 不弹确认框。
   * - 只占这一列的事件一起删；跨列的缩短一格。
   * - 一步撤销，返回 3 秒底部「撤销」提示文案。
   */
  deleteTick(tickId: string): TimelineMutationFeedback | null {
    const target = this.ticks.find((t) => t.id === tickId);
    if (!target) return null;
    const oldOrder = this.ticks.map((t) => t.id);

    this.commitCommand(`删掉「${target.label || '时间点'}」`, () => {
      this.ticks = this.ticks.filter((t) => t.id !== tickId);
      const nextEvents: TimelineEvent[] = [];
      for (const ev of this.events) {
        const sIdx = oldOrder.indexOf(ev.startTickId);
        const eIdx = oldOrder.indexOf(ev.endTickId);
        if (sIdx < 0 || eIdx < 0) {
          if (ev.startTickId !== tickId && ev.endTickId !== tickId) {
            nextEvents.push(ev);
          }
          continue;
        }
        const lo = Math.min(sIdx, eIdx);
        const hi = Math.max(sIdx, eIdx);
        const spanIds = oldOrder.slice(lo, hi + 1);
        if (!spanIds.includes(tickId)) {
          nextEvents.push(ev);
          continue;
        }
        const remaining = spanIds.filter((id) => id !== tickId);
        if (remaining.length === 0) {
          // 只占这一列的事件一起删
          continue;
        }
        // 跨列的缩短一格
        nextEvents.push({
          ...ev,
          startTickId: remaining[0]!,
          endTickId: remaining[remaining.length - 1]!,
          updatedAt: Date.now(),
        });
      }
      this.events = nextEvents;

      // 同步处理跨格合并与锚定笔迹
      const delIdx = oldOrder.indexOf(tickId);
      if (delIdx >= 0) {
        for (const lane of this.lanes) {
          for (let j = 0; j < delIdx; j++) {
            const prevTickId = oldOrder[j]!;
            const k = timelineCellKey(lane.id, prevTickId);
            const sp = this.cellSpans[k] ?? 1;
            if (sp > delIdx - j) {
              const nextSp = sp - 1;
              if (nextSp > 1) this.cellSpans[k] = nextSp;
              else delete this.cellSpans[k];
            }
          }
        }
      }
      for (const k of Object.keys(this.cellStrokes)) {
        if (k.endsWith(`|${tickId}`)) {
          delete this.cellStrokes[k];
        } else {
          const filtered = (this.cellStrokes[k] ?? []).filter((s) => s.anchorTickId !== tickId);
          if (filtered.length > 0) this.cellStrokes[k] = filtered;
          else delete this.cellStrokes[k];
        }
      }
      for (const k of Object.keys(this.cellSpans)) {
        if (k.endsWith(`|${tickId}`)) delete this.cellSpans[k];
      }
      delete this.tickStrokes[tickId];
      delete this.colWidths[tickId];
    });

    const displayLabel = target.label || '未命名时间';
    return {
      toast: `已删掉「${displayLabel}」`,
      undoableToast: true,
    };
  }

  // ---- 泳道（人物）操作 ----

  /**
   * 加角色泳道：若该角色曾被移出，直接恢复显示并原样带回其关联事件。
   */
  addRoleLane(roleId: string, name: string): TimelineLane {
    const existing = this.lanes.find((l) => l.roleId === roleId && !l.isCustom);
    if (existing) {
      if (existing.hidden) {
        this.commitCommand(`加回${name}`, () => {
          this.lanes = this.lanes.map((l) =>
            l.id === existing.id ? { ...l, name: name || l.name, hidden: false } : l,
          );
        });
      }
      return this.lanes.find((l) => l.id === existing.id)!;
    }

    const lane: TimelineLane = {
      id: nextId('lane'),
      roleId,
      name: name.trim() || roleId,
      isSelf: false,
      isCustom: false,
      hidden: false,
    };
    this.commitCommand(`加入${lane.name}`, () => {
      this.lanes = [...this.lanes, lane];
    });
    return lane;
  }

  /**
   * 加自定义手写角色（死者、NPC）：若同名自定义角色曾被移出，直接恢复并带回事件。
   */
  addCustomLane(name: string): TimelineLane | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const existingHidden = this.lanes.find(
      (l) => l.isCustom && l.hidden && l.name.trim() === trimmed,
    );
    if (existingHidden) {
      this.commitCommand(`加回${trimmed}`, () => {
        this.lanes = this.lanes.map((l) =>
          l.id === existingHidden.id ? { ...l, hidden: false } : l,
        );
      });
      return this.lanes.find((l) => l.id === existingHidden.id)!;
    }

    const lane: TimelineLane = {
      id: nextId('lane'),
      roleId: null,
      name: trimmed,
      isSelf: false,
      isCustom: true,
      hidden: false,
    };
    this.commitCommand(`加入${trimmed}`, () => {
      this.lanes = [...this.lanes, lane];
    });
    return lane;
  }

  /**
   * 移出泳道（12-18 拍板）：
   * - 不弹确认框。
   * - 泳道收起隐藏，该人关联的事件全部保留（不删！）。
   * - 再把此人加回来时，原有事件原样回来。
   * - 一步撤销，返回 3 秒底部「撤销」提示文案。
   */
  hideLane(laneId: string): TimelineMutationFeedback | null {
    const target = this.lanes.find((l) => l.id === laneId);
    if (!target || target.isSelf || target.hidden) return null;
    this.commitCommand(`移出${target.name}`, () => {
      this.lanes = this.lanes.map((l) => (l.id === laneId ? { ...l, hidden: true } : l));
    });
    return {
      toast: `已移出${target.name}`,
      undoableToast: true,
    };
  }

  // ---- 事件与线索卡操作 ----

  addEvent(params: {
    laneIds: string[];
    startTickId: string;
    endTickId?: string;
    place?: string;
    text?: string;
    sourceLabel?: string | null;
    sourcePage?: number | null;
    sourceRoleId?: string | null;
    kind?: TimelineEventKind;
    cardId?: string | null;
  }): TimelineEvent | null {
    const uniqueLanes = Array.from(new Set(params.laneIds)).filter((id) =>
      this.lanes.some((l) => l.id === id),
    );
    if (uniqueLanes.length === 0) return null;
    if (!this.ticks.some((t) => t.id === params.startTickId)) return null;
    const endTickId =
      params.endTickId && this.ticks.some((t) => t.id === params.endTickId)
        ? params.endTickId
        : params.startTickId;

    const now = Date.now();
    const ev: TimelineEvent = {
      id: nextId('ev'),
      kind: params.kind ?? (params.cardId ? 'card' : 'event'),
      laneIds: uniqueLanes,
      startTickId: params.startTickId,
      endTickId,
      place: (params.place ?? '').trim(),
      text: (params.text ?? '').trim(),
      sourceLabel: params.sourceLabel ?? null,
      sourcePage: params.sourcePage ?? null,
      sourceRoleId: params.sourceRoleId ?? null,
      cardId: params.cardId ?? null,
      createdAt: now,
      updatedAt: now,
    };

    this.commitCommand(ev.kind === 'card' ? '粘贴线索卡' : '新建事件', () => {
      this.events = [...this.events, ev];
    });
    return ev;
  }

  updateEvent(
    eventId: string,
    patch: {
      place?: string;
      text?: string;
      sourceLabel?: string | null;
    },
  ): boolean {
    const existing = this.events.find((e) => e.id === eventId);
    if (!existing) return false;
    const nextPlace = patch.place !== undefined ? patch.place.trim() : existing.place;
    const nextText = patch.text !== undefined ? patch.text.trim() : existing.text;
    const nextSource = patch.sourceLabel !== undefined ? patch.sourceLabel : existing.sourceLabel;
    if (
      nextPlace === existing.place &&
      nextText === existing.text &&
      nextSource === existing.sourceLabel
    ) {
      return false;
    }

    this.commitCommand('编辑事件', () => {
      this.events = this.events.map((e) =>
        e.id === eventId
          ? {
              ...e,
              place: nextPlace,
              text: nextText,
              sourceLabel: nextSource,
              updatedAt: Date.now(),
            }
          : e,
      );
    });
    return true;
  }

  /**
   * 删单个事件：直接删除进命令栈，不弹底部 Toast。
   */
  deleteEvent(eventId: string): boolean {
    if (!this.events.some((e) => e.id === eventId)) return false;
    this.commitCommand('删除事件', () => {
      this.events = this.events.filter((e) => e.id !== eventId);
    });
    return true;
  }

  /**
   * 跨时段拉长或缩短（拖动右边缘改变 endTickId）。
   */
  resizeEventSpan(eventId: string, newEndTickId: string): boolean {
    const existing = this.events.find((e) => e.id === eventId);
    if (!existing) return false;
    if (!this.ticks.some((t) => t.id === newEndTickId)) return false;
    if (existing.endTickId === newEndTickId) return false;

    const tickIds = this.ticks.map((t) => t.id);
    const sIdx = tickIds.indexOf(existing.startTickId);
    const newEIdx = tickIds.indexOf(newEndTickId);
    if (sIdx < 0 || newEIdx < 0) return false;

    const nextStart = newEIdx < sIdx ? newEndTickId : existing.startTickId;
    const nextEnd = newEIdx < sIdx ? existing.startTickId : newEndTickId;

    this.commitCommand('调整时段', () => {
      this.events = this.events.map((e) =>
        e.id === eventId
          ? { ...e, startTickId: nextStart, endTickId: nextEnd, updatedAt: Date.now() }
          : e,
      );
    });
    return true;
  }

  /**
   * 拖动事件换格或换泳道，保持原跨度列数不变。
   */
  moveEvent(
    eventId: string,
    params: {
      fromLaneId?: string;
      toLaneId?: string;
      toStartTickId?: string;
    },
  ): boolean {
    const existing = this.events.find((e) => e.id === eventId);
    if (!existing) return false;

    const tickIds = this.ticks.map((t) => t.id);
    let nextStartTickId = existing.startTickId;
    let nextEndTickId = existing.endTickId;

    if (params.toStartTickId && tickIds.includes(params.toStartTickId)) {
      const oldS = tickIds.indexOf(existing.startTickId);
      const oldE = tickIds.indexOf(existing.endTickId);
      const spanLen = oldS >= 0 && oldE >= 0 ? Math.abs(oldE - oldS) : 0;
      const targetS = tickIds.indexOf(params.toStartTickId);
      const targetE = Math.min(tickIds.length - 1, targetS + spanLen);
      nextStartTickId = tickIds[targetS]!;
      nextEndTickId = tickIds[targetE]!;
    }

    let nextLaneIds = [...existing.laneIds];
    if (params.toLaneId && this.lanes.some((l) => l.id === params.toLaneId)) {
      if (params.fromLaneId && params.fromLaneId !== params.toLaneId) {
        nextLaneIds = nextLaneIds.filter((id) => id !== params.fromLaneId);
      }
      if (!nextLaneIds.includes(params.toLaneId)) {
        nextLaneIds.push(params.toLaneId);
      }
    }

    const sameLanes =
      nextLaneIds.length === existing.laneIds.length &&
      nextLaneIds.every((id) => existing.laneIds.includes(id));
    if (
      sameLanes &&
      nextStartTickId === existing.startTickId &&
      nextEndTickId === existing.endTickId
    ) {
      return false;
    }

    this.commitCommand('移动事件', () => {
      this.events = this.events.map((e) =>
        e.id === eventId
          ? {
              ...e,
              laneIds: nextLaneIds,
              startTickId: nextStartTickId,
              endTickId: nextEndTickId,
              updatedAt: Date.now(),
            }
          : e,
      );
    });
    return true;
  }

  /**
   * 挂多人：切换某事件是否挂到指定泳道（至少保留一条泳道）。
   */
  toggleEventLane(eventId: string, laneId: string): boolean {
    const existing = this.events.find((e) => e.id === eventId);
    if (!existing || !this.lanes.some((l) => l.id === laneId)) return false;

    const hasLane = existing.laneIds.includes(laneId);
    if (hasLane && existing.laneIds.length <= 1) {
      return false;
    }
    const nextLaneIds = hasLane
      ? existing.laneIds.filter((id) => id !== laneId)
      : [...existing.laneIds, laneId];

    this.commitCommand(hasLane ? '取消挂载' : '挂到别人', () => {
      this.events = this.events.map((e) =>
        e.id === eventId ? { ...e, laneIds: nextLaneIds, updatedAt: Date.now() } : e,
      );
    });
    return true;
  }

  /**
   * 从 AppClipboard 粘贴线索卡或文字到指定格子。
   */
  pasteClipboardItem(
    item: AppClipboardItem,
    laneId: string,
    tickId: string,
  ): TimelineEvent | null {
    if (item.kind === 'card') {
      const cardId = item.cardId?.trim() || item.text?.trim() || '';
      if (!cardId) return null;
      return this.addEvent({
        kind: 'card',
        cardId,
        laneIds: [laneId],
        startTickId: tickId,
        place: '',
        text: '',
        sourceLabel: item.sourceLabel || '线索卡',
        sourcePage: item.sourcePage || null,
        sourceRoleId: item.sourceRoleId ?? null,
      });
    }

    const content = (item.text ?? '').trim() || item.sourceLabel || '摘录';
    return this.addEvent({
      kind: 'event',
      laneIds: [laneId],
      startTickId: tickId,
      place: item.sourceLabel ? '' : '摘录',
      text: content,
      sourceLabel: item.sourceLabel || null,
      sourcePage: item.sourcePage > 0 ? item.sourcePage : null,
      sourceRoleId: item.sourceRoleId ?? null,
    });
  }

  /**
   * 清空时间线：进同一条命令栈一步撤回，并弹出底部 3 秒「撤销」Toast。
   */
  clearTimeline(): TimelineMutationFeedback | null {
    if (
      this.ticks.length === 0 &&
      this.events.length === 0 &&
      this.lanes.length <= 1 &&
      Object.keys(this.cellStrokes).length === 0 &&
      Object.keys(this.tickStrokes).length === 0
    ) {
      return null;
    }
    this.commitCommand('清空时间线', () => {
      this.ticks = [];
      this.events = [];
      this.cellStrokes = {};
      this.tickStrokes = {};
      this.laneNameStrokes = {};
      this.cellSpans = {};
      this.colWidths = {};
      this.rowHeights = {};
      this.lanes = [createSelfLane(this.currentRoleId)];
    });
    return {
      toast: '已清空时间线',
      undoableToast: true,
    };
  }

  // ---- 手写格笔迹、单格锚定、跨列与列宽/行高 ----

  addCellStroke(
    laneId: string,
    tickId: string,
    stroke: Omit<BoardStroke, 'id'> & { id?: string; anchorTickId?: string },
  ): TimelineCellStroke | null {
    if (!stroke.points.length) return null;
    if (!this.lanes.some((l) => l.id === laneId)) return null;
    if (!this.ticks.some((t) => t.id === tickId)) return null;
    const anchorTickId = stroke.anchorTickId && this.ticks.some((t) => t.id === stroke.anchorTickId)
      ? stroke.anchorTickId
      : tickId;
    const created: TimelineCellStroke = {
      id: stroke.id || nextId('tls'),
      color: stroke.color,
      width: stroke.width,
      highlighter: stroke.highlighter,
      points: stroke.points.map((pt) => ({ ...pt })),
      boundEntryId: stroke.boundEntryId ?? null,
      authorRoleId: stroke.authorRoleId ?? this.currentRoleId,
      anchorTickId,
    };
    const key = timelineCellKey(laneId, tickId);
    this.commitCommand('书写时间线', () => {
      const prev = this.cellStrokes[key] ?? [];
      this.cellStrokes[key] = [...prev, created];
    });
    return created;
  }

  setCellStrokes(laneId: string, tickId: string, strokes: readonly TimelineCellStroke[]): void {
    const key = timelineCellKey(laneId, tickId);
    this.commitCommand('更新格子笔迹', () => {
      if (strokes.length === 0) {
        delete this.cellStrokes[key];
      } else {
        this.cellStrokes[key] = strokes.map(cloneCellStroke);
      }
    });
  }

  clearCell(laneId: string, tickId: string): TimelineMutationFeedback | null {
    const key = timelineCellKey(laneId, tickId);
    const hasStrokes = (this.cellStrokes[key]?.length ?? 0) > 0;
    const hasEvents = this.events.some(
      (e) => e.laneIds.includes(laneId) && (e.startTickId === tickId || e.endTickId === tickId),
    );
    if (!hasStrokes && !hasEvents) return null;
    this.commitCommand('清空这格', () => {
      delete this.cellStrokes[key];
      delete this.cellSpans[key];
      this.events = this.events
        .map((e) => {
          if (!e.laneIds.includes(laneId)) return e;
          if (e.startTickId !== tickId && e.endTickId !== tickId) return e;
          if (e.laneIds.length <= 1) return null;
          return { ...e, laneIds: e.laneIds.filter((id) => id !== laneId), updatedAt: Date.now() };
        })
        .filter((e): e is TimelineEvent => e !== null);
    });
    return { toast: '已清空这格', undoableToast: true };
  }

  /**
   * 单格锚定「拉长到下一格」：
   * 仅合并显示（去掉中间竖线），把下一格的笔迹移入本格列表并保留其原 anchorTickId，坐标不变。
   */
  extendCellSpan(laneId: string, tickId: string): boolean {
    const ti = this.ticks.findIndex((t) => t.id === tickId);
    if (ti < 0) return false;
    const key = timelineCellKey(laneId, tickId);
    const currentSpan = this.cellSpans[key] ?? 1;
    const nextTickIdx = ti + currentSpan;
    if (nextTickIdx >= this.ticks.length) return false;

    const nextTick = this.ticks[nextTickIdx]!;
    const nextKey = timelineCellKey(laneId, nextTick.id);
    const nextSpan = this.cellSpans[nextKey] ?? 1;

    this.commitCommand('拉长到下一格', () => {
      const nextStrokes = this.cellStrokes[nextKey] ?? [];
      if (nextStrokes.length > 0) {
        const current = this.cellStrokes[key] ?? [];
        const carried = nextStrokes.map((s) => ({
          ...cloneCellStroke(s),
          anchorTickId: s.anchorTickId || nextTick.id,
        }));
        this.cellStrokes[key] = [...current, ...carried];
        delete this.cellStrokes[nextKey];
      }
      delete this.cellSpans[nextKey];
      this.cellSpans[key] = currentSpan + nextSpan;
    });
    return true;
  }

  /**
   * 单格锚定「缩回一格」：
   * 跨度减 1，锚在被缩出列上的笔迹按原始坐标无损归还到各自原格。
   */
  shrinkCellSpan(laneId: string, tickId: string): boolean {
    const ti = this.ticks.findIndex((t) => t.id === tickId);
    if (ti < 0) return false;
    const key = timelineCellKey(laneId, tickId);
    const currentSpan = this.cellSpans[key] ?? 1;
    if (currentSpan <= 1) return false;

    const nextSpan = currentSpan - 1;
    const keptTickIds = this.ticks.slice(ti, ti + nextSpan).map((t) => t.id);

    this.commitCommand('缩回一格', () => {
      if (nextSpan > 1) {
        this.cellSpans[key] = nextSpan;
      } else {
        delete this.cellSpans[key];
      }
      this.splitCellStrokesOutsideKept(key, keptTickIds);
    });
    return true;
  }

  addTickStroke(
    tickId: string,
    stroke: Omit<BoardStroke, 'id'> & { id?: string },
  ): BoardStroke | null {
    if (!stroke.points.length) return null;
    if (!this.ticks.some((t) => t.id === tickId)) return null;
    const created: BoardStroke = {
      id: stroke.id || nextId('tks'),
      color: stroke.color,
      width: stroke.width,
      highlighter: stroke.highlighter,
      points: stroke.points.map((pt) => ({ ...pt })),
      boundEntryId: null,
      authorRoleId: stroke.authorRoleId ?? this.currentRoleId,
    };
    this.commitCommand('书写时间点', () => {
      const prev = this.tickStrokes[tickId] ?? [];
      this.tickStrokes[tickId] = [...prev, created];
    });
    return created;
  }

  setTickStrokes(tickId: string, strokes: readonly BoardStroke[]): void {
    this.commitCommand('更新时间点笔迹', () => {
      if (strokes.length === 0) delete this.tickStrokes[tickId];
      else this.tickStrokes[tickId] = strokes.map(cloneBoardStroke);
    });
  }

  addLaneNameStroke(
    laneId: string,
    stroke: Omit<BoardStroke, 'id'> & { id?: string },
  ): BoardStroke | null {
    if (!stroke.points.length) return null;
    if (!this.lanes.some((l) => l.id === laneId)) return null;
    const created: BoardStroke = {
      id: stroke.id || nextId('lns'),
      color: stroke.color,
      width: stroke.width,
      highlighter: stroke.highlighter,
      points: stroke.points.map((pt) => ({ ...pt })),
      boundEntryId: null,
      authorRoleId: stroke.authorRoleId ?? this.currentRoleId,
    };
    this.commitCommand('书写人名', () => {
      const prev = this.laneNameStrokes[laneId] ?? [];
      this.laneNameStrokes[laneId] = [...prev, created];
    });
    return created;
  }

  setLaneNameStrokes(laneId: string, strokes: readonly BoardStroke[]): void {
    this.commitCommand('更新人名笔迹', () => {
      if (strokes.length === 0) delete this.laneNameStrokes[laneId];
      else this.laneNameStrokes[laneId] = strokes.map(cloneBoardStroke);
    });
  }

  setColWidth(tickId: string, width: number): boolean {
    if (!this.ticks.some((t) => t.id === tickId)) return false;
    const clamped = Math.max(TIMELINE_MIN_COL_W, Math.round(width));
    if ((this.colWidths[tickId] || TIMELINE_DEFAULT_COL_W) === clamped) return false;
    this.commitCommand('调整列宽', () => {
      this.colWidths[tickId] = clamped;
    });
    return true;
  }

  setRowHeight(laneId: string, height: number): boolean {
    if (!this.lanes.some((l) => l.id === laneId)) return false;
    const clamped = Math.max(TIMELINE_MIN_ROW_H, Math.round(height));
    if ((this.rowHeights[laneId] || TIMELINE_MIN_ROW_H) === clamped) return false;
    this.commitCommand('调整行高', () => {
      this.rowHeights[laneId] = clamped;
    });
    return true;
  }

  async clearPersistedForScope(scope: BoardIsolationScope): Promise<void> {
    const key = buildIsolationScopeKey(scope);
    if (!key) return;
    await removePref(this.storageKeyFor(key));
  }
}
