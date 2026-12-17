import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { RECONNECT_STALL_MS, WaitingView, type WaitingViewProps } from '../src/v2-pages/WaitingView';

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

function makeProps(overrides: Partial<WaitingViewProps> = {}): WaitingViewProps {
  return {
    mode: 'waiting',
    hostAddress: '192.168.1.20',
    peers: [
      { id: 'p0', label: '我的 iPad', isSelf: true },
      { id: 'p1', label: '平板 2' },
      { id: 'p2', label: '平板 3' },
      { id: 'p3', label: '平板 4' },
    ],
    deviceCount: 6,
    modalDevices: [
      { id: 'd0', name: '小野可可', avatar: { kind: 'initials', name: '小' }, isSelf: true, isAdmin: true, online: true },
      { id: 'd1', name: '森田木果', avatar: { kind: 'initials', name: '森' }, online: true },
    ],
    readiness: { role: true, cards: true, handbook: false, truth: false },
    openedStory: { title: '请将我深埋', playerCount: 6, cover: null, paletteIndex: 0 },
    onChangePc: jest.fn(),
    onEnterRolePick: jest.fn(),
    onOpenSettings: jest.fn(),
    ...overrides,
  };
}

describe('WaitingView', () => {
  it('覆盖等待/齐了/重连/打开了四种状态与选角/换电脑回调', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onChangePc = jest.fn();
    const onEnterRolePick = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'waiting', onChangePc })} />
        </V2Provider>,
      );
    });
    let txt = dom.window.document.body.textContent ?? '';
    expect(txt).toContain('已连 192.168.1.20');
    expect(txt).toContain('6 台平板');
    expect(txt).toContain('等主持人打开剧本');
    expect(txt).toContain('我的 iPad');
    expect(txt).toContain('角色本');
    expect(txt).not.toMatch(/[✓✔→←›]/);
    expect(dom.window.document.querySelector('[data-testid="waiting-readiness-row"]')?.getAttribute('aria-label')).toBe('正在整理材料');

    act(() => {
      (dom.window.document.querySelector('[data-testid="waiting-change-pc-btn"]') as HTMLButtonElement).click();
    });
    expect(onChangePc).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'ready', readiness: { role: true, cards: true, handbook: true, truth: true } })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="waiting-readiness-row"]')?.getAttribute('aria-label')).toBe('材料已齐');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'reconnecting' })} />
        </V2Provider>,
      );
    });
    txt = dom.window.document.body.textContent ?? '';
    expect(txt).toContain('正在重连 192.168.1.20');
    expect(txt).toContain('正在连接主持电脑');

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'opened', onEnterRolePick })} />
        </V2Provider>,
      );
    });
    txt = dom.window.document.body.textContent ?? '';
    expect(txt).toContain('主持人打开了');
    expect(txt).toContain('请将我深埋');
    expect(txt).toContain('六人');
    expect(txt).toContain('选角');

    act(() => {
      (dom.window.document.querySelector('[data-testid="waiting-pick-btn"]') as HTMLButtonElement).click();
    });
    expect(onEnterRolePick).toHaveBeenCalledTimes(1);
  });

  it('内置平板弹窗可打开并点空白关闭，支持管理员条与空设备/缺图降级', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced>
          <WaitingView
            {...makeProps({
              mode: 'waiting',
              peers: [],
              deviceCount: 0,
              modalDevices: [],
              adminNotice: true,
            })}
          />
        </V2Provider>,
      );
    });
    const txt = dom.window.document.body.textContent ?? '';
    expect(txt).toContain('0 台平板');
    expect(txt).toContain('等待其他平板加入');
    expect(txt).toContain('你是管理员，由你带大家进入下一环节');
    expect(txt).not.toMatch(/[✓✔→←›]/);

    act(() => {
      (dom.window.document.querySelector('[data-testid="waiting-devices-btn"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="devices-modal"]')).not.toBeNull();
    expect(dom.window.document.body.textContent).toContain('暂无已连平板');

    act(() => {
      (dom.window.document.querySelector('[aria-label="关闭平板列表"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="devices-modal"]')).toBeNull();
  });

  it('重连超时后显示排查提示与恢复操作，切模式或卸载时清理定时器', () => {
    jest.useFakeTimers();
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onRetryReconnect = jest.fn();
    const onChangePc = jest.fn();

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'reconnecting', onRetryReconnect, onChangePc })} />
        </V2Provider>,
      );
    });

    // 超时前不展示恢复提示
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-recovery"]')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(RECONNECT_STALL_MS - 100);
    });
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-recovery"]')).toBeNull();

    // 达到阈值后展示排查提示、重试与换电脑按钮
    act(() => {
      jest.advanceTimersByTime(100);
    });
    const recovery = dom.window.document.querySelector('[data-testid="waiting-reconnect-recovery"]');
    expect(recovery).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-hint"]')?.textContent).toContain('重连时间较长');
    expect(recovery?.textContent).not.toMatch(/[✓✔→←›]/);

    // 点击重新连接：触发回调并重置超时计时器
    const retryBtn = dom.window.document.querySelector('[data-testid="waiting-retry-reconnect-btn"]') as HTMLButtonElement;
    expect(retryBtn).not.toBeNull();
    act(() => {
      retryBtn.click();
    });
    expect(onRetryReconnect).toHaveBeenCalledTimes(1);
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-recovery"]')).toBeNull();

    // 再次超时后点击换一台电脑
    act(() => {
      jest.advanceTimersByTime(RECONNECT_STALL_MS);
    });
    const switchBtn = dom.window.document.querySelector('[data-testid="waiting-reconnect-change-pc-btn"]') as HTMLButtonElement;
    expect(switchBtn).not.toBeNull();
    act(() => {
      switchBtn.click();
    });
    expect(onChangePc).toHaveBeenCalledTimes(1);

    // 切离 reconnecting 模式立即隐藏并清理定时器
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'waiting', onRetryReconnect, onChangePc })} />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-recovery"]')).toBeNull();

    // 重新进入 reconnecting 后不传 onRetryReconnect 也能正常渲染换电脑操作，并在卸载时清理定时器
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'reconnecting', onChangePc })} />
        </V2Provider>,
      );
    });
    act(() => {
      jest.advanceTimersByTime(RECONNECT_STALL_MS);
    });
    expect(dom.window.document.querySelector('[data-testid="waiting-retry-reconnect-btn"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="waiting-reconnect-change-pc-btn"]')).not.toBeNull();

    // 未到超时前卸载，推进定时器不应报错
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'waiting', onChangePc })} />
        </V2Provider>,
      );
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView {...makeProps({ mode: 'reconnecting', onChangePc })} />
        </V2Provider>,
      );
    });
    act(() => {
      root.unmount();
      jest.advanceTimersByTime(RECONNECT_STALL_MS * 2);
    });
    jest.useRealTimers();
  });

  it('配对失败时立即展示 linkFailureText，并提供重试与「更换主机/重新连接」按钮', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onRetryReconnect = jest.fn();
    const onChangePc = jest.fn();
    const failureText = '192.168.1.20:5188 上的平板服务没开。请确认电脑上软件开着；电脑左下角平板入口显示的地址和 192.168.1.20:5188 不一样时，点「重新扫码」。';

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <WaitingView
            {...makeProps({
              mode: 'reconnecting',
              linkFailureText: failureText,
              onRetryReconnect,
              onChangePc,
            })}
          />
        </V2Provider>,
      );
    });

    const hint = dom.window.document.querySelector('[data-testid="waiting-reconnect-hint"]');
    expect(hint?.textContent).toBe(failureText);
    const retryBtn = dom.window.document.querySelector('[data-testid="waiting-retry-reconnect-btn"]') as HTMLButtonElement;
    const switchBtn = dom.window.document.querySelector('[data-testid="waiting-reconnect-change-pc-btn"]') as HTMLButtonElement;
    expect(retryBtn).not.toBeNull();
    expect(retryBtn.textContent).toBe('重试');
    expect(switchBtn).not.toBeNull();
    expect(switchBtn.textContent).toBe('更换主机/重新连接');

    act(() => {
      retryBtn.click();
    });
    expect(onRetryReconnect).toHaveBeenCalledTimes(1);

    act(() => {
      switchBtn.click();
    });
    expect(onChangePc).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
