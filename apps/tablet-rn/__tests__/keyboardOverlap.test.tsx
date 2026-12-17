import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';
import { SecretSubmissionOverlay, type SecretSubmissionProps } from '../src/v2-pages/SecretSubmissionOverlay';

const { createRoot } = require('react-dom/client');

const mockKeyboardInset = { value: 0 };
let mockSafeAreaBottom = 20;
let mockDimensions = { width: 1194, height: 834 };
let mockSwipeOnEnd: ((e: { translationX: number }) => void) | null = null;
let mockChatScrollProps: Record<string, any> | null = null;

function mockFlattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce((acc, item) => ({ ...acc, ...mockFlattenStyle(item) }), {});
  }
  return typeof style === 'object' ? style : {};
}

function mockSerializeStyle(style: any): string {
  return JSON.stringify(mockFlattenStyle(style));
}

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
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => mockKeyboardInset,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: mockSafeAreaBottom, left: 0 }),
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
  const React = require('react');
  const chain = (): any => {
    const api: any = {
      enabled: () => api,
      activeOffsetX: () => api,
      failOffsetY: () => api,
      maxPointers: () => api,
      minDistance: () => api,
      maxDuration: () => api,
      maxDistance: () => api,
      onTouchesDown: () => api,
      onStart: () => api,
      onUpdate: () => api,
      onEnd: (fn: (e: { translationX: number }) => void) => {
        mockSwipeOnEnd = fn;
        return api;
      },
      onFinalize: () => api,
    };
    return api;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', { 'data-gesture-detector': 'true' }, children),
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
  const AnimatedView = ({
    children,
    testID,
    pointerEvents,
    style,
  }: {
    children?: React.ReactNode;
    testID?: string;
    pointerEvents?: string;
    style?: any;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': testID,
        'data-pointer-events': pointerEvents,
        'data-rn-style': mockSerializeStyle(style),
      },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (updater: () => Record<string, any>) => updater(),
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
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({
      children,
      testID,
      pointerEvents,
      style,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      testID?: string;
      pointerEvents?: string;
      style?: any;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        'div',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'data-pointer-events': pointerEvents,
          'data-rn-style': mockSerializeStyle(style),
        },
        children,
      ),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel, style }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          'data-rn-style': typeof style === 'function' ? undefined : mockSerializeStyle(style),
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef((props: any, ref: any) => {
      const { children, testID, keyboardShouldPersistTaps, style, contentContainerStyle } = props;
      if (testID === 'chat-scroll-list') mockChatScrollProps = props;
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: jest.fn(), scrollTo: jest.fn() };
      }
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'data-keyboard-taps': keyboardShouldPersistTaps,
          'data-rn-style': mockSerializeStyle(style),
          'data-rn-content-style': mockSerializeStyle(contentContainerStyle),
        },
        children,
      );
    }),
    TextInput: React.forwardRef(({ value, placeholder, editable = true, testID, accessibilityLabel, onChangeText }: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { focus: jest.fn() };
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        placeholder,
        disabled: !editable,
        onChange: (e: any) => onChangeText?.(e.target.value),
      });
    }),
    ActivityIndicator: () => null,
    useWindowDimensions: () => mockDimensions,
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

function readRnStyle(el: Element | null): Record<string, any> {
  if (!el) return {};
  const raw = el.getAttribute('data-rn-style');
  return raw ? JSON.parse(raw) : {};
}

function makeTalkProps(overrides: Partial<TalkViewProps> = {}): TalkViewProps {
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

function makeSecretProps(overrides: Partial<SecretSubmissionProps> = {}): SecretSubmissionProps {
  return {
    items: [
      { id: 'q1', kind: 'SecretText', title: '你认为凶手是谁？' },
      { id: 'q2', kind: 'Passcode', title: '请输入四位保险箱密码' },
    ],
    drafts: {},
    selections: {},
    expanded: true,
    submitted: false,
    online: true,
    error: '密码校验失败，请重试',
    onToggleExpanded: jest.fn(),
    onChangeDraft: jest.fn(),
    onToggleOption: jest.fn(),
    onSubmit: jest.fn(),
    ...overrides,
  };
}

describe('Tablet software keyboard inset avoidance', () => {
  beforeEach(() => {
    mockKeyboardInset.value = 0;
    mockSafeAreaBottom = 20;
    mockDimensions = { width: 1194, height: 834 };
    mockSwipeOnEnd = null;
    mockChatScrollProps = null;
  });

  it('ChatCore lifts composer and all five overlays inside one shared box-none dock and keeps resting offsets exact', () => {
    const onDraftChange = jest.fn();
    const onDismissTip = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    const renderView = () => {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <TalkView
              {...makeTalkProps({
                draft: '@',
                hostBusy: true,
                tip: '草稿已保留',
                onDraftChange,
                onDismissTip,
              })}
            />
          </V2Provider>,
        );
      });
    };

    renderView();

    // Scroll away from latest so chat-back-latest mounts
    act(() => {
      mockChatScrollProps?.onScroll({
        nativeEvent: {
          contentOffset: { y: 0 },
          contentSize: { height: 1200 },
          layoutMeasurement: { height: 400 },
        },
      });
    });

    // Open plus menu
    const moreBtn = dom.window.document.querySelector('[data-testid="talk-more-btn"]') as HTMLButtonElement;
    act(() => moreBtn.click());

    const dock = dom.window.document.querySelector('[data-testid="chat-bottom-dock"]')!;
    const listFrame = dom.window.document.querySelector('[data-testid="chat-list-frame"]')!;
    expect(dock).toBeTruthy();
    expect(listFrame).toBeTruthy();
    expect(dock.getAttribute('data-pointer-events')).toBe('box-none');
    // Keyboard closed: V2Provider sets db = Math.max(0, safe.bottom - 8) = 12, so dock bottom = 72 + 12 = 84, list bottom = 208 + 12 = 220
    expect(readRnStyle(dock)).toMatchObject({
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 84,
      zIndex: 30,
    });
    expect(readRnStyle(listFrame)).toMatchObject({
      position: 'absolute',
      bottom: 220,
    });

    // Verify all five overlays and the composer live inside the shared dock with exact relative bottom offsets
    const backLatestBtn = dom.window.document.querySelector('[data-testid="chat-back-latest"]')!;
    const mentionBar = dom.window.document.querySelector('[data-testid="talk-mention-bar"]')!;
    const attachBtn = dom.window.document.querySelector('[data-testid="talk-attach-btn"]')!;
    const statusBusy = dom.window.document.querySelector('[aria-label="正在回应"]')!;
    const toastBtn = dom.window.document.querySelector('[aria-label="关闭提示：草稿已保留"]')!;
    const composerInput = dom.window.document.querySelector('[data-testid="chat-text-input"]')!;

    expect(dock.contains(backLatestBtn)).toBe(true);
    expect(dock.contains(mentionBar)).toBe(true);
    expect(dock.contains(attachBtn)).toBe(true);
    expect(dock.contains(statusBusy)).toBe(true);
    expect(dock.contains(toastBtn)).toBe(true);
    expect(dock.contains(composerInput)).toBe(true);

    // Check relative bottom offsets inside dock: 78, 78, 74, 74, 144, 0
    expect(readRnStyle(backLatestBtn.parentElement)).toMatchObject({ bottom: 78 });
    expect(readRnStyle(mentionBar)).toMatchObject({ bottom: 74 });
    expect(readRnStyle(attachBtn.parentElement)).toMatchObject({ bottom: 74 });
    // statusBar wrapper is the ancestor with zIndex 21
    const nbWrap = Array.from(dock.children).find(el => el.contains(statusBusy))!;
    expect(readRnStyle(nbWrap)).toMatchObject({ bottom: 78 });
    // Toast wrapper is the ancestor with zIndex 70
    const toastRow = Array.from(dock.children).find(el => el.contains(toastBtn))!;
    expect(readRnStyle(toastRow)).toMatchObject({ bottom: 144 });
    // Composer wrapper has bottom: 0
    const ipWrap = Array.from(dock.children).find(el => el.contains(composerInput))!;
    expect(readRnStyle(ipWrap)).toMatchObject({ bottom: 0 });

    // plusMenu dismiss backdrop is rendered outside the dock at lower zIndex
    const backdrop = dom.window.document.querySelector('[data-testid="talk-plus-backdrop"]') as HTMLButtonElement;
    expect(backdrop).toBeTruthy();
    expect(dock.contains(backdrop)).toBe(false);
    expect(readRnStyle(backdrop).zIndex).toBeLessThan(readRnStyle(dock).zIndex);

    // Open keyboard (360px): dock lifts to 360 + 12 = 372, list bottom lifts to 360 + 148 = 508
    mockKeyboardInset.value = 360;
    renderView();
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="chat-bottom-dock"]'))).toMatchObject({
      bottom: 372,
    });
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="chat-list-frame"]'))).toMatchObject({
      bottom: 508,
    });

    // Interactions while keyboard is open: mention pick, toast dismiss, backdrop dismiss
    act(() => {
      (dom.window.document.querySelector('[data-testid="mention-item-host"]') as HTMLButtonElement).click();
    });
    expect(onDraftChange).toHaveBeenCalledWith('@主持人 ');

    act(() => {
      (dom.window.document.querySelector('[aria-label="关闭提示：草稿已保留"]') as HTMLButtonElement).click();
    });
    expect(onDismissTip).toHaveBeenCalledTimes(1);

    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-plus-backdrop"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="talk-attach-btn"]')).toBeNull();

    // Closing keyboard returns dock to 72 + db = 84 and list frame to 208 + db = 220
    mockKeyboardInset.value = 0;
    renderView();
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="chat-bottom-dock"]'))).toMatchObject({
      bottom: 84,
    });
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="chat-list-frame"]'))).toMatchObject({
      bottom: 220,
    });

    act(() => root.unmount());
  });

  it.each([
    { label: 'landscape', width: 1194, height: 834 },
    { label: 'portrait', width: 834, height: 1194 },
  ])('SecretSubmissionOverlay pads by keyboardInset and scrolls with handled taps in $label', ({ width, height }) => {
    mockDimensions = { width, height };
    const onSubmit = jest.fn();
    const onToggleExpanded = jest.fn();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    const renderOverlay = (overrides: Partial<SecretSubmissionProps> = {}) => {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <SecretSubmissionOverlay {...makeSecretProps({ onSubmit, onToggleExpanded, ...overrides })} />
          </V2Provider>,
        );
      });
    };

    // Resting state (keyboard closed): paddingBottom = db (12)
    renderOverlay({ drafts: { q1: '管家', q2: '1234' } });
    const avoid = dom.window.document.querySelector('[data-testid="secret-keyboard-avoid"]')!;
    const scroll = dom.window.document.querySelector('[data-testid="secret-scroll"]')!;
    const scrollStyle = readRnStyle(scroll);
    expect(avoid.getAttribute('data-pointer-events')).toBe('box-none');
    expect(readRnStyle(avoid)).toMatchObject({
      alignItems: 'center',
      justifyContent: 'center',
      paddingBottom: 12,
    });
    expect(scrollStyle).toMatchObject({
      flexGrow: 0,
      flexShrink: 1,
      maxHeight: '100%',
    });
    expect(scrollStyle.flex).toBeUndefined();
    expect(scroll.getAttribute('data-keyboard-taps')).toBe('handled');

    // Keyboard open (380px): paddingBottom = 380 + 12 = 392
    mockKeyboardInset.value = 380;
    renderOverlay({ drafts: { q1: '管家', q2: '1234' } });
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="secret-keyboard-avoid"]'))).toMatchObject({
      paddingBottom: 392,
    });

    // Dismiss animation with small keyboardInset when db > 12 never dips below db
    mockSafeAreaBottom = 32; // V2Provider computes db = Math.max(0, 32 - 8) = 24
    mockKeyboardInset.value = 4;
    renderOverlay({ drafts: { q1: '管家', q2: '1234' } });
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="secret-keyboard-avoid"]'))).toMatchObject({
      paddingBottom: 24,
    });
    mockSafeAreaBottom = 20;
    mockKeyboardInset.value = 380;
    renderOverlay({ drafts: { q1: '管家', q2: '1234' } });

    // Text input, error banner, pager, and submit button are all inside the scrollable wrapper
    const textInput = dom.window.document.querySelector('[data-testid="secret-text-input"]')!;
    const errorEl = dom.window.document.querySelector('[data-testid="secret-submit-error"]')!;
    const submitBtn = dom.window.document.querySelector('[data-testid="secret-submit-btn"]') as HTMLButtonElement;
    expect(scroll.contains(textInput)).toBe(true);
    expect(scroll.contains(errorEl)).toBe(true);
    expect(scroll.contains(submitBtn)).toBe(true);

    // Horizontal swipe paging to Passcode question still works while keyboard is open
    expect(mockSwipeOnEnd).toBeTruthy();
    act(() => {
      mockSwipeOnEnd?.({ translationX: -80 });
    });
    const codeInput = dom.window.document.querySelector('[data-testid="secret-code-input"]')!;
    expect(codeInput).toBeTruthy();
    expect(scroll.contains(codeInput)).toBe(true);

    // Submit button remains tappable while keyboard is open
    act(() => {
      (dom.window.document.querySelector('[data-testid="secret-submit-btn"]') as HTMLButtonElement).click();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Tapping BackdropBlur dismiss target calls onToggleExpanded(false)
    const backdropDismiss = dom.window.document.querySelector('[aria-label="收起私密答题"]') as HTMLButtonElement;
    expect(backdropDismiss).toBeTruthy();
    act(() => {
      backdropDismiss.click();
    });
    expect(onToggleExpanded).toHaveBeenCalledWith(false);

    // Closing keyboard returns paddingBottom to resting db (12)
    mockKeyboardInset.value = 0;
    renderOverlay({ drafts: { q1: '管家', q2: '1234' } });
    expect(readRnStyle(dom.window.document.querySelector('[data-testid="secret-keyboard-avoid"]'))).toMatchObject({
      paddingBottom: 12,
    });

    act(() => root.unmount());
  });
});
