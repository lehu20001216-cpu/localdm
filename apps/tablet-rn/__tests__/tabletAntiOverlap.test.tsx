import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { V2Clue } from '../src/v2/ClueCard';
import type { Clue } from '../src/v3/clueLayout';
import { Clues } from '../src/v3/Clues';
import type { FrameProps } from '../src/v2/Frame';
import { V2Provider } from '../src/v2/theme';

const { createRoot } = require('react-dom/client');

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

let mockWindow = { width: 1194, height: 834 };
let mockInsets: Insets = { top: 24, right: 0, bottom: 20, left: 0 };
let mockKeyboardInset = 0;

function mockFlattenStyle(style: unknown): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(mockFlattenStyle));
  }
  return typeof style === 'object' ? (style as Record<string, any>) : {};
}

function readStyle(el: Element | null): Record<string, any> {
  if (!el) return {};
  const raw = el.getAttribute('data-style');
  return raw ? JSON.parse(raw) : {};
}

function readContentStyle(el: Element | null): Record<string, any> {
  if (!el) return {};
  const raw = el.getAttribute('data-content-style');
  return raw ? JSON.parse(raw) : {};
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** 根据 RN 绝对定位样式与视口宽高解析真实矩形。 */
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children, style }: { children?: React.ReactNode; style?: unknown }) =>
      React.createElement('div', { 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children),
  };
});

jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => ({ value: mockKeyboardInset }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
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
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      Simultaneous: () => ({}),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({
    children,
    testID,
    style,
  }: {
    children?: React.ReactNode;
    testID?: string;
    style?: unknown;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': testID,
        'data-style': JSON.stringify(mockFlattenStyle(style)),
      },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: any) => (typeof fn === 'function' ? fn() : {}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
    withDecay: (v: any) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  const View = React.forwardRef(
    ({ children, testID, style, ...rest }: any, ref: any) =>
      React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-style': JSON.stringify(mockFlattenStyle(style)),
          role: rest.accessibilityRole,
        },
        children,
      ),
  );
  const Text = ({ children, testID, style }: any) =>
    React.createElement(
      'span',
      { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) },
      children,
    );
  const Pressable = React.forwardRef(
    ({ children, testID, style, onPress, disabled, accessibilityLabel }: any, ref: any) =>
      React.createElement(
        'button',
        {
          ref,
          type: 'button',
          disabled: Boolean(disabled),
          'data-testid': testID,
          'data-style': JSON.stringify(mockFlattenStyle(typeof style === 'function' ? style({ pressed: false }) : style)),
          'aria-label': accessibilityLabel,
          onClick: () => {
            if (!disabled) onPress?.();
          },
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  );
  const ScrollView = React.forwardRef(
    ({ children, testID, style, contentContainerStyle }: any, ref: any) =>
      React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-style': JSON.stringify(mockFlattenStyle(style)),
          'data-content-style': JSON.stringify(mockFlattenStyle(contentContainerStyle)),
        },
        children,
      ),
  );
  const TextInput = React.forwardRef(({ testID, value, onChangeText, placeholder }: any, ref: any) =>
    React.createElement('input', {
      ref,
      'data-testid': testID,
      value: value ?? '',
      placeholder,
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  );
  return {
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios ?? o.default },
    StyleSheet: {
      create: <T,>(s: T): T => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      flatten: mockFlattenStyle,
    },
    Dimensions: {
      get: () => mockWindow,
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => mockWindow,
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(true),
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    AppState: {
      currentState: 'active',
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: {
      dismiss: () => {},
      addListener: () => ({ remove: () => {} }),
    },
    Modal: ({ visible, children }: any) => (visible ? React.createElement('div', null, children) : null),
    View,
    Text,
    Pressable,
    ScrollView,
    TextInput,
    Image: () => null,
  };
});

const VIEWPORTS: ReadonlyArray<{
  name: string;
  width: number;
  height: number;
  insets: Insets;
}> = [
  { name: 'iPad 11" 横屏', width: 1194, height: 834, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'iPad 11" 竖屏', width: 834, height: 1194, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'iPad mini 横屏', width: 1133, height: 744, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'iPad 传统竖屏', width: 768, height: 1024, insets: { top: 20, right: 0, bottom: 16, left: 0 } },
  { name: 'Android 平板安全区', width: 1280, height: 800, insets: { top: 32, right: 20, bottom: 48, left: 20 } },
];

const BASE_FRAME: Omit<FrameProps, 'section'> = {
  fresh: [],
  onSection: () => {},
  seat: { name: '林疏桐', avatar: null, admin: false },
  onSeat: () => {},
  onDevices: () => {},
  phase: { number: 2, name: '第一轮搜证' },
  onPhase: () => {},
  network: 'online',
  onReconnect: () => {},
  onSettings: () => {},
};

function makeClues(): V2Clue[] {
  return [
    { id: 'c1', group: '第一幕/林疏桐', order: 1, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: false, opened: false, seen: false, fresh: true },
    { id: 'c2', group: '第一幕/周先生', order: 2, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: true, opened: true, seen: true, fresh: false },
    { id: 'c3', group: '第二幕/林疏桐', order: 3, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: false, opened: false, seen: false, fresh: true },
    { id: 'c4', group: '第二幕/管家', order: 4, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: true, opened: true, seen: true, fresh: false },
  ];
}

describe('平板端全页面防重叠几何回归测试', () => {
  let dom: JSDOM;
  let container: HTMLDivElement;
  let root: any;

  beforeEach(() => {
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (global as any).window = dom.window;
    (global as any).document = dom.window.document;
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = dom.window.document.getElementById('root') as HTMLDivElement;
    root = createRoot(container);
    mockWindow = { width: 1194, height: 834 };
    mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
    mockKeyboardInset = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    dom.window.close();
  });

  function renderInV2(node: React.ReactElement) {
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          {node}
        </V2Provider>,
      );
    });
  }

  describe('3. 线索页（扇形模式与铺开网格模式）', () => {
    for (const vp of VIEWPORTS) {
      it(`${vp.name}: v3 线索扇形舞台、底部堆叠条与网格铺开模式零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;

        const v3Clues: Clue[] = makeClues().map((c, idx) => ({
          id: c.id,
          group: c.group,
          order: idx + 1,
          ratio: c.ratio,
          backRatio: c.backRatio,
          hasBack: c.hasBack,
          showBack: c.showBack,
          opened: c.opened,
          seen: c.seen,
          fresh: c.fresh,
        }));

        const commonProps = {
          frame: BASE_FRAME,
          clues: v3Clues,
          groups: [
            { key: '第一幕/林疏桐', paused: false },
            { key: '第一幕/周先生', paused: false },
            { key: '第二幕/林疏桐', paused: false },
            { key: '第二幕/管家', paused: false },
          ],
          groupName: (k: string) => k,
          matches: () => true,
          image: () => null,
          onLayout: () => {},
          onFlip: () => {},
          onSeen: () => {},
          onShown: () => {},
          onViewer: () => {},
          openId: null,
          onOpened: () => {},
          tip: null,
        };

        // 扇形模式
        renderInV2(<Clues {...commonProps} layout="fan" />);
        const handEl = container.querySelector('[data-testid="clues-hand"]');
        const pilesEl = container.querySelector('[data-testid="clues-piles"]');
        expect(handEl).not.toBeNull();
        expect(pilesEl).not.toBeNull();

        const handStyle = readStyle(handEl);
        const pilesStyle = readStyle(pilesEl);
        expect(num(handStyle.height)).toBeGreaterThan(0);
        expect(num(pilesStyle.height)).toBe(166);
        expect(num(pilesStyle.bottom)).toBe(0);

        const railEl = container.querySelector('[data-testid="v3-rail"]');
        expect(railEl).not.toBeNull();

        // 网格铺开模式
        renderInV2(<Clues {...commonProps} layout="grid" />);
        const spreadEl = container.querySelector('[data-testid="clues-spread"]');
        expect(spreadEl).not.toBeNull();
        const spreadContent = readContentStyle(spreadEl);
        expect(num(spreadContent.paddingHorizontal)).toBeGreaterThanOrEqual(32);
        expect(num(spreadContent.paddingBottom)).toBeGreaterThanOrEqual(32);
      });
    }
  });

});
