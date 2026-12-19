import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  clueBookmarkPrefKey,
  loadClueBookmarks,
  resetClueBookmarkCache,
  saveClueBookmarks,
  useClueBookmarks,
} from '../src/data/clueBookmarks';
import type { ClueCard } from '../src/data/models';
import * as storage from '../src/data/storage';
import { getPref, resetMemoryKeyValueStore } from '../src/data/storage';
import { clueBookmarkScope } from '../src/screens/utils/clueBindings';
import { groupLabel, matchesClue } from '../src/utils/clueIndex';
import type { V2Clue } from '../src/v2/ClueCard';
import { CluesView, type CluesViewProps } from '../src/v2/CluesView';
import { ClueCompare, ClueZoom } from '../src/v2/ClueZoom';
import { V2Provider } from '../src/v2/theme';
import { TalkView, type TalkViewProps } from '../src/v2-pages/TalkView';

const { createRoot } = require('react-dom/client');

const capturedGestures: Array<{ kind: string; taps?: number; onEnd?: (e?: any, ok?: boolean) => void }> = [];

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const makeChain = (kind: string) => {
    const rec: { kind: string; taps?: number; onEnd?: (e?: any, ok?: boolean) => void } = { kind };
    capturedGestures.push(rec);
    const chain: Record<string, any> = {};
    for (const k of [
      'enabled', 'activeOffsetX', 'failOffsetY', 'maxPointers', 'minDistance',
      'maxDuration', 'maxDistance', 'onTouchesDown', 'onStart', 'onUpdate', 'onFinalize',
    ]) {
      chain[k] = () => chain;
    }
    chain.numberOfTaps = (n: number) => {
      rec.taps = n;
      return chain;
    };
    chain.onEnd = (fn: (e?: any, ok?: boolean) => void) => {
      rec.onEnd = fn;
      return chain;
    };
    return chain;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => makeChain('pan'),
      Pinch: () => makeChain('pinch'),
      Tap: () => makeChain('tap'),
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => {
      const ref = React.useRef(null) as { current: { value: any } | null };
      if (!ref.current) ref.current = { value: v };
      return ref.current;
    },
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
    withDecay: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, testID, onPress, disabled, accessibilityLabel, accessibilityState }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'aria-selected': accessibilityState?.selected ? 'true' : 'false',
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: React.forwardRef(({ children, testID }: { children?: React.ReactNode; testID?: string }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollToEnd: () => {}, scrollTo: () => {} };
      }
      return React.createElement('div', { 'data-testid': testID }, children);
    }),
    TextInput: React.forwardRef(({ value, onChangeText, placeholder, editable = true, testID, accessibilityLabel }: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { focus: () => {} };
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        placeholder,
        disabled: !editable,
        onInput: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
        onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      });
    }),
    ActivityIndicator: () => null,
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function makeFrame() {
  return {
    onSection: jest.fn(),
    fresh: [],
    seat: { name: '小野可可', avatar: null, admin: true },
    onSeat: jest.fn(),
    onDevices: jest.fn(),
    phase: { number: 15, name: '补充调查' },
    onPhase: jest.fn(),
    network: 'online' as const,
    onReconnect: jest.fn(),
    onSettings: jest.fn(),
  };
}

function makeV2Clue(id: string, group: string, order: number, overrides: Partial<V2Clue> = {}): V2Clue {
  return {
    id,
    group,
    order,
    ratio: 0.72,
    backRatio: 0.72,
    hasBack: false,
    showBack: true,
    opened: true,
    seen: false,
    fresh: false,
    bookmarked: false,
    ...overrides,
  };
}

function makeClueCard(id: string, groupName: string, sourceOrder: number, overrides: Partial<ClueCard> = {}): ClueCard {
  return {
    cardId: id,
    groupName,
    displayName: String(sourceOrder).padStart(2, '0'),
    sourceOrder,
    hasBack: false,
    isAvailable: true,
    ...overrides,
  };
}

beforeEach(() => {
  resetMemoryKeyValueStore();
  resetClueBookmarkCache();
  capturedGestures.length = 0;
});

describe('本座线索收藏持久化与作用域隔离', () => {
  it('按 clueBookmarkScope 持久化到 getPref/setPref，断线重连与重启可恢复，跨角色/跨局/换代/重领座位严格隔离', async () => {
    const scopeInitial = clueBookmarkScope({
      taskIdentityEpoch: 1,
      networkImageVersion: 1,
      catalog: { sessionId: 'sess-1', generation: 1, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-a',
    } as any);
    // 模拟局内断线重连（taskIdentityEpoch 与 networkImageVersion 自增）
    const scopeAfterReconnect = clueBookmarkScope({
      taskIdentityEpoch: 7,
      networkImageVersion: 4,
      catalog: { sessionId: 'sess-1', generation: 1, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-a',
    } as any);
    // 模拟应用重启后首次连接（taskIdentityEpoch 归回初始值）
    const scopeAfterRestart = clueBookmarkScope({
      taskIdentityEpoch: 0,
      networkImageVersion: 0,
      catalog: { sessionId: 'sess-1', generation: 1, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-a',
    } as any);
    expect(scopeAfterReconnect).toBe(scopeInitial);
    expect(scopeAfterRestart).toBe(scopeInitial);

    const scopeOtherRole = clueBookmarkScope({
      taskIdentityEpoch: 1,
      networkImageVersion: 1,
      catalog: { sessionId: 'sess-1', generation: 1, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-b',
    } as any);
    const scopeNextSession = clueBookmarkScope({
      taskIdentityEpoch: 1,
      networkImageVersion: 1,
      catalog: { sessionId: 'sess-2', generation: 1, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-a',
    } as any);
    const scopeNextGeneration = clueBookmarkScope({
      taskIdentityEpoch: 1,
      networkImageVersion: 1,
      catalog: { sessionId: 'sess-1', generation: 2, taskIdentity: { claimEpoch: 1 } },
      myRoleId: 'role-a',
    } as any);
    const scopeReclaimedSeat = clueBookmarkScope({
      taskIdentityEpoch: 1,
      networkImageVersion: 1,
      catalog: { sessionId: 'sess-1', generation: 1, taskIdentity: { claimEpoch: 2 } },
      myRoleId: 'role-a',
    } as any);

    await saveClueBookmarks(scopeInitial, new Set(['c1', 'c3']));
    expect(await getPref(clueBookmarkPrefKey(scopeInitial))).toBe(JSON.stringify(['c1', 'c3']));

    // 模拟断线重连后直接复用与重启后从持久化存储恢复
    expect(Array.from(await loadClueBookmarks(scopeAfterReconnect))).toEqual(['c1', 'c3']);
    resetClueBookmarkCache();
    expect(Array.from(await loadClueBookmarks(scopeAfterRestart))).toEqual(['c1', 'c3']);
    expect(Array.from(await loadClueBookmarks(scopeOtherRole))).toEqual([]);
    expect(Array.from(await loadClueBookmarks(scopeNextSession))).toEqual([]);
    expect(Array.from(await loadClueBookmarks(scopeNextGeneration))).toEqual([]);
    expect(Array.from(await loadClueBookmarks(scopeReclaimedSeat))).toEqual([]);
  });

  it('saveClueBookmarks 按 scope 串行写入，快速连续切换不会乱序覆盖持久化状态', async () => {
    const scope = '["sess-serial",1,"role-a",1]';
    const originalSetPref = storage.setPref;
    const writeStarts: string[] = [];
    let releaseFirstWrite: (() => void) | null = null;
    const spy = jest.spyOn(storage, 'setPref').mockImplementation(async (key, value) => {
      writeStarts.push(value);
      if (writeStarts.length === 1) {
        await new Promise<void>(resolve => { releaseFirstWrite = resolve; });
      }
      await originalSetPref(key, value);
    });

    try {
      const p1 = saveClueBookmarks(scope, new Set(['c1']));
      const p2 = saveClueBookmarks(scope, new Set(['c1', 'c2']));
      // 等待微任务推进，确认第一次写入挂起期间第二次 setPref 尚未发出
      await Promise.resolve();
      await Promise.resolve();
      expect(writeStarts).toEqual([JSON.stringify(['c1'])]);

      releaseFirstWrite!();
      await Promise.all([p1, p2]);
      expect(writeStarts).toEqual([JSON.stringify(['c1']), JSON.stringify(['c1', 'c2'])]);
      expect(await getPref(clueBookmarkPrefKey(scope))).toBe(JSON.stringify(['c1', 'c2']));
    } finally {
      spy.mockRestore();
    }
  });

  it('useClueBookmarks 在切换 scope 时零闪烁清空旧作用域收藏且不串局', async () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const observedRenders: Array<{ scope: string; ids: string }> = [];

    function Probe({ scope }: { scope: string }) {
      const { bookmarkedIds, toggleBookmark } = useClueBookmarks(scope);
      const ids = Array.from(bookmarkedIds).sort().join(',');
      observedRenders.push({ scope, ids });
      return (
        <div>
          <span data-testid="probe-ids">{ids}</span>
          <button data-testid="probe-toggle" onClick={() => toggleBookmark('c1')}>toggle</button>
        </div>
      );
    }

    await act(async () => { root.render(<Probe scope="scope-1" />); });
    await act(async () => {
      dom.window.document.querySelector('[data-testid="probe-toggle"]')?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    });
    expect(dom.window.document.querySelector('[data-testid="probe-ids"]')?.textContent).toBe('c1');

    observedRenders.length = 0;
    await act(async () => { root.render(<Probe scope="scope-2" />); });
    expect(dom.window.document.querySelector('[data-testid="probe-ids"]')?.textContent).toBe('');
    // 切换 scope 后的首帧渲染绝不能短暂闪现旧 scope-1 的 c1
    expect(observedRenders.filter(r => r.scope === 'scope-2').every(r => r.ids === '')).toBe(true);

    observedRenders.length = 0;
    await act(async () => { root.render(<Probe scope="scope-1" />); });
    expect(dom.window.document.querySelector('[data-testid="probe-ids"]')?.textContent).toBe('c1');
    expect(observedRenders.filter(r => r.scope === 'scope-1').every(r => r.ids === 'c1')).toBe(true);

    act(() => root.unmount());
  });
});

describe('ClueZoom 与 ClueCompare 收藏控制守卫 C1 与 C2', () => {
  it('ClueZoom 收藏按钮独立于 seen (C2) 且保留点卡翻面与点空白关闭 (C1)', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onFlip = jest.fn();
    const onToggleSeen = jest.fn();
    const onToggleBookmark = jest.fn();
    const onClose = jest.fn();
    const clue = makeV2Clue('c1', '第一轮随身物品-小甲', 1, { hasBack: true, seen: false, bookmarked: false });

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueZoom
            album={[clue]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            image={() => null}
            groupName={groupLabel}
            onFlip={onFlip}
            onToggleSeen={onToggleSeen}
            onToggleBookmark={onToggleBookmark}
            onShown={jest.fn()}
            onStep={jest.fn()}
            onClose={onClose}
          />
        </V2Provider>,
      );
    });

    // 补稿第 1 节：收藏按钮收进「更多」竖排菜单
    const moreBtn = dom.window.document.querySelector('[data-testid="card-action-more"]') as HTMLButtonElement;
    expect(moreBtn).toBeTruthy();
    act(() => { moreBtn.click(); });
    const bookmarkBtn = dom.window.document.querySelector('[data-testid="cards-focus-bookmark-btn"]') as HTMLButtonElement;
    expect(bookmarkBtn).toBeTruthy();
    act(() => { bookmarkBtn.click(); });
    expect(onToggleBookmark).toHaveBeenCalledWith('c1');
    expect(onToggleSeen).not.toHaveBeenCalled();

    // C1: 点卡中央翻面，点空白关闭（跳过双击缩放手势，取单击手势）
    const tap = [...capturedGestures].reverse().find(g => g.kind === 'tap' && g.taps !== 2);
    expect(tap?.onEnd).toBeDefined();
    act(() => { tap!.onEnd!({ x: 597, y: 389 }, true); });
    expect(onFlip).toHaveBeenCalledTimes(1);
    act(() => { tap!.onEnd!({ x: 10, y: 10 }, true); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onToggleSeen).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it('ClueCompare 每张卡的收藏按钮独立触发且不改 seen (C2)', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onToggleSeen = jest.fn();
    const onToggleBookmark = jest.fn();
    const first = makeV2Clue('c1', '第一轮随身物品-小甲', 1, { bookmarked: true });
    const second = makeV2Clue('c2', '第二轮随身物品-小乙', 2, { bookmarked: false });

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueCompare
            first={first}
            second={second}
            image={() => null}
            groupName={groupLabel}
            onFlip={jest.fn()}
            onToggleSeen={onToggleSeen}
            onToggleBookmark={onToggleBookmark}
            onShown={jest.fn()}
            onSwap={jest.fn()}
            onClose={jest.fn()}
          />
        </V2Provider>,
      );
    });

    const btn1 = dom.window.document.querySelector('[data-testid="compare-bookmark-btn-c1"]') as HTMLButtonElement;
    const btn2 = dom.window.document.querySelector('[data-testid="compare-bookmark-btn-c2"]') as HTMLButtonElement;
    expect(btn1).toBeTruthy();
    expect(btn2).toBeTruthy();
    act(() => { btn2.click(); });
    expect(onToggleBookmark).toHaveBeenCalledWith('c2');
    expect(onToggleSeen).not.toHaveBeenCalled();

    act(() => root.unmount());
  });
});

describe('CluesView 收藏与分面芯片筛选（守卫 C3 与 V1）', () => {
  const rawCards: ClueCard[] = [
    makeClueCard('c1', '第一轮随身物品-小甲', 1, { inspected: true, inspectedText: '钥匙' }),
    makeClueCard('c2', '第一轮随身物品-小乙', 2, { inspected: false }),
    makeClueCard('c3', '第二轮随身物品-小甲', 3, { inspected: true, inspectedText: '日记' }),
  ];
  const byId = new Map(rawCards.map(c => [c.cardId, c]));
  const clues: V2Clue[] = [
    makeV2Clue('c1', '第一轮随身物品-小甲', 1, { opened: true, bookmarked: true }),
    makeV2Clue('c2', '第一轮随身物品-小乙', 2, { opened: false, bookmarked: false }),
    makeV2Clue('c3', '第二轮随身物品-小甲', 3, { opened: true, bookmarked: true }),
  ];
  const groups = [
    { key: '第一轮随身物品-小甲', paused: false },
    { key: '第一轮随身物品-小乙', paused: false },
    { key: '第二轮随身物品-小甲', paused: false },
  ];

  function renderClues(overrides: Partial<CluesViewProps> = {}) {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: CluesViewProps = {
      frame: makeFrame(),
      clues,
      groups,
      groupName: groupLabel,
      image: () => null,
      matches: (cl, q) => matchesClue(byId.get(cl.id)!, q, cl.opened),
      layout: 'grid',
      onLayout: jest.fn(),
      onFlip: jest.fn(),
      onToggleSeen: jest.fn(),
      onToggleBookmark: jest.fn(),
      onShown: jest.fn(),
      onViewer: jest.fn(),
      scope: 's1',
      openId: null,
      onOpened: jest.fn(),
      toast: null,
      ...overrides,
    };
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <CluesView {...props} />
        </V2Provider>,
      );
    });
    return { dom, root, props };
  }

  it('在 grid 与 fan 模式均支持收藏、回合、人物、已读与搜索组合筛选，并支持 NoMatch 一键清空 (C3/V1)', () => {
    const { dom, root } = renderClues({ layout: 'grid' });
    // 星标徽章只出现在已收藏卡上
    expect(dom.window.document.querySelector('[data-testid="bookmark-mark-c1"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="bookmark-mark-c2"]')).toBeNull();
    // 分面栏渲染去重后的回合与人物芯片
    expect(dom.window.document.querySelector('[data-testid="cards-facet-bar"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="cards-facet-round-第一轮"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="cards-facet-round-第二轮"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="cards-facet-person-小甲"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="cards-facet-person-小乙"]')).toBeTruthy();

    // 组合：已收藏 + 第二轮 + 小甲 -> 只剩 c3
    act(() => {
      (dom.window.document.querySelector('[data-testid="cards-filter-bookmarked"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="cards-facet-round-第二轮"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="cards-facet-person-小甲"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="grid-card-c1"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="grid-card-c2"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="grid-card-c3"]')).toBeTruthy();

    // 再叠加没翻开过 -> 无匹配，点 NoMatch 一键重置恢复全部 3 张 (V1)
    act(() => {
      (dom.window.document.querySelector('[data-testid="cards-read-new"]') as HTMLButtonElement).click();
    });
    const resetBtn = dom.window.document.querySelector('[data-testid="cards-filter-ALL"]') as HTMLButtonElement;
    expect(resetBtn).toBeTruthy();
    act(() => { resetBtn.click(); });
    expect(dom.window.document.querySelector('[data-testid="grid-card-c1"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="grid-card-c2"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="grid-card-c3"]')).toBeTruthy();
    act(() => root.unmount());

    // Fan 模式同样支持收藏 + 分面筛选并自动跳到命中的组 (C3)
    const fan = renderClues({ layout: 'fan' });
    act(() => {
      (fan.dom.window.document.querySelector('[data-testid="cards-facet-round-第二轮"]') as HTMLButtonElement).click();
    });
    expect(fan.dom.window.document.querySelector('[data-testid="grid-card-c3"]')).toBeTruthy();
    expect(fan.dom.window.document.querySelector('[data-testid="grid-card-c1"]')).toBeNull();
    act(() => fan.root.unmount());
  });

  it('扁平组名剧本无回合/人物时隐藏分面芯片栏', () => {
    const flatClues = [makeV2Clue('f1', '警方卷宗', 1), makeV2Clue('f2', '深入线索', 2)];
    const { dom, root } = renderClues({
      clues: flatClues,
      groups: [{ key: '警方卷宗', paused: false }, { key: '深入线索', paused: false }],
      matches: () => true,
    });
    expect(dom.window.document.querySelector('[data-testid="cards-facet-bar"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="cards-filter-bookmarked"]')).toBeTruthy();
    act(() => root.unmount());
  });
});

describe('ChatCore 附卡抽屉搜索与分面筛选', () => {
  it('支持关键词、已收藏、回合/人物芯片筛选，且跨筛选保留已选草稿卡最多 3 张', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onAttachCardsChange = jest.fn();
    const indexCards: ClueCard[] = [
      makeClueCard('c1', '第一轮随身物品-小甲', 1, { inspected: true, inspectedText: '带血袖扣' }),
      makeClueCard('c2', '第一轮随身物品-小乙', 2, { inspected: false, inspectedText: '未翻开禁搜正文' }),
      makeClueCard('c3', '第二轮随身物品-小甲', 3, { inspected: true, inspectedText: '列车票根' }),
      makeClueCard('c4', '第二轮环境线索', 4, { inspected: true, inspectedText: '走廊脚印' }),
    ];
    const availableCards: V2Clue[] = [
      makeV2Clue('c1', '第一轮随身物品-小甲', 1, { opened: true, bookmarked: true }),
      makeV2Clue('c2', '第一轮随身物品-小乙', 2, { opened: false, bookmarked: false }),
      makeV2Clue('c3', '第二轮随身物品-小甲', 3, { opened: true, bookmarked: true }),
      makeV2Clue('c4', '第二轮环境线索', 4, { opened: true, bookmarked: false }),
    ];
    const props: TalkViewProps = {
      frame: makeFrame(),
      isAdmin: true,
      online: true,
      hostBusy: false,
      playback: 'idle',
      onTogglePlayback: jest.fn(),
      onStopPlayback: jest.fn(),
      hostAvatar: { kind: 'model', vendor: 'codex' },
      meAvatar: { kind: 'initials', name: '小野可可' },
      myRoleName: '小野可可',
      roles: [],
      messages: [],
      draft: '',
      onDraftChange: jest.fn(),
      attachedCardIds: ['c4'],
      availableCards,
      clueIndexCards: indexCards,
      clueImage: () => null,
      groupName: groupLabel,
      onAttachCardsChange,
      onSend: jest.fn(),
      voiceState: 'idle',
      onMicPress: jest.fn(),
      onRequestHint: jest.fn(),
      secret: null,
      onFlipClue: jest.fn(),
      onToggleClueSeen: jest.fn(),
      onToggleClueBookmark: jest.fn(),
      onClueShown: jest.fn(),
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <TalkView {...props} />
        </V2Provider>,
      );
    });

    // 打开更多 -> 附卡抽屉
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-more-btn"]') as HTMLButtonElement).click();
    });
    act(() => {
      (dom.window.document.querySelector('[data-testid="talk-attach-btn"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"]')).toBeTruthy();

    // 1) 点已收藏芯片：只显示 c1、c3，之前已选中的 c4 仍在草稿中
    act(() => {
      (dom.window.document.querySelector('[data-testid="clue-picker-filter-bookmarked"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c1"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c3"]')).toBeTruthy();
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c2"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c4"]')).toBeNull();

    // 选中 c1 与 c3（加上保留的 c4，共 3 张达到上限）
    act(() => {
      (dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c1"]') as HTMLButtonElement).click();
      (dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c3"]') as HTMLButtonElement).click();
    });

    // 2) 搜索未翻开卡的正文，命中为空并可一键清除筛选
    const input = dom.window.document.querySelector('[data-testid="clue-picker-search-input"]') as HTMLInputElement;
    act(() => { setInputValue(dom, input, '禁搜正文'); });
    expect(dom.window.document.querySelector('[data-testid="clue-picker-no-match"]')).toBeTruthy();
    act(() => {
      (dom.window.document.querySelector('[data-testid="clue-picker-filter-reset"]') as HTMLButtonElement).click();
    });
    expect(dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c2"]')).toBeTruthy();

    // 尝试再选 c2 不应超过 MAX_ATTACHED (3)
    act(() => {
      (dom.window.document.querySelector('[data-testid="clue-attach-sheet"] [data-testid="grid-card-c2"]') as HTMLButtonElement).click();
    });
    // 确认附上
    act(() => {
      (dom.window.document.querySelector('[data-testid="clue-picker-confirm"]') as HTMLButtonElement).click();
    });
    expect(onAttachCardsChange).toHaveBeenCalledWith(['c4', 'c1', 'c3']);

    act(() => root.unmount());
  });
});
