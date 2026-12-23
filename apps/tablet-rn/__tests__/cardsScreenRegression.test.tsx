import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { CardsScreen } from '../src/screens/CardsScreen';
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import '../src/components/ClueSeenMark';
// 只为让 check.ps1 在改到这些组件时选中本文件。
import '../src/components/NightFilterImage';
import type { ClueCard } from '../src/data/models';

let mockApp: any;
let mockReduced = true;
const mockBack = new Map<number, () => boolean>();
let mockWindow = { width: 1180, height: 820 };
const mockGestureHandlers: Array<{
  kind: string;
  taps?: number;
  onStart?: (e?: any) => void;
  onTouchesDown?: (e: any) => void;
  onUpdate?: (e: any) => void;
  onEnd?: (e: any, success?: boolean) => void;
  onFinalize?: (e?: any, success?: boolean) => void;
}> = [];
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
jest.mock('expo-symbols', () => ({
  SymbolView: () => null,
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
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
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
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
jest.mock('../src/utils/sfx', () => ({
  playSfx: jest.fn(),
}));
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
  prefetchCardImages: () => () => {},
}));
jest.mock('../src/data/fakeAssets', () => ({
  resolveImageSource: (src: { kind: string; fakeKey?: string } | null) =>
    src?.kind === 'fake' ? { uri: `fake://${src.fakeKey}` } : null,
}));
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: (level: number, active: boolean, back: () => boolean) => {
    if (active) mockBack.set(level, back);
    else mockBack.delete(level);
  },
}));
jest.mock('../src/components/NightFilterImage', () => {
  const React = require('react');
  return {
    NightFilterImage: ({ source, onDisplay }: { source: { uri?: string }; onDisplay?: () => void }) => {
      const onDisplayRef = React.useRef(onDisplay);
      onDisplayRef.current = onDisplay;
      React.useEffect(() => {
        if (source?.uri) onDisplayRef.current?.();
      }, [source?.uri]);
      return React.createElement('div', { 'data-testid': 'night-image', 'data-uri': source?.uri ?? '' });
    },
  };
});
jest.mock('../src/components/AbstractClueFace', () => {
  const React = require('react');
  return {
    AbstractClueFace: ({ card, back }: { card: { cardId: string }; back?: boolean }) =>
      React.createElement('div', { 'data-testid': `abstract-face-${card.cardId}-${back ? 'back' : 'front'}` }),
  };
});
jest.mock('../src/components/SingleSideCardCover', () => {
  const React = require('react');
  return {
    SingleSideCardCover: ({ card }: { card: { cardId: string } }) =>
      React.createElement('div', { 'data-testid': `single-cover-${card.cardId}` }),
  };
});
jest.mock('../src/components/GlassSurface', () => {
  const React = require('react');
  return {
    GlassSurface: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'glass-surface' }, children),
  };
});
jest.mock('../src/components/AppIcon', () => {
  const React = require('react');
  return {
    AppIcon: ({ name }: { name: string }) => React.createElement('span', { 'data-icon': name }, name),
  };
});
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    deep: '#120609',
    panel: '#131816',
    ink: '#FFFFFF',
    ink2: '#EEEEEE',
    ink3: '#CCCCCC',
    inkFaint: 'rgba(255,255,255,0.1)',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    glassFillTop: '#333333',
    glassBorder: '#555555',
    glassHighlight: '#777777',
    line: '#444444',
    on: '#000000',
    ok: '#00AA00',
    warn: '#FFAA00',
    high: '#AA0000',
    paper: '#F5EFE2',
    paperInk: '#2C1E16',
    scrim: 'rgba(0,0,0,0.5)',
    shade: 'rgba(0,0,0,0.6)',
    isDark: true,
  }),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => mockReduced,
  safeWithDelay: (_d: number, v: unknown) => v,
  safeWithSequence: (...v: unknown[]) => v[0],
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 20, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const obj: any = { kind };
    const methods = [
      'onStart', 'onUpdate', 'onEnd', 'onBegin', 'onFinalize',
      'onTouchesDown', 'maxDuration', 'maxDistance', 'minDuration',
      'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'numberOfTaps', 'maxDelay', 'maxPointers', 'minDistance', 'enabled',
    ];
    for (const m of methods) {
      obj[m] = (fn: any) => {
        if (m === 'numberOfTaps') obj.taps = fn;
        if (typeof fn === 'function') obj[m] = fn;
        return obj;
      };
    }
    mockGestureHandlers.push(obj);
    return obj;
  };
  return {
    Gesture: {
      Pan: () => chain('Pan'),
      Pinch: () => chain('Pinch'),
      Tap: () => chain('Tap'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...gs: any[]) => ({ kind: 'Simultaneous', gs }),
      Exclusive: (...gs: any[]) => ({ kind: 'Exclusive', gs }),
      Race: (...gs: any[]) => ({ kind: 'Race', gs }),
    },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = React.forwardRef(
    ({ children, style, pointerEvents, animatedProps, testID }: any, ref: any) =>
      React.createElement(
        'div',
        {
          ref,
          'data-testid': testID,
          'data-animated-view': '1',
          'data-pointer-events': animatedProps?.pointerEvents ?? pointerEvents ?? '',
          style: typeof style === 'object' ? undefined : undefined,
        },
        children,
      ),
  );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    useSharedValue: (v: any) => React.useRef({ value: v }).current,
    useAnimatedReaction: () => {},
    useAnimatedStyle: (fn: () => any) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    useAnimatedProps: (fn: () => any) => {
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
    interpolate: (v: number, input: number[], output: number[]) => {
      if (v <= input[0]!) return output[0]!;
      if (v >= input[input.length - 1]!) return output[output.length - 1]!;
      return output[0]!;
    },
    Extrapolation: { CLAMP: 'clamp' },
    Easing: { bezier: () => (t: number) => t, linear: (t: number) => t, out: (f: any) => f, in: (f: any) => f, inOut: (f: any) => f, ease: (t: number) => t, cubic: (t: number) => t },
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (m: any) => m.ios ?? m.default },
    StyleSheet: {
      create: (s: any) => s,
      flatten: (s: any) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : (s ?? {})),
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
    Image: { resolveAssetSource: (x: any) => x },
    Keyboard: { dismiss: jest.fn(), addListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => mockWindow,
    useColorScheme: () => 'dark',
    View: React.forwardRef(({ children, testID, accessibilityLabel, accessibilityRole, pointerEvents }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(100, 100, 160, 220),
      }));
      return React.createElement(
        'div',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          'data-pointer-events': pointerEvents ?? '',
        },
        children,
      );
    }),
    Text: ({ children, testID }: any) => React.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({ children, onPress, disabled, testID, accessibilityLabel, accessibilityRole, accessibilityState }: any) =>
      React.createElement(
        'button',
        {
          type: 'button',
          disabled,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole ?? 'button',
          'aria-selected': accessibilityState?.selected,
          onClick: disabled ? undefined : onPress,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    TextInput: React.forwardRef(({ value, onChangeText, testID, accessibilityLabel, placeholder, onFocus, onBlur }: any, ref: any) =>
      React.createElement('input', {
        ref,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        placeholder,
        value: value ?? '',
        onFocus,
        onBlur,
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

function makeCard(
  cardId: string,
  groupName: string,
  displayName: string,
  extra: Partial<ClueCard> = {},
): ClueCard {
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

function makeApp(cards: ClueCard[], initialLayout: 'wall' | 'grid' = 'wall') {
  mockPrefStore['localdm.cardLayout'] = initialLayout;
  const views = new Map<string, { seen: boolean; showBack: boolean }>();
  const opened = new Set<string>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of listeners) fn();
  };
  const app: any = {
    catalog: {
      sessionId: 's1',
      generation: 1,
      mine: 'r1',
      storyTitle: '测试剧本',
      cards,
      roles: [
        { roleId: 'r1', displayName: '小野', seatImage: 'seat-1' },
        { roleId: 'r2', displayName: '森田', seatImage: 'seat-2' },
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
    clearPendingFocusCard: jest.fn(() => {
      app.pendingFocusCardId = null;
      notify();
    }),
    setCardViewerOpen: jest.fn((v: boolean) => {
      app.cardViewerOpen = v;
    }),
    toggleImmersive: jest.fn((v?: boolean) => {
      app.immersive = typeof v === 'boolean' ? v : !app.immersive;
    }),
    select: jest.fn(),
    askHostWithCard: jest.fn(),
    prefillComposer: jest.fn(),
    shareCardViaWhisper: jest.fn(async () => ({ ok: true, message: '已发送' })),
    relatedMessagesForCard: jest.fn(() => []),
    jumpToMessage: jest.fn(),
    readerNotes: {
      entriesForCard: jest.fn(() => []),
      addCardNote: jest.fn(() => null),
      subscribe: jest.fn(() => () => {}),
    },
    personalBoard: {
      isBound: false,
      pasteCard: jest.fn(() => null),
      subscribe: jest.fn(() => () => {}),
    },
    personalTimeline: {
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
  return { app, views, opened, notify };
}

async function hit(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLButtonElement).click();
  });
}

describe('线索页与看图器回归（CardsScreen v3/Clues 与 FullscreenCardViewer）', () => {
  beforeEach(() => {
    mockGestureHandlers.length = 0;
    mockBack.clear();
    mockReduced = true;
    mockWindow = { width: 1180, height: 820 };
  });

  test('优先级1-源码契约：FullscreenCardViewer useAnimatedStyle 不内嵌 pointerEvents', () => {
    const viewerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/FullscreenCardViewer.tsx'),
      'utf8',
    );
    const closeStyleMatch = viewerSrc.match(/const closeStyle = useAnimatedStyle\([\s\S]*?\)\);/);
    expect(closeStyleMatch).not.toBeNull();
    expect(closeStyleMatch![0]).not.toContain('pointerEvents');
  });

  test('C1 优先级1-轮播点击 FullscreenCardViewer：支持单面卡翻面切换、缩放、关闭后再次打开不卡死', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      const cards = [makeCard('solo', '深入线索', '单面卡', { hasBack: false })];
      const { app } = makeApp(cards, 'wall');
      mockApp = app;

      const onClose = jest.fn();
      await act(async () => {
        root.render(<FullscreenCardViewer card={cards[0]!} onClose={onClose} />);
      });

      expect(container.querySelector('[data-testid="single-cover-solo"]')).not.toBeNull();

      const pinch = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Pinch')!;
      await act(async () => {
        pinch.onUpdate?.({ scale: 1.5 });
      });
      const disabledBars = container.querySelectorAll('[data-pointer-events="none"][data-animated-view="1"]');
      expect(disabledBars.length).toBeGreaterThanOrEqual(2);

      const tap = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Tap' && !g.taps)!;
      await act(async () => {
        tap.onEnd?.({ x: 10, y: 10 }, true);
      });
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        tap.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(app.recordCardView).toHaveBeenCalledWith('solo', { showBack: true });
      expect(container.querySelector('[data-testid="night-image"]')).not.toBeNull();

      await act(async () => {
        tap.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(app.recordCardView).toHaveBeenLastCalledWith('solo', { showBack: false });
      expect(container.querySelector('[data-testid="single-cover-solo"]')).not.toBeNull();

      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(container.querySelector('[data-testid="single-cover-solo"]')).not.toBeNull();

      await act(async () => {
        tap.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(app.recordCardView).toHaveBeenLastCalledWith('solo', { showBack: true });

      await act(async () => {
        tap.onEnd?.({ x: 8, y: 8 }, true);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  }));

  test('C1 C2 C3：v3 CardsScreen 扇形/网格双向切换持久化旧键、点卡放大进出沉浸还原、翻面与标为看过同步', withDom(async (container, root) => {
    const { setPref } = require('../src/data/storage');
    setPref.mockClear();
    const cards = [
      makeCard('c1', '案发现场', '线索一', { hasBack: true, sourceOrder: 1 }),
      makeCard('c2', '案发现场', '单面秘密卡', { hasBack: false, sourceOrder: 2 }),
      makeCard('c3', '校园走访', '线索三', { hasBack: true, sourceOrder: 1 }),
    ];
    const { app } = makeApp(cards, 'wall');
    mockApp = app;

    await act(async () => {
      root.render(<CardsScreen />);
    });

    // 初始扇形模式
    expect(container.querySelector('[data-testid="clues-hand"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="clues-piles"]')).not.toBeNull();

    // 切到网格模式并持久化
    await hit(container.querySelector('[data-testid="clues-layout"]'));
    expect(container.querySelector('[data-testid="clues-spread"]')).not.toBeNull();
    expect(setPref).toHaveBeenCalledWith('localdm.cardLayout', 'grid');

    // 切回扇形模式保存旧键 'wall'
    await hit(container.querySelector('[data-testid="clues-layout"]'));
    expect(container.querySelector('[data-testid="clues-hand"]')).not.toBeNull();
    expect(setPref).toHaveBeenCalledWith('localdm.cardLayout', 'wall');

    // 点单面卡放大进入沉浸模式，此时未翻开不触发 inspectCard
    await hit(container.querySelector('[data-testid="clue-c2"]'));
    expect(container.querySelector('[data-testid="clue-viewer"]')).not.toBeNull();
    expect(app.setCardViewerOpen).toHaveBeenCalledWith(true);
    expect(app.toggleImmersive).toHaveBeenCalledWith(true);
    expect(app.inspectCard).not.toHaveBeenCalledWith('c2', 'cards');

    // 点翻开后单面卡翻面并报已看过图面
    await hit(container.querySelector('[data-testid="clue-flip"]'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(app.recordCardView).toHaveBeenCalledWith('c2', { showBack: true });
    expect(app.inspectCard).toHaveBeenCalledWith('c2', 'cards');

    // 更多菜单里标为看过触发 toggleCardSeen
    await hit(container.querySelector('[data-testid="clue-more"]'));
    await hit(container.querySelector('[data-testid="clue-more-seen"]'));
    expect(app.toggleCardSeen).toHaveBeenCalledWith('c2');

    // 关闭大图还原沉浸状态
    await hit(container.querySelector('[data-testid="clue-close"]'));
    expect(container.querySelector('[data-testid="clue-viewer"]')).toBeNull();
    expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
    expect(app.toggleImmersive).toHaveBeenLastCalledWith(false);
  }));

  test('C1 V1：并排对比两张可独立选卡、换一张与关闭，换局后状态重置', withDom(async (container, root) => {
    const cards = [
      makeCard('a', '甲组', '资料甲', { hasBack: true, sourceOrder: 1 }),
      makeCard('b', '甲组', '资料乙', { hasBack: false, sourceOrder: 2 }),
      makeCard('c', '乙组', '资料丙', { hasBack: true, sourceOrder: 1 }),
    ];
    const { app, notify } = makeApp(cards, 'grid');
    mockApp = app;

    await act(async () => {
      root.render(<CardsScreen />);
    });

    await hit(container.querySelector('[data-testid="clue-a"]'));
    await hit(container.querySelector('[data-testid="clue-compare"]'));
    expect(container.querySelector('[data-testid="clue-pinned"]')).not.toBeNull();

    // 选第二张进入并排
    await hit(container.querySelector('[data-testid="clue-b"]'));
    expect(container.querySelector('[data-testid="clue-pair"]')).not.toBeNull();

    // 换掉第二张
    await hit(container.querySelector('[data-testid="clue-swap-1"]'));
    expect(container.querySelector('[data-testid="clue-pinned"]')).not.toBeNull();
    await hit(container.querySelector('[data-testid="clue-c"]'));
    expect(container.querySelector('[data-testid="clue-pair"]')).not.toBeNull();

    // 换局重置并排状态
    await act(async () => {
      app.catalog = { ...app.catalog, generation: 2 };
      notify();
    });
    expect(container.querySelector('[data-testid="clue-pair"]')).toBeNull();
  }));
});
