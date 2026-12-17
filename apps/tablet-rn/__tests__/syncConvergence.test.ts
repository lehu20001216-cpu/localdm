import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { parseTableUi } from '../src/data/models';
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

function makeUiPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sessionId: 's-1',
    title: '测试剧本',
    state: 'Playing',
    revision: 1,
    phaseId: 'p1',
    phaseTitle: '第一幕',
    phaseIndex: 0,
    phaseCount: 2,
    phases: [
      { phaseId: 'p1', title: '第一幕', status: 'Current' },
      { phaseId: 'p2', title: '第二幕', status: 'Upcoming' },
    ],
    controls: [
      { kind: 'Advance', label: '进入下一幕', visible: true, enabled: true },
    ],
    controlsNote: '',
    releasedMaterialCount: 0,
    contentGeneration: 3,
    messages: [],
    nextSequence: 0,
    hostBusy: false,
    hostSpeaking: false,
    hostPaused: false,
    ...overrides,
  };
}

class SyncFakeHost {
  generation = 3;
  sessionId = 's-1';
  uiPayload: Record<string, unknown> = makeUiPayload();
  flowResponse: { status: number; body: Record<string, unknown> } = {
    status: 200,
    body: { ok: true, message: '已推进' },
  };
  uiCalls = 0;
  flowCalls = 0;

  handle: FetchLike = async (url) => {
    const u = new URL(url);
    const path = u.pathname;
    if (path === '/tablet/catalog') {
      return jsonRes({
        storyTitle: '测试剧本',
        storyState: 'Ready',
        generation: this.generation,
        sessionId: this.sessionId,
        roles: [{ roleId: 'role-1', displayName: '侦探' }],
        cards: [],
        claimedRoles: ['role-1'],
        mine: 'role-1',
        sessionStarted: true,
        taskIdentity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: 'role-1',
          claimEpoch: 1,
          transitionEpoch: 0,
          instanceId: 'inst-1',
        },
      });
    }
    if (path === '/tablet/role/book') {
      return jsonRes({
        roleId: 'role-1',
        storyTitle: '测试剧本',
        chapters: [],
        sourcePageCount: 2,
        handbookPageCount: 0,
        openedPages: 0,
      });
    }
    if (path === '/tablet/role/progress') {
      return jsonRes({
        identity: {
          sessionId: this.sessionId,
          generation: this.generation,
          roleId: 'role-1',
          claimEpoch: 1,
          transitionEpoch: 0,
          instanceId: 'inst-1',
        },
        currentPage: 1,
      });
    }
    if (path === '/tablet/public') {
      return jsonRes({
        sessionId: this.sessionId,
        generation: this.generation,
        phaseId: this.uiPayload.phaseId,
        phaseTitle: this.uiPayload.phaseTitle,
        messages: [],
        nextSequence: 0,
      });
    }
    if (path === '/tablet/ui') {
      this.uiCalls++;
      return jsonRes(this.uiPayload);
    }
    if (path === '/tablet/flow') {
      this.flowCalls++;
      return jsonRes(this.flowResponse.body, this.flowResponse.status);
    }
    return jsonRes({});
  };
}

function createInGameState(host: SyncFakeHost): AppState {
  const state = new AppState();
  (state as unknown as { api: TabletApi }).api = new TabletApi('http://127.0.0.1:5188', 'dev-1', host.handle);
  (state as unknown as { _sessionId: string | null })._sessionId = host.sessionId;
  (state as unknown as { _generation: number | null })._generation = host.generation;
  state.stage = 'inGame';
  state.ui = parseTableUi(host.uiPayload);
  return state;
}

describe('Tablet SSE & stale-action convergence', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetMemoryKeyValueStore();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test.each([
    ['STALE_CONTEXT', 409],
    ['STALE_REVISION', 409],
    ['STALE_SESSION', 409],
    ['ACTION_UNAVAILABLE', 409],
    ['CONFLICT_OTHER', 409],
    ['STALE_REVISION', 200],
  ])('executeFlow triggers refreshAfterTransition on %s (HTTP %i) and converges revision & controls', async (code, status) => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const refreshSpy = jest.spyOn(
      state as unknown as { refreshAfterTransition(): Promise<void> },
      'refreshAfterTransition',
    ).mockImplementation(async () => {
      state.ui = parseTableUi(
        makeUiPayload({
          revision: 5,
          phaseId: 'p2',
          phaseTitle: '第二幕',
          controls: [{ kind: 'Complete', label: '结束本局', visible: true, enabled: true }],
        }),
      );
    });

    host.flowResponse = {
      status,
      body: { ok: false, code, message: '状态已过期' },
    };

    const result = await state.executeFlow('Advance');

    expect(result.ok).toBe(false);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(state.ui.revision).toBe(5);
    expect(state.ui.controls).toEqual([
      { kind: 'Complete', label: '结束本局', visible: true, enabled: true },
    ]);
    state.dispose();
  });

  test('executeFlow does not refresh on non-conflict 400 validation error', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const refreshSpy = jest.spyOn(
      state as unknown as { refreshAfterTransition(): Promise<void> },
      'refreshAfterTransition',
    ).mockResolvedValue();

    host.flowResponse = {
      status: 400,
      body: { ok: false, code: 'INVALID_REQUEST', message: '参数错误' },
    };

    const result = await state.executeFlow('Advance');

    expect(result.ok).toBe(false);
    expect(refreshSpy).not.toHaveBeenCalled();
    state.dispose();
  });

  test('executeFlow converges revision and controls through real refreshAfterTransition -> /tablet/ui on STALE_REVISION', async () => {
    const host = new SyncFakeHost();
    const state = createInGameState(host);
    // Prime catalog state cleanly so real poll() stays inGame and fetches /tablet/ui without mocks.
    await state.poll();
    expect(state.stage).toBe('inGame');
    expect(state.ui.revision).toBe(1);

    const uiCallsBefore = host.uiCalls;
    host.uiPayload = makeUiPayload({
      revision: 5,
      phaseId: 'p2',
      phaseTitle: '第二幕',
      controls: [{ kind: 'Complete', label: '结束本局', visible: true, enabled: true }],
    });
    host.flowResponse = {
      status: 409,
      body: { ok: false, code: 'STALE_REVISION', message: '状态已过期' },
    };

    const result = await state.executeFlow('Advance');

    expect(result.ok).toBe(false);
    expect(host.uiCalls).toBeGreaterThan(uiCallsBefore);
    expect(state.ui.revision).toBe(5);
    expect(state.ui.phaseId).toBe('p2');
    expect(state.ui.phaseTitle).toBe('第二幕');
    expect(state.ui.controls).toEqual([
      { kind: 'Complete', label: '结束本局', visible: true, enabled: true },
    ]);
    state.dispose();
  });

  test('onLiveEvent phase branch rejects mismatched contentGeneration without mutating ui and schedules live refresh', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onLiveEvent = (state as unknown as { onLiveEvent: (event?: { type?: string; data?: string }) => void }).onLiveEvent;
    onLiveEvent({
      type: 'phase',
      data: JSON.stringify({
        sessionId: 's-1',
        contentGeneration: 99,
        phaseId: 'p-stale',
        phaseTitle: '旧代次环节',
        revision: 9,
      }),
    });

    expect(state.ui.phaseId).toBe('p1');
    expect(state.ui.phaseTitle).toBe('第一幕');
    expect(state.ui.revision).toBe(1);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    state.dispose();
  });

  test('onLiveEvent phase branch rejects mismatched sessionId without mutating ui and schedules live refresh', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onLiveEvent = (state as unknown as { onLiveEvent: (event?: { type?: string; data?: string }) => void }).onLiveEvent;
    onLiveEvent({
      type: 'phase',
      data: JSON.stringify({
        sessionId: 'other-session',
        contentGeneration: 3,
        phaseId: 'p2',
        phaseTitle: '他局环节',
      }),
    });

    expect(state.ui.phaseId).toBe('p1');
    expect(state.ui.phaseTitle).toBe('第一幕');
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    state.dispose();
  });

  test.each<[string, Record<string, unknown>]>([
    ['missing contentGeneration', { sessionId: 's-1', phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
    ['null contentGeneration', { sessionId: 's-1', contentGeneration: null, phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
    ['zero contentGeneration', { sessionId: 's-1', contentGeneration: 0, phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
    ['missing sessionId', { contentGeneration: 3, phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
    ['null sessionId', { sessionId: null, contentGeneration: 3, phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
    ['empty sessionId', { sessionId: '', contentGeneration: 3, phaseId: 'p-bad', phaseTitle: '异常环节', revision: 9 }],
  ])('onLiveEvent phase branch rejects %s without mutating ui and schedules live refresh', async (_label, payload) => {
    const host = new SyncFakeHost();
    const state = createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onLiveEvent = (state as unknown as { onLiveEvent: (event?: { type?: string; data?: string }) => void }).onLiveEvent;
    onLiveEvent({
      type: 'phase',
      data: JSON.stringify(payload),
    });

    expect(state.ui.phaseId).toBe('p1');
    expect(state.ui.phaseTitle).toBe('第一幕');
    expect(state.ui.revision).toBe(1);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    state.dispose();
  });

  test('onLiveEvent partial phase payload with matching generation schedules live refresh instead of returning early', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onLiveEvent = (state as unknown as { onLiveEvent: (event?: { type?: string; data?: string }) => void }).onLiveEvent;
    onLiveEvent({
      type: 'phase',
      data: JSON.stringify({
        sessionId: 's-1',
        contentGeneration: 3,
        phaseId: 'p2',
        phaseTitle: '第二幕',
      }),
    });

    expect(state.ui.phaseId).toBe('p2');
    expect(state.ui.phaseTitle).toBe('第二幕');
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    state.dispose();
  });

  test('onLiveEvent full phase payload with controls, phases, and revision updates inline without redundant poll', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onLiveEvent = (state as unknown as { onLiveEvent: (event?: { type?: string; data?: string }) => void }).onLiveEvent;
    onLiveEvent({
      type: 'phase',
      data: JSON.stringify({
        sessionId: 's-1',
        contentGeneration: 3,
        phaseId: 'p2',
        phaseTitle: '第二幕',
        revision: 2,
        phases: [
          { phaseId: 'p1', title: '第一幕', status: 'Done' },
          { phaseId: 'p2', title: '第二幕', status: 'Current' },
        ],
        controls: [{ kind: 'Complete', label: '结束本局', visible: true, enabled: true }],
      }),
    });

    expect(state.ui.phaseId).toBe('p2');
    expect(state.ui.revision).toBe(2);
    expect(state.ui.controls).toEqual([{ kind: 'Complete', label: '结束本局', visible: true, enabled: true }]);
    expect(scheduleSpy).not.toHaveBeenCalled();
    state.dispose();
  });

  test('onSseConnected switches polling to pollHealthySseMs and immediately calls scheduleLiveRefresh', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const scheduleSpy = jest.spyOn(
      state as unknown as { scheduleLiveRefresh(): void },
      'scheduleLiveRefresh',
    ).mockImplementation(() => {});

    const onSseConnected = (state as unknown as { onSseConnected: () => void }).onSseConnected;
    onSseConnected();

    expect((state as unknown as { sseConnected: boolean }).sseConnected).toBe(true);
    expect((state as unknown as { pollIntervalMs: number }).pollIntervalMs).toBe(10_000);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    state.dispose();
  });

  test('onSseDisconnected notifies listeners immediately when sseConnected or previewInterrupted changes', async () => {
    const host = new SyncFakeHost();
    const state = await createInGameState(host);
    const internals = state as unknown as { sseConnected: boolean; previewInterrupted: boolean };
    internals.sseConnected = true;
    state.streamingPublicMessage = {
      messageId: 'msg-1',
      text: '正在播报…',
    };

    let notifications = 0;
    const unsubscribe = state.subscribe(() => {
      notifications++;
    });

    const onSseDisconnected = (state as unknown as { onSseDisconnected: () => void }).onSseDisconnected;
    onSseDisconnected();

    expect(internals.sseConnected).toBe(false);
    expect(internals.previewInterrupted).toBe(true);
    expect(notifications).toBe(1);

    // Calling again when neither flag changes does not emit a redundant notification.
    onSseDisconnected();
    expect(notifications).toBe(1);

    unsubscribe();
    state.dispose();
  });
});
