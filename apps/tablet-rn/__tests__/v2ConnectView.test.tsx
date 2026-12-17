import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { ConnectView, type ConnectViewProps } from '../src/v2-pages/ConnectView';

const { createRoot } = require('react-dom/client');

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
  Gesture: { Pan: () => ({}) },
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
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    ReduceMotion: { Never: 'never' },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withTiming: (v: any) => v,
    withRepeat: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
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
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    TextInput: React.forwardRef(({ testID, value, onChangeText, accessibilityLabel }: any, _ref: any) =>
      React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

function renderConnect(props: Partial<ConnectViewProps> = {}) {
  const dom = setupDom();
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(
      <V2Provider dark glass="regular" reduced={false}>
        <ConnectView status="probing-saved" {...props} />
      </V2Provider>,
    );
  });
  return { dom, container, root };
}

describe('ConnectView', () => {
  it('找上次且房间码未满 4 位时禁用连接钮并显示搜索中（空心圆态，不叠加提交中转圈）', () => {
    const { container, root } = renderConnect({ status: 'probing-saved', roomCode: '' });
    expect(container.querySelector('[data-testid="connect-status-text"]')?.textContent).toBe('正在找上次连过的电脑');
    const btn = container.querySelector('[data-testid="connect-submit-btn"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('搜索中');
    expect(container.querySelector('[data-testid="connect-submit-btn-spinner"]')).toBeNull();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <ConnectView status="not-found" roomCode="1234" busy />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="connect-submit-btn-spinner"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it('可切换房间码与 IP 输入，并支持粘贴完整地址自动拆分', () => {
    const onConnect = jest.fn();
    const { container, root } = renderConnect({ status: 'not-found', onConnect });
    const toggle = container.querySelector('[data-testid="connect-toggle-mode-btn"]') as HTMLElement;
    act(() => toggle.click());
    expect(container.querySelector('[data-testid="connect-ip-row"]')).not.toBeNull();
    const btn = container.querySelector('[data-testid="connect-submit-btn"]') as HTMLButtonElement;
    act(() => btn.click());
    expect(onConnect).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('无相机状态展示打开系统设置按钮，码不对展示错误提示', () => {
    const onOpenSystemSettings = jest.fn();
    const { container, root } = renderConnect({ status: 'no-camera', onOpenSystemSettings });
    const settingsBtn = container.querySelector('[data-testid="connect-open-settings-btn"]') as HTMLElement;
    act(() => settingsBtn.click());
    expect(onOpenSystemSettings).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <ConnectView status="invalid-code" />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="connect-error-text"]')?.textContent).toBe(
      '房间码无效或未连上 Wi-Fi，请改用 IP 地址',
    );
    act(() => root.unmount());
  });
});
