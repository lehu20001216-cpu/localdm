import React, { act } from 'react';
import { Platform } from 'react-native';
import { JSDOM } from 'jsdom';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { V2Provider } from '../src/v2/theme';
import type { ReaderPageProps } from '../src/v3/ReaderPage';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPencilKitAvailable = false;
let lastReaderPageProps: ReaderPageProps | null = null;
const mockGestureByTestId = new Map<string, any>();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => mockPencilKitAvailable,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: {
    clearPage: jest.fn(async () => {}),
    preloadDrawings: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
    undo: jest.fn(async () => {}),
    redo: jest.fn(async () => {}),
    getHistoryState: jest.fn(async () => ({ canUndo: false, canRedo: false })),
    addHistoryListener: () => () => {},
  },
}));

jest.mock('../src/v3/ReaderPage', () => {
  const actual = jest.requireActual('../src/v3/ReaderPage');
  const React = require('react');
  return {
    ...actual,
    ReaderPage: (props: ReaderPageProps) => {
      lastReaderPageProps = props;
      return React.createElement(actual.ReaderPage, props);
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
      return children ?? null;
    },
    Gesture: {
      Pan: () => chain('Pan'),
      Tap: () => chain('Tap'),
      Pinch: () => chain('Pinch'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...args: any[]) => ({ __simultaneous: args }),
      Exclusive: (...args: any[]) => ({ __exclusive: args }),
      Race: (...args: any[]) => ({ __race: args }),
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
    Easing: { bezier: () => () => 0, inOut: () => () => 0, out: (f: any) => f, in: (f: any) => f, cubic: (x: number) => x, linear: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) =>
      React.useRef({
        value: v,
        modify(fn: (cur: any) => any) {
          this.value = fn(this.value);
        },
      }).current,
    useDerivedValue: (fn: any) => ({ value: typeof fn === 'function' ? fn() : undefined }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    cancelAnimation: () => {},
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
    LinearGradient: box,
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
    Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    Dimensions: { get: () => ({ width: 1180, height: 820 }), addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    TextInput: ({ testID, value, onChangeText }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ScrollView: React.forwardRef(({ children, testID }: { children?: React.ReactNode; testID?: string }, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollTo: () => {} };
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    FlatList: React.forwardRef((props: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollToIndex: () => {}, scrollToOffset: () => {} };
      return React.createElement(
        'div',
        { 'data-testid': props.testID },
        (props.data ?? []).map((item: any, index: number) =>
          React.createElement(
            React.Fragment,
            { key: props.keyExtractor ? props.keyExtractor(item, index) : String(index) },
            props.renderItem({ item, index }),
          ),
        ),
      );
    }),
    Image: { resolveAssetSource: () => null },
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
    api: { imageSource: (p: string) => ({ uri: `https://host${p}` }) },
    night: 'off',
    paperTone: 'orig',
    flipMode: 'swipe',
    pageTurnMode: 'swap',
    tapToFlip: true,
    trimMargins: false,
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
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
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

function renderV3Reader(dom: JSDOM, mode: 'role' | 'manual') {
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(<Harness mode={mode} />);
  });
  return { container, root };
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

describe('Stream 14: Tablet v3 non-PencilKit handwriting', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockGestureByTestId.clear();
    mockPencilKitAvailable = false;
    lastReaderPageProps = null;
    (Platform as any).OS = 'android';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('activates pen bar on Android/non-PencilKit iOS and mounts NativePencilCanvas on PencilKit iPadOS', () => {
    for (const os of ['android', 'ios'] as const) {
      mockGestureByTestId.clear();
      (Platform as any).OS = os;
      mockPencilKitAvailable = false;

      const { app } = createApp();
      mockApp = app;
      const dom = setupDom();
      const { container, root } = renderV3Reader(dom, 'role');

      const penBtn = container.querySelector('[data-testid="reader-pen"]') as HTMLButtonElement;
      expect(penBtn).not.toBeNull();
      act(() => { penBtn.click(); });
      expect(app.readerNotes.tool).toBe('pen');
      expect(container.querySelector('[data-testid="pen-bar"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="fallback-ink-pad-1"]')).not.toBeNull();

      act(() => { penBtn.click(); });
      expect(app.readerNotes.tool).toBe('off');
      act(() => { root.unmount(); });
    }

    // Native PencilKit iPadOS mounts NativePencilCanvas and does not mount JS FallbackInkPad
    mockGestureByTestId.clear();
    (Platform as any).OS = 'ios';
    mockPencilKitAvailable = true;
    const { app: pkApp } = createApp();
    mockApp = pkApp;
    const pkDom = setupDom();
    const { container: pkContainer, root: pkRoot } = renderV3Reader(pkDom, 'role');

    expect(pkContainer.querySelector('[data-testid="fallback-ink-pad-1"]')).toBeNull();
    expect(pkContainer.querySelector('[data-testid="native-pencil-canvas-1"]')).not.toBeNull();
    act(() => { pkRoot.unmount(); });
  });

  it('wires reactive fingerWriting toggle in ReaderPort via v3 PenBar pen-finger button', () => {
    (Platform as any).OS = 'android';
    mockPencilKitAvailable = false;

    const { app, notes } = createApp();
    mockApp = app;
    const dom = setupDom();
    const { container, root } = renderV3Reader(dom, 'role');

    const penBtn = container.querySelector('[data-testid="reader-pen"]') as HTMLButtonElement;
    act(() => { penBtn.click(); });
    expect(lastReaderPageProps?.pen.finger).toBe(false);

    const fingerBtn = container.querySelector('[data-testid="pen-finger"]') as HTMLButtonElement;
    expect(fingerBtn).not.toBeNull();

    // Toggle fingerWriting ON
    act(() => { fingerBtn.click(); });
    expect(lastReaderPageProps?.pen.finger).toBe(true);
    expect(notes.tool).toBe('pen');

    // Draw stroke on page 1
    drawStylusStroke('fallback-ink-pad-1');
    expect(notes.strokesFor(1).length).toBe(1);

    // Toggle fingerWriting OFF
    act(() => { fingerBtn.click(); });
    expect(lastReaderPageProps?.pen.finger).toBe(false);

    act(() => { root.unmount(); });
  });

  it('mounts FallbackInkPad on Android manual pages with negative inkPage IDs and supports pen, undo, redo, clear', () => {
    (Platform as any).OS = 'android';
    mockPencilKitAvailable = false;

    const { app, notes } = createApp({ viewingTruthInHandbook: false, handbookPage: 2 });
    mockApp = app;
    const dom = setupDom();
    const { container, root } = renderV3Reader(dom, 'manual');

    // Handbook page 2 maps to negative inkPage -3
    expect(container.querySelector('[data-testid="fallback-ink-pad--3"]')).not.toBeNull();

    // Open pen bar on handbook page 2
    const penBtn = container.querySelector('[data-testid="reader-pen"]') as HTMLButtonElement;
    act(() => { penBtn.click(); });
    expect(notes.tool).toBe('pen');
    expect(container.querySelector('[data-testid="pen-bar"]')).not.toBeNull();

    // Draw a stylus stroke on FallbackInkPad for handbook page 2 (inkPage = -3)
    drawStylusStroke('fallback-ink-pad--3');
    expect(notes.strokesFor(-3).length).toBe(1);

    // Undo via v3 PenBar
    const undoBtn = container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    act(() => { undoBtn.click(); });
    expect(notes.strokesFor(-3).length).toBe(0);

    // Redo via v3 PenBar
    const redoBtn = container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement;
    expect(redoBtn).not.toBeNull();
    act(() => { redoBtn.click(); });
    expect(notes.strokesFor(-3).length).toBe(1);

    // Clear via v3 PenBar (pen-clear -> pen-clear-hold)
    const clearBtn = container.querySelector('[data-testid="pen-clear"]') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    act(() => { clearBtn.click(); });
    const holdBtn = container.querySelector('[data-testid="pen-clear-hold"]') as HTMLButtonElement;
    expect(holdBtn).not.toBeNull();
    act(() => {
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(1250);
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(notes.strokesFor(-3).length).toBe(0);

    act(() => { root.unmount(); });

    // Truth manual page 1 maps to negative inkPage -2
    mockGestureByTestId.clear();
    const { app: truthApp } = createApp({ viewingTruthInHandbook: true, truthPage: 1 });
    mockApp = truthApp;
    const truthDom = setupDom();
    const { container: truthContainer, root: truthRoot } = renderV3Reader(truthDom, 'manual');
    expect(truthContainer.querySelector('[data-testid="fallback-ink-pad--2"]')).not.toBeNull();
    act(() => { truthRoot.unmount(); });
  });
});
