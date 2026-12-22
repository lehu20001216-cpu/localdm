import { nextBoardSpot } from '../components/boardConstants';
import { getPref, setPref } from './storage';
import {
  buildIsolationScopeKey,
  type AppClipboardItem,
  type BoardClipboardElementPayload,
  type BoardClipboardStrokePayload,
  type BoardIsolationScope,
} from './appClipboard';
import {
  isStrokeFullyInsideRect,
  translateBoardStroke,
  type BoardRect,
  type BoardStroke,
  type BoardStrokePoint,
} from './personalBoardStore';
import type { SharedBoardPendingItem } from './sharedBoardQueue';

export type SharedBoardElementKind = 'sticker' | 'text' | 'card';

export interface SharedBoardElement {
  id: string;
  kind: SharedBoardElementKind;
  authorRoleId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  autoWidth?: boolean;
  text?: string | null;
  imageDataUri?: string | null;
  cardId?: string | null;
  sourceLabel?: string | null;
  sourcePage?: number | null;
  sourceRoleId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SharedBoardStroke extends BoardStroke {
  authorRoleId: string;
  boundElementId?: string | null;
}

export type SharedBoardEventKind =
  | 'add_stroke'
  | 'delete_stroke'
  | 'restore_stroke'
  | 'add_element'
  | 'move_element'
  | 'update_element'
  | 'delete_element'
  | 'restore_element'
  | 'transform_strokes'
  | 'clear_mine'
  | 'restore_mine';

export interface SharedBoardEvent {
  seq: number;
  eventId: string;
  clientOpId: string;
  kind: SharedBoardEventKind;
  authorRoleId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface SharedBoardPendingOp {
  clientOpId: string;
  kind: SharedBoardEventKind;
  authorRoleId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface SharedBoardPresenceViewer {
  roleId: string;
  writing?: boolean;
}

export interface SharedBoardSyncTransport {
  getEvents(afterSeq: number): Promise<{ status: number; body: Record<string, unknown> | null }>;
  postEvent(payload: {
    clientOpId: string;
    kind: string;
    payload: Record<string, unknown>;
    sessionId?: string | null;
    generation?: number | null;
    roleId?: string | null;
  }): Promise<{ status: number; body: Record<string, unknown> | null }>;
  postPresence?(payload: {
    active: boolean;
    writing?: boolean;
    sessionId?: string | null;
    generation?: number | null;
    roleId?: string | null;
  }): Promise<{ status: number; body: Record<string, unknown> | null }>;
}

type OwnUndoEntry =
  | { kind: 'add_stroke'; stroke: SharedBoardStroke }
  | { kind: 'delete_stroke'; strokeIds: string[] }
  | { kind: 'add_element'; element: SharedBoardElement }
  | { kind: 'move_element'; elementId: string; fromX: number; fromY: number; toX: number; toY: number }
  | { kind: 'update_element'; elementId: string; fromText: string; toText: string }
  | {
      kind: 'resize_element';
      elementId: string;
      from: BoardRect & { autoWidth?: boolean };
      to: BoardRect & { autoWidth?: boolean };
    }
  | {
      kind: 'batch_paste';
      elementIds: string[];
      strokeIds: string[];
    }
  | { kind: 'delete_element'; elementId: string; deletedStrokeIds: string[] }
  | { kind: 'transform_strokes'; strokeIds: string[]; dx: number; dy: number }
  | { kind: 'batch_lasso_move'; elementMoves: Array<{ elementId: string; fromX: number; fromY: number; toX: number; toY: number }>; strokeIds: string[]; dx: number; dy: number }
  | { kind: 'clear_mine'; removedElementIds: string[]; removedStrokeIds: string[] };

interface PersistedSharedBoardSnapshot {
  version: 1;
  scopeKey: string;
  lastSeq: number;
  committedEvents: SharedBoardEvent[];
  pendingOps: SharedBoardPendingOp[];
}

export interface SharedBoardLassoSelection {
  rect: BoardRect;
  elementIds: string[];
  /** All selected strokes (including other roles' strokes per ADR 0001). */
  strokeIds: string[];
  /** @deprecated Alias of strokeIds kept for backward compatibility. */
  ownStrokeIds: string[];
}

const SNAPSHOT_PREFIX = 'localdm.sharedBoard.v1.';
let nextSharedOpSeq = 0;
let nextSharedObjSeq = 0;

function makeClientOpId(roleId: string): string {
  return `sbop-${roleId}-${Date.now()}-${++nextSharedOpSeq}`;
}

function makeObjectId(prefix: string): string {
  return `${prefix}-${Date.now()}-${++nextSharedObjSeq}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cloneStroke(s: SharedBoardStroke): SharedBoardStroke {
  return {
    ...s,
    points: s.points.map((pt) => ({ ...pt })),
  };
}

function cloneElement(e: SharedBoardElement): SharedBoardElement {
  return { ...e };
}

function parseStrokeFromPayload(raw: unknown, fallbackAuthor: string): SharedBoardStroke | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!id || !Array.isArray(raw.points) || raw.points.length === 0) return null;
  const points: BoardStrokePoint[] = [];
  for (const pt of raw.points) {
    if (!isRecord(pt)) continue;
    const x = typeof pt.x === 'number' && Number.isFinite(pt.x) ? pt.x : NaN;
    const y = typeof pt.y === 'number' && Number.isFinite(pt.y) ? pt.y : NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({
      x,
      y,
      width: typeof pt.width === 'number' && Number.isFinite(pt.width) ? pt.width : undefined,
      opacity: typeof pt.opacity === 'number' && Number.isFinite(pt.opacity) ? pt.opacity : undefined,
      timeOffset: typeof pt.timeOffset === 'number' && Number.isFinite(pt.timeOffset) ? pt.timeOffset : undefined,
    });
  }
  if (points.length === 0) return null;
  const authorRoleId =
    typeof raw.authorRoleId === 'string' && raw.authorRoleId.trim()
      ? raw.authorRoleId.trim()
      : fallbackAuthor;
  return {
    id,
    color: typeof raw.color === 'string' && raw.color.trim() ? raw.color : '#f4f1e6',
    width: typeof raw.width === 'number' && Number.isFinite(raw.width) && raw.width > 0 ? raw.width : 2.6,
    highlighter: raw.highlighter === true,
    points,
    boundElementId:
      typeof raw.boundElementId === 'string' && raw.boundElementId.trim()
        ? raw.boundElementId.trim()
        : typeof raw.boundEntryId === 'string' && raw.boundEntryId.trim()
          ? raw.boundEntryId.trim()
          : null,
    boundEntryId:
      typeof raw.boundElementId === 'string' && raw.boundElementId.trim()
        ? raw.boundElementId.trim()
        : null,
    authorRoleId,
  };
}

function parseElementFromPayload(raw: unknown, fallbackAuthor: string): SharedBoardElement | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!id) return null;
  const kindRaw = raw.kind;
  const kind: SharedBoardElementKind =
    kindRaw === 'sticker' || kindRaw === 'card' || kindRaw === 'text' ? kindRaw : 'text';
  const authorRoleId =
    typeof raw.authorRoleId === 'string' && raw.authorRoleId.trim()
      ? raw.authorRoleId.trim()
      : fallbackAuthor;
  const now = Date.now();
  return {
    id,
    kind,
    authorRoleId,
    x: typeof raw.x === 'number' && Number.isFinite(raw.x) ? raw.x : 120,
    y: typeof raw.y === 'number' && Number.isFinite(raw.y) ? raw.y : 160,
    width: typeof raw.width === 'number' && Number.isFinite(raw.width) && raw.width > 40 ? raw.width : 220,
    height: typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 32 ? raw.height : 120,
    autoWidth: raw.autoWidth === true,
    text: typeof raw.text === 'string' ? raw.text : null,
    imageDataUri: typeof raw.imageDataUri === 'string' ? raw.imageDataUri : null,
    cardId: typeof raw.cardId === 'string' ? raw.cardId : null,
    sourceLabel: typeof raw.sourceLabel === 'string' ? raw.sourceLabel : null,
    sourcePage: typeof raw.sourcePage === 'number' && Number.isFinite(raw.sourcePage) ? raw.sourcePage : null,
    sourceRoleId: typeof raw.sourceRoleId === 'string' ? raw.sourceRoleId : null,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
  };
}

export function parseWireSharedBoardEvent(raw: unknown): SharedBoardEvent | null {
  if (!isRecord(raw)) return null;
  const seq = typeof raw.seq === 'number' && Number.isFinite(raw.seq) ? Math.trunc(raw.seq) : 0;
  const eventId = typeof raw.eventId === 'string' ? raw.eventId : '';
  const clientOpId = typeof raw.clientOpId === 'string' ? raw.clientOpId : '';
  const kind = typeof raw.kind === 'string' ? (raw.kind as SharedBoardEventKind) : null;
  const authorRoleId = typeof raw.authorRoleId === 'string' ? raw.authorRoleId : '';
  if (seq <= 0 || !clientOpId || !kind || !authorRoleId) return null;
  let payload: Record<string, unknown> = {};
  if (isRecord(raw.payload)) {
    payload = raw.payload;
  } else if (typeof raw.payload === 'string') {
    try {
      const parsed = JSON.parse(raw.payload) as unknown;
      if (isRecord(parsed)) payload = parsed;
    } catch {
      payload = {};
    }
  }
  return {
    seq,
    eventId: eventId || `sbe-${seq}`,
    clientOpId,
    kind,
    authorRoleId,
    payload,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

function rectsIntersect(a: BoardRect, b: BoardRect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

function strokeIntersectsRect(stroke: Pick<BoardStroke, 'points'>, rect: BoardRect): boolean {
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;
  for (const pt of stroke.points) {
    if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) {
      return true;
    }
  }
  return false;
}

/**
 * 共享黑板客户端状态仓库：
 * - 按 sessionId + generation + roleId 隔离本地快照与断网待发队列
 * - 断网时所有写入先落 pendingOps 并立即可见，恢复联网后按序冲刷并按 clientOpId 幂等合并
 * - 两层笔迹分离：ownStrokes（顶层可编辑）与 otherStrokes（底层只读）
 * - 独立个人撤销/重做栈，只撤当前角色自己的操作，绝不误撤他人内容
 */
export class SharedBoardStore {
  private scope: BoardIsolationScope | null = null;
  private scopeKey: string | null = null;
  private bindEpoch = 0;
  private transport: SharedBoardSyncTransport | null = null;
  private committedEvents: SharedBoardEvent[] = [];
  private pendingOps: SharedBoardPendingOp[] = [];
  private lastSeq = 0;
  private elementsList: SharedBoardElement[] = [];
  private strokesList: SharedBoardStroke[] = [];
  private undoStack: OwnUndoEntry[] = [];
  private redoStack: OwnUndoEntry[] = [];
  private viewersList: SharedBoardPresenceViewer[] = [];
  private _hasUnread = false;
  private _viewing = false;
  private _flushing = false;
  private _persisting = false;
  private _persistQueued: { storageKey: string; serialized: string } | null = null;
  private _lastError: string | null = null;
  private _revision = 0;
  private readonly listeners = new Set<() => void>();

  constructor(transport?: SharedBoardSyncTransport | null) {
    this.transport = transport ?? null;
  }

  setTransport(transport: SharedBoardSyncTransport | null): void {
    this.transport = transport;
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

  get revision(): number {
    return this._revision;
  }

  get currentScopeKey(): string | null {
    return this.scopeKey;
  }

  get currentRoleId(): string | null {
    return this.scope?.roleId ?? null;
  }

  get isBound(): boolean {
    return this.scopeKey !== null;
  }

  get latestSeq(): number {
    return this.lastSeq;
  }

  get elements(): readonly SharedBoardElement[] {
    return this.elementsList;
  }

  get strokes(): readonly SharedBoardStroke[] {
    return this.strokesList;
  }

  get ownStrokes(): SharedBoardStroke[] {
    const me = this.currentRoleId;
    if (!me) return [];
    return this.strokesList.filter((s) => s.authorRoleId === me);
  }

  get otherStrokes(): SharedBoardStroke[] {
    const me = this.currentRoleId;
    if (!me) return [...this.strokesList];
    return this.strokesList.filter((s) => s.authorRoleId !== me);
  }

  get pendingCount(): number {
    return this.pendingOps.length;
  }

  get pendingOperations(): readonly SharedBoardPendingOp[] {
    return this.pendingOps;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get hasUnread(): boolean {
    return this._hasUnread;
  }

  get viewers(): readonly SharedBoardPresenceViewer[] {
    return this.viewersList;
  }

  get lastError(): string | null {
    return this._lastError;
  }

  setViewing(viewing: boolean): void {
    if (this._viewing === viewing) return;
    this._viewing = viewing;
    if (viewing && this._hasUnread) {
      this._hasUnread = false;
      this.notify();
    }
  }

  markRead(): void {
    if (!this._hasUnread) return;
    this._hasUnread = false;
    this.notify();
  }

  setViewers(viewers: readonly SharedBoardPresenceViewer[]): void {
    const normalized = viewers
      .filter((v) => typeof v.roleId === 'string' && v.roleId.trim().length > 0)
      .map((v) => ({ roleId: v.roleId.trim(), writing: Boolean(v.writing) }));
    const same =
      normalized.length === this.viewersList.length &&
      normalized.every((v, i) => v.roleId === this.viewersList[i]?.roleId && v.writing === this.viewersList[i]?.writing);
    if (same) return;
    this.viewersList = normalized;
    this.notify();
  }

  async bind(
    sessionId: string | null,
    roleId: string | null,
    generation?: number | null,
  ): Promise<void> {
    const nextScope: BoardIsolationScope | null =
      sessionId && roleId ? { sessionId, generation: generation ?? 0, roleId } : null;
    const nextKey = buildIsolationScopeKey(nextScope);
    if (nextKey === this.scopeKey) return;

    const myEpoch = ++this.bindEpoch;
    this.scope = nextScope;
    this.scopeKey = nextKey;
    this.committedEvents = [];
    this.pendingOps = [];
    this.lastSeq = 0;
    this.elementsList = [];
    this.strokesList = [];
    this.undoStack = [];
    this.redoStack = [];
    this.viewersList = [];
    this._hasUnread = false;
    this._lastError = null;

    if (nextKey) {
      await this.restoreSnapshot(nextKey, myEpoch);
      if (myEpoch !== this.bindEpoch || this.scopeKey !== nextKey) return;
      this.rebuildProjection();
    }
    this.notify();
  }

  clear(): void {
    this.bindEpoch += 1;
    this.scope = null;
    this.scopeKey = null;
    this.committedEvents = [];
    this.pendingOps = [];
    this.lastSeq = 0;
    this.elementsList = [];
    this.strokesList = [];
    this.undoStack = [];
    this.redoStack = [];
    this.viewersList = [];
    this._hasUnread = false;
    this._lastError = null;
    this.notify();
  }

  private snapshotStorageKey(scopeKey: string): string {
    return `${SNAPSHOT_PREFIX}${scopeKey}`;
  }

  private async restoreSnapshot(scopeKey: string, epoch: number): Promise<void> {
    try {
      const raw = await getPref(this.snapshotStorageKey(scopeKey));
      if (epoch !== this.bindEpoch || this.scopeKey !== scopeKey) return;
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedSharedBoardSnapshot>;
      if (parsed.scopeKey !== scopeKey) return;
      if (Array.isArray(parsed.committedEvents)) {
        const restoredEvents = parsed.committedEvents
          .map((e) => parseWireSharedBoardEvent(e))
          .filter((e): e is SharedBoardEvent => e !== null);
        const mergedBySeq = new Map<number, SharedBoardEvent>();
        const seenOpIds = new Set<string>();
        for (const evt of [...restoredEvents, ...this.committedEvents]) {
          if (!mergedBySeq.has(evt.seq) && !seenOpIds.has(evt.clientOpId)) {
            mergedBySeq.set(evt.seq, evt);
            seenOpIds.add(evt.clientOpId);
          }
        }
        this.committedEvents = Array.from(mergedBySeq.values()).sort((a, b) => a.seq - b.seq);
      }
      this.lastSeq = 0;
      this.advanceContiguousLastSeq();
      if (Array.isArray(parsed.pendingOps)) {
        const committedOpIds = new Set(this.committedEvents.map((e) => e.clientOpId));
        const restoredPending = parsed.pendingOps.filter(
          (op): op is SharedBoardPendingOp =>
            isRecord(op) &&
            typeof op.clientOpId === 'string' &&
            typeof op.kind === 'string' &&
            typeof op.authorRoleId === 'string' &&
            isRecord(op.payload) &&
            !committedOpIds.has(op.clientOpId),
        );
        const pendingById = new Map<string, SharedBoardPendingOp>();
        for (const op of [...restoredPending, ...this.pendingOps]) {
          if (!committedOpIds.has(op.clientOpId) && !pendingById.has(op.clientOpId)) {
            pendingById.set(op.clientOpId, op);
          }
        }
        this.pendingOps = Array.from(pendingById.values());
      }
    } catch {
      // Ignore corrupt local snapshot; server sync will heal.
    }
  }

  private persistSnapshot(): void {
    const key = this.scopeKey;
    if (!key) return;
    const snap: PersistedSharedBoardSnapshot = {
      version: 1,
      scopeKey: key,
      lastSeq: this.lastSeq,
      committedEvents: this.committedEvents,
      pendingOps: this.pendingOps,
    };
    let serialized: string;
    try {
      serialized = JSON.stringify(snap);
    } catch {
      return;
    }
    this._persistQueued = { storageKey: this.snapshotStorageKey(key), serialized };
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

  private rebuildProjection(): void {
    const elementsById = new Map<string, SharedBoardElement>();
    const deletedElements = new Set<string>();
    const strokesById = new Map<string, SharedBoardStroke>();
    const deletedStrokes = new Set<string>();
    const elementOrder: string[] = [];
    const strokeOrder: string[] = [];

    const applyEvent = (
      kind: SharedBoardEventKind,
      authorRoleId: string,
      payload: Record<string, unknown>,
    ) => {
      switch (kind) {
        case 'add_stroke': {
          const stroke = parseStrokeFromPayload(payload.stroke, authorRoleId);
          if (!stroke) return;
          if (!strokesById.has(stroke.id)) strokeOrder.push(stroke.id);
          strokesById.set(stroke.id, stroke);
          deletedStrokes.delete(stroke.id);
          break;
        }
        case 'delete_stroke': {
          const ids = readStringArray(payload, 'strokeIds', 'strokeId');
          for (const sid of ids) {
            const existing = strokesById.get(sid);
            if (existing && existing.authorRoleId === authorRoleId) {
              deletedStrokes.add(sid);
            }
          }
          break;
        }
        case 'restore_stroke': {
          const ids = readStringArray(payload, 'strokeIds', 'strokeId');
          for (const sid of ids) {
            const existing = strokesById.get(sid);
            if (existing && existing.authorRoleId === authorRoleId) {
              deletedStrokes.delete(sid);
            }
          }
          break;
        }
        case 'add_element': {
          const el = parseElementFromPayload(payload.element, authorRoleId);
          if (!el) return;
          if (!elementsById.has(el.id)) elementOrder.push(el.id);
          elementsById.set(el.id, el);
          deletedElements.delete(el.id);
          break;
        }
        case 'move_element': {
          const elId = typeof payload.elementId === 'string' ? payload.elementId : '';
          const el = elementsById.get(elId);
          if (!el || deletedElements.has(elId)) return;
          const toX = typeof payload.toX === 'number' && Number.isFinite(payload.toX) ? payload.toX : el.x;
          const toY = typeof payload.toY === 'number' && Number.isFinite(payload.toY) ? payload.toY : el.y;
          const dx = toX - el.x;
          const dy = toY - el.y;
          elementsById.set(elId, { ...el, x: toX, y: toY, updatedAt: Date.now() });
          if (dx !== 0 || dy !== 0) {
            for (const [sid, stroke] of strokesById) {
              if (!deletedStrokes.has(sid) && stroke.boundElementId === elId) {
                strokesById.set(sid, {
                  ...translateBoardStroke(stroke, dx, dy),
                  authorRoleId: stroke.authorRoleId,
                  boundElementId: stroke.boundElementId,
                });
              }
            }
          }
          break;
        }
        case 'update_element': {
          const elId = typeof payload.elementId === 'string' ? payload.elementId : '';
          const el = elementsById.get(elId);
          if (!el || deletedElements.has(elId)) return;
          const nextText = typeof payload.text === 'string' ? payload.text : el.text;
          const nextX = typeof payload.x === 'number' && Number.isFinite(payload.x) ? payload.x : el.x;
          const nextY = typeof payload.y === 'number' && Number.isFinite(payload.y) ? payload.y : el.y;
          const nextW =
            typeof payload.width === 'number' && Number.isFinite(payload.width) && payload.width >= 40
              ? payload.width
              : el.width;
          const nextH =
            typeof payload.height === 'number' && Number.isFinite(payload.height) && payload.height >= 32
              ? payload.height
              : el.height;
          const nextAutoWidth =
            typeof payload.autoWidth === 'boolean' ? payload.autoWidth : el.autoWidth;
          elementsById.set(elId, {
            ...el,
            text: nextText,
            x: nextX,
            y: nextY,
            width: nextW,
            height: nextH,
            autoWidth: nextAutoWidth,
            updatedAt: Date.now(),
          });
          break;
        }
        case 'delete_element': {
          const elId = typeof payload.elementId === 'string' ? payload.elementId : '';
          const el = elementsById.get(elId);
          if (!el || el.authorRoleId !== authorRoleId) return;
          deletedElements.add(elId);
          // Only delete bound strokes authored by the element owner; foreign bound strokes stay in place!
          const explicitDeleted = new Set(readStringArray(payload, 'deletedStrokeIds'));
          for (const [sid, stroke] of strokesById) {
            if (deletedStrokes.has(sid)) continue;
            if (
              stroke.authorRoleId === authorRoleId &&
              (stroke.boundElementId === elId || explicitDeleted.has(sid))
            ) {
              deletedStrokes.add(sid);
            } else if (stroke.boundElementId === elId && stroke.authorRoleId !== authorRoleId) {
              strokesById.set(sid, { ...stroke, boundElementId: null, boundEntryId: null });
            }
          }
          break;
        }
        case 'restore_element': {
          const elId = typeof payload.elementId === 'string' ? payload.elementId : '';
          const el = elementsById.get(elId);
          if (!el || el.authorRoleId !== authorRoleId) return;
          deletedElements.delete(elId);
          for (const sid of readStringArray(payload, 'restoredStrokeIds')) {
            const s = strokesById.get(sid);
            if (s && s.authorRoleId === authorRoleId) {
              deletedStrokes.delete(sid);
              strokesById.set(sid, { ...s, boundElementId: elId, boundEntryId: elId });
            }
          }
          break;
        }
        case 'transform_strokes': {
          const dx = typeof payload.dx === 'number' && Number.isFinite(payload.dx) ? payload.dx : 0;
          const dy = typeof payload.dy === 'number' && Number.isFinite(payload.dy) ? payload.dy : 0;
          if (dx === 0 && dy === 0) return;
          for (const sid of readStringArray(payload, 'strokeIds')) {
            const s = strokesById.get(sid);
            if (!s || deletedStrokes.has(sid)) continue;
            strokesById.set(sid, {
              ...translateBoardStroke(s, dx, dy),
              authorRoleId: s.authorRoleId,
              boundElementId: s.boundElementId,
            });
          }
          break;
        }
        case 'clear_mine': {
          const explicitEls = readStringArray(payload, 'removedElementIds');
          const explicitStrokes = readStringArray(payload, 'removedStrokeIds');
          if (explicitEls.length > 0 || explicitStrokes.length > 0) {
            for (const elId of explicitEls) {
              const el = elementsById.get(elId);
              if (el && el.authorRoleId === authorRoleId) deletedElements.add(elId);
            }
            for (const sid of explicitStrokes) {
              const s = strokesById.get(sid);
              if (s && s.authorRoleId === authorRoleId) deletedStrokes.add(sid);
            }
          } else {
            for (const [elId, el] of elementsById) {
              if (el.authorRoleId === authorRoleId) deletedElements.add(elId);
            }
            for (const [sid, s] of strokesById) {
              if (s.authorRoleId === authorRoleId) deletedStrokes.add(sid);
            }
          }
          for (const [sid, s] of strokesById) {
            if (!deletedStrokes.has(sid) && s.boundElementId && deletedElements.has(s.boundElementId)) {
              strokesById.set(sid, { ...s, boundElementId: null, boundEntryId: null });
            }
          }
          break;
        }
        case 'restore_mine': {
          for (const elId of readStringArray(payload, 'restoredElementIds')) {
            const el = elementsById.get(elId);
            if (el && el.authorRoleId === authorRoleId) deletedElements.delete(elId);
          }
          for (const sid of readStringArray(payload, 'restoredStrokeIds')) {
            const s = strokesById.get(sid);
            if (s && s.authorRoleId === authorRoleId) deletedStrokes.delete(sid);
          }
          break;
        }
      }
    };

    for (const evt of this.committedEvents) {
      applyEvent(evt.kind, evt.authorRoleId, evt.payload);
    }
    const committedOpIds = new Set(this.committedEvents.map((e) => e.clientOpId));
    for (const op of this.pendingOps) {
      if (committedOpIds.has(op.clientOpId)) continue;
      applyEvent(op.kind, op.authorRoleId, op.payload);
    }

    this.elementsList = elementOrder
      .filter((id) => !deletedElements.has(id))
      .map((id) => elementsById.get(id)!)
      .filter(Boolean);
    this.strokesList = strokeOrder
      .filter((id) => !deletedStrokes.has(id))
      .map((id) => strokesById.get(id)!)
      .filter(Boolean);
  }

  private enqueueLocalOp(kind: SharedBoardEventKind, payload: Record<string, unknown>): SharedBoardPendingOp | null {
    const roleId = this.currentRoleId;
    if (!this.scopeKey || !roleId) return null;
    const op: SharedBoardPendingOp = {
      clientOpId: makeClientOpId(roleId),
      kind,
      authorRoleId: roleId,
      payload,
      createdAt: new Date().toISOString(),
    };
    this.pendingOps = [...this.pendingOps, op];
    this.rebuildProjection();
    this.persistSnapshot();
    this.notify();
    void this.flushPendingOps();
    return op;
  }

  private pushUndo(entry: OwnUndoEntry): void {
    this.undoStack = [...this.undoStack.slice(-49), entry];
    this.redoStack = [];
  }

  // ---- Local Author Mutations ----

  commitStroke(params: {
    color: string;
    width?: number;
    highlighter?: boolean;
    points: BoardStrokePoint[];
  }): SharedBoardStroke | null {
    const roleId = this.currentRoleId;
    if (!roleId || params.points.length === 0) return null;

    // Bind stroke to sticker/card if fully inside its rect.
    let boundElementId: string | null = null;
    for (let i = this.elementsList.length - 1; i >= 0; i -= 1) {
      const el = this.elementsList[i];
      if (!el) continue;
      if (el.kind === 'sticker' || el.kind === 'card') {
        if (isStrokeFullyInsideRect({ points: params.points }, el)) {
          boundElementId = el.id;
          break;
        }
      }
    }

    const stroke: SharedBoardStroke = {
      id: makeObjectId('sb-stroke'),
      color: params.color,
      width: params.width ?? 2.6,
      highlighter: params.highlighter === true,
      points: params.points.map((pt) => ({ ...pt })),
      boundElementId,
      boundEntryId: boundElementId,
      authorRoleId: roleId,
    };

    this.pushUndo({ kind: 'add_stroke', stroke: cloneStroke(stroke) });
    this.enqueueLocalOp('add_stroke', { stroke });
    return stroke;
  }

  /**
   * 同步来自 iOS 原生 PKCanvasView（顶层本人笔迹层）的增删变化。
   * 只对比当前角色自己的笔迹，绝不触碰底层他人只读笔迹。
   */
  syncOwnNativeStrokes(nextOwnStrokes: readonly BoardStroke[]): void {
    const roleId = this.currentRoleId;
    if (!roleId) return;
    const prevOwn = this.ownStrokes;

    const fingerprint = (s: Pick<BoardStroke, 'color' | 'width' | 'points'>) => {
      const first = s.points[0];
      const last = s.points[s.points.length - 1];
      return `${s.color}|${Math.round((s.width ?? 2.6) * 10)}|${s.points.length}|${Math.round(first?.x ?? 0)},${Math.round(first?.y ?? 0)}|${Math.round(last?.x ?? 0)},${Math.round(last?.y ?? 0)}`;
    };

    const prevMap = new Map<string, SharedBoardStroke[]>();
    for (const s of prevOwn) {
      const fp = fingerprint(s);
      const bucket = prevMap.get(fp);
      if (bucket) bucket.push(s);
      else prevMap.set(fp, [s]);
    }

    const added: BoardStroke[] = [];
    const matchedIds = new Set<string>();
    for (const s of nextOwnStrokes) {
      const fp = fingerprint(s);
      const bucket = prevMap.get(fp);
      if (bucket && bucket.length > 0) {
        const matched = bucket.shift()!;
        matchedIds.add(matched.id);
      } else {
        added.push(s);
      }
    }

    const removedIds = prevOwn.filter((s) => !matchedIds.has(s.id)).map((s) => s.id);

    if (removedIds.length > 0) {
      this.pushUndo({ kind: 'delete_stroke', strokeIds: removedIds });
      this.enqueueLocalOp('delete_stroke', { strokeIds: removedIds });
    }
    for (const s of added) {
      this.commitStroke({
        color: s.color,
        width: s.width,
        highlighter: s.highlighter,
        points: s.points,
      });
    }
  }

  deleteOwnStroke(strokeId: string): boolean {
    const roleId = this.currentRoleId;
    if (!roleId) return false;
    const target = this.strokesList.find((s) => s.id === strokeId && s.authorRoleId === roleId);
    if (!target) return false;
    this.pushUndo({ kind: 'delete_stroke', strokeIds: [strokeId] });
    this.enqueueLocalOp('delete_stroke', { strokeIds: [strokeId] });
    return true;
  }

  eraseOwnStrokesAt(x: number, y: number, radius = 22): boolean {
    const roleId = this.currentRoleId;
    if (!roleId) return false;
    const r2 = radius * radius;
    const hitIds: string[] = [];
    for (const s of this.ownStrokes) {
      for (const pt of s.points) {
        const dx = pt.x - x;
        const dy = pt.y - y;
        if (dx * dx + dy * dy <= r2) {
          hitIds.push(s.id);
          break;
        }
      }
    }
    if (hitIds.length === 0) return false;
    this.pushUndo({ kind: 'delete_stroke', strokeIds: hitIds });
    this.enqueueLocalOp('delete_stroke', { strokeIds: hitIds });
    return true;
  }

  addTextBox(params: {
    text?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    autoWidth?: boolean;
    sourceLabel?: string | null;
    sourcePage?: number | null;
  }): SharedBoardElement | null {
    const roleId = this.currentRoleId;
    if (!roleId) return null;
    const now = Date.now();
    const spot = nextBoardSpot(this.elementsList, params.width ?? 240);
    const element: SharedBoardElement = {
      id: makeObjectId('sb-text'),
      kind: 'text',
      authorRoleId: roleId,
      x: params.x ?? spot.x,
      y: params.y ?? spot.y,
      width: params.width ?? (params.autoWidth ? 160 : 240),
      height: params.height ?? (params.autoWidth ? 56 : 110),
      autoWidth: params.autoWidth ?? false,
      text: params.text ?? '新想法',
      sourceLabel: params.sourceLabel ?? null,
      sourcePage: params.sourcePage ?? null,
      sourceRoleId: params.sourcePage ? roleId : null,
      createdAt: now,
      updatedAt: now,
    };
    this.pushUndo({ kind: 'add_element', element: cloneElement(element) });
    this.enqueueLocalOp('add_element', { element });
    return element;
  }

  addSticker(params: {
    imageDataUri: string;
    sourceLabel: string;
    sourcePage?: number | null;
    sourceRoleId?: string | null;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): SharedBoardElement | null {
    const roleId = this.currentRoleId;
    if (!roleId) return null;
    const now = Date.now();
    const spot = nextBoardSpot(this.elementsList, params.width ?? 240);
    const element: SharedBoardElement = {
      id: makeObjectId('sb-sticker'),
      kind: 'sticker',
      authorRoleId: roleId,
      x: params.x ?? spot.x,
      y: params.y ?? spot.y,
      width: Math.min(340, Math.max(160, params.width ?? 240)),
      height: Math.min(260, Math.max(100, params.height ?? 160)),
      imageDataUri: params.imageDataUri,
      sourceLabel: params.sourceLabel,
      sourcePage: params.sourcePage ?? null,
      sourceRoleId: params.sourceRoleId ?? roleId,
      createdAt: now,
      updatedAt: now,
    };
    this.pushUndo({ kind: 'add_element', element: cloneElement(element) });
    this.enqueueLocalOp('add_element', { element });
    return element;
  }

  addCardReference(params: {
    cardId: string;
    sourceLabel: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }): SharedBoardElement | null {
    const roleId = this.currentRoleId;
    if (!roleId || !params.cardId.trim()) return null;
    const now = Date.now();
    const spot = nextBoardSpot(this.elementsList, params.width ?? 186);
    const element: SharedBoardElement = {
      id: makeObjectId('sb-card'),
      kind: 'card',
      authorRoleId: roleId,
      x: params.x ?? spot.x,
      y: params.y ?? spot.y,
      width: params.width ?? 186,
      height: params.height ?? 254,
      cardId: params.cardId.trim(),
      sourceLabel: params.sourceLabel,
      createdAt: now,
      updatedAt: now,
    };
    this.pushUndo({ kind: 'add_element', element: cloneElement(element) });
    this.enqueueLocalOp('add_element', { element });
    return element;
  }

  /** 消费第 2 批留下的 SharedBoardPendingQueue 投递项（角色本「截取 -> 贴到共享」）。 */
  ingestPendingQueueItem(item: SharedBoardPendingItem): SharedBoardElement | null {
    if (item.kind === 'reader-capture' && item.imageDataUri) {
      return this.addSticker({
        imageDataUri: item.imageDataUri,
        sourceLabel: item.sourceLabel || `角色本 第 ${item.sourcePage} 页`,
        sourcePage: item.sourcePage,
        sourceRoleId: item.sourceRoleId,
        width: item.width ?? 260,
        height: item.height ?? 160,
      });
    }
    if (item.kind === 'card' && item.text) {
      return this.addCardReference({
        cardId: item.text,
        sourceLabel: item.sourceLabel || '线索卡',
      });
    }
    return this.addTextBox({
      text: item.text ?? item.sourceLabel ?? '摘录',
      sourceLabel: item.sourceLabel,
      sourcePage: item.sourcePage > 0 ? item.sourcePage : null,
      width: item.width ? Math.min(380, Math.max(220, item.width)) : undefined,
      height: item.height ? Math.min(340, Math.max(110, item.height)) : undefined,
    });
  }

  buildClipboardBundle(selection: SharedBoardLassoSelection): Omit<AppClipboardItem, 'id' | 'createdAt'> | null {
    const roleId = this.currentRoleId;
    const elSet = new Set(selection.elementIds);
    const strokeIds = selection.strokeIds ?? selection.ownStrokeIds ?? [];
    const strokeSet = new Set(strokeIds);
    const selectedEls = this.elementsList.filter((e) => elSet.has(e.id));
    const selectedStrokes = this.strokesList.filter((s) => strokeSet.has(s.id));
    if (selectedEls.length === 0 && selectedStrokes.length === 0) return null;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (const el of selectedEls) {
      if (el.x < minX) minX = el.x;
      if (el.y < minY) minY = el.y;
    }
    for (const s of selectedStrokes) {
      for (const pt of s.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
      }
    }
    if (!Number.isFinite(minX)) minX = 0;
    if (!Number.isFinite(minY)) minY = 0;

    const elements: BoardClipboardElementPayload[] = selectedEls.map((el) => ({
      kind: el.kind,
      offsetX: el.x - minX,
      offsetY: el.y - minY,
      width: el.width,
      height: el.height,
      autoWidth: el.autoWidth ?? false,
      text: el.text ?? null,
      imageDataUri: el.imageDataUri ?? null,
      cardId: el.cardId ?? null,
      sourceLabel: el.sourceLabel ?? null,
      sourcePage: el.sourcePage ?? null,
      sourceRoleId: el.sourceRoleId ?? el.authorRoleId,
    }));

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
      sourceRoleId: roleId,
      sourceLabel: '共享黑板选中内容',
      selection: { elements, strokes },
    };
  }

  pasteFromClipboardBundle(
    item: Pick<AppClipboardItem, 'selection'>,
    targetX: number,
    targetY: number,
  ): { elements: SharedBoardElement[]; strokes: SharedBoardStroke[] } {
    const roleId = this.currentRoleId;
    const bundle = item.selection;
    if (!roleId || !bundle) return { elements: [], strokes: [] };

    const now = Date.now();
    const createdElements: SharedBoardElement[] = [];
    const createdStrokes: SharedBoardStroke[] = [];

    for (const el of bundle.elements) {
      const id = makeObjectId(el.kind === 'card' ? 'sb-card' : el.kind === 'sticker' ? 'sb-sticker' : 'sb-text');
      const element: SharedBoardElement = {
        id,
        kind: el.kind,
        authorRoleId: roleId,
        x: Math.round(targetX + el.offsetX),
        y: Math.round(targetY + el.offsetY),
        width: Math.max(48, el.width),
        height: Math.max(36, el.height),
        autoWidth: el.autoWidth ?? false,
        text: el.text ?? null,
        imageDataUri: el.imageDataUri ?? null,
        cardId: el.cardId ?? null,
        sourceLabel: el.sourceLabel ?? null,
        sourcePage: el.sourcePage ?? null,
        sourceRoleId: el.sourceRoleId ?? roleId,
        createdAt: now,
        updatedAt: now,
      };
      createdElements.push(element);
    }

    for (const s of bundle.strokes) {
      if (!s.points.length) continue;
      const stroke: SharedBoardStroke = {
        id: makeObjectId('sb-stroke'),
        color: s.color,
        width: s.width,
        highlighter: s.highlighter === true,
        points: s.points.map((pt) => ({
          ...pt,
          x: Math.round(targetX + pt.x),
          y: Math.round(targetY + pt.y),
        })),
        boundElementId: null,
        boundEntryId: null,
        authorRoleId: roleId,
      };
      createdStrokes.push(stroke);
    }

    if (createdElements.length > 0 || createdStrokes.length > 0) {
      this.pushUndo({
        kind: 'batch_paste',
        elementIds: createdElements.map((e) => e.id),
        strokeIds: createdStrokes.map((s) => s.id),
      });
      for (const element of createdElements) {
        this.enqueueLocalOp('add_element', { element });
      }
      for (const stroke of createdStrokes) {
        this.enqueueLocalOp('add_stroke', { stroke });
      }
    }

    return { elements: createdElements, strokes: createdStrokes };
  }

  pasteFromClipboard(item: AppClipboardItem, x: number, y: number): SharedBoardElement | null {
    if (item.kind === 'board-selection' && item.selection) {
      const res = this.pasteFromClipboardBundle(item, x, y);
      return res.elements[0] ?? null;
    }
    if (item.kind === 'reader-capture' && item.imageDataUri) {
      return this.addSticker({
        imageDataUri: item.imageDataUri,
        sourceLabel: item.sourceLabel,
        sourcePage: item.sourcePage,
        sourceRoleId: item.sourceRoleId,
        x,
        y,
        width: item.width ?? 240,
        height: item.height ?? 150,
      });
    }
    if (item.kind === 'card') {
      const copiedCardId = item.cardId?.trim() || item.text?.trim() || '';
      if (copiedCardId) {
        return this.addCardReference({
          cardId: copiedCardId,
          sourceLabel: item.sourceLabel,
          x,
          y,
          width: item.width,
          height: item.height,
        });
      }
    }
    return this.addTextBox({
      text: item.text ?? item.sourceLabel ?? '',
      sourceLabel: item.sourceLabel,
      sourcePage: item.sourcePage > 0 ? item.sourcePage : null,
      x,
      y,
      width: item.width ? Math.min(380, Math.max(160, item.width)) : undefined,
      height: item.height ? Math.min(340, Math.max(56, item.height)) : undefined,
      autoWidth: item.autoWidth ?? false,
    });
  }

  resizeElement(elementId: string, nextFrame: BoardRect, autoWidth = false): boolean {
    const existing = this.elementsList.find((e) => e.id === elementId);
    if (!existing) return false;
    const from = {
      x: existing.x,
      y: existing.y,
      width: existing.width,
      height: existing.height,
      autoWidth: existing.autoWidth ?? false,
    };
    const to = {
      x: Math.round(nextFrame.x),
      y: Math.round(nextFrame.y),
      width: Math.max(72, Math.round(nextFrame.width)),
      height: Math.max(40, Math.round(nextFrame.height)),
      autoWidth,
    };
    this.pushUndo({ kind: 'resize_element', elementId, from, to });
    this.enqueueLocalOp('update_element', {
      elementId,
      x: to.x,
      y: to.y,
      width: to.width,
      height: to.height,
      autoWidth: to.autoWidth,
    });
    return true;
  }

  moveElement(elementId: string, toX: number, toY: number): boolean {
    const existing = this.elementsList.find((e) => e.id === elementId);
    if (!existing) return false;
    const nextX = Math.round(toX);
    const nextY = Math.round(toY);
    if (nextX === existing.x && nextY === existing.y) return false;

    this.pushUndo({
      kind: 'move_element',
      elementId,
      fromX: existing.x,
      fromY: existing.y,
      toX: nextX,
      toY: nextY,
    });
    this.enqueueLocalOp('move_element', {
      elementId,
      toX: nextX,
      toY: nextY,
      dx: nextX - existing.x,
      dy: nextY - existing.y,
    });
    return true;
  }

  updateElementText(elementId: string, text: string): boolean {
    const existing = this.elementsList.find((e) => e.id === elementId);
    if (!existing) return false;
    const prevText = existing.text ?? '';
    if (prevText === text) return false;

    this.pushUndo({ kind: 'update_element', elementId, fromText: prevText, toText: text });
    this.enqueueLocalOp('update_element', { elementId, text });
    return true;
  }

  deleteElement(elementId: string): { ok: boolean; error?: string; deletedStrokeIds: string[] } {
    const roleId = this.currentRoleId;
    const existing = this.elementsList.find((e) => e.id === elementId);
    if (!roleId || !existing) {
      return { ok: false, error: '找不到要删除的内容', deletedStrokeIds: [] };
    }
    if (existing.authorRoleId !== roleId) {
      return { ok: false, error: '只能删除自己贴上去的内容', deletedStrokeIds: [] };
    }

    const ownBoundStrokeIds = this.strokesList
      .filter((s) => s.boundElementId === elementId && s.authorRoleId === roleId)
      .map((s) => s.id);

    this.pushUndo({
      kind: 'delete_element',
      elementId,
      deletedStrokeIds: ownBoundStrokeIds,
    });
    this.enqueueLocalOp('delete_element', {
      elementId,
      deletedStrokeIds: ownBoundStrokeIds,
    });
    return { ok: true, deletedStrokeIds: ownBoundStrokeIds };
  }

  clearMine(): { removedElementCount: number; removedStrokeCount: number } {
    const roleId = this.currentRoleId;
    if (!roleId) return { removedElementCount: 0, removedStrokeCount: 0 };
    const removedElementIds = this.elementsList
      .filter((e) => e.authorRoleId === roleId)
      .map((e) => e.id);
    const removedStrokeIds = this.strokesList
      .filter((s) => s.authorRoleId === roleId)
      .map((s) => s.id);
    if (removedElementIds.length === 0 && removedStrokeIds.length === 0) {
      return { removedElementCount: 0, removedStrokeCount: 0 };
    }

    this.pushUndo({
      kind: 'clear_mine',
      removedElementIds,
      removedStrokeIds,
    });
    this.enqueueLocalOp('clear_mine', {
      removedElementIds,
      removedStrokeIds,
    });
    return {
      removedElementCount: removedElementIds.length,
      removedStrokeCount: removedStrokeIds.length,
    };
  }

  // ---- 自绘「整理」套索框选 ----

  selectInRect(rect: BoardRect): SharedBoardLassoSelection {
    const elementIds = this.elementsList
      .filter((el) => rectsIntersect(el, rect))
      .map((el) => el.id);
    const boundElementSet = new Set(elementIds);
    // 整理框选：选区内全部未随选区元素自动移动的笔迹（含他人笔迹，遵循 ADR 0001） + 选区内元素
    const strokeIds = this.strokesList
      .filter((s) => !s.boundElementId || !boundElementSet.has(s.boundElementId))
      .filter((s) => strokeIntersectsRect(s, rect))
      .map((s) => s.id);
    return { rect, elementIds, strokeIds, ownStrokeIds: strokeIds };
  }

  moveLassoSelection(selection: SharedBoardLassoSelection, dx: number, dy: number): boolean {
    const rdx = Math.round(dx);
    const rdy = Math.round(dy);
    if (rdx === 0 && rdy === 0) return false;
    const strokeIds = selection.strokeIds ?? selection.ownStrokeIds ?? [];
    const elementMoves: Array<{ elementId: string; fromX: number; fromY: number; toX: number; toY: number }> = [];
    for (const elId of selection.elementIds) {
      const el = this.elementsList.find((e) => e.id === elId);
      if (!el) continue;
      elementMoves.push({
        elementId: elId,
        fromX: el.x,
        fromY: el.y,
        toX: el.x + rdx,
        toY: el.y + rdy,
      });
    }
    if (elementMoves.length === 0 && strokeIds.length === 0) return false;

    this.pushUndo({
      kind: 'batch_lasso_move',
      elementMoves,
      strokeIds: [...strokeIds],
      dx: rdx,
      dy: rdy,
    });
    for (const mv of elementMoves) {
      this.enqueueLocalOp('move_element', {
        elementId: mv.elementId,
        toX: mv.toX,
        toY: mv.toY,
        dx: mv.toX - mv.fromX,
        dy: mv.toY - mv.fromY,
      });
    }
    if (strokeIds.length > 0) {
      this.enqueueLocalOp('transform_strokes', {
        strokeIds: [...strokeIds],
        dx: rdx,
        dy: rdy,
      });
    }
    return true;
  }

  // ---- 个人自做撤销 / 重做栈（只撤自己的操作） ----

  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack = [...this.redoStack, entry];
    switch (entry.kind) {
      case 'add_stroke':
        this.enqueueLocalOp('delete_stroke', { strokeIds: [entry.stroke.id] });
        break;
      case 'delete_stroke':
        this.enqueueLocalOp('restore_stroke', { strokeIds: entry.strokeIds });
        break;
      case 'add_element':
        this.enqueueLocalOp('delete_element', { elementId: entry.element.id, deletedStrokeIds: [] });
        break;
      case 'move_element':
        this.enqueueLocalOp('move_element', {
          elementId: entry.elementId,
          toX: entry.fromX,
          toY: entry.fromY,
          dx: entry.fromX - entry.toX,
          dy: entry.fromY - entry.toY,
        });
        break;
      case 'update_element':
        this.enqueueLocalOp('update_element', { elementId: entry.elementId, text: entry.fromText });
        break;
      case 'resize_element':
        this.enqueueLocalOp('update_element', {
          elementId: entry.elementId,
          x: entry.from.x,
          y: entry.from.y,
          width: entry.from.width,
          height: entry.from.height,
          autoWidth: entry.from.autoWidth ?? false,
        });
        break;
      case 'batch_paste':
        for (const elId of entry.elementIds) {
          this.enqueueLocalOp('delete_element', { elementId: elId, deletedStrokeIds: [] });
        }
        if (entry.strokeIds.length > 0) {
          this.enqueueLocalOp('delete_stroke', { strokeIds: entry.strokeIds });
        }
        break;
      case 'delete_element':
        this.enqueueLocalOp('restore_element', {
          elementId: entry.elementId,
          restoredStrokeIds: entry.deletedStrokeIds,
        });
        break;
      case 'transform_strokes':
        this.enqueueLocalOp('transform_strokes', {
          strokeIds: entry.strokeIds,
          dx: -entry.dx,
          dy: -entry.dy,
        });
        break;
      case 'batch_lasso_move':
        for (const mv of entry.elementMoves) {
          this.enqueueLocalOp('move_element', {
            elementId: mv.elementId,
            toX: mv.fromX,
            toY: mv.fromY,
            dx: mv.fromX - mv.toX,
            dy: mv.fromY - mv.toY,
          });
        }
        if (entry.strokeIds.length > 0) {
          this.enqueueLocalOp('transform_strokes', {
            strokeIds: entry.strokeIds,
            dx: -entry.dx,
            dy: -entry.dy,
          });
        }
        break;
      case 'clear_mine':
        this.enqueueLocalOp('restore_mine', {
          restoredElementIds: entry.removedElementIds,
          restoredStrokeIds: entry.removedStrokeIds,
        });
        break;
    }
    return true;
  }

  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack = [...this.undoStack, entry];
    switch (entry.kind) {
      case 'add_stroke':
        this.enqueueLocalOp('restore_stroke', { strokeIds: [entry.stroke.id] });
        break;
      case 'delete_stroke':
        this.enqueueLocalOp('delete_stroke', { strokeIds: entry.strokeIds });
        break;
      case 'add_element':
        this.enqueueLocalOp('restore_element', { elementId: entry.element.id, restoredStrokeIds: [] });
        break;
      case 'move_element':
        this.enqueueLocalOp('move_element', {
          elementId: entry.elementId,
          toX: entry.toX,
          toY: entry.toY,
          dx: entry.toX - entry.fromX,
          dy: entry.toY - entry.fromY,
        });
        break;
      case 'update_element':
        this.enqueueLocalOp('update_element', { elementId: entry.elementId, text: entry.toText });
        break;
      case 'resize_element':
        this.enqueueLocalOp('update_element', {
          elementId: entry.elementId,
          x: entry.to.x,
          y: entry.to.y,
          width: entry.to.width,
          height: entry.to.height,
          autoWidth: entry.to.autoWidth ?? false,
        });
        break;
      case 'batch_paste':
        for (const elId of entry.elementIds) {
          this.enqueueLocalOp('restore_element', { elementId: elId, restoredStrokeIds: [] });
        }
        if (entry.strokeIds.length > 0) {
          this.enqueueLocalOp('restore_stroke', { strokeIds: entry.strokeIds });
        }
        break;
      case 'delete_element':
        this.enqueueLocalOp('delete_element', {
          elementId: entry.elementId,
          deletedStrokeIds: entry.deletedStrokeIds,
        });
        break;
      case 'transform_strokes':
        this.enqueueLocalOp('transform_strokes', {
          strokeIds: entry.strokeIds,
          dx: entry.dx,
          dy: entry.dy,
        });
        break;
      case 'batch_lasso_move':
        for (const mv of entry.elementMoves) {
          this.enqueueLocalOp('move_element', {
            elementId: mv.elementId,
            toX: mv.toX,
            toY: mv.toY,
            dx: mv.toX - mv.fromX,
            dy: mv.toY - mv.fromY,
          });
        }
        if (entry.strokeIds.length > 0) {
          this.enqueueLocalOp('transform_strokes', {
            strokeIds: entry.strokeIds,
            dx: entry.dx,
            dy: entry.dy,
          });
        }
        break;
      case 'clear_mine':
        this.enqueueLocalOp('clear_mine', {
          removedElementIds: entry.removedElementIds,
          removedStrokeIds: entry.removedStrokeIds,
        });
        break;
    }
    return true;
  }

  // ---- Server Sync & SSE Merge ----

  private _gapSyncInFlight = false;

  /**
   * 仅沿无空洞的连续已提交序号推进 lastSeq，避免因乱序/离线提交造成漏拉缺口事件。
   */
  private advanceContiguousLastSeq(): void {
    if (this.committedEvents.length === 0) return;
    const seqSet = new Set(this.committedEvents.map((e) => e.seq));
    while (seqSet.has(this.lastSeq + 1)) {
      this.lastSeq += 1;
    }
  }

  private scheduleGapSync(): void {
    if (!this.transport || !this.scopeKey || this._gapSyncInFlight) return;
    this._gapSyncInFlight = true;
    void this.syncFromServer().finally(() => {
      this._gapSyncInFlight = false;
    });
  }

  applyIncomingServerEvent(evt: SharedBoardEvent): boolean {
    if (!this.scopeKey) return false;
    const alreadyExists = this.committedEvents.some(
      (e) => e.seq === evt.seq || e.clientOpId === evt.clientOpId,
    );
    let changed = false;
    if (!alreadyExists) {
      this.committedEvents = [...this.committedEvents, evt].sort((a, b) => a.seq - b.seq);
      this.advanceContiguousLastSeq();
      changed = true;
    }
    const nextPending = this.pendingOps.filter((op) => op.clientOpId !== evt.clientOpId);
    if (nextPending.length !== this.pendingOps.length) {
      this.pendingOps = nextPending;
      changed = true;
    }
    const hasGap = evt.seq > this.lastSeq;
    if (!changed) {
      if (hasGap) this.scheduleGapSync();
      return false;
    }

    if (!this._viewing && evt.authorRoleId !== this.currentRoleId) {
      this._hasUnread = true;
    }
    this.rebuildProjection();
    this.persistSnapshot();
    this.notify();
    if (hasGap) {
      this.scheduleGapSync();
    }
    return true;
  }

  async syncFromServer(fullReplay = false): Promise<boolean> {
    if (!this.transport || !this.scopeKey) return false;
    const capturedScopeKey = this.scopeKey;
    const afterSeq = fullReplay ? 0 : this.lastSeq;
    try {
      const res = await this.transport.getEvents(afterSeq);
      if (this.scopeKey !== capturedScopeKey) return false;
      if (res.status !== 200 || !res.body) return false;

      const rawEvents = Array.isArray(res.body.events) ? res.body.events : [];
      const parsed = rawEvents
        .map((e) => parseWireSharedBoardEvent(e))
        .filter((e): e is SharedBoardEvent => e !== null)
        .sort((a, b) => a.seq - b.seq);

      let changed = false;
      if (parsed.length > 0) {
        const bySeq = new Map(this.committedEvents.map((e) => [e.seq, e]));
        const byOp = new Set(this.committedEvents.map((e) => e.clientOpId));
        for (const evt of parsed) {
          if (!bySeq.has(evt.seq) && !byOp.has(evt.clientOpId)) {
            bySeq.set(evt.seq, evt);
            byOp.add(evt.clientOpId);
            if (!this._viewing && evt.authorRoleId !== this.currentRoleId) {
              this._hasUnread = true;
            }
            changed = true;
          }
        }
        this.committedEvents = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
        // Server getEvents(afterSeq) returns the complete contiguous range (afterSeq, maxReturnedSeq].
        const maxReturnedSeq = parsed[parsed.length - 1]!.seq;
        this.lastSeq = Math.max(this.lastSeq, maxReturnedSeq);
        this.advanceContiguousLastSeq();
        const committedOpIds = new Set(this.committedEvents.map((e) => e.clientOpId));
        const filteredPending = this.pendingOps.filter((op) => !committedOpIds.has(op.clientOpId));
        if (filteredPending.length !== this.pendingOps.length) {
          this.pendingOps = filteredPending;
          changed = true;
        }
      }

      if (Array.isArray(res.body.viewers)) {
        const viewers = res.body.viewers
          .filter(isRecord)
          .map((v) => ({
            roleId: typeof v.roleId === 'string' ? v.roleId : '',
            writing: v.writing === true,
          }))
          .filter((v) => v.roleId.length > 0);
        this.setViewers(viewers);
      }

      if (changed) {
        this.rebuildProjection();
        this.persistSnapshot();
        this.notify();
      }
      return true;
    } catch {
      return false;
    }
  }

  async flushPendingOps(): Promise<{ sent: number; remaining: number }> {
    if (!this.transport || !this.scopeKey || this._flushing || this.pendingOps.length === 0) {
      return { sent: 0, remaining: this.pendingOps.length };
    }
    const capturedScopeKey = this.scopeKey;
    const capturedEpoch = this.bindEpoch;
    const scope = this.scope;
    this._flushing = true;
    let sent = 0;
    let detectedGap = false;
    try {
      while (
        this.pendingOps.length > 0 &&
        this.scopeKey === capturedScopeKey &&
        this.bindEpoch === capturedEpoch
      ) {
        const op = this.pendingOps[0];
        if (!op) break;
        let res: { status: number; body: Record<string, unknown> | null };
        try {
          res = await this.transport.postEvent({
            clientOpId: op.clientOpId,
            kind: op.kind,
            payload: op.payload,
            sessionId: scope?.sessionId ?? null,
            generation: scope?.generation ?? null,
            roleId: scope?.roleId ?? null,
          });
        } catch {
          // Offline / transient network error: keep in queue for retry.
          break;
        }
        if (this.scopeKey !== capturedScopeKey || this.bindEpoch !== capturedEpoch) break;

        if (res.status >= 200 && res.status < 300 && res.body) {
          const committed = parseWireSharedBoardEvent(res.body.event);
          this.pendingOps = this.pendingOps.filter((item) => item.clientOpId !== op.clientOpId);
          if (committed) {
            const exists = this.committedEvents.some(
              (e) => e.seq === committed.seq || e.clientOpId === committed.clientOpId,
            );
            if (!exists) {
              this.committedEvents = [...this.committedEvents, committed].sort((a, b) => a.seq - b.seq);
            }
            this.advanceContiguousLastSeq();
            if (committed.seq > this.lastSeq) {
              detectedGap = true;
            }
          }
          this._lastError = null;
          sent += 1;
          this.rebuildProjection();
          this.persistSnapshot();
          this.notify();
          continue;
        }

        if (res.status === 403 || res.status === 400 || res.status === 404) {
          // Permanent rejection (e.g. FORBIDDEN_NOT_AUTHOR): drop invalid op and surface error.
          this.pendingOps = this.pendingOps.filter((item) => item.clientOpId !== op.clientOpId);
          this._lastError =
            typeof res.body?.message === 'string' ? res.body.message : '该操作未通过服务端校验';
          this.rebuildProjection();
          this.persistSnapshot();
          this.notify();
          continue;
        }

        if (res.status === 409) {
          const code = typeof res.body?.code === 'string' ? res.body.code : '';
          if (code === 'ELEMENT_ALREADY_EXISTS' || code === 'STROKE_ALREADY_EXISTS') {
            this.pendingOps = this.pendingOps.filter((item) => item.clientOpId !== op.clientOpId);
            this._lastError =
              typeof res.body?.message === 'string' ? res.body.message : '内容编号冲突，操作未生效';
            this.rebuildProjection();
            this.persistSnapshot();
            this.notify();
            continue;
          }
          // Stale seat / session takeover: stop flushing and notify.
          this._lastError =
            typeof res.body?.message === 'string' ? res.body.message : '座位已被接管或对局已变化';
          this.notify();
          break;
        }

        // 5xx or other transient status: stop and retry later.
        break;
      }
    } finally {
      this._flushing = false;
    }
    if (this.scopeKey !== capturedScopeKey || this.bindEpoch !== capturedEpoch) {
      if (this.transport && this.scopeKey && this.pendingOps.length > 0) {
        void this.flushPendingOps();
      }
      return { sent, remaining: this.pendingOps.length };
    }
    if (detectedGap && this.scopeKey === capturedScopeKey) {
      await this.syncFromServer();
    }
    return { sent, remaining: this.pendingOps.length };
  }

  async sendPresence(active: boolean, writing = false): Promise<void> {
    if (!this.transport?.postPresence || !this.scope) return;
    try {
      const res = await this.transport.postPresence({
        active,
        writing,
        sessionId: this.scope.sessionId,
        generation: this.scope.generation,
        roleId: this.scope.roleId,
      });
      if (res.status === 200 && res.body && Array.isArray(res.body.viewers)) {
        const viewers = res.body.viewers
          .filter(isRecord)
          .map((v) => ({
            roleId: typeof v.roleId === 'string' ? v.roleId : '',
            writing: v.writing === true,
          }))
          .filter((v) => v.roleId.length > 0);
        this.setViewers(viewers);
      }
    } catch {
      // Presence is best-effort.
    }
  }
}

function readStringArray(
  obj: Record<string, unknown>,
  arrayKey: string,
  singleKey?: string,
): string[] {
  const result: string[] = [];
  const raw = obj[arrayKey];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) result.push(item.trim());
    }
  }
  if (result.length === 0 && singleKey) {
    const single = obj[singleKey];
    if (typeof single === 'string' && single.trim()) result.push(single.trim());
  }
  return result;
}
