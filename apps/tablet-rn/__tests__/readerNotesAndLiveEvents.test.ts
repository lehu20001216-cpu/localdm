import { LiveEvents, type LiveEventsConnector } from '../src/data/liveEvents';
import { ReaderNotes } from '../src/data/readerNotes';
import { resetMemoryKeyValueStore } from '../src/data/storage';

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
});
