import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { CardsScreen } from '../src/screens/CardsScreen';
import { PersonalTimelineStore } from '../src/data/personalTimelineStore';
import type { ClueCard } from '../src/data/models';

let mockApp: any;
let mockWindow = { width: 1194, height: 834 };
const mockPrefStore: Record<string, string | null> = { 'localdm.cardLayout': 'wall' };

jest.mock('../src/data/AppStateContext', () => {
  const React = require('react');
  return {
    useAppState: () => {
      const [, setTick] = React.useState(0);
      React.useEffect(() => {
        if (!mockApp?.subscribe) return undefined;
        return mockApp.subscribe(() => setTick((n: number) => n + 1));
      }, []);
      return mockApp;
    },
  };
});

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Medium: 'medium', Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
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
    Path: shape('path'),
    Rect: shape('rect'),
    Line: shape('line'),
    G: shape('g'),
  };
});
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ source, testID }: { source?: { uri?: string } | null; testID?: string }) =>
      React.createElement('img', {
        'data-testid': testID ?? 'expo-image',
        src: typeof source === 'object' && source?.uri ? source.uri : '',
      }),
  };
});
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async (key: string) => mockPrefStore[key] ?? null),
  setPref: jest.fn(async (key: string, value: string) => {
    mockPrefStore[key] = value;
  }),
}));
jest.mock('../src/data/pageImages', () => ({
  seatArtImageSource: () => null,
  cardThumbImageSource: jest.fn((_app: unknown, cardId: string, side: string) => ({
    kind: 'fake',
    fakeKey: `thumb_${cardId}_${side}`,
  })),
  cardImageSource: jest.fn((_app: unknown, cardId: string, side: string) => ({
    kind: 'fake',
    fakeKey: `full_${cardId}_${side}`,
  })),
  seatImageSource: jest.fn((_api: unknown, key: string) => ({ uri: `seat://${key}` })),
  isCardFaceVisible: (card: { hasBack?: boolean }, showBack: boolean) =>
    card.hasBack === true || showBack,
}));
jest.mock('../src/data/fakeAssets', () => ({
  resolveImageSource: (src: { kind: string; fakeKey?: string } | null) =>
    src?.kind === 'fake' ? { uri: `fake://${src.fakeKey}` } : null,
}));
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
  safeWithDelay: (_d: number, v: unknown) => v,
  safeWithSequence: (...v: unknown[]) => v[0],
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 20, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = () => {
    const obj: Record<string, any> = {};
    for (const m of [
      'onStart', 'onUpdate', 'onEnd', 'onBegin', 'onFinalize',
      'onTouchesDown', 'maxDuration', 'maxDistance', 'minDuration',
      'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'numberOfTaps', 'maxDelay', 'maxPointers', 'minDistance', 'enabled',
    ]) {
      obj[m] = () => obj;
    }
    return obj;
  };
  return {
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = React.forwardRef(({ children, testID, style }: any, ref: any) =>
    React.createElement('div', { ref, 'data-testid': testID, 'data-style': JSON.stringify(style ?? {}) }, children),
  );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: () => any) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    withTiming: (v: any, _cfg?: any, cb?: (ok: boolean) => void) => {
      cb?.(true);
      return v;
    },
    withSpring: (v: any, _cfg?: any, cb?: (ok: boolean) => void) => {
      cb?.(true);
      return v;
    },
    withDelay: (_ms: number, v: any) => v,
    withDecay: (cfg: any) => cfg?.clamp?.[0] ?? 0,
    cancelAnimation: () => {},
    runOnJS: (fn: any) => fn,
    interpolate: (v: number, input: number[], output: number[]) =>
      v <= input[0]! ? output[0]! : output[output.length - 1]!,
    Extrapolation: { CLAMP: 'clamp' },
    Easing: { bezier: () => (t: number) => t, linear: (t: number) => t, out: (f: any) => f, in: (f: any) => f, inOut: (f: any) => f, ease: (t: number) => t, cubic: (t: number) => t },
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (s: any): Record<string, any> =>
    Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean).map(flatten)) : (s ?? {});
  return {
    Platform: { OS: 'ios', select: (m: any) => m.ios ?? m.default },
    StyleSheet: {
      create: (s: any) => s,
      flatten,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
    Image: { resolveAssetSource: (x: any) => x },
    Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => mockWindow,
    useColorScheme: () => 'dark',
    View: React.forwardRef(({ children, testID, style, accessibilityLabel, accessibilityRole }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(80, 120, 180, 240),
      }));
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(style)),
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
        },
        children,
      );
    }),
    Text: ({ children, testID }: any) => React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, onPress, disabled, testID, accessibilityLabel, accessibilityRole, accessibilityState, style }: any) =>
      React.createElement(
        'button',
        {
          type: 'button',
          disabled,
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(typeof style === 'function' ? style({ pressed: false }) : style)),
          'aria-label': accessibilityLabel,
          role: accessibilityRole ?? 'button',
          'aria-selected': accessibilityState?.selected,
          onClick: disabled ? undefined : onPress,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    TextInput: React.forwardRef(({ value, onChangeText, testID, accessibilityLabel, placeholder }: any, ref: any) =>
      React.createElement('input', {
        ref,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        placeholder,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ),
    ScrollView: React.forwardRef(({ children, testID }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    FlatList: ({ data = [], renderItem, keyExtractor, ListEmptyComponent, testID }: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID },
        data.length > 0
          ? data.map((item: any, index: number) =>
              React.createElement(
                React.Fragment,
                { key: keyExtractor ? keyExtractor(item, index) : String(index) },
                renderItem ? renderItem({ item, index }) : null,
              ),
            )
          : (ListEmptyComponent ?? null),
      ),
    KeyboardAvoidingView: ({ children, testID }: any) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Modal: ({ visible, children }: any) => (visible ? React.createElement('div', null, children) : null),
  };
});

function withDom(fn: (container: HTMLElement, root: any) => Promise<void> | void) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const { createRoot } = require('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

function makeCard(cardId: string, groupName: string, displayName: string, extra: Partial<ClueCard> = {}): ClueCard {
  return {
    cardId,
    groupName,
    displayName,
    sourceOrder: 1,
    isAvailable: true,
    hasBack: true,
    frontWidth: 710,
    frontHeight: 1000,
    backWidth: 710,
    backHeight: 1000,
    ...extra,
  };
}

function createMockApp(options: {
  cards: ClueCard[];
  initialLayout?: 'wall' | 'grid' | 'fan';
  boardBound?: boolean;
  timeline?: PersonalTimelineStore | null;
  relatedMessages?: Array<{ id: string; channel: 'talk' | 'whisper'; sequence: number; text: string; createdAt: Date }>;
  noteSaveSucceeds?: boolean;
}) {
  mockPrefStore['localdm.cardLayout'] = options.initialLayout === 'grid' ? 'grid' : 'wall';
  const views = new Map<string, { seen: boolean; showBack: boolean }>();
  const opened = new Set<string>();
  const listeners = new Set<() => void>();
  const noteListeners = new Set<() => void>();
  const notes: Array<{ id: string; cardId: string; text: string; kind?: string }> = [
    { id: 'board-card-1', cardId: options.cards[0]?.cardId ?? 'c1', text: '', kind: 'card' },
  ];
  const notify = () => {
    for (const fn of listeners) fn();
  };
  const notifyNotes = () => {
    for (const fn of noteListeners) fn();
  };

  const app: any = {
    catalog: {
      sessionId: 'sess-1',
      generation: 1,
      mine: 'r1',
      storyTitle: '测试剧本',
      cards: options.cards,
      roles: [
        { roleId: 'r1', displayName: '小野', seatImage: 'seat-1' },
        { roleId: 'r2', displayName: '森田', seatImage: 'seat-2' },
        { roleId: 'r3', displayName: '藤原', seatImage: 'seat-3' },
      ],
      clueGroups: [],
    },
    ui: { phaseTitle: '第一轮搜证', phaseIndex: 1, phaseCount: 3, adminRoleNames: ['小野'] },
    api: { imageSource: (p: string) => ({ uri: `http://host${p}` }) },
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '小野', seatImage: 'seat-1' },
    section: 'cards',
    stage: 'inGame',
    night: 'off',
    glassStyle: 'clear',
    online: true,
    isAdmin: false,
    immersive: false,
    cardViewerOpen: false,
    readerAuthorizationPending: false,
    taskIdentityEpoch: 1,
    networkImageVersion: '1',
    showDemoMode: false,
    pendingFocusCardId: null as string | null,
    messages: [],
    whisperMessages: [],
    unreadSections: new Set<string>(),
    handbookPageCount: 0,
    truthUnlocked: false,
    truthPageCount: 0,
    viewingTruthInHandbook: false,
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn((v: boolean) => {
      app.cardViewerOpen = v;
    }),
    toggleImmersive: jest.fn((v?: boolean) => {
      app.immersive = typeof v === 'boolean' ? v : !app.immersive;
    }),
    select: jest.fn(),
    askHostWithCard: jest.fn(),
    prefillComposer: jest.fn(),
    shareCardViaWhisper: jest.fn(async (_card: ClueCard, role: { displayName: string }) => ({
      ok: true,
      message: `已通过私聊发给 ${role.displayName}`,
    })),
    relatedMessagesForCard: jest.fn((cardId: string) =>
      (options.relatedMessages ?? []).filter((m) => cardId === options.cards[0]?.cardId),
    ),
    jumpToMessage: jest.fn(),
    readerNotes: {
      entriesForCard: jest.fn((cardId: string) => notes.filter((n) => n.cardId === cardId)),
      addCardNote: jest.fn((cardId: string, text: string) => {
        if (options.noteSaveSucceeds === false) return null;
        const entry = { id: `n-${notes.length + 1}`, cardId, text };
        notes.push(entry);
        notifyNotes();
        return entry;
      }),
      subscribe: jest.fn((fn: () => void) => {
        noteListeners.add(fn);
        return () => noteListeners.delete(fn);
      }),
    },
    personalBoard: {
      isBound: options.boardBound ?? false,
      pasteCard: jest.fn((opts: { cardId: string }) =>
        options.boardBound ? { id: `b-${opts.cardId}`, cardId: opts.cardId } : null,
      ),
      subscribe: jest.fn(() => () => {}),
    },
    personalTimeline: options.timeline ?? {
      isBound: false,
      getSnapshot: jest.fn(() => ({ lanes: [], ticks: [], events: [] })),
      addEvent: jest.fn(() => null),
      subscribe: jest.fn(() => () => {}),
    },
    hasInspectedCard: (id: string) => opened.has(id),
    cardInspectionRevision: 0,
    inspectCard: jest.fn(async (id: string) => {
      if (opened.has(id)) return;
      opened.add(id);
      app.catalog = {
        ...app.catalog,
        cards: app.catalog.cards.map((c: ClueCard) =>
          c.cardId === id ? { ...c, inspected: true } : c,
        ),
      };
      app.cardInspectionRevision++;
      notify();
    }),
    cardView: (id: string) => views.get(id) ?? { seen: false, showBack: false },
    recordCardView: jest.fn(async (id: string, patch: { showBack?: boolean; seen?: boolean }) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, {
        seen: patch.seen ?? prev.seen,
        showBack: patch.showBack ?? prev.showBack,
      });
      notify();
    }),
    toggleCardSeen: jest.fn(async (id: string) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, { ...prev, seen: !prev.seen });
      notify();
    }),
    notify: jest.fn(notify),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { app, notify, opened, views };
}

async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLButtonElement).click();
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(input);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

describe('v3 Clues 接线完整联动（REQ-0685 ~ REQ-0691, REQ-0716, REQ-0725）', () => {
  beforeEach(() => {
    mockWindow = { width: 1194, height: 834 };
  });

  test('专属卡正确映射 owner（自己的与他人的），且对他人专属卡零门槛可直接点开翻面（守卫 V1）', withDom(async (container, root) => {
    const cards = [
      makeCard('mine-card', '手机解锁后', '我的私密卡', { hasBack: false, recipientRoleId: 'r1', sourceOrder: 1 }),
      makeCard('other-card', '手机解锁后', '森田的私密卡', { hasBack: false, recipientRoleId: 'r2', sourceOrder: 2 }),
    ];
    const { app } = createMockApp({ cards, initialLayout: 'grid' });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));

    const mineThumb = container.querySelector('[data-testid="clue-mine-card"]')!;
    const otherThumb = container.querySelector('[data-testid="clue-other-card"]')!;
    expect(mineThumb.getAttribute('aria-label')).toContain('你的');
    expect(otherThumb.getAttribute('aria-label')).toContain('森田的');

    // 点开他人专属卡并直接翻开，无任何拦截
    await click(otherThumb);
    expect(container.querySelector('[data-testid="clue-viewer"]')).not.toBeNull();
    await click(container.querySelector('[data-testid="clue-flip"]'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(app.recordCardView).toHaveBeenCalledWith('other-card', { showBack: true });
    expect(app.inspectCard).toHaveBeenCalledWith('other-card', 'cards');
  }));

  test('防剧透搜索：未翻开单面卡正文搜不到，翻开后立刻能搜到（t22）', withDom(async (container, root) => {
    const cards = [
      makeCard('secret-1', '案发现场', '桌底暗格', {
        hasBack: false,
        inspectedText: '凶手藏在钟楼阁楼',
      }),
    ];
    const { app } = createMockApp({ cards, initialLayout: 'fan' });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));

    // 打开找线索并搜索正文里的剧透词「钟楼阁楼」
    await click(container.querySelector('[data-testid="clues-find"]'));
    const input = container.querySelector<HTMLInputElement>('[data-testid="find-input"]')!;
    await act(async () => {
      setInputValue(input, '钟楼阁楼');
    });
    expect(container.querySelector('[data-testid="clue-secret-1"]')).toBeNull();
    expect(container.textContent).toContain('没有这样的卡');

    // 翻开并标记已看过图面后，立刻命中
    await act(async () => {
      await app.recordCardView('secret-1', { showBack: true });
      await app.inspectCard('secret-1', 'cards');
    });
    expect(container.querySelector('[data-testid="clue-secret-1"]')).not.toBeNull();
  }));

  test('收回最后一张卡时原地停留在大图，显示「主持人收回了这张」，隐藏操作但保留「谁提过它」（t23）', withDom(async (container, root) => {
    const cards = [makeCard('only-1', '案发现场', '唯一线索', { hasBack: true })];
    const { app, notify } = createMockApp({
      cards,
      initialLayout: 'fan',
      relatedMessages: [
        { id: 'talk:1', channel: 'talk', sequence: 1, text: '大家看看这张卡', createdAt: new Date() },
      ],
    });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));
    await click(container.querySelector('[data-testid="clue-only-1"]'));
    expect(container.querySelector('[data-testid="clue-viewer"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clue-more"]')).not.toBeNull();

    // 主持人收回这唯一一张卡
    await act(async () => {
      app.catalog = {
        ...app.catalog,
        cards: [{ ...cards[0]!, isAvailable: false }],
      };
      notify();
    });

    // 依然停留在 ClueViewer，展示已收回提示，隐藏常规操作，保留「谁提过它」
    expect(container.querySelector('[data-testid="clue-viewer"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clue-recalled"]')?.textContent).toBe('主持人收回了这张');
    expect(container.querySelector('[data-testid="clue-more"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-star"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-related"]')).not.toBeNull();

    // 点开「谁提过它」仍能看到原记录
    await click(container.querySelector('[data-testid="clue-related"]'));
    expect(container.textContent).toContain('大家看看这张卡');
  }));

  test('更多动作只放当前真能做的事：未建轨道/刻度不显示「放进时间线」，未绑定黑板不显示「贴到黑板」；私下发给同伴展示真实返回结果（t24）', withDom(async (container, root) => {
    const cards = [makeCard('c1', '案发现场', '血迹报告', { hasBack: true })];
    const { app } = createMockApp({ cards, initialLayout: 'fan', boardBound: false });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));
    await click(container.querySelector('[data-testid="clue-c1"]'));
    await click(container.querySelector('[data-testid="clue-more"]'));

    expect(container.querySelector('[data-testid="clue-more-ask-host"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clue-more-show-all"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clue-more-board"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-more-line"]')).toBeNull();

    // 点「问主持人」与「给大家看」
    await click(container.querySelector('[data-testid="clue-more-ask-host"]'));
    expect(app.askHostWithCard).toHaveBeenCalledWith('c1', 'talk');

    await click(container.querySelector('[data-testid="clue-more"]'));
    await click(container.querySelector('[data-testid="clue-more-show-all"]'));
    expect(app.prefillComposer).toHaveBeenCalledWith({ target: 'talk', cardId: 'c1', mentionHost: false });
    expect(app.select).toHaveBeenCalledWith('talk');

    // 私下给一个人：列表不含自己，只含同伴，发送后反馈条显示原样 message
    await click(container.querySelector('[data-testid="clue-more"]'));
    await click(container.querySelector('[data-testid="clue-more-share"]'));
    expect(container.querySelector('[data-testid="clue-share-r1"]')).toBeNull();
    expect(container.querySelector('[data-testid="clue-share-r2"]')).not.toBeNull();
    await click(container.querySelector('[data-testid="clue-share-r2"]'));
    expect(app.shareCardViaWhisper).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="clue-said"]')?.textContent).toBe('已通过私聊发给 森田');
  }));

  test('绑定黑板且时间线已有轨道与刻度时显示「贴到黑板」与「放进时间线」并真实写入（t24）', withDom(async (container, root) => {
    const timeline = new PersonalTimelineStore();
    await timeline.bind('sess-1', 'r1', 1);
    timeline.addRoleLane('r2', '森田');
    timeline.insertTick({ label: '十点二十' });

    const cards = [makeCard('c1', '案发现场', '血迹报告', { hasBack: true })];
    const { app } = createMockApp({ cards, initialLayout: 'fan', boardBound: true, timeline });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));
    await click(container.querySelector('[data-testid="clue-c1"]'));
    await click(container.querySelector('[data-testid="clue-more"]'));

    expect(container.querySelector('[data-testid="clue-more-board"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clue-more-line"]')).not.toBeNull();

    await click(container.querySelector('[data-testid="clue-more-board"]'));
    expect(app.personalBoard.pasteCard).toHaveBeenCalledWith(
      expect.objectContaining({ cardId: 'c1', sourceLabel: '案发现场', sourceRoleId: 'r1' }),
    );
    expect(container.querySelector('[data-testid="clues-tip"]')?.textContent).toBe('已贴到我的黑板');

    await click(container.querySelector('[data-testid="clue-more"]'));
    await click(container.querySelector('[data-testid="clue-more-line"]'));
    expect(timeline.getSnapshot().events.some((e) => e.cardId === 'c1')).toBe(true);
    expect(container.querySelector('[data-testid="clues-tip"]')?.textContent).toBe('已放进我的时间线');
  }));

  test('谁提过它合并公聊/私聊与笔记并过滤空白黑板卡条目；onNote 保存成功清空输入框，失败保留草稿（t25）', withDom(async (container, root) => {
    const cards = [makeCard('c1', '案发现场', '怀表', { hasBack: true })];
    const { app } = createMockApp({
      cards,
      initialLayout: 'fan',
      relatedMessages: [
        { id: 'talk:5', channel: 'talk', sequence: 5, text: '怀表停在三点', createdAt: new Date() },
        { id: 'whisper:2', channel: 'whisper', sequence: 2, text: '我私下怀疑森田', createdAt: new Date() },
      ],
      noteSaveSucceeds: true,
    });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));
    await click(container.querySelector('[data-testid="clue-c1"]'));
    await click(container.querySelector('[data-testid="clue-related"]'));

    // 公聊和私聊记录都能点击跳回原消息，且不显示 kind==='card' 的空白条目
    expect(container.querySelector('[data-testid="record-note:board-card-1"]')).toBeNull();
    await click(container.querySelector('[data-testid="record-talk:5"]'));
    expect(app.jumpToMessage).toHaveBeenCalledWith('talk', 5);
    await click(container.querySelector('[data-testid="record-whisper:2"]'));
    expect(app.jumpToMessage).toHaveBeenCalledWith('whisper', 2);

    // 写批注保存成功时清空输入框并立即展示
    const noteInput = container.querySelector<HTMLInputElement>('[data-testid="clue-note"]')!;
    await act(async () => {
      setInputValue(noteInput, '表盖内侧有刻字');
    });
    await click(container.querySelector('[data-testid="clue-note-save"]'));
    expect(app.readerNotes.addCardNote).toHaveBeenCalledWith('c1', '表盖内侧有刻字', {
      phaseTitle: '第一轮搜证',
      roleId: 'r1',
    });
    expect(noteInput.value).toBe('');
    expect(container.textContent).toContain('表盖内侧有刻字');

    // 保存失败时返回 false，输入框保留草稿不清空
    app.readerNotes.addCardNote.mockReturnValueOnce(null);
    await act(async () => {
      setInputValue(noteInput, '未保存草稿');
    });
    await click(container.querySelector('[data-testid="clue-note-save"]'));
    expect(noteInput.value).toBe('未保存草稿');
  }));

  test('换剧本横向宽卡与竖屏布局：按真实宽高比展示且每组全部专属卡按人分段、自己的排最前（t20v, t55）', withDom(async (container, root) => {
    mockWindow = { width: 820, height: 1180 };
    const wideCards = [
      makeCard('w1', '记忆', '记忆1', { hasBack: true, frontWidth: 1516, frontHeight: 1000, recipientRoleId: 'r2', sourceOrder: 1 }),
      makeCard('w2', '记忆', '记忆2', { hasBack: true, frontWidth: 1516, frontHeight: 1000, recipientRoleId: 'r2', sourceOrder: 2 }),
      makeCard('w3', '记忆', '记忆3', { hasBack: true, frontWidth: 1516, frontHeight: 1000, recipientRoleId: 'r1', sourceOrder: 3 }),
      makeCard('w4', '记忆', '记忆4', { hasBack: true, frontWidth: 1516, frontHeight: 1000, recipientRoleId: 'r1', sourceOrder: 4 }),
    ];
    const { app } = createMockApp({ cards: wideCards, initialLayout: 'grid' });
    mockApp = app;

    await act(async () => root.render(<CardsScreen />));

    // 按人分段，自己的排在最前
    const sections = Array.from(container.querySelectorAll('[data-testid^="spread-"]'));
    expect(sections.map((el) => el.getAttribute('data-testid'))).toEqual(['spread-记忆|r1', 'spread-记忆|r2']);

    // 横向宽卡在按钮样式上保持宽大于高
    const firstCard = container.querySelector('[data-testid="clue-w3"]')!;
    const style = JSON.parse(firstCard.getAttribute('data-style') ?? '{}');
    expect(style.width).toBeGreaterThan(style.height);
  }));
});
