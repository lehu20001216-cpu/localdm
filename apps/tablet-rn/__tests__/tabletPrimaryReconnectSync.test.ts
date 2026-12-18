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

interface StoryFixture {
  packageId: string;
  storyId: string;
  title: string;
  roles: Array<{ roleId: string; displayName: string }>;
}

const STORY_A: StoryFixture = {
  packageId: 'pkg-crimson-manor',
  storyId: 'story-crimson-manor',
  title: '红庄园迷案',
  roles: [
    { roleId: 'role-a1', displayName: '管家' },
    { roleId: 'role-a2', displayName: '医生' },
  ],
};

const STORY_B: StoryFixture = {
  packageId: 'pkg-midnight-train',
  storyId: 'story-midnight-train',
  title: '午夜快车',
  roles: [
    { roleId: 'role-b1', displayName: '列车长' },
    { roleId: 'role-b2', displayName: '记者' },
  ],
};

class TabletPrimaryFakePc {
  reachable = true;
  isAdmin = true;
  instanceId = 'pc-instance-1';
  generation = 1;
  sessionId = 'session-1';
  activeStory: StoryFixture | null = null;
  storyState: 'None' | 'Ready' | 'Preparing' = 'None';
  phaseId = 'phase-1';
  phaseTitle = '第一幕';
  knownPhases: Set<string> | null = null;
  reconcileFailureStatuses: number[] = [];
  reconcileRequests: Array<{ packageId?: string; storyId?: string; phaseId?: string; storyTitle?: string }> = [];
  adminOpenRequests: string[] = [];

  private readonly stories = new Map<string, StoryFixture>([
    [STORY_A.packageId, STORY_A],
    [STORY_B.packageId, STORY_B],
  ]);

  openStory(story: StoryFixture, bumpGeneration = true, phaseId = 'phase-1') {
    this.activeStory = story;
    this.storyState = 'Ready';
    this.phaseId = phaseId;
    if (bumpGeneration) {
      this.generation += 1;
    }
    this.sessionId = `session-${story.packageId}-${this.generation}`;
  }

  simulatePcRestartEmpty() {
    this.instanceId = `pc-instance-restarted-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    this.activeStory = null;
    this.storyState = 'None';
    this.phaseId = '';
    this.generation = 0;
    this.sessionId = '';
  }

  simulatePcRestartWithStaleStory(staleStory: StoryFixture, phaseId = 'phase-1') {
    this.instanceId = `pc-instance-stale-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    this.activeStory = staleStory;
    this.storyState = 'Ready';
    this.phaseId = phaseId;
    this.generation = 1;
    this.sessionId = `session-stale-${staleStory.packageId}`;
  }

  handle: FetchLike = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname;
    if (!this.reachable) {
      throw new Error('network offline');
    }

    if (path === '/tablet/ping') {
      return jsonRes({ ok: true });
    }

    if (path === '/tablet/join') {
      return jsonRes({ ok: true, isAdmin: this.isAdmin });
    }

    if (path === '/tablet/catalog') {
      return jsonRes({
        storyTitle: this.activeStory?.title ?? '',
        storyId: this.activeStory?.storyId ?? '',
        packageId: this.activeStory?.packageId ?? '',
        phaseId: this.activeStory ? this.phaseId : '',
        storyState: this.storyState,
        generation: this.generation,
        sessionId: this.sessionId,
        roles: this.activeStory?.roles ?? [],
        cards: [],
        claimedRoles: [],
        mine: '',
        isAdmin: this.isAdmin,
        taskIdentity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: '',
          claimEpoch: 0,
          transitionEpoch: 0,
          instanceId: this.instanceId,
        },
      });
    }

    if (path === '/tablet/administration' && init?.method === 'POST') {
      if (!this.isAdmin) {
        return jsonRes({ ok: false, code: 'NOT_ADMIN', message: '无管理员权限' }, 403);
      }
      const body = typeof init.body === 'string'
        ? JSON.parse(init.body) as { action?: string; packageId?: string }
        : {};
      if (body.action === 'open') {
        const target = body.packageId ? this.stories.get(body.packageId) : undefined;
        if (!target) {
          return jsonRes({ ok: false, code: 'NOT_FOUND', message: '未找到剧本' }, 404);
        }
        this.adminOpenRequests.push(target.packageId);
        this.openStory(target, true);
        return jsonRes({ ok: true, code: 'OPENED', message: `已切换至 ${target.title}` });
      }
      return jsonRes({ ok: false, code: 'UNKNOWN_ACTION', message: '未知操作' }, 400);
    }

    if (path === '/tablet/reconcile' && init?.method === 'POST') {
      if (!this.isAdmin) {
        return jsonRes({ ok: false, code: 'NOT_ADMIN', message: '无管理员权限' }, 403);
      }
      const body = typeof init.body === 'string'
        ? JSON.parse(init.body) as { packageId?: string; storyId?: string; phaseId?: string; storyTitle?: string }
        : {};
      this.reconcileRequests.push(body);
      const forcedFailure = this.reconcileFailureStatuses.shift();
      if (forcedFailure !== undefined) {
        return jsonRes({ ok: false, code: forcedFailure === 409 ? 'BUSY' : 'INTERNAL_ERROR', message: '瞬时错误' }, forcedFailure);
      }
      const target = (body.packageId ? this.stories.get(body.packageId) : undefined)
        ?? [...this.stories.values()].find((s) => s.storyId === body.storyId);
      if (!target) {
        return jsonRes({ ok: false, code: 'NOT_FOUND', message: '未找到剧本' }, 404);
      }
      const requestedPhase = body.phaseId || 'phase-1';
      const hasRequestedPhase = !this.knownPhases || this.knownPhases.has(requestedPhase);
      if (this.activeStory?.packageId === target.packageId && this.storyState === 'Ready' && (!hasRequestedPhase || this.phaseId === requestedPhase)) {
        return jsonRes({
          ok: true,
          code: 'ALREADY_ALIGNED',
          message: '当前已与平板剧本一致',
          packageId: target.packageId,
          storyId: target.storyId,
          sessionId: this.sessionId,
          phaseId: this.phaseId,
          storyTitle: target.title,
        });
      }
      this.openStory(target, true, hasRequestedPhase ? requestedPhase : this.phaseId || 'phase-1');
      return jsonRes({
        ok: true,
        code: 'RECONCILED',
        message: '已按平板进度重新对齐剧本',
        packageId: target.packageId,
        storyId: target.storyId,
        sessionId: this.sessionId,
        phaseId: this.phaseId,
        storyTitle: target.title,
      });
    }

    if (path === '/tablet/ui') {
      return jsonRes({
        sessionId: this.sessionId,
        title: this.activeStory?.title ?? '',
        state: this.activeStory ? 'Playing' : 'Lobby',
        phaseTitle: this.phaseTitle,
        phaseIndex: 1,
        phaseCount: 3,
        revision: this.generation,
        controlsNote: '',
        releasedMaterialCount: 0,
        reviewUnlocked: false,
        messages: [],
        nextSequence: 0,
        hostBusy: false,
        hostSpeaking: false,
        phases: [],
        controls: [],
      });
    }

    if (path === '/tablet/public') {
      return jsonRes({
        sessionId: this.sessionId,
        phaseTitle: this.phaseTitle,
        messages: [],
        nextSequence: 0,
      });
    }

    if (path === '/tablet/floor') {
      return jsonRes({ active: false, holder: null });
    }

    return jsonRes({});
  };
}

let activeState: AppState | null = null;

function createConnectedState(pc: TabletPrimaryFakePc): AppState {
  const state = new AppState();
  state.api = new TabletApi('http://127.0.0.1:5189/', 'tablet-admin-device-01', pc.handle, 'secret-01');
  activeState = state;
  return state;
}

async function simulateOffline(state: AppState, pc: TabletPrimaryFakePc): Promise<void> {
  pc.reachable = false;
  await state.poll();
  await state.poll();
  await state.poll();
  expect(state.online).toBe(false);
}

describe('tablet-primary passive sync & reconnect reconciliation', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
    activeState = null;
  });

  afterEach(async () => {
    if (activeState) {
      await activeState.disconnect(true);
      activeState = null;
    }
  });

  test('admin tablet selects story A, switches mid-session to story B, and reconciles PC after empty restart', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    expect(state.catalog.storyState).toBe('None');
    expect(state.isAdmin).toBe(true);

    // 1. Tablet admin selects Story A
    const openA = await state.adminAction('open', STORY_A.packageId);
    expect(openA.ok).toBe(true);
    expect(state.activeStory?.packageId).toBe(STORY_A.packageId);
    expect(state.catalog.storyTitle).toBe(STORY_A.title);

    // 2. Mid-session switch to Story B
    const openB = await state.adminAction('open', STORY_B.packageId);
    expect(openB.ok).toBe(true);
    expect(state.activeStory?.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.storyTitle).toBe(STORY_B.title);
    expect(pc.adminOpenRequests).toEqual([STORY_A.packageId, STORY_B.packageId]);

    // 3. Network drops and PC restarts with empty state (storyState = 'None')
    await simulateOffline(state, pc);

    pc.simulatePcRestartEmpty();
    pc.reachable = true;

    // 4. Tablet reconnects: must reconcile PC back to Story B, never overwritten by PC empty state
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.packageId).toBe(STORY_B.packageId);
    expect(pc.activeStory?.packageId).toBe(STORY_B.packageId);
    expect(state.pendingToast).toBeNull();
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.storyTitle).toBe(STORY_B.title);

    // 5. Second poll converges cleanly to the new PC instance without re-triggering reconcile
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
    expect(state.pendingToast).toBeNull();
  });

  test('admin tablet reconciles PC when PC restarts with stale story A while tablet was on story B', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    const openB = await state.adminAction('open', STORY_B.packageId);
    expect(openB.ok).toBe(true);
    expect(state.activeStory?.packageId).toBe(STORY_B.packageId);

    // Disconnect -> PC restarts and loads stale Story A
    await simulateOffline(state, pc);

    pc.simulatePcRestartWithStaleStory(STORY_A);
    pc.reachable = true;

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.packageId).toBe(STORY_B.packageId);
    expect(pc.activeStory?.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.packageId).toBe(STORY_B.packageId);
    expect(state.pendingToast).toBeNull();

    // Second poll converges without looping reconcile
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
  });

  test('same-instance legitimate switch by another admin is followed without forcing reconcile', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_A.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_A.packageId);

    // Disconnect briefly while another admin on the SAME PC instance switches to Story B
    await simulateOffline(state, pc);

    pc.openStory(STORY_B, true); // same instanceId, higher generation
    pc.reachable = true;

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(0);
    expect(state.catalog.packageId).toBe(STORY_B.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_B.packageId);
  });

  test('non-admin tablet does not call reconcile on reconnect', async () => {
    const pc = new TabletPrimaryFakePc();
    pc.isAdmin = false;
    pc.openStory(STORY_A, true);
    const state = createConnectedState(pc);

    await state.poll();
    expect(state.isAdmin).toBe(false);
    expect(state.catalog.packageId).toBe(STORY_A.packageId);

    await simulateOffline(state, pc);
    pc.simulatePcRestartEmpty();
    pc.reachable = true;

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(0);
    expect(state.catalog.storyState).toBe('None');
  });

  test('retries reconcile on next poll after transient 409/500 error without letting PC empty state overwrite tablet', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_A.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_A.packageId);

    await simulateOffline(state, pc);
    pc.simulatePcRestartEmpty();
    pc.reconcileFailureStatuses.push(409, 500);
    pc.reachable = true;

    // 1st poll: reconcile hits 409 BUSY -> tablet retains Story A, not overwritten by None
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.packageId).toBe(STORY_A.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_A.packageId);

    // 2nd poll: retries reconcile and hits 500 -> still retains Story A
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(2);
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.packageId).toBe(STORY_A.packageId);

    // 3rd poll: retries reconcile and succeeds -> PC aligned back to Story A
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(3);
    expect(pc.activeStory?.packageId).toBe(STORY_A.packageId);
    expect(state.catalog.storyState).toBe('Ready');
    expect(state.catalog.packageId).toBe(STORY_A.packageId);

    // 4th poll: converges to new PC instance without further reconcile calls
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(3);
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
  });

  test('reconciles PC back to non-initial phase when PC restarts empty or behind on same story', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_A.packageId);
    // Advance to non-initial phase-2 on PC and sync to tablet
    pc.phaseId = 'phase-2';
    pc.generation += 1;
    await state.poll();
    expect(state.activeStory?.phaseId).toBe('phase-2');

    // PC restarts with same story but regressed to initial phase-1
    await simulateOffline(state, pc);
    pc.simulatePcRestartWithStaleStory(STORY_A, 'phase-1');
    pc.reachable = true;

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.packageId).toBe(STORY_A.packageId);
    expect(pc.reconcileRequests[0]?.phaseId).toBe('phase-2');
    expect(pc.phaseId).toBe('phase-2');
    expect(state.catalog.phaseId).toBe('phase-2');
    expect(state.activeStory?.phaseId).toBe('phase-2');
    expect(state.pendingToast).toBeNull();

    // Second poll converges to new PC instance without re-reconciling
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.phaseId).toBe('phase-2');
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
    expect(state.activeStory?.phaseId).toBe('phase-2');
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
    expect(state.pendingToast).toBeNull();
  });

  test('converges without infinite reconcile loop when server returns ALREADY_ALIGNED with a different phaseId', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_A.packageId);
    // Tablet was on an older phase-obsolete before disconnect
    pc.phaseId = 'phase-obsolete';
    pc.generation += 1;
    await state.poll();
    expect(state.activeStory?.phaseId).toBe('phase-obsolete');

    // PC restarts with an updated package where phase-obsolete no longer exists; PC is at phase-new
    await simulateOffline(state, pc);
    pc.knownPhases = new Set(['phase-new', 'phase-2']);
    pc.simulatePcRestartWithStaleStory(STORY_A, 'phase-new');
    pc.reachable = true;

    // 1st poll: triggers reconcile; server returns 200 ALREADY_ALIGNED with phaseId='phase-new'
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.phaseId).toBe('phase-obsolete');
    expect(state.activeStory?.phaseId).toBe('phase-new');
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
    expect(state.pendingToast).toBeNull();

    // 2nd poll: must NOT trigger another reconcile; converges cleanly to server's phase-new
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.phaseId).toBe('phase-new');
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
    expect(state.activeStory?.phaseId).toBe('phase-new');
    expect(state.activeStory?.instanceId).toBe(pc.instanceId);
    expect(state.pendingToast).toBeNull();

    // 3rd poll: remains stable with zero extra reconcile requests
    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.phaseId).toBe('phase-new');
  });

  test('reconciles PC after brief disconnect without reaching offline threshold', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_B.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_B.packageId);

    // Single poll failure (suspected, still online = true) + fast PC restart empty
    pc.reachable = false;
    await state.poll();
    expect(state.online).toBe(true);

    pc.simulatePcRestartEmpty();
    pc.reachable = true;

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.packageId).toBe(STORY_B.packageId);
    expect(pc.activeStory?.packageId).toBe(STORY_B.packageId);
    expect(state.catalog.storyState).toBe('Ready');

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
  });

  test('reconciles PC even when ping() recovers health to online before poll()', async () => {
    const pc = new TabletPrimaryFakePc();
    const state = createConnectedState(pc);

    await state.poll();
    await state.adminAction('open', STORY_A.packageId);
    expect(state.activeStory?.packageId).toBe(STORY_A.packageId);

    await simulateOffline(state, pc);
    pc.simulatePcRestartEmpty();
    pc.reachable = true;

    // ping() succeeds first and flips health back to online before poll() runs
    const pong = await state.ping();
    expect(pong).toBe(true);
    expect(state.online).toBe(true);

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(pc.reconcileRequests[0]?.packageId).toBe(STORY_A.packageId);
    expect(pc.activeStory?.packageId).toBe(STORY_A.packageId);
    expect(state.catalog.storyState).toBe('Ready');

    await state.poll();
    expect(pc.reconcileRequests).toHaveLength(1);
    expect(state.catalog.taskIdentity?.instanceId).toBe(pc.instanceId);
  });
});
