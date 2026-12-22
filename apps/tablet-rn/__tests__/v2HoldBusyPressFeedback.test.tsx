import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { HoldDial, V2Pressable } from '../src/v2/kit';
import { MOTION } from '../src/v2/motion';
import { V2Provider } from '../src/v2/theme';
import { HoldIconButton, HoldRingInline, HoldUnderlineText, V2RoundButton } from '../src/v2-pages/kitExtra';
import { Export, PenBar, type ExportProps } from '../src/v3/ReaderTools';
import { PhaseDrawer, type PhaseDrawerProps } from '../src/v2-pages/PhaseDrawer';
import { ReaderPage, type ReaderLeaf, type ReaderPageProps } from '../src/v3/ReaderPage';
import { SecretSubmissionOverlay, type SecretSubmissionProps } from '../src/v2-pages/SecretSubmissionOverlay';

const { createRoot } = require('react-dom/client');

type AppStateHandler = (state: string) => void;
const mockAppStateListeners = new Set<AppStateHandler>();
const mockBackHandlers: Array<() => boolean> = [];
const mockTimingCalls: Array<{ toValue: unknown; config: Record<string, unknown> | undefined }> = [];
const mockSharedValues: Array<{ value: number }> = [];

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
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: (_priority: number, active: boolean, handler: () => boolean) => {
    const React = require('react');
    React.useEffect(() => {
      if (!active) return;
      mockBackHandlers.push(handler);
      return () => {
        const idx = mockBackHandlers.indexOf(handler);
        if (idx >= 0) mockBackHandlers.splice(idx, 1);
      };
    }, [active, handler]);
  },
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
    Svg: box,
    G: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    LinearGradient: box,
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
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    minDuration: () => chain(),
    numberOfTaps: () => chain(),
    onTouchesDown: () => chain(),
    onBegin: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      LongPress: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
      Race: () => ({}),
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
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, in: () => () => 0, cubic: (t: number) => t, ease: () => 0 },
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    cancelAnimation: jest.fn(),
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
    withTiming: (toValue: unknown, config?: Record<string, unknown>) => {
      mockTimingCalls.push({ toValue, config });
      return toValue;
    },
    withDelay: (_d: number, v: unknown) => v,
    withRepeat: (v: unknown) => v,
    withSpring: (v: unknown) => v,
  };
});

function mockFlattenStyle(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  if (Array.isArray(input)) {
    return input.reduce<Record<string, unknown>>((acc, item) => Object.assign(acc, mockFlattenStyle(item)), {});
  }
  return { ...(input as Record<string, unknown>) };
}

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    Dimensions: {
      get: () => ({ width: 1024, height: 768 }),
    },
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
      dismiss: () => {},
    },
    AppState: {
      addEventListener: (_type: string, handler: AppStateHandler) => {
        mockAppStateListeners.add(handler);
        return { remove: () => mockAppStateListeners.delete(handler) };
      },
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children),
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('span', { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children),
    ScrollView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    FlatList: ({ data = [], renderItem, keyExtractor }: any) =>
      React.createElement(
        'div',
        null,
        (data as unknown[]).map((item, index) =>
          React.createElement(React.Fragment, { key: keyExtractor ? keyExtractor(item, index) : String(index) }, renderItem({ item, index })),
        ),
      ),
    TextInput: React.forwardRef(({ value, onChangeText, testID, editable = true, accessibilityLabel }: any, _ref: any) =>
      React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        disabled: !editable,
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ),
    ActivityIndicator: ({ testID }: { testID?: string }) => React.createElement('div', { 'data-testid': testID ?? 'activity-indicator' }),
    Pressable: ({
      children,
      testID,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      accessibilityState,
      style,
    }: any) => {
      const restStyle = typeof style === 'function' ? mockFlattenStyle(style({ pressed: false })) : mockFlattenStyle(style);
      const downStyle = typeof style === 'function' ? mockFlattenStyle(style({ pressed: true })) : mockFlattenStyle(style);
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          disabled: !!disabled,
          'aria-disabled': accessibilityState?.disabled !== undefined ? String(accessibilityState.disabled) : undefined,
          'aria-busy': accessibilityState?.busy !== undefined ? String(accessibilityState.busy) : undefined,
          'data-style': JSON.stringify(restStyle),
          'data-pressed-style': JSON.stringify(downStyle),
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function mount(node: React.ReactNode) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return {
    dom,
    container,
    rerender: (next: React.ReactNode) => {
      act(() => {
        root.render(next);
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

beforeEach(() => {
  mockTimingCalls.length = 0;
  mockSharedValues.length = 0;
  mockAppStateListeners.clear();
  mockBackHandlers.length = 0;
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Part A: Shared hold hook & busy loading states', () => {
  test('HoldRingInline, HoldUnderlineText, and HoldIconButton reset progress cleanly to 0 on completion and release', () => {
    const onDoneRing = jest.fn();
    const onDoneUnderline = jest.fn();
    const onDoneIcon = jest.fn();
    const onCancelRing = jest.fn();

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <HoldRingInline testID="hold-ring" text="按住确认" holdMs={400} onCancel={onCancelRing} onDone={onDoneRing} />
        <HoldUnderlineText testID="hold-underline" text="按住退回" holdMs={400} onDone={onDoneUnderline} />
        <HoldIconButton testID="hold-icon" icon="trash" label="按住清空" holdMs={400} onDone={onDoneIcon} />
      </V2Provider>,
    );

    const ringBtn = container.querySelector('[data-testid="hold-ring"]') as HTMLButtonElement;
    const underlineBtn = container.querySelector('[data-testid="hold-underline"]') as HTMLButtonElement;
    const iconBtn = container.querySelector('[data-testid="hold-icon"]') as HTMLButtonElement;

    // Early release cancels and resets with ReduceMotion.Never
    act(() => {
      ringBtn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    act(() => {
      jest.advanceTimersByTime(150);
      ringBtn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onCancelRing).toHaveBeenCalledTimes(1);
    expect(onDoneRing).not.toHaveBeenCalled();
    expect(mockSharedValues[0]!.value).toBe(0);
    expect(mockTimingCalls[mockTimingCalls.length - 1]).toEqual({
      toValue: 0,
      config: { ...MOTION.holdBack, reduceMotion: 'never' },
    });

    // Complete hold on all three: each fires onDone and resets progress to 0 (not stuck at 1)
    for (const [idx, [btn, cb]] of [
      [ringBtn, onDoneRing],
      [underlineBtn, onDoneUnderline],
      [iconBtn, onDoneIcon],
    ].entries() as IterableIterator<[number, [HTMLButtonElement, jest.Mock]]>) {
      act(() => {
        btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      });
      expect(mockSharedValues[idx]!.value).toBe(1);
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(cb).toHaveBeenCalledTimes(1);
      // Handoff window holds progress at 1 briefly so async callers can commit busy=true without flicker
      expect(mockSharedValues[idx]!.value).toBe(1);
      act(() => {
        jest.advanceTimersByTime(100);
      });
      expect(mockSharedValues[idx]!.value).toBe(0);
      act(() => {
        btn.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
      });
      expect(mockSharedValues[idx]!.value).toBe(0);
    }

    unmount();
  });

  test('HoldDial retains progress=1 while busy, keeps filled face, and resets when busy returns to false', () => {
    const onDone = jest.fn();
    const renderDial = (busy: boolean, disabled = false) => (
      <V2Provider dark glass="regular" reduced={false}>
        <HoldDial testID="test-dial" label="按住推进" holdMs={500} busy={busy} disabled={disabled} onDone={onDone} />
      </V2Provider>
    );

    const { container, rerender, unmount } = mount(renderDial(false));
    const dial = () => container.querySelector('[data-testid="test-dial"]') as HTMLButtonElement;

    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(500);
    });
    expect(onDone).toHaveBeenCalledTimes(1);

    // Caller marks dial busy while waiting for host confirmation
    rerender(renderDial(true));
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(dial().getAttribute('aria-busy')).toBe('true');
    expect(dial().disabled).toBe(true);

    // Releasing finger while busy must keep progress at 1
    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(mockSharedValues[0]!.value).toBe(1);

    // Clearing busy resets progress cleanly back to 0 with ReduceMotion.Never
    rerender(renderDial(false));
    expect(mockSharedValues[0]!.value).toBe(0);
    expect(mockTimingCalls[mockTimingCalls.length - 1]).toEqual({
      toValue: 0,
      config: { ...MOTION.holdBack, reduceMotion: 'never' },
    });

    unmount();
  });

  test('useHoldGesture cancels and resets when AppState leaves active', () => {
    const onCancel = jest.fn();
    const onDone = jest.fn();
    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <HoldRingInline testID="hold-appstate" text="按住" holdMs={600} onCancel={onCancel} onDone={onDone} />
      </V2Provider>,
    );

    const btn = container.querySelector('[data-testid="hold-appstate"]') as HTMLButtonElement;
    act(() => {
      btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    expect(mockSharedValues[0]!.value).toBe(1);

    act(() => {
      mockAppStateListeners.forEach(fn => fn('background'));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(mockSharedValues[0]!.value).toBe(0);

    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(onDone).not.toHaveBeenCalled();

    unmount();
  });

  test('useHoldGesture rewinds progress to 0 without lingering timer or onCancel when AppState leaves active during 80ms handoff window', () => {
    const onCancel = jest.fn();
    const onDone = jest.fn();
    const renderDial = (busy: boolean) => (
      <V2Provider dark glass="regular" reduced={false}>
        <HoldDial testID="hold-handoff-bg" label="按住选定" holdMs={500} busy={busy} onCancel={onCancel} onDone={onDone} />
      </V2Provider>
    );

    const { container, rerender, unmount } = mount(renderDial(false));
    const dial = () => container.querySelector('[data-testid="hold-handoff-bg"]') as HTMLButtonElement;

    // Complete hold -> enters 80ms handoff window with busy=false
    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(jest.getTimerCount()).toBe(1);

    // App goes to background during handoff window while busy is still false
    const timingCountBefore = mockTimingCalls.length;
    act(() => {
      mockAppStateListeners.forEach(fn => fn('background'));
    });
    expect(mockSharedValues[0]!.value).toBe(0);
    expect(onCancel).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    expect(mockTimingCalls[mockTimingCalls.length - 1]).toEqual({
      toValue: 0,
      config: { ...MOTION.holdBack, reduceMotion: 'never' },
    });

    // Advancing timers past 80ms must not fire any lingering handoff callback
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(mockTimingCalls.length).toBe(timingCountBefore + 1);

    // Repeat with 'inactive' state
    act(() => {
      dial().dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(onDone).toHaveBeenCalledTimes(2);
    expect(mockSharedValues[0]!.value).toBe(1);
    expect(jest.getTimerCount()).toBe(1);

    act(() => {
      mockAppStateListeners.forEach(fn => fn('inactive'));
    });
    expect(mockSharedValues[0]!.value).toBe(0);
    expect(onCancel).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);

    // When busy=true, backgrounding keeps progress at 1
    rerender(renderDial(true));
    expect(mockSharedValues[0]!.value).toBe(1);
    act(() => {
      mockAppStateListeners.forEach(fn => fn('background'));
    });
    expect(mockSharedValues[0]!.value).toBe(1);

    unmount();
  });

  test('V2RoundButton distinguishes busy spinner state from hollow disabled state', () => {
    const onPress = jest.fn();
    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <V2RoundButton testID="cta-btn" text="提交" disabled onPress={onPress} />
      </V2Provider>,
    );

    const btn = () => container.querySelector('[data-testid="cta-btn"]') as HTMLButtonElement;
    // Disabled only: hollow outline, no spinner, no SVG radial fill
    expect(btn().disabled).toBe(true);
    expect(btn().getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('[data-testid="cta-btn-spinner"]')).toBeNull();
    expect(JSON.parse(btn().getAttribute('data-style')!).boxShadow).toContain('inset 0 0 0 1px');

    // Busy state: filled CTA with spinner, distinct from hollow disabled, blocks clicks
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <V2RoundButton testID="cta-btn" text="提交中" busy onPress={onPress} />
      </V2Provider>,
    );
    expect(btn().disabled).toBe(true);
    expect(btn().getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[data-testid="cta-btn-spinner"]')).not.toBeNull();
    expect(JSON.parse(btn().getAttribute('data-style')!).boxShadow).not.toContain('inset 0 0 0 1px');

    act(() => {
      btn().click();
    });
    expect(onPress).not.toHaveBeenCalled();

    unmount();
  });

  test('PhaseDrawer forwards busy={Boolean(p.submitting)} to PhaseHoldDial and dims disabled toolbar buttons', () => {
    const baseProps: PhaseDrawerProps = {
      visible: true,
      mode: 'mid',
      isAdmin: true,
      submitting: true,
      phases: [
        { title: '第一环', description: '说明' },
        { title: '第二环', description: '说明' },
      ],
      currentPhaseIndex: 0,
      paused: false,
      adminName: '甲',
      adminAvatar: { kind: 'initials', name: '甲' },
      devices: [],
      stories: [],
      onClose: jest.fn(),
      onStartGame: jest.fn(),
      onAdvancePhase: jest.fn(),
      onOverrideCheckpoint: jest.fn(),
      onRevertPhase: jest.fn(),
      onRevealTruth: jest.fn(),
      onTogglePause: jest.fn(),
      onReplay: jest.fn(),
      onHostCommand: jest.fn(),
      onSelectStory: jest.fn(),
      onRestartGame: jest.fn(),
      onEndGame: jest.fn(),
    };

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PhaseDrawer {...baseProps} />
      </V2Provider>,
    );

    const dial = container.querySelector('[data-testid="phase-hold-dial"]') as HTMLButtonElement;
    expect(dial.getAttribute('aria-busy')).toBe('true');
    expect(dial.disabled).toBe(true);

    // phase-tool-devices and phase-tool-more dim at 0.45 when disabled (occupied/submitting)
    const devicesBtn = container.querySelector('[data-testid="phase-tool-devices"]') as HTMLButtonElement;
    const moreBtn = container.querySelector('[data-testid="phase-tool-more"]') as HTMLButtonElement;
    expect(devicesBtn.disabled).toBe(true);
    expect(moreBtn.disabled).toBe(true);
    expect(JSON.parse(devicesBtn.getAttribute('data-style')!).opacity).toBe(0.45);
    expect(JSON.parse(moreBtn.getAttribute('data-style')!).opacity).toBe(0.45);

    unmount();
  });

  test('SecretSubmissionOverlay shows busy loading submit state while sending and blocks duplicate taps', () => {
    const onSubmit = jest.fn();
    const baseProps: SecretSubmissionProps = {
      items: [{ id: 'q1', kind: 'SecretText', title: '你的秘密？' }],
      drafts: { q1: '' },
      selections: {},
      expanded: true,
      submitted: false,
      sending: false,
      online: true,
      onToggleExpanded: jest.fn(),
      onChangeDraft: jest.fn(),
      onToggleOption: jest.fn(),
      onSubmit,
    };

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <SecretSubmissionOverlay {...baseProps} />
      </V2Provider>,
    );

    const submitBtn = () => container.querySelector('[data-testid="secret-submit-btn"]') as HTMLButtonElement;
    // Empty draft while online => interactive hollow button that shows validation feedback on tap
    expect(submitBtn().disabled).toBe(false);
    expect(submitBtn().getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('[data-testid="secret-submit-btn-spinner"]')).toBeNull();
    act(() => {
      submitBtn().click();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="secret-submit-error"]')?.textContent).toBe('请先填完再提交');

    // Ready and sending => busy spinner, label '提交中', blocks duplicate clicks
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <SecretSubmissionOverlay {...baseProps} drafts={{ q1: '答案' }} sending />
      </V2Provider>,
    );
    expect(submitBtn().disabled).toBe(true);
    expect(submitBtn().getAttribute('aria-busy')).toBe('true');
    expect(submitBtn().textContent).toContain('提交中');
    expect(container.querySelector('[data-testid="secret-submit-btn-spinner"]')).not.toBeNull();

    act(() => {
      submitBtn().click();
    });
    expect(onSubmit).not.toHaveBeenCalled();

    unmount();
  });

  test('v3 Export blocks Android Back during generating and disables export-ink / export-go appropriately', () => {
    const onClose = jest.fn();
    const baseProps: ExportProps & { visible: boolean; onClose: () => void } = {
      visible: true,
      stage: 'generating',
      busy: true,
      cover: null,
      roleName: '侦探',
      total: 4,
      opened: 0,
      progress: 50,
      onExport: jest.fn(),
      onShare: jest.fn(),
      onRetry: jest.fn(),
      onClose,
    };

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} />
      </V2Provider>,
    );

    // Android Back should be intercepted and NOT call onClose while generating (locked=true)
    expect(mockBackHandlers.length).toBeGreaterThanOrEqual(1);
    act(() => {
      expect(mockBackHandlers[mockBackHandlers.length - 1]!()).toBe(true);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Cancel button clearly reads '不存了' and explicitly calls onClose
    const cancelBtn = container.querySelector('[data-testid="export-cancel"]') as HTMLButtonElement;
    expect(cancelBtn.textContent).toBe('不存了');
    act(() => {
      cancelBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // In pick stage with opened === 0, export-ink switch is disabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} stage="pick" busy={false} opened={0} />
      </V2Provider>,
    );
    const inkSwitch = () => container.querySelector('[data-testid="export-ink"]') as HTMLButtonElement;
    const goBtn = () => container.querySelector('[data-testid="export-go"]') as HTMLButtonElement;
    expect(inkSwitch().disabled).toBe(true);
    expect(goBtn().disabled).toBe(false);

    // In pick stage with busy=true and opened > 0, export-go is disabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} stage="pick" busy opened={2} />
      </V2Provider>,
    );
    expect(goBtn().disabled).toBe(true);
    expect(inkSwitch().disabled).toBe(false);

    // In pick stage with busy=false and opened > 0, both are enabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <Export {...baseProps} stage="pick" busy={false} opened={2} />
      </V2Provider>,
    );
    expect(goBtn().disabled).toBe(false);
    expect(inkSwitch().disabled).toBe(false);

    unmount();
  });
});

describe('Part B: V2Pressable feedback, reduced motion & accurate disabled states', () => {
  test('V2Pressable applies pressed feedback, falls back to opacity-only under reduced motion, and dims disabled at 0.45', () => {
    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <V2Pressable testID="press-scale" feedback="scale" onPress={jest.fn()} />
        <V2Pressable testID="press-disabled" feedback="scale" disabled onPress={jest.fn()} />
      </V2Provider>,
    );

    const scaleBtn = container.querySelector('[data-testid="press-scale"]') as HTMLButtonElement;
    const disabledBtn = container.querySelector('[data-testid="press-disabled"]') as HTMLButtonElement;

    const scalePressed = JSON.parse(scaleBtn.getAttribute('data-pressed-style')!);
    expect(scalePressed.transform).toEqual([{ scale: 0.96 }]);
    expect(scalePressed.opacity).toBe(0.88);

    const disabledRest = JSON.parse(disabledBtn.getAttribute('data-style')!);
    const disabledPressed = JSON.parse(disabledBtn.getAttribute('data-pressed-style')!);
    expect(disabledRest.opacity).toBe(0.45);
    expect(disabledPressed.transform).toBeUndefined();
    expect(disabledPressed.opacity).toBe(0.45);

    // Reduced motion: scale preset falls back to opacity-only (no transform)
    rerender(
      <V2Provider dark glass="regular" reduced>
        <V2Pressable testID="press-scale" feedback="scale" onPress={jest.fn()} />
      </V2Provider>,
    );
    const reducedPressed = JSON.parse(
      (container.querySelector('[data-testid="press-scale"]') as HTMLButtonElement).getAttribute('data-pressed-style')!,
    );
    expect(reducedPressed.transform).toBeUndefined();
    expect(reducedPressed.opacity).toBe(0.72);

    unmount();
  });

  test('v3 PenBar passes explicit disabled props to pen-undo and pen-redo', () => {
    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PenBar
          on
          onToggle={jest.fn()}
          kind="pen"
          onKind={jest.fn()}
          color="ink"
          onColor={jest.fn()}
          width={0.45}
          onWidth={jest.fn()}
          finger={false}
          onFinger={jest.fn()}
        />
      </V2Provider>,
    );

    const undoBtn = () => container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement;
    const redoBtn = () => container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement;

    expect(undoBtn().disabled).toBe(true);
    expect(redoBtn().disabled).toBe(true);

    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PenBar
          on
          onToggle={jest.fn()}
          kind="pen"
          onKind={jest.fn()}
          color="ink"
          onColor={jest.fn()}
          width={0.45}
          onWidth={jest.fn()}
          undo={jest.fn()}
          redo={jest.fn()}
          finger={false}
          onFinger={jest.fn()}
        />
      </V2Provider>,
    );
    expect(undoBtn().disabled).toBe(false);
    expect(redoBtn().disabled).toBe(false);

    unmount();
  });

  test('v3 ReaderPage clamps jump to opened+1 and disables pen-undo/pen-redo when unavailable', () => {
    const leaves: ReaderLeaf[] = [
      { num: 0, source: null },
      { num: 1, source: null },
      { num: 2, source: null },
      { num: 3, source: null },
    ];
    const onIndex = jest.fn();
    const onJumpOpen = jest.fn();
    const props: ReaderPageProps = {
      kind: 'role',
      frame: {
        onSection: jest.fn(),
        fresh: [],
        seat: { name: '侦探', avatar: null, admin: false },
        onSeat: jest.fn(),
        onDevices: jest.fn(),
        phase: { number: 1, name: '开局' },
        onPhase: jest.fn(),
        network: 'online',
        onReconnect: jest.fn(),
        onSettings: jest.fn(),
      },
      leaves,
      ratio: 0.72,
      index: 1,
      onIndex,
      opened: 1,
      onOpen: jest.fn(),
      two: false,
      trim: true,
      tone: 'orig',
      ink: { still: () => null },
      pen: {
        on: true,
        onToggle: jest.fn(),
        kind: 'pen',
        onKind: jest.fn(),
        color: 'ink',
        onColor: jest.fn(),
        width: 0.45,
        onWidth: jest.fn(),
        finger: false,
        onFinger: jest.fn(),
      },
      jump: { open: true, onOpen: onJumpOpen },
    };

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ReaderPage {...props} />
      </V2Provider>,
    );

    // Jump grid renders jump-1 and sealed jump-3; picking sealed jump-3 clamps to opened+cover (index 2 = next seal)
    const cell1 = container.querySelector('[data-testid="jump-1"]') as HTMLButtonElement;
    const cell3 = container.querySelector('[data-testid="jump-3"]') as HTMLButtonElement;
    expect(cell1).not.toBeNull();
    expect(cell3).not.toBeNull();
    act(() => cell3.click());
    expect(onIndex).toHaveBeenCalledWith(2);

    // With jump closed and pen open, pen-undo and pen-redo are disabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <ReaderPage {...props} jump={{ open: false, onOpen: onJumpOpen }} />
      </V2Provider>,
    );
    const penUndo = container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement;
    const penRedo = container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement;
    expect(penUndo).not.toBeNull();
    expect(penRedo).not.toBeNull();
    expect(penUndo.disabled).toBe(true);
    expect(penRedo.disabled).toBe(true);

    unmount();
  });
});
