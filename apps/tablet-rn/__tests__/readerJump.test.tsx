import React, { act } from 'react';
import { ReaderScreen } from '../src/screens/ReaderScreen';
import {
  clearCoverPositionsForTest,
  computeJumpAutoScrollY,
  computeJumpGridLayout,
} from '../src/utils/readerLayout';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockWin = { width: 1180, height: 820 };
const mockScrollTo = jest.fn();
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

jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));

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
    default: { View: AnimatedView },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
    runOnJS: (fn: (...args: any[]) => unknown) => fn,
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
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
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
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
      children?: React.ReactNode;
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
          onClick: onPress,
          disabled,
          'aria-label': accessibilityLabel,
          'aria-selected': accessibilityState?.selected,
          'data-testid': testID,
          'data-style': JSON.stringify(flatten(typeof style === 'function' ? style({ pressed: false }) : style)),
        },
        children,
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
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
    panel: '#2A1016',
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
