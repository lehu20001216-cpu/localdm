import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { AdminTakeoverModal } from '../src/v2-pages/AdminTakeoverModal';
import { DisconnectConfirmModal } from '../src/v2-pages/DisconnectConfirmModal';

const { createRoot } = require('react-dom/client');

jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const stub = (name: string) => ({ children }: { children?: React.ReactNode }) => ReactMod.createElement('span', { 'data-svg': name }, children);
  return {
    __esModule: true,
    default: stub('Svg'),
    Circle: stub('Circle'),
    Defs: stub('Defs'),
    Ellipse: stub('Ellipse'),
    Path: stub('Path'),
    RadialGradient: stub('RadialGradient'),
    Rect: stub('Rect'),
    Stop: stub('Stop'),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: {
    Pan: () => ({ onStart: () => ({}), onUpdate: () => ({}), onEnd: () => ({}), onFinalize: () => ({}), activeOffsetX: () => ({}), failOffsetY: () => ({}) }),
  },
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));
jest.mock('react-native-reanimated', () => {
  const RN = require('react-native');
  return {
    __esModule: true,
    default: { View: RN.View, Text: RN.Text, createAnimatedComponent: (c: unknown) => c },
    Easing: {
      linear: (t: number) => t,
      bezier: () => (t: number) => t,
      out: (fn: (t: number) => number) => fn,
      in: (fn: (t: number) => number) => fn,
      inOut: (fn: (t: number) => number) => fn,
      cubic: (t: number) => t,
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withRepeat: (v: number) => v,
    withSequence: (...vals: number[]) => vals[vals.length - 1] ?? 0,
    withTiming: (v: number) => v,
  };
});
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
}));
jest.mock('react-native', () => {
  const ReactMod = require('react');
  const flat = (s: unknown): Record<string, unknown> => {
    if (!s) return {};
    if (typeof s === 'function') return flat(s({ pressed: false }));
    if (Array.isArray(s)) return Object.assign({}, ...s.map(flat));
    return typeof s === 'object' ? (s as Record<string, unknown>) : {};
  };
  const makeEl = (tag: string, name: string) =>
    ReactMod.forwardRef(({ children, style, testID, accessibilityLabel, accessibilityRole, nativeID, ...rest }: any, ref: any) =>
      ReactMod.createElement(
        tag,
        {
          ref,
          'data-testid': testID,
          'data-rn-component': name,
          'data-style': JSON.stringify(flat(style)),
          'aria-label': accessibilityLabel,
          role: accessibilityRole === 'header' ? 'heading' : accessibilityRole,
          id: nativeID,
          ...rest,
        },
        children,
      ),
    );
  const TextInput = ReactMod.forwardRef(
    ({ testID, value, onChangeText, maxLength, editable, accessibilityLabel, onSubmitEditing, onFocus, onBlur, style }: any, ref: any) =>
      ReactMod.createElement('input', {
        ref,
        'data-testid': testID,
        'data-style': JSON.stringify(flat(style)),
        value: value ?? '',
        disabled: editable === false,
        maxLength: maxLength === undefined ? undefined : maxLength,
        'aria-label': accessibilityLabel,
        onInput: (e: any) => onChangeText?.(e.target.value),
        onChange: (e: any) => onChangeText?.(e.target.value),
        onKeyDown: (e: any) => {
          if (e.key === 'Enter') onSubmitEditing?.();
        },
        onFocus,
        onBlur,
      }),
  );
  const Pressable = ReactMod.forwardRef(
    ({ children, onPress, disabled, testID, accessibilityLabel, accessibilityRole, style }: any, ref: any) =>
      ReactMod.createElement(
        'button',
        {
          ref,
          type: 'button',
          'data-testid': testID,
          'data-style': JSON.stringify(flat(style)),
          disabled: !!disabled,
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          onClick: disabled ? undefined : onPress,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  );
  const ScrollView = ReactMod.forwardRef(
    ({ children, style, contentContainerStyle, testID }: any, ref: any) =>
      ReactMod.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-rn-component': 'ScrollView',
          'data-style': JSON.stringify(flat(style)),
          'data-content-style': JSON.stringify(flat(contentContainerStyle)),
        },
        children,
      ),
  );
  return {
    Platform: { OS: 'web', select: (m: any) => m.web ?? m.default },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T): T => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      flatten: flat,
    },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    useColorScheme: () => 'dark',
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(true),
      addEventListener: () => ({ remove: () => {} }),
    },
    View: makeEl('div', 'View'),
    Text: makeEl('span', 'Text'),
    TextInput,
    Pressable,
    ScrollView,
    ActivityIndicator: ({ testID }: any) => ReactMod.createElement('span', { 'data-testid': testID ?? 'spinner' }, '...'),
  };
});

function mountWithV2(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = (global as any).window;
  const prevDocument = (global as any).document;
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(
      <V2Provider dark glass="regular" reduced>
        {element}
      </V2Provider>,
    );
  });
  return {
    container,
    dom,
    unmount: () => {
      act(() => root.unmount());
      (global as any).window = prevWindow;
      (global as any).document = prevDocument;
    },
  };
}

function readStyle(el: Element | null): Record<string, any> {
  if (!el) return {};
  return JSON.parse(el.getAttribute('data-style') ?? '{}');
}

describe('两个弹窗照稿统一为 .dg.m 与连接页分格输入', () => {
  it('AdminTakeoverModal 使用「输入管理员接管码」标题、圆形主按钮「接管」、6格下划线输入，错码时在说明行位置显示错误', async () => {
    const onClose = jest.fn();
    const onSubmit = jest.fn().mockResolvedValue({
      ok: false,
      isAdmin: false,
      code: 'INVALID_PIN',
      remainingAttempts: 4,
      message: '接管码错误，还可再试 4 次。',
    });
    const { container, dom, unmount } = mountWithV2(
      <AdminTakeoverModal visible onClose={onClose} onSubmit={onSubmit} />,
    );
    try {
      const heading = container.querySelector('[role="heading"]');
      expect(heading?.textContent).toBe('输入管理员接管码');

      const submitBtn = container.querySelector('[data-testid="admin-takeover-submit-btn"]') as HTMLButtonElement;
      expect(submitBtn.textContent).toContain('接管');
      expect(submitBtn.textContent).not.toContain('确认接管');
      const submitStyle = readStyle(submitBtn);
      expect(submitStyle.width).toBe(104);
      expect(submitStyle.height).toBe(104);
      expect(submitStyle.borderRadius).toBeGreaterThanOrEqual(52);

      // 复用连接页分格输入（.rm 风格下划线格，无四边框盒子）
      const boxes = container.querySelector('[data-testid="admin-takeover-pin-boxes"]');
      expect(boxes?.children.length).toBe(7); // 6 cells + 1 hidden input
      const firstCellStyle = readStyle(boxes?.children[0] ?? null);
      expect(firstCellStyle.borderBottomWidth).toBe(2);

      // 无 maxLength 截断
      const input = container.querySelector('[data-testid="admin-takeover-pin-input"]') as HTMLInputElement;
      expect(input.getAttribute('maxlength')).toBeNull();

      const nativeSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        nativeSetter.call(input, '123456');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      await act(async () => {
        submitBtn.click();
      });

      const err = container.querySelector('[data-testid="admin-takeover-error"]');
      expect(err?.textContent).toContain('还可再试 4 次');
      // 错码时说明行位置直接展示错误文字，不再叠独立大红框背景/边框
      const errStyle = readStyle(err);
      expect(errStyle.borderWidth).toBeUndefined();
    } finally {
      unmount();
    }
  });

  it('DisconnectConfirmModal 使用「断开主持电脑？」标题、取消文字按钮 + 圆形主按钮「断开」并保留原行为', () => {
    const onCancel = jest.fn();
    const onConfirm = jest.fn();
    const { container, unmount } = mountWithV2(
      <DisconnectConfirmModal visible onCancel={onCancel} onConfirm={onConfirm} />,
    );
    try {
      const heading = container.querySelector('[role="heading"]');
      expect(heading?.textContent).toBe('断开主持电脑？');

      const cancelBtn = container.querySelector('[data-testid="disconnect-confirm-stay"]') as HTMLButtonElement;
      const leaveBtn = container.querySelector('[data-testid="disconnect-confirm-leave"]') as HTMLButtonElement;
      expect(cancelBtn.textContent).toBe('取消');
      expect(leaveBtn.textContent).toBe('断开');

      const leaveStyle = readStyle(leaveBtn);
      expect(leaveStyle.width).toBe(104);
      expect(leaveStyle.height).toBe(104);
      expect(leaveStyle.borderRadius).toBeGreaterThanOrEqual(52);

      act(() => cancelBtn.click());
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onConfirm).not.toHaveBeenCalled();

      act(() => leaveBtn.click());
      expect(onConfirm).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });
});
