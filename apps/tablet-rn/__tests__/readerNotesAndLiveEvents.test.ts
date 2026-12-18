import { LiveEvents, type LiveEventsConnector } from '../src/data/liveEvents';
import { ReaderNotes, SCRATCH_WRITE_DEBOUNCE_MS } from '../src/data/readerNotes';
import * as storage from '../src/data/storage';
import { getPref, resetMemoryKeyValueStore, setPref } from '../src/data/storage';
import { parseNativeInkPageKey, readerInkPage } from '../src/utils/readerLayout';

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

  test('parseNativeInkPageKey 解析合法页键并拒绝非法输入', () => {
    expect(parseNativeInkPageKey('role_3')).toBe(3);
    expect(parseNativeInkPageKey('handbook_2')).toBe(readerInkPage('handbook', 2));
    expect(parseNativeInkPageKey('truth_1')).toBe(readerInkPage('truth', 1));
    expect(parseNativeInkPageKey(' role_12 ')).toBe(12);
    expect(parseNativeInkPageKey('')).toBeNull();
    expect(parseNativeInkPageKey('role_0')).toBeNull();
    expect(parseNativeInkPageKey('other_3')).toBeNull();
    expect(parseNativeInkPageKey('role_3.5')).toBeNull();
    expect(parseNativeInkPageKey('3')).toBeNull();
  });

  test('ReaderNotes 合并原生 PencilKit 批注页并响应单页更新、清空与重绑定', async () => {
    const notes = new ReaderNotes();
    await notes.bind('session-pk', 'role-a');
    const handbookKey = readerInkPage('handbook', 2);

    // 1. Hydrate from native store (listAnnotatedPages)
    notes.setNativeAnnotatedPages([3, handbookKey]);
    expect([...notes.annotatedPages()].sort((a, b) => a - b)).toEqual([handbookKey, 3]);

    // 2. Live drawing presence callback adds/removes page
    notes.setNativePageAnnotated(5, true);
    expect(notes.annotatedPages().has(5)).toBe(true);

    // Undo / erase last stroke removes page from annotatedPages
    notes.setNativePageAnnotated(5, false);
    expect(notes.annotatedPages().has(5)).toBe(false);

    // 3. Clearing strokes on a page clears its native annotated flag too
    notes.clearPageStrokes(3);
    expect(notes.annotatedPages().has(3)).toBe(false);
    expect(notes.annotatedPages().has(handbookKey)).toBe(true);

    // 4. Rebinding to another role/session clears stale native annotated pages
    await notes.bind('session-pk', 'role-b');
    expect([...notes.annotatedPages()]).toEqual([]);
  });

  test('随手草稿防抖落盘并在重建实例后恢复，且与现有笔记键向后兼容', async () => {
    jest.useFakeTimers();
    const setPrefSpy = jest.spyOn(storage, 'setPref');
    try {
      const notes = new ReaderNotes();
      await notes.bind('session-scratch', 'role-a', 'device-1');

      notes.beginScratchStroke(1, 20, 40, 200, 400, '#222222');
      notes.extendScratchStroke(100, 200, 200, 400);
      notes.endScratchStroke();

      notes.beginScratchStroke(1, 50, 60, 200, 400, '#c49545');
      notes.extendScratchStroke(150, 300, 200, 400);
      notes.endScratchStroke();

      // Within debounce window, scratch writes are coalesced and not yet flushed.
      expect(setPrefSpy).not.toHaveBeenCalledWith(
        'localdm.scratch.v1.session-scratch::role-a::device-1.page.1',
        expect.any(String),
      );

      await jest.advanceTimersByTimeAsync(SCRATCH_WRITE_DEBOUNCE_MS + 10);
      await notes.flush();

      const scratchWriteCalls = setPrefSpy.mock.calls.filter(
        ([key]) => key === 'localdm.scratch.v1.session-scratch::role-a::device-1.page.1',
      );
      expect(scratchWriteCalls).toHaveLength(1);

      // Existing bookmark/ink keys remain backward compatible without device suffix.
      notes.toggleBookmark(2);
      await notes.flush();
      expect(await getPref('localdm.bookmarks.v1.session-scratch::role-a')).not.toBeNull();

      const reopened = new ReaderNotes();
      await reopened.bind('session-scratch', 'role-a', 'device-1');
      const restored = reopened.scratchStrokesFor(1);
      expect(restored).toHaveLength(2);
      expect(restored[0]!.color).toBe('#222222');
      expect(restored[0]!.points).toEqual([
        { x: 0.1, y: 0.1 },
        { x: 0.5, y: 0.5 },
      ]);
      expect(restored[1]!.color).toBe('#c49545');
      expect(reopened.isBookmarked(2)).toBe(true);
    } finally {
      setPrefSpy.mockRestore();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  test('随手草稿在损坏存储数据下安全降级且不中断加载', async () => {
    await setPref('localdm.scratch.v1.corrupt-session::role-a::dev-1.page.1', '{not valid json');
    await setPref(
      'localdm.scratch.v1.corrupt-session::role-a::dev-1.page.2',
      JSON.stringify([
        null,
        { tool: 'pen', color: '#111', width: 0.005, points: [] },
        { tool: 'pen', color: '#111', width: -1, points: [{ x: Number.NaN, y: 0.2 }, { x: 1.5, y: -0.2 }] },
      ]),
    );

    const notes = new ReaderNotes();
    await expect(notes.bind('corrupt-session', 'role-a', 'dev-1')).resolves.toBeUndefined();
    expect(notes.scratchStrokesFor(1)).toHaveLength(0);
    expect(notes.scratchStrokesFor(2)).toHaveLength(1);
    expect(notes.scratchStrokesFor(2)[0]!.points).toEqual([{ x: 1, y: 0 }]);
    expect(notes.scratchStrokesFor(2)[0]!.width).toBe(0.0045);
  });

  test('随手草稿页码严格校验整串数字，含 .page. 的角色或设备键不会串读到短前缀作用域', async () => {
    const otherScope = new ReaderNotes();
    await otherScope.bind('s1', 'r1.page.1', 'dev-a');
    otherScope.setScratchStrokes(2, [
      { tool: 'pen', color: '#e11d48', width: 0.005, points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }] },
    ]);
    await otherScope.flush();

    const targetScope = new ReaderNotes();
    await targetScope.bind('s1', 'r1', null);
    targetScope.setScratchStrokes(3, [
      { tool: 'pen', color: '#2563eb', width: 0.005, points: [{ x: 0.1, y: 0.9 }] },
    ]);
    await targetScope.flush();

    // 重新加载短前缀作用域 (s1, r1, null)：绝不能把 r1.page.1::dev-a.page.2 误解析为第 1 页
    const reloadedTarget = new ReaderNotes();
    await reloadedTarget.bind('s1', 'r1', null);
    expect(reloadedTarget.scratchStrokesFor(1)).toHaveLength(0);
    expect(reloadedTarget.scratchStrokesFor(2)).toHaveLength(0);
    expect(reloadedTarget.scratchStrokesFor(3)).toHaveLength(1);
    expect(reloadedTarget.scratchStrokesFor(3)[0]!.color).toBe('#2563eb');

    // 原作用域 (s1, r1.page.1, dev-a) 仍可正常读回第 2 页
    const reloadedOther = new ReaderNotes();
    await reloadedOther.bind('s1', 'r1.page.1', 'dev-a');
    expect(reloadedOther.scratchStrokesFor(2)).toHaveLength(1);
    expect(reloadedOther.scratchStrokesFor(2)[0]!.color).toBe('#e11d48');
  });

  test('切换局、角色、设备或 unbind 时先安全落盘旧草稿再严格隔离清理内存', async () => {
    jest.useFakeTimers();
    try {
      const notes = new ReaderNotes();
      await notes.bind('session-1', 'role-a', 'device-1');

      notes.beginScratchStroke(1, 20, 20, 100, 100, '#111111');
      notes.extendScratchStroke(80, 80, 100, 100);
      notes.endScratchStroke();
      // Start an uncommitted draft stroke to ensure it is discarded on switch.
      notes.beginScratchStroke(1, 10, 10, 100, 100, '#999999');
      expect(notes.scratchDraftFor(1)).not.toBeNull();

      // Switch role BEFORE debounce timer fires: old draft must flush to old scope and clear memory immediately.
      await notes.bind('session-1', 'role-b', 'device-1');
      expect(notes.scratchStrokesFor(1)).toHaveLength(0);
      expect(notes.scratchDraftFor(1)).toBeNull();

      notes.beginScratchStroke(1, 30, 30, 100, 100, '#222222');
      notes.endScratchStroke();

      // Switch device with same session & role: must be strictly isolated.
      await notes.bind('session-1', 'role-a', 'device-2');
      expect(notes.scratchStrokesFor(1)).toHaveLength(0);

      // Switch session with same role & device: must be strictly isolated.
      await notes.bind('session-2', 'role-a', 'device-1');
      expect(notes.scratchStrokesFor(1)).toHaveLength(0);

      // Unbind: clears memory and rejects writes while unbound.
      await notes.bind(null, null, null);
      expect(notes.scratchStrokesFor(1)).toHaveLength(0);
      notes.beginScratchStroke(1, 10, 10, 100, 100, '#ff0000');
      notes.endScratchStroke();
      notes.setScratchStrokes(1, [{ tool: 'pen', color: '#ff0000', width: 0.005, points: [{ x: 0.5, y: 0.5 }] }]);
      expect(notes.scratchStrokesFor(1)).toHaveLength(0);

      // Rebind back to original (session-1, role-a, device-1): unflushed stroke before switch must be preserved!
      await notes.bind('session-1', 'role-a', 'device-1');
      expect(notes.scratchStrokesFor(1)).toHaveLength(1);
      expect(notes.scratchStrokesFor(1)[0]!.color).toBe('#111111');

      // Rebind to role-b: its own stroke is intact and unaffected.
      await notes.bind('session-1', 'role-b', 'device-1');
      expect(notes.scratchStrokesFor(1)).toHaveLength(1);
      expect(notes.scratchStrokesFor(1)[0]!.color).toBe('#222222');
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  test('快速连续切换 bind() 时迟到的异步草稿读取回调不会覆盖新上下文', async () => {
    const seedA = new ReaderNotes();
    await seedA.bind('race-session', 'role-a', 'dev-a');
    seedA.setScratchStrokes(1, [{ tool: 'pen', color: '#aaaaaa', width: 0.005, points: [{ x: 0.1, y: 0.1 }] }]);
    await seedA.flush();

    const seedB = new ReaderNotes();
    await seedB.bind('race-session', 'role-b', 'dev-b');
    seedB.setScratchStrokes(1, [{ tool: 'pen', color: '#bbbbbb', width: 0.005, points: [{ x: 0.9, y: 0.9 }] }]);
    await seedB.flush();

    let releaseSlowRead!: () => void;
    const slowReadGate = new Promise<void>((resolve) => {
      releaseSlowRead = resolve;
    });

    const realGetPref = storage.getPref;
    const getPrefSpy = jest.spyOn(storage, 'getPref').mockImplementation(async (key: string) => {
      if (key.includes('role-a::dev-a')) {
        await slowReadGate;
      }
      return realGetPref(key);
    });

    try {
      const notes = new ReaderNotes();
      const bindA = notes.bind('race-session', 'role-a', 'dev-a');
      const bindB = notes.bind('race-session', 'role-b', 'dev-b');
      await bindB;

      expect(notes.scratchStrokesFor(1)).toHaveLength(1);
      expect(notes.scratchStrokesFor(1)[0]!.color).toBe('#bbbbbb');

      // Now let the stale read for role-a resolve: it MUST NOT overwrite role-b!
      releaseSlowRead();
      await bindA;

      expect(notes.scratchStrokesFor(1)).toHaveLength(1);
      expect(notes.scratchStrokesFor(1)[0]!.color).toBe('#bbbbbb');
    } finally {
      getPrefSpy.mockRestore();
    }
  });

  test('随手草稿的清除、撤销、重写严格限定在当前绑定作用域内并持久同步', async () => {
    const notes = new ReaderNotes();
    await notes.bind('scope-ops', 'role-a', 'dev-1');
    notes.beginScratchStroke(1, 10, 10, 100, 100, '#111111');
    notes.endScratchStroke();
    notes.beginScratchStroke(1, 50, 50, 100, 100, '#222222');
    notes.endScratchStroke();
    await notes.flush();

    await notes.bind('scope-ops', 'role-b', 'dev-1');
    notes.beginScratchStroke(1, 80, 80, 100, 100, '#333333');
    notes.endScratchStroke();
    await notes.flush();

    // Switch back to role-a and test undo -> redo -> clear
    await notes.bind('scope-ops', 'role-a', 'dev-1');
    expect(notes.canUndoScratch(1)).toBe(true);
    expect(notes.canRedoScratch(1)).toBe(false);

    notes.undoScratchStroke(1);
    expect(notes.scratchStrokesFor(1)).toHaveLength(1);
    expect(notes.canRedoScratch(1)).toBe(true);

    notes.redoScratchStroke(1);
    expect(notes.scratchStrokesFor(1)).toHaveLength(2);
    expect(notes.canRedoScratch(1)).toBe(false);

    notes.clearScratchStrokes(1);
    expect(notes.scratchStrokesFor(1)).toHaveLength(0);
    await notes.flush();

    // Verify role-a is cleared on disk while role-b is completely untouched.
    const verifyA = new ReaderNotes();
    await verifyA.bind('scope-ops', 'role-a', 'dev-1');
    expect(verifyA.scratchStrokesFor(1)).toHaveLength(0);

    const verifyB = new ReaderNotes();
    await verifyB.bind('scope-ops', 'role-b', 'dev-1');
    expect(verifyB.scratchStrokesFor(1)).toHaveLength(1);
    expect(verifyB.scratchStrokesFor(1)[0]!.color).toBe('#333333');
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

describe('ReaderNotes 恢复期并发编辑合并与作用域隔离', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
  });

  test('恢复期间并发编辑书签、文字笔记、引用、删除和草稿时合并持久数据而非清空覆写', async () => {
    const seed = new ReaderNotes();
    await seed.bind('sess-race', 'role-a');
    seed.toggleBookmark(2);
    seed.toggleBookmark(4);
    seed.addText('旧笔记一', 1);
    seed.addText('待删除旧笔记', 2);
    seed.setDraftText('旧草稿');
    await seed.flush();
    const toRemoveId = seed.entries.find((e) => e.text === '待删除旧笔记')!.id;

    // 挂起 notebook/draft/bookmarks 读取以制造恢复期并发窗口
    const originalGetPref = storage.getPref;
    const gates: Array<() => void> = [];
    const getPrefSpy = jest.spyOn(storage, 'getPref').mockImplementation(async (key: string) => {
      const value = await originalGetPref(key);
      if (
        key.includes('.notebook.') ||
        key.includes('.notebook-draft.') ||
        key.includes('.bookmarks.')
      ) {
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
      }
      return value;
    });

    try {
      const notes = new ReaderNotes();
      const bindPromise = notes.bind('sess-race', 'role-a');
      const dupBindPromise = notes.bind('sess-race', 'role-a');

      // 等读取进入挂起状态
      for (let i = 0; i < 10 && gates.length < 3; i++) {
        await Promise.resolve();
      }
      expect(gates.length).toBeGreaterThanOrEqual(3);

      // 恢复未完成时并发执行书签、文字笔记、引用、删除、草稿编辑
      notes.toggleBookmark(6);
      notes.addText('新并发笔记', 3);
      notes.quoteBlock('blk-1', '关键引文', 3);
      notes.removeEntry(toRemoveId);
      notes.setDraftText('新并发草稿');

      // 重复 bind 在统一恢复完成前不得提前结束
      let dupResolved = false;
      void dupBindPromise.then(() => {
        dupResolved = true;
      });
      await Promise.resolve();
      expect(dupResolved).toBe(false);

      // 放行全部挂起读取
      while (gates.length > 0) {
        gates.shift()!();
      }
      await Promise.all([bindPromise, dupBindPromise]);
      expect(dupResolved).toBe(true);

      // 内存态已合并旧数据与并发编辑
      expect(notes.isBookmarked(2)).toBe(true);
      expect(notes.isBookmarked(4)).toBe(true);
      expect(notes.isBookmarked(6)).toBe(true);
      expect(notes.draftText).toBe('新并发草稿');
      expect(notes.entries.map((e) => e.text || e.quote)).toEqual([
        '关键引文',
        '新并发笔记',
        '旧笔记一',
      ]);
      expect(notes.entries.some((e) => e.id === toRemoveId)).toBe(false);

      // 落盘后重开实例，全部合并数据完整保留
      await notes.flush();
      getPrefSpy.mockRestore();

      const reopened = new ReaderNotes();
      await reopened.bind('sess-race', 'role-a');
      expect(reopened.isBookmarked(2)).toBe(true);
      expect(reopened.isBookmarked(4)).toBe(true);
      expect(reopened.isBookmarked(6)).toBe(true);
      expect(reopened.draftText).toBe('新并发草稿');
      expect(reopened.entries.map((e) => e.text || e.quote)).toEqual([
        '关键引文',
        '新并发笔记',
        '旧笔记一',
      ]);
    } finally {
      getPrefSpy.mockRestore();
    }
  });

  test('恢复中途切换角色或局次：原作用域合并写入落盘到原键，新作用域严格隔离', async () => {
    const seedA = new ReaderNotes();
    await seedA.bind('sess-switch', 'role-a');
    seedA.toggleBookmark(1);
    seedA.addText('A 原有笔记', 1);
    seedA.setDraftText('A 原有草稿');
    await seedA.flush();

    const seedB = new ReaderNotes();
    await seedB.bind('sess-switch', 'role-b');
    seedB.toggleBookmark(9);
    seedB.addText('B 原有笔记', 9);
    seedB.setDraftText('B 原有草稿');
    await seedB.flush();

    const originalGetPref = storage.getPref;
    const roleAGates: Array<() => void> = [];
    const getPrefSpy = jest.spyOn(storage, 'getPref').mockImplementation(async (key: string) => {
      const value = await originalGetPref(key);
      if (key.includes('sess-switch::role-a')) {
        await new Promise<void>((resolve) => {
          roleAGates.push(resolve);
        });
      }
      return value;
    });

    try {
      const notes = new ReaderNotes();
      const bindA = notes.bind('sess-switch', 'role-a');
      for (let i = 0; i < 10 && roleAGates.length < 3; i++) {
        await Promise.resolve();
      }

      // 在 role-a 恢复期间编辑，随后立即切换到 role-b
      notes.toggleBookmark(5);
      notes.addText('A 并发新笔记', 2);
      notes.setDraftText('A 并发新草稿');

      const bindB = notes.bind('sess-switch', 'role-b');

      // 放行 role-a 的挂起读取
      while (roleAGates.length > 0) {
        roleAGates.shift()!();
      }
      await Promise.all([bindA, bindB]);
      await notes.flush();

      // 当前内存必须是干净的 role-b，不得混入 role-a 的数据
      expect(notes.isBookmarked(9)).toBe(true);
      expect(notes.isBookmarked(1)).toBe(false);
      expect(notes.isBookmarked(5)).toBe(false);
      expect(notes.draftText).toBe('B 原有草稿');
      expect(notes.entries.map((e) => e.text)).toEqual(['B 原有笔记']);

      // 切回 role-a（或新开实例）：并发编辑与原数据均完整保留在 role-a 键下
      getPrefSpy.mockRestore();
      const checkA = new ReaderNotes();
      await checkA.bind('sess-switch', 'role-a');
      expect(checkA.isBookmarked(1)).toBe(true);
      expect(checkA.isBookmarked(5)).toBe(true);
      expect(checkA.isBookmarked(9)).toBe(false);
      expect(checkA.draftText).toBe('A 并发新草稿');
      expect(checkA.entries.map((e) => e.text)).toEqual(['A 并发新笔记', 'A 原有笔记']);
    } finally {
      getPrefSpy.mockRestore();
    }
  });

  test('恢复期间对同一书签连续切换两次及编辑草稿后清空为 "" 时保留最终并发状态', async () => {
    const seed = new ReaderNotes();
    await seed.bind('sess-edge', 'role-a');
    seed.toggleBookmark(2);
    seed.toggleBookmark(4);
    seed.setDraftText('持久旧草稿');
    await seed.flush();

    const originalGetPref = storage.getPref;
    const gates: Array<() => void> = [];
    const getPrefSpy = jest.spyOn(storage, 'getPref').mockImplementation(async (key: string) => {
      const value = await originalGetPref(key);
      if (
        key.includes('.notebook.') ||
        key.includes('.notebook-draft.') ||
        key.includes('.bookmarks.')
      ) {
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
      }
      return value;
    });

    try {
      const notes = new ReaderNotes();
      const bindPromise = notes.bind('sess-edge', 'role-a');
      for (let i = 0; i < 10 && gates.length < 3; i++) {
        await Promise.resolve();
      }
      expect(gates.length).toBeGreaterThanOrEqual(3);

      // 同一书签切换两次：第 4 页原已收藏，切换两次后最终态为 false；第 7 页原未收藏，切换两次后最终态仍为 false
      expect(notes.toggleBookmark(4)).toBe(true);
      expect(notes.toggleBookmark(4)).toBe(false);
      expect(notes.toggleBookmark(7)).toBe(true);
      expect(notes.toggleBookmark(7)).toBe(false);

      // 草稿先编辑再清空为 ""：恢复完成后不得被旧草稿回填
      notes.setDraftText('临时输入');
      notes.setDraftText('');

      while (gates.length > 0) {
        gates.shift()!();
      }
      await bindPromise;

      expect(notes.isBookmarked(2)).toBe(true);
      expect(notes.isBookmarked(4)).toBe(false);
      expect(notes.isBookmarked(7)).toBe(false);
      expect(notes.draftText).toBe('');

      await notes.flush();
      getPrefSpy.mockRestore();

      const reopened = new ReaderNotes();
      await reopened.bind('sess-edge', 'role-a');
      expect(reopened.isBookmarked(2)).toBe(true);
      expect(reopened.isBookmarked(4)).toBe(false);
      expect(reopened.isBookmarked(7)).toBe(false);
      expect(reopened.draftText).toBe('');
    } finally {
      getPrefSpy.mockRestore();
    }
  });
});
