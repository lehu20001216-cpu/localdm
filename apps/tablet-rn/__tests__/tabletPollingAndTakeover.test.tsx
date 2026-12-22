import React, { act } from 'react';
import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { resetMemoryKeyValueStore } from '../src/data/storage';
import { RolePickScreen } from '../src/screens/RolePickScreen';

let mockApp: Record<string, any>;
let mockTheme: Record<string, any>;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => mockTheme }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn(), request: jest.fn(() => jest.fn()), snapshot: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (v: unknown) => v }));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: () => ({ kind: 'none', uri: null }),
  cardImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
  seatImageSource: (_api: unknown, key: string) => ({ uri: `http://host/seat/${key}` }),
  seatArtImageSource: (_api: unknown, key: string) => ({ uri: `http://host/art/${key}` }),
  roleIntroImageSource: (_app: unknown, id: string) => ({ kind: 'uri', uri: `http://host/intro/${id}` }),
}));
jest.mock('expo-navigation-bar', () => ({ NavigationBar: () => null }));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: Object.assign(
      ({ source, testID }: { source?: { uri?: string } | null; testID?: string }) =>
        React.createElement('img', { 'data-testid': testID ?? 'expo-image', src: source?.uri ?? '' }),
      { prefetch: jest.fn(async () => true) },
    ),
  };
});
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    G: shape('g'),
    Line: shape('line'),
    LinearGradient: shape('linearGradient'),
    Path: shape('path'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of [
      'enabled', 'minDistance', 'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: () => ({}), Exclusive: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#ffffff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...a: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const ctx = React.createContext({ top: 0, right: 0, bottom: 0, left: 0 });
  return {
    SafeAreaContext: ctx,
    SafeAreaInsetsContext: ctx,
    SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children ?? null,
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const wrap = (tag: string) => ({ children, testID, onPress, disabled }: Record<string, any>) =>
    React.createElement(tag, {
      'data-testid': testID,
      disabled,
      onClick: disabled ? undefined : onPress,
    }, children);
  return {
    Platform: { OS: 'web', select: (m: Record<string, any>) => m.web ?? m.default },
    StyleSheet: {
      create: <T extends Record<string, any>>(s: T) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
      absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
    },
    Dimensions: { get: () => ({ width: 1024, height: 768 }) },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: jest.fn() },
    View: wrap('div'),
    Text: wrap('span'),
    Pressable: wrap('button'),
    TouchableOpacity: wrap('button'),
    ScrollView: wrap('div'),
    TextInput: ({ value, onChangeText, testID }: Record<string, any>) =>
      React.createElement('input', { 'data-testid': testID, value: value ?? '', onChange: (e: any) => onChangeText?.(e.target.value) }),
    Modal: ({ visible, children }: { visible?: boolean; children?: React.ReactNode }) =>
      visible ? React.createElement('div', { 'data-testid': 'modal' }, children) : null,
    Image: ({ source, testID }: { source?: { uri?: string }; testID?: string }) =>
      React.createElement('img', { 'data-testid': testID, src: source?.uri ?? '' }),
    ActivityIndicator: () => React.createElement('span', null, 'loading'),
    Animated: {
      Value: class { constructor(public v = 0) {} interpolate() { return this.v; } },
      View: wrap('div'),
      Text: wrap('span'),
      timing: () => ({ start: (cb?: () => void) => cb?.() }),
      spring: () => ({ start: (cb?: () => void) => cb?.() }),
      parallel: () => ({ start: (cb?: () => void) => cb?.() }),
    },
  };
});

function jsonRes(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}

function withDom(run: (container: HTMLElement, root: any) => Promise<void>) {
  return async () => {
    const { JSDOM } = require('jsdom');
    const { createRoot } = require('react-dom/client');
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prev = { window: (global as any).window, document: (global as any).document, HTMLElement: (global as any).HTMLElement };
    (global as any).window = dom.window;
    (global as any).document = dom.window.document;
    (global as any).HTMLElement = dom.window.HTMLElement;
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root);
    } finally {
      await act(async () => root.unmount());
      (global as any).window = prev.window;
      (global as any).document = prev.document;
      (global as any).HTMLElement = prev.HTMLElement;
      dom.window.close();
    }
  };
}

function makePickApp(devices: Array<Record<string, unknown>>) {
  const claimedRoles = new Set(['r1']);
  return {
    api: { base: 'http://127.0.0.1:5099', device: 'backup-tablet' },
    serverAddress: '127.0.0.1:5099',
    online: true,
    stage: 'pickRole',
    myRoleId: null,
    claiming: false,
    releasedSeatNotice: null,
    releasedRoleId: null,
    networkImageVersion: 0,
    taskIdentityEpoch: 0,
    linkFailureText: '',
    ui: { adminRoleNames: [] },
    catalog: {
      storyTitle: '换机测试本',
      storyState: 'Ready',
      generation: 1,
      sessionId: 'sess-1',
      roles: [
        { roleId: 'r1', displayName: '林医生', publicDescription: '外科医生', seatImage: null, publicImageUrl: null },
      ],
      cards: [],
      claimedRoles,
      mine: null,
      isAdmin: false,
      hasCardViews: false,
      cardViews: {},
      devices,
    },
    ownsOrFree: (id: string) => !claimedRoles.has(id),
    startSeatHold: jest.fn(),
    stopSeatHold: jest.fn(),
    setReleasedNotice: jest.fn(),
    claim: jest.fn(async () => null),
    release: jest.fn(async () => {}),
    continueFromSeats: jest.fn(async () => {}),
    refreshNow: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    setThemeMode: jest.fn(),
    setGlassStyle: jest.fn(),
    setPaperWarmth: jest.fn(),
    setTextScale: jest.fn(),
    setNightMode: jest.fn(),
    themeMode: 'dark',
    glassStyle: 'regular',
    paperWarmth: 0,
    textScale: 1,
    nightMode: 'off',
  };
}

describe('Tablet polling & seat takeover lockout UX', () => {
  beforeEach(() => {
    resetMemoryKeyValueStore();
    mockTheme = {
      isDark: true,
      modePref: 'dark',
      glassStyle: 'regular',
      colors: {},
      setModePref: jest.fn(),
      setGlassStyle: jest.fn(),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('AppState polls /tablet/ui with includeMessages=0', async () => {
    const uiUrls: string[] = [];
    const fetchMock: FetchLike = async (url) => {
      const u = new URL(url);
      if (u.pathname === '/tablet/catalog') {
        return jsonRes({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 1,
          sessionId: 's1',
          roles: [{ roleId: 'r1', displayName: '甲' }],
          cards: [],
          claimedRoles: ['r1'],
          mine: 'r1',
          sessionStarted: true,
          taskIdentity: {
            sessionId: 's1',
            generation: 1,
            roleId: 'r1',
            claimEpoch: 1,
            transitionEpoch: 0,
            instanceId: 'inst-1',
          },
        });
      }
      if (u.pathname === '/tablet/public') {
        return jsonRes({
          sessionId: 's1',
          generation: 1,
          messages: [],
          nextSequence: 0,
          host: { busy: false, speaking: false, paused: false, mentionOnly: false },
          cardViews: {},
        });
      }
      if (u.pathname === '/tablet/ui') {
        uiUrls.push(u.pathname + u.search);
        return jsonRes({
          sessionId: 's1',
          contentGeneration: 1,
          phaseId: 'p1',
          revision: 1,
          phaseTitle: '搜证',
          phaseIndex: 1,
          phaseCount: 2,
          phases: [{ title: '搜证', status: 'Current' }],
          controls: [],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
          reviewUnlocked: false,
          reviewPageCount: 0,
          messages: [],
          nextSequence: 0,
        });
      }
      if (u.pathname === '/tablet/role/book') {
        return jsonRes({ roleId: 'r1', storyTitle: '测试本', chapters: [], sourcePageCount: 1, handbookPageCount: 0, openedPages: 0 });
      }
      if (u.pathname === '/tablet/role/progress') {
        return jsonRes({
          identity: { sessionId: 's1', generation: 1, roleId: 'r1', claimEpoch: 1, transitionEpoch: 0, instanceId: 'inst-1' },
          characterOffset: 0,
          settings: { sourcePageNumber: 1 },
        });
      }
      return jsonRes({}, 404);
    };

    const app = new AppState();
    app.api = new TabletApi('http://127.0.0.1:5099/', 'device-0123456789abcdef', fetchMock, 'secret-0123456789abcdef0123456789abcdef');
    app.stage = 'waitingStory';
    await app.poll();
    await app.disconnect();

    expect(uiUrls.length).toBeGreaterThan(0);
    expect(uiUrls.every((entry) => entry === '/tablet/ui?includeMessages=0')).toBe(true);
    const { friction } = require('../src/data/friction');
    expect(friction.request).toHaveBeenCalledWith('ui');
  });

  test.skip('RolePickScreen displays live last-seen time, takeover countdown, and host release prompt', withDom(async (container, root) => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-16T12:00:00Z'));

    mockApp = makePickApp([
      {
        id: 'dev-a',
        label: '平板 aaaa',
        isAdmin: false,
        isSelf: false,
        roleId: 'r1',
        roleName: '林医生',
        online: true,
        takeoverToken: null,
        lastSeenSecondsAgo: 12,
        takeoverAvailableInSeconds: 33,
      },
    ]);

    await act(async () => root.render(<RolePickScreen />));

    const ownerEl = () => container.querySelector('[data-testid="role-owner"]');
    expect(ownerEl()?.textContent).toContain('平板 aaaa');
    expect(ownerEl()?.textContent).toContain('12秒前在线');
    expect(ownerEl()?.textContent).toContain('约 33 秒后可接管');
    expect(ownerEl()?.textContent).toContain('可请主持人释放座位');

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(ownerEl()?.textContent).toContain('17秒前在线');
    expect(ownerEl()?.textContent).toContain('约 28 秒后可接管');
    expect(ownerEl()?.textContent).toContain('可请主持人释放座位');

    await act(async () => {
      jest.advanceTimersByTime(30000);
    });
    expect(ownerEl()?.textContent).toContain('即将可接管');
    expect(ownerEl()?.textContent).toContain('可请主持人释放座位');
  }));

  test('RolePickScreen shows host release prompt even when older server omits countdown metadata', withDom(async (container, root) => {
    mockApp = makePickApp([
      {
        id: 'dev-b',
        label: '平板 bbbb',
        isAdmin: false,
        isSelf: false,
        roleId: 'r1',
        roleName: '林医生',
        online: true,
        takeoverToken: null,
      },
    ]);

    await act(async () => root.render(<RolePickScreen />));
    const ownerText = container.querySelector('[data-testid="role-owner"]')?.textContent ?? '';
    expect(ownerText).toContain('平板 bbbb');
    expect(ownerText).toContain('可请主持人释放座位');
  }));
});
