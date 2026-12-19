import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { DownloadView, type DownloadStackItem, type DownloadViewProps } from '../src/v2-pages/DownloadView';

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
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

const STACKS: DownloadStackItem[] = [
  { key: 'role', label: '角色本', progress: 100, image: null },
  { key: 'handbook', label: '流程手册', progress: 100, image: null },
  { key: 'truth', label: '真相复盘', progress: 30, image: null },
  { key: 'cards', label: '线索卡', progress: 0, image: null },
];

function renderDownload(props: Partial<DownloadViewProps> = {}) {
  const dom = setupDom();
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(
      <V2Provider dark glass="regular" reduced={false}>
        <DownloadView status="downloading" percent={61} stacks={STACKS} {...props} />
      </V2Provider>,
    );
  });
  return { dom, container, root };
}

describe('DownloadView', () => {
  it('下载中展示百分比、四叠逼真材料缩略图与禁用态下载中按钮', () => {
    const onEnter = jest.fn();
    const { container, root } = renderDownload({ onEnter });
    expect(container.querySelector('[data-testid="download-hero-title"]')?.textContent).toBe('61%');
    expect(container.querySelector('[data-testid="download-material-thumb-role"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="download-material-thumb-handbook"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="download-material-thumb-truth"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="download-material-thumb-cards"]')).not.toBeNull();
    const enter = container.querySelector('[data-testid="download-enter-btn"]') as HTMLElement;
    expect(enter.textContent).toBe('下载中');
    expect((enter as HTMLButtonElement).disabled).toBe(true);
    act(() => enter.click());
    expect(onEnter).toHaveBeenCalledTimes(0);
    act(() => root.unmount());
  });

  it('空间不够与断开状态展示对应按钮与回调', () => {
    const onRecheck = jest.fn();
    const onRetry = jest.fn();
    const { container, root } = renderDownload({
      status: 'shortage',
      availableMb: 12,
      requiredMb: 49,
      onRecheck,
    });
    expect(container.querySelector('[data-testid="download-hero-title"]')?.textContent).toBe('还差 37 MB');
    expect(container.querySelector('[data-testid="download-subtitle"]')?.textContent).toBe('可用 12 MB　需要 49 MB');
    const recheck = container.querySelector('[data-testid="download-recheck-btn"]') as HTMLElement;
    act(() => recheck.click());
    expect(onRecheck).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <DownloadView status="disconnected" percent={61} stacks={STACKS} onRetry={onRetry} />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="download-subtitle"]')?.textContent).toBe('和电脑断开了，连上后接着下');
    const retry = container.querySelector('[data-testid="download-retry-btn"]') as HTMLElement;
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('存好了状态切换为都存好了与开始按钮', () => {
    const { container, root } = renderDownload({ status: 'done', percent: 100 });
    expect(container.querySelector('[data-testid="download-hero-title"]')?.textContent).toBe('都存好了');
    expect(container.querySelector('[data-testid="download-enter-btn"]')?.textContent).toBe('开始');
    act(() => root.unmount());
  });
});
