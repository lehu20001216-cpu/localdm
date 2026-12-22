import React, { act } from 'react';
import { AppClipboard, buildIsolationScopeKey } from '../src/data/appClipboard';
import { PersonalBoardStore, computeBoardStrokesRenderSignature } from '../src/data/personalBoardStore';
import { ReaderNotes } from '../src/data/readerNotes';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import {
  SharedBoardStore,
  type SharedBoardEvent,
  type SharedBoardSyncTransport,
} from '../src/data/sharedBoardStore';
import { BoardScreen } from '../src/screens/BoardScreen';
import {
  SharedBoardCanvas,
  nativeViewportToWorld,
  nativeWorldRectToViewport,
} from '../src/components/SharedBoardCanvas';
import { V2Provider } from '../src/v2/theme';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';
let mockNativeBoardAvailable = false;
let mockApp: any = null;
const mockStorage = new Map<string, string>();
let mockLastNativeBoardProps: Record<string, any> | null = null;
const mockViewPropsByTestId = new Map<string, Record<string, any>>();

const mockBoardCanvasBridge = {
  applyStrokes: jest.fn(async () => true),
  clearCanvas: jest.fn(async () => true),
  syncUndoState: jest.fn(async () => true),
  showRect: jest.fn(async () => true),
};

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/ThemeContext', () => {
  const { NIGHT_PALETTE } = require('../src/theme/tokens');
  return { useTheme: () => NIGHT_PALETTE };
});
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: {
      visible: false,
      onClose: jest.fn(),
      paperTone: 'warm',
      flipMode: 'slide',
      layout: 'fit',
      onChangePaperTone: jest.fn(),
      onChangeFlipMode: jest.fn(),
      onChangeLayout: jest.fn(),
      nightMode: 'off',
      onChangeNightMode: jest.fn(),
    },
  }),
}));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setPref: jest.fn(async (key: string, val: string) => {
    mockStorage.set(key, val);
  }),
  removePref: jest.fn(async (key: string) => {
    mockStorage.delete(key);
  }),
  getAllPrefKeys: jest.fn(async () => Array.from(mockStorage.keys())),
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
  isNativeBoardCanvasAvailable: () => mockNativeBoardAvailable,
  get BoardCanvasBridge() {
    return mockBoardCanvasBridge;
  },
  PencilKitBridge: {},
}));
jest.mock('expo-modules-core', () => ({
  requireNativeViewManager: (name: string) => {
    if (name !== 'LocalDmBoardCanvas') return null;
    const ReactMod = require('react');
    return function MockNativeBoardView(props: Record<string, any>) {
      mockLastNativeBoardProps = props;
      return ReactMod.createElement('div', { 'data-testid': 'mock-native-shared-board' });
    };
  },
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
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
  const R = require('react');
  const Image = ({ testID, source }: Record<string, any>) =>
    R.createElement('img', { 'data-testid': testID, src: source?.uri ?? '', 'data-headers': source?.headers ? JSON.stringify(source.headers) : '' });
  return { Image: Object.assign(Image, { prefetch: jest.fn(async () => true) }) };
});
jest.mock('react-native-svg', () => {
  const R = require('react');
  const box = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    R.createElement('div', { 'data-testid': testID }, children);
  const shape = () => R.createElement('div');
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
    LinearGradient: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy({}, { get: () => () => proxy });
    return proxy;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    PointerType: { STYLUS: 1, TOUCH: 0 },
    Gesture: {
      Pan: chain,
      Tap: chain,
      Pinch: chain,
      LongPress: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const R = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    R.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    Easing: { bezier: () => ({}), inOut: () => ({}), out: () => ({}), cubic: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    useSharedValue: (v: number) => ({ value: v }),
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native', () => {
  const R = require('react');
  const View = ({ children, testID, style, onLayout, ...rest }: Record<string, any>) => {
    if (typeof testID === 'string') {
      mockViewPropsByTestId.set(testID, { style, onLayout, ...rest });
    }
    return R.createElement('div', { 'data-testid': testID }, children);
  };
  const Text = ({ children, testID }: Record<string, unknown>) =>
    R.createElement('span', { 'data-testid': testID }, children);
  const Pressable = ({ children, testID, onPress, onLongPress }: Record<string, any>) =>
    R.createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        onClick: onPress,
        onContextMenu: onLongPress,
      },
      typeof children === 'function' ? children({ pressed: false }) : children,
    );
  const ScrollView = ({ children, testID }: Record<string, unknown>) =>
    R.createElement('div', { 'data-testid': testID }, children);
  const TextInput = ({ value, onChangeText, testID, placeholder }: Record<string, any>) =>
    R.createElement('input', {
      'data-testid': testID,
      value: value ?? '',
      placeholder,
      onChange: (e: any) => onChangeText?.(e.target.value),
    });
  const Image = ({ testID, source }: Record<string, any>) =>
    R.createElement('img', {
      'data-testid': testID,
      src: source?.uri ?? '',
      'data-headers': source?.headers ? JSON.stringify(source.headers) : '',
    });
  const Modal = ({ visible, children }: Record<string, any>) =>
    visible ? R.createElement('div', { 'data-testid': 'mock-modal' }, children) : null;
  return {
    View,
    Text,
    Pressable,
    TouchableOpacity: Pressable,
    ScrollView,
    KeyboardAvoidingView: View,
    TextInput,
    Image,
    Modal,
    PanResponder: {
      create: (config: Record<string, any>) => ({
        panHandlers: { __panConfig: config },
      }),
    },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    Dimensions: { get: () => ({ width: 1180, height: 820 }) },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (spec: Record<string, any>) => spec[mockPlatformOS] ?? spec.default,
    },
  };
});

function createFakeServer() {
  const events: SharedBoardEvent[] = [];
  let seq = 0;
  let online = true;
  const transport: SharedBoardSyncTransport = {
    getEvents: async (afterSeq) => {
      if (!online) throw new Error('offline');
      return {
        status: 200,
        body: {
          events: events.filter((e) => e.seq > afterSeq),
          lastSeq: seq,
        },
      };
    },
    postEvent: async (req) => {
      if (!online) throw new Error('offline');
      const existing = events.find((e) => e.clientOpId === req.clientOpId);
      if (existing) {
        return { status: 200, body: { event: existing, duplicate: true } };
      }
      seq += 1;
      const evt: SharedBoardEvent = {
        seq,
        eventId: `evt-${seq}`,
        clientOpId: req.clientOpId,
        kind: req.kind as any,
        authorRoleId: req.roleId ?? 'role-a',
        payload: req.payload,
        createdAt: new Date().toISOString(),
      };
      events.push(evt);
      return { status: 200, body: { event: evt, duplicate: false } };
    },
    postPresence: async () => ({ status: 200, body: { ok: true } }),
  };
  return {
    events,
    transport,
    setOnline: (v: boolean) => {
      online = v;
    },
  };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost',
  });
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).HTMLElement = dom.window.HTMLElement;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  return { dom, container, root };
}

function createMockApp(sharedBoard: SharedBoardStore) {
  const readerNotes = new ReaderNotes();
  const personalBoard = new PersonalBoardStore(readerNotes);
  const appClipboard = new AppClipboard();
  const sharedBoardQueue = new SharedBoardPendingQueue();
  const scope = { sessionId: 'sess-1', generation: 1, roleId: 'role-a' };
  appClipboard.setScope(scope);
  sharedBoardQueue.setScope(scope);

  const app: any = {
    api: null,
    online: true,
    connectionHealth: 'online',
    readerAuthorizationPending: false,
    networkImageVersion: 'v1',
    taskIdentityEpoch: 1,
    section: 'board',
    page: 2,
    openedPages: 4,
    rolePageCount: 10,
    handbookPageCount: 0,
    truthUnlocked: false,
    truthPageCount: 0,
    myRoleId: 'role-a',
    myRole: { roleId: 'role-a', displayName: '林医生', seatImage: null },
    isAdmin: false,
    hasNewCards: false,
    unreadTalk: 0,
    unreadWhisper: 0,
    serverAddress: 'http://192.168.1.5:5123',
    ui: { phaseIndex: 1, phaseTitle: '第一幕' },
    catalog: {
      storyTitle: '测试剧本',
      mine: 'role-a',
      generation: 1,
      sessionId: 'sess-1',
      roles: [
        { roleId: 'role-a', displayName: '林医生', seatImage: null },
        { roleId: 'role-b', displayName: '陈管家', seatImage: null },
      ],
      cards: [
        {
          cardId: 'card-1',
          displayName: '书房钥匙',
          groupName: '一层',
          sourceOrder: 1,
          isAvailable: true,
          hasBack: true,
        },
      ],
      cardViews: {},
      claimedRoles: new Set(['role-a', 'role-b']),
      isAdmin: false,
      hasCardViews: true,
      storyState: 'Ready',
    },
    cardViews: new Map([['card-1', { seen: true, showBack: false, version: 1 }]]),
    boardIsolationScope: scope,
    readerNotes,
    personalBoard,
    appClipboard,
    sharedBoardQueue,
    sharedBoard,
    select: jest.fn((next: string) => {
      app.section = next;
    }),
    setPage: jest.fn(),
    jumpToCard: jest.fn(),
    jumpToMessage: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    notify: jest.fn(),
    setReleasedNotice: jest.fn(),
    release: jest.fn(async () => {}),
  };
  return app;
}

describe('Batch 3: SharedBoardStore & SharedBoard UI', () => {
  beforeEach(() => {
    mockStorage.clear();
    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;
    mockLastNativeBoardProps = null;
    mockViewPropsByTestId.clear();
    jest.clearAllMocks();
  });

  test('offline queue persists per scope, flushes FIFO on reconnect, and deduplicates by clientOpId', async () => {
    const server = createFakeServer();
    server.setOnline(false);

    const store = new SharedBoardStore(server.transport);
    await store.bind('sess-1', 'role-a', 1);

    const el = store.addTextBox({ text: '离线推理便签', x: 100, y: 120 });
    expect(el).not.toBeNull();
    expect(store.pendingCount).toBe(1);
    expect(store.elements).toHaveLength(1);

    // Re-bind fresh instance to verify snapshot persistence
    const restored = new SharedBoardStore(server.transport);
    await restored.bind('sess-1', 'role-a', 1);
    expect(restored.pendingCount).toBe(1);
    expect(restored.elements[0]?.text).toBe('离线推理便签');

    // Scope isolation: different generation sees clean board
    const otherGen = new SharedBoardStore(server.transport);
    await otherGen.bind('sess-1', 'role-a', 2);
    expect(otherGen.elements).toHaveLength(0);
    expect(otherGen.pendingCount).toBe(0);

    // Reconnect and flush
    server.setOnline(true);
    const flushed = await restored.flushPendingOps();
    expect(flushed.sent).toBe(1);
    expect(flushed.remaining).toBe(0);
    expect(server.events).toHaveLength(1);

    // Re-applying same server event is idempotent (clientOpId dedupe)
    const duplicateApplied = restored.applyIncomingServerEvent(server.events[0]!);
    expect(duplicateApplied).toBe(false);
    expect(restored.elements).toHaveLength(1);
  });

  test('two-layer strokes, owner-only delete, and sticker bound-stroke isolation', async () => {
    const server = createFakeServer();
    const storeA = new SharedBoardStore(server.transport);
    await storeA.bind('sess-1', 'role-a', 1);

    const sticker = storeA.addSticker({
      imageDataUri: 'data:image/png;base64,AAAA',
      x: 100,
      y: 100,
      width: 240,
      height: 160,
      sourceLabel: '角色本 第 2 页',
    });
    expect(sticker).not.toBeNull();

    // Role A draws a stroke inside the sticker -> bound to sticker
    const ownStroke = storeA.commitStroke({
      color: '#edd19a',
      width: 3,
      points: [
        { x: 120, y: 120 },
        { x: 180, y: 150 },
      ],
    });
    expect(ownStroke?.boundElementId).toBe(sticker!.id);

    // Role B draws a stroke on the same sticker (arrives via server event)
    const roleBStrokeEvent: SharedBoardEvent = {
      seq: 99,
      eventId: 'evt-b-1',
      clientOpId: 'op-b-1',
      kind: 'add_stroke',
      authorRoleId: 'role-b',
      payload: {
        stroke: {
          id: 'stroke-b-1',
          authorRoleId: 'role-b',
          color: '#8fd3c8',
          width: 3,
          boundElementId: sticker!.id,
          points: [
            { x: 130, y: 130 },
            { x: 190, y: 160 },
          ],
        },
      },
      createdAt: new Date().toISOString(),
    };
    storeA.applyIncomingServerEvent(roleBStrokeEvent);

    expect(storeA.ownStrokes).toHaveLength(1);
    expect(storeA.otherStrokes).toHaveLength(1);

    // Role A deletes their own sticker -> deletes Role A's bound stroke ONLY; Role B's stroke survives
    const delResult = storeA.deleteElement(sticker!.id);
    expect(delResult.ok).toBe(true);
    expect(delResult.deletedStrokeIds).toEqual([ownStroke!.id]);
    expect(storeA.elements).toHaveLength(0);
    expect(storeA.ownStrokes).toHaveLength(0);
    expect(storeA.otherStrokes).toHaveLength(1);
    expect(storeA.otherStrokes[0]?.id).toBe('stroke-b-1');

    // Role A undo restores their sticker and their own bound stroke without touching Role B
    expect(storeA.undo()).toBe(true);
    expect(storeA.elements).toHaveLength(1);
    expect(storeA.ownStrokes).toHaveLength(1);
    expect(storeA.otherStrokes).toHaveLength(1);
  });

  test('lasso selects own elements & strokes, moves them together, and supports undo', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);

    const note = store.addTextBox({ text: '时间线节点', x: 120, y: 120, width: 160, height: 80 });
    const stroke = store.commitStroke({
      color: '#f4f1e6',
      width: 3,
      points: [
        { x: 140, y: 220 },
        { x: 200, y: 240 },
      ],
    });
    expect(note).not.toBeNull();
    expect(stroke).not.toBeNull();

    const sel = store.selectInRect({ x: 100, y: 100, width: 220, height: 180 });
    expect(sel.elementIds).toContain(note!.id);
    expect(sel.ownStrokeIds).toContain(stroke!.id);

    expect(store.moveLassoSelection(sel, 50, 30)).toBe(true);
    expect(store.elements[0]?.x).toBe(170);
    expect(store.elements[0]?.y).toBe(150);
    expect(store.ownStrokes[0]?.points[0]?.x).toBe(190);

    expect(store.undo()).toBe(true);
    expect(store.elements[0]?.x).toBe(120);
    expect(store.ownStrokes[0]?.points[0]?.x).toBe(140);
  });

  test('Batch 2 SharedBoardPendingQueue item is ingested into SharedBoardStore and triggers unread dot without forced jump', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);
    store.setViewing(false);

    const queue = new SharedBoardPendingQueue();
    queue.setDeliveryHandler((item) => {
      store.ingestPendingQueueItem(item);
    });
    queue.enqueue(
      { sessionId: 'sess-1', generation: 1, roleId: 'role-a' },
      {
        kind: 'reader-capture',
        imageDataUri: 'data:image/png;base64,BBBB',
        sourcePage: 3,
        sourceRoleId: 'role-a',
        sourceLabel: '角色本 第 3 页',
      },
    );

    expect(store.elements).toHaveLength(1);
    expect(store.elements[0]?.kind).toBe('sticker');
    expect(store.elements[0]?.sourceLabel).toBe('角色本 第 3 页');

    // Incoming remote event while not viewing sets hasUnread = true
    store.applyIncomingServerEvent({
      seq: 5,
      eventId: 'evt-remote-5',
      clientOpId: 'op-remote-5',
      kind: 'add_element',
      authorRoleId: 'role-b',
      payload: {
        element: {
          id: 'el-remote-5',
          kind: 'text',
          authorRoleId: 'role-b',
          x: 320,
          y: 160,
          width: 200,
          height: 90,
          text: '陈管家补充线索',
        },
      },
      createdAt: new Date().toISOString(),
    });
    expect(store.hasUnread).toBe(true);
  });

  test('BoardScreen renders shared/mine toggle, online viewers, live/recalled clue cards, and owner-only attribution menu', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);
    store.setViewers([
      { roleId: 'role-a', writing: true },
      { roleId: 'role-b', writing: false },
    ]);
    const ownNote = store.addTextBox({ text: '我的推理笔记', x: 80, y: 90 });
    store.addCardReference({ cardId: 'card-1', sourceLabel: '书房钥匙', x: 340, y: 90 });
    store.applyIncomingServerEvent({
      seq: 10,
      eventId: 'evt-10',
      clientOpId: 'op-10',
      kind: 'add_element',
      authorRoleId: 'role-b',
      payload: {
        element: {
          id: 'el-other-1',
          kind: 'text',
          authorRoleId: 'role-b',
          x: 80,
          y: 260,
          width: 220,
          height: 96,
          text: '陈管家的发言',
        },
      },
      createdAt: new Date().toISOString(),
    });

    mockApp = createMockApp(store);
    await mockApp.readerNotes.bind('sess-1', 'role-a', 'dev-1', 1);
    await mockApp.personalBoard.bind('sess-1', 'role-a', 1);
    mockApp.personalBoard.addTextBox({ text: '我的私人记录', page: 2, phaseTitle: '第一幕' });

    const { container, root } = setupDom();
    await act(async () => {
      root.render(React.createElement(BoardScreen));
    });

    // 默认进入「我的」页，且切换顺序按第三版：「大家的」在左、「我的」在右
    const subTabBar = container.querySelector('[data-testid="board-subtab-bar"]');
    const tabs = subTabBar ? Array.from(subTabBar.querySelectorAll('[data-testid^="board-subtab-"]')) : [];
    expect(tabs.map((el: any) => el.getAttribute('data-testid'))).toEqual([
      'board-subtab-shared',
      'board-subtab-mine',
    ]);
    expect(container.querySelector('[data-testid="board-mine-container"]')).not.toBeNull();
    expect(container.textContent).toContain('我的私人记录');

    // 切换到「共享」页
    const sharedBtn = container.querySelector('[data-testid="board-subtab-shared"]') as HTMLElement;
    expect(sharedBtn).not.toBeNull();
    await act(async () => {
      sharedBtn.click();
    });

    // 只列别的在看的人，不写人数
    expect(container.querySelector('[data-testid="shared-board-viewers"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="shared-board-viewer-role-a"]')).toBeNull();
    expect(container.querySelector('[data-testid="shared-board-viewer-role-b"]')).not.toBeNull();
    expect(container.textContent).not.toContain('2 人在看');
    // Live clue card rendered
    expect(container.querySelector('[data-testid^="shared-card-live-"]')).not.toBeNull();
    // 自己写的靠纸色认，不署名；别人写的署名
    expect(container.querySelector(`[data-testid="shared-board-element-${ownNote!.id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="shared-board-author-${ownNote!.id}"]`)).toBeNull();
    expect(container.querySelector('[data-testid="shared-board-author-el-other-1"]')?.textContent).toBe('陈管家');

    // Recall card-1 -> renders「已收回」
    mockApp.catalog.cards = [];
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });
    expect(container.textContent).toContain('已收回');

    // Toggle to「我的」sub-tab
    const mineBtn = container.querySelector('[data-testid="board-subtab-mine"]') as HTMLElement;
    expect(mineBtn).not.toBeNull();
    await act(async () => {
      mineBtn.click();
    });
    expect(container.querySelector('[data-testid="board-mine-container"]')).not.toBeNull();
    expect(container.textContent).toContain('我的私人记录');

    await act(async () => {
      root.unmount();
    });
  });

  test('iOS native SharedBoardCanvas passes readOnlyStrokesJson and deduplicates ownStrokes via computeBoardStrokesRenderSignature', async () => {
    mockPlatformOS = 'ios';
    mockNativeBoardAvailable = true;

    const ownStrokes = [
      {
        id: 's-own-1',
        authorRoleId: 'role-a',
        color: '#f4f1e6',
        width: 3,
        points: [
          { x: 10, y: 10 },
          { x: 40, y: 40 },
        ],
      },
    ];
    const otherStrokes = [
      {
        id: 's-other-1',
        authorRoleId: 'role-b',
        color: '#8fd3c8',
        width: 3,
        points: [
          { x: 80, y: 80 },
          { x: 120, y: 120 },
        ],
      },
    ];

    const sig = computeBoardStrokesRenderSignature(ownStrokes);
    expect(sig.length).toBeGreaterThan(0);

    const { root } = setupDom();
    const renderCanvas = () =>
      React.createElement(
        V2Provider,
        null,
        React.createElement(SharedBoardCanvas, {
          currentRoleId: 'role-a',
          items: [],
          ownStrokes,
          otherStrokes,
          toolMode: 'pen',
          penColor: '#f4f1e6',
          hasClipboardItem: false,
          lassoSelection: null,
          resolveRoleName: (r) => r,
          resolveCardDisplay: () => ({ card: null, view: null, frontUri: null, backUri: null }),
          onCommitStroke: jest.fn(),
          onSyncNativeOwnStrokes: jest.fn(),
          onEraseAt: jest.fn(),
          onMoveElement: jest.fn(),
          onUpdateElementText: jest.fn(),
          onDeleteElement: jest.fn(),
          onDeleteStroke: jest.fn(),
          onCopyElement: jest.fn(),
          onSelectLasso: jest.fn(),
          onMoveLasso: jest.fn(),
          onCopyLasso: jest.fn(),
          onClearLasso: jest.fn(),
          onPasteAt: jest.fn(),
        }),
      );

    await act(async () => {
      root.render(renderCanvas());
    });

    expect(mockLastNativeBoardProps).not.toBeNull();
    expect(typeof mockLastNativeBoardProps!.readOnlyStrokesJson).toBe('string');
    expect(mockLastNativeBoardProps!.readOnlyStrokesJson).toContain('s-other-1');
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenCalledTimes(1);

    // Re-rendering with identical ownStrokes signature does NOT re-call applyStrokes
    await act(async () => {
      root.render(renderCanvas());
    });
    expect(mockBoardCanvasBridge.applyStrokes).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  test('P0-3: reconnect gap backfill does not jump lastSeq over 6,7,8 when offline op commits as seq=9', async () => {
    const server = createFakeServer();
    const store = new SharedBoardStore(server.transport);
    await store.bind('sess-1', 'role-a', 1);

    // Seed initial contiguous events seq 1..5
    for (let i = 1; i <= 5; i++) {
      await server.transport.postEvent({
        clientOpId: `seed-${i}`,
        kind: 'add_element',
        roleId: 'role-b',
        payload: {
          element: {
            id: `el-seed-${i}`,
            kind: 'text',
            authorRoleId: 'role-b',
            x: 50 + i * 20,
            y: 50,
            width: 140,
            height: 60,
            text: `初始-${i}`,
          },
        },
      });
    }
    await store.syncFromServer();
    expect(store.elements).toHaveLength(5);

    // Go offline and enqueue 1 local op
    server.setOnline(false);
    const localEl = store.addTextBox({ text: '我离线写的-9', x: 300, y: 300 });
    expect(localEl).not.toBeNull();
    expect(store.pendingCount).toBe(1);

    // Meanwhile another player writes seq 6, 7, 8 directly to server
    server.setOnline(true);
    for (let i = 6; i <= 8; i++) {
      await server.transport.postEvent({
        clientOpId: `remote-${i}`,
        kind: 'add_element',
        roleId: 'role-b',
        payload: {
          element: {
            id: `el-remote-${i}`,
            kind: 'text',
            authorRoleId: 'role-b',
            x: 100 + i * 20,
            y: 200,
            width: 140,
            height: 60,
            text: `他人写入-${i}`,
          },
        },
      });
    }

    // Reconnect and flush first -> local op gets seq=9, gap 6,7,8 MUST be auto-fetched!
    const flushed = await store.flushPendingOps();
    expect(flushed.sent).toBe(1);
    expect(flushed.remaining).toBe(0);

    const ids = store.elements.map((e) => e.id);
    expect(ids).toContain('el-remote-6');
    expect(ids).toContain('el-remote-7');
    expect(ids).toContain('el-remote-8');
    expect(ids).toContain(localEl!.id);
    expect(store.elements).toHaveLength(9);

    // Also verify out-of-order SSE event (seq=11 while lastSeq=9 and seq=10 exists on server) triggers gap sync
    await server.transport.postEvent({
      clientOpId: 'remote-10',
      kind: 'add_element',
      roleId: 'role-b',
      payload: {
        element: {
          id: 'el-remote-10',
          kind: 'text',
          authorRoleId: 'role-b',
          x: 420,
          y: 200,
          width: 140,
          height: 60,
          text: '漏掉的-10',
        },
      },
    });
    const res11 = await server.transport.postEvent({
      clientOpId: 'remote-11',
      kind: 'add_element',
      roleId: 'role-b',
      payload: {
        element: {
          id: 'el-remote-11',
          kind: 'text',
          authorRoleId: 'role-b',
          x: 460,
          y: 200,
          width: 140,
          height: 60,
          text: '先到的-11',
        },
      },
    });
    store.applyIncomingServerEvent(res11.body!.event as SharedBoardEvent);
    await new Promise((r) => setTimeout(r, 20));
    expect(store.elements.map((e) => e.id)).toContain('el-remote-10');
    expect(store.elements.map((e) => e.id)).toContain('el-remote-11');
  });

  test('P0-4: iOS native SharedBoardCanvas aligns events, sticker/card DTOs, pen tool, syncUndoState, and lasso mode', async () => {
    mockPlatformOS = 'ios';
    mockNativeBoardAvailable = true;

    const onSyncNativeOwnStrokes = jest.fn();
    const onDeleteElement = jest.fn();
    const onOpenCard = jest.fn();
    const onJumpToSource = jest.fn();
    const onUpdateElementText = jest.fn();
    const onPasteAt = jest.fn();

    const elements = [
      {
        id: 'el-sticker-1',
        kind: 'sticker' as const,
        authorRoleId: 'role-a',
        x: 50,
        y: 60,
        width: 200,
        height: 140,
        imageDataUri: 'data:image/png;base64,AAA',
        sourceLabel: '角色本 第 2 页',
        sourcePage: 2,
        sourceRoleId: 'role-a',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'el-card-live',
        kind: 'card' as const,
        authorRoleId: 'role-b',
        cardId: 'card-1',
        x: 280,
        y: 60,
        width: 180,
        height: 220,
        sourceLabel: '书房钥匙',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'el-card-recalled',
        kind: 'card' as const,
        authorRoleId: 'role-b',
        cardId: 'card-gone',
        x: 480,
        y: 60,
        width: 180,
        height: 220,
        sourceLabel: '旧线索',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'el-text-other',
        kind: 'text' as const,
        authorRoleId: 'role-b',
        x: 80,
        y: 260,
        width: 200,
        height: 90,
        text: '他人文字',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const { container, root } = setupDom();
    const renderNative = (toolMode: 'pen' | 'lasso' | 'scroll' = 'pen') =>
      React.createElement(
        V2Provider,
        null,
        React.createElement(SharedBoardCanvas, {
          currentRoleId: 'role-a',
          items: elements,
          ownStrokes: [],
          otherStrokes: [],
          toolMode,
          penColor: '#f4f1e6',
          canUndo: true,
          canRedo: false,
          hasClipboardItem: true,
          lassoSelection: null,
          resolveRoleName: (r) => (r === 'role-b' ? '陈管家' : '林医生'),
          resolveCardDisplay: (cardId) =>
            cardId === 'card-1'
              ? {
                  card: {
                    cardId: 'card-1',
                    displayName: '书房钥匙',
                    groupName: '一层',
                    sourceOrder: 1,
                    isAvailable: true,
                    hasBack: true,
                  } as any,
                  view: { seen: true, showBack: true, version: 2 },
                  frontUri: 'http://host/front.png',
                  backUri: 'http://host/back.png',
                }
              : { card: null, view: null, frontUri: null, backUri: null },
          onCommitStroke: jest.fn(),
          onSyncNativeOwnStrokes,
          onEraseAt: jest.fn(),
          onMoveElement: jest.fn(),
          onUpdateElementText,
          onDeleteElement,
          onDeleteStroke: jest.fn(),
          onCopyElement: jest.fn(),
          onOpenCard,
          onJumpToSource,
          onSelectLasso: jest.fn(),
          onMoveLasso: jest.fn(),
          onCopyLasso: jest.fn(),
          onClearLasso: jest.fn(),
          onPasteAt,
        }),
      );

    await act(async () => {
      root.render(renderNative('pen'));
    });

    expect(mockLastNativeBoardProps).not.toBeNull();
    expect(mockLastNativeBoardProps!.tool).toBe('pen');
    expect(mockLastNativeBoardProps!.penColor).toBe('#f4f1e6');
    // 黑板只认笔
    expect(mockLastNativeBoardProps!.allowFingerDrawing).toBe(false);
    expect(mockLastNativeBoardProps!.readOnly).toBe(false);
    expect(mockBoardCanvasBridge.syncUndoState).toHaveBeenCalledWith(expect.any(String), true, false);

    // Sticker kind must stay 'sticker' (not 'capture'); cards carry imageDataUri/showBack/recalled
    const parsedElements = JSON.parse(mockLastNativeBoardProps!.elementsJson);
    expect(parsedElements[0].kind).toBe('sticker');
    expect(parsedElements[0].own).toBe(true);
    expect(parsedElements[0].authorLabel).toBeUndefined();
    expect(parsedElements[1]).toMatchObject({
      kind: 'card',
      imageDataUri: 'http://host/back.png',
      showBack: true,
      recalled: false,
      own: false,
      authorLabel: '陈管家',
    });
    expect(parsedElements[2]).toMatchObject({
      kind: 'card',
      recalled: true,
    });

    // onDrawingCommitted reads nativeEvent.json
    const nativeJson = JSON.stringify({
      version: 1,
      strokes: [
        {
          id: 'pk-0',
          inkType: 'pen',
          color: { r: 1, g: 1, b: 1, a: 1 },
          points: [{ x: 10, y: 20, timeOffset: 0, width: 3, height: 3, opacity: 1, force: 1, azimuth: 0, altitude: 1 }],
        },
      ],
    });
    await act(async () => {
      mockLastNativeBoardProps!.onDrawingCommitted({ nativeEvent: { json: nativeJson } });
    });
    expect(onSyncNativeOwnStrokes).toHaveBeenCalledTimes(1);

    // 自己放的按住能拿掉
    await act(async () => {
      mockLastNativeBoardProps!.onElementLongPress({ nativeEvent: { id: 'el-sticker-1', x: 60, y: 70 } });
    });
    await act(async () => {
      (container.querySelector('[data-testid="shared-board-menu-delete"]') as HTMLElement).click();
    });
    expect(onDeleteElement).toHaveBeenCalledTimes(1);
    expect(onDeleteElement).toHaveBeenCalledWith('el-sticker-1');

    // onElementJumpSource delegates to onJumpToSource
    await act(async () => {
      mockLastNativeBoardProps!.onElementJumpSource({ nativeEvent: { id: 'el-sticker-1' } });
    });
    expect(onJumpToSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'el-sticker-1', sourcePage: 2 }));

    // onElementSelected opens live card or opens text editor (including others' text!)
    await act(async () => {
      mockLastNativeBoardProps!.onElementSelected({ nativeEvent: { id: 'el-card-live' } });
    });
    expect(onOpenCard).toHaveBeenCalledWith('card-1');

    await act(async () => {
      mockLastNativeBoardProps!.onElementSelected({ nativeEvent: { id: 'el-text-other' } });
    });
    expect(container.querySelector('[data-testid="shared-board-native-text-editor"]')).not.toBeNull();

    // onElementLongPress opens attribution menu; onBlankLongPress opens paste menu
    await act(async () => {
      mockLastNativeBoardProps!.onElementLongPress({ nativeEvent: { id: 'el-text-other', x: 90, y: 100 } });
    });
    expect(container.querySelector('[data-testid="shared-board-attribution-menu"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="shared-board-attribution-author"]')?.textContent).toBe('陈管家写的');
    expect(container.querySelector('[data-testid="shared-board-menu-delete"]')).toBeNull();

    await act(async () => {
      mockLastNativeBoardProps!.onBlankLongPress({ nativeEvent: { x: 120, y: 140, viewX: 80, viewY: 90 } });
    });
    const pasteBtn = container.querySelector('[data-testid="shared-board-paste-here"]') as HTMLElement;
    expect(pasteBtn).not.toBeNull();
    await act(async () => {
      pasteBtn.click();
    });
    expect(onPasteAt).toHaveBeenCalledWith(120, 140);

    // Switching to lasso mode disables PencilKit drawing and mounts lasso overlay
    await act(async () => {
      root.render(renderNative('lasso'));
    });
    expect(mockLastNativeBoardProps!.readOnly).toBe(true);
    expect(container.querySelector('[data-testid="shared-board-native-lasso-overlay"]')).not.toBeNull();

    // 看的时候拿起笔照样能写
    await act(async () => {
      root.render(renderNative('scroll'));
    });
    expect(mockLastNativeBoardProps!.readOnly).toBe(false);

    await act(async () => {
      root.unmount();
    });
  });

  test('P0-5: allows editing/moving other role elements and lasso-moving other role strokes per ADR 0001', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);

    // Role B adds a text element and a freehand stroke
    store.applyIncomingServerEvent({
      seq: 1,
      eventId: 'evt-b-el',
      clientOpId: 'op-b-el',
      kind: 'add_element',
      authorRoleId: 'role-b',
      payload: {
        element: {
          id: 'el-b-text',
          kind: 'text',
          authorRoleId: 'role-b',
          x: 120,
          y: 120,
          width: 180,
          height: 80,
          text: '陈管家原始笔记',
        },
      },
      createdAt: new Date().toISOString(),
    });
    store.applyIncomingServerEvent({
      seq: 2,
      eventId: 'evt-b-st',
      clientOpId: 'op-b-st',
      kind: 'add_stroke',
      authorRoleId: 'role-b',
      payload: {
        stroke: {
          id: 'stroke-b-free',
          authorRoleId: 'role-b',
          color: '#8fd3c8',
          width: 3,
          points: [
            { x: 150, y: 240 },
            { x: 210, y: 260 },
          ],
        },
      },
      createdAt: new Date().toISOString(),
    });

    // Role A can move & edit Role B's text element, but CANNOT delete it
    expect(store.moveElement('el-b-text', 200, 180)).toBe(true);
    expect(store.elements.find((e) => e.id === 'el-b-text')?.x).toBe(200);
    expect(store.updateElementText('el-b-text', '林医生补充后笔记')).toBe(true);
    expect(store.elements.find((e) => e.id === 'el-b-text')?.text).toBe('林医生补充后笔记');
    expect(store.deleteElement('el-b-text').ok).toBe(false);

    // Lasso selects Role B's stroke AND moves it together
    const sel = store.selectInRect({ x: 100, y: 100, width: 250, height: 220 });
    expect(sel.elementIds).toContain('el-b-text');
    expect(sel.strokeIds).toContain('stroke-b-free');
    expect(store.moveLassoSelection(sel, 40, 25)).toBe(true);
    expect(store.otherStrokes.find((s) => s.id === 'stroke-b-free')?.points[0]).toMatchObject({
      x: 190,
      y: 265,
    });

    // UI: clicking another role's text box enters edit mode
    mockApp = createMockApp(store);
    const { container, root } = setupDom();
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });
    const trigger = container.querySelector('[data-testid="shared-board-element-trigger-el-b-text"]') as HTMLElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });
    expect(container.querySelector('[data-testid="shared-board-element-input-el-b-text"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  test('P1-1: SharedBoardPendingQueue removes synchronously consumed items so later drain does not double-post', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);
    const queue = new SharedBoardPendingQueue();
    queue.setDeliveryHandler((item) => store.ingestPendingQueueItem(item) !== null);

    const scope = { sessionId: 'sess-1', generation: 1, roleId: 'role-a' };
    queue.enqueue(scope, {
      kind: 'reader-capture',
      imageDataUri: 'data:image/png;base64,CCCC',
      sourcePage: 2,
      sourceRoleId: 'role-a',
      sourceLabel: '角色本 第 2 页',
    });

    // Consumed synchronously -> queue must now be empty so subsequent bindReaderNotes().drain() posts nothing
    expect(store.elements).toHaveLength(1);
    expect(queue.list(scope)).toHaveLength(0);
    const drained = queue.drain(scope);
    expect(drained).toHaveLength(0);
    for (const item of drained) {
      store.ingestPendingQueueItem(item);
    }
    expect(store.elements).toHaveLength(1);
  });

  test('P1-2: copying and pasting a clue card on shared board preserves real cardId and renders live card', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);
    const original = store.addCardReference({
      cardId: 'card-1',
      sourceLabel: '书房钥匙',
      x: 100,
      y: 100,
    });
    expect(original).not.toBeNull();

    mockApp = createMockApp(store);
    const { container, root } = setupDom();
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });

    // Open attribution menu on card and click Copy
    const cardTrigger = container.querySelector(`[data-testid="shared-board-element-trigger-${original!.id}"]`) as HTMLElement;
    await act(async () => {
      cardTrigger.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const copyBtn = container.querySelector('[data-testid="shared-board-menu-copy"]') as HTMLElement;
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn.click();
    });

    const clipItem = mockApp.appClipboard.read(mockApp.boardIsolationScope);
    expect(clipItem?.kind).toBe('card');
    expect(clipItem?.cardId).toBe('card-1');

    // Paste from「更多」menu (approved 4-icon capsule keeps secondary actions in more menu)
    const moreBtn = container.querySelector('[data-testid="shared-tool-more"]') as HTMLElement;
    expect(moreBtn).not.toBeNull();
    await act(async () => {
      moreBtn.click();
    });
    const pasteBtn = container.querySelector('[data-testid="shared-tool-paste"]') as HTMLElement;
    expect(pasteBtn).not.toBeNull();
    await act(async () => {
      pasteBtn.click();
    });

    expect(store.elements).toHaveLength(2);
    expect(store.elements[1]?.kind).toBe('card');
    expect(store.elements[1]?.cardId).toBe('card-1');
    // Must render live card (not recalled)
    expect(container.querySelector(`[data-testid="shared-card-live-${store.elements[1]!.id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="shared-card-recalled-${store.elements[1]!.id}"]`)).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  test('P1-3: shared board sticker source jump-back allows own unlocked page and blocks other role or locked page', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);

    const ownUnlocked = store.addSticker({
      imageDataUri: 'data:image/png;base64,AAA',
      sourceLabel: '角色本 第 2 页',
      sourcePage: 2,
      sourceRoleId: 'role-a',
      x: 80,
      y: 80,
    });
    const ownLocked = store.addSticker({
      imageDataUri: 'data:image/png;base64,BBB',
      sourceLabel: '角色本 第 8 页',
      sourcePage: 8,
      sourceRoleId: 'role-a',
      x: 340,
      y: 80,
    });
    store.applyIncomingServerEvent({
      seq: 1,
      eventId: 'evt-other-sticker',
      clientOpId: 'op-other-sticker',
      kind: 'add_element',
      authorRoleId: 'role-b',
      payload: {
        element: {
          id: 'el-other-sticker',
          kind: 'sticker',
          authorRoleId: 'role-b',
          imageDataUri: 'data:image/png;base64,CCC',
          sourceLabel: '角色本 第 2 页',
          sourcePage: 2,
          sourceRoleId: 'role-b',
          x: 600,
          y: 80,
          width: 220,
          height: 150,
        },
      },
      createdAt: new Date().toISOString(),
    });

    mockApp = createMockApp(store);
    mockApp.openedPages = 4;
    mockApp.rolePageCount = 10;

    const { container, root } = setupDom();
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });

    // 1. Own unlocked page -> jumps to reader page 2
    const ownUnlockedBtn = container.querySelector(`[data-testid="shared-board-source-${ownUnlocked!.id}"]`) as HTMLElement;
    expect(ownUnlockedBtn).not.toBeNull();
    await act(async () => {
      ownUnlockedBtn.click();
    });
    expect(mockApp.setPage).toHaveBeenCalledWith(2);
    expect(mockApp.select).toHaveBeenCalledWith('book');

    mockApp.setPage.mockClear();
    mockApp.select.mockClear();

    // 2. Own locked page (8 > openedPages 4) -> blocked
    const ownLockedBtn = container.querySelector(`[data-testid="shared-board-source-${ownLocked!.id}"]`) as HTMLElement;
    await act(async () => {
      ownLockedBtn.click();
    });
    expect(mockApp.setPage).not.toHaveBeenCalled();
    expect(mockApp.select).not.toHaveBeenCalled();
    expect(container.textContent).toContain('尚未拆封');

    // 3. Other role's sticker -> blocked
    const otherBtn = container.querySelector('[data-testid="shared-board-source-el-other-sticker"]') as HTMLElement;
    await act(async () => {
      otherBtn.click();
    });
    expect(mockApp.setPage).not.toHaveBeenCalled();
    expect(mockApp.select).not.toHaveBeenCalled();
    expect(container.textContent).toContain('其他角色');

    await act(async () => {
      root.unmount();
    });
  });

  test('Round-2 P0-1 & P0-2: single-sided card respects isCardFaceVisible, passes auth headers, and refreshes native elementsJson on flip', async () => {
    const store = new SharedBoardStore();
    await store.bind('sess-1', 'role-a', 1);
    const singleEl = store.addCardReference({ cardId: 'card-single', sourceLabel: '密信', x: 80, y: 80 });
    const doubleEl = store.addCardReference({ cardId: 'card-double', sourceLabel: '怀表', x: 320, y: 80 });
    expect(singleEl).not.toBeNull();
    expect(doubleEl).not.toBeNull();

    mockApp = createMockApp(store);
    mockApp.api = {
      imageSource: (path: string) => ({
        uri: `http://192.168.1.5:5123${path}`,
        headers: { 'X-Device': 'dev-1', 'X-Secret': 'sec-1' },
      }),
    };
    mockApp.readerCache = { fileUrl: () => null, dataUri: () => null };
    mockApp.catalog.cards = [
      {
        cardId: 'card-single',
        displayName: '密信',
        groupName: '一层',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: false,
      },
      {
        cardId: 'card-double',
        displayName: '怀表',
        groupName: '一层',
        sourceOrder: 2,
        isAvailable: true,
        hasBack: true,
      },
    ];
    mockApp.cardViews = new Map([
      ['card-single', { seen: false, showBack: false, version: 1 }],
      ['card-double', { seen: true, showBack: false, version: 1 }],
    ]);

    // 1) Web/JS mode: single-sided unflipped card hides image and shows「未翻开」; double-sided shows front with headers
    const { container, root } = setupDom();
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });
    expect(container.querySelector(`[data-testid="shared-card-unflipped-${singleEl!.id}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="shared-board-element-${singleEl!.id}"] img`)).toBeNull();
    const doubleImg = container.querySelector(`[data-testid="shared-board-element-${doubleEl!.id}"] img`) as HTMLImageElement;
    expect(doubleImg).not.toBeNull();
    expect(doubleImg.getAttribute('src')).toContain('/tablet/cards/card-double/front');
    expect(JSON.parse(doubleImg.getAttribute('data-headers') || '{}')).toEqual({
      'X-Device': 'dev-1',
      'X-Secret': 'sec-1',
    });

    // Flip single-sided card in-place -> now shows real front image with auth headers
    mockApp.cardViews.set('card-single', { seen: true, showBack: true, version: 2 });
    await act(async () => {
      root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });
    expect(container.querySelector(`[data-testid="shared-card-unflipped-${singleEl!.id}"]`)).toBeNull();
    const singleImg = container.querySelector(`[data-testid="shared-board-element-${singleEl!.id}"] img`) as HTMLImageElement;
    expect(singleImg).not.toBeNull();
    expect(singleImg.getAttribute('src')).toContain('/tablet/cards/card-single/front');
    expect(JSON.parse(singleImg.getAttribute('data-headers') || '{}')).toEqual({
      'X-Device': 'dev-1',
      'X-Secret': 'sec-1',
    });

    await act(async () => {
      root.unmount();
    });

    // 2) iOS native mode: flipping double-sided card in-place immediately updates native elementsJson + hides JS zoom buttons (Nit-2)
    mockPlatformOS = 'ios';
    mockNativeBoardAvailable = true;
    mockLastNativeBoardProps = null;
    mockApp.cardViews.set('card-single', { seen: false, showBack: false, version: 1 });
    mockApp.cardViews.set('card-double', { seen: true, showBack: false, version: 1 });

    const dom2 = setupDom();
    await act(async () => {
      dom2.root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });
    expect(dom2.container.querySelector('[data-testid="shared-tool-zoom-out"]')).toBeNull();
    expect(dom2.container.querySelector('[data-testid="shared-tool-zoom-in"]')).toBeNull();

    const beforeDtos = JSON.parse(mockLastNativeBoardProps!.elementsJson);
    const singleBefore = beforeDtos.find((d: any) => d.id === singleEl!.id);
    const doubleBefore = beforeDtos.find((d: any) => d.id === doubleEl!.id);
    expect(singleBefore.imageDataUri).toBeUndefined();
    expect(singleBefore.imageHeaders).toBeUndefined();
    expect(singleBefore.text).toContain('未翻开');
    expect(doubleBefore.imageDataUri).toContain('/tablet/cards/card-double/front');
    expect(doubleBefore.imageHeaders).toEqual({ 'X-Device': 'dev-1', 'X-Secret': 'sec-1' });
    expect(doubleBefore.showBack).toBe(false);

    // Mutate app.cardViews in place (same app & catalog references) and re-render
    mockApp.cardViews.set('card-single', { seen: true, showBack: true, version: 2 });
    mockApp.cardViews.set('card-double', { seen: true, showBack: true, version: 2 });
    await act(async () => {
      dom2.root.render(React.createElement(BoardScreen, { initialSubTab: 'shared' }));
    });

    const afterDtos = JSON.parse(mockLastNativeBoardProps!.elementsJson);
    const singleAfter = afterDtos.find((d: any) => d.id === singleEl!.id);
    const doubleAfter = afterDtos.find((d: any) => d.id === doubleEl!.id);
    expect(singleAfter.imageDataUri).toContain('/tablet/cards/card-single/front');
    expect(singleAfter.imageHeaders).toEqual({ 'X-Device': 'dev-1', 'X-Secret': 'sec-1' });
    expect(doubleAfter.imageDataUri).toContain('/tablet/cards/card-double/back');
    expect(doubleAfter.imageHeaders).toEqual({ 'X-Device': 'dev-1', 'X-Secret': 'sec-1' });
    expect(doubleAfter.showBack).toBe(true);

    await act(async () => {
      dom2.root.unmount();
    });
  });

  test('Round-2 P0-3: Web/JS lasso selection box renders above draw overlay and Copy/Clear buttons remain clickable', async () => {
    const onCopyLasso = jest.fn();
    const onClearLasso = jest.fn();
    const { container, root } = setupDom();
    await act(async () => {
      root.render(
        React.createElement(
          V2Provider,
          null,
          React.createElement(SharedBoardCanvas, {
            currentRoleId: 'role-a',
            items: [],
            ownStrokes: [],
            otherStrokes: [],
            toolMode: 'lasso',
            penColor: '#f4f1e6',
            hasClipboardItem: false,
            lassoSelection: {
              rect: { x: 100, y: 120, width: 220, height: 180 },
              elementIds: ['el-1'],
              ownStrokeIds: ['s-1'],
              strokeIds: ['s-1'],
            },
            resolveRoleName: (r) => r,
            resolveCardDisplay: () => ({ card: null, view: null, frontUri: null, backUri: null }),
            onCommitStroke: jest.fn(),
            onEraseAt: jest.fn(),
            onMoveElement: jest.fn(),
            onUpdateElementText: jest.fn(),
            onDeleteElement: jest.fn(),
            onDeleteStroke: jest.fn(),
            onCopyElement: jest.fn(),
            onSelectLasso: jest.fn(),
            onMoveLasso: jest.fn(),
            onCopyLasso,
            onClearLasso,
            onPasteAt: jest.fn(),
          }),
        ),
      );
    });

    const drawOverlay = container.querySelector('[data-testid="shared-board-draw-overlay"]');
    const lassoBox = container.querySelector('[data-testid="shared-board-lasso-box"]');
    expect(drawOverlay).not.toBeNull();
    expect(lassoBox).not.toBeNull();
    // lassoBox MUST come after drawOverlay in DOM so it sits on top
    const pos = drawOverlay!.compareDocumentPosition(lassoBox!);
    expect(pos & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const copyBtn = container.querySelector('[data-testid="shared-board-lasso-copy"]') as HTMLElement;
    const clearBtn = container.querySelector('[data-testid="shared-board-lasso-clear"]') as HTMLElement;
    await act(async () => {
      copyBtn.click();
      clearBtn.click();
    });
    expect(onCopyLasso).toHaveBeenCalledTimes(1);
    expect(onClearLasso).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  test('Round-2 P0-4 & P1-2: iOS native lasso converts viewport<->world coords and long-press menu uses viewX/viewY clamped to container', async () => {
    mockPlatformOS = 'ios';
    mockNativeBoardAvailable = true;

    // Pure helper verification
    const vp = { offsetX: 300, offsetY: 150, zoomScale: 1.5 };
    expect(nativeViewportToWorld(150, 75, vp)).toEqual({ x: 300, y: 150 });
    expect(nativeWorldRectToViewport({ x: 300, y: 150, width: 200, height: 100 }, vp)).toEqual({
      left: 150,
      top: 75,
      width: 300,
      height: 150,
    });

    const onSelectLasso = jest.fn();
    const onMoveLasso = jest.fn();
    const elements = [
      {
        id: 'el-far',
        kind: 'text' as const,
        authorRoleId: 'role-a',
        x: 1200,
        y: 900,
        width: 200,
        height: 80,
        text: '远端便签',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const { root } = setupDom();
    const renderNative = (lassoSelection: any = null) =>
      React.createElement(
        V2Provider,
        null,
        React.createElement(SharedBoardCanvas, {
          currentRoleId: 'role-a',
          items: elements,
          ownStrokes: [],
          otherStrokes: [],
          toolMode: 'lasso',
          penColor: '#f4f1e6',
          hasClipboardItem: false,
          lassoSelection,
          resolveRoleName: (r) => r,
          resolveCardDisplay: () => ({ card: null, view: null, frontUri: null, backUri: null }),
          onCommitStroke: jest.fn(),
          onEraseAt: jest.fn(),
          onMoveElement: jest.fn(),
          onUpdateElementText: jest.fn(),
          onDeleteElement: jest.fn(),
          onDeleteStroke: jest.fn(),
          onCopyElement: jest.fn(),
          onSelectLasso,
          onMoveLasso,
          onCopyLasso: jest.fn(),
          onClearLasso: jest.fn(),
          onPasteAt: jest.fn(),
        }),
      );

    await act(async () => {
      root.render(renderNative(null));
    });

    // Simulate container layout (1024x768) and native viewport scroll+zoom
    const containerProps = mockViewPropsByTestId.get('shared-board-native-container');
    await act(async () => {
      containerProps?.onLayout?.({ nativeEvent: { layout: { width: 1024, height: 768 } } });
      mockLastNativeBoardProps!.onViewportChanged({
        nativeEvent: { offsetX: 300, offsetY: 150, zoomScale: 1.5 },
      });
    });

    // Draw lasso in viewport coords (150, 75) -> (450, 225)
    // Expected world coords: ((150+300)/1.5, (75+150)/1.5) = (300, 150) to ((450+300)/1.5, (225+150)/1.5) = (500, 250)
    const overlayProps = mockViewPropsByTestId.get('shared-board-native-lasso-overlay');
    const drawCfg = overlayProps?.__panConfig;
    expect(drawCfg).toBeDefined();
    await act(async () => {
      drawCfg.onPanResponderGrant({ nativeEvent: { locationX: 150, locationY: 75 } });
    });
    await act(async () => {
      drawCfg.onPanResponderMove({ nativeEvent: { locationX: 450, locationY: 225 } });
    });
    await act(async () => {
      drawCfg.onPanResponderRelease();
    });
    expect(onSelectLasso).toHaveBeenCalledWith(expect.objectContaining({ rect: { x: 300, y: 150, width: 200, height: 100 } }));

    // Render with committed world lassoSelection and verify viewport positioning & scaled drag delta
    await act(async () => {
      root.render(
        renderNative({
          rect: { x: 300, y: 150, width: 200, height: 100 },
          elementIds: ['el-far'],
          ownStrokeIds: [],
          strokeIds: [],
        }),
      );
    });
    const boxProps = mockViewPropsByTestId.get('shared-board-lasso-box');
    const flatBoxStyle = Array.isArray(boxProps?.style)
      ? Object.assign({}, ...boxProps.style)
      : boxProps?.style;
    expect(flatBoxStyle).toMatchObject({ left: 150, top: 75, width: 300, height: 150 });

    // Drag by viewport delta (75, 45) at zoom 1.5 -> world delta (50, 30)
    await act(async () => {
      boxProps?.__panConfig?.onPanResponderRelease?.({}, { dx: 75, dy: 45 });
    });
    expect(onMoveLasso).toHaveBeenCalledWith(50, 30);

    // P1-2: Element long-press uses viewX/viewY (620, 440) and is NOT capped at 360
    await act(async () => {
      mockLastNativeBoardProps!.onElementLongPress({
        nativeEvent: { id: 'el-far', x: 1200, y: 900, viewX: 620, viewY: 440 },
      });
    });
    const menuProps = mockViewPropsByTestId.get('shared-board-attribution-menu');
    const flatMenuStyle = Array.isArray(menuProps?.style)
      ? Object.assign({}, ...menuProps.style)
      : menuProps?.style;
    expect(flatMenuStyle).toMatchObject({ left: 620, top: 440 });

    // Near right/bottom edge (viewX: 980, viewY: 740) -> clamped to (1024-220=804, 768-120=648)
    await act(async () => {
      mockLastNativeBoardProps!.onElementLongPress({
        nativeEvent: { id: 'el-far', x: 1200, y: 900, viewX: 980, viewY: 740 },
      });
    });
    const clampedProps = mockViewPropsByTestId.get('shared-board-attribution-menu');
    const flatClampedStyle = Array.isArray(clampedProps?.style)
      ? Object.assign({}, ...clampedProps.style)
      : clampedProps?.style;
    expect(flatClampedStyle).toMatchObject({ left: 804, top: 648 });

    await act(async () => {
      root.unmount();
    });
  });

  test('Round-2 P1-1: SharedBoardStore.restoreSnapshot computes contiguous lastSeq watermark so missing seqs 3,4 are backfilled', async () => {
    const server = createFakeServer();
    // Seed seq 1..5 on server
    for (let i = 1; i <= 5; i++) {
      await server.transport.postEvent({
        clientOpId: `snap-op-${i}`,
        kind: 'add_element',
        roleId: 'role-b',
        payload: {
          element: {
            id: `el-snap-${i}`,
            kind: 'text',
            authorRoleId: 'role-b',
            x: 50 + i * 20,
            y: 50,
            width: 140,
            height: 60,
            text: `事件-${i}`,
          },
        },
      });
    }

    // Persist a gapped snapshot containing only [1, 2, 5] with stale lastSeq=5
    const scopeKey = buildIsolationScopeKey({ sessionId: 'sess-1', generation: 1, roleId: 'role-a' })!;
    mockStorage.set(
      `localdm.sharedBoard.v1.${scopeKey}`,
      JSON.stringify({
        version: 1,
        scopeKey,
        lastSeq: 5,
        committedEvents: [server.events[0], server.events[1], server.events[4]],
        pendingOps: [],
      }),
    );

    const requestedAfterSeqs: number[] = [];
    const spyTransport: SharedBoardSyncTransport = {
      ...server.transport,
      getEvents: async (afterSeq) => {
        requestedAfterSeqs.push(afterSeq);
        return server.transport.getEvents(afterSeq);
      },
    };

    const store = new SharedBoardStore(spyTransport);
    await store.bind('sess-1', 'role-a', 1);
    expect(store.elements.map((e) => e.id)).toEqual(['el-snap-1', 'el-snap-2', 'el-snap-5']);

    // syncFromServer MUST request afterSeq=2 (contiguous watermark), healing seq 3 and 4!
    await store.syncFromServer();
    expect(requestedAfterSeqs).toEqual([2]);
    expect(store.elements.map((e) => e.id)).toEqual([
      'el-snap-1',
      'el-snap-2',
      'el-snap-3',
      'el-snap-4',
      'el-snap-5',
    ]);
  });

  test('Web SharedBoardCanvas renders sourceLabel at bottom of text cards', async () => {
    mockPlatformOS = 'web';
    mockNativeBoardAvailable = false;
    const onJumpToSource = jest.fn();

    const { container, root } = setupDom();
    await act(async () => {
      root.render(
        React.createElement(
          V2Provider,
          null,
          React.createElement(SharedBoardCanvas, {
            currentRoleId: 'role-a',
            items: [
              {
                id: 'el-timeline-text',
                kind: 'text',
                authorRoleId: 'role-a',
                x: 80,
                y: 80,
                width: 240,
                height: 120,
                text: '林医生：20:00 走廊发现钥匙',
                sourceLabel: '时间线 · 框选',
                createdAt: 1,
                updatedAt: 1,
              },
              {
                id: 'el-reader-text',
                kind: 'text',
                authorRoleId: 'role-a',
                x: 340,
                y: 80,
                width: 220,
                height: 100,
                text: '正文摘录',
                sourceLabel: '角色本 第 3 页',
                sourcePage: 3,
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            ownStrokes: [],
            otherStrokes: [],
            toolMode: 'scroll',
            penColor: '#f4f1e6',
            hasClipboardItem: false,
            lassoSelection: null,
            resolveRoleName: () => '林医生',
            resolveCardDisplay: () => ({ card: null, view: null, frontUri: null, backUri: null }),
            onCommitStroke: jest.fn(),
            onEraseAt: jest.fn(),
            onMoveElement: jest.fn(),
            onUpdateElementText: jest.fn(),
            onDeleteElement: jest.fn(),
            onDeleteStroke: jest.fn(),
            onCopyElement: jest.fn(),
            onJumpToSource,
            onSelectLasso: jest.fn(),
            onMoveLasso: jest.fn(),
            onCopyLasso: jest.fn(),
            onClearLasso: jest.fn(),
            onPasteAt: jest.fn(),
          }),
        ),
      );
    });

    const timelineSource = container.querySelector('[data-testid="shared-board-source-el-timeline-text"]');
    expect(timelineSource).not.toBeNull();
    expect(timelineSource?.textContent).toBe('时间线 · 框选');

    const readerSource = container.querySelector('[data-testid="shared-board-source-el-reader-text"]') as HTMLElement | null;
    expect(readerSource).not.toBeNull();
    expect(readerSource?.textContent).toBe('角色本 第 3 页');
    await act(async () => {
      readerSource?.click();
    });
    expect(onJumpToSource).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  test('bind A 未完成时切换 bind B，A 的迟到快照被丢弃且不覆盖 B 的数据', async () => {
    const scopeKeyA = buildIsolationScopeKey({ sessionId: 'sess-a', generation: 1, roleId: 'role-a' })!;
    const scopeKeyB = buildIsolationScopeKey({ sessionId: 'sess-b', generation: 2, roleId: 'role-b' })!;
    const snapA = JSON.stringify({
      version: 1,
      scopeKey: scopeKeyA,
      lastSeq: 1,
      committedEvents: [
        {
          seq: 1,
          clientOpId: 'op-a-1',
          kind: 'add_element',
          authorRoleId: 'role-a',
          createdAt: '2026-01-01T00:00:00Z',
          payload: {
            element: {
              id: 'el-from-a',
              kind: 'text',
              authorRoleId: 'role-a',
              x: 10,
              y: 10,
              width: 120,
              height: 60,
              text: '旧局元素',
            },
          },
        },
      ],
      pendingOps: [
        {
          clientOpId: 'pending-a-1',
          kind: 'add_element',
          authorRoleId: 'role-a',
          payload: {
            element: {
              id: 'el-pending-a',
              kind: 'text',
              authorRoleId: 'role-a',
              x: 20,
              y: 20,
              width: 120,
              height: 60,
              text: '旧局待发',
            },
          },
          createdAt: '2026-01-01T00:00:01Z',
        },
      ],
    });
    const snapB = JSON.stringify({
      version: 1,
      scopeKey: scopeKeyB,
      lastSeq: 1,
      committedEvents: [
        {
          seq: 1,
          clientOpId: 'op-b-1',
          kind: 'add_element',
          authorRoleId: 'role-b',
          createdAt: '2026-01-02T00:00:00Z',
          payload: {
            element: {
              id: 'el-from-b',
              kind: 'text',
              authorRoleId: 'role-b',
              x: 30,
              y: 30,
              width: 120,
              height: 60,
              text: '新局元素',
            },
          },
        },
      ],
      pendingOps: [],
    });

    const storageMod = require('../src/data/storage') as { getPref: jest.Mock };
    let resolveA!: (value: string | null) => void;
    storageMod.getPref.mockImplementation((key: string) => {
      if (key === `localdm.sharedBoard.v1.${scopeKeyA}`) {
        return new Promise<string | null>((resolve) => {
          resolveA = resolve;
        });
      }
      if (key === `localdm.sharedBoard.v1.${scopeKeyB}`) {
        return Promise.resolve(snapB);
      }
      return Promise.resolve(mockStorage.get(key) ?? null);
    });

    const store = new SharedBoardStore();
    const bindAPromise = store.bind('sess-a', 'role-a', 1);
    await store.bind('sess-b', 'role-b', 2);

    const revAfterB = store.revision;
    const listener = jest.fn();
    store.subscribe(listener);

    expect(store.currentScopeKey).toBe(scopeKeyB);
    expect(store.elements.map((e) => e.id)).toEqual(['el-from-b']);

    // A 的快照迟到返回
    resolveA(snapA);
    await bindAPromise;

    expect(store.currentScopeKey).toBe(scopeKeyB);
    expect(store.elements.map((e) => e.id)).toEqual(['el-from-b']);
    expect(store.pendingCount).toBe(0);
    expect(store.revision).toBe(revAfterB);
    expect(listener).not.toHaveBeenCalled();

    // 还原 mock 实现，避免影响其他用例
    storageMod.getPref.mockImplementation(async (key: string) => mockStorage.get(key) ?? null);
  });
});
