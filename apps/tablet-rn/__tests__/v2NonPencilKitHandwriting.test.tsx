import React, { act } from 'react';
import { Platform } from 'react-native';
import { JSDOM } from 'jsdom';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPencilKitAvailable = false;
let mockZoomIndexOverride: number | undefined;
let lastReaderViewProps: ReaderViewProps | null = null;
const mockGestureByTestId = new Map<string, any>();
const mockStageSwipeHandlers: Array<any> = [];

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => mockPencilKitAvailable,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: {
    clearPage: jest.fn(async () => {}),
    preloadDrawings: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
  },
}));

jest.mock('../src/v2-pages/ReaderView', () => {
  const actual = jest.requireActual('../src/v2-pages/ReaderView');
  const React = require('react');
  return {
    ...actual,
    ReaderView: (props: ReaderViewProps) => {
      lastReaderViewProps = props;
      const effectiveProps = mockZoomIndexOverride !== undefined
        ? { ...props, zoomIndex: mockZoomIndexOverride }
        : props;
      return React.createElement(actual.ReaderView, effectiveProps);
    },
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
  const chain = (kind: string) => {
    const handlers: Record<string, any> = { __kind: kind };
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (prop === '__kind') return kind;
        if (typeof prop === 'string' && ['enabled', 'minPointers', 'maxPointers'].includes(prop)) {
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
      if (testID && gesture?.__handlers) {
        mockGestureByTestId.set(testID, gesture.__handlers);
      }
      if (Array.isArray(gesture?.__simultaneous)) {
        const pan = gesture.__simultaneous.find((g: any) => g?.__kind === 'Pan');
        if (pan?.__handlers && !testID) {
          mockStageSwipeHandlers.push(pan.__handlers);
        }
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
    withTiming: (v: any, _: unknown, done?: (finished: boolean) => void) => {
      done?.(true);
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
    Platform: { OS: 'android' },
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
      accessibilityState,
    }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'aria-pressed': accessibilityState?.selected != null ? String(Boolean(accessibilityState.selected)) : undefined,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.({ nativeEvent: { locationX: 220, offsetX: 220 } }),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

let triggerAppRerender: (() => void) | null = null;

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
    bookViewOpen: false,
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
    handbookPageCount: 3,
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
    setBookViewOpen: jest.fn((v: boolean) => { app.bookViewOpen = v; triggerAppRerender?.(); }),
    setBookMorphProgress: jest.fn(),
    setReadingLayout: jest.fn((v: string) => { app.readingLayout = v; triggerAppRerender?.(); }),
    setViewingTruthInHandbook: jest.fn((v: boolean) => { app.viewingTruthInHandbook = v; triggerAppRerender?.(); }),
    openPage: jest.fn((_p: number, ok?: () => void) => { ok?.(); return true; }),
    ...overrides,
  };
  return { app, notes };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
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
  triggerAppRerender = () => setTick(t => t + 1);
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

function renderV2Reader(dom: JSDOM, mode: 'role' | 'manual') {
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(<Harness mode={mode} />);
  });
  return { container, root };
}

function triggerStageSwipeLeft() {
  const swipe = mockStageSwipeHandlers[mockStageSwipeHandlers.length - 1];
  expect(swipe).toBeDefined();
  act(() => {
    swipe.onStart?.({ pointerType: 0 });
    swipe.onUpdate?.({ pointerType: 0, translationX: -160 });
    swipe.onEnd?.({ pointerType: 0, translationX: -160, velocityX: -900 }, true);
  });
}

function drawStylusStroke(testId: string) {
  const handler = mockGestureByTestId.get(testId);
  expect(handler).toBeDefined();
  const manager = { activate: jest.fn(), fail: jest.fn() };
  act(() => {
    handler.onTouchesDown?.({ pointerType: 1, numberOfTouches: 1, allTouches: [{ pointerType: 1 }] }, manager);
    handler.onStart?.({ pointerType: 1, numberOfPointers: 1, x: 40, y: 50 });
    handler.onUpdate?.({ pointerType: 1, numberOfPointers: 1, x: 90, y: 110 });
    handler.onFinalize?.({}, true);
  });
  expect(manager.activate).toHaveBeenCalled();
}

describe('Stream 14: Tablet v2 non-PencilKit handwriting', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockGestureByTestId.clear();
    mockStageSwipeHandlers.length = 0;
    mockPencilKitAvailable = false;
    mockZoomIndexOverride = undefined;
    lastReaderViewProps = null;
    (Platform as any).OS = 'android';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('suppresses v2 stage swipe and page taps during pen drawing on Android and non-PencilKit iOS, while preserving PencilKit iPadOS', () => {
    for (const os of ['android', 'ios'] as const) {
      mockGestureByTestId.clear();
      mockStageSwipeHandlers.length = 0;
      (Platform as any).OS = os;
      mockPencilKitAvailable = false;

      const { app } = createApp();
      mockApp = app;
      const dom = setupDom();
      const { container, root } = renderV2Reader(dom, 'role');

      // Open pen bar via reader-pen-btn: activates pen tool and penBarOpen
      const penBtn = container.querySelector('[data-testid="reader-pen-btn"]') as HTMLButtonElement;
      expect(penBtn).not.toBeNull();
      act(() => { penBtn.click(); });
      expect(app.readerNotes.tool).toBe('pen');

      // Horizontal swipe must be suppressed while pen drawing is active
      expect(container.querySelector('[data-testid="reader-page-seal-1"]')).not.toBeNull();
      triggerStageSwipeLeft();
      // Still on page 1 (displayPage did not advance to 2)
      expect(lastReaderViewProps?.currentIndex).toBe(0);

      // Page tap must be suppressed (does not open fullscreen viewer / toggleImmersive)
      const page1Btn = container.querySelector('[data-testid="reader-page-seal-1"]') as HTMLButtonElement;
      act(() => { page1Btn.click(); });
      expect(app.toggleImmersive).not.toHaveBeenCalledWith(true);

      // Close pen bar: swipe paging resumes
      act(() => { penBtn.click(); });
      expect(app.readerNotes.tool).toBe('off');
      triggerStageSwipeLeft();
      expect(lastReaderViewProps?.currentIndex).toBe(1);

      act(() => { root.unmount(); });
    }

    // Native PencilKit iPadOS preserves existing behavior: no FallbackInkPad, stage swipe active, center Pressable tap suppressed
    mockGestureByTestId.clear();
    mockStageSwipeHandlers.length = 0;
    (Platform as any).OS = 'ios';
    mockPencilKitAvailable = true;
    const { app: pkApp } = createApp();
    mockApp = pkApp;
    const pkDom = setupDom();
    const { container: pkContainer, root: pkRoot } = renderV2Reader(pkDom, 'role');

    expect(pkContainer.querySelector('[data-testid="fallback-ink-pad-1"]')).toBeNull();
    const pkPage1 = pkContainer.querySelector('[data-testid="reader-page-seal-1"]') as HTMLButtonElement;
    act(() => { pkPage1.click(); });
    expect(pkApp.toggleImmersive).not.toHaveBeenCalledWith(true);

    triggerStageSwipeLeft();
    expect(lastReaderViewProps?.currentIndex).toBe(1);

    act(() => { pkRoot.unmount(); });
  });

  it('wires reactive fingerWriting state and onToggleFingerWriting in ReaderPort so zoom-finger-btn renders, toggles, and commits strokes', () => {
    (Platform as any).OS = 'android';
    mockPencilKitAvailable = false;
    mockZoomIndexOverride = 0; // open ReaderView zoom overlay on page 1

    const { app, notes } = createApp();
    mockApp = app;
    const dom = setupDom();
    const { container, root } = renderV2Reader(dom, 'role');

    expect(typeof lastReaderViewProps?.onToggleFingerWriting).toBe('function');
    expect(lastReaderViewProps?.fingerWriting).toBe(false);

    const fingerBtn = container.querySelector('[data-testid="zoom-finger-btn"]') as HTMLButtonElement;
    expect(fingerBtn).not.toBeNull();

    // Toggle fingerWriting ON
    act(() => { fingerBtn.click(); });
    expect(lastReaderViewProps?.fingerWriting).toBe(true);
    expect(notes.tool).toBe('pen');

    // Commit a stroke through ReaderPort's onCommitStroke while fingerWriting is on
    act(() => {
      lastReaderViewProps?.onCommitStroke('role-1', {
        id: 'finger-stroke-1',
        color: '#121715',
        highlighter: false,
        points: [[10, 20], [50, 80]],
      });
    });
    expect(notes.strokesFor(1).length).toBe(1);

    // Toggle fingerWriting OFF
    act(() => { fingerBtn.click(); });
    expect(lastReaderViewProps?.fingerWriting).toBe(false);

    act(() => { root.unmount(); });
  });

  it('mounts FallbackInkPad on Android manual pages with negative inkPage IDs and supports pen, undo, redo, clear, and swipe guard', () => {
    (Platform as any).OS = 'android';
    mockPencilKitAvailable = false;

    const { app, notes } = createApp({ viewingTruthInHandbook: false });
    mockApp = app;
    const dom = setupDom();
    const { container, root } = renderV2Reader(dom, 'manual');

    // Handbook page 1 maps to negative inkPage -1
    expect(container.querySelector('[data-testid="fallback-ink-pad--1"]')).not.toBeNull();

    // With pen mode OFF, manual page swipe works normally (page 1 -> page 2 -> back to page 1)
    triggerStageSwipeLeft();
    expect(lastReaderViewProps?.currentIndex).toBe(1);
    expect(container.querySelector('[data-testid="fallback-ink-pad--3"]')).not.toBeNull();

    // Open pen bar on handbook page 2 (inkPage -3)
    const penBtn = container.querySelector('[data-testid="reader-pen-btn"]') as HTMLButtonElement;
    act(() => { penBtn.click(); });
    expect(notes.tool).toBe('pen');
    expect(container.querySelector('[data-testid="pen-toolbar"]')).not.toBeNull();

    // Swipe and page tap are suppressed while pen mode is active on manual page
    triggerStageSwipeLeft();
    expect(lastReaderViewProps?.currentIndex).toBe(1);
    const page2Btn = container.querySelector('[data-testid="reader-page-seal-2"]') as HTMLButtonElement;
    act(() => { page2Btn.click(); });
    expect(app.toggleImmersive).not.toHaveBeenCalledWith(true);

    // Draw a stylus stroke on FallbackInkPad for handbook page 2 (inkPage = -3)
    drawStylusStroke('fallback-ink-pad--3');
    expect(notes.strokesFor(-3).length).toBe(1);

    // Undo via PenToolbar
    const undoBtn = container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    act(() => { undoBtn.click(); });
    expect(notes.strokesFor(-3).length).toBe(0);

    // Redo via PenToolbar
    const redoBtn = container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement;
    expect(redoBtn).not.toBeNull();
    act(() => { redoBtn.click(); });
    expect(notes.strokesFor(-3).length).toBe(1);

    // Clear via reader-clear-ink-hold (holdMs = 1200)
    const clearBtn = container.querySelector('[data-testid="reader-clear-ink-hold"]') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    act(() => {
      clearBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(1250);
      clearBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(notes.strokesFor(-3).length).toBe(0);

    act(() => { root.unmount(); });

    // Truth manual page 1 maps to negative inkPage -2
    mockGestureByTestId.clear();
    mockStageSwipeHandlers.length = 0;
    const { app: truthApp } = createApp({ viewingTruthInHandbook: true });
    mockApp = truthApp;
    const truthDom = setupDom();
    const { container: truthContainer, root: truthRoot } = renderV2Reader(truthDom, 'manual');
    expect(truthContainer.querySelector('[data-testid="fallback-ink-pad--2"]')).not.toBeNull();
    act(() => { truthRoot.unmount(); });
  });
});
