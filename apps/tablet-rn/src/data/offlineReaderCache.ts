import { Platform } from 'react-native';

export interface ReaderCacheRecord {
  bytes: Uint8Array;
  digest: string;
}

export interface ReaderCacheStorage {
  /** 为 true 时仅以 fileUrl 供原生图片组件直读，不在 JS 堆里常驻整包原始字节。 */
  readonly preferFileUrlOnly?: boolean;
  read(key: string): Promise<ReaderCacheRecord | null>;
  write(key: string, bytes: Uint8Array, digest: string): Promise<void>;
  remove(key: string): Promise<void>;
  clearAll(): Promise<void>;
  fileUrl(key: string): string | null;
}

let customSha256: ((data: Uint8Array | string) => Promise<string>) | null = null;
let customReaderCacheStorageFactory: ((dir: string) => ReaderCacheStorage) | null = null;
let customExpoFileSystem: typeof import('expo-file-system') | null = null;
let customAvailableDiskSpace: (() => number | null) | null = null;
let customRetryDelaysMs: readonly number[] | null = null;

export function setReaderCacheTestAdapters(opts: {
  sha256?: (data: Uint8Array | string) => Promise<string>;
  storageFactory?: (dir: string) => ReaderCacheStorage;
  expoFileSystem?: typeof import('expo-file-system');
  availableDiskSpace?: () => number | null;
  retryDelaysMs?: readonly number[];
} | null): void {
  customSha256 = opts?.sha256 ?? null;
  customReaderCacheStorageFactory = opts?.storageFactory ?? null;
  customExpoFileSystem = opts?.expoFileSystem ?? null;
  customAvailableDiskSpace = opts?.availableDiskSpace ?? null;
  customRetryDelaysMs = opts?.retryDelaysMs ?? null;
}

export function getAvailableDiskSpace(): number | null {
  if (customAvailableDiskSpace) return customAvailableDiskSpace();
  if (Platform.OS === 'web') return null;
  try {
    const fs = customExpoFileSystem
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ?? (require('expo-file-system') as typeof import('expo-file-system'));
    const free = fs.Paths?.availableDiskSpace;
    return typeof free === 'number' && Number.isFinite(free) && free >= 0 ? free : null;
  } catch {
    return null;
  }
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  if (customSha256) return customSha256(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const raw = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const buf = await globalThis.crypto.subtle.digest('SHA-256', raw as BufferSource);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ExpoCrypto = require('expo-crypto') as typeof import('expo-crypto');
  if (typeof data === 'string') {
    return ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data);
  }
  const buf = await ExpoCrypto.digest(
    ExpoCrypto.CryptoDigestAlgorithm.SHA256,
    data as BufferSource,
  );
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class ReaderCacheScope {
  readonly server: string;
  readonly device: string;
  readonly pkg: string;
  readonly session: string;
  readonly role: string;
  readonly generation: number;
  readonly revision: string;

  constructor(params: {
    server: string;
    device: string;
    pkg: string;
    session: string;
    role: string;
    generation: number;
    revision?: string;
  }) {
    this.server = params.server;
    this.device = params.device;
    this.pkg = params.pkg;
    this.session = params.session;
    this.role = params.role;
    this.generation = params.generation;
    this.revision = params.revision ?? '';
  }

  static normalizeServer(value: string): string {
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return value;
      return `${url.origin}/`;
    } catch {
      return value;
    }
  }

  get authorityIdentity(): string {
    return JSON.stringify([
      ReaderCacheScope.normalizeServer(this.server),
      this.device,
      this.pkg,
      this.session,
      this.role,
      this.generation,
    ]);
  }

  get identity(): string {
    return JSON.stringify([this.authorityIdentity, this.revision]);
  }

  withRevision(value: string): ReaderCacheScope {
    return new ReaderCacheScope({
      server: this.server,
      device: this.device,
      pkg: this.pkg,
      session: this.session,
      role: this.role,
      generation: this.generation,
      revision: value,
    });
  }

  key(path: string): Promise<string> {
    return sha256Hex(JSON.stringify([this.identity, path]));
  }
}

export class MemoryReaderCacheStorage implements ReaderCacheStorage {
  private readonly records = new Map<string, ReaderCacheRecord>();

  async read(key: string): Promise<ReaderCacheRecord | null> {
    const rec = this.records.get(key);
    if (!rec) return null;
    return { bytes: new Uint8Array(rec.bytes), digest: rec.digest };
  }

  async write(key: string, bytes: Uint8Array, digest: string): Promise<void> {
    this.records.set(key, { bytes: new Uint8Array(bytes), digest });
  }

  async remove(key: string): Promise<void> {
    this.records.delete(key);
  }

  async clearAll(): Promise<void> { this.records.clear(); }

  fileUrl(): string | null {
    return null;
  }
}

export class ExpoFileReaderCacheStorage implements ReaderCacheStorage {
  readonly preferFileUrlOnly = true;
  private dirUri: string | null = null;
  private opening: Promise<string> | null = null;

  constructor(private readonly fixedDirectory: string | null = null) {}

  private get fsMod() {
    if (customExpoFileSystem) return customExpoFileSystem;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as typeof import('expo-file-system');
  }

  private async openDir(): Promise<string> {
    if (this.dirUri) return this.dirUri;
    if (!this.opening) {
      this.opening = (async () => {
        const { Directory, Paths } = this.fsMod;
        const dir = this.fixedDirectory
          ? new Directory(this.fixedDirectory)
          : new Directory(Paths.document, 'LocalDmReaderCache');
        if (!dir.exists) {
          dir.create({ intermediates: true, idempotent: true });
        }
        this.dirUri = dir.uri;
        return dir.uri;
      })();
    }
    return this.opening;
  }

  async read(key: string): Promise<ReaderCacheRecord | null> {
    const uri = await this.openDir();
    const { File } = this.fsMod;
    const binFile = new File(uri, `${key}.bin`);
    const shaFile = new File(uri, `${key}.sha256`);
    if (!binFile.exists || !shaFile.exists) return null;
    const [bytes, digest] = await Promise.all([binFile.bytes(), shaFile.text()]);
    return { bytes: new Uint8Array(bytes), digest };
  }

  async write(key: string, bytes: Uint8Array, digest: string): Promise<void> {
    const uri = await this.openDir();
    const { File } = this.fsMod;
    const binFile = new File(uri, `${key}.bin`);
    const shaFile = new File(uri, `${key}.sha256`);
    const stamp = `${key}.${Date.now()}.part`;
    const partBin = new File(uri, stamp);
    const partSha = new File(uri, `${stamp}.sha`);
    let binMoved = false;
    let shaMoved = false;
    try {
      partBin.create({ overwrite: true });
      await partBin.write(bytes);
      partSha.create({ overwrite: true });
      await partSha.write(digest);
      if (binFile.exists) binFile.delete();
      await partBin.move(binFile);
      binMoved = true;
      if (shaFile.exists) shaFile.delete();
      await partSha.move(shaFile);
      shaMoved = true;
    } finally {
      if (!binMoved && partBin.exists) {
        try {
          partBin.delete();
        } catch {
          // ignore
        }
      }
      if (!shaMoved && partSha.exists) {
        try {
          partSha.delete();
        } catch {
          // ignore
        }
      }
    }
  }

  async remove(key: string): Promise<void> {
    const uri = await this.openDir();
    const { File } = this.fsMod;
    for (const suffix of ['bin', 'sha256']) {
      const f = new File(uri, `${key}.${suffix}`);
      if (f.exists) {
        try {
          f.delete();
        } catch {
          // ignore
        }
      }
    }
  }

  async clearAll(): Promise<void> {
    const uri = await this.openDir();
    const dir = new this.fsMod.Directory(uri);
    if (dir.exists) dir.delete();
    this.dirUri = null;
    this.opening = null;
  }

  fileUrl(key: string): string | null {
    if (!this.dirUri) return null;
    const { File } = this.fsMod;
    return new File(this.dirUri, `${key}.bin`).uri;
  }
}

export function createReaderCacheStorage(fixedDirectory?: string | null): ReaderCacheStorage {
  if (fixedDirectory && customReaderCacheStorageFactory) {
    return customReaderCacheStorageFactory(fixedDirectory);
  }
  if (Platform.OS === 'web' || (!fixedDirectory && typeof process !== 'undefined' && process.env?.JEST_WORKER_ID != null)) {
    return new MemoryReaderCacheStorage();
  }
  return new ExpoFileReaderCacheStorage(fixedDirectory ?? null);
}

/**
 * 离线阅读缓存：只加载明确授权的资源，持久化原始字节与 SHA-256 摘要，读取时重新校验。
 */
export class OfflineReaderCache {
  private readonly store: ReaderCacheStorage;
  private _maxBytes: number;
  private scope: ReaderCacheScope | null = null;
  private allowed = new Set<string>();
  private readonly verifiedSizes = new Map<string, number>();
  private readonly verifiedBytes = new Map<string, Uint8Array>();
  private readonly resolvedKeys = new Map<string, string>();
  private epoch = 0;
  private _busy = false;
  lastError: string | null = null;
  private snapshotOperations: Promise<void> = Promise.resolve();
  private resourceOperations: Promise<void> = Promise.resolve();
  private activeRetryCancel: (() => void) | null = null;

  private recordVerified(path: string, bytes: Uint8Array): void {
    this.verifiedSizes.set(path, bytes.length);
    if (this.store.preferFileUrlOnly) {
      this.verifiedBytes.delete(path);
    } else {
      this.verifiedBytes.set(path, bytes);
    }
  }

  constructor(options?: { storage?: ReaderCacheStorage; directory?: string | null; maxBytes?: number }) {
    this.store = options?.storage ?? createReaderCacheStorage(options?.directory);
    this._maxBytes = options?.maxBytes ?? Number.POSITIVE_INFINITY;
  }

  get maxBytes(): number {
    return this._maxBytes;
  }

  setMaxBytes(limit: number): void {
    this._maxBytes = Number.isFinite(limit) && limit > 0 ? limit : Number.POSITIVE_INFINITY;
  }

  /** 仅用于网页排版演示注入各类缓存进度状态，不写入本地磁盘。 */
  seedShowcase(
    allowedPaths: string[],
    readyCount: number,
    bytesPerItem: number,
    options?: { busy?: boolean; error?: string | null },
  ): void {
    this.allowed = new Set(allowedPaths);
    this.verifiedSizes.clear();
    this.verifiedBytes.clear();
    const size = Math.max(1, bytesPerItem);
    const dummy = this.store.preferFileUrlOnly ? null : new Uint8Array(size);
    allowedPaths.slice(0, Math.max(0, readyCount)).forEach((p) => {
      this.verifiedSizes.set(p, size);
      if (dummy) this.verifiedBytes.set(p, dummy);
    });
    this._busy = options?.busy ?? false;
    this.lastError = options?.error ?? null;
  }

  static at(directory: string, maxBytes = Number.POSITIVE_INFINITY): OfflineReaderCache {
    return new OfflineReaderCache({ directory, maxBytes });
  }

  private snapshotKey(server: string, device: string): Promise<string> {
    return sha256Hex(
      JSON.stringify(['authorization', ReaderCacheScope.normalizeServer(server), device]),
    );
  }

  saveSnapshot(
    server: string,
    device: string,
    snapshot: Record<string, unknown>,
    stillAuthorized: () => boolean,
  ): Promise<void> {
    const operation = this.snapshotOperations.then(async () => {
      if (!stillAuthorized()) return;
      const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
      const digest = await sha256Hex(bytes);
      const key = await this.snapshotKey(server, device);
      await this.store.write(key, bytes, digest);
    });
    this.snapshotOperations = operation.then(
      () => {},
      () => {},
    );
    return operation;
  }

  async readSnapshot(server: string, device: string): Promise<Record<string, unknown> | null> {
    await this.snapshotOperations;
    const key = await this.snapshotKey(server, device);
    const record = await this.store.read(key);
    if (!record) return null;
    const actualDigest = await sha256Hex(record.bytes);
    if (actualDigest !== record.digest) return null;
    const decoded = JSON.parse(new TextDecoder('utf-8').decode(record.bytes));
    return decoded && typeof decoded === 'object' && !Array.isArray(decoded)
      ? (decoded as Record<string, unknown>)
      : null;
  }

  forgetSnapshot(server: string, device: string): Promise<void> {
    const operation = this.snapshotOperations.then(async () => {
      const key = await this.snapshotKey(server, device);
      await this.store.remove(key);
    });
    this.snapshotOperations = operation.then(
      () => {},
      () => {},
    );
    return operation;
  }

  get busy(): boolean {
    return this._busy;
  }

  get total(): number {
    return this.allowed.size;
  }

  get ready(): number {
    return this.verifiedSizes.size;
  }

  get missing(): number {
    return this.total - this.ready;
  }

  get complete(): boolean {
    return this.total > 0 && this.missing === 0;
  }

  get usedBytes(): number {
    let sum = 0;
    for (const size of this.verifiedSizes.values()) {
      sum += size;
    }
    return sum;
  }

  get authorizedPaths(): ReadonlySet<string> { return this.allowed; }
  get readyPaths(): ReadonlySet<string> { return new Set(this.verifiedSizes.keys()); }

  has(path: string): boolean {
    return this.allowed.has(path) && this.verifiedSizes.has(path);
  }

  byteSize(path: string): number | null {
    if (!this.has(path)) return null;
    return this.verifiedSizes.get(path) ?? null;
  }

  bytes(path: string): Uint8Array | null {
    if (!this.has(path)) return null;
    const b = this.verifiedBytes.get(path);
    return b ? new Uint8Array(b) : null;
  }

  dataUri(path: string): string | null {
    const b = this.bytes(path);
    if (!b) return null;
    let binary = '';
    for (let i = 0; i < b.length; i++) {
      binary += String.fromCharCode(b[i]!);
    }
    const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(b).toString('base64');
    return `data:image/jpeg;base64,${b64}`;
  }

  fileUrl(path: string): string | null {
    if (!this.has(path)) return null;
    const hashedKey = this.resolvedKeys.get(path);
    if (!hashedKey) return null;
    return this.store.fileUrl(hashedKey);
  }

  async activate(
    scope: ReaderCacheScope,
    allowed: Set<string>,
    options?: { reuse?: boolean },
  ): Promise<void> {
    const reuse = options?.reuse ?? true;
    const epoch = ++this.epoch;
    const sameScope = this.scope !== null && this.scope.identity === scope.identity;
    this.scope = scope;
    this.allowed = new Set(allowed);
    if (!reuse || !sameScope) {
      this.verifiedSizes.clear();
      this.verifiedBytes.clear();
      this.resolvedKeys.clear();
    } else {
      for (const existingPath of Array.from(this.verifiedSizes.keys())) {
        if (!this.allowed.has(existingPath)) {
          this.verifiedSizes.delete(existingPath);
          this.verifiedBytes.delete(existingPath);
          this.resolvedKeys.delete(existingPath);
        }
      }
      for (const existingPath of Array.from(this.resolvedKeys.keys())) {
        if (!this.allowed.has(existingPath)) {
          this.resolvedKeys.delete(existingPath);
        }
      }
    }
    this._busy = false;
    this.lastError = null;
    if (!reuse) return;
    this._busy = true;
    try {
      await this.resourceOperations;
      if (epoch !== this.epoch) return;
      for (const path of this.allowed) {
        if (sameScope && this.verifiedSizes.has(path) && this.resolvedKeys.has(path)) {
          continue;
        }
        try {
          const hashedKey = await scope.key(path);
          if (epoch !== this.epoch) return;
          this.resolvedKeys.set(path, hashedKey);
          const record = await this.store.read(hashedKey);
          if (epoch !== this.epoch) return;
          if (
            record &&
            record.bytes.length > 0 &&
            (await sha256Hex(record.bytes)) === record.digest &&
            this.usedBytes + record.bytes.length <= this.maxBytes
          ) {
            if (epoch !== this.epoch) return;
            this.recordVerified(path, record.bytes);
          }
        } catch {
          if (epoch !== this.epoch) return;
          this.lastError = '离线缓存读取失败，请重新准备。';
        }
      }
    } finally {
      if (epoch === this.epoch) {
        this._busy = false;
      }
    }
  }

  async removePaths(scope: ReaderCacheScope, paths: Iterable<string>): Promise<void> {
    const pathList = Array.from(paths);
    if (this.scope?.identity === scope.identity) {
      for (const path of pathList) {
        this.verifiedSizes.delete(path);
        this.verifiedBytes.delete(path);
        this.resolvedKeys.delete(path);
      }
    }
    const operation = this.resourceOperations.then(async () => {
      for (const path of pathList) await this.store.remove(await scope.key(path));
    });
    this.resourceOperations = operation.then(() => {}, () => {});
    await operation;
  }

  async recheck(): Promise<void> {
    const scope = this.scope;
    if (!scope || this.busy) return;
    const epoch = this.epoch;
    const allowed = new Set(this.allowed);
    await this.resourceOperations;
    if (epoch !== this.epoch || scope !== this.scope) return;
    await this.activate(scope, allowed);
  }

  invalidate(): void {
    ++this.epoch;
    this.activeRetryCancel?.();
    this.scope = null;
    this.allowed = new Set();
    this.verifiedSizes.clear();
    this.verifiedBytes.clear();
    this.resolvedKeys.clear();
    this._busy = false;
    this.lastError = null;
  }

  cancel(): void {
    ++this.epoch;
    this.activeRetryCancel?.();
    this._busy = false;
  }

  async prepare(
    fetchBytes: (path: string) => Promise<Uint8Array | null>,
    options?: { onProgress?: () => void; concurrency?: number },
  ): Promise<void> {
    const scope = this.scope;
    if (!scope || this._busy) return;
    const epoch = ++this.epoch;
    const paths = Array.from(this.allowed);
    const concurrency = Math.max(1, Math.min(4, Math.trunc(options?.concurrency ?? 2)));
    this._busy = true;
    this.lastError = null;
    let lastProgressAt = 0;
    let cursor = 0;
    let quotaExceeded = false;

    const processPath = async (path: string): Promise<void> => {
      if (epoch !== this.epoch || quotaExceeded) return;
      if (this.has(path)) return;
      let data: Uint8Array | null = null;
      let fetchError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (epoch !== this.epoch || quotaExceeded) return;
        try {
          data = await fetchBytes(path);
          fetchError = null;
          break;
        } catch (err) {
          fetchError = err;
          if (attempt < 2) {
            const delayMs = customRetryDelaysMs?.[attempt] ?? (attempt === 0 ? 500 : 1500);
            await new Promise<void>((resolve) => {
              const cancelSleep = () => {
                clearTimeout(timer);
                if (this.activeRetryCancel === cancelSleep) this.activeRetryCancel = null;
                resolve();
              };
              const timer = setTimeout(cancelSleep, delayMs);
              this.activeRetryCancel = cancelSleep;
            });
          }
        }
      }
      if (fetchError !== null) {
        if (epoch !== this.epoch) return;
        const detail = fetchError instanceof Error ? fetchError.message.trim() : String(fetchError);
        this.lastError = detail
          ? `资源下载失败（${path}）：${detail}`
          : `资源下载失败（${path}），请重试。`;
        return;
      }
      try {
        if (epoch !== this.epoch || quotaExceeded) return;
        if (!data || data.length === 0) {
          this.lastError = '部分资源未下载成功，可以重试。';
          return;
        }
        const digest = await sha256Hex(data);
        const hashedKey = await scope.key(path);
        if (epoch !== this.epoch || quotaExceeded) return;
        const writeOp = this.resourceOperations.then(async () => {
          if (epoch !== this.epoch || quotaExceeded) return;
          if (this.usedBytes + data!.length > this._maxBytes) {
            this.lastError = '当前离线缓存配额不足，请清理后重试。';
            quotaExceeded = true;
            return;
          }
          this.resolvedKeys.set(path, hashedKey);
          await this.store.write(hashedKey, data!, digest);
          if (epoch === this.epoch) {
            this.recordVerified(path, data!);
          }
        });
        this.resourceOperations = writeOp.then(
          () => {},
          () => {},
        );
        await writeOp;
      } catch (err) {
        if (epoch !== this.epoch) return;
        const detail = err instanceof Error ? err.message.trim() : String(err);
        this.lastError = detail
          ? `离线资源写入失败（${path}）：${detail}`
          : '离线资源写入失败，请检查存储空间或重试。';
      } finally {
        if (epoch === this.epoch) {
          const now = Date.now();
          if (now - lastProgressAt >= 150) {
            lastProgressAt = now;
            options?.onProgress?.();
          }
        }
      }
    };

    try {
      const workerCount = Math.min(concurrency, Math.max(1, paths.length));
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < paths.length && epoch === this.epoch && !quotaExceeded) {
            const nextPath = paths[cursor++];
            if (nextPath !== undefined) {
              await processPath(nextPath);
            }
          }
        }),
      );
    } finally {
      if (epoch === this.epoch) {
        this._busy = false;
        options?.onProgress?.();
      }
    }
  }

  async clear(): Promise<void> {
    this.cancel();
    this.verifiedSizes.clear();
    this.verifiedBytes.clear();
    this.resolvedKeys.clear();
    this.lastError = null;
    const cleanup = Promise.all([this.resourceOperations, this.snapshotOperations]).then(() => this.store.clearAll());
    this.resourceOperations = cleanup.then(() => {}, () => {});
    this.snapshotOperations = cleanup.then(() => {}, () => {});
    try {
      await cleanup;
    } catch {
      this.lastError = '部分离线文件未能清理。';
    }
  }
}
