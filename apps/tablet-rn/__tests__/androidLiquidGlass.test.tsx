import React, { act } from 'react';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'ios' | 'android' | 'web' = 'android';
let mockLiquidGlassAvailable = true;
const mockLayoutHandlers = new Set<(e: { nativeEvent: { layout: { width: number; height: number } } }) => void>();

async function fireAllLayouts(width: number, height: number) {
  await act(async () => {
    for (const cb of Array.from(mockLayoutHandlers)) {
      cb({ nativeEvent: { layout: { width, height } } });
    }
  });
}

jest.mock('@shopify/react-native-skia', () => {
  const React = require('react');
  return {
    Canvas: ({ children, style }: any) =>
      React.createElement('div', { 'data-testid': 'skia-canvas', 'data-style': JSON.stringify(style ?? {}) }, children),
    RoundedRect: ({ children, style, strokeWidth, color, r, x, y, width, height, rect }: any) =>
      React.createElement(
        'div',
        {
          'data-testid': 'skia-rounded-rect',
          'data-paint-style': style ?? 'fill',
          'data-stroke-width': strokeWidth ?? '',
          'data-color': color ?? '',
          'data-r': r ?? '',
          'data-rect': JSON.stringify({ x, y, width, height }),
          'data-rrect': rect ? JSON.stringify(rect) : '',
        },
        children,
      ),
    LinearGradient: ({ colors, start, end }: any) =>
      React.createElement('div', {
        'data-testid': 'skia-linear-gradient',
        'data-colors': JSON.stringify(colors),
        'data-start': JSON.stringify(start),
        'data-end': JSON.stringify(end),
      }),
    RadialGradient: ({ colors, c, r }: any) =>
      React.createElement('div', {
        'data-testid': 'skia-radial-gradient',
        'data-colors': JSON.stringify(colors),
        'data-c': JSON.stringify(c),
        'data-r': r,
      }),
    vec: (x: number, y: number) => ({ x, y }),
  };
});

jest.mock('expo-glass-effect', () => {
  const React = require('react');
  return {
    GlassView: ({ children, glassEffectStyle, colorScheme }: any) =>
      React.createElement(
        'div',
        { 'data-testid': 'ios-glass-view', 'data-glass-style': glassEffectStyle, 'data-scheme': colorScheme },
        children,
      ),
    isLiquidGlassAvailable: () => mockLiquidGlassAvailable,
  };
});

jest.mock('expo-blur', () => {
  const React = require('react');
  return {
    BlurView: ({ intensity, tint }: any) =>
      React.createElement('div', { 'data-testid': 'expo-blur-view', 'data-intensity': intensity, 'data-tint': tint }),
  };
});

jest.mock('expo-linear-gradient', () => {
  const React = require('react');
  return {
    LinearGradient: ({ colors }: any) =>
      React.createElement('div', { 'data-testid': 'expo-linear-gradient', 'data-colors': JSON.stringify(colors) }),
  };
});

jest.mock('expo-image', () => ({
  Image: () => null,
}));

jest.mock('expo-symbols', () => {
  const React = require('react');
  return {
    SymbolView: ({ name }: any) => React.createElement('span', { 'data-testid': 'sf-symbol', 'data-name': name }),
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const tag = (name: string) => ({ children, ...props }: any) =>
    React.createElement('span', { 'data-svg': name, 'data-props': JSON.stringify(props) }, children);
  return {
    __esModule: true,
    default: tag('Svg'),
    Circle: tag('Circle'),
    Defs: tag('Defs'),
    Ellipse: tag('Ellipse'),
    Line: tag('Line'),
    Path: tag('Path'),
    Polyline: tag('Polyline'),
    RadialGradient: tag('RadialGradient'),
    Rect: tag('Rect'),
    Stop: tag('Stop'),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
  return {
    __esModule: true,
    default: {
      View: ({ children, style }: any) => React.createElement('div', { 'data-reanimated': 'view', 'data-style': JSON.stringify(style ?? {}) }, children),
      createAnimatedComponent: (Comp: any) => Comp,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), ease: {}, linear: {} },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    useAnimatedStyle: () => ({}),
    useSharedValue: (v: number) => ({ value: v }),
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
  };
});

jest.mock('../src/components/androidSystemUi', () => ({
  useAndroidBack: () => {},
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
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten,
      absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
    },
    useWindowDimensions: () => ({ width: 1280, height: 800 }),
    View: ({ children, style, testID, pointerEvents, onLayout }: any) => {
      React.useEffect(() => {
        if (!onLayout) return;
        mockLayoutHandlers.add(onLayout);
        return () => {
          mockLayoutHandlers.delete(onLayout);
        };
      }, [onLayout]);
      return React.createElement(
        'div',
        { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)), 'data-events': pointerEvents },
        children,
      );
    },
    Text: ({ children }: any) => React.createElement('span', null, children),
    Pressable: ({ children, onPress, testID }: any) =>
      React.createElement(
        'button',
        { 'data-testid': testID, onClick: onPress },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
  };
});

import { AndroidLiquidGlass as AndroidSkiaGlass, resolveAndroidGlassRecipe } from '../src/components/AndroidLiquidGlass.android';
import { V2Provider } from '../src/v2/theme';
import { Capsule } from '../src/v2/kit';
import { BackdropBlur } from '../src/v2-pages/kitExtra';
import { ClueZoom } from '../src/v2/ClueZoom';
import { PenToolbar } from '../src/v2-pages/PenToolbar';

const { AndroidLiquidGlass: NoopGlass } = jest.requireActual('../src/components/AndroidLiquidGlass.tsx');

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

describe('Android Skia Liquid Glass (0kzh/glisse recipe)', () => {
  beforeEach(() => {
    mockPlatformOS = 'android';
    mockLiquidGlassAvailable = true;
    mockLayoutHandlers.clear();
  });

  test('resolveAndroidGlassRecipe adapts day (#ebe8e1) and night (#090c0b) themes across clear/regular/solid', () => {
    const dayClear = resolveAndroidGlassRecipe({ dark: false, variant: 'clear', role: 'capsule', baseColor: '#ebe8e1' });
    const dayRegular = resolveAndroidGlassRecipe({ dark: false, variant: 'regular', role: 'capsule', baseColor: '#ebe8e1' });
    const nightClear = resolveAndroidGlassRecipe({ dark: true, variant: 'clear', role: 'capsule', baseColor: '#090c0b' });
    const nightRegular = resolveAndroidGlassRecipe({ dark: true, variant: 'regular', role: 'capsule', baseColor: '#090c0b' });

    const alphaOf = (rgbaStr: string) => Number(rgbaStr.split(',').pop()!.replace(')', '').trim());
    expect(alphaOf(dayClear.fillTop)).toBeLessThan(alphaOf(dayRegular.fillTop));
    expect(alphaOf(nightClear.fillTop)).toBeLessThan(alphaOf(nightRegular.fillTop));
    expect(dayRegular.rimTop).not.toBe(nightRegular.rimTop);

    const solid = resolveAndroidGlassRecipe({ dark: true, variant: 'solid', solidColor: '#131816' });
    expect(solid.opaque).toBe(true);
    expect(solid.fillTop).toBe('#131816');

    const reducedTrans = resolveAndroidGlassRecipe({ dark: false, variant: 'clear', reduceTransparency: true, solidColor: '#faf8f3' });
    expect(reducedTrans.opaque).toBe(true);
    expect(reducedTrans.fillTop).toBe('#faf8f3');
  });

  test('defers Skia Canvas until onLayout reports valid dimensions (no 120x48 flash) and renders all layers after layout', withDom(async (container, root) => {
    await act(async () => {
      root.render(<AndroidSkiaGlass dark variant="regular" role="capsule" borderRadius={28} baseColor="#131816" pressed={false} reduced={false} />);
    });

    // Before onLayout fires: no Skia Canvas and no placeholder 120x48 rect is mounted
    expect(container.querySelector('[data-testid="skia-canvas"]')).toBeNull();
    expect(container.querySelector('[data-testid="skia-rounded-rect"]')).toBeNull();
    const preLayoutShell = container.querySelector('[data-testid="android-liquid-glass"]')!;
    expect(preLayoutShell).not.toBeNull();
    expect(JSON.parse(preLayoutShell.getAttribute('data-style')!)).toMatchObject({
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderBottomRightRadius: 28,
      borderBottomLeftRadius: 28,
    });

    // Trigger onLayout with real dimensions
    await fireAllLayouts(240, 64);

    expect(container.querySelector('[data-testid="skia-canvas"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="skia-radial-gradient"]')).not.toBeNull();
    const firstRect = JSON.parse(container.querySelector('[data-testid="skia-rounded-rect"]')!.getAttribute('data-rect')!);
    expect(firstRect).toEqual({ x: 0, y: 0, width: 240, height: 64 });
    const strokes = container.querySelectorAll('[data-paint-style="stroke"]');
    expect(strokes.length).toBe(1);
    const rectsUnpressed = container.querySelectorAll('[data-testid="skia-rounded-rect"]').length;

    // Pressing adds subtle light sheen layer when Reduce Motion is off
    await act(async () => {
      root.render(<AndroidSkiaGlass dark variant="regular" role="capsule" borderRadius={28} baseColor="#131816" pressed reduced={false} />);
    });
    const rectsPressed = container.querySelectorAll('[data-testid="skia-rounded-rect"]').length;
    expect(rectsPressed).toBe(rectsUnpressed + 1);

    // Reduce Motion automatically simplifies/disables press sheen
    await act(async () => {
      root.render(<AndroidSkiaGlass dark variant="regular" role="capsule" borderRadius={28} baseColor="#131816" pressed reduced />);
    });
    const rectsReduced = container.querySelectorAll('[data-testid="skia-rounded-rect"]').length;
    expect(rectsReduced).toBe(rectsUnpressed);
  }));

  test('supports per-corner radii with clamped NonUniformRRect geometry and stroke inset (bottom sheet square corners)', withDom(async (container, root) => {
    await act(async () => {
      root.render(
        <AndroidSkiaGlass
          dark
          variant="regular"
          role="modal"
          borderRadius={28}
          borderBottomLeftRadius={0}
          borderBottomRightRadius={0}
          baseColor="#131816"
        />,
      );
    });

    // Wrapper applies exact per-corner radii before layout
    const shell = container.querySelector('[data-testid="android-liquid-glass"]')!;
    expect(JSON.parse(shell.getAttribute('data-style')!)).toMatchObject({
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    });

    // Layout height 40 clamps top radii to Math.min(28, 40/2) = 20 while bottom stays 0
    await fireAllLayouts(320, 40);

    const fillRectNode = container.querySelector('[data-testid="skia-rounded-rect"][data-paint-style="fill"]')!;
    const fillRRect = JSON.parse(fillRectNode.getAttribute('data-rrect')!);
    expect(fillRRect).toEqual({
      rect: { x: 0, y: 0, width: 320, height: 40 },
      topLeft: { x: 20, y: 20 },
      topRight: { x: 20, y: 20 },
      bottomRight: { x: 0, y: 0 },
      bottomLeft: { x: 0, y: 0 },
    });

    const strokeRectNode = container.querySelector('[data-testid="skia-rounded-rect"][data-paint-style="stroke"]')!;
    const strokeRRect = JSON.parse(strokeRectNode.getAttribute('data-rrect')!);
    expect(strokeRRect).toEqual({
      rect: { x: 0.5, y: 0.5, width: 319, height: 39 },
      topLeft: { x: 19.5, y: 19.5 },
      topRight: { x: 19.5, y: 19.5 },
      bottomRight: { x: 0, y: 0 },
      bottomLeft: { x: 0, y: 0 },
    });
  }));

  test('solid mode and Reduce Transparency render clean opaque View without Skia Canvas', withDom(async (container, root) => {
    await act(async () => {
      root.render(<AndroidSkiaGlass dark={false} variant="solid" solidColor="#faf8f3" />);
    });
    expect(container.querySelector('[data-testid="skia-canvas"]')).toBeNull();
    const solidNode = container.querySelector('[data-testid="android-liquid-glass"]')!;
    expect(JSON.parse(solidNode.getAttribute('data-style')!).backgroundColor).toBe('#faf8f3');

    await act(async () => {
      root.render(<AndroidSkiaGlass dark variant="clear" reduceTransparency solidColor="#131816" />);
    });
    expect(container.querySelector('[data-testid="skia-canvas"]')).toBeNull();
    const rtNode = container.querySelector('[data-testid="android-liquid-glass"]')!;
    expect(JSON.parse(rtNode.getAttribute('data-style')!).backgroundColor).toBe('#131816');
  }));

  test('iOS/Web no-op AndroidLiquidGlass.tsx renders null', withDom(async (container, root) => {
    await act(async () => {
      root.render(<NoopGlass dark variant="regular" />);
    });
    expect(container.innerHTML).toBe('');
  }));

  test('v2 Capsule, BackdropBlur, ClueZoom Veil, and PenToolbar use Skia glass on Android and never BlurView', withDom(async (container, root) => {
    mockPlatformOS = 'android';
    const sampleClue = {
      id: 'c1',
      group: 'g1',
      order: 1,
      ratio: 0.72,
      backRatio: 0.72,
      opened: true,
      hasBack: false,
      showBack: true,
      seen: false,
      fresh: false,
    };
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <Capsule><span>cap</span></Capsule>
          <BackdropBlur opacity={0.6} blurPx={12} />
          <PenToolbar
            visible
            tool="pen"
            color="#121715"
            canUndo={false}
            canRedo={false}
            onChangeTool={jest.fn()}
            onChangeColor={jest.fn()}
            onUndo={jest.fn()}
            onRedo={jest.fn()}
          />
          <ClueZoom
            album={[sampleClue]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            image={() => null}
            groupName={() => '客厅'}
            onFlip={jest.fn()}
            onToggleSeen={jest.fn()}
            onClose={jest.fn()}
            onShown={jest.fn()}
            onStep={jest.fn()}
          />
        </V2Provider>,
      );
    });

    // Zero Expo BlurView instances on Android; all floating glass surfaces mount Skia Canvas once laid out
    expect(container.querySelector('[data-testid="expo-blur-view"]')).toBeNull();
    expect(container.querySelector('[data-testid="skia-canvas"]')).toBeNull();
    await fireAllLayouts(320, 64);
    expect(container.querySelectorAll('[data-testid="skia-canvas"]').length).toBeGreaterThanOrEqual(4);
  }));

  test('iOS paths remain completely untouched (GlassView & BlurView)', withDom(async (container, root) => {
    mockPlatformOS = 'ios';
    mockLiquidGlassAvailable = true;
    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="clear" reduced={false}>
          <Capsule><span>ios-cap</span></Capsule>
          <BackdropBlur opacity={0.6} blurPx={12} />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="ios-glass-view"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="expo-blur-view"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="skia-canvas"]')).toBeNull();
  }));
});
