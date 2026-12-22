import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState } from '../src/data/appState';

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

describe('Reader Audit P1 Fixes', () => {
  test('R-09 & 移除跨页: bookViewOpen/BookView/BookTransition 已清除，旧 readingLayout 持久化值支持回落 orig', () => {
    const app = new AppState();
    app.showDemoMode = true;
    expect(app.readingLayout).toBe('orig');
    expect('bookViewOpen' in app).toBe(false);
    expect('bookMorphProgress' in app).toBe(false);

    const appStateSrc = readSrc('src/data/appState.ts');
    expect(appStateSrc).not.toContain('bookViewOpen');
    expect(appStateSrc).not.toContain('setBookViewOpen');
    expect(appStateSrc).not.toContain('bookMorphProgress');
    expect(appStateSrc).toContain("this.readingLayout = 'orig'");

    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).not.toContain('import { BookView }');
    expect(readerSrc).not.toContain('<BookView');
    expect(readerSrc).not.toContain('BookTransition');
    expect(readerSrc).not.toContain('enterBookView');
    expect(readerSrc).not.toContain('__tabletBookDebug');
    expect(readerSrc).not.toContain('stagePinchGesture');
    expect(readerSrc).not.toContain('stageDoubleTapGesture');
  });

  test('R-01 / R-06 / R-07 / R-11: v3 ReaderPage + ReaderPort 取代旧全屏浮层，无旧顶栏胶囊且保留放大内画笔/截屏/书签工具', () => {
    const readerSrc = readSrc('src/screens/ReaderScreen.tsx');
    expect(readerSrc).not.toContain('testID="fs-top-capsule"');
    expect(readerSrc).not.toContain('{fingerActive || sealed || boardOpen ? (');

    const v3ReaderPageSrc = readSrc('src/v3/ReaderPage.tsx');
    expect(v3ReaderPageSrc).toContain("testID: 'zoom-pen'");
    expect(v3ReaderPageSrc).toContain("testID: 'zoom-crop'");
    expect(v3ReaderPageSrc).toContain("testID: 'zoom-mark'");

    const portSrc = readSrc('src/screens/ReaderPort.tsx');
    expect(portSrc).toContain('ReaderPage');
  });

  test('R-03 / R-04: v3 Zoom 缩放平移手势与 Swift PencilKit 均保持缩放契约', () => {
    const v3ReaderSrc = readSrc('src/v3/Reader.tsx');
    expect(v3ReaderSrc).toContain('Gesture.Pinch()');
    expect(v3ReaderSrc).toContain('Gesture.Pan()');

    const swiftSrc = readSrc('modules/localdm-pencil-kit/ios/LocalDmPencilKitModule.swift');
    expect(swiftSrc).toContain('var preservedZoomScale: CGFloat = 1.0');
    expect(swiftSrc).toContain('scrollView.contentOffset = .zero');
    expect(swiftSrc).toContain('let savedZoom = zoomEnabled && scrollView.zoomScale > 1.01');
  });
});
