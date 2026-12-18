import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderViewProps } from '../src/v2-pages/ReaderView';
import { InkCanvasOverlay, PenToolbar, type InkStroke } from '../src/v2-pages/PenToolbar';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPencilKitAvailable = false;
let mockNativeHistory = { canUndo: false, canRedo: false };
const mockHistoryListeners = new Set<(e: { sessionKey: string; roleId: string; pageKey: string; canUndo: boolean; canRedo: boolean }) => void>();
const mockPencilKitUndo = jest.fn(async () => {
  mockNativeHistory = { canUndo: false, canRedo: true };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitRedo = jest.fn(async () => {
  mockNativeHistory = { canUndo: true, canRedo: false };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitClearPage = jest.fn(async () => {
  mockNativeHistory = { canUndo: false, canRedo: false };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitGetHistoryState = jest.fn(async () => ({ ...mockNativeHistory }));

const mockGesturesByTestId = new Map<string, any>();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => mockPencilKitAvailable,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: {
    clearPage: (...args: any[]) => (mockPencilKitClearPage as any)(...args),
    undo: (...args: any[]) => (mockPencilKitUndo as any)(...args),
    redo: (...args: any[]) => (mockPencilKitRedo as any)(...args),
    getHistoryState: (...args: any[]) => (mockPencilKitGetHistoryState as any)(...args),
    addHistoryListener: (cb: any) => {
      mockHistoryListeners.add(cb);
      return () => { mockHistoryListeners.delete(cb); };
    },
    preloadDrawings: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
  },
}));

jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: {
      visible: false,
      onClose: jest.fn(),
      layout: 'orig' as const,
      onChangeLayout: jest.fn(),
      paperTone: 'orig' as const,
      onChangePaperTone: jest.fn(),
      flipMode: 'swipe' as const,
      onChangeFlipMode: jest.fn(),
      dark: false,
      onChangeDark: jest.fn(),
      sfx: true,
      onChangeSfx: jest.fn(),
      glass: 'regular' as const,
      onChangeGlass: jest.fn(),
      reduced: true,
      onChangeReduced: jest.fn(),
      fontSize: 'md' as const,
      onChangeFontSize: jest.fn(),
    },
  }),
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (_app: unknown, kind: string, p: number) => ({ kind: 'uri', uri: `http://localhost/${kind}/${p}.png` }),
  seatImageSource: () => null,
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/storage', () => ({
  getAllPrefKeys: async () => [],
  getPref: async () => null,
  setPref: async () => {},
  removePref: async () => {},
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const handlers: Record<string, any> = { __kind: kind };
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (prop === '__kind') return kind;
        if (typeof prop === 'string' && [
          'enabled', 'minPointers', 'maxPointers', 'activeOffsetX', 'failOffsetY',
          'maxDistance', 'maxDuration', 'minDistance', 'minDuration',
        ].includes(prop)) {
          return (v: any) => { target[prop] = v; return proxy; };
        }
        if (typeof prop === 'string' && prop.startsWith('on')) {
          return (fn: (...args: any[]) => unknown) => {
            target[prop] = fn;
            return proxy;
          };
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ gesture, children }: { gesture?: any; children?: React.ReactNode }) => {
      const testID = (children as any)?.props?.testID;
      if (testID && gesture) {
        mockGesturesByTestId.set(testID, gesture);
      }
      return children ?? null;
    },
    Gesture: {
      Pan: () => chain('Pan'),
      Tap: () => chain('Tap'),
      Pinch: () => chain('Pinch'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...args: any[]) => ({ __simultaneous: args }),
      Exclusive: (...args: any[]) => ({ __exclusive: args }),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': style ? JSON.stringify(style) : undefined }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, inOut: () => () => 0, linear: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => React.useRef({ value: v }).current,
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSequence: (v: any) => v,
    withSpring: (v: any) => v,
    withTiming: (v: any, _: unknown, done?: (finished: boolean) => void) => {
      done?.(true);
      return v;
    },
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const Polyline = ({ points, strokeWidth, stroke }: { points?: string; strokeWidth?: number; stroke?: string }) =>
    React.createElement('polyline', {
      'data-points': points,
      'data-stroke-width': String(strokeWidth ?? ''),
      'data-stroke': stroke,
    });
  const shape = ({ d }: { d?: string }) => React.createElement('path', { 'data-d': d });
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('svg', null, children);
  return {
    __esModule: true,
    default: Svg,
    Svg,
    Circle: shape,
    Defs: box,
    Ellipse: shape,
    G: box,
    Line: shape,
    Path: shape,
    Polyline,
    RadialGradient: box,
    Rect: shape,
    Stop: shape,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: jest.fn(),
    },
    Dimensions: {
      get: () => ({ width: 1180, height: 820 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, onResponderGrant, onResponderMove }: any) =>
      React.createElement('div', {
        'data-testid': testID,
        onMouseDown: onResponderGrant ? (e: any) => onResponderGrant({ nativeEvent: { locationY: e.clientY } }) : undefined,
        onMouseMove: onResponderMove ? (e: any) => onResponderMove({ nativeEvent: { locationY: e.clientY } }) : undefined,
      }, children),
    Text: ({ children, testID }: any) => React.createElement('span', { 'data-testid': testID }, children),
    TextInput: ({ testID, value, onChangeText }: any) =>
      React.createElement('input', { 'data-testid': testID, value: value ?? '', onChange: (e: any) => onChangeText?.(e.target.value) }),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    Image: { resolveAssetSource: (x: unknown) => x },
    Pressable: ({ children, testID, disabled, accessibilityLabel, accessibilityValue, onPress, onPressIn, onPressOut, onKeyDown }: any) =>
      React.createElement('button', {
        type: 'button',
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'aria-valuenow': accessibilityValue?.now,
        disabled: Boolean(disabled),
        onClick: disabled ? undefined : onPress,
        onMouseDown: disabled ? undefined : onPressIn,
        onMouseUp: disabled ? undefined : onPressOut,
        onKeyDown: disabled ? undefined : onKeyDown,
      }, typeof children === 'function' ? children({ pressed: false }) : children),
  };
});

function withDom(run: (container: HTMLElement, root: any, dom: JSDOM) => Promise<void> | void) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root, dom);
    } finally {
      act(() => { root.unmount(); });
      dom.window.close();
      delete (globalThis as any).window;
      delete (globalThis as any).document;
      delete (globalThis as any).HTMLElement;
    }
  };
}

function makeReaderViewProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: {
      fresh: [],
      availableSections: ['book', 'cards', 'manual', 'talk', 'whisper'],
      onSection: jest.fn(),
      seat: { name: '林晚', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '第一幕' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    pages: [
      { index: 0, pageNum: 0, isCover: true, source: null },
      { index: 1, pageNum: 1, source: null },
      { index: 2, pageNum: 2, source: null },
    ],
    displayTotalPages: 2,
    currentIndex: 1,
    onChangeIndex: jest.fn(),
    openedPages: 2,
    layout: 'orig',
    onChangeLayout: jest.fn(),
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#1E1A16',
    penBarOpen: true,
    fingerWriting: false,
    canUndo: true,
    canRedo: true,
    onTogglePenBar: jest.fn(),
    onChangePenTool: jest.fn(),
    onChangePenColor: jest.fn(),
    onCommitStroke: jest.fn(),
    onEraseAt: jest.fn(),
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    onClearPage: jest.fn(),
    ...overrides,
  };
}

function collectGestures(gesture: any, out: any[] = []): any[] {
  if (!gesture) return out;
  if (gesture.__handlers) out.push(gesture.__handlers);
  if (Array.isArray(gesture.__simultaneous)) {
    for (const child of gesture.__simultaneous) collectGestures(child, out);
  }
  if (Array.isArray(gesture.__exclusive)) {
    for (const child of gesture.__exclusive) collectGestures(child, out);
  }
  return out;
}

describe('Batch A: Reader ink, gestures, PencilKit undo/redo & width slider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockGesturesByTestId.clear();
    mockHistoryListeners.clear();
    mockPencilKitAvailable = false;
    mockNativeHistory = { canUndo: false, canRedo: false };
    mockPencilKitUndo.mockClear();
    mockPencilKitRedo.mockClear();
    mockPencilKitClearPage.mockClear();
    mockPencilKitGetHistoryState.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('#82 笔记抽屉右滑关闭：横向 > 18px 激活、超过 30% 宽度或快速右甩关闭，不抢占纵向滚动', withDom(async (container, root) => {
    const onChangeNotesOpen = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              notesOpen: true,
              onChangeNotesOpen,
              noteEntries: [{ id: 'n1', pageNum: 1, text: '第一条线索' }],
            })}
          />
        </V2Provider>,
      );
    });

    const swipeGesture = mockGesturesByTestId.get('reader-notes-swipe') ?? mockGesturesByTestId.get('reader-notes-panel');
    expect(swipeGesture).toBeDefined();
    const pan = collectGestures(swipeGesture).find(g => g.__kind === 'Pan');
    expect(pan).toBeDefined();
    expect(pan.activeOffsetX).toBe(18);
    expect(pan.failOffsetY).toEqual([-14, 14]);

    // Dragging less than 30% without fast flick does NOT close
    act(() => {
      pan.onUpdate?.({ translationX: 60 });
      pan.onEnd?.({ translationX: 60, velocityX: 100 });
    });
    expect(onChangeNotesOpen).not.toHaveBeenCalled();

    // Dragging more than 30% of drawer width (drawerW = 400 -> 30% = 120) closes
    act(() => {
      pan.onUpdate?.({ translationX: 140 });
      pan.onEnd?.({ translationX: 140, velocityX: 80 });
    });
    expect(onChangeNotesOpen).toHaveBeenCalledWith(false);

    // Fast flick right (velocityX > 500) also closes
    onChangeNotesOpen.mockClear();
    act(() => {
      pan.onEnd?.({ translationX: 40, velocityX: 650 });
    });
    expect(onChangeNotesOpen).toHaveBeenCalledWith(false);
  }));

  test('#92 InkCanvasOverlay 支持双指撤销/三指重做（maxDistance 8 / maxDuration 250ms），苹果笔落笔屏蔽误触', withDom(async (_container, root) => {
    const onUndo = jest.fn();
    const onRedo = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <InkCanvasOverlay
            strokes={[]}
            tool="pen"
            color="#1E1A16"
            penBarOpen
            fingerWriting={false}
            enabled
            onUndo={onUndo}
            onRedo={onRedo}
          />
        </V2Provider>,
      );
    });

    const overlayGesture = mockGesturesByTestId.get('ink-canvas-overlay');
    const gestures = collectGestures(overlayGesture);
    const pan = gestures.find(g => g.__kind === 'Pan');
    const taps = gestures.filter(g => g.__kind === 'Tap');
    const undoTap = taps.find(g => g.minPointers === 2);
    const redoTap = taps.find(g => g.minPointers === 3);

    expect(undoTap).toBeDefined();
    expect(redoTap).toBeDefined();
    expect(undoTap.maxDistance).toBe(8);
    expect(undoTap.maxDuration).toBe(250);
    expect(redoTap.maxDistance).toBe(8);
    expect(redoTap.maxDuration).toBe(250);

    // Normal 2-finger tap triggers undo; 3-finger tap triggers redo
    act(() => { undoTap.onEnd?.({}, true); });
    expect(onUndo).toHaveBeenCalledTimes(1);
    act(() => { redoTap.onEnd?.({}, true); });
    expect(onRedo).toHaveBeenCalledTimes(1);

    // When Apple Pencil is down, finger tap must fail and NOT fire undo/redo
    const failSpy = jest.fn();
    act(() => {
      pan.onTouchesDown?.({ pointerType: 1, numberOfTouches: 1, allTouches: [{ pointerType: 1 }] }, { activate: jest.fn(), fail: jest.fn() });
      undoTap.onTouchesDown?.({ pointerType: 0, numberOfTouches: 2, allTouches: [{ pointerType: 0 }, { pointerType: 0 }] }, { fail: failSpy });
    });
    expect(failSpy).toHaveBeenCalled();

    // Direct stylus touch on tap gesture also fails
    const stylusFail = jest.fn();
    act(() => {
      pan.onFinalize?.({}, true);
      undoTap.onTouchesDown?.({ pointerType: 1, numberOfTouches: 2, allTouches: [{ pointerType: 1 }, { pointerType: 0 }] }, { fail: stylusFail });
    });
    expect(stylusFail).toHaveBeenCalled();
  }));

  test('#100 按住不动 450ms 拉直成首尾直线，松手前可拖动微调终点（笔和手指书写均支持）', withDom(async (container, root) => {
    const committed: InkStroke[] = [];
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <InkCanvasOverlay
            strokes={[]}
            tool="pen"
            color="#1E1A16"
            penBarOpen
            fingerWriting
            enabled
            onCommitStroke={st => committed.push(st)}
          />
        </V2Provider>,
      );
    });

    const overlayGesture = mockGesturesByTestId.get('ink-canvas-overlay');
    const pan = collectGestures(overlayGesture).find(g => g.__kind === 'Pan');
    expect(pan).toBeDefined();

    // 1. Apple Pencil (pointerType = 1): draw curved stroke, hold 450ms, then drag endpoint before release
    act(() => {
      pan.onStart?.({ x: 20, y: 20, pointerType: 1, numberOfPointers: 1 });
      pan.onUpdate?.({ x: 60, y: 80, numberOfPointers: 1 });
      pan.onUpdate?.({ x: 120, y: 40, numberOfPointers: 1 });
    });
    // Before 450ms hold, draft has 3 points
    const polyBefore = container.querySelector('polyline');
    expect(polyBefore?.getAttribute('data-points')?.split(' ').length).toBe(3);

    // Hold 450ms -> straightens to 2 points [start, end]
    act(() => {
      jest.advanceTimersByTime(460);
    });
    const polyStraight = container.querySelector('polyline');
    expect(polyStraight?.getAttribute('data-points')?.split(' ').length).toBe(2);

    // Drag endpoint before release -> still 2 points, endpoint updated
    act(() => {
      pan.onUpdate?.({ x: 200, y: 100, numberOfPointers: 1 });
      pan.onFinalize?.({}, true);
    });
    expect(committed).toHaveLength(1);
    expect(committed[0]!.points).toHaveLength(2);
    expect(committed[0]!.straightened).toBe(true);
    expect(committed[0]!.points[1]![0]).toBeGreaterThan(committed[0]!.points[0]![0]);

    // 2. Finger writing (pointerType = 0, fingerWriting = true) also straightens on 450ms hold
    act(() => {
      pan.onStart?.({ x: 30, y: 30, pointerType: 0, numberOfPointers: 1 });
      pan.onUpdate?.({ x: 90, y: 90, numberOfPointers: 1 });
      pan.onUpdate?.({ x: 150, y: 50, numberOfPointers: 1 });
      jest.advanceTimersByTime(460);
      pan.onFinalize?.({}, true);
    });
    expect(committed).toHaveLength(2);
    expect(committed[1]!.points).toHaveLength(2);
    expect(committed[1]!.straightened).toBe(true);
  }));

  test('#101 清空本页文案统一为「清空本页」，长按约 1.1s 生效且仅清空当前页', withDom(async (container, root, dom) => {
    const onClearPage = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              zoomIndex: 1,
              stageSlot: React.createElement('div', { 'data-testid': 'stage-slot' }),
              onClearPage,
            })}
          />
        </V2Provider>,
      );
    });

    const zoomClear = container.querySelector('[data-testid="zoom-clear-hold-btn"]') as HTMLButtonElement;
    const stageClear = container.querySelector('[data-testid="reader-clear-ink-hold"]') as HTMLButtonElement;
    expect(zoomClear).not.toBeNull();
    expect(stageClear).not.toBeNull();
    expect(zoomClear.getAttribute('aria-label')).toBe('清空本页');
    expect(stageClear.getAttribute('aria-label')).toBe('清空本页');

    // Holding for 900ms (< 1100ms) must NOT trigger clear
    act(() => {
      zoomClear.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(900);
      zoomClear.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onClearPage).not.toHaveBeenCalled();

    // Holding for 1150ms (>= 1100ms) triggers clear ONLY for current page ('role-1')
    act(() => {
      zoomClear.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(1150);
      zoomClear.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onClearPage).toHaveBeenCalledTimes(1);
    expect(onClearPage).toHaveBeenCalledWith('role-1');
  }));

  test('#32 PenToolbar 笔画粗细滑块联动笔迹渲染，且不含禁用符号', withDom(async (container, root) => {
    let widthRatio = 0.2;
    const onChangePenWidthRatio = jest.fn((next: number) => {
      widthRatio = next;
    });

    const renderBar = async () => {
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <PenToolbar
              visible
              tool="pen"
              color="#1E1A16"
              penWidthRatio={widthRatio}
              canUndo={false}
              canRedo={false}
              onChangeTool={jest.fn()}
              onChangeColor={jest.fn()}
              onChangePenWidthRatio={onChangePenWidthRatio}
              onUndo={jest.fn()}
              onRedo={jest.fn()}
            />
          </V2Provider>,
        );
      });
    };

    await renderBar();
    const slider = container.querySelector('[data-testid="pen-width-slider"]') as HTMLButtonElement;
    const incBtn = container.querySelector('[data-testid="pen-width-inc"]') as HTMLButtonElement;
    const decBtn = container.querySelector('[data-testid="pen-width-dec"]') as HTMLButtonElement;
    expect(slider).not.toBeNull();
    expect(incBtn).not.toBeNull();
    expect(decBtn).not.toBeNull();
    expect(slider.getAttribute('aria-valuenow')).toBe('20');
    expect(container.textContent ?? '').not.toMatch(/[✓→←›]/);

    act(() => { incBtn.click(); });
    expect(onChangePenWidthRatio).toHaveBeenCalled();
    expect(widthRatio).toBeGreaterThan(0.2);

    // Verify stroke width changes in InkCanvasOverlay when rendering committed strokes
    const committed: InkStroke[] = [];
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <InkCanvasOverlay
            strokes={[]}
            tool="pen"
            color="#1E1A16"
            penWidthRatio={0.9}
            penBarOpen
            fingerWriting
            enabled
            onCommitStroke={st => committed.push(st)}
          />
        </V2Provider>,
      );
    });
    const pan = collectGestures(mockGesturesByTestId.get('ink-canvas-overlay')).find(g => g.__kind === 'Pan');
    act(() => {
      pan.onStart?.({ x: 10, y: 10, pointerType: 1, numberOfPointers: 1 });
      pan.onUpdate?.({ x: 80, y: 80, numberOfPointers: 1 });
      pan.onFinalize?.({}, true);
    });
    expect(committed).toHaveLength(1);
    expect(committed[0]!.width).toBeGreaterThan(0.8);
  }));

  test('#93 ReaderPort 接线原生 PencilKit canUndo/canRedo 与 PencilKitBridge.undo/redo', withDom(async (container, root) => {
    mockPencilKitAvailable = true;
    mockNativeHistory = { canUndo: true, canRedo: false };
    const notes = new ReaderNotes();
    await notes.bind('sess-1', 'role-a', 'dev-1');
    mockApp = {
      api: { baseUrl: 'http://localhost', deviceId: 'dev-1', deviceSecret: 'sec' },
      myRole: { roleId: 'role-a', displayName: '林晚', seatImage: null },
      myRoleId: 'role-a',
      catalog: { storyTitle: '测试本', roles: [{ roleId: 'role-a', displayName: '林晚' }] },
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      isAdmin: false,
      online: true,
      connectionHealth: 'healthy',
      hasNewCards: false,
      unreadTalk: false,
      unreadWhisper: false,
      handbookPageCount: 2,
      truthUnlocked: false,
      truthPageCount: 0,
      rolePageCount: 2,
      openedPages: 2,
      page: 1,
      roleOpenedPages: 2,
      roleDisplayPageCount: 2,
      roleDisplayOpenedPages: 2,
      roleCoverPage: null,
      pencilSessionKey: 'sess-1',
      pencilRoleKey: 'role-a',
      pencilToolPickerVisible: true,
      currentStageUnsealInfo: null,
      readerAuthorizationPending: false,
      networkImageVersion: 1,
      taskIdentityEpoch: 1,
      serverAddress: 'http://localhost',
      readerNotes: notes,
      pageAvailable: () => true,
      setPencilToolPickerVisible: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(),
      notify: jest.fn(),
    };

    const binding: ReaderBinding = {
      pageKind: 'role',
      stage: null,
      displayPage: 1,
      pageCount: 2,
      cover: null,
      hasCover: false,
      onNavigate: jest.fn(),
      onUnseal: jest.fn(),
      jumpOpen: false,
      onJump: jest.fn(),
      penOpen: false,
      onPen: jest.fn(),
      onSpread: jest.fn(),
      tip: null,
      dismiss: jest.fn(),
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPort
            pages={binding}
            openPdf={jest.fn()}
            pdf={{
              visible: false,
              stage: 'pick',
              totalPages: 2,
              openedPages: 2,
              progress: 0,
              onExportAll: jest.fn(),
              onShare: jest.fn(),
              onRetry: jest.fn(),
              onClose: jest.fn(),
            }}
            justReconnected={false}
            onDevices={jest.fn()}
          />
        </V2Provider>,
      );
    });

    // Wait for async getHistoryState to settle
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockPencilKitGetHistoryState).toHaveBeenCalledWith('sess-1', 'role-a', 'role_1');
    expect(mockHistoryListeners.size).toBeGreaterThan(0);

    // Trigger zoom overlay via tap on active leaf so zoom-undo-btn & zoom-redo-btn mount
    const activeLeaf = container.querySelector('[data-testid="reader-active-leaf"]') as HTMLElement | null;
    expect(activeLeaf).not.toBeNull();
    const activeLeafBtn = (activeLeaf!.querySelector('button') ?? activeLeaf!) as HTMLElement;
    await act(async () => {
      activeLeafBtn.click();
    });

    const zoomUndoBtn = container.querySelector('[data-testid="zoom-undo-btn"]') as HTMLButtonElement | null;
    const zoomRedoBtn = container.querySelector('[data-testid="zoom-redo-btn"]') as HTMLButtonElement | null;
    expect(zoomUndoBtn).not.toBeNull();
    expect(zoomRedoBtn).not.toBeNull();
    expect(zoomUndoBtn!.disabled).toBe(false);
    expect(zoomRedoBtn!.disabled).toBe(true);

    // Click undo -> calls PencilKitBridge.undo('role_1') and flips state via native listener
    await act(async () => {
      zoomUndoBtn!.click();
      await Promise.resolve();
    });
    expect(mockPencilKitUndo).toHaveBeenCalledWith('role_1');
    expect(zoomUndoBtn!.disabled).toBe(true);
    expect(zoomRedoBtn!.disabled).toBe(false);

    // Click redo -> calls PencilKitBridge.redo('role_1') and restores state
    await act(async () => {
      zoomRedoBtn!.click();
      await Promise.resolve();
    });
    expect(mockPencilKitRedo).toHaveBeenCalledWith('role_1');
    expect(zoomUndoBtn!.disabled).toBe(false);
    expect(zoomRedoBtn!.disabled).toBe(true);
  }));
});
