import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import { AppStateProvider } from '../src/data/AppStateContext';
import { useClueBookmarks } from '../src/data/clueBookmarks';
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
import { FullscreenReaderOverlay } from '../src/screens/ReaderScreen';
import { TimelineScreen } from '../src/screens/TimelineScreen';
import { PersonalTimelineStore } from '../src/data/personalTimelineStore';
import { V2Provider } from '../src/v2/theme';
import { StylusInkOverlay } from '../src/components/StylusInkOverlay';
import { PencilKitBridge } from '../src/data/nativeBridge';

const { createRoot } = require('react-dom/client');

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const mockCapturedGestures = new Map<string, any>();
const mockScrollViews = new Map<
  string,
  { props: Record<string, any>; scrollToEnd: jest.Mock; scrollTo: jest.Mock }
>();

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
    Modal: ({ visible, children }: any) => (visible ? ReactLib.createElement('div', null, children) : null),
    ScrollView: ReactLib.forwardRef(({ children, testID, style, ...rest }: any, ref: any) => {
      const scrollToEnd = ReactLib.useMemo(() => jest.fn(), []);
      const scrollTo = ReactLib.useMemo(() => jest.fn(), []);
      ReactLib.useImperativeHandle(ref, () => ({ scrollToEnd, scrollTo }), [scrollToEnd, scrollTo]);
      if (testID) {
        mockScrollViews.set(testID, { props: rest, scrollToEnd, scrollTo });
      }
      return ReactLib.createElement(
        'div',
        { 'data-testid': testID, style: flattenStyle(style) },
        children,
      );
    }),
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
      'averageTouches',
      'maxDuration',
      'maxDeltaX',
      'maxDeltaY',
      'maxDistance',
      'shouldCancelWhenOutside',
      'requireExternalGestureToFail',
      'withTestId',
      'enabled',
      'numberOfTaps',
      'maxDelay',
      'activeOffsetX',
      'failOffsetY',
      'simultaneousWithExternalGesture',
      'onTouchesDown',
      'onTouchesMove',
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
    useAnimatedReaction: () => {},
    cancelAnimation: () => {},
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

jest.mock('@react-native-masked-view/masked-view', () => {
  const ReactLib = require('react');
  return ({ children }: any) => ReactLib.createElement('div', { 'data-testid': 'masked-view-mock' }, children);
});

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: any) => children ?? null,
  isLiquidGlassAvailable: () => false,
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

jest.mock('../src/components/WebDialogContainer', () => {
  const ReactLib = require('react');
  return {
    WebDialogContainer: ({ children, visible }: any) =>
      visible ? ReactLib.createElement('div', { 'data-testid': 'web-dialog-container', role: 'dialog', 'aria-modal': 'true' }, children) : null,
  };
});

jest.mock('../src/components/AppIcon', () => ({
  AppIcon: ({ name }: { name: string }) => name,
}));

jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: any) => children ?? null,
}));

jest.mock('../src/components/NightFilterImage', () => ({
  NightFilterImage: () => null,
}));

jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
}));

jest.mock('../src/components/unseal/sfx', () => ({
  preloadUnsealSfx: () => {},
  playOpenSfx: () => {},
}));

jest.mock('../src/components/unseal/NumeralFill', () => ({
  NumeralFill: () => null,
}));

jest.mock('../src/components/unseal/UnsealFx', () => ({
  UnsealFx: () => null,
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    deep: '#120609',
    panel: '#131816',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    inkFaint: '#333',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    line: '#444',
    on: '#000',
    warn: '#f66',
    paper: '#f5efe2',
    paperInk: '#2c1e16',
    isDark: true,
  }),
}));

jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (_app: unknown, kind: string, p: number) => ({ kind: 'uri', uri: `http://localhost/${kind}/${p}.png` }),
  pageImageUri: (_app: unknown, kind: string, p: number) => `http://localhost/${kind}/${p}.png`,
  prefetchAdjacentPages: () => () => {},
  cardImageSource: () => null,
  isCardFaceVisible: () => false,
  seatImageSource: () => null,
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
    mockScrollViews.clear();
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

  test('Fix 3: single-page zoom renders fs-tools-popover without flex:1 and stacks PensBar + popover + FAB in one container without overlap', () => {
    const app = new AppState();
    app.openedPages = 5;
    app.rolePageCount = 8;
    const view = mount(
      <AppStateProvider state={app}>
        <FullscreenReaderOverlay
          isRole
          initialPage={2}
          externalPage={2}
          maxPage={5}
          totalPages={8}
          pageKind="role"
          fromSplit={false}
          onChangePage={jest.fn()}
          onClose={jest.fn()}
        />
      </AppStateProvider>,
    );
    try {
      // Tools start collapsed: no top bar, only bottom-right FAB
      expect(view.container.querySelector('[data-testid="fs-top-capsule"]')).toBeNull();
      expect(view.container.querySelector('[data-testid="fs-tools-popover"]')).toBeNull();
      const fab = view.container.querySelector<HTMLButtonElement>('[data-testid="fs-fab-pen-btn"]');
      expect(fab).not.toBeNull();

      // Expand popover
      act(() => {
        fab!.click();
      });
      const stack = view.container.querySelector<HTMLElement>('[data-testid="fs-fab-stack"]');
      const popover = view.container.querySelector<HTMLElement>('[data-testid="fs-tools-popover"]');
      expect(stack).not.toBeNull();
      expect(popover).not.toBeNull();
      expect(popover!.parentElement).toBe(stack);
      expect(fab!.parentElement).toBe(stack);
      // Must NOT have flex: 1 (which collapses height to 0 in Yoga)
      expect(popover!.style.flex).toBe('');
      expect(popover!.style.flexWrap).toBe('wrap');
      expect(popover!.style.alignSelf).toBe('flex-end');
      expect(stack!.style.alignItems).toBe('flex-end');

      // Open pen bar inside the same vertical stack (no hardcoded bottom+112 offset)
      const penBtn = view.container.querySelector<HTMLButtonElement>('[data-testid="fs-pen-btn"]');
      expect(penBtn).not.toBeNull();
      act(() => {
        penBtn!.click();
      });
      const pensWrap = view.container.querySelector<HTMLElement>('[data-testid="fs-pens-bar-wrap"]');
      expect(pensWrap).not.toBeNull();
      expect(pensWrap!.parentElement).toBe(stack);
      expect(pensWrap!.style.position).not.toBe('absolute');
      // PensBar appears above popover, which appears above FAB inside fs-fab-stack
      const children = Array.from(stack!.children);
      expect(children.indexOf(pensWrap!)).toBeLessThan(children.indexOf(popover!));
      expect(children.indexOf(popover!)).toBeLessThan(children.indexOf(fab!));
    } finally {
      view.unmount();
    }
  });

  test('Fix 4: stage unseal button is de-emphasized into a small low-key bottom-right capsule', () => {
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
      expect(labelSpan?.textContent).toBe('长按拆封本阶段（至第 4 页）');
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

      // 2-finger touch MUST fail and abort pending stroke without committing a stray dot
      const onStrokeCancel = jest.fn();
      onStrokeStart.mockClear();
      onStrokeEnd.mockClear();
      view.rerender(
        <StylusInkOverlay
          testID="test-ink-overlay"
          allowFingerDrawing
          onStrokeStart={onStrokeStart}
          onStrokeMove={onStrokeMove}
          onStrokeEnd={onStrokeEnd}
          onStrokeCancel={onStrokeCancel}
        />,
      );
      const panAbort = mockCapturedGestures.get('test-ink-overlay');
      const mgrSingle = { activate: jest.fn(), fail: jest.fn() };
      panAbort.onTouchesDown({ numberOfTouches: 1, allTouches: [{ pointerType: 0 }] }, mgrSingle);
      panAbort.onStart({ x: 50, y: 60, numberOfPointers: 1, pointerType: 0 });
      expect(onStrokeStart).toHaveBeenCalledTimes(1);

      // Second finger arrives quickly (pinch start)
      const mgr2 = { activate: jest.fn(), fail: jest.fn() };
      panAbort.onTouchesDown({ numberOfTouches: 2, allTouches: [{ pointerType: 0 }, { pointerType: 0 }] }, mgr2);
      expect(mgr2.fail).toHaveBeenCalledTimes(1);
      expect(mgr2.activate).not.toHaveBeenCalled();
      expect(onStrokeCancel).toHaveBeenCalledTimes(1);
      // Even if finalize fires with success=true, must NOT commit a stray dot
      panAbort.onFinalize({}, true);
      expect(onStrokeEnd).not.toHaveBeenCalled();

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

    // Verify AppState.factoryResetLocalMemory() wipes storage, hooks, in-memory state,
    // notifies mounted useClueBookmarks subscribers, clears card view queues & passedSeatKey,
    // clears PencilKit session, and cancels debounced readerNotes scratch writes.
    const app = new AppState();
    app.setThemePref('light');
    app.setReadingLayout('spread');
    app.setPaperTone('eye');
    app.setFlipMode('tap');
    app.setGlassStyle('solid');
    app.setPersonalBoardOpen(true);
    app.cardViews.set('card-1', { seen: true, showBack: true, version: 2 });
    (app as any).lastServerCardViews.set('card-1', { seen: true, showBack: true, version: 2 });
    (app as any).passedSeatKey = 'sess-1:role-1';
    app.meAvatar = { kind: 'photo', localUri: 'file:///tmp/avatars/me.jpg', sha256: null };
    app.hostAvatar = { kind: 'codex' };
    await setPref('localdm.custom.testKey', 'hello');
    await setPref('localdm.wallpaper.uri', 'file:///custom.jpg');

    // Bind readerNotes and schedule a debounced scratch write that must be cancelled on reset
    await app.readerNotes.bind('sess-1', 'role-1', 'dev-1', 1);
    app.readerNotes.beginScratchStroke(1, 10, 20, 100, 100, '#111111');
    app.readerNotes.extendScratchStroke(30, 40, 100, 100);
    app.readerNotes.endScratchStroke();

    // Mount a live useClueBookmarks subscriber
    function BookmarkProbe({ scope }: { scope: string }) {
      const { bookmarkedIds, toggleBookmark } = useClueBookmarks(scope);
      return (
        <div>
          <span data-testid="bm-list">{Array.from(bookmarkedIds).sort().join(',')}</span>
          <button data-testid="bm-toggle" onClick={() => toggleBookmark('clue-99')}>toggle</button>
        </div>
      );
    }
    const bmView = mount(<BookmarkProbe scope="sess-1:role-1" />);
    const bmToggle = bmView.container.querySelector<HTMLButtonElement>('[data-testid="bm-toggle"]')!;
    act(() => {
      bmToggle.click();
    });
    expect(bmView.container.querySelector('[data-testid="bm-list"]')?.textContent).toBe('clue-99');

    const clearSessionSpy = jest.spyOn(PencilKitBridge, 'clearSession').mockResolvedValue(undefined);
    const hookSpy = jest.fn();
    const unregister = registerFactoryResetHook(hookSpy);
    try {
      await act(async () => {
        await app.factoryResetLocalMemory();
      });

      // Wait past scratch write debounce window (220ms) to prove cancelled debounced writes do not resurrect
      await new Promise((r) => setTimeout(r, 260));

      expect(hookSpy).toHaveBeenCalledTimes(1);
      expect(clearSessionSpy).toHaveBeenCalledWith(null);
      expect(await getPref('localdm.custom.testKey')).toBeNull();
      expect(await getPref('localdm.wallpaper.uri')).toBeNull();
      expect(await getAllPrefKeys()).toHaveLength(0);

      // Mounted useClueBookmarks subscriber updated immediately to empty
      expect(bmView.container.querySelector('[data-testid="bm-list"]')?.textContent).toBe('');
      // And subscription stays alive for subsequent toggles!
      act(() => {
        bmToggle.click();
      });
      expect(bmView.container.querySelector('[data-testid="bm-list"]')?.textContent).toBe('clue-99');

      expect(app.themePref).toBe('dark');
      expect(app.readingLayout).toBe('orig');
      expect(app.paperTone).toBe('orig');
      expect(app.flipMode).toBe('slide');
      expect(app.glassStyle).toBe('regular');
      expect(app.personalBoardOpen).toBe(false);
      expect(app.cardViews.size).toBe(0);
      expect((app as any).lastServerCardViews.size).toBe(0);
      expect((app as any).inspections).toBeUndefined();
      expect((app as any).passedSeatKey).toBeNull();
      expect(app.meAvatar).toEqual({ kind: 'default' });
      expect(app.hostAvatar).toEqual({ kind: 'default' });
    } finally {
      bmView.unmount();
      clearSessionSpy.mockRestore();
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

  test('Fix 7: split-screen mode clips left zoom with overflow:hidden and skips WebDialogContainer so right personal board stays interactive', () => {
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
      const splitLeft = view.container.querySelector<HTMLElement>('[data-testid="reader-split-left"]');
      const boardContainer = view.container.querySelector('[data-testid="reader-personal-board-container"]');
      expect(splitLeft).not.toBeNull();
      expect(splitLeft!.style.overflow).toBe('hidden');
      expect(boardContainer).not.toBeNull();
    } finally {
      view.unmount();
    }

    // In splitBoard (contained) mode: FullscreenReaderOverlay clips with overflow:hidden and does NOT mount WebDialogContainer
    const app = new AppState();
    app.openedPages = 5;
    app.rolePageCount = 8;
    app.setPersonalBoardOpen(true);
    const splitFs = mount(
      <AppStateProvider state={app}>
        <FullscreenReaderOverlay
          isRole
          initialPage={2}
          externalPage={2}
          maxPage={5}
          totalPages={8}
          pageKind="role"
          fromSplit
          onChangePage={jest.fn()}
          onClose={jest.fn()}
        />
      </AppStateProvider>,
    );
    try {
      expect(splitFs.container.querySelector('[data-testid="web-dialog-container"]')).toBeNull();
      const host = splitFs.container.querySelector<HTMLElement>('[data-testid="fs-split-contained-host"]');
      const overlay = splitFs.container.querySelector<HTMLElement>('[data-testid="fullscreen-reader-overlay"]');
      expect(host).not.toBeNull();
      expect(host!.style.overflow).toBe('hidden');
      expect(overlay).not.toBeNull();
      expect(overlay!.style.overflow).toBe('hidden');
    } finally {
      splitFs.unmount();
    }

    // In non-split fullscreen mode: WebDialogContainer IS mounted
    app.setPersonalBoardOpen(false);
    const fullFs = mount(
      <AppStateProvider state={app}>
        <FullscreenReaderOverlay
          isRole
          initialPage={2}
          externalPage={2}
          maxPage={5}
          totalPages={8}
          pageKind="role"
          fromSplit={false}
          onChangePage={jest.fn()}
          onClose={jest.fn()}
        />
      </AppStateProvider>,
    );
    try {
      expect(fullFs.container.querySelector('[data-testid="web-dialog-container"]')).not.toBeNull();
    } finally {
      fullFs.unmount();
    }
  });

  test('Fix 8: TimelineScreen bypasses MaskedView on native, enables nested horizontal scrolling, auto-scrolls on append, and allows >10 ticks without cap', () => {
    const app = new AppState();
    app.catalog = {
      ...app.catalog,
      mine: 'r1',
      roles: [
        { id: 'r1', name: '角色甲', subtitle: '', avatar_url: null, claimed: true, claimed_by_me: true },
        { id: 'r2', name: '角色乙', subtitle: '', avatar_url: null, claimed: false, claimed_by_me: false },
      ],
    } as any;
    app.myRoleId = 'r1';

    const view = mount(
      <AppStateProvider state={app}>
        <TimelineScreen />
      </AppStateProvider>,
    );
    try {
      // Native side (Platform.OS === 'ios') uses HorizontalScrollMask which bypasses MaskedView
      expect(view.container.querySelector('[data-testid="masked-view-mock"]')).toBeNull();

      // timeline-horizontal-scroll has nestedScrollEnabled, showsHorizontalScrollIndicator, and onContentSizeChange
      const hScroll = mockScrollViews.get('timeline-horizontal-scroll');
      expect(hScroll).toBeDefined();
      expect(hScroll!.props.nestedScrollEnabled).toBe(true);
      expect(hScroll!.props.showsHorizontalScrollIndicator).toBe(true);
      expect(typeof hScroll!.props.onContentSizeChange).toBe('function');

      // Clicking trailing timeline-tick-append inserts a new tick and triggers scrollToEnd via onContentSizeChange
      const initialCount = app.personalTimeline.getTicks().length;
      const appendBtn = view.container.querySelector<HTMLButtonElement>('[data-testid="timeline-tick-append"]');
      expect(appendBtn).not.toBeNull();

      act(() => {
        appendBtn!.click();
      });
      expect(app.personalTimeline.getTicks()).toHaveLength(initialCount + 1);

      act(() => {
        mockScrollViews.get('timeline-horizontal-scroll')!.props.onContentSizeChange(1600, 600);
      });
      expect(hScroll!.scrollToEnd).toHaveBeenCalledWith({ animated: true });
    } finally {
      view.unmount();
    }

    // PersonalTimelineStore supports consecutively appending >10 ticks with no upper limit
    const store = new PersonalTimelineStore();
    for (let i = 1; i <= 12; i++) {
      store.insertTick({ label: `19:${String(i).padStart(2, '0')}` });
    }
    expect(store.getTicks()).toHaveLength(12);
    expect(store.getTicks()[11]!.label).toBe('19:12');
  });
});
