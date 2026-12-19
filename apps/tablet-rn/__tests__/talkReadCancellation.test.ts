import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike } from '../src/data/api';
import { TalkReadScope } from '../src/data/talkReadScope';

const response = (data: unknown) => ({
  status: 200, text: async () => JSON.stringify(data), headers: { get: () => 'application/json' },
  arrayBuffer: async () => new ArrayBuffer(0),
});

function inFlight() {
  const app = new AppState();
  const requests: { method: string; path: string; signal?: AbortSignal }[] = [];
  let finish = () => {};
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const fetcher: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    requests.push({ path, method: init!.method!, signal: init?.signal });
    await wait;
    return response({ ok: false, code: 'BUSY', message: '稍后重试' });
  };
  const api = new TabletApi('http://pc/', 'seat', fetcher);
  app.api = api;
  app.stage = 'inGame';
  app.myRoleId = 'one';
  app.ui = { ...app.ui, sessionId: 's', contentGeneration: 1, revision: 1, phaseId: 'a' };
  const read = api.readSubmissions(app.talkReadSignal);
  const post = api.submitSubmission('one', {
    sessionId: 's', generation: 1, revision: 1, phaseId: 'a', roleId: 'one',
  }, ['a']);
  return { app, requests, read, post, finish };
}

describe('对话只读请求的实际传输取消', () => {
  test.each(['advance', 'end', 'seat', 'release', 'phase', 'revision', 'session'] as const)(
    '%s 在等待网络或组件卸载前取消已发读取，不取消或重发写入', async action => {
      const { app, requests, read, post, finish } = inFlight();
      let transition: Promise<unknown> | undefined;
      try {
        expect(requests[0]?.signal?.aborted).toBe(false);
        if (action === 'advance') transition = app.executeFlow('Advance');
        if (action === 'end') transition = app.adminAction('end');
        if (action === 'release') app.release();
        if (action === 'seat') app.myRoleId = 'two';
        if (action === 'phase') app.ui = { ...app.ui, phaseId: 'b' };
        if (action === 'revision') app.ui = { ...app.ui, revision: 2 };
        if (action === 'session') app.ui = { ...app.ui, sessionId: 's2' };
        expect(requests[0]?.signal?.aborted).toBe(true);
        expect(requests[1]?.signal?.aborted).toBe(false);
        expect(requests.filter(r => r.method === 'POST' && r.path.startsWith('/tablet/submissions/'))).toHaveLength(1);
        if (transition) expect(app.talkReadSignal.aborted).toBe(true);
        finish();
        await transition;
        expect(app.talkReadSignal.aborted).toBe(false);
      } finally {
        finish();
        await Promise.allSettled([transition, read, post]);
        app.dispose();
      }
    },
  );

  test('换席后认领期间提前返回的环节不能被当成已应用，题目应重新读取', async () => {
    const app = new AppState();
    let release!: () => void;
    let started!: () => void;
    const bookLoading = new Promise<void>(resolve => { started = resolve; });
    const resumeBook = new Promise<void>(resolve => { release = resolve; });
    let mine = '';
    const api = new TabletApi('http://pc/', 'device', async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/catalog') return response({
        storyState: 'Ready', storyTitle: 'A', sessionId: 's1', generation: 1, sessionStarted: true,
        roles: [{roleId: 'r1', displayName: '1'}], claimedRoles: mine ? [mine] : [], mine,
      });
      if (path === '/tablet/claim') {
        mine = 'r1';
        return response({claimed: true, sessionId: 's1', roleId: mine, sessionStarted: true});
      }
      if (path === '/tablet/role/book') {
        started();
        await resumeBook;
        return response({roleId: mine, sourcePageCount: 3, openedPages: 0});
      }
      if (path === '/tablet/public') return response({sessionId: 's1', generation: 1, messages: []});
      if (path === '/tablet/ui') {
        const tag = '"current-table"';
        const cached = (init?.headers as Record<string, string> | undefined)?.['If-None-Match'] === tag;
        return {
          ...response({sessionId: 's1', contentGeneration: 1, phaseId: 'current', revision: 6}),
          status: cached ? 304 : 200,
          headers: {get: (key: string) => key.toLowerCase() === 'etag' ? tag : 'application/json'},
        };
      }
      return {...response({}), status: 404};
    });
    try {
      app.api = api;
      app.stage = 'pickRole';
      app.catalog = {...app.catalog, storyTitle: 'A'};
      await app.poll();
      app.enterRolePick();
      const claiming = app.claim('r1');
      await bookLoading;
      await app.poll();
      expect(app.stage).toBe('pickRole');
      release();
      expect(await claiming).toBeNull();
      app.skipDownload();
      await app.poll();
      await app.poll();
      expect(app.stage).toBe('inGame');
      expect(app.myRoleId).toBe('r1');
      expect(app.ui).toMatchObject({sessionId: 's1', phaseId: 'current', revision: 6});
      expect(app.talkReadSignal.aborted).toBe(false);
    } finally {
      release();
      app.dispose();
    }
  });

  test('旧刷新晚到不能重新开启旧读取；切换动作和当前快照都完成才能继续', () => {
    const scope = new TalkReadScope();
    const before = scope.signal;
    const finish = scope.pause();
    scope.awaitSnapshot();
    const lateTicket = scope.snapshotTicket;
    scope.awaitSnapshot();
    const currentTicket = scope.snapshotTicket;
    expect(before.aborted).toBe(true);
    expect(scope.acceptSnapshot(lateTicket)).toBe(false);
    expect(finish()).toBe(false);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.acceptSnapshot(currentTicket)).toBe(true);
    expect(scope.signal.aborted).toBe(false);
    expect(before.aborted).toBe(true);
  });

  test('普通刷新不切断读取，两次切换交错时旧响应不能独自恢复轮询', async () => {
    const { app, requests, read, post, finish } = inFlight();
    try {
      app.ui = { ...app.ui, hint: 'a' };
      app.notify();
      expect(requests[0]?.signal?.aborted).toBe(false);
      const first = app.executeFlow('Advance');
      const second = app.adminAction('end');
      expect(app.talkReadSignal.aborted).toBe(true);
      app.ui = { ...app.ui, phaseId: 'new' };
      expect(app.talkReadSignal.aborted).toBe(true);
      finish();
      await Promise.all([first, second]);
      expect(app.talkReadSignal.aborted).toBe(false);
      expect(requests[1]?.signal?.aborted).toBe(false);
    } finally {
      finish();
      await Promise.allSettled([read, post]);
      app.dispose();
    }
  });
});
