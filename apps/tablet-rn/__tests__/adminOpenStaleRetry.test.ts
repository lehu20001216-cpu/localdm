import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';

function res(body: unknown, status = 200, etag?: string): HttpResponseLike {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers: {
      get: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === 'etag') return etag ?? null;
        return 'application/json';
      },
    },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text,
  };
}

function lobbyCatalog(instanceId: string, transitionEpoch = 0) {
  return {
    storyState: 'None',
    storyTitle: '',
    sessionId: '',
    generation: 0,
    roles: [],
    cards: [],
    claimedRoles: [],
    mine: '',
    isAdmin: true,
    hasAdmin: true,
    taskIdentity: {
      sessionId: '',
      generation: 0,
      roleId: null,
      claimEpoch: 0,
      transitionEpoch,
      instanceId,
    },
  };
}

describe('大厅 open 遇到 409 STALE_SESSION 自动刷新身份并重试一次', () => {
  test('首次带旧 instanceId 被拒时，先清 ETag 刷新目录并复用同一 operationId 重试成功', async () => {
    const state = new AppState();
    let serverInstanceId = 'inst-new';
    const openRequests: Array<Record<string, unknown>> = [];
    const catalogIfNoneMatch: Array<string | undefined> = [];

    const api = new TabletApi('http://pc/', 'device', async (url, init) => {
      const path = new URL(url).pathname;
      const headers = (init?.headers as Record<string, string> | undefined) ?? {};
      if (path === '/tablet/catalog') {
        catalogIfNoneMatch.push(headers['If-None-Match']);
        const tag = `"cat-same"`;
        if (headers['If-None-Match'] === tag) {
          return res('', 304, tag);
        }
        return res(lobbyCatalog(serverInstanceId), 200, tag);
      }
      if (path === '/tablet/administration') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        openRequests.push(body);
        if (body.instanceId !== serverInstanceId) {
          return res({ ok: false, code: 'STALE_SESSION', message: '对局身份已变化，请重新同步。' }, 409);
        }
        return res({ ok: true, code: 'COMMITTED', message: '操作完成，请重新认领角色。' }, 200);
      }
      return res({}, 404);
    });

    state.api = api;
    state.stage = 'lobby';
    serverInstanceId = 'inst-old';
    await (state as unknown as { poll: () => Promise<void> }).poll();
    expect(state.catalog.taskIdentity?.instanceId).toBe('inst-old');

    // 模拟电脑重启：服务端返回新 instanceId，即使服务端还错回相同 ETag 也不得卡死。
    serverInstanceId = 'inst-new';
    const captured = state.adminActionContext();
    const result = await state.adminAction('open', 'pkg-1', captured);

    expect(result.ok).toBe(true);
    expect(openRequests).toHaveLength(2);
    expect(openRequests[0]?.instanceId).toBe('inst-old');
    expect(openRequests[1]?.instanceId).toBe('inst-new');
    expect(openRequests[1]?.operationId).toBe(openRequests[0]?.operationId);
    // 重试前清除了 ETag，确保拿到的是新鲜 200 目录而不是 304。
    expect(catalogIfNoneMatch[1]).toBeUndefined();
    state.dispose();
  });

  test('刷新后重试仍返回 409 STALE_SESSION 时不再继续重试，直接返回提示', async () => {
    const state = new AppState();
    let serverInstanceId = 'inst-v2';
    const openRequests: Array<Record<string, unknown>> = [];

    const api = new TabletApi('http://pc/', 'device', async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/catalog') {
        return res(lobbyCatalog(serverInstanceId), 200, `"${serverInstanceId}"`);
      }
      if (path === '/tablet/administration') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        openRequests.push(body);
        serverInstanceId = 'inst-v3';
        return res({ ok: false, code: 'STALE_SESSION', message: '对局身份已变化，请重新同步。' }, 409);
      }
      return res({}, 404);
    });

    state.api = api;
    state.stage = 'lobby';
    serverInstanceId = 'inst-v1';
    await (state as unknown as { poll: () => Promise<void> }).poll();

    serverInstanceId = 'inst-v2';
    const result = await state.adminAction('open', 'pkg-1', state.adminActionContext());

    expect(result.ok).toBe(false);
    expect(result.message).toContain('对局身份已变化');
    expect(openRequests).toHaveLength(2);
    state.dispose();
  });
});
