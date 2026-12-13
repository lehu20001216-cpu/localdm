import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { runRolePdfExport } from '../src/data/rolePdfTask';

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
  let serverOpened = 2;
  const api = new TabletApi('http://pc/', 'device', async (url) => {
    const u = new URL(url);
    requests.push(url);
    if (u.pathname === '/tablet/role/book') return response({ roleId: meta.roleId, openedPages: serverOpened });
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
    setServerOpened: (opened: number) => { serverOpened = opened; },
    blockPage: (promise: Promise<HttpResponseLike>) => { pageGate = promise; } };
}

describe('F-006 角色本全页 PDF 导出身份', () => {
  test('显式分享本机批注只取已拆页，不读写原稿缓存，分享后清理临时文件', async () => {
    const f = setup();
    f.app.openedPages = 2;
    const findCached = jest.fn(async () => 'file:///original.pdf');
    const saveCached = jest.fn(async () => 'file:///cached.pdf');
    const app = { ...f.app, readerManifest: { items: [1, 2, 3].map(n => ({
      path: '/tablet/role/source/' + n, version: 'v1',
    })) } };
    const annotate = jest.fn(async (n: number) => ({ base64: 'ink' + n, contentType: 'image/png' }));
    const progress = jest.fn();
    const result = await runRolePdfExport(app, { ...f.ops, annotate, findCached, saveCached, onProgress: progress });
    expect(result.ok).toBe(true);
    expect(result.uri).toBeUndefined();
    expect(f.pages).toEqual([1, 2]);
    expect(progress).toHaveBeenLastCalledWith({ page: 2, total: 2 });
    expect(findCached).not.toHaveBeenCalled();
    expect(saveCached).not.toHaveBeenCalled();
    expect(f.prepare).toHaveBeenCalledWith('合成角色-本机批注.pdf', [
      { base64: 'ink1', contentType: 'image/png' }, { base64: 'ink2', contentType: 'image/png' },
    ]);
    expect(f.publish).toHaveBeenCalledWith('file:///task.pdf');
    expect(f.discard).toHaveBeenCalledWith('file:///task.pdf');
    f.app.api.close();
  });

  test('批注分享拒绝未拆页与中途失权，绝不降级成分享原稿', async () => {
    const f = setup();
    const annotate = jest.fn(async () => {
      f.app.openedPages = 0;
      return { base64: 'ink', contentType: 'image/png' };
    });
    expect((await runRolePdfExport(f.app, { ...f.ops, annotate })).ok).toBe(false);
    expect(f.pages).toEqual([]);
    f.app.openedPages = 2;
    expect((await runRolePdfExport(f.app, { ...f.ops, annotate })).ok).toBe(false);
    expect(f.pages).toEqual([1]);
    expect(f.publish).not.toHaveBeenCalled();
    expect(f.prepare).not.toHaveBeenCalled();
    f.app.api.close();
  });

  test('批注分享不信任落后的本地页数，电脑端拆封数不足时取图前停止', async () => {
    const f = setup();
    f.app.openedPages = 2;
    f.setServerOpened(1);
    const annotate = jest.fn(async () => ({ base64: 'ink', contentType: 'image/png' }));
    expect((await runRolePdfExport(f.app, { ...f.ops, annotate })).ok).toBe(false);
    expect(f.pages).toEqual([]);
    expect(f.publish).not.toHaveBeenCalled();
    f.app.api.close();
  });

  test('R2 正常导出全部三页，包含所有未拆封页', async () => {
    const f = setup();
    expect((await runRolePdfExport(f.app, f.ops)).ok).toBe(true);
    expect(f.pages).toEqual([1, 2, 3]);
    expect(f.prepare).toHaveBeenCalledWith('合成角色-角色本.pdf', [
      { base64: '1', contentType: 'image/png' }, { base64: '2', contentType: 'image/png' }, { base64: '3', contentType: 'image/png' },
    ]);
    expect(f.publish).toHaveBeenCalledWith('file:///task.pdf');
    expect(f.discard).not.toHaveBeenCalled();
    expect(f.requests.slice(1).every(url => new URL(url).searchParams.get('instanceId') === 'pc1')).toBe(true);
    f.app.api.close();
  });

  test('第二页下载期间本地换局，旧数据不生成或发布 PDF', async () => {
    const f = setup();
    const gate = deferred<HttpResponseLike>();
    f.blockPage(gate.promise);
    const pending = runRolePdfExport(f.app, f.ops);
    await f.pageEntered.promise;
    f.app.generation++;
    gate.resolve(response([99], 200, true));
    expect((await pending).ok).toBe(false);
    expect(f.pages).toEqual([1, 2]);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
    f.app.api.close();
  });

  test('电脑已重开但平板还未轮询，下一页身份冲突不生成 PDF', async () => {
    const f = setup();
    const gate = deferred<HttpResponseLike>();
    f.blockPage(gate.promise);
    const pending = runRolePdfExport(f.app, f.ops);
    await f.pageEntered.promise;
    f.meta.generation++;
    gate.resolve(response({}, 409));
    expect((await pending).ok).toBe(false);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
    f.app.api.close();
  });

  test('生成 PDF 期间电脑释放并重新认领同角色，删除临时文件且不分享', async () => {
    const f = setup();
    const entered = deferred<void>();
    const gate = deferred<string>();
    f.prepare.mockImplementation(async () => { entered.resolve(undefined); return gate.promise; });
    const pending = runRolePdfExport(f.app, f.ops);
    await entered.promise;
    f.meta.claimEpoch += 2;
    gate.resolve('file:///task.pdf');
    expect((await pending).ok).toBe(false);
    expect(f.discard).toHaveBeenCalledWith('file:///task.pdf');
    expect(f.publish).not.toHaveBeenCalled();
    f.app.api.close();
  });

  test('生成 PDF 后本地身份失效也删除文件且不发布', async () => {
    const f = setup();
    const entered = deferred<void>();
    const gate = deferred<string>();
    f.prepare.mockImplementation(async () => { entered.resolve(undefined); return gate.promise; });
    const pending = runRolePdfExport(f.app, f.ops);
    await entered.promise;
    f.app.taskIdentityEpoch++;
    gate.resolve('file:///task.pdf');
    expect((await pending).ok).toBe(false);
    expect(f.discard).toHaveBeenCalledWith('file:///task.pdf');
    expect(f.publish).not.toHaveBeenCalled();
    f.app.api.close();
  });
});
