export type ImageLoadPriority = 'high' | 'low';

export interface ImageLoadTaskOptions<T> {
  key: string;
  priority: ImageLoadPriority;
  scope?: string;
  signal?: AbortSignal;
  task: (signal: AbortSignal) => Promise<T>;
}

interface ScheduledEntry<T> {
  readonly id: number;
  readonly key: string;
  readonly priority: ImageLoadPriority;
  readonly scope: string | null;
  readonly controller: AbortController;
  readonly task: (signal: AbortSignal) => Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
  readonly externalSignal?: AbortSignal;
  readonly externalAbortListener?: () => void;
  settled: boolean;
}

export function createAbortError(message = 'image load aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { name?: string }).name === 'AbortError',
  );
}

/**
 * 客户端图片并发背压调度器：
 * 1) 严格限制单台平板在途图片请求数 `maxConcurrent = 2`（默认），防止占满 HTTP/1.1 连接池挤死控制面心跳；
 * 2) 高优任务（当前正在看的书页 / 打开的大图）插队优先于低优预加载；
 * 3) 翻页/切走/关闭大图时按 scope 或 key 立即取消排队与在途请求（AbortController.abort()）。
 */
export class ImageLoadScheduler {
  readonly maxConcurrent: number;
  private nextId = 1;
  private readonly queue: Array<ScheduledEntry<unknown>> = [];
  private readonly inFlight = new Set<ScheduledEntry<unknown>>();
  private _peakConcurrent = 0;

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, Math.trunc(maxConcurrent));
  }

  get activeCount(): number {
    return this.inFlight.size;
  }

  get queuedCount(): number {
    return this.queue.length;
  }

  get peakConcurrent(): number {
    return this._peakConcurrent;
  }

  resetMetrics(): void {
    this._peakConcurrent = this.inFlight.size;
  }

  hasActiveKey(scope: string, key: string): boolean {
    for (const entry of this.inFlight) {
      if (entry.scope === scope && entry.key === key && !entry.controller.signal.aborted) {
        return true;
      }
    }
    for (const entry of this.queue) {
      if (entry.scope === scope && entry.key === key && !entry.controller.signal.aborted) {
        return true;
      }
    }
    return false;
  }

  schedule<T>(options: ImageLoadTaskOptions<T>): Promise<T> {
    if (options.signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      const controller = new AbortController();
      const entry: ScheduledEntry<T> = {
        id: this.nextId++,
        key: options.key,
        priority: options.priority,
        scope: options.scope ?? null,
        controller,
        task: options.task,
        resolve,
        reject,
        externalSignal: options.signal,
        settled: false,
      };

      if (options.signal) {
        const onExternalAbort = () => {
          this.abortEntry(entry as ScheduledEntry<unknown>);
        };
        (entry as { externalAbortListener?: () => void }).externalAbortListener = onExternalAbort;
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      this.enqueue(entry as ScheduledEntry<unknown>);
      this.pump();
    });
  }

  cancelScope(scope: string): number {
    return this.abortMatching((entry) => entry.scope === scope);
  }

  replaceScope(scope: string, keepKeys: ReadonlySet<string>): number {
    return this.abortMatching((entry) => entry.scope === scope && !keepKeys.has(entry.key));
  }

  cancelAll(): number {
    return this.abortMatching(() => true);
  }

  private enqueue(entry: ScheduledEntry<unknown>): void {
    if (entry.priority === 'high') {
      const firstLowIndex = this.queue.findIndex((item) => item.priority === 'low');
      if (firstLowIndex === -1) {
        this.queue.push(entry);
      } else {
        this.queue.splice(firstLowIndex, 0, entry);
      }
      return;
    }
    this.queue.push(entry);
  }

  private cleanupExternalSignal(entry: ScheduledEntry<unknown>): void {
    if (entry.externalSignal && entry.externalAbortListener) {
      entry.externalSignal.removeEventListener('abort', entry.externalAbortListener);
    }
  }

  private abortEntry(entry: ScheduledEntry<unknown>): boolean {
    if (entry.settled && entry.controller.signal.aborted) {
      return false;
    }
    const qIdx = this.queue.indexOf(entry);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
    }
    this.inFlight.delete(entry);
    if (!entry.controller.signal.aborted) {
      entry.controller.abort();
    }
    if (!entry.settled) {
      entry.settled = true;
      this.cleanupExternalSignal(entry);
      entry.reject(createAbortError());
    }
    return true;
  }

  private abortMatching(predicate: (entry: ScheduledEntry<unknown>) => boolean): number {
    let aborted = 0;
    for (const entry of Array.from(this.queue)) {
      if (predicate(entry) && this.abortEntry(entry)) {
        aborted += 1;
      }
    }
    for (const entry of Array.from(this.inFlight)) {
      if (predicate(entry) && this.abortEntry(entry)) {
        aborted += 1;
      }
    }
    if (aborted > 0) {
      this.pump();
    }
    return aborted;
  }

  private pump(): void {
    while (this.inFlight.size < this.maxConcurrent && this.queue.length > 0) {
      const entry = this.queue.shift()!;
      if (entry.controller.signal.aborted || entry.settled) {
        continue;
      }
      this.inFlight.add(entry);
      if (this.inFlight.size > this._peakConcurrent) {
        this._peakConcurrent = this.inFlight.size;
      }

      Promise.resolve()
        .then(() => {
          if (entry.controller.signal.aborted) {
            throw createAbortError();
          }
          return entry.task(entry.controller.signal);
        })
        .then(
          (value) => {
            if (!entry.settled) {
              entry.settled = true;
              this.cleanupExternalSignal(entry);
              entry.resolve(value);
            }
          },
          (error) => {
            if (!entry.settled) {
              entry.settled = true;
              this.cleanupExternalSignal(entry);
              entry.reject(error);
            }
          },
        )
        .finally(() => {
          this.inFlight.delete(entry);
          this.pump();
        });
    }
  }
}

export const sharedImageLoadScheduler = new ImageLoadScheduler(2);
