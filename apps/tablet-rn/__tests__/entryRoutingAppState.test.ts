import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { OfflineReaderCache, MemoryReaderCacheStorage } from '../src/data/offlineReaderCache';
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

class FakePc {
  storyState: 'None' | 'Preparing' | 'Ready' = 'Ready';
  storyTitle = '剧本A';
  packageId = 'pkg-a';
  sessionId = 'sess-1';
  generation = 1;
  sessionStarted = true;
  mine: string | null = 'r1';
  claimedRoles: string[] = ['r1'];
  claimEpoch = 1;
  bookGate: Promise<void> | null = null;
  bookCalls = 0;

  handle: FetchLike = async (url) => {
    const u = new URL(url);
    const path = u.pathname;
    if (path === '/tablet/catalog') {
      return jsonRes({
        storyState: this.storyState,
        storyTitle: this.storyTitle,
        packageId: this.packageId,
        sessionId: this.sessionId,
        generation: this.generation,
        sessionStarted: this.sessionStarted,
        roles: [
          { roleId: 'r1', displayName: '甲' },
          { roleId: 'r2', displayName: '乙' },
        ],
        cards: [],
        claimedRoles: this.claimedRoles,
        mine: this.mine ?? '',
        taskIdentity: this.mine
          ? {
              sessionId: this.sessionId,
              generation: this.generation,
              roleId: this.mine,
              claimEpoch: this.claimEpoch,
              transitionEpoch: 0,
              instanceId: 'pc-instance',
            }
          : undefined,
      });
    }
    if (path === '/tablet/claim') {
      const roleId = u.searchParams.get('roleId') ?? 'r1';
      this.mine = roleId;
      this.claimedRoles = [roleId];
      this.claimEpoch += 1;
      return jsonRes({
        claimed: true,
        roleId,
        sessionId: this.sessionId,
        claimEpoch: this.claimEpoch,
        sessionStarted: this.sessionStarted,
      });
    }
    if (path === '/tablet/role/book') {
      this.bookCalls += 1;
      if (this.bookGate) await this.bookGate;
      if (!this.mine) return jsonRes({}, 404);
      return jsonRes({
        roleId: this.mine,
        storyTitle: this.storyTitle,
        chapters: [],
        sourcePageCount: 3,
        handbookPageCount: 0,
        openedPages: 0,
      });
    }
    if (path === '/tablet/role/progress') {
      return jsonRes({
        identity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: this.mine ?? '',
          claimEpoch: this.claimEpoch,
        },
        currentPage: 1,
      });
    }
    if (path === '/tablet/public' || path === '/tablet/ui') {
      return jsonRes({
        sessionId: this.sessionId,
        generation: this.generation,
        contentGeneration: 1,
        messages: [],
      });
    }
    return jsonRes({}, 404);
  };
}

function poll(state: AppState): Promise<void> {
  return (state as unknown as { poll: () => Promise<void> }).poll();
}

describe('AppState entry routing regressions', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
  });

  test('(a) 已在 inGame 且从未经过 opened/pickRole（publicPrefetchKey 为 null），电脑直接换本 -> 回到 opened、两层缓存作废、myRoleId 清空', async () => {
    const pc = new FakePc();
    const state = new AppState();
    state.api = new TabletApi('http://pc/', 'device-1', pc.handle);

    // 首次 poll 直接连进剧本 A（从未经过 opened/pickRole）
    await poll(state);
    state.skipDownload();
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('r1');
    expect((state as unknown as { publicPrefetchKey: string | null }).publicPrefetchKey).toBeNull();
    expect((state as unknown as { roleLayerKey: string | null }).roleLayerKey).toBe('pkg-a|1|r1');

    // 模拟电脑直接从剧本 A 切到剧本 B（storyState 保持 Ready）
    pc.storyTitle = '剧本B';
    pc.packageId = 'pkg-b';
    pc.sessionId = 'sess-2';
    pc.generation = 2;
    pc.mine = null;
    pc.claimedRoles = [];

    await poll(state);
    expect(state.stage).toBe('opened');
    expect(state.myRoleId).toBeNull();
    expect((state as unknown as { publicPrefetchKey: string | null }).publicPrefetchKey).not.toBe('pkg-a|1');
    expect((state as unknown as { roleLayerKey: string | null }).roleLayerKey).toBeNull();
    expect((state as unknown as { openedKey: string | null }).openedKey).toBeNull();
    state.dispose();
  });

  test('(b) 电脑释放本机座位 -> 回到 pickRole 并提示「已退回选角界面」', async () => {
    const pc = new FakePc();
    const state = new AppState();
    state.api = new TabletApi('http://pc/', 'device-1', pc.handle);

    await poll(state);
    state.skipDownload();
    expect(state.stage).toBe('inGame');
    expect(state.myRoleId).toBe('r1');

    // 记下当前开本标识（已看过开本），再模拟电脑释放本机座位
    (state as unknown as { openedKey: string | null }).openedKey = 'pkg-a|1|sess-1';
    pc.mine = null;
    pc.claimedRoles = [];

    await poll(state);
    expect(state.stage).toBe('pickRole');
    expect(state.myRoleId).toBeNull();
    expect(state.releasedSeatNotice).toContain('已退回选角界面');
    state.dispose();
  });

  test('(c) 认领成功但角色本尚未加载完成前不进入 inGame，加载完成后进入 inGame', async () => {
    const pc = new FakePc();
    pc.mine = null;
    pc.claimedRoles = [];
    let releaseBook!: () => void;
    pc.bookGate = new Promise<void>((resolve) => {
      releaseBook = resolve;
    });

    const state = new AppState();
    state.api = new TabletApi('http://pc/', 'device-1', pc.handle);

    await poll(state);
    expect(state.stage).toBe('opened');
    state.enterRolePick();
    expect(state.stage).toBe('pickRole');

    const claimPromise = state.claim('r1');
    // 等到 /tablet/claim 已返回且开始拉取 /tablet/role/book
    await new Promise<void>((resolve) => {
      const check = () => {
        if (pc.bookCalls > 0) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    // 此时认领请求已成功，但角色本还在加载中，不应进入 inGame 或 downloading
    expect(state.stage).toBe('pickRole');
    expect(state.myRoleId).toBeNull();

    releaseBook();
    const err = await claimPromise;
    expect(err).toBeNull();
    expect(state.myRoleId).toBe('r1');
    expect(['downloading', 'inGame']).toContain(state.stage);
    state.dispose();
  });

  test('storePublicEntry 校验 maxBytes 配额并更新索引（换版本清理旧文件）', async () => {
    const storage = new MemoryReaderCacheStorage();
    const cache = new OfflineReaderCache({ storage, maxBytes: 10 });
    const dataA = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const dataTooBig = new Uint8Array([1, 2, 3, 4, 5]);
    const dataB = new Uint8Array([7, 8, 9, 10]);

    expect(await cache.storePublicEntry('/tablet/handbook/source/1', 'v1', dataA)).toBe(true);
    expect(cache.usedBytes).toBe(6);
    expect(cache.ready).toBe(0); // 未激活前不污染 verifiedSizes/ready

    // 再写 5 字节会超过 maxBytes=10，应拒绝
    expect(await cache.storePublicEntry('/tablet/cards/c1/front', 'v1', dataTooBig)).toBe(false);
    expect(cache.lastError).toContain('配额不足');

    // 同路径换新版本（6 -> 4 字节）在配额内应成功并更新 usedBytes
    expect(await cache.storePublicEntry('/tablet/handbook/source/1', 'v2', dataB)).toBe(true);
    expect(cache.usedBytes).toBe(4);
    expect(await cache.hasStoredEntry('/tablet/handbook/source/1', 'v2')).toBe(true);
    expect(await cache.hasStoredEntry('/tablet/handbook/source/1', 'v1')).toBe(false);
  });
});
