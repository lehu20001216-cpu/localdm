import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Platform, View } from 'react-native';
import { Frame, type FrameProps } from '../src/v2/Frame';
import { LiveStatusRegion, ScreenHeading, useLiveAnnouncement } from '../src/v2/kit';
import { V2Provider, resolveV2Colors } from '../src/v2/theme';
import { ChatCore, type ChatCoreProps, type ChatMessage } from '../src/v2-pages/ChatCore';
import { ConnectView } from '../src/v2-pages/ConnectView';
import { DownloadView } from '../src/v2-pages/DownloadView';
import { LobbyView } from '../src/v2-pages/LobbyView';
import { PhaseDrawer } from '../src/v2-pages/PhaseDrawer';
import { ReaderPage } from '../src/v3/ReaderPage';
import { WaitingView, RECONNECT_STALL_MS } from '../src/v2-pages/WaitingView';
import { DownloadBannerPill, PageDots } from '../src/v2-pages/kitExtra';

const { createRoot } = require('react-dom/client');

const mockAnnounce = jest.fn();

jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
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
  const makeChain = (): any => {
    const fn: any = new Proxy(() => fn, {
      get: (_target, prop) => (prop === 'then' ? undefined : () => fn),
    });
    return fn;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: makeChain, Pinch: makeChain, Tap: makeChain, LongPress: makeChain, Simultaneous: () => ({}), Exclusive: () => ({}), Race: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, testID, style }: any) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, in: () => () => 0, cubic: (t: number) => t, ease: () => 0 },
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    cancelAnimation: jest.fn(),
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const platformObj = { OS: 'web' as string };
  return {
    Platform: platformObj,
    AccessibilityInfo: { announceForAccessibility: (...args: unknown[]) => mockAnnounce(...args) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      flatten,
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: React.forwardRef(({ children, testID, style, role, accessibilityRole, accessibilityLabel, accessibilityLiveRegion, tabIndex, ...rest }: any, ref: any) =>
      React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(style)),
          role: role ?? accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-live': rest['aria-live'],
          'aria-atomic': rest['aria-atomic'],
          'data-live-region': accessibilityLiveRegion,
          tabIndex,
        },
        children,
      ),
    ),
    Text: ({ children, testID, style, role, accessibilityRole, accessibilityLabel, accessibilityLiveRegion, ...rest }: any) =>
      React.createElement(
        'span',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(style)),
          role: role ?? accessibilityRole,
          'aria-level': rest['aria-level'],
          'aria-label': accessibilityLabel,
          'aria-live': rest['aria-live'],
          'data-live-region': accessibilityLiveRegion,
        },
        children,
      ),
    TextInput: React.forwardRef(({ testID, accessibilityLabel, value, onChangeText }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ focus: () => {} }));
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      });
    }),
    Pressable: ({ children, testID, onPress, onFocus, onBlur, disabled, accessibilityRole, accessibilityLabel, style }: any) => {
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(resolvedStyle)),
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onFocus,
          onBlur,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    FlatList: ({ data = [], renderItem, keyExtractor }: any) =>
      React.createElement(
        'div',
        null,
        (data as unknown[]).map((item, index) =>
          React.createElement(React.Fragment, { key: keyExtractor ? keyExtractor(item, index) : String(index) }, renderItem({ item, index })),
        ),
      ),
    ScrollView: React.forwardRef(({ children, testID, role, accessibilityLabel, accessibilityLiveRegion, ...rest }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: () => {}, scrollToEnd: () => {} }));
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          role,
          'aria-label': accessibilityLabel,
          'aria-live': rest['aria-live'],
          'data-live-region': accessibilityLiveRegion,
        },
        children,
      );
    }),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function withDom(fn: (doc: Document, root: any) => void | Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const origW = (global as any).window;
    const origD = (global as any).document;
    const origAct = (global as any).IS_REACT_ACT_ENVIRONMENT;
    (global as any).window = dom.window;
    (global as any).document = dom.window.document;
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(dom.window.document.getElementById('root'));
    try {
      await fn(dom.window.document, root);
    } finally {
      await act(async () => root.unmount());
      (global as any).window = origW;
      (global as any).document = origD;
      (global as any).IS_REACT_ACT_ENVIRONMENT = origAct;
    }
  };
}

function readStyle(el: Element | null): Record<string, unknown> {
  if (!el) throw new Error('Element not found');
  return JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}

const BASE_FRAME: FrameProps = {
  section: 'book',
  onSection: jest.fn(),
  fresh: [],
  seat: { name: '沈知微', avatar: null, admin: true },
  onSeat: jest.fn(),
  onDevices: jest.fn(),
  phase: { number: 1, name: '开场' },
  onPhase: jest.fn(),
  network: 'online',
  onReconnect: jest.fn(),
  onSettings: jest.fn(),
};

function makeChatProps(overrides: Partial<ChatCoreProps> = {}): ChatCoreProps {
  return {
    section: 'talk',
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '沈知微', avatar: null, admin: true },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 1, name: '开场' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    messages: [],
    draft: '',
    onDraftChange: jest.fn(),
    onSend: jest.fn(),
    hostAvatar: { kind: 'initials', name: '主' },
    meAvatar: { kind: 'initials', name: '我' },
    online: true,
    hostBusy: false,
    playback: 'idle',
    onTogglePlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    attachedCardIds: [],
    onAttachCardsChange: jest.fn(),
    availableCards: [],
    clueImage: () => null,
    groupName: g => g,
    roles: [],
    isAdmin: true,
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    ...overrides,
  };
}

describe('WCAG 2.2 P2: Landmarks, Skip Link, and ScreenHeading', () => {
  beforeEach(() => {
    (Platform as any).OS = 'web';
    mockAnnounce.mockClear();
  });

  it('Frame 在 Web 上渲染 banner/main/navigation 地标与 focus-visible 跳到主内容链接，并把焦点移到 main', withDom((doc, root) => {
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <Frame {...BASE_FRAME}>
            <ScreenHeading level={1} testID="child-h1">页面主标题</ScreenHeading>
          </Frame>
        </V2Provider>,
      );
    });

    const skip = doc.querySelector<HTMLButtonElement>('[data-testid="skip-to-main"]')!;
    const banner = doc.querySelector<HTMLElement>('[data-testid="v3-now"]')!;
    const main = doc.querySelector<HTMLElement>('[data-testid="v3-main"]')!;
    const nav = doc.querySelector<HTMLElement>('[data-testid="v3-rail"]')!;

    expect(skip).not.toBeNull();
    expect(skip.getAttribute('role')).toBe('link');
    expect(readStyle(skip).opacity).toBe(0);

    expect(banner.getAttribute('role')).toBe('banner');
    expect(main.getAttribute('role')).toBe('main');
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(nav.getAttribute('role')).toBe('navigation');
    expect(nav.querySelector('[role="tablist"]')).not.toBeNull();

    // 聚焦时显示高对比度跳链
    act(() => {
      skip.focus();
    });
    expect(readStyle(skip).opacity).toBe(1);

    // 激活时将焦点移至 main 容器
    act(() => {
      skip.click();
    });
    expect(doc.activeElement).toBe(main);

    // 非 Web 平台不渲染跳链
    (Platform as any).OS = 'ios';
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <Frame {...BASE_FRAME}>
            <ScreenHeading level={1}>页面主标题</ScreenHeading>
          </Frame>
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="skip-to-main"]')).toBeNull();
  }));

  it('六大主视图均具备 main 地标与一级 ScreenHeading，ReaderView 浮层具备二级标题', withDom((doc, root) => {
    // 1. ConnectView
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ConnectView status="not-found" />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="connect-view"]')?.getAttribute('role')).toBe('main');
    const connectH1 = doc.querySelector('[data-testid="connect-heading"]');
    expect(connectH1?.getAttribute('role')).toBe('heading');
    expect(connectH1?.getAttribute('aria-level')).toBe('1');

    // 2. WaitingView
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView mode="waiting" peers={[]} />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="waiting-topbar"]')?.getAttribute('role')).toBe('banner');
    expect(doc.querySelector('[data-testid="waiting-main"]')?.getAttribute('role')).toBe('main');
    expect(doc.querySelector('[data-testid="waiting-headline"]')?.getAttribute('aria-level')).toBe('1');

    // 3. DownloadView
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DownloadView status="downloading" percent={40} stacks={[]} />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="download-view"]')?.getAttribute('role')).toBe('main');
    expect(doc.querySelector('[data-testid="download-hero-title"]')?.getAttribute('aria-level')).toBe('1');

    // 4. LobbyView
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <LobbyView
            stories={[{ id: 's1', title: '雨停之前', playerCount: 6, cover: null, roles: [] }]}
          />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="lobby-tbar"]')?.getAttribute('role')).toBe('banner');
    expect(doc.querySelector('[data-testid="lobby-main"]')?.getAttribute('role')).toBe('main');
    expect(doc.querySelector('[data-testid="lobby-story-title"]')?.getAttribute('aria-level')).toBe('1');

    // 5. ChatCore (talk + whisper)
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ChatCore {...makeChatProps({ section: 'talk' })} />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="chat-screen-heading"]')?.getAttribute('aria-level')).toBe('1');
    expect(doc.querySelector('[data-testid="chat-screen-heading"]')?.textContent).toBe('对话');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ChatCore {...makeChatProps({ section: 'whisper' })} />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="chat-screen-heading"]')?.getAttribute('aria-level')).toBe('1');
    expect(doc.querySelector('[data-testid="chat-screen-heading"]')?.textContent).toBe('私聊 · 主持人');

    // 6. v3 ReaderPage (renders jump grid + pen toolbar tools)
    const leaves = [
      { num: 0, source: null },
      { num: 1, source: null },
    ];
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage
            kind="role"
            frame={BASE_FRAME}
            leaves={leaves}
            ratio={0.72}
            index={1}
            onIndex={jest.fn()}
            opened={1}
            two={false}
            trim
            tone="orig"
            ink={{ still: () => null }}
            pen={{
              on: false,
              onToggle: jest.fn(),
              kind: 'pen',
              onKind: jest.fn(),
              color: 'ink',
              onColor: jest.fn(),
              width: 0.45,
              onWidth: jest.fn(),
              finger: false,
              onFinger: jest.fn(),
            }}
            jump={{ open: true, onOpen: jest.fn() }}
          />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="reader-jump"]')).not.toBeNull();
    expect(doc.querySelector('[data-testid="reader-pen"]')).not.toBeNull();
    expect(doc.querySelector('[data-testid="jump-1"]')).not.toBeNull();
  }));
});

describe('WCAG 2.2 P2: LiveStatusRegion and Throttled Announcements', () => {
  beforeEach(() => {
    (Platform as any).OS = 'web';
    mockAnnounce.mockClear();
  });

  it('LiveStatusRegion 映射 status/alert/log 角色，useLiveAnnouncement 支持持久挂载与节流', withDom((doc, root) => {
    jest.useFakeTimers();
    let trigger!: (msg: string, opts?: { force?: boolean }) => void;

    function Harness() {
      const { announce, LiveRegion } = useLiveAnnouncement({ mode: 'status', minIntervalMs: 1000, testID: 'hook-live' });
      trigger = announce;
      return (
        <>
          <LiveStatusRegion mode="status" testID="lr-status"><span>s</span></LiveStatusRegion>
          <LiveStatusRegion mode="alert" testID="lr-alert"><span>a</span></LiveStatusRegion>
          <LiveStatusRegion mode="log" testID="lr-log"><span>l</span></LiveStatusRegion>
          {LiveRegion}
        </>
      );
    }

    try {
      act(() => root.render(<Harness />));
      expect(doc.querySelector('[data-testid="lr-status"]')?.getAttribute('role')).toBe('status');
      expect(doc.querySelector('[data-testid="lr-status"]')?.getAttribute('aria-live')).toBe('polite');
      expect(doc.querySelector('[data-testid="lr-alert"]')?.getAttribute('role')).toBe('alert');
      expect(doc.querySelector('[data-testid="lr-alert"]')?.getAttribute('aria-live')).toBe('assertive');
      expect(doc.querySelector('[data-testid="lr-log"]')?.getAttribute('role')).toBe('log');
      expect(doc.querySelector('[data-testid="lr-log"]')?.getAttribute('aria-live')).toBe('polite');

      const liveNode = doc.querySelector('[data-testid="hook-live"]')!;
      expect(liveNode).not.toBeNull();
      expect(liveNode.textContent).toBe('');

      act(() => trigger('第一条'));
      expect(liveNode.textContent).toBe('第一条');

      // 节流窗口内不会立刻刷屏
      act(() => trigger('第二条'));
      act(() => trigger('第三条'));
      expect(liveNode.textContent).toBe('第一条');

      // 到时仅播报最新一条
      act(() => jest.advanceTimersByTime(1000));
      expect(liveNode.textContent).toBe('第三条');
    } finally {
      jest.useRealTimers();
    }
  }));

  it('DownloadBannerPill 与 DownloadView 对错误报 alert、对下载进度按 25% 整档节流', withDom((doc, root) => {
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DownloadBannerPill state="failed" progress={33} onRetry={jest.fn()} />
        </V2Provider>,
      );
    });
    const pillBtn = doc.querySelector('[data-testid="download-banner-pill"]');
    const pillLive = doc.querySelector('[data-testid="download-banner-pill-live"]');
    expect(pillBtn?.getAttribute('role')).toBe('button');
    expect(pillLive?.getAttribute('role')).toBe('alert');
    expect(pillLive?.getAttribute('aria-live')).toBe('assertive');

    // DownloadView: downloading 10% -> 11% -> 12% 不重报，到 25% 才更新，disconnected 报 alert
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DownloadView status="downloading" percent={10} stacks={[]} />
        </V2Provider>,
      );
    });
    const statusLive = doc.querySelector('[data-testid="download-live-status"]')!;
    const alertLive = doc.querySelector('[data-testid="download-live-alert"]')!;
    expect(statusLive.textContent).toBe('正在下载剧本 0%');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DownloadView status="downloading" percent={15} stacks={[]} />
        </V2Provider>,
      );
    });
    expect(statusLive.textContent).toBe('正在下载剧本 0%');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <DownloadView status="disconnected" percent={15} stacks={[]} />
        </V2Provider>,
      );
    });
    expect(alertLive.getAttribute('role')).toBe('alert');
    expect(alertLive.textContent).toContain('15%');
  }));

  it('WaitingView / ChatCore / PhaseDrawer / LobbyView 暴露正确 live 角色且不按秒/按分片刷屏', withDom((doc, root) => {
    jest.useFakeTimers();
    try {
      // WaitingView reconnect stall alert + readiness status
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <WaitingView mode="reconnecting" peers={[]} />
          </V2Provider>,
        );
      });
      act(() => jest.advanceTimersByTime(RECONNECT_STALL_MS));
      expect(doc.querySelector('[data-testid="waiting-reconnect-recovery"]')?.getAttribute('role')).toBe('alert');
      expect(doc.querySelector('[data-testid="waiting-readiness-row"]')?.getAttribute('role')).toBe('status');

      // ChatCore log + streamed reply completion + voiceSeconds non-spam
      const streamingMsg: ChatMessage = {
        id: 'h1',
        kind: 'host',
        text: '请大家开始讨论',
        revealedCount: 2,
        showHeader: true,
        isLatest: true,
      };
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore {...makeChatProps({ messages: [streamingMsg], playback: 'speaking' })} />
          </V2Provider>,
        );
      });
      expect(doc.querySelector('[data-testid="chat-scroll-list"]')?.getAttribute('role')).toBe('log');
      expect(doc.querySelector('[data-testid="chat-scroll-list"]')?.getAttribute('aria-live')).toBe('off');
      expect(doc.querySelector('[data-testid="chat-scroll-list"]')?.getAttribute('data-live-region')).toBeNull();
      expect(doc.querySelector('[data-testid="chat-playback-status"]')?.getAttribute('role')).toBe('status');
      const chatLive = doc.querySelector('[data-testid="chat-live-status"]')!;
      expect(chatLive.textContent).toBe('');

      // 流式未结束不播报；结束后播报一次
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore {...makeChatProps({ messages: [{ ...streamingMsg, revealedCount: 4 }] })} />
          </V2Provider>,
        );
      });
      expect(chatLive.textContent).toBe('');

      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore {...makeChatProps({ messages: [{ ...streamingMsg, revealedCount: 7 }] })} />
          </V2Provider>,
        );
      });
      expect(chatLive.textContent).toContain('请大家开始讨论');

      // 录音开始播报一次，后续 voiceSeconds 跳动不重报
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore {...makeChatProps({ voiceState: 'recording', voiceSeconds: 1 })} />
          </V2Provider>,
        );
      });
      expect(chatLive.textContent).toBe('开始录音');

      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ChatCore {...makeChatProps({ voiceState: 'recording', voiceSeconds: 2 })} />
          </V2Provider>,
        );
      });
      expect(chatLive.textContent).toBe('开始录音');

      // PhaseDrawer checkpoint + feedback
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <PhaseDrawer
              visible
              onClose={jest.fn()}
              phases={[{ title: '一' }, { title: '二' }]}
              currentPhaseIndex={1}
              mode="checkpoint"
              remainingCheckpoints={2}
              isAdmin
              adminName="沈知微"
              adminAvatar={{ kind: 'initials', name: '沈' }}
              paused
              devices={[]}
              stories={[]}
              onStartGame={jest.fn()}
              onAdvancePhase={jest.fn()}
              onOverrideCheckpoint={jest.fn()}
              onTogglePause={jest.fn()}
              onReplay={jest.fn()}
              onHostCommand={jest.fn()}
              onRevertPhase={jest.fn()}
              onRevealTruth={jest.fn()}
              onSelectStory={jest.fn()}
              onRestartGame={jest.fn()}
              onEndGame={jest.fn()}
              feedback="已同步"
            />
          </V2Provider>,
        );
      });
      expect(doc.querySelector('[data-testid="phase-checkpoint-live"]')?.getAttribute('role')).toBe('status');
      expect(doc.querySelector('[data-testid="phase-feedback-live"]')?.getAttribute('role')).toBe('status');

      // LobbyView failure alert & selected status
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <LobbyView stories={[]} unavailable />
          </V2Provider>,
        );
      });
      expect(doc.querySelector('[data-testid="lobby-empty-status"]')?.getAttribute('role')).toBe('alert');

      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <LobbyView
              stories={[{ id: 's1', title: '雨停之前', playerCount: 6, cover: null, roles: [] }]}
              selected
            />
          </V2Provider>,
        );
      });
      expect(doc.querySelector('[data-testid="lobby-selected-state"]')?.getAttribute('role')).toBe('status');
    } finally {
      jest.useRealTimers();
    }
  }));
});

describe('WCAG 2.2 P2: Full-Opacity Status & controlBorder Indicators', () => {
  it('WaitingView 与 PhaseDrawer 不再使用低透明暗化，PageDots 使用全透明度 controlBorder 实心/空心环', withDom((doc, root) => {
    const night = resolveV2Colors(true);

    // WaitingView unready item has no opacity: 0.6
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView
            mode="waiting"
            peers={[]}
            readiness={{ role: true, cards: false, handbook: false, truth: false }}
          />
        </V2Provider>,
      );
    });
    const unreadyItem = doc.querySelector('[data-testid="waiting-readiness-item-cards"]')!;
    const unreadyText = unreadyItem.querySelector('span')!;
    expect(readStyle(unreadyText).opacity).toBeUndefined();

    // PhaseDrawer paused timeline & past row have full opacity and paused badge
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PhaseDrawer
            visible
            onClose={jest.fn()}
            phases={[{ title: '序幕' }, { title: '搜证' }]}
            currentPhaseIndex={1}
            mode="mid"
            isAdmin
            adminName="沈知微"
            adminAvatar={{ kind: 'initials', name: '沈' }}
            paused
            devices={[]}
            stories={[]}
            onStartGame={jest.fn()}
            onAdvancePhase={jest.fn()}
            onOverrideCheckpoint={jest.fn()}
            onTogglePause={jest.fn()}
            onReplay={jest.fn()}
            onHostCommand={jest.fn()}
            onRevertPhase={jest.fn()}
            onRevealTruth={jest.fn()}
            onSelectStory={jest.fn()}
            onRestartGame={jest.fn()}
            onEndGame={jest.fn()}
          />
        </V2Provider>,
      );
    });
    expect(doc.querySelector('[data-testid="phase-paused-badge"]')?.textContent).toContain('已暂停');
    expect(readStyle(doc.querySelector('[data-testid="phase-timeline-wrap"]')).opacity).toBeUndefined();
    expect(readStyle(doc.querySelector('[data-testid="phase-drawer-row-0"]')).opacity).toBeUndefined();

    // PageDots inactive & sealed indicators
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PageDots testID="pd" total={3} current={0} sealedFrom={2} />
        </V2Provider>,
      );
    });
    const activeDot = readStyle(doc.querySelector('[data-testid="pd-dot-0"]'));
    const inactiveDot = readStyle(doc.querySelector('[data-testid="pd-dot-1"]'));
    const sealedDot = readStyle(doc.querySelector('[data-testid="pd-dot-2"]'));

    expect(activeDot.opacity).toBe(1);
    expect(activeDot.backgroundColor).toBe(night.ink);
    expect(inactiveDot.opacity).toBe(1);
    expect(inactiveDot.backgroundColor).toBe(night.controlBorder);
    expect(sealedDot.opacity).toBe(1);
    expect(sealedDot.backgroundColor).toBe('transparent');
    expect(sealedDot.borderWidth).toBe(1.5);
    expect(sealedDot.borderColor).toBe(night.controlBorder);
  }));
});

describe('WCAG 2.2 P2: Native iOS/Android Accessibility & Stacking Regressions', () => {
  beforeEach(() => {
    (Platform as any).OS = 'web';
    mockAnnounce.mockClear();
  });

  it('Android 上 useLiveAnnouncement 仅通过 announceForAccessibility 播报一次，避免 TalkBack 双重朗读', withDom((doc, root) => {
    (Platform as any).OS = 'android';
    let trigger!: (msg: string, opts?: { force?: boolean }) => void;

    function AndroidHarness() {
      const { announce, LiveRegion } = useLiveAnnouncement({ mode: 'status', minIntervalMs: 1000, testID: 'android-hook-live' });
      trigger = announce;
      return (
        <>
          <LiveStatusRegion mode="status" testID="android-standalone-live"><span>状态</span></LiveStatusRegion>
          {LiveRegion}
        </>
      );
    }

    act(() => root.render(<AndroidHarness />));
    const hookNode = doc.querySelector('[data-testid="android-hook-live"]')!;
    const standaloneNode = doc.querySelector('[data-testid="android-standalone-live"]')!;

    // Hook 内部隐藏节点在原生端禁用 accessibilityLiveRegion，独立 LiveStatusRegion 仍保留 polite
    expect(hookNode.getAttribute('data-live-region')).toBe('none');
    expect(standaloneNode.getAttribute('data-live-region')).toBe('polite');

    act(() => trigger('主持人：欢迎开局'));
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledWith('主持人：欢迎开局');

    // Web 端不调用 announceForAccessibility，而是走 DOM aria-live
    mockAnnounce.mockClear();
    (Platform as any).OS = 'web';
    act(() => root.render(<AndroidHarness />));
    act(() => trigger('下一条播报', { force: true }));
    expect(mockAnnounce).not.toHaveBeenCalled();
    expect(doc.querySelector('[data-testid="android-hook-live"]')?.getAttribute('aria-live')).toBe('polite');
  }));

  it('iOS/Android 原生端 visuallyHidden 不设置 opacity: 0，避免被 UIKit UIAccessibility 树移除', withDom((doc, root) => {
    (Platform as any).OS = 'ios';
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ScreenHeading level={1} visuallyHidden testID="ios-sr-h1">对话</ScreenHeading>
          <LiveStatusRegion mode="status" visuallyHidden testID="ios-sr-live"><span>播报</span></LiveStatusRegion>
        </V2Provider>,
      );
    });

    const h1Style = readStyle(doc.querySelector('[data-testid="ios-sr-h1"]'));
    const liveStyle = readStyle(doc.querySelector('[data-testid="ios-sr-live"]'));
    expect(h1Style.opacity).toBeUndefined();
    expect(h1Style.left).toBe(-9999);
    expect(h1Style.color).toBe('transparent');
    expect(h1Style.overflow).toBe('hidden');
    expect(liveStyle.opacity).toBeUndefined();
    expect(liveStyle.left).toBe(-9999);
    expect(liveStyle.overflow).toBe('hidden');

    (Platform as any).OS = 'web';
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ScreenHeading level={1} visuallyHidden testID="web-sr-h1">对话</ScreenHeading>
        </V2Provider>,
      );
    });
    expect(readStyle(doc.querySelector('[data-testid="web-sr-h1"]')).opacity).toBe(0);
  }));

  it('Frame overlay 渲染为 v3-now/v3-rail 的同级节点，ChatCore 高 zIndex 浮层不被困在 v3-main 内', withDom((doc, root) => {
    (Platform as any).OS = 'ios';
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <Frame {...BASE_FRAME} overlay={<View testID="custom-overlay" />}>
            <View testID="main-child" />
          </Frame>
        </V2Provider>,
      );
    });

    const banner = doc.querySelector('[data-testid="v3-now"]')!;
    const main = doc.querySelector('[data-testid="v3-main"]')!;
    const nav = doc.querySelector('[data-testid="v3-rail"]')!;
    const mainChild = doc.querySelector('[data-testid="main-child"]')!;
    const overlay = doc.querySelector('[data-testid="custom-overlay"]')!;

    expect(main.contains(mainChild)).toBe(true);
    expect(main.contains(overlay)).toBe(false);
    expect(overlay.parentElement!.parentElement).toBe(banner.parentElement);
    expect(banner.parentElement).toBe(nav.parentElement);

    // ChatCore: 消息流与标题在 v3-main 内，底部停靠层与下载横幅在 v3-main 外
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ChatCore
            {...makeChatProps({
              downloadBanner: { state: 'downloading', progress: 0.5 },
              tip: '已保存',
            })}
          />
        </V2Provider>,
      );
    });

    const chatMain = doc.querySelector('[data-testid="v3-main"]')!;
    const scrollList = doc.querySelector('[data-testid="chat-scroll-list"]')!;
    const heading = doc.querySelector('[data-testid="chat-screen-heading"]')!;
    const bottomDock = doc.querySelector('[data-testid="chat-bottom-dock"]')!;
    const downloadPill = doc.querySelector('[data-testid="download-banner-pill"]')!;

    expect(chatMain.contains(scrollList)).toBe(true);
    expect(chatMain.contains(heading)).toBe(true);
    expect(chatMain.contains(bottomDock)).toBe(false);
    expect(chatMain.contains(downloadPill)).toBe(false);
  }));
});
