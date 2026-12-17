import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { DownloadStackItem } from '../src/v2-pages/DownloadView';
import { DownloadScreen } from '../src/screens/DownloadScreen';

const { createRoot } = require('react-dom/client');

let latestStacks: readonly DownloadStackItem[] = [];
let mockApp: Record<string, unknown>;

jest.mock('../src/data/AppStateContext', () => ({
  useAppState: () => mockApp,
}));
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    settings: { visible: false, onClose: jest.fn() },
  }),
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#161412',
    ink: '#f0e7d8',
    ink2: '#b8ac99',
    ink3: '#7a7062',
    brass: '#c89b54',
    on: '#161412',
    panel: '#221e1a',
    glow: '#c89b54',
  }),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
}));
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => ({}),
}));
jest.mock('../src/theme/cssMotion', () => ({
  MotionView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/utils/sfx', () => ({
  playSfx: () => {},
}));
jest.mock('../src/v2-pages/ReadingSettingsModal', () => ({
  ReadingSettingsModal: () => null,
}));
jest.mock('../src/v2-pages/DownloadView', () => ({
  DownloadView: ({ stacks }: { stacks: readonly DownloadStackItem[] }) => {
    latestStacks = stacks;
    return null;
  },
}));
jest.mock('../src/v2/kit', () => ({
  Capsule: ({ children }: { children?: React.ReactNode }) => children ?? null,
  IconButton: () => null,
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: ({ children }: { children?: React.ReactNode }) => children ?? null },
  Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'web' },
    AccessibilityInfo: {
      isReduceTransparencyEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: { create: (s: unknown) => s, absoluteFill: {}, hairlineWidth: 1 },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function withDom(run: (root: { render: (n: React.ReactNode) => void; unmount: () => void }) => void) {
  return () => {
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
      run(root);
    } finally {
      act(() => root.unmount());
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

function makeCache(authorized: string[], initialReady: string[]) {
  const readySet = new Set(initialReady);
  const dataUri = jest.fn((path: string) => (readySet.has(path) ? `data:image/jpeg;base64,${path}` : null));
  const fileUrl = jest.fn(() => null as string | null);
  const cache = {
    authorizedPaths: authorized,
    get readyPaths(): ReadonlySet<string> {
      // 模拟 OfflineReaderCache.readyPaths getter 每次访问都返回新 Set
      return new Set(readySet);
    },
    has: (path: string) => authorized.includes(path) && readySet.has(path),
    fileUrl,
    dataUri,
    busy: true,
    complete: false,
    lastError: null,
    total: authorized.length,
    ready: readySet.size,
    markReady: (path: string) => {
      readySet.add(path);
      cache.ready = readySet.size;
    },
  };
  return cache;
}

function makeApp(cache: ReturnType<typeof makeCache>, overrides: Record<string, unknown> = {}) {
  return {
    stage: 'inGame',
    online: true,
    api: null,
    myRoleId: 'role-1',
    readerAuthorizationPending: false,
    downloadSpaceShortage: null,
    downloadFailed: false,
    downloadPercent: 50,
    networkImageVersion: 1,
    handbookPageCount: 2,
    truthUnlocked: false,
    truthPageCount: 2,
    themePref: 'dark',
    night: 'on',
    glassStyle: 'regular',
    readerCache: cache,
    catalog: {
      generation: 1,
      sessionId: 'sess-1',
      mine: 'role-1',
      roles: [{ roleId: 'role-1', displayName: '沈知微', publicImageUrl: null }],
    },
    restartReaderDownload: jest.fn(async () => {}),
    skipDownload: jest.fn(),
    ...overrides,
  };
}

describe('DownloadScreen cached cover memoization and guards', () => {
  it('re-rendering on progress ticks keeps cover object identity stable and does not re-encode dataUri', withDom((root) => {
    const cache = makeCache(
      ['/tablet/handbook/source/1', '/tablet/handbook/source/2', '/tablet/cards/c1/front'],
      ['/tablet/handbook/source/1'],
    );
    mockApp = makeApp(cache, { downloadPercent: 33 });

    act(() => { root.render(<DownloadScreen />); });
    const firstHandbookImg = latestStacks.find(s => s.key === 'handbook')?.image;
    expect(firstHandbookImg).toEqual({ uri: 'data:image/jpeg;base64,/tablet/handbook/source/1' });
    expect(cache.dataUri).toHaveBeenCalledTimes(1);

    // 模拟下完第二页手册触发进度 tick 重渲染（readyPaths getter 返回新 Set）
    cache.markReady('/tablet/handbook/source/2');
    mockApp = makeApp(cache, { downloadPercent: 66 });
    act(() => { root.render(<DownloadScreen />); });

    const secondHandbookImg = latestStacks.find(s => s.key === 'handbook')?.image;
    // 对象引用严格不变，保护 StackPreview 的 failed !== item.image 守卫，且未重复 base64 编码
    expect(secondHandbookImg).toBe(firstHandbookImg);
    expect(cache.dataUri).toHaveBeenCalledTimes(1);
  }));

  it('gates truth preview behind truthUnlocked && truthPageCount > 0', withDom((root) => {
    const cache = makeCache(
      ['/tablet/truth/source/1'],
      ['/tablet/truth/source/1'],
    );
    mockApp = makeApp(cache, { truthUnlocked: false, truthPageCount: 3 });

    act(() => { root.render(<DownloadScreen />); });
    expect(latestStacks.find(s => s.key === 'truth')?.image).toBeNull();

    mockApp = makeApp(cache, { truthUnlocked: true, truthPageCount: 3 });
    act(() => { root.render(<DownloadScreen />); });
    expect(latestStacks.find(s => s.key === 'truth')?.image).toEqual({
      uri: 'data:image/jpeg;base64,/tablet/truth/source/1',
    });
  }));

  it('excludes card /back and prefers /front over fallback non-/back paths', withDom((root) => {
    const cache = makeCache(
      ['/tablet/cards/c1/back', '/tablet/cards/c2/cover', '/tablet/cards/c3/front'],
      ['/tablet/cards/c1/back'],
    );
    mockApp = makeApp(cache);

    // 只有 /back 就绪时不展示背面
    act(() => { root.render(<DownloadScreen />); });
    expect(latestStacks.find(s => s.key === 'cards')?.image).toBeNull();

    // 非 /back 兜底可用
    cache.markReady('/tablet/cards/c2/cover');
    mockApp = makeApp(cache, { downloadPercent: 60 });
    act(() => { root.render(<DownloadScreen />); });
    expect(latestStacks.find(s => s.key === 'cards')?.image).toEqual({
      uri: 'data:image/jpeg;base64,/tablet/cards/c2/cover',
    });

    // /front 就绪后优先选择 /front
    cache.markReady('/tablet/cards/c3/front');
    mockApp = makeApp(cache, { downloadPercent: 90 });
    act(() => { root.render(<DownloadScreen />); });
    expect(latestStacks.find(s => s.key === 'cards')?.image).toEqual({
      uri: 'data:image/jpeg;base64,/tablet/cards/c3/front',
    });
  }));
});
