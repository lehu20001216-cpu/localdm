import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AndroidBackRegistry } from '../src/data/androidBackRegistry';
import type { Stage } from '../src/data/models';
import { HoldDial } from '../src/v2/kit';
import { PickView, type PickRole, type PickViewProps } from '../src/v2/PickView';
import { MOTION } from '../src/v2/motion';
import { V2Provider } from '../src/v2/theme';
import { StoryCoverArt } from '../src/v2-pages/kitExtra';
import { LobbyView, type LobbyStoryItem, type LobbyViewProps } from '../src/v2-pages/LobbyView';
import { Export, type ExportProps } from '../src/v3/ReaderTools';
import { ReadingSettingsModal, type ReadingSettingsModalProps } from '../src/v2-pages/ReadingSettingsModal';
import { RootRouter } from '../App';

const { createRoot } = require('react-dom/client');

let mockWindowDims = { width: 1194, height: 834 };
let mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
const mockBackRegistry = new AndroidBackRegistry();
const mockTimingCalls: Array<{ toValue: unknown; config: Record<string, unknown> | undefined }> = [];
const mockSharedValues: Array<{ value: number }> = [];
const mockCapturedStyles = new Map<string, Record<string, unknown>>();
const mockCapturedLayoutHandlers = new Map<string, (e: { nativeEvent: { layout: { width: number; height: number } } }) => void>();
const mockCapturedPointerEvents = new Map<string, string>();
let mockCapturedFadeMaskStyle: Record<string, unknown> | null = null;
let mockCapturedFadeMaskStops: number[][] | null = null;

function mockFlattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>((acc, item) => ({ ...acc, ...mockFlattenStyle(item) }), {});
  }
  if (typeof style === 'object') return style as Record<string, unknown>;
  return {};
}

type MockAppState = {
  isAdmin?: boolean;
  stage: Stage;
  section: string;
  online: boolean;
  api: Record<string, unknown> | null;
  showDemoMode: boolean;
  readerCacheAvailable: boolean;
  downloadSkipped: boolean;
  downloadDisabled: boolean;
  myRoleId: string | null;
  themePref?: string;
  night?: string;
  glassStyle: 'clear' | 'regular' | 'solid';
  catalog: {
    storyState: string;
    storyTitle: string;
    roles: Array<{ roleId: string; displayName: string }>;
  };
  enterRolePick: () => void;
  select: (s: string) => void;
  disconnect: jest.Mock<Promise<void>, []>;
};

let mockApp: MockAppState;

jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), notificationAsync: jest.fn(), selectionAsync: jest.fn() }));
jest.mock('../src/data/appState', () => ({ AppState: class {} }));
jest.mock('../src/components/ExperienceSampler', () => ({ ExperienceSampler: () => null }));
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/loadFonts', () => ({ ensureLocalFonts: async () => {} }));
jest.mock('../src/theme/webFonts', () => ({ ensureWebFonts: () => {}, isWebReducedMotion: () => false }));
jest.mock('../src/data/parityShowcase', () => ({ applyParitySceneQuery: () => ({ active: false }) }));
jest.mock('../src/data/parityDeepLink', () => ({ watchParityDeepLink: () => () => {} }));
jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/screens/ConnectScreen', () => ({ ConnectScreen: () => 'ConnectScreen' }));
jest.mock('../src/screens/LobbyScreen', () => ({ LobbyScreen: () => 'LobbyScreen' }));
jest.mock('../src/screens/WaitingScreen', () => ({ WaitingScreen: () => 'WaitingScreen' }));
jest.mock('../src/screens/RolePickScreen', () => ({ RolePickScreen: () => 'RolePickScreen' }));
jest.mock('../src/screens/DownloadScreen', () => ({ DownloadScreen: () => 'DownloadScreen' }));
jest.mock('../src/screens/Shell', () => ({ Shell: () => 'Shell' }));

jest.mock('../src/components/androidSystemUi', () => {
  const React = require('react');
  return {
    AndroidSystemUi: () => null,
    useAndroidBack: (priority: number, enabled: boolean, handler: () => boolean) => {
      const latest = React.useRef(handler);
      latest.current = handler;
      React.useEffect(() => {
        if (!enabled) return;
        return mockBackRegistry.add(priority, () => latest.current());
      }, [priority, enabled]);
    },
  };
});

jest.mock('../src/v2/FadeMask', () => {
  const React = require('react');
  return {
    FadeMask: ({ children, style, fades }: { children?: React.ReactNode; style?: unknown; fades?: Array<{ stops: number[][] }> }) => {
      mockCapturedFadeMaskStyle = mockFlattenStyle(style);
      mockCapturedFadeMaskStops = fades?.[0]?.stops ?? null;
      return React.createElement('div', { 'data-testid': 'fade-mask' }, children);
    },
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
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children ?? null,
  useSafeAreaInsets: () => mockInsets,
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', { 'data-svg': '1' }, children);
  const shape = () => React.createElement('div', { 'data-svg-shape': '1' });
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
    minDistance: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) => {
    const flat = mockFlattenStyle(style);
    if (testID) mockCapturedStyles.set(testID, flat);
    return React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flat) }, children);
  };
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, in: () => () => 0, cubic: () => 0, quad: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: number) => {
      const ref = React.useRef(null as { value: number } | null);
      if (!ref.current) {
        ref.current = { value: v };
        mockSharedValues.push(ref.current);
      }
      return ref.current;
    },
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useReducedMotion: () => false,
    withTiming: (toValue: unknown, config?: Record<string, unknown>) => {
      mockTimingCalls.push({ toValue, config });
      return toValue;
    },
    withDelay: (_d: number, v: unknown) => v,
    withRepeat: (v: unknown) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'android', select: (obj: Record<string, unknown>) => obj.android ?? obj.default },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({
      children,
      testID,
      style,
      pointerEvents,
      onLayout,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      testID?: string;
      style?: unknown;
      pointerEvents?: string;
      onLayout?: (e: { nativeEvent: { layout: { width: number; height: number } } }) => void;
      accessibilityLabel?: string;
    }) => {
      const flat = mockFlattenStyle(style);
      if (testID) {
        mockCapturedStyles.set(testID, flat);
        if (pointerEvents) mockCapturedPointerEvents.set(testID, pointerEvents);
        if (onLayout) mockCapturedLayoutHandlers.set(testID, onLayout);
      }
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'data-pointer-events': pointerEvents,
          'data-style': JSON.stringify(flat),
          'aria-label': accessibilityLabel,
        },
        children,
      );
    },
    Text: ({
      children,
      testID,
      style,
      numberOfLines,
      ellipsizeMode,
    }: {
      children?: React.ReactNode;
      testID?: string;
      style?: unknown;
      numberOfLines?: number;
      ellipsizeMode?: string;
    }) => {
      const flat = mockFlattenStyle(style);
      if (testID) mockCapturedStyles.set(testID, flat);
      return React.createElement(
        'span',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flat),
          'data-number-of-lines': numberOfLines !== undefined ? String(numberOfLines) : undefined,
          'data-ellipsize-mode': ellipsizeMode,
        },
        children,
      );
    },
    KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => children,
    Pressable: ({
      children,
      testID,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityState,
      style,
    }: any) => {
      const computedStyle = mockFlattenStyle(typeof style === 'function' ? style({ pressed: false }) : style);
      if (testID) mockCapturedStyles.set(testID, computedStyle);
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(computedStyle),
          'aria-label': accessibilityLabel,
          'aria-disabled': accessibilityState?.disabled ? 'true' : undefined,
          'aria-busy': accessibilityState?.busy ? 'true' : 'false',
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => !disabled && onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    ScrollView: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) => {
      const flat = mockFlattenStyle(style);
      if (testID) mockCapturedStyles.set(testID, flat);
      return React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flat) }, children);
    },
    Image: () => React.createElement('img'),
    useWindowDimensions: () => mockWindowDims,
    useColorScheme: () => 'dark',
  };
});

function mount(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const actGlobal = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prevAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    rerender: (next: React.ReactElement) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    },
  };
}

function makeBaseApp(overrides: Partial<MockAppState> = {}): MockAppState {
  return {
    stage: 'waitingStory',
    section: 'book',
    online: true,
    api: { base: 'http://127.0.0.1:5188' },
    showDemoMode: false,
    readerCacheAvailable: false,
    downloadSkipped: false,
    downloadDisabled: false,
    myRoleId: null,
    themePref: 'dark',
    night: 'on',
    glassStyle: 'regular',
    catalog: {
      storyState: 'None',
      storyTitle: '雨停之前',
      roles: [{ roleId: 'r1', displayName: '沈知微' }],
    },
    enterRolePick: jest.fn(),
    select: jest.fn(),
    disconnect: jest.fn(async () => {}),
    ...overrides,
  };
}

const STORIES: LobbyStoryItem[] = [
  {
    id: 's0',
    title: '雨停之前老宅',
    playerCount: 6,
    durationLabel: '约 240 分钟',
    cover: null,
    synopsis: '暴雨封山的老宅里，每个人都有一句不能在天亮前说出口的话。',
    roles: [
      { id: 'r0', name: '沈知微', intro: '茶庄大小姐' },
      { id: 'r1', name: '顾言', intro: '住店画师' },
    ],
  },
  {
    id: 's1',
    title: '暴雨封山老宅里的秘密信件',
    playerCount: 7,
    cover: null,
    roles: [{ id: 'r2', name: '陆明' }],
  },
];

beforeEach(() => {
  jest.useFakeTimers();
  mockWindowDims = { width: 1194, height: 834 };
  mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };
  mockTimingCalls.length = 0;
  mockSharedValues.length = 0;
  mockCapturedStyles.clear();
  mockCapturedLayoutHandlers.clear();
  mockCapturedPointerEvents.clear();
  mockCapturedFadeMaskStyle = null;
  mockCapturedFadeMaskStops = null;
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Fix 1: Android Back disconnect confirmation dialog & typed modal contracts', () => {
  test.each<Stage>(['lobby', 'waitingStory', 'opened', 'pickRole'])(
    'Android Back in %s opens confirmation dialog, second Back / stay dismisses, leave calls disconnect',
    stage => {
      mockApp = makeBaseApp({ stage });
      const { container, unmount } = mount(<RootRouter forceCameraUnavailable={false} />);

      // First Back opens confirmation dialog without disconnecting
      act(() => {
        expect(mockBackRegistry.dispatch()).toBe(true);
      });
      expect(mockApp.disconnect).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).not.toBeNull();
      expect(container.textContent).toContain('断开主持电脑？');
      expect(container.textContent).toContain('取消');
      expect(container.textContent).toContain('断开');

      // Second Back dismisses dialog (higher priority) without disconnecting
      act(() => {
        expect(mockBackRegistry.dispatch()).toBe(true);
      });
      expect(mockApp.disconnect).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).toBeNull();

      // Open again and tap 继续等待
      act(() => {
        mockBackRegistry.dispatch();
      });
      const stayBtn = container.querySelector('[data-testid="disconnect-confirm-stay"]') as HTMLButtonElement;
      act(() => stayBtn.click());
      expect(mockApp.disconnect).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).toBeNull();

      // Open again and tap 断开连接
      act(() => {
        mockBackRegistry.dispatch();
      });
      const leaveBtn = container.querySelector('[data-testid="disconnect-confirm-leave"]') as HTMLButtonElement;
      act(() => leaveBtn.click());
      expect(mockApp.disconnect).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).toBeNull();

      unmount();
    },
  );

  test('disconnect confirmation auto-dismisses when app.stage leaves setup', () => {
    mockApp = makeBaseApp({ stage: 'waitingStory' });
    const { container, rerender, unmount } = mount(<RootRouter forceCameraUnavailable={false} />);

    act(() => {
      mockBackRegistry.dispatch();
    });
    expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).not.toBeNull();

    mockApp = makeBaseApp({ stage: 'inGame', section: 'talk', downloadSkipped: true });
    rerender(<RootRouter forceCameraUnavailable={false} />);
    expect(container.querySelector('[data-testid="disconnect-confirm-modal"]')).toBeNull();

    // In-game Back behavior remains unchanged
    act(() => {
      mockBackRegistry.dispatch();
    });
    expect(mockApp.select).toHaveBeenCalledWith('book');
    expect(mockApp.disconnect).not.toHaveBeenCalled();

    unmount();
  });

  test('rolePdfExport.web and rolePdfExport (web) return typed NATIVE_ONLY error without iPad copy', async () => {
    const webMod = require('../src/data/rolePdfExport.web');
    const webRes = await webMod.exportRolePdf(makeBaseApp());
    expect(webRes).toEqual({
      ok: false,
      code: 'NATIVE_ONLY',
      message: 'PDF 导出请在平板端使用',
    });
    expect(webRes.message).not.toContain('iPad');

    const rn = require('react-native');
    const prevOs = rn.Platform.OS;
    rn.Platform.OS = 'web';
    let nativeMod!: typeof import('../src/data/rolePdfExport');
    jest.isolateModules(() => {
      jest.doMock('expo-print', () => ({ printToFileAsync: jest.fn() }));
      jest.doMock('expo-sharing', () => ({ shareAsync: jest.fn() }));
      jest.doMock('expo-file-system', () => ({ Directory: class {}, File: class {} }));
      nativeMod = require('../src/data/rolePdfExport');
    });
    try {
      const nativeWebRes = await nativeMod.exportRolePdf(makeBaseApp() as any);
      const nativeVerifyRes = await nativeMod.verifyRolePdfAccess(makeBaseApp() as any);
      expect(nativeWebRes).toEqual({
        ok: false,
        code: 'NATIVE_ONLY',
        message: 'PDF 导出请在平板端使用',
      });
      expect(nativeVerifyRes).toEqual({
        ok: false,
        code: 'NATIVE_ONLY',
        message: 'PDF 导出请在平板端使用',
      });
    } finally {
      rn.Platform.OS = prevOs;
    }
  });

  test('v3 Export drives nativeOnly UI from nativeOnly prop', () => {
    const onClose = jest.fn();
    const onRetry = jest.fn();
    const baseProps: ExportProps & { visible: boolean; onClose: () => void } = {
      visible: true,
      stage: 'failed',
      error: 'PDF 导出请在平板端使用',
      nativeOnly: true,
      cover: null,
      roleName: '沈知微',
      total: 12,
      opened: 4,
      progress: 0,
      onExport: jest.fn(),
      onShare: jest.fn(),
      onRetry,
      onClose,
    };

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} />
      </V2Provider>,
    );
    expect(container.textContent).toContain('要在平板上存');
    expect(container.textContent).toContain('知道了');
    const actionBtn = () => container.querySelector('[data-testid="export-go"]') as HTMLButtonElement;
    act(() => actionBtn().click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();

    // Generic failure without nativeOnly falls back to retryable state
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} error="生成超时" nativeOnly={false} />
      </V2Provider>,
    );
    expect(container.textContent).toContain('没存成');
    expect(container.textContent).toContain('再试一次');
    act(() => actionBtn().click());
    expect(onRetry).toHaveBeenCalledTimes(1);

    unmount();
  });

  test('ReadingSettingsModal renders v3 Settings controls (paper tone, layout, theme, glass)', () => {
    const props: ReadingSettingsModalProps = {
      visible: true,
      layout: 'fit',
      onChangeLayout: jest.fn(),
      themeMode: 'night',
      onChangeThemeMode: jest.fn(),
      paperTone: 'orig',
      onChangePaperTone: jest.fn(),
      flipMode: 'swipe',
      onChangeFlipMode: jest.fn(),
      glass: 'regular',
      onChangeGlass: jest.fn(),
      onClose: jest.fn(),
    };
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ReadingSettingsModal {...props} />
      </V2Provider>,
    );
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="set-tone-orig"]')).not.toBeNull();
    expect(container.textContent).toContain('一次看');
    expect(container.textContent).toContain('屏幕');
    expect(container.textContent).toContain('浮着的按钮');
    unmount();
  });
});

describe('Fix 2: Lobby layout overlap & vertical cover title scaling', () => {
  test('4:3 portrait (768x1024, insets top=24 bottom=20) uses flow layout with zero overlap and topBar clearance', () => {
    mockWindowDims = { width: 768, height: 1024 };
    mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <LobbyView stories={STORIES} hostAddress="192.168.1.20" />
      </V2Provider>,
    );

    const stageStyle = mockCapturedStyles.get('lobby-stage');
    const carouselStyle = mockCapturedStyles.get('lobby-carousel');
    const infoStyle = mockCapturedStyles.get('lobby-info');
    const pickStyle = mockCapturedStyles.get('lobby-pick-wrap');

    expect(stageStyle).toBeDefined();
    // topBar bottom is 14 + 24 + 52 = 90
    expect(Number(stageStyle?.paddingTop)).toBeGreaterThan(90);
    // All sections participate in vertical flow (not overlapping via independent absolute top/bottom)
    expect(carouselStyle?.position).not.toBe('absolute');
    expect(infoStyle?.position).not.toBe('absolute');
    expect(pickStyle?.position).not.toBe('absolute');
    // Carousel scales down to fit 768x1024 comfortably above lobby-info + 136px HoldDial + dots
    expect(Number(carouselStyle?.height)).toBeLessThan(Math.round(600 * (1024 / 1194)));
    // First-frame cover vertical title scales with s * carouselScale (no pre-onLayout size jump)
    const firstCover = container.querySelector('[data-testid="lobby-cover-s0"]') as HTMLElement;
    const firstCoverChar = firstCover.querySelector('span') as HTMLElement;
    const firstCoverCharStyle = JSON.parse(firstCoverChar.getAttribute('data-style') || '{}');
    expect(Number(firstCoverCharStyle.fontSize)).toBeGreaterThanOrEqual(12);
    expect(Number(firstCoverCharStyle.fontSize)).toBeLessThan(Math.round(60 * (1024 / 1194)));
    expect(container.querySelector('[data-testid="lobby-synopsis"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="lobby-dots"]')).not.toBeNull();

    unmount();
  });

  test('Android landscape with tall status bar (insets.top=36, s=0.85) starts carousel strictly below topBar', () => {
    mockWindowDims = { width: 1015, height: 709 };
    mockInsets = { top: 36, right: 0, bottom: 0, left: 0 };

    const { unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <LobbyView stories={STORIES} hostAddress="192.168.1.20" />
      </V2Provider>,
    );

    const stageStyle = mockCapturedStyles.get('lobby-stage');
    const topBarBottom = 14 + 36 + 52; // 102
    expect(Number(stageStyle?.paddingTop)).toBeGreaterThan(topBarBottom);

    unmount();
  });

  test('StoryCoverArt clamps vertical CJK title size inside compact bounds at s=0.75 and s=0.6', () => {
    for (const [cardW, cardH, title, titleSize, titleTop, titleRight] of [
      [215, 315, '雨停之前老宅', 52, 30, 28],
      [215, 315, '暴雨封山老宅里的秘密信件', 52, 30, 28],
      [172, 252, '雨停之前老宅', 52, 30, 28],
      [172, 252, '暴雨封山老宅里的秘密信件', 52, 30, 28],
    ] as const) {
      mockCapturedLayoutHandlers.clear();
      const { container, unmount } = mount(
        <V2Provider dark glass="regular" reduced={false}>
          <StoryCoverArt
            title={title}
            source={null}
            publicCover
            titleSize={titleSize}
            titleTop={titleTop}
            titleRight={titleRight}
          />
        </V2Provider>,
      );

      const onLayout = mockCapturedLayoutHandlers.get('story-cover-title-fallback');
      expect(onLayout).toBeDefined();
      act(() => {
        onLayout!({ nativeEvent: { layout: { width: cardW, height: cardH } } });
      });

      const chars = Array.from(container.querySelectorAll('span'));
      expect(chars.length).toBe([...title].length);
      const charStyle = JSON.parse(chars[0]!.getAttribute('data-style') || '{}');
      const effSize = Number(charStyle.fontSize);
      const colCount = Math.ceil([...title].length / 6);
      const maxColChars = Math.min(6, [...title].length);
      expect(effSize).toBeGreaterThanOrEqual(12);
      expect(Math.min(titleTop, Math.floor(cardH * 0.14)) + maxColChars * effSize * 1.06).toBeLessThanOrEqual(cardH);
      expect(Math.min(titleRight, Math.floor(cardW * 0.14)) + colCount * effSize * 1.15).toBeLessThanOrEqual(cardW);

      unmount();
    }
  });
});

describe('Fix 3: Hold confirmation ring flicker & lobby busy state conflation', () => {
  test('HoldDial async completion keeps progress=1 across early release and busy=true commit with zero backward timing', () => {
    const onDone = jest.fn();
    const renderDial = (busy: boolean) => (
      <V2Provider dark glass="regular" reduced={false}>
        <HoldDial testID="async-hold" label="按住选定" holdMs={500} busy={busy} onDone={onDone} />
      </V2Provider>
    );

    const { container, rerender, unmount } = mount(renderDial(false));
    const dial = () => container.querySelector('[data-testid="async-hold"]') as HTMLButtonElement;

    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(mockTimingCalls.filter(c => c.toValue === 0)).toHaveLength(0);

    // User lifts finger right after completion, before React commits busy=true
    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(mockTimingCalls.filter(c => c.toValue === 0)).toHaveLength(0);

    // Caller commits busy=true within handoff window -> cancels handoff timer, stays at 1
    rerender(renderDial(true));
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(mockTimingCalls.filter(c => c.toValue === 0)).toHaveLength(0);

    // When busy completes -> smooth rewind with MOTION.holdBack
    rerender(renderDial(false));
    expect(mockSharedValues[0]!.value).toBe(0);
    expect(mockTimingCalls[mockTimingCalls.length - 1]).toEqual({
      toValue: 0,
      config: { ...MOTION.holdBack, reduceMotion: 'never' },
    });

    unmount();
  });

  test('LobbyView separates settings modal lock from HoldDial busy and disables covers without dimming', () => {
    const settingsProps: ReadingSettingsModalProps = {
      visible: true,
      layout: 'fit',
      onChangeLayout: jest.fn(),
      themeMode: 'night',
      onChangeThemeMode: jest.fn(),
      paperTone: 'orig',
      onChangePaperTone: jest.fn(),
      flipMode: 'swipe',
      onChangeFlipMode: jest.fn(),
      glass: 'regular',
      onChangeGlass: jest.fn(),
      onClose: jest.fn(),
    };
    const renderLobby = (extra: Partial<LobbyViewProps> = {}) => (
      <V2Provider dark glass="regular" reduced={false}>
        <LobbyView stories={STORIES} hostAddress="192.168.1.20" {...extra} />
      </V2Provider>
    );

    const { container, rerender, unmount } = mount(
      renderLobby({ busy: false, settingsModal: settingsProps }),
    );

    const holdBtn = container.querySelector('[data-testid="lobby-hold-select"]') as HTMLButtonElement;
    expect(holdBtn.disabled).toBe(true);
    expect(holdBtn.getAttribute('aria-busy')).toBe('false');
    expect((container.querySelector('[data-testid="lobby-change-pc-btn"]') as HTMLButtonElement).disabled).toBe(true);
    expect((container.querySelector('[data-testid="lobby-devices-btn"]') as HTMLButtonElement).disabled).toBe(true);
    expect((container.querySelector('[data-testid="lobby-settings-btn"]') as HTMLButtonElement).disabled).toBe(true);

    const cover1 = container.querySelector('[data-testid="lobby-cover-s1"]') as HTMLButtonElement;
    expect(cover1.disabled).toBe(true);
    expect(cover1.getAttribute('aria-disabled')).toBe('true');
    expect(mockCapturedStyles.get('lobby-cover-s1')?.opacity).not.toBe(0.45);

    // Also verify when busy=true without settings modal
    rerender(renderLobby({ busy: true, settingsModal: null }));
    const cover1Busy = container.querySelector('[data-testid="lobby-cover-s1"]') as HTMLButtonElement;
    expect(cover1Busy.disabled).toBe(true);
    expect(mockCapturedStyles.get('lobby-cover-s1')?.opacity).not.toBe(0.45);

    unmount();
  });
});

describe('Fix 4: Seat takeover countdown overlap & intro modal omission', () => {
  const takenOwner = '平板 aaaa（12秒前在线）\n约 33 秒后可接管 · 可请主持人释放座位';
  const roles: PickRole[] = [
    { id: 'r1', name: '沈知微', intro: '茶庄大小姐', face: null, art: null, page: null, state: 'taken', owner: takenOwner },
    { id: 'r2', name: '顾言', intro: '住店画师', face: null, art: null, page: null, state: 'free' },
  ];

  const basePickProps = (overrides: Partial<PickViewProps> = {}): PickViewProps => ({
    title: '雨停之前',
    roles,
    selectedId: 'r1',
    onSelect: jest.fn(),
    phase: 'pick',
    joined: 1,
    holdMs: 850,
    onHoldStart: jest.fn(),
    onHoldCancel: jest.fn(),
    onClaim: jest.fn(),
    onTakeover: jest.fn(),
    onContinue: jest.fn(),
    onDismissError: jest.fn(),
    onPickAgain: jest.fn(),
    onRetry: jest.fn(),
    onChangePc: jest.fn(),
    onSeat: jest.fn(),
    onSettings: jest.fn(),
    ...overrides,
  });

  test('landscape reserves rowWidth for taken owner, disables pointer interception, keeps avatars tappable, and shows status in intro modal', () => {
    mockWindowDims = { width: 1194, height: 834 };
    const onSelect = jest.fn();

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PickView {...basePickProps({ selectedId: 'r2', onSelect })} />
      </V2Provider>,
    );
    const freeRowWidth = Number(mockCapturedFadeMaskStyle?.width);

    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PickView {...basePickProps({ selectedId: 'r1', onSelect })} />
      </V2Provider>,
    );
    const takenRowWidth = Number(mockCapturedFadeMaskStyle?.width);
    expect(takenRowWidth).toBeLessThan(freeRowWidth);
    expect(takenRowWidth).toBeGreaterThanOrEqual(120);
    // Gradient stops remain monotonic: [0, 1], [fadeStop, 1], [1, 0]
    expect(mockCapturedFadeMaskStops![1]![0]).toBeGreaterThanOrEqual(0);
    expect(mockCapturedFadeMaskStops![1]![0]).toBeLessThanOrEqual(1);

    const ownerEl = container.querySelector('[data-testid="role-owner"]') as HTMLElement;
    expect(ownerEl.textContent).toBe(takenOwner);
    expect(mockCapturedStyles.get('role-owner')?.textAlign).toBe('right');
    const ownerWrap = ownerEl.parentElement!;
    expect(ownerWrap.getAttribute('data-pointer-events')).toBe('none');
    const ownerWrapStyle = JSON.parse(ownerWrap.getAttribute('data-style') || '{}');
    expect(Number(ownerWrapStyle.maxWidth)).toBeGreaterThan(0);

    // Tapping another avatar switches selection immediately
    const seat1 = container.querySelector('[data-testid="role-seat-1"]') as HTMLButtonElement;
    act(() => seat1.click());
    expect(onSelect).toHaveBeenCalledWith('r2');

    // Opening character intro modal shows owner + countdown beside disabled claim dial
    const openIntroBtn = container.querySelector('[data-testid="role-open-intro"]') as HTMLButtonElement;
    act(() => openIntroBtn.click());
    const introOwner = container.querySelector('[data-testid="role-intro-owner"]') as HTMLElement;
    expect(introOwner).not.toBeNull();
    expect(introOwner.textContent).toBe(takenOwner);
    const introClaim = container.querySelector('[data-testid="role-intro-claim"]') as HTMLButtonElement;
    expect(introClaim.disabled).toBe(true);

    unmount();
  });

  test('portrait stacks role-owner above HoldDial without shrinking avatar strip or overlapping Toast', () => {
    mockWindowDims = { width: 768, height: 1024 };
    mockInsets = { top: 24, right: 0, bottom: 20, left: 0 };

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PickView {...basePickProps({ selectedId: 'r1' })} />
      </V2Provider>,
    );

    // Avatar strip keeps full width (768 - 40 - 150 = 578)
    expect(Number(mockCapturedFadeMaskStyle?.width)).toBe(578);

    const ownerEl = container.querySelector('[data-testid="role-owner"]') as HTMLElement;
    const ownerWrap = ownerEl.parentElement!;
    expect(ownerWrap.getAttribute('data-pointer-events')).toBe('none');
    const ownerWrapStyle = JSON.parse(ownerWrap.getAttribute('data-style') || '{}');
    expect(ownerWrapStyle.position).toBe('absolute');
    // Container bottom is 52 + db; 52 + 124 = 176 + db, 2 lines at lineHeight 19 -> top 214 + db < Toast 216 + db
    expect(Number(ownerWrapStyle.bottom)).toBe(124);
    expect(ownerEl.getAttribute('data-number-of-lines')).toBe('2');
    expect(ownerEl.getAttribute('data-ellipsize-mode')).toBe('tail');

    unmount();
  });
});
