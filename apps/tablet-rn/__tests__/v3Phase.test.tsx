import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { devicesTitle } from '../src/v3/Devices';
import { Phase, type PhaseProps } from '../src/v3/Phase';
import { phaseProps } from './helpers/phaseProps';

let mockSwipe: () => void = () => {};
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
    onStart: (fn: () => void) => { mockSwipe = fn; return chain(); },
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
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, cubic: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => React.useRef({ value: v }).current,
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => ({ value: 0 }),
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
    KeyboardAvoidingView: ({ children }: any) => children,
    AppState: { addEventListener: () => ({ remove: () => {} }) },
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
    ScrollView: React.forwardRef(({ children, testID }: { children?: React.ReactNode; testID?: string }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollTo: () => {} };
      }
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

describe('带本面板', () => {
  let dom: JSDOM, root: any;
  const at = (id: string) => dom.window.document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  const text = () => dom.window.document.body.textContent ?? '';
  const click = (id: string) => act(() => at(id)!.click());
  const press = (id: string, ms: number) => act(() => {
    at(id)!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    jest.advanceTimersByTime(ms);
  });
  const lift = (id: string) => act(() => { at(id)!.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true })); });
  const show = (over: Partial<PhaseProps> = {}) => {
    const props = phaseProps(over);
    act(() => root.render(<V2Provider dark glass="regular" reduced><Phase {...props} /></V2Provider>));
    return props;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (global as any).window = dom.window;
    (global as any).document = dom.window.document;
    root = createRoot(dom.window.document.getElementById('root'));
  });
  afterEach(() => {
    act(() => root.unmount());
    jest.useRealTimers();
  });

  it('各种局面该说的话都说了，不用对号和箭头', () => {
    show({ current: -1, primary: { hint: '按住', label: '开始这一局', onDone: jest.fn() } });
    expect(text()).toContain('还没开始');
    expect(text()).toContain('开始这一局');
    expect(at('phase-more-revert')).toBeNull();
    show({ checkpoints: 2 });
    expect(text()).toContain('还有 2 件事没做完');
    const { correction } = show({ correction: { text: '退回「开场」', onConfirm: jest.fn(), onDismiss: jest.fn() } });
    click('phase-correction-confirm');
    click('phase-correction-dismiss');
    expect(correction!.onConfirm).toHaveBeenCalledTimes(1);
    expect(correction!.onDismiss).toHaveBeenCalledTimes(1);
    show({ paused: true });
    expect(at('phase-paused-badge')).not.toBeNull();
    expect(at('phase-tool-pause')!.textContent).toContain('接着玩');
    show({ primary: null });
    expect(at('phase-hold-dial')!.disabled).toBe(true);
    expect(text()).not.toMatch(/[✓✔→←›]/);
  });

  it('不是管理员只能看，看不到纠错和底下的按钮', () => {
    show({ isAdmin: false, checkpoints: 2, correction: { text: '退回「开场」' } });
    expect(text()).toContain('管理员是甲');
    expect(at('phase-checkpoint-hint')?.textContent).toContain('还有 2 件事没做完');
    for (const id of ['phase-hold-dial', 'phase-tool-more', 'phase-correction-card']) expect(at(id)).toBeNull();
    show({ isAdmin: false, admins: '' });
    expect(text()).toContain('还没有管理员');
  });

  it('重新开始和结束先问一句，算了就不做', () => {
    const { onCommand } = show();
    click('phase-tool-more');
    click('phase-more-restart');
    click('phase-confirm-cancel');
    expect(at('phase-confirm-layer')).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();
    click('phase-more-end');
    click('phase-confirm-ok');
    expect(onCommand).toHaveBeenCalledWith('end');
  });

  it('最后一环按满「结束这一局」也要再问一句', () => {
    const { primary, onCommand } = show({ current: 2, primary: { hint: '按住', label: '结束这一局', end: true, onDone: jest.fn() } });
    press('phase-hold-dial', 150);
    expect(onCommand).not.toHaveBeenCalled();
    click('phase-confirm-ok');
    expect(onCommand).toHaveBeenCalledWith('end');
    expect(primary!.onDone).not.toHaveBeenCalled();
  });

  it('换本：先取书目，挑好一本再问，点了才换', () => {
    const first = show();
    click('phase-tool-swap');
    expect(first.onAskSwap).toHaveBeenCalledTimes(1);
    const { onSwap } = show({ books: [{ id: 's1', title: '甲本', players: 6, cover: null }, { id: 's2', title: '乙本', players: 5, cover: null }] });
    click('story-picker-filter-5');
    expect(at('story-pick-s1')).toBeNull();
    click('story-pick-s2');
    expect(text()).toContain('换成《乙本》？');
    expect(onSwap).not.toHaveBeenCalled();
    click('phase-confirm-ok');
    expect(onSwap).toHaveBeenCalledWith('s2');
  });

  it('按住的都要按满；按到一半局面变了、开始右滑、别的正按着，都不算', () => {
    const p = show();
    click('phase-tool-more');
    press('phase-more-revert', 50);
    lift('phase-more-revert');
    act(() => jest.advanceTimersByTime(200));
    expect(p.onCommand).not.toHaveBeenCalled();
    press('phase-more-revert', 150);
    expect(p.onCommand).toHaveBeenLastCalledWith('revert');
    lift('phase-more-revert');
    press('phase-more-reveal', 150);
    expect(p.onCommand).toHaveBeenLastCalledWith('reveal');
    lift('phase-more-reveal');

    press('phase-hold-dial', 50);
    const next = show({ scope: 'b' });
    act(() => jest.advanceTimersByTime(200));
    press('phase-hold-dial', 50);
    act(() => mockSwipe());
    act(() => jest.advanceTimersByTime(200));
    lift('phase-hold-dial');
    act(() => jest.advanceTimersByTime(200));
    press('phase-hold-dial', 50);
    expect(at('phase-more-revert')!.disabled).toBe(true);
    lift('phase-hold-dial');
    act(() => jest.advanceTimersByTime(200));
    for (const x of [p, next]) expect(x.primary!.onDone).not.toHaveBeenCalled();
    press('phase-hold-dial', 150);
    expect(next.primary!.onDone).toHaveBeenCalledTimes(1);
  });

  it('谁没连上写在头像后面，点开看名单', () => {
    show();
    expect(at('phase-people')!.textContent).toContain('乙没连上');
    click('phase-people');
    expect(at('devices-modal')!.textContent).toContain('一台在，一台没连上');
    click('devices-close-btn');
    expect(at('devices-modal')).toBeNull();
    const on = { id: 'd', name: '甲', face: null, online: true };
    expect(devicesTitle([])).toBe('还没有平板连上');
    expect(devicesTitle([on])).toBe('只连了一台');
    expect(devicesTitle([on, on])).toBe('两台都在');
    expect(devicesTitle([{ ...on, online: false }])).toBe('一台都没连上');
  });

  it('主持人在念时能让它停', () => {
    const { speech } = show({ speech: { paused: false, onToggle: jest.fn() } });
    expect(at('phase-tool-replay')).toBeNull();
    expect(at('phase-tool-speech')!.textContent).toContain('别念了');
    click('phase-tool-speech');
    expect(speech!.onToggle).toHaveBeenCalledTimes(1);
  });

  it('点旁边关掉', () => {
    const { onClose } = show();
    act(() => (dom.window.document.querySelector('[aria-label="关闭带本"]') as HTMLButtonElement).click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
