import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import {
  ExpoFileReaderCacheStorage,
  OfflineReaderCache,
  ReaderCacheScope,
  setReaderCacheTestAdapters,
} from '../src/data/offlineReaderCache';
import { cardImageSource, pageImageSource } from '../src/data/pageImages';
import { NodeFsReaderCacheStorage, nodeSha256Hex } from './helpers/nodeStorage';

// These tests exercise persisted bytes and reconnect, not native image prefetch.
jest.mock('expo-image', () => ({ Image: {} }));

function res(body: unknown, status = 200, contentType = 'application/json', contentLength?: number): HttpResponseLike {
  if (body instanceof Uint8Array) {
    const len = contentLength ?? body.byteLength;
    return {
      status,
      headers: {
        get: (h) => {
          const k = h.toLowerCase();
          if (k === 'content-type') return contentType;
          if (k === 'content-length') return String(len);
          return null;
        },
      },
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
      text: async () => '',
    };
  }
  const text = JSON.stringify(body);
  return {
    status,
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text,
  };
}

describe('单路缓存、统一取图、动态上限与卡面状态同步', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-rn-cache-'));
    setReaderCacheTestAdapters({
      sha256: nodeSha256Hex,
      storageFactory: (dir) => new NodeFsReaderCacheStorage(dir),
      retryDelaysMs: [10, 20],
    });
  });

  afterEach(() => {
    setReaderCacheTestAdapters(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Expo 阅读缓存 move 后仍可读回刚写入的原始字节', async () => {
    const files = new Map<string, Uint8Array | string>();
    class FakeFile {
      uri: string;
      constructor(...parts: string[]) { this.uri = parts.join('/'); }
      get exists() { return files.has(this.uri); }
      create() { files.set(this.uri, new Uint8Array()); }
      async write(data: Uint8Array | string) { files.set(this.uri, typeof data === 'string' ? data : new Uint8Array(data)); }
      async bytes() { return files.get(this.uri) as Uint8Array; }
      async text() { return files.get(this.uri) as string; }
      delete() { files.delete(this.uri); }
      async move(destination: FakeFile) {
        files.set(destination.uri, files.get(this.uri)!);
        files.delete(this.uri);
        this.uri = destination.uri;
      }
    }
    const storage = new ExpoFileReaderCacheStorage(tmpDir);
    setReaderCacheTestAdapters({
      expoFileSystem: {
        Directory: class { uri = tmpDir; exists = true; create() {} delete() { files.clear(); } },
        Paths: { document: tmpDir },
        File: FakeFile,
      } as unknown as typeof import('expo-file-system'),
    });
    const expected = new Uint8Array([0, 1, 2, 127, 255]);
    await storage.write('fixture', expected, 'digest');
    const actual = await storage.read('fixture');
    expect(actual?.bytes).toEqual(expected);

    // 原生 ExpoFileReaderCacheStorage 走 fileUrl 直读：校验通过后不在 JS 堆常驻图片原始字节。
    const cache = new OfflineReaderCache({ storage });
    const scope = new ReaderCacheScope({ server: 'http://pc/', device: 'd', pkg: 'p', session: 's', role: 'r', generation: 1 });
    const page = '/tablet/role/source/1';
    await cache.activate(scope, new Set([page]));
    await cache.prepare(async () => expected);
    expect(cache.has(page)).toBe(true);
    expect(cache.byteSize(page)).toBe(expected.length);
    expect(cache.usedBytes).toBe(expected.length);
    expect(cache.fileUrl(page)).not.toBeNull();
    expect(cache.bytes(page)).toBeNull();
  });

  test('同一局短暂断线重连不清空本地缓存也不触发多余全盘重扫，并自动续传未下完资源', async () => {
    let readCount = 0;
    const inner = new NodeFsReaderCacheStorage(tmpDir);
    const countingStorage = {
      preferFileUrlOnly: true,
      async read(key: string) {
        readCount += 1;
        return inner.read(key);
      },
      write: (key: string, bytes: Uint8Array, digest: string) => inner.write(key, bytes, digest),
      remove: (key: string) => inner.remove(key),
      clearAll: () => inner.clearAll(),
      fileUrl: (key: string) => inner.fileUrl(key),
    };

    let offline = false;
    let failSecondImage = true;
    const state = new AppState();
    state.readerCache = new OfflineReaderCache({ storage: countingStorage });
    state.api = new TabletApi('http://pc/', 'dev', async (url, init) => {
      if (offline) throw new Error('network request failed');
      const u = new URL(url);
      if (u.pathname === '/tablet/catalog') {
        return res({
          storyTitle: '合成',
          storyState: 'Ready',
          generation: 1,
          sessionId: 's1',
          mine: 'role-1',
          claimedRoles: ['role-1'],
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [],
        });
      }
      if (u.pathname === '/tablet/role/book') {
        return res({ roleId: 'role-1', storyTitle: '合成', chapters: [], sourcePageCount: 2, openedPages: 1 });
      }
      if (u.pathname === '/tablet/role/progress') return res({}, 404);
      if (u.pathname === '/tablet/public') return res({ sessionId: 's1', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (u.pathname === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: 1, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (u.pathname === '/tablet/floor') return res({ generation: 1, version: 1, queue: [] });
      if (u.pathname === '/tablet/role/source/1') {
        return res(new Uint8Array([10, 20, 30]), 200, 'image/jpeg', 3);
      }
      if (u.pathname === '/tablet/role/source/2') {
        if (init?.method === 'HEAD') return res(new Uint8Array(), 200, 'image/jpeg', 4);
        if (failSecondImage) throw new Error('network request failed');
        return res(new Uint8Array([40, 50, 60, 70]), 200, 'image/jpeg', 4);
      }
      return res({}, 404);
    });

    state.stage = 'waitingStory';
    await state.poll();
    for (let i = 0; i < 60 && state.readerCacheBusy; i++) await new Promise((r) => setTimeout(r, 10));
    expect(state.readerCache.has('/tablet/role/source/1')).toBe(true);
    expect(state.readerCache.has('/tablet/role/source/2')).toBe(false);

    // 模拟 3 次心跳失败进入离线态（不换局不换角色）
    offline = true;
    await state.poll();
    await state.poll();
    await state.poll();
    expect(state.online).toBe(false);
    // 清除此前错误标记后验证纯粹重连不再全盘重扫：保留第 1 页校验态
    state.readerCache.lastError = null;
    const readsBeforeReconnect = readCount;

    offline = false;
    failSecondImage = false;
    await state.poll();
    for (let i = 0; i < 60 && state.readerCacheBusy; i++) await new Promise((r) => setTimeout(r, 10));

    expect(state.online).toBe(true);
    expect(state.readerCache.has('/tablet/role/source/1')).toBe(true);
    expect(state.readerCache.has('/tablet/role/source/2')).toBe(true);
    // 重连只写入新下载的第 2 页，既不重复全盘重扫第 1 页，也不做整块二次回读（readCount +0）。
    expect(readCount - readsBeforeReconnect).toBe(0);
    state.dispose();
  });

  test('统一 readerCache 只下一次线索卡，哈希变更重下并清旧文件，取图优先本地', async () => {
    const requests: string[] = [];
    const hashFor = (p: string) => nodeSha256Hex(new TextEncoder().encode(`img:${p}`));
    let imageA = 'img:/tablet/cards/a/front';
    let hashA = await nodeSha256Hex(imageA);
    const hashBack = await hashFor('/tablet/cards/a/back');
    const hashB = await hashFor('/tablet/cards/b/front');
    const hashC = await hashFor('/tablet/cards/c/front');

    const makeHandler = () => async (url: string, init?: { method?: string }): Promise<HttpResponseLike> => {
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        return res({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 0,
          sessionId: 's1',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [
            { cardId: 'a', displayName: 'A', groupName: 'g', sourceOrder: 1, isAvailable: true, hasBack: true, frontHash: hashA, backHash: hashBack },
            { cardId: 'b', displayName: 'B', groupName: 'g', sourceOrder: 2, isAvailable: true, frontHash: hashB },
            { cardId: 'c', displayName: 'C', groupName: 'h', sourceOrder: 1, isAvailable: false, frontHash: hashC },
          ],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') {
        return res({ roleId: 'role-1', storyTitle: '测试本', chapters: [], sourcePageCount: 1, openedPages: 1 });
      }
      if (p === '/tablet/role/progress') return res({}, 404);
      if (p === '/tablet/public') return res({ sessionId: 's1', generation: 0, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (p === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: 0, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (p === '/tablet/floor') return res({ generation: 0, version: 1, queue: [] });
      if (p.startsWith('/tablet/cards/') || p.startsWith('/tablet/role/source/')) {
        const bytes = new TextEncoder().encode(p === '/tablet/cards/a/front' ? imageA : `img:${p}`);
        if (init?.method === 'HEAD') return res(new Uint8Array(), 200, 'image/jpeg', bytes.byteLength);
        requests.push(p);
        return res(bytes, 200, 'image/jpeg');
      }
      return res({}, 404);
    };

    const s1 = new AppState();
    s1.readerCache = OfflineReaderCache.at(tmpDir);
    s1.api = new TabletApi('http://pc:5188/', 'dev', makeHandler());
    s1.stage = 'waitingStory';
    await s1.poll();
    for (let i = 0; i < 100 && (s1.readerCacheBusy || !s1.readerCache.complete); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // 每张只下载一次，未放出卡 c 不下载
    expect(requests.filter((r) => r.startsWith('/tablet/cards/')).sort()).toEqual([
      '/tablet/cards/a/back',
      '/tablet/cards/a/front',
      '/tablet/cards/b/front',
    ]);
    expect(s1.cardsToPrepare).toBe(3);
    expect(s1.cardsPrepared).toBe(3);
    expect(s1.downloadTotalBytes).toBeGreaterThan(0);

    // 统一入口在联网状态下优先返回本地文件，全屏原稿才请求 ?full=1
    const cardSrc = cardImageSource(s1, 'a', 'front');
    expect(cardSrc.kind).toBe('uri');
    expect(cardSrc.uri).toMatch(/^file:\/\//);
    expect(cardImageSource(s1, 'c', 'front').uri).toMatch(/^http:\/\/pc:5188\/tablet\/cards\/c\/front/);
    const localPage = pageImageSource(s1, 'role', 1);
    expect(localPage.uri).toMatch(/^file:\/\//);
    const fullPage = pageImageSource(s1, 'role', 1, { full: true });
    expect(fullPage.uri).toContain('/tablet/role/source/1?full=1');

    // hash 变更后只重下变化卡面
    requests.length = 0;
    imageA = 'img:changed';
    hashA = await nodeSha256Hex(imageA);
    await s1.poll();
    for (let i = 0; i < 100 && (s1.readerCacheBusy || !s1.readerCache.complete); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(requests).toEqual(['/tablet/cards/a/front']);

    // 清除按钮清空磁盘且不自动再下；手动重启下载后恢复
    await s1.clearReaderCache();
    expect(fs.existsSync(tmpDir)).toBe(false);
    requests.length = 0;
    await s1.poll();
    await new Promise((r) => setTimeout(r, 40));
    expect(requests).toHaveLength(0);
    await s1.restartReaderDownload();
    expect(requests.length).toBeGreaterThan(0);
    s1.dispose();
  });

  test('动态上限为 1.2 倍总字节；空间不足阻止下载；断网抛出不卡死', async () => {
    const bigPayload = new Uint8Array(1024).fill(7);
    let generation = 0;
    let dropMidway = false;
    setReaderCacheTestAdapters({
      sha256: nodeSha256Hex,
      storageFactory: (dir) => new NodeFsReaderCacheStorage(dir),
      availableDiskSpace: () => 500,
      retryDelaysMs: [10, 20],
    });

    const state = new AppState();
    state.readerCache = OfflineReaderCache.at(tmpDir);
    state.api = new TabletApi('http://pc/', 'dev', async (url, init) => {
      const u = new URL(url);
      if (u.pathname === '/tablet/catalog') {
        return res({
          storyTitle: '合成',
          storyState: 'Ready',
          generation,
          sessionId: 's1',
          mine: 'role-1',
          claimedRoles: ['role-1'],
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [{ cardId: 'same', displayName: '卡', isAvailable: true }],
        });
      }
      if (u.pathname === '/tablet/role/book') {
        return res({ roleId: 'role-1', storyTitle: '合成', chapters: [], sourcePageCount: 1, openedPages: 1 });
      }
      if (u.pathname === '/tablet/role/progress') return res({}, 404);
      if (u.pathname === '/tablet/public') return res({ sessionId: 's1', generation, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (u.pathname === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: generation, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (u.pathname === '/tablet/floor') return res({ generation, version: 1, queue: [] });
      if (u.pathname.startsWith('/tablet/')) {
        if (init?.method === 'HEAD') return res(new Uint8Array(), 200, 'image/jpeg', bigPayload.byteLength);
        if (dropMidway) throw new Error('network lost');
        return res(bigPayload, 200, 'image/jpeg');
      }
      return res({}, 404);
    });
    state.stage = 'waitingStory';
    await state.poll();
    for (let i = 0; i < 80 && state.readerCacheBusy; i++) await new Promise((r) => setTimeout(r, 10));

    // 空间不足（需要 2048，可用 500）时直接停在空间不足状态且不下载
    expect(state.downloadSpaceShortage).toEqual({ requiredBytes: 2048, availableBytes: 500 });
    expect(state.readerCache.ready).toBe(0);
    expect(state.readerCache.maxBytes).toBe(Math.ceil(2048 * 1.2));

    // 腾出空间后重试，下载中途网络异常进入失败状态且不卡死 busy=false
    setReaderCacheTestAdapters({
      sha256: nodeSha256Hex,
      storageFactory: (dir) => new NodeFsReaderCacheStorage(dir),
      availableDiskSpace: () => 10_000_000,
      retryDelaysMs: [10, 20],
    });
    dropMidway = true;
    await state.restartReaderDownload();
    expect(state.downloadSpaceShortage).toBeNull();
    expect(state.downloadFailed).toBe(true);
    expect(state.readerCacheBusy).toBe(false);

    // 恢复网络后重试成功
    dropMidway = false;
    await state.restartReaderDownload();
    expect(state.downloadFailed).toBe(false);
    expect(state.readerCache.complete).toBe(true);
    state.dispose();
  });

  test('F-012：同号新局材料晚到不污染当前缓存', async () => {
    const oldBytes = new Uint8Array([1, 2]);
    const newBytes = new Uint8Array([3, 4]);
    let generation = 0;
    let entered!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    let release!: (value: HttpResponseLike) => void;
    const blocked = new Promise<HttpResponseLike>((r) => { release = r; });
    const state = new AppState();
    state.readerCache = OfflineReaderCache.at(tmpDir);
    state.api = new TabletApi('http://pc/', 'dev', async (url, init) => {
      const u = new URL(url);
      if (u.pathname === '/tablet/catalog') {
        return res({
          storyTitle: '合成',
          storyState: 'Ready',
          generation,
          sessionId: 's1',
          mine: 'role-1',
          claimedRoles: ['role-1'],
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [{ cardId: 'same', displayName: '卡', isAvailable: true }],
        });
      }
      if (u.pathname === '/tablet/role/book') {
        return res({ roleId: 'role-1', storyTitle: '合成', chapters: [], sourcePageCount: 0, openedPages: 0 });
      }
      if (u.pathname === '/tablet/role/progress') return res({}, 404);
      if (u.pathname === '/tablet/public') return res({ sessionId: 's1', generation, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (u.pathname === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: generation, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (u.pathname === '/tablet/floor') return res({ generation, version: 1, queue: [] });
      if (u.pathname === '/tablet/cards/same/front') {
        if (init?.method === 'HEAD') return res(new Uint8Array(), 200, 'image/jpeg', 2);
        if (generation === 0) {
          entered();
          return blocked;
        }
        return res(newBytes, 200, 'image/jpeg');
      }
      return res({}, 404);
    });
    state.stage = 'waitingStory';
    await state.poll();
    await started;
    generation = 1;
    await state.poll();
    release(res(oldBytes, 200, 'image/jpeg'));
    for (let i = 0; i < 80 && state.readerCacheBusy; i++) await new Promise((r) => setTimeout(r, 10));
    expect(Array.from(state.readerCache.bytes('/tablet/cards/same/front') ?? [])).toEqual([3, 4]);
    state.dispose();
  });

  test('未拆封的角色本页也包含在下载路径中', () => {
    const state = new AppState();
    const paths = (state as unknown as { authorizedReaderPaths: (cat: typeof state.catalog, book: Record<string, unknown>) => Set<string> })
      .authorizedReaderPaths(state.catalog, { sourcePageCount: 3, openedPages: 1 });
    expect([...paths].filter((path) => path.startsWith('/tablet/role/'))).toEqual(['/tablet/role/source/1', '/tablet/role/source/2', '/tablet/role/source/3']);
    state.dispose();
  });

  test('OfflineReaderCache 按服务端/设备/剧本/局/角色/代数/修订版严格隔离并校验 SHA-256', async () => {
    const cache = OfflineReaderCache.at(tmpDir);
    const scope = new ReaderCacheScope({
      server: 'http://pc:5188/',
      device: 'dev',
      pkg: 'pkg',
      session: 'sess',
      role: 'role',
      generation: 1,
    });
    const p1 = '/tablet/role/source/1';
    const p2 = '/tablet/role/source/2';

    await cache.activate(scope, new Set([p1, p2]));
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await cache.prepare(async (p) => (p === p2 ? bytes : null));

    expect(cache.has(p1)).toBe(false);
    expect(cache.has(p2)).toBe(true);
    const returned = cache.bytes(p2)!;
    returned[0] = 99;
    expect(Array.from(cache.bytes(p2)!)).toEqual([1, 2, 3, 4]);

    await cache.activate(
      new ReaderCacheScope({ server: 'http://pc:5188/', device: 'dev', pkg: 'pkg', session: 'sess', role: 'other', generation: 1 }),
      new Set([p2]),
    );
    expect(cache.has(p2)).toBe(false);

    await cache.activate(scope, new Set([p2]));
    expect(cache.has(p2)).toBe(true);
    const binFile = fs.readdirSync(tmpDir).find((f) => f.endsWith('.bin'))!;
    fs.writeFileSync(path.join(tmpDir, binFile), Buffer.from([0]));
    const reopened = OfflineReaderCache.at(tmpDir);
    await reopened.activate(scope, new Set([p2]));
    expect(reopened.has(p2)).toBe(false);
    expect(reopened.ready).toBe(0);
  });

  test('清除同时删除旧修订版和当前修订版文件', async () => {
    const cache = OfflineReaderCache.at(tmpDir);
    const scope = new ReaderCacheScope({ server: 'http://pc/', device: 'd', pkg: 'p', session: 's', role: 'r', generation: 1 });
    const page = '/tablet/role/source/1';
    await cache.activate(scope.withRevision('old'), new Set([page]));
    await cache.prepare(async () => new Uint8Array([1]));
    await cache.activate(scope.withRevision('new'), new Set([page]));
    await cache.prepare(async () => new Uint8Array([2]));
    expect(fs.readdirSync(tmpDir)).toHaveLength(4);
    await cache.clear();
    expect(fs.existsSync(tmpDir)).toBe(false);
    expect(cache.ready).toBe(0);
    await cache.activate(scope.withRevision('old'), new Set([page]));
    expect(cache.has(page)).toBe(false);
  });

  test('已看过提交遇到 VersionConflict(409) 自动用最新版本重试一次', async () => {
    let attempts = 0;
    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'dev', async (url, init) => {
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        return res({
          storyTitle: '测试',
          storyState: 'Ready',
          generation: 1,
          sessionId: 's1',
          mine: 'role-1',
          claimedRoles: ['role-1'],
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [{ cardId: 'card-1', displayName: '卡1', groupName: 'g', sourceOrder: 1, isAvailable: true }],
        });
      }
      if (p === '/tablet/role/book') {
        return res({ roleId: 'role-1', storyTitle: '测试', chapters: [], sourcePageCount: 1, openedPages: 0 });
      }
      if (p === '/tablet/role/progress') return res({}, 404);
      if (p === '/tablet/public') return res({ sessionId: 's1', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (p === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: 1, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (p === '/tablet/floor') return res({ generation: 1, version: 1, queue: [] });
      if (p === '/tablet/cards/card-1/view') {
        attempts++;
        const body = JSON.parse(String(init?.body ?? '{}')) as { expectedVersion: number; seen: boolean };
        if (attempts === 1) {
          return res({ reason: 'VersionConflict', current: { seen: false, version: 3 } }, 409);
        }
        expect(body.expectedVersion).toBe(3);
        return res({ seen: body.seen, version: 4 }, 200);
      }
      return res({}, 404);
    });
    state.stage = 'waitingStory';
    await state.poll();
    await state.recordCardView('card-1', { seen: true });
    expect(attempts).toBe(2);
    expect(state.cardView('card-1').seen).toBe(true);
    expect(state.cardView('card-1').version).toBe(4);
    state.dispose();
  });
});
