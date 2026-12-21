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
import { PEN_COLORS } from '../src/v2-pages/PenToolbar';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';
import { TalkView } from '../src/v2-pages/TalkView';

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

function makePages(count = 14): ReaderPageItem[] {
  const list: ReaderPageItem[] = [{ index: 0, pageNum: 0, isCover: true, source: null }];
  for (let i = 1; i <= count; i++) {
    list.push({
      index: i,
      pageNum: i,
      source: null,
      bookmarked: i === 2 || i === 8,
      annotated: i === 3 || i === 9,
    });
  }
  return list;
}

function makeReaderProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: BASE_FRAME,
    pages: makePages(14),
    currentIndex: 1,
    onChangeIndex: () => {},
    openedPages: 12,
    layout: 'orig',
    onChangeLayout: () => {},
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: PEN_COLORS[0]!.color,
    penBarOpen: false,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    onTogglePenBar: () => {},
    onChangePenTool: () => {},
    onChangePenColor: () => {},
    onCommitStroke: () => {},
    onEraseAt: () => {},
    onUndo: () => {},
    onRedo: () => {},
    onClearPage: () => {},
    ...overrides,
  };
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

  describe('1. 页码/章节总览网格页（ReaderView jump grid）', () => {
    for (const vp of VIEWPORTS) {
      it(`${vp.name}: 顶栏筛选胶囊与关闭按钮位于正常 Flex 流中且与第 1 行网格零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;
        const dt = Math.max(0, vp.insets.top - 12);
        const db = Math.max(0, vp.insets.bottom - 8);
        const dl = Math.max(0, vp.insets.left);
        const dr = Math.max(0, vp.insets.right);

        renderInV2(<ReaderView {...makeReaderProps({ jumpOpen: true, currentIndex: 8 })} />);

        const layoutEl = container.querySelector('[data-testid="reader-jump-layout"]');
        const headerEl = container.querySelector('[data-testid="reader-jump-header"]');
        const filterBarEl = container.querySelector('[data-testid="reader-jump-filter-bar"]');
        const closeBtnEl = container.querySelector('[data-testid="jump-close-btn"]');
        const scrollEl = container.querySelector('[data-testid="reader-jump-scroll"]');
        const firstRowEl = container.querySelector('[data-testid="reader-jump-row-0"]');
        const cell8El = container.querySelector('[data-testid="jump-cell-8"]');
        const cell9El = container.querySelector('[data-testid="jump-cell-9"]');

        expect(layoutEl).not.toBeNull();
        expect(headerEl).not.toBeNull();
        expect(filterBarEl).not.toBeNull();
        expect(closeBtnEl).not.toBeNull();
        expect(scrollEl).not.toBeNull();
        expect(firstRowEl).not.toBeNull();
        expect(cell8El).not.toBeNull();
        expect(cell9El).not.toBeNull();

        // 1) 顶栏和滚动区必须是纵向 Flex 容器的先后兄弟节点，而非 position: 'absolute' 浮在网格上方
        const layoutStyle = readStyle(layoutEl);
        const headerStyle = readStyle(headerEl);
        const scrollStyle = readStyle(scrollEl);
        const scrollContentStyle = readContentStyle(scrollEl);

        expect(layoutStyle.flex).toBe(1);
        expect(layoutStyle.flexDirection).toBe('column');
        expect(headerStyle.position).not.toBe('absolute');
        expect(headerEl!.parentElement).toBe(layoutEl);
        expect(scrollEl!.parentElement).toBe(layoutEl);
        expect(Array.from(layoutEl!.children).indexOf(headerEl!)).toBeLessThan(
          Array.from(layoutEl!.children).indexOf(scrollEl!),
        );
        expect(headerEl!.contains(filterBarEl!)).toBe(true);
        expect(headerEl!.contains(closeBtnEl!)).toBe(true);

        // 2) 滚动容器占满剩余高度并裁剪溢出，滚动到第 8、9 页时绝不会透出到顶栏下方
        expect(scrollStyle.flex).toBe(1);
        expect(scrollStyle.overflow).toBe('hidden');

        // 3) 直接校验顶栏与滚动内容的实际安全区 padding 数值
        expect(num(headerStyle.paddingTop)).toBeGreaterThanOrEqual(14 + dt);
        expect(num(headerStyle.paddingBottom)).toBeGreaterThanOrEqual(16);
        expect(num(headerStyle.paddingLeft)).toBeGreaterThanOrEqual(46 + dl);
        expect(num(headerStyle.paddingRight)).toBeGreaterThanOrEqual(46 + dr);
        expect(num(scrollContentStyle.paddingTop)).toBeGreaterThanOrEqual(8);
        expect(num(scrollContentStyle.paddingBottom)).toBeGreaterThanOrEqual(30 + db);
      });
    }

    it('跳页弹窗顶栏标题行（含一键拆封本阶段按钮）支持自动换行与垂直居中对齐，防止窄屏裁切', () => {
      mockWindow = { width: 768, height: 1024 };
      mockInsets = { top: 20, right: 0, bottom: 16, left: 0 };
      renderInV2(
        <ReaderView
          {...makeReaderProps({
            jumpOpen: true,
            currentIndex: 2,
            openedPages: 4,
            stageUnseal: {
              stageLabel: '第一幕',
              displayEndPage: 8,
              completed: false,
              hasNextStage: true,
              onUnsealStage: () => {},
            },
          })}
        />,
      );
      const titleRow = container.querySelector('[data-testid="reader-jump-title-row"]');
      const stageBtn = container.querySelector('[data-testid="jump-stage-unseal-btn"]');
      expect(titleRow).not.toBeNull();
      expect(stageBtn).not.toBeNull();
      const titleRowStyle = readStyle(titleRow);
      expect(titleRowStyle.flexWrap).toBe('wrap');
      expect(titleRowStyle.alignItems).toBe('center');
    });

    it('放大阅读浮层顶栏同样位于正常 Flex 流中且不遮挡放大页内容', () => {
      mockWindow = { width: 1194, height: 834 };
      mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
      renderInV2(<ReaderView {...makeReaderProps({ zoomIndex: 2 })} />);

      const zoomHeader = container.querySelector('[data-testid="reader-zoom-header"]');
      const zoomScroll = container.querySelector('[data-testid="reader-zoom-scroll"]');
      expect(zoomHeader).not.toBeNull();
      expect(zoomScroll).not.toBeNull();
      expect(readStyle(zoomHeader).position).not.toBe('absolute');
      expect(readStyle(zoomScroll).flex).toBe(1);
      expect(readStyle(zoomScroll).overflow).toBe('hidden');
      expect(zoomHeader!.parentElement).toBe(zoomScroll!.parentElement);
    });
  });

  describe('2. 角色本与手册阅读页（单页 / 双页 / 适宽 / 封面 / 侧边画笔栏 / 顶部状态胶囊）', () => {
    for (const vp of VIEWPORTS) {
      it(`${vp.name}: 角色本封面与正文单页、开启画笔栏与顶部下载胶囊均与顶栏/底栏/页码点/侧栏零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;

        for (const scenario of [
          { label: '封面', currentIndex: 0, penBarOpen: false, downloadBanner: null },
          { label: '正文+画笔栏', currentIndex: 2, penBarOpen: true, downloadBanner: null },
          {
            label: '正文+画笔栏+顶部胶囊',
            currentIndex: 2,
            penBarOpen: true,
            downloadBanner: { state: 'downloading' as const, progress: 0.45 },
          },
        ]) {
          renderInV2(
            <ReaderView
              {...makeReaderProps({
                section: 'book',
                layout: 'orig',
                currentIndex: scenario.currentIndex,
                penBarOpen: scenario.penBarOpen,
                downloadBanner: scenario.downloadBanner,
              })}
            />,
          );

          const bannerEl = container.querySelector('[data-testid="frame-banner"]');
          const navEl = container.querySelector('[data-testid="v3-rail"]');
          const mainEl = container.querySelector('[data-testid="frame-main"]');
          const dotsEl = container.querySelector('[data-testid="reader-page-dots-row"]');
          const leafEl = container.querySelector('[data-testid="reader-active-leaf"]');
          const penEl = container.querySelector('[data-testid="pen-toolbar"]');

          expect(bannerEl).not.toBeNull();
          expect(navEl).not.toBeNull();
          expect(mainEl).not.toBeNull();
          expect(dotsEl).not.toBeNull();
          expect(leafEl).not.toBeNull();

          const bannerRect = rectFromAbsStyle(readStyle(bannerEl), vp, { height: 50 });
          const navRect = rectFromAbsStyle(readStyle(navEl), vp);
          const mainRect = rectFromAbsStyle(readStyle(mainEl), vp);
          const dotsRect = rectFromAbsStyle(readStyle(dotsEl), vp, { height: 40 });
          const leafRect = rectFromAbsStyle(readStyle(leafEl), vp);

          // 顶栏、页码点、V3 导航栏（横屏左栏 / 竖屏底栏）与主舞台互相零重叠
          if (vp.width >= vp.height) {
            expect(rectsOverlap(mainRect, navRect)).toBe(false);
          } else {
            expect(mainRect.bottom).toBe(vp.height - 32);
          }
          expect(rectsOverlap(bannerRect, leafRect)).toBe(false);
          expect(leafRect.top).toBeGreaterThanOrEqual(bannerRect.bottom + 8);
          expect(rectsOverlap(leafRect, dotsRect)).toBe(false);
          expect(leafRect.bottom).toBeLessThanOrEqual(dotsRect.top - 8);
          if (vp.height > vp.width) {
            expect(dotsRect.bottom).toBeLessThanOrEqual(vp.height);
          }

          if (scenario.downloadBanner) {
            const dt = Math.max(0, vp.insets.top - 12);
            const pillBottom = 72 + dt + 46;
            expect(leafRect.top).toBeGreaterThanOrEqual(pillBottom + 6);
          }

          if (scenario.penBarOpen) {
            expect(penEl).not.toBeNull();
            const penRect = rectFromAbsStyle(readStyle(penEl), vp, { width: 56, height: 390 });
            expect(rectsOverlap(leafRect, penRect)).toBe(false);
            expect(leafRect.right).toBeLessThanOrEqual(penRect.left - 12);
          }
        }
      });

      it(`${vp.name}: 手册双页与适宽模式（含真相 Tab 与开启画笔栏）与各浮层零重叠`, () => {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;

        // 双页模式（第 2-3 页对开）
        renderInV2(
          <ReaderView
            {...makeReaderProps({
              section: 'manual',
              hasTruth: true,
              manualTab: 'manual',
              layout: 'two',
              currentIndex: 2,
              penBarOpen: true,
            })}
          />,
        );

        const bannerRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-banner"]')), vp, { height: 50 });
        const navRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-rail"]')), vp);
        const mainRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-main"]')), vp);
        if (vp.width >= vp.height) {
          expect(rectsOverlap(mainRect, navRect)).toBe(false);
        }
        const dotsRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="reader-page-dots-row"]')), vp, { height: 40 });
        const penRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="pen-toolbar"]')), vp, { width: 56, height: 390 });

        const leftLeaf = container.querySelector('[data-testid="reader-stage-leaf-1"]');
        const rightLeaf = container.querySelector('[data-testid="reader-stage-leaf-2"]');
        expect(leftLeaf).not.toBeNull();
        expect(rightLeaf).not.toBeNull();

        for (const leaf of [leftLeaf, rightLeaf]) {
          const st = readStyle(leaf);
          const baseRect = rectFromAbsStyle(st, vp);
          const tx = Array.isArray(st.transform)
            ? num(st.transform.find((t: any) => typeof t?.translateX === 'number')?.translateX, 0)
            : 0;
          const shiftedRect: Rect = {
            left: baseRect.left + tx,
            right: baseRect.right + tx,
            top: baseRect.top,
            bottom: baseRect.bottom,
            width: baseRect.width,
            height: baseRect.height,
          };
          expect(rectsOverlap(shiftedRect, bannerRect)).toBe(false);
          expect(rectsOverlap(shiftedRect, dotsRect)).toBe(false);
          expect(rectsOverlap(shiftedRect, penRect)).toBe(false);
          expect(shiftedRect.left).toBeGreaterThanOrEqual(vp.insets.left);
        }

        // 适宽模式
        renderInV2(
          <ReaderView
            {...makeReaderProps({
              section: 'manual',
              hasTruth: true,
              layout: 'fit',
              currentIndex: 2,
              penBarOpen: true,
            })}
          />,
        );
        const fitOuter = container.querySelector('[data-testid="reader-fit-outer"]');
        const fitScroll = container.querySelector('[data-testid="reader-fit-scroll"]');
        expect(fitOuter).not.toBeNull();
        expect(fitScroll).not.toBeNull();

        const fitOuterRect = rectFromAbsStyle(readStyle(fitOuter), vp);
        const fitW = num(readStyle(fitScroll).width);
        const fitCenteredRect: Rect = {
          left: (vp.width - fitW) / 2,
          right: (vp.width + fitW) / 2,
          top: fitOuterRect.top,
          bottom: fitOuterRect.bottom,
          width: fitW,
          height: fitOuterRect.height,
        };
        expect(rectsOverlap(fitCenteredRect, bannerRect)).toBe(false);
        expect(rectsOverlap(fitCenteredRect, dotsRect)).toBe(false);
        expect(rectsOverlap(fitCenteredRect, navRect)).toBe(false);
        expect(rectsOverlap(fitCenteredRect, penRect)).toBe(false);
      });
    }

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

    it('ReaderView 开启阶段一键拆封栏时，剧本页底部、阶段拆封栏、dotsRow、pagePill 与 Toast 互不重叠', () => {
      const testViewports = [
        ...VIEWPORTS,
        { name: '窄分屏', width: 640, height: 834, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
      ];
      for (const vp of testViewports) {
        mockWindow = { width: vp.width, height: vp.height };
        mockInsets = vp.insets;
        const db = Math.max(0, vp.insets.bottom - 8);

        const stageUnseal = {
          stageLabel: '第一幕',
          displayEndPage: 8,
          completed: false,
          hasNextStage: true,
          onUnsealStage: () => {},
        };

        // 先渲染第 1 页再切到第 2 页，使瞬态 pagePill 与 Toast 同时可见
        renderInV2(
          <ReaderView
            {...makeReaderProps({
              section: 'book',
              layout: 'orig',
              currentIndex: 1,
              openedPages: 4,
              stageUnseal,
              tip: '已拆封至第 4 页',
            })}
          />,
        );
        renderInV2(
          <ReaderView
            {...makeReaderProps({
              section: 'book',
              layout: 'orig',
              currentIndex: 2,
              openedPages: 4,
              stageUnseal,
              tip: '已拆封至第 4 页',
            })}
          />,
        );

        const leafEl = container.querySelector('[data-testid="reader-active-leaf"]');
        const unsealRowEl = container.querySelector('[data-testid="reader-stage-unseal-row"]');
        const dotsEl = container.querySelector('[data-testid="reader-page-dots-row"]');
        const pagePillEl = container.querySelector('[data-testid="reader-page-pill"]');
        const toastEl = container.querySelector('[data-testid="reader-toast"]');

        expect(leafEl).not.toBeNull();
        expect(unsealRowEl).not.toBeNull();
        expect(dotsEl).not.toBeNull();
        expect(pagePillEl).not.toBeNull();
        expect(toastEl).not.toBeNull();

        const leafRect = rectFromAbsStyle(readStyle(leafEl), vp);
        const unsealRect = rectFromAbsStyle(readStyle(unsealRowEl), vp, { height: READER_STAGE_UNSEAL_HEIGHT });
        const dotsRect = rectFromAbsStyle(readStyle(dotsEl), vp, { height: READER_DOTS_HEIGHT });
        const toastRect = rectFromAbsStyle(readStyle(toastEl), vp, { height: 40 });

        // pagePill 位于 dotsRow 内部，相对 dotsRow 底部定位
        const pillStyle = readStyle(pagePillEl);
        const pillBottomFromScreen = READER_DOTS_BOTTOM_OFFSET + db + num(pillStyle.bottom);
        const pillHeight = 40;
        const pillRect: Rect = {
          left: 0,
          right: vp.width,
          top: vp.height - pillBottomFromScreen - pillHeight,
          bottom: vp.height - pillBottomFromScreen,
          width: vp.width,
          height: pillHeight,
        };

        // 1) 剧本页底部完全避开阶段拆封栏
        expect(rectsOverlap(leafRect, unsealRect)).toBe(false);
        expect(leafRect.bottom).toBeLessThanOrEqual(unsealRect.top - 8);
        // 2) 阶段拆封栏完全避开 dotsRow
        expect(rectsOverlap(unsealRect, dotsRect)).toBe(false);
        expect(unsealRect.bottom).toBeLessThanOrEqual(dotsRect.top - 6);
        // 3) pagePill 位于阶段拆封栏上方且不重叠
        expect(rectsOverlap(pillRect, unsealRect)).toBe(false);
        expect(pillRect.bottom).toBeLessThanOrEqual(unsealRect.top - 6);
        // 4) Toast 位于阶段拆封栏上方且不重叠
        expect(rectsOverlap(toastRect, unsealRect)).toBe(false);
        expect(toastRect.bottom).toBeLessThanOrEqual(unsealRect.top - 8);

        // 适宽模式下 fitOuter 底部同样完全避开阶段拆封栏
        renderInV2(
          <ReaderView
            {...makeReaderProps({
              section: 'book',
              layout: 'fit',
              currentIndex: 2,
              openedPages: 4,
              stageUnseal: { ...stageUnseal, completed: true },
            })}
          />,
        );
        const fitOuterRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="reader-fit-outer"]')), vp);
        expect(rectsOverlap(fitOuterRect, unsealRect)).toBe(false);
        expect(fitOuterRect.bottom).toBeLessThanOrEqual(unsealRect.top - 8);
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
      it(`${vp.name}: 扇形舞台与网格首尾项与顶栏/筛选栏/分面栏/底栏零重叠`, () => {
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
        const bannerRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-banner"]')), vp, { height: 50 });
        const navRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-rail"]')), vp);
        const mainRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-main"]')), vp);
        if (vp.width >= vp.height) {
          expect(rectsOverlap(mainRect, navRect)).toBe(false);
        }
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
        if (vp.height > vp.width) {
          expect(fanStageRect.bottom).toBeLessThanOrEqual(vp.height);
        }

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
      it(`${vp.name}: 公聊页（含顶部下载胶囊与管理员条）消息列表与顶栏/胶囊/底部输入区/底栏零重叠`, () => {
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

        const bannerRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-banner"]')), vp, { height: 50 });
        const navRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="v3-rail"]')), vp);
        const mainRect = rectFromAbsStyle(readStyle(container.querySelector('[data-testid="frame-main"]')), vp);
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
        if (vp.width >= vp.height) {
          expect(rectsOverlap(mainRect, navRect)).toBe(false);
        }
        expect(listRect.top).toBeGreaterThanOrEqual(bannerRect.bottom);
        expect(listRect.top).toBeGreaterThanOrEqual(118 + dt);
        expect(rectsOverlap(listRect, bannerRect)).toBe(false);
        expect(rectsOverlap(listRect, dockVisibleRect)).toBe(false);
        expect(listRect.bottom).toBeLessThanOrEqual(dockVisibleRect.top);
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
