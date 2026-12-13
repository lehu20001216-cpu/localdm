import React, { act } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { ConnectScreen } from '../src/screens/ConnectScreen';
import { LobbyScreen } from '../src/screens/LobbyScreen';
import { DownloadScreen } from '../src/screens/DownloadScreen';
import { RolePickScreen } from '../src/screens/RolePickScreen';
import { WaitingScreen } from '../src/screens/WaitingScreen';
import { CardsScreen } from '../src/screens/CardsScreen';
jest.mock('../src/screens/CardTitle', () => require('../src/screens/CardTitle.web'));
import { ReadingSheet } from '../src/components/ReadingSheet';
import { DevicesPopover } from '../src/components/DevicesPopover';
import { RoleSheet } from '../src/components/RoleSheet';
import { OverlaySecretPanel } from '../src/components/OverlaySecretPanel';
import type { TabletSubmissionItem } from '../src/data/models';

let mockApp: Record<string, unknown>;
let mockKeyboardInset = { value: 0 };
let mockWindow = { width: 1180, height: 820 };
let mockCameraPermission = { granted: false, canAskAgain: false };
const mockRequestCameraPermission = jest.fn(async () => mockCameraPermission);

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/components/useKeyboardInset', () => ({
  useKeyboardInset: () => mockKeyboardInset,
}));

jest.mock('../src/components/useSeatWallpaper', () => ({ useSeatWallpaper: () => ({}) }), {virtual:true});
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [mockCameraPermission, mockRequestCameraPermission],
}));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-image', () => ({
  Image: Object.assign(() => null, { prefetch: jest.fn(async () => true) }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Path: shape('path'),
    Rect: shape('rect'),
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of ['enabled', 'activeOffsetX', 'failOffsetY', 'maxPointers', 'onTouchesDown', 'maxDuration', 'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize']) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Pinch: chain,
      Tap: chain,
      Simultaneous: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const AnimatedView = ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children);
  const AnimatedText = ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children);
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      Text: AnimatedText,
      createAnimatedComponent: (comp: unknown) => comp,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => {
      try {
        return fn();
      } catch {
        return {};
      }
    },
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: () => {},
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#fff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
  };
});
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  return {
    SafeAreaInsetsContext: React.createContext({ top: 0, right: 0, bottom: 0, left: 0 }),
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  return {
    Platform: { OS: 'ios', select: (v: { ios?: unknown; default?: unknown }) => v.ios ?? v.default },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Alert: { alert: jest.fn() },
    AppState: { addEventListener: () => ({remove(){}}) },
    Keyboard: { addListener: () => ({ remove: jest.fn() }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => mockWindow,
    View: ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flatten(style)) }, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    TextInput: React.forwardRef(({ testID, accessibilityLabel, value, onChangeText }: {
      testID?: string;
      accessibilityLabel?: string;
      value?: string;
      onChangeText?: (t: string) => void;
    }, ref: React.Ref<{ focus: () => void }>) => {
      React.useImperativeHandle(ref, () => ({ focus: () => {} }));
      return React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChangeText?.(e.target.value),
      });
    }),
    ScrollView: React.forwardRef(({ children, testID, keyboardShouldPersistTaps, contentContainerStyle }: {
      children?: React.ReactNode;
      testID?: string;
      keyboardShouldPersistTaps?: string;
      contentContainerStyle?: unknown;
    }, ref: React.Ref<{ scrollTo: () => void }>) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
      return React.createElement('div', {
        'data-testid': testID,
        'data-keyboard-taps': keyboardShouldPersistTaps,
        'data-content-style': JSON.stringify(flatten(contentContainerStyle)),
      }, children);
    }),
    Pressable: ({ children, onPress, onPressIn, onPressOut, disabled, accessibilityRole, accessibilityLabel, accessibilityState, hitSlop, testID }: {
      children?: React.ReactNode;
      onPress?: () => void;
      onPressIn?: () => void;
      onPressOut?: () => void;
      disabled?: boolean;
      accessibilityRole?: string;
      accessibilityLabel?: string;
      accessibilityState?: { selected?: boolean; expanded?: boolean; disabled?: boolean };
      hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
      testID?: string;
    }) =>
      React.createElement('button', {
        onClick: onPress,
        onPointerDown: onPressIn,
        onPointerUp: onPressOut,
        disabled,
        role: accessibilityRole,
        'aria-label': accessibilityLabel,
        'aria-selected': accessibilityState?.selected,
        'aria-expanded': accessibilityState?.expanded,
        'aria-disabled': accessibilityState?.disabled,
        'data-testid': testID,
        'data-hitslop': hitSlop !== undefined ? JSON.stringify(hitSlop) : undefined,
      }, children),
  };
});
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#1B0A0E',
    deep: '#120609',
    blobA: '#411424',
    panel: '#2A1016',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    inkFaint: '#333',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    glassFillTop: '#333',
    glassBorder: '#555',
    glassHighlight: '#777',
    line: '#444',
    on: '#000',
    ok: '#0a0',
    warn: '#fa0',
    high: '#a00',
    paper: '#f5efe2',
    paperInk: '#2c1e16',
    scrim: 'rgba(0,0,0,0.5)',
    shade: 'rgba(0,0,0,0.6)',
    isDark: true,
  }),
}));
jest.mock('../src/theme/motion', () => ({
  useAppReducedMotion: () => true,
  safeWithDelay: (_d: number, v: unknown) => v,
  safeWithSequence: (...v: unknown[]) => v[0],
}));
jest.mock('../src/theme/designAnimation', () => ({
  designAnimation: () => null,
  designRuleFor: () => null,
  designTransition: () => null,
}));
jest.mock('../src/theme/cssMotion', () => {
  const React = require('react');
  const RN = require('react-native');
  return {
    MotionView: RN.View,
    MotionText: RN.Text,
    MotionPressable: RN.Pressable,
    designPalette: (p: unknown) => p,
  };
});
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/GlassModal', () => ({
  GlassModal: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) => (visible ? children ?? null : null),
}));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/DesignOverlayLayers', () => ({
  DesignGlowLayer: () => null,
  DesignSweepLayer: () => null,
}));
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => 'wall'),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
  cardThumbImageSource: () => ({ kind:'none',uri:null }),
  cardImageSource: () => ({ kind: 'none', uri: null }),
  isCardFaceVisible: () => true,
}));
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true })),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function withDom(fn: (container: HTMLElement, root: ReturnType<typeof createRoot>) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const origW = globalThis.window;
    const origD = globalThis.document;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const origAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      globalThis.window = origW;
      globalThis.document = origD;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = origAct;
    }
  };
}

function makeBaseApp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    api: {},
    serverAddress: '192.168.1.20:5188',
    online: true,
    isAdmin: true,
    showDemoMode: false,
    stage: 'waitingStory',
    section: 'cards',
    night: 'dim',
    readingLayout: 'orig',
    themePref: 'dark',
    paperTone: 'orig',
    flipMode: 'slide',
    glassStyle: 'regular',
    talkMode: 'hold',
    rolePageCount: 6,
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微' },
    pendingFocusCardId: null,
    downloadTotalBytes: 10 * 1024 * 1024,
    downloadSpaceShortage: null,
    downloadFailed: false,
    readerCacheBusy: false,
    readerCacheCanPrepare: true,
    readerCache: {
      total: 4,
      ready: 2,
      usedBytes: 5 * 1024 * 1024,
      busy: true,
      complete: false,
      lastError: null,
      authorizedPaths: ['/tablet/role/source/1', '/tablet/cards/c1'],
      readyPaths: new Set(['/tablet/role/source/1']),
    },
    ui: {
      phaseTitle: '第一幕',
      phaseIndex: 1,
      phaseCount: 5,
    },
    readerNotes: {
      isBound: true,
      draftText: '时间线记要',
      activeNoteEntryId: null,
      entries: [{ id: 'n1', page: 3, phaseTitle: '第一幕', text: '大厅钟声', createdAt: '10:00' }],
      setDraftText: jest.fn(),
      addText: jest.fn(),
      removeEntry: jest.fn(),
      triggerNoteFlash: jest.fn(),
    },
    catalog: {
      storyTitle: '雨停之前',
      storyState: 'None',
      roles: [{ roleId: 'r1', displayName: '沈知微' }],
      cards: [
        { cardId: 'c1', displayName: '书房信笺', groupName: '书房', sourceOrder: 1, isAvailable: true, hasBack: true },
      ],
      devices: [
        { id: 'd1', label: '1号平板', isAdmin: true, isSelf: true, roleName: '沈知微', online: true },
        { id: 'd2', label: '2号平板', isAdmin: false, isSelf: false, roleName: '顾言', online: true },
      ],
    },
    adminActionContext: () => ({ sessionId: 's', contentGeneration: 1, phaseId: 'p1', expectedRevision: 1 }),
    adminAction: jest.fn(async () => ({ ok: true, message: '' })),
    fetchPackages: jest.fn(async () => [
      { id: 'p1', title: '雨停之前', playerCount: 6, synopsis: '简介', roles: [{ name: '沈知微' }] },
    ]),
    cardView: () => ({ seen: false, showBack: false }),
    recordCardView: jest.fn(async () => {}),
    toggleCardSeen: jest.fn(async () => {}),
    clearPendingFocusCard: jest.fn(),
    setCardViewerOpen: jest.fn(),
    toggleImmersive: jest.fn(),
    disconnect: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    autoConnect: jest.fn(async () => {}),
    skipDownload: jest.fn(),
    restartReaderDownload: jest.fn(async () => {}),
    cancelReaderCache: jest.fn(),
    clearReaderCache: jest.fn(async () => {}),
    enterRolePick: jest.fn(),
    setReleasedNotice: jest.fn(),
    release: jest.fn(),
    ...overrides,
  };
}

function readStyle(el: HTMLElement | null): Record<string, unknown> {
  if (!el) throw new Error('目标节点不存在');
  return JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}

describe('P1 UI/UX 安全区、键盘避让与无障碍语义', () => {
  beforeEach(() => {
    mockWindow = { width: 1180, height: 820 };
    mockKeyboardInset = { value: 0 };
    mockCameraPermission = { granted: false, canAskAgain: false };
    mockRequestCameraPermission.mockClear();
  });

  test('ConnectScreen 接入 SafeAreaInsets、ScrollView 键盘避让与无障碍语义', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    mockKeyboardInset = { value: 420 };
    const insets = { top: 44, right: 20, bottom: 34, left: 20 };

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <ConnectScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });

    const tbarStyle = readStyle(container.querySelector('[data-testid="connect-tbar"]'));
    expect(tbarStyle.top).toBe(58);
    expect(tbarStyle.left).toBe(40);
    expect(tbarStyle.right).toBe(40);

    const scroll = container.querySelector<HTMLElement>('[data-testid="connect-scroll"]')!;
    expect(scroll).not.toBeNull();
    expect(scroll.getAttribute('data-keyboard-taps')).toBe('handled');

    const panelStyle = readStyle(container.querySelector('[data-testid="connect-panel"]'));
    const transform = panelStyle.transform as Array<{ translateY: number }>;
    expect(transform[0]?.translateY).toBeLessThan(0);

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-testid="connect-submit-btn"]')!;
    expect(submitBtn.getAttribute('role')).toBe('button');
    expect(submitBtn.getAttribute('aria-label')).toBeTruthy();
    const slop = JSON.parse(submitBtn.getAttribute('data-hitslop')!) as { top: number; bottom: number };
    expect(42 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);

    const modeScan = container.querySelector<HTMLButtonElement>('[data-testid="connect-mode-scan"]')!;
    expect(modeScan.getAttribute('role')).toBe('button');
    expect(modeScan.getAttribute('aria-label')).toBe('扫码');
    expect(container.querySelector('[aria-label="打开相机设置"]')).not.toBeNull();
  }));

  test('自动发现时显示搜索状态与失败恢复方式', withDom(async (container, root) => {
    mockApp = makeBaseApp({ discoveryStatus: 'probingSaved' });
    await act(async () => root.render(<ConnectScreen />));
    expect(container.textContent).toContain('正在找上次连过的电脑');

    mockApp = makeBaseApp({ discoveryStatus: 'searching' });
    await act(async () => root.render(<ConnectScreen />));

    const submit = container.querySelector<HTMLButtonElement>('[data-testid="connect-submit-btn"]')!;
    expect(container.textContent).toContain('正在局域网里找主持电脑');
    expect(submit.disabled).toBe(true);

    mockApp = makeBaseApp({ discoveryStatus: 'notFound' });
    await act(async () => root.render(<ConnectScreen />));

    expect(container.textContent).toContain('没找到，扫电脑上的二维码或输入房间码');
    expect(submit.disabled).toBe(false);
    expect(container.querySelector('[data-testid="connect-room-code-input"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="connect-toggle-ip-mode"]')).not.toBeNull();
  }));

  test('首次进入原生扫码只请求一次相机权限', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    mockCameraPermission = { granted: false, canAskAgain: true };

    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).toHaveBeenCalledTimes(1);
  }));

  test('模拟夹具与已授权扫码不弹相机权限', withDom(async (container, root) => {
    mockCameraPermission = { granted: false, canAskAgain: true };
    mockApp = makeBaseApp({ showDemoMode: true });
    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).not.toHaveBeenCalled();

    mockCameraPermission = { granted: true, canAskAgain: false };
    await act(async () => {
      root.render(<ConnectScreen />);
    });
    expect(mockRequestCameraPermission).not.toHaveBeenCalled();
  }));

  test('LobbyScreen / DownloadScreen / WaitingScreen 接入安全区内边距与交互无障碍', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    const insets = { top: 44, right: 20, bottom: 34, left: 20 };

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <LobbyScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const lobbyTbar = readStyle(container.querySelector('[data-testid="lobby-tbar"]'));
    expect(lobbyTbar.top).toBe(58);
    expect(lobbyTbar.left).toBe(36);
    expect(lobbyTbar.right).toBe(36);

    const lobbyDot0 = container.querySelector<HTMLButtonElement>('[data-testid="lobby-dot-0"]')!;
    expect(lobbyDot0.getAttribute('role')).toBe('button');
    expect(lobbyDot0.getAttribute('aria-label')).toContain('雨停之前');
    const dotSlop = JSON.parse(lobbyDot0.getAttribute('data-hitslop')!) as { top: number; bottom: number };
    expect(8 + dotSlop.top + dotSlop.bottom).toBeGreaterThanOrEqual(44);

    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <DownloadScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const dlPanel = readStyle(container.querySelector('[data-testid="download-panel"]'));
    expect(Number(dlPanel.paddingBottom)).toBeGreaterThanOrEqual(46);
    const skipBtn = container.querySelector<HTMLButtonElement>('[data-testid="download-skip-btn"]')!;
    expect(skipBtn.getAttribute('role')).toBe('button');
    expect(skipBtn.getAttribute('aria-label')).toBe('先进去看');

    mockApp = makeBaseApp({
      catalog: {
        ...(makeBaseApp().catalog as Record<string, unknown>),
        storyState: 'Ready',
      },
    });
    await act(async () => {
      root.render(
        <SafeAreaInsetsContext.Provider value={insets}>
          <WaitingScreen />
        </SafeAreaInsetsContext.Provider>,
      );
    });
    const waitConn = readStyle(container.querySelector('[data-testid="waiting-conn-wrap"]'));
    expect(waitConn.top).toBe(58);
    expect(waitConn.left).toBe(36);
    const goPickBtn = container.querySelector<HTMLButtonElement>('[data-testid="waiting-go-pick-role"]')!;
    expect(goPickBtn.getAttribute('role')).toBe('button');
    expect(goPickBtn.getAttribute('aria-label')).toBe('去选角色');
  }));

  test('CardsScreen 核心交互控件具备 accessibilityRole、accessibilityLabel 与热区', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    await act(async () => {
      root.render(<CardsScreen />);
    });

    for (const id of ['cards-search-btn', 'cards-layout-btn', 'cards-filter-ALL', 'scene-card-c1', 'cards-toc-书房']) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('role')).toBe('button');
      expect(btn!.getAttribute('aria-label')).toBeTruthy();
    }
    expect(container.querySelector('[data-testid="cards-filter-书房"]')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="cards-groups"]')!.click());
    const option = container.querySelector<HTMLButtonElement>('[data-testid="cards-filter-书房"]')!;
    expect(option.textContent).toContain('书房');
    await act(async () => option.click());
    expect(container.querySelector('[data-testid="cards-groups"]')?.textContent).toContain('书房');
    expect(container.querySelector('[data-testid="cards-filter-书房"]')).toBeNull();
    const searchSlop = Number(container.querySelector('[data-testid="cards-search-btn"]')?.getAttribute('data-hitslop'));
    expect(34 + searchSlop * 2).toBeGreaterThanOrEqual(44);
  }));

  test('ReadingSheet / DevicesPopover / RoleSheet / OverlaySecretPanel 补齐无障碍语义', withDom(async (container, root) => {
    mockApp = makeBaseApp();
    const submission: TabletSubmissionItem = {
      submissionId: 'sub-1',
      title: '你的选择',
      kind: 'SecretChoice',
      options: ['留在书房', '前往大厅'],
      allowMultiple: false,
      mySubmission: null,
      submittedCount: 0,
      requiredCount: 2,
      allCollected: false,
      revealed: false,
    };

    await act(async () => {
      root.render(
        <>
          <ReadingSheet
            visible
            onClose={jest.fn()}
            wallpaperUri={null}
            wallpaperBusy={false}
            wallpaperError={null}
            onChooseWallpaper={jest.fn()}
            onResetWallpaper={jest.fn()}
          />
          <DevicesPopover visible onClose={jest.fn()} anchor="left" />
          <RoleSheet visible onClose={jest.fn()} />
          <OverlaySecretPanel
            primary={submission}
            secondary={null}
            selected={['留在书房']}
            draftVal="1234"
            maskedCount={0}
            sent={false}
            online
            sending={false}
            onPickOption={jest.fn()}
            onChangeCode={jest.fn()}
            onChangeShort={jest.fn()}
            onSubmit={jest.fn()}
          />
        </>,
      );
    });

    const ids = [
      'rset-close-btn',
      // 设备列表改成只读，设备行不再是按钮。
      'role-release-hold',
      'secret-opt-press-0',
      'secret-code',
      'secret-submit-btn',
    ];
    for (const id of ids) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('role')).toBe('button');
      expect(btn!.getAttribute('aria-label')).toBeTruthy();
    }
  }));
});

for (const n of [3,5,12]) {
  test('选角 ' + n + ' 人的简介、换电脑和设置', withDom(async (container, root) => {
    const roles = Array.from({length:n}, (_,i)=>({roleId:'r'+i, displayName:'角色'+i, publicDescription:'介绍'+i}));
    const disconnect=jest.fn();
    mockApp = makeBaseApp({stage:'pickRole', myRoleId:null, ownsOrFree:()=>true, disconnect,
      stopSeatHold:jest.fn(), catalog:{storyTitle:'测试',roles,claimedRoles:new Set(),mine:''}});
    await act(async()=>root.render(<RolePickScreen/>));
    const button = (id:string)=>container.querySelector<HTMLButtonElement>('[data-testid="'+id+'"]')!;
    expect(container.querySelectorAll('[data-testid^="role-seat-"]')).toHaveLength(n);
    await act(async()=>button('role-seat-'+(n-1)).click());
    await act(async()=>button('role-open-intro').click());
    expect(container.textContent).toContain('介绍'+(n-1));
    expect(button('role-intro-claim')).toBeTruthy();
    await act(async()=>button('role-intro-close').click());
    await act(async()=>button('rolepick-change-pc-btn').click());
    expect(disconnect).toHaveBeenCalledTimes(1);
    await act(async()=>button('tool-settings-btn').click());
    expect(container.textContent).toContain('阅读设置');
  }));
}

test('离线入座必须确认；取消和原平板重连都不能发出接管', withDom(async(container,root)=>{
  const claim=jest.fn(async()=> '未接管');
  const owner={roleId:'r1',online:false,isSelf:false,takeoverToken:'offer'};
  mockApp=makeBaseApp({stage:'pickRole',myRoleId:null,online:true,ownsOrFree:()=>false,claim,stopSeatHold:jest.fn(),
    catalog:{storyTitle:'测试',roles:[{roleId:'r1',displayName:'甲'}],claimedRoles:new Set(['r1']),mine:'',devices:[owner]}});
  const button=(suffix='')=>container.querySelector<HTMLButtonElement>('[data-testid="role-hold-claim'+suffix+'"]')!;
  await act(async()=>root.render(<RolePickScreen/>));
  expect(button().textContent).toContain('接管座位');
  await act(async()=>button().click());
  expect(container.textContent).toContain('超过 45 秒');
  await act(async()=>button('-cancel').click());
  expect(claim).not.toHaveBeenCalled();
  await act(async()=>button().click());
  owner.online=true;
  await act(async()=>root.render(<RolePickScreen/>));
  expect(button('-confirm')).toBeNull();
  expect(button().disabled).toBe(true);
  expect(claim).not.toHaveBeenCalled();
  owner.online=false;
  owner.takeoverToken='new-offer';
  await act(async()=>root.render(<RolePickScreen/>));
  await act(async()=>button().click());
  await act(async()=>button('-confirm').click());
  expect(claim).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledWith('r1','new-offer');
}));

test('入座按住提前松手不认领，按满只提交一次，确认前不庆祝，失败能重选', withDom(async(container,root)=>{
  const {notificationAsync}=require('expo-haptics');
  notificationAsync.mockClear();
  const roles=['甲','乙','丙'].map(roleId=>({roleId,displayName:roleId}));
  let resolve!: (v:string|null)=>void;
  const claim=jest.fn(()=>new Promise<string|null>(r=>{resolve=r;}));
  const startSeatHold=jest.fn(), stopSeatHold=jest.fn();
  mockApp=makeBaseApp({stage:'pickRole',myRoleId:null,ownsOrFree:()=>true,startSeatHold,stopSeatHold,claim,
    catalog:{storyTitle:'测试',roles,claimedRoles:new Set(),mine:''}});
  const button=(id:string)=>container.querySelector<HTMLButtonElement>('[data-testid="'+id+'"]')!;
  const dispatch=async(name:string)=>act(async()=>{
    button('role-hold-claim').dispatchEvent(new window.Event(name,{bubbles:true}));
  });
  jest.useFakeTimers();
  try {
    await act(async()=>root.render(<RolePickScreen/>));
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(180));
    await dispatch('pointerup');
    await act(async()=>jest.advanceTimersByTime(1000));
    expect(startSeatHold).toHaveBeenCalledWith('甲');
    expect(stopSeatHold).toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(920));
    expect(claim).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('正在确认');
    expect(container.textContent).not.toContain('已入座');
    expect(notificationAsync).not.toHaveBeenCalled();
    await act(async()=>resolve('刚被别人选走了，换一个吧'));
    expect(container.textContent).toContain('刚被别人选走了');
    expect(notificationAsync).not.toHaveBeenCalled();
    await act(async()=>button('role-seat-1').click());
    await dispatch('pointerdown');
    await act(async()=>jest.advanceTimersByTime(920));
    expect(claim).toHaveBeenLastCalledWith('乙');
    await act(async()=>{mockApp.myRoleId='乙'; mockApp.stage='waitingSeats';resolve(null);});
    expect(notificationAsync).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('等其他人入座');
    expect(button('seat-skip')).toBeTruthy();
    await act(async()=>button('tool-settings-btn').click());
    expect(container.textContent).toContain('阅读设置');
  } finally {jest.useRealTimers();}
}));
