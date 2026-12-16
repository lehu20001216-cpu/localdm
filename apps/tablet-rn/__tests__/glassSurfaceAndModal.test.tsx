import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { GlassSurface } from '../src/components/GlassSurface';
import { GlassModal } from '../src/components/GlassModal';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPalette: any;
let mockPlatformOS: 'ios' | 'android' | 'web' = 'ios';
let mockGlassApiAvailable = true;
let mockLiquidGlassAvailable = true;
let mockReduceTransparency = false;
let mockTransparencyQuery: Promise<boolean> | undefined;
const mockReduceTransparencyListeners = new Set<(v: boolean) => void>();

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-glass-effect', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    GlassView: ({ children, glassEffectStyle, tintColor, colorScheme, style }: any) =>
      React.createElement(
        'div',
        {
          'data-testid': 'native-glass-view',
          'data-glass-style': glassEffectStyle,
          'data-tint': tintColor,
          'data-scheme': colorScheme,
          'data-style': JSON.stringify(flatten(style)),
        },
        children,
      ),
    isGlassEffectAPIAvailable: () => mockGlassApiAvailable,
    isLiquidGlassAvailable: () => mockLiquidGlassAvailable,
  };
});

jest.mock('expo-blur', () => {
  const React = require('react');
  return {
    BlurView: ({ intensity, tint }: any) =>
      React.createElement('div', { 'data-testid': 'fallback-blur-view', 'data-intensity': intensity, 'data-tint': tint }),
  };
});

jest.mock('expo-linear-gradient', () => {
  const React = require('react');
  return {
    LinearGradient: ({ colors }: any) =>
      React.createElement('div', { 'data-testid': 'fallback-gradient', 'data-colors': JSON.stringify(colors) }),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    activeOffsetY: () => chain(),
    failOffsetY: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
  });
  return {
    GestureDetector: ({ children }: any) => children ?? null,
    Gesture: { Pan: chain },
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
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    withSpring: (v: number) => v,
    withTiming: (v: number) => v,
  };
});

jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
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
    },
    AccessibilityInfo: {
      isReduceTransparencyEnabled: async () => mockTransparencyQuery ?? mockReduceTransparency,
      addEventListener: (_event: string, cb: (v: boolean) => void) => {
        mockReduceTransparencyListeners.add(cb);
        return { remove: () => mockReduceTransparencyListeners.delete(cb) };
      },
    },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten,
      absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
    },
    View: ({ children, style, testID, pointerEvents }: any) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)), 'data-events': pointerEvents }, children),
    Pressable: ({ children, onPress }: any) => React.createElement('button', { onClick: onPress }, children),
    KeyboardAvoidingView: ({ children }: any) => React.createElement('div', null, children),
  };
});

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => mockPalette ?? ({
    isDark: true,
    panel: '#2A1016',
    line: '#4A2229',
    shade: 'rgba(0,0,0,0.55)',
    glassBorder: 'rgba(246,235,221,0.09)',
    glassHighlight: 'rgba(246,235,221,0.08)',
    glassFillTop: 'rgba(42,16,22,0.74)',
    glassFillBottom: 'rgba(42,16,22,0.74)',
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

describe('GlassSurface / GlassModal 原生 Apple Liquid Glass 与回退一致性', () => {
  beforeEach(() => {
    mockPlatformOS = 'ios';
    mockGlassApiAvailable = true;
    mockLiquidGlassAvailable = true;
    mockReduceTransparency = false;
    mockPalette = null;
    mockTransparencyQuery = undefined;
    mockReduceTransparencyListeners.clear();
    mockApp = { glassStyle: 'regular' };
  });

  test('支持 iOS Liquid Glass 时使用原生 GlassView 且 GlassModal 不再用 0.94 不透明底色压住', withDom(async (container, root) => {
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog">
          <span>跳页内容</span>
        </GlassModal>,
      );
    });

    const nativeGlass = container.querySelector('[data-testid="native-glass-view"]');
    expect(nativeGlass).not.toBeNull();
    expect(nativeGlass!.getAttribute('data-glass-style')).toBe('regular');
    const style = JSON.parse(nativeGlass!.getAttribute('data-style') || '{}');
    expect(style.backgroundColor).toBeUndefined();
    expect(container.querySelector('[data-testid="fallback-blur-view"]')).toBeNull();
  }));

  test('GlassSurface 主动剥离误传的 backgroundColor 并支持 clear / solid / 降低透明度无障碍 / 不支持系统回退', withDom(async (container, root) => {
    // clear 风格 + 误传 backgroundColor
    mockApp = { glassStyle: 'clear' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal" style={{ backgroundColor: 'rgba(42,16,22,0.94)' }}>
          <span>clear</span>
        </GlassSurface>,
      );
    });
    const clearGlass = container.querySelector('[data-testid="native-glass-view"]')!;
    expect(clearGlass.getAttribute('data-glass-style')).toBe('clear');
    expect(JSON.parse(clearGlass.getAttribute('data-style') || '{}').backgroundColor).toBeUndefined();

    // 用户主动选择实色偏好
    mockApp = { glassStyle: 'solid' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>solid</span>
        </GlassSurface>,
      );
    });
    expect(container.querySelector('[data-testid="native-glass-view"]')).toBeNull();
    expect(container.querySelector('[data-testid="fallback-blur-view"]')).toBeNull();

    // 无障碍开启「降低透明度」时即使选常规也退回实色
    mockApp = { glassStyle: 'regular' };
    mockReduceTransparency = true;
    await act(async () => {
      for (const cb of mockReduceTransparencyListeners) cb(true);
    });
    expect(container.querySelector('[data-testid="native-glass-view"]')).toBeNull();

    // 关闭「降低透明度」后恢复原生 Liquid Glass，系统不支持时回退 BlurView
    mockReduceTransparency = false;
    await act(async () => {
      for (const cb of mockReduceTransparencyListeners) cb(false);
    });
    expect(container.querySelector('[data-testid="native-glass-view"]')).not.toBeNull();

    mockGlassApiAvailable = false;
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>blur</span>
        </GlassSurface>,
      );
    });
    expect(container.querySelector('[data-testid="native-glass-view"]')).toBeNull();
    expect(container.querySelector('[data-testid="fallback-blur-view"]')).not.toBeNull();
  }));

  test('V4 所有平台与玻璃档位下 surfaceRole="modal" 均保持约 0.95 不透明度（含原生液态玻璃）', withDom(async (container, root) => {
    // web modal regular -> 0.95
    mockPlatformOS = 'web';
    mockApp = { glassStyle: 'regular' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>web modal</span>
        </GlassSurface>,
      );
    });
    const webColors = JSON.parse(
      container.querySelector('[data-testid="fallback-gradient"]')!.getAttribute('data-colors')!,
    ) as [string, string];
    expect(webColors[0]).toContain('0.95');
    expect(webColors[1]).toContain('0.95');

    // web modal clear -> 也保持 0.95
    mockApp = { glassStyle: 'clear' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>web clear</span>
        </GlassSurface>,
      );
    });
    const webClearColors = JSON.parse(
      container.querySelector('[data-testid="fallback-gradient"]')!.getAttribute('data-colors')!,
    ) as [string, string];
    expect(webClearColors[0]).toContain('0.95');
    expect(webClearColors[1]).toContain('0.95');

    // android modal regular -> 0.95
    mockPlatformOS = 'android';
    mockApp = { glassStyle: 'regular' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>android modal</span>
        </GlassSurface>,
      );
    });
    const androidColors = JSON.parse(
      container.querySelector('[data-testid="fallback-gradient"]')!.getAttribute('data-colors')!,
    ) as [string, string];
    expect(androidColors[0]).toContain('0.95');
    expect(androidColors[1]).toContain('0.95');

    // iOS BlurView fallback -> 0.95
    mockPlatformOS = 'ios';
    mockGlassApiAvailable = false;
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>ios blur</span>
        </GlassSurface>,
      );
    });
    const iosBlurColors = JSON.parse(
      container.querySelector('[data-testid="fallback-gradient"]')!.getAttribute('data-colors')!,
    ) as [string, string];
    expect(iosBlurColors[0]).toContain('0.95');
    expect(iosBlurColors[1]).toContain('0.95');

    // iOS NativeGlassView -> 0.95 tint + 不透明底色层
    mockGlassApiAvailable = true;
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="modal">
          <span>ios glass</span>
        </GlassSurface>,
      );
    });
    const iosGlass = container.querySelector('[data-testid="native-glass-view"]')!;
    expect(iosGlass.getAttribute('data-tint')).toContain('0.95');
    const backdropDiv = iosGlass.querySelector('div[data-style*="0.95"]');
    expect(backdropDiv).not.toBeNull();

    // chrome 仍保持原有低透明度
    mockApp = { glassStyle: 'regular' };
    await act(async () => {
      root.render(
        <GlassSurface surfaceRole="chrome">
          <span>ios chrome</span>
        </GlassSurface>,
      );
    });
    const chromeGlass = container.querySelector('[data-testid="native-glass-view"]')!;
    expect(chromeGlass.getAttribute('data-tint')).not.toContain('0.95');
  }));

  test('V4 切换玻璃档位与降低透明度后，日夜弹窗仍有完整不透底的背景且不抢点击', withDom(async (container, root) => {
    const { NIGHT_PALETTE, DAY_PALETTE } = require('../src/theme/tokens');
    for (const mode of ['native', 'blur', 'android', 'web'] as const) {
      mockPlatformOS = mode === 'native' || mode === 'blur' ? 'ios' : mode;
      mockGlassApiAvailable = mode === 'native';
      for (const palette of [NIGHT_PALETTE, DAY_PALETTE]) {
        mockPalette = palette;
        for (const preference of ['regular', 'clear', 'solid']) {
          mockApp = { glassStyle: preference };
          await act(async () => root.render(
            <GlassSurface surfaceRole="modal" tintColor="transparent" style={{ backgroundColor: 'transparent' }}>
              <span>弹窗正文</span>
            </GlassSurface>,
          ));
          for (const reduced of [false, true]) {
            await act(async () => { for (const fn of mockReduceTransparencyListeners) fn(reduced); });
            const text = container.querySelector('span')!;
            expect(text.textContent).toBe('弹窗正文');
            const host = text.parentElement!;
            const styleOf = (element: Element) => JSON.parse(element.getAttribute('data-style') ?? '{}');
            if (styleOf(host).backgroundColor !== palette.panel) {
              // 原生材质不支持直接指定容器背景，但必须在内容之下另有整块实色底板。
              const floor = Array.from(host.children).find(layer =>
                styleOf(layer).backgroundColor === palette.panel && layer.getAttribute('data-events') === 'none');
              expect(floor).toBeDefined();
              expect(styleOf(floor!)).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 });
              expect(floor!.compareDocumentPosition(text) & text.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            }
            if (reduced) {
              expect(container.querySelector('[data-testid="fallback-blur-view"], [data-testid="native-glass-view"]')).toBeNull();
            }
          }
        }
      }
    }
  }));

  test('日夜五层配方来自上游，侧边与对话框按内角、内距和描边同心', () => {
    const { APP_GLASS } = require('../src/theme/appColors');
    const { SHAPE } = require('../src/theme/tokens');
    const source = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../design/tokens/paletale.tokens.json'), 'utf8'));
    for (const key of ['fill', 'border', 'highlight', 'faint', 'shadow']) {
      expect(APP_GLASS.night[key]).toBe(source.nightGlass[key].$value);
      expect(APP_GLASS.day[key]).toBe(source.dayGlass[key].$value);
      expect(APP_GLASS.day[key]).not.toBe(APP_GLASS.night[key]);
    }
    expect(SHAPE.sheet).toBe(SHAPE.sm + SHAPE.sheetPad + SHAPE.rim);
    expect(SHAPE.dialog).toBe(SHAPE.sm + SHAPE.dialogPad + SHAPE.rim);
    expect(SHAPE.rail).toBe(SHAPE.capsule * 2);
    expect(SHAPE.touch).toBe(SHAPE.pill * 2);
    expect(SHAPE.capsule - SHAPE.pill).toBe((SHAPE.rail - SHAPE.touch) / 2);
    expect(SHAPE.glass).toBe(SHAPE.card + SHAPE.glassPad);
  });

  test('降低透明度强制实色，连外传 tint 也不能透出下层，恢复后跟随日夜切换', withDom(async (container, root) => {
    const { NIGHT_PALETTE, DAY_PALETTE } = require('../src/theme/tokens');
    const mount = async () => {
      await act(async () => root.render(<GlassSurface tintColor="rgba(128, 64, 32, 0.1)" style={{ backgroundColor: 'transparent' }}>
        <span>内容</span>
      </GlassSurface>));
    };
    for (const platform of ['web','android','ios'] as const) {
      mockPlatformOS = platform;
      for (const palette of [NIGHT_PALETTE, DAY_PALETTE]) {
        mockPalette = palette;
        await mount();
        await act(async () => { for (const fn of mockReduceTransparencyListeners) fn(true); });
        const shell = container.querySelector('[data-style]')!;
        expect(JSON.parse(shell.getAttribute('data-style')!).backgroundColor).toBe(palette.panel);
        expect(container.querySelector('[data-testid="fallback-blur-view"], [data-testid="native-glass-view"]')).toBeNull();
        await act(async () => { for (const fn of mockReduceTransparencyListeners) fn(false); });
        if (platform === 'ios') {
          const glass = container.querySelector('[data-testid="native-glass-view"]')!;
          expect(glass.getAttribute('data-scheme')).toBe(palette.isDark ? 'dark' : 'light');
          expect(JSON.parse(glass.getAttribute('data-style')!).shadowOpacity).toBe(palette.glassShadowOpacity);
        }
      }
    }
  }));

  test('清透与常规的透色可区分，原生路径和模糊回落不保留旧色号', withDom(async (container, root) => {
    const { NIGHT_PALETTE, DAY_PALETTE } = require('../src/theme/tokens');
    for (const palette of [NIGHT_PALETTE, DAY_PALETTE]) {
      mockPalette = palette;
      const rgb = palette.panel.slice(1).match(/../g).map((part: string) => parseInt(part, 16)).join(', ');
      for (const mode of ['native', 'blur', 'android', 'web'] as const) {
        mockGlassApiAvailable = mode === 'native';
        mockPlatformOS = mode === 'native' || mode === 'blur' ? 'ios' : mode;
        const alpha: number[] = [];
        for (const style of ['clear','regular'] as const) {
          await act(async () => root.render(<GlassSurface overrideGlassStyle={style}><span>内容</span></GlassSurface>));
          const tint = mode === 'native' ? container.querySelector('[data-testid="native-glass-view"]')!.getAttribute('data-tint')!
            : JSON.parse(container.querySelector('[data-testid="fallback-gradient"]')!.getAttribute('data-colors')!)[0];
          expect(tint).toContain(rgb);
          alpha.push(Number(tint.split(',').pop().replace(')','')));
        }
        expect(alpha).toHaveLength(2);
        expect(alpha[0]!).toBeLessThan(alpha[1]!);
      }
    }
  }));

  test('系统降低透明度事件先于异步初始值时，不会闪回玻璃', withDom(async (container, root) => {
    let finish!: (flag: boolean) => void;
    mockTransparencyQuery = new Promise<boolean>(resolve => { finish = resolve; });
    await act(async () => root.render(<GlassSurface><span>内容</span></GlassSurface>));
    expect(container.querySelector('[data-testid="native-glass-view"]')).toBeNull();
    await act(async () => { for (const fn of mockReduceTransparencyListeners) fn(true); });
    await act(async () => { finish(false); await mockTransparencyQuery; });
    expect(container.querySelector('[data-testid="native-glass-view"]')).toBeNull();
    await act(async () => { for (const fn of mockReduceTransparencyListeners) fn(false); });
    expect(container.querySelector('[data-testid="native-glass-view"]')).not.toBeNull();
  }));

  test('Android GlassModal blurDim respects solid / reduceTransparency / custom dimBackground and does not double-stack backdrop opacity', withDom(async (container, root) => {
    mockPlatformOS = 'android';
    mockApp = { glassStyle: 'regular' };

    // 1. Android blurDim regular: mounts AndroidLiquidGlass veil and clears outer dim backgroundColor so opacity is not doubled
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog" blurDim>
          <span>regular blurDim</span>
        </GlassModal>,
      );
    });
    const dimRegular = container.querySelector('[data-testid="glass-modal-dim"]')!;
    expect(JSON.parse(dimRegular.getAttribute('data-style') || '{}').backgroundColor).toBe('transparent');
    expect(dimRegular.querySelector('[data-testid="android-liquid-glass"]')).not.toBeNull();

    // 2. Android blurDim with glassStyle="solid": skips AndroidLiquidGlass veil and renders clean backdrop tint
    mockApp = { glassStyle: 'solid' };
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog" blurDim>
          <span>solid blurDim</span>
        </GlassModal>,
      );
    });
    const dimSolid = container.querySelector('[data-testid="glass-modal-dim"]')!;
    expect(dimSolid.querySelector('[data-testid="android-liquid-glass"]')).toBeNull();
    expect(JSON.parse(dimSolid.getAttribute('data-style') || '{}').backgroundColor).not.toBe('transparent');

    // 3. Android blurDim with reduceTransparency=true: skips AndroidLiquidGlass veil even in regular mode
    mockApp = { glassStyle: 'regular' };
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog" blurDim>
          <span>reduced blurDim</span>
        </GlassModal>,
      );
    });
    expect(container.querySelector('[data-testid="glass-modal-dim"] [data-testid="android-liquid-glass"]')).not.toBeNull();
    await act(async () => {
      for (const fn of mockReduceTransparencyListeners) fn(true);
    });
    const dimReduced = container.querySelector('[data-testid="glass-modal-dim"]')!;
    expect(dimReduced.querySelector('[data-testid="android-liquid-glass"]')).toBeNull();
    expect(JSON.parse(dimReduced.getAttribute('data-style') || '{}').backgroundColor).not.toBe('transparent');

    // Restore reduceTransparency=false
    await act(async () => {
      for (const fn of mockReduceTransparencyListeners) fn(false);
    });

    // 4. Android blurDim with custom dimBackground: preserves custom dimBackground without double-stacking AndroidLiquidGlass
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog" blurDim dimBackground="rgba(10, 20, 30, 0.42)">
          <span>custom dim</span>
        </GlassModal>,
      );
    });
    const dimCustom = container.querySelector('[data-testid="glass-modal-dim"]')!;
    expect(dimCustom.querySelector('[data-testid="android-liquid-glass"]')).toBeNull();
    expect(JSON.parse(dimCustom.getAttribute('data-style') || '{}').backgroundColor).toBe('rgba(10, 20, 30, 0.42)');

    // 5. iOS blurDim remains completely untouched (no AndroidLiquidGlass, keeps dim tint)
    mockPlatformOS = 'ios';
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="dialog" blurDim>
          <span>ios blurDim</span>
        </GlassModal>,
      );
    });
    const dimIos = container.querySelector('[data-testid="glass-modal-dim"]')!;
    expect(dimIos.querySelector('[data-testid="android-liquid-glass"]')).toBeNull();
    expect(JSON.parse(dimIos.getAttribute('data-style') || '{}').backgroundColor).not.toBe('transparent');
  }));

  test('Android GlassModal variant="sheet" (sheetRoundAll=false) passes square bottom corners to AndroidLiquidGlass', withDom(async (container, root) => {
    const { SHAPE } = require('../src/theme/tokens');
    mockPlatformOS = 'android';
    mockApp = { glassStyle: 'regular' };

    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="sheet">
          <span>bottom sheet</span>
        </GlassModal>,
      );
    });

    const glassLayer = container.querySelector('[data-testid="android-liquid-glass"]')!;
    expect(glassLayer).not.toBeNull();
    const glassStyle = JSON.parse(glassLayer.getAttribute('data-style') || '{}');
    expect(glassStyle.borderTopLeftRadius).toBe(SHAPE.sheet);
    expect(glassStyle.borderTopRightRadius).toBe(SHAPE.sheet);
    expect(glassStyle.borderBottomLeftRadius).toBe(0);
    expect(glassStyle.borderBottomRightRadius).toBe(0);

    // Fallback rim inside AndroidLiquidGlass also keeps square bottom corners
    const rimNode = Array.from(glassLayer.querySelectorAll('div')).find((el) => {
      const st = JSON.parse(el.getAttribute('data-style') || '{}');
      return st.borderWidth === 1;
    });
    expect(rimNode).toBeDefined();
    const rimStyle = JSON.parse(rimNode!.getAttribute('data-style') || '{}');
    expect(rimStyle.borderTopLeftRadius).toBe(SHAPE.sheet);
    expect(rimStyle.borderTopRightRadius).toBe(SHAPE.sheet);
    expect(rimStyle.borderBottomLeftRadius).toBe(0);
    expect(rimStyle.borderBottomRightRadius).toBe(0);

    // When sheetRoundAll=true, all four corners use SHAPE.sheet
    await act(async () => {
      root.render(
        <GlassModal visible onClose={jest.fn()} variant="sheet" sheetRoundAll>
          <span>rounded sheet</span>
        </GlassModal>,
      );
    });
    const roundedStyle = JSON.parse(
      container.querySelector('[data-testid="android-liquid-glass"]')!.getAttribute('data-style') || '{}',
    );
    expect(roundedStyle.borderTopLeftRadius).toBe(SHAPE.sheet);
    expect(roundedStyle.borderTopRightRadius).toBe(SHAPE.sheet);
    expect(roundedStyle.borderBottomLeftRadius).toBe(SHAPE.sheet);
    expect(roundedStyle.borderBottomRightRadius).toBe(SHAPE.sheet);
  }));
});
