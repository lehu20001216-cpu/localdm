import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  createDeckCards,
  createSpiderState,
  EMPTY_COLUMN_DEAL_REASON,
  serializeSpiderState,
  type CompletedRun,
  type SpiderState,
} from '../../src/features/minigames/games/spider/core';
import {
  computeColumnMetrics,
  computeSpiderLayout,
  SPIDER_MIN_FACEDOWN_GAP,
  SPIDER_MIN_FACEUP_GAP,
  SPIDER_SCROLL_DRAG_HOLD_MS,
} from '../../src/features/minigames/games/spider/ui/layout';
import { SpiderGame } from '../../src/features/minigames/games/spider/ui/SpiderGame';
import { PALETTE } from '../../src/features/minigames/shared/palette';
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

jest.mock('react-native-svg', () => {
  const ReactMod = require('react');
  const makeSvg = (name: string) => (props: any) =>
    ReactMod.createElement('span', { 'data-svg': name }, props.children);
  return {
    __esModule: true,
    default: makeSvg('Svg'),
    Svg: makeSvg('Svg'),
    Path: makeSvg('Path'),
  };
});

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
          disabled,
          accessibilityRole: _ar,
          accessibilityLabel,
          accessibilityState,
          contentContainerStyle: _ccs,
          showsVerticalScrollIndicator: _sv,
          scrollEnabled: _se,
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
            'data-bg': flat.backgroundColor ? String(flat.backgroundColor) : undefined,
            'data-opacity': flat.opacity !== undefined ? String(flat.opacity) : undefined,
            disabled: tag === 'button' ? Boolean(disabled) : undefined,
            onClick: disabled ? undefined : onPress,
            onMouseDown: disabled ? undefined : onPressIn,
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
    PanResponder: {
      create: () => ({ panHandlers: {} }),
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

function buildControlledSpiderState(): SpiderState {
  // 1-suit deck: cards 0..103 where card.rank = (id % 13) + 1
  const cards = createDeckCards(1);
  // Put a 5 (id=4) in col 0, a 6 (id=5) in col 1, another 6 (id=18) in col 2 (two legal targets for col 0!)
  // Leave col 9 EMPTY so dealing is blocked with EMPTY_COLUMN_DEAL_REASON.
  const used = new Set<number>([4, 5, 18]);
  const remaining: number[] = [];
  for (let id = 0; id < 104; id += 1) {
    if (!used.has(id)) remaining.push(id);
  }
  const stock = remaining.slice(0, 50);
  const rest = remaining.slice(50); // 51 cards
  const columns: number[][] = [
    [4],
    [5],
    [18],
    rest.slice(0, 9),
    rest.slice(9, 18),
    rest.slice(18, 27),
    rest.slice(27, 36),
    rest.slice(36, 44),
    rest.slice(44, 51),
    [],
  ];
  const faceUp = new Array<boolean>(104).fill(false);
  for (const col of columns) {
    if (col.length > 0) {
      faceUp[col[col.length - 1]!] = true;
    }
  }
  return {
    suitMode: 1,
    cards,
    faceUp,
    initialDeck: Array.from({ length: 104 }, (_, i) => i),
    columns,
    stock,
    completed: [],
    moves: 0,
    status: 'playing',
    undoStack: [],
    lastNotice: null,
  };
}

describe('SpiderGame UI & long-column layout', () => {
  beforeEach(() => {
    mockUseAndroidBack.mockClear();
    mockWindowDimensions.width = 1194;
    mockWindowDimensions.height = 834;
  });

  it('compresses face-down gap to 6pt first, then face-up gap to 22pt, then enables scroll + 200ms drag hold', () => {
    // 5 face-down + 15 face-up cards in tight vertical space -> hits both minimums and overflows
    const tight = computeColumnMetrics(5, 15, 110, 320);
    expect(tight.faceDownGap).toBe(SPIDER_MIN_FACEDOWN_GAP);
    expect(tight.faceUpGap).toBe(SPIDER_MIN_FACEUP_GAP);
    expect(tight.overflows).toBe(true);

    const longCol = Array.from({ length: 24 }, (_, i) => i);
    const faceUp = new Array<boolean>(104).fill(true);
    for (let i = 0; i < 6; i += 1) faceUp[i] = false;
    const layout = computeSpiderLayout({
      viewportWidth: 1024,
      viewportHeight: 600,
      columns: [longCol, [], [], [], [], [], [], [], [], []],
      faceUp,
    });
    expect(layout.needsVerticalScroll).toBe(true);
    expect(layout.dragHoldMs).toBe(SPIDER_SCROLL_DRAG_HOLD_MS);
  });

  it('blocks deal with explicit notice when an empty column exists, supports multi-target smart tap, hint cycling, undo, and suit confirmation', () => {
    const { container, root, dom } = setupDom();
    const controlled = buildControlledSpiderState();
    const onSaveState = jest.fn();

    act(() => {
      root.render(withV2(
        <SpiderGame
          roomId="room-spider"
          paused={false}
          elapsedMs={5000}
          initialState={serializeSpiderState(controlled)}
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

    // 翻开的牌是暖白，不是纯白
    expect(PALETTE.spiderCardFaceBg.toUpperCase()).not.toBe('#FFFFFF');
    const card0 = container.querySelector('[data-testid="spider-card-0-0"]');
    expect(card0?.getAttribute('data-bg')).toBe(PALETTE.spiderCardFaceBg);

    // Clicking deal when col 9 is empty displays explicit notice
    click(container.querySelector('[data-testid="spider-deal-btn"]'));
    expect(container.querySelector('[data-testid="spider-notice-bar"]')?.textContent).toContain(
      EMPTY_COLUMN_DEAL_REASON,
    );

    // Smart tap on col 0 (rank 5): multiple legal targets (col 1 rank 6, col 2 rank 6, col 9 empty)
    // Must highlight targets and NOT auto-move
    click(card0);
    expect(container.querySelector('[data-testid="spider-moves-count"]')?.textContent).toContain('0');
    expect(container.querySelector('[data-testid="spider-notice-bar"]')?.textContent).toContain('合法落点');

    // Click target col 1 top card to confirm drop -> moves becomes 1
    click(container.querySelector('[data-testid="spider-card-1-0"]'));
    expect(container.querySelector('[data-testid="spider-moves-count"]')?.textContent).toContain('1');
    expect(onSaveState).toHaveBeenCalled();

    // Undo restores moves back to 0
    click(container.querySelector('[data-testid="spider-undo-btn"]'));
    expect(container.querySelector('[data-testid="spider-moves-count"]')?.textContent).toContain('0');

    // Hint button highlights a recommendation
    click(container.querySelector('[data-testid="spider-hint-btn"]'));
    expect(container.querySelector('[data-testid="spider-notice-bar"]')?.textContent).toContain('提示');

    // Switching suit mode when moves > 0 prompts confirmation
    click(container.querySelector('[data-testid="spider-card-0-0"]'));
    click(container.querySelector('[data-testid="spider-card-1-0"]'));
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="spider-suit-mode-2"]'));
    expect(container.querySelector('[data-testid="spider-confirm-box"]')).not.toBeNull();
    click(container.querySelector('[data-testid="spider-confirm-yes"]'));
    expect(container.querySelector('[data-testid="spider-confirm-box"]')).toBeNull();

    // Pause & Help modal (useAndroidBack layer 59)
    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-pause-btn"]'));
    expect(container.querySelector('[data-testid="spider-pause-overlay"]')).not.toBeNull();
    for (const id of ['spider-deal-btn', 'spider-undo-btn', 'spider-hint-btn']) {
      const btn = container.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
      expect(btn?.disabled).toBe(true);
      expect(Number(btn?.getAttribute('data-opacity'))).toBeLessThan(1);
    }
    click(container.querySelector('[data-testid="spider-resume-btn"]'));

    click(container.querySelector('[data-testid="minigame-header-more-btn"]'));
    click(container.querySelector('[data-testid="minigame-header-help-btn"]'));
    expect(container.querySelector('[data-testid="spider-help-modal"]')).not.toBeNull();
    expect(mockUseAndroidBack).toHaveBeenCalledWith(59, true, expect.any(Function));

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('renders victory banner when all 8 runs are completed', () => {
    const { container, root, dom } = setupDom();
    const base = createSpiderState(1, () => 0.5);
    const completed: CompletedRun[] = [];
    for (let r = 0; r < 8; r += 1) {
      const runIds: number[] = [];
      for (let rank = 13; rank >= 1; rank -= 1) {
        runIds.push(r * 13 + (rank - 1));
      }
      completed.push({ suit: 'spades', cardIds: runIds });
    }
    const wonState: SpiderState = {
      ...base,
      faceUp: new Array<boolean>(104).fill(true),
      columns: Array.from({ length: 10 }, () => []),
      stock: [],
      completed,
      moves: 42,
      status: 'won',
      undoStack: [],
    };
    const onSetTimerPaused = jest.fn();

    act(() => {
      root.render(withV2(
        <SpiderGame
          roomId="room-spider-win"
          paused={false}
          elapsedMs={90_000}
          initialState={serializeSpiderState(wonState)}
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

    expect(container.querySelector('[data-testid="spider-banner-won"]')).not.toBeNull();
    expect(onSetTimerPaused).toHaveBeenCalledWith(true);

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });
});
