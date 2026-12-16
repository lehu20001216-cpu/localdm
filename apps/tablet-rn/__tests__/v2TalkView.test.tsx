import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';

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
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    onTouchesDown: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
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
    Pressable: ({ children, testID, onPress, onPressIn, onPressOut, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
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

function makeProps(overrides: Partial<TalkViewProps> = {}): TalkViewProps {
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
    roles: [{ id: 'r3', name: '酒井艺', avatar: { kind: 'initials', name: '酒井艺' } }],
    messages: [
      { id: 'f1', kind: 'flow', text: '第一轮搜证', latest: true },
      { id: 'h1', kind: 'host', text: '还想再查哪里，现在就说出来。', showHeader: true, isLatest: true, onReplay: jest.fn() },
    ],
    draft: '',
    onDraftChange: jest.fn(),
    attachedCardIds: [],
    availableCards: [
      { id: 'c1', group: '警方卷宗', order: 1, ratio: 0.72, backRatio: 0.72, hasBack: false, showBack: true, opened: true, seen: true, fresh: false },
    ],
    clueImage: () => null,
    groupName: g => g,
    onAttachCardsChange: jest.fn(),
    onSend: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    onRequestHint: jest.fn(),
    secret: null,
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    ...overrides,
  };
}

describe('TalkView 第二版对话页行为校验', () => {
  it('展示规整模型名 GPT 6.2 Sol 且无对号或箭头', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView {...makeProps()} />
        </V2Provider>,
      );
    });
    const text = dom.window.document.body.textContent ?? '';
    expect(text).toContain('GPT 6.2 Sol');
    expect(text).toContain('还想再查哪里，现在就说出来。');
    expect(text).not.toMatch(/[✓✔→←›]/);
    act(() => root.unmount());
  });

  it('按住推进提前松手不触发，按满触发一次', () => {
    jest.useFakeTimers();
    const onConfirm = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              advanceProposal: { phaseName: '指认', holdMs: 850, onConfirm, onDismiss: jest.fn() },
            })}
          />
        </V2Provider>,
      );
    });
    const btn = dom.window.document.querySelector('[data-testid="proposal-confirm-btn"]')!;
    expect(btn).toBeTruthy();
    // 提前松手
    act(() => {
      btn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(300);
      btn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
      jest.advanceTimersByTime(1000);
    });
    expect(onConfirm).not.toHaveBeenCalled();

    // 按满触发
    act(() => {
      btn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(900);
      btn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    jest.useRealTimers();
  });

  it('断线时私密题不能提交并提示保留草稿，失败消息可点击重发', () => {
    const onSubmit = jest.fn();
    const onResend = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              online: false,
              messages: [{ id: 'm1', kind: 'me', showHeader: true, text: '测试', sendState: 'failed', onResend }],
              secret: {
                items: [{ id: 'q1', kind: 'SecretText', title: '密码怎么解？' }],
                drafts: { q1: '草稿内容' },
                selections: {},
                expanded: true,
                submitted: false,
                online: false,
                onToggleExpanded: jest.fn(),
                onChangeDraft: jest.fn(),
                onToggleOption: jest.fn(),
                onSubmit,
              },
            })}
          />
        </V2Provider>,
      );
    });
    const text = dom.window.document.body.textContent ?? '';
    expect(text).toContain('网络连接异常，草稿已保留，请稍后重试');
    expect(text).toContain('没发出去，点击重发');
    const submitBtn = dom.window.document.querySelector('[data-testid="secret-submit-btn"]') as HTMLButtonElement;
    act(() => {
      submitBtn.click();
    });
    expect(onSubmit).not.toHaveBeenCalled();

    const resendBtn = dom.window.document.querySelector('[data-testid="resend-m1"]') as HTMLButtonElement;
    act(() => {
      resendBtn.click();
    });
    expect(onResend).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('空消息列表展示居中提示，空线索抽屉展示空提示并禁用附上按钮', () => {
    const onAttachCardsChange = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              messages: [],
              availableCards: [],
              attachedCardIds: [],
              onAttachCardsChange,
            })}
          />
        </V2Provider>,
      );
    });

    const emptyState = dom.window.document.querySelector('[data-testid="chat-empty-state"]');
    expect(emptyState).not.toBeNull();
    expect(emptyState?.textContent).toContain('还没有对话记录');
    expect(emptyState?.textContent).not.toMatch(/[✓✔→←›]/);

    // 打开更多菜单 -> 附卡抽屉
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-more-btn"]') as HTMLButtonElement).click();
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-attach-btn"]') as HTMLButtonElement).click();
    });

    const sheet = dom.window.document.querySelector('[data-testid="clue-attach-sheet"]');
    expect(sheet).not.toBeNull();
    const pickerEmpty = dom.window.document.querySelector('[data-testid="clue-picker-empty"]');
    expect(pickerEmpty).not.toBeNull();
    expect(pickerEmpty?.textContent).toContain('还没有可附上的线索卡');
    expect(sheet?.textContent).toContain('暂无可附线索');

    const confirmBtn = dom.window.document.querySelector('[data-testid="clue-picker-confirm"]') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    act(() => {
      confirmBtn.click();
    });
    expect(onAttachCardsChange).not.toHaveBeenCalled();

    // 有卡但未选中时同样禁用附上按钮，选中后可确认
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              messages: [],
              attachedCardIds: [],
              onAttachCardsChange,
            })}
          />
        </V2Provider>,
      );
    });
    const confirmWithCards = dom.window.document.querySelector('[data-testid="clue-picker-confirm"]') as HTMLButtonElement;
    expect(confirmWithCards.disabled).toBe(true);

    const cardBtn = dom.window.document.querySelector('[data-testid="clue-attach-sheet"] button[aria-label*="警方卷宗"]') as HTMLButtonElement;
    expect(cardBtn).not.toBeNull();
    act(() => {
      cardBtn.click();
    });
    expect(confirmWithCards.disabled).toBe(false);
    act(() => {
      confirmWithCards.click();
    });
    expect(onAttachCardsChange).toHaveBeenCalledWith(['c1']);

    act(() => root.unmount());
  });
});
