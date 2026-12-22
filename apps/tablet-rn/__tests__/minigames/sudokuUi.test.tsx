import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  createSudokuGame,
  sudokuReducer,
  type SudokuDigit,
  type SudokuState,
} from '../../src/features/minigames/games/sudoku/core';
import { computeSudokuLayout } from '../../src/features/minigames/games/sudoku/ui/layout';
import { SudokuGame } from '../../src/features/minigames/games/sudoku/ui/SudokuGame';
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
          disabled,
          accessibilityRole: _ar,
          accessibilityLabel,
          accessibilityHint,
          accessibilityState,
          contentContainerStyle: _ccs,
          showsHorizontalScrollIndicator: _sh,
          showsVerticalScrollIndicator: _sv,
          numberOfLines: _nol,
          selectable: _sel,
          style,
          ...rest
        }: any,
        ref: any,
      ) => {
        const flat = flattenStyle(style);
        return ReactMod.createElement(
          tag,
          {
            ref,
            'data-testid': testID,
            'aria-label': accessibilityLabel,
            'aria-disabled': accessibilityState?.disabled !== undefined ? String(Boolean(accessibilityState.disabled)) : undefined,
            'data-hint': accessibilityHint,
            'data-font-weight': flat.fontWeight ? String(flat.fontWeight) : undefined,
            'data-text-decoration': flat.textDecorationLine ? String(flat.textDecorationLine) : undefined,
            'data-opacity': flat.opacity !== undefined ? String(flat.opacity) : undefined,
            disabled: tag === 'button' ? Boolean(disabled) : undefined,
            onClick: disabled ? undefined : onPress,
            ...rest,
          },
          children,
        );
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

function deterministicRng() {
  let seed = 42;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function makeBaseProps(overrides: Partial<React.ComponentProps<typeof SudokuGame>> = {}) {
  return {
    roomId: 'room-sudoku-1',
    paused: false,
    elapsedMs: 12_000,
    initialState: null,
    onSaveState: jest.fn(),
    onResetSavedState: jest.fn().mockResolvedValue(undefined),
    onResetTimer: jest.fn(),
    onSetTimerPaused: jest.fn(),
    onExitToLobby: jest.fn(),
    onReturnToMain: jest.fn(),
    onReportFatalError: jest.fn(),
    ...overrides,
  };
}

describe('SudokuGame UI & layout', () => {
  beforeEach(() => {
    mockUseAndroidBack.mockClear();
    mockWindowDimensions.width = 1194;
    mockWindowDimensions.height = 834;
  });

  it('computes side controls in landscape and bottom controls in portrait', () => {
    const landscape = computeSudokuLayout({ viewportWidth: 1194, viewportHeight: 834 });
    const portrait = computeSudokuLayout({ viewportWidth: 768, viewportHeight: 1024 });

    expect(landscape.controlsPlacement).toBe('side');
    expect(portrait.controlsPlacement).toBe('bottom');
    expect(landscape.cellSize).toBeGreaterThanOrEqual(34);
    expect(portrait.cellSize).toBeGreaterThanOrEqual(34);
  });

  it('supports cellFirst input, digitLock continuous input, notes, undo feedback, erase, and hints', () => {
    const { container, root, dom } = setupDom();
    const initial = createSudokuGame('easy', deterministicRng());
    const emptyIndices = initial.values
      .map((v, idx) => (v === 0 ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(emptyIndices.length).toBeGreaterThanOrEqual(3);
    const cellA = emptyIndices[0]!;
    const cellB = emptyIndices[1]!;
    const correctA = initial.solution[cellA]!;
    const props = makeBaseProps({ initialState: initial });

    act(() => {
      root.render(withV2(<SudokuGame {...props} />));
    });

    // 1. cellFirst: select cellA then tap digit
    click(container.querySelector(`[data-testid="sudoku-cell-${cellA}"]`));
    click(container.querySelector(`[data-testid="sudoku-digit-${correctA}"]`));
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${cellA}"]`)?.textContent).toBe(
      String(correctA),
    );
    expect(container.querySelector(`[data-testid="sudoku-entered-dot-${cellA}"]`)).not.toBeNull();
    expect(props.onSaveState).toHaveBeenCalled();

    // 2. Undo shows clear feedback bar and restores empty cell
    click(container.querySelector('[data-testid="sudoku-tool-undo"]'));
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${cellA}"]`)).toBeNull();
    expect(container.querySelector('[data-testid="sudoku-feedback-bar"]')?.textContent).toContain('已撤销');

    // 3. digitLock mode: lock a digit and tap cellB directly
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="sudoku-mode-digitLock"]'));
    const digitLockVal = initial.solution[cellB]!;
    click(container.querySelector(`[data-testid="sudoku-digit-${digitLockVal}"]`));
    click(container.querySelector(`[data-testid="sudoku-cell-${cellB}"]`));
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${cellB}"]`)?.textContent).toBe(
      String(digitLockVal),
    );

    // 4. Erase clears cellB
    click(container.querySelector('[data-testid="sudoku-tool-erase"]'));
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${cellB}"]`)).toBeNull();

    // 5. Notes mode toggles candidate on empty cellA
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="sudoku-mode-cellFirst"]'));
    click(container.querySelector('[data-testid="sudoku-tool-notes"]'));
    click(container.querySelector(`[data-testid="sudoku-cell-${cellA}"]`));
    click(container.querySelector(`[data-testid="sudoku-digit-${correctA}"]`));
    expect(
      container.querySelector(`[data-testid="sudoku-cell-${cellA}"]`)?.getAttribute('aria-label'),
    ).toContain(`草稿 ${correctA}`);

    // 6. Hint fills a correct digit and increments hint count
    click(container.querySelector('[data-testid="sudoku-tool-hint"]'));
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('1');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('distinguishes given, entered, and peer-duplicate conflict cells without leaking solution mismatch', () => {
    const { container, root, dom } = setupDom();
    const initial = createSudokuGame('easy', deterministicRng());
    const givenIdx = initial.givens.findIndex((g) => g);
    const givenRow = Math.floor(givenIdx / 9);
    const givenDigit = initial.values[givenIdx] as SudokuDigit;

    // Find an empty cell in the same row as givenIdx
    let sameRowEmpty = -1;
    for (let c = 0; c < 9; c += 1) {
      const idx = givenRow * 9 + c;
      if (initial.values[idx] === 0) {
        sameRowEmpty = idx;
        break;
      }
    }
    expect(sameRowEmpty).toBeGreaterThanOrEqual(0);

    const props = makeBaseProps({ initialState: initial });
    act(() => {
      root.render(withV2(<SudokuGame {...props} />));
    });

    // Given cell has bold weight 800 and no entered dot
    const givenValEl = container.querySelector(`[data-testid="sudoku-cell-val-${givenIdx}"]`);
    expect(givenValEl?.getAttribute('data-font-weight')).toBe('800');
    expect(container.querySelector(`[data-testid="sudoku-entered-dot-${givenIdx}"]`)).toBeNull();

    // Enter a duplicate digit in the same row -> conflict badge '!' and underline appear
    click(container.querySelector(`[data-testid="sudoku-cell-${sameRowEmpty}"]`));
    click(container.querySelector(`[data-testid="sudoku-digit-${givenDigit}"]`));
    expect(container.querySelector(`[data-testid="sudoku-conflict-badge-${sameRowEmpty}"]`)?.textContent).toBe('!');
    expect(
      container.querySelector(`[data-testid="sudoku-cell-val-${sameRowEmpty}"]`)?.getAttribute('data-text-decoration'),
    ).toBe('underline');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('requires confirmation to switch difficulty when in progress, resets timer synchronously, and supports pause/help/win', () => {
    const { container, root, dom } = setupDom();
    const initial = createSudokuGame('easy', deterministicRng());
    const emptyIdx = initial.values.findIndex((v) => v === 0);
    const withOneMove = sudokuReducer(
      sudokuReducer(initial, { type: 'selectCell', index: emptyIdx }, deterministicRng()),
      { type: 'inputDigit', digit: initial.solution[emptyIdx]! },
      deterministicRng(),
    );

    const callOrder: string[] = [];
    const props = makeBaseProps({
      initialState: withOneMove,
      onSetTimerPaused: jest.fn((p: boolean) => callOrder.push(`pause:${p}`)),
      onResetTimer: jest.fn(() => callOrder.push('resetTimer')),
      onResetSavedState: jest.fn(() => {
        callOrder.push('resetSave');
        return Promise.resolve();
      }),
    });

    act(() => {
      root.render(withV2(<SudokuGame {...props} />));
    });

    // Switch difficulty prompts confirmation
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="sudoku-diff-hard"]'));
    expect(container.querySelector('[data-testid="sudoku-diff-confirm-box"]')).not.toBeNull();

    callOrder.length = 0;
    click(container.querySelector('[data-testid="sudoku-diff-confirm-yes"]'));
    expect(callOrder.indexOf('resetTimer')).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf('resetSave')).toBeGreaterThan(callOrder.indexOf('resetTimer'));

    // Pause overlay hides board and pauses timer
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-pause-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-pause-overlay"]')).not.toBeNull();
    expect(props.onSetTimerPaused).toHaveBeenCalledWith(true);
    click(container.querySelector('[data-testid="sudoku-resume-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-pause-overlay"]')).toBeNull();

    // Help modal registers Android back handler at layer 59
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-help-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-help-modal"]')).not.toBeNull();
    expect(mockUseAndroidBack).toHaveBeenCalledWith(59, true, expect.any(Function));
    click(container.querySelector('[data-testid="sudoku-help-close-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-help-modal"]')).toBeNull();

    // Render won state -> shows victory banner and pauses timer
    const wonState: SudokuState = {
      ...initial,
      values: [...initial.solution],
      notes: new Array(81).fill(0),
      status: 'won',
    };
    act(() => {
      root.render(withV2(<SudokuGame {...props} initialState={wonState} key="won" />));
    });
    expect(container.querySelector('[data-testid="sudoku-banner-won"]')).not.toBeNull();

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('blocks toolbar actions (hint, erase, undo, notes, mode switch) while paused without mutating board or saving', () => {
    const { container, root, dom } = setupDom();
    const initial = createSudokuGame('easy', deterministicRng());
    const emptyIdx = initial.values.findIndex((v) => v === 0);
    expect(emptyIdx).toBeGreaterThanOrEqual(0);
    const correctDigit = initial.solution[emptyIdx]!;
    const onSaveState = jest.fn();
    const props = makeBaseProps({ initialState: initial, onSaveState });

    act(() => {
      root.render(withV2(<SudokuGame {...props} />));
    });

    // Make one move so undoStack has 1 entry and emptyIdx is selected with a value
    click(container.querySelector(`[data-testid="sudoku-cell-${emptyIdx}"]`));
    click(container.querySelector(`[data-testid="sudoku-digit-${correctDigit}"]`));
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${emptyIdx}"]`)?.textContent).toBe(
      String(correctDigit),
    );
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('0');

    // Pause manually
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-pause-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-pause-overlay"]')).not.toBeNull();
    onSaveState.mockClear();

    const toolbarTestIds = [
      'sudoku-tool-notes',
      'sudoku-tool-undo',
      'sudoku-tool-erase',
      'sudoku-tool-hint',
      'sudoku-digit-1',
      'sudoku-digit-2',
      'sudoku-digit-3',
      'sudoku-digit-4',
      'sudoku-digit-5',
      'sudoku-digit-6',
      'sudoku-digit-7',
      'sudoku-digit-8',
      'sudoku-digit-9',
    ];

    for (const id of toolbarTestIds) {
      const btn = container.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(true);
      expect(Number(btn?.getAttribute('data-opacity'))).toBeLessThan(1);
      click(btn);
    }

    // Board, hint count, undo count, notes mode, and save state must all remain untouched
    expect(container.querySelector(`[data-testid="sudoku-cell-val-${emptyIdx}"]`)?.textContent).toBe(
      String(correctDigit),
    );
    expect(container.querySelector('[data-testid="sudoku-tool-hint"]')?.getAttribute('aria-label')).toContain('0');
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    expect(container.querySelector('[data-testid="sudoku-mode-digitLock"]')).toBeNull();
    expect(onSaveState).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('remembers played puzzle IDs per room across lobby exit and re-entry', () => {
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
    const { container, root, dom } = setupDom();
    const roomId = 'room-sudoku-dedup-cross-lobby';

    const readBoardSnapshot = () =>
      Array.from({ length: 81 }, (_, idx) => container.querySelector(`[data-testid="sudoku-cell-val-${idx}"]`)?.textContent ?? '0').join('');

    try {
      act(() => {
        root.render(withV2(<SudokuGame {...makeBaseProps({ roomId, initialState: null })} />));
      });
      const firstBoard = readBoardSnapshot();

      // Simulate exiting to lobby (unmount) and re-entering Sudoku with a fresh puzzle in the same room
      act(() => {
        root.unmount();
      });
      const { createRoot } = require('react-dom/client');
      const root2 = createRoot(container);
      act(() => {
        root2.render(withV2(<SudokuGame {...makeBaseProps({ roomId, initialState: null })} />));
      });
      const secondBoard = readBoardSnapshot();

      expect(secondBoard).not.toBe(firstBoard);

      act(() => {
        root2.unmount();
      });
    } finally {
      randomSpy.mockRestore();
      dom.window.close();
    }
  });
});
