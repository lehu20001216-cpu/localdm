import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { AdminNoticeBanner, ChatAvatarThumb } from '../src/v2-pages/kitExtra';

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
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    ReduceMotion: { Never: 'never' },
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withDelay: (_delay: unknown, v: unknown) => v,
    withTiming: (v: unknown) => v,
    withRepeat: (v: unknown) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: { announceForAccessibility: () => {} },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: Record<string, unknown>) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && typeof onPress === 'function' && onPress(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function withDom(run: (container: HTMLElement, root: { render: (n: React.ReactNode) => void; unmount: () => void }) => void) {
  return () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (global as Record<string, unknown>).window = dom.window;
    (global as Record<string, unknown>).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      run(container, root);
    } finally {
      act(() => root.unmount());
    }
  };
}

describe('Tablet v2 design alignment', () => {
  it('ChatAvatarThumb 在名称为空白时绝不渲染问号占位', withDom((container, root) => {
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <ChatAvatarThumb avatar={{ kind: 'initials', name: '   ' }} size={48} />
        </V2Provider>,
      );
    });
    expect(container.textContent).not.toContain('?');
    expect(container.textContent?.trim().length).toBeGreaterThan(0);
  }));

  it('AdminNoticeBanner 支持自定义 testID 并展示管理员提示', withDom((container, root) => {
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <AdminNoticeBanner visible testID="lobby-admin-notice" />
        </V2Provider>,
      );
    });
    const banner = container.querySelector('[data-testid="lobby-admin-notice"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('你是管理员，由你带大家进入下一环节');
  }));
});
