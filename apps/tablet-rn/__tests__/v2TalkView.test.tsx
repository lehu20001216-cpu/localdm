import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import * as mentionsModule from '../src/data/mentions';
import * as clueIndexModule from '../src/utils/clueIndex';
import { V2Provider } from '../src/v2/theme';
import { ChatCore } from '../src/v2-pages/ChatCore';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';

let latestOnChangeText: ((v: string) => void) | undefined;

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
    Pressable: ({ children, testID, onPress, onLongPress, onPressIn, onPressOut, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onContextMenu: (e: any) => {
            e?.preventDefault?.();
            if (!disabled) onLongPress?.();
          },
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
    TextInput: React.forwardRef(({ value, onChangeText, placeholder, editable = true, testID, accessibilityLabel }: any, ref: any) => {
      latestOnChangeText = onChangeText;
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

  it('底部胶囊直接显示裸提示图标；无节点时隐藏，忙碌时禁用', () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const root = createRoot(dom.window.document.getElementById('root')!);

    // 无提示议题时隐藏裸图标
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView {...makeProps({ hintTopics: [], hintTopicStates: [] })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="talk-hint-btn"]')).toBeNull();

    // 有提示议题时直接出现在底部胶囊内（无需点开 + 菜单）
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              hintTopicStates: [
                { topicLabel: '动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
              hostBusy: false,
            })}
          />
        </V2Provider>,
      );
    });
    const hintBtn = dom.window.document.querySelector('[data-testid="talk-hint-btn"]') as HTMLButtonElement;
    expect(hintBtn).not.toBeNull();
    expect(hintBtn.disabled).toBe(false);

    // 主持忙碌时禁用
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              hintTopicStates: [
                { topicLabel: '动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
              hostBusy: true,
            })}
          />
        </V2Provider>,
      );
    });
    const busyHintBtn = dom.window.document.querySelector('[data-testid="talk-hint-btn"]') as HTMLButtonElement;
    expect(busyHintBtn).not.toBeNull();
    expect(busyHintBtn.disabled).toBe(true);

    act(() => root.unmount());
  });

  it('仅 1 个议题且已给过提示时也弹选题层展示档位；已耗尽行置灰禁用不触发请求', () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const root = createRoot(dom.window.document.getElementById('root')!);
    const onRequestHint = jest.fn();

    // 单议题且 hintLevelGiven > 0 -> 先弹对话层确认档位
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              onRequestHint,
              hintTopicStates: [
                { topicLabel: '作案动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-hint-btn"]') as HTMLButtonElement).click();
    });
    expect(onRequestHint).not.toHaveBeenCalled();
    const singleDialog = dom.window.document.querySelector('[data-testid="talk-hint-dialog"]');
    expect(singleDialog).not.toBeNull();
    expect(singleDialog?.querySelector('[data-testid="hint-topic-0-dot-0-filled"]')).not.toBeNull();
    expect(singleDialog?.querySelector('[data-testid="hint-topic-0-dot-1-open"]')).not.toBeNull();
    expect(singleDialog?.querySelector('[data-testid="hint-topic-0-dot-2-open"]')).not.toBeNull();

    // 多议题含已耗尽项：已耗尽项展示全部实心点、置灰禁用且点击不触发请求
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              onRequestHint,
              hintTopicStates: [
                { topicLabel: '作案动机', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
                { topicLabel: '凶器去向', hintLevelGiven: 2, maxHintLevel: 2, isExhausted: true, isSolved: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    const exhaustedRow = dom.window.document.querySelector('[data-testid="hint-topic-1"]') as HTMLButtonElement;
    expect(exhaustedRow.disabled).toBe(true);
    expect(dom.window.document.querySelector('[data-testid="hint-topic-status-1"]')?.textContent).toBe('已用完');
    expect(dom.window.document.querySelector('[data-testid="hint-topic-1-dot-0-filled"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="hint-topic-1-dot-1-filled"]')).not.toBeNull();
    act(() => {
      exhaustedRow.click();
    });
    expect(onRequestHint).not.toHaveBeenCalled();

    // 点击未耗尽项触发请求并关闭弹窗
    const activeRow = dom.window.document.querySelector('[data-testid="hint-topic-0"]') as HTMLButtonElement;
    act(() => {
      activeRow.click();
    });
    expect(onRequestHint).toHaveBeenCalledWith('作案动机');
    expect(dom.window.document.querySelector('[data-testid="talk-hint-dialog"]')).toBeNull();

    act(() => root.unmount());
  });

  it('选题层打开期间阶段切换导致不可弹窗后，再恢复可弹窗时不会自动重新弹出', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root')!);

    // 1. 多议题阶段打开选题层
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              hintTopicStates: [
                { topicLabel: '作案动机', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
                { topicLabel: '凶器去向', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-hint-btn"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="talk-hint-dialog"]')).not.toBeNull();

    // 2. 阶段推进到单个未提示议题（shouldOpenDialog 变为 false）
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              hintTopicStates: [
                { topicLabel: '新线索', hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="talk-hint-dialog"]')).toBeNull();

    // 3. 之后该议题给出第 1 档提示（shouldOpenDialog 再次变为 true），弹窗应保持关闭不自动弹出
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView
            {...makeProps({
              hintTopicStates: [
                { topicLabel: '新线索', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="talk-hint-dialog"]')).toBeNull();

    // 4. 玩家主动点击提示按钮后仍可正常打开
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-hint-btn"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="talk-hint-dialog"]')).not.toBeNull();

    act(() => root.unmount());
  });

  it.each(['talk', 'whisper'] as const)(
    'ChatCore (%s) 连续输入 10 次按键时不触发已渲染消息的线索/提及重解析，且长按头像仍基于最新草稿插入提及',
    (section) => {
      const dom = setupDom();
      const root = createRoot(dom.window.document.getElementById('root')!);
      const clueMentionsSpy = jest.spyOn(clueIndexModule, 'clueMentions');
      const splitMentionsSpy = jest.spyOn(mentionsModule, 'splitMentions');

      const clueIndexCards = [
        { cardId: 'c1', displayName: '书房记事', groupName: '警方卷宗', sourceOrder: 1, isAvailable: true, hasBack: false },
        { cardId: 'c2', displayName: '窗台水迹', groupName: '警方卷宗', sourceOrder: 2, isAvailable: true, hasBack: false },
      ];
      const baseProps = makeProps({
        clueIndexCards,
        messages: Array.from({ length: 16 }, (_, i) =>
          i % 2 === 0
            ? {
                id: `h-${i}`,
                kind: 'host' as const,
                text: `第 ${i + 1} 条主持播报，请看警方卷宗1和警方卷宗2的细节。`,
                showHeader: true,
                isLatest: i === 14,
              }
            : {
                id: `p-${i}`,
                kind: 'peer' as const,
                speakerId: 'r3',
                speakerName: '酒井艺',
                avatar: { kind: 'initials' as const, name: '酒井艺' },
                showHeader: true,
                text: `@酒井艺 第 ${i + 1} 条讨论发言`,
              },
        ),
      });

      let latestDraft = '';
      function Harness() {
        const [draft, setDraft] = React.useState('');
        latestDraft = draft;
        return (
          <V2Provider dark glass="regular" reduced>
            <ChatCore
              {...baseProps}
              section={section}
              draft={draft}
              onDraftChange={setDraft}
            />
          </V2Provider>
        );
      }

      try {
        act(() => {
          root.render(<Harness />);
        });

        // Initial render parses host clue mentions and peer @mentions.
        expect(clueMentionsSpy).toHaveBeenCalled();
        expect(splitMentionsSpy).toHaveBeenCalled();

        clueMentionsSpy.mockClear();
        splitMentionsSpy.mockClear();

        for (let i = 1; i <= 10; i++) {
          act(() => {
            latestOnChangeText?.('连续输入测试字符十次'.slice(0, i));
          });
        }

        expect(latestDraft).toBe('连续输入测试字符十次');
        expect(clueMentionsSpy).toHaveBeenCalledTimes(0);
        expect(splitMentionsSpy).toHaveBeenCalledTimes(0);

        // Long-pressing a peer avatar after typing still appends @mention to the latest draft.
        const peerAvatar = dom.window.document.querySelector('[aria-label="酒井艺，长按提及"]') as HTMLButtonElement | null;
        if (section === 'talk') {
          expect(peerAvatar).not.toBeNull();
          act(() => {
            peerAvatar!.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          });
          expect(latestDraft).toBe('连续输入测试字符十次 @酒井艺 ');
        }
      } finally {
        clueMentionsSpy.mockRestore();
        splitMentionsSpy.mockRestore();
        act(() => root.unmount());
      }
    },
  );
});
