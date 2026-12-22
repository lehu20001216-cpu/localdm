import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { ReadingSettingsModal } from '../src/v2-pages/ReadingSettingsModal';
import { ReaderPage, type ReaderPageProps } from '../src/v3/ReaderPage';

const { createRoot } = require('react-dom/client');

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
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
    Svg: box,
    G: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    LinearGradient: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => new Proxy({}, { get: () => () => chain() });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      LongPress: chain,
      Simultaneous: () => chain(),
      Race: () => chain(),
      Exclusive: () => chain(),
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
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: (f: any) => f, in: (f: any) => f, cubic: (x: number) => x, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) =>
      React.useRef({
        value: v,
        modify(fn: (cur: any) => any) {
          this.value = fn(this.value);
        },
      }).current,
    useDerivedValue: (fn: any) => ({ value: typeof fn === 'function' ? fn() : undefined }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    cancelAnimation: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    Dimensions: { get: () => ({ width: 1194, height: 834 }), addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    TextInput: ({ testID, value, onChangeText }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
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
        ref.current = { scrollTo: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    FlatList: React.forwardRef((props: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollToIndex: () => {}, scrollToOffset: () => {} };
      return React.createElement(
        'div',
        { 'data-testid': props.testID },
        (props.data ?? []).map((item: any, index: number) =>
          React.createElement(
            React.Fragment,
            { key: props.keyExtractor ? props.keyExtractor(item, index) : String(index) },
            props.renderItem({ item, index }),
          ),
        ),
      );
    }),
    Image: { resolveAssetSource: () => null },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

const ROLE_LEAVES = [
  { num: 0, source: null },
  { num: 1, source: null },
  { num: 2, source: null, annotated: true },
  { num: 3, source: null, annotated: true },
  { num: 4, source: null },
  { num: 5, source: null },
];

function makeProps(overrides: Partial<ReaderPageProps> = {}): ReaderPageProps {
  return {
    kind: 'role',
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '小野可可', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 15, name: '补充调查' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    leaves: ROLE_LEAVES,
    index: 1,
    onIndex: jest.fn(),
    opened: 3,
    two: false,
    tone: 'orig',
    swap: false,
    tapToFlip: true,
    trim: false,
    ratio: 0.707,
    onOpen: jest.fn(),
    onBookmark: jest.fn(),
    ink: { still: () => null, canvas: () => null },
    jump: { open: false, onOpen: jest.fn() },
    pen: {
      on: false,
      onToggle: jest.fn(),
      kind: 'pen',
      color: 'ink',
      width: 0.45,
      finger: false,
      onKind: jest.fn(),
      onColor: jest.fn(),
      onWidth: jest.fn(),
      onFinger: jest.fn(),
    },
    ...overrides,
  };
}

describe('v3 ReaderPage & ReadingSettingsModal', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('角色本第 4 页未按满不拆封、按满后回调；跳页网格限制跳到未到顺序页且按有批注筛选', () => {
    const dom = setupDom();
    const onOpen = jest.fn();
    const onIndex = jest.fn();
    const onJump = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage {...makeProps({ index: 4, opened: 3, onOpen, onIndex })} />
        </V2Provider>,
      );
    });

    const sealBtn = dom.window.document.querySelector('[data-testid="seal-one"]') as HTMLButtonElement;
    expect(sealBtn).not.toBeNull();
    // 短按不触发拆封
    act(() => {
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(100);
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onOpen).not.toHaveBeenCalled();

    // 按满后触发拆封第 4 页
    act(() => {
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(1100);
    });
    expect(onOpen).toHaveBeenCalledWith(4);

    // 打开跳页网格：封面和第 4 页可用，点第 5 页被夹紧到第 4 页；按有批注筛选仅展示 2/3 页
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage {...makeProps({ index: 1, opened: 3, onIndex, jump: { open: true, onOpen: onJump } })} />
        </V2Provider>,
      );
    });
    const coverCell = dom.window.document.querySelector('[data-testid="jump-0"]') as HTMLButtonElement;
    const cell4 = dom.window.document.querySelector('[data-testid="jump-4"]') as HTMLButtonElement;
    const cell5 = dom.window.document.querySelector('[data-testid="jump-5"]') as HTMLButtonElement;
    expect(coverCell).not.toBeNull();
    expect(cell4).not.toBeNull();
    expect(cell5).not.toBeNull();
    expect(cell5.getAttribute('aria-label')).toContain('还没拆');
    act(() => cell5.click());
    expect(onIndex).toHaveBeenLastCalledWith(4);

    const filterInk = dom.window.document.querySelector('[data-testid="jump-filter-ink"]') as HTMLButtonElement;
    expect(filterInk).not.toBeNull();
    act(() => filterInk.click());
    expect(dom.window.document.querySelector('[data-testid="jump-2"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="jump-3"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="jump-1"]')).toBeNull();

    act(() => root.unmount());
  });

  it('v3 PenBar 切换画笔、颜色、粗细并回传回调', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onColor = jest.fn();
    const onKind = jest.fn();
    const onWidth = jest.fn();
    const base = makeProps();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage
            {...base}
            pen={{ ...base.pen, on: true, onColor, onKind, onWidth }}
          />
        </V2Provider>,
      );
    });

    const penBar = dom.window.document.querySelector('[data-testid="pen-bar"]');
    expect(penBar).not.toBeNull();
    act(() => {
      (dom.window.document.querySelector('[data-testid="pen-hl"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="pen-color-red"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="pen-width-2"]') as HTMLButtonElement).click();
    });
    expect(onKind).toHaveBeenCalledWith('hl');
    expect(onColor).toHaveBeenCalledWith('red');
    expect(onWidth).toHaveBeenCalledWith(0.85);

    act(() => root.unmount());
  });

  it('ReadingSettingsModal（v3 Settings）支持切双页、翻页方式、纸张色并点空白关闭', () => {
    const dom = setupDom();
    const onChangeTwo = jest.fn();
    const onChangeTurn = jest.fn();
    const onChangePaperTone = jest.fn();
    const onClose = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReadingSettingsModal
            visible
            layout="orig"
            onChangeLayout={jest.fn()}
            two={false}
            onChangeTwo={onChangeTwo}
            turn="swap"
            onChangeTurn={onChangeTurn}
            themeMode="night"
            onChangeThemeMode={jest.fn()}
            paperTone="soft"
            onChangePaperTone={onChangePaperTone}
            flipMode="swipe"
            onChangeFlipMode={jest.fn()}
            glass="regular"
            onChangeGlass={jest.fn()}
            onClose={onClose}
          />
        </V2Provider>,
      );
    });

    act(() => {
      (dom.window.document.querySelector('[data-testid="set-pages-two"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="set-turn-book"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="set-tone-night"]') as HTMLButtonElement).click();
    });
    expect(onChangeTwo).toHaveBeenCalledWith(true);
    expect(onChangeTurn).toHaveBeenCalledWith('book');
    expect(onChangePaperTone).toHaveBeenCalledWith('night');

    const closeBtn = dom.window.document.querySelector('[aria-label="关闭"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    act(() => closeBtn.click());
    expect(onClose).toHaveBeenCalled();

    act(() => root.unmount());
  });
});
