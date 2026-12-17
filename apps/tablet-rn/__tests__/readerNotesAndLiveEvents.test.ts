import { LiveEvents, type LiveEventsConnector } from '../src/data/liveEvents';
import { ReaderNotes } from '../src/data/readerNotes';
import { getPref, resetMemoryKeyValueStore } from '../src/data/storage';
import { readerInkPage } from '../src/utils/readerLayout';

describe('ReaderNotes 笔记隔离与 LiveEvents 事件流', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
  });

  test('笔迹使用归一化 0..1 坐标且重启后恢复', async () => {
    const notes = new ReaderNotes();
    await notes.bind('synthetic-session', 'role-a');
    notes.selectTool('pen');
    notes.beginStroke(1, 40, 60, 400, 600);
    notes.extendStroke(200, 300, 400, 600);
    notes.endStroke();

    const stroke = notes.strokesFor(1)[0]!;
    expect(stroke.points[0]).toEqual({ x: 0.1, y: 0.1 });
    expect(stroke.points[1]).toEqual({ x: 0.5, y: 0.5 });

    await notes.flush();
    const reopened = new ReaderNotes();
    await reopened.bind('synthetic-session', 'role-a');
    const restored = reopened.strokesFor(1)[0]!;
    expect(restored.points[1]!.x * 800).toBe(400);
    expect(restored.points[1]!.y * 1200).toBe(600);
  });

  test('不同局、不同角色、不同页的笔迹与笔记完全隔离', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.selectTool('highlighter');
    notes.beginStroke(2, 50, 100, 100, 200);
    notes.endStroke();
    notes.addText('自己的判断', 1);
    await notes.flush();

    expect(notes.strokesFor(1)).toHaveLength(0);
    expect(notes.strokesFor(2)).toHaveLength(1);

    await notes.bind('session-one', 'role-b');
    expect(notes.strokesFor(2)).toHaveLength(0);
    expect(notes.entries).toHaveLength(0);

    await notes.bind('session-two', 'role-a');
    expect(notes.strokesFor(2)).toHaveLength(0);

    await notes.bind('session-one', 'role-a');
    expect(notes.strokesFor(2)).toHaveLength(1);
    expect(notes.entries[0]!.text).toBe('自己的判断');
  });

  test('未提交的笔记草稿在同一局恢复且按角色隔离', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.setDraftText('还没记下的推理');
    await notes.flush();

    const reopened = new ReaderNotes();
    await reopened.bind('session-one', 'role-a');
    expect(reopened.draftText).toBe('还没记下的推理');

    await reopened.bind('session-one', 'role-b');
    expect(reopened.draftText).toBe('');

    await reopened.bind('session-one', 'role-a');
    expect(reopened.draftText).toBe('还没记下的推理');
  });

  test('橡皮只移除命中范围笔迹；坐标严格限制在 0..1', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.selectTool('pen');
    notes.beginStroke(1, -10, 300, 100, 200);
    notes.endStroke();
    expect(notes.strokesFor(1)[0]!.points[0]).toEqual({ x: 0, y: 1 });

    notes.beginStroke(1, 90, 180, 100, 200);
    notes.endStroke();
    expect(notes.strokesFor(1)).toHaveLength(2);

    notes.selectTool('eraser');
    notes.beginStroke(1, 0, 200, 100, 200);
    expect(notes.strokesFor(1)).toHaveLength(1);
    expect(notes.strokesFor(1)[0]!.points[0]!.x).toBe(0.9);
  });

  test('清空笔迹发布带页码的真实擦除事件', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');
    notes.setPageStrokes(2, [{ tool: 'pen', color: '#000', width: 0.01, points: [{ x: 0.2, y: 0.3 }] }]);
    const revisions: number[] = [];
    const unsubscribe = notes.subscribe(() => revisions.push(notes.clearRevision));

    notes.clearPageStrokes(2);

    expect(notes.strokesFor(2)).toHaveLength(0);
    expect(notes.clearRevision).toBe(1);
    expect(notes.lastClearedPage).toBe(2);
    expect(revisions).toEqual([1]);
    unsubscribe();
  });

  test('书签持久化、按局与角色隔离、兼容手册/真相负数页键且忽略封面 0 页', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');

    expect(notes.toggleBookmark(0)).toBe(false);
    expect(notes.isBookmarked(0)).toBe(false);

    const handbookKey = readerInkPage('handbook', 2);
    const truthKey = readerInkPage('truth', 1);
    expect(notes.toggleBookmark(3)).toBe(true);
    expect(notes.toggleBookmark(handbookKey)).toBe(true);
    expect(notes.toggleBookmark(truthKey)).toBe(true);
    expect(notes.isBookmarked(3)).toBe(true);
    expect(notes.isBookmarked(handbookKey)).toBe(true);
    expect(notes.isBookmarked(truthKey)).toBe(true);
    await notes.flush();

    const stored = await getPref('localdm.bookmarks.v1.session-one::role-a');
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored!)).toEqual(expect.arrayContaining([3, handbookKey, truthKey]));

    const reopened = new ReaderNotes();
    await reopened.bind('session-one', 'role-a');
    expect(reopened.isBookmarked(3)).toBe(true);
    expect(reopened.isBookmarked(handbookKey)).toBe(true);
    expect(reopened.isBookmarked(truthKey)).toBe(true);

    await reopened.bind('session-one', 'role-b');
    expect(reopened.isBookmarked(3)).toBe(false);
    expect(reopened.isBookmarked(handbookKey)).toBe(false);

    await reopened.bind('session-two', 'role-a');
    expect(reopened.isBookmarked(3)).toBe(false);

    await reopened.bind('session-one', 'role-a');
    expect(reopened.toggleBookmark(3)).toBe(false);
    await reopened.flush();

    const afterRemove = new ReaderNotes();
    await afterRemove.bind('session-one', 'role-a');
    expect(afterRemove.isBookmarked(3)).toBe(false);
    expect(afterRemove.isBookmarked(handbookKey)).toBe(true);
    expect(afterRemove.isBookmarked(truthKey)).toBe(true);
  });

  test('异步切局或切角色时 epoch 拦截迟到的书签读取结果', async () => {
    const seedA = new ReaderNotes();
    await seedA.bind('session-one', 'role-a');
    seedA.toggleBookmark(4);
    await seedA.flush();

    const seedB = new ReaderNotes();
    await seedB.bind('session-one', 'role-b');
    seedB.toggleBookmark(9);
    await seedB.flush();

    const notes = new ReaderNotes();
    const firstBind = notes.bind('session-one', 'role-a');
    const secondBind = notes.bind('session-one', 'role-b');
    await Promise.all([firstBind, secondBind]);

    expect(notes.isBookmarked(4)).toBe(false);
    expect(notes.isBookmarked(9)).toBe(true);
  });

  test('entriesForPage 与 annotatedPages 聚合笔迹与文字笔记并剔除清空页', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-one', 'role-a');
    const handbookKey = readerInkPage('handbook', 1);

    notes.selectTool('pen');
    notes.beginStroke(2, 10, 20, 100, 200);
    notes.endStroke();
    notes.addText('第 2 页文字线索', 2);
    notes.addText('第 5 页时间线', 5);
    notes.addText('手册重点', handbookKey);

    expect(notes.entriesForPage(2).map((e) => e.text)).toEqual(['第 2 页文字线索']);
    expect(notes.entriesForPage(5).map((e) => e.text)).toEqual(['第 5 页时间线']);
    expect(notes.entriesForPage(1)).toHaveLength(0);

    expect([...notes.annotatedPages()].sort((a, b) => a - b)).toEqual([handbookKey, 2, 5]);

    notes.clearPageStrokes(2);
    expect(notes.annotatedPages().has(2)).toBe(true);

    const page2EntryId = notes.entriesForPage(2)[0]!.id;
    notes.removeEntry(page2EntryId);
    expect(notes.annotatedPages().has(2)).toBe(false);
    expect([...notes.annotatedPages()].sort((a, b) => a - b)).toEqual([handbookKey, 5]);
  });

  test('LiveEvents 断开后携带 Last-Event-ID 重连', async () => {
    let connected = 0;
    let disconnected = 0;
    let events = 0;
    let seenLastId: string | undefined;

    const connector: LiveEventsConnector = async (_url, opts) => {
      connected += 1;
      seenLastId = opts.headers['Last-Event-ID'];
      const payload = new TextEncoder().encode('id: 42\nevent: state\ndata: {}\n\n');
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(payload);
          } else {
            controller.close();
          }
        },
      });
      return { status: 200, body };
    };

    let activeCount = 0;
    let resolveSecond!: () => void;
    const secondDone = new Promise<void>((r) => {
      resolveSecond = r;
    });

    const live = new LiveEvents(
      'http://127.0.0.1:5188/',
      'device1234567890',
      () => {
        activeCount++;
        if (activeCount >= 2) resolveSecond();
      },
      () => {
        disconnected++;
      },
      () => {
        events++;
      },
      'secret',
      connector,
    );

    live.start();
    await secondDone;
    live.close();

    expect(connected).toBeGreaterThanOrEqual(2);
    expect(disconnected).toBeGreaterThanOrEqual(1);
    expect(events).toBeGreaterThanOrEqual(2);
    expect(seenLastId).toBe('42');
  });

  test('late completion, persisted reply and replay of A leave preview B intact', () => {
    const { AppState } = require('../src/data/appState') as typeof import('../src/data/appState');
    const app = new AppState();
    app.stage = 'inGame';
    const emit = (type: string, data: object) =>
      app['onLiveEvent']({ type, data: JSON.stringify({ type, ...data }) });
    emit('public_stream', { messageId: 'A', text: 'first' });
    emit('public_stream', { messageId: 'B', text: 'second' });
    emit('public_stream', { messageId: 'A', done: true });
    expect(app.streamingPublicMessage?.messageId).toBe('B');
    emit('public_message', { message: { sequence: 1, messageId: 'A', kind: 'HostReply', text: 'first' } });
    expect(app.streamingPublicMessage?.messageId).toBe('B');
    emit('public_stream', { messageId: 'A', text: 'old' });
    expect(app.streamingPublicMessage?.messageId).toBe('B');
    emit('public_stream', { messageId: 'B', done: true });
    emit('public_stream', { messageId: 'B', text: 'replay' });
    expect(app.streamingPublicMessage).toBeNull();
  });

  test('AppState handles public_stream updates and clears on done or public_message', () => {
    const { AppState } = require('../src/data/appState') as typeof import('../src/data/appState');
    const app = new AppState();
    app.stage = 'inGame';
    const onLiveEvent = (app as unknown as { onLiveEvent: (e?: { type: string; data: string }) => void }).onLiveEvent;

    onLiveEvent({
      type: 'public_stream',
      data: JSON.stringify({
        type: 'public_stream',
        messageId: 'm-1',
        text: '主持人正在说前半句',
        done: false,
      }),
    });
    expect(app.streamingPublicMessage).toEqual({
      messageId: 'm-1',
      text: '主持人正在说前半句',
    });

    onLiveEvent({
      type: 'public_stream',
      data: JSON.stringify({
        type: 'public_stream',
        messageId: 'm-1',
        text: '',
        done: true,
      }),
    });
    expect(app.streamingPublicMessage).toBeNull();

    onLiveEvent({
      type: 'public_stream',
      data: JSON.stringify({
        type: 'public_stream',
        messageId: 'm-2',
        text: '流式草稿',
        done: false,
      }),
    });
    expect(app.streamingPublicMessage?.text).toBe('流式草稿');

    onLiveEvent({
      type: 'public_message',
      data: JSON.stringify({
        type: 'public_message',
        message: {
          sequence: 10,
          messageId: 'm-2',
          author: 'Host',
          kind: 'HostReply',
          text: '最终落盘内容',
          createdAt: '2026-12-11T20:00:00.000Z',
        },
      }),
    });
    expect(app.streamingPublicMessage).toBeNull();
    expect(app.messages.some((m) => m.sequence === 10 && m.text === '最终落盘内容')).toBe(true);
  });
});

test('native SSE drains a final frame once and ignores progress after close', async () => {
  jest.useFakeTimers();
  const original = globalThis.XMLHttpRequest;
  const seen: string[] = [];
  let xhr!: MockRequest;
  class MockRequest {
    status = 200;
    readyState = 2;
    responseText = '';
    onreadystatechange = () => {};
    onprogress = () => {};
    onload = () => {};
    onabort = () => {};
    open() { xhr = this; }
    setRequestHeader() {}
    send() { this.onreadystatechange(); }
    abort() { this.onabort(); }
  }
  globalThis.XMLHttpRequest = MockRequest as unknown as typeof XMLHttpRequest;
  const live = new LiveEvents('http://synthetic.invalid/', 'device', () => {}, () => {}, (e) => {
    if (e) seen.push(e.data);
  });
  try {
    live.start();
    xhr.responseText = 'id: 4\ndata: first\n\n';
    xhr.onprogress();
    xhr.responseText += 'id: 5\ndata: final\n\n';
    xhr.onload();
    const atCompletion = seen.slice();
    live.close();
    xhr.responseText += 'id: 6\ndata: stale\n\n';
    xhr.onprogress();
    expect({ atCompletion, seen }).toEqual({ atCompletion: ['first', 'final'], seen: ['first', 'final'] });
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    live.close();
    globalThis.XMLHttpRequest = original;
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test('fetch idle timeout triggers clean reconnect with zero unhandled rejections', async () => {
  jest.useFakeTimers();
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  let attempts = 0;
  let resolveSecondConnect!: () => void;
  const secondConnected = new Promise<void>((r) => {
    resolveSecondConnect = r;
  });

  const connector: LiveEventsConnector = async (_url, opts) => {
    attempts += 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        opts.signal.addEventListener('abort', () => {
          controller.error(new Error('aborted by idle timeout'));
        });
      },
    });
    return { status: 200, body };
  };

  let connectedCount = 0;
  let disconnectedCount = 0;
  const live = new LiveEvents(
    'http://127.0.0.1:5188/',
    'device-idle-test',
    () => {
      connectedCount += 1;
      if (connectedCount >= 2) resolveSecondConnect();
    },
    () => {
      disconnectedCount += 1;
    },
    () => {},
    'secret',
    connector,
    { rng: () => 0, baseReconnectMs: 100, maxReconnectMs: 100, idleTimeoutMs: 40000 },
  );

  try {
    live.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(connectedCount).toBe(1);

    // Advance past the 40s idle timeout to abort reader.read() and trigger reconnect
    await jest.advanceTimersByTimeAsync(40000);
    // Advance past the reconnect backoff
    await jest.advanceTimersByTimeAsync(200);
    await secondConnected;

    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(disconnectedCount).toBeGreaterThanOrEqual(1);
    expect(unhandled).toEqual([]);
  } finally {
    live.close();
    process.off('unhandledRejection', onUnhandled);
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

test('runXhrStream silently rotates when responseText exceeds byte cap and resumes with Last-Event-ID', async () => {
  jest.useFakeTimers();
  const original = globalThis.XMLHttpRequest;
  const requests: MockRequest[] = [];
  const received: string[] = [];
  let connectedCount = 0;
  let disconnectedCount = 0;
  let emptyEventCount = 0;

  class MockRequest {
    status = 200;
    readyState = 2;
    responseText = '';
    headers: Record<string, string> = {};
    aborted = false;
    onreadystatechange = () => {};
    onprogress = () => {};
    onload = () => {};
    onerror = () => {};
    onabort = () => {};
    open() {
      requests.push(this);
    }
    setRequestHeader(k: string, v: string) {
      this.headers[k] = v;
    }
    send() {
      this.onreadystatechange();
    }
    abort() {
      this.aborted = true;
      this.onabort();
    }
  }

  globalThis.XMLHttpRequest = MockRequest as unknown as typeof XMLHttpRequest;
  const live = new LiveEvents(
    'http://synthetic.invalid/',
    'device-xhr-rotate',
    () => {
      connectedCount += 1;
    },
    () => {
      disconnectedCount += 1;
    },
    (e) => {
      if (!e) {
        emptyEventCount += 1;
      } else {
        received.push(e.data);
      }
    },
    'secret',
    undefined,
    { xhrMaxBufferBytes: 64 },
  );

  try {
    live.start();
    expect(requests).toHaveLength(1);
    expect(connectedCount).toBe(1);
    expect(emptyEventCount).toBe(1);

    const first = requests[0]!;
    first.responseText = `id: 10\nevent: state\ndata: ${'x'.repeat(60)}\n\n`;
    first.onprogress();

    // Flush microtasks so run() immediately opens the rotated XHR connection
    await Promise.resolve();
    await Promise.resolve();

    expect(first.aborted).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1]!.headers['Last-Event-ID']).toBe('10');
    // Planned rotation must not trigger false offline banners or redundant full-refresh triggers
    expect(disconnectedCount).toBe(0);
    expect(connectedCount).toBe(1);
    expect(emptyEventCount).toBe(1);
    expect(live.isConnected).toBe(true);

    const second = requests[1]!;
    second.responseText = 'id: 11\nevent: state\ndata: after-rotate\n\n';
    second.onprogress();
    expect(received).toEqual(['x'.repeat(60), 'after-rotate']);
  } finally {
    live.close();
    globalThis.XMLHttpRequest = original;
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});
