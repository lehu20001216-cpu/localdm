import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import {
  V3_DIM,
  V3_LIT,
  V3_SHARED,
  V3Provider,
  V3SessionBridgeProvider,
  V3Button,
  V3TextButton,
  V3IconButton,
  V3MicButton,
  V3HoldButton,
  V3GlassCapsule,
  V3Panel,
  V3Modal,
  V3Drawer,
  V3MenuRow,
  V3Switch,
  V3SegmentedControl,
  V3Highlight,
  V3Dot,
  V3_RAIL_WIDTH,
  V3_RAIL_BOTTOM_HEIGHT,
  resolveV3Colors,
} from '../src/v3';
import { V2Provider } from '../src/v2/theme';
import { Frame, type V2Section } from '../src/v2/Frame';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function toLinear(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const [rawR, rawG, rawB] = hexToRgb(hex);
  return 0.2126 * toLinear(rawR) + 0.7152 * toLinear(rawG) + 0.0722 * toLinear(rawB);
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

let mockWindow = { width: 1194, height: 834 };

jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('expo-symbols', () => ({
  SymbolView: () => null,
}));

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = React.forwardRef(({ children, style, testID, ...rest }: any, ref: any) =>
    React.createElement('div', { ref, 'data-testid': testID, style, ...rest }, children),
  );
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: {
      linear: (t: number) => t,
      bezier: () => (t: number) => t,
      out: (fn: (t: number) => number) => fn,
      quad: (t: number) => t * t,
    },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    useSharedValue: (init: number) => React.useRef({ value: init }).current,
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (to: number) => to,
    cancelAnimation: () => {},
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children, ...rest }: { children?: React.ReactNode }) =>
    React.createElement(tag, rest, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    Line: shape('line'),
    Path: shape('path'),
    Polyline: shape('polyline'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (!style) return {};
    if (Array.isArray(style)) {
      return style.reduce<Record<string, unknown>>(
        (acc, item) => Object.assign(acc, flatten(item)),
        {},
      );
    }
    return typeof style === 'object' ? { ...(style as Record<string, unknown>) } : {};
  };
  const make = (tag: string) =>
    React.forwardRef(({
      children,
      style,
      testID,
      onPress,
      onPressIn,
      onPressOut,
      onKeyDown,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      accessibilityState,
      hitSlop: _hitSlop,
      accessibilityViewIsModal: _modal,
      accessibilityElementsHidden: _hidden,
      importantForAccessibility: _ifa,
      numberOfLines: _nol,
      ellipsizeMode: _em,
      pointerEvents: _pe,
      showsHorizontalScrollIndicator: _shsi,
      showsVerticalScrollIndicator: _svsi,
      contentContainerStyle: _ccs,
      horizontal: _horiz,
      keyboardShouldPersistTaps: _kspt,
      accessibilityHint: _hint,
      accessibilityLiveRegion: _lr,
      selectable: _sel,
      ...rest
    }: any, ref: any) => {
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      const resolvedChildren = typeof children === 'function' ? children({ pressed: false }) : children;
      return React.createElement(
        tag,
        {
          ref,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'aria-disabled': disabled ? 'true' : undefined,
          'aria-selected': accessibilityState?.selected ? 'true' : undefined,
          'aria-checked': accessibilityState?.checked !== undefined ? String(accessibilityState.checked) : undefined,
          role: accessibilityRole,
          style: flatten(resolvedStyle),
          onClick: disabled ? undefined : onPress,
          onMouseDown: disabled ? undefined : onPressIn,
          onMouseUp: disabled ? undefined : onPressOut,
          onKeyDown,
          ...rest,
        },
        resolvedChildren,
      );
    });
  return {
    Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj.web ?? obj.default },
    StyleSheet: {
      create: <T,>(s: T): T => s,
      flatten,
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
    AppState: {
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => mockWindow,
    View: make('div'),
    Text: make('span'),
    Pressable: make('button'),
    ScrollView: make('div'),
    Image: ({ source, testID, style }: any) =>
      React.createElement('img', {
        'data-testid': testID,
        src: source?.uri ?? '',
        style: flatten(style),
      }),
    Modal: ({ visible, children }: any) => (visible ? React.createElement('div', { 'data-testid': 'rn-modal' }, children) : null),
    ActivityIndicator: () => React.createElement('span', { 'data-testid': 'spinner' }),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactElement) {
  act(() => {
    root.render(node);
  });
}

beforeEach(() => {
  mockWindow = { width: 1194, height: 834 };
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  dom.window.close();
});

describe('V3 theme tokens and V5 fixed palette', () => {
  test('exposes exact third-edition .lit and .dim fixed tokens with AA contrast', () => {
    expect(V3_LIT.bg).toBe('#dfe4dd');
    expect(V3_LIT.bg2).toBe('#d3dad2');
    expect(V3_LIT.sf).toBe('#eef1eb');
    expect(V3_LIT.fg).toBe('#17201c');
    expect(V3_LIT.fg2).toBe('#4a5751');
    expect(V3_LIT.fg3).toBe('#6b776f');

    expect(V3_DIM.bg).toBe('#1a2420');
    expect(V3_DIM.bg2).toBe('#141c19');
    expect(V3_DIM.sf).toBe('#26322d');
    expect(V3_DIM.fg).toBe('#eceee6');
    expect(V3_DIM.fg2).toBe('#b4beb6');
    expect(V3_DIM.fg3).toBe('#8a968e');

    expect(V3_SHARED.mark).toBe('#e6d35a');
    expect(V3_SHARED.ink).toBe('#17201c');
    expect(V3_SHARED.paper).toBe('#f6f6f1');

    expect(resolveV3Colors('lit').bg).toBe(V3_LIT.bg);
    expect(resolveV3Colors('dim').bg).toBe(V3_DIM.bg);

    // Primary and secondary ink contrast >= 4.5 on surface and background
    expect(contrastRatio(V3_LIT.fg, V3_LIT.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(V3_LIT.fg2, V3_LIT.sf)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(V3_DIM.fg, V3_DIM.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(V3_DIM.fg2, V3_DIM.sf)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(V3_SHARED.ink, V3_SHARED.mark)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('V3 public components', () => {
  test('V3Panel, V3Modal, and V3Drawer keep opaque c.sf regardless of glass mode (V4)', () => {
    mount(
      <V3Provider mode="dim" glass="clear">
        <V3Panel testID="panel">
          <span>正文内容</span>
        </V3Panel>
        <V3Modal visible testID="modal" onClose={() => {}}>
          <span>弹窗正文</span>
        </V3Modal>
        <V3Drawer visible testID="drawer" onClose={() => {}}>
          <span>抽屉正文</span>
        </V3Drawer>
        <V3GlassCapsule testID="capsule">
          <span>悬浮条</span>
        </V3GlassCapsule>
      </V3Provider>,
    );

    const panel = container.querySelector('[data-testid="panel"]') as HTMLElement;
    const modal = container.querySelector('[data-testid="modal"]') as HTMLElement;
    const drawer = container.querySelector('[data-testid="drawer"]') as HTMLElement;
    const capsule = container.querySelector('[data-testid="capsule"]') as HTMLElement;

    expect(panel.style.backgroundColor).toBe('rgb(38, 50, 45)');
    expect(modal.style.backgroundColor).toBe('rgb(38, 50, 45)');
    expect(drawer.style.backgroundColor).toBe('rgb(38, 50, 45)');
    expect(capsule.style.backgroundColor).not.toBe('rgb(38, 50, 45)');

    // Switching glass to solid switches V3GlassCapsule to opaque c.sf
    mount(
      <V3Provider mode="dim" glass="solid">
        <V3GlassCapsule testID="capsule">
          <span>悬浮条</span>
        </V3GlassCapsule>
      </V3Provider>,
    );
    const solidCapsule = container.querySelector('[data-testid="capsule"]') as HTMLElement;
    expect(solidCapsule.style.backgroundColor).toBe('rgb(38, 50, 45)');
  });

  test('V3Button, V3TextButton, V3IconButton, V3MicButton, V3Switch, V3SegmentedControl, V3MenuRow interact correctly', () => {
    const onPrimary = jest.fn();
    const onText = jest.fn();
    const onIcon = jest.fn();
    const onMic = jest.fn();
    const onSwitch = jest.fn();
    const onSeg = jest.fn();
    const onRow = jest.fn();

    mount(
      <V3Provider mode="lit">
        <V3Button testID="btn-primary" title="主要按钮" onPress={onPrimary} />
        <V3TextButton testID="btn-text" title="文字按钮" onPress={onText} />
        <V3IconButton testID="btn-icon" icon="settings" label="设置" onPress={onIcon} />
        <V3MicButton testID="btn-mic" active={false} onPress={onMic} />
        <V3Switch testID="sw" value={false} onValueChange={onSwitch} label="开关" />
        <V3SegmentedControl
          testID="seg"
          value="a"
          options={[
            { value: 'a', label: '日间' },
            { value: 'b', label: '夜间' },
          ]}
          onChange={onSeg}
        />
        <V3MenuRow testID="row" label="外观" value="日间" onPress={onRow} />
        <V3Highlight testID="hl">第一幕</V3Highlight>
        <V3Dot testID="dot" />
      </V3Provider>,
    );

    const click = (id: string) => {
      const el = container.querySelector(`[data-testid="${id}"]`) as HTMLElement;
      expect(el).not.toBeNull();
      act(() => {
        el.click();
      });
    };

    click('btn-primary');
    click('btn-text');
    click('btn-icon');
    click('btn-mic');
    click('sw');
    click('seg-b');
    click('row');

    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onText).toHaveBeenCalledTimes(1);
    expect(onIcon).toHaveBeenCalledTimes(1);
    expect(onMic).toHaveBeenCalledTimes(1);
    expect(onSwitch).toHaveBeenCalledWith(true);
    expect(onSeg).toHaveBeenCalledWith('b');
    expect(onRow).toHaveBeenCalledTimes(1);

    const hl = container.querySelector('[data-testid="hl"]') as HTMLElement;
    expect(hl.style.backgroundColor).toBe('rgb(230, 211, 90)');
    expect(container.querySelector('[data-testid="dot"]')).not.toBeNull();
  });

  test('V3HoldButton enforces hold duration, cancels on early release, and supports reduced motion', () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const onCancel = jest.fn();

      mount(
        <V3Provider mode="dim" reduced={false}>
          <V3HoldButton
            testID="hold-btn"
            title="按住提交"
            holdMs={800}
            onDone={onDone}
            onCancel={onCancel}
          />
        </V3Provider>,
      );

      const btn = container.querySelector('[data-testid="hold-btn"]') as HTMLElement;

      // Early release at 400ms must cancel and NOT fire onDone
      act(() => {
        btn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      });
      act(() => {
        jest.advanceTimersByTime(400);
      });
      act(() => {
        btn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
      });
      expect(onDone).not.toHaveBeenCalled();
      expect(onCancel).toHaveBeenCalledTimes(1);

      // Full hold >= 800ms fires onDone once
      act(() => {
        btn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      });
      act(() => {
        jest.advanceTimersByTime(850);
      });
      expect(onDone).toHaveBeenCalledTimes(1);

      // Release after completion does not call onCancel
      act(() => {
        btn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
      });
      expect(onCancel).toHaveBeenCalledTimes(1);

      // Reduced motion still enforces holdMs
      const onDoneReduced = jest.fn();
      mount(
        <V3Provider mode="dim" reduced>
          <V3HoldButton
            testID="hold-reduced"
            title="按住提交"
            holdMs={600}
            onDone={onDoneReduced}
          />
        </V3Provider>,
      );
      const reducedBtn = container.querySelector('[data-testid="hold-reduced"]') as HTMLElement;
      act(() => {
        reducedBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      });
      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(onDoneReduced).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(350);
      });
      expect(onDoneReduced).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('V3 rail navigation and top-bar sub-tabs in Frame', () => {
  function renderFrame(opts: {
    section?: V2Section;
    width?: number;
    height?: number;
    hasHandbook?: boolean;
    hasTruth?: boolean;
    viewingTruth?: boolean;
    onSection?: jest.Mock;
    onSelectTruth?: jest.Mock;
    onSettings?: jest.Mock;
    onSeat?: jest.Mock;
    onDevices?: jest.Mock;
    onPhase?: jest.Mock;
    onMic?: jest.Mock;
    fresh?: readonly V2Section[];
  }) {
    mockWindow = { width: opts.width ?? 1194, height: opts.height ?? 834 };
    const onSection = opts.onSection ?? jest.fn();
    const onSelectTruth = opts.onSelectTruth ?? jest.fn();
    const onSettings = opts.onSettings ?? jest.fn();
    const onSeat = opts.onSeat ?? jest.fn();
    const onDevices = opts.onDevices ?? jest.fn();
    const onPhase = opts.onPhase ?? jest.fn();
    const onMic = opts.onMic ?? jest.fn();

    mount(
      <V3SessionBridgeProvider
        value={{
          hasHandbook: opts.hasHandbook ?? true,
          hasTruth: opts.hasTruth ?? true,
          viewingTruth: opts.viewingTruth ?? false,
          onSelectTruth,
          onMic,
        }}
      >
        <V2Provider dark glass="regular" reduced={false}>
          <Frame
            seat={{ name: '林医生', avatar: null, admin: true }}
            phase={{ number: 1, name: '第一幕' }}
            onPhase={onPhase}
            countdownText="03:00"
            network="online"
            onReconnect={() => {}}
            section={opts.section ?? 'book'}
            onSection={onSection}
            fresh={opts.fresh ?? ['cards', 'whisper']}
            onSettings={onSettings}
            onSeat={onSeat}
            onDevices={onDevices}
          >
            <div data-testid="page-content">正文页面</div>
          </Frame>
        </V2Provider>
      </V3SessionBridgeProvider>,
    );

    return { onSection, onSelectTruth, onSettings, onSeat, onDevices, onPhase, onMic };
  }

  test('renders left 88px v3-rail in landscape and bottom 96px v3-rail in portrait', () => {
    renderFrame({ width: 1194, height: 834 });
    const railLandscape = container.querySelector('[data-testid="v3-rail"]') as HTMLElement;
    expect(railLandscape).not.toBeNull();
    expect(railLandscape.style.width).toBe(`${V3_RAIL_WIDTH}px`);

    // 3 primary rail items: 读 / 查 / 说
    expect(container.querySelector('[data-testid="v3-rail-read"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-investigate"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-talk"]')).not.toBeNull();

    // Unread dots aggregated onto 查 (cards) and 说 (whisper)
    expect(container.querySelector('[data-testid="v3-rail-dot-read"]')).toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-dot-investigate"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-rail-dot-talk"]')).not.toBeNull();

    renderFrame({ width: 834, height: 1194 });
    const railPortrait = container.querySelector('[data-testid="v3-rail"]') as HTMLElement;
    expect(railPortrait).not.toBeNull();
    expect(railPortrait.style.height).toBe(`${V3_RAIL_BOTTOM_HEIGHT}px`);
  });

  test('switches all 7 sections plus Truth via rail + top-bar sub-tabs and keeps settings/seat/devices/mic reachable', () => {
    const onSection = jest.fn();
    const onSelectTruth = jest.fn();
    const onSettings = jest.fn();
    const onSeat = jest.fn();
    const onDevices = jest.fn();
    const onPhase = jest.fn();
    const onMic = jest.fn();

    renderFrame({
      section: 'book',
      onSection,
      onSelectTruth,
      onSettings,
      onSeat,
      onDevices,
      onPhase,
      onMic,
    });

    // Under 读: 角色本 / 手册 / 真相
    expect(container.querySelector('[data-testid="v3-sub-book"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-manual"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-truth"]')).not.toBeNull();

    act(() => {
      (container.querySelector('[data-testid="v3-sub-manual"]') as HTMLElement).click();
    });
    expect(onSection).toHaveBeenCalledWith('manual');

    act(() => {
      (container.querySelector('[data-testid="v3-sub-truth"]') as HTMLElement).click();
    });
    expect(onSelectTruth).toHaveBeenCalledWith(true);

    // Switch to 查 group -> triggers cards
    act(() => {
      (container.querySelector('[data-testid="v3-rail-investigate"]') as HTMLElement).click();
    });
    expect(onSection).toHaveBeenCalledWith('cards');

    // Render with cards active: sub-tabs 线索 / 黑板 / 时间线
    renderFrame({ section: 'cards', onSection, onSettings, onSeat, onDevices, onPhase, onMic });
    expect(container.querySelector('[data-testid="v3-sub-cards"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-board"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-timeline"]')).not.toBeNull();

    act(() => {
      (container.querySelector('[data-testid="v3-sub-board"]') as HTMLElement).click();
    });
    expect(onSection).toHaveBeenCalledWith('board');

    act(() => {
      (container.querySelector('[data-testid="v3-sub-timeline"]') as HTMLElement).click();
    });
    expect(onSection).toHaveBeenCalledWith('timeline');

    // Render with talk active: sub-tabs 对话 / 只给主持人
    renderFrame({ section: 'talk', onSection, onSettings, onSeat, onDevices, onPhase, onMic });
    expect(container.querySelector('[data-testid="v3-sub-talk"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="v3-sub-whisper"]')).not.toBeNull();

    act(() => {
      (container.querySelector('[data-testid="v3-sub-whisper"]') as HTMLElement).click();
    });
    expect(onSection).toHaveBeenCalledWith('whisper');

    // Settings (V2), seat, devices, phase, mic all reachable
    act(() => {
      (container.querySelector('[data-testid="tool-settings-btn"]') as HTMLElement).click();
      (container.querySelector('[data-testid="nav-seat"]') as HTMLElement).click();
      (container.querySelector('[data-testid="nav-admin-devices"]') as HTMLElement).click();
      (container.querySelector('[data-testid="nav-phase"]') as HTMLElement).click();
      (container.querySelector('[data-testid="v3-rail-mic"]') as HTMLElement).click();
    });
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(onSeat).toHaveBeenCalledTimes(1);
    expect(onDevices).toHaveBeenCalledTimes(1);
    expect(onPhase).toHaveBeenCalledTimes(1);
    expect(onMic).toHaveBeenCalledTimes(1);
  });
});
