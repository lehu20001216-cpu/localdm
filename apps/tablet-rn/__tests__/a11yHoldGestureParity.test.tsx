import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { HoldButton } from '../src/components/HoldButton';
import { PensBar } from '../src/components/PensBar';
import { ThemeProvider } from '../src/theme/ThemeContext';
import { ClueCompare, ClueZoom } from '../src/v2/ClueZoom';
import { type V2Clue } from '../src/v2/ClueCard';
import { HoldDial } from '../src/v2/kit';
import { V2Provider } from '../src/v2/theme';
import { HoldIconButton, HoldRingInline, HoldUnderlineText, PageDots } from '../src/v2-pages/kitExtra';
import { ReaderView, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

const mockAnnounce = jest.fn();
const mockSharedValues: Array<{ value: any }> = [];
const mockResponderProps = new Map<string, Record<string, any>>();
const mockGestures: Array<{
  type: 'pan' | 'pinch' | 'tap';
  taps?: number;
  onStart?: (...args: any[]) => void;
  onUpdate?: (...args: any[]) => void;
  onEnd?: (...args: any[]) => void;
  onFinalize?: (...args: any[]) => void;
}> = [];
let mockAppStateValue: any = {
  themePref: 'dark',
  stage: 'book',
  sessionId: 's1',
  catalog: { generation: 0 },
  ui: {},
};

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockAppStateValue,
}));
jest.mock('../src/data/useAppSelector', () => ({
  useAppSelector: (selector: (s: any) => unknown) => selector(mockAppStateValue),
}));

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
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { undo: jest.fn(), redo: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', { 'data-svg': '1' }, children);
  const shape = () => React.createElement('div', { 'data-svg-shape': '1' });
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
  const makeGesture = (type: 'pan' | 'pinch' | 'tap') => {
    const record: {
      type: 'pan' | 'pinch' | 'tap';
      taps?: number;
      onStart?: (...args: any[]) => void;
      onUpdate?: (...args: any[]) => void;
      onEnd?: (...args: any[]) => void;
      onFinalize?: (...args: any[]) => void;
    } = { type };
    mockGestures.push(record);
    const api: any = {
      enabled: () => api,
      activeOffsetX: () => api,
      failOffsetY: () => api,
      maxPointers: () => api,
      minDistance: () => api,
      maxDuration: () => api,
      maxDistance: () => api,
      numberOfTaps: (n: number) => { record.taps = n; return api; },
      onTouchesDown: () => api,
      onStart: (cb: any) => { record.onStart = cb; return api; },
      onUpdate: (cb: any) => { record.onUpdate = cb; return api; },
      onEnd: (cb: any) => { record.onEnd = cb; return api; },
      onFinalize: (cb: any) => { record.onFinalize = cb; return api; },
    };
    return api;
  };
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => makeGesture('pan'),
      Pinch: () => makeGesture('pinch'),
      Tap: () => makeGesture('tap'),
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({
    children,
    testID,
    pointerEvents,
  }: {
    children?: React.ReactNode;
    testID?: string;
    pointerEvents?: string;
  }) => React.createElement('div', { 'data-testid': testID, 'data-pointer-events': pointerEvents }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: number) => {
      const ref = React.useRef(null as { value: number } | null);
      if (!ref.current) {
        ref.current = { value: v };
        mockSharedValues.push(ref.current);
      }
      return ref.current;
    },
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (toValue: unknown) => toValue,
    withDelay: (_d: number, v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSpring: (v: unknown) => v,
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
    AppState: {
      addEventListener: () => ({ remove: () => {} }),
    },
    Dimensions: {
      get: () => ({ width: 1024, height: 768 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    useColorScheme: () => 'dark',
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      flatten: (s: unknown) => s,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({
      children,
      testID,
      pointerEvents,
      accessibilityRole,
      accessibilityLabel,
      accessibilityLiveRegion,
      accessibilityValue,
      onStartShouldSetResponder,
      onMoveShouldSetResponder,
      onResponderGrant,
      onResponderMove,
    }: any) => {
      if (testID) {
        mockResponderProps.set(testID, {
          onStartShouldSetResponder,
          onMoveShouldSetResponder,
          onResponderGrant,
          onResponderMove,
        });
      }
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'data-pointer-events': pointerEvents,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-live': accessibilityLiveRegion,
          'aria-valuemin': accessibilityValue?.min,
          'aria-valuemax': accessibilityValue?.max,
          'aria-valuenow': accessibilityValue?.now,
        },
        children,
      );
    },
    Text: ({ children, testID, accessibilityLiveRegion }: any) =>
      React.createElement(
        'span',
        {
          'data-testid': testID,
          'aria-live': accessibilityLiveRegion,
        },
        children,
      ),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    Pressable: ({
      children,
      testID,
      disabled,
      accessibilityRole,
      accessibilityLabel,
      accessibilityHint,
      accessibilityState,
      accessibilityValue,
      onPress,
      onPressIn,
      onPressOut,
      onFocus,
      onBlur,
      onKeyDown,
      onStartShouldSetResponder,
      onMoveShouldSetResponder,
      onResponderGrant,
      onResponderMove,
    }: any) => {
      if (testID) {
        mockResponderProps.set(testID, {
          onStartShouldSetResponder,
          onMoveShouldSetResponder,
          onResponderGrant,
          onResponderMove,
        });
      }
      return React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': testID,
          disabled: Boolean(disabled),
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'aria-description': accessibilityHint,
          'aria-busy': accessibilityState?.busy ? 'true' : 'false',
          'aria-disabled': accessibilityState?.disabled ? 'true' : undefined,
          'aria-valuemin': accessibilityValue?.min,
          'aria-valuemax': accessibilityValue?.max,
          'aria-valuenow': accessibilityValue?.now,
          onClick: disabled ? undefined : onPress,
          onMouseDown: disabled ? undefined : onPressIn,
          onMouseUp: disabled ? undefined : onPressOut,
          onFocus,
          onBlur,
          onKeyDown,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
  };
});

function mount(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });

  return {
    dom,
    container,
    rerender: (next: React.ReactElement) => {
      act(() => {
        root.render(next);
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
    },
  };
}

function dispatchKey(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  mockAnnounce.mockReset();
  mockSharedValues.length = 0;
  mockResponderProps.clear();
  mockGestures.length = 0;
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Hold controls keyboard & single-pointer two-step parity', () => {
  test('HoldDial, HoldRingInline, HoldUnderlineText, and HoldIconButton support Enter/Space two-step confirmation, Escape/blur/timeout cancel, and single-fire touch hold', () => {
    const onDial = jest.fn();
    const onRing = jest.fn();
    const onUnderline = jest.fn();
    const onIcon = jest.fn();

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <HoldDial testID="dial" label="按住认领" holdMs={500} onDone={onDial} />
        <HoldRingInline testID="ring" text="按住推进" holdMs={500} onDone={onRing} />
        <HoldUnderlineText testID="underline" text="退回上一环节" holdMs={500} onDone={onUnderline} />
        <HoldIconButton testID="icon" icon="trash" label="清空笔迹" holdMs={500} onDone={onIcon} />
      </V2Provider>,
    );

    const dial = container.querySelector('[data-testid="dial"]') as HTMLButtonElement;
    const ring = container.querySelector('[data-testid="ring"]') as HTMLButtonElement;
    const underline = container.querySelector('[data-testid="underline"]') as HTMLButtonElement;
    const icon = container.querySelector('[data-testid="icon"]') as HTMLButtonElement;

    // 1) HoldDial: Enter arms, Escape cancels, Enter + Space confirms once
    dispatchKey(dial, 'Enter');
    expect(onDial).not.toHaveBeenCalled();
    expect(dial.getAttribute('aria-label')).toContain('再次确认');
    expect(mockAnnounce).toHaveBeenLastCalledWith(expect.stringContaining('已就绪'));

    dispatchKey(dial, 'Escape');
    expect(dial.getAttribute('aria-label')).toBe('按住认领');
    expect(mockAnnounce).toHaveBeenLastCalledWith(expect.stringContaining('已取消'));

    dispatchKey(dial, 'Enter');
    dispatchKey(dial, ' ');
    expect(onDial).toHaveBeenCalledTimes(1);

    // 2) HoldRingInline: blur cancels armed state; timeout cancels armed state
    act(() => { ring.focus(); ring.click(); });
    expect(onRing).not.toHaveBeenCalled();
    expect(ring.textContent).toContain('再按确认');
    act(() => { ring.blur(); });
    expect(ring.textContent).not.toContain('再按确认');

    act(() => { ring.click(); });
    act(() => { jest.advanceTimersByTime(4000); });
    expect(ring.textContent).not.toContain('再按确认');
    expect(onRing).not.toHaveBeenCalled();

    // Two single-pointer clicks confirm
    act(() => { ring.click(); });
    act(() => { ring.click(); });
    expect(onRing).toHaveBeenCalledTimes(1);

    // 3) HoldUnderlineText: keyboard Space twice confirms
    dispatchKey(underline, ' ');
    expect(onUnderline).not.toHaveBeenCalled();
    dispatchKey(underline, 'Enter');
    expect(onUnderline).toHaveBeenCalledTimes(1);

    // 4) HoldIconButton: timed touch hold completes, followed by trailing click -> fires onDone ONCE
    act(() => { icon.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
    act(() => { jest.advanceTimersByTime(500); });
    act(() => { icon.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true })); });
    act(() => { icon.click(); });
    expect(onIcon).toHaveBeenCalledTimes(1);

    unmount();
  });

  test('Legacy HoldButton supports keyboard/click two-step confirmation, Escape cancel, and guards against double-fire after RAF hold', () => {
    const onComplete = jest.fn();
    const { container, rerender, unmount } = mount(
      <ThemeProvider>
        <HoldButton testID="legacy-hold" label="确认" durationMs={400} onComplete={onComplete} />
      </ThemeProvider>,
    );

    const btn = container.querySelector('[data-testid="legacy-hold"]') as HTMLButtonElement;
    dispatchKey(btn, 'Enter');
    expect(onComplete).not.toHaveBeenCalled();
    expect(btn.textContent).toContain('再按确认');

    dispatchKey(btn, 'Escape');
    expect(btn.textContent).not.toContain('再按确认');

    act(() => { btn.click(); });
    expect(onComplete).not.toHaveBeenCalled();
    act(() => { btn.click(); });
    expect(onComplete).toHaveBeenCalledTimes(1);

    // Mount fresh HoldButton and verify RAF hold + trailing click fires only once
    rerender(
      <ThemeProvider>
        <HoldButton key="raf" testID="legacy-hold" label="确认" durationMs={400} onComplete={onComplete} />
      </ThemeProvider>,
    );
    const rafBtn = container.querySelector('[data-testid="legacy-hold"]') as HTMLButtonElement;
    const pending = new Map<number, FrameRequestCallback>();
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    let id = 0;
    globalThis.requestAnimationFrame = cb => { pending.set(++id, cb); return id; };
    globalThis.cancelAnimationFrame = n => { if (n != null) pending.delete(n); };
    try {
      act(() => { rafBtn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
      act(() => {
        for (const [k, cb] of [...pending]) { pending.delete(k); cb(100); }
      });
      act(() => {
        for (const [k, cb] of [...pending]) { pending.delete(k); cb(600); }
      });
      act(() => { rafBtn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true })); });
      act(() => { rafBtn.click(); });
      expect(onComplete).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }

    unmount();
  });

  test('ReaderView sealed page supports keyboard Enter/Space/Escape and single-pointer two-step unseal without double firing on hold', () => {
    const onUnsealPage = jest.fn();
    const props: ReaderViewProps = {
      frame: {
        seat: { name: '张三', avatar: null, admin: false },
        phase: { number: 1, name: '第一幕' },
        network: 'online',
        fresh: [],
        onSection: jest.fn(),
        onSeat: jest.fn(),
        onPhase: jest.fn(),
        onSettings: jest.fn(),
        onDevices: jest.fn(),
        onReconnect: jest.fn(),
      },
      section: 'book',
      pages: [
        { index: 0, pageNum: 0, isCover: true, source: null },
        { index: 1, pageNum: 1, source: null },
        { index: 2, pageNum: 2, source: null },
      ],
      currentIndex: 2,
      openedPages: 1,
      layout: 'orig',
      onChangeLayout: jest.fn(),
      paperTone: 'orig',
      flipMode: 'swipe',
      penBarOpen: false,
      penTool: 'pen',
      penColor: '#000',
      fingerWriting: false,
      strokesByKey: {},
      canUndo: false,
      canRedo: false,
      unsealHoldMs: 120,
      onChangeIndex: jest.fn(),
      onUnsealPage,
      onTogglePenBar: jest.fn(),
      onChangePenTool: jest.fn(),
      onChangePenColor: jest.fn(),
      onCommitStroke: jest.fn(),
      onEraseAt: jest.fn(),
      onToggleFingerWriting: jest.fn(),
      onUndo: jest.fn(),
      onRedo: jest.fn(),
      onClearPage: jest.fn(),
    };

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <ReaderView {...props} />
      </V2Provider>,
    );

    const seal = container.querySelector('[data-testid="reader-seal-2"]') as HTMLButtonElement;
    expect(seal).not.toBeNull();
    expect(seal.textContent).toContain('长按拆开');

    // Keyboard arm + Escape cancel
    dispatchKey(seal, 'Enter');
    expect(onUnsealPage).not.toHaveBeenCalled();
    expect(seal.textContent).toContain('再次确认拆开');
    dispatchKey(seal, 'Escape');
    expect(seal.textContent).toContain('长按拆开');

    // Keyboard arm + Space confirm
    dispatchKey(seal, ' ');
    dispatchKey(seal, 'Enter');
    expect(onUnsealPage).toHaveBeenCalledTimes(1);
    expect(onUnsealPage).toHaveBeenCalledWith(2);

    // Timed hold + trailing click fires only once more
    act(() => { seal.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })); });
    act(() => { jest.advanceTimersByTime(150); });
    act(() => { seal.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true })); });
    act(() => { seal.click(); });
    expect(onUnsealPage).toHaveBeenCalledTimes(2);

    unmount();
  });
});

describe('PageDots keyboard and single-pointer parity', () => {
  test('PageDots supports ArrowLeft, ArrowRight, Home, End and explicit prev/next buttons', () => {
    const onSelectIndex = jest.fn();
    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <PageDots testID="dots" total={5} current={2} onSelectIndex={onSelectIndex} />
      </V2Provider>,
    );

    const prevBtn = container.querySelector('[data-testid="dots-prev"]') as HTMLButtonElement;
    const nextBtn = container.querySelector('[data-testid="dots-next"]') as HTMLButtonElement;
    const dots = container.querySelector('[data-testid="dots"]') as HTMLButtonElement;

    expect(dots.getAttribute('role')).toBe('adjustable');
    expect(dots.getAttribute('aria-valuenow')).toBe('3');
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);

    act(() => { prevBtn.click(); });
    expect(onSelectIndex).toHaveBeenLastCalledWith(1);

    act(() => { nextBtn.click(); });
    expect(onSelectIndex).toHaveBeenLastCalledWith(3);

    dispatchKey(dots, 'ArrowLeft');
    expect(onSelectIndex).toHaveBeenLastCalledWith(1);

    dispatchKey(dots, 'ArrowRight');
    expect(onSelectIndex).toHaveBeenLastCalledWith(3);

    dispatchKey(dots, 'Home');
    expect(onSelectIndex).toHaveBeenLastCalledWith(0);

    dispatchKey(dots, 'End');
    expect(onSelectIndex).toHaveBeenLastCalledWith(4);

    // Boundary disables prev at 0
    rerender(
      <V2Provider dark glass="regular" reduced>
        <PageDots testID="dots" total={5} current={0} onSelectIndex={onSelectIndex} />
      </V2Provider>,
    );
    expect((container.querySelector('[data-testid="dots-prev"]') as HTMLButtonElement).disabled).toBe(true);
    expect((container.querySelector('[data-testid="dots-next"]') as HTMLButtonElement).disabled).toBe(false);

    unmount();
  });
});

describe('PensBar stroke-width keyboard and stepper parity', () => {
  test('PensBar exposes adjustable slider with ArrowUp/ArrowDown and single-pointer inc/dec buttons across full range', () => {
    let ratio = 0.45;
    const setPenWidthRatio = jest.fn((next: number) => { ratio = next; });
    const renderBar = () => {
      mockAppStateValue = {
        themePref: 'dark',
        stage: 'book',
        sessionId: 's1',
        catalog: { generation: 0 },
        ui: {},
        readerNotes: {
          tool: 'pen',
          penColorKey: 'ink',
          penWidthRatio: ratio,
          setPenWidthRatio,
          selectTool: jest.fn(),
          setPenColorKey: jest.fn(),
          canUndo: () => false,
          canRedo: () => false,
          undoStroke: jest.fn(),
          redoStroke: jest.fn(),
        },
      };
      return (
        <ThemeProvider>
          <PensBar pageNum={1} pageKey="p1" />
        </ThemeProvider>
      );
    };

    const { container, rerender, unmount } = mount(renderBar());
    const slider = () => container.querySelector('[data-testid="pen-width-slider"]') as HTMLButtonElement;
    const inc = () => container.querySelector('[data-testid="pen-width-inc"]') as HTMLButtonElement;
    const dec = () => container.querySelector('[data-testid="pen-width-dec"]') as HTMLButtonElement;

    expect(slider().getAttribute('role')).toBe('adjustable');
    expect(slider().getAttribute('aria-valuenow')).toBe('45');

    // Touch-drag responder handlers must live on the inner View, NOT on Pressable (where usePressability clobbers them on native)
    const pressableResponder = mockResponderProps.get('pen-width-slider');
    expect(pressableResponder?.onStartShouldSetResponder).toBeUndefined();
    expect(pressableResponder?.onMoveShouldSetResponder).toBeUndefined();
    expect(pressableResponder?.onResponderGrant).toBeUndefined();
    expect(pressableResponder?.onResponderMove).toBeUndefined();

    const dragResponder = mockResponderProps.get('pen-width-slider-drag');
    expect(dragResponder?.onStartShouldSetResponder?.()).toBe(true);
    expect(dragResponder?.onMoveShouldSetResponder?.()).toBe(true);
    act(() => {
      dragResponder?.onResponderGrant?.({ nativeEvent: { locationY: 26 } });
    });
    expect(setPenWidthRatio).toHaveBeenLastCalledWith(0.5);
    rerender(renderBar());
    act(() => {
      dragResponder?.onResponderMove?.({ nativeEvent: { locationY: 0 } });
    });
    expect(setPenWidthRatio).toHaveBeenLastCalledWith(1);
    // Restore to 0.45 for keyboard & stepper assertions
    ratio = 0.45;
    rerender(renderBar());

    dispatchKey(slider(), 'ArrowUp');
    expect(setPenWidthRatio).toHaveBeenLastCalledWith(0.6);
    rerender(renderBar());
    expect(slider().getAttribute('aria-valuenow')).toBe('60');

    dispatchKey(slider(), 'ArrowDown');
    expect(setPenWidthRatio).toHaveBeenLastCalledWith(0.45);
    rerender(renderBar());

    // Step to minimum via single-pointer dec button
    for (let i = 0; i < 4; i++) {
      act(() => { dec().click(); });
      rerender(renderBar());
    }
    expect(ratio).toBe(0.1);
    expect(dec().disabled).toBe(true);

    // Step to maximum via single-pointer inc button
    for (let i = 0; i < 8; i++) {
      act(() => { inc().click(); });
      rerender(renderBar());
    }
    expect(ratio).toBe(1);
    expect(inc().disabled).toBe(true);

    unmount();
  });
});

describe('ClueZoom and ClueCompare single-pointer and keyboard parity', () => {
  const album: V2Clue[] = [
    { id: 'c1', group: 'g1', order: 1, ratio: 0.7, backRatio: 0.7, hasBack: true, showBack: false, opened: true, seen: false, fresh: false },
    { id: 'c2', group: 'g1', order: 2, ratio: 0.7, backRatio: 0.7, hasBack: true, showBack: false, opened: true, seen: false, fresh: false },
  ];

  test('ClueZoom keeps bottom bar clickable while zoomed and supports zoom/reset/close buttons and keyboard shortcuts', () => {
    const onStep = jest.fn();
    const onClose = jest.fn();
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <ClueZoom
          album={album}
          index={0}
          from={null}
          total={2}
          positionOf={c => c.order}
          image={() => null}
          groupName={() => '书房'}
          onStep={onStep}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={onClose}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );

    const bar = () => container.querySelector('[data-testid="clue-zoom-bar"]') as HTMLElement;
    const actionsStack = () => bar().firstElementChild as HTMLElement;

    // 补稿第 1 节：去掉放大、缩小、重置、关闭 × 按钮，改用手势/键盘/点空白
    expect(container.querySelector('[data-testid="clue-zoom-in"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-zoom-out"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-zoom-reset"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-zoom-close"]')).toBeNull();
    expect(bar().getAttribute('data-pointer-events')).toBe('box-none');
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('box-none');

    // Keyboard '+' zooms in -> bar remains box-none (never 'none'), inner stack disables pointer hits while zoomed
    dispatchKey(window, '+');
    expect(bar().getAttribute('data-pointer-events')).toBe('box-none');
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('none');

    // Keyboard '0' resets back to 1.0
    dispatchKey(window, '0');
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('box-none');

    // ArrowRight steps to next clue
    dispatchKey(window, 'ArrowRight');
    expect(onStep).toHaveBeenCalledWith(1);

    // Blank tap closes even when zoomed or Escape closes while zoomed
    dispatchKey(window, '+');
    dispatchKey(window, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
  });

  test('ClueZoom rapid zoom-in/zoom-out clicks step cleanly without mid-animation drift', () => {
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ClueZoom
          album={album}
          index={0}
          from={null}
          total={2}
          positionOf={c => c.order}
          image={() => null}
          groupName={() => '书房'}
          onStep={jest.fn()}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={jest.fn()}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );

    const actionsStack = () => (container.querySelector('[data-testid="clue-zoom-bar"]') as HTMLElement).firstElementChild as HTMLElement;

    // 6 rapid '+' keys should step 1.0 -> 1.5 -> 2.0 -> 2.5 -> 3.0 -> 3.5 -> 4.0 (max)
    act(() => {
      for (let i = 0; i < 6; i++) dispatchKey(window, '+');
    });
    expect(mockSharedValues.some(sv => sv.value === 4)).toBe(true);
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('none');

    // One more '+' stays clamped at 4.0
    dispatchKey(window, '+');
    expect(mockSharedValues.some(sv => sv.value === 4.5)).toBe(false);

    // 6 rapid '-' keys should cleanly return to 1.0 (min)
    act(() => {
      for (let i = 0; i < 6; i++) dispatchKey(window, '-');
    });
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('box-none');

    unmount();
  });

  test('ClueZoom closes on Escape shortcut', () => {
    const onClose = jest.fn();
    const { unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <ClueZoom
          album={album}
          index={1}
          from={null}
          total={2}
          positionOf={c => c.order}
          image={() => null}
          groupName={() => '书房'}
          onStep={jest.fn()}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={onClose}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );
    dispatchKey(window, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
  });

  test('ClueCompare supports per-pane zoom/reset buttons, close button, and keyboard shortcuts', () => {
    const onClose = jest.fn();
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced>
        <ClueCompare
          first={album[0]!}
          second={album[1]!}
          image={() => null}
          groupName={() => '书房'}
          onSwap={jest.fn()}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={onClose}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );

    const p0In = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-in"]') as HTMLButtonElement;
    const p0Out = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-out"]') as HTMLButtonElement;
    const p0Reset = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-reset"]') as HTMLButtonElement;
    const p1Out = () => container.querySelector('[data-testid="clue-compare-pane-1-zoom-out"]') as HTMLButtonElement;
    const closeBtn = () => container.querySelector('[data-testid="clue-compare-close"]') as HTMLButtonElement;

    expect(p0Out().disabled).toBe(true);
    expect(p1Out().disabled).toBe(true);

    // Single-pointer zoom on pane 0
    act(() => { p0In().click(); });
    expect(p0Out().disabled).toBe(false);
    act(() => { p0Reset().click(); });
    expect(p0Out().disabled).toBe(true);

    // Keyboard ArrowRight switches to pane 1, '+' zooms pane 1, '0' resets pane 1
    dispatchKey(window, 'ArrowRight');
    dispatchKey(window, '+');
    expect(p1Out().disabled).toBe(false);
    dispatchKey(window, '0');
    expect(p1Out().disabled).toBe(true);

    // Close button & Escape
    act(() => { closeBtn().click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    dispatchKey(window, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(2);

    unmount();
  });

  test('ClueZoom single-tap reset is not overwritten by an unstarted pinch.onFinalize', () => {
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ClueZoom
          album={album}
          index={0}
          from={null}
          total={2}
          positionOf={c => c.order}
          image={() => null}
          groupName={() => '书房'}
          onStep={jest.fn()}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={jest.fn()}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );

    const actionsStack = () => (container.querySelector('[data-testid="clue-zoom-bar"]') as HTMLElement).firstElementChild as HTMLElement;

    // Zoom to 2.5x via keyboard '+' (1.0 -> 1.5 -> 2.0 -> 2.5)
    act(() => {
      dispatchKey(window, '+');
      dispatchKey(window, '+');
      dispatchKey(window, '+');
    });
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('none');

    const scaleSv = mockSharedValues.find(sv => sv.value === 2.5);
    expect(scaleSv).toBeDefined();

    const pinch = [...mockGestures].reverse().find(g => g.type === 'pinch')!;
    const tap = [...mockGestures].reverse().find(g => g.type === 'tap' && g.taps !== 2)!;

    // Single-tap resets zoom; simulate Reanimated spring not yet advancing scale.value before unstarted pinch.onFinalize runs
    act(() => {
      tap.onEnd?.({ x: 512, y: 384 }, true);
      scaleSv!.value = 2.5;
      pinch.onFinalize?.();
    });
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('box-none');

    // An actual pinch gesture still syncs zoomLevel, and a subsequent single-tap reset still stays reset
    act(() => {
      scaleSv!.value = 1;
      pinch.onStart?.();
      pinch.onUpdate?.({ scale: 2 });
      pinch.onEnd?.();
      pinch.onFinalize?.();
    });
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('none');

    act(() => {
      tap.onEnd?.({ x: 512, y: 384 }, true);
      scaleSv!.value = 2;
      pinch.onFinalize?.();
    });
    expect(actionsStack().getAttribute('data-pointer-events')).toBe('box-none');

    unmount();
  });

  test('ClueCompare Pane single-tap reset is not overwritten by an unstarted pinch.onFinalize', () => {
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ClueCompare
          first={album[0]!}
          second={album[1]!}
          image={() => null}
          groupName={() => '书房'}
          onSwap={jest.fn()}
          onFlip={jest.fn()}
          onToggleSeen={jest.fn()}
          onClose={jest.fn()}
          onShown={jest.fn()}
        />
      </V2Provider>,
    );

    const p0In = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-in"]') as HTMLButtonElement;
    const p0Out = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-out"]') as HTMLButtonElement;
    const p0Reset = () => container.querySelector('[data-testid="clue-compare-pane-0-zoom-reset"]') as HTMLButtonElement;

    // Zoom pane 0 to 2.5x
    act(() => { p0In().click(); });
    act(() => { p0In().click(); });
    act(() => { p0In().click(); });
    expect(p0Out().disabled).toBe(false);
    expect(p0Reset().disabled).toBe(false);

    const scaleSv = mockSharedValues.find(sv => sv.value === 2.5);
    expect(scaleSv).toBeDefined();

    // First pinch/tap registered belong to pane 0
    const pinch0 = mockGestures.find(g => g.type === 'pinch')!;
    const tap0 = mockGestures.find(g => g.type === 'tap')!;

    // Single-tap resets pane 0; simulate withTiming(1) not yet advancing scale.value before unstarted pinch.onFinalize runs
    act(() => {
      tap0.onEnd?.({}, true);
      scaleSv!.value = 2.5;
      pinch0.onFinalize?.();
    });
    expect(p0Out().disabled).toBe(true);
    expect(p0Reset().disabled).toBe(true);

    // An actual pinch on pane 0 still syncs zoomLevel, and a subsequent single-tap reset still stays reset
    act(() => {
      scaleSv!.value = 1;
      pinch0.onStart?.();
      pinch0.onUpdate?.({ scale: 2 });
      pinch0.onFinalize?.();
    });
    expect(p0Out().disabled).toBe(false);
    expect(p0Reset().disabled).toBe(false);

    act(() => {
      tap0.onEnd?.({}, true);
      scaleSv!.value = 2;
      pinch0.onFinalize?.();
    });
    expect(p0Out().disabled).toBe(true);
    expect(p0Reset().disabled).toBe(true);

    unmount();
  });
});
