import { getAllPrefKeys, getPref, removePref, setPref } from './storage';
import { HOST_MENTION } from './mentions';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

export const SCRATCH_WRITE_DEBOUNCE_MS = 120;

let nextEntrySeq = 0;

const VALID_INK_TOOLS = new Set<InkTool>(['off', 'pen', 'highlighter', 'eraser']);

function cloneInkStrokes(strokes: readonly InkStroke[]): InkStroke[] {
  return strokes.map((s) => ({
    ...s,
    points: s.points.map((pt) => ({ x: pt.x, y: pt.y })),
  }));
}

function sanitizeStoredStrokes(raw: unknown, defaultColor: string, defaultWidth: number): InkStroke[] | null {
  if (!Array.isArray(raw)) return null;
  const result: InkStroke[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (!Array.isArray(rec.points)) continue;
    const points: InkPoint[] = [];
    for (const pt of rec.points) {
      if (!pt || typeof pt !== 'object') continue;
      const p = pt as Record<string, unknown>;
      if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      points.push({
        x: Math.min(1, Math.max(0, p.x)),
        y: Math.min(1, Math.max(0, p.y)),
      });
    }
    if (points.length === 0) continue;
    const rawTool = typeof rec.tool === 'string' && VALID_INK_TOOLS.has(rec.tool as InkTool)
      ? (rec.tool as InkTool)
      : 'pen';
    const rawColor = typeof rec.color === 'string' && rec.color.trim().length > 0
      ? rec.color
      : defaultColor;
    const width = typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0
      ? rec.width
      : defaultWidth;
    result.push({ tool: rawTool, color: rawColor, width, points });
  }
  return result;
}

export type InkTool = 'off' | 'pen' | 'highlighter' | 'eraser';
export type PenWidthPreset = 'thin' | 'medium' | 'thick';
export type PenColorKey = 'ink' | 'brass' | 'warn';

export function straightenStrokePoints<T>(points: readonly T[]): T[] {
  if (points.length < 2) return [...points];
  return [points[0]!, points[points.length - 1]!];
}

export interface InkPoint {
  x: number;
  y: number;
}

export interface InkStroke {
  tool: InkTool;
  color: string;
  width: number;
  points: InkPoint[];
}

type RemovedStroke = { index: number; stroke: InkStroke };
type InkEdit = { kind: 'draw'; stroke: InkStroke } | { kind: 'erase'; removed: RemovedStroke[] };

// Held lines only contain their endpoints. Hit-test segments, not just samples.
function nearestStroke(strokes: readonly InkStroke[], pt: InkPoint): number {
  let closest = -1;
  let best = 0.035 ** 2;
  for (let i = 0; i < strokes.length; i++) {
    const points = strokes[i]!.points;
    for (let j = 0; j < points.length; j++) {
      const a = points[j]!;
      const b = points[j + 1] ?? a;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
      const dist = (pt.x - a.x - t * dx) ** 2 + (pt.y - a.y - t * dy) ** 2;
      if (dist <= best) {
        closest = i;
        best = dist;
      }
    }
  }
  return closest;
}

export type NotebookEntryChannel = 'talk' | 'whisper' | 'card' | 'book';
export type NotebookEntryKind = 'text' | 'capture' | 'card' | 'message';

export interface NotebookCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NotebookEntry {
  id: string;
  page: number;
  text: string;
  blockId?: string | null;
  quote?: string | null;
  createdAt?: string;
  phaseTitle?: string | null;
  speakerName?: string | null;
  sourceMessageId?: string | null;
  sourceChannel?: NotebookEntryChannel | null;
  roleId?: string | null;
  cardId?: string | null;
  kind?: NotebookEntryKind | null;
  imageDataUri?: string | null;
  cropRect?: NotebookCropRect | null;
  sourceRoleId?: string | null;
  sourceLabel?: string | null;
  boardX?: number | null;
  boardY?: number | null;
  boardW?: number | null;
  boardH?: number | null;
  boardAutoWidth?: boolean | null;
}

export interface AddCaptureNoteOptions {
  page: number;
  imageDataUri: string;
  cropRect?: NotebookCropRect | null;
  sourceRoleId?: string | null;
  sourceLabel?: string | null;
  text?: string;
  phaseTitle?: string | null;
  boardX?: number | null;
  boardY?: number | null;
  boardW?: number | null;
  boardH?: number | null;
  boardAutoWidth?: boolean | null;
}

export function formatRolePageSourceLabel(page: number): string {
  return `角色本 第 ${page} 页`;
}

export function defaultBoardFrameForEntry(
  entry: NotebookEntry,
  orderIndex: number,
): { x: number; y: number; width: number; height: number } {
  const isCapture = entry.kind === 'capture' || Boolean(entry.imageDataUri);
  const width =
    typeof entry.boardW === 'number' && Number.isFinite(entry.boardW) && entry.boardW >= 80
      ? entry.boardW
      : isCapture
        ? 300
        : 272;
  const height =
    typeof entry.boardH === 'number' && Number.isFinite(entry.boardH) && entry.boardH >= 48
      ? entry.boardH
      : isCapture
        ? 148
        : 108;
  const x =
    typeof entry.boardX === 'number' && Number.isFinite(entry.boardX)
      ? entry.boardX
      : 42 + (orderIndex % 2) * 28;
  const y =
    typeof entry.boardY === 'number' && Number.isFinite(entry.boardY)
      ? entry.boardY
      : 96 + orderIndex * 144;
  return { x, y, width, height };
}

export interface AddMessageNoteOptions {
  quote: string;
  speakerName: string;
  text?: string;
  phaseTitle?: string | null;
  sourceMessageId?: string | null;
  sourceChannel?: 'talk' | 'whisper';
  roleId?: string | null;
  cardId?: string | null;
}

interface NotesRestoreData {
  entries: NotebookEntry[];
  draftText: string;
  bookmarks: number[];
}

interface ActiveRestore {
  done: Promise<void>;
  ink: { pages: Promise<Map<number, InkStroke[]>>; replaced: Set<number> };
  scratch: { pages: Promise<Map<number, InkStroke[]>>; replaced: Set<number> };
  notes: Promise<NotesRestoreData>;
  addedEntries: NotebookEntry[];
  removedEntryIds: Set<string>;
  draftEdited: boolean;
  latestDraftText: string;
  bookmarkOverrides: Map<number, boolean>;
}

function mergeNotebookEntries(
  saved: readonly NotebookEntry[],
  added: readonly NotebookEntry[],
  removed: ReadonlySet<string>,
): NotebookEntry[] {
  const seen = new Set<string>();
  const merged: NotebookEntry[] = [];
  for (const entry of added) {
    if (removed.has(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  for (const entry of saved) {
    if (removed.has(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged;
}

function mergeBookmarks(
  saved: readonly number[],
  overrides: ReadonlyMap<number, boolean>,
): Set<number> {
  const merged = new Set<number>(saved);
  for (const [page, active] of overrides) {
    if (active) merged.add(page);
    else merged.delete(page);
  }
  return merged;
}

/**
 * 只有本局本人角色的笔记和降级手写笔迹进入内存；异步读取用 epoch 拦截切局迟到数据。
 */
export class ReaderNotes {
  private sessionId: string | null = null;
  private generation: number | null = null;
  private roleId: string | null = null;
  private deviceId: string | null = null;
  private epoch = 0;
  private disposed = false;
  private readonly byPage = new Map<number, InkStroke[]>();
  private readonly undoByPage = new Map<number, InkEdit[]>();
  private readonly redoByPage = new Map<number, InkEdit[]>();
  private _entries: NotebookEntry[] = [];
  private _draftText = '';
  private readonly _bookmarks = new Set<number>();
  private readonly nativeAnnotatedPages = new Set<number>();
  private showcaseInMemory = false;
  private pendingWrites: Promise<void> = Promise.resolve();
  private activeRestore: ActiveRestore | null = null;
  private restoringInk: { pages: Promise<Map<number, InkStroke[]>>; replaced: Set<number> } | null = null;
  private restoringScratch: { pages: Promise<Map<number, InkStroke[]>>; replaced: Set<number> } | null = null;
  private scratchWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly dirtyScratchPages = new Map<
    number,
    {
      key: string;
      strokes: InkStroke[];
      restoring: { pages: Promise<Map<number, InkStroke[]>>; replaced: Set<number> } | null;
    }
  >();
  private readonly listeners = new Set<() => void>();

  // During a stroke only the active canvas needs new points. A completed
  // stroke still notifies the normal store for undo, persistence and previews.
  private readonly inkListeners = new Set<() => void>();
  readonly subscribeDraft = (listener: () => void) => {
    this.inkListeners.add(listener);
    return () => { this.inkListeners.delete(listener); };
  };

  private draft: InkStroke | null = null;
  private draftPage: number | null = null;
  private straight = false;
  private eraseDraft: { visible: InkStroke[]; removed: RemovedStroke[] } | null = null;
  private readonly scratchStrokes = new Map<number, InkStroke[]>();
  private readonly scratchRedoByPage = new Map<number, InkStroke[]>();
  private scratchDraft: InkStroke | null = null;
  private scratchDraftPage: number | null = null;
  tool: InkTool = 'off';
  widthPreset: PenWidthPreset = 'medium';
  penColorKey: PenColorKey = 'ink';
  penWidthRatio = 0.45;
  highlightedBlockId: string | null = null;
  activeNoteEntryId: string | null = null;
  flashRimTick = 0;
  clearRevision = 0;
  lastClearedPage: number | null = null;
  private _revision = 0;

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
    for (const l of this.listeners) {
      l();
    }
  }

  dispose(): void {
    this.flushPendingScratchWrites();
    this.disposed = true;
    this.epoch++;
    this.listeners.clear();
    this.inkListeners.clear();
  }

  get entries(): readonly NotebookEntry[] {
    return this._entries;
  }

  get draftText(): string {
    return this._draftText;
  }

  get bookmarkedPages(): ReadonlySet<number> {
    return this._bookmarks;
  }

  isBookmarked(page: number): boolean {
    return this._bookmarks.has(page);
  }

  toggleBookmark(page: number): boolean {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return false;
    const next = !this._bookmarks.has(page);
    if (next) {
      this._bookmarks.add(page);
    } else {
      this._bookmarks.delete(page);
    }
    if (this.activeRestore) {
      this.activeRestore.bookmarkOverrides.set(page, next);
    }
    this.notify();
    this.saveBookmarks();
    return next;
  }

  entriesForPage(page: number): readonly NotebookEntry[] {
    return this._entries.filter((e) => e.page === page);
  }

  notesFor(page: number): readonly NotebookEntry[] {
    return this.entriesForPage(page);
  }

  entriesForCard(cardId: string): readonly NotebookEntry[] {
    const trimmed = cardId.trim();
    if (!trimmed) return [];
    return this._entries.filter((e) => e.cardId === trimmed);
  }

  entriesForRole(roleId: string): readonly NotebookEntry[] {
    const trimmed = roleId.trim();
    if (!trimmed) return [];
    return this._entries.filter((e) => e.roleId === trimmed);
  }

  annotatedPages(): ReadonlySet<number> {
    const pages = new Set<number>();
    for (const [page, strokes] of this.byPage) {
      if (strokes.length > 0 && Number.isSafeInteger(page) && page !== 0) {
        pages.add(page);
      }
    }
    for (const page of this.nativeAnnotatedPages) {
      if (Number.isSafeInteger(page) && page !== 0) {
        pages.add(page);
      }
    }
    for (const entry of this._entries) {
      if (Number.isSafeInteger(entry.page) && entry.page !== 0) {
        pages.add(entry.page);
      }
    }
    return pages;
  }

  setNativeAnnotatedPages(pages: Iterable<number>): void {
    if (this.disposed) return;
    const next = new Set<number>();
    for (const page of pages) {
      if (Number.isSafeInteger(page) && page !== 0) {
        next.add(page);
      }
    }
    if (next.size === this.nativeAnnotatedPages.size) {
      let unchanged = true;
      for (const page of next) {
        if (!this.nativeAnnotatedPages.has(page)) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) return;
    }
    this.nativeAnnotatedPages.clear();
    for (const page of next) {
      this.nativeAnnotatedPages.add(page);
    }
    this.notify();
  }

  setNativePageAnnotated(page: number, annotated: boolean): void {
    if (this.disposed || !Number.isSafeInteger(page) || page === 0) return;
    if (annotated) {
      if (this.nativeAnnotatedPages.has(page)) return;
      this.nativeAnnotatedPages.add(page);
      this.notify();
      return;
    }
    if (!this.nativeAnnotatedPages.delete(page)) return;
    this.notify();
  }

  setDraftText(text: string): void {
    if (this._draftText === text) return;
    this._draftText = text;
    if (this.activeRestore) {
      this.activeRestore.draftEdited = true;
      this.activeRestore.latestDraftText = text;
    }
    this.notify();
    this.saveDraft();
  }

  setShowcaseInMemory(on: boolean): void {
    this.showcaseInMemory = on;
  }

  get isShowcaseInMemory(): boolean {
    return this.showcaseInMemory;
  }

  get isBound(): boolean {
    return this.showcaseInMemory || (this.sessionId !== null && this.roleId !== null);
  }

  get inkReady(): boolean {
    return !this.disposed && this.isBound && this.restoringInk === null;
  }

  draftFor(page: number): InkStroke | null {
    return this.draftPage === page ? this.draft : null;
  }

  erasePreviewFor(page: number): readonly InkStroke[] | null {
    return this.draftPage === page ? this.eraseDraft?.visible ?? null : null;
  }

  strokesFor(page: number): readonly InkStroke[] {
    // Keep live eraser feedback for existing readers. Storage and history only
    // use byPage; a later touch can still roll the whole gesture back.
    return this.erasePreviewFor(page) ?? this.committedStrokesFor(page);
  }

  committedStrokesFor(page: number): readonly InkStroke[] {
    return this.byPage.get(page) ?? [];
  }

  canUndo(page: number): boolean {
    return !!this.undoByPage.get(page)?.length || !!this.byPage.get(page)?.length;
  }

  canRedo(page: number): boolean {
    return (this.redoByPage.get(page)?.length ?? 0) > 0;
  }

  private scopeKey(kind: string): string {
    const genSegment = this.generation !== null ? `::g${this.generation}` : '';
    return `localdm.${kind}.v1.${encodeURIComponent(this.sessionId!)}${genSegment}::${encodeURIComponent(this.roleId!)}`;
  }

  private legacyScopeKey(kind: string): string {
    return `localdm.${kind}.v1.${encodeURIComponent(this.sessionId!)}::${encodeURIComponent(this.roleId!)}`;
  }

  private scratchScopeKey(): string {
    const genSegment = this.generation !== null ? `::g${this.generation}` : '';
    const base = `localdm.scratch.v1.${encodeURIComponent(this.sessionId!)}${genSegment}::${encodeURIComponent(this.roleId!)}`;
    return this.deviceId ? `${base}::${encodeURIComponent(this.deviceId)}` : base;
  }

  private legacyScratchScopeKey(): string {
    const base = `localdm.scratch.v1.${encodeURIComponent(this.sessionId!)}::${encodeURIComponent(this.roleId!)}`;
    return this.deviceId ? `${base}::${encodeURIComponent(this.deviceId)}` : base;
  }

  private legacyClaimKey(): string {
    return `localdm.gen-claim.v1.${encodeURIComponent(this.sessionId!)}::${encodeURIComponent(this.roleId!)}`;
  }

  private scratchLegacyClaimKey(): string {
    const base = `localdm.scratch-gen-claim.v1.${encodeURIComponent(this.sessionId!)}::${encodeURIComponent(this.roleId!)}`;
    return this.deviceId ? `${base}::${encodeURIComponent(this.deviceId)}` : base;
  }

  private async prepareLegacyClaim(
    notesClaimKey: string,
    scratchClaimKey: string,
    generation: number,
    priorWrites: Promise<void>,
  ): Promise<{ notesAndInk: boolean; scratch: boolean }> {
    await priorWrites;
    const genStr = String(generation);
    const [notesClaimed, scratchClaimed] = await Promise.all([
      getPref(notesClaimKey).catch(() => null),
      getPref(scratchClaimKey).catch(() => null),
    ]);
    const notesAndInk = notesClaimed === null || notesClaimed === genStr;
    const scratch = scratchClaimed === null || scratchClaimed === genStr;
    const claimWrites: Promise<void>[] = [];
    if (notesClaimed === null) {
      claimWrites.push(setPref(notesClaimKey, genStr).catch(() => {}));
    }
    if (scratchClaimed === null) {
      claimWrites.push(setPref(scratchClaimKey, genStr).catch(() => {}));
    }
    if (claimWrites.length > 0) {
      await Promise.all(claimWrites);
    }
    return { notesAndInk, scratch };
  }

  private pageKey(page: number): string {
    return `${this.scopeKey('ink')}.page.${page}`;
  }

  private scratchPageKey(page: number): string {
    return `${this.scratchScopeKey()}.page.${page}`;
  }

  private scheduleWrite(key: string, value: string): void {
    this.pendingWrites = this.pendingWrites
      .catch(() => {})
      .then(() => setPref(key, value))
      .catch(() => {});
  }

  private scheduleRemove(key: string): void {
    this.pendingWrites = this.pendingWrites
      .catch(() => {})
      .then(() => removePref(key))
      .catch(() => {});
  }

  private scheduleScratchSave(page: number): void {
    if (this.disposed || !this.isBound || this.showcaseInMemory) return;
    if (!Number.isSafeInteger(page) || page === 0) return;
    this.dirtyScratchPages.set(page, {
      key: this.scratchPageKey(page),
      strokes: cloneInkStrokes(this.scratchStrokes.get(page) ?? []),
      restoring: this.restoringScratch,
    });
    if (this.scratchWriteTimer !== null) {
      clearTimeout(this.scratchWriteTimer);
    }
    this.scratchWriteTimer = setTimeout(() => {
      this.scratchWriteTimer = null;
      this.flushPendingScratchWrites();
    }, SCRATCH_WRITE_DEBOUNCE_MS);
  }

  private flushPendingScratchWrites(): void {
    if (this.scratchWriteTimer !== null) {
      clearTimeout(this.scratchWriteTimer);
      this.scratchWriteTimer = null;
    }
    if (this.dirtyScratchPages.size === 0) return;
    const entries = Array.from(this.dirtyScratchPages.entries());
    this.dirtyScratchPages.clear();
    for (const [page, entry] of entries) {
      if (entry.restoring && !entry.restoring.replaced.has(page)) {
        const restoring = entry.restoring;
        this.pendingWrites = this.pendingWrites
          .catch(() => {})
          .then(async () => {
            const saved = (await restoring.pages).get(page) ?? [];
            const merged = [...saved, ...entry.strokes];
            if (merged.length === 0) {
              await removePref(entry.key);
            } else {
              await setPref(entry.key, JSON.stringify(merged));
            }
          })
          .catch(() => {});
      } else if (entry.strokes.length === 0) {
        this.scheduleRemove(entry.key);
      } else {
        this.scheduleWrite(entry.key, JSON.stringify(entry.strokes));
      }
    }
  }

  cancelPendingScratchWrites(): void {
    if (this.scratchWriteTimer !== null) {
      clearTimeout(this.scratchWriteTimer);
      this.scratchWriteTimer = null;
    }
    this.dirtyScratchPages.clear();
  }

  flush(): Promise<void> {
    this.flushPendingScratchWrites();
    return this.pendingWrites;
  }

  async bind(
    sessionId: string | null,
    roleId: string | null,
    deviceId?: string | null,
    generation?: number | null,
  ): Promise<void> {
    if (this.disposed || this.showcaseInMemory) return;
    const nextSession = sessionId && sessionId.length > 0 ? sessionId : null;
    const nextRole = roleId && roleId.length > 0 ? roleId : null;
    const nextDevice = deviceId && deviceId.length > 0 ? deviceId : null;
    const nextGeneration =
      typeof generation === 'number' && Number.isFinite(generation) ? Math.trunc(generation) : null;
    if (
      this.sessionId === nextSession &&
      this.generation === nextGeneration &&
      this.roleId === nextRole &&
      this.deviceId === nextDevice
    ) {
      await this.activeRestore?.done;
      return;
    }

    // Flush any debounced scratch writes for the previous scope BEFORE mutating
    // scope identifiers or clearing in-memory scratch state.
    this.flushPendingScratchWrites();

    const epoch = ++this.epoch;
    this.sessionId = nextSession;
    this.generation = nextGeneration;
    this.roleId = nextRole;
    this.deviceId = nextDevice;
    this.byPage.clear();
    this.undoByPage.clear();
    this.redoByPage.clear();
    this.scratchStrokes.clear();
    this.scratchRedoByPage.clear();
    this.scratchDraft = null;
    this.scratchDraftPage = null;
    this._entries = [];
    this._draftText = '';
    this._bookmarks.clear();
    this.nativeAnnotatedPages.clear();
    this.resetDraft();
    this.highlightedBlockId = null;
    this.tool = 'off';

    if (!this.isBound) {
      this.activeRestore = null;
      this.restoringInk = null;
      this.restoringScratch = null;
      this.notify();
      return;
    }

    // Snapshot prior pending writes before starting reads so concurrent edits
    // chained onto this.pendingWrites during restore cannot deadlock reads.
    const priorWrites = this.pendingWrites.catch(() => {});
    const legacyClaim =
      nextGeneration !== null
        ? this.prepareLegacyClaim(
            this.legacyClaimKey(),
            this.scratchLegacyClaimKey(),
            nextGeneration,
            priorWrites,
          )
        : null;
    const ink = {
      pages: this.loadInkPages(
        this.scopeKey('ink') + '.page.',
        nextGeneration !== null ? this.legacyScopeKey('ink') + '.page.' : null,
        legacyClaim,
        priorWrites,
      ),
      replaced: new Set<number>(),
    };
    const scratch = {
      pages: this.loadScratchPages(
        this.scratchScopeKey() + '.page.',
        nextGeneration !== null ? this.legacyScratchScopeKey() + '.page.' : null,
        legacyClaim,
        priorWrites,
      ),
      replaced: new Set<number>(),
    };
    const notes = this.loadNotes(
      this.scopeKey('notebook'),
      this.scopeKey('notebook-draft'),
      this.scopeKey('bookmarks'),
      nextGeneration !== null
        ? {
            notebookKey: this.legacyScopeKey('notebook'),
            draftKey: this.legacyScopeKey('notebook-draft'),
            bookmarksKey: this.legacyScopeKey('bookmarks'),
          }
        : null,
      legacyClaim,
      priorWrites,
    );
    if (legacyClaim) {
      this.pendingWrites = this.pendingWrites
        .catch(() => {})
        .then(() => Promise.all([legacyClaim, ink.pages, scratch.pages, notes]).then(() => {}))
        .catch(() => {});
    }

    const restore: ActiveRestore = {
      done: Promise.resolve(),
      ink,
      scratch,
      notes,
      addedEntries: [],
      removedEntryIds: new Set<string>(),
      draftEdited: false,
      latestDraftText: '',
      bookmarkOverrides: new Map<number, boolean>(),
    };
    this.activeRestore = restore;
    this.restoringInk = ink;
    this.restoringScratch = scratch;
    this.notify();

    const run = (async () => {
      const [savedPages, savedScratchPages, savedNotes] = await Promise.all([
        restore.ink.pages,
        restore.scratch.pages,
        restore.notes,
      ]);
      if (epoch !== this.epoch) return;
      if (this.activeRestore === restore) {
        this.activeRestore = null;
      }
      if (this.restoringInk === ink) {
        this.restoringInk = null;
      }
      if (this.restoringScratch === scratch) {
        this.restoringScratch = null;
      }

      // Ink written during a slow restore belongs above the saved page. Shift
      // eraser indices by the same prefix so its undo restores the correct order.
      for (const [page, saved] of savedPages) {
        if (ink.replaced.has(page) || !saved.length) continue;
        this.byPage.set(page, [...saved, ...this.committedStrokesFor(page)]);
        for (const history of [this.undoByPage, this.redoByPage]) {
          for (const edit of history.get(page) ?? []) {
            if (edit.kind === 'erase') for (const item of edit.removed) item.index += saved.length;
          }
        }
        if (this.draftPage === page && this.eraseDraft) {
          this.eraseDraft.visible = [...saved, ...this.eraseDraft.visible];
          for (const item of this.eraseDraft.removed) item.index += saved.length;
          this.notifyDraft();
        }
      }

      for (const [page, saved] of savedScratchPages) {
        if (scratch.replaced.has(page) || !saved.length) continue;
        this.scratchStrokes.set(page, [...saved, ...(this.scratchStrokes.get(page) ?? [])]);
      }

      this._entries = mergeNotebookEntries(
        savedNotes.entries,
        restore.addedEntries,
        restore.removedEntryIds,
      );
      this._draftText = restore.draftEdited ? restore.latestDraftText : savedNotes.draftText;
      const mergedBookmarks = mergeBookmarks(savedNotes.bookmarks, restore.bookmarkOverrides);
      this._bookmarks.clear();
      for (const page of mergedBookmarks) {
        this._bookmarks.add(page);
      }

      this.notify();
    })();

    restore.done = run;
    await run;
  }

  private async loadNotes(
    notebookKey: string,
    draftKey: string,
    bookmarksKey: string,
    legacyKeys: { notebookKey: string; draftKey: string; bookmarksKey: string } | null,
    legacyClaim: Promise<{ notesAndInk: boolean; scratch: boolean }> | null,
    priorWrites: Promise<void>,
  ): Promise<NotesRestoreData> {
    await priorWrites;
    const allowLegacy = legacyKeys !== null && legacyClaim !== null ? (await legacyClaim).notesAndInk : false;
    const readWithMigration = async (newKey: string, legacyKey: string | null): Promise<string | null> => {
      const current = await getPref(newKey).catch(() => null);
      if (current !== null || !allowLegacy || !legacyKey || legacyKey === newKey) {
        return current;
      }
      const legacy = await getPref(legacyKey).catch(() => null);
      if (legacy !== null) {
        await setPref(newKey, legacy).catch(() => {});
      }
      return legacy;
    };
    const [rawNotebook, rawDraft, rawBookmarks] = await Promise.all([
      readWithMigration(notebookKey, legacyKeys?.notebookKey ?? null),
      readWithMigration(draftKey, legacyKeys?.draftKey ?? null),
      readWithMigration(bookmarksKey, legacyKeys?.bookmarksKey ?? null),
    ]);

    let entries: NotebookEntry[] = [];
    if (rawNotebook) {
      try {
        const parsed = JSON.parse(rawNotebook);
        if (Array.isArray(parsed)) {
          entries = parsed.map((item) => {
            const rawPage = Number(item.page);
            const rawChannel = item.sourceChannel;
            const sourceChannel: NotebookEntryChannel | null =
              rawChannel === 'talk' || rawChannel === 'whisper' || rawChannel === 'card' || rawChannel === 'book'
                ? rawChannel
                : null;
            const rawKind = item.kind;
            const kind: NotebookEntryKind | null =
              rawKind === 'text' || rawKind === 'capture' || rawKind === 'card' || rawKind === 'message'
                ? rawKind
                : null;
            const rawCrop = item.cropRect;
            const cropRect: NotebookCropRect | null =
              rawCrop &&
              typeof rawCrop === 'object' &&
              typeof rawCrop.x === 'number' &&
              typeof rawCrop.y === 'number' &&
              typeof rawCrop.width === 'number' &&
              typeof rawCrop.height === 'number'
                ? { x: rawCrop.x, y: rawCrop.y, width: rawCrop.width, height: rawCrop.height }
                : null;
            return {
              id: String(item.id ?? ''),
              page: Number.isFinite(rawPage) ? rawPage : 1,
              text: String(item.text ?? ''),
              blockId: typeof item.blockId === 'string' ? item.blockId : null,
              quote: typeof item.quote === 'string' ? item.quote : null,
              createdAt: typeof item.createdAt === 'string' ? item.createdAt : undefined,
              phaseTitle: typeof item.phaseTitle === 'string' ? item.phaseTitle : null,
              speakerName: typeof item.speakerName === 'string' ? item.speakerName : null,
              sourceMessageId: typeof item.sourceMessageId === 'string' ? item.sourceMessageId : null,
              sourceChannel,
              roleId: typeof item.roleId === 'string' ? item.roleId : null,
              cardId: typeof item.cardId === 'string' ? item.cardId : null,
              kind,
              imageDataUri: typeof item.imageDataUri === 'string' ? item.imageDataUri : null,
              cropRect,
              sourceRoleId: typeof item.sourceRoleId === 'string' ? item.sourceRoleId : null,
              sourceLabel: typeof item.sourceLabel === 'string' ? item.sourceLabel : null,
              boardX: typeof item.boardX === 'number' && Number.isFinite(item.boardX) ? item.boardX : null,
              boardY: typeof item.boardY === 'number' && Number.isFinite(item.boardY) ? item.boardY : null,
              boardW: typeof item.boardW === 'number' && Number.isFinite(item.boardW) ? item.boardW : null,
              boardH: typeof item.boardH === 'number' && Number.isFinite(item.boardH) ? item.boardH : null,
            };
          });
        }
      } catch {
        // ignore
      }
    }

    const draftText = rawDraft ?? '';

    const bookmarks: number[] = [];
    if (rawBookmarks) {
      try {
        const parsed = JSON.parse(rawBookmarks);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const page = Number(item);
            if (Number.isSafeInteger(page) && page !== 0) {
              bookmarks.push(page);
            }
          }
        }
      } catch {
        // ignore malformed bookmarks cache
      }
    }

    return { entries, draftText, bookmarks };
  }

  private async loadInkPages(
    inkPrefix: string,
    legacyInkPrefix: string | null,
    legacyClaim: Promise<{ notesAndInk: boolean; scratch: boolean }> | null,
    priorWrites: Promise<void>,
  ): Promise<Map<number, InkStroke[]>> {
    const pages = new Map<number, InkStroke[]>();
    await priorWrites;
    const allowLegacy =
      legacyInkPrefix !== null && legacyInkPrefix !== inkPrefix && legacyClaim !== null
        ? (await legacyClaim).notesAndInk
        : false;
    const allKeys = await getAllPrefKeys();
    const parseInk = (raw: string): InkStroke[] | null => {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return null;
        return parsed.map((item) => ({
          tool: (item.tool as InkTool) || 'pen',
          color: String(item.color ?? APP_COLORS.tintC0392B),
          width: Number(item.width ?? 0.004),
          points: Array.isArray(item.points)
            ? item.points.map((pt: { x?: unknown; y?: unknown }) => ({
                x: Number(pt.x ?? 0),
                y: Number(pt.y ?? 0),
              }))
            : [],
        }));
      } catch {
        return null;
      }
    };

    for (const key of allKeys) {
      if (!key.startsWith(inkPrefix)) continue;
      const page = Number.parseInt(key.slice(inkPrefix.length), 10);
      if (!Number.isSafeInteger(page) || page === 0) continue;
      const raw = await getPref(key);
      if (!raw) continue;
      const parsed = parseInk(raw);
      if (parsed) pages.set(page, parsed);
    }

    if (allowLegacy && legacyInkPrefix) {
      for (const key of allKeys) {
        if (!key.startsWith(legacyInkPrefix)) continue;
        const page = Number.parseInt(key.slice(legacyInkPrefix.length), 10);
        if (!Number.isSafeInteger(page) || page === 0 || pages.has(page)) continue;
        const raw = await getPref(key);
        if (!raw) continue;
        const parsed = parseInk(raw);
        if (parsed) {
          pages.set(page, parsed);
          await setPref(`${inkPrefix}${page}`, raw).catch(() => {});
        }
      }
    }
    return pages;
  }

  private async loadScratchPages(
    scratchPrefix: string,
    legacyScratchPrefix: string | null,
    legacyClaim: Promise<{ notesAndInk: boolean; scratch: boolean }> | null,
    priorWrites: Promise<void>,
  ): Promise<Map<number, InkStroke[]>> {
    const pages = new Map<number, InkStroke[]>();
    await priorWrites;
    const allowLegacy =
      legacyScratchPrefix !== null && legacyScratchPrefix !== scratchPrefix && legacyClaim !== null
        ? (await legacyClaim).scratch
        : false;
    let keys: readonly string[];
    try {
      keys = await getAllPrefKeys();
    } catch {
      return pages;
    }
    const readScratchKey = async (key: string): Promise<{ raw: string; strokes: InkStroke[] } | null> => {
      let raw: string | null;
      try {
        raw = await getPref(key);
      } catch {
        return null;
      }
      if (!raw) return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        const sanitized = sanitizeStoredStrokes(parsed, APP_COLORS.nightText, 0.0045);
        if (sanitized && sanitized.length > 0) {
          return { raw, strokes: sanitized };
        }
      } catch {
        // Degrade gracefully when persisted scratch data is corrupted.
      }
      return null;
    };

    for (const key of keys) {
      if (!key.startsWith(scratchPrefix)) continue;
      const rawPage = key.slice(scratchPrefix.length);
      if (!/^-?\d+$/.test(rawPage)) continue;
      const page = Number(rawPage);
      if (!Number.isSafeInteger(page) || page === 0) continue;
      const loaded = await readScratchKey(key);
      if (loaded) pages.set(page, loaded.strokes);
    }

    if (allowLegacy && legacyScratchPrefix) {
      for (const key of keys) {
        if (!key.startsWith(legacyScratchPrefix)) continue;
        const rawPage = key.slice(legacyScratchPrefix.length);
        if (!/^-?\d+$/.test(rawPage)) continue;
        const page = Number(rawPage);
        if (!Number.isSafeInteger(page) || page === 0 || pages.has(page)) continue;
        const loaded = await readScratchKey(key);
        if (loaded) {
          pages.set(page, loaded.strokes);
          await setPref(`${scratchPrefix}${page}`, loaded.raw).catch(() => {});
        }
      }
    }
    return pages;
  }

  selectTool(next: InkTool): void {
    this.tool = this.tool === next ? 'off' : next;
    this.cancelStroke();
    this.notify();
  }

  setWidthPreset(preset: PenWidthPreset): void {
    this.widthPreset = preset;
    this.penWidthRatio = preset === 'thin' ? 0.2 : preset === 'thick' ? 0.85 : 0.48;
    this.notify();
  }

  setPenColorKey(key: PenColorKey): void {
    this.penColorKey = key;
    this.notify();
  }

  setPenWidthRatio(ratio: number): void {
    const clamped = Math.min(1, Math.max(0.05, ratio));
    this.penWidthRatio = clamped;
    this.widthPreset = clamped < 0.34 ? 'thin' : clamped > 0.68 ? 'thick' : 'medium';
    this.notify();
  }

  selectBlock(blockId: string | null): void {
    this.highlightedBlockId = blockId;
    this.notify();
  }

  triggerNoteFlash(entryId: string | null): void {
    this.activeNoteEntryId = entryId;
    this.flashRimTick += 1;
    this.notify();
  }

  setPageStrokes(page: number, strokes: InkStroke[]): void {
    if (this.draftPage === page) this.cancelStroke();
    this.restoringInk?.replaced.add(page);
    this.byPage.set(page, strokes.map((s) => ({ ...s, points: [...s.points] })));
    this.undoByPage.delete(page);
    this.redoByPage.delete(page);
    this.notify();
  }

  scratchStrokesFor(page: number): readonly InkStroke[] {
    return this.scratchStrokes.get(page) ?? [];
  }

  scratchDraftFor(page: number): InkStroke | null {
    return this.scratchDraftPage === page ? this.scratchDraft : null;
  }

  canUndoScratch(page: number): boolean {
    return (this.scratchStrokes.get(page)?.length ?? 0) > 0;
  }

  canRedoScratch(page: number): boolean {
    return (this.scratchRedoByPage.get(page)?.length ?? 0) > 0;
  }

  setScratchStrokes(page: number, strokes: InkStroke[]): void {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return;
    if (this.scratchDraftPage === page) {
      this.scratchDraft = null;
      this.scratchDraftPage = null;
    }
    this.restoringScratch?.replaced.add(page);
    this.scratchRedoByPage.delete(page);
    if (strokes.length === 0) {
      this.scratchStrokes.delete(page);
    } else {
      this.scratchStrokes.set(page, cloneInkStrokes(strokes));
    }
    this.notify();
    this.scheduleScratchSave(page);
  }

  beginScratchStroke(page: number, x: number, y: number, width: number, height: number, color: string): void {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return;
    const pt = this.normalize(x, y, width, height);
    this.scratchDraftPage = page;
    this.scratchDraft = {
      tool: 'pen',
      color,
      width: 0.0045,
      points: [pt],
    };
    this.notify();
  }

  extendScratchStroke(x: number, y: number, width: number, height: number): void {
    if (this.disposed || !this.isBound || !this.scratchDraft) return;
    const pt = this.normalize(x, y, width, height);
    const last = this.scratchDraft.points[this.scratchDraft.points.length - 1]!;
    if (Math.abs(pt.x - last.x) + Math.abs(pt.y - last.y) < 0.001) return;
    this.scratchDraft = {
      ...this.scratchDraft,
      points: [...this.scratchDraft.points, pt],
    };
    this.notify();
  }

  cancelScratchStroke(): void {
    if (this.scratchDraft === null && this.scratchDraftPage === null) return;
    this.scratchDraft = null;
    this.scratchDraftPage = null;
    this.notify();
  }

  endScratchStroke(): void {
    if (!this.scratchDraft || this.scratchDraftPage == null) return;
    if (this.disposed || !this.isBound) {
      this.scratchDraft = null;
      this.scratchDraftPage = null;
      return;
    }
    const page = this.scratchDraftPage;
    const list = [...(this.scratchStrokes.get(page) ?? []), this.scratchDraft];
    this.scratchStrokes.set(page, list);
    this.scratchRedoByPage.delete(page);
    this.scratchDraft = null;
    this.scratchDraftPage = null;
    this.notify();
    this.scheduleScratchSave(page);
  }

  undoScratchStroke(page: number): void {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return;
    if (this.scratchDraftPage === page) {
      this.scratchDraft = null;
      this.scratchDraftPage = null;
    }
    const existing = this.scratchStrokes.get(page);
    if (!existing || existing.length === 0) return;
    const list = existing.slice();
    const removed = list.pop()!;
    const redo = this.scratchRedoByPage.get(page) ?? [];
    redo.push(removed);
    this.scratchRedoByPage.set(page, redo);
    if (list.length === 0) {
      this.scratchStrokes.delete(page);
    } else {
      this.scratchStrokes.set(page, list);
    }
    this.notify();
    this.scheduleScratchSave(page);
  }

  redoScratchStroke(page: number): void {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return;
    if (this.scratchDraftPage === page) {
      this.scratchDraft = null;
      this.scratchDraftPage = null;
    }
    const redo = this.scratchRedoByPage.get(page);
    const stroke = redo?.pop();
    if (!stroke) return;
    if (redo && redo.length === 0) {
      this.scratchRedoByPage.delete(page);
    }
    const list = [...(this.scratchStrokes.get(page) ?? []), stroke];
    this.scratchStrokes.set(page, list);
    this.notify();
    this.scheduleScratchSave(page);
  }

  clearScratchStrokes(page: number): void {
    if (this.disposed || !this.isBound || !Number.isSafeInteger(page) || page === 0) return;
    if (this.scratchDraftPage === page) {
      this.scratchDraft = null;
      this.scratchDraftPage = null;
    }
    this.restoringScratch?.replaced.add(page);
    this.scratchStrokes.delete(page);
    this.scratchRedoByPage.delete(page);
    this.notify();
    this.scheduleScratchSave(page);
  }

  seedEntries(entries: NotebookEntry[]): void {
    this._entries = entries.map((e) => ({ ...e }));
    this.notify();
  }

  private normalize(x: number, y: number, width: number, height: number): InkPoint {
    const w = Math.max(width, 1);
    const h = Math.max(height, 1);
    return {
      x: Math.min(1, Math.max(0, x / w)),
      y: Math.min(1, Math.max(0, y / h)),
    };
  }

  private strokeWidthFactor(): number {
    const base = 0.0032 + this.penWidthRatio * 0.0068;
    return this.tool === 'highlighter' ? base * 7.0 : base;
  }

  private strokeColorValue(): string {
    if (this.tool === 'highlighter') {
      if (this.penColorKey === 'brass') return designAlpha(COLORS.night.brass, 0.42);
      if (this.penColorKey === 'warn') return designAlpha(APP_COLORS.tintE79A8B, 0.42);
      return designAlpha(APP_COLORS.tintB48C50, 0.32);
    }
    if (this.penColorKey === 'brass') return APP_COLORS.tintC49545;
    if (this.penColorKey === 'warn') return APP_COLORS.tintD96B5A;
    return APP_COLORS.nightText;
  }

  beginStroke(page: number, x: number, y: number, width: number, height: number): void {
    if (this.disposed || !this.isBound || this.tool === 'off') return;
    this.cancelStroke();
    this.draftPage = page;
    const pt = this.normalize(x, y, width, height);
    if (this.tool === 'eraser') {
      // A second finger can take over at any point. Never erase the committed
      // page (or clear its redo stack) until this gesture ends successfully.
      this.eraseDraft = { visible: this.byPage.get(page) ?? [], removed: [] };
      this.previewErase(pt);
      return;
    }
    this.draft = {
      tool: this.tool,
      color: this.strokeColorValue(),
      width: this.strokeWidthFactor(),
      points: [pt],
    };
    this.notifyDraft();
  }

  private notifyDraft(): void {
    for (const listener of this.inkListeners) listener();
  }

  private previewErase(pt: InkPoint): void {
    const draft = this.eraseDraft;
    if (!draft) return;
    const index = nearestStroke(draft.visible, pt);
    if (index < 0) return;
    draft.removed.push({ index, stroke: draft.visible[index]! });
    draft.visible = draft.visible.slice();
    draft.visible.splice(index, 1);
    this.notifyDraft();
  }

  extendStroke(x: number, y: number, width: number, height: number): void {
    const pt = this.normalize(x, y, width, height);
    if (this.eraseDraft) {
      this.previewErase(pt);
      return;
    }
    if (!this.draft) return;
    const points = this.draft.points;
    const last = points[points.length - 1]!;
    if (Math.abs(pt.x - last.x) + Math.abs(pt.y - last.y) < 0.001) return;
    this.draft = { ...this.draft, points: this.straight ? [points[0]!, pt] : [...points, pt] };
    this.notifyDraft();
  }

  straightenDraft(): void {
    if (!this.draft || this.straight || this.draft.points.length < 2) return;
    this.straight = true;
    this.draft = { ...this.draft, points: straightenStrokePoints(this.draft.points) };
    this.notifyDraft();
  }

  cancelStroke(): void {
    const restore = !!this.eraseDraft?.removed.length;
    this.resetDraft();
    if (restore) this.notify();
  }

  private resetDraft(): void {
    if (this.draftPage === null) return;
    this.draft = null;
    this.draftPage = null;
    this.eraseDraft = null;
    this.straight = false;
    this.notifyDraft();
  }

  endStroke(straighten = false): void {
    const page = this.draftPage;
    if (page == null || !this.isBound || this.disposed) return;
    if (straighten) this.straightenDraft();
    const ink = this.draft;
    const erased = this.eraseDraft;
    this.resetDraft();
    if (ink) {
      this.applyEdit(page, { kind: 'draw', stroke: ink });
    } else if (erased?.removed.length) {
      this.applyEdit(page, { kind: 'erase', removed: erased.removed });
    }
  }

  private applyEdit(page: number, edit: InkEdit, redo = false): void {
    const list = [...(this.byPage.get(page) ?? [])];
    if (edit.kind === 'draw') list.push(edit.stroke);
    else for (const item of edit.removed) list.splice(item.index, 1);
    const undo = this.undoByPage.get(page) ?? [];
    undo.push(edit);
    this.undoByPage.set(page, undo);
    if (!redo) this.redoByPage.delete(page);
    this.byPage.set(page, list);
    this.notify();
    this.savePage(page);
  }

  undoStroke(page: number): void {
    if (this.draftPage === page) this.cancelStroke();
    const list = [...this.strokesFor(page)];
    // Restored pages predate this session's edit stack. They can still be
    // undone one stroke at a time just like freshly created pages.
    const last = list[list.length - 1];
    const edit = this.undoByPage.get(page)?.pop() ?? (last ? { kind: 'draw' as const, stroke: last } : null);
    if (!edit) return;
    if (edit.kind === 'draw') list.pop();
    else {
      for (let i = edit.removed.length - 1; i >= 0; i--) {
        const { index, stroke } = edit.removed[i]!;
        list.splice(index, 0, stroke);
      }
    }
    const redo = this.redoByPage.get(page) ?? [];
    redo.push(edit);
    this.redoByPage.set(page, redo);
    this.byPage.set(page, list);
    this.notify();
    this.savePage(page);
  }

  redoStroke(page: number): void {
    if (this.draftPage === page) this.cancelStroke();
    const edit = this.redoByPage.get(page)?.pop();
    if (edit) this.applyEdit(page, edit, true);
  }

  clearPageStrokes(page: number): void {
    if (this.draftPage === page) this.cancelStroke();
    this.restoringInk?.replaced.add(page);
    this.byPage.delete(page);
    this.nativeAnnotatedPages.delete(page);
    this.undoByPage.delete(page);
    this.redoByPage.delete(page);
    this.clearRevision += 1;
    this.lastClearedPage = page;
    this.notify();
    this.savePage(page);
  }

  eraseNear(page: number, pt: InkPoint): void {
    if (this.draftPage === page && this.eraseDraft) {
      this.previewErase(pt);
      return;
    }
    const list = this.strokesFor(page);
    const index = nearestStroke(list, pt);
    if (index >= 0) this.applyEdit(page, { kind: 'erase', removed: [{ index, stroke: list[index]! }] });
  }

  private savePage(page: number): void {
    if (!this.isBound || this.showcaseInMemory) return;
    const key = this.pageKey(page);
    const restoring = this.restoringInk;
    const strokes = this.committedStrokesFor(page);
    if (restoring && !restoring.replaced.has(page)) {
      // Capture the original role's key and page snapshot even if a rebind
      // happens before the pending reads resolve.
      this.pendingWrites = this.pendingWrites.then(async () => {
        const saved = (await restoring.pages).get(page) ?? [];
        await setPref(key, JSON.stringify([...saved, ...strokes]));
      });
    } else {
      this.scheduleWrite(key, JSON.stringify(strokes));
    }
  }

  private formatNoteTimestamp(): string {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  private prependEntry(entry: NotebookEntry): NotebookEntry {
    this._entries = [entry, ...this._entries];
    if (this.activeRestore) {
      this.activeRestore.addedEntries.unshift(entry);
      this.activeRestore.removedEntryIds.delete(entry.id);
    }
    this.notify();
    this.saveNotebook();
    return entry;
  }

  addText(
    text: string,
    page: number,
    phaseTitle?: string | null,
    options?: {
      sourceRoleId?: string | null;
      sourceLabel?: string | null;
      boardX?: number | null;
      boardY?: number | null;
      boardW?: number | null;
      boardH?: number | null;
      boardAutoWidth?: boolean | null;
      allowEmpty?: boolean;
    },
  ): NotebookEntry | null {
    if (!this.isBound || (!options?.allowEmpty && text.trim().length === 0)) return null;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page,
      text: text.trim(),
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: phaseTitle ?? undefined,
      sourceChannel: page > 0 ? 'book' : null,
      kind: 'text',
      sourceRoleId: options?.sourceRoleId ?? this.roleId,
      sourceLabel: options?.sourceLabel ?? (page > 0 ? formatRolePageSourceLabel(page) : null),
      boardX: options?.boardX ?? null,
      boardY: options?.boardY ?? null,
      boardW: options?.boardW ?? null,
      boardH: options?.boardH ?? null,
      boardAutoWidth: options?.boardAutoWidth ?? null,
    };
    return this.prependEntry(entry);
  }

  addBoardCardEntry(options: {
    cardId: string;
    sourceLabel?: string | null;
    sourcePage?: number;
    sourceRoleId?: string | null;
    phaseTitle?: string | null;
    boardX?: number | null;
    boardY?: number | null;
    boardW?: number | null;
    boardH?: number | null;
  }): NotebookEntry | null {
    const trimmedCardId = options.cardId.trim();
    if (!this.isBound || !trimmedCardId) return null;
    const page =
      typeof options.sourcePage === 'number' && Number.isSafeInteger(options.sourcePage) && options.sourcePage > 0
        ? options.sourcePage
        : 0;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page,
      text: '',
      cardId: trimmedCardId,
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: options.phaseTitle ?? null,
      sourceChannel: 'card',
      kind: 'card',
      sourceRoleId: options.sourceRoleId ?? this.roleId,
      sourceLabel: options.sourceLabel?.trim() || trimmedCardId,
      boardX: options.boardX ?? null,
      boardY: options.boardY ?? null,
      boardW: options.boardW ?? 186,
      boardH: options.boardH ?? 240,
    };
    return this.prependEntry(entry);
  }

  addCaptureNote(options: AddCaptureNoteOptions): NotebookEntry | null {
    if (!this.isBound || !options.imageDataUri.trim()) return null;
    const page = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : 0;
    const sourceLabel = options.sourceLabel?.trim() || (page > 0 ? formatRolePageSourceLabel(page) : '截取片段');
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page,
      text: (options.text ?? '').trim(),
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: options.phaseTitle ?? null,
      sourceChannel: page > 0 ? 'book' : null,
      kind: 'capture',
      imageDataUri: options.imageDataUri,
      cropRect: options.cropRect ?? null,
      sourceRoleId: options.sourceRoleId ?? this.roleId,
      sourceLabel,
      boardX: options.boardX ?? null,
      boardY: options.boardY ?? null,
      boardW: options.boardW ?? null,
      boardH: options.boardH ?? null,
    };
    return this.prependEntry(entry);
  }

  updateEntry(
    id: string,
    patch: Partial<Pick<NotebookEntry, 'text' | 'boardX' | 'boardY' | 'boardW' | 'boardH' | 'boardAutoWidth' | 'sourceLabel'>>,
  ): NotebookEntry | null {
    const idx = this._entries.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const updated: NotebookEntry = { ...this._entries[idx]!, ...patch };
    const next = this._entries.slice();
    next[idx] = updated;
    this._entries = next;
    if (this.activeRestore) {
      const addedIdx = this.activeRestore.addedEntries.findIndex((e) => e.id === id);
      if (addedIdx >= 0) {
        this.activeRestore.addedEntries[addedIdx] = updated;
      }
    }
    this.notify();
    this.saveNotebook();
    return updated;
  }

  restoreEntry(entry: NotebookEntry, index = 0): void {
    if (!this.isBound || this.disposed) return;
    if (this._entries.some((e) => e.id === entry.id)) return;
    const clamped = Math.max(0, Math.min(this._entries.length, index));
    const next = this._entries.slice();
    next.splice(clamped, 0, { ...entry });
    this._entries = next;
    if (this.activeRestore) {
      this.activeRestore.removedEntryIds.delete(entry.id);
      this.activeRestore.addedEntries.unshift({ ...entry });
    }
    this.notify();
    this.saveNotebook();
  }

  replaceEntries(entries: readonly NotebookEntry[]): void {
    if (!this.isBound || this.disposed) return;
    this._entries = entries.map((e) => ({ ...e }));
    if (this.activeRestore) {
      this.activeRestore.addedEntries = entries.map((e) => ({ ...e }));
      this.activeRestore.removedEntryIds.clear();
    }
    this.notify();
    this.saveNotebook();
  }

  addCardNote(
    cardId: string,
    text: string,
    options?: { phaseTitle?: string | null; roleId?: string | null },
  ): NotebookEntry | null {
    const trimmedCardId = cardId.trim();
    const trimmedText = text.trim();
    if (!this.isBound || trimmedCardId.length === 0 || trimmedText.length === 0) return null;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page: 0,
      text: trimmedText,
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: options?.phaseTitle ?? null,
      sourceChannel: 'card',
      cardId: trimmedCardId,
      roleId: options?.roleId ?? null,
    };
    return this.prependEntry(entry);
  }

  addRoleNote(
    roleId: string,
    text: string,
    options?: { phaseTitle?: string | null; speakerName?: string | null },
  ): NotebookEntry | null {
    const trimmedRoleId = roleId.trim();
    const trimmedText = text.trim();
    if (!this.isBound || trimmedRoleId.length === 0 || trimmedText.length === 0) return null;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page: 0,
      text: trimmedText,
      speakerName: options?.speakerName?.trim() || null,
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: options?.phaseTitle ?? null,
      sourceChannel: null,
      roleId: trimmedRoleId,
    };
    return this.prependEntry(entry);
  }

  addMessageNote(options: AddMessageNoteOptions): NotebookEntry | null {
    const trimmedQuote = options.quote.trim();
    const trimmedText = (options.text ?? '').trim();
    if (!this.isBound || (trimmedQuote.length === 0 && trimmedText.length === 0)) return null;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page: 0,
      text: trimmedText,
      quote: trimmedQuote || null,
      speakerName: options.speakerName.trim() || null,
      createdAt: this.formatNoteTimestamp(),
      phaseTitle: options.phaseTitle ?? null,
      sourceMessageId: options.sourceMessageId ?? null,
      sourceChannel: options.sourceChannel ?? 'talk',
      roleId: options.roleId ?? null,
      cardId: options.cardId ?? null,
    };
    return this.prependEntry(entry);
  }

  quoteBlock(blockId: string, quote: string, page: number): void {
    if (!this.isBound || quote.trim().length === 0) return;
    this.highlightedBlockId = blockId;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++nextEntrySeq}`,
      page,
      text: '',
      blockId,
      quote,
      createdAt: new Date().toISOString(),
    };
    this._entries = [entry, ...this._entries];
    if (this.activeRestore) {
      this.activeRestore.addedEntries.unshift(entry);
      this.activeRestore.removedEntryIds.delete(entry.id);
    }
    this.notify();
    this.saveNotebook();
  }

  removeEntry(id: string): void {
    this._entries = this._entries.filter((e) => e.id !== id);
    if (this.activeRestore) {
      this.activeRestore.removedEntryIds.add(id);
      this.activeRestore.addedEntries = this.activeRestore.addedEntries.filter((e) => e.id !== id);
    }
    this.notify();
    this.saveNotebook();
  }

  private saveNotebook(): void {
    if (!this.isBound || this.showcaseInMemory) return;
    const key = this.scopeKey('notebook');
    const restoring = this.activeRestore;
    if (restoring) {
      const added = restoring.addedEntries.map((e) => ({ ...e }));
      const removed = new Set(restoring.removedEntryIds);
      this.pendingWrites = this.pendingWrites
        .catch(() => {})
        .then(async () => {
          const saved = (await restoring.notes).entries;
          const merged = mergeNotebookEntries(saved, added, removed);
          await setPref(key, JSON.stringify(merged));
        })
        .catch(() => {});
    } else {
      this.scheduleWrite(key, JSON.stringify(this._entries));
    }
  }

  private saveDraft(): void {
    if (!this.isBound || this.showcaseInMemory) return;
    const key = this.scopeKey('notebook-draft');
    const restoring = this.activeRestore;
    const text = this._draftText;
    if (restoring) {
      this.pendingWrites = this.pendingWrites
        .catch(() => {})
        .then(async () => {
          await restoring.notes;
          await setPref(key, text);
        })
        .catch(() => {});
    } else {
      this.scheduleWrite(key, text);
    }
  }

  private saveBookmarks(): void {
    if (!this.isBound || this.showcaseInMemory) return;
    const key = this.scopeKey('bookmarks');
    const restoring = this.activeRestore;
    if (restoring) {
      const overrides = new Map(restoring.bookmarkOverrides);
      this.pendingWrites = this.pendingWrites
        .catch(() => {})
        .then(async () => {
          const saved = (await restoring.notes).bookmarks;
          const merged = mergeBookmarks(saved, overrides);
          await setPref(key, JSON.stringify([...merged]));
        })
        .catch(() => {});
    } else {
      this.scheduleWrite(key, JSON.stringify([...this._bookmarks]));
    }
  }
}

const QUOTE_EXCERPT_MAX_CHARS = 48;

export function formatQuotedComposerDraft(
  existingDraft: string,
  options: { mentionHost?: boolean; quote?: { speakerName: string; text: string } },
  maxLength = 300,
): string {
  const hostTag = `@${HOST_MENTION}`;
  let body = existingDraft.trimStart();
  const hasHostMention = body.includes(hostTag);
  const keepHostFirst = Boolean(options.mentionHost) || hasHostMention;
  if (hasHostMention) {
    body = body.replace(hostTag, '').replace(/\s{2,}/g, ' ').trimStart();
  }
  const parts: string[] = [];
  if (keepHostFirst) {
    parts.push(hostTag);
  }
  if (options.quote) {
    const cleanText = options.quote.text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    const excerpt =
      cleanText.length > QUOTE_EXCERPT_MAX_CHARS
        ? `${cleanText.slice(0, QUOTE_EXCERPT_MAX_CHARS)}…`
        : cleanText;
    const speaker = options.quote.speakerName.trim();
    if (excerpt.length > 0) {
      parts.push(speaker ? `「${speaker}：${excerpt}」` : `「${excerpt}」`);
    }
  }
  const prefix = parts.length > 0 ? `${parts.join(' ')} ` : '';
  const combined = body.length > 0 ? `${prefix}${body}` : prefix;
  return combined.length > maxLength ? combined.slice(0, maxLength) : combined;
}
