import React, { act } from 'react';
import { AppState } from '../src/data/appState';
import { ReaderCacheScope } from '../src/data/offlineReaderCache';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { resetMemoryKeyValueStore } from '../src/data/storage';
import { WaitingScreen } from '../src/screens/WaitingScreen';
import { ConnectScreen } from '../src/screens/ConnectScreen';

let mockApp: AppState;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => ({ value: 0 }),
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false, canAskAgain: false }, jest.fn(async () => ({ granted: false, canAskAgain: false }))],
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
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
jest.mock('expo-image', () => ({
  Image: () => null,
}));
jest.mock('expo-symbols', () => ({
  SymbolView: () => null,
}));
jest.mock('expo-keep-awake', () => ({
  useKeepAwake: () => {},
}));
jest.mock('expo-navigation-bar', () => ({
  NavigationBar: () => null,
}));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of ['enabled', 'minDistance', 'activeOffsetX', 'failOffsetY', 'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => ({}) },
  };
});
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
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      createAnimatedComponent: (Comp: unknown) => Comp,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(zero),
    useSafeAreaInsets: () => zero,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: jest.fn() },
    Linking: { openSettings: jest.fn() },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    TextInput: ({ value, onChangeText, placeholder }: Record<string, unknown>) =>
      React.createElement('input', { value, onChange: onChangeText as (() => void) | undefined, placeholder }),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement(
        'button',
        { onClick: onPress, role: accessibilityRole, 'aria-label': accessibilityLabel, 'data-testid': testID },
        children,
      ),
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createRoot } = require('react-dom/client') as {
  createRoot: (container: Element) => { render(node: React.ReactNode): void; unmount(): void };
};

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

function makeAbortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function idleLiveConnector(_url: string, options: { signal: AbortSignal }): Promise<{ status: number }> {
  return new Promise((resolve) => {
    if (options.signal.aborted) {
      resolve({ status: 499 });
      return;
    }
    options.signal.addEventListener('abort', () => resolve({ status: 499 }), { once: true });
  });
}

describe('禁止在连接失败或未同步时泄漏演示剧本《雨停之前》', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  const origDev = (globalThis as { __DEV__?: boolean }).__DEV__;

  afterEach(() => {
    TabletApi.resetMemoryCredentialsForTest();
    resetMemoryKeyValueStore();
    if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = origWindow;
    if (origDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = origDocument;
    if (origActEnv === undefined) delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = origActEnv;
    if (origDev === undefined) delete (globalThis as { __DEV__?: boolean }).__DEV__;
    else (globalThis as { __DEV__?: boolean }).__DEV__ = origDev;
  });

  test.each([
    { name: '500 服务端错误', fetchCatalog: async () => jsonRes({ error: 'boom' }, 500) },
    { name: '请求超时', fetchCatalog: async () => { throw makeAbortError(); } },
    { name: '409 冲突', fetchCatalog: async () => jsonRes({ error: 'conflict' }, 409) },
    { name: 'resyncRequired', fetchCatalog: async () => jsonRes({ resyncRequired: true }, 200) },
  ])('全新 AppState 在 catalog 返回 $name 时 connect() 后不显示《雨停之前》且 WaitingScreen 不进入揭晓态', async ({ fetchCatalog }) => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as { window?: unknown }).window = dom.window;
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const app = new AppState();
    app.setTestTransport({
      fetchFn: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/tablet/join') return jsonRes({ ok: true });
        if (path === '/tablet/catalog') return fetchCatalog();
        return jsonRes({}, 404);
      },
      liveConnector: idleLiveConnector,
    });

    mockApp = app;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        await app.connect('192.168.1.101:5188');
      });

      expect(app.catalog.storyTitle).not.toBe('雨停之前');
      expect(app.catalog.storyState).not.toBe('Ready');

      await act(async () => {
        root.render(React.createElement(WaitingScreen));
      });

      const revealEl = dom.window.document.querySelector('[data-testid="waiting-book-reveal"]');
      const revealStyle = revealEl?.getAttribute('data-style') ?? '';
      const revealOpacity = revealStyle ? (JSON.parse(revealStyle) as { opacity?: number }).opacity : undefined;
      expect(revealOpacity).toBe(0);
      expect(container.textContent).not.toContain('雨停之前');
      expect(container.textContent).not.toContain('主持人打开了');
    } finally {
      await act(async () => {
        root.unmount();
      });
      app.dispose();
    }
  });

  test('等候设备由快照决定，空表不伪造设备，大桌仍能看到本机和其余台数', async () => {
    jest.useFakeTimers();
    const dom = new JSDOM('<div id="root"></div>');
    (globalThis as { window?: unknown }).window = dom.window;
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    mockApp = new AppState();
    try {
      const show = async () => {
        await act(async () => root.render(<WaitingScreen />));
        await act(async () => { jest.advanceTimersByTime(6000); });
      };
      mockApp.catalog = { ...mockApp.catalog, storyState: 'None', devices: [] };
      await show();
      expect(container.textContent).not.toContain('我的 iPad');
      expect(container.textContent).not.toContain('另有');
      mockApp.catalog = { ...mockApp.catalog, devices: Array.from({ length: 10 }, (_, n) => ({
        id: 'device' + n, isSelf: n === 9, isAdmin: false, online: n !== 0, label: n === 9 ? '本机平板' : '平板' + n,
      })) };
      await show();
      expect(container.textContent).toContain('我的 iPad');
      expect(container.textContent).toContain('平板 2 · 离线');
      expect(container.textContent).toContain('另有 4 台');
      mockApp.catalog = { ...mockApp.catalog, devices: [] };
      await show();
      expect(container.textContent).not.toContain('我的 iPad');
      expect(container.textContent).not.toContain('另有');
    } finally {
      await act(async () => root.unmount());
      mockApp.dispose();
      jest.useRealTimers();
    }
  });

  test('WaitingScreen 在剧本从 Ready 失效为 None 时揭晓态退回等待画面', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as { window?: unknown }).window = dom.window;
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const app = new AppState();
    app.catalog = {
      storyTitle: '请将我深埋',
      storyState: 'Ready',
      generation: 1,
      sessionId: 's-live',
      roles: [{ roleId: 'r1', displayName: '甲', publicDescription: '' }],
      cards: [],
      claimedRoles: new Set(),
      mine: null,
      isAdmin: false,
      devices: [],
      hasCardViews: false,
      cardViews: {},
    };
    mockApp = app;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(WaitingScreen));
      });
      expect(container.textContent).toContain('主持人打开了');
      expect(container.textContent).toContain('请将我深埋');

      app.catalog = { ...app.catalog, storyState: 'None', storyTitle: '' };
      await act(async () => {
        root.render(React.createElement(WaitingScreen));
      });
      expect(container.textContent).not.toContain('主持人打开了');
      expect(container.textContent).not.toContain('请将我深埋');
    } finally {
      await act(async () => {
        root.unmount();
      });
      app.dispose();
    }
  });

  test('同局短断线重连不丢内容且不闪回等待页', async () => {
    let failPoll = false;
    const app = new AppState();
    app.setTestTransport({
      fetchFn: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/tablet/join') return jsonRes({ ok: true });
        if (path === '/tablet/catalog') {
          if (failPoll) return jsonRes({ error: 'temp' }, 500);
          return jsonRes({
            storyTitle: '请将我深埋',
            storyState: 'Ready',
            generation: 2,
            sessionId: 'sess-a',
            roles: [{ roleId: 'role-1', displayName: '主角' }],
            cards: [],
            claimedRoles: ['role-1'],
            mine: 'role-1',
          });
        }
        if (path === '/tablet/role/book') {
          return jsonRes({
            roleId: 'role-1',
            storyTitle: '请将我深埋',
            sourcePageCount: 5,
            openedPages: 2,
            chapters: [{ chapterId: 'c1', title: '第一章', blocks: [{ blockId: 'b1', kind: 'Paragraph', text: '正文' }] }],
          });
        }
        if (path === '/tablet/role/progress') return jsonRes({}, 404);
        if (path === '/tablet/public') {
          return jsonRes({
            sessionId: 'sess-a',
            generation: 2,
            messages: [{ sequence: 1, author: 'Host', kind: 'HostReply', text: '欢迎来到第一幕', createdAt: '2026-12-10T10:00:00Z' }],
            nextSequence: 1,
            host: { busy: false, speaking: false },
          });
        }
        if (path === '/tablet/ui') {
          return jsonRes({
            sessionId: 'sess-a',
            contentGeneration: 2,
            phaseTitle: '开场',
            phaseIndex: 1,
            phaseCount: 3,
            phases: [],
            controlsNote: '',
            pendingMaterialCount: 0,
            releasedMaterialCount: 0,
          });
        }
        if (path === '/tablet/whispers') return jsonRes({ messages: [] });
        return jsonRes({}, 404);
      },
      liveConnector: idleLiveConnector,
    });

    await app.connect('192.168.1.101:5188');
    app.skipDownload();
    expect(app.stage).toBe('inGame');
    expect(app.catalog.storyTitle).toBe('请将我深埋');
    expect(app.messages.length).toBe(1);

    failPoll = true;
    await app.poll();
    await app.poll();
    await app.poll();
    expect(app.online).toBe(false);
    expect(app.stage).toBe('inGame');
    expect(app.catalog.storyTitle).toBe('请将我深埋');
    expect(app.book.chapters.length).toBe(1);

    failPoll = false;
    await app.poll();
    expect(app.online).toBe(true);
    expect(app.stage).toBe('inGame');
    expect(app.catalog.storyTitle).toBe('请将我深埋');
    expect(app.messages[0]?.text).toBe('欢迎来到第一幕');
    app.dispose();
  });

  test('离线快照在 connect() 失败后仍能恢复', async () => {
    const app = new AppState();
    const savedCatalog = {
      storyTitle: '请将我深埋',
      storyState: 'Ready',
      generation: 3,
      sessionId: 'sess-snap',
      roles: [{ roleId: 'role-1', displayName: '主角' }],
      cards: [],
      claimedRoles: ['role-1'],
      mine: 'role-1',
    };
    const savedBook = {
      roleId: 'role-1',
      storyTitle: '请将我深埋',
      sourcePageCount: 6,
      publicHandbookPageCount: 2,
      openedPages: 3,
      chapters: [{ chapterId: 'c1', title: '第一章', blocks: [] }],
    };

    jest.spyOn(app.readerCache, 'readSnapshot').mockImplementation(async (server, device) => ({
      identity: new ReaderCacheScope({
        server,
        device,
        pkg: '请将我深埋',
        session: 'sess-snap',
        generation: 3,
        role: 'role-1',
        revision: 'rev1',
      }).identity,
      revision: 'rev1',
      catalog: savedCatalog,
      book: savedBook,
      page: 2,
    }));
    jest.spyOn(app.readerCache, 'activate').mockResolvedValue();

    app.setTestTransport({
      fetchFn: async (url) => {
        const path = new URL(url).pathname;
        if (path === '/tablet/join') return jsonRes({ ok: true });
        if (path === '/tablet/catalog') throw makeAbortError();
        return jsonRes({}, 404);
      },
      liveConnector: idleLiveConnector,
    });

    await app.connect('192.168.1.101:5188');
    app.skipDownload();
    expect(app.stage).toBe('inGame');
    expect(app.catalog.storyTitle).toBe('请将我深埋');
    expect(app.book.storyTitle).toBe('请将我深埋');
    expect(app.page).toBe(2);
    expect(app.myRoleId).toBe('role-1');
    expect(app.online).toBe(false);
    app.dispose();
  });

  test('连过 A 局再连另一台电脑失败时不显示 A 局', async () => {
    const app = new AppState();
    app.setTestTransport({
      fetchFn: async (url) => {
        const parsed = new URL(url);
        if (parsed.host === '192.168.1.101:5188') {
          if (parsed.pathname === '/tablet/join') return jsonRes({ ok: true });
          if (parsed.pathname === '/tablet/catalog') {
            return jsonRes({
              storyTitle: '剧本 A',
              storyState: 'Ready',
              generation: 1,
              sessionId: 'sess-a',
              roles: [{ roleId: 'r1', displayName: '甲' }],
              cards: [],
              claimedRoles: [],
              mine: '',
            });
          }
        }
        return jsonRes({ error: 'unreachable' }, 500);
      },
      liveConnector: idleLiveConnector,
    });

    await app.connect('192.168.1.101:5188');
    expect(app.catalog.storyTitle).toBe('剧本 A');
    expect(app.catalog.storyState).toBe('Ready');

    await app.connect('192.168.1.202:5188');
    expect(app.catalog.storyTitle).toBe('');
    expect(app.catalog.storyState).toBe('None');
    expect(app.book.chapters.length).toBe(0);
    app.dispose();
  });

  test('loadFixtures() 仍能出演示内容', () => {
    const app = new AppState();
    expect(app.catalog.storyState).toBe('None');
    expect(app.catalog.storyTitle).toBe('');

    app.loadFixtures();
    expect(app.catalog.storyState).toBe('Ready');
    expect(app.catalog.storyTitle).toBe('雨停之前');
    expect(app.catalog.roles.length).toBe(6);
    expect(app.book.storyTitle).toBe('雨停之前');
    expect(app.book.chapters.length).toBeGreaterThan(0);
    expect(app.rolePageCount).toBe(15);
    expect(app.openedPages).toBe(2);
    app.dispose();
  });

  test('正式包（非 __DEV__ 且非 web）下标题三连击不触发演示模式', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as { window?: unknown }).window = dom.window;
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;

    const app = new AppState();
    const loadSpy = jest.spyOn(app, 'loadFixtures');
    mockApp = app;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ConnectScreen));
      });
      expect(container.textContent).toContain('连上主持电脑');
      const titleBtn = dom.window.document.querySelector('button[aria-label="连上主持电脑"]') as HTMLButtonElement | null;
      expect(titleBtn).toBeNull();

      expect(loadSpy).not.toHaveBeenCalled();
      expect(app.showDemoMode).toBe(false);
      expect(app.catalog.storyTitle).toBe('');
    } finally {
      await act(async () => {
        root.unmount();
      });
      app.dispose();
    }
  });
});
