import { friction } from './friction';
import { publicCoverRoute } from './publicStoryCover';
import { Platform } from 'react-native';
import { getSecurePref, removeSecurePref, setSecurePref } from './storage';
import {
  parseTabletSubmissionResponse,
  parseTabletSubmissionsSnapshot,
  type TabletSubmissionResponse,
  type TabletSubmissionsSnapshot,
} from './models';

export type LinkFailure = 'timeout' | 'refused' | 'unreachable' | 'notLocalDm' | 'other';

export interface HttpResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBufferLike>;
  text(): Promise<string>;
}

export interface TabletSubmissionContext {
  sessionId: string;
  generation: number;
  phaseId: string;
  revision: number;
  roleId: string;
}

export interface TabletSubmissionClient {
  readSubmissions(signal?: AbortSignal): Promise<{ status: number; body: TabletSubmissionsSnapshot | null }>;
  submitSubmission(
    submissionId: string,
    context: TabletSubmissionContext,
    values: readonly string[],
  ): Promise<{ status: number; body: TabletSubmissionResponse | null }>;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array;
    signal?: AbortSignal;
    cache?: 'no-store';
    credentials?: 'omit';
    redirect?: 'error';
  },
) => Promise<HttpResponseLike>;

export interface JitterBackoffOptions {
  attempt: number;
  baseMs: number;
  maxMs: number;
  rng?: () => number;
}

/**
 * 计算带随机抖动（[0.7, 1.3] 乘子）的指数退避毫秒数，避免多台平板同刻重连产生惊群效应。
 */
export function computeJitteredBackoffMs({
  attempt,
  baseMs,
  maxMs,
  rng = Math.random,
}: JitterBackoffOptions): number {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  const sample = rng();
  const unit = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0.5;
  const factor = 0.7 + 0.6 * unit;
  return Math.max(1, Math.round(raw * factor));
}

export class TabletApiError extends Error {
  constructor(
    public readonly kind: LinkFailure,
    message?: string,
  ) {
    super(message ?? kind);
  }
}

export function describeLinkFailure(kind: LinkFailure | null, error?: unknown): string {
  const rawMessage = error instanceof Error
    ? error.message.trim()
    : error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '').trim()
      : '';
  const suffix = rawMessage && rawMessage !== kind ? `（${rawMessage}）` : '';
  switch (kind) {
    case 'timeout':
      return `连接电脑超时${suffix || '（请求超过 6 秒未响应）'}`;
    case 'refused':
      return `电脑端服务未开启或拒绝连接${suffix}`;
    case 'unreachable':
      return `平板与电脑网络不通（请确认在同一 Wi-Fi）${suffix}`;
    case 'notLocalDm':
      return `目标地址不是 LocalDm 服务${suffix}`;
    case 'other':
      return rawMessage ? `连接异常：${rawMessage}` : '连接异常，请重试';
    default:
      return rawMessage ? `连接异常：${rawMessage}` : '连接电脑超时或网络已断开';
  }
}

export function classifyLinkFailure(error: unknown): LinkFailure {
  if (error instanceof TabletApiError) return error.kind;
  if (error && typeof error === 'object') {
    const name = (error as { name?: string }).name;
    const msg = String((error as { message?: string }).message ?? '').toLowerCase();
    const code = String(
      (error as { code?: string | number; cause?: { code?: string | number } }).code ??
        (error as { cause?: { code?: string | number } }).cause?.code ??
        '',
    ).toLowerCase();
    if (name === 'AbortError' || msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted')) {
      return 'timeout';
    }
    if (msg.includes('notlocaldm') || msg === 'catalog') {
      return 'notLocalDm';
    }
    if (code === 'econnrefused' || code === '111' || code === '61' || code === '10061' || msg.includes('econnrefused') || msg.includes('connection refused')) {
      return 'refused';
    }
    if (
      code === 'enetunreach' ||
      code === 'ehostunreach' ||
      code === 'etimedout' ||
      code === '101' ||
      code === '113' ||
      code === '51' ||
      code === '65' ||
      code === '10051' ||
      code === '10065' ||
      msg.includes('unreachable') ||
      msg.includes('network request failed')
    ) {
      return 'unreachable';
    }
  }
  return 'other';
}

function newRandomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

let memoryDevice: string | null = null;
let memorySecret: string | null = null;
let memoryAddress: string | null = null;
let memoryHostId: string | null = null;
let lastRecordingSequence = 0;
let recordingSequenceQueue: Promise<void> = Promise.resolve();

export function nextRecordingSequence(): Promise<number> {
  const next = recordingSequenceQueue.then(async () => {
    const saved = Number(await getSecurePref('recording_sequence'));
    const previous = Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
    const sequence = Math.max(lastRecordingSequence, previous, lastRecordingSequence === 0 ? Date.now() : 0) + 1;
    lastRecordingSequence = sequence;
    await setSecurePref('recording_sequence', String(sequence));
    return sequence;
  });
  recordingSequenceQueue = next.then(() => undefined, () => undefined);
  return next;
}

export type CardInspectSource = 'chat' | 'whisper' | 'cards';

export interface SayRequestPayload {
  text: string;
  sessionId?: string;
  generation?: number;
  roleId?: string;
  attachedCardId?: string;
  attachedCardIds?: string[];
  recordingId?: string;
  recordingSeq?: number;
}

export interface HintRequestPayload {
  sessionId?: string;
  generation?: number;
  roleId?: string;
  topic?: string;
}

export interface WhisperRequestPayload {
  text: string;
  sessionId: string;
  generation: number;
  roleId: string;
  requestId?: string;
  attachedCardId?: string;
  attachedCardIds?: string[];
}

export interface ShareCardWhisperPayload {
  targetRoleId: string;
  cardId: string;
  sessionId: string;
  generation: number;
  roleId: string;
}

export interface ReplayRequestPayload {
  sessionId: string;
  generation: number;
  roleId: string;
  messageId: string;
}

export interface CardInspectContext {
  firstSeenAt?: string;
  claimEpoch?: number;
  sessionId?: string;
  generation?: number;
}

export type ConditionalJsonResult<T> =
  | { status: 'ok'; data: T; etag: string | null }
  | { status: 'notModified'; etag: string | null }
  | { status: 'error'; httpStatus: number };

export type AdminTakeoverCode =
  | 'OK'
  | 'INVALID_PIN'
  | 'LOCKED_OUT'
  | 'PIN_EXPIRED'
  | 'NO_ACTIVE_PIN'
  | 'STORAGE_FAILED'
  | 'INVALID_DEVICE'
  | 'NO_SESSION_KEY'
  | 'NETWORK_ERROR';

export interface AdminTakeoverResult {
  ok: boolean;
  isAdmin: boolean;
  code: AdminTakeoverCode;
  remainingAttempts?: number;
  message: string;
}

const KNOWN_TAKEOVER_CODES = new Set<AdminTakeoverCode>([
  'OK',
  'INVALID_PIN',
  'LOCKED_OUT',
  'PIN_EXPIRED',
  'NO_ACTIVE_PIN',
  'STORAGE_FAILED',
  'INVALID_DEVICE',
  'NO_SESSION_KEY',
]);

function defaultTakeoverMessage(code: AdminTakeoverCode, remainingAttempts?: number): string {
  switch (code) {
    case 'OK':
      return '已接管管理员权限。';
    case 'INVALID_PIN':
      return typeof remainingAttempts === 'number'
        ? `接管码错误，还可再试 ${remainingAttempts} 次。`
        : '接管码错误，请核对电脑端显示的 6 位数字。';
    case 'LOCKED_OUT':
      return '错误次数过多，接管码已锁定，请在电脑端重新生成。';
    case 'PIN_EXPIRED':
      return '接管码已过期，请在电脑端重新生成。';
    case 'NO_ACTIVE_PIN':
      return '电脑端未开启管理员接管码，请先在电脑端点击「生成接管码」。';
    case 'STORAGE_FAILED':
      return '管理员权限保存失败，请重试。';
    case 'INVALID_DEVICE':
      return '设备凭据无效，请重新连接主持电脑。';
    case 'NO_SESSION_KEY':
      return '请先加入本局后再尝试接管管理员。';
    case 'NETWORK_ERROR':
    default:
      return '无法连接到主持电脑，请检查局域网后重试。';
  }
}

export class TabletApi implements TabletSubmissionClient {
  readonly base: string;
  readonly device: string;
  readonly secret: string | null;
  private readonly fetchImpl: FetchLike;
  private readonly customFetch: FetchLike | null;
  private closed = false;
  private readonly controllers = new Set<AbortController>();
  private readonly etags = new Map<string, string>();

  constructor(
    base: string,
    device: string,
    fetchImpl?: FetchLike | null,
    secret?: string | null,
  ) {
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.device = device;
    this.secret = secret ?? null;
    this.customFetch = fetchImpl ?? null;
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init as RequestInit) as unknown as Promise<HttpResponseLike>);
  }

  get headers(): Record<string, string> {
    const h: Record<string, string> = {
      'X-LocalDm-Device': this.device,
    };
    if (this.secret && this.secret.length > 0) {
      h['X-LocalDm-Secret'] = this.secret;
    }
    return h;
  }

  resolve(path: string): string {
    const clean = path.startsWith('/') ? path.slice(1) : path;
    return `${this.base}${clean}`;
  }

  static async deviceId(): Promise<string> {
    const saved = await getSecurePref('device');
    if (saved) return saved;
    const fresh = (memoryDevice ??= newRandomHex(32));
    await setSecurePref('device', fresh);
    return fresh;
  }

  static async deviceSecret(): Promise<string> {
    const saved = await getSecurePref('device_secret');
    if (saved && saved.length >= 32) return saved;
    const fresh = (memorySecret ??= newRandomHex(64));
    await setSecurePref('device_secret', fresh);
    return fresh;
  }

  static async savedAddress(): Promise<string | null> {
    const saved = await getSecurePref('address');
    return saved ?? memoryAddress;
  }

  static async saveAddress(address: string): Promise<void> {
    memoryAddress = address;
    await setSecurePref('address', address);
  }

  static async clearAddress(): Promise<void> {
    memoryAddress = null;
    await removeSecurePref('address');
  }

  static async savedHostId(): Promise<string | null> {
    const saved = await getSecurePref('host_id');
    return saved ?? memoryHostId;
  }

  static async saveHostId(hostId: string): Promise<void> {
    memoryHostId = hostId;
    await setSecurePref('host_id', hostId);
  }

  static async clearHostId(): Promise<void> {
    memoryHostId = null;
    await removeSecurePref('host_id');
  }

  private static webDevProxyOrigin: string | null = null;

  static enableWebDevProxyOrigin(origin: string): void {
    if (Platform.OS !== 'web') return;
    try {
      const parsed = new URL(origin);
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
      ) {
        TabletApi.webDevProxyOrigin = parsed.origin;
      }
    } catch {
      // ignore invalid origin
    }
  }

  static resetMemoryCredentialsForTest(): void {
    memoryDevice = null;
    memorySecret = null;
    memoryAddress = null;
    memoryHostId = null;
    TabletApi.webDevProxyOrigin = null;
  }

  private async request(
    method: string,
    path: string,
    options?: {
      headers?: Record<string, string>;
      body?: string | Uint8Array;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<HttpResponseLike> {
    if (this.closed) {
      throw new TabletApiError('other', 'client closed');
    }
    if (options?.signal?.aborted) {
      const abortErr = new Error('request aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeoutMs = options?.timeoutMs ?? 6000;
    let timedOut = false;
    let externallyAborted = false;
    const onExternalAbort = () => {
      externallyAborted = true;
      controller.abort();
    };
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      // Fixed routes only: never forward a URL, query, payload, identifier or credential.
      const zone = path === '/tablet/catalog' ? 'catalog' : path.startsWith('/tablet/public?') ? 'public'
        : path === '/tablet/ui' || path.startsWith('/tablet/ui?') ? 'ui' : path === '/tablet/say' ? 'speech'
        : method === 'POST' && path === '/tablet/role/progress' ? 'progress' : null;
      const observe = zone ? friction.request(zone) : null;
      const response = await this.fetchImpl(this.resolve(path), {
        method,
        headers: { ...this.headers, ...options?.headers },
        body: options?.body,
        signal: controller.signal,
      });
      if (!this.closed && !controller.signal.aborted) observe?.(response.status);
      return response;
    } catch (err) {
      if (externallyAborted) {
        const abortErr = new Error('request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (timedOut || controller.signal.aborted) {
        throw new TabletApiError('timeout', 'request timed out');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onExternalAbort);
      this.controllers.delete(controller);
    }
  }

  clearEtags(): void {
    this.etags.clear();
  }

  async get(
    path: string,
    timeoutMs = 6000,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<HttpResponseLike> {
    return this.request('GET', path, { timeoutMs, headers, signal });
  }

  async ping(timeoutMs = 3000, signal?: AbortSignal): Promise<HttpResponseLike> {
    return this.request('GET', '/tablet/ping', { timeoutMs, signal });
  }

  async post(path: string, body?: unknown, timeoutMs?: number): Promise<HttpResponseLike> {
    const headers: Record<string, string> = {};
    let encoded: string | undefined;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      encoded = JSON.stringify(body);
    }
    return this.request('POST', path, {
      headers,
      body: encoded,
      timeoutMs: timeoutMs ?? (path === '/tablet/whisper' ? 60000 : 6000),
    });
  }

  async postAudio(
    bytes: Uint8Array,
    contentType = 'audio/L16; rate=16000; channels=1',
    recordingId?: string,
    recordingSeq?: number,
  ): Promise<HttpResponseLike> {
    const query = new URLSearchParams();
    if (recordingId) query.set('recordingId', recordingId);
    if (recordingSeq !== undefined) query.set('recordingSeq', String(recordingSeq));
    const queryString = query.toString();
    const path = queryString ? `/tablet/say/audio?${queryString}` : '/tablet/say/audio';
    return this.request('POST', path, {
      headers: { 'content-type': contentType },
      body: bytes,
      timeoutMs: 120000,
    });
  }

  async transcribeWhisperAudio(bytes: Uint8Array, contentType = 'audio/L16; rate=16000; channels=1'): Promise<HttpResponseLike> {
    return this.request('POST', '/tablet/say/audio', {
      headers: { 'content-type': contentType, 'x-localdm-whisper-transcription': '1' },
      body: bytes,
      timeoutMs: 120000,
    });
  }

  async say(payload: SayRequestPayload): Promise<HttpResponseLike> {
    return this.post('/tablet/say', payload);
  }

  async requestHint(payload?: HintRequestPayload): Promise<HttpResponseLike> {
    return this.post('/tablet/hint', payload ?? {});
  }

  async whisper(payload: WhisperRequestPayload): Promise<HttpResponseLike> {
    return this.post('/tablet/whisper', payload);
  }

  async shareCardWhisper(payload: ShareCardWhisperPayload): Promise<HttpResponseLike> {
    return this.post('/tablet/whisper/share-card', payload);
  }

  async pauseSpeaking(): Promise<HttpResponseLike> {
    return this.post('/tablet/say/pause');
  }

  async resumeSpeaking(): Promise<HttpResponseLike> {
    return this.post('/tablet/say/resume');
  }

  async replayMessage(payload: ReplayRequestPayload): Promise<HttpResponseLike> {
    return this.post('/tablet/say/replay', payload);
  }

  async setAvatarBuiltin(kind: 'default' | 'codex' | 'role' | 'mbti', roleId?: string, id?: string): Promise<HttpResponseLike> {
    const query = new URLSearchParams({ kind });
    if (kind === 'role' && roleId) {
      query.set('roleId', roleId);
    } else if (kind === 'mbti' && id) {
      query.set('id', id);
    }
    return this.post(`/tablet/avatar?${query.toString()}`);
  }

  async uploadAvatarPhoto(bytes: Uint8Array, contentType = 'image/jpeg'): Promise<HttpResponseLike> {
    return this.request('POST', '/tablet/avatar', {
      headers: { 'content-type': contentType },
      body: bytes,
      timeoutMs: 30000,
    });
  }

  async readSubmissions(signal?: AbortSignal): Promise<{ status: number; body: TabletSubmissionsSnapshot | null }> {
    const response = await this.get('/tablet/submissions', undefined, undefined, signal);
    return { status: response.status, body: parseTabletSubmissionsSnapshot(await this.readJson(response)) };
  }

  async submitSubmission(
    submissionId: string,
    context: TabletSubmissionContext,
    values: readonly string[],
  ): Promise<{ status: number; body: TabletSubmissionResponse | null }> {
    const response = await this.post(`/tablet/submissions/${encodeURIComponent(submissionId)}`, {
      values,
      ...context,
    });
    return { status: response.status, body: parseTabletSubmissionResponse(await this.readJson(response)) };
  }

  async inspectCard(
    cardId: string,
    source: CardInspectSource,
    context?: CardInspectContext,
  ): Promise<HttpResponseLike> {
    return this.post(`/tablet/cards/${encodeURIComponent(cardId)}/inspect`, {
      source,
      ...context,
    });
  }

  async notifySpeechStarted(identity: {
    sessionId: string | null;
    generation: number | null;
    roleId: string | null;
    recordingId: string;
    recordingSeq?: number;
  }): Promise<HttpResponseLike> {
    return this.post('/tablet/say/started', identity);
  }

  async notifySpeechEnded(recordingId?: string, recordingSeq?: number): Promise<HttpResponseLike> {
    return this.post('/tablet/say/ended', recordingId || recordingSeq !== undefined
      ? { ...(recordingId ? { recordingId } : {}), ...(recordingSeq !== undefined ? { recordingSeq } : {}) }
      : undefined);
  }

  async takeoverAdmin(pin: string): Promise<AdminTakeoverResult> {
    const normalizedPin = pin.trim();
    try {
      const response = await this.post('/tablet/admin/takeover', { pin: normalizedPin });
      const parsed = await this.readJson(response);
      const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      const rawCode = typeof record?.code === 'string' ? record.code : '';
      const remainingAttempts = typeof record?.remainingAttempts === 'number' && Number.isFinite(record.remainingAttempts)
        ? Math.max(0, Math.trunc(record.remainingAttempts))
        : undefined;
      const ok = response.status === 200 && record?.ok === true;
      const code: AdminTakeoverCode = ok
        ? 'OK'
        : KNOWN_TAKEOVER_CODES.has(rawCode as AdminTakeoverCode)
          ? (rawCode as AdminTakeoverCode)
          : response.status === 401
            ? 'NO_SESSION_KEY'
            : response.status === 404
              ? 'NO_ACTIVE_PIN'
              : response.status === 410
                ? 'PIN_EXPIRED'
                : response.status === 429
                  ? 'LOCKED_OUT'
                  : response.status === 503
                    ? 'STORAGE_FAILED'
                    : response.status === 400
                      ? 'INVALID_PIN'
                      : 'INVALID_DEVICE';

      let message = typeof record?.message === 'string' && record.message.trim().length > 0
        ? record.message.trim()
        : defaultTakeoverMessage(code, remainingAttempts);

      if (code === 'INVALID_PIN' && typeof remainingAttempts === 'number' && !message.includes(String(remainingAttempts))) {
        const clean = message.replace(/[。！!]+$/, '');
        message = `${clean}，还可再试 ${remainingAttempts} 次。`;
      }

      return {
        ok,
        isAdmin: ok && record?.isAdmin !== false,
        code,
        ...(remainingAttempts !== undefined ? { remainingAttempts } : {}),
        message,
      };
    } catch (error) {
      const failure = classifyLinkFailure(error);
      return {
        ok: false,
        isAdmin: false,
        code: 'NETWORK_ERROR',
        message: describeLinkFailure(failure, error),
      };
    }
  }

  async json<T = Record<string, unknown>>(path: string): Promise<T | null> {
    const response = await this.get(path);
    if (response.status !== 200) return null;
    const text = await response.text();
    return JSON.parse(text) as T;
  }

  async jsonConditional<T = Record<string, unknown>>(path: string, signal?: AbortSignal): Promise<ConditionalJsonResult<T>> {
    const cachedEtag = this.etags.get(path);
    const response = await this.get(
      path,
      6000,
      cachedEtag ? { 'If-None-Match': cachedEtag } : undefined,
      signal,
    );
    if (signal?.aborted) throw Object.assign(new Error('request aborted'), {name: 'AbortError'});
    const responseEtag = response.headers.get('etag') ?? response.headers.get('ETag');
    if (response.status === 304) {
      if (responseEtag && responseEtag.length > 0) {
        this.etags.set(path, responseEtag);
      }
      return { status: 'notModified', etag: responseEtag ?? cachedEtag ?? null };
    }
    if (response.status !== 200) {
      return { status: 'error', httpStatus: response.status };
    }
    const text = await response.text();
    if (signal?.aborted) throw Object.assign(new Error('request aborted'), {name: 'AbortError'});
    const data = JSON.parse(text) as T;
    if (responseEtag && responseEtag.length > 0) {
      this.etags.set(path, responseEtag);
    } else {
      this.etags.delete(path);
    }
    return { status: 'ok', data, etag: responseEtag };
  }

  private async readJson(response: HttpResponseLike): Promise<unknown> {
    try {
      const parsed: unknown = JSON.parse(await response.text());
      return parsed;
    } catch {
      return null;
    }
  }

  async imageBytes(path: string, options?: { signal?: AbortSignal }): Promise<Uint8Array | null> {
    const response = await this.get(path, 30000, undefined, options?.signal);
    const type = response.headers.get('content-type') ?? '';
    if (response.status !== 200) {
      throw new TabletApiError('other', `HTTP ${response.status}`);
    }
    if (!type.startsWith('image/')) {
      throw new TabletApiError('other', `非图片响应 (${type || 'unknown'})`);
    }
    const buf = await response.arrayBuffer();
    if (!buf || buf.byteLength === 0) {
      throw new TabletApiError('other', '图片内容为空');
    }
    return new Uint8Array(buf);
  }

  async contentLength(path: string, options?: { signal?: AbortSignal }): Promise<number | null> {
    const response = await this.request('HEAD', path, { timeoutMs: 8000, signal: options?.signal });
    if (response.status !== 200) return null;
    const raw = response.headers.get('content-length');
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  private decorateWebMediaUrl(rawUrl: string): string {
    if (Platform.OS !== 'web' || !TabletApi.webDevProxyOrigin) return rawUrl;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.origin !== TabletApi.webDevProxyOrigin) return rawUrl;
      parsed.searchParams.set('__dm_dev_device', this.device);
      if (this.secret && this.secret.length > 0) {
        parsed.searchParams.set('__dm_dev_secret', this.secret);
      }
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  }

  imageSource(path: string): { uri: string; headers: Record<string, string> } {
    return {
      uri: this.decorateWebMediaUrl(this.resolve(path)),
      headers: this.headers,
    };
  }

  /** Only the joined host may serve the already approved lobby/waiting JPEG. Never send credentials in a URL. */
  async publicStoryCover(
    route: string, generation: number, packageId: string | undefined, signal: AbortSignal,
    current?: Readonly<{ uri: string; tag: string | null }>,
  ): Promise<{ uri: string; tag: string | null } | null> {
    const path = publicCoverRoute(route, generation, packageId);
    if (!path || this.closed || signal.aborted) return null;
    const url = new URL(this.resolve(path));
    const host = new URL(this.base);
    if (url.origin !== host.origin || url.pathname !== '/tablet/public-cover/' + generation ||
        !/^https?:$/.test(url.protocol) || url.username || url.password || url.hash) return null;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    this.controllers.add(controller);
    const timer = setTimeout(abort, 6000);
    try {
      // Use Expo's native Fetch directly: React Native's older XHR polyfill may not honor redirect:error.
      const native = !this.customFetch && Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : null;
      if (this.closed || controller.signal.aborted) return null;
      const send = native ? (native as unknown as FetchLike) : this.fetchImpl;
      const response = await send(url.href, {
        method: 'GET', headers: { ...this.headers, ...(current?.tag ? {'If-None-Match': current.tag} : {}) },
        signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      });
      if (this.closed || controller.signal.aborted) return null;
      if (response.status === 304 && current?.tag) return current;
      if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'image/jpeg') return null;
      const max = 4 * 1024 * 1024;
      if (Number(response.headers.get('content-length')) > max) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (this.closed || controller.signal.aborted || bytes.byteLength < 4 || bytes.byteLength > max ||
          bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return null;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
      const uri = 'data:image/jpeg;base64,' + base64;
      const tag = response.headers.get('etag');
      return current?.uri === uri && current.tag === tag ? current : {uri, tag};
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      this.controllers.delete(controller);
    }
  }

  /** Web 播放器会丢请求头。只为当前已投递的私密音轨取字节，不把身份写进地址。 */
  async privateWebAudio(cueId: string, deliveryId: number, signal: AbortSignal): Promise<Blob> {
    if (Platform.OS !== 'web' || !cueId || !Number.isSafeInteger(deliveryId) || deliveryId < 1 ||
        this.closed || signal.aborted) throw new TabletApiError('other', '不可用的音频请求');
    const route = '/tablet/audio/' + encodeURIComponent(cueId);
    const url = new URL(this.resolve(route));
    if (url.origin !== new URL(this.base).origin || url.pathname !== route ||
        !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new TabletApiError('other', '无效音频路径');
    }
    url.searchParams.set('deliveryId', String(deliveryId));
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.controllers.add(controller);
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 30000);
    try {
      const response = await this.fetchImpl(url.href, {
        method: 'GET', headers: this.headers, signal: controller.signal,
        cache: 'no-store', credentials: 'omit', redirect: 'error',
      });
      const type = response.headers.get('content-type')?.split(';')[0]?.trim();
      if (response.status !== 200 || !type?.startsWith('audio/')) {
        throw new TabletApiError('other', '私密音频不可用');
      }
      const bytes = await response.arrayBuffer();
      if (this.closed || controller.signal.aborted || !bytes.byteLength) {
        throw new TabletApiError('other', '音频已失效');
      }
      return new Blob([new Uint8Array(bytes)], { type });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      this.controllers.delete(controller);
    }
  }

  /** 音频源：与图片同一套设备会话与凭据，原生播放器不会自带 Cookie。 */
  audioSource(path: string): { uri: string; headers: Record<string, string> } {
    return {
      uri: this.decorateWebMediaUrl(this.resolve(path)),
      headers: this.headers,
    };
  }

  async getSharedBoardEvents(afterSeq = 0): Promise<{ status: number; body: Record<string, unknown> | null }> {
    const query = afterSeq > 0 ? `?afterSeq=${encodeURIComponent(String(Math.trunc(afterSeq)))}` : '';
    const response = await this.get(`/tablet/board/events${query}`);
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(await response.text()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  async postSharedBoardEvent(payload: {
    clientOpId: string;
    kind: string;
    payload: Record<string, unknown>;
    sessionId?: string | null;
    generation?: number | null;
    roleId?: string | null;
  }): Promise<{ status: number; body: Record<string, unknown> | null }> {
    const response = await this.post('/tablet/board/events', payload);
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(await response.text()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  async postSharedBoardPresence(payload: {
    active: boolean;
    writing?: boolean;
    sessionId?: string | null;
    generation?: number | null;
    roleId?: string | null;
  }): Promise<{ status: number; body: Record<string, unknown> | null }> {
    const response = await this.post('/tablet/board/presence', payload);
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(await response.text()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  close(): void {
    this.closed = true;
    for (const c of this.controllers) {
      c.abort();
    }
    this.controllers.clear();
  }
}
