import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { CardStage, CardTiming } from '../src/screens/CardStage';
import { timing } from '../src/theme/designEasing';
const cardStageMotion = {
  arrival: timing('common.actRise'),
  flip: timing('common.spring380'),
  reset: timing('common.settle320'),
};
function CardsScreen() {
  return <CardTiming.Provider value={cardStageMotion}><CardStage /></CardTiming.Provider>;
}
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
import { FullscreenCardViewer } from '../src/components/FullscreenCardViewer';
import '../src/components/ClueSeenMark';
// 只为让 check.ps1 在改到这些组件时选中本文件。
import '../src/components/NightFilterImage';
import type { ClueCard } from '../src/data/models';

let mockApp: any;
let mockReduced=true;
const mockSensor=jest.fn();
const mockBack = new Map<number, () => boolean>();
let mockWindow = { width: 1180, height: 820 };
let mockCapturedGlassProps: Array<{
  overrideGlassStyle?: string;
  surfaceRole?: string;
  childrenText?: string;
}> = [];
const mockScrollToCalls: Array<{ y?: number; x?: number; animated?: boolean }> = [];
const mockGestureHandlers: Array<{
  kind: string;
  taps?: number;
  onStart?: (e?: any) => void;
  onTouchesDown?: (e:any) => void;
  onUpdate?: (e: any) => void;
  onEnd?: (e: any, success?: boolean) => void;
  onFinalize?: (e?: any, success?: boolean) => void;
}> = [];
const mockSharedValues: Array<{ value: any }> = [];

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
jest.mock('expo-image', () => ({
  Image: () => null,
}));
jest.mock('../src/utils/sfx', () => ({
  playSfx: jest.fn(),
}));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => 'grid'),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: jest.fn((_app: unknown, cardId: string, side: string) => ({
    kind: 'fake',
    fakeKey: `thumb_${cardId}_${side}`,
  })),
  cardImageSource: jest.fn((_app: unknown, cardId: string, side: string) => ({
    kind: 'fake',
    fakeKey: `full_${cardId}_${side}`,
  })),
  isCardFaceVisible: (card: { hasBack: boolean }, showBack: boolean) =>
    card.hasBack || showBack,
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
      React.useEffect(() => { if (source?.uri) onDisplayRef.current?.(); }, [source?.uri]);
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
jest.mock('../src/components/DesignOverlayLayers', () => ({
  DesignGlowLayer: () => null,
  DesignSweepLayer: () => null,
}));
jest.mock('../src/components/GlassSurface', () => {
  const React = require('react');
  return {
    GlassSurface: ({
      children,
      overrideGlassStyle,
      surfaceRole,
    }: {
      children?: React.ReactNode;
      overrideGlassStyle?: string;
      surfaceRole?: string;
    }) => {
      mockCapturedGlassProps.push({ overrideGlassStyle, surfaceRole });
      return React.createElement(
        'div',
        {
          'data-testid': 'glass-surface',
          'data-override-glass': overrideGlassStyle ?? '',
          'data-surface-role': surfaceRole ?? 'chrome',
        },
        children,
      );
    },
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
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => null,
  designRuleFor: () => null,
  designTransition: () => null,
}));
jest.mock('../src/theme/cssMotion', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    MotionView: View,
    MotionText: Text,
    MotionPressable: Pressable,
    designPalette: () => ({}),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 20, left: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const obj: Record<string, any> = { kind };
    const methods = [
      'onStart', 'onUpdate', 'onEnd', 'onBegin', 'onFinalize',
      'onTouchesDown', 'maxDuration', 'maxDistance', 'minDuration',
      'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'minDistance', 'maxPointers', 'numberOfTaps',
    ];
    for (const m of methods) {
      obj[m] = (fn: unknown) => {
        if (m === 'onTouchesDown' || m === 'onStart' || m === 'onUpdate' || m === 'onEnd' || m === 'onFinalize') {
          obj[m] = fn;
        }
        if (m === 'numberOfTaps') obj.taps = fn;
        return obj;
      };
    }
    mockGestureHandlers.push(obj as any);
    return obj;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pinch: () => chain('Pinch'),
      Pan: () => chain('Pan'),
      LongPress: () => chain('LongPress'),
      Tap: () => chain('Tap'),
      Simultaneous: (...args: unknown[]) => args,
      Exclusive: (...args: unknown[]) => args,
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = React.forwardRef((props: any, _ref: any) =>
    React.createElement(
      'div',
      {
        'data-animated-view': '1',
        'data-pointer-events': props.pointerEvents ?? '',
        'data-style': JSON.stringify(props.style ?? null),
      },
      props.children,
    ),
  );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    SensorType: { GRAVITY: 3 },
    useAnimatedSensor: () => { mockSensor();return {sensor:{value:{x:0,y:0,z:9.8}}}; },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => any) => fn,
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    ReduceMotion: { Never: 'never', Always: 'always', System: 'system' },
    useAnimatedProps: () => ({}),
    cancelAnimation: jest.fn(),
    withDelay: (_d: number, v: unknown) => v,
    useSharedValue: (v: any) => {
      const ref = React.useRef(null as { value: any } | null);
      if (!ref.current) {
        ref.current = { value: v };
        mockSharedValues.push(ref.current);
      }
      return ref.current;
    },
    useAnimatedReaction: (prepare: () => unknown, react: (value: unknown, old: unknown) => void) => {
      const last = React.useRef(null);
      React.useEffect(() => {
        const now = prepare();
        if (now !== last.current) react(now, last.current);
        last.current = now;
      });
    },
    useAnimatedStyle: (updater: () => any) => {
      try {
        return updater();
      } catch {
        return {};
      }
    },
    withTiming: (v: number, _cfg?: unknown, cb?: (f: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return v;
    },
    withSpring: (v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
    if (typeof style === 'object') return style as Record<string, unknown>;
    return {};
  };
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      hairlineWidth: 1,
      flatten,
    },
    useWindowDimensions: () => mockWindow,
    View: React.forwardRef((props: any, ref: any) => {
      const laidOutRef = React.useRef(false);
      React.useImperativeHandle(ref, () => ({
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(24, 180, 220, 148),
      }));
      const onLayout = props.onLayout;
      React.useEffect(() => {
        if (!laidOutRef.current && typeof onLayout === 'function') {
          laidOutRef.current = true;
          onLayout({
            nativeEvent: { layout: { x: 0, y: 0, width: mockWindow.width, height: mockWindow.height } },
          });
        }
      }, [onLayout]);
      return React.createElement(
        'div',
        {
          'data-testid': props.testID,
          role: props.accessibilityRole,
          'aria-label': props.accessibilityLabel,
          'data-pointer-events': props.pointerEvents ?? '',
          'data-collapsable': props.collapsable === false ? 'false' : undefined,
          'data-style': JSON.stringify(flatten(props.style)),
          'data-onlayout': props.onLayout
            ? (() => {
                props.onLayout.__trigger = (layout: { x?: number; y?: number; width?: number; height?: number }) =>
                  props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 1000, height: 600, ...layout } } });
                return '1';
              })()
            : undefined,
        },
        props.children,
      );
    }),
    Text: ({ children, ...rest }: { children?: React.ReactNode; [key: string]: unknown }) =>
      React.createElement('span', { 'data-testid': rest.testID as string | undefined }, children),
    TextInput: ({ value, onChangeText, placeholder, testID }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value,
        placeholder,
        onInput: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
      }),
    Modal: ({ children }: { children?: React.ReactNode }) => React.createElement('div', { 'data-modal': '1' }, children),
    Image: () => null,
    ScrollView: React.forwardRef(({ children, testID, contentContainerStyle }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        scrollTo: (opts: { x?: number; y?: number; animated?: boolean }) => mockScrollToCalls.push(opts),
      }));
      return React.createElement(
        'div',
        {
          'data-testid': testID ?? 'scroll-view',
          'data-content-style': JSON.stringify(flatten(contentContainerStyle)),
        },
        children,
      );
    }),
    Pressable: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(48, 220, 210, 140),
      }));
      return React.createElement(
        'button',
        {
          onClick: props.onPress,
          disabled: props.disabled,
          role: props.accessibilityRole,
          'data-width': flatten(props.style).width,
          'data-transform': JSON.stringify(flatten(props.style).transform),
          'aria-label': props.accessibilityLabel,
          'aria-selected': props.accessibilityState?.selected,
          'aria-expanded': props.accessibilityState?.expanded,
          'aria-disabled': props.accessibilityState?.disabled,
          'data-testid': props.testID,
        },
        props.children,
      );
    }),
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
  };
});

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(
  fn: (
    container: HTMLElement,
    root: { render: (el: React.ReactNode) => void; unmount: () => void },
  ) => Promise<void>,
) {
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
      mockApp = undefined;
      mockReduced=true;
      mockWindow = { width: 1180, height: 820 };
      mockCapturedGlassProps = [];
      mockScrollToCalls.length = 0;
      mockGestureHandlers.length = 0;
      mockSharedValues.length = 0;
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

function makeCard(cardId: string, groupName: string, displayName: string, overrides: Partial<ClueCard> = {}): ClueCard {
  return {
    cardId,
    groupName,
    sourceOrder: 1,
    displayName,
    isAvailable: true,
    hasBack: true,
    frontWidth: 1500,
    frontHeight: 1000,
    ...overrides,
  } as ClueCard;
}

function makeApp(cards: ClueCard[], initialLayout: 'grid' | 'wall' = 'grid') {
  const opened = new Set(cards.filter(card => card.inspected).map(card => card.cardId));
  const views = new Map<string, { seen: boolean; showBack: boolean }>();
  for (const c of cards) views.set(c.cardId, { seen: false, showBack: false });
  const { getPref } = require('../src/data/storage');
  (getPref as jest.Mock).mockResolvedValue(initialLayout);

  const listeners = new Set<() => void>();
  const app = {
    catalog: { cards, roles: [] },
    night: 'off',
    glassStyle: 'clear',
    online: true,
    networkImageVersion: '1',
    showDemoMode: false,
    pendingFocusCardId: null as string | null,
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    hasInspectedCard: (id: string) => opened.has(id),
    cardInspectionRevision: 0,
    inspectCard: jest.fn(async (id: string) => {
      if (opened.has(id)) return;
      opened.add(id);
      app.cardInspectionRevision++;
      for (const fn of listeners) fn();
    }),
    cardView: (id: string) => views.get(id) ?? { seen: false, showBack: false },
    recordCardView: jest.fn(async (id: string, patch: { showBack?: boolean; seen?: boolean }) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, {
        seen: patch.seen ?? prev.seen,
        showBack: patch.showBack ?? prev.showBack,
      });
      for (const fn of listeners) fn();
    }),
    toggleCardSeen: jest.fn(async (id: string) => {
      const prev = views.get(id) ?? { seen: false, showBack: false };
      views.set(id, { ...prev, seen: !prev.seen });
      for (const fn of listeners) fn();
    }),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { app, views };
}

describe('线索页与看图器回归（FocusLayer / FullscreenCardViewer / 分组网格 / 分类玻璃菜单）', () => {
  test('优先级1-源码契约：useAnimatedStyle 不内嵌 pointerEvents，手势宿主包裹原生 View 且卡面不再反光或二次脉冲', () => {
    const cardsSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/screens/CardStage.tsx'),
      'utf8',
    );
    const viewerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/FullscreenCardViewer.tsx'),
      'utf8',
    );

    const rowStyleMatch = cardsSrc.match(/const rowStyle = useAnimatedStyle\([\s\S]*?\)\);/);
    expect(rowStyleMatch).not.toBeNull();
    expect(rowStyleMatch![0]).not.toContain('pointerEvents');

    const closeStyleMatch = viewerSrc.match(/const closeStyle = useAnimatedStyle\([\s\S]*?\)\);/);
    expect(closeStyleMatch).not.toBeNull();
    expect(closeStyleMatch![0]).not.toContain('pointerEvents');

    expect(cardsSrc).toContain('<GestureDetector gesture={focusGesture}>');
    expect(cardsSrc).toContain('collapsable={false}');
    expect(cardsSrc).not.toContain('t5pulse');
    expect(cardsSrc).not.toContain('LinearGradient');
  });

  test('C1 优先级1-网格点击 FocusLayer：打开、翻面、单面保密、放大禁用操作栏、横滑切卡、已看过、关闭与再次打开均正常工作', withDom(async (container, root) => {
    const cards = [
      makeCard('c1', '第一轮尸体线索', '线索一', { hasBack: true }),
      makeCard('c2', '第一轮尸体线索', '单面秘密卡', { hasBack: false }),
      makeCard('c3', '第二轮环境线索', '线索三', { hasBack: true }),
    ];
    const { app, views } = makeApp(cards, 'grid');
    mockApp = app;

    await act(async () => {
      root.render(<CardsScreen />);
    });
    await act(async () => {});

    // 单击第一张网格卡片打开 FocusLayer
    const cell1 = container.querySelector<HTMLButtonElement>('button[aria-label="第一轮尸体线索 线索一，未读"]')!;
    expect(cell1).not.toBeNull();
    await act(async () => cell1.click());
    await act(async () => {});

    expect(container.textContent).toContain('1 / 3');
    expect(cell1.getAttribute('data-transform')).toBe(JSON.stringify([{ translateY: -4 }]));
    expect(app.toggleImmersive).toHaveBeenCalledWith(true);

    // 点中央翻面按钮，记录正反面切换
    const flipBtn = container.querySelector<HTMLButtonElement>('button[aria-label="翻面"]')!;
    await act(async () => flipBtn.click());
    expect(app.recordCardView).toHaveBeenCalledWith('c1', { showBack: true });

    // 标为已看过
    const seenBtn = container.querySelector<HTMLButtonElement>('button[aria-label="标为已看过"]')!;
    await act(async () => seenBtn.click());
    expect(app.toggleCardSeen).toHaveBeenCalledWith('c1');

    // FocusLayer 双指放大 > 1.05 时禁用底栏 pointerEvents，缩回 <= 1.02 恢复
    const focusPinch = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Pinch')!;
    await act(async () => {
      focusPinch.onUpdate?.({ scale: 1.8 });
    });
    const zoomDisabledRow = container.querySelector('[data-pointer-events="none"][data-animated-view="1"]');
    expect(zoomDisabledRow).not.toBeNull();
    await act(async () => {
      focusPinch.onUpdate?.({ scale: 1 });
      focusPinch.onEnd?.({});
    });

    // 左滑切换到第 2 张（单面卡：未翻面时显示 SingleSideCardCover）
    const focusPan = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Pan')!;
    await act(async () => {
      focusPan.onEnd?.({ translationX: -500, velocityX: -800 });
    });
    await act(async () => {});
    expect(container.textContent).toContain('2 / 3');
    expect(cell1.getAttribute('data-transform')).toBe(JSON.stringify([{ translateY: 0 }]));
    expect(container.querySelector('[data-testid="single-cover-c2"]')).not.toBeNull();

    // 点卡片外空白关闭 FocusLayer，随后能再次点开第 3 张卡片
    const focusTap = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Tap')!;
    await act(async () => {
      focusTap.onEnd?.({ x: 5, y: 5 }, true);
    });
    await act(async () => {});
    expect(container.textContent).not.toContain('2 / 3');
    expect(views.get('c1')?.showBack).toBe(true);

    const cell3 = container.querySelector<HTMLButtonElement>('button[aria-label="第二轮环境线索 线索三，未读"]')!;
    await act(async () => cell3.click());
    await act(async () => {});
    expect(container.textContent).toContain('3 / 3');
  }));

  test('C1 优先级1-轮播点击 FullscreenCardViewer：支持单面卡翻面切换、缩放、关闭后再次打开不卡死', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      const cards = [makeCard('solo', '深入线索', '单面卡', { hasBack: false })];
      const { app } = makeApp(cards, 'wall');
      mockApp = app;

      const onClose = jest.fn();
      await act(async () => {
        root.render(<FullscreenCardViewer card={cards[0]} onClose={onClose} />);
      });

      // 未翻面前显示单面保密封面
      expect(container.querySelector('[data-testid="single-cover-solo"]')).not.toBeNull();

      // 缩放后 topBar/bottomBar pointerEvents 切为 none，再点缩回恢复
      const pinch = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Pinch')!;
      await act(async () => {
        pinch.onUpdate?.({ scale: 1.5 });
      });
      const disabledBars = container.querySelectorAll('[data-pointer-events="none"][data-animated-view="1"]');
      expect(disabledBars.length).toBeGreaterThanOrEqual(2);

      const tap = [...mockGestureHandlers].reverse().find((g) => g.kind === 'Tap' && !g.taps)!;
      await act(async () => {
        tap.onEnd?.({ x: 10, y: 10 }, true); // 放大状态下点击先复位缩放，不误关
      });
      expect(onClose).not.toHaveBeenCalled();

      // 点击卡片内部，先揭开单面保密卡；再次点卡面真正翻回背面封面并写回状态，1500ms 后不自动弹回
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
      expect(container.querySelector('[data-testid="night-image"]')).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(container.querySelector('[data-testid="single-cover-solo"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="night-image"]')).toBeNull();
      // 再点一次恢复正面
      await act(async () => {
        tap.onEnd?.({ x: 590, y: 410 }, true);
      });
      expect(app.recordCardView).toHaveBeenLastCalledWith('solo', { showBack: true });
      expect(container.querySelector('[data-testid="night-image"]')).not.toBeNull();

      // 点击空白关闭
      await act(async () => {
        tap.onEnd?.({ x: 8, y: 8 }, true);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  }));

  test('C3 优先级2与3-分组网格分区、搜索/分类筛选、隐藏不可用卡、切回轮播与分类菜单非实色玻璃', withDom(async (container, root) => {
    const cards = [
      makeCard('s1-1', '深入线索', '线索甲'),
      makeCard('s1-2', '深入线索', '线索乙'),
      makeCard('s2-1', '书房', '日记碎片'),
      makeCard('s2-hidden', '书房', '隐藏卡', { isAvailable: false }),
      makeCard('s3-hidden', '未开放组', '未发放卡', { isAvailable: false }),
    ];
    const { app } = makeApp(cards, 'grid');
    mockApp = app;

    await act(async () => {
      root.render(<CardsScreen />);
    });
    await act(async () => {});

    // 只显示有可用卡的分组标题与可见数量，绝不泄露不可用卡片与纯暂停分组
    const sec1Header = container.querySelector('[data-testid="cards-grid-section-header-深入线索"]');
    const sec2Header = container.querySelector('[data-testid="cards-grid-section-header-书房"]');
    expect(sec1Header?.textContent).toContain('深入线索');
    expect(sec1Header?.textContent).toContain('2 张');
    expect(sec2Header?.textContent).toContain('书房');
    expect(sec2Header?.textContent).toContain('1 张');
    expect(container.querySelector('[data-testid="cards-grid-section-未开放组"]')).toBeNull();
    expect(container.textContent).not.toContain('隐藏卡');

    // 打开分类下拉菜单：去掉 overrideGlassStyle="solid"，使用 modal 角色玻璃且可点选
    mockCapturedGlassProps = [];
    const groupsBtn = container.querySelector<HTMLButtonElement>('[data-testid="cards-groups"]')!;
    await act(async () => groupsBtn.click());

    const modalGlasses = mockCapturedGlassProps.filter((g) => g.surfaceRole === 'modal');
    expect(modalGlasses.length).toBeGreaterThanOrEqual(1);
    for (const g of modalGlasses) {
      expect(g.overrideGlassStyle).toBeUndefined();
    }
    const pausedOpt = container.querySelector<HTMLButtonElement>('[data-testid="cards-filter-未开放组"]')!;
    expect(pausedOpt.disabled).toBe(true);
    expect(pausedOpt.textContent).toContain('暂停');

    // 选择单组“书房”后仅显示“书房”分区且定位到该组卡
    const studyOpt = container.querySelector<HTMLButtonElement>('[data-testid="cards-filter-书房"]')!;
    await act(async () => studyOpt.click());
    expect(container.querySelector('[data-testid="cards-grid-section-深入线索"]')).toBeNull();
    expect(container.querySelector('[data-testid="cards-grid-section-header-书房"]')?.textContent).toContain('1 张');

    // 切回“全部”并用搜索过滤
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="cards-filter-ALL"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="cards-search-btn"]')!.click());
    const input = container.querySelector<HTMLInputElement>('[data-testid="cards-search-input"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '日记');
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="cards-grid-section-深入线索"]')).toBeNull();
    expect(container.querySelector('[data-testid="cards-grid-section-书房"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="cards-search-close"]')!.click());

    // 切回轮播模式仍保留可用界面与布局切换按钮状态
    const layoutBtn = container.querySelector<HTMLButtonElement>('[data-testid="cards-layout-btn"]')!;
    expect(layoutBtn.getAttribute('aria-label')).toBe('一组一幕');
    await act(async () => layoutBtn.click());
    expect(container.querySelector('[data-testid="cards-layout-btn"]')?.getAttribute('aria-label')).toBe('全部平铺');
  }));

  test('C2 已看过标记（墙/网格/场景查看层/放大页）与切换、isFresh 互斥及无障碍', withDom(async (container, root) => {
    const cards = [
      makeCard('c1', '深入线索', '线索甲'),
      makeCard('c2', '深入线索', '线索乙'),
    ];
    const { app, views } = makeApp(cards, 'wall');
    mockApp = app;

    // 1. 场景与查看层：未看时不渲染标记
    await act(async () => {
      root.render(<CardsScreen />);
    });
    await act(async () => {});

    expect(container.querySelector('[data-testid="wall-seen-mark-c1"]')).toBeNull();
    expect(container.querySelector('[data-testid="focus-seen-mark-c1"]')).toBeNull();
    expect(container.querySelector('button[aria-label="深入线索 线索甲，未读"]')).not.toBeNull();

    // 两层均保留已读反馈：场景卡下方和查看层角标
    await hit(button(container,'深入线索 线索甲，未读'));
    const wallSeenBtn = container.querySelector<HTMLButtonElement>('[data-testid="cards-focus-seen-btn"]')!;
    await act(async () => wallSeenBtn.click());
    await act(async () => {});

    const wallMark = container.querySelector('[data-testid="wall-seen-mark-c1"]');
    const focusedMark = container.querySelector('[data-testid="focus-seen-mark-c1"]');
    expect(wallMark?.textContent).toContain('已看过');
    expect(focusedMark?.textContent).toContain('已看');
    expect(wallSeenBtn.getAttribute('aria-label')).toBe('取消已看过');
    expect(container.querySelector('button[aria-label="深入线索 线索甲，已看过"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wall-seen-mark-c2"]')).toBeNull();
    expect(container.querySelector('[data-testid="focus-seen-mark-c2"]')).toBeNull();

    // 再次点击取消已看过，标记直接消失
    await act(async () => wallSeenBtn.click());
    await act(async () => {});
    expect(container.querySelector('[data-testid="wall-seen-mark-c1"]')).toBeNull();
    expect(container.querySelector('[data-testid="focus-seen-mark-c1"]')).toBeNull();

    await act(async () => gesture('Tap').onEnd!({x:1,y:1},true));
    // 2. 全部平铺：仅已看过卡渲染标记
    views.set('c1', { seen: true, showBack: false });
    const layoutBtn = container.querySelector<HTMLButtonElement>('[data-testid="cards-layout-btn"]')!;
    await act(async () => layoutBtn.click());
    await act(async () => {});

    expect(container.querySelector('[data-testid="grid-seen-mark-c1"]')?.textContent).toContain('已看过');
    expect(container.querySelector('[data-testid="grid-seen-mark-c2"]')).toBeNull();
    expect(container.querySelector('button[aria-label="深入线索 线索甲，已看过"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="深入线索 线索乙，未读"]')).not.toBeNull();

    // 3. 全屏放大页：未看时不渲染，已看时渲染，isFresh 时不渲染
    views.set('c1', { seen: false, showBack: false });
    await act(async () => {
      root.render(<FullscreenCardViewer card={cards[0]} onClose={jest.fn()} />);
    });
    expect(container.querySelector('[data-testid="viewer-seen-mark"]')).toBeNull();

    const viewerSeenBtn = container.querySelector<HTMLButtonElement>('[data-testid="viewer-seen-btn"]')!;
    await act(async () => viewerSeenBtn.click());
    await act(async () => {});
    expect(container.querySelector('[data-testid="viewer-seen-mark"]')?.textContent).toContain('已看过');

    await act(async () => {
      root.render(
        <FullscreenCardViewer card={cards[0]} freshCardIds={new Set(['c1'])} onClose={jest.fn()} />,
      );
    });
    expect(container.querySelector('[data-testid="viewer-seen-mark"]')).toBeNull();
  }));
});

// 先在旧入口运行，后续只调整按钮所在位置。直接触发的是 RN 手势回调，不是像素快照。
const button = (c: HTMLElement, label: string) =>
  c.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!;
const byId = (c: HTMLElement, id: string) => c.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!;
const gesture = (kind: string) => [...mockGestureHandlers].reverse().find(g => g.kind === kind)!;
const hit = async (node: HTMLButtonElement) => { expect(node).not.toBeNull(); await act(async () => node.click()); };
const input = async (c: HTMLElement, value: string) => {
  const box = c.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
};
const sample = () => [makeCard('a', '甲组', '资料甲'), makeCard('b', '乙组', '资料乙', {sourceOrder: 8})];
const renderCards = async (root: {render: (el: React.ReactNode) => void}, mode: 'grid'|'wall', list = sample()) => {
  const state = makeApp(list, mode);
  mockApp = state.app;
  mockBack.clear();
  jest.clearAllMocks();
  await act(async () => root.render(<CardsScreen />));
  return state;
};

test('C1 C2 并排两张独立翻面与手工标记，未揭开时单面卡无原图', withDom(async (c, root) => {
  const { app, views } = await renderCards(root, 'grid', [
    makeCard('a', '甲组', '资料甲'), makeCard('b', '乙组', '资料乙', { hasBack: false }),
    makeCard('c', '丙组', '资料丙'),
  ]);
  await hit(byId(c, 'grid-card-a'));
  await hit(button(c, '并排'));
  expect(c.textContent).toContain('再点一张并排');
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  await hit(byId(c, 'grid-card-b'));
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(true);
  expect(button(c, '换一张')).not.toBeNull();
  const shown = (id: string) => c.querySelector('[data-modal] [data-uri="fake://full_' + id + '_front"]');
  expect(shown('a')).not.toBeNull();
  expect(shown('b')).toBeNull();
  expect(app.inspectCard).not.toHaveBeenCalled();
  await hit(button(c, '第二张，翻面'));
  expect(shown('b')).not.toBeNull();
  expect(views.get('a')?.showBack).toBe(false);
  expect(app.inspectCard).toHaveBeenCalledWith('b', 'cards');
  expect(app.toggleCardSeen).not.toHaveBeenCalled();
  await hit(button(c, '第一张，标为已看过'));
  expect(views.get('a')).toEqual({ showBack: false, seen: true });
  expect(views.get('b')).toEqual({ showBack: true, seen: false });
  await hit(button(c, '第一张，取消已看过'));
  await hit(button(c, '第二张，合上卡背'));
  expect(shown('b')).toBeNull();
  await hit(button(c, '换一张'));
  await hit(byId(c, 'grid-card-c'));
  expect(shown('a')).not.toBeNull();
  expect(shown('c')).not.toBeNull();
  await hit(button(c, '不并排了'));
  expect(shown('a')).toBeNull();
  expect(c.textContent).not.toContain('再点一张并排');
  await hit(byId(c, 'grid-card-c'));
  expect(button(c, '上一张')).not.toBeNull();
}));

test('C1 V1 只从可看集合挑两张，撤权、换身份和同编号新局都清掉并排', withDom(async (c, root) => {
  const cards = sample();
  const { app } = await renderCards(root, 'grid', [cards[0]!, { ...cards[1]!, isAvailable: false }]);
  const draw = async () => act(async () => root.render(<CardsScreen />));
  await hit(byId(c, 'grid-card-a'));
  expect(button(c, '并排')).toBeNull();
  await act(async () => { mockBack.get(85)!(); });
  app.catalog.cards = cards;
  await draw();
  const pin = async () => { await hit(byId(c, 'grid-card-a')); await hit(button(c, '并排')); };
  await pin();
  await hit(byId(c, 'grid-card-a'));
  expect(button(c, '换一张')).toBeNull();
  expect(button(c, '取消并排')).not.toBeNull();
  await hit(button(c, '取消并排'));
  await pin();
  await hit(byId(c, 'grid-card-b'));
  app.catalog.cards = [...cards.slice(0, 1), { ...cards[1]!, isAvailable: false }];
  await draw();
  expect(c.querySelector('[data-modal]')).toBeNull();
  expect(button(c, '取消并排')).toBeNull();
  app.catalog.cards = cards;
  await draw();
  await pin();
  mockApp.taskIdentityEpoch = 5;
  await draw();
  expect(button(c, '取消并排')).toBeNull();
  await pin();
  await hit(byId(c, 'grid-card-b'));
  expect(button(c, '换一张')).not.toBeNull();
  app.networkImageVersion = '2';
  await draw();
  expect(c.querySelector('[data-modal]')).toBeNull();
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  expect(app.inspectCard).not.toHaveBeenCalled();
  expect(app.toggleCardSeen).not.toHaveBeenCalled();
}));

test('C1 C3 卡墙钉住首卡，换组后并排，旋转保留，缩回后点卡翻面、点空白退出', withDom(async (c, root) => {
  const { app, views } = await renderCards(root, 'wall');
  await hit(byId(c, 'scene-card-a'));
  await hit(button(c, '并排'));
  await hit(button(c, '下一组'));
  await hit(byId(c, 'scene-card-b'));
  mockWindow = { width: 580, height: 900 };
  await act(async () => root.render(<CardsScreen />));
  expect(button(c, '不并排了')).not.toBeNull();
  const tap = gesture('Tap');
  await act(async () => {
    tap.onTouchesDown?.({ numberOfTouches: 2 });
    tap.onEnd?.({}, true);
    tap.onTouchesDown?.({ numberOfTouches: 1 });
  });
  expect(app.recordCardView).not.toHaveBeenCalled();
  const pinch = gesture('Pinch');
  await act(async () => { pinch.onStart?.(); pinch.onUpdate?.({ scale: 2 }); pinch.onEnd?.({}); });
  await act(async () => gesture('Tap').onEnd?.({ x: 90, y: 120 }, true));
  expect(app.recordCardView).not.toHaveBeenCalled();
  await act(async () => gesture('Tap').onEnd?.({ x: 90, y: 120 }, true));
  expect(views.get('b')).toEqual({ showBack: true, seen: false });
  await hit(button(c, '关闭并排查看'));
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  expect(button(c, '全部平铺')).not.toBeNull();
}));

test('C1 并排切换时已卸载的触摸回调不能翻旧卡，返回退出次序正确', withDom(async (c, root) => {
  const { app } = await renderCards(root, 'grid', [...sample(), makeCard('c', '丙组', '资料丙')]);
  await hit(byId(c, 'grid-card-a'));
  await hit(button(c, '并排'));
  await hit(byId(c, 'grid-card-b'));
  const delayedTap = gesture('Tap');
  await hit(button(c, '换一张'));
  await hit(byId(c, 'grid-card-c'));
  await act(async () => delayedTap.onEnd?.({ x: 8, y: 8 }, true));
  expect(app.recordCardView).not.toHaveBeenCalled();
  await act(async () => { expect(mockBack.get(85)!()).toBe(true); });
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  await hit(byId(c, 'grid-card-a'));
  await hit(button(c, '并排'));
  await act(async () => { expect(mockBack.get(45)!()).toBe(true); });
  expect(button(c, '取消并排')).toBeNull();
}));

test('B1 点击卡面只翻面，返回结束沉浸', withDom(async (c, root) => {
  const {app,views} = await renderCards(root, 'grid');
  await hit(button(c, '甲组 资料甲，未读'));
  await act(async () => gesture('Tap').onEnd!({ x: 590, y: 410 }, true));
  expect(views.get('a')).toEqual({showBack:true, seen:false});
  expect(app.toggleCardSeen).not.toHaveBeenCalled();
  await act(async () => { expect(mockBack.get(85)!()).toBe(true); });
  expect(app.toggleImmersive).toHaveBeenLastCalledWith(false);
  expect(button(c, '甲组 资料甲，未读，背面')).not.toBeNull();
}));

test('B2 由卡墙打开，长按翻面，可纵拖关闭，查看事件只报当前卡', withDom(async (c, root) => {
  const {app,views} = await renderCards(root, 'wall');
  await hit(button(c, '甲组 资料甲，未读'));
  expect(app.inspectCard).not.toHaveBeenCalled();
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(true);
  await act(async () => gesture('LongPress').onStart!());
  expect(app.inspectCard).toHaveBeenCalledWith('a','cards');
  expect(app.inspectCard).toHaveBeenCalledTimes(1);
  expect(views.get('a')).toEqual({showBack:true, seen:false});
  const swipe = gesture('Pan');
  const drag = {translationX:0,translationY:180,velocityY:900,velocityX:0};
  await act(async () => { swipe.onStart!(); swipe.onUpdate!(drag); swipe.onEnd!(drag, false); swipe.onFinalize!(drag, false); });
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(true);
  await act(async () => { swipe.onStart!(); swipe.onUpdate!(drag); swipe.onEnd!(drag); });
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  await hit(button(c,'乙组 资料乙，未读'));
  expect(button(c,'乙组 资料乙，未读').getAttribute('aria-selected')).toBe('true');
}));

test('B3 场景滑动、目录、切回平铺后查看层针对当前卡操作', withDom(async (c, root) => {
  const {views} = await renderCards(root, 'wall');
  const pan = gesture('Pan');
  const event = {translationX:-550,velocityX:-900};
  await act(async () => { pan.onStart!(); pan.onUpdate!(event); pan.onEnd!(event); });
  await hit(button(c,'乙组 资料乙，未读'));
  await hit(button(c,'翻面'));
  expect(views.get('b')).toEqual({seen:false,showBack:true});
  await act(async () => gesture('Tap').onEnd!({x:1,y:1},true));
  await hit(byId(c,'cards-toc-甲组'));
  await hit(byId(c,'cards-layout-btn'));
  await hit(button(c,'甲组 资料甲，未读'));
  await hit(button(c,'标为已看过'));
  expect(views.get('a')).toEqual({seen:true,showBack:false});
  await hit(button(c,'翻面'));
  expect(views.get('a')).toEqual({seen:true,showBack:true});
}));

test('B4 菜单空白和安卓返回，布局双向切换保存旧键', withDom(async (c, root) => {
  await renderCards(root,'grid');
  await hit(button(c,'选择线索分类'));
  await hit(button(c,'关闭分类'));
  expect(byId(c,'cards-filter-乙组')).toBeNull();
  await hit(button(c,'选择线索分类'));
  await act(async () => { expect(mockBack.get(60)!()).toBe(true); });
  expect(byId(c,'cards-filter-乙组')).toBeNull();
  const storage = require('../src/data/storage');
  await hit(byId(c,'cards-layout-btn'));
  expect(storage.setPref).toHaveBeenLastCalledWith('localdm.cardLayout','wall');
  await hit(byId(c,'cards-layout-btn'));
  expect(storage.setPref).toHaveBeenLastCalledWith('localdm.cardLayout','grid');
}));

test('B5 搜索名称与编号，无匹配返回，收起搜索与安卓返回清空', withDom(async (c, root) => {
  await renderCards(root,'grid');
  await hit(button(c,'搜索'));
  await input(c,'8');
  expect(button(c,'甲组 资料甲，未读')).toBeNull();
  expect(button(c,'乙组 资料乙，未读')).not.toBeNull();
  await input(c,'不存在');
  expect(c.textContent).toContain('没有匹配的线索卡');
  await hit(button(c,'筛选 全部'));
  expect(button(c,'甲组 资料甲，未读')).not.toBeNull();
  await hit(button(c,'收起搜索'));
  await hit(button(c,'搜索'));
  await input(c,'资料甲');
  expect(button(c,'乙组 资料乙，未读')).toBeNull();
  await act(async () => { expect(mockBack.get(50)!()).toBe(true); });
  expect(c.querySelector('input')?.value).toBe('');
  expect(button(c,'收起搜索')).toBeNull();
  expect(button(c,'乙组 资料乙，未读')).not.toBeNull();
}));

test('B6 对话跳转到对应卡，网格捏合后同一卡横向尺寸变化', withDom(async (c, root) => {
  const {app}=await renderCards(root,'grid');
  const gridPinch = gesture('Pinch');
  app.pendingFocusCardId='b';
  await act(async () => { root.render(<CardsScreen />); });
  expect(app.clearPendingFocusCard).toHaveBeenCalled();
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(true);
  expect(c.textContent).toContain('编号 8');
  expect(app.inspectCard).not.toHaveBeenCalled();
  await act(async () => { mockBack.get(85)!(); });
  const width = () => Number(button(c,'乙组 资料乙，未读').getAttribute('data-width'));
  const before=width();
  expect(before).toBeGreaterThan(0);
  await act(async () => gridPinch.onEnd!({scale:.7}, false));
  expect(width()).toBe(before);
  await act(async () => gridPinch.onEnd!({scale:.7}));
  expect(width()).toBeLessThan(before);
}));

test('B7 空状态、到达提示与声音震动、新卡未读和提示自动消失', withDom(async (c, root) => {
  jest.useFakeTimers();
  try {
    const {app}=await renderCards(root,'grid',[]);
    expect(c.textContent).toContain('还没有线索卡');
    app.catalog.cards=sample();
    await act(async () => {root.render(<CardsScreen />);});
    await act(async () => {jest.advanceTimersByTime(10);});
    expect(c.textContent).toContain('主持人发来 2 张线索');
    expect(require('../src/utils/sfx').playSfx).toHaveBeenCalledWith('land');
    expect(require('expo-haptics').notificationAsync).toHaveBeenCalledWith('success');
    expect(button(c,'甲组 资料甲，未读')).not.toBeNull();
    await act(async () => {jest.advanceTimersByTime(3000);});
    expect(c.textContent).not.toContain('主持人发来');
  } finally { jest.useRealTimers(); }
}));

test('S1 目录、左右侧叠、快甩、回弹、过界与双指中断；减弱动态不订阅传感器',withDom(async(c,root)=>{
  const list=[...sample(),makeCard('c','丙组','资料丙'),makeCard('d','丁组','资料丁')];
  await renderCards(root,'wall',list);
  const pages=require('../src/data/pageImages');
  expect(mockSensor).not.toHaveBeenCalled();
  expect(pages.cardImageSource).not.toHaveBeenCalled();
  expect(pages.cardThumbImageSource.mock.calls.map((args:any[])=>args[1])).not.toContain('c');
  expect(byId(c,'scene-card-c')).toBeNull();
  const active=(name:string)=>expect(byId(c,'cards-toc-'+name).getAttribute('aria-selected')).toBe('true');
  const swipe=async(translationX:number,velocityX:number,interrupt=false)=>{
    const pan=gesture('Pan');
    const event={translationX,velocityX,numberOfPointers:1};
    await act(async()=>{
      pan.onStart!();pan.onUpdate!(event);
      if(interrupt)pan.onTouchesDown!({numberOfTouches:2});
      pan.onEnd!(event);pan.onFinalize!(event,true);
    });
  };
  active('甲组');
  await swipe(440,700);active('甲组');
  await swipe(-20,0);active('甲组');
  await swipe(-200,-800,true);active('甲组');
  await swipe(-20,-850);active('乙组');
  await hit(button(c,'上一组'));active('甲组');
  await hit(button(c,'下一组'));active('乙组');
  await hit(byId(c,'cards-toc-丁组'));active('丁组');
  await swipe(-480,-700);active('丁组');
  expect(byId(c,'scene-card-a')).toBeNull();
  await hit(button(c,'全部平铺'));active('丁组');
  await hit(button(c,'一组一幕'));active('丁组');
  const width=()=>Number(byId(c,'scene-card-d').getAttribute('data-width'));
  const before=width();
  await act(async()=>gesture('Pinch').onEnd!({scale:.6}));
  expect(width()).toBeLessThan(before);
  await hit(button(c,'搜索'));
  await input(c,'不存在');
  expect(c.textContent).toContain('没有匹配的线索卡');
  await hit(button(c,'筛选 全部'));active('丁组');
}));

test('S2 跨组换卡、缩放屏蔽切换、关闭回到原组，只在内容面显示时上报',withDom(async(c,root)=>{
  const {app,views}=await renderCards(root,'grid');
  await hit(button(c,'甲组 资料甲，未读'));
  expect(app.inspectCard).not.toHaveBeenCalled();
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(true);
  expect(button(c,'上一张').disabled).toBe(true);
  await act(async()=>gesture('Pinch').onUpdate!({scale:1.6}));
  expect(button(c,'下一张').disabled).toBe(true);
  await act(async()=>gesture('Pan').onEnd!({translationX:-400,velocityX:-900}));
  expect(app.inspectCard).not.toHaveBeenCalledWith('b','cards');
  await act(async()=>gesture('Tap').onEnd!({x:5,y:5},true));
  await hit(button(c,'下一张'));
  expect(button(c,'下一张').disabled).toBe(true);
  expect(app.inspectCard).not.toHaveBeenCalled();
  expect(views.get('b')).toEqual({showBack:false,seen:false});
  await hit(button(c, '翻面'));
  expect(app.inspectCard).toHaveBeenCalledWith('b','cards');
  expect(app.inspectCard).toHaveBeenCalledTimes(1);
  await act(async()=>gesture('Tap').onEnd!({x:3,y:3},true));
  expect(app.setCardViewerOpen).toHaveBeenLastCalledWith(false);
  expect(byId(c,'cards-toc-甲组').getAttribute('aria-selected')).toBe('true');
}));

test('S3 新卡不抢焦点、进度只跟真实翻开且不受手工标记或搜索影响、不可用卡不请求',withDom(async(c,root)=>{
  mockReduced=false;
  const {app,views}=await renderCards(root,'wall');
  expect(mockSensor).toHaveBeenCalled();
  await hit(byId(c,'cards-toc-乙组'));
  app.catalog.cards=[...app.catalog.cards,makeCard('x','甲组','新卡'),makeCard('z','乙组','不显示',{isAvailable:false})];
  await act(async()=>root.render(<CardsScreen/>));
  expect(byId(c,'cards-toc-乙组').getAttribute('aria-selected')).toBe('true');
  expect(byId(c,'fresh-group-甲组')).not.toBeNull();
  expect(c.textContent).not.toContain('不显示');
  expect(require('../src/data/pageImages').cardThumbImageSource.mock.calls.map((a:any[])=>a[1])).not.toContain('z');
  await hit(byId(c,'cards-toc-甲组'));
  await hit(byId(c,'scene-card-a'));
  expect(byId(c,'progress-甲组').getAttribute('aria-label')).toContain('0%');
  await hit(button(c,'翻面'));
  expect(byId(c,'progress-甲组').getAttribute('aria-label')).toContain('50%');
  await hit(button(c,'标为已看过'));
  expect(byId(c,'progress-甲组').getAttribute('aria-label')).toContain('50%');
  expect(views.get('a')).toEqual({showBack:true,seen:true});
  await act(async()=>gesture('Tap').onEnd!({x:3,y:3},true));
  await hit(button(c,'搜索'));await input(c,'资料甲');
  expect(byId(c,'progress-甲组').getAttribute('aria-label')).toContain('50%');
}));


test('检索、真实翻开与手工标记互不串用，放大期间保留原筛选', withDom(async (c, root) => {
  const { app } = await renderCards(root, 'grid', [
    makeCard('a', '第一轮物品-小甲', '02', { sourceOrder: 2 }),
    makeCard('b', '第二轮地点线索', '03', { sourceOrder: 3, inspected: true, inspectedText: '示例正文' }),
  ]);
  expect(byId(c,'cards-grid-section-header-第一轮物品-小甲').textContent).toContain('第一轮 · 物品 · 小甲');
  expect(byId(c,'grid-number-a').textContent).toBe('2');
  await hit(byId(c, 'cards-read-new'));
  expect(byId(c, 'grid-card-b')).toBeNull();
  await input(c, '小甲2');
  await hit(byId(c, 'grid-card-a'));
  await hit(button(c, '标为已看过'));
  expect(app.inspectCard).not.toHaveBeenCalled();
  await act(async () => { mockBack.get(85)!(); });
  expect(byId(c, 'grid-card-a')).not.toBeNull();
  expect(c.querySelector('input')?.value).toBe('小甲2');
  await input(c, '');
  await hit(byId(c, 'cards-read-opened'));
  expect(byId(c,'grid-card-a')).toBeNull();
  await input(c, '正文');
  expect(byId(c,'grid-card-b')).not.toBeNull();
}));
