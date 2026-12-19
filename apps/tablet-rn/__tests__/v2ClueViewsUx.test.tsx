import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ClueFace, ClueThumb, type V2Clue } from '../src/v2/ClueCard';
import { ClueCompare, ClueZoom } from '../src/v2/ClueZoom';
import { CluesView } from '../src/v2/CluesView';
import { COVER, V2Provider, resolveV2Colors } from '../src/v2/theme';

const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'ios' | 'web' | 'android' = 'ios';
let mockWindow = { width: 1194, height: 834 };
let mockImageHandlers: Array<{ onError?: () => void; recyclingKey?: string }> = [];
let mockTapOnEnd: Array<(e: any, ok: boolean) => void> = [];
let mockFiltersOnLayout: ((e: { nativeEvent: { layout: { height: number } } }) => void) | null = null;

function mockFlattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(mockFlattenStyle));
  return typeof style === 'object' ? style : {};
}

function hexLuminance(hex: string): number {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(a: string, b: string): number {
  const l1 = hexLuminance(a);
  const l2 = hexLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});

jest.mock('expo-blur', () => {
  const React = require('react');
  return {
    BlurView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'expo-blur-view' }, children),
  };
});

jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ onError, recyclingKey }: { onError?: () => void; recyclingKey?: string }) => {
      mockImageHandlers.push({ onError, recyclingKey });
      return React.createElement('img', {
        'data-testid': 'expo-image',
        'data-recycling-key': recyclingKey ?? '',
      });
    },
  };
});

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
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (isTap = false): any => ({
    enabled: () => chain(isTap),
    numberOfTaps: () => chain(isTap),
    activeOffsetX: () => chain(isTap),
    failOffsetY: () => chain(isTap),
    maxPointers: () => chain(isTap),
    minDistance: () => chain(isTap),
    maxDuration: () => chain(isTap),
    maxDistance: () => chain(isTap),
    onTouchesDown: () => chain(isTap),
    onStart: () => chain(isTap),
    onUpdate: () => chain(isTap),
    onEnd: (fn: (e: any, ok: boolean) => void) => {
      if (isTap) mockTapOnEnd.push(fn);
      return chain(isTap);
    },
    onFinalize: () => chain(isTap),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => chain(false),
      Pinch: () => chain(false),
      Tap: () => chain(true),
      Simultaneous: () => ({}),
      Exclusive: () => ({}),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: any) =>
    React.createElement(
      'div',
      { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: () => any) => (typeof fn === 'function' ? fn() : {}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
    withDecay: (v: any) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
    },
    Keyboard: { dismiss: jest.fn() },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style, onLayout }: any) => {
      if (testID === 'cards-filters' && onLayout) mockFiltersOnLayout = onLayout;
      return React.createElement(
        'div',
        { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) },
        children,
      );
    },
    Text: ({ children, testID, style }: any) =>
      React.createElement(
        'span',
        { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) },
        children,
      ),
    TextInput: ({ testID, value, onChangeText, placeholder }: any) =>
      React.createElement('input', {
        'data-testid': testID,
        value: value ?? '',
        placeholder,
        onInput: (e: any) => onChangeText?.(e.target.value),
      }),
    Pressable: ({ children, testID, onPress, onPressIn, disabled, accessibilityLabel, style }: any) => {
      const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'data-style': JSON.stringify(mockFlattenStyle(resolved)),
          disabled: !!disabled,
          onClick: (e: any) => {
            if (disabled) return;
            onPressIn?.();
            onPress?.(e);
          },
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    ScrollView: React.forwardRef(({ children, testID, contentContainerStyle }: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollTo: () => {} };
      return React.createElement(
        'div',
        { 'data-testid': testID, 'data-content-style': JSON.stringify(mockFlattenStyle(contentContainerStyle)) },
        children,
      );
    }),
    useWindowDimensions: () => mockWindow,
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

const SAMPLE_CLUE: V2Clue = {
  id: 'c1',
  group: 'g1',
  order: 1,
  ratio: 0.72,
  backRatio: 0.72,
  hasBack: false,
  showBack: true,
  opened: true,
  seen: false,
  fresh: false,
};

const SAMPLE_CLUE_2: V2Clue = {
  ...SAMPLE_CLUE,
  id: 'c2',
  order: 2,
};

describe('v2 Clue views UX fixes', () => {
  beforeEach(() => {
    mockPlatformOS = 'ios';
    mockWindow = { width: 1194, height: 834 };
    mockImageHandlers = [];
    mockTapOnEnd = [];
    mockFiltersOnLayout = null;
  });

  test('ClueFace Day-mode fallback uses COVER.ink (>= 4.5:1) and inline retry reloads image with incremented key', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced>
          <ClueFace
            clue={SAMPLE_CLUE}
            side="front"
            image={() => ({ uri: 'https://example.test/c1.jpg' })}
            size="full"
            height={500}
            radius={16}
            groupName="密室"
          />
        </V2Provider>,
      );
    });

    expect(dom.window.document.querySelector('[data-testid="expo-image"]')?.getAttribute('data-recycling-key')).toBe(
      'c1-front-0',
    );

    // Trigger image load failure
    act(() => {
      mockImageHandlers[mockImageHandlers.length - 1]?.onError?.();
    });

    const errorEl = dom.window.document.querySelector('[data-testid="clue-image-error-c1"]')!;
    const retryBtn = dom.window.document.querySelector('[data-testid="clue-image-retry-c1"]') as HTMLButtonElement;
    expect(errorEl).not.toBeNull();
    expect(retryBtn).not.toBeNull();

    const errorStyle = JSON.parse(errorEl.getAttribute('data-style')!);
    expect(errorStyle.color).toBe(COVER.ink);
    expect(contrastRatio(COVER.ink, COVER.lo)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(COVER.ink, COVER.mid)).toBeGreaterThanOrEqual(4.5);

    // Clicking retry resets error state and increments recyclingKey
    act(() => retryBtn.click());
    expect(dom.window.document.querySelector('[data-testid="clue-image-error-c1"]')).toBeNull();
    expect(dom.window.document.querySelector('[data-testid="expo-image"]')?.getAttribute('data-recycling-key')).toBe(
      'c1-front-1',
    );

    // Compact thumbnail does not crowd small card with inline retry; tapping opens zoom
    mockImageHandlers = [];
    const onOpen = jest.fn();
    act(() => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced>
          <ClueThumb
            clue={SAMPLE_CLUE}
            height={150}
            radius={7}
            grid
            image={() => ({ uri: 'https://example.test/c1.jpg' })}
            groupName="密室"
            onOpen={onOpen}
          />
        </V2Provider>,
      );
    });
    act(() => {
      mockImageHandlers[mockImageHandlers.length - 1]?.onError?.();
    });
    expect(dom.window.document.querySelector('[data-testid="clue-image-error-c1"]')).not.toBeNull();
    expect(dom.window.document.querySelector('[data-testid="clue-image-retry-c1"]')).toBeNull();
    act(() => {
      (dom.window.document.querySelector('[data-testid="grid-card-c1"]') as HTMLButtonElement).click();
    });
    expect(onOpen).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    dom.window.close();
  });

  test('ClueZoom and ClueCompare retry reloads without flipping/closing, and solid glass renders zero blur on iOS and web', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const onFlip = jest.fn();
    const onClose = jest.fn();
    const dayColors = resolveV2Colors(false);

    // iOS + glass='solid' => no BlurView, solid c.bg veil
    mockPlatformOS = 'ios';
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ClueZoom
            album={[SAMPLE_CLUE]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            onStep={jest.fn()}
            image={() => ({ uri: 'https://example.test/c1.jpg' })}
            groupName={() => '密室'}
            onFlip={onFlip}
            onToggleSeen={jest.fn()}
            onClose={onClose}
            onShown={jest.fn()}
          />
        </V2Provider>,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="expo-blur-view"]')).toBeNull();
    const solidVeil = dom.window.document.querySelector('[data-testid="clue-zoom-veil-solid"]')!;
    expect(solidVeil).not.toBeNull();
    expect(JSON.parse(solidVeil.getAttribute('data-style')!).backgroundColor).toBe(dayColors.bg);

    // Fail image inside ClueZoom and press retry -> even if Gesture.Tap fires, card does not flip or close
    act(() => {
      mockImageHandlers[mockImageHandlers.length - 1]?.onError?.();
    });
    const zoomRetry = dom.window.document.querySelector('[data-testid="clue-image-retry-c1"]') as HTMLButtonElement;
    expect(zoomRetry).not.toBeNull();
    act(() => {
      zoomRetry.click();
      mockTapOnEnd[mockTapOnEnd.length - 1]?.({ x: 597, y: 389 }, true);
    });
    expect(onFlip).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(dom.window.document.querySelector('[data-testid="expo-image"]')?.getAttribute('data-recycling-key')).toBe(
      'c1-front-1',
    );

    // Web + glass='solid' => no backdropFilter anywhere
    mockPlatformOS = 'web';
    act(() => {
      root.render(
        <V2Provider dark glass="solid" reduced>
          <ClueZoom
            album={[SAMPLE_CLUE]}
            index={0}
            from={null}
            total={1}
            positionOf={() => 1}
            onStep={jest.fn()}
            image={() => ({ uri: 'https://example.test/c1.jpg' })}
            groupName={() => '密室'}
            onFlip={onFlip}
            onToggleSeen={jest.fn()}
            onClose={onClose}
            onShown={jest.fn()}
          />
        </V2Provider>,
      );
    });
    const allStylesWebSolid = Array.from(dom.window.document.querySelectorAll('[data-style]')).map(el =>
      el.getAttribute('data-style') ?? '',
    );
    expect(allStylesWebSolid.some(s => s.includes('backdropFilter'))).toBe(false);

    // ClueCompare retry also suppresses flip
    mockImageHandlers = [];
    mockTapOnEnd = [];
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ClueCompare
            first={SAMPLE_CLUE}
            second={SAMPLE_CLUE_2}
            onSwap={jest.fn()}
            image={() => ({ uri: 'https://example.test/c.jpg' })}
            groupName={() => '密室'}
            onFlip={onFlip}
            onToggleSeen={jest.fn()}
            onClose={onClose}
            onShown={jest.fn()}
          />
        </V2Provider>,
      );
    });
    act(() => {
      mockImageHandlers[0]?.onError?.();
    });
    const compareRetry = dom.window.document.querySelector('[data-testid="clue-image-retry-c1"]') as HTMLButtonElement;
    expect(compareRetry).not.toBeNull();
    act(() => {
      compareRetry.click();
      mockTapOnEnd[0]?.({}, true);
    });
    expect(onFlip).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    act(() => root.unmount());
    dom.window.close();
  });

  test('CluesView header uses flexible shrinking search input with wrap and shifts content when wrapped', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    mockWindow = { width: 375, height: 812 };

    const renderClues = (layout: 'fan' | 'grid') => {
      act(() => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced>
            <CluesView
              frame={{
                onSection: jest.fn(),
                fresh: [],
                seat: { name: '侦探', avatar: null, admin: false },
                onSeat: jest.fn(),
                onDevices: jest.fn(),
                phase: { number: 1, name: '搜证' },
                onPhase: jest.fn(),
                network: 'online',
                onReconnect: jest.fn(),
                onSettings: jest.fn(),
              }}
              clues={[SAMPLE_CLUE]}
              groups={[{ key: 'g1', paused: false }]}
              groupName={() => '密室'}
              image={() => ({ uri: 'https://example.test/c1.jpg' })}
              matches={() => true}
              layout={layout}
              onLayout={jest.fn()}
              onFlip={jest.fn()}
              onToggleSeen={jest.fn()}
              onShown={jest.fn()}
              onViewer={jest.fn()}
              scope="s1"
              openId={null}
              onOpened={jest.fn()}
              toast={null}
            />
          </V2Provider>,
        );
      });
    };

    renderClues('fan');
    const filtersStyle = JSON.parse(dom.window.document.querySelector('[data-testid="cards-filters"]')!.getAttribute('data-style')!);
    const searchStyle = JSON.parse(dom.window.document.querySelector('[data-testid="cards-search-box"]')!.getAttribute('data-style')!);
    expect(filtersStyle).toMatchObject({ flexWrap: 'wrap', gap: 16, rowGap: 10 });
    expect(searchStyle).toMatchObject({ flexBasis: 230, flexShrink: 1, minWidth: 140, maxWidth: 230 });
    expect(searchStyle.width).toBeUndefined();

    // Single-row resting fan top = 128
    expect(JSON.parse(dom.window.document.querySelector('[data-testid="cards-fan-stage"]')!.getAttribute('data-style')!).top).toBe(128);

    // Simulate header wrapping to 2 rows (height = 102 => extra = 56)
    act(() => {
      mockFiltersOnLayout?.({ nativeEvent: { layout: { height: 102 } } });
    });
    expect(JSON.parse(dom.window.document.querySelector('[data-testid="cards-fan-stage"]')!.getAttribute('data-style')!).top).toBe(184);

    // Grid layout also shifts paddingTop by extra header height
    renderClues('grid');
    const gridContentStyle = JSON.parse(dom.window.document.querySelector('[data-testid="cards-grid"]')!.getAttribute('data-content-style')!);
    expect(gridContentStyle.paddingTop).toBe(206);

    act(() => root.unmount());
    dom.window.close();
  });
});
