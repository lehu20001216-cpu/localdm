import React, { act } from 'react';
import { BackHandler, Platform } from 'react-native';
import { JSDOM } from 'jsdom';
import { TabletApi, type AdminTakeoverResult, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { AppState } from '../src/data/appState';
import { AndroidSystemUi } from '../src/components/androidSystemUi';
import { V2Provider } from '../src/v2/theme';
import { Devices } from '../src/v3/Devices';
import { Phase } from '../src/v3/Phase';
import { Takeover } from '../src/v3/Takeover';
import { phaseProps } from './helpers/phaseProps';

const { createRoot } = require('react-dom/client');

let mockWindowSize = { width: 1194, height: 834 };

function dispatchAndroidBack(): boolean {
  return (BackHandler as unknown as { __dispatch: () => boolean }).__dispatch();
}

jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: {
    Pan: () => {
      const chain: Record<string, any> = new Proxy({}, { get: () => () => chain });
      return chain;
    },
  },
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
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, cubic: () => 0, ease: () => 0 },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => ({ value: 0 }),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withRepeat: (v: any) => v,
    withSequence: (...args: any[]) => args[args.length - 1],
    withDelay: (_d: number, v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const backListeners = new Set<() => boolean>();
  const platform: { OS: string; select: <T>(spec: Record<string, T>) => T | undefined } = {
    OS: 'ios',
    select: (spec) => spec[platform.OS] ?? spec.default,
  };
  return {
    KeyboardAvoidingView: ({ children }: any) => children,
    Platform: platform,
    BackHandler: {
      addEventListener: (_event: string, cb: () => boolean) => {
        backListeners.add(cb);
        return {
          remove: () => {
            backListeners.delete(cb);
          },
        };
      },
      __dispatch: () => {
        for (const listener of [...backListeners]) {
          if (listener()) return true;
        }
        return false;
      },
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    useWindowDimensions: () => mockWindowSize,
    ActivityIndicator: () => React.createElement('span', { 'data-testid': 'activity-indicator' }),
    View: ({ children, testID, pointerEvents }: any) =>
      React.createElement('div', { 'data-testid': testID, 'data-pointer-events': pointerEvents }, children),
    ScrollView: ({ children, testID }: any) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID, accessibilityRole }: any) =>
      React.createElement('span', { 'data-testid': testID, role: accessibilityRole }, children),
    TextInput: React.forwardRef(({ value, onChangeText, testID, accessibilityLabel, editable, maxLength, onSubmitEditing }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ focus: () => {} }));
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        maxLength,
        disabled: editable === false,
        onChange: (e: any) => onChangeText?.(e.target.value),
        onInput: (e: any) => onChangeText?.(e.target.value),
        onKeyDown: (e: any) => {
          if (e.key === 'Enter') onSubmitEditing?.();
        },
      });
    }),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel, accessibilityRole }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole ?? 'button',
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

function jsonResponse(status: number, body: unknown): HttpResponseLike {
  const text = JSON.stringify(body);
  return {
    status,
    headers: { get: () => 'application/json' },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text,
  };
}

function mountWithV2(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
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
    unmount: () => {
      act(() => root.unmount());
      dom.window.close();
    },
  };
}

describe('TabletApi.takeoverAdmin & AppState.takeoverAdmin', () => {
  it('handles 200 OK and all structured server error codes with remainingAttempts', async () => {
    const scenarios: Array<{
      status: number;
      body: Record<string, unknown>;
      expectedCode: string;
      expectedOk: boolean;
      expectedRemaining?: number;
      messageSubstr: string;
    }> = [
      { status: 200, body: { ok: true, isAdmin: true, code: 'OK', message: '已接管管理员权限。' }, expectedCode: 'OK', expectedOk: true, messageSubstr: '已接管' },
      { status: 403, body: { ok: false, code: 'INVALID_PIN', remainingAttempts: 3, message: '接管码错误。' }, expectedCode: 'INVALID_PIN', expectedOk: false, expectedRemaining: 3, messageSubstr: '3' },
      { status: 429, body: { ok: false, code: 'LOCKED_OUT', remainingAttempts: 0, message: '错误次数过多，接管码已锁定，请在电脑端重新生成。' }, expectedCode: 'LOCKED_OUT', expectedOk: false, expectedRemaining: 0, messageSubstr: '锁定' },
      { status: 410, body: { ok: false, code: 'PIN_EXPIRED', message: '接管码已过期，请在电脑端重新生成。' }, expectedCode: 'PIN_EXPIRED', expectedOk: false, messageSubstr: '已过期' },
      { status: 404, body: { ok: false, code: 'NO_ACTIVE_PIN', message: '电脑端未开启管理员接管码。' }, expectedCode: 'NO_ACTIVE_PIN', expectedOk: false, messageSubstr: '未开启' },
      { status: 503, body: { ok: false, code: 'STORAGE_FAILED', message: '管理员权限保存失败，请重试。' }, expectedCode: 'STORAGE_FAILED', expectedOk: false, messageSubstr: '保存失败' },
      { status: 403, body: { ok: false, code: 'INVALID_DEVICE', message: '设备凭据无效。' }, expectedCode: 'INVALID_DEVICE', expectedOk: false, messageSubstr: '设备凭据' },
      { status: 401, body: { ok: false, code: 'NO_SESSION_KEY', message: '请先加入本局。' }, expectedCode: 'NO_SESSION_KEY', expectedOk: false, messageSubstr: '先加入' },
    ];

    for (const s of scenarios) {
      let sentUrl = '';
      let sentBody = '';
      const fetchImpl: FetchLike = async (input, init) => {
        sentUrl = input;
        sentBody = String(init?.body ?? '');
        return jsonResponse(s.status, s.body);
      };
      const api = new TabletApi('http://192.168.1.5:5188', 'dev-1', fetchImpl, 'secret-1');
      const res = await api.takeoverAdmin('482910');
      expect(sentUrl).toBe('http://192.168.1.5:5188/tablet/admin/takeover');
      expect(JSON.parse(sentBody)).toEqual({ pin: '482910' });
      expect(res.ok).toBe(s.expectedOk);
      expect(res.code).toBe(s.expectedCode);
      expect(res.remainingAttempts).toBe(s.expectedRemaining);
      expect(res.message).toContain(s.messageSubstr);
    }
  });

  it('AppState.takeoverAdmin refreshes session state immediately on 200 OK', async () => {
    const app = new AppState();
    const api = new TabletApi('http://192.168.1.5:5188', 'dev-1', async () =>
      jsonResponse(200, { ok: true, isAdmin: true, code: 'OK', message: '已接管管理员权限。' }),
    'secret-1');
    app.api = api;
    const refreshSpy = jest.spyOn(app, 'refreshNow').mockResolvedValue();

    const result = await app.takeoverAdmin('654321');
    expect(result.ok).toBe(true);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockRestore();
  });
});

const typePin = (container: HTMLElement, pin: string) => {
  for (const digit of pin) act(() => (container.querySelector(`[data-testid="admin-takeover-key-${digit}"]`) as HTMLButtonElement).click());
};
const typed = (container: HTMLElement) => container.querySelector('[data-testid="admin-takeover-pin"]')!.textContent;
const WRONG = { ok: false, isAdmin: false, code: 'INVALID_PIN' as const, remainingAttempts: 4, message: '接管码错误，还可再试 4 次。' };
const RIGHT = { ok: true, isAdmin: true, code: 'OK' as const, message: '已接管管理员权限。' };

describe('接管码和不是管理员时的入口', () => {
  it('输满六位自动去试；不对就清空、说还能试几次；对了就关掉', async () => {
    const onClose = jest.fn(), onSubmit = jest.fn().mockResolvedValueOnce(WRONG).mockResolvedValueOnce(RIGHT);
    const { container, unmount } = mountWithV2(<Takeover visible onClose={onClose} onSubmit={onSubmit} />);
    typePin(container, '48291');
    act(() => (container.querySelector('[data-testid="admin-takeover-key-del"]') as HTMLButtonElement).click());
    expect(typed(container)).toBe('4829');
    expect(onSubmit).not.toHaveBeenCalled();

    typePin(container, '10');
    await act(async () => {});
    expect(onSubmit).toHaveBeenCalledWith('482910');
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="admin-takeover-error"]')?.textContent).toContain('还可再试 4 次');
    expect(typed(container)).toBe('');

    typePin(container, '482911');
    await act(async () => {});
    expect(onSubmit).toHaveBeenLastCalledWith('482911');
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('电脑没回应时说清楚，还能再输', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error('network'));
    const { container, unmount } = mountWithV2(<Takeover visible onClose={jest.fn()} onSubmit={onSubmit} />);
    typePin(container, '482910');
    await act(async () => {});
    expect(container.querySelector('[data-testid="admin-takeover-error"]')?.textContent).toContain('电脑没回应');
    typePin(container, '1');
    expect(typed(container)).toBe('1');
    unmount();
  });

  it('同一下连点第六位只提交一次', async () => {
    const onSubmit = jest.fn(() => new Promise<AdminTakeoverResult>(() => {}));
    const { container, unmount } = mountWithV2(<Takeover visible onClose={jest.fn()} onSubmit={onSubmit} />);
    typePin(container, '48291');
    const zero = container.querySelector('[data-testid="admin-takeover-key-0"]') as HTMLButtonElement;
    act(() => { zero.click(); zero.click(); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('平板列表和带本面板里，不是管理员才有「换我来当管理员」', () => {
    const onTakeover = jest.fn();
    const one = [{ id: 'd1', name: '沈知微', face: null, online: true, isAdmin: true }];
    const list = mountWithV2(<Devices visible devices={one} onClose={() => {}} onTakeover={onTakeover} />);
    act(() => (list.container.querySelector('[data-testid="devices-takeover-admin-btn"]') as HTMLButtonElement).click());
    expect(onTakeover).toHaveBeenCalledTimes(1);
    list.unmount();

    const mine = mountWithV2(<Devices visible devices={one} onClose={() => {}} />);
    expect(mine.container.querySelector('[data-testid="devices-takeover-admin-btn"]')).toBeNull();
    mine.unmount();

    const phase = mountWithV2(<Phase {...phaseProps({ isAdmin: false, admins: '张三', onTakeover })} />);
    const footer = phase.container.querySelector('[data-testid="phase-player-footer"]')!;
    expect(footer.textContent).toContain('管理员是张三');
    act(() => (footer.querySelector('[data-testid="phase-takeover-admin-btn"]') as HTMLButtonElement).click());
    expect(onTakeover).toHaveBeenCalledTimes(2);
    phase.unmount();
  });

  it('intercepts Android hardware Back ahead of Phase and blocks dismissal while submitting', async () => {
    const prevOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    const onCloseDrawer = jest.fn();
    const onCloseModal = jest.fn();
    let resolveSubmit!: (value: AdminTakeoverResult) => void;
    const onSubmit = jest.fn(
      () =>
        new Promise<AdminTakeoverResult>((resolve) => {
          resolveSubmit = resolve;
        }),
    );

    const { container, unmount } = mountWithV2(
      <>
        <AndroidSystemUi />
        <Phase {...phaseProps({ onClose: onCloseDrawer, isAdmin: false, onTakeover: () => {} })} />
        <Takeover visible onClose={onCloseModal} onSubmit={onSubmit} />
      </>,
    );

    try {
      // Idle: Android Back closes Takeover and does NOT close Phase.
      let handled = false;
      act(() => {
        handled = dispatchAndroidBack();
      });
      expect(handled).toBe(true);
      expect(onCloseModal).toHaveBeenCalledTimes(1);
      expect(onCloseDrawer).not.toHaveBeenCalled();

      // Enter 6-digit PIN and start submitting.
      typePin(container, '482910');
      expect(onSubmit).toHaveBeenCalledTimes(1);

      // While submitting: Android Back closes neither Takeover nor Phase.
      act(() => {
        handled = dispatchAndroidBack();
      });
      expect(handled).toBe(true);
      expect(onCloseModal).toHaveBeenCalledTimes(1);
      expect(onCloseDrawer).not.toHaveBeenCalled();

      // Once submission finishes with an error, Android Back can close Takeover again.
      await act(async () => {
        resolveSubmit(WRONG);
      });
      act(() => {
        handled = dispatchAndroidBack();
      });
      expect(handled).toBe(true);
      expect(onCloseModal).toHaveBeenCalledTimes(2);
      expect(onCloseDrawer).not.toHaveBeenCalled();
    } finally {
      unmount();
      (Platform as { OS: string }).OS = prevOS;
    }
  });
});
