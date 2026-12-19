import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';

function res(body: unknown, status = 200): HttpResponseLike {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers: { get: () => 'application/json' },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text,
  };
}

describe('认领角色与长按逐页拆封', () => {
  test('认领瞬间作废的那轮轮询不能让平板以后一直停在选角', async () => {
    const state = new AppState();
    const claimed = { value: false };
    let releasePublic!: () => void;
    const publicGate = new Promise<void>((r) => { releasePublic = r; });
    const catalog = () => ({
      storyState: 'Ready', storyTitle: '年轮', sessionId: 's1', generation: 1,
      roles: [{ roleId: 'r1', displayName: '甲' }], cards: [],
      claimedRoles: claimed.value ? ['r1'] : [], mine: claimed.value ? 'r1' : '',
    });
    const table = { sessionId: 's1', generation: 1, contentGeneration: 1, messages: [] };
    const api = new TabletApi('http://pc/', 'device', async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/catalog') {
        const tag = `"${claimed.value}"`;
        const sent = (init?.headers as Record<string, string> | undefined)?.['If-None-Match'];
        const r = res(sent === tag ? '' : catalog(), sent === tag ? 304 : 200);
        return { ...r, headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? tag : 'application/json') } };
      }
      if (path === '/tablet/claim') { claimed.value = true; return res({ claimed: true }); }
      if (path === '/tablet/role/book') return res(claimed.value ? { roleId: 'r1', sourcePageCount: 3, openedPages: 0 } : {});
      if (path === '/tablet/public') { await publicGate; return res(table); }
      if (path === '/tablet/ui') return res(table);
      return res({}, 404);
    });
    state.api = api;
    state.catalog = { ...state.catalog, storyTitle: '年轮' };
    state.stage = 'pickRole';
    const poll = () => (state as unknown as { poll: () => Promise<void> }).poll();
    await poll();
    // 开本后先显示「打开了」，点「选角」才进选角
    expect(state.stage).toBe('opened');
    state.enterRolePick();
    expect(state.stage).toBe('pickRole');

    const claiming = state.claim('r1');
    claimed.value = true;
    const stale = poll();
    await claiming;
    releasePublic();
    await stale;
    await poll();
    await poll();
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('r1');
    state.dispose();
  });

  test('F-009：成功响应丢失后使用 409 权威进度恢复并继续顺序拆封', async () => {
    const state = new AppState();
    let serverOpened = 0;
    let loseFirst = true;
    state.rolePageCount = 3;
    state.api = new TabletApi('http://pc/', 'device', async (url) => {
      const path = new URL(url).pathname;
      if (path.startsWith('/tablet/role/open/')) {
        const page = Number(path.split('/').pop());
        if (page !== serverOpened + 1) return res({ opened: false, openedPages: serverOpened }, 409);
        serverOpened = page;
        if (loseFirst) { loseFirst = false; throw new Error('模拟成功响应丢失'); }
        return res({ opened: true, openedPages: serverOpened });
      }
      return res({}, 404);
    });
    await new Promise<void>(resolve => {
      expect(state.openPage(1, undefined, resolve)).toBe(true);
    });
    expect(serverOpened).toBe(1);
    expect(state.openedPages).toBe(0);
    await new Promise<void>((resolve, reject) => {
      expect(state.openPage(1, resolve, () => reject(new Error('重复拆封未恢复')))).toBe(true);
    });
    expect(state.openedPages).toBe(1);
    expect(state.openPage(3)).toBe(false);
    await new Promise<void>((resolve, reject) => {
      expect(state.openPage(2, resolve, () => reject(new Error('下一页失败')))).toBe(true);
    });
    expect(state.openedPages).toBe(2);
    state.dispose();
  });

  test('电脑拒绝翻页时从未显示受保护的页面', async () => {
    const state = new AppState();
    let rejected = false;
    state.api = new TabletApi('http://pc/', 'device', async () =>
      res({ opened: false, openedPages: 0 }, 409),
    );
    expect(state.openPage(1, undefined, () => { rejected = true; })).toBe(true);
    expect(state.openedPages).toBe(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.openedPages).toBe(0);
    expect(rejected).toBe(true);
    state.dispose();
  });

  test('请求发不出去时退回上一页；跳页拆封返回 false', async () => {
    const state = new AppState();
    state.api = new TabletApi('http://pc/', 'device', async () => {
      throw new Error('断网');
    });
    expect(state.openPage(3)).toBe(false);
    expect(state.openPage(1)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.openedPages).toBe(0);
    state.dispose();
  });

  test('电脑确认后才开放页面，离线禁止拆封新页', async () => {
    const state = new AppState();
    let confirmed = false;
    state.api = new TabletApi('http://pc/', 'device', async (url) => {
      if (url.includes('/tablet/role/open/1')) {
        return res({ opened: true, openedPages: 1 }, 200);
      }
      return res({ roleId: 'role-1', storyTitle: '测试', chapters: [], sourcePageCount: 5, openedPages: 1 }, 200);
    });
    expect(state.openPage(1, () => { confirmed = true; })).toBe(true);
    expect(state.openedPages).toBe(0);
    expect(confirmed).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.openedPages).toBe(1);
    expect(confirmed).toBe(true);

    state.setOnline(false);
    expect(state.openPage(2)).toBe(false);
    state.dispose();
  });

  test('认领被占角色返回提示并标红，断网失败后自己的角色仍可再点', async () => {
    let mine: string | null = null;
    let bookFails = false;
    let conflict = false;
    const handler: FetchLike = async (url) => {
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        return res({
          storyTitle: '甲',
          storyState: 'Ready',
          generation: 0,
          sessionId: 's1',
          roles: [
            { roleId: 'role-1', displayName: '一' },
            { roleId: 'role-2', displayName: '二' },
          ],
          cards: [],
          claimedRoles: mine ? [mine] : [],
          mine: mine ?? '',
        });
      }
      if (p === '/tablet/claim') {
        if (conflict) return res({ ok: false }, 409);
        mine = new URL(url).searchParams.get('roleId');
        return res({ claimed: true });
      }
      if (p === '/tablet/role/book') {
        if (bookFails) throw new Error('network');
        if (!mine) return res({}, 404);
        return res({ roleId: mine, storyTitle: '甲', chapters: [], sourcePageCount: 4, openedPages: 0 });
      }
      if (p === '/tablet/role/progress') return res({}, 404);
      if (p === '/tablet/public') return res({ sessionId: 's1', generation: 0, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (p === '/tablet/ui') return res({ sessionId: 's1', contentGeneration: 0, phaseTitle: '第一幕', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      return res({}, 404);
    };

    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'dev', handler);
    state.stage = 'waitingStory';
    await state.poll();
    // 开本后先显示「打开了」，点「选角」才进入选角
    expect(state.stage).toBe('opened');
    state.enterRolePick();
    expect(state.stage).toBe('pickRole');

    conflict = true;
    expect(await state.claim('role-2')).toBe('刚被别人选走了，换一个吧');
    expect(state.ownsOrFree('role-2')).toBe(false);

    conflict = false;
    bookFails = true;
    expect(await state.claim('role-1')).toBe('没连上电脑，请再点一次');
    expect(state.stage).toBe('pickRole');
    expect(state.ownsOrFree('role-1')).toBe(true);

    bookFails = false;
    expect(await state.claim('role-1')).toBeNull();
    // 选角后先进下载页，读本缓存同步过才进本
    expect(state.stage).toBe('downloading');
    state.dispose();
  });
});
