import React, { act } from 'react';
import { V2Screen } from '../src/screens/V2Screen';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import { RolePickScreen } from '../src/screens/RolePickScreen';
import { CardsScreen } from '../src/screens/CardsScreen';
import { useV2 } from '../src/v2/theme';

jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));

let mockApp: Record<string, any>;
let mockTheme: Record<string, any>;
const mockKeyboardDismiss = jest.fn();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => mockTheme }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => 'wall'),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (v: unknown) => v }));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: () => ({ kind: 'none', uri: null }),
  cardImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
  seatImageSource: (_api: unknown, key: string) => ({ uri: `http://host/seat/${key}` }),
  seatArtImageSource: (_api: unknown, key: string) => ({ uri: `http://host/art/${key}` }),
  roleIntroImageSource: (_app: unknown, id: string) => ({ kind: 'uri', uri: `http://host/intro/${id}` }),
}));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false, canAskAgain: false }, jest.fn(async () => ({ granted: false, canAskAgain: false }))],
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
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: Object.assign(
      ({ source, testID }: { source?: { uri?: string } | null; testID?: string }) =>
        React.createElement('img', { 'data-testid': testID ?? 'expo-image', src: source?.uri ?? '' }),
      { prefetch: jest.fn(async () => true) },
    ),
  };
});
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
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
    for (const k of [
      'enabled', 'minDistance', 'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'maxPointers', 'numberOfTaps', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Race: (...args: unknown[]) => args, Simultaneous: () => ({}), Exclusive: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { out: () => () => 0, cubic: () => 0, bezier: () => ({}), inOut: () => ({}), linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#ffffff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...a: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const ctx = React.createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaInsetsContext: ctx,
    useSafeAreaInsets: () => React.useContext(ctx),
  };
});
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
  safeWithDelay: (_d: number, v: unknown) => v,
  safeWithSequence: (...v: unknown[]) => v[0],
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Alert: { alert: jest.fn() },
    AppState: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { addListener: () => ({ remove() {} }), dismiss: (...a: unknown[]) => mockKeyboardDismiss(...a) },
    Linking: { openSettings: jest.fn(async () => {}) },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    ScrollView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    TextInput: ({ value, onChangeText, placeholder, testID }: Record<string, any>) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      }),
    Image: Object.assign(
      ({ source, testID }: { source?: { uri?: string }; testID?: string }) =>
        React.createElement('img', { 'data-testid': testID, src: source?.uri ?? '' }),
      { resolveAssetSource: (s: unknown) => s },
    ),
    KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => children,
    Pressable: ({ children, onPress, onPressIn, onPressOut, disabled, accessibilityLabel, testID }: Record<string, any>) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled,
          onClick: onPress,
          onPointerDown: onPressIn,
          onPointerUp: onPressOut,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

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
      dom.window.close();
    }
  };
}

function makeApp(overrides: Record<string, unknown> = {}) {
  return {
    api: { baseUrl: 'http://192.168.1.20:5188' },
    serverAddress: '192.168.1.20:5188',
    online: true,
    isAdmin: false,
    showDemoMode: false,
    stage: 'inGame',
    section: 'cards',
    connectionHealth: 'healthy',
    readingLayout: 'orig',
    themePref: 'dark',
    paperTone: 'orig',
    flipMode: 'slide',
    glassStyle: 'regular',
    immersive: false,
    hasNewCards: false,
    unreadTalk: false,
    unreadWhisper: false,
    handbookPageCount: 2,
    truthUnlocked: false,
    truthPageCount: 0,
    readerAuthorizationPending: false,
    networkImageVersion: 1,
    taskIdentityEpoch: 1,
    cardInspectionRevision: 1,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微', seatImage: 'seat-1' },
    pendingFocusCardId: null,
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerCache: { total: 4, ready: 4, lastError: null, authorizedPaths: [], readyPaths: new Set() },
    ui: { phaseTitle: '第一幕', phaseIndex: 1, phaseCount: 4, adminRoleNames: ['沈知微'] },
    catalog: {
      storyTitle: '雨停之前',
      storyState: 'Ready',
      sessionId: 'sess-1',
      generation: 1,
      mine: 'r1',
      roles: [
        { roleId: 'r1', displayName: '沈知微', publicDescription: '档案管理员', seatImage: 'seat-1', seatArtImageKey: 'art-r1' },
        { roleId: 'r2', displayName: '顾言', publicDescription: '值班医生', seatImage: 'seat-2' },
      ],
      claimedRoles: new Set(['r1']),
      cards: [
        { cardId: 'c1', displayName: '书房信笺', groupName: '书房', sourceOrder: 1, isAvailable: true, hasBack: true },
      ],
      devices: [{ id: 'd1', label: '1号平板', isAdmin: false, isSelf: true, roleId: 'r1', online: true }],
    },
    readingSheetOpen: false,
    roleSheetOpen: false,
    phaseSheetOpen: false,
    discoveryStatus: 'notFound',
    releasedSeatNotice: null,
    releasedRoleId: null,
    linkFailureText: '连接已断开',
    ownsOrFree: (id: string) => id === 'r2',
    hasInspectedCard: () => false,
    cardView: () => ({ seen: false, showBack: false }),
    recordCardView: jest.fn(async () => {}),
    toggleCardSeen: jest.fn(async () => {}),
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    select: jest.fn(),
    notify: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    autoConnect: jest.fn(async () => {}),
    claim: jest.fn(async () => null),
    release: jest.fn(async () => {}),
    startSeatHold: jest.fn(),
    stopSeatHold: jest.fn(),
    setReleasedNotice: jest.fn(),
    continueFromSeats: jest.fn(async () => {}),
    setReadingLayout: jest.fn(),
    setThemePref: jest.fn(),
    setPaperTone: jest.fn(),
    setFlipMode: jest.fn(),
    setGlassStyle: jest.fn(),
    cancelReaderCache: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    clearReaderCache: jest.fn(async () => {}),
    ...overrides,
  };
}

beforeEach(() => {
  mockKeyboardDismiss.mockClear();
  mockTheme = {
    isDark: true,
    bg: '#101418',
    bg2: '#14191e',
    bg3: '#181e24',
    glow: '#2a3440',
    panel: '#1a2026',
    brass: '#d9b26f',
    brassHi: '#e8cc99',
    ink: '#f4efe6',
    ink2: '#c9c2b8',
    ink3: '#8c857c',
    line: '#333b44',
    ok: '#44aa66',
    warn: '#dd9933',
    high: '#cc4444',
    on: '#101418',
  };
  mockApp = makeApp();
});

describe('V2 容器接线与不变量验证', () => {
  test('V2Screen 只用固定的亮灯、熄灯两套，不跟剧本变色（V5）', withDom(async (container, root) => {
    const Probe = () => {
      const { c } = useV2();
      return <span data-testid="v2-probe" data-bg={c.bg} data-acc={c.acc} />;
    };
    const probe = () => container.querySelector('[data-testid="v2-probe"]')!;
    await act(async () => root.render(<V2Screen><Probe /></V2Screen>));
    expect([probe().getAttribute('data-bg'), probe().getAttribute('data-acc')]).toEqual(['#1a2420', '#e6d35a']);
    mockTheme = { isDark: false, bg: '#101418' };
    await act(async () => root.render(<V2Screen><Probe /></V2Screen>));
    expect(probe().getAttribute('data-bg')).toBe('#dfe4dd');
  }));

  test('ConnectScreen 接入 V2 ReadingSettingsModal，点击设置收起键盘并打开 V2 设置弹窗', withDom(async (container, root) => {
    mockApp = makeApp({ stage: 'connect', api: null, online: false, discoveryStatus: 'notFound' });
    await act(async () => root.render(<ConnectScreen forceCameraUnavailable />));
    expect(container.querySelector('[data-testid="reading-settings-modal"]')).toBeNull();

    const setBtn = container.querySelector<HTMLButtonElement>('button[aria-label="设置"]')!;
    expect(setBtn).not.toBeNull();
    await act(async () => setBtn.click());

    expect(mockKeyboardDismiss).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
  }));

  test('RolePickScreen 正确映射 seatArtImageKey 且缺失时不兜底角色页，并接入 V2 设置与座位弹窗', withDom(async (container, root) => {
    mockApp = makeApp({
      stage: 'pickRole',
      waitingForSeats: true,
      myRoleId: 'r1',
      ownsOrFree: () => true,
    });
    await act(async () => root.render(<RolePickScreen />));

    const imgs = Array.from(container.querySelectorAll('img')).map(el => el.getAttribute('src'));
    expect(imgs).toContain('http://host/art/art-r1');

    const settingsBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-settings-btn"]')!;
    await act(async () => settingsBtn.click());
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();

    const seatBtn = container.querySelector<HTMLButtonElement>('[data-testid="seat-details"]')!;
    await act(async () => seatBtn.click());
    expect(container.querySelector('[data-testid="role-seat-modal"]')).not.toBeNull();
    expect(container.textContent).toContain('沈知微');
  }));

  test('CardsScreen 通过 useSessionFrame 接入 V2 设置与座位弹窗，不再触发旧 Shell 弹窗标志', withDom(async (container, root) => {
    mockApp = makeApp({ stage: 'inGame', section: 'cards' });
    await act(async () => root.render(<CardsScreen />));

    const settingsBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-settings-btn"]')!;
    expect(settingsBtn).not.toBeNull();
    await act(async () => settingsBtn.click());
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
    expect(mockApp.readingSheetOpen).toBe(false);

    const seatBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="沈知微"]')!;
    expect(seatBtn).not.toBeNull();
    await act(async () => seatBtn.click());
    expect(container.querySelector('[data-testid="role-seat-modal"]')).not.toBeNull();
    expect(mockApp.roleSheetOpen).toBe(false);
  }));

  test('RolePickScreen 在 pickRole 阶段选中含 publicImageUrl 但缺失 seatArtImageKey 的角色时摆公开介绍页，绝不拿角色本顶替', withDom(async (container, root) => {
    const baseCatalog = makeApp().catalog as Record<string, any>;
    mockApp = makeApp({
      stage: 'pickRole',
      myRoleId: null,
      myRole: null,
      ownsOrFree: (id: string) => id === 'r2',
      catalog: {
        ...baseCatalog,
        mine: '',
        roles: [
          { roleId: 'r1', displayName: '沈知微', publicDescription: '档案管理员', seatImage: 'seat-1', seatArtImageKey: 'art-r1' },
          { roleId: 'r2', displayName: '顾言', publicDescription: '值班医生', seatImage: 'seat-2', publicImageUrl: '/roles/r2/intro.png' },
        ],
      },
    });
    await act(async () => root.render(<RolePickScreen />));

    const imgs = Array.from(container.querySelectorAll('img')).map(el => el.getAttribute('src') ?? '');
    expect(imgs.some(src => src.includes('/art/'))).toBe(false);
    expect(imgs.some(src => src.includes('/intro/'))).toBe(true);
    expect(imgs.every(src => !/pages|script|role_/.test(src))).toBe(true);
  }));

  test('CardsScreen 打开 V2 设置或座位弹窗时隐藏 activityStrip，不覆盖或拦截弹窗', withDom(async (container, root) => {
    mockApp = makeApp({ stage: 'inGame', section: 'cards', cardViewerOpen: false });
    const strip = <div data-testid="cards-activity-strip">正在下载剧本</div>;
    await act(async () => root.render(<CardsScreen status={strip} />));

    expect(container.querySelector('[data-testid="cards-activity-strip"]')).not.toBeNull();

    const settingsBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-settings-btn"]')!;
    await act(async () => settingsBtn.click());
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cards-activity-strip"]')).toBeNull();

    const closeSettingsBtn = container.querySelector<HTMLButtonElement>('button[aria-label="收起"]')
      ?? container.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')
      ?? container.querySelector<HTMLButtonElement>('[data-testid="settings-close"]')!;
    await act(async () => closeSettingsBtn.click());
    expect(container.querySelector('[data-testid="reading-settings-modal"]')).toBeNull();
    expect(container.querySelector('[data-testid="cards-activity-strip"]')).not.toBeNull();

    const seatBtn = container.querySelector<HTMLButtonElement>('button[aria-label*="沈知微"]')!;
    await act(async () => seatBtn.click());
    expect(container.querySelector('[data-testid="role-seat-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cards-activity-strip"]')).toBeNull();
  }));
});
