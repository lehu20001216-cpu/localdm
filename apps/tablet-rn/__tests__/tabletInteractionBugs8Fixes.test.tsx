import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import {
  clearAllPrefs,
  getAllPrefKeys,
  getPref,
  registerFactoryResetHook,
  resetMemoryKeyValueStore,
  setPref,
} from '../src/data/storage';
import { ReadingSettingsModal } from '../src/v2-pages/ReadingSettingsModal';
import { ReaderView, type ReaderViewProps } from '../src/v2-pages/ReaderView';
import { V2Provider } from '../src/v2/theme';
import { StylusInkOverlay } from '../src/components/StylusInkOverlay';

const { createRoot } = require('react-dom/client');

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const mockCapturedGestures = new Map<string, any>();

jest.mock('react-native', () => {
  const ReactLib = require('react');
  const flattenStyle = (s: any): Record<string, any> | undefined => {
    if (!s) return undefined;
    if (typeof s === 'function') return flattenStyle(s({ pressed: false }));
    if (Array.isArray(s)) {
      const out: Record<string, any> = {};
      for (const item of s) {
        const flat = flattenStyle(item);
        if (flat) Object.assign(out, flat);
      }
      return out;
    }
    return typeof s === 'object' ? s : undefined;
  };
  const mk =
    (tag: string) =>
    ({ children, testID, onPress, disabled, accessibilityLabel, accessibilityRole, style, ...rest }: any) =>
      ReactLib.createElement(
        onPress ? 'button' : tag,
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          disabled: Boolean(disabled),
          onClick: disabled ? undefined : onPress,
          style: flattenStyle(style),
          ...rest,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
  return {
    Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
    NativeModules: {},
    AppRegistry: { registerComponent: jest.fn() },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n) },
    processColor: () => 0,
    PanResponder: { create: () => ({ panHandlers: {} }) },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) =>
        Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : (s ?? {}),
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    Dimensions: {
      get: () => ({ width: 1180, height: 820 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    useColorScheme: () => 'dark',
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
    },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    View: mk('div'),
    Text: mk('span'),
    Pressable: mk('button'),
    TouchableOpacity: mk('button'),
    ScrollView: mk('div'),
    Image: mk('img'),
    TextInput: mk('input'),
    Animated: {
      View: mk('div'),
      Value: function AnimatedValue(this: any, v: number) {
        this.v = v;
      },
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
    },
  };
});

jest.mock('react-native-gesture-handler', () => {
  const makeChain = (kind: string) => {
    const handlers: Record<string, any> = { __kind: kind };
    const g: any = { __handlers: handlers };
    for (const method of [
      'minDistance',
      'minPointers',
      'maxPointers',
      'enabled',
      'numberOfTaps',
      'maxDelay',
      'activeOffsetX',
      'failOffsetY',
      'simultaneousWithExternalGesture',
      'onTouchesDown',
      'onTouchesUp',
      'onTouchesCancelled',
      'onBegin',
      'onStart',
      'onUpdate',
      'onEnd',
      'onFinalize',
    ]) {
      g[method] = (arg: any) => {
        handlers[method] = arg;
        return g;
      };
    }
    return g;
  };
  return {
    GestureDetector: ({ gesture, children }: any) => {
      const testID = children?.props?.testID;
      if (testID && gesture?.__handlers) {
        mockCapturedGestures.set(testID, gesture.__handlers);
      }
      return children ?? null;
    },
    Gesture: {
      Pan: () => makeChain('Pan'),
      Pinch: () => makeChain('Pinch'),
      Tap: () => makeChain('Tap'),
      Simultaneous: (...args: any[]) => ({ __simultaneous: args }),
      Exclusive: (...args: any[]) => ({ __exclusive: args }),
    },
    State: { ACTIVE: 4, END: 5 },
  };
});

jest.mock('react-native-reanimated', () => {
  const ReactLib = require('react');
  return {
    __esModule: true,
    default: {
      createAnimatedComponent: (comp: any) => comp,
      View: ({ children, testID, style, ...rest }: any) =>
        ReactLib.createElement(
          'div',
          {
            'data-testid': testID,
            style: Array.isArray(style)
              ? Object.assign({}, ...style.filter(Boolean))
              : style,
            ...rest,
          },
          children,
        ),
    },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: () => any) => fn(),
    useAnimatedProps: (fn: () => any) => fn(),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withDelay: (_ms: number, v: any) => v,
    runOnJS: (fn: any) => fn,
    ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
    Easing: {
      out: (f: any) => f,
      inOut: (f: any) => f,
      cubic: (x: number) => x,
      linear: (x: number) => x,
      bezier: () => (x: number) => x,
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('expo-blur', () => ({
  BlurView: ({ children }: any) => children ?? null,
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: any) => children ?? null,
}));

jest.mock('expo-symbols', () => ({
  SymbolView: () => null,
}));

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  const stub = ({ children }: any) => ReactLib.createElement('span', null, children);
  return {
    __esModule: true,
    default: stub,
    Svg: stub,
    Path: stub,
    Circle: stub,
    Rect: stub,
    Line: stub,
    Polyline: stub,
    Polygon: stub,
    Defs: stub,
    Ellipse: stub,
    RadialGradient: stub,
    LinearGradient: stub,
    Stop: stub,
    Pattern: stub,
    G: stub,
  };
});

jest.mock('expo-image', () => {
  const ReactLib = require('react');
  return {
    Image: ({ testID, ...rest }: any) => ReactLib.createElement('img', { 'data-testid': testID, ...rest }),
  };
});

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  selectionAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

jest.mock('expo-crypto', () => ({
  randomUUID: () => '00000000-0000-4000-8000-000000000000',
  digestStringAsync: async () => '0'.repeat(64),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
}));

jest.mock('expo-file-system', () => ({
  Directory: class {
    exists = false;
    create() {}
    delete() {}
  },
  File: class {
    exists = false;
    uri = '';
    copy() {}
    delete() {}
  },
  Paths: { document: '/tmp' },
}));

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: false }),
  launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }),
}));

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf8');
}

function mount(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    rerender: (next: React.ReactElement) =>
      act(() => {
        root.render(next);
      }),
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).document = prevDoc;
      dom.window.close();
    },
  };
}

function makeReaderViewProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    frame: {
      section: 'book',
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '角色A', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '第一幕' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    } as any,
    section: 'book',
    pages: [
      { index: 0, pageNum: 0, isCover: true, source: null },
      { index: 1, pageNum: 1, source: null },
      { index: 2, pageNum: 2, source: null },
    ],
    currentIndex: 1,
    openedPages: 1,
    layout: 'orig',
    paperTone: 'orig',
    flipMode: 'swipe',
    penBarOpen: false,
    penTool: 'pen',
    penColor: '#111',
    penWidthRatio: 0.005,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    strokesByKey: {},
    onChangeIndex: jest.fn(),
    onChangeLayout: jest.fn(),
    onTogglePenBar: jest.fn(),
    onChangePenTool: jest.fn(),
    onChangePenColor: jest.fn(),
    onChangePenWidth: jest.fn(),
    onCommitStroke: jest.fn(),
    onEraseAt: jest.fn(),
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    onClearPage: jest.fn(),
    ...overrides,
  } as ReaderViewProps;
}

describe('Tablet RN 8 Interaction & Functionality Bug Fixes', () => {
  beforeEach(() => {
    mockCapturedGestures.clear();
    resetMemoryKeyValueStore();
  });

  test('Fix 1: outer 3-page reading stage removes pinch & double-tap zoom gestures', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).not.toContain('stagePinchGesture');
    expect(readerSrc).not.toContain('stageDoubleTapGesture');
    expect(readerSrc).not.toContain('stageZoomScale');
    expect(readerSrc).toContain('<GestureDetector gesture={Gesture.Simultaneous(swipeGesture)}>');
  });

  test('Fix 2: single-page zoom memoizes gestures and avoids mid-pinch React setState snap-back', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    // Pinch onUpdate must NOT trigger setIsZoomed re-render mid-pinch
    const pinchStart = readerSrc.indexOf('Gesture.Pinch()');
    const panStart = readerSrc.indexOf('const pan = useMemo', pinchStart);
    const pinchBlock = readerSrc.slice(pinchStart, panStart);
    expect(pinchBlock).toContain('.onUpdate(');
    const onUpdatePart = pinchBlock.slice(
      pinchBlock.indexOf('.onUpdate('),
      pinchBlock.indexOf('.onEnd('),
    );
    expect(onUpdatePart).not.toContain('setIsZoomed');
    expect(pinchBlock.slice(pinchBlock.indexOf('.onEnd('))).toContain('setIsZoomed');
    // Composed gesture is memoized via useMemo so re-renders never cancel active pinch
    expect(readerSrc).toMatch(/const composed = useMemo\(/);
  });

  test('Fix 3: single-page zoom replaces auto top bar with bottom-right semi-transparent pen FAB + compact popover', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).not.toContain('testID="fs-top-capsule"');
    expect(readerSrc).toContain('testID="fs-fab-pen-btn"');
    expect(readerSrc).toContain('testID="fs-tools-popover"');
    // Tools default collapsed so only the tiny bottom-right FAB is shown on entry
    expect(readerSrc).toContain('const [toolsExpanded, setToolsExpanded] = useState(false);');
    // Popover retains all existing tools
    for (const id of [
      'fs-page-indicator',
      'fs-reset-zoom-btn',
      'fs-capture-btn',
      'fs-finger-btn',
      'fs-pen-btn',
      'fs-undo-btn',
      'fs-redo-btn',
      'fs-clear-ink-hold',
      'fs-close-btn',
    ]) {
      expect(readerSrc).toContain(`testID="${id}"`);
    }
  });

  test.skip('Fix 4: stage unseal button is de-emphasized into a small low-key bottom-right capsule', () => {
    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <ReaderView
          {...makeReaderViewProps({
            stageUnseal: {
              stageLabel: '第一幕',
              displayEndPage: 4,
              completed: false,
              hasNextStage: true,
              busy: false,
              onUnsealStage: jest.fn(),
            },
          })}
        />
      </V2Provider>,
    );
    try {
      const row = view.container.querySelector<HTMLElement>('[data-testid="reader-stage-unseal-row"]');
      const btn = view.container.querySelector<HTMLElement>('[data-testid="reader-stage-unseal-btn"]');
      expect(row).not.toBeNull();
      expect(btn).not.toBeNull();
      expect(row!.style.alignItems).toBe('flex-end');
      expect(btn!.style.borderWidth).toBe('1px');
      expect(btn!.style.boxShadow).toBe('');
      const labelSpan = btn!.querySelector('span');
      expect(labelSpan?.style.fontSize).toBe('12px');
      expect(labelSpan?.textContent).toBe('一键拆封本阶段（至第 4 页）');
    } finally {
      view.unmount();
    }
  });

  test('Fix 5: StylusInkOverlay accepts single-finger touch (including undefined pointerType on Expo Go) when allowFingerDrawing=true and fails multi-touch', () => {
    const onStrokeStart = jest.fn();
    const onStrokeMove = jest.fn();
    const onStrokeEnd = jest.fn();
    const view = mount(
      <StylusInkOverlay
        testID="test-ink-overlay"
        allowFingerDrawing
        onStrokeStart={onStrokeStart}
        onStrokeMove={onStrokeMove}
        onStrokeEnd={onStrokeEnd}
      />,
    );
    try {
      const pan = mockCapturedGestures.get('test-ink-overlay');
      expect(pan).toBeDefined();

      // 1-finger touch with pointerType undefined (Expo Go / mobile RNGH) activates and draws
      const mgr1 = { activate: jest.fn(), fail: jest.fn() };
      pan.onTouchesDown({ numberOfTouches: 1, allTouches: [{}] }, mgr1);
      expect(mgr1.activate).toHaveBeenCalledTimes(1);
      expect(mgr1.fail).not.toHaveBeenCalled();

      pan.onStart({ x: 100, y: 120, numberOfPointers: 1 });
      pan.onUpdate({ x: 140, y: 160, numberOfPointers: 1 });
      pan.onFinalize({}, true);
      expect(onStrokeStart).toHaveBeenCalledWith(100, 120);
      expect(onStrokeMove).toHaveBeenCalledWith(140, 160);
      expect(onStrokeEnd).toHaveBeenCalledWith(false);

      // 2-finger touch MUST fail so pinch/pan gestures take over
      const mgr2 = { activate: jest.fn(), fail: jest.fn() };
      pan.onTouchesDown({ numberOfTouches: 2, allTouches: [{ pointerType: 0 }, { pointerType: 0 }] }, mgr2);
      expect(mgr2.fail).toHaveBeenCalledTimes(1);
      expect(mgr2.activate).not.toHaveBeenCalled();

      // When allowFingerDrawing=false, finger touch (pointerType: 0) must fail
      view.rerender(
        <StylusInkOverlay
          testID="test-ink-overlay"
          allowFingerDrawing={false}
          onStrokeStart={onStrokeStart}
          onStrokeMove={onStrokeMove}
          onStrokeEnd={onStrokeEnd}
        />,
      );
      const panOff = mockCapturedGestures.get('test-ink-overlay');
      const mgr3 = { activate: jest.fn(), fail: jest.fn() };
      panOff.onTouchesDown({ numberOfTouches: 1, pointerType: 0, allTouches: [{ pointerType: 0 }] }, mgr3);
      expect(mgr3.fail).toHaveBeenCalledTimes(1);
      expect(mgr3.activate).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('Fix 6: ReadingSettingsModal shows secondary confirmation and AppState.factoryResetLocalMemory wipes storage + in-memory state', async () => {
    const onFactoryReset = jest.fn();
    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <ReadingSettingsModal
          visible
          layout="fit"
          onChangeLayout={jest.fn()}
          themeMode="day"
          onChangeThemeMode={jest.fn()}
          paperTone="eye"
          onChangePaperTone={jest.fn()}
          flipMode="tap"
          onChangeFlipMode={jest.fn()}
          glass="solid"
          onChangeGlass={jest.fn()}
          onFactoryReset={onFactoryReset}
          onClose={jest.fn()}
        />
      </V2Provider>,
    );
    try {
      const btn = view.container.querySelector<HTMLButtonElement>('[data-testid="rset-factory-reset-btn"]');
      expect(btn).not.toBeNull();
      expect(view.container.querySelector('[data-testid="rset-factory-reset-confirm"]')).toBeNull();

      // First tap opens secondary confirmation dialog; does NOT reset immediately
      act(() => {
        btn!.click();
      });
      expect(onFactoryReset).not.toHaveBeenCalled();
      expect(view.container.querySelector('[data-testid="rset-factory-reset-confirm"]')).not.toBeNull();

      // Cancel closes dialog without calling reset
      const cancelBtn = view.container.querySelector<HTMLButtonElement>('[data-testid="rset-factory-reset-cancel"]');
      act(() => {
        cancelBtn!.click();
      });
      expect(onFactoryReset).not.toHaveBeenCalled();
      expect(view.container.querySelector('[data-testid="rset-factory-reset-confirm"]')).toBeNull();

      // Re-open and confirm triggers onFactoryReset
      act(() => {
        btn!.click();
      });
      const confirmBtn = view.container.querySelector<HTMLButtonElement>('[data-testid="rset-factory-reset-confirm-btn"]');
      act(() => {
        confirmBtn!.click();
      });
      expect(onFactoryReset).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }

    // Verify AppState.factoryResetLocalMemory() wipes storage, hooks, and in-memory state
    const app = new AppState();
    app.setThemePref('light');
    app.setReadingLayout('spread');
    app.setPaperTone('eye');
    app.setFlipMode('tap');
    app.setGlassStyle('solid');
    app.setPersonalBoardOpen(true);
    app.cardViews.set('card-1', { seen: true, showBack: true, version: 2 });
    await setPref('localdm.custom.testKey', 'hello');
    await setPref('localdm.wallpaper.uri', 'file:///custom.jpg');

    const hookSpy = jest.fn();
    const unregister = registerFactoryResetHook(hookSpy);
    try {
      await app.factoryResetLocalMemory();

      expect(hookSpy).toHaveBeenCalledTimes(1);
      expect(await getPref('localdm.custom.testKey')).toBeNull();
      expect(await getPref('localdm.wallpaper.uri')).toBeNull();
      expect(await getAllPrefKeys()).toHaveLength(0);

      expect(app.themePref).toBe('dark');
      expect(app.readingLayout).toBe('orig');
      expect(app.paperTone).toBe('orig');
      expect(app.flipMode).toBe('slide');
      expect(app.glassStyle).toBe('regular');
      expect(app.personalBoardOpen).toBe(false);
      expect(app.cardViews.size).toBe(0);
    } finally {
      unregister();
      await clearAllPrefs();
    }
  });

  test('Fix 6b: factory reset asks the PC to release this tablet role, and keeps the role when offline', async () => {
    const online = new AppState();
    const post = jest.fn(async () => ({ status: 200 }));
    online.api = { post, clearEtags: jest.fn() } as never;
    online.catalog = { ...online.catalog, mine: 'r1' };
    online.myRoleId = 'r1';
    await online.factoryResetLocalMemory();
    expect(post).toHaveBeenCalledWith('/tablet/release');
    expect(online.catalog.mine).toBeNull();
    expect(online.myRoleId).toBeNull();
    expect(online.pendingToast).toBe('已恢复默认并清空所有本地记忆');

    const offline = new AppState();
    offline.api = { post: jest.fn(async () => { throw new Error('offline'); }), clearEtags: jest.fn() } as never;
    offline.catalog = { ...offline.catalog, mine: 'r1' };
    await offline.factoryResetLocalMemory();
    expect(offline.catalog.mine).toBe('r1');
    expect(offline.pendingToast).toContain('电脑没放开角色');
    await clearAllPrefs();
  });

  test('Fix 7: split-screen mode keeps right personal board mounted and visible during left-half single-page zoom (hideChrome=true)', () => {
    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <ReaderView
          {...makeReaderViewProps({
            hideChrome: true,
            personalBoard: {
              open: true,
              entries: [],
              strokes: [],
              canUndo: false,
              canRedo: false,
              hasClipboardItem: false,
              onAddTextBox: jest.fn(),
              onCommitStroke: jest.fn(),
              onEraseAt: jest.fn(),
              onMoveEntry: jest.fn(),
              onUpdateEntryText: jest.fn(),
              onDeleteEntry: jest.fn(),
              onUndo: jest.fn(),
              onRedo: jest.fn(),
              onClearBoard: jest.fn(),
              onPasteFromClipboard: jest.fn(),
              onJumpToSource: jest.fn(),
              onChangeOpen: jest.fn(),
            },
          })}
        />
      </V2Provider>,
    );
    try {
      const boardContainer = view.container.querySelector('[data-testid="reader-personal-board-container"]');
      expect(boardContainer).not.toBeNull();
    } finally {
      view.unmount();
    }

    // ReaderScreen keeps personalBoardOpen untouched and confines FullscreenReaderOverlay to left half
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).toContain('fromSplit={splitPersonalBoard}');
    expect(readerSrc).not.toContain('restoreSplitOnCloseRef');
  });
});
