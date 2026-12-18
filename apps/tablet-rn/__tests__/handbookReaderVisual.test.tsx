import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import presets from '../../../design/tokens/runtime-presets.json';
import { AppState } from '../src/data/appState';
import { mergePalette } from '../src/theme/ThemeContext';
import { computeFittedPageDimensions, computeReaderStageLayout } from '../src/utils/readerLayout';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

interface CapturedImageCall {
  uri: string;
  contentFit?: string;
  style?: Record<string, unknown>;
  onLoad?: (e: { source: { width: number; height: number } }) => void;
}

const mockCapturedImages: CapturedImageCall[] = [];
let mockApp: AppState = new AppState();
let mockPalette: ReturnType<typeof mergePalette> = mergePalette(true, {
  dark: presets[0]!.themes.dark,
  light: presets[0]!.themes.light,
});

function mockFlattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>((acc, item) => Object.assign(acc, mockFlattenStyle(item)), {});
  }
  if (typeof style === 'object') return { ...(style as Record<string, unknown>) };
  return {};
}

function mockSerializeStyleAttrs(style: unknown): Record<string, unknown> {
  const flat = mockFlattenStyle(style);
  return {
    'data-style': JSON.stringify(flat),
  };
}

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));
jest.mock('../src/theme/ThemeContext', () => {
  const actual = jest.requireActual('../src/theme/ThemeContext');
  return {
    ...actual,
    useTheme: () => mockPalette,
  };
});
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('@shopify/react-native-skia', () => ({
  BlurMask: () => null,
  Canvas: () => null,
  Group: () => null,
  LinearGradient: () => null,
  Skia: {},
  Text: () => null,
  vec: () => ({ x: 0, y: 0 }),
}));
jest.mock('../src/components/unseal/NumeralFill', () => ({ NumeralFill: () => null }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('expo-audio', () => ({
  createAudioPlayer: () => ({ play: jest.fn(), pause: jest.fn(), remove: jest.fn(), volume: 1 }),
  setAudioModeAsync: jest.fn(async () => {}),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: jest.fn(), playOpenSfx: jest.fn() }));
jest.mock('expo-crypto', () => ({ digestStringAsync: jest.fn(async () => 'hash'), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-file-system', () => ({ Directory: jest.fn(), File: jest.fn(), Paths: { cache: '', document: '' } }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: jest.fn(), setToolPickerVisible: jest.fn() },
}));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({
      source,
      contentFit,
      onLoad,
      style,
    }: {
      source?: { uri?: string } | number | null;
      contentFit?: string;
      onLoad?: (e: { source: { width: number; height: number } }) => void;
      style?: unknown;
    }) => {
      const uri =
        typeof source === 'object' && source !== null && typeof source.uri === 'string'
          ? source.uri
          : String(source ?? '');
      const flat = mockFlattenStyle(style);
      mockCapturedImages.push({ uri, contentFit, style: flat, onLoad });
      return React.createElement('img', {
        'data-testid': 'handbook-expo-image',
        'data-uri': uri,
        'data-content-fit': contentFit ?? '',
        'data-style': JSON.stringify(flat),
      });
    },
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 24, right: 0, bottom: 20, left: 0 };
  return {
    useSafeAreaInsets: () => insets,
    SafeAreaInsetsContext: React.createContext(insets),
  };
});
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
  const makeChain = (): any =>
    new Proxy(
      {},
      {
        get: () => () => makeChain(),
      },
    );
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: makeChain,
      Pinch: makeChain,
      Tap: makeChain,
      LongPress: makeChain,
      Simultaneous: () => makeChain(),
      Race: () => makeChain(),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const interpolate = (value: number, inputRange: number[], outputRange: number[]) => {
    if (inputRange.length < 2 || outputRange.length < 2) return outputRange[0] ?? 0;
    if (value <= inputRange[0]!) return outputRange[0]!;
    for (let i = 0; i < inputRange.length - 1; i++) {
      const x0 = inputRange[i]!;
      const x1 = inputRange[i + 1]!;
      if (value <= x1) {
        const t = x1 === x0 ? 0 : (value - x0) / (x1 - x0);
        return outputRange[i]! + (outputRange[i + 1]! - outputRange[i]!) * clamp(t, 0, 1);
      }
    }
    return outputRange[outputRange.length - 1]!;
  };
  const AnimatedView = ({
    children,
    testID,
    style,
  }: {
    children?: React.ReactNode;
    testID?: string;
    style?: unknown;
  }) => React.createElement('div', { 'data-testid': testID, ...mockSerializeStyleAttrs(style) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withDelay: (_d: number, v: any) => v,
    withTiming: (v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Alert: { alert: jest.fn() },
    Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(true),
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    Dimensions: {
      get: () => ({ width: 1194, height: 834 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    Image: {
      resolveAssetSource: () => null,
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('div', { 'data-testid': testID, ...mockSerializeStyleAttrs(style) }, children),
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('span', { 'data-testid': testID, ...mockSerializeStyleAttrs(style) }, children),
    Pressable: ({ children, testID, style, onPress }: any) => {
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      return React.createElement(
        'button',
        { type: 'button', 'data-testid': testID, onClick: onPress, ...mockSerializeStyleAttrs(resolvedStyle) },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    ScrollView: ({ children, testID, style, contentContainerStyle }: any) =>
      React.createElement(
        'div',
        {
          'data-testid': testID,
          ...mockSerializeStyleAttrs(style),
          'data-content-style': JSON.stringify(mockFlattenStyle(contentContainerStyle)),
        },
        children,
      ),
    TextInput: ({ testID, value, onChangeText }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    Modal: ({ visible, children }: any) => (visible ? React.createElement('div', null, children) : null),
  };
});

const { ReaderScreen } = require('../src/screens/ReaderScreen') as typeof import('../src/screens/ReaderScreen');
const { ReaderPort } = require('../src/screens/ReaderPort') as typeof import('../src/screens/ReaderPort');
const { BookView } = require('../src/screens/BookView') as typeof import('../src/screens/BookView');

function readNodeContentStyle(container: HTMLElement, testID: string): Record<string, any> {
  const el = container.querySelector(`[data-testid="${testID}"]`);
  expect(el).not.toBeNull();
  const raw = el!.getAttribute('data-content-style') ?? '{}';
  return JSON.parse(raw);
}

function readNodeStyle(container: HTMLElement, testID: string): Record<string, any> {
  const el = container.querySelector(`[data-testid="${testID}"]`);
  expect(el).not.toBeNull();
  const raw = el!.getAttribute('data-style') ?? '{}';
  return JSON.parse(raw);
}

function isWhiteBorderColor(color: unknown): boolean {
  if (typeof color !== 'string') return false;
  const normalized = color.toLowerCase().replace(/\s+/g, '');
  return (
    normalized === '#fff' ||
    normalized === '#ffffff' ||
    normalized === 'white' ||
    normalized.startsWith('rgba(255,255,255') ||
    normalized.startsWith('rgb(255,255,255')
  );
}

function makeHandbookReaderViewProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  const pages: ReaderPageItem[] = [
    { index: 0, pageNum: 1, source: { uri: 'https://host/tablet/handbook/source/1' }, aspectRatio: 0.75 },
    { index: 1, pageNum: 2, source: { uri: 'https://host/tablet/handbook/source/2' }, aspectRatio: 16 / 9 },
    { index: 2, pageNum: 3, source: { uri: 'https://host/tablet/handbook/source/3' }, aspectRatio: 1 },
    { index: 3, pageNum: 4, source: { uri: 'https://host/tablet/handbook/source/4' }, aspectRatio: 0.6 },
  ];
  return {
    section: 'manual',
    frame: {
      fresh: [],
      availableSections: ['book', 'cards', 'manual', 'talk', 'whisper'],
      onSection: () => {},
      seat: { name: '林知夏', avatar: null, admin: false },
      onSeat: () => {},
      onDevices: () => {},
      phase: { number: 1, name: '第一幕' },
      onPhase: () => {},
      network: 'online',
      onReconnect: () => {},
      onSettings: () => {},
    },
    pages,
    displayTotalPages: pages.length,
    currentIndex: 1,
    onChangeIndex: () => {},
    openedPages: pages.length,
    layout: 'orig',
    onChangeLayout: () => {},
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#111111',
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

describe('流程手册（Handbook / Manual）无白色边框、柔和层级与真实宽高比贴合回归测试', () => {
  let dom: JSDOM;
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    mockCapturedImages.length = 0;
    mockApp = new AppState();
    mockPalette = mergePalette(true, {
      dark: presets[0]!.themes.dark,
      light: presets[0]!.themes.light,
    });
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = dom.window.document.getElementById('root') as HTMLDivElement;
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    dom.window.close();
  });

  test('纯布局函数 computeFittedPageDimensions / computeReaderStageLayout 严格贴合各类真实手册图片宽高比且不越界', () => {
    const aspects = [
      { label: '窄竖版 3:5', ratio: 0.6 },
      { label: '标准竖版 3:4', ratio: 0.75 },
      { label: '正方形 1:1', ratio: 1.0 },
      { label: '横版 4:3', ratio: 4 / 3 },
      { label: '宽屏 16:9', ratio: 16 / 9 },
      { label: '超宽 21:9', ratio: 21 / 9 },
    ];
    const viewports = [
      { width: 1194, height: 834, dt: 12, db: 12, dl: 0, dr: 0 },
      { width: 834, height: 1194, dt: 12, db: 12, dl: 0, dr: 0 },
    ];

    for (const vp of viewports) {
      for (const { ratio } of aspects) {
        const layout = computeReaderStageLayout({
          ...vp,
          layout: 'one',
          pageAspectRatio: ratio,
        });
        expect(layout.pageWidth).toBeLessThanOrEqual(layout.availableWidth);
        expect(layout.pageHeight).toBeLessThanOrEqual(layout.availableHeight);
        expect(layout.pageTop).toBeGreaterThanOrEqual(layout.stageTop);
        expect(layout.pageTop + layout.pageHeight).toBeLessThanOrEqual(vp.height - layout.stageBottomReserve);
        const actualRatio = layout.pageWidth / layout.pageHeight;
        expect(Math.abs(actualRatio - ratio) / ratio).toBeLessThan(0.02);

        const direct = computeFittedPageDimensions(layout.availableWidth, layout.availableHeight, ratio);
        expect(direct.width).toBe(layout.pageWidth);
        expect(direct.height).toBe(layout.pageHeight);
      }
    }
  });

  test('ReaderView（section="manual"）：无白色边框、当前居中页 opacity=1 且带轻微投影、相邻页 opacity=0.5、容器严格贴合真实宽高比', async () => {
    const props = makeHandbookReaderViewProps();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderView {...props} />
        </V2Provider>,
      );
    });

    const activeStyle = readNodeStyle(container, 'reader-active-leaf');
    const leftSideStyle = readNodeStyle(container, 'reader-side-leaf-0');
    const rightSideStyle = readNodeStyle(container, 'reader-side-leaf-2');

    // 1. 当前居中页无白色边框
    expect(activeStyle.borderWidth ?? 0).toBe(0);
    expect(isWhiteBorderColor(activeStyle.borderColor)).toBe(false);

    // 2. 当前居中页 opacity=1 且带柔和阴影/elevation，左右相邻页 opacity=0.5 且层级更轻
    expect(activeStyle.opacity).toBe(1);
    expect(activeStyle.elevation).toBeGreaterThan(0);
    expect(activeStyle.shadowOpacity).toBeGreaterThan(0);
    expect(activeStyle.shadowOpacity).toBeLessThanOrEqual(0.35);
    expect(activeStyle.shadowRadius).toBeGreaterThan(0);

    expect(leftSideStyle.opacity).toBe(0.5);
    expect(rightSideStyle.opacity).toBe(0.5);
    expect(leftSideStyle.elevation).toBeLessThan(activeStyle.elevation);
    expect(rightSideStyle.elevation).toBeLessThan(activeStyle.elevation);

    // 3. 容器严格贴合各页真实图片宽高比（当前页 16:9，左页 3:4，右页 1:1），且不裁切不越界、与顶/底栏零重叠
    expect(Math.abs(activeStyle.width / activeStyle.height - 16 / 9) / (16 / 9)).toBeLessThan(0.02);
    expect(Math.abs(leftSideStyle.width / leftSideStyle.height - 0.75) / 0.75).toBeLessThan(0.02);
    expect(Math.abs(rightSideStyle.width / rightSideStyle.height - 1.0)).toBeLessThan(0.02);
    const expectedStage = computeReaderStageLayout({
      width: 1194,
      height: 834,
      dt: 12,
      db: 12,
      dl: 0,
      dr: 0,
      layout: 'one',
      pageAspectRatio: 16 / 9,
    });
    expect(activeStyle.top).toBeGreaterThanOrEqual(expectedStage.stageTop);
    expect(activeStyle.top + activeStyle.height).toBeLessThanOrEqual(834 - expectedStage.stageBottomReserve);

    // 图片使用 contain 且无 -1.45% scanCrop 裁边
    const activeImg = mockCapturedImages.find((img) => img.uri.endsWith('/handbook/source/2'));
    expect(activeImg).toBeDefined();
    expect(activeImg!.contentFit).toBe('contain');
    expect(activeImg!.style?.left).toBe(0);
    expect(activeImg!.style?.right).toBe(0);
  });

  test.each([
    { label: '窄长竖图 9:16', width: 900, height: 1600 },
    { label: 'A4 竖图 1:√2', width: 1000, height: 1414 },
    { label: '超宽流程图 21:9', width: 2100, height: 900 },
  ])('ReaderView（section="manual"）：$label onLoad 动态尺寸回传后严格贴合容器比例且与顶/底栏零重叠', async ({ width, height }) => {
    const pages: ReaderPageItem[] = [
      { index: 0, pageNum: 1, source: { uri: 'https://host/tablet/handbook/source/1' } },
      { index: 1, pageNum: 2, source: { uri: 'https://host/tablet/handbook/source/2' } },
      { index: 2, pageNum: 3, source: { uri: 'https://host/tablet/handbook/source/3' } },
    ];
    const props = makeHandbookReaderViewProps({ pages, displayTotalPages: 3, currentIndex: 1 });
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderView {...props} />
        </V2Provider>,
      );
    });

    const targetImg = [...mockCapturedImages].reverse().find((img) => img.uri.endsWith('/handbook/source/2'));
    expect(targetImg?.onLoad).toBeDefined();

    await act(async () => {
      targetImg!.onLoad!({ source: { width, height } });
    });

    const expectedRatio = width / height;
    const updatedActive = readNodeStyle(container, 'reader-active-leaf');
    const stage = computeReaderStageLayout({
      width: 1194,
      height: 834,
      dt: 12,
      db: 12,
      dl: 0,
      dr: 0,
      layout: 'one',
      pageAspectRatio: expectedRatio,
    });
    expect(Math.abs(updatedActive.width / updatedActive.height - expectedRatio) / expectedRatio).toBeLessThan(0.02);
    expect(updatedActive.top).toBeGreaterThanOrEqual(stage.stageTop);
    expect(updatedActive.top + updatedActive.height).toBeLessThanOrEqual(834 - stage.stageBottomReserve);
    expect(updatedActive.borderWidth ?? 0).toBe(0);
    expect(isWhiteBorderColor(updatedActive.borderColor)).toBe(false);
  });

  test('ReaderView（section="manual"）：图片 onLoad 上报真实尺寸后动态贴合容器比例，消除固定比例留白与错位', async () => {
    const pages: ReaderPageItem[] = [
      { index: 0, pageNum: 1, source: { uri: 'https://host/tablet/handbook/source/1' } },
      { index: 1, pageNum: 2, source: { uri: 'https://host/tablet/handbook/source/2' } },
      { index: 2, pageNum: 3, source: { uri: 'https://host/tablet/handbook/source/3' } },
    ];
    const props = makeHandbookReaderViewProps({ pages, displayTotalPages: 3, currentIndex: 1 });
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderView {...props} />
        </V2Provider>,
      );
    });

    const targetImg = [...mockCapturedImages].reverse().find((img) => img.uri.endsWith('/handbook/source/2'));
    expect(targetImg?.onLoad).toBeDefined();

    // 模拟手册图片加载完成，上报真实横版尺寸 1500x1000（3:2）
    await act(async () => {
      targetImg!.onLoad!({ source: { width: 1500, height: 1000 } });
    });

    const updatedActive = readNodeStyle(container, 'reader-active-leaf');
    expect(Math.abs(updatedActive.width / updatedActive.height - 1.5) / 1.5).toBeLessThan(0.02);
    expect(updatedActive.borderWidth ?? 0).toBe(0);
    expect(isWhiteBorderColor(updatedActive.borderColor)).toBe(false);
  });

  test.each([
    { label: '深色主题', dark: true },
    { label: '浅色主题', dark: false },
  ])('ReaderScreen（mode="manual"，%s）：移除白色边框、透明底消除深色留白、居中页 opacity=1 带投影、相邻页 opacity=0.5 且按真实图比适配', async ({ dark }) => {
    jest.useFakeTimers();
    try {
      mockApp = new AppState();
      mockApp.online = true;
      mockApp.handbookPageCount = 4;
      mockApp.handbookPage = 2;
      mockPalette = mergePalette(dark, {
        dark: presets[0]!.themes.dark,
        light: presets[0]!.themes.light,
      });

      await act(async () => {
        root.render(<ReaderScreen mode="manual" />);
      });
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });

      const centerSlot = readNodeStyle(container, 'reader-page-slot-2');
      const centerPaper = readNodeStyle(container, 'reader-page-paper-2');
      const leftSlot = readNodeStyle(container, 'reader-page-slot-1');
      const rightSlot = readNodeStyle(container, 'reader-page-slot-3');

      // 1. 当前页彻底无白色边框，无多余底色留白
      expect(centerPaper.borderWidth).toBe(0);
      expect(centerPaper.borderColor).toBe('transparent');
      expect(isWhiteBorderColor(centerPaper.borderColor)).toBe(false);
      expect(centerPaper.backgroundColor).toBe('transparent');
      expect(container.querySelector('[data-testid="reader-page-flash-rim"]')).toBeNull();

      // 2. 当前居中页 opacity=1 且带轻微投影与 elevation；左右相邻页统一降低为 opacity=0.5
      expect(centerSlot.opacity).toBe(1);
      expect(centerSlot.elevation).toBeGreaterThan(0);
      expect(centerSlot.shadowOpacity).toBeGreaterThan(0);
      expect(centerSlot.shadowOpacity).toBeLessThanOrEqual(0.35);
      expect(centerSlot.shadowRadius).toBeGreaterThan(0);

      expect(leftSlot.opacity).toBe(0.5);
      expect(rightSlot.opacity).toBe(0.5);
      expect(leftSlot.elevation).toBeLessThan(centerSlot.elevation);
      expect(rightSlot.elevation).toBeLessThan(centerSlot.elevation);

      // 3. 图片加载上报真实尺寸（宽屏 1600x900）后，页面容器严格贴合该宽高比且 contentFit="contain"
      const centerImg = mockCapturedImages.find((img) => img.onLoad !== undefined);
      expect(centerImg).toBeDefined();
      expect(centerImg!.contentFit).toBe('contain');

      await act(async () => {
        for (const img of mockCapturedImages) {
          img.onLoad?.({ source: { width: 1600, height: 900 } });
        }
      });

      const resizedCenterSlot = readNodeStyle(container, 'reader-page-slot-2');
      expect(Math.abs(resizedCenterSlot.width / resizedCenterSlot.height - 16 / 9) / (16 / 9)).toBeLessThan(0.02);
    } finally {
      jest.useRealTimers();
    }
  });

  test.each([
    { label: '瘦长流程图（aspect=0.45）', imgW: 900, imgH: 2000, expectScrollable: true },
    { label: '横宽图（aspect=1.6）', imgW: 1600, imgH: 1000, expectScrollable: false },
  ])(
    '真实组合 ReaderScreen + ReaderPort（适宽模式 fit，%s）：外层滚动高度与内层手册页高度一致，既不截断长图也不给宽图留多余空白',
    async ({ imgW, imgH, expectScrollable }) => {
      jest.useFakeTimers();
      try {
        mockApp = new AppState();
        mockApp.online = true;
        mockApp.handbookPageCount = 3;
        mockApp.handbookPage = 2;
        mockApp.readingLayout = 'fit';

        const pdfProps = {
          visible: false,
          stage: 'pick' as const,
          totalPages: 3,
          openedPages: 3,
          progress: 0,
          onExportAll: () => {},
          onShare: () => {},
          onRetry: () => {},
          onClose: () => {},
        };

        await act(async () => {
          root.render(
            <V2Provider dark glass="regular" reduced palette={mockPalette}>
              <ReaderScreen
                mode="manual"
                renderFrame={(pages) => (
                  <ReaderPort
                    pages={pages}
                    justReconnected={false}
                    onDevices={() => {}}
                    openPdf={() => {}}
                    pdf={pdfProps}
                  />
                )}
              />
            </V2Provider>,
          );
        });
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });

        await act(async () => {
          for (const img of mockCapturedImages) {
            img.onLoad?.({ source: { width: imgW, height: imgH } });
          }
        });

        const expectedRatio = imgW / imgH;
        const expectedStage = computeReaderStageLayout({
          width: 1194,
          height: 834,
          dt: 12,
          db: 12,
          dl: 0,
          dr: 0,
          layout: 'fit',
          pageAspectRatio: expectedRatio,
        });
        const a4FallbackStage = computeReaderStageLayout({
          width: 1194,
          height: 834,
          dt: 12,
          db: 12,
          dl: 0,
          dr: 0,
          layout: 'fit',
        });

        const fitScrollContent = readNodeContentStyle(container, 'reader-fit');
        const centerSlot = readNodeStyle(container, 'reader-page-slot-2');

        expect(centerSlot.width).toBe(expectedStage.fitWidth);
        expect(centerSlot.height).toBe(Math.max(100, Math.round(expectedStage.fitWidth / expectedRatio)));
        expect(fitScrollContent.height).toBe(Math.max(expectedStage.fitHeight, expectedStage.fitViewHeight));

        if (expectScrollable) {
          // 长图场景：外层 ScrollView 内容高度必须完全容纳内层纸页高度，且显著高于 A4 默认值（不截断底部）
          expect(fitScrollContent.height).toBe(centerSlot.height);
          expect(fitScrollContent.height).toBeGreaterThan(a4FallbackStage.fitHeight);
        } else {
          // 宽图场景：外层 ScrollView 内容高度等于视口高度，不会按 A4 比例撑出大片多余空白
          expect(fitScrollContent.height).toBe(expectedStage.fitViewHeight);
          expect(fitScrollContent.height).toBeLessThan(a4FallbackStage.fitHeight);
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  test('BookView 双页摊开模式（流程手册 isRole=false）：页面图片使用 contentFit="contain"，不裁切非 A4 手册边缘', async () => {
    mockApp = new AppState();
    mockApp.online = true;
    mockApp.handbookPageCount = 4;
    mockApp.handbookPage = 2;

    await act(async () => {
      root.render(
        <BookView
          page={2}
          pageCount={4}
          opened={4}
          isRole={false}
          pageKind="handbook"
          width={1194}
          height={834}
          setPage={() => {}}
          onExit={() => {}}
        />,
      );
    });

    expect(mockCapturedImages.length).toBeGreaterThan(0);
    for (const img of mockCapturedImages) {
      expect(img.contentFit).toBe('contain');
    }
  });

  test('ReaderView 放大阅读浮层（zoomIndex + section="manual"）：按真实宽高比计算卡片高度且以 isManual=true（contain、无 scanCrop）渲染', async () => {
    const props = makeHandbookReaderViewProps({ zoomIndex: 1 });
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderView {...props} />
        </V2Provider>,
      );
    });

    const zoomPageEl = container.querySelector('[data-testid="reader-zoom-page"]');
    expect(zoomPageEl).not.toBeNull();
    const zoomPageStyle = readNodeStyle(container, 'reader-zoom-page');
    // 第 2 页静态 aspectRatio = 16/9，放大卡片高度应严格按 16:9 计算而非写死 A4 0.7071
    expect(Math.abs(zoomPageStyle.width / zoomPageStyle.height - 16 / 9) / (16 / 9)).toBeLessThan(0.02);

    const zoomImgEl = zoomPageEl!.querySelector('[data-testid="handbook-expo-image"]');
    expect(zoomImgEl).not.toBeNull();
    expect(zoomImgEl!.getAttribute('data-content-fit')).toBe('contain');
    const zoomImgStyle = JSON.parse(zoomImgEl!.getAttribute('data-style') ?? '{}');
    expect(zoomImgStyle.left).toBe(0);
    expect(zoomImgStyle.right).toBe(0);
    expect(zoomImgStyle.top).toBe(0);
    expect(zoomImgStyle.bottom).toBe(0);

    // 动态 onLoad（无静态 aspectRatio 时）上报瘦长比例（900x1800 = 0.5）后，放大卡片高度同步按真实比例更新
    const dynamicPages: ReaderPageItem[] = [
      { index: 0, pageNum: 1, source: { uri: 'https://host/tablet/handbook/source/1' } },
      { index: 1, pageNum: 2, source: { uri: 'https://host/tablet/handbook/source/2' } },
    ];
    mockCapturedImages.length = 0;
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderView {...makeHandbookReaderViewProps({ pages: dynamicPages, displayTotalPages: 2, zoomIndex: 1 })} />
        </V2Provider>,
      );
    });

    const zoomCaptured = [...mockCapturedImages].reverse().find((img) => img.uri.endsWith('/handbook/source/2'));
    expect(zoomCaptured?.onLoad).toBeDefined();
    await act(async () => {
      zoomCaptured!.onLoad!({ source: { width: 900, height: 1800 } });
    });

    const updatedZoomStyle = readNodeStyle(container, 'reader-zoom-page');
    expect(Math.abs(updatedZoomStyle.width / updatedZoomStyle.height - 0.5) / 0.5).toBeLessThan(0.02);
  });
});
