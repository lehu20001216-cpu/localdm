import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot, type Root } from 'react-dom/client';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { V2Provider } from '../src/v2/theme';
import { Takeover } from '../src/v3/Takeover';
import { MinesweeperGame } from '../src/features/minigames/games/minesweeper/ui/MinesweeperGame';
import { createInitialMinesweeperState } from '../src/features/minigames/games/minesweeper/core/minesweeperCore';
import { LobbyScreen } from '../src/screens/LobbyScreen';
import { WaitingScreen } from '../src/screens/WaitingScreen';

let mockWindow = { width: 1280, height: 800 };
let mockApp: Record<string, unknown> = {};
let mockControls: Record<string, unknown> = {};
const mockOpenMinigames = jest.fn();

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));

jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => mockControls,
}));

jest.mock('../src/features/minigames/host/MiniGameContext', () => ({
  useOptionalMiniGames: () => ({
    openMinigames: mockOpenMinigames,
  }),
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#101012',
    ink: '#f0ece2',
    ink2: '#b0a999',
    ink3: '#7a7467',
    brass: '#c8a96e',
    on: '#111111',
    panel: '#1d1d22',
    glow: '#332211',
  }),
}));

jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
}));

jest.mock('../src/theme/designAnimation', () => ({
  designRuleFor: () => null,
  designTransition: () => null,
}));

jest.mock('../src/theme/designEasing', () => ({
  easing: () => () => 0,
  easingSpec: () => 'linear',
  timing: () => ({ duration: 0 }),
}));

jest.mock('../src/theme/designEquivalents', () => ({
  designSweepAnimation: () => null,
}));

jest.mock('../src/components/DesignOverlayLayers', () => ({
  DesignSweepLayer: () => null,
}));

jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
}));

jest.mock('../src/utils/sfx', () => ({
  playSfx: () => {},
}));

jest.mock('../src/screens/usePublicStoryCovers', () => ({
  usePublicStoryCovers: () => new Map(),
}));

jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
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
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('react-native-safe-area-context', () => {
  const ReactMod = require('react');
  const SafeAreaInsetsContext = ReactMod.createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => ReactMod.useContext(SafeAreaInsetsContext),
  };
});

jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => ReactMod.createElement('div', null, children);
  const shape = () => ReactMod.createElement('div');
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

jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: {
    Pan: () => {
      const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
      return chain;
    },
  },
}));

jest.mock('react-native-reanimated', () => {
  const ReactMod = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (typeof style === 'function') return flatten(style({ pressed: false }));
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({
    children,
    testID,
    style,
  }: {
    children?: React.ReactNode;
    testID?: string;
    style?: unknown;
  }) =>
    ReactMod.createElement(
      'div',
      { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, cubic: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: unknown) => fn,
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => ({ value: 0 }),
    useAnimatedProps: () => ({}),
    withTiming: (v: unknown) => v,
    withSpring: (v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSequence: (...args: unknown[]) => args[args.length - 1],
    withDelay: (_d: number, v: unknown) => v,
  };
});

jest.mock('react-native', () => {
  const ReactMod = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (typeof style === 'function') return flatten(style({ pressed: false }));
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };

  return {
    KeyboardAvoidingView: ({ children }: any) => children,
    Platform: {
      OS: 'android',
      select: (spec: Record<string, unknown>) => spec.android ?? spec.default,
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    Alert: { alert: jest.fn() },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    useWindowDimensions: () => ({ ...mockWindow }),
    ActivityIndicator: () => ReactMod.createElement('span', { 'data-testid': 'activity-indicator' }),
    View: ReactMod.forwardRef(
      (
        {
          children,
          testID,
          style,
          pointerEvents,
          accessibilityLabel,
        }: {
          children?: React.ReactNode;
          testID?: string;
          style?: unknown;
          pointerEvents?: string;
          accessibilityLabel?: string;
        },
        ref: unknown,
      ) =>
        ReactMod.createElement(
          'div',
          {
            ref,
            'data-testid': testID,
            'data-style': JSON.stringify(flatten(style)),
            'data-pointer-events': pointerEvents,
            'aria-label': accessibilityLabel,
          },
          children,
        ),
    ),
    ScrollView: ReactMod.forwardRef(
      (
        {
          children,
          testID,
          style,
          contentContainerStyle,
          keyboardShouldPersistTaps,
          bounces,
          showsVerticalScrollIndicator,
          showsHorizontalScrollIndicator,
          nestedScrollEnabled,
          horizontal,
        }: {
          children?: React.ReactNode;
          testID?: string;
          style?: unknown;
          contentContainerStyle?: unknown;
          keyboardShouldPersistTaps?: string;
          bounces?: boolean;
          showsVerticalScrollIndicator?: boolean;
          showsHorizontalScrollIndicator?: boolean;
          nestedScrollEnabled?: boolean;
          horizontal?: boolean;
        },
        ref: unknown,
      ) =>
        ReactMod.createElement(
          'div',
          {
            ref,
            'data-rn-component': 'ScrollView',
            'data-testid': testID,
            'data-style': JSON.stringify(flatten(style)),
            'data-content-style': JSON.stringify(flatten(contentContainerStyle)),
            'data-keyboard-should-persist-taps': keyboardShouldPersistTaps,
            'data-bounces': bounces === undefined ? undefined : String(bounces),
            'data-shows-vertical-scroll-indicator':
              showsVerticalScrollIndicator === undefined ? undefined : String(showsVerticalScrollIndicator),
            'data-shows-horizontal-scroll-indicator':
              showsHorizontalScrollIndicator === undefined ? undefined : String(showsHorizontalScrollIndicator),
            'data-nested-scroll-enabled':
              nestedScrollEnabled === undefined ? undefined : String(nestedScrollEnabled),
            'data-horizontal': horizontal === undefined ? undefined : String(horizontal),
          },
          children,
        ),
    ),
    Text: ({
      children,
      testID,
      accessibilityRole,
      style,
    }: {
      children?: React.ReactNode;
      testID?: string;
      accessibilityRole?: string;
      style?: unknown;
    }) =>
      ReactMod.createElement(
        'span',
        {
          'data-testid': testID,
          role: accessibilityRole,
          'data-style': JSON.stringify(flatten(style)),
        },
        children,
      ),
    TextInput: ReactMod.forwardRef(
      (
        {
          value,
          onChangeText,
          testID,
          accessibilityLabel,
          editable,
          onSubmitEditing,
        }: {
          value?: string;
          onChangeText?: (text: string) => void;
          testID?: string;
          accessibilityLabel?: string;
          editable?: boolean;
          onSubmitEditing?: () => void;
        },
        ref: React.Ref<{ focus: () => void }>,
      ) => {
        ReactMod.useImperativeHandle(ref, () => ({ focus: () => {} }));
        return ReactMod.createElement('input', {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          value: value ?? '',
          disabled: editable === false,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
          onInput: (e: React.FormEvent<HTMLInputElement>) =>
            onChangeText?.((e.target as HTMLInputElement).value),
          onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') onSubmitEditing?.();
          },
        });
      },
    ),
    Pressable: ({
      children,
      testID,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      style,
    }: {
      children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
      testID?: string;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      style?: unknown;
    }) =>
      ReactMod.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole ?? 'button',
          disabled: Boolean(disabled),
          'data-style': JSON.stringify(flatten(style)),
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

function createDom(): { dom: JSDOM; container: HTMLElement; root: Root; cleanup: () => void } {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost',
  });
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    },
  };
}

function makeLobbyAndWaitingMocks() {
  mockApp = {
    api: {},
    online: true,
    stage: 'waitingStory',
    isAdmin: false,
    showDemoMode: false,
    linkFailure: null,
    linkFailureText: '',
    handbookPageCount: 0,
    truthPageCount: 0,
    themePref: 'dark',
    night: 'on',
    glassStyle: 'regular',
    catalog: {
      storyState: 'None',
      storyTitle: '',
      generation: 1,
      sessionId: 'sess-1',
      hasAdmin: true,
      roles: [],
      cards: [],
      publicCoverUrl: null,
      taskIdentity: {
        sessionId: 'sess-1',
        generation: 1,
        roleId: null,
        claimEpoch: 0,
        transitionEpoch: 0,
        instanceId: 'inst-1',
      },
      devices: [],
    },
    fetchPackages: jest.fn(async () => []),
    refreshNow: jest.fn(async () => {}),
    enterRolePick: jest.fn(),
    adminActionContext: () => ({ sessionId: 'sess-1', contentGeneration: 1, phaseId: '', expectedRevision: 0 }),
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
  };

  mockControls = {
    address: '192.168.1.5:5188',
    devices: [
      {
        id: 'dev-self',
        name: '1号 · 平板',
        isAdmin: false,
        isSelf: true,
        online: true,
        avatar: { kind: 'initials', name: '1号' },
      },
    ],
    peers: [{ id: 'dev-self', isSelf: true, label: '平板' }],
    settings: {
      visible: false,
      onClose: jest.fn(),
    },
    takeoverModal: {
      visible: false,
      onClose: jest.fn(),
      onSubmit: jest.fn(async () => ({ ok: true, code: 'OK', message: '' })),
    },
    openSettings: jest.fn(),
    openTakeover: jest.fn(),
    changePc: jest.fn(),
  };
}

describe('Android tablet compatibility fixes', () => {
  beforeEach(() => {
    mockWindow = { width: 1280, height: 800 };
    mockOpenMinigames.mockClear();
    makeLobbyAndWaitingMocks();
  });

  it('矮窗口里接管码的数字、按键和「算了」都在能滚的那块里', async () => {
    mockWindow = { width: 1280, height: 440 };
    const { container, root, cleanup } = createDom();
    const onClose = jest.fn();
    try {
      act(() => {
        root.render(<V2Provider dark glass="regular" reduced><Takeover visible onClose={onClose} onSubmit={jest.fn()} /></V2Provider>);
      });
      const at = (id: string) => container.querySelector(`[data-testid="admin-takeover-${id}"]`) as HTMLElement;
      const scroll = at('modal').querySelector('[data-rn-component="ScrollView"]')!;
      for (const id of ['pin', 'key-1', 'key-0', 'key-del', 'cancel-btn']) expect(scroll.contains(at(id))).toBe(true);
      act(() => at('cancel-btn').click());
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it('MinesweeperGame sets nestedScrollEnabled on both outer vertical and inner horizontal ScrollViews', () => {
    mockWindow = { width: 960, height: 600 };
    const { container, root, cleanup } = createDom();

    try {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <MinesweeperGame
              roomId="room-android-ms"
              paused={false}
              elapsedMs={0}
              initialState={createInitialMinesweeperState('hard')}
              onSaveState={jest.fn()}
              onResetSavedState={jest.fn().mockResolvedValue(undefined)}
              onResetTimer={jest.fn()}
              onSetTimerPaused={jest.fn()}
              onExitToLobby={jest.fn()}
              onReturnToMain={jest.fn()}
              onReportFatalError={jest.fn()}
            />
          </V2Provider>,
        );
      });

      const verticalScroll = container.querySelector('[data-testid="minesweeper-scroll-vertical"]');
      const horizontalScroll = container.querySelector('[data-testid="minesweeper-scroll-horizontal"]');

      expect(verticalScroll).not.toBeNull();
      expect(horizontalScroll).not.toBeNull();
      expect(verticalScroll?.getAttribute('data-rn-component')).toBe('ScrollView');
      expect(horizontalScroll?.getAttribute('data-rn-component')).toBe('ScrollView');
      expect(verticalScroll?.getAttribute('data-nested-scroll-enabled')).toBe('true');
      expect(horizontalScroll?.getAttribute('data-nested-scroll-enabled')).toBe('true');
      expect(horizontalScroll?.getAttribute('data-horizontal')).toBe('true');
    } finally {
      cleanup();
    }
  });

});
