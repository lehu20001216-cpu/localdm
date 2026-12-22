import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { PickView, type PickRole } from '../src/v3/Pick';
import { LobbyView, type LobbyStoryItem } from '../src/v2-pages/LobbyView';
import { PhaseDrawer, type PhaseDrawerProps } from '../src/v2-pages/PhaseDrawer';
import { ChatCore } from '../src/v2-pages/ChatCore';

const { createRoot } = require('react-dom/client');

const mockAnnounce = jest.fn();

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
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => ({ height: { value: 0 }, progress: { value: 0 } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaInsetsContext: require('react').createContext({ top: 0, right: 0, bottom: 0, left: 0 }),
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
    enabled: chain,
    minDistance: chain,
    activeOffsetX: chain,
    failOffsetY: chain,
    maxPointers: chain,
    maxDuration: chain,
    maxDistance: chain,
    onTouchesDown: chain,
    onStart: chain,
    onUpdate: chain,
    onEnd: chain,
    onFinalize: chain,
  });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useSharedValue: (v: any) => {
      const ref = React.useRef(null as { value: any } | null);
      if (!ref.current) {
        ref.current = { value: v };
      }
      return ref.current;
    },
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj.web ?? obj.default },
    AccessibilityInfo: {
      announceForAccessibility: (...args: unknown[]) => mockAnnounce(...args),
      isReduceMotionEnabled: () => Promise.resolve(false),
      isReduceTransparencyEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    Dimensions: { get: () => ({ width: 1194, height: 834 }), addEventListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    useColorScheme: () => 'dark',
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) => s,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, accessibilityLabel }: any) =>
      React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
    Text: ({ children, testID }: any) =>
      React.createElement('span', { 'data-testid': testID }, children),
    TextInput: React.forwardRef(({ testID, value, onChangeText, placeholder }: any, _ref: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ),
    Pressable: ({
      children,
      testID,
      onPress,
      onPressIn,
      onPressOut,
      onKeyDown,
      onBlur,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      accessibilityState,
    }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'data-role': accessibilityRole,
          'aria-disabled': accessibilityState?.disabled ? 'true' : undefined,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
          onKeyDown: (e: any) => onKeyDown?.({ nativeEvent: { key: e.key }, preventDefault: () => e.preventDefault() }),
          onBlur: () => onBlur?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef(({ children, testID }: any, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollTo: () => {}, scrollToEnd: () => {} };
      }
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).HTMLElement = dom.window.HTMLElement;
  return dom;
}

const STORIES: LobbyStoryItem[] = [
  { id: 's1', title: '合成剧本', playerCount: 6, cover: null, synopsis: '简介', roles: [{ id: 'r1', name: '甲' }] },
];

const ROLES: PickRole[] = [
  { id: 'r1', name: '甲', intro: '角色甲简介', face: null, art: null, page: null, state: 'free' },
  { id: 'r2', name: '乙', intro: '角色乙简介', face: null, art: null, page: null, state: 'free' },
];

function makePhaseProps(overrides: Partial<PhaseDrawerProps> = {}): PhaseDrawerProps {
  return {
    visible: true,
    onClose: jest.fn(),
    phases: [{ title: '开场' }, { title: '第一轮搜证' }, { title: '指认' }],
    currentPhaseIndex: 1,
    mode: 'mid',
    isAdmin: true,
    adminName: '甲',
    adminAvatar: { kind: 'initials', name: '甲' },
    paused: false,
    holdMs: 120,
    devices: [{ id: 'd1', name: '甲', avatar: { kind: 'initials', name: '甲' }, isSelf: true, isAdmin: true, online: true }],
    stories: [{ id: 's1', title: '合成剧本', playerCount: 6, cover: null, paletteIndex: 0 }],
    onStartGame: jest.fn(),
    onAdvancePhase: jest.fn(),
    onOverrideCheckpoint: jest.fn(),
    onTogglePause: jest.fn(),
    onReplay: jest.fn(),
    onHostCommand: jest.fn(),
    onRevertPhase: jest.fn(),
    onRevealTruth: jest.fn(),
    onSelectStory: jest.fn(),
    onRestartGame: jest.fn(),
    onEndGame: jest.fn(),
    ...overrides,
  };
}

describe('按住确认三模式等价（长按 / 两步轻点 / 键盘）与无静默吞操作回归', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockAnnounce.mockClear();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('LobbyView：选本按住圆钮在长按、两步轻点、Enter/Space 三种方式下均可靠触发且不误触发 onCancel', () => {
    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    const onSelectStory = jest.fn();
    const onHoldStart = jest.fn();
    const onHoldCancel = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <LobbyView
            stories={STORIES}
            hostAddress="192.168.1.20"
            isAdmin
            holdMs={120}
            onSelectStory={onSelectStory}
            onHoldStart={onHoldStart}
            onHoldCancel={onHoldCancel}
          />
        </V2Provider>,
      );
    });

    const btn = container.querySelector('[data-testid="lobby-hold-select"]') as HTMLButtonElement;

    // 1. 两步轻点（tap 1 arm -> tap 2 confirm）
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    expect(onHoldStart).toHaveBeenCalled();
    expect(onSelectStory).toHaveBeenCalledTimes(0);
    onHoldCancel.mockClear();

    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    expect(onSelectStory).toHaveBeenCalledTimes(1);
    expect(onHoldCancel).toHaveBeenCalledTimes(0);

    // 2. 键盘 Enter 两步确认
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectStory).toHaveBeenCalledTimes(1);
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectStory).toHaveBeenCalledTimes(2);

    // 3. 长按
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onSelectStory).toHaveBeenCalledTimes(3);

    act(() => root.unmount());
  });

  it('PickView：认领角色在长按、两步轻点、Space 键三种方式下均可靠触发', () => {
    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    const onClaim = jest.fn();
    const onHoldStart = jest.fn();
    const onHoldCancel = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PickView
            title="合成剧本"
            roles={ROLES}
            selectedId="r1"
            phase="pick"
            joined={0}
            onSelect={() => {}}
            onClaim={onClaim}
            onTakeover={jest.fn()}
            onContinue={jest.fn()}
            onDismissError={jest.fn()}
            onPickAgain={jest.fn()}
            onRetry={jest.fn()}
            onChangePc={jest.fn()}
            onSeat={jest.fn()}
            onSettings={jest.fn()}
            onHoldStart={onHoldStart}
            onHoldCancel={onHoldCancel}
            holdMs={120}
          />
        </V2Provider>,
      );
    });

    const btn = container.querySelector('[data-testid="role-hold-claim"]') as HTMLButtonElement;

    // 两步轻点
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    expect(onHoldStart).toHaveBeenCalledWith('r1');
    onHoldCancel.mockClear();
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    expect(onClaim).toHaveBeenCalledTimes(1);
    expect(onHoldCancel).toHaveBeenCalledTimes(0);

    // 键盘 Space 两步确认
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(onClaim).toHaveBeenCalledTimes(2);

    // 长按
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onClaim).toHaveBeenCalledTimes(3);

    act(() => root.unmount());
  });

  it('PhaseDrawer：推进阶段按钮在两步轻点、键盘 Enter 与长按三种方式下均可靠触发', () => {
    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    const onAdvancePhase = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PhaseDrawer {...makePhaseProps({ onAdvancePhase })} />
        </V2Provider>,
      );
    });

    const btn = container.querySelector('[data-testid="phase-hold-dial"]') as HTMLButtonElement;

    // 两步轻点
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      btn.click();
    });
    expect(onAdvancePhase).toHaveBeenCalledTimes(1);

    // 键盘 Enter
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    act(() => {
      btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onAdvancePhase).toHaveBeenCalledTimes(2);

    // 长按
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
      btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onAdvancePhase).toHaveBeenCalledTimes(3);

    act(() => root.unmount());
  });

  it('ChatCore：线索抽屉选满 3 张后点击第 4 张不静默吞掉，而是展示明确上限提示', () => {
    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    const availableCards = [
      { id: 'c1', label: '线索一', group: '书房', ratio: 0.7, backRatio: 0.7, seen: false, back: false, showBack: false, hasBack: false, opened: false, fresh: false, order: 1 },
      { id: 'c2', label: '线索二', group: '书房', ratio: 0.7, backRatio: 0.7, seen: false, back: false, showBack: false, hasBack: false, opened: false, fresh: false, order: 2 },
      { id: 'c3', label: '线索三', group: '书房', ratio: 0.7, backRatio: 0.7, seen: false, back: false, showBack: false, hasBack: false, opened: false, fresh: false, order: 3 },
      { id: 'c4', label: '线索四', group: '书房', ratio: 0.7, backRatio: 0.7, seen: false, back: false, showBack: false, hasBack: false, opened: false, fresh: false, order: 4 },
    ];
    let attached: string[] = [];

    const renderChat = () => {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced={false}>
            <ChatCore
              section="whisper"
              frame={{
                onSection: jest.fn(),
                onSettings: jest.fn(),
                onSeat: jest.fn(),
                onPhase: jest.fn(),
                onDevices: jest.fn(),
                onReconnect: jest.fn(),
                seat: { name: '甲', avatar: null, admin: false },
                phase: { number: 1, name: '第一幕' },
                fresh: [],
                network: 'online',
              }}
              isAdmin={false}
              online
              hostBusy={false}
              playback="idle"
              onTogglePlayback={jest.fn()}
              onStopPlayback={jest.fn()}
              hostAvatar={{ kind: 'initials', name: '主' }}
              meAvatar={{ kind: 'initials', name: '甲' }}
              roles={[{ id: 'r1', name: '甲', avatar: { kind: 'initials', name: '甲' } }]}
              messages={[]}
              draft=""
              onDraftChange={jest.fn()}
              attachedCardIds={attached}
              availableCards={availableCards}
              clueImage={() => null}
              groupName={(g) => g}
              onAttachCardsChange={(next) => {
                attached = next;
                renderChat();
              }}
              onSend={jest.fn()}
              voiceState="idle"
              onMicPress={jest.fn()}
              onFlipClue={jest.fn()}
              onToggleClueSeen={jest.fn()}
              onClueShown={jest.fn()}
            />
          </V2Provider>,
        );
      });
    };
    renderChat();

    const attachBtn = container.querySelector('[data-testid="whisper-attach-btn"]') as HTMLButtonElement;
    act(() => attachBtn.click());

    const cardButtons = Array.from(
      container.querySelectorAll('[data-testid="clue-picker-card-strip"] button'),
    ) as HTMLButtonElement[];
    expect(cardButtons.length).toBeGreaterThanOrEqual(4);

    for (let i = 0; i < 3; i++) {
      act(() => cardButtons[i]!.click());
    }
    expect(container.querySelector('[data-testid="clue-picker-limit-tip"]')).toBeNull();

    act(() => cardButtons[3]!.click());
    const tip = container.querySelector('[data-testid="clue-picker-limit-tip"]');
    expect(tip?.textContent).toContain('最多附带 3 张线索卡');

    act(() => root.unmount());
  });
});
