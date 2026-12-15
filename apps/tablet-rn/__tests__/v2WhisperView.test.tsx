import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { WhisperView, type WhisperViewProps } from '../src/v2-pages/WhisperView';

const { createRoot } = require('react-dom/client');

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({ GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null, isLiquidGlassAvailable: () => false }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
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
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain },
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
    useSharedValue: (v: any) => ({ value: v }),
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
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    TextInput: React.forwardRef(({ value, placeholder, editable = true, testID, accessibilityLabel }: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { focus: () => {} };
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        placeholder,
        disabled: !editable,
        readOnly: true,
      });
    }),
    ActivityIndicator: () => null,
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

function makeProps(overrides: Partial<WhisperViewProps> = {}): WhisperViewProps {
  return {
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '小野可可', avatar: null, admin: true },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 15, name: '补充调查' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    isAdmin: true,
    online: true,
    hostBusy: false,
    playback: 'idle',
    onTogglePlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    hostModelLabel: 'codex/gpt-6.2-sol',
    hostAvatar: { kind: 'model', vendor: 'codex' },
    meAvatar: { kind: 'initials', name: '小野可可' },
    myRoleName: '小野可可',
    messages: [
      { id: 'w1', kind: 'host', text: '这里只有你和我。拿不准的地方，可以在这里问。', showHeader: true, isLatest: false, onReplay: jest.fn() },
      { id: 'w2', kind: 'me', showHeader: true, text: '我漏看过什么吗？' },
      { id: 'w3', kind: 'host', text: '对。看完先别急着说出来。', showHeader: true, isLatest: true, onReplay: jest.fn() },
    ],
    draft: '',
    onDraftChange: jest.fn(),
    attachedCardIds: [],
    availableCards: [
      { id: 'c7-4', group: '警方初步调查', order: 5, ratio: 0.713, backRatio: 0.713, hasBack: false, showBack: false, opened: false, seen: false, fresh: false },
    ],
    clueImage: () => null,
    groupName: g => g,
    onAttachCardsChange: jest.fn(),
    onSend: jest.fn(),
    onOfflineSend: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    ...overrides,
  };
}

describe('WhisperView 第二版私聊页行为校验', () => {
  it('展示私聊仅你可见标识、模型名，且不弹提及栏和要提示', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WhisperView {...makeProps({ draft: '@' })} />
        </V2Provider>,
      );
    });
    const text = dom.window.document.body.textContent ?? '';
    expect(text).toContain('私聊 · 主持人');
    expect(text).toContain('仅你可见');
    expect(text).toContain('GPT 6.2 Sol');
    expect(text).not.toMatch(/[✓✔→←›]/);
    expect(dom.window.document.querySelector('[data-testid="talk-mention-bar"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="talk-more-btn"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="whisper-attach-btn"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it('断线时保留草稿和附卡且点发送不清空内容', () => {
    const onSend = jest.fn();
    const onOfflineSend = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    function Harness() {
      const [online, setOnline] = useState(true);
      const [draft, setDraft] = useState('这条私聊不能丢');
      const [attachedCardIds, setAttachedCardIds] = useState(['c7-4']);
      return (
        <V2Provider dark glass="regular" reduced>
          <WhisperView
            {...makeProps({
              online,
              draft,
              onDraftChange: setDraft,
              attachedCardIds,
              onAttachCardsChange: setAttachedCardIds,
              onSend,
              onOfflineSend,
            })}
          />
          <button type="button" data-testid="toggle-offline" onClick={() => setOnline(v => !v)} />
        </V2Provider>
      );
    }

    act(() => {
      root.render(<Harness />);
    });
    const toggle = dom.window.document.querySelector('[data-testid="toggle-offline"]') as HTMLButtonElement;
    act(() => toggle.click());

    const input = dom.window.document.querySelector('[data-testid="chat-text-input"]') as HTMLInputElement;
    expect(input.placeholder).toBe('离线，草稿已保留，联网后请手动发送');
    expect(input.value).toBe('这条私聊不能丢');
    expect(dom.window.document.querySelector('[data-testid="composer-attached-c7-4"]')).not.toBeNull();

    const sendBtn = dom.window.document.querySelector('[data-testid="talk-send-btn"]') as HTMLButtonElement;
    act(() => sendBtn.click());
    expect(onSend).not.toHaveBeenCalled();
    expect(onOfflineSend).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('这条私聊不能丢');

    act(() => toggle.click());
    expect(input.value).toBe('这条私聊不能丢');
    act(() => root.unmount());
  });

  it('等待回复时展示起草提示且拦截并发发送，失败消息可点击重发', () => {
    const onSend = jest.fn();
    const onResend = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WhisperView
            {...makeProps({
              draft: '下一条提问',
              pendingReply: true,
              onSend,
              messages: [{ id: 'f1', kind: 'me', showHeader: true, text: '失败条', sendState: 'failed', onResend }],
            })}
          />
        </V2Provider>,
      );
    });
    const input = dom.window.document.querySelector('[data-testid="chat-text-input"]') as HTMLInputElement;
    expect(input.placeholder).toBe('正在等待私聊回复，可先起草');
    const sendBtn = dom.window.document.querySelector('[data-testid="talk-send-btn"]') as HTMLButtonElement;
    act(() => sendBtn.click());
    expect(onSend).not.toHaveBeenCalled();

    const resendBtn = dom.window.document.querySelector('[data-testid="resend-f1"]') as HTMLButtonElement;
    act(() => resendBtn.click());
    expect(onResend).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
