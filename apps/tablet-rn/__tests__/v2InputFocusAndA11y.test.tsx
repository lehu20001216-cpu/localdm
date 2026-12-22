import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2CodeInput, V2TextInput } from '../src/v2/kit';
import { V2Provider, resolveV2Colors } from '../src/v2/theme';
import { CluesView, type CluesViewProps } from '../src/v2/CluesView';
import { ChatCore, type ChatCoreProps } from '../src/v2-pages/ChatCore';
import { ConnectView } from '../src/v2-pages/ConnectView';
import {
  PASSCODE_MAX_LENGTH,
  SecretSubmissionOverlay,
  type SecretSubmissionProps,
} from '../src/v2-pages/SecretSubmissionOverlay';
import { Clues, type CluesProps } from '../src/v3/Clues';
import { MARK } from '../src/v3/theme';

let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';
let mockThemePref: 'dark' | 'light' = 'dark';

function mockFlattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>(
      (acc, item) => Object.assign(acc, mockFlattenStyle(item)),
      {},
    );
  }
  if (typeof style === 'object') return { ...(style as Record<string, unknown>) };
  return {};
}

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

jest.mock('@shopify/react-native-skia', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    Canvas: box,
    Group: box,
    Rect: box,
    RoundedRect: box,
    BlurMask: box,
    BackdropFilter: box,
    LinearGradient: box,
    Fill: box,
    Path: box,
    Text: box,
    useFont: () => null,
    Skia: { Path: { Make: () => ({}) } },
    vec: (x: number, y: number) => ({ x, y }),
  };
});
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
  isGlassEffectAPIAvailable: () => false,
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/usePresentedCard', () => ({ usePresentedCard: () => null }));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn().mockResolvedValue(null),
  setPref: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/theme/motion', () => ({ useAppReducedMotion: () => true }));
jest.mock('../src/data/AppStateContext', () => {
  const makeState = () => ({
    showDemoMode: true,
    glassStyle: 'regular',
    themePref: mockThemePref,
    catalog: {
      storyTitle: '测试剧本',
      cards: [
        {
          cardId: 'c1',
          groupName: '书房',
          displayName: '旧日记',
          title: '旧日记',
          summary: '桌上的旧日记',
          sourceOrder: 1,
          isAvailable: true,
          inspected: false,
          hasBack: false,
        },
      ],
      roles: [],
      claimedRoles: new Set(),
      mine: '',
    },
    hasInspectedCard: () => false,
    cardView: () => ({ seen: false, back: false }),
    cardInspectionRevision: 0,
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    markCardInspected: jest.fn(),
    pendingFocusCardId: null,
    clearPendingFocusCard: jest.fn(),
    getCardImageUri: () => null,
    networkImageVersion: 0,
    taskIdentityEpoch: 0,
    connectionStatus: 'connected',
    activePhase: null,
    playerRoleId: 'r1',
  });
  return {
    useAppState: makeState,
    useAppSelector: (selector: (s: ReturnType<typeof makeState>) => unknown) => selector(makeState()),
  };
});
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
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: any) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useDerivedValue: (fn: any) => ({ value: fn() }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withSpring: (v: any) => v,
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (obj: Record<string, unknown>) => obj[mockPlatformOS] ?? obj.default,
    },
    AccessibilityInfo: {
      isReduceTransparencyEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: jest.fn() },
    Modal: ({ children, visible }: any) => (visible ? React.createElement('div', null, children) : null),
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => mockFlattenStyle(s),
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style, accessibilityRole, accessibilityLabel, pointerEvents }: any) =>
      React.createElement(
        'div',
        {
          'data-testid': testID,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'data-pointer-events': pointerEvents,
          'data-style': JSON.stringify(mockFlattenStyle(style)),
        },
        children,
      ),
    Text: ({ children, testID, accessibilityRole, style }: any) =>
      React.createElement(
        'span',
        {
          'data-testid': testID,
          role: accessibilityRole,
          'data-style': JSON.stringify(mockFlattenStyle(style)),
        },
        children,
      ),
    TextInput: React.forwardRef((props: any, ref: any) => {
      const {
        testID,
        value,
        maxLength,
        editable,
        onChangeText,
        onFocus,
        onBlur,
        onCompositionStart,
        onCompositionEnd,
        selection,
        returnKeyType,
        secureTextEntry,
        keyboardType,
        accessibilityLabel,
        style,
      } = props;
      return React.createElement('input', {
        ref,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        maxLength,
        type: secureTextEntry ? 'password' : 'text',
        disabled: editable === false,
        'data-return-key-type': returnKeyType,
        'data-keyboard-type': keyboardType,
        'data-selection': selection ? JSON.stringify(selection) : undefined,
        'data-style': JSON.stringify(mockFlattenStyle(style)),
        onInput: (e: any) => onChangeText?.(e.target.value),
        onFocus: (e: any) => onFocus?.(e),
        onBlur: (e: any) => onBlur?.(e),
        onCompositionStart: (e: any) => onCompositionStart?.(e),
        onCompositionEnd: (e: any) => onCompositionEnd?.(e),
      });
    }),
    Pressable: ({ children, testID, onPress, disabled, accessibilityRole, accessibilityLabel, style }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          role: accessibilityRole ?? 'button',
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          'data-style': JSON.stringify(mockFlattenStyle(typeof style === 'function' ? style({ pressed: false }) : style)),
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    FlatList: ({ data = [], renderItem, keyExtractor, ListEmptyComponent, testID }: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID },
        data.length > 0
          ? data.map((item: any, index: number) =>
              React.createElement(
                React.Fragment,
                { key: keyExtractor ? keyExtractor(item, index) : String(index) },
                renderItem ? renderItem({ item, index }) : null,
              ),
            )
          : (ListEmptyComponent ?? null),
      ),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    useColorScheme: () => mockThemePref,
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = require('react-dom/client');
  return { dom, createRoot };
}

function parseStyle(el: Element | null): Record<string, unknown> {
  if (!el) return {};
  const raw = el.getAttribute('data-style');
  return raw ? JSON.parse(raw) : {};
}

function fireFocus(el: Element) {
  (el as HTMLElement).focus();
}

function fireBlur(el: Element) {
  (el as HTMLElement).blur();
}

function hasButtonAncestor(el: Element | null): boolean {
  let cur = el?.parentElement ?? null;
  while (cur) {
    if (cur.tagName === 'BUTTON' || cur.getAttribute('role') === 'button') return true;
    cur = cur.parentElement;
  }
  return false;
}

beforeEach(() => {
  mockPlatformOS = 'web';
});

describe('V2TextInput & V2CodeInput WCAG 2.2 focus indicators and semantics', () => {
  test('V2TextInput 在 NIGHT 与 DAY 主题下网页聚焦均呈现 >= 3:1 对比度的 2px 实线内缩焦点环，失焦清除，且完整透传 ref 与 IME 回调', () => {
    const night = resolveV2Colors(true);
    const day = resolveV2Colors(false);
    expect(contrastRatio(night.acc, night.bg)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(night.acc, night.pop)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(day.acc, day.bg)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(day.acc, day.pop)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(day.acc, '#ffffff')).toBeGreaterThanOrEqual(3);

    for (const [dark, expectedColor] of [[true, night.acc], [false, day.acc]] as const) {
      const { dom, createRoot } = setupDom();
      const root = createRoot(dom.window.document.getElementById('root'));
      const onFocus = jest.fn();
      const onBlur = jest.fn();
      const onFocusChange = jest.fn();
      const onCompositionStart = jest.fn();
      const onCompositionEnd = jest.fn();
      const ref = React.createRef<any>();

      act(() => {
        root.render(
          <V2Provider dark={dark} glass="regular" reduced>
            <V2TextInput
              ref={ref}
              testID="sample-v2-input"
              value="hello"
              selection={{ start: 2, end: 2 }}
              returnKeyType="send"
              maxLength={120}
              onFocus={onFocus}
              onBlur={onBlur}
              onFocusChange={onFocusChange}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              focusRingRadius={18}
            />
          </V2Provider>,
        );
      });

      const input = dom.window.document.querySelector<HTMLInputElement>('[data-testid="sample-v2-input"]')!;
      expect(ref.current).toBe(input);
      expect(input.getAttribute('data-return-key-type')).toBe('send');
      expect(input.getAttribute('data-selection')).toBe(JSON.stringify({ start: 2, end: 2 }));
      expect(input.maxLength).toBe(120);
      expect(parseStyle(input).outlineStyle).not.toBe('none');

      act(() => fireFocus(input));
      expect(onFocus).toHaveBeenCalledTimes(1);
      expect(onFocusChange).toHaveBeenLastCalledWith(true);
      const focusedStyle = parseStyle(input);
      expect(focusedStyle.outlineStyle).toBe('solid');
      expect(focusedStyle.outlineWidth).toBe(2);
      expect(focusedStyle.outlineOffset).toBe(-2);
      expect(focusedStyle.outlineColor).toBe(expectedColor);
      expect(focusedStyle.borderRadius).toBe(18);

      act(() => {
        input.dispatchEvent(new (globalThis as any).window.Event('compositionstart', { bubbles: true }));
        input.dispatchEvent(new (globalThis as any).window.Event('compositionend', { bubbles: true }));
      });
      expect(onCompositionStart).toHaveBeenCalledTimes(1);
      expect(onCompositionEnd).toHaveBeenCalledTimes(1);

      act(() => fireBlur(input));
      expect(onBlur).toHaveBeenCalledTimes(1);
      expect(onFocusChange).toHaveBeenLastCalledWith(false);
      expect(parseStyle(input).outlineStyle).toBeUndefined();

      act(() => root.unmount());
      dom.window.close();
    }
  });

  test('V2CodeInput 使用非交互 View 容器（不嵌套 button），支持明文与掩码模式，聚焦展示 2px 焦点环并高亮当前格', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const ref = React.createRef<any>();
    const onFocusChange = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced>
          <V2CodeInput
            ref={ref}
            testID="masked-code-box"
            inputTestID="masked-code-input"
            value="12"
            onChangeText={jest.fn()}
            length={4}
            secureTextEntry
            keyboardType="number-pad"
            accessibilityLabel="四位密码"
            onFocusChange={onFocusChange}
          />
        </V2Provider>,
      );
    });

    const box = dom.window.document.querySelector('[data-testid="masked-code-box"]')!;
    const input = dom.window.document.querySelector<HTMLInputElement>('[data-testid="masked-code-input"]')!;
    expect(box.tagName).toBe('DIV');
    expect(box.getAttribute('role')).toBeNull();
    expect(hasButtonAncestor(input)).toBe(false);
    expect(ref.current).toBe(input);
    expect(input.type).toBe('password');
    expect(input.maxLength).toBe(4);
    expect(input.getAttribute('data-keyboard-type')).toBe('number-pad');
    // 掩码模式不输出明文数字
    expect(box.textContent).toBe('');

    act(() => fireFocus(input));
    expect(onFocusChange).toHaveBeenLastCalledWith(true);
    const day = resolveV2Colors(false);
    const boxStyle = parseStyle(box);
    expect(boxStyle.outlineStyle).toBe('solid');
    expect(boxStyle.outlineWidth).toBe(2);
    expect(boxStyle.outlineOffset).toBe(-2);
    expect(boxStyle.outlineColor).toBe(day.acc);

    // 第 2 格（索引 2）为当前待输入格，获得高亮背景与强调底线
    const slots = Array.from(box.children).filter(el => el.tagName === 'DIV');
    expect(slots).toHaveLength(4);
    expect(parseStyle(slots[2]!).borderBottomColor).toBe(day.acc);
    expect(parseStyle(slots[2]!).backgroundColor).toBe(day.soft);

    act(() => fireBlur(input));
    expect(onFocusChange).toHaveBeenLastCalledWith(false);
    expect(parseStyle(box).outlineStyle).toBeUndefined();

    act(() => root.unmount());
    dom.window.close();
  });
});

describe('Migrated screens preserve WCAG 2.2 focus rings, roles, and existing behaviors', () => {
  test('ConnectView: connect-room-code-box 无 button 嵌套，聚焦 connect-room-code-input 显示焦点环并失焦清除', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ConnectView status="not-found" roomCode="12" />
        </V2Provider>,
      );
    });

    const box = dom.window.document.querySelector('[data-testid="connect-room-code-box"]')!;
    const input = dom.window.document.querySelector<HTMLInputElement>('[data-testid="connect-room-code-input"]')!;
    expect(box.tagName).toBe('DIV');
    expect(box.getAttribute('role')).toBeNull();
    expect(hasButtonAncestor(input)).toBe(false);
    expect(input.maxLength).toBe(4);
    expect(input.getAttribute('data-keyboard-type')).toBe('number-pad');

    act(() => fireFocus(input));
    const night = resolveV2Colors(true);
    const focused = parseStyle(box);
    expect(focused.outlineStyle).toBe('solid');
    expect(focused.outlineWidth).toBe(2);
    expect(focused.outlineOffset).toBe(-2);
    expect(focused.outlineColor).toBe(night.acc);

    act(() => fireBlur(input));
    expect(parseStyle(box).outlineStyle).toBeUndefined();

    act(() => root.unmount());
    dom.window.close();
  });

  test('SecretSubmissionOverlay: secret-code 无 button 嵌套，secret-text-input 与 secret-code-input 均展示网页焦点环并保留掩码与 128 字上限', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const baseProps: SecretSubmissionProps = {
      items: [
        { id: 'q-pass', kind: 'Passcode', title: '请输入暗号' },
        { id: 'q-text', kind: 'SecretText', title: '请写下线索推理' },
      ],
      drafts: {},
      selections: {},
      expanded: true,
      submitted: false,
      online: true,
      onToggleExpanded: jest.fn(),
      onChangeDraft: jest.fn(),
      onToggleOption: jest.fn(),
      onSubmit: jest.fn(),
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <SecretSubmissionOverlay {...baseProps} activeIndex={0} />
        </V2Provider>,
      );
    });

    const codeBox = dom.window.document.querySelector('[data-testid="secret-code"]')!;
    const codeInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="secret-code-input"]')!;
    expect(codeBox.tagName).toBe('DIV');
    expect(codeBox.getAttribute('role')).toBeNull();
    expect(hasButtonAncestor(codeInput)).toBe(false);
    expect(codeInput.type).toBe('password');
    expect(codeInput.maxLength).toBe(PASSCODE_MAX_LENGTH);

    act(() => fireFocus(codeInput));
    const night = resolveV2Colors(true);
    expect(parseStyle(codeInput).outlineStyle).toBe('solid');
    expect(parseStyle(codeInput).outlineWidth).toBe(2);
    expect(parseStyle(codeInput).outlineOffset).toBe(-2);
    expect(parseStyle(codeInput).outlineColor).toBe(night.acc);
    act(() => fireBlur(codeInput));
    expect(parseStyle(codeInput).outlineStyle).toBeUndefined();

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced>
          <SecretSubmissionOverlay {...baseProps} activeIndex={1} />
        </V2Provider>,
      );
    });

    const textInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="secret-text-input"]')!;
    const day = resolveV2Colors(false);
    act(() => fireFocus(textInput));
    expect(parseStyle(textInput).outlineStyle).toBe('solid');
    expect(parseStyle(textInput).outlineWidth).toBe(2);
    expect(parseStyle(textInput).outlineOffset).toBe(-2);
    expect(parseStyle(textInput).outlineColor).toBe(day.acc);
    act(() => fireBlur(textInput));
    expect(parseStyle(textInput).outlineStyle).toBeUndefined();

    act(() => root.unmount());
    dom.window.close();
  });

  test('CluesView: v2 cards-search-input 聚焦显示 2px 焦点环、联动边框并保留清空按钮', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: CluesViewProps = {
      frame: {
        seat: { name: '侦探', avatar: null, admin: false },
        fresh: [],
        phase: { number: 1, name: '第一幕' },
        network: 'online',
        onSection: jest.fn(),
        onSeat: jest.fn(),
        onDevices: jest.fn(),
        onPhase: jest.fn(),
        onReconnect: jest.fn(),
        onSettings: jest.fn(),
      },
      clues: [
        {
          id: 'c1',
          group: '书房',
          order: 1,
          opened: false,
          seen: false,
          fresh: false,
          ratio: 0.7,
          backRatio: 0.7,
          hasBack: false,
          showBack: false,
        },
      ],
      groups: [{ key: '书房', paused: false }],
      groupName: g => g,
      image: () => null,
      matches: (clue, q) => !q || clue.group.includes(q),
      layout: 'fan',
      onLayout: jest.fn(),
      onFlip: jest.fn(),
      onToggleSeen: jest.fn(),
      onShown: jest.fn(),
      onViewer: jest.fn(),
      scope: 's1',
      openId: null,
      onOpened: jest.fn(),
      toast: null,
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <CluesView {...props} />
        </V2Provider>,
      );
    });

    const searchInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="cards-search-input"]')!;
    const night = resolveV2Colors(true);
    act(() => fireFocus(searchInput));
    expect(parseStyle(searchInput).outlineStyle).toBe('solid');
    expect(parseStyle(searchInput).outlineWidth).toBe(2);
    expect(parseStyle(searchInput).outlineOffset).toBe(-2);
    expect(parseStyle(searchInput).outlineColor).toBe(night.acc);
    expect(parseStyle(searchInput.parentElement).borderColor).toBe(night.acc);

    act(() => fireBlur(searchInput));
    expect(parseStyle(searchInput).outlineStyle).toBeUndefined();
    expect(parseStyle(searchInput.parentElement).borderColor).toBe(night.ink3);

    act(() => root.unmount());
    dom.window.close();
  });

  test('ChatCore: chat-text-input 聚焦显示 2px 内缩焦点环并保留 returnKeyType 与 IME 组合事件', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: ChatCoreProps = {
      section: 'talk',
      frame: {
        seat: { name: '侦探', avatar: null, admin: false },
        fresh: [],
        phase: { number: 1, name: '第一幕' },
        network: 'online',
        onSection: jest.fn(),
        onSeat: jest.fn(),
        onDevices: jest.fn(),
        onPhase: jest.fn(),
        onReconnect: jest.fn(),
        onSettings: jest.fn(),
      },
      isAdmin: false,
      hostBusy: false,
      playback: 'idle',
      onTogglePlayback: jest.fn(),
      onStopPlayback: jest.fn(),
      messages: [],
      roles: [],
      hostAvatar: { kind: 'initials', name: '主持' },
      meAvatar: { kind: 'initials', name: '侦探' },
      availableCards: [],
      groupName: g => g,
      clueImage: () => null,
      draft: '',
      onDraftChange: jest.fn(),
      attachedCardIds: [],
      onAttachCardsChange: jest.fn(),
      onSend: jest.fn(),
      voiceState: 'idle',
      onMicPress: jest.fn(),
      onFlipClue: jest.fn(),
      onToggleClueSeen: jest.fn(),
      onClueShown: jest.fn(),
      online: true,
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ChatCore {...props} />
        </V2Provider>,
      );
    });

    const chatInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="chat-text-input"]')!;
    expect(chatInput.getAttribute('data-return-key-type')).toBe('send');
    expect(parseStyle(chatInput).outlineStyle).not.toBe('none');

    act(() => fireFocus(chatInput));
    const night = resolveV2Colors(true);
    const focused = parseStyle(chatInput);
    expect(focused.outlineStyle).toBe('solid');
    expect(focused.outlineWidth).toBe(2);
    expect(focused.outlineOffset).toBe(-2);
    expect(focused.outlineColor).toBe(night.acc);

    act(() => fireBlur(chatInput));
    expect(parseStyle(chatInput).outlineStyle).toBeUndefined();

    act(() => root.unmount());
    dom.window.close();
  });

  test('v3 Clues: find-input 聚焦时高亮外层搜索框边框并保留收起按钮，失焦还原', () => {
    const { dom, createRoot } = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: CluesProps = {
      frame: {
        onSection: () => {},
        fresh: [],
        seat: { name: '林疏桐', avatar: null, admin: false },
        onSeat: () => {},
        onDevices: () => {},
        phase: { number: 1, name: '第一轮搜证' },
        onPhase: () => {},
        network: 'online',
        onReconnect: () => {},
        onSettings: () => {},
      },
      clues: [
        {
          id: 'c1',
          group: '书房',
          order: 1,
          ratio: 0.71,
          backRatio: 0.71,
          hasBack: true,
          showBack: false,
          opened: true,
          seen: false,
          fresh: false,
        },
      ],
      groups: [{ key: '书房', paused: false }],
      groupName: (k) => k,
      image: () => null,
      matches: () => true,
      layout: 'fan',
      onLayout: () => {},
      onFlip: () => {},
      onSeen: () => {},
      onShown: () => {},
    };

    act(() => {
      root.render(
        <V2Provider dark glass="solid" reduced>
          <Clues {...props} />
        </V2Provider>,
      );
    });

    const findBtn = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="clues-find"]')!;
    act(() => findBtn.click());

    const searchInput = dom.window.document.querySelector<HTMLInputElement>('[data-testid="find-input"]')!;
    expect(searchInput).not.toBeNull();
    const fieldBox = searchInput.parentElement!;

    act(() => fireFocus(searchInput));
    expect(parseStyle(fieldBox).borderColor).toBe(MARK);
    expect(dom.window.document.querySelector('[data-testid="find-close"]')).not.toBeNull();

    act(() => fireBlur(searchInput));
    expect(parseStyle(fieldBox).borderColor).not.toBe(MARK);

    act(() => root.unmount());
    dom.window.close();
  });
});
