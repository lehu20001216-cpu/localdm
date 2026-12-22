import React, { act, useEffect } from 'react';
import { JSDOM } from 'jsdom';
import { MiniGameProvider, useMiniGames } from '../../src/features/minigames/host/MiniGameContext';
import { MiniGameHost } from '../../src/features/minigames/host/MiniGameHost';
import { minigameStorage } from '../../src/features/minigames/host/storage';
import { getRegisteredGames } from '../../src/features/minigames/registry';
import type { GameId } from '../../src/features/minigames/types';
import { V2Provider } from '../../src/v2/theme';

jest.mock('../../src/v3/kit', () => require('../helpers/v3KitMock'));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('../../src/theme/ThemeContext', () => ({
  useTheme: () => ({ isDark: true, bg: '#141716' }),
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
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

const mockAppState = {
  stage: 'inGame' as const,
  section: 'book',
  online: true,
  api: null,
  sessionId: 'room-alpha',
  serverAddress: '192.168.1.10:5188',
  myRoleId: 'role-1',
  unreadTalk: 0,
  unreadWhisper: 0,
  hasNewCards: false,
  whisperMessages: [],
  catalog: {
    sessionId: 'room-alpha',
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
  select: jest.fn(),
};

jest.mock('../../src/data/AppStateContext', () => ({
  useAppState: () => mockAppState,
}));

jest.mock('../../src/components/androidSystemUi', () => ({
  useAndroidBack: jest.fn(),
}));

jest.mock('react-native', () => {
  const ReactMod = require('react');
  const makeHost = (tag: string) =>
    ReactMod.forwardRef(
      (
        {
          children,
          testID,
          onPress,
          onPressIn,
          onPressOut,
          disabled,
          accessibilityRole: _ar,
          accessibilityLabel,
          accessibilityHint: _ah,
          accessibilityState: _as,
          accessibilityViewIsModal: _av,
          importantForAccessibility: _ifa,
          pointerEvents: _pe,
          contentContainerStyle: _ccs,
          showsHorizontalScrollIndicator: _sh,
          showsVerticalScrollIndicator: _sv,
          horizontal: _hz,
          scrollEnabled: _se,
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
            'aria-label': accessibilityLabel,
            disabled: tag === 'button' ? Boolean(disabled) : undefined,
            onClick: disabled ? undefined : onPress,
            onMouseDown: disabled ? undefined : onPressIn,
            onMouseUp: disabled ? undefined : onPressOut,
            ...rest,
          },
          children,
        ),
    );

  return {
    Platform: { OS: 'android', select: (obj: Record<string, unknown>) => obj.android ?? obj.default },
    AppState: { addEventListener: () => ({ remove: jest.fn() }) },
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    StyleSheet: {
      create: (s: any) => s,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
    View: makeHost('div'),
    Text: makeHost('span'),
    ScrollView: makeHost('div'),
    Pressable: makeHost('button'),
    useWindowDimensions: () => ({ width: 1194, height: 834 }),
  };
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost',
  });
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).HTMLElement = dom.window.HTMLElement;
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = require('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  return { dom, container, root };
}

function click(el: Element | null) {
  if (!el) throw new Error('Expected element to exist for click');
  act(() => {
    el.dispatchEvent(new (global as any).window.MouseEvent('click', { bubbles: true }));
  });
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('Stage 5 full integration & stability acceptance', () => {
  beforeEach(async () => {
    mockAppState.sessionId = 'room-alpha';
    mockAppState.catalog.sessionId = 'room-alpha';
    await minigameStorage.clearAllMinigameStorage();
  });

  it('registers all 4 production games and hides devDummy in production', () => {
    const prodIds = getRegisteredGames(false).map((g) => g.meta.id);
    const devIds = getRegisteredGames(true).map((g) => g.meta.id);

    expect(prodIds).toEqual(['sudoku', 'minesweeper', 'match3', 'spider']);
    expect(prodIds).not.toContain('devDummy');
    expect(devIds).toContain('devDummy');
  });

  it('saves and restores across all 4 games and clears saves when switching rooms', async () => {
    const { container, root, dom } = setupDom();
    let controller!: ReturnType<typeof useMiniGames>;

    function Harness() {
      controller = useMiniGames();
      return <MiniGameHost />;
    }

    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });

    // 1. Open Minesweeper, tap a cell, exit -> save persisted
    act(() => {
      controller.openMinigames('minesweeper');
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="minesweeper-game"]')).not.toBeNull();
    click(container.querySelector('[data-testid="minesweeper-cell-0-0"]'));
    act(() => {
      controller.backToLobby();
    });
    await flushPromises();

    // 2. Open Sudoku, tap hint, exit -> save persisted
    act(() => {
      controller.selectGame('sudoku');
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="sudoku-game"]')).not.toBeNull();
    click(container.querySelector('[data-testid="sudoku-tool-hint"]'));
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('1');
    act(() => {
      controller.backToLobby();
    });
    await flushPromises();

    // Reopen Sudoku -> hint count 1 restored from room-alpha save
    act(() => {
      controller.selectGame('sudoku');
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('1');
    act(() => {
      controller.backToLobby();
    });
    await flushPromises();

    // 3. Open Match-3 -> renders cleanly
    act(() => {
      controller.selectGame('match3');
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="match3-game"]')).not.toBeNull();
    act(() => {
      controller.backToLobby();
    });
    await flushPromises();

    // 4. Open Spider -> renders cleanly
    act(() => {
      controller.selectGame('spider');
    });
    await flushPromises();
    expect(container.querySelector('[data-testid="spider-game"]')).not.toBeNull();
    act(() => {
      controller.closeMinigames();
    });
    await flushPromises();

    // Switch room -> room-alpha saves cleared when entering room-beta
    mockAppState.sessionId = 'room-beta';
    mockAppState.catalog.sessionId = 'room-beta';
    act(() => {
      root.render(
        <V2Provider dark glass="regular" reduced={false}>
          <MiniGameProvider>
            <Harness />
          </MiniGameProvider>
        </V2Provider>,
      );
    });
    await flushPromises();

    act(() => {
      controller.openMinigames('sudoku');
    });
    await flushPromises();
    // Fresh game in room-beta has hintsUsed === 0
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('0');

    act(() => {
      controller.closeMinigames();
      root.unmount();
    });
    dom.window.close();
  });

  it('survives 50 consecutive open/close overlay cycles across lobby and all 4 games with zero main-app unmounts and zero timer leaks', async () => {
    const activeIntervals = new Set<ReturnType<typeof setInterval>>();
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const setIntSpy = jest.spyOn(globalThis, 'setInterval').mockImplementation(((fn: any, ms: any, ...args: any[]) => {
      const id = origSetInterval(fn, ms, ...args);
      activeIntervals.add(id);
      return id;
    }) as typeof setInterval);
    const clearIntSpy = jest.spyOn(globalThis, 'clearInterval').mockImplementation(((id: any) => {
      activeIntervals.delete(id);
      return origClearInterval(id);
    }) as typeof clearInterval);

    const { container, root, dom } = setupDom();
    let mountCount = 0;
    let unmountCount = 0;
    let controller!: ReturnType<typeof useMiniGames>;

    function MainAppProbe() {
      useEffect(() => {
        mountCount += 1;
        return () => {
          unmountCount += 1;
        };
      }, []);
      return <div data-testid="main-app-probe">Main Game Active</div>;
    }

    function Harness() {
      controller = useMiniGames();
      return (
        <>
          <MainAppProbe />
          <MiniGameHost />
        </>
      );
    }

    try {
      await act(async () => {
        root.render(
          <V2Provider dark glass="regular" reduced={false}>
            <MiniGameProvider>
              <Harness />
            </MiniGameProvider>
          </V2Provider>,
        );
      });

      const cycleTargets: Array<GameId | undefined> = [
        undefined,
        'minesweeper',
        'sudoku',
        'match3',
        'spider',
      ];

      for (let i = 0; i < 50; i += 1) {
        const target = cycleTargets[i % cycleTargets.length];
        await act(async () => {
          controller.openMinigames(target);
        });
        await flushPromises();
        await act(async () => {
          controller.closeMinigames();
        });
        await flushPromises();
      }

      expect(mountCount).toBe(1);
      expect(unmountCount).toBe(0);
      expect(container.querySelector('[data-testid="main-app-probe"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="minigame-host-overlay"]')).toBeNull();
      expect(activeIntervals.size).toBe(0);
    } finally {
      setIntSpy.mockRestore();
      clearIntSpy.mockRestore();
      act(() => {
        root.unmount();
      });
      dom.window.close();
    }
  }, 20000);
});
