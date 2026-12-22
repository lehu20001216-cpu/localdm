import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'ios' | 'android' | 'web' = 'android';
let mockWindow = { width: 1280, height: 800 };
let mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
let mockKeyboardInset = { value: 0 };
const mockKeyboardListeners = new Map<string, Set<(...args: any[]) => void>>();
const mockBackListeners = new Set<() => boolean>();

jest.mock('expo-navigation-bar', () => {
  const React = require('react');
  return {
    NavigationBar: ({ hidden, style }: any) =>
      React.createElement('div', { 'data-testid': 'android-nav-bar', 'data-hidden': String(hidden), 'data-style': style }),
  };
});

jest.mock('expo-keep-awake', () => ({
  useKeepAwake: () => {},
}));

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: any) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('expo-blur', () => ({
  BlurView: () => null,
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: () => null,
}));

jest.mock('expo-image', () => ({
  Image: () => null,
}));

jest.mock('expo-symbols', () => {
  const React = require('react');
  return {
    SymbolView: ({ name, tintColor }: any) =>
      React.createElement('span', { 'data-testid': 'sf-symbol', 'data-name': name, 'data-tint': tintColor }),
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const make = (tag: string) => ({ children, ...props }: any) =>
    React.createElement('span', { 'data-svg': tag, 'data-props': JSON.stringify(props) }, children);
  return {
    __esModule: true,
    default: make('Svg'),
    Circle: make('Circle'),
    Defs: make('Defs'),
    Ellipse: make('Ellipse'),
    Line: make('Line'),
    Path: make('Path'),
    Polyline: make('Polyline'),
    RadialGradient: make('RadialGradient'),
    Rect: make('Rect'),
    Stop: make('Stop'),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => new Proxy({}, { get: () => () => chain() });
  return {
    GestureDetector: ({ children }: any) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, Simultaneous: () => chain(), Exclusive: () => chain() },
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    __esModule: true,
    default: {
      View: ({ children, style, testID }: any) =>
        React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
      createAnimatedComponent: (Comp: any) => Comp,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), ease: {}, linear: {} },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useSharedValue: (v: number) => ({ value: v }),
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
  };
});

jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => mockKeyboardInset,
}));

jest.mock('../src/v2/FadeMask', () => ({
  FadeMask: ({ children, style }: any) => {
    const React = require('react');
    return React.createElement('div', { 'data-testid': 'fade-mask', 'data-style': JSON.stringify(style ?? {}) }, children);
  },
}));

jest.mock('../src/components/AndroidLiquidGlass', () =>
  jest.requireActual('../src/components/AndroidLiquidGlass.android'),
);

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (obj: Record<string, unknown>) => obj[mockPlatformOS] ?? obj.default,
    },
    StatusBar: ({ hidden, barStyle }: any) =>
      React.createElement('div', { 'data-testid': 'android-status-bar', 'data-hidden': String(hidden), 'data-bar-style': barStyle }),
    BackHandler: {
      addEventListener: (_event: string, cb: () => boolean) => {
        mockBackListeners.add(cb);
        return { remove: () => mockBackListeners.delete(cb) };
      },
    },
    Keyboard: {
      addListener: (event: string, cb: (...args: any[]) => void) => {
        if (!mockKeyboardListeners.has(event)) mockKeyboardListeners.set(event, new Set());
        mockKeyboardListeners.get(event)!.add(cb);
        return { remove: () => mockKeyboardListeners.get(event)?.delete(cb) };
      },
      dismiss: jest.fn(),
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (s: unknown) => s,
      absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
    },
    useWindowDimensions: () => mockWindow,
    View: ({ children, style, testID, accessibilityRole }: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID, 'data-role': accessibilityRole, 'data-style': JSON.stringify(flatten(style)) },
        children,
      ),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children }: any) => React.createElement('span', null, children),
    TextInput: ({ value, testID, onChangeText }: any) =>
      React.createElement('input', { 'data-testid': testID, value, onChange: (e: any) => onChangeText?.(e.target.value) }),
    Pressable: ({ children, onPress, testID, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        { 'data-testid': testID, 'aria-label': accessibilityLabel, onClick: onPress },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

import { AndroidBars } from '../src/components/AndroidBars.android';
import { AndroidSystemUi } from '../src/components/androidSystemUi';
import { V2Provider, useV2 } from '../src/v2/theme';
import { Dialog, Icon } from '../src/v2/kit';
import { Frame } from '../src/v2/Frame';
import { ClueZoom } from '../src/v2/ClueZoom';
import { ExtraIcon } from '../src/v2-pages/icons';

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

function triggerAndroidBack() {
  for (const cb of mockBackListeners) {
    if (cb()) return true;
  }
  return false;
}

describe('Android v2 Visual & System Parity', () => {
  beforeEach(() => {
    mockPlatformOS = 'android';
    mockWindow = { width: 1280, height: 800 };
    mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
    mockKeyboardInset = { value: 0 };
    mockKeyboardListeners.clear();
    mockBackListeners.clear();
  });

  test('AndroidBars hides both StatusBar and NavigationBar and app.json configures Android 15+ edge-to-edge', withDom(async (container, root) => {
    await act(async () => {
      root.render(<AndroidBars />);
    });
    expect(container.querySelector('[data-testid="android-status-bar"]')?.getAttribute('data-hidden')).toBe('true');
    expect(container.querySelector('[data-testid="android-nav-bar"]')?.getAttribute('data-hidden')).toBe('true');

    const appJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../app.json'), 'utf8'));
    expect(appJson.expo.android.softwareKeyboardLayoutMode).toBe('resize');
    expect(appJson.expo.androidStatusBar.hidden).toBe(true);
    expect(appJson.expo.androidStatusBar.translucent).toBe(true);
    const navPlugin = appJson.expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-navigation-bar');
    expect(navPlugin[1]).toMatchObject({ hidden: true, style: 'auto', enforceContrast: false });
  }));

  test('hardware back closes Dialog and ClueZoom overlays by priority', withDom(async (container, root) => {
    const closeDialog = jest.fn();
    const closeZoom = jest.fn();

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <AndroidSystemUi />
          <Dialog title="确认" body="正文" onClose={closeDialog}>
            <span>ok</span>
          </Dialog>
          <ClueZoom
            album={[{ id: 'c1', group: 'g1', order: 1, ratio: 0.72, backRatio: 0.72, opened: true, hasBack: false, showBack: true, seen: false, fresh: false }]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            image={() => null}
            groupName={() => '客厅'}
            onFlip={jest.fn()}
            onToggleSeen={jest.fn()}
            onClose={closeZoom}
            onShown={jest.fn()}
            onStep={jest.fn()}
          />
        </V2Provider>,
      );
    });

    // ClueZoom (priority 85) intercepts first
    await act(async () => {
      expect(triggerAndroidBack()).toBe(true);
    });
    expect(closeZoom).toHaveBeenCalledTimes(1);
    expect(closeDialog).not.toHaveBeenCalled();

    // Unmount ClueZoom -> Dialog (priority 60) intercepts
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <AndroidSystemUi />
          <Dialog title="确认" body="正文" onClose={closeDialog}>
            <span>ok</span>
          </Dialog>
        </V2Provider>,
      );
    });
    await act(async () => {
      expect(triggerAndroidBack()).toBe(true);
    });
    expect(closeDialog).toHaveBeenCalledTimes(1);
  }));

  test('useV2 and Frame size cleanly across 16:10 (1280x800, 800x1280), 1194x834, and compact 600x960 tablets', withDom(async (container, root) => {
    let latest: ReturnType<typeof useV2> | null = null;
    function Probe() {
      latest = useV2();
      return (
        <Frame
          section="talk"
          onSection={jest.fn()}
          fresh={[]}
          seat={{ name: '林晚', avatar: null, admin: true }}
          onSeat={jest.fn()}
          onDevices={jest.fn()}
          phase={{ number: 2, name: '第一次自由讨论' }}
          onPhase={jest.fn()}
          network="online"
          onReconnect={jest.fn()}
          onSettings={jest.fn()}
        >
          <span>body</span>
        </Frame>
      );
    }

    const cases = [
      { w: 1280, h: 800, insets: { top: 0, bottom: 0, left: 24, right: 0 } },
      { w: 800, h: 1280, insets: { top: 24, bottom: 16, left: 0, right: 0 } },
      { w: 1194, h: 834, insets: { top: 20, bottom: 20, left: 0, right: 0 } },
      { w: 600, h: 960, insets: { top: 24, bottom: 16, left: 0, right: 0 } },
    ];

    for (const tc of cases) {
      mockWindow = { width: tc.w, height: tc.h };
      mockInsets = tc.insets;
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced>
            <Probe />
          </V2Provider>,
        );
      });
      expect(latest!.s).toBeGreaterThanOrEqual(0.6);
      expect(latest!.s).toBeLessThanOrEqual(1.25);
      expect(latest!.dl).toBe(tc.insets.left);
      expect(latest!.dr).toBe(tc.insets.right);
      const rail = JSON.parse(container.querySelector('[data-testid="v3-rail"]')!.getAttribute('data-style')!);
      expect(tc.w > tc.h ? rail.width : rail.height).toBe(tc.w > tc.h ? 88 + tc.insets.left : 96 + Math.max(0, tc.insets.bottom - 8));
    }
  }));

  test('Icon and ExtraIcon render crisp Lucide SVGs with explicit stroke props on Android, and SymbolView on iOS', withDom(async (container, root) => {
    mockPlatformOS = 'android';
    await act(async () => {
      root.render(
        <>
          <Icon name="set" size={23} color="#f4ece1" />
          <ExtraIcon name="pen" size={23} color="#edd19a" />
        </>,
      );
    });
    expect(container.querySelector('[data-testid="sf-symbol"]')).toBeNull();
    const paths = container.querySelectorAll('[data-svg="Path"]');
    expect(paths.length).toBeGreaterThanOrEqual(2);
    for (const p of Array.from(paths)) {
      const props = JSON.parse(p.getAttribute('data-props')!);
      expect(props.strokeWidth).toBe(1.65);
      expect(props.strokeLinecap).toBe('round');
      expect(props.strokeLinejoin).toBe('round');
      expect(props.stroke).toBeTruthy();
    }

    mockPlatformOS = 'ios';
    await act(async () => {
      root.render(
        <>
          <Icon name="set" size={23} color="#f4ece1" />
          <ExtraIcon name="pen" size={23} color="#edd19a" />
        </>,
      );
    });
    expect(container.querySelectorAll('[data-testid="sf-symbol"]').length).toBe(2);
  }));
});
