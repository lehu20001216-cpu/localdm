import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AppState } from '../src/data/appState';
import { computeJitteredBackoffMs, TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../src/data/taskIdentity';
import { ImageLoadScheduler, isAbortError } from '../src/data/imageLoadScheduler';
import { LiveEvents, type LiveEventsConnector } from '../src/data/liveEvents';
import { OfflineReaderCache, setReaderCacheTestAdapters } from '../src/data/offlineReaderCache';
import {
  cardImageSource,
  pageImageSource,
  prefetchAdjacentPages,
  prefetchCardImages,
  setImagePrefetchRunnerForTest,
} from '../src/data/pageImages';
import { resetMemoryKeyValueStore } from '../src/data/storage';
import { NodeFsReaderCacheStorage, nodeSha256Hex } from './helpers/nodeStorage';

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

function imgRes(bytes: Uint8Array, status = 200): HttpResponseLike {
  return {
    status,
    headers: {
      get: (name) => {
        const lower = name.toLowerCase();
        if (lower === 'content-type') return 'image/jpeg';
        if (lower === 'content-length') return String(bytes.byteLength);
        return null;
      },
    },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => '',
  };
}

function makeAbortAwareDeferred<T>(signal?: AbortSignal) {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
    if (signal?.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      rej(err);
      return;
    }
    signal?.addEventListener(
      'abort',
      () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        rej(err);
      },
      { once: true },
    );
  });
  return { promise, resolve, reject };
}

describe('P0 平板零误报断线、背压调度、SSE 增量直推与本地优先缓存', () => {
  let tmpDir: string;

  beforeEach(() => {
    resetMemoryKeyValueStore();
    TabletApi.resetMemoryCredentialsForTest();
    setImagePrefetchRunnerForTest(null);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-p0-resilience-'));
    setReaderCacheTestAdapters({
      sha256: nodeSha256Hex,
      storageFactory: (dir) => new NodeFsReaderCacheStorage(dir),
      retryDelaysMs: [5, 10],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    setImagePrefetchRunnerForTest(null);
    setReaderCacheTestAdapters(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. 防假断线：控制面连续 1-2 次失败进入 suspected 且保持 online=true/断线计数=0，第 3 次才切 offline，数据面故障零影响', async () => {
    let controlReachable = true;
    let pingFail = false;
    let dataFail = false;
    let cardHash = await nodeSha256Hex('card-1-front');
    let pageHash = 'ignored';
    void pageHash;

    const handler: FetchLike = async (url, init) => {
      const u = new URL(url);
      if (u.pathname === '/tablet/ping') {
        if (pingFail) throw new Error('timeout');
        return jsonRes({ ok: true });
      }
      if (u.pathname === '/tablet/catalog') {
        if (!controlReachable) throw new Error('timeout');
        return jsonRes({
          storyTitle: '夜雨山庄',
          storyState: 'Ready',
          generation: 1,
          sessionId: 'sess-1',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [
            { cardId: 'card-1', displayName: '线索一', groupName: '书房', sourceOrder: 1, isAvailable: true, frontHash: cardHash },
          ],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (u.pathname === '/tablet/role/book') {
        return jsonRes({
          roleId: 'role-1',
          storyTitle: '夜雨山庄',
          chapters: [],
          sourcePageCount: 3,
          handbookPageCount: 1,
          openedPages: 2,
        });
      }
      if (u.pathname === '/tablet/role/progress') return jsonRes({}, 404);
      if (u.pathname === '/tablet/public') {
        return jsonRes({ sessionId: 'sess-1', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (u.pathname === '/tablet/ui') {
        return jsonRes({
          sessionId: 'sess-1',
          contentGeneration: 1,
          phaseId: 'p1',
          revision: 1,
          phaseTitle: '第一幕',
          phaseIndex: 1,
          phaseCount: 3,
          phases: [],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
        });
      }
      if (u.pathname.includes('/inspect')) {
        throw new Error('inspect timeout');
      }
      if (u.pathname.startsWith('/tablet/cards/') || u.pathname.startsWith('/tablet/role/') || u.pathname.startsWith('/tablet/handbook/')) {
        if (dataFail) throw new Error('image timeout');
        if (init?.method === 'HEAD') return imgRes(new Uint8Array([1, 2, 3]), 200);
        return imgRes(new Uint8Array([1, 2, 3]), 200);
      }
      return jsonRes({}, 404);
    };

    const state = new AppState();
    state.readerCache = OfflineReaderCache.at(tmpDir);
    state.api = new TabletApi('http://pc:5188/', 'dev-1', handler, 'secret');
    state.stage = 'waitingStory';
    state.skipDownload();
    await state.poll();
    for (let i = 0; i < 60 && state.readerCacheBusy; i++) await new Promise((r) => setTimeout(r, 10));

    expect(state.stage).toBe('inGame');
    expect(state.online).toBe(true);
    expect(state.connectionHealth).toBe('online');
    expect(state.disconnectCount).toBe(0);

    // 数据面隔离：多次图片超时、HEAD 超时、/inspect 报错均不得修改 online / connectionHealth
    dataFail = true;
    for (let i = 0; i < 5; i++) {
      await expect(state.api.imageBytes('/tablet/cards/card-1/front')).rejects.toThrow();
      await state.inspectCard('card-1', 'cards');
    }
    expect(state.online).toBe(true);
    expect(state.connectionHealth).toBe('online');
    expect(state.disconnectCount).toBe(0);

    // 控制面连续第 1 次失败 -> suspected，不弹断线，断线计数 = 0，不跳回 connect
    controlReachable = false;
    await state.poll();
    expect(state.connectionHealth).toBe('suspected');
    expect(state.online).toBe(true);
    expect(state.disconnectCount).toBe(0);
    expect(state.disconnectReason).toBeNull();
    expect(state.stage).toBe('inGame');

    // 控制面连续第 2 次失败（经由 /tablet/ping 超时）-> 仍为 suspected，断线计数 = 0
    pingFail = true;
    await state.ping();
    expect(state.connectionHealth).toBe('suspected');
    expect(state.online).toBe(true);
    expect(state.disconnectCount).toBe(0);
    expect(state.stage).toBe('inGame');

    // 期间数据面继续失败也不加速触发断线
    await expect(state.api.imageBytes('/tablet/role/source/1')).rejects.toThrow();
    expect(state.connectionHealth).toBe('suspected');
    expect(state.disconnectCount).toBe(0);

    // 控制面连续第 3 次失败 -> 正式切入 offline
    await state.poll();
    expect(state.connectionHealth).toBe('offline');
    expect(state.online).toBe(false);
    expect(state.disconnectCount).toBe(1);
    expect(state.disconnectReason).not.toBeNull();
    expect(state.stage).toBe('inGame');

    // 恢复控制面 -> 回到 online 并清零失败计数
    controlReachable = true;
    pingFail = false;
    dataFail = false;
    await state.poll();
    expect(state.connectionHealth).toBe('online');
    expect(state.online).toBe(true);
    expect(state.consecutiveControlFailures).toBe(0);
    expect(state.reconnectAttempt).toBe(0);

    state.dispose();
  });

  test('2. Jitter 随机抖动重连：不同种子产生分布分散且落在 [0.7, 1.3] 边界内的退避时间，suspected 自动静默重试', async () => {
    const low = computeJitteredBackoffMs({ attempt: 1, baseMs: 1000, maxMs: 10000, rng: () => 0 });
    const mid = computeJitteredBackoffMs({ attempt: 1, baseMs: 1000, maxMs: 10000, rng: () => 0.5 });
    const high = computeJitteredBackoffMs({ attempt: 1, baseMs: 1000, maxMs: 10000, rng: () => 1 });

    expect(low).toBe(700);
    expect(mid).toBe(1000);
    expect(high).toBe(1300);
    expect(new Set([low, mid, high]).size).toBe(3);

    // 模拟 6 台平板同时遭遇 SSE 断线重连：各自退避时间不同，避免惊群
    const seeds = [0.05, 0.22, 0.41, 0.63, 0.81, 0.97];
    const delays = seeds.map((s) =>
      computeJitteredBackoffMs({ attempt: 2, baseMs: 1000, maxMs: 10000, rng: () => s }),
    );
    expect(new Set(delays).size).toBe(6);
    for (const d of delays) {
      expect(d).toBeGreaterThanOrEqual(1400);
      expect(d).toBeLessThanOrEqual(2600);
    }

    // 验证 AppState suspected 态的自动静默 Jitter 重试（假时钟确定性验证）
    jest.useFakeTimers();
    let pollAttempts = 0;
    let failFirst = true;
    const state = new AppState();
    state.setResilienceOptions({ rng: () => 0.25 }); // 350 * (0.7 + 0.6 * 0.25) = 350 * 0.85 = 298ms
    state.api = new TabletApi('http://pc:5188/', 'dev-jitter', async (url) => {
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        pollAttempts += 1;
        if (failFirst && pollAttempts === 2) {
          throw new Error('timeout');
        }
        return jsonRes({
          storyTitle: '抖动测试',
          storyState: 'Ready',
          generation: 1,
          sessionId: 's-j',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') return jsonRes({ roleId: 'role-1', storyTitle: '抖动测试', chapters: [], sourcePageCount: 1, openedPages: 1 });
      if (p === '/tablet/role/progress') return jsonRes({}, 404);
      if (p === '/tablet/public') return jsonRes({ sessionId: 's-j', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (p === '/tablet/ui') return jsonRes({ sessionId: 's-j', contentGeneration: 1, phaseTitle: '一', phaseIndex: 1, phaseCount: 1, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      return jsonRes({}, 404);
    });
    state.stage = 'waitingStory';
    await state.poll(); // pollAttempts=1 成功
    expect(state.connectionHealth).toBe('online');

    await state.poll(); // pollAttempts=2 失败 -> suspected
    expect(state.connectionHealth).toBe('suspected');
    expect(state.online).toBe(true);
    expect(state.lastRetryDelayMs).toBe(298);

    // 推进时钟触发静默重试，自动恢复 online
    await jest.advanceTimersByTimeAsync(310);
    expect(pollAttempts).toBe(3);
    expect(state.connectionHealth).toBe('online');
    expect(state.consecutiveControlFailures).toBe(0);
    state.dispose();

    // 验证 LiveEvents 使用注入 rng 计算退避
    jest.useRealTimers();
    const live = new LiveEvents(
      'http://pc:5188/',
      'dev-live',
      () => {},
      () => {},
      () => {},
      null,
      async () => ({ status: 503 }),
      { rng: () => 0.1, baseReconnectMs: 200, maxReconnectMs: 1000 },
    );
    live.start();
    await new Promise((r) => setTimeout(r, 30));
    expect(live.lastReconnectDelayMs).toBe(Math.round(200 * (0.7 + 0.06)));
    live.close();
  });

  test('3. 背压与取消：10 路图片请求并发峰值严格 <= 2，翻页与关闭立即 abort 过期排队/在途任务', async () => {
    const scheduler = new ImageLoadScheduler(2);
    let active = 0;
    let peak = 0;
    const executionOrder: string[] = [];
    const deferreds = new Map<string, ReturnType<typeof makeAbortAwareDeferred<string>>>();

    const makeTask = (key: string, priority: 'high' | 'low', scope: string) =>
      scheduler.schedule({
        key,
        priority,
        scope,
        task: (signal) => {
          active += 1;
          peak = Math.max(peak, active);
          executionOrder.push(key);
          const d = makeAbortAwareDeferred<string>(signal);
          deferreds.set(key, d);
          return d.promise.finally(() => {
            active -= 1;
          });
        },
      });

    // 同时发起 10 路任务（前 2 路先占满通道，第 10 路为高优插队）
    const promises: Array<Promise<string>> = [];
    for (let i = 1; i <= 9; i++) {
      promises.push(makeTask(`low-${i}`, 'low', 'batch'));
    }
    promises.push(makeTask('high-urgent', 'high', 'batch'));

    // 等微任务泵出前 2 路
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.activeCount).toBe(2);
    expect(scheduler.peakConcurrent).toBe(2);
    expect(peak).toBe(2);

    // 放行第 1 路，第 3 个被调度执行的必须是高优任务 high-urgent
    deferreds.get('low-1')!.resolve('ok-1');
    await promises[0];
    await new Promise((r) => setTimeout(r, 0));
    expect(executionOrder[2]).toBe('high-urgent');
    expect(peak).toBe(2);

    // 取消剩余全部任务：验证在途与排队任务均收到 abort 并拒绝
    const abortedCount = scheduler.cancelScope('batch');
    expect(abortedCount).toBeGreaterThan(0);
    const settled = await Promise.allSettled(promises);
    expect(settled[0]).toEqual({ status: 'fulfilled', value: 'ok-1' });
    for (let i = 1; i < settled.length; i++) {
      expect(settled[i]!.status).toBe('rejected');
      if (settled[i]!.status === 'rejected') {
        expect(isAbortError((settled[i] as PromiseRejectedResult).reason)).toBe(true);
      }
    }
    expect(peak).toBeLessThanOrEqual(2);
    expect(scheduler.activeCount).toBe(0);
    expect(scheduler.queuedCount).toBe(0);

    // 验证 pageImages.prefetchAdjacentPages / prefetchCardImages 联动：翻页即 abort 过期页
    const pageScheduler = new ImageLoadScheduler(2);
    const seenSignals = new Map<string, AbortSignal>();
    const pendingPages = new Map<string, ReturnType<typeof makeAbortAwareDeferred<void>>>();
    let pageActive = 0;
    let pagePeak = 0;
    setImagePrefetchRunnerForTest(async (uri, { signal }) => {
      pageActive += 1;
      pagePeak = Math.max(pagePeak, pageActive);
      const pathname = new URL(uri).pathname;
      seenSignals.set(pathname, signal);
      const d = makeAbortAwareDeferred<void>(signal);
      pendingPages.set(pathname, d);
      try {
        await d.promise;
      } finally {
        pageActive -= 1;
      }
    });

    const appStub = {
      api: new TabletApi('http://pc:5188/', 'dev-img'),
      online: true,
      readerAuthorizationPending: false,
      readerCache: OfflineReaderCache.at(tmpDir),
      networkImageVersion: 'v1',
    };

    // 第 1 次翻停在第 3 页，发起 [2, 4, 5, 6] 共 4 路预加载
    const cancelBatch1 = prefetchAdjacentPages(appStub, 'role', [2, 4, 5, 6], {
      scope: 'reader:role',
      scheduler: pageScheduler,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(pagePeak).toBe(2);
    expect(pageScheduler.activeCount).toBe(2);
    expect(pageScheduler.queuedCount).toBe(2);

    // 用户快速划走到第 10 页，触发新一批预加载 [9, 11, 12]
    prefetchAdjacentPages(appStub, 'role', [9, 11, 12], {
      scope: 'reader:role',
      scheduler: pageScheduler,
    });
    expect(seenSignals.get('/tablet/role/source/2')?.aborted).toBe(true);
    expect(seenSignals.get('/tablet/role/source/4')?.aborted).toBe(true);
    // 第 5、6 页仍在队列就被直接移除，从未发起网络请求
    expect(seenSignals.has('/tablet/role/source/5')).toBe(false);
    expect(seenSignals.has('/tablet/role/source/6')).toBe(false);

    await Promise.resolve();
    await Promise.resolve();
    expect(pagePeak).toBeLessThanOrEqual(2);
    cancelBatch1();
    pageScheduler.cancelScope('reader:role');

    // 卡片预加载在关闭/卸载回调时同样立即 abort
    const cancelCards = prefetchCardImages(
      appStub,
      [{ cardId: 'c1' }, { cardId: 'c2' }, { cardId: 'c3' }, { cardId: 'c4' }],
      { scope: 'cards:wall', scheduler: pageScheduler },
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(pagePeak).toBeLessThanOrEqual(2);
    cancelCards();
    expect(seenSignals.get('/tablet/cards/c1/front')?.aborted).toBe(true);
    expect(seenSignals.get('/tablet/cards/c2/front')?.aborted).toBe(true);
    expect(seenSignals.has('/tablet/cards/c3/front')).toBe(false);
    pageScheduler.cancelAll();
  });

  test('4. SSE 增量直推：收到带增量公屏/私聊/阶段事件时 0 次额外轮询立刻上屏且去重保序', async () => {
    let catalogCalls = 0;
    let publicCalls = 0;
    let uiCalls = 0;
    let pushSse!: (chunk: string) => void;
    let closeSse!: () => void;

    const liveConnector: LiveEventsConnector = async () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          pushSse = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          closeSse = () => {
            try {
              controller.close();
            } catch {
              // ignore
            }
          };
        },
      });
      return { status: 200, body };
    };

    const handler: FetchLike = async (url) => {
      const p = new URL(url).pathname;
      if (p === '/tablet/join') return jsonRes({ ok: true });
      if (p === '/tablet/catalog') {
        catalogCalls += 1;
        return jsonRes({
          storyTitle: '夜雨山庄',
          storyState: 'Ready',
          generation: 1,
          sessionId: 'sess-sse',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') {
        return jsonRes({ roleId: 'role-1', storyTitle: '夜雨山庄', chapters: [], sourcePageCount: 2, openedPages: 1 });
      }
      if (p === '/tablet/role/progress') return jsonRes({}, 404);
      if (p === '/tablet/public') {
        publicCalls += 1;
        return jsonRes({
          sessionId: 'sess-sse',
          generation: 1,
          messages: [{ sequence: 1, author: 'Host', kind: 'HostReply', text: '开场词', createdAt: '2026-12-09T08:00:00Z' }],
          nextSequence: 1,
          host: { busy: false, speaking: false },
        });
      }
      if (p === '/tablet/ui') {
        uiCalls += 1;
        return jsonRes({
          sessionId: 'sess-sse',
          contentGeneration: 1,
          phaseId: 'p1',
          revision: 1,
          phaseTitle: '第一幕',
          phaseIndex: 1,
          phaseCount: 3,
          phases: [{ title: '第一幕', status: 'Current' }],
          controls: [],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
        });
      }
      if (p === '/tablet/whisper') {
        return jsonRes({ sessionId: 'sess-sse', generation: 1, roleId: 'role-1', messages: [] });
      }
      return jsonRes({}, 404);
    };

    const state = new AppState();
    state.setTestTransport({ fetchFn: handler, liveConnector });
    await state.connect('127.0.0.1:5188');
    state.skipDownload();
    await new Promise((r) => setTimeout(r, 30));

    expect(state.stage).toBe('inGame');
    expect(state.isSseConnected).toBe(true);
    expect(state.messages.map((m) => m.text)).toEqual(['开场词']);

    // 清零 HTTP 轮询计数，后续增量直推不得触发任何额外 HTTP 轮询
    catalogCalls = 0;
    publicCalls = 0;
    uiCalls = 0;
    let notifyHits = 0;
    const unsub = state.subscribe(() => {
      notifyHits += 1;
    });

    // 乱序/重复/新消息通过 SSE 到达
    pushSse(
      `id: 101\nevent: message\ndata: ${JSON.stringify({
        type: 'message',
        sessionId: 'sess-sse',
        generation: 1,
        messages: [
          { sequence: 3, author: 'Host', kind: 'HostReply', text: '第三条直推', createdAt: '2026-12-09T08:00:03Z' },
          { sequence: 2, author: 'Player', kind: 'PlayerSpeech', text: '第二条直推', createdAt: '2026-12-09T08:00:02Z' },
          { sequence: 1, author: 'Host', kind: 'HostReply', text: '开场词', createdAt: '2026-12-09T08:00:00Z' },
        ],
        nextSequence: 3,
      })}\n\n`,
    );
    // 再重复推一次 sequence 2
    pushSse(
      `id: 102\nevent: message\ndata: ${JSON.stringify({
        type: 'message',
        sessionId: 'sess-sse',
        generation: 1,
        message: { sequence: 2, author: 'Player', kind: 'PlayerSpeech', text: '第二条直推', createdAt: '2026-12-09T08:00:02Z' },
      })}\n\n`,
    );
    // 直推私聊与阶段变化
    pushSse(
      `id: 103\nevent: whisper\ndata: ${JSON.stringify({
        type: 'whisper',
        message: { sequence: 1, role: 'assistant', text: '私聊直推提示', createdAt: '2026-12-09T08:00:04Z' },
      })}\n\n`,
    );
    pushSse(
      `id: 104\nevent: phase\ndata: ${JSON.stringify({
        type: 'phase',
        sessionId: 'sess-sse',
        contentGeneration: 1,
        phaseId: 'p2',
        phaseTitle: '第二幕',
        phaseIndex: 2,
        revision: 2,
        phases: [
          { title: '第一幕', status: 'Done' },
          { title: '第二幕', status: 'Current' },
        ],
        controls: [],
      })}\n\n`,
    );

    await new Promise((r) => setTimeout(r, 30));

    expect(catalogCalls).toBe(0);
    expect(publicCalls).toBe(0);
    expect(uiCalls).toBe(0);
    expect(notifyHits).toBeGreaterThanOrEqual(3);
    expect(state.messages.map((m) => [m.sequence, m.text])).toEqual([
      [1, '开场词'],
      [2, '第二条直推'],
      [3, '第三条直推'],
    ]);
    expect(state.whisperMessages.map((m) => [m.sequence, m.text])).toEqual([[1, '私聊直推提示']]);
    expect(state.unreadWhisper).toBe(1);
    expect(state.ui.phaseTitle).toBe('第二幕');
    expect(state.ui.phaseIndex).toBe(2);

    // 兼容旧服务端纯通知型 SSE（无内联载荷）时立即触发高优刷新
    pushSse(`id: 105\nevent: state\ndata: ${JSON.stringify({ type: 'state', version: 105 })}\n\n`);
    await new Promise((r) => setTimeout(r, 30));
    expect(catalogCalls).toBe(1);
    expect(publicCalls).toBe(1);
    expect(uiCalls).toBe(1);

    unsub();
    closeSse();
    state.dispose();
  });

  test('5. 离线保缓存：切入 suspected 与 offline 后已缓存卡图、书页与目录 100% 保留可读，重连同局不闪白', async () => {
    let reachable = true;
    const cardFrontBytes = new Uint8Array([11, 22, 33, 44]);
    const page1Bytes = new Uint8Array([55, 66, 77, 88]);
    const cardHash = await nodeSha256Hex(cardFrontBytes);

    const state = new AppState();
    state.readerCache = OfflineReaderCache.at(tmpDir);
    state.api = new TabletApi('http://pc:5188/', 'dev-cache', async (url, init) => {
      if (!reachable) throw new Error('network request failed');
      const p = new URL(url).pathname;
      if (p === '/tablet/catalog') {
        return jsonRes({
          storyTitle: '夜雨山庄',
          storyState: 'Ready',
          generation: 1,
          sessionId: 'sess-cache',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [
            { cardId: 'card-1', displayName: '血衣', groupName: '卧室', sourceOrder: 1, isAvailable: true, frontHash: cardHash },
          ],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') {
        return jsonRes({ roleId: 'role-1', storyTitle: '夜雨山庄', chapters: [], sourcePageCount: 2, openedPages: 2 });
      }
      if (p === '/tablet/role/progress') return jsonRes({}, 404);
      if (p === '/tablet/public') return jsonRes({ sessionId: 'sess-cache', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (p === '/tablet/ui') return jsonRes({ sessionId: 'sess-cache', contentGeneration: 1, phaseTitle: '第一幕', phaseIndex: 1, phaseCount: 2, phases: [], controlsNote: '', pendingMaterialCount: 0, releasedMaterialCount: 0 });
      if (p === '/tablet/cards/card-1/front') {
        if (init?.method === 'HEAD') return imgRes(cardFrontBytes, 200);
        return imgRes(cardFrontBytes, 200);
      }
      if (p.startsWith('/tablet/role/source/')) {
        if (init?.method === 'HEAD') return imgRes(page1Bytes, 200);
        return imgRes(page1Bytes, 200);
      }
      return jsonRes({}, 404);
    });

    state.stage = 'waitingStory';
    await state.poll();
    for (let i = 0; i < 80 && (state.readerCacheBusy || !state.readerCache.complete); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(state.readerCache.complete).toBe(true);
    expect(state.readerCache.has('/tablet/role/source/1')).toBe(true);
    expect(state.readerCache.has('/tablet/cards/card-1/front')).toBe(true);

    // 连续 3 次控制面失败 -> suspected (2次) -> offline (第3次)
    reachable = false;
    await state.poll();
    await state.poll();
    expect(state.connectionHealth).toBe('suspected');
    expect(pageImageSource(state, 'role', 1).uri).toMatch(/^file:\/\//);
    expect(cardImageSource(state, 'card-1', 'front').uri).toMatch(/^file:\/\//);

    await state.poll();
    expect(state.connectionHealth).toBe('offline');
    expect(state.online).toBe(false);

    // offline 态下：线索卡目录、已下载图片 URI、已读剧本页 100% 保留可读
    expect(state.catalog.cards.map((c) => c.cardId)).toEqual(['card-1']);
    expect(state.openedPages).toBe(2);
    expect(state.rolePageCount).toBe(2);
    expect(state.pageCached(1, 'role')).toBe(true);
    expect(state.pageCached(2, 'role')).toBe(true);
    expect(state.pageAvailable(1, 'role')).toBe(true);
    expect(pageImageSource(state, 'role', 1)).toMatchObject({ kind: 'uri' });
    expect(pageImageSource(state, 'role', 1).uri).toMatch(/^file:\/\//);
    expect(cardImageSource(state, 'card-1', 'front')).toMatchObject({ kind: 'uri' });
    expect(cardImageSource(state, 'card-1', 'front').uri).toMatch(/^file:\/\//);

    // 重连回同局不清空已有校验态（无白屏闪烁）
    let pendingAuthTransitions = 0;
    const unsub = state.subscribe(() => {
      if (state.readerAuthorizationPending) pendingAuthTransitions += 1;
    });
    reachable = true;
    await state.poll();
    expect(state.connectionHealth).toBe('online');
    expect(pendingAuthTransitions).toBe(0);
    expect(state.readerCache.has('/tablet/role/source/1')).toBe(true);
    expect(state.readerCache.has('/tablet/cards/card-1/front')).toBe(true);

    unsub();
    state.dispose();
  });

  test('6. 冷启动主机短暂离线且 readerCache.activate 期间发生客户端轮换：仍完成离线恢复、启动定时轮询与 SSE，主机恢复后持续同步', async () => {
    const page1Bytes = new Uint8Array([11, 22, 33, 44]);
    let reachable = true;
    let phaseTitle = '第一幕';
    let catalogCalls = 0;
    let liveConnectCount = 0;

    const handler: FetchLike = async (url, init) => {
      const p = new URL(url).pathname;
      if (!reachable) throw new Error('network down');
      if (p === '/tablet/join') return jsonRes({ ok: true });
      if (p === '/tablet/identify') return jsonRes({ hostId: 'host-rot' });
      if (p === '/tablet/catalog') {
        catalogCalls += 1;
        return jsonRes({
          storyTitle: '夜雨山庄',
          storyState: 'Ready',
          generation: 1,
          sessionId: 'sess-rot',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') {
        return jsonRes({ roleId: 'role-1', storyTitle: '夜雨山庄', chapters: [], sourcePageCount: 2, openedPages: 1 });
      }
      if (p === '/tablet/role/progress') return jsonRes({}, 404);
      if (p === '/tablet/public') {
        return jsonRes({ sessionId: 'sess-rot', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (p === '/tablet/ui') {
        return jsonRes({
          sessionId: 'sess-rot',
          contentGeneration: 1,
          phaseTitle,
          phaseIndex: 1,
          phaseCount: 2,
          phases: [],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
        });
      }
      if (p.startsWith('/tablet/role/source/')) {
        if (init?.method === 'HEAD') return imgRes(page1Bytes, 200);
        return imgRes(page1Bytes, 200);
      }
      return jsonRes({}, 404);
    };

    // 先在线同步一次，落盘离线快照
    const seed = new AppState();
    seed.readerCache = OfflineReaderCache.at(tmpDir);
    seed.setTestTransport({ fetchFn: handler, liveConnector: async () => ({ status: 503 }), rng: () => 0.5 });
    await seed.connect('pc:5188');
    seed.skipDownload();
    expect(seed.stage).toBe('inGame');
    seed.dispose();

    // 冷启动时主机不可达，并在 readerCache.activate 期间触发第 2 次重试失败轮换 TabletApi
    jest.useFakeTimers();
    reachable = false;
    catalogCalls = 0;

    const state = new AppState();
    const cache = OfflineReaderCache.at(tmpDir);
    state.readerCache = cache;
    state.setTestTransport({
      fetchFn: handler,
      liveConnector: async () => {
        liveConnectCount += 1;
        return { status: 503 };
      },
      rng: () => 0.5,
    });

    let releaseActivate!: () => void;
    let activateEntered!: () => void;
    const activateEnteredPromise = new Promise<void>((r) => { activateEntered = r; });
    const origActivate = cache.activate.bind(cache);
    jest.spyOn(cache, 'activate').mockImplementation(async (...args) => {
      activateEntered();
      await new Promise<void>((r) => { releaseActivate = r; });
      return origActivate(...args);
    });

    const connectPromise = state.connect('pc:5188');
    // 握手探测里有重试等待，假时钟要推着走
    await jest.advanceTimersByTimeAsync(5000);
    await activateEnteredPromise;

    const initialApi = state.api!;
    expect(initialApi).not.toBeNull();
    const initialIdentity = captureTaskIdentity(state)!;
    expect(state.reconnectAttempt).toBe(1);

    // 第 2 次控制面失败，触发 TabletApi 轮换（不递增 connectToken）
    const failing = state.poll();
    await jest.advanceTimersByTimeAsync(5000);
    await failing;
    expect(state.api).not.toBe(initialApi);
    expect(state.reconnectAttempt).toBeGreaterThanOrEqual(2);
    // 轮换后的旧 TabletApi 身份必须失效
    expect(isTaskIdentityCurrent(state, initialIdentity)).toBe(false);

    // 放行 activate，离线恢复必须正常完成并启动定时轮询与 LiveEvents
    releaseActivate();
    await connectPromise;

    expect(state.stage).toBe('inGame');
    expect(state.online).toBe(false);
    expect(state.myRoleId).toBe('role-1');
    expect(state.openedPages).toBe(1);
    expect(state.currentPollIntervalMs).toBeGreaterThan(0);
    expect(liveConnectCount).toBeGreaterThanOrEqual(1);

    // 主机恢复后，定时轮询继续拉取并持续应用后续更新（不会冻结在一次重试后）
    reachable = true;
    phaseTitle = '第二幕';
    await jest.advanceTimersByTimeAsync(state.currentPollIntervalMs + 500);
    expect(state.online).toBe(true);
    expect(state.ui.phaseTitle).toBe('第二幕');

    phaseTitle = '第三幕';
    await jest.advanceTimersByTimeAsync(state.currentPollIntervalMs + 500);
    expect(state.ui.phaseTitle).toBe('第三幕');
    expect(catalogCalls).toBeGreaterThanOrEqual(2);

    state.dispose();
  });

  test('7. readerCache.activate 期间手动 disconnect 或切主机重连：中止旧恢复且不启动旧会话轮询/SSE，旧客户端迟到响应被拦截', async () => {
    const page1Bytes = new Uint8Array([7, 8, 9]);
    let reachable = true;
    let liveHosts: string[] = [];

    const handler: FetchLike = async (url, init) => {
      const p = new URL(url).pathname;
      if (!reachable) throw new Error('network down');
      if (p === '/tablet/join') return jsonRes({ ok: true });
      if (p === '/tablet/identify') return jsonRes({ hostId: 'host-cancel' });
      if (p === '/tablet/catalog') {
        return jsonRes({
          storyTitle: '夜雨山庄',
          storyState: 'Ready',
          generation: 1,
          sessionId: 'sess-cancel',
          roles: [{ roleId: 'role-1', displayName: '一' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
        });
      }
      if (p === '/tablet/role/book') {
        return jsonRes({ roleId: 'role-1', storyTitle: '夜雨山庄', chapters: [], sourcePageCount: 1, openedPages: 1 });
      }
      if (p === '/tablet/role/progress') return jsonRes({}, 404);
      if (p === '/tablet/public') {
        return jsonRes({ sessionId: 'sess-cancel', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (p === '/tablet/ui') {
        return jsonRes({
          sessionId: 'sess-cancel',
          contentGeneration: 1,
          phaseTitle: '第一幕',
          phaseIndex: 1,
          phaseCount: 1,
          phases: [],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
        });
      }
      if (p.startsWith('/tablet/role/source/')) {
        if (init?.method === 'HEAD') return imgRes(page1Bytes, 200);
        return imgRes(page1Bytes, 200);
      }
      return jsonRes({}, 404);
    };

    const seed = new AppState();
    seed.readerCache = OfflineReaderCache.at(tmpDir);
    seed.setTestTransport({ fetchFn: handler, liveConnector: async () => ({ status: 503 }) });
    await seed.connect('pc:5188');
    seed.dispose();

    // 场景 A：activate 期间发起新 connect 到另一主机，旧会话中止，仅新主机启动轮询/SSE
    reachable = false;
    liveHosts = [];
    const state = new AppState();
    const cache = OfflineReaderCache.at(tmpDir);
    state.readerCache = cache;
    state.setTestTransport({
      fetchFn: handler,
      liveConnector: async (url) => {
        liveHosts.push(new URL(url).host);
        return { status: 503 };
      },
    });

    let releaseFirstActivate!: () => void;
    let firstEntered!: () => void;
    const firstEnteredPromise = new Promise<void>((r) => { firstEntered = r; });
    const origActivate = cache.activate.bind(cache);
    jest.spyOn(cache, 'activate').mockImplementationOnce(async (...args) => {
      firstEntered();
      await new Promise<void>((r) => { releaseFirstActivate = r; });
      return origActivate(...args);
    });

    const oldConnect = state.connect('pc:5188');
    await firstEnteredPromise;
    const newConnect = state.connect('other-host:5188');
    releaseFirstActivate();
    await Promise.all([oldConnect, newConnect]);

    expect(state.serverAddress).toBe('other-host:5188');
    // 新主机连不上，也没有它的本：留在连接页改地址（REQ-0307）
    expect(state.stage).toBe('connect');
    expect(liveHosts.every((h) => h === 'other-host:5188')).toBe(true);

    // 场景 B：activate 期间手动 disconnect，中止旧恢复且不启动轮询/SSE
    liveHosts = [];
    let releaseSecondActivate!: () => void;
    let secondEntered!: () => void;
    const secondEnteredPromise = new Promise<void>((r) => { secondEntered = r; });
    jest.spyOn(cache, 'activate').mockImplementationOnce(async (...args) => {
      secondEntered();
      await new Promise<void>((r) => { releaseSecondActivate = r; });
      return origActivate(...args);
    });

    const connectB = state.connect('pc:5188');
    await secondEnteredPromise;
    await state.disconnect();
    releaseSecondActivate();
    await connectB;

    expect(state.stage).toBe('connect');
    expect(state.currentPollIntervalMs).toBe(0);
    expect(liveHosts).toHaveLength(0);

    // 场景 C：轮换淘汰的旧 TabletApi 迟到 ping 响应必须被拒绝
    let resolveStalePing!: (res: HttpResponseLike) => void;
    const staleState = new AppState();
    staleState.stage = 'inGame';
    staleState.serverAddress = 'pc:5188';
    staleState.api = new TabletApi('http://pc:5188/', 'dev-stale', async (url) => {
      if (new URL(url).pathname === '/tablet/ping') {
        return new Promise<HttpResponseLike>((res) => { resolveStalePing = res; });
      }
      throw new Error('down');
    });
    const pendingPing = staleState.ping();
    // 连续 2 次 poll 失败触发 api 轮换
    await staleState.poll();
    await staleState.poll();
    resolveStalePing(jsonRes({ ok: true }));
    expect(await pendingPing).toBe(false);
    expect(staleState.connectionHealth).not.toBe('online');

    staleState.dispose();
    state.dispose();
  });
});
