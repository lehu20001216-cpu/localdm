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
  /** 占多少字节；没有就是 0。不提供的存储不参与「清掉旧剧本」。 */
  size?(key: string): Promise<number>;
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

/**
 * 离线文件的键：只由「路径 + 内容版本」决定。
 *
 * 版本由电脑端按「原件哈希 + 输出规格」算出，所以电脑重启、换一局、换地址、
 * 重新开局都不会把已经下好的文件变成读不到的另一份。
 */
export const READER_ENTRY_SCHEME = 'reader-entry-v1';

export function readerEntryKey(path: string, version: string): Promise<string> {
  return sha256Hex(JSON.stringify([READER_ENTRY_SCHEME, path, version]));
}

/** 缓存目录里维护一份「路径 -> 版本」索引，用来认出并删掉被换掉版本的旧文件。 */
const READER_INDEX_KEY_SOURCE = 'reader-entry-index-v1';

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
      const attempt: Promise<string> = (async () => {
        const { Directory, Paths } = this.fsMod;
        const dir = this.fixedDirectory
          ? new Directory(this.fixedDirectory)
          : new Directory(Paths.document, 'LocalDmReaderCache');
        if (!dir.exists) {
          dir.create({ intermediates: true, idempotent: true });
        }
        this.dirUri = dir.uri;
        return dir.uri;
      })().catch((err) => {
        if (this.opening === attempt) {
          this.opening = null;
        }
        throw err;
      });
      this.opening = attempt;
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

  private writeNonce = 0;

  async write(key: string, bytes: Uint8Array, digest: string): Promise<void> {
    const uri = await this.openDir();
    const { File } = this.fsMod;
    const binFile = new File(uri, `${key}.bin`);
    const shaFile = new File(uri, `${key}.sha256`);
    const stamp = `${key}.${Date.now()}.${++this.writeNonce}.part`;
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

  async size(key: string): Promise<number> {
    const uri = await this.openDir();
    const file = new this.fsMod.File(uri, `${key}.bin`);
    return file.exists ? file.size ?? 0 : 0;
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
  private static readonly ACTIVATE_CONCURRENCY = 4;
  private static readonly INDEX_FLUSH_BATCH_SIZE = 25;
  private readonly store: ReaderCacheStorage;
  private _maxBytes: number;
  private scope: ReaderCacheScope | null = null;
  private allowed = new Set<string>();
  private readonly verifiedSizes = new Map<string, number>();
  private readonly verifiedBytes = new Map<string, Uint8Array>();
  private readonly publicEntrySizes = new Map<string, number>();
  private readonly resolvedKeys = new Map<string, string>();
  private epoch = 0;
  private clearEpoch = 0;
  private _busy = false;
  lastError: string | null = null;
  private snapshotOperations: Promise<void> = Promise.resolve();
  private resourceOperations: Promise<void> = Promise.resolve();
  private readonly activeWrites = new Set<Promise<void>>();
  private readonly activeRetryCancels = new Set<() => void>();

  private trackWrite<T>(operation: Promise<T>): Promise<T> {
    const tracked = operation.then(() => {}, () => {});
    this.activeWrites.add(tracked);
    void tracked.finally(() => {
      this.activeWrites.delete(tracked);
    });
    return operation;
  }

  private async drainActiveWrites(): Promise<void> {
    while (this.activeWrites.size > 0) {
      await Promise.allSettled(Array.from(this.activeWrites));
    }
  }

  private async drainWrites(): Promise<void> {
    await this.drainActiveWrites();
    await this.resourceOperations;
    await this.drainActiveWrites();
  }
  /** 当前清单里每条路径的版本；读取和写入都以它决定键。 */
  private readonly versions = new Map<string, string>();
  /** 本地目录里已经存过的「路径 -> 版本」，用来认出并删掉被换掉的旧文件。 */
  private indexed: Map<string, string> = new Map();
  private formatReady: Promise<void> | null = null;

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

  private cancelActiveRetries(): void {
    const cancels = Array.from(this.activeRetryCancels);
    this.activeRetryCancels.clear();
    for (const cancel of cancels) {
      cancel();
    }
  }

  /**
   * 第一次使用新格式时清掉旧目录：旧键里含地址、局、代次和随机版本号，升级后永远对不上。
   * 手写笔迹存在别处，不受影响。
   */
  private ensureFormat(): Promise<void> {
    if (!this.formatReady) {
      const attempt: Promise<void> = (async () => {
        const key = await sha256Hex(READER_INDEX_KEY_SOURCE);
        const record = await this.store.read(key);
        if (!record || (await sha256Hex(record.bytes)) !== record.digest) {
          if (!record) await this.store.clearAll();
          this.indexed = new Map();
          await this.saveIndex();
          return;
        }
        this.indexed = OfflineReaderCache.decodeIndex(record.bytes);
      })().catch((err) => {
        if (this.formatReady === attempt) {
          this.formatReady = null;
        }
        throw err;
      });
      this.formatReady = attempt;
    }
    return this.formatReady;
  }

  private static decodeIndex(bytes: Uint8Array): Map<string, string> {
    const map = new Map<string, string>();
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as Record<string, unknown>;
      const entries = parsed?.entries;
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return map;
      for (const [path, version] of Object.entries(entries as Record<string, unknown>)) {
        if (typeof version === 'string') map.set(path, version);
      }
    } catch {
      // 索引坏了就当没存过：后面的读取会重新校验每个文件。
    }
    return map;
  }

  private async saveIndex(): Promise<void> {
    const key = await sha256Hex(READER_INDEX_KEY_SOURCE);
    const entries: Record<string, string> = {};
    for (const [path, version] of this.indexed) entries[path] = version;
    const bytes = new TextEncoder().encode(JSON.stringify({ scheme: READER_ENTRY_SCHEME, entries }));
    await this.store.write(key, bytes, await sha256Hex(bytes));
  }

  // 各角色共用页 URL，只替换本角色的旧版本。其余材料整本共享。
  private indexSlot(path: string, scope: ReaderCacheScope): string {
    return path.startsWith('/tablet/role/') ? JSON.stringify([scope.role, path]) : path;
  }

  private versionOf(path: string): string {
    return this.versions.get(path) ?? '';
  }

  private snapshotKey(_server: string, device: string): Promise<string> {
    return sha256Hex(
      JSON.stringify(['authorization-v2', device]),
    );
  }

  saveSnapshot(
    server: string,
    device: string,
    snapshot: Record<string, unknown>,
    stillAuthorized: () => boolean,
  ): Promise<void> {
    const operation = this.snapshotOperations.then(async () => {
      await this.ensureFormat();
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
    await this.ensureFormat();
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

  private get unverifiedPublicBytes(): number {
    let sum = 0;
    for (const [path, size] of this.publicEntrySizes) {
      if (!this.verifiedSizes.has(path)) {
        sum += size;
      }
    }
    return sum;
  }

  get usedBytes(): number {
    let sum = 0;
    for (const size of this.verifiedSizes.values()) {
      sum += size;
    }
    return sum + this.unverifiedPublicBytes;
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
    options?: { reuse?: boolean; versions?: ReadonlyMap<string, string> },
  ): Promise<void> {
    const reuse = options?.reuse ?? true;
    const epoch = ++this.epoch;
    this.cancelActiveRetries();
    const previousVersions = new Map(this.versions);
    this.scope = scope;
    this.allowed = new Set(allowed);
    this.versions.clear();
    for (const path of this.allowed) {
      this.versions.set(path, options?.versions?.get(path) ?? scope.identity);
    }
    const unchanged = (path: string): boolean =>
      this.allowed.has(path) && previousVersions.get(path) === this.versions.get(path);
    if (!reuse) {
      this.verifiedSizes.clear();
      this.verifiedBytes.clear();
      this.resolvedKeys.clear();
    } else {
      for (const existingPath of Array.from(this.verifiedSizes.keys())) {
        if (!unchanged(existingPath)) {
          this.verifiedSizes.delete(existingPath);
          this.verifiedBytes.delete(existingPath);
          this.resolvedKeys.delete(existingPath);
        }
      }
      for (const existingPath of Array.from(this.resolvedKeys.keys())) {
        if (!unchanged(existingPath)) {
          this.resolvedKeys.delete(existingPath);
        }
      }
    }
    this._busy = false;
    this.lastError = null;
    if (!reuse) return;
    this._busy = true;
    try {
      await this.ensureFormat();
      await this.drainWrites();
      if (epoch !== this.epoch) return;
      const pendingPaths: string[] = [];
      for (const path of this.allowed) {
        if (!(this.verifiedSizes.has(path) && this.resolvedKeys.has(path))) {
          pendingPaths.push(path);
        }
      }
      if (pendingPaths.length === 0) return;

      let cursor = 0;
      const workerCount = Math.min(OfflineReaderCache.ACTIVATE_CONCURRENCY, pendingPaths.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < pendingPaths.length && epoch === this.epoch) {
            const path = pendingPaths[cursor++];
            if (path === undefined) continue;
            try {
              const hashedKey = await readerEntryKey(path, this.versionOf(path));
              if (epoch !== this.epoch) return;
              this.resolvedKeys.set(path, hashedKey);
              const record = await this.store.read(hashedKey);
              if (epoch !== this.epoch) return;
              if (!record || record.bytes.length === 0) continue;
              const actualDigest = await sha256Hex(record.bytes);
              if (epoch !== this.epoch) return;
              if (actualDigest === record.digest && this.usedBytes + record.bytes.length <= this.maxBytes) {
                this.recordVerified(path, record.bytes);
              }
            } catch {
              if (epoch !== this.epoch) return;
              this.lastError = '离线缓存读取失败，请重新准备。';
            }
          }
        }),
      );
    } finally {
      if (epoch === this.epoch) {
        this._busy = false;
      }
    }
  }

  /** 删掉这些路径当前版本的文件（重新下载前用；新文件下好之前不动旧版本）。 */
  async removePaths(scope: ReaderCacheScope, paths: Iterable<string>): Promise<void> {
    const pathList = Array.from(paths);
    for (const path of pathList) {
      this.verifiedSizes.delete(path);
      this.verifiedBytes.delete(path);
      this.resolvedKeys.delete(path);
    }
    const entries: Array<[string, string]> = pathList.map((path) => [path, this.versionOf(path)]);
    const operation = this.resourceOperations.then(async () => {
      await this.drainActiveWrites();
      for (const [path, version] of entries) {
        await this.store.remove(await readerEntryKey(path, version));
        this.indexed.delete(this.indexSlot(path, scope));
      }
      await this.saveIndex();
    });
    this.resourceOperations = operation.then(() => {}, () => {});
    await operation;
  }

  /** 存着但这一局用不到的：以前的剧本、别的角色的本。 */
  private async staleSlots(): Promise<[slot: string, key: string][]> {
    const { scope } = this;
    if (!scope) return [];
    await this.ensureFormat();
    const keep = new Set(Array.from(this.allowed, (path) => this.indexSlot(path, scope)));
    return Promise.all(Array.from(this.indexed).filter(([slot]) => !keep.has(slot)).map(async ([slot, version]): Promise<[string, string]> =>
      [slot, await readerEntryKey(slot.startsWith('[') ? (JSON.parse(slot) as [string, string])[1] : slot, version)]));
  }

  /** 清掉旧剧本能腾出多少字节。 */
  async staleBytes(): Promise<number> {
    if (!this.store.size) return 0;
    const live = await this.liveKeys();
    let total = 0;
    for (const key of new Set((await this.staleSlots()).map(([, key]) => key))) if (!live.has(key)) total += await this.store.size(key);
    return total;
  }

  /** 只删旧剧本的文件，这一局的和手写的字都不动。 */
  async removeStale(): Promise<void> {
    const operation = this.resourceOperations.then(async () => {
      await this.drainActiveWrites();
      const live = await this.liveKeys();
      for (const [slot, key] of await this.staleSlots()) {
        if (!live.has(key)) await this.store.remove(key);
        this.indexed.delete(slot);
      }
      await this.saveIndex();
    });
    this.resourceOperations = operation.then(() => {}, () => {});
    await operation;
  }

  // 两个角色的同一页可能正好是同一个文件，正在用的不能删
  private async liveKeys(): Promise<ReadonlySet<string>> {
    return new Set(await Promise.all(Array.from(this.allowed, (path) => readerEntryKey(path, this.versionOf(path)))));
  }

  async recheck(): Promise<void> {
    const scope = this.scope;
    if (!scope || this.busy) return;
    const epoch = this.epoch;
    const allowed = new Set(this.allowed);
    const versions = new Map(this.versions);
    await this.drainWrites();
    if (epoch !== this.epoch || scope !== this.scope) return;
    await this.activate(scope, allowed, { versions });
  }

  invalidate(): void {
    ++this.epoch;
    this.cancelActiveRetries();
    this.scope = null;
    this.allowed = new Set();
    this.versions.clear();
    this.verifiedSizes.clear();
    this.verifiedBytes.clear();
    this.resolvedKeys.clear();
    this._busy = false;
    this.lastError = null;
  }

  cancel(): void {
    ++this.epoch;
    this.cancelActiveRetries();
    this._busy = false;
  }

  async prepare(
    fetchBytes: (path: string) => Promise<Uint8Array | null>,
    options?: { onProgress?: () => void; concurrency?: number },
  ): Promise<void> {
    const scope = this.scope;
    if (!scope || this._busy) return;
    const epoch = ++this.epoch;
    const clearEpoch = this.clearEpoch;
    const paths = Array.from(this.allowed);
    const concurrency = Math.max(1, Math.min(4, Math.trunc(options?.concurrency ?? 2)));
    this._busy = true;
    this.lastError = null;
    let lastProgressAt = 0;
    let cursor = 0;
    let quotaExceeded = false;
    let reservedBytes = 0;
    let dirtyCount = 0;
    let pendingOldRemovals: Array<{ path: string; version: string }> = [];

    const flushIndexIfDirty = async (): Promise<void> => {
      if (dirtyCount === 0 && pendingOldRemovals.length === 0) return;
      const removals = pendingOldRemovals;
      pendingOldRemovals = [];
      dirtyCount = 0;
      const flushOp = this.resourceOperations.then(async () => {
        await this.saveIndex();
        for (const old of removals) {
          try {
            await this.store.remove(await readerEntryKey(old.path, old.version));
          } catch {
            // ignore old-version cleanup failure after durable index flush
          }
        }
      });
      this.resourceOperations = flushOp.then(
        () => {},
        () => {},
      );
      await flushOp;
    };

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
          if (epoch !== this.epoch || quotaExceeded) return;
          if (attempt < 2) {
            const delayMs = customRetryDelaysMs?.[attempt] ?? (attempt === 0 ? 500 : 1500);
            await new Promise<void>((resolve) => {
              const cancelSleep = () => {
                clearTimeout(timer);
                this.activeRetryCancels.delete(cancelSleep);
                resolve();
              };
              const timer = setTimeout(cancelSleep, delayMs);
              this.activeRetryCancels.add(cancelSleep);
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
        const version = this.versionOf(path);
        const hashedKey = await readerEntryKey(path, version);
        if (epoch !== this.epoch || quotaExceeded) return;
        if (this.usedBytes + reservedBytes + data.length > this._maxBytes) {
          this.lastError = '当前离线缓存配额不足，请清理后重试。';
          quotaExceeded = true;
          return;
        }
        reservedBytes += data.length;
        let released = false;
        const releaseReservation = () => {
          if (!released) {
            released = true;
            reservedBytes -= data!.length;
          }
        };
        try {
          await this.trackWrite(this.store.write(hashedKey, data, digest));
          if (epoch !== this.epoch) return;
          this.resolvedKeys.set(path, hashedKey);
          const slot = this.indexSlot(path, scope);
          const previous = this.indexed.get(slot);
          if (previous !== version) {
            this.indexed.set(slot, version);
            dirtyCount += 1;
            if (previous !== undefined) {
              pendingOldRemovals.push({ path, version: previous });
            }
          }
          releaseReservation();
          this.recordVerified(path, data);
          if (dirtyCount >= OfflineReaderCache.INDEX_FLUSH_BATCH_SIZE) {
            await flushIndexIfDirty();
          }
        } finally {
          releaseReservation();
        }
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
      await this.ensureFormat();
      await this.drainWrites();
      if (epoch !== this.epoch) return;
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
      await this.drainActiveWrites();
      if (clearEpoch === this.clearEpoch && (dirtyCount > 0 || pendingOldRemovals.length > 0)) {
        try {
          await flushIndexIfDirty();
        } catch (err) {
          if (epoch === this.epoch) {
            const detail = err instanceof Error ? err.message.trim() : String(err);
            this.lastError = detail
              ? `离线资源写入失败：${detail}`
              : '离线资源写入失败，请检查存储空间或重试。';
          }
        }
      }
      if (epoch === this.epoch) {
        this._busy = false;
        options?.onProgress?.();
      }
    }
  }

  /** 查询公开层预取条目是否已按「路径+版本」落盘（无需激活角色范围）。 */
  async hasStoredEntry(path: string, version: string): Promise<boolean> {
    try {
      const hashedKey = await readerEntryKey(path, version);
      return (await this.store.read(hashedKey)) !== null;
    } catch {
      return false;
    }
  }

  /** 将公开层预取字节按「路径+版本」写入同一内容寻址仓库，认领角色后 activate 可直接命中不再重下。 */
  async storePublicEntry(path: string, version: string, data: Uint8Array): Promise<boolean> {
    if (!data || data.length === 0 || path.startsWith('/tablet/role/')) return false;
    const clearEpoch = this.clearEpoch;
    try {
      await this.ensureFormat();
      await this.drainWrites();
      if (clearEpoch !== this.clearEpoch) return false;
      const currentPathSize = this.verifiedSizes.has(path) ? 0 : (this.publicEntrySizes.get(path) ?? 0);
      if (this.usedBytes - currentPathSize + data.length > this._maxBytes) {
        this.lastError = '当前离线缓存配额不足，请清理后重试。';
        return false;
      }
      const digest = await sha256Hex(data);
      const hashedKey = await readerEntryKey(path, version);
      await this.trackWrite(this.store.write(hashedKey, data, digest));
      if (clearEpoch !== this.clearEpoch) return false;
      this.publicEntrySizes.set(path, data.length);
      const previous = this.indexed.get(path);
      if (previous !== version) {
        this.indexed.set(path, version);
        const flushOp = this.resourceOperations.then(async () => {
          await this.saveIndex();
          if (previous !== undefined) {
            try {
              await this.store.remove(await readerEntryKey(path, previous));
            } catch {
              // ignore old-version cleanup failure after durable index flush
            }
          }
        });
        this.resourceOperations = flushOp.then(
          () => {},
          () => {},
        );
        await flushOp;
      }
      return true;
    } catch {
      return false;
    }
  }

  async clear(): Promise<void> {
    ++this.clearEpoch;
    this.cancel();
    this.verifiedSizes.clear();
    this.verifiedBytes.clear();
    this.publicEntrySizes.clear();
    this.resolvedKeys.clear();
    this.versions.clear();
    this.indexed = new Map();
    const pendingFormat = this.formatReady;
    this.formatReady = null;
    this.allowed = new Set();
    this.lastError = null;
    const cleanup = Promise.all([
      pendingFormat?.catch(() => {}),
      this.drainActiveWrites(),
      this.resourceOperations,
      this.snapshotOperations,
    ])
      .then(async () => {
        await this.drainActiveWrites();
        await this.store.clearAll();
      });
    this.resourceOperations = cleanup.then(() => {}, () => {});
    this.snapshotOperations = cleanup.then(() => {}, () => {});
    try {
      await cleanup;
    } catch {
      this.lastError = '部分离线文件未能清理。';
    }
  }
}
