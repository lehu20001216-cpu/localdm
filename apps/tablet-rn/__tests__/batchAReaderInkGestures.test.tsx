import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ReaderNotes } from '../src/data/readerNotes';
import { ReaderPort, type ReaderBinding } from '../src/screens/ReaderPort';
import { V2Provider } from '../src/v2/theme';
import { Notes, PenBar } from '../src/v3/ReaderTools';

const { createRoot } = require('react-dom/client');

let mockApp: any;
let mockPencilKitAvailable = false;
let mockNativeHistory = { canUndo: false, canRedo: false };
const mockHistoryListeners = new Set<(e: { sessionKey: string; roleId: string; pageKey: string; canUndo: boolean; canRedo: boolean }) => void>();
const mockPencilKitUndo = jest.fn(async () => {
  mockNativeHistory = { canUndo: false, canRedo: true };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitRedo = jest.fn(async () => {
  mockNativeHistory = { canUndo: true, canRedo: false };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitClearPage = jest.fn(async () => {
  mockNativeHistory = { canUndo: false, canRedo: false };
  for (const listener of mockHistoryListeners) {
    listener({ sessionKey: 'sess-1', roleId: 'role-a', pageKey: 'role_1', ...mockNativeHistory });
  }
});
const mockPencilKitGetHistoryState = jest.fn(
  async (_sessionKey?: string, _roleId?: string, _pageKey?: string) => ({ ...mockNativeHistory }),
);

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('../src/data/nativeBridge', () => ({
  isNativePencilKitAvailable: () => mockPencilKitAvailable,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: {
    clearPage: (...args: any[]) => (mockPencilKitClearPage as any)(...args),
    undo: (...args: any[]) => (mockPencilKitUndo as any)(...args),
    redo: (...args: any[]) => (mockPencilKitRedo as any)(...args),
    getHistoryState: (...args: any[]) => (mockPencilKitGetHistoryState as any)(...args),
    addHistoryListener: (cb: any) => {
      mockHistoryListeners.add(cb);
      return () => { mockHistoryListeners.delete(cb); };
    },
    preloadDrawings: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
  },
}));

jest.mock('../src/screens/useTabletControls', () => ({
  useTabletControls: () => ({
    openSettings: jest.fn(),
    changePc: jest.fn(),
    settings: {
      visible: false,
      onClose: jest.fn(),
      layout: 'orig' as const,
      onChangeLayout: jest.fn(),
      paperTone: 'orig' as const,
      onChangePaperTone: jest.fn(),
      flipMode: 'swipe' as const,
      onChangeFlipMode: jest.fn(),
      dark: false,
      onChangeDark: jest.fn(),
      sfx: true,
      onChangeSfx: jest.fn(),
      glass: 'regular' as const,
      onChangeGlass: jest.fn(),
      reduced: true,
      onChangeReduced: jest.fn(),
      fontSize: 'md' as const,
      onChangeFontSize: jest.fn(),
    },
  }),
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: () => null }));
jest.mock('../src/components/NativePencilCanvas', () => ({ NativePencilCanvas: () => null }));
jest.mock('../src/data/pageImages', () => ({
  pageImageSource: (_app: unknown, kind: string, p: number) => ({ kind: 'uri', uri: `http://localhost/${kind}/${p}.png` }),
  seatImageSource: () => null,
}));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: (x: unknown) => x }));
jest.mock('../src/data/storage', () => ({
  getAllPrefKeys: async () => [],
  getPref: async () => null,
  setPref: async () => {},
  removePref: async () => {},
}));
jest.mock('../src/utils/sfx', () => ({ playSfx: jest.fn() }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
  };
});

jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => new Proxy({}, { get: () => () => chain() });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: chain,
      Tap: chain,
      Pinch: chain,
      LongPress: chain,
      Manual: chain,
      Simultaneous: () => chain(),
      Exclusive: () => chain(),
      Race: () => chain(),
    },
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement('div', { 'data-testid': testID }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, inOut: () => () => 0, out: (f: any) => f, in: (f: any) => f, cubic: (x: number) => x, linear: () => 0, ease: () => 0 },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) =>
      React.useRef({
        value: v,
        modify(fn: (cur: any) => any) {
          this.value = fn(this.value);
        },
      }).current,
    useDerivedValue: (fn: any) => ({ value: typeof fn === 'function' ? fn() : undefined }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    cancelAnimation: () => {},
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSequence: (v: any) => v,
    withSpring: (v: any) => v,
    withTiming: (v: any, _: unknown, done?: (finished: boolean) => void) => {
      done?.(true);
      return v;
    },
  };
});

jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = ({ d }: { d?: string }) => React.createElement('path', { 'data-d': d });
  const Svg = ({ children }: { children?: React.ReactNode }) => React.createElement('svg', null, children);
  return {
    __esModule: true,
    default: Svg,
    Svg,
    Circle: shape,
    Defs: box,
    Ellipse: shape,
    G: box,
    Line: shape,
    LinearGradient: box,
    Path: shape,
    Polyline: shape,
    RadialGradient: box,
    Rect: shape,
    Stop: shape,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => true,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: jest.fn(),
    },
    Dimensions: {
      get: () => ({ width: 1180, height: 820 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    StyleSheet: {
      create: (styles: unknown) => styles,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: any) => React.createElement('span', { 'data-testid': testID }, children),
    TextInput: ({ testID, value, onChangeText }: any) =>
      React.createElement('input', { 'data-testid': testID, value: value ?? '', onChange: (e: any) => onChangeText?.(e.target.value) }),
    ScrollView: ({ children, testID }: any) => React.createElement('div', { 'data-testid': testID }, children),
    FlatList: React.forwardRef((props: any, ref: any) => {
      if (ref && typeof ref === 'object') ref.current = { scrollToIndex: () => {}, scrollToOffset: () => {} };
      return React.createElement(
        'div',
        { 'data-testid': props.testID },
        (props.data ?? []).map((item: any, index: number) =>
          React.createElement(
            React.Fragment,
            { key: props.keyExtractor ? props.keyExtractor(item, index) : String(index) },
            props.renderItem({ item, index }),
          ),
        ),
      );
    }),
    Image: { resolveAssetSource: (x: unknown) => x },
    Pressable: ({ children, testID, disabled, accessibilityLabel, onPress, onPressIn, onPressOut, onKeyDown }: any) =>
      React.createElement('button', {
        type: 'button',
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        disabled: Boolean(disabled),
        onClick: disabled ? undefined : onPress,
        onMouseDown: disabled ? undefined : onPressIn,
        onMouseUp: disabled ? undefined : onPressOut,
        onKeyDown: disabled ? undefined : onKeyDown,
      }, typeof children === 'function' ? children({ pressed: false }) : children),
  };
});

function withDom(run: (container: HTMLElement, root: any, dom: JSDOM) => Promise<void> | void) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await run(container, root, dom);
    } finally {
      act(() => { root.unmount(); });
      dom.window.close();
      delete (globalThis as any).window;
      delete (globalThis as any).document;
      delete (globalThis as any).HTMLElement;
    }
  };
}

describe('Batch A: Reader ink, notes, PencilKit undo/redo & width control (v3)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockHistoryListeners.clear();
    mockPencilKitAvailable = false;
    mockNativeHistory = { canUndo: false, canRedo: false };
    mockPencilKitUndo.mockClear();
    mockPencilKitRedo.mockClear();
    mockPencilKitClearPage.mockClear();
    mockPencilKitGetHistoryState.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('#82 v3 Notes 抽屉支持添加、跳转与删除便签', withDom(async (container, root) => {
    const onAdd = jest.fn();
    const onRemove = jest.fn();
    const onPick = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <Notes
            visible
            num={1}
            notes={[{ id: 'n1', num: 1, text: '第一条线索' }]}
            draft="新便签"
            onDraft={jest.fn()}
            onAdd={onAdd}
            onRemove={onRemove}
            onPick={onPick}
            onClose={jest.fn()}
          />
        </V2Provider>,
      );
    });

    expect(container.querySelector('[data-testid="notes"]')).not.toBeNull();
    act(() => {
      (container.querySelector('[data-testid="notes-save"]') as HTMLButtonElement).click();
      (container.querySelector('[data-testid="note-n1"]') as HTMLButtonElement).click();
      (container.querySelector('[data-testid="note-remove-n1"]') as HTMLButtonElement).click();
    });
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(1);
    expect(onRemove).toHaveBeenCalledWith('n1');
  }));

  test('#101 + #32 v3 PenBar 支持三档粗细、长按清空且不含禁用符号', withDom(async (container, root, dom) => {
    const onWidth = jest.fn();
    const onClear = jest.fn();
    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <PenBar
            tool="pen"
            color="ink"
            width={0}
            finger={false}
            canUndo={false}
            canRedo={false}
            onTool={jest.fn()}
            onColor={jest.fn()}
            onWidth={onWidth}
            onFinger={jest.fn()}
            onUndo={jest.fn()}
            onRedo={jest.fn()}
            onClear={onClear}
          />
        </V2Provider>,
      );
    });

    expect(container.textContent ?? '').not.toMatch(/[✓→←›]/);
    act(() => {
      (container.querySelector('[data-testid="pen-width-2"]') as HTMLButtonElement).click();
    });
    expect(onWidth).toHaveBeenCalledWith(0.85);

    // 点清空打开长按确认，按不足时间不触发，按满触发 onClear
    act(() => {
      (container.querySelector('[data-testid="pen-clear"]') as HTMLButtonElement).click();
    });
    const holdBtn = container.querySelector('[data-testid="pen-clear-hold"]') as HTMLButtonElement;
    expect(holdBtn).not.toBeNull();
    act(() => {
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(500);
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onClear).not.toHaveBeenCalled();

    act(() => {
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      jest.advanceTimersByTime(1250);
      holdBtn.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    });
    expect(onClear).toHaveBeenCalledTimes(1);
  }));

  test('#93 ReaderPort 接线原生 PencilKit canUndo/canRedo 与 PencilKitBridge.undo/redo', withDom(async (container, root) => {
    mockPencilKitAvailable = true;
    mockNativeHistory = { canUndo: true, canRedo: false };
    const notes = new ReaderNotes();
    await notes.bind('sess-1', 'role-a', 'dev-1');
    mockApp = {
      api: { baseUrl: 'http://localhost', deviceId: 'dev-1', deviceSecret: 'sec' },
      myRole: { roleId: 'role-a', displayName: '林晚', seatImage: null },
      myRoleId: 'role-a',
      catalog: { storyTitle: '测试本', roles: [{ roleId: 'role-a', displayName: '林晚' }] },
      ui: { phaseIndex: 1, phaseTitle: '第一幕' },
      isAdmin: false,
      online: true,
      connectionHealth: 'healthy',
      hasNewCards: false,
      unreadTalk: false,
      unreadWhisper: false,
      handbookPageCount: 2,
      truthUnlocked: false,
      truthPageCount: 0,
      rolePageCount: 2,
      openedPages: 2,
      page: 1,
      roleOpenedPages: 2,
      roleDisplayPageCount: 2,
      roleDisplayOpenedPages: 2,
      roleCoverPage: null,
      pencilSessionKey: 'sess-1',
      pencilRoleKey: 'role-a',
      pencilToolPickerVisible: true,
      currentStageUnsealInfo: null,
      readerAuthorizationPending: false,
      networkImageVersion: 1,
      taskIdentityEpoch: 1,
      serverAddress: 'http://localhost',
      readerNotes: notes,
      pageAvailable: () => true,
      setPencilToolPickerVisible: jest.fn(),
      select: jest.fn(),
      refreshNow: jest.fn(),
      notify: jest.fn(),
    };

    const binding: ReaderBinding = {
      pageKind: 'role',
      stage: null,
      displayPage: 1,
      pageCount: 2,
      cover: null,
      hasCover: false,
      onNavigate: jest.fn(),
      onUnseal: jest.fn(),
      jumpOpen: false,
      onJump: jest.fn(),
      penOpen: true,
      onPen: jest.fn(),
      onSpread: jest.fn(),
      tip: null,
      dismiss: jest.fn(),
    };

    await act(async () => {
      root.render(
        <V2Provider dark glass="regular" reduced>
          <ReaderPort
            pages={binding}
            openPdf={jest.fn()}
            pdf={{
              visible: false,
              stage: 'pick',
              totalPages: 2,
              openedPages: 2,
              progress: 0,
              onExportAll: jest.fn(),
              onShare: jest.fn(),
              onRetry: jest.fn(),
              onClose: jest.fn(),
            }}
            justReconnected={false}
            onDevices={jest.fn()}
          />
        </V2Provider>,
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockPencilKitGetHistoryState).toHaveBeenCalledWith('sess-1', 'role-a', 'role_1');
    expect(mockHistoryListeners.size).toBeGreaterThan(0);

    const undoBtn = container.querySelector('[data-testid="pen-undo"]') as HTMLButtonElement | null;
    const redoBtn = container.querySelector('[data-testid="pen-redo"]') as HTMLButtonElement | null;
    expect(undoBtn).not.toBeNull();
    expect(redoBtn).not.toBeNull();
    expect(undoBtn!.disabled).toBe(false);
    expect(redoBtn!.disabled).toBe(true);

    await act(async () => {
      undoBtn!.click();
      await Promise.resolve();
    });
    expect(mockPencilKitUndo).toHaveBeenCalledWith('role_1');
    expect(undoBtn!.disabled).toBe(true);
    expect(redoBtn!.disabled).toBe(false);

    await act(async () => {
      redoBtn!.click();
      await Promise.resolve();
    });
    expect(mockPencilKitRedo).toHaveBeenCalledWith('role_1');
    expect(undoBtn!.disabled).toBe(false);
    expect(redoBtn!.disabled).toBe(true);
  }));

  test('#93 快速翻页时旧页延迟返回的 getHistoryState 不会覆盖新页状态', withDom(async (container, root) => {
    const { useNativePencilHistory } = require('../src/utils/useNativePencilHistory');
    const pendingResolvers: Array<{ pageKey: string; resolve: (val: { canUndo: boolean; canRedo: boolean }) => void }> = [];
    mockPencilKitGetHistoryState.mockImplementation((_s?: string, _r?: string, pageKey?: string) => {
      return new Promise<{ canUndo: boolean; canRedo: boolean }>(resolve => {
        pendingResolvers.push({ pageKey: pageKey ?? '', resolve });
      });
    });

    function Probe({ pageKey }: { pageKey: string }) {
      const { history } = useNativePencilHistory(true, 'sess-1', 'role-a', pageKey);
      return React.createElement('div', {
        'data-testid': 'history-probe',
        'data-undo': String(history.canUndo),
        'data-redo': String(history.canRedo),
      });
    }

    await act(async () => {
      root.render(<Probe pageKey="role_1" />);
    });
    expect(pendingResolvers).toHaveLength(1);
    expect(pendingResolvers[0]!.pageKey).toBe('role_1');

    await act(async () => {
      root.render(<Probe pageKey="role_2" />);
    });
    expect(pendingResolvers).toHaveLength(2);
    expect(pendingResolvers[1]!.pageKey).toBe('role_2');

    await act(async () => {
      pendingResolvers[1]!.resolve({ canUndo: false, canRedo: true });
      await Promise.resolve();
    });
    const probe = container.querySelector('[data-testid="history-probe"]')!;
    expect(probe.getAttribute('data-undo')).toBe('false');
    expect(probe.getAttribute('data-redo')).toBe('true');

    await act(async () => {
      pendingResolvers[0]!.resolve({ canUndo: true, canRedo: false });
      await Promise.resolve();
    });
    expect(probe.getAttribute('data-undo')).toBe('false');
    expect(probe.getAttribute('data-redo')).toBe('true');

    await act(async () => {
      root.render(<Probe pageKey="role_3" />);
    });
    expect(probe.getAttribute('data-undo')).toBe('false');
    expect(probe.getAttribute('data-redo')).toBe('false');

    mockPencilKitGetHistoryState.mockImplementation(async () => ({ ...mockNativeHistory }));
  }));

  test('#93 旧页保存的 refresh 闭包在翻页后调用时始终查询新页，不会用旧页状态覆盖新页', withDom(async (container, root) => {
    const { useNativePencilHistory } = require('../src/utils/useNativePencilHistory');
    const stateByPage: Record<string, { canUndo: boolean; canRedo: boolean }> = {
      role_1: { canUndo: true, canRedo: false },
      role_2: { canUndo: false, canRedo: true },
    };
    const queriedPages: string[] = [];
    mockPencilKitGetHistoryState.mockImplementation(async (_s?: string, _r?: string, pageKey?: string) => {
      const key = pageKey ?? '';
      queriedPages.push(key);
      return stateByPage[key] ?? { canUndo: false, canRedo: false };
    });

    let latestRefresh: (() => void) | null = null;
    function Probe({ pageKey }: { pageKey: string }) {
      const { history, refresh } = useNativePencilHistory(true, 'sess-1', 'role-a', pageKey);
      latestRefresh = refresh;
      return React.createElement('div', {
        'data-testid': 'history-refresh-probe',
        'data-undo': String(history.canUndo),
        'data-redo': String(history.canRedo),
      });
    }

    await act(async () => {
      root.render(<Probe pageKey="role_1" />);
      await Promise.resolve();
    });
    const refreshFromPageA = latestRefresh!;
    expect(refreshFromPageA).toBeInstanceOf(Function);
    const probe = container.querySelector('[data-testid="history-refresh-probe"]')!;
    expect(probe.getAttribute('data-undo')).toBe('true');
    expect(probe.getAttribute('data-redo')).toBe('false');

    await act(async () => {
      root.render(<Probe pageKey="role_2" />);
      await Promise.resolve();
    });
    expect(latestRefresh).toBe(refreshFromPageA);
    expect(probe.getAttribute('data-undo')).toBe('false');
    expect(probe.getAttribute('data-redo')).toBe('true');

    queriedPages.length = 0;
    await act(async () => {
      refreshFromPageA();
      await Promise.resolve();
    });

    expect(queriedPages).toEqual(['role_2']);
    expect(probe.getAttribute('data-undo')).toBe('false');
    expect(probe.getAttribute('data-redo')).toBe('true');

    mockPencilKitGetHistoryState.mockImplementation(async () => ({ ...mockNativeHistory }));
  }));
});
