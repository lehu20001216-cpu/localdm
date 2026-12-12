import { getAllPrefKeys, getPref, setPref } from './storage';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

export type InkTool = 'off' | 'pen' | 'highlighter' | 'eraser';
export type PenWidthPreset = 'thin' | 'medium' | 'thick';
export type PenColorKey = 'ink' | 'brass' | 'warn';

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

export interface NotebookEntry {
  id: string;
  page: number;
  text: string;
  blockId?: string | null;
  quote?: string | null;
  createdAt?: string;
  phaseTitle?: string | null;
}

/**
 * 只有本局本人角色的笔记和降级手写笔迹进入内存；异步读取用 epoch 拦截切局迟到数据。
 */
export class ReaderNotes {
  private sessionId: string | null = null;
  private roleId: string | null = null;
  private epoch = 0;
  private disposed = false;
  private entryIndex = 0;
  private readonly byPage = new Map<number, InkStroke[]>();
  private readonly redoByPage = new Map<number, InkStroke[]>();
  private _entries: NotebookEntry[] = [];
  private _draftText = '';
  private showcaseInMemory = false;
  private pendingWrites: Promise<void> = Promise.resolve();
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
  private readonly scratchStrokes = new Map<number, InkStroke[]>();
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
  notebookVisible = false;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const l of this.listeners) {
      l();
    }
  }

  dispose(): void {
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

  setDraftText(text: string): void {
    if (this._draftText === text) return;
    this._draftText = text;
    this.notify();
    if (this.isBound) {
      this.scheduleWrite(this.scopeKey('notebook-draft'), text);
    }
  }

  setShowcaseInMemory(on: boolean): void {
    this.showcaseInMemory = on;
  }

  get isBound(): boolean {
    return this.showcaseInMemory || (this.sessionId !== null && this.roleId !== null);
  }

  draftFor(page: number): InkStroke | null {
    return this.draftPage === page ? this.draft : null;
  }

  strokesFor(page: number): readonly InkStroke[] {
    return this.byPage.get(page) ?? [];
  }

  canUndo(page: number): boolean {
    return (this.byPage.get(page)?.length ?? 0) > 0;
  }

  canRedo(page: number): boolean {
    return (this.redoByPage.get(page)?.length ?? 0) > 0;
  }

  private scopeKey(kind: string): string {
    return `localdm.${kind}.v1.${encodeURIComponent(this.sessionId!)}::${encodeURIComponent(this.roleId!)}`;
  }

  private pageKey(page: number): string {
    return `${this.scopeKey('ink')}.page.${page}`;
  }

  private scheduleWrite(key: string, value: string): void {
    this.pendingWrites = this.pendingWrites.then(() => setPref(key, value));
  }

  flush(): Promise<void> {
    return this.pendingWrites;
  }

  async bind(sessionId: string | null, roleId: string | null): Promise<void> {
    if (this.disposed || this.showcaseInMemory) return;
    const nextSession = sessionId && sessionId.length > 0 ? sessionId : null;
    const nextRole = roleId && roleId.length > 0 ? roleId : null;
    if (this.sessionId === nextSession && this.roleId === nextRole) return;

    const epoch = ++this.epoch;
    this.sessionId = nextSession;
    this.roleId = nextRole;
    this.byPage.clear();
    this.redoByPage.clear();
    this._entries = [];
    this._draftText = '';
    this.draft = null;
    this.draftPage = null;
    this.highlightedBlockId = null;
    this.tool = 'off';
    this.notebookVisible = false;
    this.notify();
    if (!this.isBound) return;

    const inkPrefix = `${this.scopeKey('ink')}.page.`;
    const notebookKey = this.scopeKey('notebook');
    const draftKey = this.scopeKey('notebook-draft');
    await this.pendingWrites;
    if (epoch !== this.epoch) return;

    const keys = await getAllPrefKeys();
    if (epoch !== this.epoch) return;

    for (const key of keys) {
      if (!key.startsWith(inkPrefix)) continue;
      const pageNum = Number.parseInt(key.slice(inkPrefix.length), 10);
      if (!Number.isSafeInteger(pageNum) || pageNum === 0) continue;
      const raw = await getPref(key);
      if (epoch !== this.epoch) return;
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.byPage.set(
            pageNum,
            parsed.map((item) => ({
              tool: (item.tool as InkTool) || 'pen',
              color: String(item.color ?? APP_COLORS.tintC0392B),
              width: Number(item.width ?? 0.004),
              points: Array.isArray(item.points)
                ? item.points.map((pt: { x?: unknown; y?: unknown }) => ({
                    x: Number(pt.x ?? 0),
                    y: Number(pt.y ?? 0),
                  }))
                : [],
            })),
          );
        }
      } catch {
        // 跳过无效缓存
      }
    }

    const rawNotebook = await getPref(notebookKey);
    if (epoch !== this.epoch) return;
    if (rawNotebook) {
      try {
        const parsed = JSON.parse(rawNotebook);
        if (Array.isArray(parsed)) {
          this._entries = parsed.map((item) => ({
            id: String(item.id ?? ''),
            page: Number(item.page ?? 1),
            text: String(item.text ?? ''),
            blockId: typeof item.blockId === 'string' ? item.blockId : null,
            quote: typeof item.quote === 'string' ? item.quote : null,
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : undefined,
          }));
        }
      } catch {
        // ignore
      }
    }

    const rawDraft = await getPref(draftKey);
    if (epoch !== this.epoch) return;
    this._draftText = rawDraft ?? '';

    if (epoch === this.epoch) {
      this.notify();
    }
  }

  selectTool(next: InkTool): void {
    this.tool = this.tool === next ? 'off' : next;
    this.draft = null;
    this.draftPage = null;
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

  setNotebookVisible(visible: boolean): void {
    this.notebookVisible = visible;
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
    this.byPage.set(page, strokes.map((s) => ({ ...s, points: [...s.points] })));
    this.redoByPage.delete(page);
    this.notify();
  }

  scratchStrokesFor(page: number): readonly InkStroke[] {
    return this.scratchStrokes.get(page) ?? [];
  }

  scratchDraftFor(page: number): InkStroke | null {
    return this.scratchDraftPage === page ? this.scratchDraft : null;
  }

  setScratchStrokes(page: number, strokes: InkStroke[]): void {
    this.scratchStrokes.set(page, strokes.map((s) => ({ ...s, points: [...s.points] })));
    this.notify();
  }

  beginScratchStroke(page: number, x: number, y: number, width: number, height: number, color: string): void {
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
    if (!this.scratchDraft) return;
    const pt = this.normalize(x, y, width, height);
    const last = this.scratchDraft.points[this.scratchDraft.points.length - 1]!;
    if (Math.abs(pt.x - last.x) + Math.abs(pt.y - last.y) < 0.001) return;
    this.scratchDraft = {
      ...this.scratchDraft,
      points: [...this.scratchDraft.points, pt],
    };
    this.notify();
  }

  endScratchStroke(): void {
    if (!this.scratchDraft || this.scratchDraftPage == null) return;
    const list = this.scratchStrokes.get(this.scratchDraftPage) ?? [];
    list.push(this.scratchDraft);
    this.scratchStrokes.set(this.scratchDraftPage, list);
    this.scratchDraft = null;
    this.scratchDraftPage = null;
    this.notify();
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
    return APP_COLORS.tint261718;
  }

  beginStroke(page: number, x: number, y: number, width: number, height: number): void {
    if (!this.isBound || this.tool === 'off') return;
    const pt = this.normalize(x, y, width, height);
    if (this.tool === 'eraser') {
      this.eraseNear(page, pt);
      return;
    }
    this.draftPage = page;
    this.draft = {
      tool: this.tool,
      color: this.strokeColorValue(),
      width: this.strokeWidthFactor(),
      points: [pt],
    };
    this.notify();
  }

  extendStroke(x: number, y: number, width: number, height: number): void {
    if (!this.draft) return;
    const pt = this.normalize(x, y, width, height);
    const last = this.draft.points[this.draft.points.length - 1]!;
    if (Math.abs(pt.x - last.x) + Math.abs(pt.y - last.y) < 0.001) return;
    this.draft = {
      ...this.draft,
      points: [...this.draft.points, pt],
    };
    for (const listener of this.inkListeners) listener();
  }

  endStroke(): void {
    if (!this.draft || this.draftPage == null || !this.isBound) return;
    const page = this.draftPage;
    const list = this.byPage.get(page) ?? [];
    list.push(this.draft);
    this.byPage.set(page, list);
    this.redoByPage.delete(page);
    this.draft = null;
    this.draftPage = null;
    this.notify();
    this.savePage(page);
  }

  undoStroke(page: number): void {
    const list = this.byPage.get(page);
    if (!list || list.length === 0) return;
    const removed = list.pop()!;
    const redo = this.redoByPage.get(page) ?? [];
    redo.push(removed);
    this.redoByPage.set(page, redo);
    this.notify();
    this.savePage(page);
  }

  redoStroke(page: number): void {
    const redo = this.redoByPage.get(page);
    if (!redo || redo.length === 0) return;
    const restored = redo.pop()!;
    const list = this.byPage.get(page) ?? [];
    list.push(restored);
    this.byPage.set(page, list);
    this.notify();
    this.savePage(page);
  }

  clearPageStrokes(page: number): void {
    this.byPage.delete(page);
    this.redoByPage.delete(page);
    this.clearRevision += 1;
    this.lastClearedPage = page;
    this.notify();
    this.savePage(page);
  }

  eraseNear(page: number, pt: InkPoint): void {
    const strokes = this.byPage.get(page);
    if (!strokes || strokes.length === 0) return;
    let closest = -1;
    let minDist = Infinity;
    for (let i = 0; i < strokes.length; i++) {
      for (const p of strokes[i]!.points) {
        const d = Math.hypot(p.x - pt.x, p.y - pt.y);
        if (d < minDist) {
          minDist = d;
          closest = i;
        }
      }
    }
    if (closest < 0 || minDist > 0.035) return;
    strokes.splice(closest, 1);
    this.notify();
    this.savePage(page);
  }

  private savePage(page: number): void {
    if (!this.isBound || this.showcaseInMemory) return;
    this.scheduleWrite(this.pageKey(page), JSON.stringify(this.byPage.get(page) ?? []));
  }

  addText(text: string, page: number, phaseTitle?: string | null): void {
    if (!this.isBound || text.trim().length === 0) return;
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++this.entryIndex}`,
      page,
      text: text.trim(),
      createdAt: `${hh}:${mm}`,
      phaseTitle: phaseTitle ?? undefined,
    };
    this._entries = [entry, ...this._entries];
    this.notify();
    this.saveNotebook();
  }

  quoteBlock(blockId: string, quote: string, page: number): void {
    if (!this.isBound || quote.trim().length === 0) return;
    this.highlightedBlockId = blockId;
    const entry: NotebookEntry = {
      id: `${Date.now()}-${++this.entryIndex}`,
      page,
      text: '',
      blockId,
      quote,
      createdAt: new Date().toISOString(),
    };
    this._entries = [entry, ...this._entries];
    this.notify();
    this.saveNotebook();
  }

  removeEntry(id: string): void {
    this._entries = this._entries.filter((e) => e.id !== id);
    this.notify();
    this.saveNotebook();
  }

  private saveNotebook(): void {
    if (!this.isBound || this.showcaseInMemory) return;
    this.scheduleWrite(this.scopeKey('notebook'), JSON.stringify(this._entries));
  }
}
