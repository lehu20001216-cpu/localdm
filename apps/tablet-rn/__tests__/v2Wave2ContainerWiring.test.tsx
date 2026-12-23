import React, { act } from 'react';
import { PhasePort } from '../src/screens/PhasePort';
import { ReaderPort } from '../src/screens/ReaderPort';
import { PrivateChatPort, PublicChatPort } from '../src/screens/ChatPort';
import { WaitingScreen } from '../src/screens/WaitingScreen';
import { LobbyScreen } from '../src/screens/LobbyScreen';
import { DownloadScreen } from '../src/screens/DownloadScreen';
import { Shell } from '../src/screens/Shell';
import { V2Screen } from '../src/screens/V2Screen';
import { PhaseDrawer, type PhaseDrawerProps } from '../src/v2-pages/PhaseDrawer';

let mockApp: Record<string, any>;
let mockTheme: Record<string, any>;
let lastPanHandlers: Record<string, (...args: any[]) => any> = {};
let seatWallpaperHookCalls = 0;

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(() => ({ play: jest.fn(), pause: jest.fn(), seekTo: jest.fn(), remove: jest.fn() })),
  setAudioModeAsync: jest.fn(async () => {}),
}));
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: () => null,
  Picture: () => null,
  Skia: { PictureRecorder: jest.fn(), Paint: jest.fn(), Path: { Make: jest.fn() } },
}));
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/screens/HoldToTalk', () => ({ HoldToTalkProvider: ({ children }: any) => children }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => mockTheme }));
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => {
    const React = require('react');
    seatWallpaperHookCalls += 1;
    const [wallpaperUri, setWallpaperUri] = React.useState(null);
    return {
      wallpaperUri,
      wallpaperBusy: false,
      wallpaperError: null,
      onChooseWallpaper: () => setWallpaperUri('file:///custom-wallpaper.jpg'),
      onResetWallpaper: () => setWallpaperUri(null),
    };
  },
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/AmbientBackdrop', () => {
  const React = require('react');
  return {
    AmbientBackdrop: ({ wallpaperUri }: { wallpaperUri?: string | null }) =>
      React.createElement('div', {
        'data-testid': 'ambient-backdrop',
        'data-wallpaper-uri': wallpaperUri ?? '',
      }),
  };
});
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => 'wall'),
  setPref: jest.fn(async () => {}),
  removePref: jest.fn(async () => {}),
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (v: unknown) => v }));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: () => ({ kind: 'none', uri: null }),
  cardImageSource: () => ({ kind: 'none', uri: null }),
  pageImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
  seatImageSource: (_api: unknown, key: string) => ({ uri: `http://host/seat/${key}` }),
  seatArtImageSource: (_api: unknown, key: string) => ({ uri: `http://host/art/${key}` }),
  roleIntroImageSource: (_app: unknown, id: string) => ({ kind: 'uri', uri: `http://host/intro/${id}` }),
  avatarImageSource: (_api: unknown, sha: string) => ({ uri: `http://host/avatar/${sha}` }),
}));
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true, uri: 'file:///role.pdf', message: '' })),
  shareRolePdfFile: jest.fn(async () => {}),
  verifyRolePdfAccess: jest.fn(async () => ({ ok: true, message: '' })),
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: jest.fn(async () => {}) },
}));
jest.mock('../src/screens/ReaderScreen', () => ({
  ReaderScreen: ({ mode, renderFrame }: { mode: 'role' | 'manual'; renderFrame?: (b: any) => React.ReactNode }) =>
    renderFrame ? renderFrame({
      pageKind: mode === 'role' ? 'role' : 'handbook',
      displayPage: 1, pageCount: 3, cover: null, hasCover: false,
      onNavigate: () => {}, onUnseal: () => {}, jumpOpen: false, onJump: () => {},
      penOpen: false, onPen: () => {}, onSpread: () => {}, tip: null, dismiss: () => {},
    }) : null,
}));
jest.mock('../src/screens/CardsScreen', () => ({ CardsScreen: () => null }));
jest.mock('../src/screens/TalkScreen', () => ({ TalkScreen: () => null }));
jest.mock('../src/screens/WhisperScreen', () => ({ WhisperScreen: () => null }));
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
  const chain = (isPan = false): Record<string, unknown> => {
    const handlers: Record<string, (...args: any[]) => any> = {};
    const obj: Record<string, unknown> = {};
    for (const k of [
      'enabled', 'minDistance', 'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'maxPointers', 'onTouchesDown', 'maxDuration', 'maxDistance', 'numberOfTaps', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = (fn?: (...args: any[]) => any) => {
        if (isPan && typeof fn === 'function') {
          handlers[k] = fn;
          lastPanHandlers = handlers;
        }
        return obj;
      };
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => chain(true),
      Pinch: () => chain(false),
      Tap: () => chain(false),
      LongPress: () => chain(false),
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
      Race: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (s: unknown): Record<string, any> =>
    Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean).map(flatten)) : (s && typeof s === 'object' ? (s as Record<string, any>) : {});
  const AnimatedView = ({ children, testID, pointerEvents, style }: Record<string, any>) => {
    const flat = flatten(style);
    return React.createElement('div', {
      'data-testid': testID,
      'data-pointer-events': pointerEvents,
      'data-z-index': flat.zIndex != null ? String(flat.zIndex) : undefined,
      'data-opacity': flat.opacity != null ? String(flat.opacity) : undefined,
    }, children);
  };
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), out: () => ({}), in: () => ({}), cubic: () => 0, quad: () => 0, linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useDerivedValue: (fn: () => unknown) => ({ value: typeof fn === 'function' ? fn() : 0 }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number, _cfg?: unknown, cb?: (ok: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return v;
    },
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
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) },
    Keyboard: { addListener: () => ({ remove() {} }), dismiss: jest.fn() },
    Linking: { openSettings: jest.fn(async () => {}) },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    View: ({ children, testID, accessibilityLabel, pointerEvents, style }: Record<string, any>) => {
      const flatten = (s: unknown): Record<string, any> =>
        Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean).map(flatten)) : (s && typeof s === 'object' ? (s as Record<string, any>) : {});
      const flat = flatten(style);
      return React.createElement('div', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-pointer-events': pointerEvents,
        'data-z-index': flat.zIndex != null ? String(flat.zIndex) : undefined,
        'data-opacity': flat.opacity != null ? String(flat.opacity) : undefined,
      }, children);
    },
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    ScrollView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    KeyboardAvoidingView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    TextInput: ({ value, onChangeText, placeholder, testID, editable }: Record<string, any>) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        disabled: editable === false,
        onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      }),
    Image: Object.assign(
      ({ source, testID }: { source?: { uri?: string }; testID?: string }) =>
        React.createElement('img', { 'data-testid': testID, src: source?.uri ?? '' }),
      { resolveAssetSource: (s: unknown) => s },
    ),
    Pressable: ({
      children,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityRole,
      accessibilityLabel,
      accessibilityState,
      testID,
    }: Record<string, any>) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-disabled': accessibilityState?.disabled ?? disabled,
          'aria-selected': accessibilityState?.selected,
          disabled,
          onClick: onPress,
          onMouseDown: onPressIn,
          onMouseUp: onPressOut,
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
    isAdmin: true,
    showDemoMode: false,
    stage: 'inGame',
    section: 'book',
    night: 'dim',
    connectionHealth: 'healthy',
    readingLayout: 'orig',
    themePref: 'dark',
    paperTone: 'orig',
    flipMode: 'slide',
    glassStyle: 'regular',
    immersive: false,
    bookViewOpen: false,
    cardViewerOpen: false,
    bookMorphProgress: 0,
    hasNewCards: false,
    unreadTalk: false,
    unreadWhisper: false,
    hostSpeaking: false,
    hostPaused: false,
    hostBusy: false,
    hostMentionOnly: false,
    handbookPageCount: 2,
    truthUnlocked: true,
    truthPageCount: 2,
    rolePageCount: 3,
    openedPages: 2,
    page: 1,
    sessionId: 'sess-1',
    generation: 1,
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
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerCache: {
      total: 4,
      ready: 2,
      busy: false,
      complete: false,
      lastError: null,
      authorizedPaths: new Set([
        '/tablet/role/source/1',
        '/tablet/handbook/source/1',
        '/tablet/truth/source/1',
        '/tablet/cards/c1/front',
      ]),
      readyPaths: new Set(['/tablet/role/source/1', '/tablet/handbook/source/1']),
      has: (p: string) => p === '/tablet/handbook/source/1',
      fileUrl: () => null,
      dataUri: () => null,
    },
    downloadPercent: 50,
    downloadBannerVisible: false,
    downloadInterrupted: false,
    downloadFailed: false,
    downloadSpaceShortage: null,
    readerNotes: {
      subscribe: () => () => {},
      tool: 'off',
      penColorKey: 'ink',
      canUndo: () => true,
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
    readingSheetOpen: false,
    roleSheetOpen: false,
    phaseSheetOpen: true,
    ui: {
      sessionId: 'sess-1',
      contentGeneration: 1,
      phaseId: 'p1',
      revision: 3,
      phaseTitle: '第一幕 · 晚宴',
      phaseIndex: 1,
      phaseCount: 3,
      hint: '各位依次自我介绍',
      remainingCheckpoints: 0,
      canOverrideCheckpointGate: false,
      adminRoleNames: ['沈知微'],
      hostModelLabel: 'gpt-6.2-sol',
      phases: [
        { title: '第一幕 · 晚宴', status: 'Current' },
        { title: '第二幕 · 搜证', status: 'Pending' },
        { title: '终幕 · 复盘', status: 'Pending' },
      ],
      controls: [
        { kind: 'Advance', visible: true, enabled: true, label: '进入下一环节' },
        { kind: 'PauseResume', visible: true, enabled: true, label: '暂停本局' },
        { kind: 'RevertPhase', visible: true, enabled: true, label: '退回上一环' },
        { kind: 'Reveal', visible: true, enabled: true, label: '公开真相' },
      ],
      hostActions: {
        replay: true,
        opening: true,
        askStatus: true,
        askRules: true,
        confirmCorrection: false,
        dismissCorrection: false,
        correctionId: null,
        correctionText: null,
      },
    },
    catalog: {
      storyTitle: '雨停之前',
      storyState: 'Ready',
      sessionStarted: true,
      sessionId: 'sess-1',
      generation: 1,
      mine: 'r1',
      hasAdmin: true,
      roles: [
        { roleId: 'r1', displayName: '沈知微', publicDescription: '档案管理员', seatImage: 'seat-1' },
        { roleId: 'r2', displayName: '顾言', publicDescription: '值班医生', seatImage: 'seat-2' },
      ],
      claimedRoles: new Set(['r1']),
      cards: [
        { cardId: 'c1', displayName: '书房信笺', groupName: '书房', sourceOrder: 1, isAvailable: true, hasBack: true },
      ],
      devices: [
        { id: 'd1', label: '1号 · 林夕', isAdmin: true, isSelf: true, roleId: 'r1', online: true },
        { id: 'd2', label: '2号 · 陈默', isAdmin: false, isSelf: false, roleId: 'r2', online: true },
      ],
      avatars: {},
    },
    whisperMessages: [],
    pendingWhisper: null,
    streamingWhisper: null,
    streamingPublicMessage: null,
    pageAvailable: () => true,
    hasInspectedCard: () => false,
    cardView: () => ({ seen: false, showBack: false }),
    recordCardView: jest.fn(async () => {}),
    toggleCardSeen: jest.fn(async () => {}),
    inspectCard: jest.fn(async () => {}),
    jumpToCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    setViewingTruthInHandbook: jest.fn(),
    setPencilToolPickerVisible: jest.fn(),
    select: jest.fn(),
    notify: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    release: jest.fn(async () => {}),
    setReleasedNotice: jest.fn(),
    enterRolePick: jest.fn(),
    skipDownload: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    clearReaderCache: jest.fn(async () => {}),
    cancelReaderCache: jest.fn(),
    setReadingLayout: jest.fn(),
    setThemePref: jest.fn(),
    setPaperTone: jest.fn(),
    setFlipMode: jest.fn(),
    setGlassStyle: jest.fn(),
    pauseSpeaking: jest.fn(async () => {}),
    resumeSpeaking: jest.fn(async () => {}),
    stopSpeaking: jest.fn(async () => {}),
    clearAvatarError: jest.fn(),
    selectAvatarChoice: jest.fn(async () => true),
    pickAvatarFromLibrary: jest.fn(async () => true),
    resetAvatar: jest.fn(async () => true),
    adminActionContext: () => ({
      sessionId: 'sess-1',
      contentGeneration: 1,
      phaseId: 'p1',
      expectedRevision: 3,
    }),
    executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
    fetchPackages: jest.fn(async () => [
      { id: 'pkg-1', title: '雨停之前', playerCount: 6, durationMinutes: 240, synopsis: '暴雨老宅', roles: [{ name: '沈知微', description: '茶庄大小姐' }] },
      { id: 'pkg-2', title: '白夜行馆', playerCount: 7, durationMinutes: 270, synopsis: '钟楼密信', roles: [{ name: '江淮', description: '' }] },
    ]),
    ...overrides,
  };
}

beforeEach(() => {
  lastPanHandlers = {};
  seatWallpaperHookCalls = 0;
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

describe('Wave 2：PhasePort + PhaseDrawer 真实业务容器接线与守卫', () => {
  test('A2/A4：管理员按住主圆钮推进环节，提前松手不执行，工具栏带中文无障碍与禁用态', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      await act(async () => root.render(<PhasePort visible onClose={jest.fn()} />));

      expect(container.querySelector('[data-testid="phase-drawer-overlay"]')).not.toBeNull();
      expect(container.textContent).toContain('第一幕 · 晚宴');
      expect(container.textContent).toContain('第二幕 · 搜证');

      const dial = container.querySelector<HTMLButtonElement>('[data-testid="phase-hold-dial"]')!;
      expect(dial).not.toBeNull();

      // 提前松手不执行
      await act(async () => {
        dial.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(300);
        dial.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
        jest.advanceTimersByTime(900);
      });
      expect(mockApp.executeFlow).not.toHaveBeenCalled();

      // 按满后执行 Advance
      await act(async () => {
        dial.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(950);
      });
      expect(mockApp.executeFlow).toHaveBeenCalledTimes(1);
      expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', {
        sessionId: 'sess-1',
        contentGeneration: 1,
        phaseId: 'p1',
        expectedRevision: 3,
      });

      // 工具栏无障碍状态
      const pauseBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-tool-pause"]')!;
      const replayBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-tool-replay"]')!;
      expect(pauseBtn.getAttribute('role')).toBe('button');
      expect(pauseBtn.getAttribute('aria-label')).toBe('暂停');
      expect(pauseBtn.getAttribute('aria-disabled')).toBe('false');
      expect(replayBtn.getAttribute('aria-label')).toBe('重播');
    } finally {
      jest.useRealTimers();
    }
  }));

  test('A4/A5：非管理员只看环节线和管理员名称，不渲染主圆钮或控场工具栏', withDom(async (container, root) => {
    mockApp = makeApp({ isAdmin: false });
    await act(async () => root.render(<PhasePort visible onClose={jest.fn()} />));

    expect(container.querySelector('[data-testid="phase-hold-dial"]')).toBeNull();
    expect(container.querySelector('[data-testid="phase-tool-pause"]')).toBeNull();
    expect(container.querySelector('[data-testid="phase-player-footer"]')?.textContent).toContain('管理员是沈知微');
  }));

  test('PhasePort 离线锁定全部管理员动作，AI 纠错确认与切换剧本遵循协议校验', withDom(async (container, root) => {
    mockApp = makeApp({ online: false });
    await act(async () => root.render(<PhasePort visible onClose={jest.fn()} />));

    const dial = container.querySelector<HTMLButtonElement>('[data-testid="phase-hold-dial"]')!;
    const pauseBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-tool-pause"]')!;
    expect(dial.disabled).toBe(true);
    expect(pauseBtn.disabled).toBe(true);
    expect(pauseBtn.getAttribute('aria-disabled')).toBe('true');

    // 在线 AI 纠错确认
    mockApp = makeApp({
      online: true,
      ui: {
        ...makeApp().ui,
        hostActions: {
          ...makeApp().ui.hostActions,
          confirmCorrection: true,
          dismissCorrection: true,
          correctionId: 'cor-1',
          correctionText: '退回到上一环重新搜证',
        },
      },
    });
    await act(async () => root.render(<PhasePort visible onClose={jest.fn()} />));
    const confirmBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-correction-confirm"]')!;
    expect(confirmBtn).not.toBeNull();
    await act(async () => confirmBtn.click());
    expect(mockApp.adminAction).toHaveBeenCalledWith('confirm-correction', undefined, expect.objectContaining({ expectedRevision: 3 }));
  }));

  test('PhasePort 换剧本确认时离线、失权或局面过期均给出明确回音而非静默关闭', withDom(async (container, root) => {
    const cases = [
      {
        mutate: () => { mockApp.online = false; },
        expected: '没连上电脑，暂时不能换剧本',
      },
      {
        mutate: () => { mockApp.isAdmin = false; },
        expected: '当前不是管理员，无法换剧本',
      },
      {
        mutate: () => { mockApp.ui = { ...mockApp.ui, revision: 99 }; },
        expected: '局面已更新，请重新确认',
      },
    ];

    for (const c of cases) {
      mockApp = makeApp({ online: true, isAdmin: true, phaseSheetOpen: true });
      await act(async () => root.render(<PhasePort visible onClose={jest.fn()} />));

      if (!container.querySelector('[data-testid="phase-more-swap"]')) {
        const moreToggle = container.querySelector<HTMLButtonElement>('[data-testid="phase-tool-more"]')!;
        expect(moreToggle).not.toBeNull();
        await act(async () => moreToggle.click());
      }
      const swapBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-more-swap"]')!;
      expect(swapBtn).not.toBeNull();
      await act(async () => swapBtn.click());

      const okBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-confirm-ok"]')!;
      expect(okBtn).not.toBeNull();

      // 在确认前状态发生变化（网络断开 / 管理员被接管 / 局面 revision 更新）
      c.mutate();
      await act(async () => {
        okBtn.click();
        await Promise.resolve();
      });

      expect(mockApp.fetchPackages).not.toHaveBeenCalled();
      expect(container.querySelector('[data-testid="phase-feedback-live"]')?.textContent).toContain(c.expected);
    }
  }));

  test('PhaseDrawer 右滑手势开始时取消进行中的长按（手势互斥）', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      const onAdvancePhase = jest.fn();
      const props: PhaseDrawerProps = {
        visible: true,
        onClose: jest.fn(),
        phases: [{ title: '第一幕' }, { title: '第二幕' }],
        currentPhaseIndex: 0,
        mode: 'mid',
        isAdmin: true,
        adminName: '沈知微',
        adminAvatar: { kind: 'initials', name: '沈知微' },
        paused: false,
        holdMs: 850,
        devices: [],
        stories: [],
        onStartGame: jest.fn(),
        onAdvancePhase,
        onOverrideCheckpoint: jest.fn(),
        onTogglePause: jest.fn(),
        onReplay: jest.fn(),
        onHostCommand: jest.fn(),
        onRevertPhase: jest.fn(),
        onRevealTruth: jest.fn(),
        onSelectStory: jest.fn(),
        onRestartGame: jest.fn(),
        onEndGame: jest.fn(),
      };
      await act(async () => root.render(<V2Screen><PhaseDrawer {...props} /></V2Screen>));

      const dial = container.querySelector<HTMLButtonElement>('[data-testid="phase-hold-dial"]')!;
      await act(async () => {
        dial.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(300);
        // 触发右滑 onStart 取消长按
        lastPanHandlers.onStart?.();
        jest.advanceTimersByTime(700);
      });
      expect(onAdvancePhase).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  }));
});

describe('Wave 2：Shell 消除 V1 弹层回退，全面接入 V2 弹窗与 PhasePort', () => {
  test('Shell 打开 readingSheetOpen / roleSheetOpen / phaseSheetOpen 全部渲染 V2 弹窗与抽屉', withDom(async (container, root) => {
    mockApp = makeApp({
      readingSheetOpen: true,
      roleSheetOpen: true,
      phaseSheetOpen: true,
    });
    await act(async () => root.render(<Shell />));

    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="role-seat-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="phase-drawer-overlay"]')).not.toBeNull();
  }));

  test('Shell 壁纸状态单一来源：仅实例化一次 useSeatWallpaper 且阅读设置更换/重置同步更新 AmbientBackdrop', withDom(async (container, root) => {
    mockApp = makeApp({
      section: 'cards',
      readingSheetOpen: true,
      roleSheetOpen: false,
      phaseSheetOpen: false,
    });
    await act(async () => root.render(<Shell />));

    // Shell 仅通过 useTabletControls() 持有唯一一份 useSeatWallpaper() 实例
    expect(seatWallpaperHookCalls).toBe(1);
    const backdrop = () => container.querySelector('[data-testid="ambient-backdrop"]');
    expect(backdrop()?.getAttribute('data-wallpaper-uri')).toBe('');

    const pickBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('选照片'));
    expect(pickBtn).toBeDefined();
    await act(async () => {
      pickBtn!.click();
    });
    expect(backdrop()?.getAttribute('data-wallpaper-uri')).toBe('file:///custom-wallpaper.jpg');

    const resetBtn = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('用回原来的'));
    expect(resetBtn).toBeDefined();
    await act(async () => {
      resetBtn!.click();
    });
    expect(backdrop()?.getAttribute('data-wallpaper-uri')).toBe('');
  }));

  test('Shell PDF 已生成并正在分享时禁用关闭按钮，通过弹窗关闭入口触发时提示正在分享而非静默吞掉', withDom(async (container, root) => {
    const rolePdfExport = require('../src/data/rolePdfExport') as {
      shareRolePdfFile: jest.Mock;
      exportRolePdf: jest.Mock;
      verifyRolePdfAccess: jest.Mock;
    };
    let resolveShare: (() => void) | null = null;
    rolePdfExport.shareRolePdfFile.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveShare = resolve; }),
    );
    rolePdfExport.exportRolePdf.mockResolvedValueOnce({ ok: true, uri: 'file:///role.pdf', message: '' });
    rolePdfExport.verifyRolePdfAccess.mockResolvedValueOnce({ ok: true, message: '' });

    mockApp = makeApp({
      section: 'book',
      readerAuthorizationPending: true,
      readingSheetOpen: false,
      roleSheetOpen: false,
      phaseSheetOpen: false,
    });
    await act(async () => root.render(<Shell />));

    const exportBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-export-pdf"]')!;
    expect(exportBtn).not.toBeNull();
    await act(async () => exportBtn.click());

    // 点击「生成」进入 done 状态
    const primaryBtn = container.querySelector<HTMLButtonElement>('[data-testid="pdf-primary"]')!;
    expect(primaryBtn).not.toBeNull();
    await act(async () => {
      primaryBtn.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="pdf-close"]')?.textContent).toBe('关闭');

    // 点击「保存或分享」，进入 done + pdfBusy 状态
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="pdf-primary"]')!.click();
      await Promise.resolve();
    });

    const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="pdf-close"]')!;
    expect(closeBtn.disabled).toBe(true);
    expect(closeBtn.getAttribute('aria-disabled')).toBe('true');

    // 通过弹窗外部/快捷键 onClose 入口触发 closePdf：弹窗不关闭，且给出明确反馈
    const backdropClose = container.querySelector<HTMLButtonElement>('button[aria-label="关闭弹窗"]')!;
    expect(backdropClose).not.toBeNull();
    await act(async () => backdropClose.click());

    expect(container.querySelector('[data-testid="pdf-close"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="shell-pdf-error"]')?.textContent).toContain('正在分享，请稍候…');

    // 分享完成后恢复关闭按钮可用并清空提示
    await act(async () => {
      resolveShare?.();
      await Promise.resolve();
    });
    expect(container.querySelector<HTMLButtonElement>('[data-testid="pdf-close"]')?.disabled).toBe(false);
    expect(container.querySelector('[data-testid="shell-pdf-error"]')).toBeNull();
  }));

  test('Shell V2 浮层层级高于底部胶囊与提示条，且在 readerAuthorizationPending 时正确拦截与暗化底部胶囊', withDom(async (container, root) => {
    const cases: Array<{
      label: string;
      flags: { roleSheetOpen: boolean; readingSheetOpen: boolean; phaseSheetOpen: boolean };
      overlayTestId: string;
      expectBackdropDim: boolean;
    }> = [
      {
        label: 'roleSheetOpen',
        flags: { roleSheetOpen: true, readingSheetOpen: false, phaseSheetOpen: false },
        overlayTestId: 'role-seat-modal',
        expectBackdropDim: true,
      },
      {
        label: 'readingSheetOpen',
        flags: { roleSheetOpen: false, readingSheetOpen: true, phaseSheetOpen: false },
        overlayTestId: 'settings',
        expectBackdropDim: false,
      },
      {
        label: 'phaseSheetOpen',
        flags: { roleSheetOpen: false, readingSheetOpen: false, phaseSheetOpen: true },
        overlayTestId: 'phase-drawer-overlay',
        expectBackdropDim: true,
      },
    ];

    for (const c of cases) {
      mockApp = makeApp({
        section: 'book',
        readerAuthorizationPending: true,
        ...c.flags,
      });
      await act(async () => root.render(<Shell />));

      const overlayHost = container.querySelector('[data-testid="shell-v2-overlay-host"]');
      const bottomCapsule = container.querySelector('[data-testid="shell-bottom-capsule"]');
      expect(overlayHost).not.toBeNull();
      expect(bottomCapsule).not.toBeNull();

      // 浮层容器 pointerEvents="box-none" 且 zIndex 高于 capWrap (65) 与 mentionToastWrap (70)
      expect(overlayHost?.getAttribute('data-pointer-events')).toBe('box-none');
      const hostZ = Number(overlayHost?.getAttribute('data-z-index'));
      const capZ = Number(bottomCapsule?.getAttribute('data-z-index'));
      expect(hostZ).toBeGreaterThan(70);
      expect(hostZ).toBeGreaterThan(capZ);
      expect(overlayHost?.querySelector(`[data-testid="${c.overlayTestId}"]`)).not.toBeNull();

      // 底部胶囊在任意 V2 浮层打开时均禁用触控
      expect(bottomCapsule?.getAttribute('data-pointer-events')).toBe('none');
      if (c.expectBackdropDim) {
        const innerDimWrap = bottomCapsule?.firstElementChild;
        expect(innerDimWrap?.getAttribute('data-opacity')).toBe('0.42');
      } else {
        expect(bottomCapsule?.getAttribute('data-opacity')).toBe('0.25');
      }
    }

    // 全部弹层关闭后底部胶囊恢复可交互且不暗化
    mockApp = makeApp({
      section: 'book',
      readerAuthorizationPending: true,
      roleSheetOpen: false,
      readingSheetOpen: false,
      phaseSheetOpen: false,
    });
    await act(async () => root.render(<Shell />));
    const bottomCapsule = container.querySelector('[data-testid="shell-bottom-capsule"]');
    expect(bottomCapsule?.getAttribute('data-pointer-events')).toBe('box-none');
    expect(bottomCapsule?.firstElementChild?.getAttribute('data-opacity')).toBeNull();
  }));
});

describe('Wave 2：Waiting / Lobby / Download / ReaderPort / ChatPort 容器接线与底线', () => {
  test('WaitingScreen 诚实映射准备度、开本揭晓与 V2 设置/设备弹窗', withDom(async (container, root) => {
    mockApp = makeApp({
      stage: 'waitingStory',
      catalog: {
        ...makeApp().catalog,
        storyState: 'Ready',
        storyTitle: '雨停之前',
      },
    });
    await act(async () => root.render(<WaitingScreen />));
    expect(container.querySelector('[data-testid="waiting-status"]')?.textContent).toContain('雨停之前');

    const pickBtn = container.querySelector<HTMLButtonElement>('[data-testid="waiting-enter-pick"]')!;
    await act(async () => pickBtn.click());
    expect(mockApp.enterRolePick).toHaveBeenCalledTimes(1);

    const setBtn = container.querySelector<HTMLButtonElement>('[data-testid="lobby-settings-btn"]')!;
    await act(async () => setBtn.click());
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
  }));

  test('LobbyScreen A1 权限区分：非管理员隐藏按住选定圆钮，管理员按住选定触发开本', withDom(async (container, root) => {
    mockApp = makeApp({ stage: 'waitingStory', isAdmin: false });
    await act(async () => root.render(<LobbyScreen />));
    expect(container.querySelector('[data-testid="lobby-pick"]')).toBeNull();
    expect(container.textContent).toContain('等管理员选剧本');

    mockApp = makeApp({ stage: 'waitingStory', isAdmin: true });
    await act(async () => root.render(<LobbyScreen />));
    expect(container.querySelector('[data-testid="lobby-pick"]')).not.toBeNull();
  }));

  test('DownloadScreen 诚实展示空间不足缺口与 V2 设置入口', withDom(async (container, root) => {
    mockApp = makeApp({
      stage: 'inGame',
      downloadSpaceShortage: { availableBytes: 10 * 1024 * 1024, requiredBytes: 42 * 1024 * 1024, staleBytes: 50 * 1024 * 1024 },
      clearOldStories: jest.fn(async () => {}),
    });
    await act(async () => root.render(<DownloadScreen />));
    expect(container.textContent).toContain('还差 32 MB');

    const clean = container.querySelector<HTMLButtonElement>('[data-testid="download-clean"]')!;
    expect(clean.textContent).toContain('腾出 50 MB');
    await act(async () => clean.click());
    expect(mockApp.clearOldStories).toHaveBeenCalledTimes(1);
    // 不清也能先看本
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="download-enter"]')!.click());
    expect(mockApp.skipDownload).toHaveBeenCalledTimes(1);

    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="download-settings-btn"]')!.click());
    expect(container.querySelector('[data-testid="settings"]')).not.toBeNull();
  }));

  test('ReaderPort 离线点环节仍打开只读 PhaseDrawer 并触发 refreshNow，手册支持切换真相（V1）', withDom(async (container, root) => {
    mockApp = makeApp({ online: false, phaseSheetOpen: false });
    const openPdf = jest.fn();
    await act(async () => root.render(
      <V2Screen>
        <ReaderPort
          justReconnected={false}
          onDevices={jest.fn()}
          openPdf={openPdf}
          pdf={{
            visible: false, busy: false, error: null, stage: 'pick', totalPages: 3, openedPages: 2, progress: 0,
            onClose: jest.fn(), onShare: jest.fn(), onExportAll: jest.fn(), onRetry: jest.fn(),
          }}
          pages={{
            pageKind: 'handbook', scopeKey: 'test:handbook', displayPage: 1, pageCount: 2, openedPages: 2,
            cover: null, hasCover: false, pageAspectRatio: 1 / 1.414,
            onNavigate: jest.fn(), onOpen: jest.fn(), stop: null, opening: false, meteorPage: null, flash: null,
            jumpOpen: false, onJump: jest.fn(), penOpen: false, onPen: jest.fn(),
            tip: null, showTip: jest.fn(), dismiss: jest.fn(),
          }}
        />
      </V2Screen>,
    ));

    const phaseBtn = container.querySelector<HTMLButtonElement>('[data-testid="frame-phase-btn"]')
      ?? container.querySelector<HTMLButtonElement>('button[aria-label*="第一幕"]');
    expect(phaseBtn).not.toBeNull();
    await act(async () => phaseBtn!.click());
    expect(mockApp.refreshNow).toHaveBeenCalledTimes(1);
    expect(mockApp.phaseSheetOpen).toBe(true);

    const truthTab = container.querySelector<HTMLElement>('[data-testid="sub-truth"]');
    expect(truthTab).not.toBeNull();
    await act(async () => truthTab!.click());
    expect(mockApp.setViewingTruthInHandbook).toHaveBeenCalledWith(true);
  }));

  test('PublicChatPort 透出规整模型名（T5）与播报控制（T2），PrivateChatPort 等待回复禁并发发送并保留草稿（T3）', withDom(async (container, root) => {
    const onSendPublic = jest.fn();
    await act(async () => root.render(
      <V2Screen>
        <PublicChatPort
          chrome={{ justReconnected: false, onDevices: jest.fn(), onDownload: jest.fn() }}
          binding={{
            available: mockApp.catalog.cards,
            messages: [
              {
                sequence: 1,
                messageId: 'm1',
                author: 'Host',
                kind: 'HostReply',
                text: '雨声停了。',
                hostModelLabel: 'gpt-6.2-sol',
                createdAt: new Date('2026-12-15T12:00:00Z'),
              },
            ],
            advance: null,
            question: React.createElement(() => null),
            onReplay: jest.fn(),
            tip: null,
            onDismiss: jest.fn(),
            composer: {
              draft: '你好',
              onDraftChange: jest.fn(),
              attachedCardIds: [],
              onAttachCardsChange: jest.fn(),
              onSend: onSendPublic,
              onOfflineSend: jest.fn(),
              voiceState: 'idle',
              voiceSeconds: 0,
              canUndoVoice: false,
              onMicPress: jest.fn(),
              onUndoVoice: jest.fn(),
              inputLocked: false,
              hintTopics: [],
              hintDisabled: true,
              onRequestHint: jest.fn(),
            },
          }}
        />
      </V2Screen>,
    ));
    expect(container.textContent).toContain('GPT 6.2 Sol');

    // 私聊等待回复时可起草但拦截并发发送
    const onSendWhisper = jest.fn();
    mockApp = makeApp({
      section: 'whisper',
      pendingWhisper: { requestId: 'req-1', text: '上一句私聊', attachedCardIds: [] },
      streamingWhisper: { requestId: 'req-1', text: '正在逐字回复' },
    });
    await act(async () => root.render(
      <V2Screen>
        <PrivateChatPort
          chrome={{ justReconnected: false, onDevices: jest.fn(), onDownload: jest.fn() }}
          binding={{
            available: mockApp.catalog.cards,
            failed: null,
            retry: jest.fn(),
            composer: {
              draft: '下一句草稿',
              onDraftChange: jest.fn(),
              attachedCardIds: [],
              onAttachCardsChange: jest.fn(),
              onSend: onSendWhisper,
              onOfflineSend: jest.fn(),
              voiceState: 'idle',
              voiceSeconds: 0,
              canUndoVoice: false,
              onMicPress: jest.fn(),
              onUndoVoice: jest.fn(),
              inputLocked: false,
              pendingReply: true,
              tip: null,
              onDismissTip: jest.fn(),
            },
          }}
        />
      </V2Screen>,
    ));
    expect(container.textContent).toContain('上一句私聊');
    expect(container.textContent).toContain('正在逐字回复');
    const input = container.querySelector<HTMLInputElement>('input');
    expect(input?.placeholder).toContain('可以先写下一句');
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送"]');
    expect(sendBtn).not.toBeNull();
    await act(async () => sendBtn!.click());
    expect(onSendWhisper).not.toHaveBeenCalled();

    // 当 whisperMessages 已经包含已确认的用户发言与主持回复时，PrivateChatPort 绝不重复渲染 pending 或 streaming 气泡
    mockApp = makeApp({
      section: 'whisper',
      whisperMessages: [
        { sequence: 10, role: 'user', text: '去重验证私聊', createdAt: new Date() },
        { sequence: 11, role: 'assistant', text: '去重验证主持回复', createdAt: new Date() },
      ],
      pendingWhisper: { requestId: 'req-dedup', text: '去重验证私聊', attachedCardIds: [], baseSequence: 9 },
      streamingWhisper: { requestId: 'req-dedup', text: '去重验证流式草稿' },
    });
    await act(async () => root.render(
      <V2Screen>
        <PrivateChatPort
          chrome={{ justReconnected: false, onDevices: jest.fn(), onDownload: jest.fn() }}
          binding={{
            available: mockApp.catalog.cards,
            failed: null,
            retry: jest.fn(),
            composer: {
              draft: '',
              onDraftChange: jest.fn(),
              attachedCardIds: [],
              onAttachCardsChange: jest.fn(),
              onSend: onSendWhisper,
              onOfflineSend: jest.fn(),
              voiceState: 'idle',
              voiceSeconds: 0,
              canUndoVoice: false,
              onMicPress: jest.fn(),
              onUndoVoice: jest.fn(),
              inputLocked: false,
              pendingReply: false,
              tip: null,
              onDismissTip: jest.fn(),
            },
          }}
        />
      </V2Screen>,
    ));
    const text = container.textContent ?? '';
    expect(text.split('去重验证私聊').length - 1).toBe(1);
    expect(text).toContain('去重验证主持回复');
    expect(text).not.toContain('去重验证流式草稿');
  }));
});
