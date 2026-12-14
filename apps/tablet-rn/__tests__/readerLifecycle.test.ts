import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { MemoryReaderCacheStorage, OfflineReaderCache, readerEntryKey, setReaderCacheTestAdapters } from '../src/data/offlineReaderCache';
import { setRolePdfStoreForTest } from '../src/data/rolePdfStore';
import { getPref, setPref, resetMemoryKeyValueStore } from '../src/data/storage';
import { nodeSha256Hex } from './helpers/nodeStorage';

jest.mock('expo-image', () => ({ Image: {} }));
it('closes transient reader modes when leaving the section', () => {
  const app = new AppState();
  app.select('book');
  app.setBookViewOpen(true);
  app.setBookMorphProgress(0.7);
  app.setReaderPenOpen(true);
  app.setReaderJumpOpen(true);
  app.pencilToolPickerVisible = true;
  app.select('talk');
  expect(app.readerPenOpen).toBe(false);
  expect(app.readerJumpOpen).toBe(false);
  expect(app.pencilToolPickerVisible).toBe(false);
  expect(app.bookViewOpen).toBe(false);
  expect(app.bookMorphProgress).toBe(0);
});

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
const page = '/tablet/role/source/1';
const common = '/tablet/handbook/source/1';
const apps: AppState[] = [];
beforeEach(() => {
  resetMemoryKeyValueStore();
  setReaderCacheTestAdapters({ sha256: nodeSha256Hex, retryDelaysMs: [1, 1] });
});
afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
  jest.restoreAllMocks();
  setRolePdfStoreForTest(null);
  setReaderCacheTestAdapters(null);
});

function rig() {
  const storage = new MemoryReaderCacheStorage();
  const clear = jest.fn(async () => {});
  setRolePdfStoreForTest({ find: async () => null, save: async (_, uri) => uri, clear });
  const calls: string[] = [];
  const host = { storyId: 'book-a', title: '合成', storyState: 'Ready', sessionId: 's1', generation: 1,
    roleId: 'a', version: 'v1', manifest: 200, endedSessionId: '', offline: false, legacy: false, failPage: false };
  function open(base = 'http://pc:5188/') {
    const app = new AppState();
    apps.push(app);
    app.readerCache = new OfflineReaderCache({ storage });
    app.api = new TabletApi(base, 'dev', async (url, init) => {
      if (host.offline) throw new Error('offline');
      const p = new URL(url).pathname;
      const { roleId, generation, sessionId, storyId, storyState, endedSessionId } = host;
      const id = { generation, sessionId, storyTitle: host.title, storyId };
      if (p === '/tablet/catalog') return res({ ...id, storyState, endedSessionId,
        readerManifestSupported: !host.legacy, cards: [], roles: [{ roleId, displayName: roleId }],
        claimedRoles: [roleId], mine: roleId });
      if (p === '/tablet/role/book') return res({ ...id, roleId, chapters: [], sourcePageCount: 1, openedPages: 0, publicHandbookPageCount: 1 });
      if (p === '/tablet/public') return res({ generation, sessionId, messages: [], nextSequence: 0, host: {} });
      if (p === '/tablet/ui') return res({ sessionId, contentGeneration: generation, phaseIndex: 1, phaseCount: 1, phases: [] });
      if (p === '/tablet/reader/manifest') return res({ ...id, roleId, items: [
        { path: page, version: roleId + host.version }, { path: common, version: 'shared' },
      ] }, host.manifest);
      if (p === page || p === common) {
        if (p === page && host.failPage) return res({}, 503);
        const bytes = new TextEncoder().encode(p === page ? roleId + host.version : 'shared');
        if (init?.method !== 'HEAD') calls.push(p);
        return res(bytes, 200, 'image/jpeg', bytes.byteLength);
      }
      return res({}, 404);
    });
    app.stage = 'waitingStory';
    return app;
  }
  async function poll(app: AppState) {
    await app.poll();
    for (let i = 0; i < 80 && app.readerCacheBusy; i++) await new Promise(r => setTimeout(r, 5));
  }
  return { storage, clear, calls, host, open, poll };
}

test('联网重开、换地址、主机重启、同本新局均不重复下载；离线重开用版本快照', async () => {
  const { open, poll, calls, host } = rig();
  const first = open();
  await poll(first);
  expect(calls.sort()).toEqual([common, page]);
  first.dispose();
  calls.length = 0;
  const offline = open();
  jest.spyOn(TabletApi, 'deviceId').mockResolvedValue('dev');
  jest.spyOn(TabletApi, 'deviceSecret').mockResolvedValue('synthetic-secret');
  offline.setTestTransport({
    fetchFn: async () => { throw Object.assign(new Error('offline'), { name: 'AbortError' }); },
    liveConnector: async (_url, { signal }) => new Promise(resolve => {
      if (signal.aborted) resolve({ status: 499 });
      else signal.addEventListener('abort', () => resolve({ status: 499 }), { once: true });
    }),
  });
  await offline.connect('pc');
  expect(offline.stage).toBe('inGame');
  expect(offline.pageCached(1)).toBe(true);
  expect(offline.readerCache.bytes(page)).toEqual(new TextEncoder().encode('av1'));
  expect(offline.online).toBe(false);
  offline.dispose();
  await poll(open());
  const moved = open('http://new-pc/');
  await poll(moved);
  host.generation++;
  await poll(moved);
  host.sessionId = 's2';
  await poll(open('http://new-pc/'));
  expect(calls).toEqual([]);
});

test.each([401, 403, 404])('未认领清单被拒 %i 不降级；认领后可正常下载', async status => {
  const { open, poll, host, calls } = rig();
  host.manifest = status;
  const app = open();
  await poll(app);
  expect(calls).toEqual([]);
  host.manifest = 200;
  await poll(app);
  expect(app.readerManifest?.roleId).toBe('a');
  expect(calls.sort()).toEqual([common, page]);
});

test('旧主机没有清单仍可下载', async () => {
  const { open, poll, host, calls } = rig();
  host.manifest = 404;
  host.legacy = true;
  const app = open();
  await poll(app);
  expect(calls.sort()).toEqual([common, page]);
  host.legacy = false;
  host.manifest = 200;
  await poll(app);
  expect(app.readerManifest?.roleId).toBe('a');
});

test('改一页保留旧页直到替换；换角色只补角色页，不可读取之前的页', async () => {
  const { open, poll, host, calls, storage } = rig();
  const app = open();
  await poll(app);
  const old = await readerEntryKey(page, 'av1');
  const actualWrite = storage.write.bind(storage);
  let kept = false;
  const next = await readerEntryKey(page, 'av2');
  jest.spyOn(storage, 'write').mockImplementation(async (key, bytes, digest) => {
    if (key === next) kept = !!await storage.read(old);
    await actualWrite(key, bytes, digest);
  });
  calls.length = 0;
  host.version = 'v2';
  await poll(app);
  expect(kept).toBe(true);
  expect(calls).toEqual([page]);
  expect(await storage.read(old)).toBeNull();
  host.roleId = 'b';
  calls.length = 0;
  await poll(app);
  expect(calls).toEqual([page]);
  expect(app.readerCache.bytes(page)).toEqual(new TextEncoder().encode('bv2'));
  expect(await storage.read(next)).not.toBeNull();
  host.roleId = 'a';
  calls.length = 0;
  await poll(app);
  expect(calls).toEqual([]);
});

test('重启后同名不同本先等旧 PDF 清完再下载新本', async () => {
  const { open, poll, host, calls, clear } = rig();
  const first = open();
  await poll(first);
  first.dispose();
  calls.length = 0;
  host.storyId = 'book-b';
  host.sessionId = 's2';
  let release!: () => void;
  clear.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
  const run = poll(open());
  for (let i = 0; i < 30 && !release; i++) await new Promise(r => setTimeout(r, 3));
  expect(clear).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([]);
  release();
  await run;
  expect(calls.sort()).toEqual([common, page]);
});

test('断线、主机重启无本不清文件；收到对应的管理员结束才删', async () => {
  const { open, poll, host, storage, clear } = rig();
  const app = open();
  await poll(app);
  const key = await readerEntryKey(page, 'av1');
  host.offline = true;
  await poll(app);
  expect(await storage.read(key)).not.toBeNull();
  Object.assign(host, { offline: false, storyState: 'None', sessionId: '', roleId: '' });
  await poll(app);
  expect(await storage.read(key)).not.toBeNull();
  expect(clear).not.toHaveBeenCalled();
  host.endedSessionId = 's1';
  await poll(app);
  expect(clear).toHaveBeenCalledTimes(1);
  expect(await storage.read(key)).toBeNull();
});

test('升级清旧资源但保留笔迹', async () => {
  const { storage, poll, open } = rig();
  await setPref('localdm.ink.synthetic', 'ink');
  await storage.write('old', Uint8Array.of(1), 'old');
  await poll(open());
  expect(await storage.read('old')).toBeNull();
  expect(await getPref('localdm.ink.synthetic')).toBe('ink');
});

test('授权切换当下立即撤销旧页，不等新角色下载', async () => {
  const { open, poll } = rig();
  const app = open();
  await poll(app);
  expect(app.readerCache.bytes(page)).not.toBeNull();
  app.myRoleId = 'b';
  expect(app.readerCache.bytes(page)).toBeNull();
  expect(app.readerCache.fileUrl(page)).toBeNull();
});

test('实际中断保留已写成功的半数，重试只补缺失页，完成后隐藏', async () => {
  const { open, poll, host, calls } = rig();
  host.failPage = true;
  const app = open();
  await poll(app);
  app.skipDownload();
  expect(app.downloadBannerVisible).toBe(true);
  expect(app.downloadInterrupted).toBe(true);
  expect(app.downloadPercent).toBe(50);
  expect(calls).toEqual([common]);
  host.failPage = false;
  await app.restartReaderDownload();
  expect(calls).toEqual([common, page]);
  expect(app.downloadPercent).toBe(100);
  expect(app.downloadBannerVisible).toBe(false);
  expect(app.downloadInterrupted).toBe(false);
});

test('主机无法识别来源时不凭名称变化清空旧本', async () => {
  const { open, poll, host, clear } = rig();
  host.storyId = '';
  await poll(open());
  host.title = '更名';
  await poll(open());
  expect(clear).not.toHaveBeenCalled();
});
