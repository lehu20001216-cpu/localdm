import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import presets from '../../../design/tokens/runtime-presets.json';
import { mergePalette } from '../src/theme/ThemeContext';
import { V2Provider, V2_PEN, resolveV2Colors } from '../src/v2/theme';
import { normalizeInkPoint, shouldCaptureInk } from '../src/v2-pages/PenToolbar';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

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
jest.mock('expo-symbols', () => {
  const React = require('react');
  return {
    SymbolView: ({ tintColor }: { tintColor?: string }) => React.createElement('span', { 'data-stroke': tintColor }),
  };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
    Path: ({ stroke }: { stroke?: string }) => React.createElement('div', { 'data-stroke': stroke }),
    Polyline: ({ stroke }: { stroke?: string }) =>
      React.createElement('div', { 'data-testid': 'ink-polyline', 'data-stroke': stroke }),
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    onTouchesDown: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      Simultaneous: () => ({}),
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
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement('div', { 'data-testid': testID, 'data-bg': flat?.backgroundColor }, children);
    },
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement('span', { 'data-testid': testID, 'data-color': flat?.color }, children);
    },
    Pressable: ({ children, testID, onPress, onPressIn, onPressOut, disabled, accessibilityLabel, style }: any) => {
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      const flat = Array.isArray(resolvedStyle) ? Object.assign({}, ...resolvedStyle.filter(Boolean)) : resolvedStyle;
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'data-bg': flat?.backgroundColor,
          'aria-label': accessibilityLabel,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
          onMouseDown: () => !disabled && onPressIn?.(),
          onMouseUp: () => onPressOut?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    ScrollView: React.forwardRef(({ children }: { children?: React.ReactNode }, ref: any) => {
      if (ref && typeof ref === 'object') {
        ref.current = { scrollTo: () => {} };
      }
      return React.createElement('div', null, children);
    }),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

const ROLE_PAGES: ReaderPageItem[] = [
  { index: 0, pageNum: 0, isCover: true, source: null },
  { index: 1, pageNum: 1, source: null },
  { index: 2, pageNum: 2, source: null },
  { index: 3, pageNum: 3, source: null },
  { index: 4, pageNum: 4, source: null },
  { index: 5, pageNum: 5, source: null },
];

function makeProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: {
      onSection: jest.fn(),
      fresh: [],
      seat: { name: '小野可可', avatar: null, admin: false },
      onSeat: jest.fn(),
      onDevices: jest.fn(),
      phase: { number: 15, name: '补充调查' },
      onPhase: jest.fn(),
      network: 'online',
      onReconnect: jest.fn(),
      onSettings: jest.fn(),
    },
    pages: ROLE_PAGES,
    displayTotalPages: 42,
    currentIndex: 1,
    onChangeIndex: jest.fn(),
    openedPages: 3,
    unsealHoldMs: 120,
    onUnsealPage: jest.fn(),
    hasTruth: true,
    manualTab: 'manual',
    onChangeManualTab: jest.fn(),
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
    onToggleFingerWriting: jest.fn(),
    onChangePenTool: jest.fn(),
    onChangePenColor: jest.fn(),
    onCommitStroke: jest.fn(),
    onEraseAt: jest.fn(),
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    onClearPage: jest.fn(),
    ...overrides,
  };
}

describe('ReaderView', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('角色本封面不计页数也不封锁；第 4 页未按满不拆封、按满后回调，跳页禁用未到顺序页', () => {
    const dom = setupDom();
    const onUnsealPage = jest.fn();
    const onChangeJumpOpen = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeProps({ currentIndex: 4, openedPages: 3, onUnsealPage, jumpOpen: true, onChangeJumpOpen })} />
        </V2Provider>,
      );
    });

    const sealBtn = dom.window.document.querySelector('[data-testid="reader-seal-4"]') as HTMLButtonElement;
    expect(sealBtn).not.toBeNull();
    // 短按不触发拆封
    act(() => {
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(60);
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onUnsealPage).not.toHaveBeenCalled();

    // 按满后触发拆封第 4 页
    act(() => {
      sealBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(150);
    });
    expect(onUnsealPage).toHaveBeenCalledWith(4);

    // 跳页网格：封面和第 4 页可用，第 5 页尚未轮到必须禁用
    const coverCell = dom.window.document.querySelector('[data-testid="jump-cell-cover"]') as HTMLButtonElement;
    const cell4 = dom.window.document.querySelector('[data-testid="jump-cell-4"]') as HTMLButtonElement;
    const cell5 = dom.window.document.querySelector('[data-testid="jump-cell-5"]') as HTMLButtonElement;
    expect(coverCell.disabled).toBe(false);
    expect(cell4.disabled).toBe(false);
    expect(cell5.disabled).toBe(true);

    // 点跳页空白处直接关闭
    const backdrop = dom.window.document.querySelector('[data-testid="jump-backdrop-close"]') as HTMLButtonElement;
    act(() => {
      backdrop.click();
    });
    expect(onChangeJumpOpen).toHaveBeenCalledWith(false);
  });

  it('手写笔随时可写，手指只在开启「手指书写」后才写', () => {
    expect(shouldCaptureInk('pen', false, false, false)).toBe(true);
    expect(shouldCaptureInk('touch', false, true, false)).toBe(false);
    expect(shouldCaptureInk('touch', true, false, false)).toBe(true);
    expect(shouldCaptureInk('mouse', false, true, true)).toBe(true);
    expect(shouldCaptureInk('mouse', false, false, true)).toBe(false);
  });

  it('手册与真相普通平板无需权限随时可切，不含禁用符号', () => {
    const dom = setupDom();
    const onChangeManualTab = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    const manualPages: ReaderPageItem[] = [
      { index: 0, pageNum: 0, isCover: true, source: null },
      { index: 1, pageNum: 1, source: null },
    ];

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              section: 'manual',
              pages: manualPages,
              currentIndex: 1,
              hasTruth: true,
              manualTab: 'manual',
              onChangeManualTab,
            })}
          />
        </V2Provider>,
      );
    });

    const truthTab = dom.window.document.querySelector('[data-testid="manual-sub-tab-truth"]') as HTMLButtonElement;
    expect(truthTab).not.toBeNull();
    act(() => {
      truthTab.click();
    });
    expect(onChangeManualTab).toHaveBeenCalledWith('truth');

    const text = dom.window.document.body.textContent ?? '';
    expect(text).not.toMatch(/[✓✔→←›]/);
  });

  it('阅读设置支持切到双页跨页与适宽，且点空白关闭', () => {
    const dom = setupDom();
    const onChangeLayout = jest.fn();
    const onClose = jest.fn();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              settingsModal: {
                visible: true,
                layout: 'orig',
                onChangeLayout,
                themeMode: 'night',
                onChangeThemeMode: jest.fn(),
                paperTone: 'orig',
                onChangePaperTone: jest.fn(),
                flipMode: 'swipe',
                onChangeFlipMode: jest.fn(),
                glass: 'regular',
                onChangeGlass: jest.fn(),
                onClose,
              },
            })}
          />
        </V2Provider>,
      );
    });

    const twoBtn = dom.window.document.querySelector('[data-testid="rset-layout-two"]') as HTMLButtonElement;
    const fitBtn = dom.window.document.querySelector('[data-testid="rset-layout-fit"]') as HTMLButtonElement;
    act(() => {
      twoBtn.click();
      fitBtn.click();
    });
    expect(onChangeLayout).toHaveBeenCalledWith('two');
    expect(onChangeLayout).toHaveBeenCalledWith('fit');

    const closeBg = dom.window.document.querySelector('[aria-label="关闭阅读设置"]') as HTMLButtonElement;
    act(() => {
      closeBg.click();
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('封印页在日夜、护眼、夜读与自定义剧本色板下均消费 V2 主题语义色', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const customLight = mergePalette(false, { dark: presets[0]!.themes.dark, light: presets[0]!.themes.light });
    const resolvedLight = resolveV2Colors(false, customLight);

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced palette={customLight}>
          <ReaderView {...makeProps({ currentIndex: 4, openedPages: 3, paperTone: 'orig' })} />
        </V2Provider>,
      );
    });
    let seal = dom.window.document.querySelector('[data-testid="reader-seal-4"]')!;
    expect(seal.getAttribute('data-bg')).toBe(resolvedLight.paper);
    const promptDay = Array.from(seal.querySelectorAll('span')).find(el => el.textContent === '长按拆开');
    expect(promptDay?.getAttribute('data-color')).toBe(resolvedLight.paperInk);

    const resolvedNight = resolveV2Colors(true);
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...makeProps({ currentIndex: 4, openedPages: 3, paperTone: 'nr' })} />
        </V2Provider>,
      );
    });
    seal = dom.window.document.querySelector('[data-testid="reader-seal-4"]')!;
    expect(seal.getAttribute('data-bg')).toBe(resolvedNight.paperNightRead);
    const promptNr = Array.from(seal.querySelectorAll('span')).find(el => el.textContent === '长按拆开');
    expect(promptNr?.getAttribute('data-color')).toBe(resolvedNight.paperNightReadInk);

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced palette={customLight}>
          <ReaderView {...makeProps({ currentIndex: 4, openedPages: 3, paperTone: 'eye' })} />
        </V2Provider>,
      );
    });
    seal = dom.window.document.querySelector('[data-testid="reader-seal-4"]')!;
    expect(seal.getAttribute('data-bg')).toBe(resolvedLight.paperEye);
    const promptEye = Array.from(seal.querySelectorAll('span')).find(el => el.textContent === '长按拆开');
    expect(promptEye?.getAttribute('data-color')).toBe(resolvedLight.paperEyeInk);

    act(() => root.unmount());
  });

  it('夜读纸面将默认墨色笔迹重映射为高对比浅色，原纸保持墨黑，暗色工具条墨色圆点可见且仍回传 V2_PEN.ink', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onChangePenColor = jest.fn();
    const resolvedNight = resolveV2Colors(true);
    const strokesByKey = {
      'role-1': [
        { id: 's-ink', color: V2_PEN.ink, highlighter: false, points: [[10, 10], [20, 20]] as Array<[number, number]> },
        { id: 's-brass', color: V2_PEN.brass, highlighter: false, points: [[30, 30], [40, 40]] as Array<[number, number]> },
      ],
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              currentIndex: 1,
              paperTone: 'nr',
              penBarOpen: true,
              penColor: V2_PEN.ink,
              strokesByKey,
              onChangePenColor,
            })}
          />
        </V2Provider>,
      );
    });

    const nrStrokes = Array.from(dom.window.document.querySelectorAll('[data-testid="ink-polyline"]')).map(el =>
      el.getAttribute('data-stroke'),
    );
    expect(nrStrokes).toContain(resolvedNight.paperNightReadInk);
    expect(nrStrokes).toContain(V2_PEN.brass);
    expect(nrStrokes).not.toContain(V2_PEN.ink);

    const inkBtn = dom.window.document.querySelector('[data-testid="pen-color-ink"]') as HTMLButtonElement;
    expect(inkBtn).not.toBeNull();
    const swatchDot = inkBtn.querySelector('div')!;
    expect(swatchDot.getAttribute('data-bg')).toBe(resolvedNight.pen.ink);
    act(() => inkBtn.click());
    expect(onChangePenColor).toHaveBeenCalledWith(V2_PEN.ink);

    // 暗色主题下切回原纸时，笔迹仍保持深墨色
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              currentIndex: 1,
              paperTone: 'orig',
              penBarOpen: true,
              penColor: V2_PEN.ink,
              strokesByKey,
              onChangePenColor,
            })}
          />
        </V2Provider>,
      );
    });
    const origStrokes = Array.from(dom.window.document.querySelectorAll('[data-testid="ink-polyline"]')).map(el =>
      el.getAttribute('data-stroke'),
    );
    expect(origStrokes).toContain(V2_PEN.ink);
    expect(origStrokes).toContain(V2_PEN.brass);

    act(() => root.unmount());
  });

  it('InkCanvasOverlay 手势辅助函数带有 worklet 指令且 normalizeInkPoint 安全钳制零尺寸', () => {
    const src = readFileSync(join(__dirname, '../src/v2-pages/PenToolbar.tsx'), 'utf8');
    expect(src).toMatch(/export function shouldCaptureInk[\s\S]*?'worklet';/);
    expect(src).toMatch(/export function normalizeInkPoint[\s\S]*?'worklet';/);
    expect(shouldCaptureInk('pen', false, false, false)).toBe(true);
    expect(normalizeInkPoint(50, 70.7, 100, 141.4)).toEqual([50, 70.7]);
    expect(normalizeInkPoint(10, 10, 0, 0)).toEqual([100, 141.4]);
    expect(normalizeInkPoint(-5, -10, 100, 100)).toEqual([0, 0]);
  });

  it('iPad 原生 PencilKit 模式下 penActive 点亮笔按钮并显示清空笔迹，同时保持 JS PenToolbar 隐藏', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const container = dom.window.document;
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              currentIndex: 1,
              stageSlot: <div data-testid="native-stage-slot" />,
              penBarOpen: false,
              penActive: true,
            })}
          />
        </V2Provider>,
      );
    });

    const clearHold = container.querySelector('[data-testid="reader-clear-ink-hold"]');
    const penBtn = container.querySelector('[data-testid="reader-pen-btn"]');
    const jsPenBar = container.querySelector('[data-testid="pen-toolbar"]');
    const activePenStroke = penBtn?.querySelector('[data-stroke]')?.getAttribute('data-stroke');
    expect(clearHold).not.toBeNull();
    expect(activePenStroke).toBeTruthy();
    expect(jsPenBar).toBeNull();

    // 关闭原生笔工具后，清空按钮隐藏且笔按钮不再高亮
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView
            {...makeProps({
              currentIndex: 1,
              stageSlot: <div data-testid="native-stage-slot" />,
              penBarOpen: false,
              penActive: false,
            })}
          />
        </V2Provider>,
      );
    });
    const inactivePenStroke = container
      .querySelector('[data-testid="reader-pen-btn"] [data-stroke]')
      ?.getAttribute('data-stroke');
    expect(container.querySelector('[data-testid="reader-clear-ink-hold"]')).toBeNull();
    expect(inactivePenStroke).toBeTruthy();
    expect(inactivePenStroke).not.toBe(activePenStroke);
    act(() => root.unmount());
  });

  it('跳页网格按有批注筛选仅展示带批注页并渲染金点徽标', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const container = dom.window.document;
    const base = makeProps({ currentIndex: 1, jumpOpen: true });
    const annotatedPages = base.pages.map((pg) =>
      pg.pageNum === 2 || pg.pageNum === 3 ? { ...pg, annotated: true } : { ...pg, annotated: false },
    );
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderView {...base} pages={annotatedPages} />
        </V2Provider>,
      );
    });

    const filterAnnotated = container.querySelector('[data-testid="jump-filter-annotated"]') as HTMLButtonElement;
    expect(filterAnnotated).not.toBeNull();
    act(() => filterAnnotated.click());

    expect(container.querySelector('[data-testid="jump-cell-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-3"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-cell-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-annotated-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="jump-badge-annotated-3"]')).not.toBeNull();
    act(() => root.unmount());
  });
});
