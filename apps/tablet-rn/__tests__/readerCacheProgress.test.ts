import { describeLinkFailure, TabletApi } from '../src/data/api';
import { AppState } from '../src/data/appState';
import { isCardFaceVisible } from '../src/data/pageImages';
import {
  ExpoFileReaderCacheStorage,
  MemoryReaderCacheStorage,
  OfflineReaderCache,
  ReaderCacheScope,
  readerEntryKey,
  setReaderCacheTestAdapters,
  type ReaderCacheStorage,
} from '../src/data/offlineReaderCache';
import { estimateReaderCacheSeconds, formatCoarseEta, readerCacheProgress } from '../src/data/readerCacheProgress';

test('按资源类别统计已下载项', () => {
  const paths = ['/tablet/role/1', '/tablet/role/2', '/tablet/handbook/1', '/tablet/truth/1', '/tablet/cards/a/front'];
  expect(readerCacheProgress(paths, new Set([paths[0]!, paths[3]!]))).toEqual({
    role: { ready: 1, total: 2 }, handbook: { ready: 0, total: 1 },
    truth: { ready: 1, total: 1 }, cards: { ready: 0, total: 1 },
  });
});

test('根据已下载字节或平均大小估计剩余时间与粗档文案', () => {
  expect(estimateReaderCacheSeconds(4000, 2000, 0, 2, 5)).toBe(6);
  expect(estimateReaderCacheSeconds(4000, 2000, 5000, 2, 5)).toBe(6);
  expect(estimateReaderCacheSeconds(0, 0, 0, 0, 5)).toBeNull();
  expect(estimateReaderCacheSeconds(4000, 2000, 0, 2, 2)).toBeNull();
  expect(formatCoarseEta(null)).toBeNull();
  expect(formatCoarseEta(12)).toBe('还要不到 1 分钟');
  expect(formatCoarseEta(180)).toBe('还要几分钟');
  expect(formatCoarseEta(700)).toBe('还要十几分钟');
});

test('下载写盘后不再整块回读，避免拖垮心跳', async () => {
  let readCalls = 0;
  let writeCalls = 0;
  const store: ReaderCacheStorage = {
    async read(key) {
      if (key === imageKey) readCalls += 1;
      return null;
    },
    async write(key) {
      if (key === imageKey) writeCalls += 1;
    },
    async remove() {},
    async clearAll() {},
    fileUrl() {
      return null;
    },
  };
  const cache = new OfflineReaderCache({ storage: store });
  const scope = new ReaderCacheScope({
    server: 'http://127.0.0.1:5000',
    device: 'dev1',
    pkg: 'pkg1',
    session: 'sess1',
    role: 'role1',
    generation: 1,
  });
  const imageKey = await readerEntryKey('/tablet/cards/c1/front', scope.identity);
  await cache.activate(scope, new Set(['/tablet/cards/c1/front']));
  await cache.prepare(async () => new Uint8Array([1, 2, 3, 4]));
  expect(writeCalls).toBe(1);
  expect(readCalls).toBe(1); // 仅激活时检查本地缓存读 1 次，写盘后不再重复回读
  expect(cache.has('/tablet/cards/c1/front')).toBe(true);
});

test('imageBytes 遇到非 200 状态码抛出明确原因，describeLinkFailure 返回可读断因', async () => {
  const api = new TabletApi(
    'http://127.0.0.1:5000',
    'dev1',
    async () => ({
      status: 404,
      headers: { get: () => 'text/plain' },
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => 'not found',
    }),
    'sec1',
  );
  await expect(api.imageBytes('/tablet/cards/missing/front')).rejects.toThrow('HTTP 404');
  expect(describeLinkFailure('timeout', new Error('request timed out'))).toContain('连接电脑超时');
  expect(describeLinkFailure('refused', new Error('ECONNREFUSED'))).toContain('电脑端服务未开启或拒绝连接');
  expect(describeLinkFailure('unreachable', new Error('ENETUNREACH'))).toContain('同一 Wi-Fi');
});

test('单张资源下载失败不中断后续资源，仍继续存完其余项', async () => {
  const written: string[] = [];
  const store: ReaderCacheStorage = {
    async read() {
      return null;
    },
    async write(key) {
      written.push(key);
    },
    async remove() {},
    async clearAll() {},
    fileUrl() {
      return null;
    },
  };
  const cache = new OfflineReaderCache({ storage: store });
  const scope = new ReaderCacheScope({
    server: 'http://127.0.0.1:5000',
    device: 'dev1',
    pkg: 'pkg1',
    session: 'sess1',
    role: 'role1',
    generation: 1,
  });
  await cache.activate(scope, new Set(['/tablet/cards/bad/front', '/tablet/cards/good/front']));
  await cache.prepare(async (path) => {
    if (path.includes('/bad/')) {
      throw new Error('HTTP 404');
    }
    return new Uint8Array([9, 8, 7]);
  });
  const good = await readerEntryKey('/tablet/cards/good/front', scope.identity);
  const bad = await readerEntryKey('/tablet/cards/bad/front', scope.identity);
  expect(written.filter(key => key === good || key === bad)).toEqual([good]);
  expect(cache.has('/tablet/cards/good/front')).toBe(true);
  expect(cache.lastError).toContain('HTTP 404');
});

test('单面线索卡调用 recordCardView({ showBack: true }) 可正常翻面与合回', async () => {
  const state = new AppState();
  state.catalog = {
    ...state.catalog,
    cards: [
      {
        cardId: 'single-1',
        displayName: '单面线索',
        groupName: '地点',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: false,
      },
    ],
  };
  expect(state.cardView('single-1').showBack).toBe(false);
  await state.recordCardView('single-1', { showBack: true });
  expect(state.cardView('single-1').showBack).toBe(true);
  await state.recordCardView('single-1', { showBack: false });
  expect(state.cardView('single-1').showBack).toBe(false);
  state.dispose();
});

test('isCardFaceVisible 统一守卫单面卡未翻面遮罩', () => {
  expect(isCardFaceVisible({ hasBack: false }, false)).toBe(false);
  expect(isCardFaceVisible({ hasBack: false }, true)).toBe(true);
  expect(isCardFaceVisible({ hasBack: true }, false)).toBe(true);
  expect(isCardFaceVisible({ hasBack: true }, true)).toBe(true);
});

async function flushMicrotasks(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

test.each(['cancel', 'invalidate', 'clear', 'activate'] as const)(
  '4 个并发 worker 进入重试退避时，调用 %s 立即唤醒并清空全部定时器',
  async (action) => {
    jest.useFakeTimers();
    try {
      const store = new MemoryReaderCacheStorage();
      const cache = new OfflineReaderCache({ storage: store });
      const scope = new ReaderCacheScope({
        server: 'http://127.0.0.1:5000',
        device: 'dev1',
        pkg: 'pkg1',
        session: 'sess1',
        role: 'role1',
        generation: 1,
      });
      const paths = [
        '/tablet/cards/c1/front',
        '/tablet/cards/c2/front',
        '/tablet/cards/c3/front',
        '/tablet/cards/c4/front',
      ];
      await cache.activate(scope, new Set(paths));

      let fetchCalls = 0;
      let prepareSettled = false;
      const preparePromise = cache
        .prepare(
          async () => {
            fetchCalls += 1;
            throw new Error('network down');
          },
          { concurrency: 4 },
        )
        .then(() => {
          prepareSettled = true;
        });

      await flushMicrotasks();
      expect(fetchCalls).toBe(4);
      expect(jest.getTimerCount()).toBe(4);
      expect(prepareSettled).toBe(false);

      let followup: Promise<void> | undefined;
      if (action === 'cancel') {
        cache.cancel();
      } else if (action === 'invalidate') {
        cache.invalidate();
      } else if (action === 'clear') {
        followup = cache.clear();
      } else {
        const nextScope = new ReaderCacheScope({
          server: 'http://127.0.0.1:5000',
          device: 'dev1',
          pkg: 'pkg1',
          session: 'sess1',
          role: 'role2',
          generation: 2,
        });
        followup = cache.activate(nextScope, new Set(['/tablet/cards/c5/front']));
      }

      expect(jest.getTimerCount()).toBe(0);
      await preparePromise;
      if (followup) await followup;
      expect(prepareSettled).toBe(true);
      expect(fetchCalls).toBe(4);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
      setReaderCacheTestAdapters(null);
    }
  },
);

test.each(['read', 'write', 'remove'] as const)(
  'ExpoFileReaderCacheStorage.openDir 首次 %s 遇瞬态目录创建失败后可自愈重试',
  async (initialOp) => {
    const files = new Map<string, Uint8Array | string>();
    let dirExists = false;
    let createCalls = 0;
    class FakeFile {
      uri: string;
      constructor(...parts: string[]) {
        this.uri = parts.join('/');
      }
      get exists() {
        return files.has(this.uri);
      }
      create() {
        files.set(this.uri, new Uint8Array());
      }
      async write(data: Uint8Array | string) {
        files.set(this.uri, typeof data === 'string' ? data : new Uint8Array(data));
      }
      async bytes() {
        return files.get(this.uri) as Uint8Array;
      }
      async text() {
        return files.get(this.uri) as string;
      }
      delete() {
        files.delete(this.uri);
      }
      async move(destination: FakeFile) {
        files.set(destination.uri, files.get(this.uri)!);
        files.delete(this.uri);
        this.uri = destination.uri;
      }
    }
    class FlakyDirectory {
      uri: string;
      constructor(...parts: string[]) {
        this.uri = parts.join('/');
      }
      get exists() {
        return dirExists;
      }
      create() {
        createCalls += 1;
        if (createCalls === 1) {
          throw new Error('EACCES: transient disk error');
        }
        dirExists = true;
      }
      delete() {
        dirExists = false;
        files.clear();
      }
    }
    try {
      setReaderCacheTestAdapters({
        expoFileSystem: {
          Directory: FlakyDirectory,
          Paths: { document: '/fake-doc' },
          File: FakeFile,
        } as unknown as typeof import('expo-file-system'),
      });
      const storage = new ExpoFileReaderCacheStorage('/fake-cache');
      const payload = new Uint8Array([7, 8, 9]);

      if (initialOp === 'read') {
        await expect(storage.read('k1')).rejects.toThrow('transient disk error');
      } else if (initialOp === 'write') {
        await expect(storage.write('k1', payload, 'd1')).rejects.toThrow('transient disk error');
      } else {
        await expect(storage.remove('k1')).rejects.toThrow('transient disk error');
      }

      await storage.write('k1', payload, 'd1');
      const loaded = await storage.read('k1');
      expect(loaded?.bytes).toEqual(payload);
      expect(loaded?.digest).toBe('d1');
      await storage.remove('k1');
      expect(await storage.read('k1')).toBeNull();
      expect(createCalls).toBe(2);
    } finally {
      setReaderCacheTestAdapters(null);
    }
  },
);

test('OfflineReaderCache.ensureFormat 在 activate/saveSnapshot/readSnapshot 遇瞬态读取失败后可自愈', async () => {
  const makeFlakyStore = () => {
    const inner = new MemoryReaderCacheStorage();
    let failNextRead = true;
    const store: ReaderCacheStorage = {
      async read(key) {
        if (failNextRead) {
          failNextRead = false;
          throw new Error('transient index read error');
        }
        return inner.read(key);
      },
      write: (key, bytes, digest) => inner.write(key, bytes, digest),
      remove: (key) => inner.remove(key),
      clearAll: () => inner.clearAll(),
      fileUrl: () => null,
    };
    return store;
  };

  // 1) activate() recovery
  const activateCache = new OfflineReaderCache({ storage: makeFlakyStore() });
  const scope = new ReaderCacheScope({
    server: 'http://127.0.0.1:5000',
    device: 'dev1',
    pkg: 'pkg1',
    session: 'sess1',
    role: 'role1',
    generation: 1,
  });
  await expect(activateCache.activate(scope, new Set(['/tablet/cards/a/front']))).rejects.toThrow(
    'transient index read error',
  );
  await expect(activateCache.activate(scope, new Set(['/tablet/cards/a/front']))).resolves.toBeUndefined();
  await activateCache.prepare(async () => new Uint8Array([1, 2, 3]));
  expect(activateCache.has('/tablet/cards/a/front')).toBe(true);

  // 2) saveSnapshot() recovery
  const saveCache = new OfflineReaderCache({ storage: makeFlakyStore() });
  await expect(
    saveCache.saveSnapshot('http://127.0.0.1:5000', 'dev1', { version: 1 }, () => true),
  ).rejects.toThrow('transient index read error');
  await expect(
    saveCache.saveSnapshot('http://127.0.0.1:5000', 'dev1', { version: 2 }, () => true),
  ).resolves.toBeUndefined();
  expect(await saveCache.readSnapshot('http://127.0.0.1:5000', 'dev1')).toEqual({ version: 2 });

  // 3) readSnapshot() recovery
  const readCache = new OfflineReaderCache({ storage: makeFlakyStore() });
  await expect(readCache.readSnapshot('http://127.0.0.1:5000', 'dev1')).rejects.toThrow(
    'transient index read error',
  );
  expect(await readCache.readSnapshot('http://127.0.0.1:5000', 'dev1')).toBeNull();
});

test('OfflineReaderCache.ensureFormat 陈旧失败不会清空已被更新的初始化 Promise', async () => {
  const inner = new MemoryReaderCacheStorage();
  let rejectFirstRead!: (err: Error) => void;
  let resolveFirstReadStarted!: () => void;
  const firstReadStarted = new Promise<void>((resolve) => {
    resolveFirstReadStarted = resolve;
  });
  let indexReadCalls = 0;
  let firstCallPending = true;
  const store: ReaderCacheStorage = {
    async read(key) {
      indexReadCalls += 1;
      if (firstCallPending) {
        firstCallPending = false;
        return new Promise((_resolve, reject) => {
          rejectFirstRead = reject;
          resolveFirstReadStarted();
        });
      }
      return inner.read(key);
    },
    write: (key, bytes, digest) => inner.write(key, bytes, digest),
    remove: (key) => inner.remove(key),
    clearAll: () => inner.clearAll(),
    fileUrl: () => null,
  };

  const cache = new OfflineReaderCache({ storage: store });
  const staleRead = cache.readSnapshot('http://127.0.0.1:5000', 'dev1');
  await firstReadStarted;

  // clear() resets formatReady while staleRead's ensureFormat is still pending;
  // do not await clear() yet because clear() waits on pendingFormat.
  const clearPromise = cache.clear();
  // Start a newer ensureFormat() via readSnapshot() while staleRead is still in flight.
  const freshRead = cache.readSnapshot('http://127.0.0.1:5000', 'dev1');
  // Reject the stale attempt; it must not clear the newer formatReady promise.
  rejectFirstRead(new Error('stale format failure'));
  await expect(staleRead).rejects.toThrow('stale format failure');
  await clearPromise;
  await expect(freshRead).resolves.toBeNull();

  const readsBeforeSecondSnapshotRead = indexReadCalls;
  expect(await cache.readSnapshot('http://127.0.0.1:5000', 'dev1')).toBeNull();
  // Only 1 read for the snapshot record itself (not an extra index read from re-running ensureFormat).
  expect(indexReadCalls).toBe(readsBeforeSecondSnapshotRead + 1);
});
