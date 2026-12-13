import { rolePdfStore } from '../src/data/rolePdfStore';
import { nodeSha256Hex } from './helpers/nodeStorage';
import { setReaderCacheTestAdapters } from '../src/data/offlineReaderCache';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { runRolePdfExport, verifyRolePdfIdentity } from '../src/data/rolePdfTask';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function response(value: unknown, status = 200, image = false): HttpResponseLike {
  return {
    status,
    headers: { get: (name) => name.toLowerCase() === 'content-type' && image ? 'image/png' : 'application/json' },
    text: async () => JSON.stringify(value),
    arrayBuffer: async () => Uint8Array.from(value as number[]).buffer,
  };
}
function setup() {
  const meta = { sessionId: 's1', generation: 3, roleId: 'r1', claimEpoch: 2, transitionEpoch: 4, instanceId: 'pc1', pageCount: 3 };
  const pages: number[] = [];
  let pageGate: Promise<HttpResponseLike> | null = null;
  const pageEntered = deferred<void>();
  const requests: string[] = [];
  const api = new TabletApi('http://pc/', 'device', async (url) => {
    const u = new URL(url);
    requests.push(url);
    if (u.searchParams.get('generation') !== String(meta.generation) ||
        (u.searchParams.has('instanceId') && u.searchParams.get('instanceId') !== meta.instanceId) ||
        (u.searchParams.has('claimEpoch') && u.searchParams.get('claimEpoch') !== String(meta.claimEpoch))) {
      return response({}, 409);
    }
    if (u.pathname === '/tablet/role/export') return response({ ...meta });
    const n = Number(u.pathname.split('/').pop());
    pages.push(n);
    if (n === 2 && pageGate) {
      pageEntered.resolve(undefined);
      return pageGate;
    }
    return response([n], 200, true);
  });
  const app = { api, sessionId: 's1', generation: 3, myRoleId: 'r1', taskIdentityEpoch: 0, rolePageCount: 3, myRole: { displayName: '合成角色' }, openedPages: 0 };
  const prepare = jest.fn(async (_name: string, _pages: readonly { base64: string; contentType: string }[]) => 'file:///task.pdf');
  const publish = jest.fn(async (_uri: string) => {});
  const discard = jest.fn((_uri: string) => {});
  const ops = { encode: (buffer: ArrayBufferLike) => Array.from(new Uint8Array(buffer)).join(','), prepare, publish, discard };
  return { app, meta, pages, pageEntered, requests, ops, prepare, publish, discard,
    blockPage: (promise: Promise<HttpResponseLike>) => { pageGate = promise; } };
}


function fixture() {
  const f = setup();
  const files = new Map<string, string>();
  const items = [1, 2, 3].map(n => ({ path: '/tablet/role/source/' + n, version: 'v1' }));
  const app = { ...f.app, readerManifest: { items } as { items: typeof items } | null };
  const ops = { ...f.ops, findCached: jest.fn(async (key: string) => files.get(key) ?? null),
    saveCached: async (key: string, uri: string) => { files.set(key, uri); return uri; } };
  return { ...f, app, ops, items };
}
test('旧主机没清单不复用，即使角色相同', async () => {
  const { app, ops, prepare } = fixture();
  app.readerManifest = null;
  await runRolePdfExport(app, ops);
  await runRolePdfExport(app, ops);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(ops.findCached).not.toHaveBeenCalled();
});
test('逐页报告进度、二次复用；换局、改页、换角色必须重做', async () => {
  const { app, ops, meta, prepare, items } = fixture();
  const progress: number[] = [];
  await runRolePdfExport(app, { ...ops, onProgress: p => progress.push(p.page) });
  expect(progress).toEqual([1, 2, 3]);
  await runRolePdfExport(app, ops);
  expect(prepare).toHaveBeenCalledTimes(1);
  meta.sessionId = app.sessionId = 's2';
  await runRolePdfExport(app, ops);
  expect(prepare).toHaveBeenCalledTimes(2);
  items[0]!.version = 'v2';
  await runRolePdfExport(app, ops);
  meta.roleId = app.myRoleId = 'r2';
  await runRolePdfExport(app, ops);
  expect(prepare).toHaveBeenCalledTimes(4);
});
test('准备期间取消，清理临时文件，不发布', async () => {
  const { app, ops, prepare, publish, discard } = fixture();
  let stop = false;
  prepare.mockImplementation(async () => { stop = true; return 'tmp'; });
  expect(await runRolePdfExport(app, { ...ops, isCancelled: () => stop })).toMatchObject({ cancelled: true });
  expect(discard).toHaveBeenCalledWith('tmp');
  expect(publish).not.toHaveBeenCalled();
});
test('真实分享出错要报告且保留文件，取消不当成故障', async () => {
  const { app, ops, publish, prepare, discard } = fixture();
  publish.mockRejectedValueOnce(new Error('disk'));
  expect(await runRolePdfExport(app, ops)).toMatchObject({ ok: false, uri: 'file:///task.pdf' });
  publish.mockRejectedValueOnce({ code: 'ERR_CANCELED' });
  expect(await runRolePdfExport(app, ops)).toMatchObject({ ok: true });
  publish.mockRejectedValueOnce(new Error('permission'));
  expect((await runRolePdfExport(app, ops)).ok).toBe(false);
  expect(discard).not.toHaveBeenCalled();
  expect(prepare).toHaveBeenCalledTimes(1);
});
test('文件目录用完整 SHA256，区分同长的角色键', async () => {
  setReaderCacheTestAdapters({ sha256: nodeSha256Hex });
  const dirs: string[] = [];
  jest.doMock('expo-file-system', () => ({
    Paths: { document: 'file:///docs' },
    Directory: class {
      constructor(_parent: unknown, key: string) { dirs.push(key); }
      exists = false;
    },
  }));
  try {
    await rolePdfStore().find('key-1');
    await rolePdfStore().find('key-2');
    expect(dirs).toContain(await nodeSha256Hex('key-1'));
    expect(dirs).toContain(await nodeSha256Hex('key-2'));
  } finally { jest.dontMock('expo-file-system'); setReaderCacheTestAdapters(null); }
});

test('同一存档号重开也重新生成，主机页版本变更后拒绝分享和复用', async () => {
  const { app, meta, ops, prepare, publish } = fixture();
  const refresh = (gameId: string) => {
    Object.assign(meta, { gameId, roleVersions: ['v1', 'v1', 'v1'] });
    Object.assign(app.readerManifest!, { gameId });
  };
  refresh('g1');
  expect((await runRolePdfExport(app, ops)).ok).toBe(true);
  refresh('g2');
  expect((await runRolePdfExport(app, ops)).ok).toBe(true);
  expect(prepare).toHaveBeenCalledTimes(2);
  Object.assign(meta, { roleVersions: ['v2', 'v1', 'v1'] });
  expect((await verifyRolePdfIdentity(app)).ok).toBe(false);
  expect((await runRolePdfExport(app, ops)).ok).toBe(false);
  expect(publish).toHaveBeenCalledTimes(2);
});
