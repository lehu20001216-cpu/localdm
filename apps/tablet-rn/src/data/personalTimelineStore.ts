import {
  buildIsolationScopeKey,
  type AppClipboardItem,
  type BoardIsolationScope,
} from './appClipboard';
import { getPref, removePref, setPref } from './storage';

const TIMELINE_STORAGE_PREFIX = 'localdm:personal-timeline:v1:';
const MAX_COMMAND_HISTORY = 120;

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
}

export interface TimelineRangeSelection {
  laneIds: string[];
  tickIds: string[];
}

export interface TimelineRangeExport {
  title: string;
  summaryText: string;
  imageDataUri: string;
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
}

let timelineSeq = 0;

function nextId(prefix: string): string {
  timelineSeq += 1;
  return `${prefix}-${Date.now()}-${timelineSeq}`;
}

function cloneSnapshot(snap: TimelineSnapshot): TimelineSnapshot {
  return {
    ticks: snap.ticks.map((t) => ({ ...t })),
    lanes: snap.lanes.map((l) => ({ ...l })),
    events: snap.events.map((e) => ({ ...e, laneIds: [...e.laneIds] })),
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(value: string, maxChars: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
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
 * 将框选的「几条泳道 × 几列」合成为清晰的摘要文案与 SVG 贴图（支持 Web 与原生端），
 * 供放进 AppClipboard 或经 SharedBoardPendingQueue 贴到共享黑板。
 */
export function buildTimelineRangeExport(
  snapshot: TimelineSnapshot,
  selection: TimelineRangeSelection,
  resolveCardLabel?: (cardId: string) => string,
): TimelineRangeExport {
  const selectedTickSet = new Set(selection.tickIds);
  const selectedTicks = snapshot.ticks.filter((t) => selectedTickSet.has(t.id));
  const selectedLaneSet = new Set(selection.laneIds);
  const selectedLanes = snapshot.lanes.filter((l) => !l.hidden && selectedLaneSet.has(l.id));

  const firstTick = selectedTicks[0]?.label || '时间线';
  const lastTick = selectedTicks[selectedTicks.length - 1]?.label || firstTick;
  const title =
    selectedTicks.length > 1
      ? `时间线 · ${firstTick} 至 ${lastTick}`
      : `时间线 · ${firstTick}`;

  const tickIndexMap = new Map<string, number>();
  selectedTicks.forEach((t, idx) => tickIndexMap.set(t.id, idx));

  const lines: string[] = [title];
  const colW = 196;
  const nameColW = 112;
  const headerH = 54;
  const rowH = 92;
  const padX = 20;
  const width = Math.max(360, padX * 2 + nameColW + Math.max(1, selectedTicks.length) * colW);
  const height = Math.max(160, headerH + Math.max(1, selectedLanes.length) * rowH + 24);

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs><radialGradient id="bg" cx="62%" cy="32%" r="78%"><stop offset="0%" stop-color="#2b3832"/><stop offset="100%" stop-color="#111715"/></radialGradient></defs>`,
    `<rect width="${width}" height="${height}" rx="14" fill="url(#bg)" stroke="rgba(236,232,222,0.2)" stroke-width="1"/>`,
    `<line x1="${padX + nameColW}" y1="${headerH}" x2="${width - padX}" y2="${headerH}" stroke="rgba(236,232,222,0.18)" stroke-width="1"/>`,
  ];

  selectedTicks.forEach((tick, idx) => {
    const cx = padX + nameColW + idx * colW + 18;
    svgParts.push(
      `<text x="${cx}" y="${headerH - 14}" fill="#ece8de" font-size="14" font-weight="600" font-family="Songti SC, Noto Serif SC, serif">${escapeXml(truncateText(tick.label || '未命名时间', 14))}</text>`,
      `<circle cx="${cx + 4}" cy="${headerH}" r="3.5" fill="rgba(236,232,222,0.5)"/>`,
    );
  });

  selectedLanes.forEach((lane, rowIdx) => {
    const lineY = headerH + 28 + rowIdx * rowH;
    const laneColor = lane.isSelf ? '#edd19a' : '#ece8de';
    svgParts.push(
      `<text x="${padX}" y="${lineY + 5}" fill="${laneColor}" font-size="15" font-weight="600" font-family="Songti SC, Noto Serif SC, serif">${escapeXml(truncateText(lane.name, 6))}</text>`,
      `<line x1="${padX + nameColW}" y1="${lineY}" x2="${width - padX}" y2="${lineY}" stroke="rgba(236,232,222,0.22)" stroke-width="1"/>`,
    );

    const laneEvents = snapshot.events.filter((ev) => {
      if (!ev.laneIds.includes(lane.id)) return false;
      const s = tickIndexMap.get(ev.startTickId);
      const e = tickIndexMap.get(ev.endTickId);
      return s !== undefined || e !== undefined;
    });

    const laneSummaryParts: string[] = [];
    for (const ev of laneEvents) {
      const s = tickIndexMap.get(ev.startTickId);
      const e = tickIndexMap.get(ev.endTickId);
      const a = Math.min(s ?? e ?? 0, e ?? s ?? 0);
      const b = Math.max(s ?? e ?? 0, e ?? s ?? 0);
      const x1 = padX + nameColW + a * colW + 22;
      const x2 = padX + nameColW + b * colW + 22;
      if (x2 > x1) {
        svgParts.push(
          `<line x1="${x1}" y1="${lineY}" x2="${x2}" y2="${lineY}" stroke="rgba(236,232,222,0.6)" stroke-width="3" stroke-linecap="round"/>`,
          `<circle cx="${x2}" cy="${lineY}" r="5" fill="#ece8de"/>`,
        );
      }
      svgParts.push(`<circle cx="${x1}" cy="${lineY}" r="5" fill="#ece8de"/>`);

      const heading =
        ev.kind === 'card'
          ? ev.sourceLabel || (ev.cardId && resolveCardLabel ? resolveCardLabel(ev.cardId) : '线索卡')
          : ev.place || '事件';
      const detail = ev.kind === 'card' ? (ev.text || '线索卡引用') : ev.text;
      svgParts.push(
        `<text x="${x1 - 4}" y="${lineY + 24}" fill="#ece8de" font-size="15" font-weight="600" font-family="Songti SC, Noto Serif SC, serif">${escapeXml(truncateText(heading, 12))}</text>`,
        `<text x="${x1 - 4}" y="${lineY + 44}" fill="rgba(236,232,222,0.75)" font-size="12" font-family="Songti SC, Noto Serif SC, serif">${escapeXml(truncateText(detail, 18))}</text>`,
      );

      const tickLabel = selectedTicks[a]?.label || '';
      const entryText = [tickLabel, heading, detail].filter(Boolean).join(' ');
      if (entryText) laneSummaryParts.push(entryText);
    }

    if (laneSummaryParts.length > 0) {
      lines.push(`${lane.name}：${laneSummaryParts.join('；')}`);
    }
  });

  svgParts.push('</svg>');
  const svgMarkup = svgParts.join('');
  const imageDataUri = `data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`;

  return {
    title,
    summaryText: lines.join('\n'),
    imageDataUri,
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
  private currentRoleId: string | null = null;
  private ticks: TimelineTick[] = [];
  private lanes: TimelineLane[] = [];
  private events: TimelineEvent[] = [];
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
    return this.ticks.length === 0 && this.events.length === 0;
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
    });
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

    this.scopeKey = nextKey;
    this.currentRoleId = roleId?.trim() || null;
    this.undoStack = [];
    this.redoStack = [];

    if (!nextKey) {
      this.ticks = [];
      this.lanes = [];
      this.events = [];
      this.notify();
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
          };
        }
      }
    } catch {
      loaded = null;
    }

    // Prevent stale async bind race if scope changed while awaiting getPref
    if (this.scopeKey !== nextKey) return;

    if (loaded) {
      this.ticks = loaded.ticks;
      this.lanes = loaded.lanes;
      this.events = loaded.events;
    } else {
      this.ticks = [];
      this.lanes = [createSelfLane(this.currentRoleId)];
      this.events = [];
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
    };
    void setPref(this.storageKeyFor(this.scopeKey), JSON.stringify(payload));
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

  undo(): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    this.redoStack.push(cmd);
    const restored = cloneSnapshot(cmd.before);
    this.ticks = restored.ticks;
    this.lanes = restored.lanes;
    this.events = restored.events;
    this.ensureSelfLane();
    this.persist();
    this.notify();
    return true;
  }

  redo(): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    this.undoStack.push(cmd);
    const applied = cloneSnapshot(cmd.after);
    this.ticks = applied.ticks;
    this.lanes = applied.lanes;
    this.events = applied.events;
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

  reorderTick(tickId: string, toIndex: number): boolean {
    const fromIndex = this.ticks.findIndex((t) => t.id === tickId);
    if (fromIndex < 0) return false;
    const clamped = Math.max(0, Math.min(this.ticks.length - 1, toIndex));
    if (fromIndex === clamped) return false;
    this.commitCommand('重排时间点', () => {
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
    if (this.ticks.length === 0 && this.events.length === 0 && this.lanes.length <= 1) {
      return null;
    }
    this.commitCommand('清空时间线', () => {
      this.ticks = [];
      this.events = [];
      this.lanes = [createSelfLane(this.currentRoleId)];
    });
    return {
      toast: '已清空时间线',
      undoableToast: true,
    };
  }

  async clearPersistedForScope(scope: BoardIsolationScope): Promise<void> {
    const key = buildIsolationScopeKey(scope);
    if (!key) return;
    await removePref(this.storageKeyFor(key));
  }
}
