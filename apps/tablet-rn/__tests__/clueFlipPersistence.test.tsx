import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ClueZoom } from '../src/v2/ClueZoom';
import { type V2Clue } from '../src/v2/ClueCard';
import { V2Provider } from '../src/v2/theme';
import { AppState } from '../src/data/appState';

const { createRoot } = require('react-dom/client');

const mockPrefs = new Map<string, string>();
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockPrefs.get(key) ?? null),
  setPref: jest.fn(async (key: string, value: string) => {
    mockPrefs.set(key, value);
  }),
  removePref: jest.fn(async (key: string) => {
    mockPrefs.delete(key);
  }),
}));

let mockTapOnEnd: Array<(e: any, ok: boolean) => void> = [];

jest.mock('@react-native-masked-view/masked-view', () => {
  const ReactMod = require('react');
  return {
    __esModule: true,
    default: ({ children }: any) => ReactMod.createElement('div', null, children),
  };
});

jest.mock('expo-blur', () => {
  const ReactMod = require('react');
  return { BlurView: ({ children }: any) => ReactMod.createElement('div', null, children) };
});

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: any) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: jest.fn(async () => '0'.repeat(64)),
}));
jest.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { cache: '/tmp', document: '/tmp' },
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: {} },
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: any) => children ?? null,
}));

jest.mock('expo-image', () => {
  const ReactMod = require('react');
  return {
    Image: () => ReactMod.createElement('img', { 'data-testid': 'expo-image' }),
  };
});

jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const box = ({ children }: any) => ReactMod.createElement('div', null, children);
  return { __esModule: true, default: box, Svg: box, Defs: box, RadialGradient: box, Stop: () => null, Ellipse: () => null, Path: () => null, Rect: () => null, Circle: () => null, Line: () => null, Polyline: () => null };
});

jest.mock('react-native-gesture-handler', () => {
  const ReactMod = require('react');
  const make = (kind: string) => {
    const g: any = {
      kind,
      _onEnd: null,
      enabled: () => g,
      activeOffsetX: () => g,
      activeOffsetY: () => g,
      failOffsetX: () => g,
      failOffsetY: () => g,
      maxPointers: () => g,
      minDistance: () => g,
      maxDistance: () => g,
      maxDuration: () => g,
      numberOfTaps: () => g,
      runOnJS: () => g,
      onStart: () => g,
      onUpdate: () => g,
      onFinalize: () => g,
      onTouchesDown: () => g,
      onEnd: (fn: any) => {
        if (kind === 'tap') mockTapOnEnd.push(fn);
        return g;
      },
    };
    return g;
  };
  return {
    Gesture: {
      Pan: () => make('pan'),
      Pinch: () => make('pinch'),
      Tap: () => make('tap'),
      LongPress: () => make('longPress'),
      Simultaneous: (...args: any[]) => args[0],
      Exclusive: (...args: any[]) => args[0],
      Race: (...args: any[]) => args[0],
    },
    GestureDetector: ({ children }: any) => ReactMod.createElement('div', null, children),
  };
});

jest.mock('react-native-reanimated', () => {
  const ReactMod = require('react');
  const wrap = (Comp: any) => (props: any) => ReactMod.createElement(Comp, props);
  return {
    __esModule: true,
    default: {
      View: wrap('div'),
      Text: wrap('span'),
      createAnimatedComponent: (C: any) => C,
    },
    Easing: {
      linear: (t: number) => t,
      cubic: (t: number) => t,
      quad: (t: number) => t,
      bezier: () => (t: number) => t,
      out: (f: any) => f,
      in: (f: any) => f,
      inOut: (f: any) => f,
    },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useAnimatedProps: (fn: any) => fn(),
    useAnimatedStyle: (fn: any) => fn(),
    useSharedValue: (init: any) => ({ value: init }),
    withDecay: (v: any) => v,
    withDelay: (_ms: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
    withTiming: (v: any) => v,
  };
});

jest.mock('react-native', () => {
  const ReactMod = require('react');
  return {
    Platform: { OS: 'ios', select: (m: any) => m.ios ?? m.default },
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    View: ({ children, testID, style }: any) =>
      ReactMod.createElement('div', { 'data-testid': testID, 'data-style': style ? '1' : undefined }, children),
    Text: ({ children, testID }: any) =>
      ReactMod.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel }: any) =>
      ReactMod.createElement(
        'button',
        { 'data-testid': testID, 'aria-label': accessibilityLabel, disabled, onClick: onPress },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    Keyboard: { dismiss: () => {} },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      flatten: (s: any) => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).navigator = dom.window.navigator;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom.window.document.getElementById('root')!;
}

const SINGLE_OPENED: V2Clue = {
  id: 'single-1',
  group: '组一',
  order: 1,
  ratio: 0.72,
  backRatio: 0.72,
  hasBack: false,
  showBack: true,
  opened: true,
  seen: true,
  fresh: false,
};

describe('线索卡翻面状态一致性与本地持久化', () => {
  beforeEach(() => {
    mockPrefs.clear();
    mockTapOnEnd = [];
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('单面卡在大图里已翻到正面时，轻点卡面应写回翻面状态（调用 onFlip）而不是短暂偷看后弹回', async () => {
    const container = setupDom();
    const root = createRoot(container);
    const onFlip = jest.fn();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueZoom
            album={[SINGLE_OPENED]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            onStep={jest.fn()}
            image={() => ({ uri: 'https://example.test/single-1.jpg' })}
            groupName={(g) => g}
            onFlip={onFlip}
            onToggleSeen={jest.fn()}
            onClose={jest.fn()}
            onShown={jest.fn()}
          />
        </V2Provider>,
      );
    });

    const tap = mockTapOnEnd[mockTapOnEnd.length - 1];
    expect(typeof tap).toBe('function');
    await act(async () => {
      tap?.({ x: 597, y: 389 }, true);
    });

    expect(onFlip).toHaveBeenCalledWith('single-1');

    await act(async () => {
      root.unmount();
    });
  });

  it('翻面状态按 sessionId 本地持久化（不上报 PC），翻回背面不取消 seen，结束一局时清空', async () => {
    const app1 = new AppState();
    const postSpy = jest.fn(async () => ({ status: 200, text: async () => '{}' }));
    (app1 as any).api = {
      post: postSpy,
      inspectCard: jest.fn(),
      setCardView: jest.fn(),
      close: jest.fn(),
    };
    app1.catalog = {
      ...app1.catalog,
      sessionId: 'sess-flip-A',
      cards: [
        {
          cardId: 'c1',
          displayName: '线索1',
          groupName: '组一',
          sourceOrder: 1,
          isAvailable: true,
          hasBack: false,
          frontWidth: 100,
          frontHeight: 140,
        },
        {
          cardId: 'c2',
          displayName: '线索2',
          groupName: '组一',
          sourceOrder: 2,
          isAvailable: true,
          hasBack: false,
          frontWidth: 100,
          frontHeight: 140,
        },
      ],
    };
    (app1 as any).syncSessionId('sess-flip-A');

    // c1 翻到正面并标记 seen
    await app1.recordCardView('c1', { showBack: true });
    expect(postSpy).not.toHaveBeenCalled();
    expect(app1.cardView('c1').showBack).toBe(true);

    (app1 as any).cardViews.set('c1', { seen: true, showBack: true, version: 1 });
    // c2 翻到正面保持打开
    await app1.recordCardView('c2', { showBack: true });
    // c1 翻回背面：不应取消 seen，也不上报 PC
    await app1.recordCardView('c1', { showBack: false });
    expect(app1.cardView('c1').showBack).toBe(false);
    expect(app1.cardView('c1').seen).toBe(true);
    expect(postSpy).not.toHaveBeenCalled();

    const flush = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    // 等异步写盘
    await flush();

    // 模拟 App 重启：新 AppState 载入同一 sessionId
    const app2 = new AppState();
    app2.catalog = { ...app1.catalog };
    (app2 as any).syncSessionId('sess-flip-A');
    await flush();
    expect(app2.cardView('c1').showBack).toBe(false);
    expect(app2.cardView('c2').showBack).toBe(true);

    // 另一局不应串用翻面状态
    const app3 = new AppState();
    app3.catalog = { ...app1.catalog, sessionId: 'sess-flip-B' };
    (app3 as any).syncSessionId('sess-flip-B');
    await flush();
    expect(app3.cardView('c2').showBack).toBe(false);

    // 结束 sess-flip-A：清空该局本地翻面记录
    (app2 as any).syncSessionId('');
    await flush();

    const app4 = new AppState();
    app4.catalog = { ...app1.catalog, sessionId: 'sess-flip-A' };
    (app4 as any).syncSessionId('sess-flip-A');
    await flush();
    expect(app4.cardView('c2').showBack).toBe(false);

    app1.dispose();
    app2.dispose();
    app3.dispose();
    app4.dispose();
  });
});
