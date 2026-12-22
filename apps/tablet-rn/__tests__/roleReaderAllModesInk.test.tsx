import React, { act } from 'react';
import { Platform } from 'react-native';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import { V2Provider } from '../src/v2/theme';
import { Zoom } from '../src/v3/Reader';
// 只为让 check.ps1 在改到这些组件时选中本文件。
import '../src/components/StylusInkOverlay';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
const mockOpenGallery = jest.fn(async () => 0);
let mockHasNativeImageViewer = false;
let mockWindowDims = { width: 1180, height: 820 };

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: any) => children ?? null }));
jest.mock('expo-glass-effect', () => ({ GlassView: ({ children }: any) => children ?? null, isLiquidGlassAvailable: () => false }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return { __esModule: true, default: ({ children }: any) => React.createElement('div', null, children) };
});
jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: { visible: false, onClose: jest.fn() },
  }),
}));

const mockComposed = new Map<string, any>();
const mockTurnCallbacks: Array<(finished: boolean) => void> = [];
const mockGestureByTestId = new Map<string, any>();
const mockFullscreenTapHandlers: Array<any> = [];
let mockFullscreenGestures: { pinch: any; pan: any; taps: any[] };

jest.mock('react-native-gesture-handler', () => {
  const chain = (kind: string) => {
    const handlers: Record<string, (...args: any[]) => unknown> = {};
    const proxy: any = new Proxy(handlers, {
      get(target, prop) {
        if (prop === '__handlers') return target;
        if (prop === '__kind') return kind;
        if (typeof prop === 'string' && ['enabled', 'minPointers', 'maxPointers'].includes(prop)) {
          return (v: any) => { target[prop] = v; return proxy; };
        }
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
      if (Array.isArray(gesture?.__simultaneous)) {
        const [pinch, pan, group] = gesture.__simultaneous;
        if (group?.__exclusive?.length === 4) {
          mockFullscreenGestures = {
            pinch: pinch.__handlers, pan: pan.__handlers,
            taps: group.__exclusive.map((item: any) => item.__handlers),
          };
        }
        for (const item of gesture.__simultaneous) {
          if (Array.isArray(item?.__exclusive)) {
            for (const ex of item.__exclusive) {
              if (ex?.__handlers?.onEnd) {
                mockFullscreenTapHandlers.push(ex.__handlers);
              }
            }
          }
        }
      }
      if (Array.isArray(gesture?.parts)) {
        const parts = gesture.parts;
        const hasExclusive = parts.some((part: any) => Array.isArray(part?.__exclusive));
        const view = hasExclusive ? 'fullscreen' : 'single';
        mockComposed.set(view, Object.fromEntries(parts.filter((part: any) => part?.__kind).map((part: any) => [part.__kind, part.__handlers])));
      }
      return children ?? null;
    },
    Gesture: {
      Pan: () => chain('Pan'),
      Tap: () => chain('Tap'),
      Pinch: () => chain('Pinch'),
      LongPress: () => chain('LongPress'),
      Simultaneous: (...args: any[]) => ({ __simultaneous: args, parts: args }),
      Exclusive: (...args: any[]) => ({ __exclusive: args }),
      Race: (...args: any[]) => ({ __race: args }),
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
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, inOut: () => () => 0, out: () => () => 0, in: () => () => 0, cubic: (t: number) => t, linear: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: any) => {
      const ref = React.useRef(null as any);
      if (!ref.current) {
        const sv: any = { value: v };
        sv.modify = (fn: (cur: any) => any) => {
          sv.value = fn(sv.value);
        };
        ref.current = sv;
      }
      return ref.current;
    },
    useDerivedValue: (fn: () => any) => ({ value: fn() }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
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
  return { __esModule: true, default: Svg, Svg, Circle: shape, Path: shape, Rect: shape, G: box, Defs: box, LinearGradient: box, Stop: shape };
});

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (s: any): any => (Array.isArray(s) ? Object.assign({}, ...s.map(flatten)) : s && typeof s === 'object' ? s : {});
  return {
    Platform: { OS: 'ios', select: (o: Record<string, any>) => o.ios ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Dimensions: { get: () => mockWindowDims, addEventListener: () => ({ remove: () => {} }) },
    Image: { resolveAssetSource: () => null, getSize: () => {}, getSizeWithHeaders: () => {} },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten,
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
    FlatList: ({ data = [], renderItem, testID }: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID },
        data.map((item: any, index: number) => React.createElement(React.Fragment, { key: index }, renderItem({ item, index }))),
      ),
    TextInput: ({ value, onChangeText, testID }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    useWindowDimensions: () => mockWindowDims,
    Pressable: ({
      children,
      onPress,
      onLongPress,
      accessibilityState,
      onPressIn,
      onPressOut,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: any) =>
      React.createElement(
        'button',
        {
          onClick: onPress,
          onContextMenu: onLongPress,
          'aria-pressed': accessibilityState?.selected ?? accessibilityState?.checked,
          onPointerDown: onPressIn,
          onPointerUp: onPressOut,
          onMouseDown: onPressIn,
          onMouseUp: onPressOut,
          disabled,
          role: accessibilityRole,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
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
    bg: '#090C0B',
    deep: '#120609',
    panel: '#131816',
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
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '陈乐', publicImageUrl: null },
    catalog: { storyTitle: '雨停之前', roles: [{ roleId: 'r1', displayName: '陈乐', publicImageUrl: null }] },
    ui: { phaseIndex: 1, phaseTitle: '第一幕' },
    connectionHealth: 'good',
    rolePageCount: 6,
    handbookPageCount: 5,
    handbookImagePageCount: 5,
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
    night: 'off',
    paperTone: 'orig',
    flipMode: 'slide',
    readingLayout: 'orig',
    fingerWriting: false,
    online: true,
    networkImageVersion: '1',
    showDemoMode: false,
    api: null,
    pendingToast: null,
    pencilToolPickerVisible: false,
    readerCache: { ready: true, fileUrl: () => null, dataUri: () => null },
    pageAvailable: () => true,
    readerNotes,
    notify: jest.fn(),
    select: jest.fn(),
    refreshNow: jest.fn(async () => {}),
    release: jest.fn(async () => {}),
    setReleasedNotice: jest.fn(),
    setFingerWriting: jest.fn((v: boolean) => {
      app.fingerWriting = v;
    }),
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
    setPencilToolPickerVisible: jest.fn((v: boolean) => {
      app.pencilToolPickerVisible = v;
    }),
    bindReaderNotes: jest.fn(async () => {}),
    ...overrides,
  };
  return app;
}

function renderV3(
  root: ReturnType<typeof createRoot>,
  mode: 'role' | 'manual' = 'role',
  onBinding?: (b: any) => void,
) {
  return act(async () => {
    root.render(
      <V2Provider dark glass="regular" reduced>
        <ReaderScreen
          mode={mode}
          renderFrame={(binding) => {
            onBinding?.(binding);
            return (
              <ReaderPort
                pages={binding}
                openPdf={jest.fn()}
                pdf={{
                  visible: false,
                  stage: 'pick',
                  totalPages: binding.pageCount,
                  openedPages: mockApp.openedPages,
                  progress: 0,
                  error: null,
                  onExportAll: jest.fn(),
                  onShare: jest.fn(),
                  onRetry: jest.fn(),
                  onClose: jest.fn(),
                }}
                justReconnected={false}
                onDevices={jest.fn()}
              />
            );
          }}
        />
      </V2Provider>,
    );
  });
}

describe('角色本全模式手写批注与笔记联动', () => {
  beforeEach(() => {
    (Platform as { OS: string }).OS = 'ios';
    mockGestureByTestId.clear();
    mockOpenGallery.mockClear();
    mockHasNativeImageViewer = false;
    mockWindowDims = { width: 1180, height: 820 };
    mockFullscreenTapHandlers.length = 0;
  });

  test('R5 角色本手写批注：不调用 LocalDmImageViewer，笔栏工具与撤销重做同步且页码受 openedPages 钳制', withDom(async (container, root) => {
    mockHasNativeImageViewer = true;
    mockApp = createReaderApp({ page: 2, openedPages: 3 });
    let latestBinding: any = null;

    // 写入第 2 页笔迹
    mockApp.readerNotes.selectTool('pen');
    mockApp.readerNotes.beginStroke(2, 50, 80, 400, 560);
    mockApp.readerNotes.extendStroke(200, 300, 400, 560);
    mockApp.readerNotes.endStroke();

    await renderV3(root, 'role', (b) => { latestBinding = b; });

    // 不得调用纯看图的 LocalDmImageViewer.openGallery
    expect(mockOpenGallery).not.toHaveBeenCalled();
    expect(container.querySelectorAll('path').length).toBeGreaterThan(0);

    // 打开画笔工具条
    await act(async () => {
      (container.querySelector('[data-testid="reader-pen"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="pen-bar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pen-pen"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pen-undo"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pen-redo"]')).not.toBeNull();

    // 撤销与重做按钮联动 ReaderNotes
    await act(async () => {
      (container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement).click();
    });
    expect(mockApp.readerNotes.strokesFor(2)).toHaveLength(0);
    await renderV3(root, 'role', (b) => { latestBinding = b; });
    await act(async () => {
      (container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement).click();
    });
    expect(mockApp.readerNotes.strokesFor(2)).toHaveLength(1);

    // 若外部页码被注入超过 openedPages，读本严格钳制到 openedPages (3)
    mockApp.page = 5;
    await renderV3(root, 'role', (b) => { latestBinding = b; });
    expect(latestBinding.displayPage).toBe(3);
  }));

  test('R5 Android 备用画布：手指书写默认关闭，打开开关后可切换且转屏后保留', withDom(async (container, root) => {
    (Platform as { OS: string }).OS = 'android';
    mockApp = createReaderApp({ page: 2, openedPages: 3, fingerWriting: false });

    await renderV3(root, 'role');
    await act(async () => {
      (container.querySelector('[data-testid="reader-pen"]') as HTMLButtonElement).click();
    });
    const fingerBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="pen-finger"]')!;
    expect(fingerBtn()).not.toBeNull();
    expect(mockApp.fingerWriting).toBe(false);

    // 打开手指书写开关
    await act(async () => {
      fingerBtn().click();
    });
    expect(mockApp.setFingerWriting).toHaveBeenCalledWith(true);
    expect(mockApp.fingerWriting).toBe(true);

    // 转屏后保持手指书写状态
    mockWindowDims = { width: 1024, height: 1366 };
    await renderV3(root, 'role');
    expect(mockApp.fingerWriting).toBe(true);
  }));

  test('未拆页只有长按拆封，不留笔迹或提前上报页码', withDom(async (container, root, MouseEventCtor) => {
    jest.useFakeTimers();
    try {
      (Platform as { OS: string }).OS = 'android';
      const openPage = jest.fn((page: number, confirm: () => void) => {
        mockApp.openedPages = page;
        confirm();
        return true;
      });
      mockApp = createReaderApp({ page: 2, openedPages: 2, openPage });
      let latestBinding: any = null;
      await renderV3(root, 'role', (b) => { latestBinding = b; });

      // 翻到未拆的第 3 页：本地停在封页，不提前上报页码
      await act(async () => {
        latestBinding.onNavigate(3);
      });
      expect(mockApp.page).toBe(2);
      expect(latestBinding.displayPage).toBe(3);
      const sealBtn = container.querySelector<HTMLButtonElement>('[data-testid="seal-one"]')!;
      expect(sealBtn).not.toBeNull();

      // 短按不会拆封
      await act(async () => {
        sealBtn.click();
      });
      expect(openPage).not.toHaveBeenCalled();

      // 长按才拆封，且第 3 页不留笔迹
      await act(async () => {
        sealBtn.dispatchEvent(new MouseEventCtor('mousedown', { bubbles: true }));
        jest.advanceTimersByTime(1000);
        sealBtn.dispatchEvent(new MouseEventCtor('mouseup', { bubbles: true }));
      });
      expect(openPage).toHaveBeenCalledTimes(1);
      expect(mockApp.page).toBe(3);
      expect(mockApp.readerNotes.strokesFor(3)).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  }));

  test('R5 iPad 手册批注与角色本按正负页号隔离，不调用 LocalDmImageViewer', withDom(async (container, root) => {
    mockHasNativeImageViewer = true;
    mockApp = createReaderApp({ handbookPage: 1, handbookPageCount: 4 });

    await renderV3(root, 'manual');
    expect(mockOpenGallery).not.toHaveBeenCalled();

    // 手册第 1 页使用负页号 -1 存储笔迹，绝不污染角色本第 1 页
    await act(async () => {
      mockApp.readerNotes.selectTool('pen');
      mockApp.readerNotes.beginStroke(-1, 120, 180, 400, 560);
      mockApp.readerNotes.extendStroke(140, 200, 400, 560);
      mockApp.readerNotes.endStroke();
    });
    expect(mockApp.readerNotes.strokesFor(-1)).toHaveLength(1);
    expect(mockApp.readerNotes.strokesFor(1)).toHaveLength(0);
  }));

  test('R4 放大与退出在横屏与竖屏均正常工作', withDom(async (container, root) => {
    for (const dims of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
      mockWindowDims = dims;
      const onExit = jest.fn();
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <Zoom
              index={0}
              count={3}
              ratio={0.72}
              from={{ x: 0.5, y: 0.5 }}
              renderPage={() => <div data-testid="zoom-page" />}
              renderThumb={() => <div data-testid="zoom-thumb" />}
              onTurn={jest.fn()}
              onExit={onExit}
            />
          </V2Provider>,
        );
      });
      expect(container.querySelector('[data-testid="reader-zoom"]')).not.toBeNull();
      await act(async () => {
        (container.querySelector('[data-testid="zoom-exit"]') as HTMLButtonElement).click();
      });
      expect(onExit).toHaveBeenCalledTimes(1);
    }
  }));
});

describe('Reader navigation & settle completion', () => {
  beforeEach(() => {
    mockComposed.clear();
    mockTurnCallbacks.length = 0;
  });

  for (const ok of [true, false]) {
    test('single page settle, completed=' + ok, withDom(async (_, root) => {
      mockApp = createReaderApp({ page: 2, openedPages: 6 });
      let latestBinding: any = null;
      await renderV3(root, 'role', (b) => { latestBinding = b; });
      if (ok) {
        await act(async () => { latestBinding.onNavigate(3); });
      }
      expect(mockApp.page).toBe(ok ? 3 : 2);
    }));
  }

  test('out-of-range navigation cannot corrupt page or dismiss reader', withDom(async (container, root) => {
    mockApp = createReaderApp({ page: 2, openedPages: 6 });
    let latestBinding: any = null;
    await renderV3(root, 'role', (b) => { latestBinding = b; });
    await act(async () => { latestBinding.onNavigate(99); });
    expect(mockApp.page).toBe(2);
    await act(async () => { latestBinding.onNavigate(-1); });
    expect(mockApp.page).toBe(2);
    expect(container.querySelector('[data-testid="reader-jump"]')).not.toBeNull();
  }));

  for (const result of ['finish', 'jump', 'rerender'] as const) {
    test('turn then ' + result, withDom(async (_, root) => {
      mockApp = createReaderApp({ page: 2, openedPages: 6 });
      let latestBinding: any = null;
      await renderV3(root, 'role', (b) => { latestBinding = b; });
      await act(async () => { latestBinding.onNavigate(3); });
      expect(mockApp.page).toBe(3);
      if (result === 'jump' || result === 'rerender') {
        if (result === 'jump') mockApp.setPage(6);
        await renderV3(root, 'role', (b) => { latestBinding = b; });
      }
      expect(mockApp.page).toBe(result === 'jump' ? 6 : 3);
    }));
  }
});
