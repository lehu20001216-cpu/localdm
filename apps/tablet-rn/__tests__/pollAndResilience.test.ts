import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { resetMemoryKeyValueStore } from '../src/data/storage';

function jsonRes(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class FakePc {
  storyState = 'Ready';
  title = '甲';
  generation = 0;
  mine: string | null = null;
  bookFails = false;
  handbookPageCount = 0;
  sessionId = 's1';
  hostBusy = false;
  hostSpeaking = false;
  phaseTitle = '第一幕';
  phaseIndex = 1;
  phaseCount = 3;
  messages: Array<Record<string, unknown>> = [];
  readingProgressWrites: Array<Record<string, unknown>> = [];
  progressReads: Promise<HttpResponseLike>[] = [];
  progressPosts: Promise<HttpResponseLike>[] = [];
  progressPage = 1;
  claimEpoch = 1;
  speechRequests: Array<Record<string, unknown>> = [];
  captureSpeechRequests = false;
  pendingCatalog: { promise: Promise<HttpResponseLike>; resolve: (r: HttpResponseLike) => void } | null = null;
  pendingPublic: Promise<HttpResponseLike> | null = null;
  pendingUi: Promise<HttpResponseLike> | null = null;
  pendingWhisper: Promise<HttpResponseLike> | null = null;
  tableEntered: (() => void) | null = null;
  catalogCalls = 0;
  publicCalls = 0;
  uiCalls = 0;
  hostModelLabel?: unknown;
  floorRequests = 0;
  reachable = true;

  say(text: string) {
    this.messages.push({
      sequence: this.messages.length + 1,
      author: 'Host',
      kind: 'HostReply',
      text,
      createdAt: '2026-11-13T10:00:00Z',
    });
  }

  handle: FetchLike = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname;
    if (path.startsWith('/tablet/floor')) this.floorRequests++;
    if (path === '/tablet/catalog') {
      this.catalogCalls++;
      if (!this.reachable) return jsonRes({ ok: false }, 503);
      if (this.pendingCatalog) return this.pendingCatalog.promise;
      return jsonRes({
        storyTitle: this.title,
        storyState: this.storyState,
        generation: this.generation,
        sessionId: this.sessionId,
        roles: [
          { roleId: 'role-1', displayName: '一' },
          { roleId: 'role-2', displayName: '二' },
        ],
        cards: [],
        claimedRoles: this.mine ? [this.mine] : [],
        mine: this.mine ?? '',
        taskIdentity: this.mine ? {
          sessionId: this.sessionId, generation: this.generation, roleId: this.mine,
          claimEpoch: this.claimEpoch, transitionEpoch: 0, instanceId: 'server-instance',
        } : undefined,
      });
    }
    if (path === '/tablet/claim') {
      this.mine = u.searchParams.get('roleId');
      return jsonRes({ claimed: true });
    }
    if (path === '/tablet/say' && this.captureSpeechRequests) {
      if (typeof init?.body === 'string') this.speechRequests.push(JSON.parse(init.body));
      return jsonRes({ ok: true, code: 'ACCEPTED', message: '已发送' });
    }
    if (path === '/tablet/role/book') {
      if (this.bookFails) throw new Error('timeout');
      if (!this.mine) return jsonRes({}, 404);
      return jsonRes({
        roleId: this.mine,
        storyTitle: this.title,
        chapters: [],
        sourcePageCount: 3,
        handbookPageCount: this.handbookPageCount,
        openedPages: 0,
      });
    }
    if (path === '/tablet/role/progress') {
      if (init?.method === 'POST') {
        if (typeof init.body === 'string') {
          const body: unknown = JSON.parse(init.body);
          if (isRecord(body)) this.readingProgressWrites.push(body);
        }
        return this.progressPosts.shift() ?? jsonRes({ saved: true });
      }
      return this.progressReads.shift() ?? jsonRes({
        identity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: this.mine,
          claimEpoch: this.claimEpoch,
          transitionEpoch: 0,
          instanceId: 'server-instance',
        },
        characterOffset: 0,
        settings: { sourcePageNumber: this.progressPage },
      });
    }
    if (path === '/tablet/public') {
      this.publicCalls++;
      if (this.pendingPublic) return this.pendingPublic;
      const after = Number.parseInt(u.searchParams.get('after') ?? '0', 10);
      const fresh = this.messages.filter((m) => Number(m.sequence) > after);
      return jsonRes({
        sessionId: this.sessionId,
        generation: this.generation,
        messages: fresh,
        nextSequence: this.messages.length,
        host: { busy: this.hostBusy, speaking: this.hostSpeaking },
      });
    }
    if (path === '/tablet/ui') {
      this.uiCalls++;
      this.tableEntered?.();
      if (this.pendingUi) return this.pendingUi;
      return jsonRes({
        hostModelLabel: this.hostModelLabel,
        sessionId: this.sessionId,
        contentGeneration: this.generation,
        phaseTitle: this.phaseTitle,
        phaseIndex: this.phaseIndex,
        phaseCount: this.phaseCount,
        hint: null,
        phases: [],
        controlsNote: '由主持人在电脑上操作',
        pendingMaterialCount: 0,
        releasedMaterialCount: 0,
      });
    }
    if (path === '/tablet/whisper') {
      return this.pendingWhisper ?? jsonRes({
        sessionId: this.sessionId,
        generation: this.generation,
        roleId: this.mine,
        messages: [],
      });
    }
    return jsonRes({}, 404);
  };
}

function makeDeferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function connectFake(pc: FakePc): Promise<AppState> {
  const state = new AppState();
  state.loadFixtures();
  state.skipDownload();
  state.api = new TabletApi('http://pc:5188/', 'device-0123456789abcdef', pc.handle, 'secret-0123456789abcdef0123456789abcdef');
  state.stage = 'waitingStory';
  await state.poll();
  return state;
}

describe('轮询容错与加载不卡死', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
    TabletApi.resetMemoryCredentialsForTest();
  });

  test('loadFixtures 与本地凭证生成不挂起且持久化设备 ID 与 Secret', async () => {
    const state = new AppState();
    state.loadFixtures();
    expect(state.catalog.roles.length).toBeGreaterThan(0);

    const id1 = await TabletApi.deviceId();
    const id2 = await TabletApi.deviceId();
    const sec1 = await TabletApi.deviceSecret();
    const sec2 = await TabletApi.deviceSecret();
    expect(id1).toHaveLength(32);
    expect(id1).toBe(id2);
    expect(sec1).toHaveLength(64);
    expect(sec1).toBe(sec2);

    await TabletApi.saveAddress('192.168.1.20:5188');
    expect(await TabletApi.savedAddress()).toBe('192.168.1.20:5188');
    await TabletApi.clearAddress();
    expect(await TabletApi.savedAddress()).toBeNull();
  });

  test('T5 同局仅公开模型变更即更新，未知原始 ID、非文本和旧端无字段时隐藏', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    try {
      const current = () => (state.ui as { hostModelLabel?: string }).hostModelLabel;
      expect(current()).toBeUndefined();
      for (const label of ['GPT 6.2 Sol', 'GPT 6.1 Sol', 'GPT 6 Luna', 'GPT 5.4', 'O3', 'Claude Sonnet 5.5', 'Claude Opus 5.5']) {
        pc.hostModelLabel = label;
        await state.poll();
        expect(current()).toBe(label);
      }
      for (const value of ['private-provider/custom-id', 'GPT 6.2 Sol · private', ['GPT 6 Luna'], undefined]) {
        pc.hostModelLabel = 'GPT 6.2 Sol';
        await state.poll();
        expect(current()).toBe('GPT 6.2 Sol');
        pc.hostModelLabel = value;
        await state.poll();
        expect(current()).toBeUndefined();
      }
    } finally { state.dispose(); }
  });

  test('同步桌面和消息时不再请求发言队列', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    try {
      await state.poll();
      expect(pc.uiCalls).toBe(2);
      expect(pc.publicCalls).toBe(2);
      expect(pc.floorRequests).toBe(0);
    } finally {
      state.dispose();
    }
  });

  test('语音转写后的平板发言携带该次 recordingId 与 recordingSeq', async () => {
    const pc = new FakePc();
    pc.captureSpeechRequests = true;
    const state = await connectFake(pc);
    state.myRoleId = 'role-1';

    const result = await state.say('识别出的发言', { recordingId: 'recording-1', recordingSeq: 42 });

    expect(result).toEqual({ ok: true, message: '已发送' });
    expect(pc.speechRequests).toEqual([{
      text: '识别出的发言',
      sessionId: 's1',
      generation: 0,
      roleId: 'role-1',
      recordingId: 'recording-1',
      recordingSeq: 42,
    }]);
  });

  test('无映射旧包不展示回合入口，仍按下一页长按拆封', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    try {
      expect(state.availableBookRounds).toEqual([]);
      expect(await state.openRound('round-1')).toBe(false);
      expect(state.openPage(2)).toBe(false);
      expect(state.openPage(1)).toBe(true);
    } finally { state.dispose(); }
  });

  test('回合拆封只发回合与身份，断线重试只增已拆页，不写阅读进度', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const identity = {
      sessionId: 's1', generation: 0, roleId: pc.mine, claimEpoch: 1, transitionEpoch: 0, instanceId: 'server-instance',
    };
    const calls: unknown[] = [];
    const orig = pc.handle;
    let opened = 0;
    pc.handle = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/role/book') return jsonRes({
        roleId: pc.mine, storyTitle: pc.title, sourcePageCount: 3, openedPages: opened, chapters: [],
        roundUnseal: { binding: 'device-round', identity, rounds: [{ roundId: 'round-1', endPage: 2 }, { roundId: 'round-2', endPage: 3 }] },
      });
      if (path === '/tablet/role/open-round/round-1') {
        calls.push(JSON.parse(String(init?.body)));
        opened = 2;
        if (calls.length === 1) throw new Error('dropped response');
        return jsonRes({ opened: true, openedPages: opened });
      }
      return orig(url, init);
    };
    const state = await connectFake(pc);
    try {
      expect(state.availableBookRounds).toEqual(['round-1', 'round-2']);
      expect(await state.openRound('round-1')).toBe(false);
      expect(state.openedPages).toBe(0);
      expect(await state.openRound('round-1')).toBe(true);
      expect(state.openedPages).toBe(2);
      expect(state.page).toBe(1);
      expect(state.availableBookRounds).toEqual(['round-2']);
      expect(await state.openRound('round-1')).toBe(false);
      expect(calls).toEqual([{ identity, binding: 'device-round' }, { identity, binding: 'device-round' }]);
      expect(pc.readingProgressWrites).toHaveLength(0);
    } finally { state.dispose(); }
  });

  test('回合拆封冲突或等待响应时已换角色，不能把旧回合套到新角色', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const delayed = makeDeferred<HttpResponseLike>();
    const orig = pc.handle;
    let attempt = 0;
    pc.handle = async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/role/book') return jsonRes({
        roleId: pc.mine, storyTitle: pc.title, sourcePageCount: 3, openedPages: 0, chapters: [],
        roundUnseal: { binding: 'device-round', identity: { sessionId: 's1', roleId: 'role-1', generation: 0,
          claimEpoch: 1, transitionEpoch: 0, instanceId: 'server-instance' }, rounds: [{ roundId: 'round-1', endPage: 2 }] },
      });
      if (path === '/tablet/role/open-round/round-1') {
        if (++attempt === 1) return jsonRes({ opened: false, openedPages: 3 }, 409);
        return delayed.promise;
      }
      return orig(url, init);
    };
    const state = await connectFake(pc);
    try {
      expect(await state.openRound('round-1')).toBe(false);
      expect(state.openedPages).toBe(0);
      const old = state.openRound('round-1');
      pc.mine = 'role-2';
      await state.poll();
      delayed.resolve(jsonRes({ opened: true, openedPages: 2 }));
      expect(await old).toBe(false);
      expect(state.availableBookRounds).toEqual([]);
      expect(state.openedPages).toBe(0);
      expect(attempt).toBe(2);
    } finally { state.dispose(); }
  });

  test('阅读进度上报回传读取时的完整服务端身份', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);

    state.setPage(2);
    for (let i = 0; i < 10 && pc.readingProgressWrites.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pc.readingProgressWrites).toHaveLength(1);
    expect(pc.readingProgressWrites[0]?.identity).toEqual({
      sessionId: 's1',
      generation: 0,
      roleId: 'role-1',
      claimEpoch: 1,
      transitionEpoch: 0,
      instanceId: 'server-instance',
    });

    state.myRoleId = 'role-2';
    state.setPage(3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pc.readingProgressWrites).toHaveLength(1);
    state.dispose();
  });

  test('读取进度临时失败不挡入局，后续轮询找回上次页码和写入身份', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    pc.progressPage = 3;
    pc.progressReads.push(Promise.resolve(jsonRes({}, 503)));
    const state = await connectFake(pc);
    try {
      expect(state.stage).toBe('inGame');
      await state.poll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.page).toBe(3);
      expect(pc.readingProgressWrites).toHaveLength(0);
      state.setPage(2);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites).toMatchObject([{ sourcePageNumber: 2, identity: { roleId: 'role-1' } }]);
    } finally { state.dispose(); }
  });

  test('进度接口暂时回传残缺身份时不采信页码，下一轮补读不丢本地翻页', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    pc.progressPage = 3;
    pc.progressReads.push(Promise.resolve(jsonRes({
      identity: { roleId: pc.mine }, settings: { sourcePageNumber: 3 },
    })));
    const state = await connectFake(pc);
    try {
      expect(state.page).toBe(2); // loadFixtures starts on page two.
      expect(pc.progressReads).toHaveLength(0);
      state.setPage(1);
      expect(pc.readingProgressWrites).toHaveLength(0);
      await state.poll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.page).toBe(1);
      expect(pc.readingProgressWrites).toMatchObject([
        { sourcePageNumber: 1, identity: { roleId: pc.mine, claimEpoch: 1, instanceId: 'server-instance' } },
      ]);
    } finally { state.dispose(); }
  });

  test('旧局阅读进度补读晚到，不能覆盖新局同名角色的页码或补发旧页', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const delayed = makeDeferred<HttpResponseLike>();
    pc.progressReads.push(Promise.resolve(jsonRes({}, 503)), delayed.promise);
    const state = await connectFake(pc);
    try {
      state.setPage(2);
      await state.poll();
      expect(pc.progressReads).toHaveLength(0);
      pc.generation++;
      pc.progressPage = 3;
      // 规格第 4 节 15 行：代次变化先作废旧角色并回到 opened，下一轮同步新代次。
      await state.poll();
      await state.poll();
      expect(state.page).toBe(3);
      delayed.resolve(jsonRes({
        identity: { roleId: pc.mine, sessionId: 's1', generation: 0, claimEpoch: 1, transitionEpoch: 0, instanceId: 'server-instance' },
        settings: { sourcePageNumber: 1 },
      }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.page).toBe(3);
      expect(pc.readingProgressWrites).toHaveLength(0);
      state.setPage(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites).toMatchObject([{ sourcePageNumber: 1, identity: { generation: pc.generation } }]);
    } finally { state.dispose(); }
  });

  test('补读身份期间已经翻页则不回跳，只补发最后一页', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    pc.progressReads.push(Promise.resolve(jsonRes({}, 503)));
    const state = await connectFake(pc);
    try {
      state.setPage(2);
      state.setPage(3);
      await state.poll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.page).toBe(3);
      expect(pc.readingProgressWrites.map(w => w.sourcePageNumber)).toEqual([3]);
    } finally { state.dispose(); }
  });

  test('阅读进度串行写入，网络失败后只重试最新页，成功后停止重试', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const first = makeDeferred<HttpResponseLike>();
    pc.progressPosts.push(first.promise, Promise.resolve(jsonRes({}, 503)));
    const state = await connectFake(pc);
    try {
      state.setPage(2);
      state.setPage(1);
      state.setPage(3);
      const before = pc.readingProgressWrites.map(w => w.sourcePageNumber);
      first.resolve(jsonRes({ saved: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(before).toEqual([2]);
      expect(pc.readingProgressWrites.map(w => w.sourcePageNumber)).toEqual([2, 3]);
      await state.poll();
      await state.poll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites.map(w => w.sourcePageNumber)).toEqual([2, 3, 3]);
    } finally { state.dispose(); }
  });

  test('进度写入遇到认领冲突时不把旧页码重放给下一位持有者', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const first = makeDeferred<HttpResponseLike>();
    pc.progressPosts.push(first.promise);
    const state = await connectFake(pc);
    try {
      state.setPage(2);
      state.setPage(3);
      first.resolve(jsonRes({ saved: false, code: 'STALE_CONTEXT' }, 409));
      await new Promise((resolve) => setTimeout(resolve, 0));
      pc.mine = 'role-2';
      await state.poll();
      await state.poll();
      expect(state.myRoleId).toBe('role-2');
      expect(pc.readingProgressWrites.map(w => w.sourcePageNumber)).toEqual([2]);
      state.setPage(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites[1]).toMatchObject({ sourcePageNumber: 1, identity: { roleId: 'role-2' } });
    } finally { state.dispose(); }
  });

  test('恢复进度时同角色已重新认领，不重放上一轮待写页码', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    pc.progressReads.push(Promise.resolve(jsonRes({}, 503)));
    const state = await connectFake(pc);
    try {
      state.setPage(3);
      pc.claimEpoch++;
      await state.poll();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites).toHaveLength(0);
      expect(state.page).toBe(1);
      state.setPage(2);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pc.readingProgressWrites).toMatchObject([{ sourcePageNumber: 2, identity: { claimEpoch: 2 } }]);
    } finally { state.dispose(); }
  });

  test('normalizeAddress 自动补全端口 5188 并保留 IPv6', () => {
    expect(AppState.normalizeAddress('192.168.1.20')).toBe('192.168.1.20:5188');
    expect(AppState.normalizeAddress('http://192.168.1.20:5199/tablet')).toBe('192.168.1.20:5199');
    expect(AppState.normalizeAddress('   ')).toBe('');
  });

  test('断网重连复用已下载页面，只下载缺失页面', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const requests: string[] = [];
    const original = pc.handle;
    let failThird = true;
    pc.handle = async (url, init) => {
      const path = new URL(url).pathname;
      if (path.startsWith('/tablet/role/source/')) {
        if (init?.method === 'HEAD') {
          return { status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' };
        }
        requests.push(path);
        const bytes = new Uint8Array([1, 2, Number(path.split('/').pop())]);
        return { status: path.endsWith('/3') && failThird ? 404 : 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => bytes.buffer, text: async () => '' };
      }
      return original(url, init);
    };
    const state = await connectFake(pc);
    for (let i = 0; i < 100 && (state.readerCacheBusy || requests.length < 3); i++) await new Promise(r => setTimeout(r, 10));
    expect(state.readerCache.ready).toBe(2);
    requests.length = 0;
    failThird = false;
    state.setOnline(false);
    await state.poll();
    for (let i = 0; i < 100 && (state.readerCacheBusy || requests.length < 1); i++) await new Promise(r => setTimeout(r, 10));
    expect(requests).toEqual(['/tablet/role/source/3']);
    expect(state.readerCache.ready).toBe(3);
    state.dispose();
  });

  test('a failed control poll is not a retry until the next actual request', async () => {
    const { friction } = require('../src/data/friction') as typeof import('../src/data/friction');
    const pc = new FakePc();
    const app = await connectFake(pc);
    try {
      await friction.flush();
      const count = () => friction.report().ranked.find(r => r.event === 'http_409_503_retry')?.count ?? 0;
      const before = count();
      pc.reachable = false;
      await app.poll();
      expect(count()).toBe(before);
      pc.reachable = true;
      await app.poll();
      await app.poll();
      expect(count()).toBe(before + 1);
    } finally { app.dispose(); }
  });

  test('连续 3 次失败才离线，恢复后同步公开消息与 UI', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    expect(state.online).toBe(true);
    expect(state.stage).toBe('inGame');

    pc.reachable = false;
    pc.publicCalls = 0;
    pc.uiCalls = 0;

    await state.poll();
    expect(state.online).toBe(true);
    await state.poll();
    expect(state.online).toBe(true);
    await state.poll();
    expect(state.online).toBe(false);

    pc.reachable = true;
    await state.poll();
    expect(state.online).toBe(true);
    expect(state.reconnectAttempt).toBe(0);
    expect(pc.publicCalls).toBe(1);
    expect(pc.uiCalls).toBe(1);
    state.dispose();
  });

  test('未完成的 poll 不允许重入或堆积', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    pc.catalogCalls = 0;
    pc.publicCalls = 0;
    pc.uiCalls = 0;

    const gate = makeDeferred<HttpResponseLike>();
    pc.pendingCatalog = gate;

    const first = state.poll();
    await Promise.all([state.poll(), state.poll(), state.refreshNow()]);
    expect(pc.catalogCalls).toBe(1);
    expect(pc.publicCalls).toBe(0);
    expect(pc.uiCalls).toBe(0);

    pc.pendingCatalog = null;
    gate.resolve(
      jsonRes({
        storyTitle: pc.title,
        storyState: 'Ready',
        generation: 0,
        sessionId: 's1',
        roles: [{ roleId: 'role-1', displayName: '一' }],
        cards: [],
        claimedRoles: ['role-1'],
        mine: 'role-1',
      }),
    );
    await first;
    expect(pc.catalogCalls).toBe(1);
    expect(pc.publicCalls).toBe(1);
    expect(pc.uiCalls).toBe(1);
    state.dispose();
  });

  test('慢私聊历史不阻塞同轮公屏与状态轮询', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    const delayedWhisper = makeDeferred<HttpResponseLike>();
    pc.pendingWhisper = delayedWhisper.promise;
    pc.say('慢私聊期间收到的公屏消息');

    let pollFinished = false;
    const polling = state.poll().then(() => { pollFinished = true; });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const finishedBeforeWhisper = pollFinished;

    delayedWhisper.resolve(jsonRes({
      sessionId: pc.sessionId,
      generation: pc.generation,
      roleId: pc.mine,
      messages: [{ sequence: 1, role: 'assistant', text: '独立到达的私聊历史', createdAt: '2026-12-01T10:00:00Z' }],
    }));
    await polling;
    for (let i = 0; i < 100 && state.whisperMessages.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));

    expect(finishedBeforeWhisper).toBe(true);
    expect(state.messages.map((message) => message.text)).toContain('慢私聊期间收到的公屏消息');
    expect(state.whisperMessages.map((message) => message.text)).toEqual(['独立到达的私聊历史']);
    state.dispose();
  });

  test.each(['generation', 'session', 'resync'] as const)('F-002：%s 不一致时整轮丢弃，下一轮从零同步', async (mode) => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    pc.say('旧局');
    await state.poll();
    expect(state.messages.map(m => m.text)).toEqual(['旧局']);

    const pub = makeDeferred<HttpResponseLike>();
    const ui = makeDeferred<HttpResponseLike>();
    const entered = makeDeferred<void>();
    pc.title = '候选目录';
    pc.pendingPublic = pub.promise;
    pc.pendingUi = ui.promise;
    pc.tableEntered = () => entered.resolve(undefined);
    const pending = state.poll();
    await entered.promise;
    // UI 先返回，旧的公开消息最后返回；三份响应还未合并。
    ui.resolve(jsonRes({
      sessionId: mode === 'session' ? 's2' : 's1',
      contentGeneration: mode === 'generation' ? 1 : 0,
      phaseTitle: '错误阶段',
    }));
    pub.resolve(jsonRes({
      sessionId: 's1', generation: 0, resyncRequired: mode === 'resync',
      messages: [{ sequence: 99, text: '错误消息' }], nextSequence: 99,
    }));
    await pending;
    expect(state.catalog.storyTitle).toBe('甲');
    expect(state.messages).toEqual([]);
    expect(state.ui.phaseTitle).not.toBe('错误阶段');
    expect(state.pendingToast).toBeNull();

    pc.pendingPublic = null;
    pc.pendingUi = null;
    pc.tableEntered = null;
    pc.generation = 1;
    pc.title = '新目录';
    pc.phaseTitle = '新阶段';
    pc.messages = [];
    pc.say('新局第一条');
    // 规格第 4 节 15 行：换本/换代次先作废旧角色并回到 opened，下一轮同步新代次。
    await state.poll();
    await state.poll();
    expect(state.catalog.storyTitle).toBe('新目录');
    expect(state.messages.map(m => m.text)).toEqual(['新局第一条']);
    expect(state.ui.phaseTitle).toBe('新阶段');
    state.dispose();
  });

  test('F-005：旧发言响应晚到不锁定新局主持状态', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    const response = makeDeferred<HttpResponseLike>();
    const entered = makeDeferred<void>();
    let body: Record<string, unknown> = {};
    const oldApi = state.api!;
    state.api = new TabletApi(oldApi.base, oldApi.device, async (url, init) => {
      if (new URL(url).pathname === '/tablet/say') {
        body = JSON.parse(String(init?.body));
        entered.resolve(undefined);
        return response.promise;
      }
      return pc.handle(url, init);
    }, oldApi.secret);
    const pending = state.say('合成旧发言');
    await entered.promise;
    expect(body).toMatchObject({ sessionId: 's1', generation: 0, roleId: 'role-1' });
    pc.generation = 1;
    await state.poll();
    expect(state.hostBusy).toBe(false);
    response.resolve(jsonRes({ ok: true, message: '已发送' }, 202));
    expect((await pending).ok).toBe(false);
    expect(state.hostBusy).toBe(false);
    state.dispose();
    oldApi.close();
  });

  test('电脑未开剧本时等待，开了剧本后先在本地停留开本揭晓，点「去选角色」再进入选角', async () => {
    const pc = new FakePc();
    pc.storyState = 'None';
    const state = await connectFake(pc);
    expect(state.stage).toBe('waitingStory');
    expect(state.online).toBe(true);

    // 规格：开本后先显示「打开了」，点「选角」才进入选角
    pc.storyState = 'Ready';
    await state.poll();
    expect(state.stage).toBe('opened');
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.storyTitle.length).toBeGreaterThan(0);

    state.enterRolePick();
    expect(state.stage).toBe('pickRole');
    state.dispose();
  });

  test('App 重开时电脑还记着认领则直接回到阅读页；电脑释放后退回选角色', async () => {
    const pc = new FakePc();
    pc.mine = 'role-2';
    const state = await connectFake(pc);
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('role-2');

    pc.mine = null;
    await state.poll();
    expect(state.stage).toBe('pickRole');
    expect(state.myRoleId).toBeNull();
    state.dispose();
  });

  test('重新开始本局：清掉旧对话、草稿页与未认领回选角色', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    const state = await connectFake(pc);
    pc.say('欢迎');
    await state.poll();
    expect(state.messages.map((m) => m.text)).toEqual(['欢迎']);
    state.addScratchpadPage();
    expect(state.scratchpadPageCount).toBe(2);

    pc.generation = 1;
    pc.mine = null;
    pc.messages = [];
    await state.poll();
    expect(state.stage).toBe('opened');
    state.enterRolePick();
    expect(state.stage).toBe('pickRole');
    expect(state.messages).toHaveLength(0);
    expect(state.scratchpadPageCount).toBe(1);
    state.dispose();
  });

  test('旧连接 poll 挂起时不阻塞新连接；disconnect 后晚到响应不写回', async () => {
    const oldPc = new FakePc();
    oldPc.mine = 'role-1';
    const state = await connectFake(oldPc);

    const gate = makeDeferred<HttpResponseLike>();
    oldPc.pendingCatalog = gate;
    const oldPoll = state.poll();

    const newPc = new FakePc();
    newPc.title = '新剧本';
    newPc.mine = 'role-2';
    state.setTestTransport({ fetchFn: newPc.handle });
    await state.connect('new-pc:5188');
    state.skipDownload();
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('role-2');
    expect(state.catalog.storyTitle).toBe('新剧本');

    gate.resolve(jsonRes({}, 500));
    await oldPoll;
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('role-2');

    const lateGate = makeDeferred<HttpResponseLike>();
    newPc.pendingCatalog = lateGate;
    const latePoll = state.poll();
    await state.disconnect();
    lateGate.resolve(jsonRes({}, 500));
    await latePoll;
    expect(state.stage).toBe('connect');
    expect(state.api).toBeNull();
    state.dispose();
  });

  test('release() 完整清理对局状态；sessionId 变更不跳过 ui 与 host 状态更新', async () => {
    const pc = new FakePc();
    pc.mine = 'role-1';
    pc.handbookPageCount = 4;
    const state = await connectFake(pc);
    pc.say('主持回复');
    await state.poll();
    state.select('manual');
    state.setHandbookPage(3);
    state.addHostMessage('额外消息');
    expect(state.unreadTalk).toBeGreaterThan(0);

    pc.sessionId = 's2';
    pc.messages = [];
    pc.hostBusy = true;
    pc.hostSpeaking = true;
    pc.phaseTitle = '第二幕';
    pc.phaseIndex = 2;
    pc.phaseCount = 4;
    await state.poll();
    expect(state.unreadTalk).toBe(0);
    expect(state.hostBusy).toBe(true);
    expect(state.hostSpeaking).toBe(true);
    expect(state.ui.phaseTitle).toBe('第二幕');
    expect(state.ui.phaseIndex).toBe(2);

    state.release();
    expect(state.stage).toBe('pickRole');
    expect(state.myRoleId).toBeNull();
    expect(state.section).toBe('book');
    expect(state.handbookPage).toBe(1);
    expect(state.messages).toHaveLength(0);
    expect(state.unreadTalk).toBe(0);
    expect(state.hostBusy).toBe(false);
    expect(state.hostSpeaking).toBe(false);
    state.dispose();
  });
});

describe('Host replay and HTTP recovery', () => {
  const pc = new FakePc();
  const ids = () => app.messages.map((m) => m.sequence);
  const event = (id: number, body: object, type = 'public_message') =>
    'id: ' + id + '\nevent: ' + type + '\ndata: ' + JSON.stringify({
      type, sessionId: pc.sessionId, generation: pc.generation, ...body,
    }) + '\n\n';
  const draft = (id: number, text: string) => event(id, { messageId: 'host-1', text }, 'public_stream');
  const flush = async (ms = 0) => {
    await jest.advanceTimersByTimeAsync(ms);
    for (let n = 0; n < 30; n++) await Promise.resolve();
  };
  const send = (payload: string) => stream.enqueue(new TextEncoder().encode(payload));
  let app: AppState;
  let stream: ReadableStreamDefaultController<Uint8Array>;
  let after: number[];
  let cursors: (string | undefined)[];

  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    resetMemoryKeyValueStore();
    TabletApi.resetMemoryCredentialsForTest();
    pc.mine = 'role-1';
    pc.generation = 1;
    pc.hostBusy = false;
    pc.messages = [];
    after = [];
    cursors = [];
    app = new AppState();
    app.setTestTransport({
      rng: () => 0.5,
      fetchFn: async (url, opts) => {
        const u = new URL(url);
        if (u.pathname !== '/tablet/public') return pc.handle(url, opts);
        const cursor = Number(u.searchParams.get('after'));
        after.push(cursor);
        // Match the desktop source's bounded page size, including a partial last page.
        const messages = pc.messages.slice(cursor, cursor + 200);
        return jsonRes({
          messages, sessionId: pc.sessionId, generation: pc.generation,
          nextSequence: cursor + messages.length, host: { busy: pc.hostBusy, speaking: false },
        });
      },
      liveConnector: async (_, opts) => {
        cursors.push(opts.headers['Last-Event-ID']);
        return { status: 200, body: new ReadableStream<Uint8Array>({ start(c) { stream = c; } }) };
      },
    });
    await app.connect('synthetic.invalid:5188');
    app.skipDownload();
    await flush();
    expect(app.isSseConnected).toBe(true);
    expect(app.stage).toBe('inGame');
    after = [];
  });

  afterEach(() => {
    app.dispose();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test.each([
    { order: [2], watermark: 2 },
    { order: [3, 1, 1], watermark: 3 },
    { order: [1, 2], watermark: 4 },
    { order: [3, 2, 1, 2], watermark: 3 },
  ])('delivers the missing prefix once: $order through $watermark', async ({ order, watermark }) => {
    for (let n = 1; n <= watermark; n++) {
      pc.say('hint ' + n);
      pc.messages[n - 1]!.messageId = 'host-' + n;
    }
    const payload = { messages: order.map(n => pc.messages[n - 1]), nextSequence: watermark };
    send(event(10, payload) + event(11, payload));
    await flush();
    expect(ids()).toEqual(pc.messages.map(m => m.sequence));
    expect(app.unreadTalk).toBe(watermark);
    if (new Set(order).size === watermark) expect(after).toEqual([]);
  });

  test('drains all durable pages when reconnecting without replay', async () => {
    stream.close();
    await flush();
    for (let i = 0; i < 613; i++) pc.say('hint ' + i);
    await flush(1002);
    await flush();
    expect(after).toEqual([0, 200, 400, 600]);
    expect(ids()).toEqual(pc.messages.map(m => m.sequence));
  });

  test('keeps new previews, ignores old snapshots, and allows a lower cursor on a new connection', async () => {
    send(draft(8, 'new') + draft(7, 'old'));
    await flush();
    expect(app.streamingPublicMessage?.text).toBe('new');
    stream.close();
    await flush(1002);
    expect(cursors.at(-1)).toBe('8');
    send(draft(1, 'restarted'));
    await flush();
    expect(app.streamingPublicMessage?.text).toBe('restarted');
  });

  test('an interrupted preview clears only after an idle host or durable final', async () => {
    pc.hostBusy = true;
    send(draft(8, 'unfinished'));
    await flush();
    stream.close();
    await flush(1002);
    expect(app.streamingPublicMessage?.text).toBe('unfinished');
    pc.hostBusy = false;
    await app.refreshNow();
    expect(app.streamingPublicMessage).toBeNull();
    pc.say('final');
    pc.messages[0]!.messageId = 'host-1';
    send(event(9, { message: pc.messages[0] }) + draft(10, 'late'));
    await flush();
    expect(ids()).toEqual([1]);
    expect(app.streamingPublicMessage).toBeNull();
  });
});
