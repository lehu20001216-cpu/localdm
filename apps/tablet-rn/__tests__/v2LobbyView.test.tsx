import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { LobbyView, type LobbyStoryItem, type LobbyViewProps } from '../src/v2-pages/LobbyView';

const { createRoot } = require('react-dom/client');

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
    enabled: chain,
    minDistance: chain,
    activeOffsetX: chain,
    failOffsetY: chain,
    onStart: chain,
    onUpdate: chain,
    onEnd: chain,
    onFinalize: chain,
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain },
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
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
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
    View: ({ children, testID, accessibilityLabel }: { children?: React.ReactNode; testID?: string; accessibilityLabel?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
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
          onMouseUp: () => !disabled && onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

const STORIES: LobbyStoryItem[] = [
  {
    id: 's0',
    title: '请将我深埋',
    playerCount: 6,
    durationLabel: '约 240 分钟',
    cover: null,
    synopsis: '大纲简介',
    roles: [
      { id: 'r0', name: '甲', intro: '甲的公开简介' },
      { id: 'r1', name: '乙' },
    ],
  },
  {
    id: 's1',
    title: '年轮',
    playerCount: 5,
    cover: null,
    roles: [{ id: 'r2', name: '丙' }],
  },
];

function renderLobby(props: Partial<LobbyViewProps> = {}) {
  const dom = setupDom();
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(
      <V2Provider dark glass="regular" reduced={false}>
        <LobbyView stories={STORIES} hostAddress="192.168.1.20" {...props} />
      </V2Provider>,
    );
  });
  return { dom, container, root };
}

describe('LobbyView', () => {
  it('空状态展示刷新按钮并触发回调', () => {
    const onRefresh = jest.fn();
    const { container, root } = renderLobby({ stories: [], onRefresh });
    expect(container.textContent).toContain('电脑上还没有导入剧本');
    const btn = container.querySelector('[data-testid="lobby-refresh-btn"]') as HTMLElement;
    act(() => {
      btn.click();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('选本状态支持切剧本、点角色看简介与管理员按住选定', () => {
    jest.useFakeTimers();
    const onSelectStory = jest.fn();
    const { container, root } = renderLobby({ isAdmin: true, holdMs: 200, onSelectStory });
    expect(container.querySelector('[data-testid="lobby-synopsis"]')?.textContent).toBe('大纲简介');

    const role0 = container.querySelector('[data-testid="lobby-role-0"]') as HTMLElement;
    act(() => role0.click());
    expect(container.querySelector('[data-testid="lobby-synopsis"]')?.textContent).toBe('甲的公开简介');

    const role1 = container.querySelector('[data-testid="lobby-role-1"]') as HTMLElement;
    act(() => role1.click());
    expect(container.querySelector('[data-testid="lobby-synopsis"]')?.textContent).toBe('角色档案尚未公开。');

    const hold = container.querySelector('[data-testid="lobby-hold-select"]') as HTMLElement;
    act(() => {
      hold.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(220);
    });
    expect(onSelectStory).toHaveBeenCalledWith(STORIES[0]);

    const cover1 = container.querySelector('[data-testid="lobby-cover-s1"]') as HTMLElement;
    act(() => cover1.click());
    expect(container.querySelector('[data-testid="lobby-story-title"]')?.textContent).toBe('年轮');

    act(() => root.unmount());
    jest.useRealTimers();
  });

  it('非管理员隐藏按住圆钮，已选定展示平板等待名单', () => {
    const { container, root } = renderLobby({ isAdmin: false });
    expect(container.querySelector('[data-testid="lobby-hold-select"]')).toBeNull();
    expect(container.textContent).toContain('等管理员选剧本');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <LobbyView
            stories={STORIES}
            selected
            peers={[
              { id: 'p0', label: '我的 iPad', isSelf: true },
              { id: 'p1', label: '平板 2' },
            ]}
          />
        </V2Provider>,
      );
    });
    expect(container.textContent).toContain('已选定《请将我深埋》，等其他平板');
    expect(container.textContent).toContain('我的 iPad');
    act(() => root.unmount());
  });

  it('相邻剧本有公开封面图时渲染实图，无图时渲染清晰竖排封面回退', () => {
    const withCover: LobbyStoryItem[] = [
      { ...STORIES[0]!, cover: { uri: 'data:image/jpeg;base64,/9j/4AAQ' } },
      { ...STORIES[1]!, cover: null, paletteIndex: 2 },
    ];
    const { container, root } = renderLobby({ stories: withCover });
    expect(container.querySelector('[data-testid="story-public-cover-image"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="story-cover-title-fallback"]')).not.toBeNull();
    act(() => root.unmount());
  });
});
