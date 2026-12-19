import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  MATCH3_SAVE_VERSION,
  resolveSwap,
  type Board,
  type Match3PersistedState,
} from '../../src/features/minigames/games/match3/core';
import { computeMatch3Layout } from '../../src/features/minigames/games/match3/ui/layout';
import { Match3Game } from '../../src/features/minigames/games/match3/ui/Match3Game';
import { V2Provider } from '../../src/v2/theme';

const withV2 = (node: React.ReactNode, dark = false) => (
  <V2Provider dark={dark} glass="regular" reduced={false}>{node}</V2Provider>
);

const mockWindowDimensions = { width: 1194, height: 834 };
const mockUseAndroidBack = jest.fn();
let capturedPanConfig: any = null;

jest.mock('../../src/components/androidSystemUi', () => ({
  useAndroidBack: (...args: any[]) => mockUseAndroidBack(...args),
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
          accessibilityState: _as,
          contentContainerStyle: _ccs,
          showsHorizontalScrollIndicator: _sh,
          showsVerticalScrollIndicator: _sv,
          scrollEnabled,
          numberOfLines: _nol,
          selectable: _sel,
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
            'data-scroll-enabled': scrollEnabled !== undefined ? String(Boolean(scrollEnabled)) : undefined,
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
    StyleSheet: {
      create: (s: any) => s,
      absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    },
    PanResponder: {
      create: (config: any) => {
        capturedPanConfig = config;
        return { panHandlers: {} };
      },
    },
    View: makeHost('div'),
    Text: makeHost('span'),
    ScrollView: makeHost('div'),
    Pressable: makeHost('button'),
    useWindowDimensions: () => ({ ...mockWindowDimensions }),
  };
});

// Stable board where swapping (0,2)=1 and (1,2)=0 forms horizontal 3-match at row 0 cols 0..2,
// while swapping (7,6)=0 and (7,7)=3 is an invalid swap.
const TEST_STABLE_BOARD: Board = [
  [0, 0, 1, 2, 3, 4, 5, 0],
  [2, 3, 0, 4, 5, 0, 1, 2],
  [4, 5, 2, 1, 0, 3, 4, 5],
  [1, 2, 3, 5, 4, 1, 2, 3],
  [3, 4, 5, 0, 1, 2, 3, 4],
  [5, 0, 1, 2, 3, 4, 5, 1],
  [2, 1, 4, 3, 5, 0, 2, 4],
  [4, 3, 0, 1, 2, 5, 0, 3],
];

function makeSaved(overrides: Partial<Match3PersistedState> = {}): Match3PersistedState {
  return {
    version: MATCH3_SAVE_VERSION,
    board: TEST_STABLE_BOARD.map((r) => [...r]),
    score: 0,
    bestScore: 150,
    moves: 0,
    ...overrides,
  };
}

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

function mouseDown(el: Element | null) {
  if (!el) throw new Error('Expected element to exist for mouseDown');
  act(() => {
    el.dispatchEvent(new (global as any).window.MouseEvent('mousedown', { bubbles: true }));
  });
}

function mouseUp(el: Element | null) {
  if (!el) throw new Error('Expected element to exist for mouseUp');
  act(() => {
    el.dispatchEvent(new (global as any).window.MouseEvent('mouseup', { bubbles: true }));
  });
}

describe('Match3Game UI', () => {
  beforeEach(() => {
    jest.useRealTimers();
    mockUseAndroidBack.mockClear();
    capturedPanConfig = null;
    mockWindowDimensions.width = 1194;
    mockWindowDimensions.height = 834;
  });

  it('computes responsive landscape/portrait layout', () => {
    expect(computeMatch3Layout({ viewportWidth: 1194, viewportHeight: 834 }).controlsPlacement).toBe('side');
    expect(computeMatch3Layout({ viewportWidth: 768, viewportHeight: 1024 }).controlsPlacement).toBe('bottom');
  });

  it('immediately persists finalBoard before animation finishes, locks input during cascade, and restores settled state', () => {
    jest.useFakeTimers();
    const { container, root, dom } = setupDom();
    const savedStates: Match3PersistedState[] = [];
    const onSaveState = jest.fn((s: Match3PersistedState) => savedStates.push(s));

    act(() => {
      root.render(withV2(
        <Match3Game
          theme="dark"
          roomId="room-m3"
          paused={false}
          elapsedMs={3000}
          initialState={makeSaved()}
          onSaveState={onSaveState}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    // Two-tap valid swap: (0,2) and (1,2)
    click(container.querySelector('[data-testid="match3-cell-0-2"]'));
    click(container.querySelector('[data-testid="match3-cell-1-2"]'));

    // Persistence MUST happen immediately (before timers advance)
    expect(onSaveState).toHaveBeenCalledTimes(1);
    const persisted = savedStates[0]!;
    expect(persisted.moves).toBe(1);
    expect(persisted.score).toBeGreaterThanOrEqual(30);

    // During animation, status indicates locked input and rapid clicks are ignored
    expect(container.querySelector('[data-testid="match3-status-text"]')?.textContent).toContain('锁定输入');
    click(container.querySelector('[data-testid="match3-cell-5-5"]'));
    click(container.querySelector('[data-testid="match3-cell-5-6"]'));
    expect(onSaveState).toHaveBeenCalledTimes(1);

    // Advance timers to finish animation
    act(() => {
      jest.runAllTimers();
    });

    // Re-mounting with persisted state shows settled finalBoard and preserved score
    act(() => {
      root.unmount();
    });
    const { createRoot } = require('react-dom/client');
    const root2 = createRoot(container);
    act(() => {
      root2.render(withV2(
        <Match3Game
          theme="light"
          roomId="room-m3"
          paused={false}
          elapsedMs={4000}
          initialState={persisted}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });
    expect(container.querySelector('[data-testid="match3-score"]')?.textContent).toBe(String(persisted.score));
    expect(container.querySelector('[data-testid="match3-moves"]')?.textContent).toBe('1');

    act(() => {
      root2.unmount();
    });
    dom.window.close();
  });

  it('supports swipe swap, bounces invalid swap without counting moves, preserves bestScore on restart, and handles pause/help', () => {
    jest.useFakeTimers();
    const { container, root, dom } = setupDom();
    const onSaveState = jest.fn();
    const onResetTimer = jest.fn();
    const onSetTimerPaused = jest.fn();
    const onResetSavedState = jest.fn().mockResolvedValue(undefined);

    act(() => {
      root.render(withV2(
        <Match3Game
          theme="light"
          roomId="room-m3"
          paused={false}
          elapsedMs={1000}
          initialState={makeSaved({ score: 90, bestScore: 240, moves: 2 })}
          onSaveState={onSaveState}
          onResetSavedState={onResetSavedState}
          onResetTimer={onResetTimer}
          onSetTimerPaused={onSetTimerPaused}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    // Invalid swap via swipe: (7,6) right to (7,7)
    expect(resolveSwap(TEST_STABLE_BOARD, { row: 7, col: 6 }, { row: 7, col: 7 }, Math.random).valid).toBe(false);
    mouseDown(container.querySelector('[data-testid="match3-cell-7-6"]'));
    act(() => {
      capturedPanConfig.onPanResponderRelease({}, { dx: 40, dy: 0 });
    });
    expect(container.querySelector('[data-testid="match3-status-text"]')?.textContent).toContain('无效交换');
    expect(container.querySelector('[data-testid="match3-moves"]')?.textContent).toBe('2');
    expect(onSaveState).not.toHaveBeenCalled();

    act(() => {
      jest.runAllTimers();
    });

    // Restart requires confirmation when moves > 0 and preserves bestScore=240
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-reset-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-reset-confirm-btn"]'));
    expect(onResetTimer).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="match3-score"]')?.textContent).toBe('0');
    expect(container.querySelector('[data-testid="match3-best-score"]')?.textContent).toBe('240');

    // Pause & Help modal
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-pause-btn"]'));
    expect(container.querySelector('[data-testid="match3-pause-overlay"]')).not.toBeNull();
    expect(onSetTimerPaused).toHaveBeenCalledWith(true);
    click(container.querySelector('[data-testid="match3-resume-btn"]'));

    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-help-btn"]'));
    expect(container.querySelector('[data-testid="match3-help-modal"]')).not.toBeNull();
    expect(mockUseAndroidBack).toHaveBeenCalledWith(59, true, expect.any(Function));

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('disables outer ScrollView scrolling when board fits or during board swipe gestures to prevent Android vertical scroll conflict', () => {
    jest.useFakeTimers();
    const { container, root, dom } = setupDom();

    // 1. Standard tablet viewport: board fits without scrolling -> scrollEnabled is false
    const tabletLayout = computeMatch3Layout({ viewportWidth: 1194, viewportHeight: 834 });
    expect(tabletLayout.needsVerticalScroll).toBe(false);

    act(() => {
      root.render(withV2(
        <Match3Game
          theme="light"
          roomId="room-m3-scroll"
          paused={false}
          elapsedMs={0}
          initialState={makeSaved()}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    expect(
      container.querySelector('[data-testid="match3-board-scroll"]')?.getAttribute('data-scroll-enabled'),
    ).toBe('false');
    expect(capturedPanConfig.onPanResponderTerminationRequest()).toBe(false);

    // 2. Cramped viewport where vertical scroll is needed: scrollEnabled is true at rest,
    //    flips to false as soon as a board cell touch/swipe begins, and restores on release.
    mockWindowDimensions.width = 600;
    mockWindowDimensions.height = 480;
    const crampedLayout = computeMatch3Layout({ viewportWidth: 600, viewportHeight: 480 });
    expect(crampedLayout.needsVerticalScroll).toBe(true);

    act(() => {
      root.render(withV2(
        <Match3Game
          theme="light"
          roomId="room-m3-scroll"
          paused={false}
          elapsedMs={1000}
          initialState={makeSaved()}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    const scrollEl = container.querySelector('[data-testid="match3-board-scroll"]');
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('true');

    // Touch down on cell (0,2) and swipe vertically downward
    mouseDown(container.querySelector('[data-testid="match3-cell-0-2"]'));
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('false');

    act(() => {
      expect(capturedPanConfig.onMoveShouldSetPanResponder({}, { dx: 0, dy: 30 })).toBe(true);
      capturedPanConfig.onPanResponderGrant?.();
    });
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('false');

    act(() => {
      capturedPanConfig.onPanResponderRelease({}, { dx: 0, dy: 30 });
    });
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('true');

    // Finish the valid-swap cascade animation so cells re-enable for subsequent gesture assertions
    act(() => {
      jest.runAllTimers();
    });

    // 3. onPanResponderTerminate resets swiping state and restores scrollEnabled
    mouseDown(container.querySelector('[data-testid="match3-cell-0-2"]'));
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('false');
    act(() => {
      expect(capturedPanConfig.onMoveShouldSetPanResponder({}, { dx: 0, dy: 30 })).toBe(true);
      capturedPanConfig.onPanResponderGrant?.();
      capturedPanConfig.onPanResponderTerminate?.();
    });
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('true');

    // 4. onPanResponderReject resets swiping state and restores scrollEnabled
    mouseDown(container.querySelector('[data-testid="match3-cell-0-2"]'));
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('false');
    act(() => {
      capturedPanConfig.onPanResponderReject?.();
    });
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('true');

    // 5. Plain tap pressIn -> pressOut restores scrollEnabled and clears swipe origin
    mouseDown(container.querySelector('[data-testid="match3-cell-0-2"]'));
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('false');
    mouseUp(container.querySelector('[data-testid="match3-cell-0-2"]'));
    expect(scrollEl?.getAttribute('data-scroll-enabled')).toBe('true');
    expect(capturedPanConfig.onMoveShouldSetPanResponder({}, { dx: 0, dy: 30 })).toBe(false);

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });
});
