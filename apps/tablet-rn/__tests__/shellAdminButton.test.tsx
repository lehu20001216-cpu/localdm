import React, { act } from 'react';
import { Shell } from '../src/screens/Shell';

let mockApp: unknown;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(), notificationAsync: jest.fn() }));
jest.mock('expo-audio', () => ({
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.wav', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => ({}),
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-file-system', () => ({ File: class { exists = false; } }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of [
      'enabled', 'minDistance', 'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: () => ({}), Exclusive: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#ffffff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...a: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: jest.fn() },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Image: () => null,
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      accessibilityRole,
      accessibilityState,
      hitSlop,
      testID,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      accessibilityState?: { expanded?: boolean; selected?: boolean };
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
    }) => React.createElement('button', {
      onClick: onPress,
      disabled,
      role: accessibilityRole,
      'aria-label': accessibilityLabel,
      'aria-expanded': accessibilityState?.expanded,
      'aria-selected': accessibilityState?.selected,
      'data-testid': testID,
      'data-hitslop': hitSlop !== undefined ? JSON.stringify(hitSlop) : undefined,
    }, children),
  };
});
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => null),
  removePref: jest.fn(async () => {}),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
  cardImageSource: () => ({ uri: null }),
  pageImageSource: () => ({ uri: null }),
}));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) => React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    G: shape('g'),
    Line: shape('line'),
    LinearGradient: shape('linearGradient'),
    Path: shape('path'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true, message: '' })),
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperUri: null,
    wallpaperBusy: false,
    wallpaperError: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));
jest.mock('../src/data/friction', () => ({
  friction: { tap: jest.fn() },
  shareFriction: jest.fn(async () => {}),
}));
jest.mock('../src/components/ReadingSheet', () => ({ ReadingSheet: () => null }));
jest.mock('../src/components/PhaseSheet', () => ({ PhaseSheet: () => null }));
jest.mock('../src/components/RoleSheet', () => ({ RoleSheet: () => null }));
jest.mock('../src/screens/ReaderScreen', () => ({
  ReaderScreen: ({ mode, renderFrame }: { mode: 'role' | 'manual'; renderFrame?: (b: any) => React.ReactNode }) =>
    renderFrame ? renderFrame({
      pageKind: mode === 'role' ? 'role' : 'handbook',
      stage: null, displayPage: 1, pageCount: 2, cover: null, hasCover: false,
      onNavigate: () => {}, onUnseal: () => {}, jumpOpen: false, onJump: () => {},
      penOpen: false, onPen: () => {}, onSpread: () => {}, tip: null, dismiss: () => {},
    }) : null,
}));
jest.mock('../src/screens/CardsScreen', () => ({ CardsScreen: () => null }));
jest.mock('../src/screens/TalkScreen', () => ({ TalkScreen: () => null }));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    panel: '#2A1016',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    glassFillTop: '#333',
    glassBorder: '#555',
    line: '#444',
    on: '#000',
    ok: '#0a0',
    warn: '#fa0',
    high: '#a00',
  }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

test.each([true, false])('桌面对局顶栏仅对管理员显示「管理员」按钮并可展开设备列表：%s', async (isAdmin) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;

  mockApp = {
    isAdmin,
    night: 'dim',
    immersive: false,
    bookViewOpen: false,
    section: 'book',
    online: true,
    readerNotes: {
      subscribe: () => () => {},
      tool: 'off',
      penColorKey: 'ink',
      canUndo: () => false,
      canRedo: () => false,
      strokesFor: () => [],
    },
    pageAvailable: () => true,
    rolePageCount: 2,
    openedPages: 1,
    cardsToPrepare: 0,
    cardsPrepared: 0,
    hostSpeaking: false,
    hostBusy: false,
    hasNewCards: false,
    unreadTalk: 0,
    readingSheetOpen: false,
    phaseSheetOpen: false,
    roleSheetOpen: false,
    truthUnlocked: false,
    truthPageCount: 0,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微' },
    ui: { phaseTitle: '第一幕 · 相逢', phaseIndex: 1, phaseCount: 5 },
    catalog: {
      storyState: 'Running',
      roles: [{ roleId: 'r1', displayName: '沈知微' }, { roleId: 'r2', displayName: '顾言' }],
      devices: [
        { id: 'd1', label: '平板 A', isAdmin: true, isSelf: true, roleName: '沈知微', online: true },
        { id: 'd2', label: '平板 B', isAdmin: false, isSelf: false, roleName: '顾言', online: true },
      ],
    },
    adminActionContext: () => ({ sessionId: 's', contentGeneration: 1, phaseId: 'p1', expectedRevision: 1 }),
    adminAction: jest.fn(async () => ({ ok: true, message: 'ok' })),
    notify: () => {},
  };

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Shell />);
    });

    const buttons = Array.from(container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>);
    const adminBtn = buttons.find((b) => b.getAttribute('aria-label') === '查看平板设备');
    expect(adminBtn !== undefined).toBe(isAdmin);

    if (isAdmin && adminBtn) {
      await act(async () => {
        adminBtn.click();
      });
      expect(container.textContent).toContain('平板 B');
      expect(container.textContent).not.toContain('设为管理员');
    }
  } finally {
    await act(async () => root.unmount());
    mockApp = undefined;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});

test('Shell 停止播报按钮与顶栏小型胶囊具备 ≥44pt 热区与无障碍语义', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;

  const stopSpeaking = jest.fn();
  mockApp = {
    isAdmin: false,
    night: 'dim',
    immersive: false,
    bookViewOpen: false,
    section: 'book',
    online: true,
    readerNotes: {
      subscribe: () => () => {},
      tool: 'off',
      penColorKey: 'ink',
      canUndo: () => false,
      canRedo: () => false,
      strokesFor: () => [],
    },
    pageAvailable: () => true,
    rolePageCount: 2,
    openedPages: 1,
    cardsToPrepare: 0,
    cardsPrepared: 0,
    hostSpeaking: true,
    hostBusy: false,
    hasNewCards: false,
    unreadTalk: 0,
    readingSheetOpen: false,
    phaseSheetOpen: false,
    roleSheetOpen: false,
    truthUnlocked: false,
    truthPageCount: 0,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微' },
    ui: { phaseTitle: '第一幕 · 相逢', phaseIndex: 1, phaseCount: 5 },
    catalog: {
      storyState: 'Running',
      roles: [{ roleId: 'r1', displayName: '沈知微' }],
      devices: [],
    },
    stopSpeaking,
    notify: () => {},
  };

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Shell />);
    });

    const stopBtn = container.querySelector('[data-testid="shell-stop-speaking-btn"]') as HTMLButtonElement;
    expect(stopBtn).not.toBeNull();
    expect(stopBtn.getAttribute('role')).toBe('button');
    expect(stopBtn.getAttribute('aria-label')).toBe('停止播报');
    const stopSlop = JSON.parse(stopBtn.getAttribute('data-hitslop')!) as { top: number; bottom: number };
    expect(26 + stopSlop.top + stopSlop.bottom).toBeGreaterThanOrEqual(44);

    await act(async () => {
      stopBtn.click();
    });
    expect(stopSpeaking).toHaveBeenCalledTimes(1);

    const settingsBtn = container.querySelector('[data-testid="tool-settings-btn"]') as HTMLButtonElement;
    expect(settingsBtn.getAttribute('role')).toBe('button');
    expect(settingsBtn.getAttribute('aria-label')).toBe('设置');
    const toolSlop = JSON.parse(settingsBtn.getAttribute('data-hitslop')!) as number | { top: number; bottom: number; left: number; right: number };
    const padV = typeof toolSlop === 'number' ? toolSlop * 2 : toolSlop.top + toolSlop.bottom;
    const padH = typeof toolSlop === 'number' ? toolSlop * 2 : toolSlop.left + toolSlop.right;
    expect(42 + padV).toBeGreaterThanOrEqual(44);
    expect(42 + padH).toBeGreaterThanOrEqual(44);
  } finally {
    await act(async () => root.unmount());
    mockApp = undefined;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});
