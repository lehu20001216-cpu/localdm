import React, { act } from 'react';
import { AppClipboard } from '../src/data/appClipboard';
import { PersonalBoardStore } from '../src/data/personalBoardStore';
import {
  buildTimelineRangeExport,
  computeLaneEventRows,
  PersonalTimelineStore,
} from '../src/data/personalTimelineStore';
import { ReaderNotes } from '../src/data/readerNotes';
import { SharedBoardPendingQueue } from '../src/data/sharedBoardQueue';
import { SharedBoardStore } from '../src/data/sharedBoardStore';
import { TimelineScreen } from '../src/screens/TimelineScreen';
import { V2Provider } from '../src/v2/theme';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any = null;
const mockStorage = new Map<string, string>();
const mockHandlersByTestId = new Map<string, Record<string, any>>();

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
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@react-native-masked-view/masked-view', () => {
  const R = require('react');
  return ({ children }: { children?: React.ReactNode }) => R.createElement('div', null, children);
});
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
jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => null,
  requireNativeViewManager: () => null,
}));
jest.mock('expo-image', () => ({
  Image: Object.assign(
    ({ testID, source }: { testID?: string; source?: any }) => {
      const R = require('react');
      return R.createElement('img', {
        'data-testid': testID,
        src: typeof source === 'object' && source ? source.uri : '',
      });
    },
    { prefetch: jest.fn(async () => true) },
  ),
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
    G: box,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const R = require('react');
  const chain: any = new Proxy(
    {},
    {
      get: () => () => chain,
    },
  );
  return {
    Gesture: {
      Pan: () => chain,
      Pinch: () => chain,
      Tap: () => chain,
      LongPress: () => chain,
      Simultaneous: () => chain,
      Race: () => chain,
      Exclusive: () => chain,
    },
    GestureDetector: ({ children }: { children?: React.ReactNode }) =>
      R.createElement(R.Fragment, null, children),
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) =>
      R.createElement('div', null, children),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: {
      View: ({ children, ...rest }: any) => R.createElement('div', rest, children),
      Text: ({ children, ...rest }: any) => R.createElement('span', rest, children),
      createAnimatedComponent: (Comp: any) => Comp,
    },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withSpring: (v: any) => v,
    withRepeat: (v: any) => v,
    withSequence: (...args: any[]) => args[args.length - 1],
    runOnJS: (fn: any) => fn,
    Easing: {
      bezier: () => (t: number) => t,
      linear: (t: number) => t,
      ease: (t: number) => t,
      quad: (t: number) => t,
      cubic: (t: number) => t,
      inOut: (fn: any) => fn,
      out: (fn: any) => fn,
      in: (fn: any) => fn,
    },
    ReduceMotion: { System: 'system' },
  };
});
jest.mock('react-native', () => {
  const R = require('react');
  const register = (testID: string | undefined, props: Record<string, any>) => {
    if (testID) mockHandlersByTestId.set(testID, props);
  };
  const View = R.forwardRef(({ children, testID, ...rest }: any, ref: any) => {
    register(testID, rest);
    return R.createElement('div', { ref, 'data-testid': testID }, children);
  });
  const ScrollView = R.forwardRef(({ children, testID, ...rest }: any, ref: any) => {
    register(testID, rest);
    return R.createElement('div', { ref, 'data-testid': testID }, children);
  });
  const Text = ({ children, testID }: any) =>
    R.createElement('span', { 'data-testid': testID }, children);
  const Pressable = ({ children, testID, onPress, onLongPress, disabled, ...rest }: any) => {
    register(testID, { onPress, onLongPress, disabled, ...rest });
    const rendered = typeof children === 'function' ? children({ pressed: false }) : children;
    return R.createElement(
      'button',
      {
        type: 'button',
        'data-testid': testID,
        disabled: Boolean(disabled),
        onClick: () => {
          if (!disabled && onPress) onPress();
        },
      },
      rendered,
    );
  };
  const TextInput = R.forwardRef(
    ({ testID, value, onChangeText, onSubmitEditing, placeholder, ...rest }: any, ref: any) => {
      register(testID, { value, onChangeText, onSubmitEditing, placeholder, ...rest });
      return R.createElement('input', {
        ref,
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        onChange: (e: any) => onChangeText?.(e.target.value),
      });
    },
  );
  return {
    Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
    StyleSheet: {
      create: (s: any) => s,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    Dimensions: {
      get: () => ({ width: 1366, height: 1024 }),
      addEventListener: () => ({ remove: jest.fn() }),
    },
    PanResponder: {
      create: () => ({ panHandlers: {} }),
    },
    useWindowDimensions: () => ({ width: 1366, height: 1024 }),
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: jest.fn() }),
    },
    AppState: { addEventListener: () => ({ remove: jest.fn() }) },
    View,
    ScrollView,
    Text,
    Pressable,
    TextInput,
    Modal: ({ visible, children }: any) => (visible ? R.createElement('div', null, children) : null),
  };
});

function createMockApp(overrides: Record<string, any> = {}) {
  const readerNotes = new ReaderNotes();
  const personalBoard = new PersonalBoardStore(readerNotes);
  const personalTimeline = new PersonalTimelineStore();
  const appClipboard = new AppClipboard();
  const sharedBoardQueue = new SharedBoardPendingQueue();
  const sharedBoard = new SharedBoardStore();
  sharedBoardQueue.setDeliveryHandler((item) => sharedBoard.ingestPendingQueueItem(item) !== null);

  const sessionId = overrides.sessionId ?? 'sess-tl-1';
  const generation = overrides.generation ?? 1;
  const myRoleId = overrides.myRoleId ?? 'role-a';
  const scope = { sessionId, generation, roleId: myRoleId };
  appClipboard.setScope(scope);
  sharedBoardQueue.setScope(scope);

  const cardViews = new Map<string, { seen: boolean; showBack: boolean; version: number }>();

  const app: any = {
    sessionId,
    generation,
    myRoleId,
    online: true,
    isAdmin: false,
    openedPages: 5,
    rolePageCount: 10,
    handbookPageCount: 4,
    truthUnlocked: false,
    truthPageCount: 0,
    hasNewCards: false,
    unreadTalk: false,
    unreadWhisper: false,
    readerAuthorizationPending: false,
    networkImageVersion: 1,
    taskIdentityEpoch: 1,
    section: 'timeline',
    boardIsolationScope: scope,
    readerNotes,
    personalBoard,
    personalTimeline,
    appClipboard,
    sharedBoardQueue,
    sharedBoard,
    cardViews,
    api: {
      baseUrl: 'http://127.0.0.1:5188',
      device: 'dev-1',
      imageHeaders: () => ({}),
    },
    ui: {
      sessionId,
      phaseId: 'p1',
      phaseIndex: 2,
      phaseTitle: '补充调查',
    },
    catalog: {
      generation,
      mine: myRoleId,
      roles: [
        { roleId: 'role-a', displayName: '甲角色', seatImage: null },
        { roleId: 'role-b', displayName: '乙角色', seatImage: null },
        { roleId: 'role-c', displayName: '丙角色', seatImage: null },
      ],
      cards: [
        {
          cardId: 'card-single',
          displayName: '单面线索',
          groupName: '现场',
          sourceOrder: 1,
          isAvailable: true,
          hasBack: false,
        },
        {
          cardId: 'card-double',
          displayName: '双面线索',
          groupName: '现场',
          sourceOrder: 2,
          isAvailable: true,
          hasBack: true,
        },
      ],
    },
    get myRole() {
      return this.catalog.roles.find((r: any) => r.roleId === this.myRoleId) ?? null;
    },
    select: jest.fn(),
    setPage: jest.fn(),
    jumpToCard: jest.fn(),
    inspectCard: jest.fn(async () => {}),
    bindReaderNotes: jest.fn(async () => {
      await personalTimeline.bind(sessionId, myRoleId, generation);
      await sharedBoard.bind(sessionId, myRoleId, generation);
    }),
    notify: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    ...overrides,
  };
  return app;
}

describe('PersonalTimelineStore 领域逻辑与隔离测试', () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it('按 (sessionId, generation, roleId) 严格隔离持久化，换局/换代/换角看不到上一份', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const t1 = store.insertTick({ label: '19:00' });
    store.addEvent({ laneIds: ['lane-me'], startTickId: t1.id, place: '大厅', text: '发现线索' });
    expect(store.getTicks()).toHaveLength(1);
    expect(store.getEvents()).toHaveLength(1);

    // 换角色 -> 看不到上一份
    await store.bind('sess-1', 'role-b', 1);
    expect(store.isEmpty).toBe(true);
    expect(store.getTicks()).toHaveLength(0);
    expect(store.getEvents()).toHaveLength(0);

    // 换代数（重开一局）-> 看不到上一份
    await store.bind('sess-1', 'role-a', 2);
    expect(store.isEmpty).toBe(true);

    // 换局次 -> 看不到上一份
    await store.bind('sess-2', 'role-a', 1);
    expect(store.isEmpty).toBe(true);

    // 切回原 (sess-1, g1, role-a) -> 数据完整恢复
    await store.bind('sess-1', 'role-a', 1);
    expect(store.getTicks().map((t) => t.label)).toEqual(['19:00']);
    expect(store.getEvents()[0]?.place).toBe('大厅');
  });

  it('固定时间点编号：重排时间点绝不悬空，软件不自动排序也不校验先后', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const t1 = store.insertTick({ label: '20:00' });
    const t2 = store.insertTick({ label: '18:00' }); // 故意不按时间顺序
    const t3 = store.insertTick({ label: '模糊时刻' });

    // 软件不自动排序
    expect(store.getTicks().map((t) => t.label)).toEqual(['20:00', '18:00', '模糊时刻']);

    const ev = store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      endTickId: t3.id,
      place: '走廊',
      text: '跨三格事件',
    })!;

    // 重排：把 t3 拖到最前面
    expect(store.reorderTick(t3.id, 0)).toBe(true);
    expect(store.getTicks().map((t) => t.id)).toEqual([t3.id, t1.id, t2.id]);

    // 事件按固定编号解析，不悬空且自动取左右端点
    const laid = computeLaneEventRows(store.getTicks(), 'lane-me', store.getEvents());
    expect(laid.items).toHaveLength(1);
    expect(laid.items[0]?.event.id).toBe(ev.id);
    expect(laid.items[0]?.startIndex).toBe(0);
    expect(laid.items[0]?.endIndex).toBe(1);
  });

  it('一格多条叠放：同人同时段自动分配 track 0 实心点与 track >= 1 空心点，高度自适应', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const t1 = store.insertTick({ label: '21:30' });
    store.addEvent({ laneIds: ['lane-me'], startTickId: t1.id, place: '证言甲', text: '不在场' });
    store.addEvent({ laneIds: ['lane-me'], startTickId: t1.id, place: '证言乙', text: '在场' });
    store.addEvent({ laneIds: ['lane-me'], startTickId: t1.id, place: '证言丙', text: '补充' });

    const laid = computeLaneEventRows(store.getTicks(), 'lane-me', store.getEvents());
    expect(laid.trackCount).toBe(3);
    expect(laid.items.map((i) => i.track)).toEqual([0, 1, 2]);
  });

  it('挂多人：共用同一份事件内容，改一处处处变，且支持取消挂载', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const laneB = store.addRoleLane('role-b', '乙角色');
    const t1 = store.insertTick({ label: '18:30' });
    const ev = store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      place: '酒馆',
      text: '众人碰面',
    })!;

    expect(store.toggleEventLane(ev.id, laneB.id)).toBe(true);
    expect(store.getEvents()[0]?.laneIds).toEqual(['lane-me', laneB.id]);

    // 修改内容后，两条泳道读到同一份新内容
    store.updateEvent(ev.id, { place: '老酒馆', text: '五人都在' });
    const meItems = computeLaneEventRows(store.getTicks(), 'lane-me', store.getEvents()).items;
    const bItems = computeLaneEventRows(store.getTicks(), laneB.id, store.getEvents()).items;
    expect(meItems[0]?.event.place).toBe('老酒馆');
    expect(bItems[0]?.event.place).toBe('老酒馆');
    expect(bItems[0]?.event.text).toBe('五人都在');

    // 不能把最后一条泳道取消挂载
    expect(store.toggleEventLane(ev.id, laneB.id)).toBe(true);
    expect(store.toggleEventLane(ev.id, 'lane-me')).toBe(false);
  });

  it('删时间点：只占该列的事件一起删，跨列的缩短一格，可一步撤销与重做', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const t1 = store.insertTick({ label: '20:00' });
    const t2 = store.insertTick({ label: '20:05' });
    const t3 = store.insertTick({ label: '20:08' });

    const singleEv = store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t2.id,
      place: '仅20:05',
      text: '单列事件',
    })!;
    const spanEv = store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t2.id,
      endTickId: t3.id,
      place: '跨列',
      text: '从20:05到20:08',
    })!;

    const fb = store.deleteTick(t2.id);
    expect(fb).toEqual({ toast: '已删掉「20:05」', undoableToast: true });
    expect(store.getTicks().map((t) => t.id)).toEqual([t1.id, t3.id]);
    // 单列事件一起删
    expect(store.getEvents().find((e) => e.id === singleEv.id)).toBeUndefined();
    // 跨列事件缩短一格（保留在 t3）
    const remainingSpan = store.getEvents().find((e) => e.id === spanEv.id);
    expect(remainingSpan?.startTickId).toBe(t3.id);
    expect(remainingSpan?.endTickId).toBe(t3.id);

    // 一步撤销
    expect(store.undo()).toBe(true);
    expect(store.getTicks().map((t) => t.id)).toEqual([t1.id, t2.id, t3.id]);
    expect(store.getEvents()).toHaveLength(2);
    expect(store.getEvents().find((e) => e.id === spanEv.id)?.startTickId).toBe(t2.id);

    // 重做
    expect(store.redo()).toBe(true);
    expect(store.getTicks().map((t) => t.id)).toEqual([t1.id, t3.id]);
    expect(store.getEvents()).toHaveLength(1);
  });

  it('移出泳道：隐藏泳道但保留该人全部事件，加回此人时原样恢复，且可一步撤销', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const laneB = store.addRoleLane('role-b', '乙角色');
    const t1 = store.insertTick({ label: '19:52' });
    const evB = store.addEvent({
      laneIds: [laneB.id],
      startTickId: t1.id,
      place: '书房',
      text: '独自停留',
    })!;

    const fb = store.hideLane(laneB.id);
    expect(fb).toEqual({ toast: '已移出乙角色', undoableToast: true });
    expect(store.getVisibleLanes().map((l) => l.id)).toEqual(['lane-me']);
    // 关键 12-18 拍板：事件全部保留，不删
    expect(store.getEvents().find((e) => e.id === evB.id)).toBeDefined();

    // 再把乙角色加回来，原有事件原样回来
    const restored = store.addRoleLane('role-b', '乙角色');
    expect(restored.id).toBe(laneB.id);
    expect(store.getVisibleLanes().map((l) => l.id)).toEqual(['lane-me', laneB.id]);
    expect(computeLaneEventRows(store.getTicks(), laneB.id, store.getEvents()).items[0]?.event.id).toBe(evB.id);

    // 撤销加回 -> 再撤销移出
    expect(store.undo()).toBe(true);
    expect(store.getVisibleLanes().map((l) => l.id)).toEqual(['lane-me']);
    expect(store.undo()).toBe(true);
    expect(store.getVisibleLanes().map((l) => l.id)).toEqual(['lane-me', laneB.id]);
  });

  it('清空时间线与移动事件均进统一命令栈一步撤回，框选导出生成结构化文本卡片（非 SVG）', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const laneCustom = store.addCustomLane('死者')!;
    const t1 = store.insertTick({ label: '20:05' });
    const t2 = store.insertTick({ label: '20:08' });
    const ev = store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      place: '五楼',
      text: '找人',
    })!;

    // 移动换泳道与换格
    expect(store.moveEvent(ev.id, { fromLaneId: 'lane-me', toLaneId: laneCustom.id, toStartTickId: t2.id })).toBe(true);
    expect(store.getEvents()[0]?.laneIds).toEqual([laneCustom.id]);
    expect(store.getEvents()[0]?.startTickId).toBe(t2.id);

    // 框选摘要：纯结构化文本，不含 SVG Data URI
    const exported = buildTimelineRangeExport(store.getSnapshot(), {
      laneIds: ['lane-me', laneCustom.id],
      tickIds: [t1.id, t2.id],
    });
    expect((exported as unknown as Record<string, unknown>).imageDataUri).toBeUndefined();
    expect(exported.sourceLabel).toBe('时间线 · 框选');
    expect(exported.summaryText).not.toContain('data:image/svg+xml');
    expect(exported.summaryText).toContain('死者');
    expect(exported.summaryText).toContain('五楼');

    // 清空时间线并一步撤销
    const fb = store.clearTimeline();
    expect(fb).toEqual({ toast: '已清空时间线', undoableToast: true });
    expect(store.isEmpty).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.getEvents()).toHaveLength(1);
    expect(store.getVisibleLanes().map((l) => l.name)).toContain('死者');
  });

  it('P1-4：buildTimelineRangeExport 包含跨过整个选区的长事件并裁剪到选区边界，同格叠放按 track 分行', async () => {
    const store = new PersonalTimelineStore();
    await store.bind('sess-1', 'role-a', 1);
    const t0 = store.insertTick({ label: '19:00' });
    const t1 = store.insertTick({ label: '19:30' });
    const t2 = store.insertTick({ label: '20:00' });
    const t3 = store.insertTick({ label: '20:30' });
    const t4 = store.insertTick({ label: '21:00' });

    // 从 t0 一直跨到 t4 的长事件（起点与终点均在选区 [t1, t2, t3] 之外）
    store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t0.id,
      endTickId: t4.id,
      place: '宴会厅',
      text: '全程在场',
    });
    // 与之同格叠放的第二条事件（track = 1）
    store.addEvent({
      laneIds: ['lane-me'],
      startTickId: t2.id,
      endTickId: t2.id,
      place: '目击补充',
      text: '中途接电话',
    });

    const exported = buildTimelineRangeExport(store.getSnapshot(), {
      laneIds: ['lane-me'],
      tickIds: [t1.id, t2.id, t3.id],
    });

    const lines = exported.summaryText.split('\n');
    expect(lines[0]).toBe('时间线 · 19:30 至 20:30');
    // 跨过整个选区的事件不能被漏掉，且展示区间裁剪到 19:30～20:30
    expect(lines[1]).toContain('我：19:30～20:30 宴会厅 全程在场');
    // track = 1 叠放事件另起一行展示
    expect(lines[2]).toContain('· 20:00 目击补充 中途接电话');
  });
});

describe('TimelineScreen 完整 14 状态与交互集成测试', () => {
  let dom: any;
  let container: HTMLElement;
  let root: any;

  beforeEach(() => {
    jest.useFakeTimers();
    mockStorage.clear();
    mockHandlersByTestId.clear();
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/',
    });
    (global as any).window = dom.window;
    (global as any).document = dom.window.document;
    container = dom.window.document.getElementById('root')!;
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    jest.useRealTimers();
  });

  async function renderScreen(app: any) {
    mockApp = app;
    await act(async () => {
      root.render(
        <V2Provider dark glass="clear" reduced={false}>
          <TimelineScreen />
        </V2Provider>,
      );
    });
  }

  function byTestId(id: string): HTMLElement | null {
    return container.querySelector(`[data-testid="${id}"]`);
  }

  it('覆盖空态、点空格新建、一格多条叠放、长按菜单、挂多人、拉长、删单条无 Toast', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    // 1. 空态：只有「我」、占位「写时间」、引导「点线上记一件事」
    expect(byTestId('timeline-empty-hint')?.textContent).toContain('点线上记一件事');
    expect(byTestId('timeline-empty-tick-0')?.textContent).toContain('写时间');

    // 2. 点空格新建
    await act(async () => {
      mockHandlersByTestId.get('timeline-empty-lane-tap')?.onPress?.();
    });
    expect(byTestId('timeline-inline-editor')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-place')?.onChangeText?.('酒馆');
      mockHandlersByTestId.get('timeline-editor-text')?.onChangeText?.('众人聚会');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-save')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(1);
    const ev1 = app.personalTimeline.getEvents()[0]!;
    const tick1 = app.personalTimeline.getTicks()[0]!;

    // 同格再加第二条 -> 叠放空心点
    let ev2!: ReturnType<typeof app.personalTimeline.addEvent>;
    await act(async () => {
      ev2 = app.personalTimeline.addEvent({
        laneIds: ['lane-me'],
        startTickId: tick1.id,
        place: '另一说法',
        text: '其实没去',
      })!;
    });
    expect(byTestId(`timeline-dot-solid-lane-me-${ev1.id}`)).not.toBeNull();
    expect(byTestId(`timeline-dot-hollow-lane-me-${ev2.id}`)).not.toBeNull();

    // 加第二个人 + 第二个时间点
    let laneB!: ReturnType<typeof app.personalTimeline.addRoleLane>;
    await act(async () => {
      laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');
      app.personalTimeline.insertTick({ label: '20:08' });
    });

    // 长按事件 -> 弹出操作菜单 -> 挂到别人
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev1.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-event-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-mount')?.onPress?.();
    });
    expect(byTestId('timeline-mount-popover')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get(`timeline-mount-toggle-${laneB.id}`)?.onPress?.();
    });
    expect(byTestId(`timeline-mounted-avatars-${ev1.id}`)).not.toBeNull();

    // 拖右边缘拉长跨时段
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev1.id}`)?.onLongPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-more')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-span')?.onPress?.();
    });
    expect(byTestId('timeline-span-handle')).not.toBeNull();
    expect(byTestId('timeline-span-ghost')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-span-extend-next')?.onPress?.();
    });
    expect(byTestId(`timeline-span-bar-${ev1.id}`)).not.toBeNull();

    // 删单个事件：直接删进命令栈，不弹底部 Toast
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev2.id}`)?.onLongPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-delete')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents().find((e: any) => e.id === ev2.id)).toBeUndefined();
    expect(byTestId('timeline-undo-toast')).toBeNull();
  });

  it('覆盖时间点编辑/重排/删除、人名移出/加人自定义、3 秒撤销 Toast、框选复制与贴到共享、缩小看全局', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await app.sharedBoard.bind('sess-tl-1', 'role-a', 1);
    await app.readerNotes.bind('sess-tl-1', 'role-a', 1);
    await app.personalBoard.bind({ sessionId: 'sess-tl-1', generation: 1, roleId: 'role-a' });
    const t1 = app.personalTimeline.insertTick({ label: '19:52' });
    const t2 = app.personalTimeline.insertTick({ label: '20:05' });
    const laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');
    app.personalTimeline.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      place: '行政楼',
      text: '收到消息',
    });
    app.personalTimeline.addEvent({
      laneIds: [laneB.id],
      startTickId: t2.id,
      place: '草坪',
      text: '路过',
    });

    await renderScreen(app);

    // 长按时间点打开菜单 -> 点「重排」进入抬起拖动重排态
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-reorder')?.onPress?.();
    });
    expect(byTestId('timeline-tick-lift')).not.toBeNull();
    // 点击 t1 位置完成重排
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.onPress?.();
    });
    expect(app.personalTimeline.getTicks()[0]?.id).toBe(t2.id);

    // 长按时间点删掉 -> 弹出 3 秒「撤销」Toast -> 点撤销恢复
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-delete')?.onPress?.();
    });
    expect(byTestId('timeline-undo-toast')?.textContent).toContain('已删掉「19:52」');
    await act(async () => {
      mockHandlersByTestId.get('timeline-undo-toast-btn')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks()).toHaveLength(2);
    expect(byTestId('timeline-undo-toast')).toBeNull();

    // 点人名 -> 移出泳道 -> 3 秒 Toast -> 3 秒后自动消失 -> 再加回乙角色恢复事件
    await act(async () => {
      mockHandlersByTestId.get(`timeline-lane-name-${laneB.id}`)?.onPress?.();
    });
    // 找 laneNameBtn（在 lane-name cell 内）
    const laneMenuBtn = container.querySelector(`[data-testid="timeline-lane-name-${laneB.id}"] button`) as HTMLElement | null;
    await act(async () => {
      laneMenuBtn?.click();
    });
    expect(byTestId('timeline-lane-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-lane-hide-btn')?.onPress?.();
    });
    expect(byTestId('timeline-undo-toast')?.textContent).toContain('已移出乙角色');
    await act(async () => {
      jest.advanceTimersByTime(3100);
    });
    expect(byTestId('timeline-undo-toast')).toBeNull();

    // 加一个人：自定义手写角色 + 加回乙角色
    await act(async () => {
      mockHandlersByTestId.get('timeline-add-btn')?.onPress?.();
    });
    expect(byTestId('timeline-add-popover')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-custom-name-input')?.onChangeText?.('教授');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-custom-name-submit')?.onPress?.();
    });
    expect(app.personalTimeline.getVisibleLanes().some((l: any) => l.name === '教授' && l.isCustom)).toBe(true);

    // 框选一段 -> 复制到 AppClipboard（非 SVG 文本卡片）& 贴到共享黑板 & 粘贴到个人黑板
    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-btn')?.onPress?.();
    });
    expect(byTestId('timeline-crop-box')).not.toBeNull();
    expect(byTestId('timeline-crop-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-copy')?.onPress?.();
    });
    const copied = app.appClipboard.read(app.boardIsolationScope);
    expect(copied?.kind).toBe('text');
    expect(copied?.imageDataUri).toBeUndefined();
    expect(copied?.sourceLabel).toBe('时间线 · 框选');
    expect(copied?.text).toContain('行政楼');

    // 剪贴板粘贴到共享黑板与个人黑板均完整保留文本与出处
    const pastedShared = app.sharedBoard.pasteFromClipboard(copied!, 120, 140);
    expect(pastedShared?.kind).toBe('text');
    expect(pastedShared?.sourceLabel).toBe('时间线 · 框选');
    expect(pastedShared?.text).toContain('行政楼');

    const pastedPersonal = app.personalBoard.addTextBox({
      text: copied!.text!,
      page: copied!.sourcePage,
      sourceLabel: copied!.sourceLabel,
      sourceRoleId: copied!.sourceRoleId,
    });
    expect(pastedPersonal?.sourceLabel).toBe('时间线 · 框选');
    expect(pastedPersonal?.text).toContain('行政楼');

    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-btn')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-share')?.onPress?.();
    });
    const sharedTimelineTexts = app.sharedBoard.elements.filter(
      (el: any) => el.kind === 'text' && el.sourceLabel === '时间线 · 框选',
    );
    expect(sharedTimelineTexts.length).toBeGreaterThanOrEqual(2);
    expect(app.sharedBoard.elements.some((el: any) => String(el.imageDataUri ?? '').includes('svg'))).toBe(false);

    // 缩小看全局（设计稿无底部提示胶囊，从「更多」切回原大）
    await act(async () => {
      mockHandlersByTestId.get('timeline-more-btn')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-zoom-toggle-btn')?.onPress?.();
    });
    expect(byTestId('timeline-zoom-reset')).toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-more-btn')?.onPress?.();
    });
    expect(byTestId('timeline-zoom-toggle-btn')?.textContent).toContain('恢复原大');
  });

  it('粘贴线索卡：单面未翻防剧透、翻面实时显示、收回显示「已收回」、出处跳回校验权限与未拆页', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '20:30' });

    // 复制单面未翻线索卡到 AppClipboard，再长按空格粘贴
    app.appClipboard.write(app.boardIsolationScope, {
      kind: 'card',
      cardId: 'card-single',
      text: 'card-single',
      sourcePage: 0,
      sourceRoleId: 'role-a',
      sourceLabel: '线索 · 单面线索',
    });

    await renderScreen(app);
    await act(async () => {
      mockHandlersByTestId.get(`timeline-cell-lane-me-${t1.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-cell-paste-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-cell-paste-btn')?.onPress?.();
    });

    const cardEv = app.personalTimeline.getEvents()[0]!;
    expect(cardEv.kind).toBe('card');
    expect(cardEv.cardId).toBe('card-single');

    // 未翻开单面卡：必须防剧透（显示「未翻开」，不渲染卡面图）
    expect(byTestId(`timeline-card-covered-${cardEv.id}`)).not.toBeNull();
    expect(byTestId(`timeline-card-visible-${cardEv.id}-front`)).toBeNull();

    // 翻开单面卡后：实时显示正面
    app.cardViews.set('card-single', { seen: true, showBack: true, version: 2 });
    await renderScreen(app);
    expect(byTestId(`timeline-card-visible-${cardEv.id}-front`)).not.toBeNull();

    // 线索卡被收回（isAvailable = false）：显示「已收回」
    app.catalog.cards[0].isAvailable = false;
    await renderScreen(app);
    expect(byTestId(`timeline-card-retracted-${cardEv.id}`)).not.toBeNull();

    // 出处跳回校验：未拆页（第 8 页 > openedPages 5）拒绝跳转；已拆页（第 3 页）允许跳转
    let lockedEv!: ReturnType<typeof app.personalTimeline.addEvent>;
    let openEv!: ReturnType<typeof app.personalTimeline.addEvent>;
    await act(async () => {
      lockedEv = app.personalTimeline.addEvent({
        laneIds: ['lane-me'],
        startTickId: t1.id,
        place: '密室',
        text: '未拆页摘录',
        sourceLabel: '角色本 8',
        sourcePage: 8,
        sourceRoleId: 'role-a',
      })!;
      openEv = app.personalTimeline.addEvent({
        laneIds: ['lane-me'],
        startTickId: t1.id,
        place: '客厅',
        text: '已拆页摘录',
        sourceLabel: '角色本 3',
        sourcePage: 3,
        sourceRoleId: 'role-a',
      })!;
    });

    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-source-${lockedEv.id}`)?.onPress?.();
    });
    expect(app.setPage).not.toHaveBeenCalled();
    expect(byTestId('timeline-undo-toast')?.textContent).toContain('尚未拆封');

    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-source-${openEv.id}`)?.onPress?.();
    });
    expect(app.setPage).toHaveBeenCalledWith(3);
    expect(app.select).toHaveBeenCalledWith('book');
  });

  it('P0-2：轻点时间点仅编辑不弹菜单且 onBlur 保存草稿；长按才弹菜单执行前后加一格、左右移、删掉并支持点外收起', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '19:00' });
    const t2 = app.personalTimeline.insertTick({ label: '20:00' });
    const t3 = app.personalTimeline.insertTick({ label: '21:00' });

    await renderScreen(app);

    // 外层与横向 ScrollView 均设置 keyboardShouldPersistTaps="handled"
    expect(mockHandlersByTestId.get('timeline-vertical-scroll')?.keyboardShouldPersistTaps).toBe('handled');
    expect(mockHandlersByTestId.get('timeline-horizontal-scroll')?.keyboardShouldPersistTaps).toBe('handled');

    // 轻点中间时间点进入编辑态，不弹菜单，修改草稿并触发 onBlur 仍保存草稿
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onPress?.();
    });
    expect(byTestId('timeline-tick-menu')).toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-input')?.onChangeText?.('20:15');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-input')?.onBlur?.();
    });
    expect(app.personalTimeline.getTicks().find((t: any) => t.id === t2.id)?.label).toBe('20:15');

    // 长按 t2 弹出菜单 -> 左移
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-move-left')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks().map((t: any) => t.id)).toEqual([t2.id, t1.id, t3.id]);

    // 再长按 t2 -> 右移
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-move-right')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks().map((t: any) => t.id)).toEqual([t1.id, t2.id, t3.id]);

    // 长按 t2 -> 前面加一格（自动切到新格子编辑态）
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-insert-before')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks()).toHaveLength(4);
    expect(byTestId('timeline-tick-input')).not.toBeNull();

    // 长按 t2 -> 后面加一格
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-insert-after')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks()).toHaveLength(5);

    // 长按 t2 -> 删掉当前格
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onLongPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-delete')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks()).toHaveLength(4);

    // 长按 t1 打开菜单，点菜单外遮罩收起
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-menu-backdrop')?.onPress?.();
    });
    expect(byTestId('timeline-tick-menu')).toBeNull();
  });

  it('P1-1：「挂到别人」关闭或取消当前泳道挂载后清空 mountEventId，可再次正常弹出事件菜单', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '19:30' });
    const laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');
    const ev = app.personalTimeline.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      place: '书房',
      text: '发现密信',
    })!;

    await renderScreen(app);

    // 1. 打开「挂到别人」后点「完成」关闭 -> 再点事件应正常弹出事件操作菜单
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-mount')?.onPress?.();
    });
    expect(byTestId('timeline-mount-popover')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-mount-close')?.onPress?.();
    });
    expect(byTestId('timeline-mount-popover')).toBeNull();
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev.id}`)?.onPress?.();
    });
    expect(byTestId('timeline-event-menu')).not.toBeNull();

    // 2. 挂到 laneB 后再取消当前泳道 lane-me 的挂载 -> 弹层关闭且 mountEventId 清空，在 laneB 可正常打开事件菜单
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-mount')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get(`timeline-mount-toggle-${laneB.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-mount-toggle-lane-me')?.onPress?.();
    });
    expect(byTestId('timeline-mount-popover')).toBeNull();

    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-${laneB.id}-${ev.id}`)?.onPress?.();
    });
    expect(byTestId('timeline-event-menu')).not.toBeNull();
  });

  it('P1-2 & P1-3：框选支持两步缩小到任意子区间；移动/拉长/框选模式不拦截已有事件卡片；叠放跨列事件绘制加粗线段', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t0 = app.personalTimeline.insertTick({ label: '18:00' });
    const t1 = app.personalTimeline.insertTick({ label: '19:00' });
    const t2 = app.personalTimeline.insertTick({ label: '20:00' });
    const laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');

    const evA = app.personalTimeline.addEvent({
      laneIds: ['lane-me'],
      startTickId: t0.id,
      place: '门厅',
      text: '进门',
    })!;
    // 在 lane-me 同格叠放一条跨多列事件（track = 1, t0 -> t2）
    const evStackedSpan = app.personalTimeline.addEvent({
      laneIds: ['lane-me'],
      startTickId: t0.id,
      endTickId: t2.id,
      place: '叠放跨列',
      text: '持续观察',
    })!;
    const evB = app.personalTimeline.addEvent({
      laneIds: [laneB.id],
      startTickId: t1.id,
      place: '厨房',
      text: '泡茶',
    })!;

    await renderScreen(app);

    // P1-3b：track >= 1 的跨多列叠放事件同样绘制加粗线段
    expect(byTestId(`timeline-dot-hollow-lane-me-${evStackedSpan.id}`)).not.toBeNull();
    expect(byTestId(`timeline-span-bar-${evStackedSpan.id}`)).not.toBeNull();

    // P1-2：进入框选模式（默认全选 2 泳道 × 3 列）-> 两步点选缩小到子区间 [laneB × t1..t2]
    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-btn')?.onPress?.();
    });
    // P1-3a：框选模式下直接点击已有事件卡片 evB 也能转发为选区起点
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-${laneB.id}-${evB.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get(`timeline-cell-${laneB.id}-${t2.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-crop-copy')?.onPress?.();
    });
    const cropped = app.appClipboard.read(app.boardIsolationScope);
    expect(cropped?.text).toContain('时间线 · 19:00 至 20:00');
    expect(cropped?.text).toContain('厨房');
    expect(cropped?.text).not.toContain('门厅');

    // P1-3a：移动模式下点击已有事件 evB 卡片，可将 evA 移至 evB 所在泳道与时间格
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${evA.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-more')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-move')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-${laneB.id}-${evB.id}`)?.onPress?.();
    });
    const movedA = app.personalTimeline.getEvents().find((e: any) => e.id === evA.id);
    expect(movedA?.laneIds).toEqual([laneB.id]);
    expect(movedA?.startTickId).toBe(t1.id);
  });

  it('Nit-1 & Nit-2：空态新建点取消不残留「时间 1」；顶部工具栏提供非键盘撤销按钮', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    // 初始不可撤销
    expect(mockHandlersByTestId.get('timeline-toolbar-undo-btn')?.disabled).toBe(true);

    // 空态点格子新建 -> 点「取消」 -> 保持空态，不留下脏「时间 1」
    await act(async () => {
      mockHandlersByTestId.get('timeline-empty-lane-tap')?.onPress?.();
    });
    expect(byTestId('timeline-inline-editor')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-cancel')?.onPress?.();
    });
    expect(app.personalTimeline.isEmpty).toBe(true);
    expect(app.personalTimeline.getTicks()).toHaveLength(0);

    // 再次新建并保存 -> 顶部撤销按钮可用 -> 删除单条事件（无 Toast）后点顶部撤销恢复
    await act(async () => {
      mockHandlersByTestId.get('timeline-empty-lane-tap')?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-place')?.onChangeText?.('书房');
      mockHandlersByTestId.get('timeline-editor-text')?.onChangeText?.('查账');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-save')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(1);
    const ev = app.personalTimeline.getEvents()[0]!;
    expect(mockHandlersByTestId.get('timeline-toolbar-undo-btn')?.disabled).toBe(false);

    await act(async () => {
      mockHandlersByTestId.get(`timeline-event-lane-me-${ev.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-ev-delete')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(0);
    expect(byTestId('timeline-undo-toast')).toBeNull();

    // 点顶部工具栏撤销按钮恢复被删事件
    await act(async () => {
      mockHandlersByTestId.get('timeline-toolbar-undo-btn')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(1);
  });

  it('时间点轻点仅编辑不弹菜单，编辑中可直接切格/点空白保存退出，长按才弹菜单且点外收起', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '19:00' });
    const t2 = app.personalTimeline.insertTick({ label: '' });

    await renderScreen(app);

    // 空格子有虚线框提示 + 「写时间」占位；已有内容格子有细线/轻底色暗示
    const resolveStyle = (raw: any) => {
      const evaluated = typeof raw === 'function' ? raw({ pressed: false }) : raw;
      return Object.assign({}, ...(Array.isArray(evaluated) ? evaluated.flat(Infinity).filter(Boolean) : [evaluated]));
    };
    const flatEmpty = resolveStyle(mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.style);
    expect(flatEmpty.borderStyle).toBe('dashed');
    expect(byTestId(`timeline-tick-${t2.id}`)?.textContent).toContain('写时间');

    const flatFilled = resolveStyle(mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.style);
    expect(flatFilled.borderWidth).toBeGreaterThan(0);

    // 1. 轻点 t1 进入文字输入，不应弹出「前面加一格/后面加一格/左移/删掉」菜单
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.onPress?.();
    });
    expect(byTestId('timeline-tick-input')).not.toBeNull();
    expect(byTestId('timeline-tick-menu')).toBeNull();

    // 2. 编辑 t1 时修改文字，直接轻点 t2：应先保存 t1 的修改，并切换到 t2 编辑
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-input')?.onChangeText?.('19:15');
    });
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t2.id}`)?.onPress?.();
    });
    expect(app.personalTimeline.getTicks().find((t: any) => t.id === t1.id)?.label).toBe('19:15');
    expect(byTestId('timeline-tick-input')).not.toBeNull();
    expect(byTestId('timeline-tick-menu')).toBeNull();

    // 3. 在 t2 输入文字后点空白处：应保存并退出编辑
    await act(async () => {
      mockHandlersByTestId.get('timeline-tick-input')?.onChangeText?.('20:30');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-stage-blank')?.onPress?.();
    });
    expect(app.personalTimeline.getTicks().find((t: any) => t.id === t2.id)?.label).toBe('20:30');
    expect(byTestId('timeline-tick-input')).toBeNull();

    // 4. 长按 t1 才弹出操作菜单；点菜单外收起
    await act(async () => {
      mockHandlersByTestId.get(`timeline-tick-${t1.id}`)?.onLongPress?.();
    });
    expect(byTestId('timeline-tick-menu')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('timeline-menu-backdrop')?.onPress?.();
    });
    expect(byTestId('timeline-tick-menu')).toBeNull();
  });

  it('行内事件编辑中点别的格子会先保存当前格再切换，点空白处保存并关闭', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '19:00' });
    const t2 = app.personalTimeline.insertTick({ label: '20:00' });

    await renderScreen(app);

    // 点第一个格子输入并直接点第二个格子 -> 第一个事件必须被保存，编辑器切到第二格
    await act(async () => {
      mockHandlersByTestId.get(`timeline-cell-lane-me-${t1.id}`)?.onPress?.();
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-place')?.onChangeText?.('大厅');
      mockHandlersByTestId.get('timeline-editor-text')?.onChangeText?.('集合');
    });
    await act(async () => {
      mockHandlersByTestId.get(`timeline-cell-lane-me-${t2.id}`)?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(1);
    expect(app.personalTimeline.getEvents()[0]?.place).toBe('大厅');
    expect(byTestId('timeline-inline-editor')).not.toBeNull();

    // 在第二格输入后点空白处 -> 第二格保存且编辑器关闭
    await act(async () => {
      mockHandlersByTestId.get('timeline-editor-place')?.onChangeText?.('书房');
      mockHandlersByTestId.get('timeline-editor-text')?.onChangeText?.('看信');
    });
    await act(async () => {
      mockHandlersByTestId.get('timeline-stage-blank')?.onPress?.();
    });
    expect(app.personalTimeline.getEvents()).toHaveLength(2);
    expect(app.personalTimeline.getEvents()[1]?.place).toBe('书房');
    expect(byTestId('timeline-inline-editor')).toBeNull();
  });

  function makePointerEvent(
    pointerType: 'pen' | 'mouse' | 'touch',
    x: number,
    y: number,
  ) {
    return {
      button: 0,
      pointerId: 1,
      pointerType,
      clientX: x,
      clientY: y,
      stopPropagation: jest.fn(),
      preventDefault: jest.fn(),
      currentTarget: {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 244, height: 140 }),
        setPointerCapture: jest.fn(),
      },
    };
  }

  it('空态在占位格落笔会新建时间点、激活单格画布并存下笔迹', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    expect(app.personalTimeline.isEmpty).toBe(true);
    expect(byTestId('timeline-cell-lane-me-__placeholder_0')).not.toBeNull();
    expect(byTestId('timeline-cell-lane-me-__placeholder_1')).not.toBeNull();
    expect(byTestId('timeline-cell-lane-me-__placeholder_2')).not.toBeNull();

    const cellHandlers = mockHandlersByTestId.get('timeline-cell-lane-me-__placeholder_0')!;
    expect(cellHandlers.onPointerDown).toBeDefined();

    await act(async () => {
      cellHandlers.onPointerDown(makePointerEvent('pen', 20, 30));
      cellHandlers.onPointerMove(makePointerEvent('pen', 60, 48));
      cellHandlers.onPointerUp(makePointerEvent('pen', 60, 48));
    });

    const ticks = app.personalTimeline.getTicks();
    expect(ticks).toHaveLength(1);
    const createdTick = ticks[0]!;
    const strokes = app.personalTimeline.getCellStrokes('lane-me', createdTick.id);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]?.anchorTickId).toBe(createdTick.id);
    expect(strokes[0]?.points).toHaveLength(2);
    expect(byTestId('timeline-active-native-canvas')).not.toBeNull();
    expect(byTestId(`timeline-cell-strokes-lane-me-${createdTick.id}`)).not.toBeNull();

    // 继续在已激活画布上用鼠标再写一笔（非原生回落层）
    const activeHandlers = mockHandlersByTestId.get('timeline-active-native-canvas')!;
    expect(activeHandlers.onPointerDown).toBeDefined();
    await act(async () => {
      activeHandlers.onPointerDown(makePointerEvent('mouse', 30, 80));
      activeHandlers.onPointerMove(makePointerEvent('mouse', 90, 95));
      activeHandlers.onPointerUp(makePointerEvent('mouse', 90, 95));
    });
    expect(app.personalTimeline.getCellStrokes('lane-me', createdTick.id)).toHaveLength(2);
  });

  it('始终保留尾部空列且横向滚动宽度大于视口，尾部空列表头落笔新增时间点并继续保留空列', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    // 空态下就有尾部空列表头和尾部空列格子，且横向 ScrollView 可右滑
    expect(byTestId('timeline-tick-append')).not.toBeNull();
    expect(byTestId('timeline-cell-lane-me-__append__')).not.toBeNull();
    const scrollPropsEmpty = mockHandlersByTestId.get('timeline-horizontal-scroll');
    expect(scrollPropsEmpty?.contentContainerStyle?.width).toBeGreaterThan(1366 - 176);

    // 在尾部空列表头用笔写字 -> 新增时间点并保存表头笔迹，同时尾部空列继续保留
    const appendHead = mockHandlersByTestId.get('timeline-tick-append')!;
    await act(async () => {
      appendHead.onPointerDown(makePointerEvent('pen', 16, 28));
      appendHead.onPointerMove(makePointerEvent('pen', 72, 34));
      appendHead.onPointerUp(makePointerEvent('pen', 72, 34));
    });

    const ticksAfter1 = app.personalTimeline.getTicks();
    expect(ticksAfter1).toHaveLength(1);
    expect(app.personalTimeline.getTickStrokes(ticksAfter1[0]!.id)).toHaveLength(1);
    expect(byTestId('timeline-tick-append')).not.toBeNull();
    expect(byTestId('timeline-cell-lane-me-__append__')).not.toBeNull();

    // 在新的尾部空列格子里落笔 -> 再新增一列并存下笔迹，尾部空列依然存在
    const appendCell = mockHandlersByTestId.get('timeline-cell-lane-me-__append__')!;
    await act(async () => {
      appendCell.onPointerDown(makePointerEvent('pen', 24, 44));
      appendCell.onPointerMove(makePointerEvent('pen', 88, 60));
      appendCell.onPointerUp(makePointerEvent('pen', 88, 60));
    });

    const ticksAfter2 = app.personalTimeline.getTicks();
    expect(ticksAfter2).toHaveLength(2);
    expect(app.personalTimeline.getCellStrokes('lane-me', ticksAfter2[1]!.id)).toHaveLength(1);
    expect(byTestId('timeline-tick-append')).not.toBeNull();
    expect(byTestId('timeline-cell-lane-me-__append__')).not.toBeNull();
  });

  it('手指书写关闭时手指不写且不激活画布；开启时手指可直接书写并存下笔迹', async () => {
    const app = createMockApp({
      fingerWriting: false,
      setFingerWriting: jest.fn((next: boolean) => {
        app.fingerWriting = next;
      }),
    });
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '19:52' });
    await renderScreen(app);

    // 关闭时：touch 事件不书写、不激活画布
    const cellOff = mockHandlersByTestId.get(`timeline-cell-lane-me-${t1.id}`)!;
    const downOff = makePointerEvent('touch', 24, 36);
    await act(async () => {
      cellOff.onPointerDown(downOff);
      cellOff.onPointerMove(makePointerEvent('touch', 64, 52));
      cellOff.onPointerUp(makePointerEvent('touch', 64, 52));
    });
    expect(downOff.preventDefault).not.toHaveBeenCalled();
    expect(app.personalTimeline.getCellStrokes('lane-me', t1.id)).toHaveLength(0);
    expect(byTestId('timeline-active-native-canvas')).toBeNull();

    // 打开「手指书写」开关后重新渲染
    app.fingerWriting = true;
    await renderScreen(app);

    const cellOn = mockHandlersByTestId.get(`timeline-cell-lane-me-${t1.id}`)!;
    const downOn = makePointerEvent('touch', 24, 36);
    await act(async () => {
      cellOn.onPointerDown(downOn);
      cellOn.onPointerMove(makePointerEvent('touch', 64, 52));
      cellOn.onPointerUp(makePointerEvent('touch', 64, 52));
    });
    expect(downOn.preventDefault).toHaveBeenCalled();
    expect(app.personalTimeline.getCellStrokes('lane-me', t1.id)).toHaveLength(1);
    expect(byTestId('timeline-active-native-canvas')).not.toBeNull();
  });
});
