import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import type { LiveEventsConnector } from '../src/data/liveEvents';
import { resetMemoryKeyValueStore } from '../src/data/storage';

function jsonRes(body: unknown, status = 200, etag?: string): HttpResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    status,
    headers: {
      get: (name) => {
        const lower = name.toLowerCase();
        if (lower === 'content-type') return 'application/json';
        if (lower === 'etag' && etag) return etag;
        return null;
      },
    },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}

function createTableServer(opts: { useEtag: boolean }) {
  let version = 1;
  let etagSeq = 1;
  let textReadsOn304 = 0;
  let whispers: Array<Record<string, unknown>> = [];

  const etagFor = (path: string) => (opts.useEtag ? `"${path}-${etagSeq}"` : undefined);

  const handle: FetchLike = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname;
    const ifNoneMatch = init?.headers?.['If-None-Match'];
    const currentTag = etagFor(path);

    if (opts.useEtag && ifNoneMatch && currentTag && ifNoneMatch === currentTag) {
      return {
        status: 304,
        headers: { get: (name) => (name.toLowerCase() === 'etag' ? currentTag : null) },
        arrayBuffer: async () => new ArrayBuffer(0),
        text: async () => {
          textReadsOn304 += 1;
          throw new Error('304 Not Modified 不应读取或解析响应体');
        },
      };
    }

    if (path === '/tablet/join') return jsonRes({ ok: true });
    if (path === '/tablet/catalog') {
      return jsonRes({
        storyTitle: '夜雨山庄',
        storyState: 'Ready',
        generation: 1,
        sessionId: 'sess-perf',
        roles: [{ roleId: 'role-1', displayName: '一' }],
        cards: [],
        claimedRoles: ['role-1'],
        mine: 'role-1',
        cardViews: {},
      }, 200, currentTag);
    }
    if (path === '/tablet/role/book') {
      return jsonRes({
        roleId: 'role-1',
        storyTitle: '夜雨山庄',
        chapters: [],
        sourcePageCount: 2,
        handbookPageCount: 0,
        openedPages: 2,
      });
    }
    if (path === '/tablet/role/progress') {
      return jsonRes({
        identity: {
          sessionId: 'sess-perf',
          generation: 1,
          roleId: 'role-1',
          claimEpoch: 1,
          transitionEpoch: 0,
          instanceId: 'srv-1',
        },
        settings: { sourcePageNumber: 1 },
      });
    }
    if (path === '/tablet/public') {
      return jsonRes({
        sessionId: 'sess-perf',
        generation: 1,
        messages: [],
        nextSequence: 0,
        host: { busy: false, speaking: false },
      }, 200, currentTag);
    }
    if (path === '/tablet/ui') {
      return jsonRes({
        sessionId: 'sess-perf',
        contentGeneration: 1,
        phaseId: 'p1',
        revision: version,
        phaseTitle: '第一幕',
        phaseIndex: 1,
        phaseCount: 4,
        hint: null,
        phases: [{ title: '第一幕', status: 'Current' }],
        controls: [],
        controlsNote: '由主持人在电脑上操作',
        pendingMaterialCount: 0,
        releasedMaterialCount: 0,
      }, 200, currentTag);
    }
    if (path === '/tablet/floor') {
      return jsonRes({ generation: 1, version: 1, queue: [] }, 200, currentTag);
    }
    if (path === '/tablet/whisper') {
      return jsonRes({
        sessionId: 'sess-perf',
        generation: 1,
        roleId: 'role-1',
        messages: whispers,
      }, 200, currentTag);
    }
    return jsonRes({}, 404);
  };

  return {
    handle,
    bumpVersion: () => {
      version += 1;
      etagSeq += 1;
    },
    addWhisper: (seq: number, text: string) => {
      whispers = [...whispers, {
        sequence: seq,
        role: 'assistant',
        text,
        createdAt: '2026-12-09T05:00:00Z',
      }];
      etagSeq += 1;
    },
    getTextReadsOn304: () => textReadsOn304,
  };
}

describe('平板数据层性能与防重渲染回归测试', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
    TabletApi.resetMemoryCredentialsForTest();
  });

  test('无 ETag 旧服务端连续返回相同快照时，AppState.poll() 触发 notify 次数严格等于 0', async () => {
    const server = createTableServer({ useEtag: false });
    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'device-perf-0001', server.handle, 'secret-0123456789abcdef0123456789abcdef');
    state.stage = 'waitingStory';
    await state.poll();
    await new Promise((r) => setTimeout(r, 20));
    expect(state.stage).toBe('inGame');

    let notifyCount = 0;
    const unsub = state.subscribe(() => {
      notifyCount += 1;
    });
    const versionBefore = state.version;

    await state.poll();
    await state.poll();
    await state.poll();
    await new Promise((r) => setTimeout(r, 20));

    expect(notifyCount).toBe(0);
    expect(state.version).toBe(versionBefore);

    server.bumpVersion();
    await state.poll();
    expect(notifyCount).toBe(1);
    expect(state.version).toBe(versionBefore + 1);

    unsub();
    state.dispose();
  });

  test('支持 ETag 与 304 Not Modified 零解析短路，不调用 response.text() 且不触发重渲染', async () => {
    const server = createTableServer({ useEtag: true });
    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'device-perf-0002', server.handle, 'secret-0123456789abcdef0123456789abcdef');
    state.stage = 'waitingStory';
    await state.poll();
    await new Promise((r) => setTimeout(r, 20));

    let notifyCount = 0;
    const unsub = state.subscribe(() => {
      notifyCount += 1;
    });

    await state.poll();
    await state.poll();
    await new Promise((r) => setTimeout(r, 20));

    expect(server.getTextReadsOn304()).toBe(0);
    expect(notifyCount).toBe(0);

    server.addWhisper(1, '新私聊线索');
    await state.poll();
    await new Promise((r) => setTimeout(r, 20));
    expect(notifyCount).toBe(1);
    expect(state.whisperMessages.map((m) => m.text)).toEqual(['新私聊线索']);

    unsub();
    state.dispose();
  });

  test('SSE 健康在线态下兜底轮询自动退避至 10000ms，断线后自动恢复 2000ms', async () => {
    const server = createTableServer({ useEtag: true });
    let releaseStream: () => void = () => {};
    let firstConnectResolve: () => void = () => {};
    const firstConnected = new Promise<void>((r) => {
      firstConnectResolve = r;
    });

    const liveConnector: LiveEventsConnector = async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(': keepalive\n\n'));
          releaseStream = () => {
            try {
              controller.close();
            } catch {
              // ignore
            }
          };
          firstConnectResolve?.();
        },
      });
      return { status: 200, body };
    };

    const state = new AppState();
    state.setTestTransport({ fetchFn: server.handle, liveConnector });
    await state.connect('127.0.0.1:5188');
    await firstConnected;
    await new Promise((r) => setTimeout(r, 10));

    expect(state.isSseConnected).toBe(true);
    expect(state.currentPollIntervalMs).toBe(AppState.pollHealthySseMs);
    expect(AppState.pollHealthySseMs).toBe(10000);

    releaseStream?.();
    await new Promise((r) => setTimeout(r, 30));
    expect(state.isSseConnected).toBe(false);
    expect(state.currentPollIntervalMs).toBe(AppState.pollEveryMs);
    expect(AppState.pollEveryMs).toBe(2000);

    state.dispose();
  });
});
