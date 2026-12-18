import React, { act } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Shell } from '../src/screens/Shell';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import { V2_LAYERS } from '../src/v2/layers';
import { V2Provider } from '../src/v2/theme';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';
import { WhisperView, type WhisperViewProps } from '../src/v2-pages/WhisperView';
import { SecretSubmissionOverlay, type SecretSubmissionProps } from '../src/v2-pages/SecretSubmissionOverlay';
import { ConnectView } from '../src/v2-pages/ConnectView';
import { DevicesModal } from '../src/v2-pages/DevicesModal';
import { ReadingSettingsModal } from '../src/v2-pages/ReadingSettingsModal';
import { DisconnectConfirmModal } from '../src/v2-pages/DisconnectConfirmModal';
import { StoryPickerModal } from '../src/v2-pages/StoryPickerModal';
import { AdminNoticeBanner } from '../src/v2-pages/kitExtra';

type ViewportSpec = {
  label: string;
  width: number;
  height: number;
  insets: { top: number; bottom: number; left: number; right: number };
  keyboardHeight: number;
};

const VIEWPORTS: readonly ViewportSpec[] = [
  { label: '768x1024', width: 768, height: 1024, insets: { top: 24, bottom: 20, left: 0, right: 0 }, keyboardHeight: 340 },
  { label: '1180x820', width: 1180, height: 820, insets: { top: 24, bottom: 20, left: 0, right: 0 }, keyboardHeight: 360 },
  { label: '1024x768', width: 1024, height: 768, insets: { top: 20, bottom: 16, left: 0, right: 0 }, keyboardHeight: 320 },
  { label: '600x500', width: 600, height: 500, insets: { top: 0, bottom: 0, left: 0, right: 0 }, keyboardHeight: 220 },
  { label: '375x820', width: 375, height: 820, insets: { top: 44, bottom: 34, left: 0, right: 0 }, keyboardHeight: 300 },
];

let mockDimensions = { width: 1180, height: 820 };
let mockSafeArea = { top: 24, bottom: 20, left: 0, right: 0 };
let mockKeyboardInset = { value: 0 };
let mockApp: Record<string, any>;
let mockChatScrollProps: Record<string, any> | null = null;
let mockPanelOnLayout: ((e: { nativeEvent: { layout: { y: number; height: number } } }) => void) | null = null;

const mockTheme = {
  isDark: true,
  bg: '#101417',
  bg2: '#161b20',
  panel: '#1a2026',
  ink: '#f1ece4',
  ink2: '#b7aea2',
  ink3: '#7d756b',
  brass: '#c8a363',
  on: '#14110c',
  warn: '#d46a4e',
  glow: '#3a4a45',
  hair: 'rgba(255,255,255,0.12)',
  paper: '#fbf6ec',
  paperInk: '#2c221b',
};

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => mockTheme }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => mockKeyboardInset }));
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
jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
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
  seatImageSource: () => ({ uri: 'http://host/seat/1' }),
  seatArtImageSource: () => ({ uri: 'http://host/art/1' }),
  roleIntroImageSource: () => ({ kind: 'uri', uri: 'http://host/intro/1' }),
  avatarImageSource: () => ({ uri: 'http://host/avatar/1' }),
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
    renderFrame
      ? renderFrame({
          pageKind: mode === 'role' ? 'role' : 'handbook',
          stage: null,
          displayPage: 1,
          pageCount: 3,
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
        })
      : null,
}));
jest.mock('../src/screens/CardsScreen', () => ({ CardsScreen: () => null }));
jest.mock('../src/screens/TalkScreen', () => ({ TalkScreen: () => null }));
jest.mock('../src/screens/WhisperScreen', () => ({ WhisperScreen: () => null }));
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
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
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
      'enabled', 'minDistance', 'activeOffsetX', 'failOffsetY', 'maxPointers',
      'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => ({}) },
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const SafeAreaInsetsContext = React.createContext(null);
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => React.useContext(SafeAreaInsetsContext) ?? mockSafeArea,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({
    children,
    style,
    testID,
    pointerEvents,
    onLayout,
  }: {
    children?: React.ReactNode;
    style?: unknown;
    testID?: string;
    pointerEvents?: string;
    onLayout?: (e: { nativeEvent: { layout: { y: number; height: number } } }) => void;
  }) => {
    if (testID === 'connect-panel' && onLayout) mockPanelOnLayout = onLayout;
    const flat = flatten(style);
    return React.createElement(
      'div',
      {
        'data-testid': testID,
        'data-pointer-events': pointerEvents,
        'data-z-index': flat.zIndex != null ? String(flat.zIndex) : undefined,
        'data-style': JSON.stringify(flat),
      },
      children,
    );
  };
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
    withDelay: (_d: number, v: number) => v,
    cancelAnimation: jest.fn(),
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const View = React.forwardRef(
    (
      {
        children,
        style,
        testID,
        pointerEvents,
        accessibilityLabel,
      }: {
        children?: React.ReactNode;
        style?: unknown;
        testID?: string;
        pointerEvents?: string;
        accessibilityLabel?: string;
      },
      ref: React.Ref<HTMLDivElement>,
    ) => {
      const flat = flatten(style);
      return React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-pointer-events': pointerEvents,
          'data-z-index': flat.zIndex != null ? String(flat.zIndex) : undefined,
          'aria-label': accessibilityLabel,
          'data-style': JSON.stringify(flat),
        },
        children,
      );
    },
  );
  const Text = ({
    children,
    style,
    testID,
  }: {
    children?: React.ReactNode;
    style?: unknown;
    testID?: string;
  }) =>
    React.createElement(
      'span',
      { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) },
      children,
    );
  const Pressable = ({
    children,
    style,
    testID,
    onPress,
    accessibilityLabel,
    disabled,
  }: {
    children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
    style?: unknown;
    testID?: string;
    onPress?: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
  }) => {
    const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
    const flat = flatten(resolvedStyle);
    return React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-z-index': flat.zIndex != null ? String(flat.zIndex) : undefined,
        'data-style': JSON.stringify(flat),
        disabled,
        onClick: onPress,
      },
      typeof children === 'function' ? children({ pressed: false }) : children,
    );
  };
  const ScrollView = React.forwardRef(
    (
      {
        children,
        style,
        testID,
        horizontal,
        onScroll,
        keyboardShouldPersistTaps,
      }: {
        children?: React.ReactNode;
        style?: unknown;
        testID?: string;
        horizontal?: boolean;
        onScroll?: (...args: unknown[]) => void;
        keyboardShouldPersistTaps?: string;
      },
      ref: React.Ref<HTMLDivElement>,
    ) => {
      if (onScroll && !horizontal) {
        mockChatScrollProps = { onScroll };
      }
      const flat = flatten(style);
      return React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-scroll-view': horizontal ? 'horizontal' : 'vertical',
          'data-keyboard-taps': keyboardShouldPersistTaps,
          'data-style': JSON.stringify(flat),
        },
        children,
      );
    },
  );
  const TextInput = React.forwardRef(
    (
      {
        testID,
        style,
        value,
        onChangeText,
        accessibilityLabel,
      }: {
        testID?: string;
        style?: unknown;
        value?: string;
        onChangeText?: (v: string) => void;
        accessibilityLabel?: string;
      },
      ref: React.Ref<HTMLInputElement>,
    ) =>
      React.createElement('input', {
        ref,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-style': JSON.stringify(flatten(style)),
        value: value ?? '',
        onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      }),
  );
  return {
    View,
    Text,
    Pressable,
    ScrollView,
    TextInput,
    ActivityIndicator: () => null,
    Image: () => null,
    Platform: { OS: 'ios', select: (m: Record<string, unknown>) => m.ios ?? m.default },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 0.5,
    },
    Dimensions: { get: () => mockDimensions },
    useWindowDimensions: () => mockDimensions,
    useColorScheme: () => 'dark',
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
      dismiss: jest.fn(),
    },
    Linking: { openSettings: jest.fn(async () => {}) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: jest.fn(async () => true),
      isReduceTransparencyEnabled: jest.fn(async () => false),
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: jest.fn(),
    },
    Animated: {
      View,
      Text,
      Value: function AnimatedValue(val: number) { return { _v: val }; },
    },
  };
});

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(fn: (container: HTMLElement, root: any) => Promise<void> | void) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root') as HTMLElement;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
    }
  };
}

function readStyle(el: Element | null): Record<string, any> {
  if (!el) throw new Error('Expected element to exist');
  return JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, any>;
}

function makeShellApp(overrides: Record<string, any> = {}) {
  return {
    stage: 'inGame',
    section: 'book',
    online: true,
    isAdmin: true,
    myRoleId: 'role-1',
    myRole: { roleId: 'role-1', displayName: '李明', seatImage: 'seat-1' },
    serverAddress: '192.168.1.10:5188',
    showDemoMode: false,
    discoveryStatus: 'idle',
    connectionHealth: 'healthy',
    api: { baseUrl: 'http://192.168.1.10:5188' },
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
    readingSheetOpen: false,
    phaseSheetOpen: false,
    roleSheetOpen: false,
    readerAuthorizationPending: false,
    downloadBannerVisible: false,
    downloadInterrupted: false,
    downloadFailed: false,
    downloadPercent: 100,
    downloadStage: 'idle',
    rolePageCount: 3,
    openedPages: 3,
    handbookPageCount: 2,
    truthUnlocked: false,
    truthPageCount: 0,
    page: 1,
    sessionId: 'sess-1',
    generation: 1,
    readerManifest: { rolePages: [], handbookPages: [] },
    readerCache: {
      total: 2,
      ready: 2,
      busy: false,
      complete: true,
      lastError: null,
      authorizedPaths: new Set<string>(),
      readyPaths: new Set<string>(),
      has: () => false,
      fileUrl: () => null,
      dataUri: () => null,
    },
    readerNotes: {
      subscribe: () => () => {},
      tool: 'off',
      penColorKey: 'ink',
      canUndo: () => false,
      canRedo: () => false,
      strokesFor: () => [],
      selectTool: jest.fn(),
      setPenColorKey: jest.fn(),
    },
    adminPromotedAt: Date.now(),
    adminNoticePending: true,
    ui: {
      sessionId: 'sess-1',
      contentGeneration: 1,
      phaseId: 'p1',
      revision: 3,
      phaseTitle: '第一轮搜证',
      phaseIndex: 1,
      phaseCount: 3,
      hint: '',
      remainingCheckpoints: 0,
      canOverrideCheckpointGate: false,
      adminRoleNames: ['李明'],
      hostModelLabel: 'Claude',
      countdown: {
        status: 'Running',
        remainingSeconds: 180,
        durationSeconds: 300,
        phaseId: 'p1',
        revision: 1,
        serverNowMs: Date.now(),
      },
      phases: [{ title: '第一轮搜证', status: 'Current' }],
      controls: [],
      hostActions: {
        replay: false,
        opening: false,
        askStatus: false,
        askRules: false,
        confirmCorrection: false,
        dismissCorrection: false,
        correctionId: null,
        correctionText: null,
      },
    },
    unreadCounts: { talk: 0, whisper: 0, cards: 0 },
    lastMentionNotice: { id: 'm1', text: '@李明 提到你了', at: Date.now() },
    catalog: {
      storyId: 's1',
      storyTitle: '测试剧本',
      storyState: 'Ready',
      sessionStarted: true,
      currentPhase: { id: 'p1', index: 1, name: '第一轮搜证' },
      phases: [{ id: 'p1', index: 1, name: '第一轮搜证' }],
      roles: [{ roleId: 'role-1', id: 'role-1', displayName: '李明', name: '李明', seatNumber: 1, claimed: true, isMine: true }],
      devices: [
        { id: 'd1', label: 'iPad-1', isAdmin: true, isSelf: true, online: true },
        { id: 'd2', label: 'iPad-2', isAdmin: false, isSelf: false, online: true },
      ],
    },
    prefs: {
      theme: 'dark',
      glass: 'regular',
      layout: 'orig',
      paper: 'orig',
      flip: 'swipe',
    },
    notify: jest.fn(),
    setSection: jest.fn(),
    setPref: jest.fn(),
    dismissAdminNotice: jest.fn(),
    pageAvailable: () => true,
    isBookmarked: () => false,
    toggleBookmark: jest.fn(),
    ensurePageReady: jest.fn(async () => true),
    bookmarksFor: () => [],
    annotatedPagesFor: () => [],
    release: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    autoConnect: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    restartReaderDownload: jest.fn(async () => {}),
    ...overrides,
  };
}

function makeTalkProps(overrides: Partial<TalkViewProps> = {}): TalkViewProps {
  return {
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '李明', avatar: null, admin: true },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '搜证' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    messages: [
      { id: 'm1', kind: 'host', text: '欢迎来到现场', showHeader: true, isLatest: false },
      { id: 'm2', kind: 'me', text: '我发现一条线索', showHeader: true },
    ],
    roles: [{ id: 'r1', name: '李明', avatar: { kind: 'initials', name: '李明' } }],
    hostAvatar: { kind: 'initials', name: '主持人' },
    meAvatar: { kind: 'initials', name: '李明' },
    isAdmin: true,
    online: true,
    hostBusy: false,
    hostMentionOnly: false,
    playback: 'idle',
    onTogglePlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    advanceProposal: null,
    draft: '',
    onDraftChange: jest.fn(),
    attachedCardIds: [],
    onAttachCardsChange: jest.fn(),
    availableCards: [
      { id: 'c1', group: 'g1', order: 1, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: false, opened: true, seen: true, fresh: false, bookmarked: false },
      { id: 'c2', group: 'g1', order: 2, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: false, opened: true, seen: true, fresh: false, bookmarked: true },
    ],
    clueImage: () => null,
    groupName: () => '书房',
    onSend: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    onRequestHint: jest.fn(),
    secret: null,
    ...overrides,
  };
}

function makeSecretProps(overrides: Partial<SecretSubmissionProps> = {}): SecretSubmissionProps {
  return {
    expanded: true,
    online: true,
    onToggleExpanded: jest.fn(),
    items: [
      {
        id: 'q-choice',
        kind: 'SecretChoice',
        title: '谁是幕后黑手？',
        allowMultiple: false,
        options: Array.from({ length: 10 }, (_, i) => `嫌疑人 ${i + 1} 号`),
      },
    ],
    selections: { 'q-choice': ['嫌疑人 1 号'] },
    onToggleOption: jest.fn(),
    drafts: {},
    onChangeDraft: jest.fn(),
    submitted: false,
    canEdit: true,
    onSubmit: jest.fn(),
    ...overrides,
  };
}

describe('平板端遮挡与层级多视口回归测试', () => {
  beforeEach(() => {
    mockKeyboardInset = { value: 0 };
    mockChatScrollProps = null;
    mockPanelOnLayout = null;
  });

  test('V2_LAYERS 语义化层级严格有序且禁止 99999 等魔法数字', () => {
    const values = Object.values(V2_LAYERS);
    expect(values.every(v => Number.isInteger(v) && v > 0 && v <= 100)).toBe(true);
    expect(V2_LAYERS.reauth).toBeLessThan(V2_LAYERS.frameChrome);
    expect(V2_LAYERS.frameChrome).toBeLessThan(V2_LAYERS.countdownBanner);
    expect(V2_LAYERS.countdownBanner).toBeLessThan(V2_LAYERS.toast);
    expect(V2_LAYERS.toast).toBeLessThan(V2_LAYERS.adminBanner);
    expect(V2_LAYERS.adminBanner).toBeLessThan(V2_LAYERS.drawer);
    expect(V2_LAYERS.drawer).toBeLessThan(V2_LAYERS.sheet);
    expect(V2_LAYERS.sheet).toBeLessThan(V2_LAYERS.modal);
    expect(V2_LAYERS.modal).toBeLessThan(V2_LAYERS.modalClose);
    expect(V2_LAYERS.modalClose).toBeLessThan(V2_LAYERS.confirmModal);
    expect(V2_LAYERS.confirmModal).toBeLessThan(V2_LAYERS.topModal);
    expect(V2_LAYERS.topModal).toBeLessThan(V2_LAYERS.overlayHost);
  });

  describe.each(VIEWPORTS)('视口 $label', vp => {
    beforeEach(() => {
      mockDimensions = { width: vp.width, height: vp.height };
      mockSafeArea = { ...vp.insets };
    });

    test('1. Shell 弹窗遮挡治理：DevicesModal 托管于 shell-v2-overlay-host 且浮条低于弹窗且不压顶栏/私聊顶栏', withDom(async (container, root) => {
      mockApp = makeShellApp({ section: 'book', online: true });
      await act(async () => {
        root.render(
          <SafeAreaInsetsContext.Provider value={vp.insets}>
            <Shell />
          </SafeAreaInsetsContext.Provider>,
        );
      });

      // 点击顶栏「管理员」或「查看平板设备」按钮打开 DevicesModal
      const devicesTrigger =
        container.querySelector<HTMLButtonElement>('[aria-label="管理员，查看平板设备"]') ??
        container.querySelector<HTMLButtonElement>('[aria-label="查看平板设备"]') ??
        container.querySelector<HTMLButtonElement>('[data-testid="tool-devices-btn"]');
      expect(devicesTrigger).not.toBeNull();
      await act(async () => {
        devicesTrigger!.click();
      });

      const overlayHost = container.querySelector('[data-testid="shell-v2-overlay-host"]');
      const devicesModal = container.querySelector('[data-testid="devices-modal"]');
      const countdownWrap = container.querySelector('[data-testid="shell-countdown-pill-wrap"]');
      const adminNoticeHost = container.querySelector('[data-testid="shell-admin-notice-host"]');

      expect(overlayHost).not.toBeNull();
      expect(devicesModal).not.toBeNull();
      // DevicesModal 必须位于 shell-v2-overlay-host 内部
      expect(overlayHost!.contains(devicesModal)).toBe(true);
      // 弹窗打开时 Shell 管理员提示条自动避让隐藏（即使挂载时 zIndex 也严格低于弹窗）
      expect(adminNoticeHost).toBeNull();

      const hostZ = Number(overlayHost!.getAttribute('data-z-index'));
      const devicesZ = readStyle(devicesModal).zIndex;
      const countdownZ = readStyle(countdownWrap).zIndex;

      expect(hostZ).toBe(V2_LAYERS.overlayHost);
      expect(devicesZ).toBe(V2_LAYERS.modal);
      expect(countdownZ).toBeLessThan(devicesZ);
      expect(countdownZ).toBeLessThan(hostZ);

      // 平时 countdownPillWrap 不压住 Frame 顶栏（top = 14 + dt, height = 50 -> bottom = 64 + dt）
      const dt = Math.max(0, vp.insets.top - 12);
      const frameTopBottom = 64 + dt;
      expect(readStyle(countdownWrap).top).toBeGreaterThanOrEqual(frameTopBottom + 8);

      // 私聊页离线状态下（二行私聊顶栏底边 100 + dt），countdownPillWrap 与 AdminNoticeBanner 仍不压私聊顶栏
      mockApp = makeShellApp({ section: 'whisper', online: false });
      await act(async () => {
        root.render(
          <SafeAreaInsetsContext.Provider value={vp.insets}>
            <Shell />
          </SafeAreaInsetsContext.Provider>,
        );
      });
      const whisperCountdownWrap = container.querySelector('[data-testid="shell-countdown-pill-wrap"]');
      const whisperSubBottom = 100 + dt;
      expect(readStyle(whisperCountdownWrap).top).toBeGreaterThanOrEqual(whisperSubBottom + 8);

      // 验证独立 WhisperView 下离线私聊顶栏不与 AdminNoticeBanner 重叠，且所有独立弹窗均高于 AdminNoticeBanner
      await act(async () => {
        root.render(
          <SafeAreaInsetsContext.Provider value={vp.insets}>
            <V2Provider dark glass="regular" reduced>
              <WhisperView
                {...(() => {
                  const base = makeTalkProps({ adminNotice: true });
                  const { roles: _r, hostMentionOnly: _hm, advanceProposal: _ap, onRequestHint: _rh, secret: _s, ...rest } = base;
                  return {
                    ...rest,
                    frame: { ...rest.frame, section: 'whisper', network: 'offline' },
                  } as WhisperViewProps;
                })()}
              />
              <DevicesModal visible devices={[]} onClose={() => {}} />
              <ReadingSettingsModal
                visible
                layout="orig"
                onChangeLayout={() => {}}
                themeMode="night"
                onChangeThemeMode={() => {}}
                paperTone="orig"
                onChangePaperTone={() => {}}
                flipMode="swipe"
                onChangeFlipMode={() => {}}
                glass="regular"
                onChangeGlass={() => {}}
                onClose={() => {}}
              />
              <DisconnectConfirmModal visible onCancel={() => {}} onConfirm={() => {}} />
              <StoryPickerModal visible stories={[]} onSelectStory={() => {}} onClose={() => {}} />
              <AdminNoticeBanner visible testID="standalone-admin-notice" />
            </V2Provider>
          </SafeAreaInsetsContext.Provider>,
        );
      });

      const whisperAdminWrap = container.querySelector('[data-testid="admin-notice-wrap"]');
      const standaloneAdminWrap = container.querySelector('[data-testid="standalone-admin-notice-wrap"]');
      expect(readStyle(whisperAdminWrap).top).toBeGreaterThanOrEqual(whisperSubBottom);

      const adminZ = readStyle(standaloneAdminWrap).zIndex;
      for (const modalId of ['devices-modal', 'reading-settings-modal', 'disconnect-confirm-modal', 'story-picker-modal']) {
        const modalZ = readStyle(container.querySelector(`[data-testid="${modalId}"]`)).zIndex;
        expect(modalZ).toBeGreaterThan(adminZ);
      }
    }));

    test('2. ChatCore 线索附带弹窗键盘避让 + SafeArea 高度上限 + 窄屏浮钮错开', withDom(async (container, root) => {
      const renderChat = async () => {
        await act(async () => {
          root.render(
            <SafeAreaInsetsContext.Provider value={vp.insets}>
              <V2Provider dark glass="regular" reduced>
                <TalkView {...makeTalkProps({ hostBusy: true })} />
              </V2Provider>
            </SafeAreaInsetsContext.Provider>,
          );
        });
      };

      await renderChat();

      // 滚动离开底部以同时显示 chat-back-latest-wrap 与 chat-nb-wrap
      await act(async () => {
        mockChatScrollProps?.onScroll({
          nativeEvent: {
            contentOffset: { y: 0 },
            contentSize: { height: 1400 },
            layoutMeasurement: { height: 400 },
          },
        });
      });

      const backLatestWrap = container.querySelector('[data-testid="chat-back-latest-wrap"]');
      const nbWrap = container.querySelector('[data-testid="chat-nb-wrap"]');
      expect(backLatestWrap).not.toBeNull();
      expect(nbWrap).not.toBeNull();

      const backBottom = readStyle(backLatestWrap).bottom as number;
      const nbBottom = readStyle(nbWrap).bottom as number;
      const dl = Math.max(0, vp.insets.left);
      const dr = Math.max(0, vp.insets.right);
      const tall = vp.height > vp.width;
      const chatW = Math.min(tall ? 738 : 880, Math.max(280, vp.width - 48 - dl - dr));
      if (chatW < 620) {
        // 窄屏下纵向错开（nbCap 高度 52px，至少留 8px 间距）
        expect(backBottom).toBeGreaterThanOrEqual(nbBottom + 52 + 8);
      } else {
        expect(backBottom).toBe(78);
        expect(nbBottom).toBe(78);
      }

      // 打开 + 菜单 -> 打开 clue-attach-sheet
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="talk-more-btn"]')!.click();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="talk-attach-btn"]')!.click();
      });

      expect(container.querySelector('[data-testid="clue-attach-sheet"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="clue-picker-search-input"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="clue-picker-card-strip"]')).not.toBeNull();

      // 模拟软键盘抬起
      mockKeyboardInset.value = vp.keyboardHeight;
      await renderChat();

      const panel = container.querySelector('[data-testid="clue-attach-sheet-panel"]');
      const panelStyle = readStyle(panel);
      const sheetTopReserve = Math.max(16, vp.insets.top + 12);
      const maxAvailH = Math.max(180, vp.height - sheetTopReserve - vp.keyboardHeight);

      expect(panelStyle.bottom).toBe(vp.keyboardHeight);
      expect(panelStyle.height).toBeLessThanOrEqual(maxAvailH);
      expect(panelStyle.maxHeight).toBeLessThanOrEqual(maxAvailH);
      // 顶边不越出顶部安全区（允许极矮窗口按 180px 保底时不小于 0）
      const panelTop = vp.height - vp.keyboardHeight - panelStyle.height;
      expect(panelTop).toBeGreaterThanOrEqual(Math.min(sheetTopReserve, vp.height - vp.keyboardHeight - 180));
      // 搜索框和线索条仍完整挂载在抬升后的面板中
      expect(panel!.querySelector('[data-testid="clue-picker-search-input"]')).not.toBeNull();
      expect(panel!.querySelector('[data-testid="clue-picker-card-strip"]')).not.toBeNull();
    }));

    test('3. SecretSubmissionOverlay 仅由外层 secret-scroll 垂直滚动，无内层嵌套垂直 ScrollView', withDom(async (container, root) => {
      await act(async () => {
        root.render(
          <SafeAreaInsetsContext.Provider value={vp.insets}>
            <V2Provider dark glass="regular" reduced>
              <SecretSubmissionOverlay {...makeSecretProps()} />
            </V2Provider>
          </SafeAreaInsetsContext.Provider>,
        );
      });

      const outerScroll = container.querySelector('[data-testid="secret-scroll"]');
      expect(outerScroll).not.toBeNull();
      expect(outerScroll!.getAttribute('data-scroll-view')).toBe('vertical');

      const nestedVerticalScrolls = outerScroll!.querySelectorAll('[data-scroll-view="vertical"]');
      expect(nestedVerticalScrolls.length).toBe(0);

      const optionsList = outerScroll!.querySelector('[data-testid="secret-options-list"]');
      expect(optionsList).not.toBeNull();
      expect(outerScroll!.querySelectorAll('[data-testid^="secret-opt-press-"]').length).toBe(10);
    }));

    test('4. ConnectView 流式 Flex 居中防裁剪 & ConnectScreen panelShift 键盘抬升不压 connect-tbar', withDom(async (container, root) => {
      // 4a. ConnectView 房间码模式与 IP 模式均无绝对定位裁剪
      for (const mode of ['code', 'ip'] as const) {
        await act(async () => {
          root.render(
            <SafeAreaInsetsContext.Provider value={vp.insets}>
              <V2Provider dark glass="regular" reduced>
                <ConnectView status="searching" inputMode={mode} />
              </V2Provider>
            </SafeAreaInsetsContext.Provider>,
          );
        });

        const layout = container.querySelector('[data-testid="connect-layout"]');
        const vf = container.querySelector('[data-testid="connect-viewfinder"]');
        const panel = container.querySelector('[data-testid="connect-panel"]');

        const layoutStyle = readStyle(layout);
        const vfStyle = readStyle(vf);
        const panelStyle = readStyle(panel);

        expect(layoutStyle.alignItems).toBe('center');
        expect(layoutStyle.justifyContent).toBe('center');
        expect(vfStyle.position).toBeUndefined();
        expect(panelStyle.position).toBeUndefined();
        expect(vfStyle.width).toBeLessThanOrEqual(vp.width - vp.insets.left - vp.insets.right - 32);
        expect(vfStyle.height).toBeLessThanOrEqual(vp.height);
        expect(panelStyle.maxWidth).toBeLessThanOrEqual(vp.width - vp.insets.left - vp.insets.right - 32);

        if (mode === 'ip') {
          const ipInputs = Array.from(container.querySelectorAll('input[data-testid^="connect-ip-"]'));
          expect(ipInputs.length).toBe(5);
          const totalInputWidth = ipInputs.reduce((sum, el) => sum + Number(readStyle(el).width ?? 0), 0);
          expect(totalInputWidth).toBeLessThanOrEqual(panelStyle.maxWidth);
        }
      }

      // 4b. ConnectScreen 软键盘抬升时预留 connect-tbar 高度与安全边距，绝不压住顶部栏
      mockApp = makeShellApp({ stage: 'connect', online: false, api: null });
      mockKeyboardInset.value = vp.keyboardHeight;
      await act(async () => {
        root.render(
          <SafeAreaInsetsContext.Provider value={vp.insets}>
            <ConnectScreen />
          </SafeAreaInsetsContext.Provider>,
        );
      });

      const tbar = container.querySelector('[data-testid="connect-tbar"]');
      const tbarTop = readStyle(tbar).top as number;
      const tbarBottom = tbarTop + 52;
      const minSafePanelTop = tbarBottom + 12;

      // 模拟 connect-panel 真实 onLayout 上报位置
      const simulatedPanelTop = Math.max(minSafePanelTop + 30, Math.round(vp.height * 0.45));
      const simulatedPanelHeight = 320;
      expect(mockPanelOnLayout).not.toBeNull();
      await act(async () => {
        mockPanelOnLayout!({ nativeEvent: { layout: { y: simulatedPanelTop, height: simulatedPanelHeight } } });
      });

      const panelStyle = readStyle(container.querySelector('[data-testid="connect-panel"]'));
      const translateY = (panelStyle.transform as Array<{ translateY?: number }> | undefined)?.[0]?.translateY ?? 0;
      expect(translateY).toBeLessThanOrEqual(0);
      expect(simulatedPanelTop + translateY).toBeGreaterThanOrEqual(minSafePanelTop);
      expect(simulatedPanelTop + translateY).toBeGreaterThan(tbarBottom);
    }));
  });
});
