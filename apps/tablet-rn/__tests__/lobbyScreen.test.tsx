import React, { act } from 'react';
import { LobbyScreen } from '../src/screens/LobbyScreen';

let mockApp: unknown;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/theme/designAnimation', () => ({ designAnimation: () => null, designTransition: () => null }));
jest.mock('../src/theme/motion', () => ({ useAppReducedMotion: () => false }));
jest.mock('../src/theme/cssMotion', () => {
  const React = require('react');
  const RN = require('react-native');
  return {
    MotionView: RN.View,
    MotionText: RN.Text,
    MotionPressable: RN.Pressable,
    designPalette: (palette: unknown) => palette,
  };
});

const mockPan: Record<string, (e: { translationX: number; velocityX: number }) => void> = {};
jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: { Pan: () => {
    const chain: Record<string, unknown> = {};
    for (const key of ['enabled', 'activeOffsetX', 'failOffsetY', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) {
      chain[key] = (fn: typeof mockPan[string]) => { mockPan[key] = fn; return chain; };
    }
    return chain;
  } },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: require('react-native').View },
  Easing: { linear: (x: number) => x, bezier: () => (x: number) => x },
  useSharedValue: (value: number) => require('react').useRef({ value }).current,
  useAnimatedStyle: (fn: () => unknown) => fn(),
  withSpring: (n: number) => n,
  runOnJS: (fn: unknown) => fn,
}));

jest.mock('react-native', () => {
  const React = require('react');
  return {
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
      onPressIn,
      onPressOut,
      testID,
    }: {
      children: React.ReactNode;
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
          onClick: onPress,
          onPointerDown: onPressIn,
          onPointerUp: onPressOut,
          disabled,
          'aria-label': accessibilityLabel,
          'data-testid': testID,
        },
        children,
      ),
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
  };
});

jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  return {
    SafeAreaInsetsContext: React.createContext({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    brass: '#aa0',
    brassHi: '#cc0',
    glassFillTop: '#440',
    on: '#000',
    ok: '#0a0',
    warn: '#fa0',
    panel: '#222',
    line: '#555',
    glassBorder: '#666',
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
    isAdmin,
    adminActionContext: () => ({ sessionId: '', contentGeneration: 1, phaseId: '', expectedRevision: 0 }),
    adminAction,
    catalog: {
      storyState: 'None',
      generation: 1,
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
        id: 'bulk-' + i, title: '剧本编号' + (i + 3), playerCount: 12,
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
      const flick = { translationX: -48, velocityX: -850 };
      mockPan.onStart!(flick);
      mockPan.onUpdate!(flick);
      mockPan.onEnd!(flick);
    });
    expect(container.textContent).toContain('第二段简介');
    const end = container.querySelector('button[aria-label^="切换到第 24 本剧本"]') as HTMLButtonElement;
    expect(end).not.toBeNull();
    await act(async () => end.click());
    expect(container.textContent).toContain('公开长简介'.repeat(48) + '24');
    expect(container.textContent).toContain('第12位');
    expect(container.textContent).not.toContain('第二段简介');
    expect(adminAction).not.toHaveBeenCalled();

    const buttonsBeforePopover = Array.from(
      container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).map((b) => b.textContent);
    expect(buttonsBeforePopover.includes('按住选定，开始选角')).toBe(isAdmin);
    if (!isAdmin) expect(container.textContent).toContain('请在电脑上选剧本');

    const devicesBtn = Array.from(
      container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent?.includes('台平板'));
    expect(devicesBtn).toBeDefined();
    await act(async () => {
      devicesBtn!.click();
    });

    expect(container.textContent).toContain('平板 B');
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
    roles: [{ name: '角色甲', intro: '角色甲简介' }, { name: '角色乙', intro: '角色乙简介' }],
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
      isAdmin: false,
      catalog: { devices: [] },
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
    expect(container.textContent).toContain('角色甲');
    expect(container.querySelector('[data-testid="lobby-hold-open"]')).toBeNull();
    expect(adminAction).not.toHaveBeenCalled();

    // 管理员：可以看到并按住选开剧本
    mockApp = { ...(mockApp as Record<string, unknown>), isAdmin: true };
    await act(async () => {
      root.render(<LobbyScreen />);
      await Promise.resolve();
    });
    const openBtn = container.querySelector('[data-testid="lobby-hold-open"]') as HTMLButtonElement | null;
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
    api: {}, serverAddress: '192.168.1.25:5188', online: true, isAdmin: false,
    catalog: { devices: [] }, fetchPackages: jest.fn(async () => []),
  };

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    await act(async () => root.render(<LobbyScreen />));
    expect(container.textContent).toContain('已连 · 192.168.1.25');
    expect(container.textContent).toContain('电脑上还没有导入剧本');
    expect(container.querySelector('button[aria-label="刷新剧本列表"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
  }
});
