import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { BackHandler, Platform, Text, View } from 'react-native';
import { AndroidSystemUi, useAndroidBack } from '../../src/components/androidSystemUi';
import { MiniGameProvider, useMiniGames } from '../../src/features/minigames/host/MiniGameContext';
import {
  CrashCircuitBreaker,
  MiniGameErrorBoundary,
} from '../../src/features/minigames/host/MiniGameErrorBoundary';
import { MiniGameHost } from '../../src/features/minigames/host/MiniGameHost';
import { safeDispatch, safeTimeout } from '../../src/features/minigames/host/safeDispatch';
import { minigameStorage } from '../../src/features/minigames/host/storage';
import { V2Provider } from '../../src/v2/theme';
import {
  createInitialMinesweeperState,
  minesweeperReducer,
} from '../../src/features/minigames/games/minesweeper/core/minesweeperCore';

jest.mock('../../src/v3/kit', () => require('../helpers/v3KitMock'));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const makeSvg = (name: string) => (props: any) =>
    ReactMod.createElement('span', { 'data-svg': name }, props.children);
  return {
    __esModule: true,
    default: makeSvg('Svg'),
    Svg: makeSvg('Svg'),
    Circle: makeSvg('Circle'),
    Polygon: makeSvg('Polygon'),
    Rect: makeSvg('Rect'),
    Path: makeSvg('Path'),
  };
});

jest.mock('../../src/theme/ThemeContext', () => ({
  useTheme: () => ({ isDark: true, bg: '#141716' }),
}));

const mockSelect = jest.fn();
const mockAppState: {
  stage: 'connect' | 'waitingStory' | 'preparing' | 'pickRole' | 'waitingSeats' | 'inGame';
  section: string;
  online: boolean;
  api: any;
  sessionId: string;
  serverAddress: string;
  myRoleId: string | null;
  unreadTalk: number;
  unreadWhisper: number;
  hasNewCards: boolean;
  whisperMessages: any[];
  catalog: {
    sessionId: string;
    storyState: string;
    cards: any[];
    devices: any[];
  };
  ui: {
    phaseId: string;
    phaseIndex: number;
    revision: number;
    countdown: any;
  };
  select: jest.Mock;
} = {
  stage: 'inGame',
  section: 'book',
  online: true,
  api: null,
  sessionId: 'sess-test-1',
  serverAddress: '192.168.1.20:5188',
  myRoleId: 'role-1',
  unreadTalk: 3,
  unreadWhisper: 0,
  hasNewCards: false,
  whisperMessages: [],
  catalog: {
    sessionId: 'sess-test-1',
    storyState: 'Ready',
    cards: [],
    devices: [],
  },
  ui: {
    phaseId: 'p1',
    phaseIndex: 1,
    revision: 1,
    countdown: null,
  },
  select: mockSelect,
};

jest.mock('../../src/data/AppStateContext', () => ({
  useAppState: () => mockAppState,
}));

jest.mock('react-native', () => {
  const ReactMod = require('react');
  const listeners = new Set();
  const appStateListeners = new Set();

  const makeHost = (tag: string) =>
    ReactMod.forwardRef(
      (
        {
          children,
          testID,
          onPress,
          onPressIn: _opi,
          onPressOut: _opo,
          accessibilityRole: _ar,
          accessibilityLabel: _al,
          accessibilityState: _as,
          accessibilityViewIsModal: _av,
          importantForAccessibility: _ifa,
          pointerEvents: _pe,
          contentContainerStyle: _ccs,
          showsHorizontalScrollIndicator: _sh,
          showsVerticalScrollIndicator: _sv,
          horizontal: _hz,
          selectable: _sel,
          numberOfLines: _nol,
          hitSlop: _hs,
          style: _st,
          ...rest
        }: any,
        ref: any,
      ) =>
        ReactMod.createElement(
          tag,
          {
            ref,
            'data-testid': testID,
            onClick: onPress,
            ...rest,
          },
          children,
        ),
    );

  return {
    Platform: { OS: 'android', select: (obj: Record<string, unknown>) => obj.android ?? obj.default },
    StyleSheet: {
      create: (s: any) => s,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
    View: makeHost('div'),
    Text: makeHost('span'),
    ScrollView: makeHost('div'),
    Pressable: makeHost('button'),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
    PanResponder: {
      create: () => ({ panHandlers: {} }),
    },
    AppState: {
      addEventListener: (_type: string, cb: (state: string) => void) => {
        appStateListeners.add(cb);
        return {
          remove: () => {
            appStateListeners.delete(cb);
          },
        };
      },
      __emitChange: (nextState: string) => {
        for (const fn of Array.from(appStateListeners)) {
          (fn as any)(nextState);
        }
      },
      __listenerCount: () => appStateListeners.size,
    },
    BackHandler: {
      addEventListener: (_event: string, cb: () => boolean) => {
        listeners.add(cb);
        return {
          remove: () => {
            listeners.delete(cb);
          },
        };
      },
      __triggerBack: () => {
        for (const fn of listeners) {
          if ((fn as () => boolean)()) return true;
        }
        return false;
      },
      __listenerCount: () => listeners.size,
    },
  };
});

jest.mock('../../src/components/AndroidBars', () => ({
  AndroidBars: () => null,
}));

jest.mock('expo-keep-awake', () => ({
  useKeepAwake: () => {},
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'Light', Medium: 'Medium', Heavy: 'Heavy' },
  NotificationFeedbackType: { Success: 'Success', Warning: 'Warning', Error: 'Error' },
}));

describe('MiniGameErrorBoundary, 60s circuit breaker, Android back stack, and 50x open/close', () => {
  let dom: JSDOM;
  let container: HTMLDivElement;
  let root: any;
  let createRoot: any;

  beforeAll(() => {
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    createRoot = require('react-dom/client').createRoot;
  });

  beforeEach(() => {
    container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    root = createRoot(container);
    mockSelect.mockClear();
    mockAppState.stage = 'inGame';
    mockAppState.online = true;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('isolates render crash in inner boundary without unmounting main app sibling, and trips after 2 crashes in 60s', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const breaker = new CrashCircuitBreaker(60_000, 2);
    let mainMountCount = 0;

    function MainAppSibling() {
      React.useEffect(() => {
        mainMountCount += 1;
      }, []);
      return (
        <View testID="main-app-sibling">
          <Text>Main App Alive</Text>
        </View>
      );
    }

    function AlwaysCrashGame(): React.ReactElement {
      throw new Error('render boom');
    }

    const onReset = jest.fn();
    const onLobby = jest.fn();
    const onMain = jest.fn();

    act(() => {
      root.render(
        <View>
          <MainAppSibling />
          <MiniGameErrorBoundary
            level="game"
            gameId="devDummy"
            breaker={breaker}
            onResetGame={onReset}
            onReturnToLobby={onLobby}
            onReturnToMain={onMain}
          >
            <AlwaysCrashGame />
          </MiniGameErrorBoundary>
        </View>,
      );
    });

    // 主局组件保持挂载，未受小游戏崩溃影响
    expect(mainMountCount).toBe(1);
    expect(container.querySelector('[data-testid="main-app-sibling"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="minigame-game-error-fallback"]')).not.toBeNull();
    // 第 1 次崩溃允许重开本局
    const restartBtn = container.querySelector('[data-testid="minigame-error-restart-btn"]') as HTMLButtonElement | null;
    expect(restartBtn).not.toBeNull();

    // 60 秒内第 2 次崩溃触发熔断，禁止重开本局，仅允许返回大厅/主局
    await act(async () => {
      restartBtn!.click();
    });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(breaker.isTripped('devDummy')).toBe(true);
    expect(container.querySelector('[data-testid="minigame-error-restart-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="minigame-error-lobby-btn"]')).not.toBeNull();
    expect(mainMountCount).toBe(1);

    consoleSpy.mockRestore();
  });

  it('catches timer and dispatch exceptions cleanly without crashing host', () => {
    jest.useFakeTimers();
    const reported: Error[] = [];

    const dispatchRes = safeDispatch(() => {
      throw new Error('click boom');
    }, (err) => reported.push(err));
    expect(dispatchRes.ok).toBe(false);

    const cancel = safeTimeout(() => {
      throw new Error('timer boom');
    }, 50, (err) => reported.push(err));

    jest.advanceTimersByTime(60);
    cancel();

    expect(reported.map((e) => e.message)).toEqual(['click boom', 'timer boom']);
  });

  it('handles Android back button step-by-step (game -> lobby -> close) without triggering root disconnect modal', async () => {
    expect(Platform.OS).toBe('android');
    const rootDisconnectTriggered = jest.fn();
    let api!: ReturnType<typeof useMiniGames>;

    function Harness() {
      api = useMiniGames();
      useAndroidBack(0, true, () => {
        rootDisconnectTriggered();
        return true;
      });
      return (
        <View>
          <AndroidSystemUi />
          <View testID="main-stage-alive" />
          <MiniGameHost />
        </View>
      );
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    // 打开小游戏并进入 devDummy
    await act(async () => {
      api.openMinigames('devDummy');
    });
    expect(api.isOpen).toBe(true);
    expect(api.activeGameId).toBe('devDummy');

    // 第 1 次返回键：局内 -> 大厅
    await act(async () => {
      (BackHandler as any).__triggerBack();
    });
    expect(api.isOpen).toBe(true);
    expect(api.activeGameId).toBeNull();
    expect(rootDisconnectTriggered).not.toHaveBeenCalled();

    // 第 2 次返回键：大厅 -> 关闭小游戏
    await act(async () => {
      (BackHandler as any).__triggerBack();
    });
    expect(api.isOpen).toBe(false);
    expect(rootDisconnectTriggered).not.toHaveBeenCalled();

    // 第 3 次返回键（已关闭覆层）：才会交给根层处理
    await act(async () => {
      (BackHandler as any).__triggerBack();
    });
    expect(rootDisconnectTriggered).toHaveBeenCalledTimes(1);
  });

  it('survives 50 consecutive open/close cycles without leaking timers or AppState listeners', async () => {
    const activeIntervals = new Set<ReturnType<typeof setInterval>>();
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    jest.spyOn(globalThis, 'setInterval').mockImplementation(((fn: any, ms: any, ...args: any[]) => {
      const id = origSetInterval(fn, ms, ...args);
      activeIntervals.add(id);
      return id;
    }) as typeof setInterval);
    jest.spyOn(globalThis, 'clearInterval').mockImplementation(((id: any) => {
      activeIntervals.delete(id);
      return origClearInterval(id);
    }) as typeof clearInterval);

    let api!: ReturnType<typeof useMiniGames>;

    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    const baseAppListeners = (require('react-native').AppState as any).__listenerCount();

    for (let i = 0; i < 50; i++) {
      await act(async () => {
        api.openMinigames();
      });
      await act(async () => {
        api.closeMinigames();
      });
    }

    expect(api.isOpen).toBe(false);
    expect(container.querySelector('[data-testid="minigame-host-overlay"]')).toBeNull();
    expect(activeIntervals.size).toBe(0);
    expect((require('react-native').AppState as any).__listenerCount()).toBe(baseAppListeners);
  }, 20_000);

  it('preserves ongoing disconnected and roleSelect persistent alerts when opening overlay', async () => {
    let api!: ReturnType<typeof useMiniGames>;

    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    // 1) 离线态打开：常驻断线细条必须稳定渲染且不被重置清空
    mockAppState.stage = 'inGame';
    mockAppState.online = false;
    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });
    await act(async () => {
      api.openMinigames();
    });
    expect(container.querySelector('[data-testid="minigame-persistent-disconnected"]')).not.toBeNull();

    // 关闭后再以选角态重新打开：选角常驻高亮条必须稳定渲染且不被覆盖
    await act(async () => {
      api.closeMinigames();
    });
    mockAppState.stage = 'pickRole';
    mockAppState.online = true;
    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });
    await act(async () => {
      api.openMinigames();
    });
    expect(container.querySelector('[data-testid="minigame-persistent-roleSelect"]')).not.toBeNull();
  });

  it('keeps active game mounted and preserves local UI state across AppState background/foreground transitions', async () => {
    let api!: ReturnType<typeof useMiniGames>;

    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    await act(async () => {
      api.openMinigames('devDummy');
    });
    // 等待异步存档加载完成
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const gameElBefore = container.querySelector('[data-testid="dev-dummy-game"]');
    expect(gameElBefore).not.toBeNull();

    // 点击两次 +1，改变局内状态
    const incBtn = container.querySelector('[data-testid="dev-dummy-inc-btn"]') as HTMLButtonElement | null;
    expect(incBtn).not.toBeNull();
    await act(async () => {
      incBtn!.click();
    });
    await act(async () => {
      incBtn!.click();
    });
    expect(container.querySelector('[data-testid="dev-dummy-stats"]')?.textContent).toContain('计数：2');

    // 切后台 -> 回前台，游戏组件不得卸载重装，本地计数必须保留
    const rnAppState = require('react-native').AppState as any;
    await act(async () => {
      rnAppState.__emitChange('background');
    });
    expect(container.querySelector('[data-testid="dev-dummy-game"]')).toBe(gameElBefore);
    expect(container.querySelector('[data-testid="dev-dummy-stats"]')?.textContent).toContain('计数：2');

    await act(async () => {
      rnAppState.__emitChange('active');
    });
    expect(container.querySelector('[data-testid="dev-dummy-game"]')).toBe(gameElBefore);
    expect(container.querySelector('[data-testid="dev-dummy-stats"]')?.textContent).toContain('计数：2');
  });

  it('closes ThirdPartyNoticesModal first on Android back (priority 59) before closing lobby (priority 58)', async () => {
    const rootDisconnectTriggered = jest.fn();
    let api!: ReturnType<typeof useMiniGames>;

    function Harness() {
      api = useMiniGames();
      useAndroidBack(0, true, () => {
        rootDisconnectTriggered();
        return true;
      });
      return (
        <View>
          <AndroidSystemUi />
          <MiniGameHost />
        </View>
      );
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    await act(async () => {
      api.openMinigames();
    });
    expect(api.isOpen).toBe(true);

    const noticesBtn = container.querySelector('[data-testid="minigame-lobby-notices-btn"]') as HTMLButtonElement | null;
    expect(noticesBtn).not.toBeNull();
    await act(async () => {
      noticesBtn!.click();
    });
    expect(container.querySelector('[data-testid="minigame-notices-modal"]')).not.toBeNull();

    // 第 1 次返回键：仅关闭“关于/第三方声明”弹窗，小游戏大厅保持打开
    await act(async () => {
      (BackHandler as any).__triggerBack();
    });
    expect(container.querySelector('[data-testid="minigame-notices-modal"]')).toBeNull();
    expect(api.isOpen).toBe(true);
    expect(rootDisconnectTriggered).not.toHaveBeenCalled();

    // 第 2 次返回键：关闭小游戏大厅
    await act(async () => {
      (BackHandler as any).__triggerBack();
    });
    expect(api.isOpen).toBe(false);
    expect(rootDisconnectTriggered).not.toHaveBeenCalled();
  });

  it('keeps timer paused across AppState background/foreground in pre-first-click, manual pause, and terminal states', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-18T12:00:00Z'));

    const roomId = mockAppState.sessionId;
    await minigameStorage.deleteGameSave(roomId, 'minesweeper');

    let api!: ReturnType<typeof useMiniGames>;
    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    const rnAppState = require('react-native').AppState as any;
    const readElapsed = () =>
      container.querySelector('[data-testid="minigame-header-timer"]')?.textContent ?? '';

    // 1) 首击前（ready 态）：切后台再回前台，计时器必须保持暂停，用时不增长
    await act(async () => {
      api.openMinigames('minesweeper');
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="minesweeper-game"]')).not.toBeNull();
    expect(readElapsed()).toBe('0:00');

    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readElapsed()).toBe('0:00');

    await act(async () => {
      rnAppState.__emitChange('background');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {
      rnAppState.__emitChange('active');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(readElapsed()).toBe('0:00');

    // 2) 进行中（playing 态）：正常计时，切后台暂停，回前台恢复
    const firstCell = container.querySelector('[data-testid="minesweeper-cell-4-4"]') as HTMLButtonElement | null;
    expect(firstCell).not.toBeNull();
    await act(async () => {
      firstCell!.click();
    });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readElapsed()).toBe('0:03');

    await act(async () => {
      rnAppState.__emitChange('background');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {
      rnAppState.__emitChange('active');
    });
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(readElapsed()).toBe('0:05');

    // 3) 手动暂停态：切后台再回前台，计时器必须继续保持暂停，用时不增长
    const moreBtn = container.querySelector('[data-testid="minigame-header-more-btn"]') as HTMLButtonElement | null;
    expect(moreBtn).not.toBeNull();
    await act(async () => {
      moreBtn!.click();
    });
    const pauseBtn = container.querySelector('[data-testid="minigame-header-pause-btn"]') as HTMLButtonElement | null;
    expect(pauseBtn).not.toBeNull();
    await act(async () => {
      pauseBtn!.click();
    });
    expect(container.querySelector('[data-testid="minesweeper-pause-overlay"]')).not.toBeNull();

    await act(async () => {
      rnAppState.__emitChange('background');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {
      rnAppState.__emitChange('active');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(readElapsed()).toBe('0:05');

    // 4) 胜负终局态（won）：加载终局存档后切后台再回前台，计时器必须保持暂停，用时不增长
    await act(async () => {
      api.closeMinigames();
    });
    let wonState = minesweeperReducer(
      createInitialMinesweeperState('easy'),
      { type: 'reveal', row: 4, col: 4 },
      () => 0.123456,
    );
    for (let idx = 0; idx < wonState.mines.length; idx++) {
      if (!wonState.mines[idx] && !wonState.revealed[idx]) {
        const r = Math.floor(idx / wonState.cols);
        const c = idx % wonState.cols;
        wonState = minesweeperReducer(wonState, { type: 'reveal', row: r, col: c }, () => 0.123456);
      }
    }
    expect(wonState.status).toBe('won');
    minigameStorage.scheduleSave(roomId, 'minesweeper', wonState, 12_000);
    await minigameStorage.flush('minesweeper');

    await act(async () => {
      api.openMinigames('minesweeper');
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="minesweeper-banner-won"]')).not.toBeNull();
    expect(readElapsed()).toBe('0:12');

    await act(async () => {
      rnAppState.__emitChange('background');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await act(async () => {
      rnAppState.__emitChange('active');
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(readElapsed()).toBe('0:12');

    await minigameStorage.deleteGameSave(roomId, 'minesweeper');
  });

  it('keeps timer paused across web visibilitychange hidden/visible when gamePaused is true', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-18T12:10:00Z'));

    const origOs = Platform.OS;
    (Platform as any).OS = 'web';
    const roomId = mockAppState.sessionId;
    await minigameStorage.deleteGameSave(roomId, 'minesweeper');

    let visibility: 'visible' | 'hidden' = 'visible';
    const origVisDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    try {
      let api!: ReturnType<typeof useMiniGames>;
      function Harness() {
        api = useMiniGames();
        return <MiniGameHost />;
      }

      await act(async () => {
        root.render(
          <V2Provider dark={false} glass="regular" reduced={false}>
            <MiniGameProvider>
              <Harness />
            </MiniGameProvider>
          </V2Provider>,
        );
      });

      await act(async () => {
        api.openMinigames('minesweeper');
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const readElapsed = () =>
        container.querySelector('[data-testid="minigame-header-timer"]')?.textContent ?? '';
      expect(readElapsed()).toBe('0:00');

      // 首击前（gamePaused=true）触发 web visibilitychange hidden -> visible，不得偷跑计时
      visibility = 'hidden';
      await act(async () => {
        document.dispatchEvent(new dom.window.Event('visibilitychange'));
      });
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });
      visibility = 'visible';
      await act(async () => {
        document.dispatchEvent(new dom.window.Event('visibilitychange'));
      });
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });
      expect(readElapsed()).toBe('0:00');
    } finally {
      (Platform as any).OS = origOs;
      if (origVisDesc) {
        Object.defineProperty(document, 'visibilityState', origVisDesc);
      } else {
        delete (document as any).visibilityState;
      }
      await minigameStorage.deleteGameSave(roomId, 'minesweeper');
    }
  });

  it('keeps devDummy timer running after reset and async deleteGameSave resolution', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-18T12:20:00Z'));

    const roomId = mockAppState.sessionId;
    await minigameStorage.deleteGameSave(roomId, 'devDummy');

    let api!: ReturnType<typeof useMiniGames>;
    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    await act(async () => {
      api.openMinigames('devDummy');
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const readTimer = () =>
      container.querySelector('[data-testid="minigame-header-timer"]')?.textContent ?? '';
    expect(container.querySelector('[data-testid="dev-dummy-game"]')).not.toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readTimer()).toBe('0:03');

    let resolveDelete!: () => void;
    const deleteSpy = jest.spyOn(minigameStorage, 'deleteGameSave').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    const moreResetBtn = container.querySelector('[data-testid="minigame-header-more-btn"]') as HTMLButtonElement | null;
    expect(moreResetBtn).not.toBeNull();
    await act(async () => {
      moreResetBtn!.click();
    });
    const resetBtn = container.querySelector('[data-testid="minigame-header-reset-btn"]') as HTMLButtonElement | null;
    expect(resetBtn).not.toBeNull();
    await act(async () => {
      resetBtn!.click();
    });
    const confirmBtn = container.querySelector(
      '[data-testid="minigame-header-reset-confirm-btn"]',
    ) as HTMLButtonElement | null;
    expect(confirmBtn).not.toBeNull();
    await act(async () => {
      confirmBtn!.click();
    });

    expect(deleteSpy).toHaveBeenCalledWith(roomId, 'devDummy');
    expect(readTimer()).toBe('0:00');

    // deleteGameSave 异步 resolve 后，推进时钟，计时器必须继续正常递增而非卡死在 00:00
    await act(async () => {
      resolveDelete();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readTimer()).toBe('0:03');

    deleteSpy.mockRestore();
    await minigameStorage.deleteGameSave(roomId, 'devDummy');
  });

  it('keeps minesweeper timer paused at 00:00 before first click on reset, and does not reset/stop running timer when delayed deleteGameSave resolves after fast first click', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-18T12:30:00Z'));

    const roomId = mockAppState.sessionId;
    await minigameStorage.deleteGameSave(roomId, 'minesweeper');

    let api!: ReturnType<typeof useMiniGames>;
    function Harness() {
      api = useMiniGames();
      return <MiniGameHost />;
    }

    await act(async () => {
      root.render(
        <V2Provider dark={false} glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    await act(async () => {
      api.openMinigames('minesweeper');
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const readElapsed = () =>
      container.querySelector('[data-testid="minigame-header-timer"]')?.textContent ?? '';

    // 首击开局并推进 4 秒
    const initialCell = container.querySelector('[data-testid="minesweeper-cell-4-4"]') as HTMLButtonElement | null;
    expect(initialCell).not.toBeNull();
    await act(async () => {
      initialCell!.click();
    });
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(readElapsed()).toBe('0:04');

    // Mock 延迟 resolve 的 deleteGameSave
    let resolveDelete!: () => void;
    const deleteSpy = jest.spyOn(minigameStorage, 'deleteGameSave').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );

    // 点击重开并确认
    const moreResetBtn = container.querySelector('[data-testid="minigame-header-more-btn"]') as HTMLButtonElement | null;
    expect(moreResetBtn).not.toBeNull();
    await act(async () => {
      moreResetBtn!.click();
    });
    const resetBtn = container.querySelector('[data-testid="minigame-header-reset-btn"]') as HTMLButtonElement | null;
    expect(resetBtn).not.toBeNull();
    await act(async () => {
      resetBtn!.click();
    });
    const confirmBtn = container.querySelector(
      '[data-testid="minigame-header-reset-confirm-btn"]',
    ) as HTMLButtonElement | null;
    expect(confirmBtn).not.toBeNull();
    await act(async () => {
      confirmBtn!.click();
    });

    expect(deleteSpy).toHaveBeenCalledWith(roomId, 'minesweeper');
    expect(readElapsed()).toBe('0:00');

    // 1) 未首击时推进时钟，计时器必须归零且暂停在 00:00
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readElapsed()).toBe('0:00');

    // 2) 在 deleteGameSave resolve 之前快速首击新盘面，计时器立即开始递增
    const newFirstCell = container.querySelector('[data-testid="minesweeper-cell-4-4"]') as HTMLButtonElement | null;
    expect(newFirstCell).not.toBeNull();
    await act(async () => {
      newFirstCell!.click();
    });
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(readElapsed()).toBe('0:02');

    // 3) 后到的 deleteGameSave resolve 后，不得清零或停死计时器，继续推进应持续递增
    await act(async () => {
      resolveDelete();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(readElapsed()).toBe('0:02');

    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(readElapsed()).toBe('0:05');

    deleteSpy.mockRestore();
    await minigameStorage.deleteGameSave(roomId, 'minesweeper');
  });
});
