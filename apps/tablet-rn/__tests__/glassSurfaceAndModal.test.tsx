import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { GlassSurface } from '../src/components/GlassSurface';
import { GlassModal } from '../src/components/GlassModal';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPlatformOS: 'ios' | 'android' | 'web' = 'ios';
let mockGlassApiAvailable = true;
let mockLiquidGlassAvailable = true;
let mockReduceTransparency = false;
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
  return {
    __esModule: true,
    default: {
      View: ({ children }: any) => React.createElement('div', null, children),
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
      isReduceTransparencyEnabled: async () => mockReduceTransparency,
      addEventListener: (_event: string, cb: (v: boolean) => void) => {
        mockReduceTransparencyListeners.add(cb);
        return { remove: () => mockReduceTransparencyListeners.delete(cb) };
      },
    },
    StyleSheet: {
      create: (s: unknown) => s,
      absoluteFill: {},
    },
    View: ({ children, style, testID }: any) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Pressable: ({ children, onPress }: any) => React.createElement('button', { onClick: onPress }, children),
    KeyboardAvoidingView: ({ children }: any) => React.createElement('div', null, children),
  };
});

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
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

  test('同类浮层已清除 0.94/实色绕过，管理员 PhaseSheet 仍保持实色不变', () => {
    const srcRoot = path.resolve(__dirname, '../src');
    for (const rel of [
      'components/GlassModal.tsx',
      'components/DevicesPopover.tsx',
      'components/ClueAttachmentControl.tsx',
    ]) {
      const code = fs.readFileSync(path.join(srcRoot, rel), 'utf8');
      expect(code).not.toContain('0.94');
    }
    const rolePick = fs.readFileSync(path.join(srcRoot, 'screens/RolePickScreen.tsx'), 'utf8');
    expect(rolePick).not.toContain('tintColor={palette.panel}');

    const phaseSheet = fs.readFileSync(path.join(srcRoot, 'components/PhaseSheet.tsx'), 'utf8');
    expect(phaseSheet).toContain('backgroundColor: palette.panel');
  });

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
});
