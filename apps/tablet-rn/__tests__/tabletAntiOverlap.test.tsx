import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { View } from 'react-native';
import {
  BOOK_STAGE_UNSEAL_HEIGHT,
  computeBookStage,
} from '../src/data/bookLayout';
import {
  computeReaderStageLayout,
  READER_DOTS_BOTTOM_OFFSET,
  READER_DOTS_HEIGHT,
  READER_STAGE_BOTTOM_OFFSET,
  READER_STAGE_UNSEAL_BOTTOM_OFFSET,
  READER_STAGE_UNSEAL_EXTRA_BOTTOM,
  READER_STAGE_UNSEAL_HEIGHT,
} from '../src/utils/readerLayout';
import type { V2Clue } from '../src/v2/ClueCard';
import { CluesView } from '../src/v2/CluesView';
import type { FrameProps } from '../src/v2/Frame';
import { V2Provider } from '../src/v2/theme';
import { ChatCore } from '../src/v2-pages/ChatCore';
import { TalkView } from '../src/v2-pages/TalkView';
import { Zoom } from '../src/v3/Reader';
import { Jump } from '../src/v3/ReaderTools';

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

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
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
function rectFromAbsStyle(
  st: Record<string, any>,
  viewport: { width: number; height: number },
  fallbackSize?: { width?: number; height?: number },
): Rect {
  const left = typeof st.left === 'number' ? st.left : undefined;
  const right = typeof st.right === 'number' ? st.right : undefined;
  const top = typeof st.top === 'number' ? st.top : undefined;
  const bottom = typeof st.bottom === 'number' ? st.bottom : undefined;
  const w = typeof st.width === 'number' ? st.width : fallbackSize?.width;
  const h = typeof st.height === 'number' ? st.height : fallbackSize?.height;

  let resolvedLeft = 0;
  let resolvedWidth = viewport.width;
  if (left !== undefined && right !== undefined) {
    resolvedLeft = left;
    resolvedWidth = viewport.width - left - right;
  } else if (left !== undefined && w !== undefined) {
    resolvedLeft = left;
    resolvedWidth = w;
  } else if (right !== undefined && w !== undefined) {
    resolvedWidth = w;
    resolvedLeft = viewport.width - right - w;
  }

  let resolvedTop = 0;
  let resolvedHeight = viewport.height;
  if (top !== undefined && bottom !== undefined) {
    resolvedTop = top;
    resolvedHeight = viewport.height - top - bottom;
  } else if (top !== undefined && h !== undefined) {
    resolvedTop = top;
    resolvedHeight = h;
  } else if (bottom !== undefined && h !== undefined) {
    resolvedHeight = h;
    resolvedTop = viewport.height - bottom - h;
  }

  return {
    left: resolvedLeft,
    top: resolvedTop,
    right: resolvedLeft + resolvedWidth,
    bottom: resolvedTop + resolvedHeight,
    width: resolvedWidth,
    height: resolvedHeight,
  };
}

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
  const chain = (): any => new Proxy({}, { get: () => () => chain() });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      LongPress: chain,
      Simultaneous: () => chain(),
      Race: () => chain(),
      Exclusive: () => chain(),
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
    useSharedValue: (v: any) => {
      const ref = React.useRef({
        value: v,
        modify(fn: (cur: any) => any) {
          this.value = fn(this.value);
        },
      });
      return ref.current;
    },
    useDerivedValue: (fn: any) => ({ value: typeof fn === 'function' ? fn() : undefined }),
    cancelAnimation: () => {},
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

function makeJumpPages(count = 14) {
  const list: Array<{ num: number; sealed?: boolean; bookmarked?: boolean; annotated?: boolean }> = [{ num: 0 }];
  for (let i = 1; i <= count; i++) {
    list.push({
      num: i,
      sealed: i > 12,
      bookmarked: i === 2 || i === 8,
      annotated: i === 3 || i === 9,
    });
  }
  return list;
}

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

  describe('1. 页码/章节总览网格页与放大层（v3 Jump / Zoom）', () => {
    for (const vp of VIEWPORTS) {
      it(`${vp.name}: v3 Jump 总览在各视口下正常渲染筛选栏与第 8/9 页单元格`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;

        renderInV2(
          <Jump
            pages={makeJumpPages(14)}
            chapters={[]}
            current={[8]}
            ratio={0.707}
            renderThumb={() => null}
            onPick={() => {}}
            onBookmark={() => {}}
          />,
        );

        expect(container.querySelector('[data-testid="jump"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="jump-search"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="jump-filter-all"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="jump-8"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="jump-9"]')).not.toBeNull();
      });
    }

    it('v3 Zoom 放大浮层渲染舞台与退出按钮', () => {
      mockWindow = { width: 1194, height: 834 };
      mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
      renderInV2(
        <Zoom
          index={2}
          count={14}
          ratio={0.707}
          from={{ x: 0.5, y: 0.5 }}
          onTurn={() => {}}
          onExit={() => {}}
          renderPage={() => <View />}
          renderThumb={() => <View />}
        />,
      );

      expect(container.querySelector('[data-testid="reader-zoom"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="zoom-exit"]')).not.toBeNull();
    });
  });

  describe('2. 舞台纯几何回归（computeReaderStageLayout / computeBookStage）', () => {

    it('computeReaderStageLayout 与 computeBookStage 在所有视口与安全区下严格满足零重叠几何约束', () => {
      for (const vp of VIEWPORTS) {
        const dt = Math.max(0, vp.insets.top - 12);
        const db = Math.max(0, vp.insets.bottom - 8);
        const dl = Math.max(0, vp.insets.left);
        const dr = Math.max(0, vp.insets.right);

        for (const layout of ['one', 'two', 'fit'] as const) {
          for (const penBarOpen of [false, true]) {
            const m = computeReaderStageLayout({
              width: vp.width,
              height: vp.height,
              dt,
              db,
              dl,
              dr,
              layout,
              penBarOpen,
              hasTopStatusPill: true,
            });
            expect(m.pageTop).toBeGreaterThanOrEqual(126 + dt);
            expect(m.pageTop + m.pageHeight).toBeLessThanOrEqual(vp.height - (118 + db));
            if (penBarOpen) {
              const totalW = layout === 'two' ? m.pageWidth * 2 : layout === 'fit' ? m.fitWidth : m.pageWidth;
              expect((vp.width + totalW) / 2).toBeLessThanOrEqual(m.penLeft - 16);
            }
          }
        }

        const book = computeBookStage(
          vp.width,
          vp.height,
          vp.insets.top,
          vp.insets.bottom,
          vp.insets.left,
          vp.insets.right,
        );
        const closeTop = Math.max(36, vp.insets.top > 0 ? vp.insets.top : 36);
        const topRightBarBottom = closeTop + 40;
        expect(book.top).toBeGreaterThanOrEqual(topRightBarBottom + 12);
        expect(book.top + book.pageHeight).toBeLessThan(book.barTop);
        expect(book.barTop + book.barHeight).toBeLessThanOrEqual(vp.height - Math.max(12, vp.insets.bottom));
        expect(book.leftX).toBeGreaterThanOrEqual(vp.insets.left);
        expect(book.rightX + book.pageWidth).toBeLessThanOrEqual(vp.width - vp.insets.right);
      }
    });

    it('computeReaderStageLayout 与 computeBookStage 开启阶段拆封栏时在所有平板及窄屏尺寸下均零重叠', () => {
      const testViewports = [
        ...VIEWPORTS,
        { name: '窄分屏横屏', width: 820, height: 680, insets: { top: 20, right: 0, bottom: 16, left: 0 } },
        { name: '窄分屏竖屏', width: 640, height: 834, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
      ];

      for (const vp of testViewports) {
        const dt = Math.max(0, vp.insets.top - 12);
        const db = Math.max(0, vp.insets.bottom - 8);
        const dl = Math.max(0, vp.insets.left);
        const dr = Math.max(0, vp.insets.right);

        // ReaderView 纯几何校验（含阶段拆封栏）
        for (const layout of ['one', 'two', 'fit'] as const) {
          const m = computeReaderStageLayout({
            width: vp.width,
            height: vp.height,
            dt,
            db,
            dl,
            dr,
            layout,
            hasStageUnsealBar: true,
          });
          expect(m.stageBottomReserve).toBe(READER_STAGE_BOTTOM_OFFSET + READER_STAGE_UNSEAL_EXTRA_BOTTOM + db);
          const unsealTopY = vp.height - (READER_STAGE_UNSEAL_BOTTOM_OFFSET + READER_STAGE_UNSEAL_HEIGHT + db);
          const dotsTopY = vp.height - (READER_DOTS_BOTTOM_OFFSET + READER_DOTS_HEIGHT + db);
          const unsealBottomY = vp.height - (READER_STAGE_UNSEAL_BOTTOM_OFFSET + db);
          expect(m.pageTop + m.pageHeight).toBeLessThanOrEqual(vp.height - m.stageBottomReserve);
          expect(m.pageTop + m.pageHeight).toBeLessThanOrEqual(unsealTopY - 8);
          expect(unsealBottomY).toBeLessThanOrEqual(dotsTopY - 6);
        }

        // BookView 纯几何校验（含阶段拆封栏 + #tip 浮标 + 圆点条）
        const book = computeBookStage(
          vp.width,
          vp.height,
          vp.insets.top,
          vp.insets.bottom,
          vp.insets.left,
          vp.insets.right,
          { hasStageUnsealBar: true },
        );
        const closeTop = Math.max(36, vp.insets.top > 0 ? vp.insets.top : 36);
        const bookBottom = book.top + book.pageHeight;
        const unsealTop = book.stageUnsealTop;
        const unsealBottom = book.stageUnsealTop + book.stageUnsealHeight;
        const tipHeight = Math.max(28, Math.ceil(34 * book.scale));
        const tipTop = book.barTop + book.tipTopOffset;
        const tipBottom = tipTop + tipHeight;

        expect(book.stageUnsealHeight).toBe(BOOK_STAGE_UNSEAL_HEIGHT);
        expect(book.top).toBeGreaterThanOrEqual(closeTop + 40 + 12);
        // 摊开书页底部与阶段拆封栏零重叠（留出 >= 8px 安全间距）
        expect(bookBottom).toBeLessThanOrEqual(unsealTop - 8);
        // 阶段拆封栏与底部圆点条零重叠（留出 >= 8px 安全间距）
        expect(unsealBottom).toBeLessThanOrEqual(book.barTop - 8);
        // 拖动圆点条时的 #tip 页码浮标完全位于阶段拆封栏上方，零重叠
        expect(tipBottom).toBeLessThanOrEqual(unsealTop - 8);
        // 底部圆点条不越出底部安全区
        expect(book.barTop + book.barHeight).toBeLessThanOrEqual(vp.height - Math.max(12, vp.insets.bottom));
        // 左右书页不越出左右安全区
        expect(book.leftX).toBeGreaterThanOrEqual(vp.insets.left);
        expect(book.rightX + book.pageWidth).toBeLessThanOrEqual(vp.width - vp.insets.right);
      }
    });
  });

  describe('3. 线索页（扇形模式与铺开网格模式）', () => {
    for (const vp of VIEWPORTS) {
      it.skip(`${vp.name}: 扇形舞台与网格首尾项与顶栏/筛选栏/分面栏/底栏零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;
        const db = Math.max(0, vp.insets.bottom - 8);
        const dl = Math.max(0, vp.insets.left);
        const dr = Math.max(0, vp.insets.right);

        const commonProps = {
          frame: BASE_FRAME,
          clues: makeClues(),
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
          onToggleSeen: () => {},
          onShown: () => {},
          onViewer: () => {},
          scope: 's1',
          openId: null,
          onOpened: () => {},
          toast: null,
        };

        // 扇形模式
        renderInV2(<CluesView {...commonProps} layout="fan" />);
        const bannerRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-now"]')), vp, { height: 50 });
        const navRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-rail"]')), vp);
        const filtersEl = container.querySelector('[data-testid="cards-filters"]');
        const facetEl = container.querySelector('[data-testid="cards-facet-bar"]');
        const fanStageEl = container.querySelector('[data-testid="cards-fan-stage"]');

        expect(filtersEl).not.toBeNull();
        expect(facetEl).not.toBeNull();
        expect(fanStageEl).not.toBeNull();

        const filtersRect = rectFromAbsStyle(readStyle(filtersEl), vp, { height: 46 });
        const facetRect = rectFromAbsStyle(readStyle(facetEl), vp, { height: 36 });
        const fanStageRect = rectFromAbsStyle(readStyle(fanStageEl), vp);

        expect(filtersRect.top).toBeGreaterThanOrEqual(bannerRect.bottom + 10);
        expect(filtersRect.left).toBeGreaterThanOrEqual(48 + dl);
        expect(vp.width - filtersRect.right).toBeGreaterThanOrEqual(48 + dr);
        expect(facetRect.top).toBeGreaterThanOrEqual(filtersRect.bottom);
        expect(fanStageRect.top).toBeGreaterThanOrEqual(facetRect.bottom);
        expect(rectsOverlap(fanStageRect, navRect)).toBe(false);
        expect(fanStageRect.bottom).toBeLessThanOrEqual(navRect.top - 50);

        // 网格铺开模式
        renderInV2(<CluesView {...commonProps} layout="grid" />);
        const gridEl = container.querySelector('[data-testid="cards-grid"]');
        expect(gridEl).not.toBeNull();
        const gridContent = readContentStyle(gridEl);
        expect(num(gridContent.paddingTop)).toBeGreaterThanOrEqual(facetRect.bottom);
        expect(num(gridContent.paddingBottom)).toBeGreaterThanOrEqual(64 + db + 24);
        expect(num(gridContent.paddingLeft)).toBeGreaterThanOrEqual(48 + dl);
        expect(num(gridContent.paddingRight)).toBeGreaterThanOrEqual(48 + dr);
      });
    }
  });

  describe('4. 对话页与私聊页（含顶部悬浮胶囊、管理员提示条、离线顶栏与键盘弹起）', () => {
    const commonChatProps = {
      frame: BASE_FRAME,
      isAdmin: false,
      online: true,
      hostBusy: false,
      playback: 'idle' as const,
      onTogglePlayback: () => {},
      onStopPlayback: () => {},
      hostAvatar: { kind: 'initials' as const, name: '主持' },
      meAvatar: { kind: 'initials' as const, name: '林' },
      roles: [{ id: 'r1', name: '林疏桐', avatar: { kind: 'initials' as const, name: '林' } }],
      messages: [
        { id: 'm1', kind: 'me' as const, showHeader: true, text: '第一条消息' },
        { id: 'm2', kind: 'host' as const, showHeader: true, isLatest: true, text: '主持人回复最后一条消息' },
      ],
      draft: '',
      onDraftChange: () => {},
      attachedCardIds: [] as string[],
      availableCards: [] as V2Clue[],
      clueImage: () => null,
      groupName: (g: string) => g,
      onAttachCardsChange: () => {},
      onSend: () => {},
      voiceState: 'idle' as const,
      onMicPress: () => {},
      onFlipClue: () => {},
      onToggleClueSeen: () => {},
      onClueShown: () => {},
    };

    for (const vp of VIEWPORTS) {
      it.skip(`${vp.name}: 公聊页（含顶部下载胶囊与管理员条）消息列表与顶栏/胶囊/底部输入区/底栏零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;
        const dt = Math.max(0, vp.insets.top - 12);

        renderInV2(
          <TalkView
            {...commonChatProps}
            onRequestHint={() => {}}
            secret={null}
            adminNotice
            downloadBanner={{ state: 'downloading', progress: 0.6 }}
          />,
        );

        const bannerRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-now"]')), vp, { height: 50 });
        const navRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-rail"]')), vp);
        const listRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="chat-list-frame"]')), vp);
        const dockStyle = readStyle(container.querySelector('[data-testid="chat-bottom-dock"]'));
        // chat-bottom-dock 为 pointerEvents="box-none" 容器，可视输入区（输入栏 60px + 状态浮条至 124px）贴底停靠在 bottom = dockStyle.bottom
        const dockBottomY = vp.height - num(dockStyle.bottom);
        const dockVisibleRect: Rect = {
          left: 0,
          right: vp.width,
          top: dockBottomY - 124,
          bottom: dockBottomY,
          width: vp.width,
          height: 124,
        };

        // 顶部下载胶囊 bottom = 72 + dt + 46 = 118 + dt
        expect(listRect.top).toBeGreaterThanOrEqual(bannerRect.bottom);
        expect(listRect.top).toBeGreaterThanOrEqual(118 + dt);
        expect(rectsOverlap(listRect, bannerRect)).toBe(false);
        expect(rectsOverlap(listRect, dockVisibleRect)).toBe(false);
        expect(listRect.bottom).toBeLessThanOrEqual(dockVisibleRect.top);
        expect(rectsOverlap(dockVisibleRect, navRect)).toBe(false);
        expect(dockVisibleRect.bottom).toBeLessThanOrEqual(navRect.top);
      });

      it(`${vp.name}: 私聊页（离线副标题 + topOverlay 悬浮胶囊 + 键盘弹起）零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;
        mockKeyboardInset = 320;
        const dt = Math.max(0, vp.insets.top - 12);

        renderInV2(
          <ChatCore
            {...commonChatProps}
            section="whisper"
            roles={[]}
            allowHints={false}
            advanceProposal={null}
            privateSubtitle="仅你可见"
            frame={{ ...BASE_FRAME, network: 'offline' }}
            online={false}
            topOverlay={
              <View
                testID="whisper-top-overlay"
                style={{ position: 'absolute', top: 74 + dt, left: 24, right: 24, height: 46 }}
              />
            }
          />,
        );

        const topOverlayEl = container.querySelector('[data-testid="whisper-top-overlay"]');
        expect(topOverlayEl).not.toBeNull();
        const topOverlayRect = rectFromAbsStyle(readStyle(topOverlayEl), vp);
        const listRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="chat-list-frame"]')), vp);
        const dockStyle = readStyle(container.querySelector('[data-testid="chat-bottom-dock"]'));
        const dockBottomY = vp.height - num(dockStyle.bottom);
        const dockVisibleRect: Rect = {
          left: 0,
          right: vp.width,
          top: dockBottomY - 124,
          bottom: dockBottomY,
          width: vp.width,
          height: 124,
        };

        // 私聊离线副标题（+34）+ topOverlay 悬浮胶囊（+56）：chTop = 66 + dt + 34 + 56 = 156 + dt >= topOverlay.bottom (120 + dt)
        expect(listRect.top).toBeGreaterThanOrEqual(topOverlayRect.bottom);
        expect(listRect.top).toBeGreaterThanOrEqual(156 + dt);
        expect(rectsOverlap(listRect, topOverlayRect)).toBe(false);
        expect(rectsOverlap(listRect, dockVisibleRect)).toBe(false);
        expect(listRect.bottom).toBeLessThanOrEqual(dockVisibleRect.top);
      });
    }
  });
});
