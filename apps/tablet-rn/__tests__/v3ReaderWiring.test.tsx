import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AppState } from '../src/data/appState';
import { AppStateProvider } from '../src/data/AppStateContext';
import { ReaderNotes } from '../src/data/readerNotes';
import { PersonalBoardStore } from '../src/data/personalBoardStore';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import { AppClipboard } from '../src/data/appClipboard';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { ReaderPort, type ReaderPdfProps } from '../src/screens/ReaderPort';
import { ReadingSettingsModal } from '../src/v2-pages/ReadingSettingsModal';
import { clearAllPrefs, setPref } from '../src/data/storage';
import { getUserMotionEnabled, setUserMotionEnabled } from '../src/theme/motion';
import type { ReaderPageProps } from '../src/v3/ReaderPage';
import type { SettingsProps } from '../src/v3/Settings';
import * as pageImages from '../src/data/pageImages';
import * as readerCapture from '../src/data/readerCapture';

// Capture ReaderPage and Settings props cleanly so tests verify real wiring without mocking business logic.
const capturedReaderProps: ReaderPageProps[] = [];
const capturedSettingsProps: SettingsProps[] = [];
let mockWindowDims = { width: 1180, height: 820, scale: 2, fontScale: 1 };
let mockSystemReducedMotion = false;

jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
  NativeModules: {},
  AppRegistry: {
    registerComponent: jest.fn(),
    setWrapperComponentProvider: jest.fn(),
  },
  Dimensions: {
    get: () => mockWindowDims,
    addEventListener: () => ({ remove: () => {} }),
  },
  Alert: { alert: jest.fn() },
  Image: {
    resolveAssetSource: (src: unknown) => src,
    getSize: jest.fn(),
    getSizeWithHeaders: jest.fn(),
  },
  StyleSheet: { create: (s: object) => s, absoluteFill: {} },
  View: ({ children }: { children?: React.ReactNode }) => children ?? null,
  useWindowDimensions: () => mockWindowDims,
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  selectionAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(() => ({ play: jest.fn(), pause: jest.fn(), seekTo: jest.fn(), remove: jest.fn() })),
  setAudioModeAsync: jest.fn(async () => {}),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../src/v3/DownloadChip', () => ({ DownloadChip: () => null }));
jest.mock('expo-crypto', () => ({ digestStringAsync: jest.fn(async () => 'hash') }));
jest.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { cache: {}, document: {} },
}));

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'div' },
  useReducedMotion: () => false,
  Easing: { bezier: () => null },
}));

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Path: () => null,
}));

jest.mock('../src/components/StylusInkOverlay', () => ({
  StylusInkOverlay: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('../src/components/NativePencilCanvas', () => ({
  NativePencilCanvas: () => null,
}));

jest.mock('../src/theme/motion', () => {
  const actual = jest.requireActual('../src/theme/motion');
  return {
    ...actual,
    useSystemReducedMotion: () => mockSystemReducedMotion,
  };
});

jest.mock('../src/v3/ReaderPage', () => {
  const ReactLib = require('react');
  return {
    ReaderPage: (props: ReaderPageProps) => {
      capturedReaderProps.push(props);
      return ReactLib.createElement('div', { 'data-testid': 'mock-v3-reader-page' }, props.overlay);
    },
  };
});

jest.mock('../src/v3/Settings', () => {
  const ReactLib = require('react');
  return {
    Settings: (props: SettingsProps) => {
      capturedSettingsProps.push(props);
      return ReactLib.createElement('div', { 'data-testid': 'mock-v3-settings' });
    },
  };
});

jest.mock('../src/v3/Seat', () => ({
  Seat: () => null,
}));

jest.mock('../src/components/RoundCountdown', () => ({
  RoundCountdown: () => null,
}));

jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    ink: '#eee',
    ink2: '#bbb',
    brass: '#c9a66b',
    high: '#333',
  }),
}));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: {
    listAnnotatedPages: jest.fn(async () => []),
    preloadDrawings: jest.fn(async () => {}),
    undo: jest.fn(async () => true),
    redo: jest.fn(async () => true),
    clearPage: jest.fn(async () => true),
    setToolPickerVisible: jest.fn(async () => {}),
  },
}));

function latestReader(): ReaderPageProps {
  const last = capturedReaderProps[capturedReaderProps.length - 1];
  if (!last) throw new Error('ReaderPage did not render');
  return last;
}

function latestSettings(): SettingsProps {
  const last = capturedSettingsProps[capturedSettingsProps.length - 1];
  if (!last) throw new Error('Settings did not render');
  return last;
}

function makePdf(overrides: Partial<ReaderPdfProps> = {}): ReaderPdfProps {
  return {
    visible: false,
    stage: 'pick',
    totalPages: 6,
    openedPages: 3,
    progress: 0,
    error: null,
    errorCode: null,
    busy: false,
    onExportAll: jest.fn(),
    onExportOpenedWithNotes: jest.fn(),
    onShare: jest.fn(),
    onRetry: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
}

function makeApp(overrides: Record<string, unknown> = {}) {
  const notes = new ReaderNotes();
  notes.setShowcaseInMemory(true);
  const personalBoard = new PersonalBoardStore(notes);
  const sharedBoardQueue = new SharedBoardPendingQueue();
  const appClipboard = new AppClipboard();
  const app: Record<string, unknown> = {
    version: 1,
    subscribe: () => () => {},
    api: {
      imageSource: (path: string) => ({ uri: `http://host:5188${path}` }),
      post: jest.fn(),
      get: jest.fn(),
    },
    online: true,
    connectionHealth: 'online',
    sessionId: 'sess-1',
    generation: 1,
    taskIdentityEpoch: 1,
    myRoleId: 'role-a',
    myRole: {
      roleId: 'role-a',
      displayName: '角色甲',
      publicImageUrl: '/tablet/role/intro/role-a',
      seatImage: null,
    },
    isAdmin: false,
    pencilSessionKey: 'sess-1',
    pencilRoleKey: 'role-a',
    pencilToolPickerVisible: false,
    setPencilToolPickerVisible: jest.fn((v: boolean) => { app.pencilToolPickerVisible = v; }),
    readerAuthorizationPending: false,
    networkImageVersion: 'v1',
    readerCache: {
      ready: 3,
      total: 6,
      lastError: null,
      fileUrl: () => null,
      dataUri: () => null,
      has: () => true,
    },
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerManifest: {
      sessionId: 'sess-1',
      generation: 1,
      roleId: 'role-a',
      storyTitle: '测试本',
      items: [
        { path: '/tablet/role/source/1', version: '1', size: 100, contentBox: { x: 0.08, y: 0.07, width: 0.84, height: 0.86 } },
        { path: '/tablet/role/source/2', version: '1', size: 100, contentBox: { x: 0.09, y: 0.06, width: 0.82, height: 0.88 } },
      ],
    },
    catalog: {
      storyTitle: '测试本',
      mine: 'role-a',
      generation: 1,
      devices: [],
      roles: [
        { roleId: 'role-a', displayName: '角色甲', publicImageUrl: '/tablet/role/intro/role-a', seatImage: null },
        { roleId: 'role-b', displayName: '角色乙', publicImageUrl: '/tablet/role/intro/role-b', seatImage: null },
      ],
    },
    ui: { phaseIndex: 1, phaseTitle: '第一环' },
    book: {
      coverPageOffset: 0,
      chapters: [
        {
          title: '第一章',
          blocks: [
            { sourcePageNumber: 1, text: '第一页正文' },
            { sourcePageNumber: 2, text: '第二页线索' },
            { sourcePageNumber: 4, text: '未拆页不应泄露' },
          ],
        },
      ],
    },
    readingStages: {
      stages: [{ stageIndex: 1, stageId: 's1', label: '第一阶段', startPage: 1, endPage: 4 }],
      allowedStageIndex: 1,
      allowedMaxPage: 4,
    },
    currentStageUnsealInfo: {
      stageIndex: 1,
      stageId: 's1',
      label: '第一阶段',
      startPage: 1,
      endPage: 4,
      displayEndPage: 4,
      allowedMaxPage: 4,
      completed: false,
      hasNextStage: false,
      stopEvidence: null,
    },
    rolePageCount: 6,
    page: 1,
    openedPages: 3,
    handbookPageCount: 3,
    handbookImagePageCount: 2,
    handbookErrata: [{ title: '勘误一', text: '以本页为准' }],
    handbookPage: 1,
    truthUnlocked: true,
    truthPageCount: 2,
    truthPage: 1,
    viewingTruthInHandbook: false,
    setViewingTruthInHandbook: jest.fn(),
    pageAvailable: jest.fn(() => true),
    setPage: jest.fn((p: number) => { app.page = p; }),
    setHandbookPage: jest.fn((p: number) => { app.handbookPage = p; }),
    setTruthPage: jest.fn((p: number) => { app.truthPage = p; }),
    openPage: jest.fn(),
    openCurrentStage: jest.fn(async () => ({ ok: true, openedPages: 4 })),
    readerNotes: notes,
    personalBoard,
    sharedBoardQueue,
    appClipboard,
    boardIsolationScope: { sessionId: 'sess-1', generation: 1, roleId: 'role-a' },
    bindReaderNotes: jest.fn(async () => {}),
    readingLayout: 'orig',
    paperTone: 'orig',
    paperToneExplicit: false,
    flipMode: 'slide',
    trimMargins: true,
    turnMode: 'book',
    tapToFlip: false,
    motionEnabled: true,
    themePref: 'dark',
    glassStyle: 'regular',
    fingerWriting: false,
    readerJumpOpen: false,
    readerPenOpen: false,
    immersive: false,
    resolvePaperTone: (dark: boolean) => {
      if (app.paperTone === 'dark' || app.paperTone === 'night') return 'night';
      if (app.paperTone === 'eye' || app.paperTone === 'soft') return app.paperTone as 'eye' | 'soft';
      return dark && !app.paperToneExplicit ? 'soft' : 'orig';
    },
    get preferTwoPages() {
      return app.readingLayout !== 'one' && app.readingLayout !== 'fit';
    },
    setReadingLayout: jest.fn((v: string) => { app.readingLayout = v; }),
    setPaperTone: jest.fn((v: string) => { app.paperTone = v; app.paperToneExplicit = true; }),
    setFlipMode: jest.fn((v: string) => { app.flipMode = v; app.tapToFlip = v === 'tap'; }),
    setTrimMargins: jest.fn((v: boolean) => { app.trimMargins = v; }),
    setTurnMode: jest.fn((v: string) => { app.turnMode = v; }),
    setTapToFlip: jest.fn((v: boolean) => { app.tapToFlip = v; }),
    setMotionEnabled: jest.fn((v: boolean) => { app.motionEnabled = v; setUserMotionEnabled(v); }),
    setThemePref: jest.fn((v: string) => { app.themePref = v; }),
    setGlassStyle: jest.fn((v: string) => { app.glassStyle = v; }),
    setFingerWriting: jest.fn((v: boolean) => { app.fingerWriting = v; }),
    setReaderJumpOpen: jest.fn((v: boolean) => { app.readerJumpOpen = v; }),
    setReaderPenOpen: jest.fn((v: boolean) => { app.readerPenOpen = v; }),
    toggleImmersive: jest.fn((v?: boolean) => { app.immersive = v ?? !app.immersive; }),
    select: jest.fn(),
    prefillComposer: jest.fn(),
    notify: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    release: jest.fn(async () => {}),
    setReleasedNotice: jest.fn(),
    factoryResetLocalMemory: jest.fn(async () => {}),
    cancelReaderCache: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    clearReaderCache: jest.fn(async () => {}),
    ...overrides,
  };
  return app;
}

function mountReader(
  app: Record<string, unknown>,
  options: { mode?: 'role' | 'manual'; pdf?: ReaderPdfProps; openPdf?: jest.Mock } = {},
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const pdf = options.pdf ?? makePdf();
  const openPdf = options.openPdf ?? jest.fn();
  const mode = options.mode ?? 'role';

  const renderTree = (nextApp = app, nextPdf = pdf) => {
    act(() => {
      root.render(
        <AppStateProvider state={nextApp as unknown as AppState}>
          <ReaderScreen
            mode={mode}
            renderFrame={(binding) => (
              <ReaderPort
                pages={binding}
                pdf={nextPdf}
                openPdf={openPdf}
                justReconnected={false}
                onDevices={jest.fn()}
              />
            )}
          />
        </AppStateProvider>,
      );
    });
  };
  renderTree();
  return {
    rerender: renderTree,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
    },
  };
}

beforeEach(async () => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  capturedReaderProps.length = 0;
  capturedSettingsProps.length = 0;
  mockWindowDims = { width: 1180, height: 820, scale: 2, fontScale: 1 };
  mockSystemReducedMotion = false;
  setUserMotionEnabled(true);
  await clearAllPrefs();
  jest.restoreAllMocks();
});

describe('第三版平板读本接线（A3 + D3）', () => {
  test('1. 没拆的页 source 为 null、不发取图请求、不传 text；已拆页带 contentBox 与 text；离线缺页 missing=true', () => {
    const pageImgSpy = jest.spyOn(pageImages, 'pageImageSource');
    const prefetchSpy = jest.spyOn(pageImages, 'prefetchAdjacentPages').mockReturnValue(() => {});
    const app = makeApp({
      openedPages: 2,
      pageAvailable: jest.fn((sourceNum: number) => sourceNum !== 2),
    });
    const m = mountReader(app);
    try {
      const props = latestReader();
      // 封面 num=0 + 6 页正文
      expect(props.leaves).toHaveLength(7);
      expect(props.leaves[0]!.num).toBe(0);
      expect(props.leaves[0]!.source).not.toBeNull();
      // 第 1 页已拆且可用：有图、有 box、有 text
      expect(props.leaves[1]!.num).toBe(1);
      expect(props.leaves[1]!.source).not.toBeNull();
      expect(props.leaves[1]!.missing).toBe(false);
      expect(props.leaves[1]!.box).toEqual({ x: 0.08, y: 0.07, width: 0.84, height: 0.86 });
      expect(props.leaves[1]!.text).toBe('第一页正文');
      // 第 2 页已拆但离线未下载：missing=true, source=null
      expect(props.leaves[2]!.num).toBe(2);
      expect(props.leaves[2]!.missing).toBe(true);
      expect(props.leaves[2]!.source).toBeNull();
      // 第 3~6 页未拆：source=null、不传 text、不发取图请求
      for (let i = 3; i <= 6; i++) {
        expect(props.leaves[i]!.num).toBe(i);
        expect(props.leaves[i]!.source).toBeNull();
        expect(props.leaves[i]!.text).toBeUndefined();
      }
      const requestedRolePages = pageImgSpy.mock.calls
        .filter(([, kind]) => kind === 'role')
        .map(([, , page]) => page);
      expect(requestedRolePages.every(p => p <= 2)).toBe(true);
      // 预取只包含已拆页
      for (const call of prefetchSpy.mock.calls) {
        expect(call[2].every((p: number) => p <= 2)).toBe(true);
      }
    } finally {
      m.unmount();
    }
  });

  test('2. 拆封被拒、断线时给 tip 且 opened 不变；opening 期间不能重复拆', () => {
    let rejectCallback: (() => void) | undefined;
    const openPage = jest.fn((_p: number, _onOk?: () => void, onReject?: () => void) => {
      rejectCallback = onReject;
      return true;
    });
    const app = makeApp({ openedPages: 2, openPage });
    const m = mountReader(app);
    try {
      const p1 = latestReader();
      act(() => { p1.onOpen?.(3); });
      expect(openPage).toHaveBeenCalledTimes(1);
      expect(latestReader().opening).toBe(true);
      // opening 期间重复触发不发第二次请求
      act(() => { latestReader().onOpen?.(3); });
      expect(openPage).toHaveBeenCalledTimes(1);
      // 电脑拒绝：opened 不变且给 tip
      act(() => { rejectCallback?.(); });
      expect(latestReader().opening).toBe(false);
      expect(latestReader().opened).toBe(2);
      expect(latestReader().tip).toContain('拆封失败');

      // 断线时 openPage 返回 false 并给出离线提示
      openPage.mockReturnValueOnce(false);
      app.online = false;
      m.rerender(app);
      act(() => { latestReader().onOpen?.(3); });
      expect(openPage).toHaveBeenCalledTimes(2);
      expect(latestReader().tip).toContain('离线');
    } finally {
      m.unmount();
    }
  });

  test('3. 停读不越过；已读完或无停读时 stop 为 null', () => {
    const openCurrentStage = jest.fn(async () => ({ ok: false, boundaryExceeded: true, openedPages: 3 }));
    const app = makeApp({ openedPages: 3, openCurrentStage });
    const m = mountReader(app);
    try {
      expect(latestReader().stop?.num).toBe(4);
      act(() => { latestReader().stop?.onOpenAll(); });
      expect(openCurrentStage).toHaveBeenCalledTimes(1);

      // 已经拆到停读页后 stop 变为 null
      app.openedPages = 4;
      app.currentStageUnsealInfo = { ...(app.currentStageUnsealInfo as Record<string, unknown>), completed: true };
      m.rerender(app);
      expect(latestReader().stop).toBeNull();

      // 无停读配置时 stop 为 null
      app.currentStageUnsealInfo = null;
      m.rerender(app);
      expect(latestReader().stop).toBeNull();
    } finally {
      m.unmount();
    }
  });

  test('一直拆到停读页后，停在刚拆的第一页，不退回拆之前那页', async () => {
    const setPage = jest.fn((p: number) => { app.page = p; });
    const openCurrentStage = jest.fn(async () => { app.openedPages = 4; return { ok: true, openedPages: 4 }; });
    const app = makeApp({ openedPages: 2, page: 2, setPage, openCurrentStage });
    const m = mountReader(app);
    try {
      await act(async () => { latestReader().stop?.onOpenAll(); });
      expect(setPage).toHaveBeenLastCalledWith(3);
    } finally {
      m.unmount();
    }
  });

  test('4. 翻页落定后才记进度、leaves 引用稳定、封页与未拆页不报电脑、预取前后 4 页仅取已拆', () => {
    const prefetchSpy = jest.spyOn(pageImages, 'prefetchAdjacentPages').mockReturnValue(() => {});
    const setPage = jest.fn((p: number) => { app.page = p; });
    const app = makeApp({ rolePageCount: 12, openedPages: 8, page: 5, setPage });
    const m = mountReader(app);
    try {
      const initialLeaves = latestReader().leaves;
      // 预取前后 4 页（5 -> 1,2,3,4,6,7,8，不含未拆的 9）
      const lastPrefetch = prefetchSpy.mock.calls[prefetchSpy.mock.calls.length - 1]!;
      expect(lastPrefetch[2]).toEqual([1, 2, 3, 4, 6, 7, 8]);

      // 从后面跳到封面：进度退回第 1 页，画面停在封面
      act(() => { latestReader().onIndex(0); });
      expect(setPage).toHaveBeenLastCalledWith(1);
      m.rerender(app);
      expect(latestReader().index).toBe(0);
      app.page = 5;
      m.rerender(app);
      setPage.mockClear();

      // 停在未拆封页（index 9 -> num 9 > opened 8）不报给电脑
      act(() => { latestReader().onIndex(9); });
      expect(setPage).not.toHaveBeenCalled();

      // 翻到已拆的第 6 页（index 6 -> num 6）落定后才报给电脑，且 leaves 引用不变
      act(() => { latestReader().onIndex(6); });
      expect(setPage).toHaveBeenCalledWith(6);
      m.rerender(app);
      expect(latestReader().leaves).toBe(initialLeaves);
    } finally {
      m.unmount();
    }
  });

  test('4b. 正文晚到时页码偏移跟着变；荧光只亮跳到的那一页，翻页和重新进来不再亮；截图按显示页码列出', () => {
    let bump = () => {};
    const app = makeApp({ rolePageCount: 6, openedPages: 4, page: 3, subscribe: (f: () => void) => { bump = f; return () => {}; } });
    const book = app.book as { coverPageOffset: number };
    app.book = null;
    const change = (f: () => void) => act(() => { f(); app.version = (app.version as number) + 1; bump(); });
    const notes = app.readerNotes as ReaderNotes;
    let m = mountReader(app);
    try {
      change(() => { app.book = { ...book, coverPageOffset: 1 }; });
      const uri = (latestReader().leaves[1]!.source as { uri: string }).uri;
      expect(uri).toContain('/tablet/role/source/2');

      change(() => { notes.triggerNoteFlash(null); });
      expect(latestReader().flash?.num).toBe(2);
      change(() => { app.page = 2; });
      expect(latestReader().flash?.num).toBe(2);
      m.unmount();
      m = mountReader(app);
      expect(latestReader().flash).toBeNull();

      act(() => { notes.addCaptureNote({ page: 3, imageDataUri: 'data:image/png;base64,AA' }); });
      expect(latestReader().notes!.notes).toEqual([expect.objectContaining({ num: 3, image: 'data:image/png;base64,AA' })]);
    } finally {
      m.unmount();
    }
  });

  test('5 & 6. 两页各写各的、撤销/重做/清空只动最近写的那页、没得撤不传、手指书写仅角色本生效', () => {
    const app = makeApp({ openedPages: 4, page: 1 });
    const notes = app.readerNotes as ReaderNotes;
    const m = mountReader(app);
    try {
      // 初始没写过字：undo / redo 不传，clear 为 null
      expect(latestReader().pen.undo).toBeUndefined();
      expect(latestReader().pen.redo).toBeUndefined();
      expect(latestReader().pen.clear).toBeNull();
      expect(latestReader().pen.finger).toBe(false);

      // 模拟在第 1 页写一笔，再在第 2 页写一笔（两页同时摊开，各记各的页）
      const canvas1 = latestReader().ink.canvas?.(1, false) as React.ReactElement<{ onWriteStart: (n: number) => void }>;
      const canvas2 = latestReader().ink.canvas?.(2, false) as React.ReactElement<{ onWriteStart: (n: number) => void }>;
      expect(canvas1).toBeTruthy();
      expect(canvas2).toBeTruthy();

      act(() => {
        notes.selectTool('pen');
        notes.beginStroke(1, 10, 10, 100, 141.4);
        notes.extendStroke(20, 20, 100, 141.4);
        notes.endStroke();
        canvas1.props.onWriteStart(1);

        notes.beginStroke(2, 30, 30, 100, 141.4);
        notes.extendStroke(40, 40, 100, 141.4);
        notes.endStroke();
        canvas2.props.onWriteStart(2);
      });

      expect(notes.strokesFor(1)).toHaveLength(1);
      expect(notes.strokesFor(2)).toHaveLength(1);

      // 撤销只动最近写过的第 2 页，不动第 1 页
      expect(latestReader().pen.clear?.num).toBe(2);
      act(() => { latestReader().pen.undo?.(); });
      expect(notes.strokesFor(2)).toHaveLength(0);
      expect(notes.strokesFor(1)).toHaveLength(1);
      // 重做恢复第 2 页
      act(() => { latestReader().pen.redo?.(); });
      expect(notes.strokesFor(2)).toHaveLength(1);
      // 清空只清第 2 页
      act(() => { latestReader().pen.clear?.onClear(); });
      expect(notes.strokesFor(2)).toHaveLength(0);
      expect(notes.strokesFor(1)).toHaveLength(1);
    } finally {
      m.unmount();
    }

    // 手册页：手指书写永远为 false，不受角色本开关影响
    const manualApp = makeApp({ fingerWriting: true });
    const m2 = mountReader(manualApp, { mode: 'manual' });
    try {
      expect(latestReader().kind).toBe('manual');
      expect(latestReader().pen.finger).toBe(false);
      // 手册第 3 页为官方勘误
      expect(latestReader().leaves[2]!.errata).toEqual({ title: '勘误一', text: '以本页为准' });
      // 手册无截取、无导出
      expect(latestReader().capture).toBeNull();
      expect(latestReader().exporting).toBeNull();
    } finally {
      m2.unmount();
    }
  });

  test('7. 换座后进度与笔迹隔离不串', () => {
    const notesA = new ReaderNotes();
    notesA.setShowcaseInMemory(true);
    notesA.selectTool('pen');
    notesA.beginStroke(2, 10, 10, 100, 141.4);
    notesA.extendStroke(30, 30, 100, 141.4);
    notesA.endStroke();

    const appA = makeApp({ myRoleId: 'role-a', pencilRoleKey: 'role-a', page: 2, openedPages: 4, readerNotes: notesA });
    const m = mountReader(appA);
    try {
      // 角色甲在第 2 页（含封面 offset=1 -> index 2）且第 2 页有笔迹
      expect(latestReader().index).toBe(2);
      expect(latestReader().leaves[2]!.annotated).toBe(true);

      // 换到角色乙（独立 notes 和进度）
      const notesB = new ReaderNotes();
      notesB.setShowcaseInMemory(true);
      const appB = makeApp({
        myRoleId: 'role-b',
        pencilRoleKey: 'role-b',
        myRole: { roleId: 'role-b', displayName: '角色乙', publicImageUrl: '/tablet/role/intro/role-b', seatImage: null },
        page: 1,
        openedPages: 1,
        readerNotes: notesB,
      });
      m.rerender(appB);
      expect(latestReader().opened).toBe(1);
      expect(latestReader().leaves[2]!.annotated).toBeUndefined();
      expect(latestReader().leaves[1]!.annotated).toBe(false);
    } finally {
      m.unmount();
    }
  });

  test('8. 截取 6 动作走 executeReaderCaptureAction、传递原页坐标、失败返回 false 并给 tip', async () => {
    const captureSpy = jest.spyOn(readerCapture, 'executeReaderCaptureAction')
      .mockResolvedValueOnce(true)
      .mockImplementationOnce(async (_app, params) => {
        params.onTip?.('截取失败，请稍后重试');
        return false;
      });
    const app = makeApp({ openedPages: 3 });
    const m = mountReader(app);
    try {
      const cap = latestReader().capture!;
      expect(cap.actions.map(a => a.key)).toEqual([
        'note', 'paste-shared', 'paste-mine', 'ask-host', 'ask-host-whisper', 'copy',
      ]);
      const rect = { x: 0.12, y: 0.2, width: 0.5, height: 0.3 };
      let ok = false;
      await act(async () => {
        ok = await cap.onAction('paste-shared', 2, rect);
      });
      expect(ok).toBe(true);
      expect(captureSpy).toHaveBeenCalledWith(
        app,
        expect.objectContaining({
          action: 'paste-shared',
          cropRect: rect,
          displayPage: 2,
          sourcePage: 2,
        }),
      );

      let failed = true;
      await act(async () => {
        failed = await latestReader().capture!.onAction('copy', 2, rect);
      });
      expect(failed).toBe(false);
      expect(latestReader().tip).toContain('截取失败');
    } finally {
      m.unmount();
    }
  });

  test('9. 导出整本（false）与导出拆开带批注（true）、重试、分享、nativeOnly', () => {
    const pdf = makePdf({ visible: true, stage: 'pick', errorCode: null });
    const app = makeApp({ rolePageCount: 6, openedPages: 3 });
    const m = mountReader(app, { pdf });
    try {
      const exp = latestReader().exporting!;
      expect(exp.total).toBe(6);
      expect(exp.opened).toBe(3);

      act(() => { exp.onExport(false); });
      expect(pdf.onExportAll).toHaveBeenCalledTimes(1);

      act(() => { exp.onExport(true); });
      expect(pdf.onExportOpenedWithNotes).toHaveBeenCalledTimes(1);

      // 上次选了带批注，重试继续走带批注
      act(() => { exp.onRetry(); });
      expect(pdf.onExportOpenedWithNotes).toHaveBeenCalledTimes(2);

      act(() => { exp.onShare(); });
      expect(pdf.onShare).toHaveBeenCalledTimes(1);

      // Web 端 NATIVE_ONLY 映射为 nativeOnly=true
      m.rerender(app, makePdf({ visible: true, stage: 'failed', errorCode: 'NATIVE_ONLY', error: 'PDF 导出请在平板端使用' }));
      expect(latestReader().exporting!.nativeOnly).toBe(true);
    } finally {
      m.unmount();
    }
  });

  test('10. 旧设置迁移（orig/spread/fit、熄灯 orig->soft、亮灯 orig->orig、dark->night）、竖屏强制单页、动效开关与恢复默认', async () => {
    // 场景 A：旧本机存过 orig + 熄灯(dark) + fit
    await setPref('localdm.themePref', 'dark');
    await setPref('localdm.paperTone', 'orig');
    await setPref('localdm.readingLayout', 'fit');
    await setPref('localdm.flipMode', 'tap');
    await setPref('localdm.trimMargins', 'false');
    await setPref('localdm.turnMode', 'swap');
    await setPref('localdm.motionEnabled', 'false');

    const realApp = new AppState();
    await realApp.loadLocalPrefs();
    expect(realApp.readingLayout).toBe('one');
    expect(realApp.preferTwoPages).toBe(false);
    expect(realApp.paperTone).toBe('soft');
    expect(realApp.resolvePaperTone(true)).toBe('soft');
    expect(realApp.tapToFlip).toBe(true);
    expect(realApp.trimMargins).toBe(false);
    expect(realApp.turnMode).toBe('swap');
    expect(realApp.motionEnabled).toBe(false);
    expect(getUserMotionEnabled()).toBe(false);

    // 恢复默认清掉所有新加项
    await realApp.factoryResetLocalMemory();
    expect(realApp.trimMargins).toBe(true);
    expect(realApp.turnMode).toBe('book');
    expect(realApp.tapToFlip).toBe(false);
    expect(realApp.motionEnabled).toBe(true);
    expect(getUserMotionEnabled()).toBe(true);
    expect(realApp.preferTwoPages).toBe(true);

    // 场景 B：亮灯时旧 orig 仍是 orig；dark 对应 night；orig/spread 横屏按两页
    await clearAllPrefs();
    await setPref('localdm.themePref', 'light');
    await setPref('localdm.paperTone', 'orig');
    await setPref('localdm.readingLayout', 'orig');
    const lightApp = new AppState();
    await lightApp.loadLocalPrefs();
    expect(lightApp.paperTone).toBe('orig');
    expect(lightApp.resolvePaperTone(false)).toBe('orig');
    expect(lightApp.preferTwoPages).toBe(true);

    await setPref('localdm.paperTone', 'dark');
    const darkToneApp = new AppState();
    await darkToneApp.loadLocalPrefs();
    expect(darkToneApp.resolvePaperTone(true)).toBe('night');

    // 竖屏一律 two=false；系统已开减弱动效时 Settings motion.locked=true
    mockWindowDims = { width: 768, height: 1024, scale: 2, fontScale: 1 };
    mockSystemReducedMotion = true;
    const uiApp = makeApp({ readingLayout: 'spread' });
    const m = mountReader(uiApp);
    try {
      expect(latestReader().two).toBe(false);
      expect(latestSettings().motion.locked).toBe(true);
      expect(latestSettings().motion.on).toBe(false);
      // onZoom 接 app.toggleImmersive
      act(() => { latestReader().onZoom?.(true); });
      expect(uiApp.toggleImmersive).toHaveBeenCalledWith(true);
    } finally {
      m.unmount();
    }
  });

  test('11. ReadingSettingsModal 作为薄转接直接渲染 v3 Settings', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onTone = jest.fn();
    const onTrim = jest.fn();
    try {
      act(() => {
        root.render(
          <ReadingSettingsModal
            visible
            layout="two"
            onChangeLayout={jest.fn()}
            themeMode="night"
            onChangeThemeMode={jest.fn()}
            paperTone="nr"
            onChangePaperTone={jest.fn()}
            v3Tone="soft"
            onChangeV3Tone={onTone}
            flipMode="swipe"
            onChangeFlipMode={jest.fn()}
            trim={true}
            onChangeTrim={onTrim}
            glass="regular"
            onChangeGlass={jest.fn()}
            onClose={jest.fn()}
          />,
        );
      });
      const s = latestSettings();
      expect(s.visible).toBe(true);
      expect(s.tone).toBe('soft');
      expect(s.two).toBe(true);
      expect(s.trim).toBe(true);
      s.onTone('night');
      expect(onTone).toHaveBeenCalledWith('night');
      s.onTrim(false);
      expect(onTrim).toHaveBeenCalledWith(false);
    } finally {
      act(() => { root.unmount(); });
      container.remove();
    }
  });
});
