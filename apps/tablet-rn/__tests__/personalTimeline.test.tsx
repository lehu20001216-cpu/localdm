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
const mockStylusLayers: Array<Record<string, any>> = [];
const mockScrollToEnd = jest.fn();

jest.mock('../src/components/StylusInkOverlay', () => ({
  StylusInkOverlay: (props: any) => {
    mockStylusLayers.push(props);
    return props.children ?? null;
  },
}));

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
    ScrollView: R.forwardRef(({ children, testID, ...rest }: any, ref: any) => {
      if (testID) mockHandlersByTestId.set(testID, rest);
      if (ref) {
        const handle = { scrollToEnd: mockScrollToEnd, scrollTo: jest.fn() };
        if (typeof ref === 'function') ref(handle);
        else ref.current = handle;
      }
      return R.createElement('div', { 'data-testid': testID }, children);
    }),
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
      View: ({ children, testID, ...rest }: any) => {
        if (testID) mockHandlersByTestId.set(testID, rest);
        return R.createElement('div', { 'data-testid': testID }, children);
      },
      Text: ({ children, testID }: any) => R.createElement('span', { 'data-testid': testID }, children),
      createAnimatedComponent: (Comp: any) => Comp,
    },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedScrollHandler: () => () => {},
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
          if (!disabled && onPress) onPress({ nativeEvent: { locationX: 0, locationY: 0 } });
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
    Keyboard: {
      dismiss: jest.fn(),
    },
    KeyboardAvoidingView: ({ children }: any) => R.createElement('div', null, children),
    Image: {
      resolveAssetSource: (src: any) => src,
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

describe('TimelineScreen 第三版接线与完整交互集成测试', () => {
  let dom: any;
  let container: HTMLElement;
  let root: any;

  beforeEach(() => {
    jest.useFakeTimers();
    mockStorage.clear();
    mockHandlersByTestId.clear();
    mockStylusLayers.length = 0;
    mockScrollToEnd.mockClear();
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

  async function press(id: string) {
    const el = byTestId(id) as HTMLButtonElement | null;
    if (el) {
      await act(async () => {
        el.click();
      });
      return;
    }
    const handler = mockHandlersByTestId.get(id)?.onPress;
    expect(handler).toBeDefined();
    await act(async () => {
      handler({ nativeEvent: { locationX: 0, locationY: 0 } });
    });
  }

  async function strokeOn(which: 'head' | 'grid', ...points: Array<{ x: number; y: number }>) {
    const layers = mockStylusLayers.filter((l) => l.allowWebMouse === undefined).slice(-2);
    const layer = layers[which === 'head' ? 0 : 1];
    expect(layer).toBeDefined();
    await act(async () => {
      points.forEach((pt, idx) => {
        if (idx === 0) layer!.onStrokeStart?.(pt.x, pt.y);
        else layer!.onStrokeMove?.(pt.x, pt.y);
      });
      layer!.onStrokeEnd?.(false);
    });
  }

  it('未绑定时自动触发 bindReaderNotes，且按自己排第一组装角色列表与头像', async () => {
    const bindReaderNotes = jest.fn(async () => {});
    const app = createMockApp({
      myRoleId: 'role-b',
      bindReaderNotes,
      api: {
        baseUrl: 'http://127.0.0.1:5188',
        device: 'dev-1',
        imageHeaders: () => ({}),
        imageSource: (path: string) => ({ uri: `http://127.0.0.1:5188${path}` }),
      },
    });
    app.catalog.mine = 'role-b';
    app.catalog.roles = [
      { roleId: 'role-a', displayName: '甲角色', seatImage: 'seat-a' },
      { roleId: 'role-b', displayName: '乙角色', seatImage: 'seat-b' },
      { roleId: 'role-c', displayName: '丙角色', seatImage: null },
    ];

    await renderScreen(app);
    expect(bindReaderNotes).toHaveBeenCalledTimes(1);

    await act(async () => {
      await app.personalTimeline.bind('sess-tl-1', 'role-b', 1);
    });
    await renderScreen(app);

    // 自己（role-b 乙角色）在第一行显示
    expect(byTestId('line-name-lane-me')?.textContent).toContain('乙角色');
    // 只有自己一行时提供「把其他人都加上」按钮
    expect(byTestId('line-everyone')).not.toBeNull();
    await press('line-everyone');
    expect(app.personalTimeline.getVisibleLanes().map((l: any) => l.roleId)).toEqual([
      'role-b',
      'role-a',
      'role-c',
    ]);
  });

  it('覆盖空态点格不建列、写一格打字保存、一格多条、挂到别人、拉长跨列、删单条与顶部撤销', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    // 1. 初始不可撤销，点开空格不提前建列
    expect((byTestId('line-undo') as HTMLButtonElement | null)?.disabled).toBe(true);
    await press('line-cell-lane-me-0');
    expect(byTestId('line-card')).not.toBeNull();
    expect(app.personalTimeline.getTicks()).toHaveLength(0);

    // 点外面关闭仍不残留空列
    await press('line-card-out');
    expect(app.personalTimeline.isEmpty).toBe(true);
    expect(app.personalTimeline.getTicks()).toHaveLength(0);

    // 2. 再次点开格子 -> 点打字 -> 输入 -> 点外面保存并建列
    await press('line-cell-lane-me-0');
    await press('line-type');
    await act(async () => {
      mockHandlersByTestId.get('line-text')?.onChangeText?.('酒馆 众人聚会');
    });
    await press('line-card-out');
    expect(app.personalTimeline.getEvents()).toHaveLength(1);
    const ev1 = app.personalTimeline.getEvents()[0]!;
    const tick1 = app.personalTimeline.getTicks()[0]!;
    expect(ev1.text).toBe('酒馆 众人聚会');
    expect((byTestId('line-undo') as HTMLButtonElement | null)?.disabled).toBe(false);

    // 3. 同格再加第二条事件 + 第二个人 + 第二个时间点
    let ev2!: ReturnType<typeof app.personalTimeline.addEvent>;
    let laneB!: ReturnType<typeof app.personalTimeline.addRoleLane>;
    await act(async () => {
      ev2 = app.personalTimeline.addEvent({
        laneIds: ['lane-me'],
        startTickId: tick1.id,
        place: '另一说法',
        text: '其实没去',
      })!;
      laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');
      app.personalTimeline.insertTick({ label: '20:08' });
    });

    // 4. 点开格子 -> 展开 ev1 菜单 -> 别人也在 -> 挂到乙角色
    await press('line-cell-lane-me-0');
    await press(`line-event-more-${ev1.id}`);
    await press('line-event-hang');
    await press(`line-with-${laneB.id}`);
    expect(app.personalTimeline.getEvents().find((e: any) => e.id === ev1.id)?.laneIds).toContain(laneB.id);
    await press('line-card-out');

    // 5. 拉长跨列：打开格子 -> ev1 菜单 -> 拉长 -> 点第二列格子
    await press('line-cell-lane-me-0');
    await press(`line-event-more-${ev1.id}`);
    await press('line-event-end');
    expect(byTestId('line-pick')).not.toBeNull();
    await press('line-cell-lane-me-1');
    const resized = app.personalTimeline.getEvents().find((e: any) => e.id === ev1.id);
    expect(resized?.endTickId).toBe(app.personalTimeline.getTicks()[1]!.id);

    // 6. 删单个事件，然后点顶部撤销按钮恢复
    await press('line-cell-lane-me-0');
    await press(`line-event-more-${ev2.id}`);
    await press('line-event-delete');
    expect(app.personalTimeline.getEvents().find((e: any) => e.id === ev2.id)).toBeUndefined();
    await press('line-card-out');

    await press('line-undo');
    expect(app.personalTimeline.getEvents().find((e: any) => e.id === ev2.id)).toBeDefined();
  });

  it('覆盖时间点编辑/插列/重排/删除、收起人名与自定义加人、框选复制与贴共享黑板、缩小看全部与键盘撤销重做', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await app.sharedBoard.bind('sess-tl-1', 'role-a', 1);
    await app.readerNotes.bind('sess-tl-1', 'role-a', 1);
    await app.personalBoard.bind({ sessionId: 'sess-tl-1', generation: 1, roleId: 'role-a' });
    const t1 = app.personalTimeline.insertTick({ label: '19:52' });
    const t2 = app.personalTimeline.insertTick({ label: '20:05' });
    const laneB = app.personalTimeline.addRoleLane('role-b', '乙角色');
    const evA = app.personalTimeline.addEvent({
      laneIds: ['lane-me'],
      startTickId: t1.id,
      place: '行政楼',
      text: '收到消息',
    })!;
    app.personalTimeline.addEvent({
      laneIds: [laneB.id],
      startTickId: t2.id,
      place: '草坪',
      text: '路过',
    });

    await renderScreen(app);

    // 1. 表头菜单：改时间、往前挪、前面加列、删列
    await press(`line-tick-${t2.id}`);
    expect(byTestId('line-menu-head')).not.toBeNull();
    await act(async () => {
      mockHandlersByTestId.get('line-tick-label')?.onChangeText?.('20:10');
    });
    await act(async () => {
      mockHandlersByTestId.get('line-tick-label')?.onSubmitEditing?.();
    });
    expect(app.personalTimeline.getTicks().find((t: any) => t.id === t2.id)?.label).toBe('20:10');

    await press('line-tick-left');
    expect(app.personalTimeline.getTicks()[0]?.id).toBe(t2.id);

    await press(`line-tick-${t2.id}`);
    await press('line-tick-before');
    expect(app.personalTimeline.getTicks()).toHaveLength(3);
    const insertedId = app.personalTimeline.getTicks()[0]!.id;
    await press(`line-tick-${insertedId}`);
    await press('line-tick-delete');
    expect(app.personalTimeline.getTicks()).toHaveLength(2);

    // 2. 挪动事件到别的泳道和时间格
    await press('line-cell-lane-me-1');
    await press(`line-event-more-${evA.id}`);
    await press('line-event-move');
    await press(`line-cell-${laneB.id}-0`);
    expect(app.personalTimeline.getEvents().find((e: any) => e.id === evA.id)).toMatchObject({
      laneIds: [laneB.id],
      startTickId: t2.id,
    });

    // 3. 框选一段 -> 复制到 AppClipboard（非 SVG 文本）与贴到共享黑板
    await press('line-more');
    await press('line-crop');
    await press('line-cell-lane-me-0');
    await press(`line-cell-${laneB.id}-1`);
    await press('line-crop-copy');
    const copied = app.appClipboard.read(app.boardIsolationScope);
    expect(copied?.kind).toBe('text');
    expect(copied?.imageDataUri).toBeUndefined();
    expect(copied?.sourceLabel).toBe('时间线 · 框选');
    expect(copied?.text).toContain('行政楼');
    expect(byTestId('line-tip')?.textContent).toContain('已复制');

    const pastedShared = app.sharedBoard.pasteFromClipboard(copied!, 120, 140);
    expect(pastedShared?.kind).toBe('text');
    expect(pastedShared?.text).toContain('行政楼');

    let pastedPersonal: ReturnType<typeof app.personalBoard.addTextBox> = null;
    await act(async () => {
      pastedPersonal = app.personalBoard.addTextBox({
        text: copied!.text!,
        page: copied!.sourcePage,
        sourceLabel: copied!.sourceLabel,
        sourceRoleId: copied!.sourceRoleId,
      });
    });
    expect(pastedPersonal?.text).toContain('行政楼');

    await press('line-more');
    await press('line-crop');
    await press('line-cell-lane-me-0');
    await press(`line-cell-${laneB.id}-1`);
    await press('line-crop-board');
    expect(byTestId('line-tip')?.textContent).toContain('已贴到共享黑板');
    const sharedTimelineTexts = app.sharedBoard.elements.filter(
      (el: any) => el.kind === 'text' && el.sourceLabel === '时间线 · 框选',
    );
    expect(sharedTimelineTexts.length).toBeGreaterThanOrEqual(2);

    // 4. 收起泳道 + 加回 + 自定义角色
    await press(`line-name-${laneB.id}`);
    await press('line-hide');
    expect(byTestId(`line-name-${laneB.id}`)).toBeNull();

    await press('line-add');
    await press('line-add-role-b');
    expect(byTestId(`line-name-${laneB.id}`)).not.toBeNull();

    await act(async () => {
      mockHandlersByTestId.get('line-add-other')?.onChangeText?.('教授');
    });
    await act(async () => {
      mockHandlersByTestId.get('line-add-other')?.onSubmitEditing?.();
    });
    expect(app.personalTimeline.getVisibleLanes().some((l: any) => l.name === '教授' && l.isCustom)).toBe(true);

    // 5. 缩小看全部切换
    await press('line-more');
    await press('line-small');
    await press('line-more');
    expect(byTestId('line-small')?.textContent).toContain('恢复大小');

    // 6. 网页端键盘 Ctrl/Cmd+Z 撤销与 Shift+Z 重做
    const countBeforeUndo = app.personalTimeline.getVisibleLanes().length;
    await act(async () => {
      window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(app.personalTimeline.getVisibleLanes().length).toBeLessThan(countBeforeUndo);
    await act(async () => {
      window.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }),
      );
    });
    expect(app.personalTimeline.getVisibleLanes().length).toBe(countBeforeUndo);
  });

  it('粘贴线索卡：单面未翻防剧透且拦住出处跳回、翻开后正常跳回线索页、收回后显示收回、文字出处校验未拆页与已拆页', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    const t1 = app.personalTimeline.insertTick({ label: '20:30' });

    // 复制单面未翻线索卡到 AppClipboard，打开写一格 -> 更多 -> 贴进来
    app.appClipboard.write(app.boardIsolationScope, {
      kind: 'card',
      cardId: 'card-single',
      text: 'card-single',
      sourcePage: 0,
      sourceRoleId: 'role-a',
      sourceLabel: '线索 · 单面线索',
    });

    await renderScreen(app);
    await press('line-cell-lane-me-0');
    await press('line-cell-more');
    await press('line-paste');

    const cardEv = app.personalTimeline.getEvents()[0]!;
    expect(cardEv.kind).toBe('card');
    expect(cardEv.cardId).toBe('card-single');

    // 未翻开单面卡：不能偷跑露图，点卡片触发出处守卫提示，不跳线索页
    expect(container.querySelector('img[src*="card-single"]')).toBeNull();
    await press(`line-event-${cardEv.id}`);
    expect(app.jumpToCard).not.toHaveBeenCalled();
    expect(byTestId('line-tip')?.textContent).toContain('该线索卡尚未翻开，请前往线索页翻开后查看');

    // 翻开单面卡后：点卡片直接跳回线索页并选中该卡
    app.cardViews.set('card-single', { seen: true, showBack: true, version: 2 });
    await renderScreen(app);
    await press(`line-event-${cardEv.id}`);
    expect(app.jumpToCard).toHaveBeenCalledWith('card-single');

    // 线索卡被收回（isAvailable = false）：显示收回提示且不可跳出处
    app.catalog.cards[0].isAvailable = false;
    await renderScreen(app);
    expect(byTestId(`line-event-${cardEv.id}`)?.textContent).toContain('收回');
    app.jumpToCard.mockClear();
    await press(`line-event-${cardEv.id}`);
    expect(app.jumpToCard).not.toHaveBeenCalled();

    // 文字出处跳回校验：未拆页（第 8 页 > openedPages 5）拦住并用 tip 说明；已拆页（第 3 页）跳回角色本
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

    await press(`line-event-more-${lockedEv.id}`);
    await press('line-event-source');
    expect(app.setPage).not.toHaveBeenCalled();
    expect(byTestId('line-tip')?.textContent).toContain('尚未拆封');

    await press(`line-event-more-${openEv.id}`);
    await press('line-event-source');
    expect(app.setPage).toHaveBeenCalledWith(3);
    expect(app.select).toHaveBeenCalledWith('book');
  });

  it('手写笔落笔自动建列与表头手写、人物笔记弹窗可打开并新增笔记', async () => {
    const app = createMockApp();
    await app.personalTimeline.bind('sess-tl-1', 'role-a', 1);
    await app.readerNotes.bind('sess-tl-1', 'role-a', 1);
    await renderScreen(app);

    // 1. 笔直接在空格落笔 -> 自动建列并保存笔迹，末尾始终保留空列
    await strokeOn('grid', { x: 20, y: 20 }, { x: 64, y: 42 });
    expect(app.personalTimeline.getTicks()).toHaveLength(1);
    const tick1 = app.personalTimeline.getTicks()[0]!;
    expect(app.personalTimeline.getCellStrokes('lane-me', tick1.id)).toHaveLength(1);
    expect(byTestId('line-cell-lane-me-1')).not.toBeNull();

    // 2. 表头落笔 -> 保存表头笔迹
    await strokeOn('head', { x: 12, y: 18 }, { x: 56, y: 26 });
    expect(app.personalTimeline.getTickStrokes(tick1.id)).toHaveLength(1);

    // 3. 点人名 -> 点「我的笔记」-> 打开人物笔记弹窗
    await press('line-name-lane-me');
    await press('line-notes');
    expect(byTestId('timeline-role-notes-overlay')).not.toBeNull();
  });
});
