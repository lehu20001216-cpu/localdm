import React, { act } from 'react';
import { ReaderPort } from '../src/screens/ReaderPort';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import {
  clearCoverPositionsForTest,
  computeJumpAutoScrollY,
  computeJumpGridLayout,
} from '../src/utils/readerLayout';
import { V2Provider } from '../src/v2/theme';
import { ReaderPage, type ReaderPageProps } from '../src/v3/ReaderPage';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockWin = { width: 1180, height: 820 };
const mockScrollTo = jest.fn();
const mockBackHandlers: Array<{ priority: number; enabled: boolean; handler: () => boolean }> = [];
const mockKeyboardListeners = new Map<string, Set<(...args: any[]) => void>>();
const mockPageImageSource = jest.fn((_app: unknown, kind: string, p: number) => ({
  kind: 'uri',
  uri: `http://localhost/${kind}/${p}.png`,
}));

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Svg: box,
    G: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    LinearGradient: box,
    RadialGradient: box,
    Stop: shape,
  };
});

jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: { visible: false, onClose: jest.fn() },
  }),
}));

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => {
    const proxy: any = new Proxy({}, { get: () => () => proxy });
    return proxy;
  };
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Tap: chain,
      Pinch: chain,
      LongPress: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
      Race: () => ({}),
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 20, left: 0 }),
}));

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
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
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'ios', select: (o: Record<string, any>) => o.ios ?? o.default },
    Image: { resolveAssetSource: () => null, getSize: () => {}, getSizeWithHeaders: () => {} },
    Dimensions: {
      get: () => mockWin,
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: {
      addListener: (event: string, cb: (...args: any[]) => void) => {
        if (!mockKeyboardListeners.has(event)) mockKeyboardListeners.set(event, new Set());
        mockKeyboardListeners.get(event)!.add(cb);
        return { remove: () => mockKeyboardListeners.get(event)?.delete(cb) };
      },
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => flatten(s),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    TextInput: React.forwardRef(
      (
        { value, onChangeText, placeholder, editable = true, testID, accessibilityLabel }: {
          value?: string;
          onChangeText?: (text: string) => void;
          placeholder?: string;
          editable?: boolean;
          testID?: string;
          accessibilityLabel?: string;
        },
        _ref: React.Ref<unknown>,
      ) =>
        React.createElement('textarea', {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          placeholder,
          disabled: !editable,
          value: value ?? '',
          onInput: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
          onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value),
        }),
    ),
    ScrollView: React.forwardRef(
      (
        { children, testID, style, contentContainerStyle }: {
          children?: React.ReactNode;
          testID?: string;
          style?: unknown;
          contentContainerStyle?: unknown;
        },
        ref: React.Ref<{ scrollTo: (opts: { y?: number; animated?: boolean }) => void }>,
      ) => {
        React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
        return React.createElement(
          'div',
          {
            'data-testid': testID,
            'data-style': JSON.stringify(flatten(style)),
            'data-content-style': JSON.stringify(flatten(contentContainerStyle)),
          },
          children,
        );
      },
    ),
    FlatList: ({ data = [], renderItem, ListEmptyComponent, testID }: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID },
        data.length > 0
          ? data.map((item: any, index: number) => React.createElement(React.Fragment, { key: index }, renderItem({ item, index })))
          : ListEmptyComponent ?? null,
      ),
    useWindowDimensions: () => mockWin,
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityState,
      testID,
      style,
    }: {
      children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean; disabled?: boolean };
      testID?: string;
      style?: unknown;
    }) =>
      React.createElement(
        'button',
        {
          onClick: () => !disabled && onPress?.(),
          disabled,
          'aria-label': accessibilityLabel,
          'aria-selected': accessibilityState?.selected,
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(typeof style === 'function' ? style({ pressed: false }) : style)),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, dialogMaxWidth, children }: { visible: boolean; dialogMaxWidth?: number; children?: React.ReactNode }) => {
    const React = require('react');
    return visible
      ? React.createElement('div', { 'data-testid': 'jump-modal', 'data-max-width': dialogMaxWidth }, children)
      : null;
  },
}));
jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: (priority: number, enabled: boolean, handler: () => boolean) => {
    mockBackHandlers.push({ priority, enabled, handler });
  },
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/NativePencilCanvas', () => ({ NativePencilCanvas: () => null }));
jest.mock('../src/components/NightFilterImage', () => ({ NightFilterImage: () => null }));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/unseal/kinds', () => ({ KINDS: ['meteor'], shakeAt: () => 0 }));
jest.mock('../src/components/unseal/sfx', () => ({ preloadUnsealSfx: () => {}, playOpenSfx: () => {} }));
jest.mock('../src/components/unseal/NumeralFill', () => ({ NumeralFill: () => null }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/data/meteorPage', () => ({ getMeteorPage: async () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (app: unknown, kind: string, p: number) => mockPageImageSource(app, kind, p),
  pageImageUri: () => 'http://localhost/p.png',
  roleIntroImageSource: () => ({ kind: 'uri', uri: 'http://localhost/cover.png' }),
  prefetchAdjacentPages: () => () => {},
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/nativeBridge', () => ({
  getNativeImageViewerModule: () => null,
  isNativePencilKitAvailable: () => false,
  PencilKitBridge: { clearPage: async () => {} },
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    deep: '#010202',
    panel: '#131816',
    paper: '#E8DFCF',
    paperInk: '#3B2A22',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    inkFaint: '#333',
    brass: '#aa0',
    on: '#000',
    line: '#444',
    warn: '#f66',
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

describe('ReaderScreen 底部页码跳页', () => {
  beforeEach(() => {
    mockWin = { width: 1180, height: 820 };
    mockScrollTo.mockClear();
    mockPageImageSource.mockClear();
    clearCoverPositionsForTest();
  });

  test('computeJumpGridLayout 在横竖屏均给出明确尺寸与自动定位偏移', () => {
    const land = computeJumpGridLayout({ winWidth: 1180, winHeight: 820, totalItems: 18 });
    expect(land.cols).toBe(6);
    expect(land.cellWidth).toBeGreaterThan(90);
    expect(land.cellHeight).toBeGreaterThan(120);
    expect(land.scrollHeight).toBeGreaterThan(220);

    const port = computeJumpGridLayout({ winWidth: 768, winHeight: 1024, totalItems: 18 });
    expect(port.cols).toBe(4);
    expect(port.cellWidth).toBeGreaterThan(100);
    expect(port.cellHeight).toBeGreaterThan(140);
    expect(port.scrollHeight).toBeGreaterThan(260);
    expect(computeJumpAutoScrollY(port, 16)).toBeGreaterThan(0);
  });

  it('角色本仅允许跳转到已拆页，未拆页不在跳页网格暴露', withDom(async (container, root) => {
    const setPage = jest.fn((p: number) => {
      mockApp.page = p;
    });
    mockApp = {
      pencilSessionKey: 's1',
      pencilRoleKey: 'r1',
      myRoleId: 'r1',
      myRole: { roleId: 'r1', displayName: '沈知微', publicImageUrl: null },
      catalog: { storyTitle: '雨停之前', roles: [{ roleId: 'r1', displayName: '沈知微', publicImageUrl: null }] },
      rolePageCount: 5,
      handbookPageCount: 12,
      truthPageCount: 0,
      hasTruth: false,
      page: 1,
      handbookPage: 1,
      truthPage: 1,
      openedPages: 3,
      bookViewOpen: false,
      immersive: false,
      night: 'off',
      showDemoMode: false,
      api: null,
      online: true,
      connectionHealth: 'good',
      pendingToast: null,
      readerJumpOpen: false,
      readerPenOpen: false,
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      readerCache: { ready: true, fileUrl: () => null, dataUri: () => null },
      pageAvailable: () => true,
      setPage,
      setHandbookPage: jest.fn(),
      setTruthPage: jest.fn(),
      setBookViewOpen: jest.fn(),
      setReaderJumpOpen: jest.fn((v: boolean) => { mockApp.readerJumpOpen = v; }),
      setReaderPenOpen: jest.fn((v: boolean) => { mockApp.readerPenOpen = v; }),
      toggleImmersive: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      setReleasedNotice: jest.fn(),
      readerNotes: {
        tool: 'off',
        color: '#1b1a18',
        strokeWidth: 0.45,
        clearRevision: 0,
        entries: [],
        bookmarks: new Set<number>(),
        draft: '',
        strokesFor: () => [],
        committedStrokesFor: () => [],
        canUndo: () => false,
        canRedo: () => false,
        isBookmarked: () => false,
        subscribe: () => () => {},
      },
    };

    const renderReader = () =>
      act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ReaderScreen
              mode="role"
              renderFrame={(binding) => (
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
              )}
            />
          </V2Provider>,
        );
      });

    await renderReader();

    const jumpBtn = container.querySelector('[data-testid="reader-jump"]') as HTMLButtonElement;
    expect(jumpBtn).not.toBeNull();
    await act(async () => {
      jumpBtn.click();
    });

    expect(container.querySelector('[data-testid="jump"]')).not.toBeNull();
    // 未拆封第 4 页显示「还没拆」且点击不会触发跳转 setPage
    const page4Btn = container.querySelector('[data-testid="jump-4"]') as HTMLButtonElement | null;
    expect(page4Btn?.getAttribute('aria-label')).toContain('还没拆');
    await act(async () => {
      page4Btn?.click();
    });
    expect(setPage).not.toHaveBeenCalled();

    // 重新打开跳页网格，已拆封第 2 页可跳转
    await act(async () => {
      (container.querySelector('[data-testid="reader-jump"]') as HTMLButtonElement).click();
    });
    const page2Btn = container.querySelector('[data-testid="jump-2"]') as HTMLButtonElement;
    expect(page2Btn).not.toBeNull();
    await act(async () => {
      page2Btn.click();
    });
    expect(setPage).toHaveBeenCalledWith(2);
  }));

  it('有公开封面时跳页网格包含独立封面、选中当前页且服务端模式不请求未拆页', withDom(async (container, root) => {
    const setPage = jest.fn((p: number) => {
      mockApp.page = p;
    });
    mockWin = { width: 768, height: 1024 };
    let latestBinding: any = null;
    mockApp = {
      sessionId: 'sess-1',
      generation: 1,
      myRoleId: 'r1',
      myRole: { roleId: 'r1', displayName: '沈知微', publicImageUrl: '/intro/r1.png' },
      catalog: { storyTitle: '雨停之前', roles: [{ roleId: 'r1', displayName: '沈知微', publicImageUrl: '/intro/r1.png' }] },
      pencilSessionKey: 's1',
      pencilRoleKey: 'r1',
      rolePageCount: 18,
      handbookPageCount: 12,
      truthPageCount: 0,
      page: 14,
      handbookPage: 1,
      truthPage: 1,
      openedPages: 15,
      online: true,
      connectionHealth: 'good',
      bookViewOpen: false,
      immersive: false,
      night: 'off',
      showDemoMode: false,
      api: { device: 'dev', secret: 'sec' },
      pendingToast: null,
      readerJumpOpen: false,
      readerPenOpen: false,
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      readerCache: { ready: true, fileUrl: () => null, dataUri: () => null },
      pageAvailable: () => true,
      setPage,
      setHandbookPage: jest.fn(),
      setTruthPage: jest.fn(),
      setBookViewOpen: jest.fn(),
      setReaderJumpOpen: jest.fn((v: boolean) => { mockApp.readerJumpOpen = v; }),
      setReaderPenOpen: jest.fn((v: boolean) => { mockApp.readerPenOpen = v; }),
      toggleImmersive: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      setReleasedNotice: jest.fn(),
      readerNotes: {
        tool: 'off',
        color: '#1b1a18',
        strokeWidth: 0.45,
        clearRevision: 0,
        entries: [],
        bookmarks: new Set<number>(),
        draft: '',
        strokesFor: () => [],
        committedStrokesFor: () => [],
        canUndo: () => false,
        canRedo: () => false,
        isBookmarked: () => false,
        subscribe: () => () => {},
      },
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderScreen
            mode="role"
            renderFrame={(binding) => {
              latestBinding = binding;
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

    const jumpBtn = container.querySelector('[data-testid="reader-jump"]') as HTMLButtonElement;
    await act(async () => {
      jumpBtn.click();
    });

    // 未拆封的第 16/17/18 页不得向服务端请求图片
    const requestedPages = mockPageImageSource.mock.calls.map((c) => c[2]);
    expect(requestedPages).not.toContain(16);
    expect(requestedPages).not.toContain(17);
    expect(requestedPages).not.toContain(18);

    // 选中态标在第 14 页
    expect(container.querySelector('[data-testid="jump-14"]')?.getAttribute('aria-selected')).toBe('true');

    // 可直接点击独立封面返回封面
    const coverCell = container.querySelector('[data-testid="jump-0"]') as HTMLButtonElement;
    expect(coverCell).not.toBeNull();
    await act(async () => {
      coverCell.click();
    });

    expect(container.querySelector('[data-testid="jump"]')).toBeNull();
    expect(latestBinding.displayPage).toBe(0);
  }));
});

function makeV3ReaderProps(overrides: Partial<ReaderPageProps> = {}): ReaderPageProps {
  return {
    kind: 'role',
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '沈知微', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 2, name: '搜证阶段' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    leaves: [
      { num: 0, source: null },
      { num: 1, source: null, bookmarked: true, annotated: false },
      { num: 2, source: null, bookmarked: false, annotated: true },
      { num: 3, source: null, bookmarked: true, annotated: true },
      { num: 4, source: null },
      { num: 5, source: null },
    ],
    ratio: 0.72,
    index: 2,
    onIndex: jest.fn(),
    opened: 3,
    onOpen: jest.fn(),
    two: false,
    trim: true,
    tone: 'orig',
    ink: { still: () => null },
    pen: {
      on: false,
      onToggle: jest.fn(),
      kind: 'pen',
      onKind: jest.fn(),
      color: 'ink',
      onColor: jest.fn(),
      width: 0.45,
      onWidth: jest.fn(),
      finger: false,
      onFinger: jest.fn(),
    },
    jump: { open: false, onOpen: jest.fn() },
    notes: {
      notes: [],
      draft: '',
      onDraft: jest.fn(),
      onAdd: jest.fn(),
      onRemove: jest.fn(),
    },
    onBookmark: jest.fn(),
    ...overrides,
  };
}

describe('v3 ReaderPage 书签、跳页筛选与便签抽屉', () => {
  beforeEach(() => {
    mockWin = { width: 1180, height: 820 };
    mockBackHandlers.length = 0;
    mockKeyboardListeners.clear();
  });

  it('跳页网格展示收藏按钮并按全部/写过字的/收藏的筛选，且不暴露未拆封页', withDom(async (container, root) => {
    const onBookmark = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage {...makeV3ReaderProps({ jump: { open: true, onOpen: jest.fn() }, opened: 3, onBookmark })} />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="jump-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-4"]')?.getAttribute('aria-label')).toContain('还没拆');
    expect(container.querySelector('[data-testid="jump-mark-4"]')).toBeNull();

    // 点击第 2 页收藏按钮
    await act(async () => {
      (container.querySelector('[data-testid="jump-mark-2"]') as HTMLButtonElement).click();
    });
    expect(onBookmark).toHaveBeenCalledWith(2);

    // 切到「收藏的」只显示已拆封且收藏的第 1、3 页
    const markBtn = (container.querySelector('[data-testid="jump-filter-mark"]') ??
      Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '收藏的')) as HTMLButtonElement;
    const inkBtn = (container.querySelector('[data-testid="jump-filter-ink"]') ??
      Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '写过字的')) as HTMLButtonElement;
    await act(async () => {
      markBtn.click();
    });
    expect(container.querySelector('[data-testid="jump-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-2"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-4"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-0"]')).toBeNull();

    // 切到「写过字的」只显示已拆封且有批注的第 2、3 页
    await act(async () => {
      inkBtn.click();
    });
    expect(container.querySelector('[data-testid="jump-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-4"]')).toBeNull();
  }));

  it('便签抽屉支持点击跳转、新建/删除便签，且空白草稿禁用保存按钮', withDom(async (container, root) => {
    const onIndex = jest.fn();
    const onAdd = jest.fn();
    const onDraft = jest.fn();
    const onRemove = jest.fn();
    const items = [
      { id: 'n1', num: 2, text: '壁炉钟表停在十一点一刻', at: '09:14' },
      { id: 'n2', num: 3, text: '密信编号对应十年前', at: '09:18' },
    ];

    const renderWithDraft = async (draft: string, penOn = true) => {
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ReaderPage
              {...makeV3ReaderProps({
                index: 2,
                opened: 3,
                pen: {
                  on: penOn,
                  onToggle: jest.fn(),
                  kind: 'pen',
                  onKind: jest.fn(),
                  color: 'ink',
                  onColor: jest.fn(),
                  width: 0.45,
                  onWidth: jest.fn(),
                  finger: false,
                  onFinger: jest.fn(),
                },
                notes: { notes: items, draft, onDraft, onAdd, onRemove },
                onIndex,
              })}
            />
          </V2Provider>,
        );
      });
    };

    await renderWithDraft('管家口供有矛盾');

    // 通过笔栏里的便签入口打开便签抽屉
    expect(container.querySelector('[data-testid="pen-bar"]')).not.toBeNull();
    await act(async () => {
      (container.querySelector('[data-testid="pen-notes"]') as HTMLButtonElement).click();
    });

    expect(container.querySelector('[data-testid="notes"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-n1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-n2"]')).not.toBeNull();

    // 保存便签
    await act(async () => {
      (container.querySelector('[data-testid="notes-save"]') as HTMLButtonElement).click();
    });
    expect(onAdd).toHaveBeenCalledWith('管家口供有矛盾', 2);

    // 删除便签
    await act(async () => {
      (container.querySelector('[data-testid="note-remove-n1"]') as HTMLButtonElement).click();
    });
    expect(onRemove).toHaveBeenCalledWith('n1');

    // 点击便签跳转到对应页
    await act(async () => {
      (container.querySelector('[data-testid="note-n2"]') as HTMLButtonElement).click();
    });
    expect(onIndex).toHaveBeenCalledWith(3);

    // 空白草稿禁用保存按钮且输入触发 onDraft
    await renderWithDraft('   \n\t  ');
    await act(async () => {
      (container.querySelector('[data-testid="pen-notes"]') as HTMLButtonElement).click();
    });
    const saveBtn = container.querySelector('[data-testid="notes-save"]') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    await act(async () => {
      saveBtn.click();
    });
    expect(onAdd).toHaveBeenCalledTimes(1);

    const input = container.querySelector('[data-testid="notes-input"]') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(input.ownerDocument.defaultView!.HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, '书房暗格钥匙在花瓶后');
      input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
    });
    expect(onDraft).toHaveBeenCalledWith('书房暗格钥匙在花瓶后');
  }));

  it('打开跳页网格时隐藏画笔工具栏，避免遮挡缩略页', withDom(async (container, root) => {
    const onJumpOpen = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage
            {...makeV3ReaderProps({
              index: 2,
              opened: 3,
              pen: {
                on: true,
                onToggle: jest.fn(),
                kind: 'pen',
                onKind: jest.fn(),
                color: 'ink',
                onColor: jest.fn(),
                width: 0.45,
                onWidth: jest.fn(),
                finger: false,
                onFinger: jest.fn(),
              },
              jump: { open: false, onOpen: onJumpOpen },
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="pen-bar"]')).not.toBeNull();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPage
            {...makeV3ReaderProps({
              index: 2,
              opened: 3,
              pen: {
                on: true,
                onToggle: jest.fn(),
                kind: 'pen',
                onKind: jest.fn(),
                color: 'ink',
                onColor: jest.fn(),
                width: 0.45,
                onWidth: jest.fn(),
                finger: false,
                onFinger: jest.fn(),
              },
              jump: { open: true, onOpen: onJumpOpen },
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="jump"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pen-bar"]')).toBeNull();
  }));
});
