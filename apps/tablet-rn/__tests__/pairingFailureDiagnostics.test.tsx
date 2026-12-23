import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import { AppStateProvider } from '../src/data/AppStateContext';
import { WaitingScreen } from '../src/screens/WaitingScreen';

const { createRoot } = require('react-dom/client');

jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));
jest.mock('../src/data/friction', () => ({
  friction: { bind: jest.fn(), tap: jest.fn(), request: () => () => {}, snapshot: jest.fn(async () => {}) },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaInsetsContext: require('react').createContext({ top: 0, right: 0, bottom: 0, left: 0 }),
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
    maxPointers: chain,
    onEnd: chain,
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
    useReducedMotion: () => true,
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (v: Record<string, unknown>) => v.ios ?? v.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, accessibilityLabel }: { children?: React.ReactNode; testID?: string; accessibilityLabel?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
    Text: ({ children, testID, accessibilityRole }: { children?: React.ReactNode; testID?: string; accessibilityRole?: string }) =>
      React.createElement('span', { 'data-testid': testID, role: accessibilityRole }, children),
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
    useColorScheme: () => 'dark',
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
    },
  };
});

describe('Pairing failure diagnostics (AppState.connect -> WaitingScreen)', () => {
  test('connect 失败时保留 linkFailureText 并在 WaitingScreen 展示诊断与重试/更换主机操作', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

    const refusingFetch = jest.fn(async () => {
      throw new TypeError('Failed to fetch: ECONNREFUSED');
    });
    const app = new AppState();
    app.setTestTransport({
      fetchFn: refusingFetch as any,
      liveConnector: (() => ({ close: () => {} })) as any,
    });
    const root = createRoot(dom.window.document.getElementById('root'));

    try {
      await act(async () => {
        await app.connect('192.168.1.99:5188');
      });

      // REQ-0307：地址连不上就留在连接页，方便原地改
      expect(app.stage).toBe('connect');
      expect(app.online).toBe(false);
      expect(app.linkFailure).toBe('refused');
      expect(app.linkFailureText).toContain('192.168.1.99:5188');

      jest.useFakeTimers();
      await act(async () => {
        root.render(
          <AppStateProvider state={app}>
            <WaitingScreen />
          </AppStateProvider>,
        );
      });

      const hint = dom.window.document.querySelector('[data-testid="waiting-status"]');
      expect(hint?.textContent).toContain(app.linkFailureText);

      // 断开超过 8 秒才给「再连一次」
      expect(dom.window.document.querySelector('[data-testid="waiting-retry"]')).toBeNull();
      await act(async () => { jest.advanceTimersByTime(8000); });
      const refreshSpy = jest.spyOn(app, 'refreshNow');
      const retryBtn = dom.window.document.querySelector('[data-testid="waiting-retry"]') as HTMLButtonElement;
      expect(retryBtn).not.toBeNull();
      expect(retryBtn.textContent).toBe('再连一次');
      await act(async () => {
        retryBtn.click();
      });
      expect(refreshSpy).toHaveBeenCalledTimes(1);

      const disconnectSpy = jest.spyOn(app, 'disconnect');
      const switchBtn = dom.window.document.querySelector('[data-testid="lobby-change-pc-btn"]') as HTMLButtonElement;
      expect(switchBtn).not.toBeNull();
      expect(switchBtn.textContent).toBe('换电脑');
      await act(async () => {
        switchBtn.click();
      });
      // 先问一句再断
      expect(disconnectSpy).not.toHaveBeenCalled();
      expect(app.leaveAsked).toBe(true);
      expect(app.stage).toBe('connect');
    } finally {
      jest.useRealTimers();
      await act(async () => root.unmount());
      app.dispose();
      dom.window.close();
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });
});
