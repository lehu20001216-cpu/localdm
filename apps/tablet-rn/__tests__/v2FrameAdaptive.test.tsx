import React, { act } from 'react';
import { V2Screen } from '../src/screens/V2Screen';
import { CardsScreen } from '../src/screens/CardsScreen';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { PrivateChatPort, PublicChatPort } from '../src/screens/ChatPort';

let mockApp: Record<string, any>;
let mockTheme: Record<string, any>;
let mockWindow = { width: 820, height: 1180 };

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => mockTheme }));
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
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
  pageImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
  seatImageSource: (_api: unknown, key: string) => ({ uri: `http://host/seat/${key}` }),
  avatarImageSource: (_api: unknown, sha: string) => ({ uri: `http://host/avatar/${sha}` }),
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: jest.fn(async () => {}) },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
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
      'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: () => ({}), Exclusive: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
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
    Keyboard: { addListener: () => ({ remove() {} }), dismiss: jest.fn() },
    Linking: { openSettings: jest.fn(async () => {}) },
    useWindowDimensions: () => mockWindow,
    View: ({ children, testID, accessibilityRole }: Record<string, any>) =>
      React.createElement('div', { 'data-testid': testID, role: accessibilityRole }, children),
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
    Pressable: ({ children, onPress, disabled, accessibilityRole, accessibilityLabel, accessibilityState, testID }: Record<string, any>) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-selected': accessibilityState?.selected,
          disabled,
          onClick: onPress,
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
    isAdmin: true,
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
    cardViewerOpen: false,
    hasNewCards: false,
    unreadTalk: false,
    unreadWhisper: false,
    hostSpeaking: false,
    hostPaused: false,
    hostBusy: false,
    hostMentionOnly: false,
    handbookPageCount: 0,
    truthUnlocked: false,
    truthPageCount: 0,
    rolePageCount: 2,
    openedPages: 1,
    readerAuthorizationPending: false,
    networkImageVersion: 1,
    taskIdentityEpoch: 1,
    cardInspectionRevision: 1,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微', seatImage: 'seat-1' },
    effectiveMeAvatar: { kind: 'nameplate', label: '沈知微' },
    effectiveHostAvatar: { kind: 'codex' },
    meAvatar: null,
    hostAvatar: null,
    avatarBusy: false,
    avatarError: null,
    pendingFocusCardId: null,
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerCache: { total: 4, ready: 4, lastError: null, authorizedPaths: new Set(), readyPaths: new Set() },
    downloadBannerVisible: false,
    downloadInterrupted: false,
    downloadPercent: 0,
    readerNotes: {
      subscribe: () => () => {},
      tool: 'off',
      penColorKey: 'ink',
      canUndo: () => false,
      canRedo: () => false,
      strokesFor: () => [],
      selectTool: jest.fn(),
      setPenColorKey: jest.fn(),
      beginStroke: jest.fn(),
      extendStroke: jest.fn(),
      endStroke: jest.fn(),
      eraseNear: jest.fn(),
      undoStroke: jest.fn(),
      redoStroke: jest.fn(),
      clearPageStrokes: jest.fn(),
    },
    pencilToolPickerVisible: false,
    pencilSessionKey: 's1',
    pencilRoleKey: 'r1',
    whisperMessages: [],
    pendingWhisper: null,
    streamingWhisper: null,
    streamingPublicMessage: null,
    ui: {
      phaseTitle: '等待开局',
      phaseIndex: 0,
      phaseCount: 1,
      adminRoleNames: ['沈知微'],
      hostModelLabel: '',
    },
    catalog: {
      storyTitle: '雨停之前',
      storyState: 'Ready',
      sessionId: 'sess-1',
      generation: 1,
      mine: 'r1',
      roles: [
        { roleId: 'r1', displayName: '沈知微', seatImage: 'seat-1' },
        { roleId: 'r2', displayName: '顾言', seatImage: 'seat-2' },
      ],
      claimedRoles: new Set(['r1']),
      cards: [],
      devices: [{ id: 'd1', label: '1号平板', isAdmin: true, isSelf: true, roleId: 'r1', online: true }],
      avatars: {},
    },
    readingSheetOpen: false,
    roleSheetOpen: false,
    phaseSheetOpen: false,
    pageAvailable: () => true,
    hasInspectedCard: () => false,
    cardView: () => ({ seen: false, showBack: false }),
    recordCardView: jest.fn(async () => {}),
    toggleCardSeen: jest.fn(async () => {}),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    setViewingTruthInHandbook: jest.fn(),
    setPencilToolPickerVisible: jest.fn(),
    toggleImmersive: jest.fn(),
    select: jest.fn(),
    notify: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    release: jest.fn(async () => {}),
    setReleasedNotice: jest.fn(),
    setReadingLayout: jest.fn(),
    setThemePref: jest.fn(),
    setPaperTone: jest.fn(),
    setFlipMode: jest.fn(),
    setGlassStyle: jest.fn(),
    cancelReaderCache: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    clearReaderCache: jest.fn(async () => {}),
    clearAvatarError: jest.fn(),
    pauseSpeaking: jest.fn(async () => {}),
    resumeSpeaking: jest.fn(async () => {}),
    stopSpeaking: jest.fn(async () => {}),
    ...overrides,
  };
}

const dummyReaderBinding: ReaderBinding = {
  pageKind: 'role',
  stage: null,
  displayPage: 1,
  pageCount: 2,
  cover: null,
  hasCover: false,
  onNavigate: () => {},
  onUnseal: () => {},
  jumpOpen: false,
  onJump: () => {},
  penOpen: false,
  onPen: () => {},
  onSpread: () => {},
  tip: null,
  dismiss: () => {},
};

const dummyComposer = {
  draft: '',
  onDraftChange: () => {},
  attachedCardIds: [] as string[],
  onAttachCardsChange: () => {},
  onSend: () => {},
  onOfflineSend: () => {},
  voiceState: 'idle' as const,
  voiceSeconds: 0,
  canUndoVoice: false,
  onMicPress: () => {},
  onUndoVoice: () => {},
  inputLocked: false,
};

beforeEach(() => {
  mockWindow = { width: 820, height: 1180 };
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

describe('V2 Frame 竖屏管理员设备按钮、开局前环节入口与按能力过滤底部页签', () => {
  test('竖屏管理员在 book / cards / talk / whisper 四个页签均可一键打开设备管理，非管理员不展示', withDom(async (container, root) => {
    const onDevices = jest.fn();
    const chrome = { offlineTabs: null, justReconnected: false, onDevices, onDownload: () => {} };

    const views = [
      () => (
        <V2Screen>
          <ReaderPort
            pages={dummyReaderBinding}
            openPdf={() => {}}
            pdf={{ visible: false, stage: 'pick', totalPages: 2, openedPages: 1, progress: 0, error: null, onClose: () => {}, onExportAll: () => {}, onShare: () => {}, onRetry: () => {} }}
            justReconnected={false}
            onDevices={onDevices}
          />
        </V2Screen>
      ),
      () => <CardsScreen onDevices={onDevices} />,
      () => (
        <V2Screen>
          <PublicChatPort
            chrome={chrome}
            binding={{
              composer: { ...dummyComposer, hintTopics: [], hintDisabled: false, onRequestHint: () => {} },
              available: [],
              messages: [],
              advance: null,
              question: <div /> as any,
              onReplay: () => {},
              tip: null,
              onDismiss: () => {},
            }}
          />
        </V2Screen>
      ),
      () => (
        <V2Screen>
          <PrivateChatPort
            chrome={chrome}
            binding={{
              composer: { ...dummyComposer, tip: null, onDismissTip: () => {}, pendingReply: false },
              available: [],
              failed: null,
              retry: () => {},
            }}
          />
        </V2Screen>
      ),
    ];

    for (const renderView of views) {
      onDevices.mockClear();
      mockApp = makeApp({ isAdmin: true });
      await act(async () => root.render(renderView()));

      const devicesBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-devices-btn"]');
      expect(devicesBtn).not.toBeNull();
      expect(devicesBtn?.getAttribute('aria-label')).toBe('查看平板设备');
      expect(container.querySelector('[data-testid="tool-settings-btn"]')).not.toBeNull();

      await act(async () => devicesBtn!.click());
      expect(onDevices).toHaveBeenCalledTimes(1);

      // 非管理员不显示设备按钮
      mockApp = makeApp({ isAdmin: false });
      await act(async () => root.render(renderView()));
      expect(container.querySelector('[data-testid="tool-devices-btn"]')).toBeNull();
    }
  }));

  test('横屏管理员保留「管理员」文字按钮且不重复渲染竖屏图标按钮', withDom(async (container, root) => {
    mockWindow = { width: 1180, height: 820 };
    const onDevices = jest.fn();
    mockApp = makeApp({ isAdmin: true });
    await act(async () => root.render(<CardsScreen onDevices={onDevices} />));

    expect(container.querySelector('[data-testid="tool-devices-btn"]')).toBeNull();
    const adminTextBtn = Array.from(container.querySelectorAll('button')).find(
      b => b.getAttribute('aria-label') === '管理员，查看平板设备',
    );
    expect(adminTextBtn).toBeDefined();
    expect(adminTextBtn?.textContent).toContain('管理员');
    await act(async () => adminTextBtn!.click());
    expect(onDevices).toHaveBeenCalledTimes(1);
  }));

  test('开局前 phaseIndex === 0 显示「等待开局」且不带序号，点击可打开控场抽屉', withDom(async (container, root) => {
    mockApp = makeApp({
      ui: { phaseTitle: '等待开局', phaseIndex: 0, phaseCount: 1, adminRoleNames: ['沈知微'] },
    });
    await act(async () => root.render(<CardsScreen />));

    const phaseBtn = container.querySelector<HTMLButtonElement>('[data-testid="nav-phase"]');
    expect(phaseBtn).not.toBeNull();
    expect(phaseBtn?.textContent).toBe('等待开局');
    expect(phaseBtn?.getAttribute('aria-label')).toBe('等待开局，看全部环节');

    await act(async () => phaseBtn!.click());
    expect(mockApp.phaseSheetOpen).toBe(true);
    expect(mockApp.notify).toHaveBeenCalled();
  }));

  test('手册页数为 0 且真相未解锁时隐藏「手册」「真相」子标签；解锁或有手册页后展示并可切换', withDom(async (container, root) => {
    mockApp = makeApp({ handbookPageCount: 0, truthUnlocked: false, truthPageCount: 0, section: 'book' });
    await act(async () => root.render(<CardsScreen />));

    // 主导航栏固定 3 项（读/查/说）+ 角色头像位
    expect(container.querySelector('[data-testid="v3-rail"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-read"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-investigate"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-talk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="nav-seat"]')).not.toBeNull();

    // 当前在 CardsScreen（cards 属于「查」组），顶栏展示线索/黑板/时间线子标签，不含手册
    expect(container.querySelector('[data-testid="v3-sub-cards"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-manual"]')).toBeNull();

    // 真相解锁后，在阅读页（读组）展示「真相」子标签并可切换
    mockApp = makeApp({ handbookPageCount: 0, truthUnlocked: true, truthPageCount: 3 });
    await act(async () => root.render(<CardsScreen />));
    const readRailBtn = container.querySelector<HTMLButtonElement>('[data-testid="v3-rail-read"]');
    expect(readRailBtn).not.toBeNull();
    await act(async () => readRailBtn!.click());
    expect(mockApp.select).toHaveBeenCalledWith('book');

    // 在 V2Screen 中渲染带 Frame 的阅读组：验证「角色本」「手册」「真相」按能力显隐
    const { Frame } = require('../src/v2/Frame');
    await act(async () =>
      root.render(
        <V2Screen>
          <Frame
            section="book"
            onSection={mockApp.select}
            fresh={[]}
            seat={{ name: '林晚', avatar: null, admin: false }}
            onSeat={() => {}}
            onDevices={() => {}}
            phase={{ number: 1, name: '第一幕' }}
            onPhase={() => {}}
            network="online"
            onReconnect={() => {}}
            onSettings={() => {}}
          >
            <div />
          </Frame>
        </V2Screen>,
      ),
    );
    expect(container.querySelector('[data-testid="v3-sub-book"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-manual"]')).toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-truth"]')).not.toBeNull();

    // 有公开手册页时也展示「手册」子标签并可点击切换
    mockApp = makeApp({ handbookPageCount: 4, truthUnlocked: false, truthPageCount: 0 });
    await act(async () =>
      root.render(
        <V2Screen>
          <Frame
            section="book"
            onSection={mockApp.select}
            fresh={[]}
            seat={{ name: '林晚', avatar: null, admin: false }}
            onSeat={() => {}}
            onDevices={() => {}}
            phase={{ number: 1, name: '第一幕' }}
            onPhase={() => {}}
            network="online"
            onReconnect={() => {}}
            onSettings={() => {}}
          >
            <div />
          </Frame>
        </V2Screen>,
      ),
    );
    const manualSub = container.querySelector<HTMLButtonElement>('[data-testid="v3-sub-manual"]');
    expect(manualSub).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-truth"]')).toBeNull();
    await act(async () => manualSub!.click());
    expect(mockApp.select).toHaveBeenCalledWith('manual');
  }));
});
