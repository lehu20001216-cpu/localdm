import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { decodeRoomCode, findLocalDm } from '../src/data/discovery';
import { resetMemoryKeyValueStore } from '../src/data/storage';

function response(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  return { status, text: async () => text,
    headers: { get: () => 'application/json' }, arrayBuffer: async () => new ArrayBuffer(0) };
}
const catalog = { storyState: 'None', storyTitle: '', generation: 0, sessionId: '',
  roles: [], cards: [], claimedRoles: [], mine: '', isAdmin: true };

function stateWithHost(host: string | null, hostId = 'host-1') {
  const app = new AppState();
  app.setTestTransport({
    fetchFn: async url => {
      const u = new URL(url);
      if (u.host !== host) return response({}, 503);
      if (u.pathname === '/tablet/identify') return response({ app: 'localdm', version: 'test', hostId });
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

test('启动时探测上次保存的地址且 hostId 匹配，确认在线后才进入大厅', async () => {
  await TabletApi.saveAddress('192.168.1.21:5188');
  await TabletApi.saveHostId('host-a');
  TabletApi.resetMemoryCredentialsForTest();
  const app = stateWithHost('192.168.1.21:5188', 'host-a');
  const discover = jest.fn(async () => null);
  try {
    await app.autoConnect(discover);
    expect(app.stage).toBe('waitingStory');
    expect(app.online).toBe(true);
    expect(app.isAdmin).toBe(true);
    expect(await TabletApi.savedHostId()).toBe('host-a');
  } finally { app.dispose(); }
});

test('旧地址不可达或 hostId 不匹配时标记旧地址过期并保留 hostId，并行发现新地址', async () => {
  await TabletApi.saveAddress('192.168.1.20:5188');
  await TabletApi.saveHostId('host-target');
  const app = stateWithHost('192.168.1.25:5189', 'host-target');
  let concurrent = 0;
  let maximum = 0;
  try {
    await app.autoConnect((cancelled, _getIp, _probe, _timeout, preferredHostId) =>
      findLocalDm(cancelled, async () => '192.168.1.99',
        async (url, init) => {
          expect(new URL(url).pathname).toBe('/tablet/identify');
          expect(Object.keys(init)).toEqual(['signal']);
          maximum = Math.max(maximum, ++concurrent);
          await Promise.resolve();
          concurrent--;
          if (url === 'http://192.168.1.25:5189/tablet/identify') {
            return response({ app: 'localdm', version: 'test', hostId: 'host-target' });
          }
          return response({ app: 'other' });
        }, 1000, preferredHostId));
    expect(maximum).toBeLessThanOrEqual(24);
    expect(app.online).toBe(true);
    expect(app.serverAddress).toBe('192.168.1.25:5189');
    expect(await TabletApi.savedAddress()).toBe('192.168.1.25:5189');
    expect(await TabletApi.savedHostId()).toBe('host-target');
  } finally { app.dispose(); }
});

test('所有地址探测失败时停在 ConnectScreen 并标记旧地址过期但保留 hostId', async () => {
  await TabletApi.saveAddress('192.168.1.20:5188');
  await TabletApi.saveHostId('host-keep');
  const app = stateWithHost(null);
  const visited = new Set<string>();
  try {
    await app.autoConnect(cancelled => findLocalDm(cancelled, async () => '192.168.1.99', async url => {
      visited.add(url);
      return response({ app: 'other' }, 404);
    }));
    expect(visited.size).toBe(2530);
    expect(app.stage).toBe('connect');
    expect(app.discoveryStatus).toBe('notFound');
    expect(await TabletApi.savedAddress()).toBeNull();
    expect(await TabletApi.savedHostId()).toBe('host-keep');
  } finally { app.dispose(); }
});

test('findLocalDm 扫描 5188..5197 且发现多台时优先选择匹配 hostId 的主机', async () => {
  const picked = await findLocalDm(
    () => false,
    async () => '192.168.1.99',
    async (url) => {
      if (url === 'http://192.168.1.10:5188/tablet/identify') {
        return response({ app: 'localdm', version: '1.0', hostId: 'host-other' });
      }
      if (url === 'http://192.168.1.30:5192/tablet/identify') {
        return response({ app: 'localdm', version: '1.0', hostId: 'host-saved' });
      }
      return response({}, 404);
    },
    1000,
    'host-saved',
  );
  expect(picked).toBe('192.168.1.30:5192');
});

test('findLocalDm 存在 preferredHostId 且仅发现其他 hostId 主机时返回 null（绝不静默回退）', async () => {
  const picked = await findLocalDm(
    () => false,
    async () => '192.168.1.99',
    async (url) => {
      if (url === 'http://192.168.1.15:5189/tablet/identify') {
        return response({ app: 'localdm', version: '1.0', hostId: 'host-foreign' });
      }
      return response({}, 404);
    },
    1000,
    'host-saved',
  );
  expect(picked).toBeNull();
});

test('autoConnect 在 savedHostId 存在时绝不静默连接异地 hostId、绝不泄漏 X-LocalDm-Secret、绝不覆盖 savedHostId', async () => {
  await TabletApi.saveAddress('192.168.1.20:5188');
  await TabletApi.saveHostId('host-expected');

  const secretRequestsToForeign: Array<{ url: string; headers: Record<string, string> | undefined }> = [];
  const app = new AppState();
  app.setTestTransport({
    fetchFn: async (url, init) => {
      const u = new URL(url);
      if (u.host === '192.168.1.33:5188') {
        if (init?.headers && ('X-LocalDm-Secret' in init.headers || 'x-localdm-secret' in init.headers)) {
          secretRequestsToForeign.push({ url, headers: init.headers });
        }
        if (u.pathname === '/tablet/identify') {
          return response({ app: 'localdm', version: '1.0', hostId: 'host-foreign' });
        }
        return u.pathname === '/tablet/catalog' ? response(catalog) : response({ ok: true });
      }
      return response({}, 503);
    },
    liveConnector: (_url, options) => new Promise(resolve => {
      if (options.signal.aborted) resolve({ status: 499 });
      else options.signal.addEventListener('abort', () => resolve({ status: 499 }), { once: true });
    }),
  });

  try {
    // Even if discover returns a foreign host address (or findLocalDm scans and only sees foreign host),
    // autoConnect must verify hostId via unauthenticated /tablet/identify and refuse to connect.
    await app.autoConnect(async () => '192.168.1.33:5188');
    expect(app.stage).toBe('connect');
    expect(app.api).toBeNull();
    expect(app.discoveryStatus).toBe('notFound');
    expect(secretRequestsToForeign).toHaveLength(0);
    expect(await TabletApi.savedHostId()).toBe('host-expected');
  } finally {
    app.dispose();
  }
});

test('decodeRoomCode 正确解码 4 位房间码并拒绝非法输入', () => {
  expect(decodeRoomCode('1031', '192.168.1.50')).toBe('192.168.1.103:5189');
  expect(decodeRoomCode('0200', '10.0.4.12')).toBe('10.0.4.20:5188');
  expect(decodeRoomCode('2549', '172.16.8.9')).toBe('172.16.8.254:5197');
  expect(decodeRoomCode('0000', '192.168.1.50')).toBeNull();
  expect(decodeRoomCode('2550', '192.168.1.50')).toBeNull();
  expect(decodeRoomCode('103', '192.168.1.50')).toBeNull();
  expect(decodeRoomCode('1031', '127.0.0.1')).toBeNull();
  expect(decodeRoomCode('1031', '')).toBeNull();
});
