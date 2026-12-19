import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import { V2Provider } from '../src/v2/theme';
import { Frame } from '../src/v2/Frame';
import { ReaderView, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

let mockWin = { width: 1180, height: 820 };
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
    Dimensions: { get: () => ({ ...mockWin, scale: 2, fontScale: 1 }), addEventListener: () => ({ remove: () => {} }) },
    PixelRatio: { get: () => 2, roundToNearestPixel: (n: number) => Math.round(n) },
    useWindowDimensions: () => ({ ...mockWin, scale: 2, fontScale: 1 }),
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) => {
      const flat = (Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style) as Record<string, unknown> | undefined;
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          style: flat && typeof flat.top === 'number' || (flat && typeof flat.right === 'number')
            ? {
                ...(typeof flat.top === 'number' ? { top: `${flat.top}px` } : null),
                ...(typeof flat.right === 'number' ? { right: `${flat.right}px` } : null),
              }
            : undefined,
        },
        children,
      );
    },
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    TextInput: () => React.createElement('input'),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: { children?: React.ReactNode | ((s: { pressed: boolean }) => React.ReactNode); testID?: string; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string }) =>
      React.createElement(
        'button',
        { 'data-testid': testID, 'aria-label': accessibilityLabel, disabled: !!disabled, onClick: () => !disabled && onPress?.() },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: React.Ref<unknown>) => {
      if (ref && typeof ref === 'object') (ref as { current: unknown }).current = { scrollTo: () => {} };
      return React.createElement('div', null, children);
    }),
    Modal: ({ children, visible }: { children?: React.ReactNode; visible?: boolean }) =>
      visible ? React.createElement('div', null, children) : null,
    Image: () => null,
    ActivityIndicator: () => null,
    Switch: () => null,
    TouchableOpacity: ({ children }: { children?: React.ReactNode }) => React.createElement('button', null, children),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Animated: {
      View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) => React.createElement('div', { 'data-testid': testID }, children),
      Value: class { v: number; constructor(val: number) { this.v = val; } },
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
    },
  };
});
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ ...mockWin, scale: 2, fontScale: 1 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): unknown => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minPointers: () => chain(),
    averageTouches: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    numberOfTaps: () => chain(),
    onBegin: () => chain(),
    onTouchesDown: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => ({}), Exclusive: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const { View, Text, ScrollView, Image } = require('react-native');
  return {
    __esModule: true,
    default: {
      View,
      Text,
      ScrollView,
      Image,
      createAnimatedComponent: (c: unknown) => c,
    },
    View,
    Text,
    useSharedValue: (init: unknown) => ({ value: init }),
    useAnimatedStyle: (fn: () => object) => {
      try { return fn(); } catch { return {}; }
    },
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withSpring: (v: unknown) => v,
    withTiming: (v: unknown, _cfg?: unknown, cb?: (done: boolean) => void) => {
      if (cb) cb(true);
      return v;
    },
    withDelay: (_d: number, v: unknown) => v,
    withSequence: (...vs: unknown[]) => vs[vs.length - 1],
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    Easing: {
      out: (f: unknown) => f,
      in: (f: unknown) => f,
      inOut: (f: unknown) => f,
      bezier: () => (x: number) => x,
      cubic: (x: number) => x,
      linear: (x: number) => x,
    },
    interpolate: (x: number) => x,
    Extrapolation: { CLAMP: 'clamp' },
    cancelAnimation: () => {},
    ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
    createAnimatedComponent: (c: unknown) => c,
    defaultProps: undefined,
  };
});
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => {
  const React = require('react');
  return {
    SymbolView: ({ tintColor }: { tintColor?: string }) => React.createElement('span', { 'data-stroke': tintColor }),
  };
});
jest.mock('../src/components/BoardSlateSurface', () => ({ BoardSlateSurface: () => null }));
jest.mock('../src/components/BoardDotGrid', () => ({ BoardDotGrid: () => null }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {} } }));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-haptics', () => ({}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Defs: box,
    Ellipse: shape,
    G: box,
    Line: shape,
    Path: shape,
    Polygon: shape,
    Polyline: shape,
    RadialGradient: box,
    Rect: shape,
    Stop: shape,
  };
});

const repoRoot = join(__dirname, '..');
const readSrc = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

function mount(node: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });

  return {
    container,
    rerender(next: React.ReactElement) {
      act(() => {
        root.render(next);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

function makeReaderProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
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
    },
    pages: [
      { index: 0, pageNum: 1, source: null, label: '1' },
      { index: 1, pageNum: 2, source: null, label: '2' },
      { index: 2, pageNum: 3, source: null, label: '3' },
    ],
    currentIndex: 0,
    onChangeIndex: jest.fn(),
    openedCount: 3,
    totalCount: 3,
    layout: 'orig',
    onChangeLayout: jest.fn(),
    penOpen: false,
    onTogglePenBar: jest.fn(),
    fingerWriting: false,
    strokesByKey: {},
    onClearPage: jest.fn(),
    ...overrides,
  } as ReaderViewProps;
}

describe('Reader Audit P1 Fixes', () => {
  test('R-09 & 移除跨页: bookViewOpen/BookView/BookTransition 已清除，旧 readingLayout 持久化值回落 orig', () => {
    const app = new AppState();
    app.showDemoMode = true;
    expect(app.readingLayout).toBe('orig');
    expect('bookViewOpen' in app).toBe(false);
    expect('bookMorphProgress' in app).toBe(false);

    const appStateSrc = readSrc('src/data/appState.ts');
    expect(appStateSrc).not.toContain('bookViewOpen');
    expect(appStateSrc).not.toContain('setBookViewOpen');
    expect(appStateSrc).not.toContain('bookMorphProgress');
    // 旧持久化值回落单页 'orig'
    expect(appStateSrc).toMatch(/readingLayout === 'spread'\)\s*\{\s*this\.readingLayout = readingLayout;\s*\}\s*else\s*\{\s*this\.readingLayout = 'orig';/);

    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).not.toContain('import { BookView }');
    expect(readerSrc).not.toContain('<BookView');
    expect(readerSrc).not.toContain('BookTransition');
    expect(readerSrc).not.toContain('enterBookView');
    expect(readerSrc).not.toContain('__tabletBookDebug');
    expect(readerSrc).toContain('stagePinchGesture');
    expect(readerSrc).toContain('stageDoubleTapGesture');

    const readerViewSrc = readSrc('src/v2-pages/ReaderView.tsx');
    expect(readerViewSrc).not.toContain("if (e.scale < 0.8 && p.layout !== 'two')");
  });

  test('R-01: closing personalBoard in ReaderView does NOT auto-restore spread (two) layout', () => {
    mockWin = { width: 1180, height: 820 };
    const onChangeLayout = jest.fn();
    const boardBase = {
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
    };

    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <ReaderView
          {...makeReaderProps({
            layout: 'two',
            onChangeLayout,
            personalBoard: { ...boardBase, open: false },
          })}
        />
      </V2Provider>,
    );

    try {
      view.rerender(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              layout: 'two',
              onChangeLayout,
              personalBoard: { ...boardBase, open: true },
            })}
          />
        </V2Provider>,
      );
      expect(onChangeLayout).toHaveBeenCalledWith('orig');
      onChangeLayout.mockClear();

      view.rerender(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderProps({
              layout: 'orig',
              onChangeLayout,
              personalBoard: { ...boardBase, open: false },
            })}
          />
        </V2Provider>,
      );
      expect(onChangeLayout).not.toHaveBeenCalledWith('two');
    } finally {
      view.unmount();
    }
  });

  test('R-01 / R-06 / R-07 / R-11: ReaderScreen fullscreen split handoff, opaque dark capsule, 3s fade, close button, and totalPages denominator', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).toContain('restoreSplitOnCloseRef.current = true;');
    expect(readerSrc).toContain('app.setPersonalBoardOpen?.(false);');
    expect(readerSrc).toContain('app.setPersonalBoardOpen?.(true);');
    expect(readerSrc).toContain('if (fromSplit && !fingerActive)');
    expect(readerSrc).toContain('testID="fs-top-capsule"');
    expect(readerSrc).toContain("backgroundColor: 'rgba(18, 18, 22, 0.90)'");
    expect(readerSrc).toContain('}, 3000);');
    expect(readerSrc).not.toContain('{fingerActive || sealed || boardOpen ? (');
    expect(readerSrc).toContain('第 {page} / {totalPages} 页');
  });

  test('R-03 / R-04: 单页 JS 回落全屏 & Swift 翻页均保持放大倍数不弹回', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).toMatch(/if \(scale\.value > 1\.05\) \{\s*runOnJS\(toggleControls\)\(\);\s*return;\s*\}/);
    expect(readerSrc).toContain('const curScale = savedScale.value > 1.05 ? savedScale.value : 1;');

    const swiftSrc = readSrc('modules/localdm-pencil-kit/ios/LocalDmPencilKitModule.swift');
    expect(swiftSrc).toContain('var preservedZoomScale: CGFloat = 1.0');
    expect(swiftSrc).toContain('scrollView.contentOffset = .zero');
    expect(swiftSrc).toContain('let savedZoom = zoomEnabled && scrollView.zoomScale > 1.01');
  });

  test('R-05: portrait manual/truth tab sits below top bar row without overlap', () => {
    mockWin = { width: 768, height: 1024 };
    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <ReaderView
          {...makeReaderProps({
            section: 'manual',
            hasTruth: true,
            manualTab: 'manual',
            onChangeManualTab: jest.fn(),
          })}
        />
      </V2Provider>,
    );
    try {
      const tab = view.container.querySelector('[data-testid="manual-sub-tab-manual"]');
      expect(tab).not.toBeNull();
      const wrapStyle = (tab?.parentElement?.parentElement as HTMLElement | null)?.style;
      expect(parseFloat(wrapStyle?.top || '0')).toBeGreaterThanOrEqual(70);
    } finally {
      view.unmount();
    }
  });

  test('R-08: Frame banner respects bannerRightOffset and PersonalBoardPanel aligns on top row', () => {
    mockWin = { width: 1180, height: 820 };
    const view = mount(
      <V2Provider dark glass="regular" reduced>
        <Frame
          section="book"
          onSection={jest.fn()}
          fresh={[]}
          seat={{ name: '角色A', avatar: null, admin: false }}
          onSeat={jest.fn()}
          onDevices={jest.fn()}
          phase={{ number: 1, name: '第一幕' }}
          onPhase={jest.fn()}
          network="online"
          onReconnect={jest.fn()}
          onSettings={jest.fn()}
          bannerRightOffset={590}
        >
          <div />
        </Frame>
      </V2Provider>,
    );
    try {
      const banner = view.container.querySelector('[data-testid="frame-banner"]') as HTMLElement | null;
      expect(banner).not.toBeNull();
      expect(parseFloat(banner?.style.right || '0')).toBeGreaterThanOrEqual(590);
    } finally {
      view.unmount();
    }

    const panelSrc = readSrc('src/components/PersonalBoardPanel.tsx');
    expect(panelSrc).toContain('const topBarOffset = props.embeddedInReader ? dt + 4 : dt;');
    const readerViewSrc = readSrc('src/v2-pages/ReaderView.tsx');
    expect(readerViewSrc).toContain('bannerRightOffset={splitLandscape && personalBoardOpen ? personalBoardWidth : 0}');
  });
});
