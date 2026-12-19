import React, { act } from 'react';
import { Platform } from 'react-native';
import { ReaderNotes } from '../src/data/readerNotes';
import { resetMemoryKeyValueStore } from '../src/data/storage';
import { StylusInkOverlay } from '../src/components/StylusInkOverlay';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockHandlers: Record<string, (...args: any[]) => void>;
let mockWebView: Record<string, (...args: any[]) => void>;
const mockSimultaneous = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { absoluteFill: {} },
  View: (props: typeof mockWebView) => { mockWebView = props; return null; },
}));
jest.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn }));
jest.mock('react-native-gesture-handler', () => ({
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: {
    Pan: () => {
      mockHandlers = {};
      const pan: Record<string, unknown> = {
        minDistance: () => pan,
        maxPointers: () => pan,
        simultaneousWithExternalGesture: mockSimultaneous,
      };
      for (const key of ['onTouchesDown', 'onStart', 'onUpdate', 'onFinalize']) {
        pan[key] = (fn: (...args: any[]) => void) => { mockHandlers[key] = fn; return pan; };
      }
      return pan;
    },
  },
}));

const manager = { fail: jest.fn(), activate: jest.fn() };
const down = (pointerType: number, count = 1) => {
  mockHandlers.onTouchesDown!({ pointerType, numberOfTouches: count, allTouches: [] }, manager);
  if (count === 1) mockHandlers.onStart!({ x: 10, y: 10, pointerType, numberOfPointers: 1 });
};
const move = (x: number, y: number) => mockHandlers.onUpdate!({ x, y, numberOfPointers: 1 });
const finish = (ok = true) => mockHandlers.onFinalize!({}, ok);

describe('角色本备用画布：输入仲裁与可撤销的笔迹事务', () => {
  let notes: ReaderNotes;
  let root: ReturnType<typeof createRoot>;
  let dom: any;
  const originalDocument = globalThis.document;
  const globals = globalThis as Record<string, unknown>;
  const oldAct = globals.IS_REACT_ACT_ENVIRONMENT;

  beforeEach(async () => {
    jest.clearAllMocks();
    resetMemoryKeyValueStore();
    (Platform as { OS: string }).OS = 'android';
    notes = new ReaderNotes();
    await notes.bind('ink-session', 'role-a');
    notes.selectTool('pen');
    dom = new JSDOM('<html><body></body></html>');
    globals.document = dom.window.document;
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(dom.window.document.body);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await notes.flush();
    dom.window.close();
    globals.document = originalDocument;
    globals.IS_REACT_ACT_ENVIRONMENT = oldAct;
    jest.useRealTimers();
  });

  const show = async (allowFingerDrawing?: boolean) => {
    await act(async () => {
      root.render(
        <StylusInkOverlay
          allowFingerDrawing={allowFingerDrawing}
          allowWebMouse
          simultaneousWith={{ toGestureArray: () => ['pinch', 'pan', 'undo', 'redo'] } as any}
          onStrokeStart={(x, y) => notes.beginStroke(1, x, y, 100, 100)}
          onStrokeMove={(x, y) => notes.extendStroke(x, y, 100, 100)}
          onStrokeHold={() => notes.straightenDraft()}
          onStrokeCancel={() => notes.cancelStroke()}
          onStrokeEnd={(straight) => notes.endStroke(straight)}
        />,
      );
    });
  };

  test('R5 默认不接手指；笔停留 450ms 预览直线，移动末端后整笔一次撤销', async () => {
    await show();
    jest.useFakeTimers();
    down(0); move(20, 30); finish();
    expect(manager.fail).toHaveBeenCalledTimes(1);
    expect(notes.strokesFor(1)).toHaveLength(0);
    down(1); move(30, 30); move(60, 10);
    jest.advanceTimersByTime(449);
    expect(notes.draftFor(1)?.points).toHaveLength(3);
    move(62, 11);
    jest.advanceTimersByTime(1);
    expect(notes.draftFor(1)?.points).toEqual([{ x: 0.1, y: 0.1 }, { x: 0.62, y: 0.11 }]);
    move(80, 10); finish();
    expect(notes.strokesFor(1)[0]?.points).toEqual([{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }]);
    notes.undoStroke(1);
    expect(notes.strokesFor(1)).toHaveLength(0);
    notes.redoStroke(1);
    expect(notes.strokesFor(1)).toHaveLength(1);
  });

  test('R5 打开手指书写后手指与笔共用颜色、宽度、撤销、持久化；双指接管不留下笔画', async () => {
    notes.selectTool('highlighter');
    notes.setPenColorKey('brass');
    notes.setPenWidthRatio(0.82);
    await show(true);
    expect(mockSimultaneous).toHaveBeenCalledWith('pinch', 'pan', 'undo', 'redo');
    const { friction } = require('../src/data/friction') as typeof import('../src/data/friction');
    const cancellations = () => friction.report().ranked.find(r => r.event === 'gesture_cancelled_by_second_finger')?.count ?? 0;
    const before = cancellations();
    for (let i = 0; i < 10; i++) {
      down(0); move(45, 50); finish();
      down(0); move(40, 40); down(0, 2); move(30, 25); finish();
      expect(notes.draftFor(1)).toBeNull();
      expect(notes.strokesFor(1)).toHaveLength(i + 1);
    }
    down(1); move(45, 50); finish();
    expect(notes.strokesFor(1)[10]).toEqual(notes.strokesFor(1)[0]);
    expect(cancellations()).toBe(before + 10);
    for (let i = 0; i < 3; i++) notes.undoStroke(1);
    expect(notes.strokesFor(1)).toHaveLength(8);
    await show(false);
    for (let i = 0; i < 3; i++) notes.redoStroke(1);
    await notes.flush();
    const reopened = new ReaderNotes();
    await reopened.bind('ink-session', 'role-a');
    expect(reopened.strokesFor(1)).toHaveLength(11);
    expect(reopened.strokesFor(1)).toEqual(notes.strokesFor(1));
  });

  test('橡皮预览不会落盘；取消保留重做，擦除多条直线也是一次操作', async () => {
    await show(true);
    for (const y of [10, 40, 70]) {
      notes.beginStroke(1, 10, y, 100, 100);
      notes.extendStroke(90, y, 100, 100);
      notes.endStroke();
    }
    notes.undoStroke(1);
    notes.selectTool('eraser');
    const before = notes.strokesFor(1);
    down(0); move(50, 40);
    expect(notes.erasePreviewFor(1)).toEqual([]);
    expect(notes.strokesFor(1)).toEqual([]);
    expect(before).toHaveLength(2);
    await notes.flush();
    const reopened = new ReaderNotes();
    await reopened.bind('ink-session', 'role-a');
    expect(reopened.strokesFor(1)).toEqual(before);
    down(0, 2); finish(false);
    expect(notes.erasePreviewFor(1)).toBeNull();
    expect(notes.strokesFor(1)).toEqual(before);
    expect(notes.canRedo(1)).toBe(true);
    down(0); move(50, 40); finish();
    expect(notes.strokesFor(1)).toEqual([]);
    expect(notes.canRedo(1)).toBe(false);
    expect(notes.canUndo(1)).toBe(true);
    notes.undoStroke(1);
    expect(notes.strokesFor(1)).toEqual(before);
    notes.redoStroke(1);
    expect(notes.strokesFor(1)).toEqual([]);
  });

  test('取消已拉直的手指草稿不改动其他页；切工具或清空本页后迟到的抬笔无效', async () => {
    await show(true);
    notes.beginStroke(2, 1, 2, 100, 100); notes.endStroke();
    jest.useFakeTimers();
    down(0); move(35, 40); move(60, 10);
    jest.advanceTimersByTime(450);
    expect(notes.draftFor(1)?.points).toHaveLength(2);
    down(0, 2); finish();
    expect(notes.canUndo(1)).toBe(false);
    down(0); move(45, 50); notes.selectTool('highlighter'); finish();
    expect(notes.strokesFor(1)).toHaveLength(0);
    down(0); move(45, 50); notes.clearPageStrokes(1); finish();
    expect(notes.strokesFor(1)).toHaveLength(0);
    expect(notes.strokesFor(2)).toHaveLength(1);
    notes.undoStroke(2);
    expect(notes.canRedo(2)).toBe(true);
  });

  test('恢复中写入不会覆盖旧笔迹，清空不会被复活，撤销擦除仍按原顺序放回', async () => {
    for (const page of [1, 2]) {
      notes.beginStroke(page, 10, 10, 100, 100);
      notes.endStroke();
    }
    await notes.flush();
    const loading = new ReaderNotes();
    const ready = loading.bind('ink-session', 'role-a');
    expect(loading.inkReady).toBe(false);
    loading.selectTool('pen');
    loading.beginStroke(1, 80, 80, 100, 100);
    loading.endStroke();
    loading.selectTool('eraser');
    loading.beginStroke(1, 80, 80, 100, 100);
    loading.endStroke();
    loading.clearPageStrokes(2);
    await ready;
    expect(loading.inkReady).toBe(true);
    expect(loading.strokesFor(1)).toHaveLength(1);
    expect(loading.strokesFor(2)).toHaveLength(0);
    loading.undoStroke(1);
    expect(loading.strokesFor(1).map(s => s.points[0]?.x)).toEqual([0.1, 0.8]);
    loading.redoStroke(1);
    await loading.flush();
    const reopened = new ReaderNotes();
    await reopened.bind('ink-session', 'role-a');
    expect(reopened.strokesFor(1)).toEqual(notes.strokesFor(1));
    expect(reopened.strokesFor(2)).toHaveLength(0);
  });

  test('未加载完就更换角色，旧角色新笔迹仍落在原作用域', async () => {
    notes.beginStroke(1, 10, 10, 100, 100);
    notes.endStroke();
    await notes.flush();
    const loading = new ReaderNotes();
    const first = loading.bind('ink-session', 'role-a');
    loading.selectTool('pen');
    loading.beginStroke(1, 20, 20, 100, 100);
    loading.endStroke();
    await Promise.all([first, loading.bind('ink-session', 'role-b')]);
    expect(loading.strokesFor(1)).toHaveLength(0);
    await loading.bind('ink-session', 'role-a');
    expect(loading.strokesFor(1).map(s => s.points[0]?.x)).toEqual([0.1, 0.2]);
  });

  test('Web 区分鼠标、笔与手指，浏览器取消或多点后不补残线', async () => {
    (Platform as { OS: string }).OS = 'web';
    const event = (type: string, id = 1) => ({
      currentTarget: {}, nativeEvent: { pointerId: id, pointerType: type, offsetX: 25, offsetY: 40 },
    });
    await show();
    for (const type of ['touch', 'mouse', 'pen']) {
      mockWebView.onPointerDown!(event(type));
      mockWebView.onPointerUp!(event(type));
    }
    expect(notes.strokesFor(1)).toHaveLength(2);
    await show(true);
    mockWebView.onPointerDown!(event('touch'));
    mockWebView.onPointerDown!(event('touch', 2));
    mockWebView.onPointerUp!(event('touch', 2));
    mockWebView.onPointerMove!(event('touch'));
    mockWebView.onPointerUp!(event('touch'));
    mockWebView.onPointerDown!(event('touch'));
    mockWebView.onPointerCancel!(event('touch'));
    expect(notes.strokesFor(1)).toHaveLength(2);
    expect(notes.draftFor(1)).toBeNull();
  });

  test('R5 关闭手指书写时 onTouchesDown 拒绝缺失 pointerType 的触控；开启后放行；onStart 兼容已通过前置校验但省略 pointerType 的笔事件', async () => {
    await show(false);
    mockHandlers.onTouchesDown!({ pointerType: undefined, numberOfTouches: 1, allTouches: [{}] }, manager);
    expect(manager.fail).toHaveBeenCalledTimes(1);
    expect(notes.strokesFor(1)).toHaveLength(0);

    // 模拟真实 RNGH：onTouchesDown 已按 stylus 激活，但 onStart 省略 pointerType
    mockHandlers.onTouchesDown!({ pointerType: 1, numberOfTouches: 1, allTouches: [{ pointerType: 1 }] }, manager);
    mockHandlers.onStart!({ x: 10, y: 10, pointerType: undefined, numberOfPointers: 1 });
    move(40, 40);
    finish();
    expect(manager.activate).toHaveBeenCalledTimes(1);
    expect(notes.strokesFor(1)).toHaveLength(1);

    await show(true);
    mockHandlers.onTouchesDown!({ pointerType: undefined, numberOfTouches: 1, allTouches: [{}] }, manager);
    mockHandlers.onStart!({ x: 10, y: 10, pointerType: undefined, numberOfPointers: 1 });
    move(40, 40);
    finish();
    expect(manager.activate).toHaveBeenCalledTimes(2);
    expect(notes.strokesFor(1)).toHaveLength(2);
  });
});
