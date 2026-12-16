import { computeJitteredBackoffMs } from './api';

export interface LiveEventPayload {
  type: string;
  data: string;
}

export interface LiveEventsFetchOptions {
  headers: Record<string, string>;
  signal: AbortSignal;
}

export type LiveEventsConnector = (
  url: string,
  options: LiveEventsFetchOptions,
) => Promise<{
  status: number;
  body?: ReadableStream<Uint8Array> | null;
  text?: () => Promise<string>;
}>;

export interface LiveEventsOptions {
  rng?: () => number;
  baseReconnectMs?: number;
  maxReconnectMs?: number;
  idleTimeoutMs?: number;
  xhrMaxBufferBytes?: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 40000;
const DEFAULT_XHR_MAX_BUFFER_BYTES = 256 * 1024;

/**
 * 独立 SSE 连接，断开时通知调用方启用 2 秒轮询；重新连接沿用事件编号 Last-Event-ID 与随机抖动退避。
 */
export class LiveEvents {
  private closed = false;
  private connected = false;
  private lastId: string | null = null;
  private activeAbort: AbortController | null = null;
  private activeXhr: XMLHttpRequest | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectResolve: (() => void) | null = null;
  private reconnectAttempt = 0;
  private _lastReconnectDelayMs = 0;
  private readonly base: string;
  private readonly rng: () => number;
  private readonly baseReconnectMs: number;
  private readonly maxReconnectMs: number;
  private readonly idleTimeoutMs: number;
  private readonly xhrMaxBufferBytes: number;

  get isConnected(): boolean {
    return this.connected && !this.closed;
  }

  get lastReconnectDelayMs(): number {
    return this._lastReconnectDelayMs;
  }

  constructor(
    base: string,
    private readonly device: string,
    private readonly onConnected: () => void,
    private readonly onDisconnected: () => void,
    private readonly onEvent: (event?: LiveEventPayload) => void,
    private readonly secret?: string | null,
    private readonly connector?: LiveEventsConnector,
    options?: LiveEventsOptions,
  ) {
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.rng = options?.rng ?? Math.random;
    this.baseReconnectMs = options?.baseReconnectMs ?? 1000;
    this.maxReconnectMs = options?.maxReconnectMs ?? 10000;
    this.idleTimeoutMs = options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.xhrMaxBufferBytes = options?.xhrMaxBufferBytes ?? DEFAULT_XHR_MAX_BUFFER_BYTES;
  }

  start(): void {
    void this.run();
  }

  close(): void {
    this.closed = true;
    this.connected = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectResolve?.();
    this.reconnectResolve = null;
    this.activeAbort?.abort();
    this.activeAbort = null;
    try {
      this.activeXhr?.abort();
    } catch {
      // ignore
    }
    this.activeXhr = null;
  }

  private resolveEventsUrl(): string {
    return `${this.base}tablet/events`;
  }

  private buildHeaders(): Record<string, string> {
    const h: Record<string, string> = {
      'X-LocalDm-Device': this.device,
      Accept: 'text/event-stream',
    };
    if (this.secret && this.secret.length > 0) {
      h['X-LocalDm-Secret'] = this.secret;
    }
    if (this.lastId != null) {
      h['Last-Event-ID'] = this.lastId;
    }
    return h;
  }

  private async run(): Promise<void> {
    let nextIsRotation = false;
    while (!this.closed) {
      let rotated = false;
      try {
        if (this.connector || typeof XMLHttpRequest === 'undefined') {
          await this.runFetchStream();
        } else {
          rotated = await this.runXhrStream(nextIsRotation);
        }
      } catch {
        // 连接中断后启用轮询并重新尝试。
      } finally {
        this.activeAbort = null;
        this.activeXhr = null;
        if (!rotated) {
          this.connected = false;
          if (!this.closed) {
            this.onDisconnected();
          }
        }
      }
      nextIsRotation = rotated;
      if (!this.closed && !rotated) {
        this.reconnectAttempt += 1;
        const delayMs = computeJitteredBackoffMs({
          attempt: this.reconnectAttempt,
          baseMs: this.baseReconnectMs,
          maxMs: this.maxReconnectMs,
          rng: this.rng,
        });
        this._lastReconnectDelayMs = delayMs;
        await new Promise<void>((r) => {
          this.reconnectResolve = r;
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.reconnectResolve = null;
            r();
          }, delayMs);
        });
      }
    }
  }

  // The host can restart at a lower event ID. Order only within this connection.
  private connectionDispatch() {
    let highId = -1;
    let previewId = -1;
    return (id: string | null, payload: LiveEventPayload) => {
      if (this.closed) return;
      if (id !== null) {
        const n = Number(id);
        if (id && Number.isSafeInteger(n)) {
          if (n > highId) {
            highId = n;
            this.lastId = id;
          }
          // Older persisted messages may still fill gaps. Preview snapshots cannot.
          if (payload.type === 'public_stream') {
            if (n < previewId) return;
            previewId = n;
          }
        } else {
          this.lastId = id || null;
          highId = previewId = -1;
        }
      }
      this.onEvent(payload);
    };
  }

  private async runFetchStream(): Promise<void> {
    const controller = new AbortController();
    this.activeAbort = controller;
    const connectTimer = setTimeout(() => controller.abort(), 6000);
    let response: { status: number; body?: ReadableStream<Uint8Array> | null };
    try {
      const fn: LiveEventsConnector =
        this.connector ??
        ((url, opts) => fetch(url, { headers: opts.headers, signal: opts.signal }));
      response = await fn(this.resolveEventsUrl(), {
        headers: this.buildHeaders(),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(connectTimer);
    }
    if (response.status !== 200) {
      throw new Error(`events ${response.status}`);
    }
    if (this.closed) return;
    this.connected = true;
    this.reconnectAttempt = 0;
    this.onConnected();
    this.onEvent();

    const reader = response.body?.getReader();
    if (!reader) return;
    const dispatch = this.connectionDispatch();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let hasEvent = false;
    let nextId: string | null = null;
    let eventType: string | null = null;
    let dataLines: string[] = [];

    while (!this.closed) {
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const readPromise = reader.read();
      // Attach a no-op rejection handler so aborting on idle timeout never causes an unhandled rejection.
      readPromise.catch(() => {});
      const timeoutPromise = new Promise<never>((_, reject) => {
        idleTimer = setTimeout(() => {
          controller.abort();
          reject(new Error('sse idle timeout'));
        }, this.idleTimeoutMs);
      });
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await Promise.race([readPromise, timeoutPromise]);
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('id:')) {
          nextId = line.slice(3).trim();
        } else if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
          hasEvent = true;
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
          hasEvent = true;
        } else if (line === '' && hasEvent) {
          const payload: LiveEventPayload = {
            type: eventType ?? 'message',
            data: dataLines.join('\n'),
          };
          hasEvent = false;
          eventType = null;
          dataLines = [];
          dispatch(nextId, payload);
          nextId = null;
        }
      }
    }
  }

  private runXhrStream(isRotation = false): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.activeXhr = xhr;
      const dispatch = this.connectionDispatch();
      let connectedNotified = false;
      let rotating = false;
      let processed = 0;
      let buffer = '';
      let hasEvent = false;
      let nextId: string | null = null;
      let eventType: string | null = null;
      let dataLines: string[] = [];
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const connectTimer = setTimeout(() => {
        xhr.abort();
        reject(new Error('sse connect timeout'));
      }, 6000);

      const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          xhr.abort();
          reject(new Error('sse idle timeout'));
        }, this.idleTimeoutMs);
      };

      const consumeText = (chunkText: string) => {
        buffer += chunkText;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('id:')) {
            nextId = line.slice(3).trim();
          } else if (line.startsWith('event:')) {
            eventType = line.slice(6).trim();
            hasEvent = true;
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trimStart());
            hasEvent = true;
          } else if (line === '' && hasEvent) {
            const payload: LiveEventPayload = {
              type: eventType ?? 'message',
              data: dataLines.join('\n'),
            };
            hasEvent = false;
            eventType = null;
            dataLines = [];
            dispatch(nextId, payload);
            nextId = null;
          }
        }
      };

      xhr.open('GET', this.resolveEventsUrl(), true);
      for (const [k, v] of Object.entries(this.buildHeaders())) {
        xhr.setRequestHeader(k, v);
      }

      xhr.onreadystatechange = () => {
        if (this.closed || this.activeXhr !== xhr) return;
        if (xhr.readyState >= 2 && !connectedNotified) {
          clearTimeout(connectTimer);
          if (xhr.status !== 200) {
            xhr.abort();
            reject(new Error(`events ${xhr.status}`));
            return;
          }
          connectedNotified = true;
          if (!this.closed) {
            const wasConnected = this.connected;
            this.connected = true;
            this.reconnectAttempt = 0;
            if (!isRotation || !wasConnected) {
              this.onConnected();
              this.onEvent();
            }
          }
          resetIdle();
        }
      };

      const drain = (): boolean => {
        if (this.closed || this.activeXhr !== xhr || !connectedNotified || rotating) return false;
        const text = xhr.responseText ?? '';
        if (text.length > processed) {
          consumeText(text.slice(processed));
          processed = text.length;
        }
        if (this.xhrMaxBufferBytes > 0 && processed >= this.xhrMaxBufferBytes && !this.closed) {
          rotating = true;
          clearTimeout(connectTimer);
          if (idleTimer) clearTimeout(idleTimer);
          if (this.activeXhr === xhr) this.activeXhr = null;
          try {
            xhr.abort();
          } catch {
            // ignore
          }
          resolve(true);
          return true;
        }
        return false;
      };

      xhr.onprogress = () => {
        if (this.closed || this.activeXhr !== xhr || !connectedNotified || rotating) return;
        resetIdle();
        drain();
      };

      xhr.onload = () => {
        if (drain()) return;
        clearTimeout(connectTimer);
        if (idleTimer) clearTimeout(idleTimer);
        resolve(rotating);
      };

      xhr.onerror = () => {
        clearTimeout(connectTimer);
        if (idleTimer) clearTimeout(idleTimer);
        if (rotating) {
          resolve(true);
          return;
        }
        reject(new Error('sse error'));
      };

      xhr.onabort = () => {
        clearTimeout(connectTimer);
        if (idleTimer) clearTimeout(idleTimer);
        resolve(rotating);
      };

      xhr.send();
    });
  }
}
