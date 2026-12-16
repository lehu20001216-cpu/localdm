import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { V2Provider } from '../src/v2/theme';
import { ClueThumb, type V2Clue } from '../src/v2/ClueCard';
import { PickView, type PickViewProps } from '../src/v2/PickView';
import { NativePencilCanvas } from '../src/components/NativePencilCanvas';

const { createRoot } = require('react-dom/client');

jest.mock('expo-modules-core', () => ({
  requireNativeViewManager: () => null,
  requireOptionalNativeModule: () => null,
}));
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
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ source, testID }: { source?: { uri?: string } | number; testID?: string }) =>
      React.createElement('img', {
        'data-testid': testID ?? 'expo-image',
        src: typeof source === 'object' && source?.uri ? source.uri : 'local-asset',
      }),
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => false,
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#121715',
    deep: '#0b0e0d',
    panel: '#1a211e',
    ink: '#e8e4da',
    ink2: '#b8b3a6',
    ink3: '#8a867c',
    brass: '#d9b26f',
    paper: '#f5f0e5',
    paperInk: '#2c1e16',
    isDark: true,
  }),
}));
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
    Svg: box,
    Circle: shape,
    Ellipse: shape,
    Path: shape,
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
    onEnd: () => chain(),
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(style ?? null) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
      hairlineWidth: 1,
    },
    View: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement(
        'div',
        { 'data-testid': testID, 'data-bottom': flat?.bottom ?? '', 'data-height': flat?.height ?? '' },
        children,
      );
    },
    Text: ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: any }) => {
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return React.createElement(
        'span',
        { 'data-testid': testID, 'data-bg': flat?.backgroundColor ?? '' },
        children,
      );
    },
    Pressable: ({ children, testID, onPress, accessibilityLabel }: any) =>
      React.createElement(
        'button',
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          onClick: () => onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

describe('Tablet v2 Track 5 alignment (Screens 13, 16, 18)', () => {
  it('Screen 13: PickView renders vertical intro cleanly and tightens whitespace gaps in VerticalText', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const props: PickViewProps = {
      title: '雨停之前',
      roles: [
        {
          id: 'r1',
          name: '合成角色 1',
          intro: '站在廊下躲雨的旅人，手里提着一只旧皮箱。',
          face: null,
          art: null,
          page: null,
          state: 'free',
        },
      ],
      selectedId: 'r1',
      onSelect: jest.fn(),
      phase: 'pick',
      joined: 0,
      holdMs: 800,
      onHoldStart: jest.fn(),
      onHoldCancel: jest.fn(),
      onClaim: jest.fn(),
      onTakeover: jest.fn(),
      onContinue: jest.fn(),
      onDismissError: jest.fn(),
      onPickAgain: jest.fn(),
      onRetry: jest.fn(),
      onChangePc: jest.fn(),
      onSeat: jest.fn(),
      onSettings: jest.fn(),
    };

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PickView {...props} />
        </V2Provider>,
      );
    });

    const text = dom.window.document.body.textContent ?? '';
    expect(text).toContain('雨停之前');
    expect(text).toContain('合成角色1');
    expect(text).toContain('站在廊下躲雨的旅人');
    // Whitespace character should render as a tightened spacer View (height ~ 28% of pitch, < 40px)
    const compactSpacer = Array.from(dom.window.document.querySelectorAll('div[data-height]'))
      .map(el => Number(el.getAttribute('data-height')))
      .find(h => h > 0 && h < 45);
    expect(compactSpacer).toBeDefined();

    act(() => root.unmount());
  });

  it('Screen 16: NativePencilCanvas never renders an empty blank sheet when source is missing, and displays image when provided', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));

    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderSource={null}
        />,
      );
    });
    const fallback = dom.window.document.querySelector('[data-testid="reader-page-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain('2');

    act(() => {
      root.render(
        <NativePencilCanvas
          sessionKey="s1"
          roleId="r1"
          pageKey="role_2"
          pageNum={2}
          nightMode="off"
          placeholderSource={{ uri: 'https://example.test/role_2.jpg' }}
        />,
      );
    });
    expect(dom.window.document.querySelector('[data-testid="reader-page-fallback"]')).toBeNull();
    const img = dom.window.document.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://example.test/role_2.jpg');

    act(() => root.unmount());
  });

  it('Screen 18: ClueThumb keeps card face clean without black box overlays while preserving seen and grid metadata', () => {
    const dom = setupDom();
    const root = createRoot(dom.window.document.getElementById('root'));
    const clue: V2Clue = {
      id: 'c1',
      group: '地点',
      order: 1,
      ratio: 1.4,
      backRatio: 1.4,
      hasBack: true,
      showBack: false,
      opened: true,
      seen: true,
      fresh: false,
    };

    // Wall mode: seen mark sits below the card (negative bottom), no black background over card text
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueThumb
            clue={clue}
            height={280}
            radius={12}
            shadow
            image={() => ({ uri: 'https://example.test/card-1.jpg' })}
            groupName="地点"
            onOpen={jest.fn()}
          />
        </V2Provider>,
      );
    });
    const wallMark = dom.window.document.querySelector('[data-testid="wall-seen-mark-c1"]');
    expect(wallMark?.textContent).toBe('已看过');
    expect(wallMark?.getAttribute('data-bg')).toBe('');
    expect(dom.window.document.querySelector('[data-testid="grid-number-c1"]')).toBeNull();

    // Grid mode: both number and seen mark sit in non-occluding below-card caption without opaque black background
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ClueThumb
            clue={clue}
            height={180}
            radius={10}
            grid
            image={() => ({ uri: 'https://example.test/card-1.jpg' })}
            groupName="地点"
            onOpen={jest.fn()}
          />
        </V2Provider>,
      );
    });
    const gridNum = dom.window.document.querySelector('[data-testid="grid-number-c1"]');
    const gridSeen = dom.window.document.querySelector('[data-testid="grid-seen-mark-c1"]');
    expect(gridNum?.textContent).toBe('1');
    expect(gridNum?.getAttribute('data-bg')).toBe('');
    expect(gridSeen?.textContent).toBe('已看过');
    expect(gridSeen?.getAttribute('data-bg')).toBe('');

    act(() => root.unmount());
  });
});
