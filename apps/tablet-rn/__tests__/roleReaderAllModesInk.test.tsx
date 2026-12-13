import React, { act } from 'react';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderScreen } from '../src/screens/ReaderScreen';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
const mockOpenGallery = jest.fn(async () => 0);
let mockHasNativeImageViewer = false;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

const mockComposed = new Map<string, any>();
const mockTurnCallbacks: Array<(finished: boolean) => void> = [];
const mockGestureByTestId = new Map<string, any>();

jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const chain = (kind: string) => {
    const handlers: Record<string, (...args: any[]) => unknown> = {};
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (prop === '__kind') return kind;
        if (typeof prop === 'string' && prop.startsWith('on')) {
          return (fn: (...args: any[]) => unknown) => {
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
      if (Array.isArray(gesture?.parts)) {
        const parts = gesture.parts;
        const view = parts.length === 3 ? 'fullscreen' : parts[0].__kind === 'Pan' ? 'single' : 'spread';
        mockComposed.set(view, Object.fromEntries(parts.map((part: any) => [part.__kind, part.__handlers])));
      }
      return children ?? null;
    },
    Gesture: {
      Pan: () => chain('Pan'),
      Tap: () => chain('Tap'),
      Pinch: () => chain('Pinch'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...parts: any[]) => ({ parts }),
      Exclusive: () => ({}),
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
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: number) => React.useRef({ value: v }).current,
    useAnimatedStyle: () => ({}),
    useAnimatedReaction: () => {},
    withDelay: (_d: number, v: number) => v,
    withSequence: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number, _: unknown, done?: (finished: boolean) => void) => {
      if (done && Math.abs(v) > 200) mockTurnCallbacks.push(done);
      else done?.(true);
      return v;
    },
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = ({ d }: { d?: string }) => React.createElement('path', { 'data-d': d });
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('svg', null, children);
  return { __esModule: true, default: Svg, Svg, Circle: shape, Path: shape, Rect: shape, G: box };
});

jest.mock('react-native', () => {
  const React = require('react');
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
    View: ({
      children,
      testID,
      onResponderGrant,
      onResponderMove,
      onResponderRelease,
    }: {
      children?: React.ReactNode;
      testID?: string;
      onResponderGrant?: (e: any) => void;
      onResponderMove?: (e: any) => void;
      onResponderRelease?: () => void;
    }) =>
      React.createElement(
        'div',
        {
          'data-testid': testID,
          onMouseDown: (e: MouseEvent) =>
            onResponderGrant?.({ nativeEvent: { locationX: e.clientX || 120, locationY: e.clientY || 180 } }),
          onMouseMove: (e: MouseEvent) =>
            onResponderMove?.({ nativeEvent: { locationX: e.clientX || 160, locationY: e.clientY || 220 } }),
          onMouseUp: () => onResponderRelease?.(),
        },
        children,
      ),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement(
        'button',
        {
          onClick: onPress,
          onPointerDown: onPressIn,
          onPointerUp: onPressOut,
          disabled,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
        },
        children,
      ),
  };
});

jest.mock('../src/components/AppIcon', () => ({ AppIcon: ({ name }: { name: string }) => name }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => {
    const React = require('react');
    return visible ? React.createElement('div', { 'data-testid': 'jump-modal' }, children) : null;
  },
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NightFilterImage', () => ({
  NightFilterImage: () => null,
}));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/unseal/kinds', () => ({ KINDS: ['meteor'], shakeAt: () => 0 }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: () => {}, playOpenSfx: () => {} }));
jest.mock('../src/components/unseal/NumeralFill', () => ({ NumeralFill: () => null }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/data/meteorPage', () => ({ getMeteorPage: async () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (_app: unknown, kind: string, p: number) => ({ kind: 'uri', uri: `http://localhost/${kind}/${p}.png` }),
  pageImageUri: (_app: unknown, kind: string, p: number) => `http://localhost/${kind}/${p}.png`,
  prefetchAdjacentPages: () => () => {},
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/storage', () => ({
  getAllPrefKeys: async () => [],
  getPref: async () => null,
  setPref: async () => {},
}));
jest.mock('../src/data/nativeBridge', () => ({
  getNativeImageViewerModule: () => (mockHasNativeImageViewer ? { openGallery: mockOpenGallery } : null),
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: {
    setToolPickerVisible: jest.fn(async () => {}),
    undo: jest.fn(async () => {}),
    redo: jest.fn(async () => {}),
    clearPage: jest.fn(async () => {}),
    preloadDrawings: jest.fn(async () => {}),
    resetZoom: jest.fn(async () => {}),
  },
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#1B0A0E',
    deep: '#120609',
    panel: '#2A1016',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    inkFaint: '#333',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    line: '#444',
    on: '#000',
    warn: '#f66',
    paper: '#f5efe2',
    paperInk: '#2c1e16',
    isDark: true,
  }),
}));

function withDom(
  fn: (
    container: HTMLElement,
    root: ReturnType<typeof createRoot>,
    MouseEventCtor: typeof MouseEvent,
  ) => Promise<void>,
) {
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
      await fn(container, root, dom.window.MouseEvent);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  };
}

function createReaderApp(overrides: Record<string, unknown> = {}) {
  const readerNotes = new ReaderNotes();
  readerNotes.setShowcaseInMemory(true);
  const app: Record<string, unknown> = {
    pencilSessionKey: 's1',
    pencilRoleKey: 'r1',
    rolePageCount: 6,
    handbookPageCount: 5,
    truthPageCount: 0,
    truthUnlocked: false,
    viewingTruthInHandbook: false,
    page: 2,
    handbookPage: 1,
    truthPage: 1,
    openedPages: 3,
    bookViewOpen: false,
    bookMorphProgress: 0,
    readerPenOpen: false,
    readerJumpOpen: false,
    readingSheetOpen: false,
    roleSheetOpen: false,
    immersive: false,
    scratchPanelOpen: false,
    scratchPanelFraction: 0.35,
    night: 'off',
    paperTone: 'orig',
    flipMode: 'slide',
    readingLayout: 'orig',
    online: true,
    networkImageVersion: '1',
    showDemoMode: false,
    api: null,
    pendingToast: null,
    pencilToolPickerVisible: false,
    readerNotes,
    notify: jest.fn(),
    setPage: jest.fn((p: number) => {
      app.page = p;
    }),
    setHandbookPage: jest.fn((p: number) => {
      app.handbookPage = p;
    }),
    setTruthPage: jest.fn((p: number) => {
      app.truthPage = p;
    }),
    setBookViewOpen: jest.fn((open: boolean) => {
      app.bookViewOpen = open;
    }),
    setBookMorphProgress: jest.fn((p: number) => {
      app.bookMorphProgress = p;
    }),
    setReaderPenOpen: jest.fn((open: boolean) => {
      app.readerPenOpen = open;
    }),
    setReaderJumpOpen: jest.fn((open: boolean) => {
      app.readerJumpOpen = open;
    }),
    toggleImmersive: jest.fn((v?: boolean) => {
      app.immersive = v ?? !app.immersive;
    }),
    toggleScratchPanel: jest.fn(() => {
      app.scratchPanelOpen = !app.scratchPanelOpen;
    }),
    setPencilToolPickerVisible: jest.fn((v: boolean) => {
      app.pencilToolPickerVisible = v;
    }),
    bindReaderNotes: jest.fn(async () => {}),
    ...overrides,
  };
  return app;
}

describe('角色本全模式手写批注与笔记联动', () => {
  beforeEach(() => {
    mockOpenGallery.mockClear();
    mockHasNativeImageViewer = false;
  });

  test('角色本单页 -> 全屏放大：不调用 LocalDmImageViewer，可直接落笔并打开笔记和草稿且笔迹同步', withDom(async (container, root, DomMouseEvent) => {
    mockHasNativeImageViewer = true;
    mockApp = createReaderApp({ page: 2, openedPages: 3 });

    // 先在单页模式写入第 2 页和第 1 页的笔迹
    mockApp.readerNotes.selectTool('pen');
    mockApp.readerNotes.beginStroke(2, 50, 80, 400, 560);
    mockApp.readerNotes.extendStroke(200, 300, 400, 560);
    mockApp.readerNotes.endStroke();

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    // 侧页（第 1 页）与中心页（第 2 页）均挂载在舞台上；第 2 页已有 SVG path
    expect(container.querySelectorAll('path').length).toBeGreaterThan(0);

    // 单页模式点击中心第 2 页进入全屏批注器
    const page2Btn = container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-2"]')!;
    expect(page2Btn).not.toBeNull();
    await act(async () => {
      page2Btn.click();
    });

    // 角色本进入全屏不得调用纯看图的 LocalDmImageViewer.openGallery
    expect(mockOpenGallery).not.toHaveBeenCalled();

    const fsOverlay = container.querySelector('[data-testid="fullscreen-reader-overlay"]');
    expect(fsOverlay).not.toBeNull();
    expect(container.querySelector('[data-testid="fs-page-indicator"]')?.textContent).toContain('第 2 / 3 页');
    expect(container.querySelector('[data-testid="fs-pen-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="fs-note-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="fs-draft-btn"]')).not.toBeNull();

    // 在全屏模式下打开笔记和草稿抽屉，不关闭全屏
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="fs-note-btn"]')!.click();
    });
    expect(mockApp.readerNotes.notebookVisible).toBe(true);
    expect(container.querySelector('[data-testid="fullscreen-reader-overlay"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="fs-draft-btn"]')!.click();
    });
    expect(mockApp.scratchPanelOpen).toBe(true);
    expect(mockApp.readerNotes.notebookVisible).toBe(false);
    expect(container.querySelector('[data-testid="fullscreen-reader-overlay"]')).not.toBeNull();

    // 若外部页码被注入超过 openedPages，全屏仍严格钳制到 openedPages (3)
    mockApp.page = 5;
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });
    expect(container.querySelector('[data-testid="fs-page-indicator"]')?.textContent).toContain('第 3 / 3 页');

    // 在全屏直接落笔，退出后单页模式保留该笔迹
    const inkPad = container.querySelector<HTMLElement>('[data-testid="fs-fallback-ink-pad"]')!;
    expect(inkPad).not.toBeNull();
    const inkHandler = mockGestureByTestId.get('fs-fallback-ink-pad');
    expect(inkHandler).toBeDefined();
    // 手指触摸必须 fail，不允许手指写字
    let touchFailed = false;
    await act(async () => {
      inkHandler.onTouchesDown?.({ allTouches: [{ pointerType: 0 }] }, { fail: () => { touchFailed = true; }, activate: () => {} });
    });
    expect(touchFailed).toBe(true);
    // 触控笔正常落笔
    await act(async () => {
      let activated = false;
      inkHandler.onTouchesDown?.({ allTouches: [{ pointerType: 1 }] }, { fail: () => {}, activate: () => { activated = true; } });
      expect(activated).toBe(true);
      inkHandler.onStart?.({ x: 200, y: 200 });
      inkHandler.onUpdate?.({ x: 280, y: 320 });
      inkHandler.onFinalize?.();
    });
    expect(mockApp.readerNotes.strokesFor(3).length).toBeGreaterThan(0);

    // 验证全屏撤销与重做按钮
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="fs-undo-btn"]')!.click();
    });
    expect(mockApp.readerNotes.strokesFor(3).length).toBe(0);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="fs-redo-btn"]')!.click();
    });
    expect(mockApp.readerNotes.strokesFor(3).length).toBe(1);

    // 验证全屏无障碍语义（已移除 fs-close-btn，保留无障碍关闭）
    for (const id of ['fs-undo-btn', 'fs-redo-btn', 'fs-note-btn', 'fs-draft-btn']) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
      expect(btn.getAttribute('role')).toBe('button');
      expect(btn.getAttribute('aria-label')).toBeTruthy();
    }
    expect(container.querySelector('[data-testid="fs-close-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="fullscreen-reader-overlay"]')).not.toBeNull();

    // 验证第 2、3 页笔迹数据不丢
    expect(mockApp.readerNotes.strokesFor(2).length).toBe(1);
    expect(mockApp.readerNotes.strokesFor(3).length).toBeGreaterThan(0);
  }));

  test('书本双页模式可直接落笔并打开笔记和草稿，支持左右页落笔与打开抽屉不退书本', withDom(async (container, root, DomMouseEvent) => {
    mockApp = createReaderApp({ page: 2, openedPages: 4, bookViewOpen: true });

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    expect(container.querySelector('[data-testid="book-pen-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="book-note-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="book-draft-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="book-exit-btn"]')).not.toBeNull();

    // 打开笔记与草稿抽屉不会退出书本模式
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="book-note-btn"]')!.click();
    });
    expect(mockApp.readerNotes.notebookVisible).toBe(true);
    expect(mockApp.setBookViewOpen).not.toHaveBeenCalledWith(false);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="book-draft-btn"]')!.click();
    });
    expect(mockApp.scratchPanelOpen).toBe(true);
    expect(container.querySelector('[data-testid="book-exit-btn"]')).not.toBeNull();

    // 不点工具，左右已拆封页（第 2 页、第 3 页）各自挂载手绘捕获层并精准写入对应页
    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    const leftPad = container.querySelector<HTMLElement>('[data-testid="fallback-ink-pad-2"]')!;
    const rightPad = container.querySelector<HTMLElement>('[data-testid="fallback-ink-pad-3"]')!;
    expect(leftPad).not.toBeNull();
    expect(rightPad).not.toBeNull();

    const leftHandler = mockGestureByTestId.get('fallback-ink-pad-2');
    const rightHandler = mockGestureByTestId.get('fallback-ink-pad-3');
    expect(leftHandler).toBeDefined();
    expect(rightHandler).toBeDefined();
    await act(async () => {
      leftHandler.onStart?.({ x: 90, y: 120 });
      leftHandler.onUpdate?.({ x: 160, y: 190 });
      leftHandler.onFinalize?.();
    });
    expect(mockApp.readerNotes.strokesFor(2).length).toBe(1);

    await act(async () => {
      rightHandler.onStart?.({ x: 110, y: 140 });
      rightHandler.onUpdate?.({ x: 210, y: 240 });
      rightHandler.onFinalize?.();
    });
    expect(mockApp.readerNotes.strokesFor(3).length).toBe(1);
  }));

  test('iPad 手册全屏直接落笔，不污染同页角色本', withDom(async (container, root) => {
    mockHasNativeImageViewer = true;
    mockApp = createReaderApp({ handbookPage: 1, handbookPageCount: 4 });

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'manual' }));
    });

    const manualPage1 = container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-1"]')!;
    await act(async () => {
      manualPage1.click();
    });

    expect(mockOpenGallery).not.toHaveBeenCalled();
    const ink = mockGestureByTestId.get('fs-fallback-ink-pad');
    await act(async () => {
      ink.onStart({ x: 120, y: 180 });
      ink.onUpdate({ x: 140, y: 200 });
      ink.onFinalize();
    });
    expect(mockApp.readerNotes.strokesFor(-1)).toHaveLength(1);
    expect(mockApp.readerNotes.strokesFor(1)).toHaveLength(0);
  }));
});

describe('Reader gesture completion', () => {
  const swipe = { pointerType: 0, translationX: -180, velocityX: -700, translationY: 0, velocityY: 0 };
  const finish = (gesture: any, event: object, ok: boolean) => {
    gesture.onEnd(event, ok);
    gesture.onFinalize?.(event, ok);
  };
  const openViewer = async (container: HTMLElement, root: ReturnType<typeof createRoot>) => {
    mockApp = createReaderApp({ page: 2, openedPages: 6 });
    await act(async () => { root.render(<ReaderScreen mode="role" />); });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="reader-page-seal-2"]')!.click(); });
    expect(container.querySelector('[data-testid="fullscreen-reader-overlay"]')).not.toBeNull();
  };

  beforeEach(() => {
    mockComposed.clear();
    mockTurnCallbacks.length = 0;
  });

  for (const spread of [false, true]) {
    const view = spread ? 'spread' : 'single';
    for (const result of ['commit', 'cancel', 'reverse'] as const) {
      test(view + ' pinch ' + result, withDom(async (container, root) => {
        mockApp = createReaderApp({ openedPages: 6, bookViewOpen: spread });
        await act(async () => { root.render(<ReaderScreen mode="role" />); });
        const pinch = mockComposed.get(view).Pinch;
        const event = { pointerType: 0, scale: spread ? 1.55 : 0.6, velocity: 0 };
        await act(async () => { pinch.onStart(event); pinch.onUpdate(event); });
        // The last update may be coalesced by the native gesture recognizer.
        await act(async () => { finish(pinch, result === 'reverse' ? { ...event, scale: 1 } : event, result !== 'cancel'); });
        expect(mockApp.bookViewOpen).toBe(result === 'commit' ? !spread : spread);
        expect(Boolean(container.querySelector('[data-testid="book-exit-btn"]'))).toBe(mockApp.bookViewOpen);
      }));
    }
    for (const ok of [true, false]) {
      test(view + ' swipe, completed=' + ok, withDom(async (_, root) => {
        mockApp = createReaderApp({ openedPages: 6, bookViewOpen: spread });
        await act(async () => { root.render(<ReaderScreen mode="role" />); });
        const pan = mockComposed.get(view).Pan;
        await act(async () => { pan.onUpdate(swipe); finish(pan, swipe, ok); });
        expect(mockApp.page).toBe(ok ? (spread ? 4 : 3) : 2);
      }));
    }
  }

  test('cancelled fullscreen drag cannot dismiss or turn a page', withDom(async (container, root) => {
    await openViewer(container, root);
    const pan = mockComposed.get('fullscreen').Pan;
    await act(async () => { pan.onUpdate(swipe); finish(pan, swipe, false); });
    expect(mockTurnCallbacks).toHaveLength(0);
    await act(async () => { finish(pan, { ...swipe, translationY: 150 }, false); });
    expect(container.querySelector('[data-testid="fullscreen-reader-overlay"]')).not.toBeNull();
  }));

  for (const result of ['finish', 'interrupt', 'jump', 'rerender'] as const) {
    test('fullscreen turn then ' + result, withDom(async (container, root) => {
      await openViewer(container, root);
      const pan = mockComposed.get('fullscreen').Pan;
      await act(async () => { pan.onUpdate(swipe); finish(pan, swipe, true); });
      expect(mockTurnCallbacks).toHaveLength(1);
      if (result === 'jump' || result === 'rerender') {
        // The notes drawer selects another page during the animation.
        if (result === 'jump') mockApp.setPage(6);
        await act(async () => { root.render(<ReaderScreen mode="role" />); });
      }
      await act(async () => { mockTurnCallbacks[0]!(result !== 'interrupt'); });
      expect(mockApp.page).toBe(result === 'jump' ? 6 : result === 'interrupt' ? 2 : 3);
    }));
  }
});
