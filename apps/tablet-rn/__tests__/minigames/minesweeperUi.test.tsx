import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MinesweeperGame } from '../../src/features/minigames/games/minesweeper/ui/MinesweeperGame';
import {
  computeMinesweeperLayout,
  MIN_MINESWEEPER_CELL_SIZE,
} from '../../src/features/minigames/games/minesweeper/ui/layout';
import {
  createInitialMinesweeperState,
  minesweeperReducer,
} from '../../src/features/minigames/games/minesweeper/core/minesweeperCore';
import { getRegisteredGames } from '../../src/features/minigames/registry';
import { V2Provider } from '../../src/v2/theme';

const withV2 = (node: React.ReactNode, dark = false) => (
  <V2Provider dark={dark} glass="regular" reduced={false}>{node}</V2Provider>
);

const mockWindowDimensions = { width: 1194, height: 834 };
const mockUseAndroidBack = jest.fn();

jest.mock('../../src/v3/kit', () => require('../helpers/v3KitMock'));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

jest.mock('../../src/components/androidSystemUi', () => ({
  useAndroidBack: (...args: any[]) => mockUseAndroidBack(...args),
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

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('react-native', () => {
  const ReactMod = require('react');

  const flattenStyle = (style: any): Record<string, any> => {
    if (typeof style === 'function') return flattenStyle(style({ pressed: false }));
    if (!style) return {};
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.map(flattenStyle));
    }
    return typeof style === 'object' ? style : {};
  };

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
          horizontal: _hz,
          numberOfLines: _nol,
          selectable: _sel,
          style,
          ...rest
        }: any,
        ref: any,
      ) => {
        const flat = flattenStyle(style);
        const dataAttrs: Record<string, any> = {
          ref,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          disabled: tag === 'button' ? Boolean(disabled) : undefined,
          onClick: disabled ? undefined : onPress,
          onMouseDown: disabled ? undefined : onPressIn,
          onMouseUp: disabled ? undefined : onPressOut,
          ...rest,
        };
        if (typeof flat.width === 'number') {
          dataAttrs['data-width'] = String(flat.width);
        }
        if (typeof flat.height === 'number') {
          dataAttrs['data-height'] = String(flat.height);
        }
        return ReactMod.createElement(tag, dataAttrs, children);
      },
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
    useWindowDimensions: () => ({ ...mockWindowDimensions }),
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

function mouseDown(el: Element | null) {
  if (!el) throw new Error('Expected element to exist for mousedown');
  act(() => {
    el.dispatchEvent(new (global as any).window.MouseEvent('mousedown', { bubbles: true }));
  });
}

function mouseUp(el: Element | null) {
  if (!el) throw new Error('Expected element to exist for mouseup');
  act(() => {
    el.dispatchEvent(new (global as any).window.MouseEvent('mouseup', { bubbles: true }));
  });
}

describe('Minesweeper registry, layout & UI interactions', () => {
  beforeEach(() => {
    mockUseAndroidBack.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    mockWindowDimensions.width = 1194;
    mockWindowDimensions.height = 834;
  });

  it('registers minesweeper in both production and dev builds while keeping devDummy dev-only', () => {
    const prodGames = getRegisteredGames(false).map((g) => g.meta.id);
    const devGames = getRegisteredGames(true).map((g) => g.meta.id);

    expect(prodGames).toContain('minesweeper');
    expect(prodGames).not.toContain('devDummy');
    expect(devGames).toContain('minesweeper');
    expect(devGames).toContain('devDummy');
  });

  it('switches dig/flag mode and supports 350ms long-press flagging without triggering tap on release', () => {
    jest.useFakeTimers();
    const { container, root, dom } = setupDom();
    const onSaveState = jest.fn();
    const onResetSavedState = jest.fn().mockResolvedValue(undefined);
    const onResetTimer = jest.fn();
    const onSetTimerPaused = jest.fn();

    act(() => {
      root.render(withV2(
        <MinesweeperGame
          roomId="room-ms-1"
          paused={false}
          elapsedMs={0}
          initialState={null}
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

    expect(container.querySelector('[data-testid="minesweeper-game"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="minesweeper-remaining-mines"]')?.textContent).toContain('10');

    // Switch to flag mode and tap cell (0, 0)
    click(container.querySelector('[data-testid="minesweeper-mode-flag-btn"]'));
    click(container.querySelector('[data-testid="minesweeper-cell-0-0"]'));
    expect(container.querySelector('[data-testid="minesweeper-cell-0-0"]')?.textContent).toBe('⚑');
    expect(container.querySelector('[data-testid="minesweeper-remaining-mines"]')?.textContent).toContain('9');

    // Switch back to dig mode, long-press cell (0, 1) for 350ms -> flags it, and release click MUST NOT reveal it
    click(container.querySelector('[data-testid="minesweeper-mode-dig-btn"]'));
    const cell01 = container.querySelector('[data-testid="minesweeper-cell-0-1"]');
    mouseDown(cell01);
    act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(cell01?.textContent).toBe('⚑');
    expect(container.querySelector('[data-testid="minesweeper-remaining-mines"]')?.textContent).toContain('8');

    // Release & synthetic click immediately after long-press -> must NOT trigger dig/reveal
    mouseUp(cell01);
    click(cell01);
    expect(cell01?.textContent).toBe('⚑');
    expect(container.querySelector('[data-testid="minesweeper-remaining-mines"]')?.textContent).toContain('8');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('requires confirmation before resetting or changing difficulty while in-progress, and supports pause/help modals', () => {
    const { container, root, dom } = setupDom();
    const onSaveState = jest.fn();
    const onResetSavedState = jest.fn().mockResolvedValue(undefined);
    const onResetTimer = jest.fn();
    const onSetTimerPaused = jest.fn();

    // Start with an in-progress playing state
    const playingState = minesweeperReducer(
      createInitialMinesweeperState('easy'),
      { type: 'reveal', row: 4, col: 4 },
      () => 0.123456,
    );

    act(() => {
      root.render(withV2(
        <MinesweeperGame
          roomId="room-ms-2"
          paused={false}
          elapsedMs={12_000}
          initialState={playingState}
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

    // Clicking reset while playing shows confirmation buttons instead of resetting immediately
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-reset-btn"]'));
    expect(container.querySelector('[data-testid="minigame-header-reset-confirm-btn"]')).not.toBeNull();
    expect(onResetTimer).not.toHaveBeenCalled();

    // Cancel reset
    click(container.querySelector('[data-testid="minigame-header-reset-cancel-btn"]'));
    expect(container.querySelector('[data-testid="minigame-header-reset-confirm-btn"]')).toBeNull();

    // Clicking medium difficulty while playing shows difficulty confirmation box
    click(container.querySelector('[data-testid="minesweeper-diff-medium"]'));
    expect(container.querySelector('[data-testid="minesweeper-diff-confirm-box"]')).not.toBeNull();
    click(container.querySelector('[data-testid="minesweeper-diff-confirm-no"]'));
    expect(container.querySelector('[data-testid="minesweeper-diff-confirm-box"]')).toBeNull();

    // Pause & resume (more menu stays open after canceling reset)
    click(container.querySelector('[data-testid="minigame-header-pause-btn"]'));
    expect(container.querySelector('[data-testid="minesweeper-pause-overlay"]')).not.toBeNull();
    expect(onSetTimerPaused).toHaveBeenLastCalledWith(true);
    click(container.querySelector('[data-testid="minesweeper-resume-btn"]'));
    expect(container.querySelector('[data-testid="minesweeper-pause-overlay"]')).toBeNull();
    expect(onSetTimerPaused).toHaveBeenLastCalledWith(false);

    // Help modal open -> registers useAndroidBack at priority 59 (V2_LAYERS.minigameBanner) and closes on Android back
    mockUseAndroidBack.mockClear();
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-help-btn"]'));
    expect(container.querySelector('[data-testid="minesweeper-help-modal"]')).not.toBeNull();
    expect(mockUseAndroidBack).toHaveBeenLastCalledWith(59, true, expect.any(Function));

    const lastBackCall = mockUseAndroidBack.mock.calls[mockUseAndroidBack.mock.calls.length - 1];
    const backHandler = lastBackCall?.[2] as (() => boolean) | undefined;
    expect(typeof backHandler).toBe('function');
    let handled = false;
    act(() => {
      handled = Boolean(backHandler?.());
    });
    expect(handled).toBe(true);
    expect(container.querySelector('[data-testid="minesweeper-help-modal"]')).toBeNull();
    expect(mockUseAndroidBack).toHaveBeenLastCalledWith(59, false, expect.any(Function));

    // Reopen help modal & close via button
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-help-btn"]'));
    expect(container.querySelector('[data-testid="minesweeper-help-modal"]')).not.toBeNull();
    click(container.querySelector('[data-testid="minesweeper-help-close-btn"]'));
    expect(container.querySelector('[data-testid="minesweeper-help-modal"]')).toBeNull();

    // Confirm reset -> synchronously pauses & resets timer, then deletes saved state asynchronously
    onSetTimerPaused.mockClear();
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-reset-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-reset-confirm-btn"]'));
    expect(onSetTimerPaused).toHaveBeenCalledWith(true);
    expect(onResetTimer).toHaveBeenCalledTimes(1);
    expect(onResetSavedState).toHaveBeenCalledTimes(1);

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('switches landscape/portrait layout, transposes hard 16x12 <-> 12x16, and guarantees cell size >= 40pt', () => {
    const hardState = createInitialMinesweeperState('hard');

    // Pure layout checks across landscape, portrait, and cramped screen
    const landscapeLayout = computeMinesweeperLayout({
      viewportWidth: 1194,
      viewportHeight: 834,
      rows: 12,
      cols: 16,
    });
    expect(landscapeLayout.controlsPlacement).toBe('side');
    expect(landscapeLayout.transposed).toBe(false);
    expect(landscapeLayout.displayRows).toBe(12);
    expect(landscapeLayout.displayCols).toBe(16);
    expect(landscapeLayout.cellSize).toBeGreaterThanOrEqual(MIN_MINESWEEPER_CELL_SIZE);

    const portraitLayout = computeMinesweeperLayout({
      viewportWidth: 768,
      viewportHeight: 1024,
      rows: 12,
      cols: 16,
    });
    expect(portraitLayout.controlsPlacement).toBe('bottom');
    expect(portraitLayout.transposed).toBe(true);
    expect(portraitLayout.displayRows).toBe(16);
    expect(portraitLayout.displayCols).toBe(12);
    expect(portraitLayout.cellSize).toBeGreaterThanOrEqual(MIN_MINESWEEPER_CELL_SIZE);

    const narrowLayout = computeMinesweeperLayout({
      viewportWidth: 360,
      viewportHeight: 640,
      rows: 12,
      cols: 16,
    });
    expect(narrowLayout.cellSize).toBe(MIN_MINESWEEPER_CELL_SIZE);
    expect(narrowLayout.needsHorizontalScroll).toBe(true);

    // Render landscape hard board and verify side controls + cell size >= 40
    mockWindowDimensions.width = 1194;
    mockWindowDimensions.height = 834;
    const { container, root, dom } = setupDom();

    act(() => {
      root.render(withV2(
        <MinesweeperGame
          roomId="room-ms-3"
          paused={false}
          elapsedMs={0}
          initialState={hardState}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    expect(container.querySelector('[data-testid="minesweeper-controls-side"]')).not.toBeNull();
    const boardLandscape = container.querySelector('[data-testid="minesweeper-board"]');
    expect(Number(boardLandscape?.getAttribute('data-width'))).toBe(landscapeLayout.boardWidth);
    expect(Number(boardLandscape?.getAttribute('data-height'))).toBe(landscapeLayout.boardHeight);
    const cellLandscape = container.querySelector('[data-testid="minesweeper-cell-0-0"]');
    expect(Number(cellLandscape?.getAttribute('data-width'))).toBeGreaterThanOrEqual(40);
    expect(Number(cellLandscape?.getAttribute('data-height'))).toBeGreaterThanOrEqual(40);

    // Switch to portrait and re-render -> controls move to bottom, cell size stays >= 40
    mockWindowDimensions.width = 768;
    mockWindowDimensions.height = 1024;
    act(() => {
      root.render(withV2(
        <MinesweeperGame
          roomId="room-ms-3"
          paused={false}
          elapsedMs={0}
          initialState={hardState}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    expect(container.querySelector('[data-testid="minesweeper-controls-bottom"]')).not.toBeNull();
    const cellPortrait = container.querySelector('[data-testid="minesweeper-cell-0-0"]');
    expect(Number(cellPortrait?.getAttribute('data-width'))).toBeGreaterThanOrEqual(40);
    expect(Number(cellPortrait?.getAttribute('data-height'))).toBeGreaterThanOrEqual(40);

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('renders loss markers (exploded mine ✹ and wrong flag ✕) and win banner with formatted elapsed time', () => {
    const { container, root, dom } = setupDom();
    const onSetTimerPaused = jest.fn();

    // 1) Construct deterministic lost state with one exploded mine and one wrong flag
    const playingState = minesweeperReducer(
      createInitialMinesweeperState('easy'),
      { type: 'reveal', row: 4, col: 4 },
      () => 0.123456,
    );
    const mineIdx = playingState.mines.findIndex(Boolean);
    const wrongFlagIdx = playingState.mines.findIndex(
      (isMine, idx) => !isMine && !playingState.revealed[idx],
    );
    expect(mineIdx).toBeGreaterThanOrEqual(0);
    expect(wrongFlagIdx).toBeGreaterThanOrEqual(0);

    const mineRow = Math.floor(mineIdx / playingState.cols);
    const mineCol = mineIdx % playingState.cols;
    const wrongRow = Math.floor(wrongFlagIdx / playingState.cols);
    const wrongCol = wrongFlagIdx % playingState.cols;

    const flaggedWrong = minesweeperReducer(
      playingState,
      { type: 'toggleFlag', row: wrongRow, col: wrongCol },
      () => 0.123456,
    );
    const lostState = minesweeperReducer(
      flaggedWrong,
      { type: 'reveal', row: mineRow, col: mineCol },
      () => 0.123456,
    );
    expect(lostState.status).toBe('lost');

    act(() => {
      root.render(withV2(
        <MinesweeperGame
          roomId="room-ms-loss"
          paused={false}
          elapsedMs={19_000}
          initialState={lostState}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={onSetTimerPaused}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    const lossBanner = container.querySelector('[data-testid="minesweeper-banner-lost"]');
    expect(lossBanner).not.toBeNull();
    expect(lossBanner?.textContent).toContain('✹');
    expect(lossBanner?.textContent).toContain('✕');

    const explodedCell = container.querySelector(`[data-testid="minesweeper-cell-${mineRow}-${mineCol}"]`);
    expect(explodedCell?.textContent).toBe('✹');
    expect(explodedCell?.getAttribute('aria-label')).toContain('踩中地雷');

    const wrongFlagCell = container.querySelector(`[data-testid="minesweeper-cell-${wrongRow}-${wrongCol}"]`);
    expect(wrongFlagCell?.textContent).toBe('✕');
    expect(wrongFlagCell?.getAttribute('aria-label')).toContain('误标旗');
    expect(onSetTimerPaused).toHaveBeenLastCalledWith(true);

    // 2) Construct deterministic won state and verify win banner rendering
    let wonState = playingState;
    for (let idx = 0; idx < wonState.mines.length; idx++) {
      if (!wonState.mines[idx] && !wonState.revealed[idx]) {
        const r = Math.floor(idx / wonState.cols);
        const c = idx % wonState.cols;
        wonState = minesweeperReducer(wonState, { type: 'reveal', row: r, col: c }, () => 0.123456);
      }
    }
    expect(wonState.status).toBe('won');

    onSetTimerPaused.mockClear();
    act(() => {
      root.unmount();
    });
    const { createRoot } = require('react-dom/client');
    const winRoot = createRoot(container);
    act(() => {
      winRoot.render(withV2(
        <MinesweeperGame
          roomId="room-ms-win"
          paused={false}
          elapsedMs={45_000}
          initialState={wonState}
          onSaveState={jest.fn()}
          onResetSavedState={jest.fn().mockResolvedValue(undefined)}
          onResetTimer={jest.fn()}
          onSetTimerPaused={onSetTimerPaused}
          onExitToLobby={jest.fn()}
          onReturnToMain={jest.fn()}
          onReportFatalError={jest.fn()}
        />,
      ));
    });

    const winBanner = container.querySelector('[data-testid="minesweeper-banner-won"]');
    expect(winBanner).not.toBeNull();
    expect(winBanner?.textContent).toContain('排雷成功');
    expect(winBanner?.textContent).toContain('00:45');
    expect(container.querySelector('[data-testid="minesweeper-play-again-btn"]')).not.toBeNull();
    expect(onSetTimerPaused).toHaveBeenLastCalledWith(true);

    act(() => {
      winRoot.unmount();
    });
    dom.window.close();
  });
});
