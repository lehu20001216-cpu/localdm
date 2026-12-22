import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Platform, View } from 'react-native';

const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';

jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-image', () => {
  const React = require('react');
  return {
    Image: ({ alt, accessibilityLabel, accessible, accessibilityElementsHidden, importantForAccessibility, testID, source }: any) =>
      React.createElement('img', {
        'data-testid': testID,
        src: typeof source === 'string' ? source : source?.uri ?? '',
        alt: alt ?? accessibilityLabel,
        'aria-label': accessibilityLabel,
        'data-accessible': accessible === undefined ? undefined : String(accessible),
        'aria-hidden': accessibilityElementsHidden ? 'true' : undefined,
        'data-important-for-a11y': importantForAccessibility,
      }),
  };
});
jest.mock('../src/components/WebDialogContainer', () => jest.requireActual('../src/components/WebDialogContainer.web'));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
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
  const makeChain = (): any => {
    const fn: any = new Proxy(() => fn, {
      get: (_target, prop) => (prop === 'then' ? undefined : () => fn),
    });
    return fn;
  };
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: makeChain, Pinch: makeChain, Tap: makeChain, Simultaneous: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, testID, style, role, accessibilityRole, ...rest }: any) =>
    React.createElement(
      'div',
      {
        'data-testid': testID,
        'data-style': JSON.stringify(flatten(style)),
        role: role ?? accessibilityRole,
        'aria-modal': rest['aria-modal'],
        'aria-labelledby': rest['aria-labelledby'],
        'aria-label': rest['aria-label'] ?? rest.accessibilityLabel,
      },
      children,
    );
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    runOnJS: (fn: any) => fn,
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const mapA11y = (props: Record<string, any>) => {
    const out: Record<string, any> = {};
    if (props.role !== undefined) out.role = props.role;
    else if (props.accessibilityRole !== undefined) out.role = props.accessibilityRole;
    if (props['aria-modal'] !== undefined) out['aria-modal'] = props['aria-modal'];
    if (props['aria-labelledby'] !== undefined) out['aria-labelledby'] = props['aria-labelledby'];
    if (props['aria-label'] !== undefined) out['aria-label'] = props['aria-label'];
    else if (props.accessibilityLabel !== undefined) out['aria-label'] = props.accessibilityLabel;
    if (props['aria-level'] !== undefined) out['aria-level'] = props['aria-level'];
    if (props['aria-pressed'] !== undefined) out['aria-pressed'] = props['aria-pressed'];
    if (props['aria-checked'] !== undefined) out['aria-checked'] = props['aria-checked'];
    else if (props.accessibilityState?.checked !== undefined) out['aria-checked'] = props.accessibilityState.checked;
    if (props['aria-valuemin'] !== undefined) out['aria-valuemin'] = props['aria-valuemin'];
    if (props['aria-valuemax'] !== undefined) out['aria-valuemax'] = props['aria-valuemax'];
    if (props['aria-valuenow'] !== undefined) out['aria-valuenow'] = props['aria-valuenow'];
    if (props['aria-valuetext'] !== undefined) out['aria-valuetext'] = props['aria-valuetext'];
    if (props.accessibilityState?.selected !== undefined) out['aria-selected'] = props.accessibilityState.selected;
    if (props.accessibilityState?.disabled !== undefined) out['aria-disabled'] = props.accessibilityState.disabled;
    if (props.tabIndex !== undefined) out.tabIndex = props.tabIndex;
    if (props.id !== undefined) out.id = props.id;
    else if (props.nativeID !== undefined) out.id = props.nativeID;
    if (props.testID !== undefined) out['data-testid'] = props.testID;
    return out;
  };
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (map: Record<string, unknown>) => map[mockPlatformOS] ?? map.default,
    },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      flatten,
      create: <T,>(styles: T): T => styles,
      absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
      hairlineWidth: 1,
    },
    useWindowDimensions: () => ({ width: 1180, height: 820, scale: 2, fontScale: 1 }),
    View: React.forwardRef(({ children, style, ...rest }: any, ref: any) =>
      React.createElement('div', { ref, 'data-style': JSON.stringify(flatten(style)), ...mapA11y(rest) }, children),
    ),
    Text: React.forwardRef(({ children, style, ...rest }: any, ref: any) =>
      React.createElement('span', { ref, 'data-style': JSON.stringify(flatten(style)), ...mapA11y(rest) }, children),
    ),
    ScrollView: React.forwardRef(({ children, style, ...rest }: any, ref: any) =>
      React.createElement('div', { ref, 'data-style': JSON.stringify(flatten(style)), ...mapA11y(rest) }, children),
    ),
    Pressable: React.forwardRef(({ children, style, onPress, onFocus, onBlur, disabled, ...rest }: any, ref: any) => {
      const [focused, setFocused] = React.useState(false);
      const state = { pressed: false, focused, hovered: false };
      const rendered = typeof children === 'function' ? children(state) : children;
      const resolvedStyle = typeof style === 'function' ? style(state) : style;
      const a11y = mapA11y(rest);
      const tabIndex = rest.tabIndex !== undefined ? rest.tabIndex : disabled ? -1 : 0;
      return React.createElement(
        'button',
        {
          ref,
          type: 'button',
          disabled,
          tabIndex,
          onClick: disabled ? undefined : onPress,
          onFocus: (e: unknown) => {
            setFocused(true);
            onFocus?.(e);
          },
          onBlur: (e: unknown) => {
            setFocused(false);
            onBlur?.(e);
          },
          'data-style': JSON.stringify(flatten(resolvedStyle)),
          ...a11y,
        },
        rendered,
      );
    }),
    Modal: ({ visible, children }: any) => (visible ? React.createElement('div', { 'data-modal': 'true' }, children) : null),
    TextInput: React.forwardRef(({ value, onChangeText, placeholder, ...rest }: any, ref: any) =>
      React.createElement('input', {
        ref,
        value: value ?? '',
        placeholder,
        onChange: (e: any) => onChangeText?.(e.target.value),
        ...mapA11y(rest),
      }),
    ),
  };
});

import { normalizeButtonA11yProps, radioA11y, sliderA11y } from '../src/components/webAria';
import { ensureWebFonts } from '../src/theme/webFonts';
import { V2Provider, resolveV2Colors } from '../src/v2/theme';
import { Avatar, V2Pressable } from '../src/v2/kit';
import { Frame } from '../src/v2/Frame';
import { ClueFace } from '../src/v2/ClueCard';
import { PickView } from '../src/v3/Pick';
import { CluesView } from '../src/v2/CluesView';
import { PhaseDrawer } from '../src/v2-pages/PhaseDrawer';
import { LobbyView } from '../src/v2-pages/LobbyView';
import { WaitingView } from '../src/v2-pages/WaitingView';
import { ConnectView } from '../src/v2-pages/ConnectView';
import { SecretSubmissionOverlay } from '../src/v2-pages/SecretSubmissionOverlay';
import { PageDots, StoryCoverArt } from '../src/v2-pages/kitExtra';
import { AmbientBackdrop } from '../src/components/AmbientBackdrop';
import { NightFilterImage } from '../src/components/NightFilterImage';

function withDom(run: (container: HTMLDivElement, root: any, dom: JSDOM) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root') as HTMLDivElement;
    const root = createRoot(container);
    try {
      await run(container, root, dom);
    } finally {
      await act(async () => root.unmount());
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  };
}

function parseRgba(color: string): [number, number, number, number] {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!rgba) throw new Error(`Unsupported color format: ${color}`);
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
}

function compositeOver(fg: string, bg: string): [number, number, number] {
  const [fr, fgC, fb, fa] = parseRgba(fg);
  const [br, bgC, bb] = parseRgba(bg);
  return [fr * fa + br * (1 - fa), fgC * fa + bgC * (1 - fa), fb * fa + bb * (1 - fa)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(compositeOver(fg, bg));
  const l2 = luminance(compositeOver(bg, '#000000'));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Tablet RN 7 accessibility fixes', () => {
  beforeEach(() => {
    mockPlatformOS = 'web';
  });

  test('Fix 1: V2Pressable renders high-contrast web focus ring & V2Provider syncs colorScheme', withDom(async (container, root, dom) => {
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <V2Pressable testID="focus-target" accessibilityRole="button" accessibilityLabel="测试按钮" onPress={() => {}}>
            <View />
          </V2Pressable>
        </V2Provider>,
      );
    });

    expect(dom.window.document.documentElement.style.colorScheme).toBe('dark');
    expect(dom.window.document.documentElement.style.getPropertyValue('--localdm-focus-ring')).toBe(resolveV2Colors(true).acc);

    const btn = container.querySelector<HTMLButtonElement>('[data-testid="focus-target"]')!;
    await act(async () => {
      btn.focus();
    });
    const focusedStyle = JSON.parse(btn.getAttribute('data-style') || '{}');
    expect(focusedStyle.outlineStyle).toBe('solid');
    expect(focusedStyle.outlineWidth).toBe(2);
    expect(focusedStyle.outlineColor).toBe(resolveV2Colors(true).acc);

    // Verify >= 3:1 focus ring contrast in both dark and light modes
    const night = resolveV2Colors(true);
    const day = resolveV2Colors(false);
    expect(contrastRatio(night.acc, night.bg)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(day.acc, day.bg)).toBeGreaterThanOrEqual(3);

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <V2Pressable testID="focus-target" accessibilityRole="button" accessibilityLabel="测试按钮" onPress={() => {}}>
            <View />
          </V2Pressable>
        </V2Provider>,
      );
    });
    expect(dom.window.document.documentElement.style.colorScheme).toBe('light');
  }));

  test('Fix 2: Meaningful images expose Chinese alt/accessibilityLabel and decorative images are hidden from AT', withDom(async (container, root) => {
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <Avatar name="沈知微" source={{ uri: 'https://example.com/a.jpg' }} size={40} />
          <Avatar name="沈知微" source={{ uri: 'https://example.com/a.jpg' }} size={40} decorative />
          <ClueFace
            clue={{ id: 'c1', order: 1, group: 'g1', ratio: 0.75, backRatio: 0.75, hasBack: false, showBack: false, opened: true, seen: false, fresh: false }}
            side="front"
            groupName="书房"
            size="thumb"
            radius={8}
            image={() => ({ uri: 'https://example.com/c1.jpg' })}
            height={180}
          />
          <StoryCoverArt source={{ uri: 'https://example.com/cover.jpg' }} title="雾夜庄园" publicCover />
          <NightFilterImage source={{ uri: 'https://example.com/page.jpg' }} nightMode="off" alt="第 1 页" style={{ width: 100, height: 140 }} />
          <AmbientBackdrop wallpaperUri="https://example.com/bg.jpg" />
        </V2Provider>,
      );
    });

    const imgs = Array.from(container.querySelectorAll('img'));
    expect(imgs.some((img) => img.getAttribute('alt') === '沈知微的头像')).toBe(true);
    expect(imgs.some((img) => img.getAttribute('alt') === '书房 线索卡第 1 张')).toBe(true);
    // 用户 12-19 决定书架一律用书名占位、不显示封面图（StoryCoverArt 走竖排书名占位）
    const coverFallback = container.querySelector('[data-testid="story-cover-title-fallback"]');
    expect(coverFallback).not.toBeNull();
    expect(coverFallback?.textContent).toContain('雾夜庄园');
    expect(imgs.some((img) => img.getAttribute('alt') === '第 1 页')).toBe(true);

    // Decorative Avatar + AmbientBackdrop layers must have alt="" and aria-hidden="true"
    const decorativeImgs = imgs.filter((img) => img.getAttribute('alt') === '');
    expect(decorativeImgs.length).toBeGreaterThanOrEqual(2);
    for (const img of decorativeImgs) {
      expect(img.getAttribute('aria-hidden')).toBe('true');
      expect(img.getAttribute('data-accessible')).toBe('false');
      expect(img.getAttribute('data-important-for-a11y')).toBe('no');
    }
  }));

  test('Fix 3: webAria emits aria-checked for radio and role=slider + aria-value* for adjustable on web', withDom(async (container, root) => {
    mockPlatformOS = 'web';
    expect(normalizeButtonA11yProps('radio', { checked: true })).toMatchObject({
      'aria-checked': true,
      accessibilityState: { checked: true },
    });
    expect(radioA11y(false)).toMatchObject({
      accessibilityRole: 'radio',
      'aria-checked': false,
    });
    expect(
      normalizeButtonA11yProps('adjustable', undefined, { min: 1, max: 6, now: 3, text: '第 3 / 6 页' }),
    ).toMatchObject({
      role: 'slider',
      'aria-valuemin': 1,
      'aria-valuemax': 6,
      'aria-valuenow': 3,
      'aria-valuetext': '第 3 / 6 页',
    });
    expect(sliderA11y({ min: 0, max: 100, now: 40, text: '播放进度 40%' })).toMatchObject({
      accessibilityRole: 'adjustable',
      role: 'slider',
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': 40,
      'aria-valuetext': '播放进度 40%',
    });

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PageDots total={5} current={2} onSelectIndex={() => {}} />
        </V2Provider>,
      );
    });
    const slider = container.querySelector('[role="slider"]');
    expect(slider).not.toBeNull();
    expect(slider?.getAttribute('aria-valuemin')).toBe('1');
    expect(slider?.getAttribute('aria-valuemax')).toBe('5');
    expect(slider?.getAttribute('aria-valuenow')).toBe('3');
    expect(slider?.getAttribute('aria-valuetext')).toBe('第 3 项，共 5 项');

    // Native preserves RN accessibility props without web-only ARIA attributes
    mockPlatformOS = 'ios';
    expect(Platform.OS).toBe('ios');
    const nativeSlider = sliderA11y({ min: 0, max: 100, now: 20 });
    expect(nativeSlider.role).toBeUndefined();
    expect(nativeSlider['aria-valuenow']).toBeUndefined();
    expect(nativeSlider.accessibilityRole).toBe('adjustable');
  }));

  test('Fix 4: Expo web app.json configures lang="zh-CN" and ensureWebFonts syncs documentElement.lang', withDom(async (_container, _root, dom) => {
    const appJsonPath = path.resolve(__dirname, '..', 'app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
    expect(appJson.expo?.web?.lang).toBe('zh-CN');

    dom.window.document.documentElement.lang = 'en';
    ensureWebFonts();
    expect(dom.window.document.documentElement.lang).toBe('zh-CN');
  }));

  test('Fix 5: PickView & CluesView expose main landmark and h1; non-admin PhaseDrawer exposes focusable close control', withDom(async (container, root) => {
    const onClose = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PickView
            title="雾夜庄园"
            roles={[
              { id: 'r1', name: '沈知微', art: { uri: 'https://example.com/r1.jpg' }, intro: '', face: null, page: null, state: 'free' },
              { id: 'r2', name: '陆清宴', art: { uri: 'https://example.com/r2.jpg' }, intro: '', face: null, page: null, state: 'free' },
            ]}
            selectedId="r1"
            onSelect={() => {}}
            phase="pick"
            joined={0}
            holdMs={600}
            onHoldStart={() => {}}
            onHoldCancel={() => {}}
            onClaim={() => {}}
            onTakeover={() => {}}
            onContinue={() => {}}
            onDismissError={() => {}}
            onPickAgain={() => {}}
            onRetry={() => {}}
            onChangePc={() => {}}
            onSeat={() => {}}
            onSettings={() => {}}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[role="main"]')).not.toBeNull();
    expect(container.querySelector('[role="heading"][aria-level="1"]')).not.toBeNull();
    const radios = container.querySelectorAll('[role="radio"]');
    expect(radios.length).toBeGreaterThanOrEqual(2);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PhaseDrawer
            visible
            onClose={onClose}
            isAdmin={false}
            adminName="沈知微"
            adminAvatar={{ kind: 'initials', name: '沈知微' }}
            paused={false}
            mode="mid"
            currentPhaseIndex={1}
            phases={[
              { id: 'p1', title: '阅读本子' },
              { id: 'p2', title: '第一轮搜证' },
            ]}
            devices={[]}
            stories={[]}
            onStartGame={() => {}}
            onAdvancePhase={() => {}}
            onOverrideCheckpoint={() => {}}
            onTogglePause={() => {}}
            onReplay={() => {}}
            onHostCommand={() => {}}
            onRevertPhase={() => {}}
            onRevealTruth={() => {}}
            onSelectStory={() => {}}
            onRestartGame={() => {}}
            onEndGame={() => {}}
          />
        </V2Provider>,
      );
    });
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="phase-drawer-close"]');
    expect(closeBtn).not.toBeNull();
    expect(closeBtn?.getAttribute('aria-label')).toBe('关闭环节进度');
    await act(async () => {
      closeBtn?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <PhaseDrawer
            visible
            onClose={onClose}
            isAdmin
            adminName="沈知微"
            adminAvatar={{ kind: 'initials', name: '沈知微' }}
            paused={false}
            mode="mid"
            currentPhaseIndex={1}
            phases={[
              { id: 'p1', title: '阅读本子' },
              { id: 'p2', title: '第一轮搜证' },
            ]}
            devices={[]}
            stories={[]}
            onStartGame={() => {}}
            onAdvancePhase={() => {}}
            onOverrideCheckpoint={() => {}}
            onTogglePause={() => {}}
            onReplay={() => {}}
            onHostCommand={() => {}}
            onRevertPhase={() => {}}
            onRevealTruth={() => {}}
            onSelectStory={() => {}}
            onRestartGame={() => {}}
            onEndGame={() => {}}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="phase-drawer-close"]')?.getAttribute('aria-label')).toBe('关闭控场');
  }));

  test('Fix 6 & 7: Label in Name matches visible text and CluesView unselected filter chips use controlBorder (>= 3:1)', withDom(async (container, root) => {
    const baseFrame = {
      onSection: () => {},
      fresh: [] as const,
      seat: { name: '沈知微', avatar: null, admin: true },
      onSeat: () => {},
      onDevices: () => {},
      phase: { number: 2, name: '一搜' },
      onPhase: () => {},
      network: 'online' as const,
      onReconnect: () => {},
      onSettings: () => {},
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <Frame section="cards" {...baseFrame}>
            <View />
          </Frame>
          <LobbyView
            stories={[{ id: 's1', title: '雾夜庄园', playerCount: 6, cover: { uri: 'https://example.com/s1.jpg' }, roles: [] }]}
            deviceCount={4}
            isAdmin
            hostAddress="127.0.0.1"
            onOpenDevices={() => {}}
            onOpenSettings={() => {}}
          />
          <WaitingView
            openedStory={{ title: '雾夜庄园', playerCount: 6, cover: { uri: 'https://example.com/s1.jpg' } }}
            mode="opened"
            peers={[]}
            onEnterRolePick={() => {}}
            onOpenSettings={() => {}}
          />
        </V2Provider>,
      );
    });

    const navSeat = container.querySelector('[data-testid="nav-seat"]')!;
    expect(navSeat.getAttribute('aria-label')).toContain('沈知微');
    const navPhase = container.querySelector('[data-testid="nav-phase"]')!;
    expect(navPhase.getAttribute('aria-label')).toContain('一搜');
    const lobbyDevices = container.querySelector('[data-testid="lobby-devices-btn"]')!;
    expect(lobbyDevices.getAttribute('aria-label')).toContain('4 台平板');
    const waitingPick = container.querySelector('[data-testid="waiting-pick-btn"]')!;
    expect(waitingPick.getAttribute('aria-label')).toContain('选角');
    const waitingDevices = container.querySelector('[data-testid="waiting-devices-btn"]')!;
    expect(waitingDevices.getAttribute('aria-label')).toBe('0 台平板，查看已连平板');
    expect(waitingDevices.getAttribute('aria-label')).toContain('0 台平板');

    // WaitingView reconnecting retry button, ConnectView open settings button, SecretSubmissionOverlay submit button
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <WaitingView
            mode="reconnecting"
            linkFailureText="连接超时"
            peers={[{ id: 'p1', label: '甲' }, { id: 'p2', label: '乙' }]}
            onRetryReconnect={() => {}}
            onChangePc={() => {}}
            onOpenSettings={() => {}}
          />
          <ConnectView
            status="no-camera"
            noCamera
            webManual={false}
            onOpenSystemSettings={() => {}}
          />
          <SecretSubmissionOverlay
            items={[{ id: 'q1', kind: 'SecretText', title: '谁是凶手？' }]}
            drafts={{ q1: '沈知微' }}
            selections={{}}
            expanded
            submitted={false}
            sending={false}
            online
            onToggleExpanded={() => {}}
            onChangeDraft={() => {}}
            onToggleOption={() => {}}
            onSubmit={() => {}}
          />
        </V2Provider>,
      );
    });

    const waitingDevicesMulti = container.querySelector('[data-testid="waiting-devices-btn"]')!;
    expect(waitingDevicesMulti.getAttribute('aria-label')).toBe('2 台平板，查看已连平板');
    const retryBtn = container.querySelector('[data-testid="waiting-retry-reconnect-btn"]')!;
    expect(retryBtn.getAttribute('aria-label')).toBe('重试，重新连接主持电脑');
    const openSettingsBtn = container.querySelector('[data-testid="connect-open-settings-btn"]')!;
    expect(openSettingsBtn.getAttribute('aria-label')).toBe('打开系统设置，配置相机权限');
    const secretSubmitBtn = container.querySelector('[data-testid="secret-submit-btn"]')!;
    expect(secretSubmitBtn.getAttribute('aria-label')).toBe('提交，私密提交');

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <SecretSubmissionOverlay
            items={[{ id: 'q1', kind: 'SecretText', title: '谁是凶手？' }]}
            drafts={{ q1: '沈知微' }}
            selections={{}}
            expanded
            submitted={false}
            sending
            online
            onToggleExpanded={() => {}}
            onChangeDraft={() => {}}
            onToggleOption={() => {}}
            onSubmit={() => {}}
          />
        </V2Provider>,
      );
    });
    const secretSubmittingBtn = container.querySelector('[data-testid="secret-submit-btn"]')!;
    expect(secretSubmittingBtn.getAttribute('aria-label')).toBe('提交中，正在私密提交');

    // Fix 7: CluesView unselected bookmark/round/person filter chips use controlBorder
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <CluesView
            clues={[
              { id: 'c1', order: 1, group: '第一轮/人物/沈知微', ratio: 0.75, backRatio: 0.75, hasBack: false, showBack: false, opened: true, seen: false, fresh: false },
            ]}
            groups={[{ key: '第一轮/人物/沈知微', paused: false }]}
            groupName={() => '书房'}
            matches={() => true}
            layout="grid"
            onLayout={() => {}}
            image={() => ({ uri: 'https://example.com/c1.jpg' })}
            onFlip={() => {}}
            onShown={() => {}}
            onViewer={() => {}}
            onToggleSeen={() => {}}
            onToggleBookmark={() => {}}
            scope="table"
            openId={null}
            onOpened={() => {}}
            toast={null}
            frame={baseFrame}
          />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="clues-screen-heading"]')?.getAttribute('aria-level')).toBe('1');
    const night = resolveV2Colors(true);
    const day = resolveV2Colors(false);
    expect(contrastRatio(night.controlBorder, night.bg)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(day.controlBorder, day.bg)).toBeGreaterThanOrEqual(3);

    const bookmarkChip = container.querySelector('[data-testid="cards-filter-bookmarked"]')!;
    const roundChip = container.querySelector('[data-testid="cards-facet-round-第一轮"]')!;
    const personChip = container.querySelector('[data-testid="cards-facet-person-沈知微"]')!;

    expect(bookmarkChip.getAttribute('aria-label')).toContain('已收藏');
    expect(roundChip.getAttribute('aria-label')).toContain('第一轮');
    expect(personChip.getAttribute('aria-label')).toContain('沈知微');

    // Bookmark filter is now a borderless underline tab (no low-contrast border); facet chips use controlBorder
    expect(JSON.parse(bookmarkChip.getAttribute('data-style') || '{}').borderColor).toBeUndefined();
    expect(JSON.parse(roundChip.getAttribute('data-style') || '{}').borderColor).toBe(night.controlBorder);
    expect(JSON.parse(personChip.getAttribute('data-style') || '{}').borderColor).toBe(night.controlBorder);
  }));
});
