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

class ResyncFakePc {
  catalogMode: 'normal' | 'transitioning' | 'resync' = 'normal';
  publicMode: 'normal' | 'transitioning' | 'resync' = 'normal';
  packagesMode: 'normal' | 'transitioning' | 'resync' = 'normal';
  generation = 1;
  sessionId = 's1';
  mine = 'role-1';
  catalogCalls = 0;

  handle: FetchLike = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/tablet/catalog') {
      this.catalogCalls++;
      if (this.catalogMode === 'transitioning') {
        return jsonRes({ resyncRequired: true, transitioning: true });
      }
      if (this.catalogMode === 'resync') {
        return jsonRes({ resyncRequired: true, transitioning: false });
      }
      return jsonRes({
        storyTitle: '合成剧本',
        storyState: 'Ready',
        generation: this.generation,
        sessionId: this.sessionId,
        roles: [{ roleId: 'role-1', displayName: '甲' }],
        cards: [],
        claimedRoles: [this.mine],
        mine: this.mine,
        taskIdentity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: this.mine,
          claimEpoch: 1,
          transitionEpoch: 0,
          instanceId: 'srv-1',
        },
      });
    }
    if (path === '/tablet/public') {
      if (this.publicMode === 'transitioning') {
        return jsonRes({ resyncRequired: true, transitioning: true, messages: [], nextSequence: 0 });
      }
      if (this.publicMode === 'resync') {
        return jsonRes({ resyncRequired: true, transitioning: false, messages: [], nextSequence: 0 });
      }
      return jsonRes({
        sessionId: this.sessionId,
        generation: this.generation,
        messages: [],
        nextSequence: 0,
        host: { busy: false, speaking: false },
      });
    }
    if (path === '/tablet/ui') {
      return jsonRes({
        sessionId: this.sessionId,
        contentGeneration: this.generation,
        phaseTitle: '第一幕',
        phaseIndex: 1,
        phaseCount: 2,
        hint: null,
        phases: [],
        controlsNote: '',
        pendingMaterialCount: 0,
        releasedMaterialCount: 0,
      });
    }
    if (path === '/tablet/whisper') {
      return jsonRes({ sessionId: this.sessionId, generation: this.generation, roleId: this.mine, messages: [] });
    }
    if (path === '/tablet/role/book') {
      return jsonRes({
        roleId: this.mine,
        storyTitle: '合成剧本',
        chapters: [],
        sourcePageCount: 1,
        handbookPageCount: 0,
        openedPages: 0,
      });
    }
    if (path === '/tablet/packages') {
      if (this.packagesMode === 'transitioning') {
        return jsonRes({ resyncRequired: true, transitioning: true });
      }
      if (this.packagesMode === 'resync') {
        return jsonRes({ resyncRequired: true, transitioning: false });
      }
      return jsonRes({ ok: true, packages: [{ id: 'pkg-1', title: '合成剧本', playerCount: 6 }] });
    }
    return jsonRes({}, 404);
  };
}

function createState(pc: ResyncFakePc): AppState {
  const state = new AppState();
  state.loadFixtures();
  state.api = new TabletApi(
    'http://pc:5188/',
    'device-0123456789abcdef',
    pc.handle,
    'secret-0123456789abcdef0123456789abcdef',
  );
  state.stage = 'inGame';
  state.myRoleId = pc.mine;
  return state;
}

describe('切换过渡期静默重同步与防误报回归', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetMemoryKeyValueStore();
    TabletApi.resetMemoryCredentialsForTest();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('服务端处于 transitioning=true 时，即使连续多次 resyncRequired 也绝不弹出“对局身份已变化”提示', async () => {
    const pc = new ResyncFakePc();
    const state = createState(pc);
    await state.poll();
    expect(state.pendingToast).toBeNull();

    pc.catalogMode = 'transitioning';
    for (let i = 0; i < 6; i++) {
      await state.poll();
      expect(state.pendingToast).toBeNull();
    }

    pc.catalogMode = 'normal';
    pc.publicMode = 'transitioning';
    for (let i = 0; i < 6; i++) {
      await state.poll();
      expect(state.pendingToast).toBeNull();
    }

    pc.publicMode = 'normal';
    pc.packagesMode = 'transitioning';
    const pkgRes = await state.fetchPackages();
    expect(pkgRes).toEqual([]);
    expect(state.pendingToast).toBeNull();
  });

  test('非过渡期的瞬态 resync（<4 次）静默重试不误报，持续 >=4 次才提示并在恢复后自动清空', async () => {
    const pc = new ResyncFakePc();
    const state = createState(pc);
    await state.poll();
    expect(state.pendingToast).toBeNull();

    pc.catalogMode = 'resync';
    // 第 1~3 次仍低于阈值，保持静默且调度短重试
    for (let i = 0; i < 3; i++) {
      await state.poll();
      expect(state.pendingToast).toBeNull();
    }

    // 第 4 次达到真实持续分叉阈值，才展示提示
    await state.poll();
    expect(state.pendingToast).toContain('对局身份已变化，正在重新同步');

    // 恢复正常后，下一次成功 poll 自动清空残留 toast 且重置计数
    pc.catalogMode = 'normal';
    await state.poll();
    expect(state.pendingToast).toBeNull();

    // 再次遇到单次瞬态 resync 不会立刻弹出 toast
    pc.catalogMode = 'resync';
    await state.poll();
    expect(state.pendingToast).toBeNull();
  });
});
