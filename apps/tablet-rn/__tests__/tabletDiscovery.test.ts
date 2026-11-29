import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { findLocalDm } from '../src/data/discovery';
import { resetMemoryKeyValueStore } from '../src/data/storage';

function response(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  return { status, text: async () => text,
    headers: { get: () => 'application/json' }, arrayBuffer: async () => new ArrayBuffer(0) };
}
const catalog = { storyState: 'None', storyTitle: '', generation: 0, sessionId: '',
  roles: [], cards: [], claimedRoles: [], mine: '', isAdmin: true };

function stateWithHost(host: string | null) {
  const app = new AppState();
  app.setTestTransport({
    fetchFn: async url => {
      const u = new URL(url);
      if (u.host !== host) return response({}, 503);
      return u.pathname === '/tablet/catalog' ? response(catalog) : response({ ok: true });
    },
    liveConnector: (_url, options) => new Promise(resolve => {
      if (options.signal.aborted) resolve({ status: 499 });
      else options.signal.addEventListener('abort', () => resolve({ status: 499 }), { once: true });
    }),
  });
  return app;
}
beforeEach(() => { resetMemoryKeyValueStore(); TabletApi.resetMemoryCredentialsForTest(); });

test('启动时从 KeyValueStore 恢复上次地址，直接进入大厅', async () => {
  await TabletApi.saveAddress('192.168.1.21:5188');
  TabletApi.resetMemoryCredentialsForTest();
  const app = stateWithHost('192.168.1.21:5188');
  const discover = jest.fn(async () => null);
  try {
    await app.autoConnect(discover);
    expect(discover).not.toHaveBeenCalled();
    expect(app.stage).toBe('waitingStory');
    expect(app.online).toBe(true);
    expect(app.isAdmin).toBe(true);
  } finally { app.dispose(); }
});

test('旧地址失败后并发探测，识别真正 LocalDM 后保存新地址', async () => {
  await TabletApi.saveAddress('192.168.1.20:5188');
  const app = stateWithHost('192.168.1.25:5188');
  let concurrent = 0;
  let maximum = 0;
  try {
    await app.autoConnect(cancelled => findLocalDm(cancelled, async () => '192.168.1.99',
      async (url, init) => {
        expect(new URL(url).pathname).toBe('/tablet/identify');
        expect(Object.keys(init)).toEqual(['signal']);
        maximum = Math.max(maximum, ++concurrent);
        await Promise.resolve();
        concurrent--;
        return response(url.includes('192.168.1.25:') ? { app: 'localdm', version: 'test' } : { app: 'other' });
      }));
    expect(maximum).toBeLessThanOrEqual(24);
    expect(app.online).toBe(true);
    expect(app.serverAddress).toBe('192.168.1.25:5188');
    expect(await TabletApi.savedAddress()).toBe('192.168.1.25:5188');
  } finally { app.dispose(); }
});

test('所有地址探测失败，回到扫码界面而不覆盖原成功地址', async () => {
  await TabletApi.saveAddress('192.168.1.20:5188');
  const app = stateWithHost(null);
  const visited = new Set<string>();
  try {
    await app.autoConnect(cancelled => findLocalDm(cancelled, async () => '192.168.1.99', async url => {
      visited.add(url);
      return response({ app: 'other' }, 404);
    }));
    expect(visited.size).toBe(253);
    expect(app.stage).toBe('connect');
    expect(app.discoveryStatus).toBe('notFound');
    expect(await TabletApi.savedAddress()).toBe('192.168.1.20:5188');
  } finally { app.dispose(); }
});
