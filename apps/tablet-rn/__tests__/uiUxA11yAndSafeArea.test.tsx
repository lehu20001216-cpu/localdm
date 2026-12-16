import React, { act } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import { LobbyScreen } from '../src/screens/LobbyScreen';
import { DownloadScreen } from '../src/screens/DownloadScreen';
import { RolePickScreen } from '../src/screens/RolePickScreen';
import { WaitingScreen } from '../src/screens/WaitingScreen';
import { CardsScreen } from '../src/screens/CardsScreen';
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
import { ReadingSheet } from '../src/components/ReadingSheet';
import { DevicesPopover } from '../src/components/DevicesPopover';
import { RoleSheet } from '../src/components/RoleSheet';
import { OverlaySecretPanel } from '../src/components/OverlaySecretPanel';
import type { TabletSubmissionItem } from '../src/data/models';

let mockApp: Record<string, unknown>;
let mockKeyboardInset = { value: 0 };
let mockWindow = { width: 1180, height: 820 };
let mockCameraPermission = { granted: false, canAskAgain: false };
const mockRequestCameraPermission = jest.fn(async () => mockCameraPermission);

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => mockKeyboardInset,
}));

jest.mock('../src/components/useSeatWallpaper', () => ({ useSeatWallpaper: () => ({}) }), {virtual:true});
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [mockCameraPermission, mockRequestCameraPermission],
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({
  SymbolView: () => null,
}));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    G: shape('g'),
    Line: shape('line'),
    LinearGradient: shape('linearGradient'),
    Path: shape('path'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of ['enabled', 'minDistance', 'activeOffsetX', 'failOffsetY', 'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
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
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  const AnimatedText = ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children);
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      Text: AnimatedText,
      createAnimatedComponent: (comp: unknown) => comp,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    ReduceMotion: { Never: 'never', Always: 'always', System: 'system' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useAnimatedStyle: (fn: () => Record<string, unknown>) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: jest.fn((v: number) => v),
    withSpring: jest.fn((v: number) => v),
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#fff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...a: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const SafeAreaInsetsContext = React.createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => React.useContext(SafeAreaInsetsContext),
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    StyleSheet: {
      flatten,
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Alert: { alert: jest.fn() },
    AppState: { addEventListener: () => ({remove(){}}) },
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => mockWindow,
    View: ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', testID ? { 'data-testid': testID } : null, children),
    TextInput: React.forwardRef(({ testID, accessibilityLabel, value, onChangeText }: {
      testID?: string;
      accessibilityLabel?: string;
      value?: string;
      onChangeText?: (t: string) => void;
    }, ref: React.Ref<{ focus: () => void }>) => {
      React.useImperativeHandle(ref, () => ({ focus: () => {} }));
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      });
    }),
    ScrollView: React.forwardRef(({ children, testID, keyboardShouldPersistTaps, contentContainerStyle }: {
      children?: React.ReactNode;
      testID?: string;
      keyboardShouldPersistTaps?: string;
      contentContainerStyle?: unknown;
    }, ref: React.Ref<{ scrollTo: () => void }>) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
      return React.createElement('div', {
        'data-testid': testID,
        'data-keyboard-taps': keyboardShouldPersistTaps,
        'data-content-style': JSON.stringify(flatten(contentContainerStyle)),
      }, children);
    }),
    Pressable: ({ children, style, onFocus, onHoverIn, onHoverOut, onPress, onPressIn, onPressOut, onBlur, disabled, accessibilityRole, accessibilityLabel, accessibilityState, hitSlop, testID }: {
      children?: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      onBlur?: () => void;
      onFocus?: () => void;
      onHoverIn?: () => void;
      onHoverOut?: () => void;
      style?: unknown;
      disabled?: boolean;
      accessibilityRole?: string;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean; expanded?: boolean; disabled?: boolean; busy?: boolean };
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
    }) =>
      React.createElement('button', {
        onClick: onPress,
        onPointerDown: onPressIn,
        onPointerUp: onPressOut,
        onFocus,
        onMouseOver: onHoverIn,
        onMouseOut: onHoverOut,
        onBlur,
        'data-visual': typeof style === 'function' ? JSON.stringify(flatten(style({ pressed: false }))) : undefined,
        'data-down': typeof style === 'function' ? JSON.stringify(flatten(style({ pressed: true }))) : undefined,
        disabled,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'aria-selected': accessibilityState?.selected,
        'aria-expanded': accessibilityState?.expanded,
        'aria-disabled': accessibilityState?.disabled,
        'aria-busy': accessibilityState?.busy,
        'data-testid': testID,
        'data-hitslop': hitSlop !== undefined ? JSON.stringify(hitSlop) : undefined,
      }, typeof children === 'function' ? (children as Function)({ pressed: false }) : children),
  };
});
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    deep: '#120609',
    blobA: '#411424',
    panel: '#131816',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    inkFaint: '#333',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    glassFillTop: '#333',
    glassBorder: '#555',
    glassHighlight: '#777',
    line: '#444',
    on: '#000',
    ok: '#0a0',
    warn: '#fa0',
    high: '#a00',
    paper: '#f5efe2',
    paperInk: '#2c1e16',
    scrim: 'rgba(0,0,0,0.5)',
    shade: 'rgba(0,0,0,0.6)',
    isDark: true,
  }),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
  safeWithDelay: (_d: number, v: unknown) => v,
  safeWithSequence: (...v: unknown[]) => v[0],
}));
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => null,
  designRuleFor: () => null,
  designTransition: () => null,
}));
jest.mock('../src/theme/cssMotion', () => {
  const React = require('react');
  const RN = require('react-native');
  return {
    MotionView: RN.View,
    MotionText: RN.Text,
    MotionPressable: RN.Pressable,
    designPalette: (p: unknown) => p,
  };
});
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => (visible ? children ?? null : null),
}));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/DesignOverlayLayers', () => ({
  DesignGlowLayer: () => null,
  DesignSweepLayer: () => null,
}));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => 'wall'),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: () => ({ kind:'none',uri:null }),
  cardImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
}));
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true })),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(fn: (container: HTMLElement, root: ReturnType<typeof createRoot>) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const origW = globalThis.window;
    const origD = globalThis.document;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const origAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      globalThis.window = origW;
      globalThis.document = origD;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = origAct;
    }
  };
}

function makeBaseApp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    api: {},
    serverAddress: '192.168.1.20:5188',
    online: true,
    isAdmin: true,
    showDemoMode: false,
    stage: 'waitingStory',
    section: 'cards',
    night: 'dim',
    readingLayout: 'orig',
    themePref: 'dark',
    paperTone: 'orig',
    flipMode: 'slide',
    glassStyle: 'regular',
    talkMode: 'hold',
    rolePageCount: 6,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微' },
    pendingFocusCardId: null,
    downloadTotalBytes: 10 * 1024 * 1024,
    downloadSpaceShortage: null,
    downloadFailed: false,
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerCache: {
      total: 4,
      ready: 2,
      usedBytes: 5 * 1024 * 1024,
      busy: true,
      complete: false,
      lastError: null,
      authorizedPaths: ['/tablet/role/source/1', '/tablet/cards/c1'],
      readyPaths: new Set(['/tablet/role/source/1']),
    },
    ui: {
      phaseTitle: '第一幕',
      phaseIndex: 1,
      phaseCount: 5,
    },
    readerNotes: {
      isBound: true,
      draftText: '时间线记要',
      activeNoteEntryId: null,
      entries: [{ id: 'n1', page: 3, phaseTitle: '第一幕', text: '大厅钟声', createdAt: '10:00' }],
      setDraftText: jest.fn(),
      addText: jest.fn(),
      removeEntry: jest.fn(),
      triggerNoteFlash: jest.fn(),
    },
    catalog: {
      storyTitle: '雨停之前',
      storyState: 'None',
      roles: [{ roleId: 'r1', displayName: '沈知微' }],
      cards: [
        { cardId: 'c1', displayName: '书房信笺', groupName: '书房', sourceOrder: 1, isAvailable: true, hasBack: true },
      ],
      devices: [
        { id: 'd1', label: '1号平板', isAdmin: true, isSelf: true, roleName: '沈知微', online: true },
        { id: 'd2', label: '2号平板', isAdmin: false, isSelf: false, roleName: '顾言', online: true },
      ],
    },
    adminActionContext: () => ({ sessionId: 's', contentGeneration: 1, phaseId: 'p1', expectedRevision: 1 }),
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
    fetchPackages: jest.fn(async () => [
      { id: 'p1', title: '雨停之前', playerCount: 6, synopsis: '简介', roles: [{ name: '沈知微' }] },
    ]),
    cardView: () => ({ seen: false, showBack: false }),
    hasInspectedCard: () => false,
    recordCardView: jest.fn(async () => {}),
    toggleCardSeen: jest.fn(async () => {}),
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    disconnect: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    autoConnect: jest.fn(async () => {}),
    skipDownload: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    cancelReaderCache: jest.fn(),
    clearReaderCache: jest.fn(async () => {}),
    enterRolePick: jest.fn(),
    setReleasedNotice: jest.fn(),
    release: jest.fn(),
    ...overrides,
  };
}

function readStyle(el: HTMLElement | null): Record<string, unknown> {
  if (!el) throw new Error('目标节点不存在');
  return JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}

describe('P1 UI/UX 安全区、键盘避让与无障碍语义', () => {
  beforeEach(() => {
    mockWindow = { width: 1180, height: 820 };
    mockKeyboardInset = { value: 0 };
    mockCameraPermission = { granted: false, canAskAgain: false };
    mockRequestCameraPermission.mockClear();
  });

  test('ConnectScreen 接入 SafeAreaInsets、ScrollView 键盘避让与无障碍语义', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    mockKeyboardInset = { value: 420 };
    const insets = { top: 44, right: 20, bottom: 34, left: 20 };

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <ConnectScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });

    const tbarStyle = readStyle(container.querySelector('[data-testid="connect-tbar"]'));
    expect(tbarStyle.top).toBe(58);
    expect(tbarStyle.left).toBe(40);
    expect(tbarStyle.right).toBe(40);

    const scroll = container.querySelector<HTMLElement>('[data-testid="connect-scroll"]')!;
    expect(scroll).not.toBeNull();
    expect(scroll.getAttribute('data-keyboard-taps')).toBe('handled');

    const panelStyle = readStyle(container.querySelector('[data-testid="connect-panel"]'));
    const transform = panelStyle.transform as Array<{ translateY: number }>;
    expect(transform[0]?.translateY).toBeLessThan(0);

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-testid="connect-submit-btn"]')!;
    expect(submitBtn.getAttribute('role')).toBe('button');
    expect(submitBtn.getAttribute('aria-label')).toBeTruthy();
    const slop = JSON.parse(submitBtn.getAttribute('data-hitslop')!) as { top: number; bottom: number };
    expect(42 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);

    const modeScan = container.querySelector<HTMLButtonElement>('[data-testid="connect-mode-scan"]')!;
    expect(modeScan.getAttribute('role')).toBe('button');
    expect(modeScan.getAttribute('aria-label')).toBe('扫码');
    expect(container.querySelector('[aria-label="打开相机设置"]')).not.toBeNull();
  }));

  test('自动发现时显示搜索状态与失败恢复方式', withDom(async (container, root) => {
    mockApp = makeBaseApp({ stage: 'connect', discoveryStatus: 'probingSaved' });
    await act(async () => root.render(<ConnectScreen />));
    expect(container.textContent).toContain('正在找上次连过的电脑');

    mockApp = makeBaseApp({ stage: 'connect', discoveryStatus: 'searching' });
    await act(async () => root.render(<ConnectScreen />));

    const submit = container.querySelector<HTMLButtonElement>('[data-testid="connect-submit-btn"]')!;
    expect(container.textContent).toContain('正在局域网里找主持电脑');
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute('aria-busy')).toBe('true');

    mockApp = makeBaseApp({ stage: 'connect', discoveryStatus: 'notFound' });
    await act(async () => root.render(<ConnectScreen />));

    expect(container.textContent).toContain('没找到，扫电脑上的二维码或输入房间码');
    expect(submit.disabled).toBe(false);
    expect(submit.getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('[data-testid="connect-room-code-input"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="connect-toggle-ip-mode"]')).not.toBeNull();
  }));

  test('首次进入原生扫码只请求一次相机权限', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    mockCameraPermission = { granted: false, canAskAgain: true };

    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).toHaveBeenCalledTimes(1);
  }));

  test('模拟夹具与已授权扫码不弹相机权限', withDom(async (container, root) => {
    mockCameraPermission = { granted: false, canAskAgain: true };
    mockApp = makeBaseApp({ showDemoMode: true });
    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).not.toHaveBeenCalled();

    mockCameraPermission = { granted: true, canAskAgain: false };
    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).not.toHaveBeenCalled();
  }));

  test('LobbyScreen / DownloadScreen / WaitingScreen 接入安全区内边距与交互无障碍', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    const insets = { top: 44, right: 20, bottom: 34, left: 20 };

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <LobbyScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const lobbyTbar = readStyle(container.querySelector('[data-testid="lobby-tbar"]'));
    expect(lobbyTbar.top).toBe(58);
    expect(lobbyTbar.left).toBe(36);
    expect(lobbyTbar.right).toBe(36);

    const lobbyCover = container.querySelector<HTMLButtonElement>('[data-testid="lobby-cover-p1"]')!;
    expect(lobbyCover).not.toBeNull();
    expect(lobbyCover.getAttribute('role')).toBe('button');
    expect(lobbyCover.getAttribute('aria-label')).toContain('雨停之前');

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <DownloadScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const dlActions = readStyle(container.querySelector('[data-testid="download-actions"]'));
    expect(Number(dlActions.bottom)).toBeGreaterThanOrEqual(46);
    const skipBtn = container.querySelector<HTMLButtonElement>('[data-testid="download-enter-btn"]')!;
    expect(skipBtn.getAttribute('role')).toBe('button');
    expect(skipBtn.getAttribute('aria-label')).toBe('先进去玩');

    mockApp = makeBaseApp({
      catalog: {
        ...(makeBaseApp().catalog as Record<string, unknown>),
        storyState: 'Ready',
      },
    });
    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <WaitingScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const waitTop = readStyle(container.querySelector('[data-testid="waiting-topbar"]'));
    expect(waitTop.top).toBe(58);
    expect(waitTop.left).toBe(36);
    const goPickBtn = container.querySelector<HTMLButtonElement>('[data-testid="waiting-pick-btn"]')!;
    expect(goPickBtn.getAttribute('role')).toBe('button');
    expect(goPickBtn.getAttribute('aria-label')).toBe('去选角色');
  }));

  test('CardsScreen 核心交互控件具备 accessibilityRole、accessibilityLabel 与热区', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    await act(async () => {
      root.render(<CardsScreen />);
    });

    for (const id of ['cards-layout-btn', 'grid-card-c1', 'cards-toc-书房']) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('role')).toBe('button');
      expect(btn!.getAttribute('aria-label')).toBeTruthy();
    }
    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="cards-search-input"]');
    expect(searchInput).not.toBeNull();
    expect(searchInput!.getAttribute('aria-label')).toBe('搜索线索');
  }));

  test('ReadingSheet / DevicesPopover / RoleSheet / OverlaySecretPanel 补齐无障碍语义', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    const submission: TabletSubmissionItem = {
      submissionId: 'sub-1',
      title: '你的选择',
      kind: 'SecretChoice',
      options: ['留在书房', '前往大厅'],
      allowMultiple: false,
      mySubmission: null,
      submittedCount: 0,
      requiredCount: 2,
      allCollected: false,
      revealed: false,
    };

    await act(async () => {
      root.render(
        <>
          <ReadingSheet
            visible
            onClose={jest.fn()}
            wallpaperUri={null}
            wallpaperBusy={false}
            wallpaperError={null}
            onChooseWallpaper={jest.fn()}
            onResetWallpaper={jest.fn()}
          />
          <DevicesPopover visible onClose={jest.fn()} anchor="left" />
          <RoleSheet visible onClose={jest.fn()} />
          <OverlaySecretPanel
            primary={submission}
            secondary={{ ...submission, submissionId: 'pin', kind: 'Passcode', options: [], allowMultiple: false }}
            selected={['留在书房']}
            draftVal="1234"
            maskedCount={0}
            sent={false}
            online
            sending={false}
            onPickOption={jest.fn()}
            onChangeCode={jest.fn()}
            onChangeShort={jest.fn()}
            onSubmit={jest.fn()}
          />
        </>,
      );
    });

    const ids = [
      'rset-close-btn',
      // 设备列表改成只读，设备行不再是按钮。
      'role-release-hold',
      'secret-opt-press-0',
      'secret-code',
      'secret-submit-btn',
    ];
    for (const id of ids) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('role')).toBe('button');
      expect(btn!.getAttribute('aria-label')).toBeTruthy();
    }
  }));
});

for (const n of [3,5,12]) {
  test('选角 ' + n + ' 人的简介、换电脑和设置', withDom(async (container, root) => {
    const roles = Array.from({length:n}, (_,i)=>({roleId:'r'+i, displayName:'角色'+i, publicDescription:'介绍'+i}));
    const disconnect=jest.fn();
    mockApp = makeBaseApp({stage:'pickRole', myRoleId:null, ownsOrFree:()=>true, disconnect,
      stopSeatHold:jest.fn(), catalog:{storyTitle:'测试',roles,claimedRoles:new Set(),mine:''}});
    await act(async()=>root.render(<RolePickScreen/>));
    const button = (id:string)=>container.querySelector<HTMLButtonElement>('[data-testid="'+id+'"]')!;
    expect(container.querySelectorAll('[data-testid^="role-seat-"]')).toHaveLength(n);
    await act(async()=>button('role-seat-'+(n-1)).click());
    await act(async()=>button('role-open-intro').click());
    expect(container.textContent).toContain('介绍'+(n-1));
    expect(button('role-intro-claim')).toBeTruthy();
    await act(async()=>button('role-intro-close').click());
    await act(async()=>button('rolepick-change-pc-btn').click());
    expect(disconnect).toHaveBeenCalledTimes(1);
    await act(async()=>button('tool-settings-btn').click());
    expect(container.textContent).toContain('阅读设置');
  }));
}

  test('A5 平板入座等候页向所有平板展示当前在线管理员名单（支持多位）', withDom(async (container, root) => {
    const roles = [{ roleId: 'r1', displayName: '甲' }, { roleId: 'r2', displayName: '乙' }];
    mockApp = makeBaseApp({
      stage: 'waitingSeats',
      myRoleId: 'r1',
      isAdmin: false,
      ownsOrFree: () => true,
      stopSeatHold: jest.fn(),
      ui: { adminRoleNames: ['甲', '乙'], phases: [], controls: [] },
      catalog: { storyTitle: '测试', roles, claimedRoles: new Set(['r1', 'r2']), mine: 'r1' },
    });
    await act(async () => root.render(<RolePickScreen />));
    expect(container.querySelector('[data-testid="seat-admin-names"]')?.textContent).toBe('管理员：甲、乙');
  }));

test('离线入座必须确认；取消和原平板重连都不能发出接管', withDom(async(container,root)=>{
  const claim=jest.fn(async()=> '未接管');
  const owner={roleId:'r1',online:false,isSelf:false,takeoverToken:'offer'};
  mockApp=makeBaseApp({stage:'pickRole',myRoleId:null,online:true,ownsOrFree:()=>false,claim,stopSeatHold:jest.fn(),
    catalog:{storyTitle:'测试',roles:[{roleId:'r1',displayName:'甲'}],claimedRoles:new Set(['r1']),mine:'',devices:[owner]}});
  const takeoverBtn=()=>container.querySelector<HTMLButtonElement>('[data-testid="role-takeover"]');
  const holdBtn=()=>container.querySelector<HTMLButtonElement>('[data-testid="role-hold-claim"]');
  const cancelBtn=()=>container.querySelector<HTMLButtonElement>('button[aria-label="取消"]');
  const confirmBtn=()=>container.querySelector<HTMLButtonElement>('button[aria-label="确认接管"]');
  await act(async()=>root.render(<RolePickScreen/>));
  expect(takeoverBtn()!.textContent).toContain('接管座位');
  await act(async()=>takeoverBtn()!.click());
  expect(container.textContent).toContain('超过 45 秒');
  await act(async()=>cancelBtn()!.click());
  expect(claim).not.toHaveBeenCalled();
  await act(async()=>takeoverBtn()!.click());
  owner.online=true;
  await act(async()=>root.render(<RolePickScreen/>));
  expect(confirmBtn()).toBeNull();
  expect(holdBtn()!.disabled).toBe(true);
  expect(claim).not.toHaveBeenCalled();
  owner.online=false;
  owner.takeoverToken='new-offer';
  await act(async()=>root.render(<RolePickScreen/>));
  await act(async()=>takeoverBtn()!.click());
  await act(async()=>confirmBtn()!.click());
  expect(claim).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledWith('r1','new-offer');
}));

test('入座按住提前松手不认领，按满只提交一次，确认前不庆祝，失败能重选', withDom(async(container,root)=>{
  const {notificationAsync}=require('expo-haptics');
  notificationAsync.mockClear();
  const roles=['甲','乙','丙'].map(roleId=>({roleId,displayName:roleId}));
  let resolve!: (v:string|null)=>void;
  const claim=jest.fn(()=>new Promise<string|null>(r=>{resolve=r;}));
  const startSeatHold=jest.fn(), stopSeatHold=jest.fn();
  mockApp=makeBaseApp({stage:'pickRole',myRoleId:null,ownsOrFree:()=>true,startSeatHold,stopSeatHold,claim,
    catalog:{storyTitle:'测试',roles,claimedRoles:new Set(),mine:''}});
  const button=(id:string)=>container.querySelector<HTMLButtonElement>('[data-testid="'+id+'"]')!;
  const dispatch=async(name:string)=>act(async()=>{
    button('role-hold-claim').dispatchEvent(new window.Event(name,{bubbles:true}));
  });
  jest.useFakeTimers();
  try {
    await act(async()=>root.render(<RolePickScreen/>));
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(180));
    await dispatch('pointerup');
    await act(async()=>jest.advanceTimersByTime(1000));
    expect(startSeatHold).toHaveBeenCalledWith('甲');
    expect(stopSeatHold).toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(920));
    expect(claim).toHaveBeenCalledTimes(1);
    expect(button('role-hold-claim').getAttribute('aria-busy')).toBe('true');
    expect(container.textContent).not.toContain('已入座');
    expect(notificationAsync).not.toHaveBeenCalled();
    await act(async()=>resolve('刚被别人选走了，换一个吧'));
    expect(container.textContent).toContain('刚被别人选走了');
    expect(notificationAsync).not.toHaveBeenCalled();
    await act(async()=>button('role-seat-1').click());
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(920));
    expect(claim).toHaveBeenLastCalledWith('乙');
    await act(async()=>{mockApp.myRoleId='乙'; mockApp.stage='waitingSeats';resolve(null);});
    expect(notificationAsync).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('已入座，等其他人');
    expect(button('seat-skip')).toBeTruthy();
    await act(async()=>button('tool-settings-btn').click());
    expect(container.textContent).toContain('阅读设置');
  } finally {jest.useRealTimers();}
}));

test('interrupts a hold when disabled, then permits a fresh full hold', withDom(async (container, root) => {
  const { HoldButton } = require('../src/components/HoldButton');
  const complete = jest.fn();
  const confirm = (disabled: boolean) =>
    <HoldButton durationMs={800} onComplete={complete} disabled={disabled} label="确认" />;
  const pending = new Map<number, FrameRequestCallback>();
  const raf = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  let id = 0;
  globalThis.requestAnimationFrame = (cb) => { pending.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = (n) => { if (n != null) pending.delete(n); };
  const frame = async (ms: number) => act(async () => {
    for (const [n, cb] of [...pending]) { pending.delete(n); cb(ms); }
  });
  try {
    await act(async () => root.render(confirm(false)));
    const btn = container.querySelector('button')!;
    const press = async () => act(async () => { btn.dispatchEvent(new window.Event('pointerdown', { bubbles: true })); });
    await press();
    await frame(100);
    expect(pending.size).toBe(1);
    await act(async () => root.render(confirm(true)));
    expect(pending.size).toBe(0);
    await frame(980);
    expect(complete).not.toHaveBeenCalled();
    await act(async () => root.render(confirm(false)));
    await press();
    await frame(1000);
    await frame(1700);
    expect(complete).not.toHaveBeenCalled();
    await frame(1810);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(pending.size).toBe(0);
  } finally {
    globalThis.requestAnimationFrame = raf;
    globalThis.cancelAnimationFrame = cancel;
  }
}));

describe('control feedback and target invariants', () => {
  test('preserves previous touch areas and covers both platform floors', () => {
    const { hitArea, targetFor } = require('../src/theme/touch');
    for (const [platform, expected] of [['ios', 44], ['android', 48]] as const) {
      expect(targetFor(platform)).toBe(expected);
      for (const size of [18, 24, 28, 32, 36, 40, 44, 48, 52]) {
        const slop = hitArea(size, undefined, platform);
        expect(size + slop * 2).toBeGreaterThanOrEqual(expected);
        expect(hitArea(size, 16, platform)).toBeGreaterThanOrEqual(16);
        const box = hitArea(size, { top: 18, right: 12 }, platform);
        expect(box.top).toBeGreaterThanOrEqual(18);
        expect(box.right).toBeGreaterThanOrEqual(12);
        expect(size + box.bottom + box.top).toBeGreaterThanOrEqual(expected);
      }
    }
  });

  test('six visual states have stable precedence, even when a press is interrupted', () => {
    const { controlState } = require('../src/theme/touch');
    const { setPressScale } = require('../src/theme/controlFeedback');
    const down = require('../src/theme/designEasing').timing('common.pressScale');
    const r = require('react-native-reanimated');
    const { MOTION } = require('../src/theme/tokens');
    const scale = { value: 1 };
    expect(controlState(false, false, false, false, false)).toBe('default');
    expect(controlState(false, false, false, false, true)).toBe('hover');
    expect(controlState(false, false, false, true, true)).toBe('focus-visible');
    expect(controlState(false, false, true, true, true)).toBe('pressed');
    expect(controlState(true, false, true, true, true)).toBe('disabled');
    expect(controlState(true, true, true, true, true)).toBe('loading');
    r.cancelAnimation.mockClear();
    r.withSpring.mockClear();
    r.withTiming.mockClear();
    setPressScale(scale, down, false);
    expect(scale.value).toBeLessThan(1);
    expect(r.withTiming).toHaveBeenCalledWith(MOTION.pressScale, down);
    setPressScale(scale, null, false);
    expect(r.withSpring).toHaveBeenCalledWith(1, MOTION.springConfig);
    setPressScale(scale, down, false);
    setPressScale(scale, down, true);
    expect(scale.value).toBe(1);
    expect(r.withTiming).toHaveBeenCalledTimes(2);
    expect(r.withSpring).toHaveBeenCalledTimes(1);
    expect(r.cancelAnimation).toHaveBeenCalledTimes(4);
  });
});

test('button surface keeps the callback, target, reduced opacity and focus after pointer use', withDom(async (container, root) => {
  const { ActionPressable } = require('../src/components/ActionPressable');
  const tap = jest.fn();
  const surface = (disabled = false, busy = false, hidden = false) => (
    <ActionPressable
      disabled={disabled}
      onPress={tap}
      hitSlop={4}
      style={[{ minHeight: 48 }, hidden && { opacity: 0 }]}
      accessibilityState={{ disabled, busy }}
    />
  );
  await act(async () => root.render(surface()));
  const button = container.querySelector('button')!;
  const readStyle = (down = false) => JSON.parse(button.getAttribute(down ? 'data-down' : 'data-visual')!);
  expect(readStyle()).toEqual({ minHeight: 48 });
  expect(readStyle(true).outlineWidth).toBe(2);
  expect(button.getAttribute('data-hitslop')).toBe('4');
  await act(async () => { button.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true })); });
  expect(readStyle().outlineWidth).toBe(1);
  await act(async () => { button.focus(); button.click(); });
  expect(readStyle().outlineWidth).toBe(2);
  expect(tap).toHaveBeenCalledTimes(1);
  await act(async () => { button.blur(); button.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true })); });
  expect(readStyle().outlineWidth).toBeUndefined();
  await act(async () => root.render(surface(true)));
  expect(readStyle().opacity).toBeLessThan(1);
  await act(async () => root.render(surface(true, true)));
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(readStyle().outlineWidth).toBe(2);
  await act(async () => root.render(surface(true, true, true)));
  expect(readStyle().opacity).toBe(0);
  button.click();
  expect(tap).toHaveBeenCalledTimes(1);
}));

test('wallpaper selection exposes pending state without swallowing the next press', withDom(async (container, root) => {
  mockApp = makeBaseApp();
  const pick = jest.fn();
  const sheet = (waiting: boolean) => (
    <ReadingSheet visible onClose={jest.fn()} wallpaperBusy={waiting}
      wallpaperUri={null} wallpaperError={null} onChooseWallpaper={pick} onResetWallpaper={jest.fn()} />
  );
  await act(async () => root.render(sheet(true)));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="展开平板设备与离线管理"]')!.click());
  const pending = container.querySelector<HTMLButtonElement>('[aria-label="正在处理壁纸"]')!;
  expect(pending.disabled).toBe(true);
  expect(pending.getAttribute('aria-busy')).toBe('true');
  await act(async () => pending.click());
  expect(pick).not.toHaveBeenCalled();
  await act(async () => root.render(sheet(false)));
  const ready = container.querySelector<HTMLButtonElement>('[aria-label="选照片"]')!;
  expect(ready.disabled).toBe(false);
  expect(ready.getAttribute('aria-busy')).toBe('false');
  expect(JSON.parse(ready.getAttribute('data-down')!).outlineWidth).toBe(2);
  await act(async () => ready.click());
  expect(pick).toHaveBeenCalledTimes(1);
}));

test('long catalog keeps separate full-size targets and can still select the last entry', withDom(async (container, root) => {
  mockApp = makeBaseApp({
    fetchPackages: jest.fn(async () => Array.from({ length: 18 }, (_, i) => ({
      id: 'public-' + i, title: '目录 ' + i, playerCount: 6, roles: [],
    }))),
  });
  await act(async () => root.render(<LobbyScreen />));
  const covers = container.querySelectorAll<HTMLButtonElement>('[data-testid^="lobby-cover-public-"]');
  expect(covers.length).toBeGreaterThanOrEqual(5);
  const last = container.querySelector<HTMLButtonElement>('[data-testid="lobby-cover-public-17"]')!;
  expect(last).not.toBeNull();
  await act(async () => last.click());
  expect(container.querySelector('[data-testid="lobby-story-title"]')?.textContent).toBe('目录 17');
}));
