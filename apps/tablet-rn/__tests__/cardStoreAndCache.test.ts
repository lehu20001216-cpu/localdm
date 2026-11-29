import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { createCardStore, setCardStoreFactoryForTest } from '../src/data/cardStore';
import { ExpoFileReaderCacheStorage, OfflineReaderCache, ReaderCacheScope, setReaderCacheTestAdapters } from '../src/data/offlineReaderCache';
import { NodeFsCardStore, NodeFsReaderCacheStorage, nodeSha256Hex } from './helpers/nodeStorage';

function res(body: unknown, status = 200, contentType = 'application/json'): HttpResponseLike {
  if (body instanceof Uint8Array) {
    return {
      status,
      headers: { get: (h) => (h.toLowerCase() === 'content-type' ? contentType : null) },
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

describe('线索卡存储、离线缓存与卡面状态同步', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-rn-cache-'));
    setCardStoreFactoryForTest((dir) => new NodeFsCardStore(dir));
    setReaderCacheTestAdapters({
      sha256: nodeSha256Hex,
      storageFactory: (dir) => new NodeFsReaderCacheStorage(dir),
    });
  });

  afterEach(() => {
    setCardStoreFactoryForTest(null);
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
        Directory: class { uri = tmpDir; exists = true; create() {} },
        Paths: { document: tmpDir },
        File: FakeFile,
      } as unknown as typeof import('expo-file-system'),
    });
    const expected = new Uint8Array([0, 1, 2, 127, 255]);
    await storage.write('fixture', expected, 'digest');
    const actual = await storage.read('fixture');
    expect(actual?.bytes).toEqual(expected);
  });

  test('CardStore 存已放出卡面，不存未放出卡，哈希变更重下并清旧文件', async () => {
    const requests: string[] = [];
    const hashFor = (p: string) => nodeSha256Hex(new TextEncoder().encode(`img:${p}`));
    let imageA = 'img:/tablet/cards/a/front';
    let hashA = await nodeSha256Hex(imageA);
    const hashBack = await hashFor('/tablet/cards/a/back');
    const hashB = await hashFor('/tablet/cards/b/front');
    const hashC = await hashFor('/tablet/cards/c/front');
    const handler = async (url: string): Promise<HttpResponseLike> => {
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        return res({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 0,
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [
            { cardId: 'a', displayName: 'A', groupName: 'g', sourceOrder: 1, isAvailable: true, hasBack: true, frontHash: hashA, backHash: hashBack },
            { cardId: 'b', displayName: 'B', groupName: 'g', sourceOrder: 2, isAvailable: true, frontHash: hashB },
            { cardId: 'c', displayName: 'C', groupName: 'h', sourceOrder: 1, isAvailable: false, frontHash: hashC },
          ],
          claimedRoles: [],
          mine: '',
        });
      }
      if (p.startsWith('/tablet/cards/')) {
        requests.push(p);
        return res(new TextEncoder().encode(p === '/tablet/cards/a/front' ? imageA : `img:${p}`), 200, 'image/png');
      }
      return res({}, 404);
    };

    const s1 = new AppState();
    s1.cardStore = createCardStore(tmpDir);
    s1.api = new TabletApi('http://pc:5188/', 'dev', handler);
    s1.stage = 'waitingStory';
    await s1.poll();
    await new Promise((r) => setTimeout(r, 80));

    expect(new Set(requests)).toEqual(
      new Set(['/tablet/cards/a/front', '/tablet/cards/a/back', '/tablet/cards/b/front']),
    );
    expect(s1.cardsToPrepare).toBe(3);
    expect(s1.cardsPrepared).toBe(3);
    expect(s1.localCardUrl('/tablet/cards/a/front')).toMatch(/^file:\/\//);
    expect(s1.localCardUrl('/tablet/cards/c/front')).toBeNull();
    s1.dispose();

    // 重启不重复下载，哈希变化只重下变化卡面
    requests.length = 0;
    const s2 = new AppState();
    s2.cardStore = createCardStore(tmpDir);
    s2.api = new TabletApi('http://pc:5188/', 'dev', handler);
    s2.stage = 'waitingStory';
    await s2.poll();
    await new Promise((r) => setTimeout(r, 80));
    expect(requests).toHaveLength(0);
    expect(s2.cardsPrepared).toBe(3);

    imageA = 'img:changed';
    hashA = await nodeSha256Hex(imageA);
    await s2.poll();
    await new Promise((r) => setTimeout(r, 80));
    expect(requests).toEqual(['/tablet/cards/a/front']);
    expect(fs.readdirSync(tmpDir)).toHaveLength(3);
    await s2.clearReaderCache();
    expect(fs.existsSync(tmpDir)).toBe(false);
    requests.length = 0;
    await s2.poll();
    await new Promise((r) => setTimeout(r, 80));
    expect(requests).toHaveLength(0);
    await s2.restartReaderDownload();
    await new Promise((r) => setTimeout(r, 80));
    expect(requests.length).toBeGreaterThan(0);
    s2.dispose();
  });

  test('F-012：同号新局卡面晚到，不污染旧哈希缓存', async () => {
    const oldBytes = new Uint8Array([1, 2]);
    const newBytes = new Uint8Array([3, 4]);
    const oldHash = await nodeSha256Hex(oldBytes);
    const newHash = await nodeSha256Hex(newBytes);
    let generation = 0;
    let entered!: () => void;
    const started = new Promise<void>(r => { entered = r; });
    let release!: (value: HttpResponseLike) => void;
    const blocked = new Promise<HttpResponseLike>(r => { release = r; });
    const state = new AppState();
    state.cardStore = createCardStore(tmpDir);
    state.api = new TabletApi('http://pc/', 'dev', async (url) => {
      const u = new URL(url);
      if (u.pathname === '/tablet/catalog') return res({
        storyTitle: '合成', storyState: 'Ready', generation, sessionId: 's1', mine: '', roles: [], claimedRoles: [],
        cards: [{ cardId: 'same', displayName: '卡', isAvailable: true, frontHash: generation ? newHash : oldHash }],
      });
      if (u.pathname === '/tablet/cards/same/front') {
        if (generation === 0) {
          expect(u.searchParams.get('expectedHash')).toBe(oldHash);
          entered();
          return blocked;
        }
        return res(newBytes, 200, 'image/png');
      }
      return res({}, 404);
    });
    state.stage = 'waitingStory';
    await state.poll();
    await started;
    generation = 1;
    await state.poll();
    release(res(newBytes, 200, 'image/png'));
    // 先等待旧任务的 Promise 链完整退出，再确认旧键从未写入。
    await state.cardStore.open();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(state.cardStore.has(`same|front|${oldHash}`)).toBe(false);
    state.dispose();
  });

  test('未拆封的角色本页也包含在下载路径中', () => {
    const state = new AppState();
    const paths = (state as unknown as { authorizedReaderPaths: (cat: typeof state.catalog, book: Record<string, unknown>) => Set<string> })
      .authorizedReaderPaths(state.catalog, { sourcePageCount: 3, openedPages: 1 });
    expect([...paths].filter(path => path.startsWith('/tablet/role/'))).toEqual(['/tablet/role/source/1', '/tablet/role/source/2', '/tablet/role/source/3']);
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

    // 换身份立即不可见
    await cache.activate(
      new ReaderCacheScope({ server: 'http://pc:5188/', device: 'dev', pkg: 'pkg', session: 'sess', role: 'other', generation: 1 }),
      new Set([p2]),
    );
    expect(cache.has(p2)).toBe(false);

    // 切回原身份且文件被篡改时校验失败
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

