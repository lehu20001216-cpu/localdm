import React, { act } from 'react';
import { LobbyScreen } from '../src/screens/LobbyScreen';

let mockApp: unknown;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/designAnimation', () => ({ designAnimation: () => null, designTransition: () => null }));
jest.mock('../src/theme/motion', () => ({ useAppReducedMotion: () => false }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));
jest.mock('../src/data/friction', () => ({ shareFriction: jest.fn(async () => {}) }));
jest.mock('../src/components/useSeatWallpaper', () => ({
  useSeatWallpaper: () => ({
    wallpaperBusy: false,
    wallpaperError: null,
    wallpaperUri: null,
    onChooseWallpaper: jest.fn(),
    onResetWallpaper: jest.fn(),
  }),
}));

jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));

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

const mockPan: Record<string, (e: { translationX: number; velocityX: number }) => void> = {};
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
  Gesture: {
    Pan: () => {
      const chain: Record<string, unknown> = {};
      for (const key of ['enabled', 'maxPointers', 'minDistance', 'activeOffsetX', 'failOffsetY', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) {
        chain[key] = (fn: any) => {
          if (typeof fn === 'function') mockPan[key] = fn;
          return chain;
        };
      }
      return chain;
    },
  },
}));

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: unknown) => C },
    useDerivedValue: () => ({ value: 0 }),
    Easing: { out: () => (x: number) => x, cubic: (x: number) => x, linear: (x: number) => x, bezier: () => (x: number) => x, inOut: () => (x: number) => x, ease: (x: number) => x },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    useSharedValue: (value: number) => require('react').useRef({ value }).current,
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withTiming: (n: number, _cfg?: unknown, cb?: (finished?: boolean) => void) => {
      cb?.(true);
      return n;
    },
    withDelay: (_d: number, n: number) => n,
    withRepeat: (n: number) => n,
    withSpring: (n: number) => n,
    runOnJS: (fn: unknown) => fn,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (spec: Record<string, unknown>) => spec.ios ?? spec.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceTransparencyEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    Alert: { alert: jest.fn() },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, accessibilityLabel }: { children?: React.ReactNode; testID?: string; accessibilityLabel?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('span', { 'data-testid': testID }, children),
    KeyboardAvoidingView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    ScrollView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID }, children),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      onPressIn,
      onPressOut,
      testID,
    }: {
      children: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
      testID?: string;
    }) =>
      React.createElement(
        'button',
        {
          onClick: () => !disabled && onPress?.(),
          onPointerDown: () => !disabled && onPressIn?.(),
          onPointerUp: () => !disabled && onPressOut?.(),
          disabled: !!disabled,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      ),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  return {
    SafeAreaInsetsContext: React.createContext({ top: 0, right: 0, bottom: 0, left: 0 }),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    bg: '#101012',
    ink: '#ffffff',
    ink2: '#eeeeee',
    ink3: '#dddddd',
    brass: '#aaaa00',
    brassHi: '#cccc00',
    glassFillTop: '#444400',
    on: '#000000',
    ok: '#00aa00',
    warn: '#ffaa00',
    panel: '#222222',
    glow: '#332211',
    line: '#555555',
    glassBorder: '#666666',
  }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

test.each([true, false])('大厅的公开预览、设备气泡及管理员按钮按身份显示：%s', async (isAdmin) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;

  const adminAction = jest.fn(async () => ({ ok: true, message: '已生效' }));
  mockApp = {
    api: {},
    serverAddress: 'pc:5188',
    online: true,
    stage: 'waitingStory',
    isAdmin,
    adminActionContext: () => ({ sessionId: '', contentGeneration: 1, phaseId: '', expectedRevision: 0 }),
    adminAction,
    catalog: {
      storyState: 'None',
      generation: 1,
      hasAdmin: isAdmin,
      taskIdentity: {
        sessionId: '',
        generation: 1,
        roleId: null,
        claimEpoch: 0,
        transitionEpoch: 0,
        instanceId: 'test',
      },
      devices: [
        { id: 'self', label: '本机平板', isAdmin, isSelf: true, roleName: null, online: true },
        { id: 'other', label: '平板 B', isAdmin: false, isSelf: false, roleName: '角色甲', online: true },
      ],
    },
    fetchPackages: jest.fn(async () => [
      {
        id: 'p',
        title: '合成剧本',
        playerCount: 5,
        synopsis: '合成公开简介',
        roles: [{ name: '角色甲', description: '简介', imageUrl: null }],
      },
      { id: 'p2', title: '第二本', playerCount: 4, synopsis: '第二段简介', roles: [] },
      ...Array.from({ length: 22 }, (_, i) => ({
        id: 'bulk-' + i,
        title: '剧本编号' + (i + 3),
        playerCount: 12,
        synopsis: '公开长简介'.repeat(48) + (i + 3),
        roles: Array.from({ length: 12 }, (_, slot) => ({ name: '第' + (slot + 1) + '位' })),
      })),
    ]),
  };

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<LobbyScreen />);
    });

    expect(container.textContent).toContain('合成剧本');
    expect(container.textContent).toContain('合成公开简介');

    await act(async () => {
      mockPan.onStart!({ translationX: 0, velocityX: 0 });
      mockPan.onEnd!({ translationX: -64, velocityX: -850 });
    });
    expect(container.textContent).toContain('第二段简介');

    const endCover = container.querySelector('[data-testid="lobby-cover-bulk-21"]') as HTMLButtonElement | null;
    expect(endCover).not.toBeNull();
    await act(async () => endCover!.click());
    expect(container.textContent).toContain('公开长简介'.repeat(48) + '24');
    expect(container.textContent).not.toContain('第二段简介');
    expect(adminAction).not.toHaveBeenCalled();

    const holdBtn = container.querySelector('[data-testid="lobby-pick"]') as HTMLButtonElement | null;
    expect(holdBtn !== null).toBe(isAdmin);
    if (isAdmin) {
      expect(holdBtn?.getAttribute('aria-label')).toBe('按住就玩这本');
    } else {
      expect(container.textContent).toContain('请在电脑上选剧本');
    }

    const devicesBtn = container.querySelector('[data-testid="lobby-devices-btn"]') as HTMLButtonElement | null;
    expect(devicesBtn).not.toBeNull();
    expect(devicesBtn?.textContent).toContain('台平板');
    await act(async () => {
      devicesBtn!.click();
    });

    expect(container.textContent).toContain('角色甲');
    const grantBtn = Array.from(
      container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent === '设为管理员');
    expect(grantBtn).toBeUndefined();
    expect(adminAction).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    mockApp = undefined;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});

test('A1 连上后所有人都能看剧本和角色介绍，但只有管理员能选开哪一本', async () => {
  jest.useFakeTimers();
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;

  const pkg = {
    id: 'pkg-1',
    title: '合成测试剧本',
    synopsis: '一段公开剧情简介',
    playerCount: 4,
    roles: [{ name: '角色甲', description: '角色甲简介' }, { name: '角色乙', description: '角色乙简介' }],
  };
  const adminAction = jest.fn(async () => ({ ok: true, message: '已开局' }));
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    // 非管理员：能看剧本和角色介绍，但没有选开按钮
    mockApp = {
      api: {},
      serverAddress: '192.168.1.25:5188',
      online: true,
      stage: 'waitingStory',
      isAdmin: false,
      catalog: { generation: 1, devices: [] },
      fetchPackages: jest.fn(async () => [pkg]),
      adminActionContext: jest.fn(() => ({})),
      adminAction,
    };
    await act(async () => {
      root.render(<LobbyScreen />);
      await Promise.resolve();
    });
    expect(container.textContent).toContain('合成测试剧本');
    expect(container.textContent).toContain('一段公开剧情简介');
    await act(async () => (container.querySelector('[data-testid="lobby-roles-btn"]') as HTMLButtonElement).click());
    expect(container.textContent).toContain('角色甲简介');
    expect(container.querySelector('[data-testid="lobby-pick"]')).toBeNull();
    expect(adminAction).not.toHaveBeenCalled();

    // 管理员：可以看到并按住选开剧本
    mockApp = { ...(mockApp as Record<string, unknown>), isAdmin: true };
    await act(async () => {
      root.render(<LobbyScreen />);
      await Promise.resolve();
    });
    const openBtn = container.querySelector('[data-testid="lobby-pick"]') as HTMLButtonElement | null;
    expect(openBtn).not.toBeNull();
    await act(async () => {
      openBtn!.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
      jest.advanceTimersByTime(1100);
      await Promise.resolve();
    });
    expect(adminAction).toHaveBeenCalledWith('open', 'pkg-1', {});
  } finally {
    jest.useRealTimers();
    await act(async () => root.unmount());
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});

test('已连电脑但没有剧本时显示大厅空态和刷新入口', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  mockApp = {
    api: {},
    serverAddress: '192.168.1.25:5188',
    online: true,
    stage: 'waitingStory',
    isAdmin: false,
    catalog: { generation: 1, devices: [] },
    fetchPackages: jest.fn(async () => []),
  };

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => root.render(<LobbyScreen />));
    expect(container.textContent).toContain('书架上还没有剧本');
    expect(container.querySelector('[data-testid="lobby-reload"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});

test('断线时书架留着，换了连接也不丢，连回来自动再读一遍', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  const fetchPackages = jest.fn(async () => [{ id: 'p', title: '原来那本', playerCount: 5, synopsis: '', roles: [] }]);
  const base = { online: true, stage: 'lobby', isAdmin: false, catalog: { generation: 1, devices: [] }, fetchPackages };
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const show = (part: object) => act(async () => { mockApp = { ...base, ...part }; root.render(<LobbyScreen />); });
  try {
    await show({ api: { base: 'pc-a' } });
    expect(container.textContent).toContain('原来那本');
    const before = fetchPackages.mock.calls.length;
    await show({ api: { base: 'pc-a' }, online: false });
    expect(container.textContent).toContain('原来那本');
    expect(container.textContent).toContain('和电脑断开了');
    expect(fetchPackages).toHaveBeenCalledTimes(before);
    fetchPackages.mockResolvedValue([{ id: 'n', title: '新导入的', playerCount: 5, synopsis: '', roles: [] }]);
    await show({ api: { base: 'pc-a' } });
    expect(container.textContent).toContain('新导入的');
    expect(container.textContent).not.toContain('和电脑断开了');
    await show({ api: { base: 'pc-b' }, online: false });
    expect(container.textContent).not.toContain('新导入的');
  } finally {
    await act(async () => root.unmount());
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});
