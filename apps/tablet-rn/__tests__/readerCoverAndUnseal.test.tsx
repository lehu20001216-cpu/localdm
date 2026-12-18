import React, { act } from 'react';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { BookView } from '../src/screens/BookView';
import { NumeralFill } from '../src/components/unseal/NumeralFill';
// 只为让 check.ps1 在改到这些组件时选中本文件。
import '../src/components/RoleCoverFace';
import '../src/components/SegmentedControl';
import '../src/screens/BookTransition';
import { APP_COLORS } from '../src/theme/appColors';
import { dur } from '../src/theme/design';
import { clearCoverPositionsForTest } from '../src/utils/readerLayout';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
const mockGestureByTestId = new Map<string, any>();
const mockStageSwipeHandlers: Array<any> = [];
const mockBookSwipeHandlers: Array<any> = [];
const mockPinchHandlers: Array<any> = [];

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: Object.assign(
      ({ source, blurRadius, style, ...rest }: any) =>
        React.createElement('img', {
          'data-source': JSON.stringify(source),
          'data-blur': blurRadius,
          'data-style': JSON.stringify(style),
          ...rest,
        }),
      { prefetch: jest.fn(async () => true) },
    ),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const handlers: Record<string, any> = { __kind: kind };
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (typeof prop === 'string' && prop.startsWith('on')) {
          return (fn: any) => {
            target[prop] = fn;
            return proxy;
          };
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureDetector: ({ gesture, children }: { gesture?: any; children?: React.ReactNode }) => {
      const testID = (children as any)?.props?.testID;
      if (testID && gesture?.__handlers) {
        mockGestureByTestId.set(testID, gesture.__handlers);
      }
      if (Array.isArray(gesture?.__simultaneous)) {
        for (const g of gesture.__simultaneous) {
          if (g?.__handlers?.__kind === 'Pan') {
            mockStageSwipeHandlers.push(g.__handlers);
            mockBookSwipeHandlers.push(g.__handlers);
          } else if (g?.__handlers?.__kind === 'Pinch') {
            mockPinchHandlers.push(g.__handlers);
          }
        }
      }
      return children ?? null;
    },
    Gesture: {
      Pan: () => chain('Pan'),
      Tap: () => chain('Tap'),
      Pinch: () => chain('Pinch'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...args: any[]) => ({ __simultaneous: args }),
      Exclusive: (...args: any[]) => ({ __exclusive: args }),
    },
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, style, testID }: any) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      createAnimatedComponent: (Comp: any) => (props: any) => {
        const animProps = typeof props.animatedProps === 'function' ? props.animatedProps() : props.animatedProps ?? {};
        return React.createElement(Comp, { ...props, ...animProps });
      },
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: number) => ({ value: v }),
    useDerivedValue: (fn: () => any) => ({ value: fn() }),
    useAnimatedProps: (fn: () => any) => fn,
    useAnimatedStyle: (fn: () => any) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    useAnimatedReaction: () => {},
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number, _cfg?: unknown, cb?: (done: boolean) => void) => {
      cb?.(true);
      return v;
    },
  };
});

jest.mock('@shopify/react-native-skia', () => {
  const React = require('react');
  return {
    Skia: {
      FontMgr: { System: () => ({ matchFamilyStyle: () => null }) },
      Font: () => ({ measureText: () => ({ width: 40, x: 0, y: -40, height: 60 }) }),
      XYWHRect: (x: number, y: number, w: number, h: number) => ({ x, y, w, h }),
    },
    Canvas: ({ children }: any) => React.createElement('div', { 'data-testid': 'skia-canvas' }, children),
    Group: ({ children }: any) => React.createElement('div', null, children),
    Text: (props: any) => React.createElement('span', { 'data-stroke-width': props.strokeWidth }, props.text),
    BlurMask: () => null,
    LinearGradient: () => null,
    vec: (x: number, y: number) => ({ x, y }),
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = () => null;
  const Svg = ({ children }: any) => React.createElement('svg', null, children);
  return { __esModule: true, default: Svg, Svg, Circle: shape, Path: shape, Rect: shape, G: shape };
});

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'ios' },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: any) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Text: ({ children, style, testID }: any) =>
      React.createElement('span', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      onPressIn,
      onPressOut,
      onLongPress,
      delayLongPress,
      disabled,
      accessibilityLabel,
      testID,
    }: any) =>
      React.createElement(
        'button',
        {
          onClick: onPress,
          onPointerDown: onPressIn,
          onPointerUp: onPressOut,
          onContextMenu: onLongPress,
          'data-delay-long-press': delayLongPress,
          disabled,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
        },
        children,
      ),
  };
});

jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: any) => {
    const React = require('react');
    return visible ? React.createElement('div', { 'data-testid': 'jump-modal' }, children) : null;
  },
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: any) => children ?? null,
}));
jest.mock('../src/components/NativePencilCanvas', () => ({
  NativePencilCanvas: ({ pageKey }: any) => {
    const React = require('react');
    return React.createElement('div', { 'data-testid': `native-canvas-${pageKey}` });
  },
}));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/unseal/kinds', () => ({ KINDS: ['meteor'], shakeAt: () => ({ x: 0, y: 0 }) }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: () => {}, playOpenSfx: () => {} }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/data/meteorPage', () => ({ getMeteorPage: async () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (app: any, kind: string, p: number) =>
    app?.api ? { kind: 'uri', uri: `http://localhost/${kind}/${p}.png` } : { kind: 'fake', fakeKey: `${kind}_${p}` },
  pageImageUri: (_app: unknown, kind: string, p: number) => `http://localhost/${kind}/${p}.png`,
  roleIntroImageSource: (app: any, _roleId: string, url: string) =>
    app?.api && app?.online ? { kind: 'uri', uri: `http://localhost${url}` } : { kind: 'unavailable' },
  prefetchAdjacentPages: () => () => {},
}));
jest.mock('../src/data/fakeAssets', () => ({
  resolveImageSource: (x: any) => (x?.kind === 'uri' ? { uri: x.uri } : x?.kind === 'fake' ? 123 : null),
}));
jest.mock('../src/data/nativeBridge', () => ({
  getNativeImageViewerModule: () => null,
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: async () => {}, preloadDrawings: async () => {} },
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    deep: '#010202',
    panel: '#131816',
    ink: '#F6EBDD',
    ink2: '#CDB9A8',
    ink3: '#9A8274',
    inkFaint: '#333',
    brass: '#D9B26F',
    brassHi: '#D9B26F',
    line: '#4A2229',
    on: '#2A1405',
    warn: '#F0A08C',
    paper: '#E8DFCF',
    paperInk: '#3B2A22',
    isDark: true,
  }),
}));

function withDom(fn: (container: HTMLElement, root: ReturnType<typeof createRoot>) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prevDocument = globalThis.document;
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  };
}

function makeApp(overrides: Record<string, unknown> = {}) {
  const app: Record<string, any> = {
    sessionId: 'sess-a',
    generation: 1,
    myRoleId: 'r1',
    taskIdentityEpoch: 1,
    myRole: { roleId: 'r1', displayName: '陈乐', publicImageUrl: '/intro/r1.png' },
    catalog: {
      storyTitle: '雨停之前',
      generation: 1,
      roles: [
        { roleId: 'r1', displayName: '陈乐', publicImageUrl: '/intro/r1.png' },
        { roleId: 'r2', displayName: '沈知微', publicImageUrl: null },
      ],
    },
    pencilSessionKey: 'sess-a_1',
    pencilRoleKey: 'r1',
    rolePageCount: 6,
    handbookPageCount: 4,
    truthPageCount: 0,
    page: 1,
    handbookPage: 1,
    truthPage: 1,
    openedPages: 0,
    online: true,
    api: { device: 'dev', secret: 'sec' },
    bookViewOpen: false,
    immersive: false,
    readerJumpOpen: false,
    readerPenOpen: false,
    readingSheetOpen: false,
    roleSheetOpen: false,
    night: 'off',
    paperTone: 'orig',
    flipMode: 'slide',
    readingLayout: 'orig',
    showDemoMode: false,
    pendingToast: null,
    readerCache: {
      fileUrl: () => null,
      dataUri: () => null,
    },
    readerNotes: {
      tool: 'off',
      clearRevision: 0,
      strokesFor: () => [],
      subscribe: () => () => {},
    },
    setPage: jest.fn((p: number) => { app.page = p; }),
    setHandbookPage: jest.fn((p: number) => { app.handbookPage = p; }),
    setTruthPage: jest.fn((p: number) => { app.truthPage = p; }),
    setBookViewOpen: jest.fn((v: boolean) => { app.bookViewOpen = v; }),
    setBookMorphProgress: jest.fn(),
    setReaderJumpOpen: jest.fn((v: boolean) => { app.readerJumpOpen = v; }),
    setReaderPenOpen: jest.fn((v: boolean) => { app.readerPenOpen = v; }),
    toggleImmersive: jest.fn(),
    setPencilToolPickerVisible: jest.fn(),
    openPage: jest.fn(() => true),
    ...overrides,
  };
  return app;
}

describe('角色封面独立可返回与未拆封透明度/模糊还原', () => {
  beforeEach(() => {
    clearCoverPositionsForTest();
    mockGestureByTestId.clear();
    mockStageSwipeHandlers.length = 0;
    mockBookSwipeHandlers.length = 0;
    mockPinchHandlers.length = 0;
  });

  test('NumeralFill 还原 (0.5-0.1*progress)*(1-reveal) 蒙版，蓄力时模糊半径固定、拆开时清晰图淡入', withDom(async (container, root) => {
    expect(dur('sK.holdUnseal') / 2).toBe(555);
    const progress = { value: 0 };
    const reveal = { value: 0 };

    await act(async () => {
      root.render(
        React.createElement(NumeralFill, {
          page: 1,
          width: 400,
          height: 560,
          source: { uri: 'http://localhost/role/1.png' },
          progress: progress as any,
          reveal: reveal as any,
        }),
      );
    });

    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(Number(img?.getAttribute('data-blur'))).toBe(30);
    const divs = Array.from(container.querySelectorAll('div'));
    const veil = divs.find((d) => {
      const s = JSON.parse(d.getAttribute('data-style') || '{}');
      return s.backgroundColor === APP_COLORS.nightDeep;
    });
    expect(JSON.parse(veil!.getAttribute('data-style')!).opacity).toBeCloseTo(0.5);
    expect(container.textContent).not.toContain('拆');
    expect(container.querySelector('[stroke-width], [data-stroke-width="2"]')).not.toBeNull();

    progress.value = 0.5;
    await act(async () => {
      root.render(
        React.createElement(NumeralFill, {
          page: 1,
          width: 400,
          height: 560,
          source: { uri: 'http://localhost/role/1.png' },
          progress: progress as any,
          reveal: reveal as any,
        }),
      );
    });
    // 逐帧改模糊半径会让 expo-image 反复重载整张图，造成卡顿
    expect(Number(container.querySelector('img')?.getAttribute('data-blur'))).toBe(30);
    const clearOpacity = () => JSON.parse(
      container.querySelectorAll('img')[1]!.parentElement!.getAttribute('data-style')!,
    ).opacity;
    expect(clearOpacity()).toBe(0);
    const veilHalf = Array.from(container.querySelectorAll('div')).find((d) => {
      const s = JSON.parse(d.getAttribute('data-style') || '{}');
      return s.backgroundColor === APP_COLORS.nightDeep;
    });
    expect(JSON.parse(veilHalf!.getAttribute('data-style')!).opacity).toBeCloseTo(0.45);
    expect(container.textContent).not.toContain('拆');
  }));

  test('R6 开局先显示独立封面，轻触或左滑到第1页且不拆封，第1页可右滑返回封面', withDom(async (container, root) => {
    mockApp = makeApp({ openedPages: 0, page: 1 });

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    // 先显示封面，不触发拆封
    const coverBtn = container.querySelector('[data-testid="reader-page-cover"]') as HTMLButtonElement;
    expect(coverBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="role-cover-face"]')).not.toBeNull();
    expect(mockApp.openPage).not.toHaveBeenCalled();

    // 轻触封面进入第 1 页（仍未拆封）
    await act(async () => {
      coverBtn.click();
    });
    expect(mockApp.openPage).not.toHaveBeenCalled();
    expect(mockApp.openedPages).toBe(0);
    expect(container.querySelector('[data-testid="reader-page-seal-1"]')).not.toBeNull();
    const preview = container.querySelector('[data-testid="reader-page-seal-1"] img[data-blur="30"]');
    expect(preview?.getAttribute('data-source')).toContain('/role/1.png');
    expect(container.querySelector('button[aria-label="当前第 1 页，共 6 页，点击跳转页码"]')).not.toBeNull();

    // 从第 1 页右滑返回封面
    const stageSwipe = mockStageSwipeHandlers[mockStageSwipeHandlers.length - 1];
    expect(stageSwipe).toBeDefined();
    await act(async () => {
      stageSwipe.onEnd({ pointerType: 0, translationX: 120, velocityX: 600 });
    });
    expect(container.querySelector('button[aria-label="当前在封面，共 6 页，点击跳转页码"]')).not.toBeNull();

    // 从封面左滑到第 1 页
    await act(async () => {
      mockStageSwipeHandlers[mockStageSwipeHandlers.length - 1].onEnd({
        pointerType: 0,
        translationX: -120,
        velocityX: -600,
      });
    });
    expect(container.querySelector('button[aria-label="当前第 1 页，共 6 页，点击跳转页码"]')).not.toBeNull();

    // 在第 1 页未拆封时继续左滑第 2 页被拦下，不会误开；点击第 2 页提示请先拆第 1 页
    await act(async () => {
      mockStageSwipeHandlers[mockStageSwipeHandlers.length - 1].onEnd({
        pointerType: 0,
        translationX: -120,
        velocityX: -600,
      });
    });
    expect(mockApp.openPage).not.toHaveBeenCalled();
    expect(mockApp.page).toBe(1);
    const seal2 = container.querySelector('[data-testid="reader-page-seal-2"]') as HTMLButtonElement;
    await act(async () => {
      seal2.click();
    });
    expect(container.textContent).toContain('先拆第 1 页');
  }));

  test('切换标签保留位置，重进且有阅读进度时直接停在原页，切换角色/局重置封面状态', withDom(async (container, root) => {
    // 1) 重进时 page=3 直接停在第 3 页
    mockApp = makeApp({ openedPages: 3, page: 3 });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('button[aria-label="当前第 3 页，共 6 页，点击跳转页码"]')).not.toBeNull();

    // 2) 切换到另一位无封面图的角色 -> 不显示封面，直接显示第 1 页
    mockApp = makeApp({
      myRoleId: 'r2',
      pencilRoleKey: 'r2',
      myRole: { roleId: 'r2', displayName: '沈知微', publicImageUrl: null },
      openedPages: 0,
      page: 1,
    });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('button[aria-label="当前第 1 页，共 6 页，点击跳转页码"]')).not.toBeNull();

    // 3) 切换到新一局有封面图且未拆封角色 -> 先显示封面
    mockApp = makeApp({
      sessionId: 'sess-b',
      myRoleId: 'r1',
      pencilRoleKey: 'r1',
      openedPages: 0,
      page: 1,
    });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('button[aria-label="当前在封面，共 6 页，点击跳转页码"]')).not.toBeNull();
  }));

  test('断网时有公开封面的角色仍优雅显示封面兜底且不崩溃', withDom(async (container, root) => {
    mockApp = makeApp({ online: false, openedPages: 0, page: 1 });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('[data-testid="role-cover-face"]')).not.toBeNull();
    expect(container.textContent).toContain('离线暂未缓存封面图');
  }));

  test('R6 BookView 书本模式支持独立封面、轻触翻到第 1 页、长按时间保留 250ms 且封面不触发拆封', withDom(async (container, root) => {
    const setPage = jest.fn((p: number) => { mockApp.page = p; });
    const setShowingCover = jest.fn();
    mockApp = makeApp({ openedPages: 0, page: 1, setPage });

    await act(async () => {
      root.render(
        React.createElement(BookView, {
          page: 1,
          pageCount: 6,
          opened: 0,
          isRole: true,
          pageKind: 'role',
          width: 1180,
          height: 820,
          setPage,
          onExit: jest.fn(),
          hasCover: true,
          showingCover: true,
          onSetShowingCover: setShowingCover,
        }),
      );
    });

    const rightPage = container.querySelector('[data-testid="book-page-right"]') as HTMLButtonElement;
    expect(rightPage.getAttribute('data-delay-long-press')).toBe('250');
    expect(container.querySelector('[data-testid="role-cover-face"]')).not.toBeNull();

    // 封面长按不会调用 openPage
    await act(async () => {
      rightPage.dispatchEvent(new (container.ownerDocument.defaultView!.MouseEvent)('contextmenu', { bubbles: true }));
    });
    expect(mockApp.openPage).not.toHaveBeenCalled();

    // 轻触封面切到正文第 1 页（退出封面）
    await act(async () => {
      rightPage.click();
    });
    expect(setShowingCover).toHaveBeenCalledWith(false);
    expect(mockApp.openPage).not.toHaveBeenCalled();

    // 正文第 1 页在 BookView 上只有大数字，没有拆封提示文字（12-12 用户定）
    await act(async () => {
      root.render(
        React.createElement(BookView, {
          page: 1,
          pageCount: 6,
          opened: 0,
          isRole: true,
          pageKind: 'role',
          width: 1180,
          height: 820,
          setPage,
          onExit: jest.fn(),
          hasCover: true,
          showingCover: false,
          onSetShowingCover: setShowingCover,
        }),
      );
    });
    const matches = (container.textContent || '').match(/长按拆封/g) || [];
    expect(matches.length).toBe(0);
  }));

  test('R1 角色本没翻开的页是盖着的，长按才翻开，只能按顺序翻下一页', withDom(async (container, root) => {
    jest.useFakeTimers();
    try {
      const openPage = jest.fn(async (p: number) => {
        if (p === mockApp.openedPages + 1) {
          mockApp.openedPages = p;
          return true;
        }
        return false;
      });
      mockApp = makeApp({ openedPages: 0, page: 1, openPage });

      await act(async () => {
        root.render(React.createElement(ReaderScreen, { mode: 'role' }));
      });

      // 轻触封面进入第 1 页（仍盖着）
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="reader-page-cover"]')!.click();
      });
      const seal1 = container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-1"]')!;
      const seal2 = container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-2"]')!;
      expect(seal1).not.toBeNull();
      expect(seal1.querySelector('img[data-blur="30"]')).not.toBeNull();

      const MouseEv = container.ownerDocument.defaultView!.MouseEvent;
      // 跳过第 1 页直接长按第 2 页：不能翻开
      await act(async () => {
        seal2.dispatchEvent(new MouseEv('pointerdown', { bubbles: true }));
        jest.advanceTimersByTime(2500);
        seal2.dispatchEvent(new MouseEv('pointerup', { bubbles: true }));
      });
      expect(openPage).not.toHaveBeenCalled();
      expect(mockApp.openedPages).toBe(0);

      // 长按第 1 页：按顺序翻开第 1 页
      await act(async () => {
        seal1.dispatchEvent(new MouseEv('pointerdown', { bubbles: true }));
        jest.advanceTimersByTime(2500);
        seal1.dispatchEvent(new MouseEv('pointerup', { bubbles: true }));
      });
      expect(openPage).toHaveBeenCalledWith(1, expect.any(Function), expect.any(Function));
      expect(mockApp.openedPages).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  }));

  test('停在最后翻开的一页时，后两张盖着的页都已备好模糊图；往回翻则不多取', withDom(async (container, root) => {
    const blurred = (p: number) => container.querySelector(`[data-testid="reader-page-seal-${p}"] img[data-blur="30"]`);
    mockApp = makeApp({ openedPages: 2, page: 2, api: { device: 'dev', secret: 'sec' } });
    await act(async () => { root.render(React.createElement(ReaderScreen, { mode: 'role' })); });
    expect(blurred(3)).not.toBeNull();
    expect(blurred(4)).not.toBeNull();
    mockApp = makeApp({ openedPages: 2, page: 1, api: { device: 'dev', secret: 'sec' } });
    await act(async () => { root.render(React.createElement(ReaderScreen, { mode: 'role' })); });
    expect(blurred(3)).toBeNull();
  }));

  test('长按满了先移到正中再请求拆封，被拒后移回原页', withDom(async (container, root) => {
    jest.useFakeTimers();
    const spring = jest.spyOn(jest.requireMock('react-native-reanimated') as any, 'withSpring');
    try {
      let reject: (() => void) | undefined;
      const openPage = jest.fn((_p: number, _ok: () => void, no: () => void) => { reject = no; return true; });
      mockApp = makeApp({ openedPages: 1, page: 1, openPage });
      await act(async () => {
        root.render(React.createElement(ReaderScreen, { mode: 'role' }));
      });
      const seal2 = container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-2"]')!;
      const MouseEv = container.ownerDocument.defaultView!.MouseEvent;
      spring.mockClear();
      await act(async () => {
        seal2.dispatchEvent(new MouseEv('pointerdown', { bubbles: true }));
        jest.advanceTimersByTime(dur('sK.holdUnseal') / 2 + 1);
      });
      expect(spring.mock.calls.map((c) => c[0])).toEqual([2]);
      expect(openPage).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(1000); });
      expect(openPage).toHaveBeenCalledTimes(1);
      await act(async () => { reject!(); });
      expect(spring.mock.calls.map((c) => c[0])).toEqual([2, 1]);
    } finally {
      spring.mockRestore();
      jest.useRealTimers();
    }
  }));

  test('R3 双指捏合从单页进入书本跨页，反向张开回到单页', withDom(async (container, root) => {
    const setBookViewOpen = jest.fn((open: boolean) => {
      mockApp.bookViewOpen = open;
    });
    mockApp = makeApp({ openedPages: 3, page: 2, bookViewOpen: false, setBookViewOpen });

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('[data-testid="book-exit-btn"]')).toBeNull();

    const enterPinch = mockPinchHandlers[mockPinchHandlers.length - 1];
    expect(enterPinch).toBeDefined();
    await act(async () => {
      enterPinch.onStart?.();
      enterPinch.onEnd?.({ pointerType: 0, scale: 0.65, velocity: -0.6 });
    });
    expect(setBookViewOpen).toHaveBeenCalledWith(true);

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('[data-testid="book-exit-btn"]')).not.toBeNull();

    const exitPinch = mockPinchHandlers[mockPinchHandlers.length - 1];
    expect(exitPinch).toBeDefined();
    await act(async () => {
      exitPinch.onStart?.();
      exitPinch.onEnd?.({ pointerType: 0, scale: 1.4, velocity: 0.6 });
    });
    expect(setBookViewOpen).toHaveBeenCalledWith(false);
  }));

  test('Tablet v2 renderFrame 拆封：离线返回 false 显示离线提示，在线拒绝显示重试提示，卸载后迟到拒绝不报错，正常确认翻到新页', withDom(async (container, root) => {
    let latestBinding: any = null;
    const renderFrame = (binding: any) => {
      latestBinding = binding;
      return React.createElement(
        'div',
        { 'data-testid': 'v2-frame' },
        binding.tip ? React.createElement('span', { 'data-testid': 'v2-toast' }, binding.tip) : null,
      );
    };

    // 1. 离线状态下 openPage 同步返回 false -> 展示离线提示
    const offlineOpenPage = jest.fn(() => false);
    mockApp = makeApp({ online: false, openedPages: 1, page: 1, openPage: offlineOpenPage });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role', renderFrame }));
    });
    await act(async () => {
      latestBinding.onUnseal(2);
    });
    expect(offlineOpenPage).toHaveBeenCalledWith(2, expect.any(Function), expect.any(Function));
    expect(container.querySelector('[data-testid="v2-toast"]')?.textContent).toContain('离线');

    // 2. 在线状态下 openPage 同步返回 false -> 展示重试提示
    const onlineFalseOpenPage = jest.fn(() => false);
    mockApp = makeApp({ online: true, openedPages: 1, page: 1, openPage: onlineFalseOpenPage });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role', renderFrame }));
    });
    await act(async () => {
      latestBinding.onUnseal(2);
    });
    expect(container.querySelector('[data-testid="v2-toast"]')?.textContent).toContain('重新长按');

    // 3. 在线状态下 openPage 异步触发 onRejected -> 展示失败重试提示
    let triggerRejected: (() => void) | undefined;
    let triggerConfirmed: (() => void) | undefined;
    const asyncOpenPage = jest.fn((_n: number, onConfirmed?: () => void, onRejected?: () => void) => {
      triggerConfirmed = onConfirmed;
      triggerRejected = onRejected;
      return true;
    });
    mockApp = makeApp({ online: true, openedPages: 1, page: 1, openPage: asyncOpenPage });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role', renderFrame }));
    });
    await act(async () => {
      latestBinding.dismiss();
    });
    expect(container.querySelector('[data-testid="v2-toast"]')).toBeNull();

    await act(async () => {
      latestBinding.onUnseal(2);
    });
    await act(async () => {
      triggerRejected?.();
    });
    expect(container.querySelector('[data-testid="v2-toast"]')?.textContent).toContain('拆封失败');

    // 4. 正常确认 -> 翻到目标页
    await act(async () => {
      latestBinding.onUnseal(2);
    });
    await act(async () => {
      mockApp.openedPages = 2;
      triggerConfirmed?.();
    });
    expect(mockApp.setPage).toHaveBeenCalledWith(2);

    // 5. 组件卸载后迟到的 onRejected 不得抛错或触发状态更新
    let lateReject: (() => void) | undefined;
    const lateOpenPage = jest.fn((_n: number, _ok?: () => void, onRejected?: () => void) => {
      lateReject = onRejected;
      return true;
    });
    mockApp = makeApp({ online: true, openedPages: 2, page: 2, openPage: lateOpenPage });
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role', renderFrame }));
    });
    await act(async () => {
      latestBinding.onUnseal(3);
    });
    await act(async () => {
      root.unmount();
    });
    expect(() => lateReject?.()).not.toThrow();
  }));
});
