import type { NotebookCropRect } from './readerNotes';

export interface BoardIsolationScope {
  sessionId: string | null;
  generation: number | null;
  roleId: string | null;
}

export interface BoardClipboardElementPayload {
  kind: 'text' | 'sticker' | 'card';
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  autoWidth?: boolean;
  text?: string | null;
  imageDataUri?: string | null;
  cardId?: string | null;
  sourceLabel?: string | null;
  sourcePage?: number | null;
  sourceRoleId?: string | null;
}

export interface BoardClipboardStrokePayload {
  color: string;
  width: number;
  highlighter?: boolean;
  /** 相对于 bundle 原点 (originX, originY) 的点阵偏移。 */
  points: Array<{
    x: number;
    y: number;
    width?: number;
    opacity?: number;
    timeOffset?: number;
  }>;
}

export interface BoardSelectionClipboardPayload {
  elements: BoardClipboardElementPayload[];
  strokes: BoardClipboardStrokePayload[];
}

export interface AppClipboardItem {
  id: string;
  kind: 'reader-capture' | 'text' | 'card' | 'board-selection';
  imageDataUri?: string | null;
  text?: string | null;
  cardId?: string | null;
  sourcePage: number;
  sourceRoleId: string | null;
  sourceLabel: string;
  cropRect?: NotebookCropRect | null;
  width?: number;
  height?: number;
  autoWidth?: boolean;
  selection?: BoardSelectionClipboardPayload | null;
  createdAt: number;
}

export function buildIsolationScopeKey(scope: BoardIsolationScope | null | undefined): string | null {
  if (!scope) return null;
  const session = scope.sessionId?.trim() ?? '';
  const role = scope.roleId?.trim() ?? '';
  if (!session || !role) return null;
  const gen = typeof scope.generation === 'number' && Number.isFinite(scope.generation) ? Math.trunc(scope.generation) : 0;
  return `${session}::g${gen}::${role}`;
}

/**
 * 应用内专属剪贴板：绝不写入系统剪贴板，按「局次 + 代数 + 角色」严格隔离。
 * 换局、换代、换角、离座或断线时自动清空。
 */
export class AppClipboard {
  private scopeKey: string | null = null;
  private item: AppClipboardItem | null = null;
  private seq = 0;
  private _revision = 0;
  private readonly listeners = new Set<() => void>();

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

  get currentScopeKey(): string | null {
    return this.scopeKey;
  }

  setScope(scope: BoardIsolationScope | null): void {
    const nextKey = buildIsolationScopeKey(scope);
    if (nextKey === this.scopeKey) return;
    this.scopeKey = nextKey;
    if (this.item !== null) {
      this.item = null;
    }
    this.notify();
  }

  write(
    scope: BoardIsolationScope,
    payload: Omit<AppClipboardItem, 'id' | 'createdAt'>,
  ): AppClipboardItem | null {
    const key = buildIsolationScopeKey(scope);
    if (!key) return null;
    this.scopeKey = key;
    const nextItem: AppClipboardItem = {
      ...payload,
      id: `clip-${Date.now()}-${++this.seq}`,
      createdAt: Date.now(),
    };
    this.item = nextItem;
    this.notify();
    return nextItem;
  }

  read(scope?: BoardIsolationScope | null): AppClipboardItem | null {
    if (!this.item || !this.scopeKey) return null;
    if (scope !== undefined) {
      const requested = buildIsolationScopeKey(scope);
      if (!requested || requested !== this.scopeKey) return null;
    }
    return this.item;
  }

  hasItem(scope?: BoardIsolationScope | null): boolean {
    return this.read(scope) !== null;
  }

  clear(): void {
    const changed = this.item !== null || this.scopeKey !== null;
    this.item = null;
    this.scopeKey = null;
    if (changed) this.notify();
  }
}
