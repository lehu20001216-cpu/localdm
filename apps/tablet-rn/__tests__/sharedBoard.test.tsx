import React, { act } from 'react';
import { AppClipboard } from '../src/data/appClipboard';
import { PersonalBoardStore, computeBoardStrokesRenderSignature } from '../src/data/personalBoardStore';
import { ReaderNotes } from '../src/data/readerNotes';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import {
  SharedBoardStore,
  type SharedBoardEvent,
  type SharedBoardSyncTransport,
} from '../src/data/sharedBoardStore';
import { BoardScreen } from '../src/screens/BoardScreen';
import { SharedBoardCanvas } from '../src/components/SharedBoardCanvas';
import { V2Provider } from '../src/v2/theme';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';
let mockNativeBoardAvailable = false;
let mockApp: any = null;
const mockStorage = new Map<string, string>();
let mockLastNativeBoardProps: Record<string, any> | null = null;

const mockBoardCanvasBridge = {
  applyStrokes: jest.fn(async () => true),
  clearCanvas: jest.fn(async () => true),
  syncUndoState: jest.fn(async () => true),
  scrollToPoint: jest.fn(async () => true),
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
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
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
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    useSharedValue: (v: number) => ({ value: v }),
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
  const View = ({ children, testID }: Record<string, unknown>) =>
    R.createElement('div', { 'data-testid': testID }, children);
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
    R.createElement('img', { 'data-testid': testID, src: source?.uri ?? '' });
  const Modal = ({ visible, children }: Record<string, any>) =>
    visible ? R.createElement('div', { 'data-testid': 'mock-modal' }, children) : null;
  return {
    View,
    Text,
    Pressable,
    TouchableOpacity: Pressable,
    ScrollView,
    TextInput,
    Image,
    Modal,
    PanResponder: { create: () => ({ panHandlers: {} }) },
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

    // Viewers pill rendered
    expect(container.querySelector('[data-testid="shared-board-viewers"]')).not.toBeNull();
    expect(container.textContent).toContain('2 人在看');
    // Live clue card rendered
    expect(container.textContent).toContain('书房钥匙');
    // Author attribution badges rendered
    expect(container.querySelector(`[data-testid="shared-board-author-${ownNote!.id}"]`)?.textContent).toBe('我写的');
    expect(container.querySelector('[data-testid="shared-board-author-el-other-1"]')?.textContent).toBe('陈管家 写的');

    // Recall card-1 -> renders「已收回」
    mockApp.catalog.cards = [];
    await act(async () => {
      root.render(React.createElement(BoardScreen));
    });
    expect(container.textContent).toContain('已收回');

    // Toggle to「我的」sub-tab -> embeds Batch 2 PersonalBoardPanel with same store data
    const mineBtn = container.querySelector('[data-testid="board-subtab-mine"]') as HTMLElement;
    expect(mineBtn).not.toBeNull();
    await act(async () => {
      mineBtn.click();
    });
    expect(container.querySelector('[data-testid="board-mine-container"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="personal-board-panel"]')).not.toBeNull();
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
          elements: [],
          ownStrokes,
          otherStrokes,
          toolMode: 'pen',
          penColor: '#f4f1e6',
          zoomScale: 1,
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
});
