import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { V2Provider } from '../src/v2/theme';
import type { ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let triggerAppRerender: (() => void) | null = null;

// Mount/unmount counters to prove ReaderPort / ReaderView / GestureDetector are never recreated during hideChrome / pinch transitions
const mockState = {
  readerPortMounts: 0,
  readerPortUnmounts: 0,
  readerViewMounts: 0,
  readerViewUnmounts: 0,
  stageGestureMounts: 0,
  stageGestureUnmounts: 0,
  bookGestureMounts: 0,
  bookGestureUnmounts: 0,
  activeStagePinch: null as Record<string, any> | null,
  activeStageSwipe: null as Record<string, any> | null,
  activeBookPinch: null as Record<string, any> | null,
  deferTiming: false,
  pendingTimings: [] as Array<(done: boolean) => void>,
};

function flushNextTiming(done: boolean) {
  const cb = mockState.pendingTimings.shift();
  expect(cb).toBeDefined();
  act(() => {
    cb!(done);
  });
}

function flushAllTimings(done: boolean) {
  while (mockState.pendingTimings.length > 0) {
    const cb = mockState.pendingTimings.shift();
    act(() => {
      cb?.(done);
    });
  }
}

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: {
    clearPage: jest.fn(async () => {}),
    preloadDrawings: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
  },
}));

jest.mock('../src/screens/ReaderPort', () => {
  const actual = jest.requireActual('../src/screens/ReaderPort');
  const React = require('react');
  return {
    ...actual,
    ReaderPort: (props: any) => {
      React.useEffect(() => {
        mockState.readerPortMounts += 1;
        return () => {
          mockState.readerPortUnmounts += 1;
        };
      }, []);
      return React.createElement(actual.ReaderPort, props);
    },
  };
});

jest.mock('../src/v2-pages/ReaderView', () => {
  const actual = jest.requireActual('../src/v2-pages/ReaderView');
  const React = require('react');
  return {
    ...actual,
    ReaderView: (props: ReaderViewProps) => {
      React.useEffect(() => {
        mockState.readerViewMounts += 1;
        return () => {
          mockState.readerViewUnmounts += 1;
        };
      }, []);
      return React.createElement(actual.ReaderView, props);
    },
  };
});

// Keep this suite focused on ReaderPort/ReaderView stability; real BookTransition
// withTiming completion/interruption coverage lives in __tests__/bookTransition.test.tsx.
jest.mock('../src/screens/BookTransition', () => {
  const React = require('react');
  return {
    BookTransition: ({ entering }: { entering: boolean }) =>
      React.createElement('div', {
        'data-testid': 'book-transition-overlay',
        'data-entering': String(entering),
      }),
  };
});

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
jest.mock('../src/components/AppIcon', () => ({ AppIcon: ({ name }: { name: string }) => name }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => {
    const React = require('react');
    return visible ? React.createElement('div', { 'data-testid': 'jump-modal' }, children) : null;
  },
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/unseal/kinds', () => ({ KINDS: ['meteor'], shakeAt: () => 0 }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: () => {}, playOpenSfx: () => {} }));
jest.mock('../src/components/unseal/NumeralFill', () => ({ NumeralFill: () => null }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/data/meteorPage', () => ({ getMeteorPage: async () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (_app: unknown, kind: string, p: number) => ({ kind: 'uri', uri: `http://localhost/${kind}/${p}.png` }),
  pageImageUri: (_app: unknown, kind: string, p: number) => `http://localhost/${kind}/${p}.png`,
  seatImageSource: () => null,
  prefetchAdjacentPages: () => () => {},
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/storage', () => ({
  getAllPrefKeys: async () => [],
  getPref: async () => null,
  setPref: async () => {},
  removePref: async () => {},
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/components/NativePencilCanvas', () => {
  const React = require('react');
  return {
    NativePencilCanvas: ({ inkPage, testID }: { inkPage?: number; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID ?? `native-pencil-canvas-${inkPage}` }),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const chain = (kind: string) => {
    const handlers: Record<string, any> = { __kind: kind };
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (prop === '__kind') return kind;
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

  function GestureDetector({ gesture, children }: { gesture?: any; children?: React.ReactNode }) {
    const sim = Array.isArray(gesture?.__simultaneous) ? gesture.__simultaneous : null;
    const isStageDetector = Boolean(sim && sim[0]?.__kind === 'Pan' && sim[1]?.__kind === 'Pinch');
    const isBookDetector = Boolean(sim && sim[0]?.__kind === 'Pinch' && sim[1]?.__kind === 'Pan');

    if (isStageDetector) {
      mockState.activeStageSwipe = sim[0].__handlers;
      mockState.activeStagePinch = sim[1].__handlers;
    }
    if (isBookDetector) {
      mockState.activeBookPinch = sim[0].__handlers;
    }

    React.useEffect(() => {
      if (isStageDetector) {
        mockState.stageGestureMounts += 1;
        return () => {
          mockState.stageGestureUnmounts += 1;
        };
      }
      if (isBookDetector) {
        mockState.bookGestureMounts += 1;
        return () => {
          mockState.bookGestureUnmounts += 1;
        };
      }
      return undefined;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return children ?? null;
  }

  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector,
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
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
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
    withTiming: (v: any, _cfg?: unknown, done?: (finished: boolean) => void) => {
      if (typeof done === 'function') {
        if (mockState.deferTiming) {
          mockState.pendingTimings.push(done);
        } else {
          done(true);
        }
      }
      return v;
    },
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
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
    Polyline: shape,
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
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    ScrollView: React.forwardRef(({ children, testID }: { children?: React.ReactNode; testID?: string }, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollTo: () => {} };
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      testID,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
    }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.({ nativeEvent: { locationX: 220, offsetX: 220 } }),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

function createApp(overrides: Record<string, any> = {}) {
  const notes = new ReaderNotes();
  notes.setShowcaseInMemory(true);
  const app: Record<string, any> = {
    online: true,
    api: null,
    night: 'off',
    paperTone: 'orig',
    flipMode: 'swipe',
    readingLayout: 'orig',
    connectionHealth: 'online',
    immersive: false,
    showDemoMode: false,
    isAdmin: false,
    hasNewCards: false,
    unreadTalk: false,
    unreadWhisper: false,
    readerAuthorizationPending: false,
    networkImageVersion: 0,
    taskIdentityEpoch: 0,
    pencilSessionKey: 'sess-1',
    pencilRoleKey: 'role-1',
    pencilToolPickerVisible: false,
    readerPenOpen: false,
    readerJumpOpen: false,
    bookViewOpen: false,
    bookMorphProgress: 0,
    readingSheetOpen: false,
    roleSheetOpen: false,
    phaseSheetOpen: false,
    myRoleId: 'role-1',
    myRole: { roleId: 'role-1', displayName: '林医生', seatImage: null },
    catalog: { storyTitle: '雾夜山庄', roles: [{ roleId: 'role-1', displayName: '林医生', seatImage: null }] },
    ui: { phaseIndex: 1, phaseTitle: '第一幕' },
    rolePageCount: 4,
    openedPages: 3,
    page: 1,
    handbookPage: 1,
    truthPage: 1,
    roleCoverPage: null,
    handbookPageCount: 4,
    truthPageCount: 2,
    truthUnlocked: true,
    viewingTruthInHandbook: false,
    readerNotes: notes,
    readerCache: { fileUrl: () => null, dataUri: () => null },
    pageAvailable: () => true,
    setPage: jest.fn((p: number) => { app.page = p; triggerAppRerender?.(); }),
    setHandbookPage: jest.fn((p: number) => { app.handbookPage = p; triggerAppRerender?.(); }),
    setTruthPage: jest.fn((p: number) => { app.truthPage = p; triggerAppRerender?.(); }),
    select: jest.fn(),
    notify: jest.fn(() => { triggerAppRerender?.(); }),
    refreshNow: jest.fn(async () => {}),
    release: jest.fn(async () => {}),
    setReleasedNotice: jest.fn(),
    toggleImmersive: jest.fn((v: boolean) => { app.immersive = v; triggerAppRerender?.(); }),
    setPencilToolPickerVisible: jest.fn((v: boolean) => { app.pencilToolPickerVisible = v; triggerAppRerender?.(); }),
    setReaderPenOpen: jest.fn((v: boolean) => { app.readerPenOpen = v; triggerAppRerender?.(); }),
    setReaderJumpOpen: jest.fn((v: boolean) => { app.readerJumpOpen = v; triggerAppRerender?.(); }),
    setBookViewOpen: jest.fn((v: boolean) => { app.bookViewOpen = v; triggerAppRerender?.(); }),
    setBookMorphProgress: jest.fn((p: number) => { app.bookMorphProgress = p; }),
    setReadingLayout: jest.fn((v: string) => { app.readingLayout = v; triggerAppRerender?.(); }),
    setViewingTruthInHandbook: jest.fn((v: boolean) => { app.viewingTruthInHandbook = v; triggerAppRerender?.(); }),
    openPage: jest.fn((_p: number, ok?: () => void) => { ok?.(); return true; }),
    ...overrides,
  };
  return app;
}

const dummyPdf = {
  visible: false,
  busy: false,
  stage: 'pick' as const,
  totalPages: 4,
  openedPages: 3,
  progress: 0,
  error: null,
  onExportAll: jest.fn(),
  onShare: jest.fn(),
  onRetry: jest.fn(),
  onClose: jest.fn(),
};

function Harness({ mode }: { mode: 'role' | 'manual' }) {
  const [, setTick] = React.useState(0);
  triggerAppRerender = () => setTick((t) => t + 1);
  return (
    <V2Provider dark={false} glass="regular" reduced>
      <ReaderScreen
        mode={mode}
        renderFrame={(binding: ReaderBinding) => (
          <ReaderPort
            pages={binding}
            justReconnected={false}
            onDevices={jest.fn()}
            openPdf={jest.fn()}
            pdf={dummyPdf}
          />
        )}
      />
    </V2Provider>
  );
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

function renderReader(dom: JSDOM, mode: 'role' | 'manual' = 'role') {
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(<Harness mode={mode} />);
  });
  return { container, root };
}

function resetState() {
  mockState.readerPortMounts = 0;
  mockState.readerPortUnmounts = 0;
  mockState.readerViewMounts = 0;
  mockState.readerViewUnmounts = 0;
  mockState.stageGestureMounts = 0;
  mockState.stageGestureUnmounts = 0;
  mockState.bookGestureMounts = 0;
  mockState.bookGestureUnmounts = 0;
  mockState.activeStagePinch = null;
  mockState.activeStageSwipe = null;
  mockState.activeBookPinch = null;
  mockState.deferTiming = false;
  mockState.pendingTimings.length = 0;
  triggerAppRerender = null;
}

function expectChromeVisible(container: HTMLElement, visible: boolean) {
  const banner = container.querySelector('[data-testid="frame-banner"]');
  const nav = container.querySelector('[data-testid="frame-nav"]');
  const dots = container.querySelector('[data-testid="reader-page-dots"]');
  if (visible) {
    expect(banner).not.toBeNull();
    expect(nav).not.toBeNull();
    expect(dots).not.toBeNull();
  } else {
    expect(banner).toBeNull();
    expect(nav).toBeNull();
    expect(dots).toBeNull();
  }
}

describe('ReaderScreen renderFrame 双指捏合进出书本稳定性与异常收尾回归', () => {
  beforeEach(() => {
    resetState();
    mockApp = createApp();
  });

  afterEach(() => {
    delete (global as any).window;
    delete (global as any).document;
  });

  test.each(['role', 'manual'] as const)(
    '%s 模式在 renderFrame 正式路径下，触发 beginLivePinchEnter -> hideChrome 切换与回弹期间不卸载重建 ReaderPort/ReaderView/GestureDetector',
    (mode) => {
      mockState.deferTiming = true;
      const dom = setupDom();
      const { container, root } = renderReader(dom, mode);

      expect(mockState.readerPortMounts).toBe(1);
      expect(mockState.readerPortUnmounts).toBe(0);
      expect(mockState.readerViewMounts).toBe(1);
      expect(mockState.readerViewUnmounts).toBe(0);
      expect(mockState.stageGestureMounts).toBe(1);
      expect(mockState.stageGestureUnmounts).toBe(0);
      expectChromeVisible(container, true);
      expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();

      // 1. 双指捏合开始 -> beginLivePinchEnter() -> liveMorphMode = 'enter' -> hideChrome = true
      act(() => {
        mockState.activeStagePinch!.onStart?.();
        mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.9 });
      });

      // Chrome 隐藏、BookTransition 挂载，但外层框架与舞台 GestureDetector 实例完全未卸载重建
      expectChromeVisible(container, false);
      expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();
      expect(mockState.readerPortMounts).toBe(1);
      expect(mockState.readerPortUnmounts).toBe(0);
      expect(mockState.readerViewMounts).toBe(1);
      expect(mockState.readerViewUnmounts).toBe(0);
      expect(mockState.stageGestureMounts).toBe(1);
      expect(mockState.stageGestureUnmounts).toBe(0);

      // 2. 反向撤回松手 -> endLivePinchEnter(false) -> bookTransition 落位期间也不应卸载舞台手势
      act(() => {
        mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.96, velocity: 0.1 }, true);
        mockState.activeStagePinch!.onFinalize?.({ pointerType: 0, scale: 0.96 }, true);
      });
      expect(mockState.pendingTimings.length).toBe(1);
      expect(mockState.stageGestureMounts).toBe(1);
      expect(mockState.stageGestureUnmounts).toBe(0);

      // 3. 回弹动画完成 -> 恢复 chrome 可见、过渡层卸载、舞台手势仍为同一实例
      flushNextTiming(true);
      expectChromeVisible(container, true);
      expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
      expect(mockApp.bookViewOpen).toBe(false);
      expect(mockState.readerPortMounts).toBe(1);
      expect(mockState.readerPortUnmounts).toBe(0);
      expect(mockState.readerViewMounts).toBe(1);
      expect(mockState.readerViewUnmounts).toBe(0);
      expect(mockState.stageGestureMounts).toBe(1);
      expect(mockState.stageGestureUnmounts).toBe(0);

      // 4. 再次捏合正式进入摊开书本 -> ReaderPort/ReaderView 仍保持挂载不重建
      act(() => {
        mockState.activeStagePinch!.onStart?.();
        mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.72 });
        mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.72, velocity: -0.8 }, true);
      });
      expect(mockState.pendingTimings.length).toBe(1);
      flushNextTiming(true);
      expect(mockApp.bookViewOpen).toBe(true);
      expectChromeVisible(container, false);
      expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
      expect(container.querySelector('[data-testid="book-exit-btn"]')).not.toBeNull();
      expect(mockState.readerPortMounts).toBe(1);
      expect(mockState.readerPortUnmounts).toBe(0);
      expect(mockState.readerViewMounts).toBe(1);
      expect(mockState.readerViewUnmounts).toBe(0);
      expect(mockState.bookGestureMounts).toBe(1);
      expect(mockState.bookGestureUnmounts).toBe(0);

      act(() => root.unmount());
    },
  );

  test('enterPinchGesture 中途被取消（onEnd(e, false) 或直接触发 onFinalize）必回到确定态，chrome 与交互恢复', () => {
    const dom = setupDom();
    const { container, root } = renderReader(dom, 'role');

    // 场景 A：onEnd(e, false) 取消
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.88 });
    });
    expectChromeVisible(container, false);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    act(() => {
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.88, velocity: -0.5 }, false);
      mockState.activeStagePinch!.onFinalize?.({ pointerType: 0, scale: 0.88 }, false);
    });
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(false);
    expect(mockApp.bookMorphProgress).toBe(0);

    // 场景 B：系统打断未调用 onEnd，直接触发 onFinalize
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.86 });
    });
    expectChromeVisible(container, false);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    act(() => {
      mockState.activeStagePinch!.onFinalize?.({ pointerType: 0, scale: 0.86 }, false);
    });
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(false);
    expect(mockApp.bookMorphProgress).toBe(0);

    // 验证页面恢复可交互：左滑翻页仍能正常推进到第 2 页
    act(() => {
      mockState.activeStageSwipe!.onStart?.({ pointerType: 0 });
      mockState.activeStageSwipe!.onUpdate?.({ pointerType: 0, translationX: -160 });
      mockState.activeStageSwipe!.onEnd?.({ pointerType: 0, translationX: -160, velocityX: -900 }, true);
    });
    expect(mockApp.setPage).toHaveBeenCalledWith(2);

    act(() => root.unmount());
  });

  test('BookView 双指捏出中途被取消（onEnd(e, false) 或直接 onFinalize）必清掉过渡态且不卡死', () => {
    const dom = setupDom();
    const { container, root } = renderReader(dom, 'role');

    // 先进入摊开书本
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.7 });
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.7, velocity: -0.9 }, true);
    });
    expect(mockApp.bookViewOpen).toBe(true);
    expect(mockState.activeBookPinch).not.toBeNull();

    // 场景 A：BookView 捏出中途 onEnd(e, false)
    act(() => {
      mockState.activeBookPinch!.onStart?.();
      mockState.activeBookPinch!.onUpdate?.({ pointerType: 0, scale: 1.12 });
    });
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();
    expect(mockState.bookGestureMounts).toBe(1);
    expect(mockState.bookGestureUnmounts).toBe(0);

    act(() => {
      mockState.activeBookPinch!.onEnd?.({ pointerType: 0, scale: 1.12, velocity: 0.2 }, false);
      mockState.activeBookPinch!.onFinalize?.({ pointerType: 0, scale: 1.12 }, false);
    });
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(true);
    expect(mockState.bookGestureMounts).toBe(1);
    expect(mockState.bookGestureUnmounts).toBe(0);

    // 场景 B：BookView 捏出未触发 onEnd，直接触发 onFinalize
    act(() => {
      mockState.activeBookPinch!.onStart?.();
      mockState.activeBookPinch!.onUpdate?.({ pointerType: 0, scale: 1.18 });
    });
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    act(() => {
      mockState.activeBookPinch!.onFinalize?.({ pointerType: 0, scale: 1.18 }, false);
    });
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(true);
    expect(container.querySelector('[data-testid="book-exit-btn"]')).not.toBeNull();

    act(() => root.unmount());
  });

  test('withTiming 动画被中断（done === false）时必清掉 liveMorphMode/bookTransition 并恢复 chrome，且旧回调不误清新手势', () => {
    mockState.deferTiming = true;
    const dom = setupDom();
    const { container, root } = renderReader(dom, 'role');

    // 1. 捏合进入落位动画被系统中断（done === false）-> 必回退到单页确定态，chrome 恢复可见
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.72 });
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.72, velocity: -0.9 }, true);
    });
    expect(mockState.pendingTimings.length).toBe(1);
    expectChromeVisible(container, false);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    flushNextTiming(false);
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(false);
    expect(mockApp.bookMorphProgress).toBe(0);

    // 2. 快速捏合（未先经过 onUpdate < 0.98，直接走 enterBookView）动画中断 -> 同样回退恢复
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.75, velocity: -0.6 }, true);
    });
    expect(mockState.pendingTimings.length).toBe(1);
    expectChromeVisible(container, false);
    flushNextTiming(false);
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();
    expect(mockApp.bookViewOpen).toBe(false);

    // 3. 竞态防护：旧落位动画尚未回调时，用户立刻开始新一轮捏合；随后旧动画触发 done === false 不得误清新捏合态
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.9 });
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.95, velocity: 0 }, true);
    });
    expect(mockState.pendingTimings.length).toBe(1);

    // 在旧动画回调之前开始新一轮捏合
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.85 });
    });

    // 触发旧动画被中断回调：epoch 已过期，不得清掉当前正在进行的新捏合
    flushNextTiming(false);
    expectChromeVisible(container, false);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    // 结束新捏合并完成动画 -> 正常退出过渡并恢复 chrome
    act(() => {
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.96, velocity: 0 }, true);
    });
    expect(mockState.pendingTimings.length).toBe(1);
    flushNextTiming(true);
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();

    // 4. 退出书本动画被中断（done === false）-> 必完成退出并恢复 chrome 与交互
    act(() => {
      mockState.activeStagePinch!.onStart?.();
      mockState.activeStagePinch!.onUpdate?.({ pointerType: 0, scale: 0.7 });
      mockState.activeStagePinch!.onEnd?.({ pointerType: 0, scale: 0.7, velocity: -0.8 }, true);
    });
    flushAllTimings(true);
    expect(mockApp.bookViewOpen).toBe(true);

    const exitBtn = container.querySelector<HTMLButtonElement>('[data-testid="book-exit-btn"]')!;
    expect(exitBtn).not.toBeNull();
    act(() => {
      exitBtn.click();
    });
    expect(mockState.pendingTimings.length).toBe(1);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).not.toBeNull();

    flushNextTiming(false);
    expect(mockApp.bookViewOpen).toBe(false);
    expectChromeVisible(container, true);
    expect(container.querySelector('[data-testid="book-transition-overlay"]')).toBeNull();

    // 页面可继续正常翻页
    act(() => {
      mockState.activeStageSwipe!.onStart?.({ pointerType: 0 });
      mockState.activeStageSwipe!.onUpdate?.({ pointerType: 0, translationX: -160 });
      mockState.activeStageSwipe!.onEnd?.({ pointerType: 0, translationX: -160, velocityX: -900 }, true);
    });
    expect(mockApp.setPage).toHaveBeenCalledWith(2);

    act(() => root.unmount());
  });
});
