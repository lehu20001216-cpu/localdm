import { buildIsolationScopeKey, type BoardIsolationScope } from './appClipboard';
import type { NotebookCropRect } from './readerNotes';

export interface SharedBoardPendingItem {
  id: string;
  scopeKey: string;
  kind: 'reader-capture' | 'text' | 'card';
  imageDataUri?: string | null;
  text?: string | null;
  sourcePage: number;
  sourceRoleId: string | null;
  sourceLabel: string;
  cropRect?: NotebookCropRect | null;
  width?: number;
  height?: number;
  createdAt: number;
}

export type SharedBoardDeliveryHandler = (item: SharedBoardPendingItem) => unknown;

/**
 * 共享黑板待贴队列与投递钩子（供第 3 批共享黑板直接消费）。
 * 按「局次 + 代数 + 角色」隔离，绝不强推他人画面。
 */
export class SharedBoardPendingQueue {
  private scopeKey: string | null = null;
  private items: SharedBoardPendingItem[] = [];
  private seq = 0;
  private deliveryHandler: SharedBoardDeliveryHandler | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  setDeliveryHandler(handler: SharedBoardDeliveryHandler | null): void {
    this.deliveryHandler = handler;
  }

  setScope(scope: BoardIsolationScope | null): void {
    const nextKey = buildIsolationScopeKey(scope);
    if (nextKey === this.scopeKey) return;
    this.scopeKey = nextKey;
    if (this.items.length > 0) {
      this.items = [];
    }
    this.notify();
  }

  enqueue(
    scope: BoardIsolationScope,
    payload: Omit<SharedBoardPendingItem, 'id' | 'scopeKey' | 'createdAt'>,
  ): SharedBoardPendingItem | null {
    const key = buildIsolationScopeKey(scope);
    if (!key) return null;
    if (this.scopeKey !== key) {
      this.scopeKey = key;
      this.items = [];
    }
    const item: SharedBoardPendingItem = {
      ...payload,
      id: `shared-q-${Date.now()}-${++this.seq}`,
      scopeKey: key,
      createdAt: Date.now(),
    };
    let consumed = false;
    if (this.deliveryHandler) {
      try {
        consumed = this.deliveryHandler(item) === true;
      } catch {
        // Never crash caller if downstream shared-board consumer throws
        consumed = false;
      }
    }
    if (!consumed) {
      this.items = [...this.items, item];
    }
    this.notify();
    return item;
  }

  list(scope?: BoardIsolationScope | null): readonly SharedBoardPendingItem[] {
    if (!this.scopeKey) return [];
    if (scope !== undefined) {
      const requested = buildIsolationScopeKey(scope);
      if (!requested || requested !== this.scopeKey) return [];
    }
    return this.items;
  }

  drain(scope?: BoardIsolationScope | null): SharedBoardPendingItem[] {
    const current = [...this.list(scope)];
    if (current.length > 0) {
      this.items = [];
      this.notify();
    }
    return current;
  }

  clear(): void {
    const changed = this.items.length > 0 || this.scopeKey !== null;
    this.items = [];
    this.scopeKey = null;
    if (changed) this.notify();
  }
}
