import React, { act } from 'react';
import { RootRouter } from '../App';
import type { Stage } from '../src/data/models';

const enterRolePickMock = jest.fn();

type MockAppState = {
  isAdmin?: boolean;
  readingSheetOpen?: boolean;
  phaseSheetOpen?: boolean;
  roleSheetOpen?: boolean;
  stage: Stage;
  section: string;
  online: boolean;
  api: Record<string, unknown> | null;
  showDemoMode: boolean;
  readerCacheAvailable: boolean;
  downloadSkipped: boolean;
  downloadDisabled: boolean;
  myRoleId: string | null;
  catalog: {
    storyState: string;
    storyTitle: string;
    roles: Array<{ roleId: string; displayName: string }>;
  };
  enterRolePick: () => void;
  select: (s: string) => void;
  disconnect: () => Promise<void>;
};

let mockApp: MockAppState;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 1194, height: 834, scale: 2, fontScale: 1 }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children ?? null,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    useReducedMotion: () => false,
    useSharedValue: (v: unknown) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withDelay: (_d: unknown, v: unknown) => v,
    withTiming: (v: unknown) => v,
  };
});
jest.mock('../src/theme/loadFonts', () => ({ ensureLocalFonts: async () => {} }));
jest.mock('../src/theme/webFonts', () => ({ ensureWebFonts: () => {}, isWebReducedMotion: () => false }));
jest.mock('../src/data/parityShowcase', () => ({ applyParitySceneQuery: () => ({ active: false }) }));
jest.mock('../src/data/parityDeepLink', () => ({ watchParityDeepLink: () => () => {} }));

jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({
  AndroidSystemUi: () => null,
  useAndroidBack: () => {},
}));
jest.mock('../src/screens/ConnectScreen', () => ({
  ConnectScreen: () => 'ConnectScreen',
}));
jest.mock('../src/screens/LobbyScreen', () => ({
  LobbyScreen: () => 'LobbyScreen',
}));
jest.mock('../src/screens/WaitingScreen', () => {
  const React = require('react');
  return {
    WaitingScreen: () =>
      mockApp.catalog.storyState === 'Ready'
        ? React.createElement(
            'button',
            { 'data-testid': 'waiting-go-pick-role', onClick: () => mockApp.enterRolePick() },
            '去选角色',
          )
        : React.createElement('span', null, '等待主持人'),
  };
});
jest.mock('../src/screens/RolePickScreen', () => ({
  RolePickScreen: () => 'RolePickScreen',
}));
jest.mock('../src/screens/DownloadScreen', () => ({
  DownloadScreen: () => 'DownloadScreen',
}));
jest.mock('../src/screens/Shell', () => ({
  Shell: () => 'Shell',
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(fn: (container: HTMLElement, root: { render: (el: React.ReactNode) => void; unmount: () => void }) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const actGlobal = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

function makeBaseApp(overrides: Partial<MockAppState> = {}): MockAppState {
  return {
    stage: 'waitingStory',
    section: 'book',
    online: true,
    api: { base: 'http://127.0.0.1:5188' },
    showDemoMode: false,
    readerCacheAvailable: false,
    downloadSkipped: false,
    downloadDisabled: false,
    myRoleId: null,
    catalog: {
      storyState: 'Ready',
      storyTitle: '年轮',
      roles: [{ roleId: 'r1', displayName: '姚波' }],
    },
    enterRolePick: enterRolePickMock,
    select: jest.fn(),
    disconnect: jest.fn(async () => {}),
    ...overrides,
  };
}

describe('RootRouter 剧本就绪与缓存跳页行为', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    enterRolePickMock.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('只有授予管理员时提示一次，普通刷新不重复', withDom(async (container, root) => {
    const notice = '你是管理员，由你带大家进入下一环节';
    mockApp = makeBaseApp({ isAdmin: false });
    const render = async () => act(async () => { root.render(<RootRouter forceCameraUnavailable={false} />); });
    await render();
    expect(container.textContent).not.toContain(notice);
    mockApp.isAdmin = true;
    await render();
    expect(container.textContent).toContain(notice);
    await act(async () => { jest.advanceTimersByTime(3700); });
    await render();
    expect(container.textContent).not.toContain(notice);
    mockApp.isAdmin = false;
    await render();
    mockApp.isAdmin = true;
    await render();
    expect(container.textContent).toContain(notice);
  }));

  test('初始挂载时若已是管理员不弹出覆盖页面的管理员横幅，仅在非管理员变为管理员时提示', withDom(async (container, root) => {
    const notice = '你是管理员，由你带大家进入下一环节';
    mockApp = makeBaseApp({ isAdmin: true });
    const render = async () => act(async () => { root.render(<RootRouter forceCameraUnavailable={false} />); });
    await render();
    expect(container.textContent).not.toContain(notice);

    mockApp.isAdmin = false;
    await render();
    mockApp.isAdmin = true;
    await render();
    expect(container.textContent).toContain(notice);
  }));

  test('弹层打开时全局 AdminNoticeBanner 自动避让不遮挡顶部', withDom(async (container, root) => {
    const notice = '你是管理员，由你带大家进入下一环节';
    mockApp = makeBaseApp({ isAdmin: false, readingSheetOpen: false });
    const render = async () => act(async () => { root.render(<RootRouter forceCameraUnavailable={false} />); });
    await render();
    mockApp.isAdmin = true;
    await render();
    expect(container.textContent).toContain(notice);

    mockApp.readingSheetOpen = true;
    await render();
    expect(container.textContent).not.toContain(notice);
  }));

  test('storyState 为 Ready、未认领、在线时显示 WaitingScreen 并可点击「去选角色」', withDom(async (container, root) => {
    mockApp = makeBaseApp({
      stage: 'waitingStory',
      online: true,
      catalog: { storyState: 'Ready', storyTitle: '年轮', roles: [{ roleId: 'r1', displayName: '姚波' }] },
    });

    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });

    const btn = container.querySelector('[data-testid="waiting-go-pick-role"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn!.textContent).toBe('去选角色');
    await act(async () => {
      btn!.click();
    });
    expect(enterRolePickMock).toHaveBeenCalledTimes(1);
  }));

  test('LobbyScreen 选定剧本等待时，主机 storyState 变为 Ready 后自动离开 LobbyScreen 进入 WaitingScreen', withDom(async (container, root) => {
    mockApp = makeBaseApp({
      stage: 'waitingStory',
      online: true,
      catalog: { storyState: 'Loading', storyTitle: '年轮', roles: [] },
    });

    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.textContent).toContain('LobbyScreen');

    mockApp = makeBaseApp({
      stage: 'waitingStory',
      online: true,
      catalog: { storyState: 'Ready', storyTitle: '年轮', roles: [{ roleId: 'r1', displayName: '姚波' }] },
    });
    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.querySelector('[data-testid="waiting-go-pick-role"]')).not.toBeNull();
  }));

  test('认领后 readerCacheAvailable 延迟到达时保持上一画面不闪出 Shell，到达后直进 DownloadScreen，超时 4 秒兜底进 Shell', withDom(async (container, root) => {
    mockApp = makeBaseApp({ stage: 'pickRole', readerCacheAvailable: false });

    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.textContent).toContain('RolePickScreen');

    mockApp = makeBaseApp({ stage: 'inGame', readerCacheAvailable: false });
    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.textContent).toContain('RolePickScreen');
    expect(container.textContent).not.toContain('Shell');

    mockApp = makeBaseApp({ stage: 'inGame', readerCacheAvailable: true });
    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.textContent).toContain('DownloadScreen');

    mockApp = makeBaseApp({ stage: 'inGame', readerCacheAvailable: false });
    await act(async () => {
      root.render(<RootRouter forceCameraUnavailable={false} />);
    });
    expect(container.textContent).toContain('RolePickScreen');

    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Shell');
  }));
});
