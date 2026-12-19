import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { HoldDial, V2Pressable } from '../src/v2/kit';
import { MOTION } from '../src/v2/motion';
import { V2Provider } from '../src/v2/theme';
import { HoldIconButton, HoldRingInline, HoldUnderlineText, V2RoundButton } from '../src/v2-pages/kitExtra';
import { PdfExportModal, type PdfExportModalProps } from '../src/v2-pages/PdfExportModal';
import { PenToolbar } from '../src/v2-pages/PenToolbar';
import { PhaseDrawer, type PhaseDrawerProps } from '../src/v2-pages/PhaseDrawer';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';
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
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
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

  test('PdfExportModal blocks Android Back and backdrop dismissal during generating and disables pdf-export-opened-btn appropriately', () => {
    const onClose = jest.fn();
    const onExportOpenedWithNotes = jest.fn();
    const baseProps: PdfExportModalProps = {
      visible: true,
      stage: 'generating',
      busy: true,
      coverSource: null,
      roleName: '侦探',
      totalPages: 4,
      openedPages: 0,
      progress: 50,
      onExportAll: jest.fn(),
      onExportOpenedWithNotes,
      onShare: jest.fn(),
      onRetry: jest.fn(),
      onClose,
    };

    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PdfExportModal {...baseProps} />
      </V2Provider>,
    );

    // Backdrop dismiss button should not exist while generating
    expect(container.querySelector('button[aria-label="关闭导出"]')).toBeNull();

    // Android Back should be intercepted and NOT call onClose while generating
    expect(mockBackHandlers.length).toBe(1);
    act(() => {
      expect(mockBackHandlers[0]!()).toBe(true);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Action button shows busy spinner and '生成中'
    const actionBtn = container.querySelector('[data-testid="pdf-action-btn"]') as HTMLButtonElement;
    expect(actionBtn.getAttribute('aria-busy')).toBe('true');
    expect(actionBtn.textContent).toContain('生成中');
    expect(container.querySelector('[data-testid="pdf-action-btn-spinner"]')).not.toBeNull();

    // Cancel button clearly reads '取消生成' and explicitly calls onClose
    const cancelBtn = container.querySelector('[data-testid="pdf-cancel-btn"]') as HTMLButtonElement;
    expect(cancelBtn.textContent).toBe('取消生成');
    act(() => {
      cancelBtn.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // In pick stage with openedPages === 0, pdf-export-opened-btn is disabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PdfExportModal {...baseProps} stage="pick" busy={false} openedPages={0} />
      </V2Provider>,
    );
    const openedBtn = () => container.querySelector('[data-testid="pdf-export-opened-btn"]') as HTMLButtonElement;
    expect(openedBtn().disabled).toBe(true);
    expect(container.querySelector('button[aria-label="关闭导出"]')).not.toBeNull();

    // In pick stage with busy=true and openedPages > 0, pdf-export-opened-btn is still disabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PdfExportModal {...baseProps} stage="pick" busy openedPages={2} />
      </V2Provider>,
    );
    expect(openedBtn().disabled).toBe(true);

    // In pick stage with busy=false and openedPages > 0, pdf-export-opened-btn is enabled
    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PdfExportModal {...baseProps} stage="pick" busy={false} openedPages={2} />
      </V2Provider>,
    );
    expect(openedBtn().disabled).toBe(false);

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

  test('PenToolbar passes explicit disabled props to pen-undo and pen-redo', () => {
    const { container, rerender, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <PenToolbar
          visible
          tool="pen"
          color="#121715"
          canUndo={false}
          canRedo={false}
          onChangeTool={jest.fn()}
          onChangeColor={jest.fn()}
          onUndo={jest.fn()}
          onRedo={jest.fn()}
        />
      </V2Provider>,
    );

    const undoBtn = () => container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement;
    const redoBtn = () => container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement;

    expect(undoBtn().disabled).toBe(true);
    expect(redoBtn().disabled).toBe(true);
    expect(JSON.parse(undoBtn().getAttribute('data-style')!).opacity).toBe(0.3);
    expect(JSON.parse(redoBtn().getAttribute('data-style')!).opacity).toBe(0.3);

    rerender(
      <V2Provider dark glass="regular" reduced={false}>
        <PenToolbar
          visible
          tool="pen"
          color="#121715"
          canUndo
          canRedo
          onChangeTool={jest.fn()}
          onChangeColor={jest.fn()}
          onUndo={jest.fn()}
          onRedo={jest.fn()}
        />
      </V2Provider>,
    );
    expect(undoBtn().disabled).toBe(false);
    expect(redoBtn().disabled).toBe(false);

    unmount();
  });

  test('ReaderView passes disabled to zoom-undo-btn/zoom-redo-btn and dims sealed jump-cell tiles', () => {
    const pages: ReaderPageItem[] = [
      { index: 0, pageNum: 0, isCover: true, source: null },
      { index: 1, pageNum: 1, source: null },
      { index: 2, pageNum: 2, source: null },
      { index: 3, pageNum: 3, source: null },
    ];
    const props: ReaderViewProps = {
      section: 'book',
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
      pages,
      displayTotalPages: 3,
      currentIndex: 1,
      openedPages: 1,
      unsealHoldMs: 120,
      onChangeIndex: jest.fn(),
      onUnsealPage: jest.fn(),
      hasTruth: false,
      manualTab: 'manual',
      onChangeManualTab: jest.fn(),
      layout: 'orig',
      flipMode: 'swipe',
      paperTone: 'orig',
      onChangeLayout: jest.fn(),
      strokesByKey: {},
      penBarOpen: false,
      penTool: 'pen',
      penColor: '#121715',
      fingerWriting: false,
      canUndo: false,
      canRedo: false,
      onTogglePenBar: jest.fn(),
      onChangePenTool: jest.fn(),
      onChangePenColor: jest.fn(),
      onToggleFingerWriting: jest.fn(),
      onCommitStroke: jest.fn(),
      onEraseAt: jest.fn(),
      onUndo: jest.fn(),
      onRedo: jest.fn(),
      onClearPage: jest.fn(),
    };

    const { container, unmount } = mount(
      <V2Provider dark glass="regular" reduced={false}>
        <ReaderView {...props} />
      </V2Provider>,
    );

    // Open jump grid and verify sealed jump-cell-3 is disabled & dimmed at 0.45
    const jumpOpenBtn = container.querySelector('[data-testid="reader-jump-btn"]') as HTMLButtonElement;
    act(() => {
      jumpOpenBtn.click();
    });
    const cell1 = container.querySelector('[data-testid="jump-cell-1"]') as HTMLButtonElement;
    const cell3 = container.querySelector('[data-testid="jump-cell-3"]') as HTMLButtonElement;
    expect(cell1.disabled).toBe(false);
    expect(JSON.parse(cell1.getAttribute('data-pressed-style')!).transform).toEqual([{ scale: 0.96 }]);
    expect(cell3.disabled).toBe(true);
    expect(JSON.parse(cell3.getAttribute('data-style')!).opacity).toBe(0.45);

    // Close jump grid, open zoom overlay by clicking active page leaf, verify zoom-undo-btn & zoom-redo-btn disabled
    const jumpCloseBtn = container.querySelector('[data-testid="jump-close-btn"]') as HTMLButtonElement;
    act(() => {
      jumpCloseBtn.click();
    });
    // Click active page (k=1) to open zoom overlay (stage page buttons have aria-label="放大阅读当前页" for k=0, k=1, k=2)
    const stageButtons = Array.from(container.querySelectorAll('button')).filter(
      b => !b.getAttribute('data-testid') && b.getAttribute('aria-label') === '放大阅读当前页',
    );
    expect(stageButtons.length).toBeGreaterThanOrEqual(2);
    act(() => {
      stageButtons[1]!.click();
    });

    const zoomUndo = container.querySelector('[data-testid="zoom-undo-btn"]') as HTMLButtonElement;
    const zoomRedo = container.querySelector('[data-testid="zoom-redo-btn"]') as HTMLButtonElement;
    expect(zoomUndo).not.toBeNull();
    expect(zoomRedo).not.toBeNull();
    expect(zoomUndo.disabled).toBe(true);
    expect(zoomRedo.disabled).toBe(true);

    unmount();
  });
});
