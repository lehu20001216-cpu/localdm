import React, { act } from 'react';
import { Platform } from 'react-native';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import {
  clearCoverPositionsForTest,
  computeJumpAutoScrollY,
  computeJumpGridLayout,
} from '../src/utils/readerLayout';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderNoteEntry, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';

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
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onStart: () => chain(),
    onFinalize: () => chain(),
    onTouchesDown: () => chain(),
    enabled: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    minDistance: () => chain(),
    minDuration: () => chain(),
  });
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Tap: chain,
      Pinch: chain,
      LongPress: chain,
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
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
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: number) => ({ value: v }),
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
    Platform: { OS: 'ios' },
    Dimensions: {
      get: () => mockWin,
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
jest.mock('../src/screens/BookView', () => ({ BookView: () => null }));
jest.mock('../src/screens/BookTransition', () => ({ BookTransition: () => null }));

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

  it('角色本仅允许跳转到已拆页，未拆页保持禁用', withDom(async (container, root) => {
    const setPage = jest.fn();
    mockApp = {
      pencilSessionKey: 's1',
      pencilRoleKey: 'r1',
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
      pendingToast: null,
      setPage,
      setHandbookPage: jest.fn(),
      setTruthPage: jest.fn(),
      setBookViewOpen: jest.fn(),
      toggleImmersive: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      readerNotes: { strokesFor: () => [], draftFor: () => null, clearPageStrokes: jest.fn() },
    };

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    const pnoBtn = container.querySelector('button[aria-label="当前第 1 页，共 5 页，点击跳转页码"]') as HTMLButtonElement;
    expect(pnoBtn).not.toBeNull();

    await act(async () => {
      pnoBtn.click();
    });

    const scrollStyle = JSON.parse(container.querySelector('[data-testid="jump-scroll"]')!.getAttribute('data-style')!);
    expect(typeof scrollStyle.width).toBe('number');
    expect(typeof scrollStyle.height).toBe('number');
    expect(scrollStyle.height).toBeGreaterThan(100);

    expect(container.textContent).not.toContain('拆到第');
    const openRound = jest.fn(async () => true);
    mockApp = { ...mockApp, availableBookRounds: ['round-1', 'round-2'], openRound };
    await act(async () => { root.render(React.createElement(ReaderScreen, { mode: 'role' })); });
    const first = container.querySelector('button[aria-label="拆到第一回合末"]') as HTMLButtonElement;
    const second = container.querySelector('button[aria-label="拆到第二回合末"]') as HTMLButtonElement;
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    await act(async () => { second.click(); });
    expect(openRound).toHaveBeenCalledWith('round-2');
    expect(setPage).not.toHaveBeenCalled();
    mockApp = { ...mockApp, availableBookRounds: [] };
    await act(async () => { root.render(React.createElement(ReaderScreen, { mode: 'role' })); });
    expect(container.textContent).not.toContain('拆到第');

    const page4Btn = container.querySelector('button[aria-label="第 4 页，尚未拆封"]') as HTMLButtonElement;
    expect(page4Btn.disabled).toBe(true);
    await act(async () => {
      page4Btn.click();
    });
    expect(setPage).not.toHaveBeenCalled();

    const page2Btn = container.querySelector('button[aria-label="跳转到第 2 页"]') as HTMLButtonElement;
    expect(page2Btn.disabled).toBe(false);
    const cell2Style = JSON.parse(page2Btn.getAttribute('data-style')!);
    expect(typeof cell2Style.width).toBe('number');
    expect(typeof cell2Style.height).toBe('number');
    expect(cell2Style.width).toBeGreaterThan(60);
    expect(cell2Style.height).toBeGreaterThan(80);

    await act(async () => {
      page2Btn.click();
    });
    expect(setPage).toHaveBeenCalledWith(2);
  }));

  it('有公开封面时跳页网格包含独立封面、自动定位当前页且服务端模式不请求未拆页', withDom(async (container, root) => {
    const setPage = jest.fn((p: number) => {
      mockApp.page = p;
    });
    mockWin = { width: 768, height: 1024 };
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
      bookViewOpen: false,
      immersive: false,
      night: 'off',
      showDemoMode: false,
      api: { device: 'dev', secret: 'sec' },
      pendingToast: null,
      setPage,
      setHandbookPage: jest.fn(),
      setTruthPage: jest.fn(),
      setBookViewOpen: jest.fn(),
      toggleImmersive: jest.fn(),
      setPencilToolPickerVisible: jest.fn(),
      readerNotes: { strokesFor: () => [], draftFor: () => null, clearPageStrokes: jest.fn() },
    };

    await act(async () => {
      root.render(React.createElement(ReaderScreen, { mode: 'role' }));
    });

    const pnoBtn = container.querySelector('button[aria-label="当前第 14 页，共 18 页，点击跳转页码"]') as HTMLButtonElement;
    await act(async () => {
      pnoBtn.click();
    });

    // 滚动在下一帧或 16ms 后执行，慢机器上要等它发生。
    for (let i = 0; i < 50 && mockScrollTo.mock.calls.length === 0; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    // 自动定位当前页（第 14 页位于靠后行，scrollTo 应滚到 > 0）
    expect(mockScrollTo).toHaveBeenCalled();
    const lastScrollCall = mockScrollTo.mock.calls[mockScrollTo.mock.calls.length - 1]?.[0];
    expect(lastScrollCall?.y).toBeGreaterThan(0);

    // 未拆封的第 16/17/18 页不得向服务端请求图片
    const requestedPages = mockPageImageSource.mock.calls.map((c) => c[2]);
    expect(requestedPages).not.toContain(16);
    expect(requestedPages).not.toContain(17);
    expect(requestedPages).not.toContain(18);

    // 选中态标在第 14 页
    expect(container.querySelector('[data-testid="jump-cell-14"]')?.getAttribute('aria-selected')).toBe('true');

    // 可直接点击独立封面返回封面
    const coverCell = container.querySelector('[data-testid="jump-cell-cover"]') as HTMLButtonElement;
    expect(coverCell).not.toBeNull();
    await act(async () => {
      coverCell.click();
    });

    expect(container.querySelector('[data-testid="jump-modal"]')).toBeNull();
    expect(container.querySelector('button[aria-label="当前在封面，共 18 页，点击跳转页码"]')).not.toBeNull();
  }));
});

function makeReaderViewProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  const pages: ReaderPageItem[] = [
    { index: 0, pageNum: 0, isCover: true, source: null },
    { index: 1, pageNum: 1, source: null, bookmarked: true, annotated: false },
    { index: 2, pageNum: 2, source: null, bookmarked: false, annotated: true },
    { index: 3, pageNum: 3, source: null, bookmarked: true, annotated: true },
    { index: 4, pageNum: 4, source: null, bookmarked: true, annotated: true },
    { index: 5, pageNum: 5, source: null },
  ];
  return {
    section: 'book',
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
    pages,
    displayTotalPages: 5,
    currentIndex: 2,
    onChangeIndex: jest.fn(),
    openedPages: 3,
    onUnsealPage: jest.fn(),
    layout: 'orig',
    onChangeLayout: jest.fn(),
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#121715',
    penBarOpen: false,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    onTogglePenBar: jest.fn(),
    onChangePenTool: jest.fn(),
    onChangePenColor: jest.fn(),
    onCommitStroke: jest.fn(),
    onEraseAt: jest.fn(),
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    onClearPage: jest.fn(),
    noteEntries: [],
    noteDraft: '',
    onAddNote: jest.fn(),
    onChangeNoteDraft: jest.fn(),
    onRemoveNote: jest.fn(),
    onToggleBookmark: jest.fn(),
    ...overrides,
  };
}

describe('ReaderView 书签、跳页筛选与文字笔记抽屉', () => {
  beforeEach(() => {
    mockWin = { width: 1180, height: 820 };
    mockBackHandlers.length = 0;
    mockKeyboardListeners.clear();
  });

  it('封面与未拆封页屏蔽书签和笔记按钮，已拆封正文页正常触发书签切换', withDom(async (container, root) => {
    const onToggleBookmark = jest.fn();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderViewProps({ currentIndex: 0, onToggleBookmark })} />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="reader-bookmark-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="reader-notes-btn"]')).toBeNull();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderViewProps({ currentIndex: 4, openedPages: 3, onToggleBookmark })} />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="reader-bookmark-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="reader-notes-btn"]')).toBeNull();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderViewProps({ currentIndex: 2, openedPages: 3, onToggleBookmark })} />
        </V2Provider>,
      );
    });
    const bookmarkBtn = container.querySelector('[data-testid="reader-bookmark-btn"]') as HTMLButtonElement;
    const notesBtn = container.querySelector('[data-testid="reader-notes-btn"]') as HTMLButtonElement;
    expect(bookmarkBtn).not.toBeNull();
    expect(notesBtn).not.toBeNull();

    await act(async () => {
      bookmarkBtn.click();
    });
    expect(onToggleBookmark).toHaveBeenCalledWith(2);
  }));

  it('跳页网格展示书签与批注角标并按全部/书签/有批注筛选，且不暴露未拆封页', withDom(async (container, root) => {
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeReaderViewProps({ jumpOpen: true, openedPages: 3 })} />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="jump-badge-bookmark-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-bookmark-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-annotated-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-annotated-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-bookmark-4"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-annotated-4"]')).toBeNull();

    const bookmarkedTab = container.querySelector('[data-testid="jump-filter-bookmarked"]') as HTMLButtonElement;
    await act(async () => {
      bookmarkedTab.click();
    });
    expect(container.querySelector('[data-testid="jump-cell-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-2"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-4"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-cover"]')).toBeNull();

    const annotatedTab = container.querySelector('[data-testid="jump-filter-annotated"]') as HTMLButtonElement;
    await act(async () => {
      annotatedTab.click();
    });
    expect(container.querySelector('[data-testid="jump-cell-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-4"]')).toBeNull();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              jumpOpen: true,
              pages: [
                { index: 0, pageNum: 0, isCover: true, source: null },
                { index: 1, pageNum: 1, source: null, bookmarked: false, annotated: false },
              ],
            })}
          />
        </V2Provider>,
      );
    });
    await act(async () => {
      (container.querySelector('[data-testid="jump-filter-bookmarked"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="jump-empty-state"]')?.textContent).toContain('还没有添加书签');
  }));

  it('文字笔记抽屉支持本页/全部切换、点击跳转、新建/删除笔记与返回键关闭', withDom(async (container, root) => {
    const onChangeIndex = jest.fn();
    const onAddNote = jest.fn();
    const onChangeNoteDraft = jest.fn();
    const onRemoveNote = jest.fn();
    const entries: ReaderNoteEntry[] = [
      { id: 'n1', pageNum: 2, text: '壁炉钟表停在十一点一刻', createdAt: '09:14' },
      { id: 'n2', pageNum: 3, text: '密信编号对应十年前', createdAt: '09:18' },
    ];

    const renderWithDraft = async (draft: string) => {
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <ReaderView
              {...makeReaderViewProps({
                currentIndex: 2,
                openedPages: 3,
                noteEntries: entries,
                noteDraft: draft,
                onChangeIndex,
                onAddNote,
                onChangeNoteDraft,
                onRemoveNote,
              })}
            />
          </V2Provider>,
        );
      });
    };

    await renderWithDraft('管家口供有矛盾');

    const notesBtn = container.querySelector('[data-testid="reader-notes-btn"]') as HTMLButtonElement;
    await act(async () => {
      notesBtn.click();
    });

    expect(container.querySelector('[data-testid="reader-notes-drawer"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-item-n1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-item-n2"]')).toBeNull();

    await act(async () => {
      (container.querySelector('[data-testid="notes-save-btn"]') as HTMLButtonElement).click();
    });
    expect(onAddNote).toHaveBeenCalledWith('管家口供有矛盾', 2);

    await act(async () => {
      (container.querySelector('[data-testid="note-delete-n1"]') as HTMLButtonElement).click();
    });
    expect(onRemoveNote).toHaveBeenCalledWith('n1');

    await act(async () => {
      (container.querySelector('[data-testid="notes-scope-all"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="note-item-n2"]')).not.toBeNull();

    await act(async () => {
      (container.querySelector('[data-testid="note-item-n2"]') as HTMLButtonElement).click();
    });
    expect(onChangeIndex).toHaveBeenCalledWith(3);
    expect(container.querySelector('[data-testid="reader-notes-drawer"]')).toBeNull();

    // 重新打开后通过 Android 返回键关闭抽屉
    await act(async () => {
      (container.querySelector('[data-testid="reader-notes-btn"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="reader-notes-drawer"]')).not.toBeNull();
    const notesBack = [...mockBackHandlers].reverse().find(h => h.priority === 35 && h.enabled);
    expect(notesBack).toBeDefined();
    await act(async () => {
      expect(notesBack!.handler()).toBe(true);
    });
    expect(container.querySelector('[data-testid="reader-notes-drawer"]')).toBeNull();
  }));

  it('笔记抽屉纵深过滤未拆封页与封面笔记，阻止展示、计数与跳转', withDom(async (container, root) => {
    const onChangeIndex = jest.fn();
    const entries: ReaderNoteEntry[] = [
      { id: 'n-cover', pageNum: 0, text: '封面剧透测试', createdAt: '09:00' },
      { id: 'n-open', pageNum: 2, text: '已拆封页合法笔记', createdAt: '09:10' },
      { id: 'n-sealed', pageNum: 4, text: '未拆封页剧透内容', createdAt: '09:20' },
    ];

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              currentIndex: 2,
              openedPages: 3,
              notesOpen: true,
              noteEntries: entries,
              onChangeIndex,
            })}
          />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="note-item-n-open"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-item-n-sealed"]')).toBeNull();
    expect(container.querySelector('[data-testid="note-item-n-cover"]')).toBeNull();
    expect(container.querySelector('[data-testid="notes-count-label"]')?.textContent).toBe('1 条记录');

    await act(async () => {
      (container.querySelector('[data-testid="notes-scope-all"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="note-item-n-open"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="note-item-n-sealed"]')).toBeNull();
    expect(container.querySelector('[data-testid="note-item-n-cover"]')).toBeNull();
    expect(container.textContent).not.toContain('未拆封页剧透内容');
    expect(container.textContent).not.toContain('封面剧透测试');
    expect(container.querySelector('[data-testid="notes-count-label"]')?.textContent).toBe('1 条记录');
    expect(onChangeIndex).not.toHaveBeenCalled();
  }));

  it('笔记输入触发 onChangeNoteDraft，空白草稿禁用保存按钮且不触发 onAddNote', withDom(async (container, root) => {
    const onChangeNoteDraft = jest.fn();
    const onAddNote = jest.fn();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              currentIndex: 2,
              openedPages: 3,
              notesOpen: true,
              noteDraft: '   \n\t  ',
              onChangeNoteDraft,
              onAddNote,
            })}
          />
        </V2Provider>,
      );
    });

    const saveBtn = container.querySelector('[data-testid="notes-save-btn"]') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    await act(async () => {
      saveBtn.click();
    });
    expect(onAddNote).not.toHaveBeenCalled();

    const input = container.querySelector('[data-testid="notes-draft-input"]') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(input.ownerDocument.defaultView!.HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, '书房暗格钥匙在花瓶后');
      input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
    });
    expect(onChangeNoteDraft).toHaveBeenCalledWith('书房暗格钥匙在花瓶后');
  }));

  it('软键盘弹起时笔记抽屉抬升底部边距，打开抽屉时隐藏画笔工具栏，空页面跳页文案准确', withDom(async (container, root) => {
    // 1. 笔工具栏在笔记抽屉关闭时可见，打开时隐藏
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              currentIndex: 2,
              openedPages: 3,
              penBarOpen: true,
              notesOpen: false,
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="pen-toolbar"]')).not.toBeNull();

    // 打开跳页网格时同样收起画笔悬浮条，避免遮挡右侧缩略页
    await act(async () => {
      (container.querySelector('[data-testid="reader-jump-btn"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="reader-jump-overlay"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="pen-toolbar"]')).toBeNull();
    await act(async () => {
      (container.querySelector('[data-testid="jump-close-btn"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="pen-toolbar"]')).not.toBeNull();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              currentIndex: 2,
              openedPages: 3,
              penBarOpen: true,
              notesOpen: true,
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="pen-toolbar"]')).toBeNull();

    // 2. 横屏与竖屏下软键盘弹起时 notesPanel paddingBottom 抬升以避让键盘，收起时恢复
    const getPanelPadBottom = () =>
      JSON.parse(container.querySelector('[data-testid="reader-notes-panel"]')!.getAttribute('data-style')!).paddingBottom as number;

    const basePad = getPanelPadBottom();
    await act(async () => {
      mockKeyboardListeners.get('keyboardWillChangeFrame')?.forEach(cb =>
        cb({ endCoordinates: { height: 340, screenY: 820 - 340, width: 1180 } }),
      );
    });
    expect(getPanelPadBottom()).toBeGreaterThanOrEqual(352);

    await act(async () => {
      mockKeyboardListeners.get('keyboardWillHide')?.forEach(cb => cb());
    });
    expect(getPanelPadBottom()).toBe(basePad);

    mockWin = { width: 768, height: 1024 };
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              currentIndex: 2,
              openedPages: 3,
              notesOpen: true,
            })}
          />
        </V2Provider>,
      );
    });
    await act(async () => {
      mockKeyboardListeners.get('keyboardWillChangeFrame')?.forEach(cb =>
        cb({ endCoordinates: { height: 310, screenY: 1024 - 310, width: 768 } }),
      );
    });
    expect(getPanelPadBottom()).toBeGreaterThanOrEqual(322);

    // 3. pages 为空且筛选为“全部”时跳页网格显示“还没有页面”而非“还没有批注或笔记”
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeReaderViewProps({
              jumpOpen: true,
              pages: [],
              currentIndex: 0,
              openedPages: 0,
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="jump-empty-state"]')?.textContent).toBe('还没有页面');
  }));

  it('Android 软键盘覆盖模式抬升并在收起时恢复，resize 模式下无论尺寸先缩还是事件先到均无双重留白', withDom(async (container, root) => {
    const prevOS = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      const renderOpen = async () => {
        await act(async () => {
          root.render(
            <V2Provider dark glass="regular" reduced>
              <ReaderView
                {...makeReaderViewProps({
                  currentIndex: 2,
                  openedPages: 3,
                  notesOpen: true,
                })}
              />
            </V2Provider>,
          );
        });
      };

      const getPanelPadBottom = () =>
        JSON.parse(container.querySelector('[data-testid="reader-notes-panel"]')!.getAttribute('data-style')!).paddingBottom as number;

      // 1. Android 无窗口 resize（覆盖式软键盘）：keyboardDidShow 抬升，keyboardDidHide 恢复基线
      mockWin = { width: 1180, height: 820 };
      await renderOpen();
      const basePad = getPanelPadBottom();
      expect(mockKeyboardListeners.get('keyboardDidShow')?.size).toBe(1);
      expect(mockKeyboardListeners.get('keyboardDidHide')?.size).toBe(1);

      await act(async () => {
        mockKeyboardListeners.get('keyboardDidShow')?.forEach(cb =>
          cb({ endCoordinates: { height: 320, screenY: 820 - 320, width: 1180 } }),
        );
      });
      expect(getPanelPadBottom()).toBeGreaterThanOrEqual(332);

      await act(async () => {
        mockKeyboardListeners.get('keyboardDidHide')?.forEach(cb => cb());
      });
      expect(getPanelPadBottom()).toBe(basePad);

      // 2. Android resize 模式：窗口高度 h 先缩小，随后 keyboardDidShow 到达 -> 保持基线无双重留白
      mockWin = { width: 1180, height: 500 };
      await renderOpen();
      await act(async () => {
        mockKeyboardListeners.get('keyboardDidShow')?.forEach(cb =>
          cb({ endCoordinates: { height: 320, screenY: 500, width: 1180 } }),
        );
      });
      expect(getPanelPadBottom()).toBe(basePad);

      await act(async () => {
        mockKeyboardListeners.get('keyboardDidHide')?.forEach(cb => cb());
      });
      mockWin = { width: 1180, height: 820 };
      await renderOpen();
      expect(getPanelPadBottom()).toBe(basePad);

      // 3. Android resize 竞态：keyboardDidShow 先于 h 缩小触发，随后下一帧 h 缩小 -> 立即回落到基线无双重留白，且不丢失 keyboardDidHide 监听
      const hideListenerBeforeResize = Array.from(mockKeyboardListeners.get('keyboardDidHide') ?? [])[0];
      expect(hideListenerBeforeResize).toBeDefined();

      await act(async () => {
        mockKeyboardListeners.get('keyboardDidShow')?.forEach(cb =>
          cb({ endCoordinates: { height: 320, screenY: 500, width: 1180 } }),
        );
      });
      expect(getPanelPadBottom()).toBeGreaterThanOrEqual(332);

      mockWin = { width: 1180, height: 500 };
      await renderOpen();
      expect(getPanelPadBottom()).toBe(basePad);

      // 确认 h 变化未卸载/重订阅监听，keyboardDidHide 仍为同一个回调且正常工作
      const hideListenerAfterResize = Array.from(mockKeyboardListeners.get('keyboardDidHide') ?? [])[0];
      expect(hideListenerAfterResize).toBe(hideListenerBeforeResize);

      await act(async () => {
        mockKeyboardListeners.get('keyboardDidHide')?.forEach(cb => cb());
      });
      mockWin = { width: 1180, height: 820 };
      await renderOpen();
      expect(getPanelPadBottom()).toBe(basePad);
    } finally {
      (Platform as { OS: string }).OS = prevOS;
    }
  }));
});
