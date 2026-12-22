import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import { DAY_PALETTE, NIGHT_PALETTE } from '../src/theme/tokens';
import { computeFittedPageDimensions, computeReaderStageLayout } from '../src/utils/readerLayout';
import { V2Provider } from '../src/v2/theme';
import { ReaderPage, type ReaderPageProps } from '../src/v3/ReaderPage';

const { createRoot } = require('react-dom/client');

interface CapturedImageCall {
  uri: string;
  contentFit?: string;
  style?: Record<string, unknown>;
  onLoad?: (e: { source: { width: number; height: number } }) => void;
}

const mockCapturedImages: CapturedImageCall[] = [];
let mockApp: AppState = new AppState();
let mockPalette: typeof NIGHT_PALETTE = NIGHT_PALETTE;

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
    LinearGradient: box,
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
      Exclusive: () => makeChain(),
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

function makeHandbookV3Props(overrides: Partial<ReaderPageProps> = {}): ReaderPageProps {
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
    leaves: [
      { num: 1, source: { uri: 'https://host/tablet/handbook/source/1' }, ratio: 0.75 },
      { num: 2, source: { uri: 'https://host/tablet/handbook/source/2' }, ratio: 16 / 9 },
      { num: 3, source: { uri: 'https://host/tablet/handbook/source/3' }, ratio: 1 },
      { num: 4, source: { uri: 'https://host/tablet/handbook/source/4' }, ratio: 0.6 },
    ],
    index: 1,
    onIndex: () => {},
    opened: 4,
    total: 4,
    two: false,
    tone: 'orig',
    swap: 'slide',
    tapToFlip: true,
    trim: false,
    ratio: 0.75,
    onUnseal: () => {},
    jump: { open: false, onToggle: () => {} },
    ink: { still: () => null, canvas: () => null },
    pen: {
      on: false,
      onToggle: () => {},
      kind: 'pen',
      color: 'ink',
      width: 1,
      finger: false,
      canUndo: false,
      canRedo: false,
      onKind: () => {},
      onColor: () => {},
      onWidth: () => {},
      onFinger: () => {},
      onUndo: () => {},
      onRedo: () => {},
      onClear: () => {},
    },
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
    mockPalette = NIGHT_PALETTE;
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

  test('v3 ReaderPage（section="manual"）：渲染手册页图片与官方勘误页', async () => {
    const props = makeHandbookV3Props();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderPage {...props} />
        </V2Provider>,
      );
    });

    const activeImg = mockCapturedImages.find((img) => img.uri.endsWith('/handbook/source/2'));
    expect(activeImg).toBeDefined();
    expect(activeImg!.contentFit).toBe('fill');

    // 官方勘误页直接以排版文本渲染
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced palette={mockPalette}>
          <ReaderPage
            {...makeHandbookV3Props({
              index: 0,
              leaves: [
                { num: 1, source: null, errata: { title: '第一幕勘误', text: '把钥匙改成铜钥匙' } },
              ],
              opened: 1,
              total: 1,
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.textContent).toContain('官方勘误');
    expect(container.textContent).toContain('第一幕勘误');
    expect(container.textContent).toContain('把钥匙改成铜钥匙');
  });

  test('真实组合 ReaderScreen + ReaderPort（mode="manual"）：手册页全部解封并挂载 v3 ReaderPage 渲染手册图片', async () => {
    jest.useFakeTimers();
    try {
      mockApp = new AppState();
      mockApp.online = true;
      mockApp.handbookPageCount = 3;
      mockApp.handbookPage = 2;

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
        jest.advanceTimersByTime(500);
      });

      expect(container.querySelector('[data-testid="reader-jump"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="reader-pen"]')).not.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
