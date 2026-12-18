import {
  COLUMN_COUNT,
  COMPLETED_RUNS_TO_WIN,
  DEAL_SIZE,
  EMPTY_COLUMN_DEAL_REASON,
  INITIAL_STOCK_CARDS,
  INITIAL_TABLEAU_CARDS,
  LONG_COLUMN_COUNT,
  LONG_COLUMN_INITIAL_CARDS,
  MAX_UNDO_STEPS,
  RUN_LENGTH,
  SHORT_COLUMN_INITIAL_CARDS,
  TOTAL_CARDS,
  canDeal,
  canDropOn,
  canPickUp,
  canUndo,
  collectAllCardIds,
  createDeckCards,
  createSpiderState,
  dealFromStock,
  deserializeSpiderState,
  expectedSuitCounts,
  findLegalTargets,
  getHints,
  hasValid104CardPartition,
  moveCards,
  replaySpiderState,
  resolveSmartTap,
  serializeSpiderState,
  spiderReducer,
  undoSpiderState,
  validateCardIds104,
  verifySuitDistribution,
  type CompletedRun,
  type Rng,
  type SpiderCard,
  type SpiderState,
  type Suit,
  type SuitMode,
} from '../../src/features/minigames/games/spider/core';

function createSeededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertBoardInvariants(state: SpiderState): void {
  expect(state.cards).toHaveLength(TOTAL_CARDS);
  expect(state.faceUp).toHaveLength(TOTAL_CARDS);
  expect(state.columns).toHaveLength(COLUMN_COUNT);
  expect(state.undoStack.length).toBeLessThanOrEqual(MAX_UNDO_STEPS);
  expect(state.stock.length % DEAL_SIZE).toBe(0);
  expect(state.stock.length).toBeLessThanOrEqual(INITIAL_STOCK_CARDS);

  const allIds = collectAllCardIds(state.columns, state.stock, state.completed);
  expect(allIds).toHaveLength(TOTAL_CARDS);
  expect(validateCardIds104(allIds)).toBe(true);
  expect(hasValid104CardPartition(state)).toBe(true);

  for (const col of state.columns) {
    if (col.length > 0) {
      let seenFaceUp = false;
      for (const cardId of col) {
        if (state.faceUp[cardId] === true) {
          seenFaceUp = true;
        } else {
          expect(seenFaceUp).toBe(false);
        }
      }
      const topId = col[col.length - 1];
      expect(topId).toBeDefined();
      if (topId !== undefined) {
        expect(state.faceUp[topId]).toBe(true);
      }
    }
  }
  for (const stockId of state.stock) {
    expect(state.faceUp[stockId]).toBe(false);
  }
  for (const run of state.completed) {
    for (const cardId of run.cardIds) {
      expect(state.faceUp[cardId]).toBe(true);
    }
  }
}

/**
 * Helper to build a valid custom 104-card SpiderState from explicit column specs and completed runs.
 * Any remaining cards not placed into columns or completed runs are placed in stock (padded/sized as multiples of 10).
 */
function buildCustomState(params: {
  suitMode: SuitMode;
  columns: { cardId: number; faceUp: boolean }[][];
  completed?: CompletedRun[];
  stockCount?: number;
}): SpiderState {
  const cards = createDeckCards(params.suitMode);
  const used = new Set<number>();
  const faceUp = new Array<boolean>(TOTAL_CARDS).fill(false);

  const columns: number[][] = Array.from({ length: COLUMN_COUNT }, () => []);
  params.columns.forEach((colSpec, colIdx) => {
    const col = columns[colIdx];
    if (!col) return;
    for (const item of colSpec) {
      if (used.has(item.cardId)) {
        throw new Error(`Duplicate cardId ${item.cardId} in test setup`);
      }
      used.add(item.cardId);
      col.push(item.cardId);
      faceUp[item.cardId] = item.faceUp;
    }
  });

  const completed: CompletedRun[] = (params.completed ?? []).map((run) => {
    for (const id of run.cardIds) {
      if (used.has(id)) {
        throw new Error(`Duplicate cardId ${id} in completed run setup`);
      }
      used.add(id);
      faceUp[id] = true;
    }
    return { suit: run.suit, cardIds: [...run.cardIds] };
  });

  const remaining: number[] = [];
  for (let id = 0; id < TOTAL_CARDS; id += 1) {
    if (!used.has(id)) {
      remaining.push(id);
    }
  }

  const desiredStockCount = params.stockCount ?? Math.floor(remaining.length / DEAL_SIZE) * DEAL_SIZE;
  const stock = remaining.slice(0, desiredStockCount);
  const overflow = remaining.slice(desiredStockCount);

  // Place any leftover cards face-down at the bottom of column 9 (or first non-empty/specified col)
  // while keeping the existing top card face-up.
  const dumpCol = columns[COLUMN_COUNT - 1];
  if (dumpCol && overflow.length > 0) {
    dumpCol.unshift(...overflow);
  }

  const initialDeck = Array.from({ length: TOTAL_CARDS }, (_, i) => i);
  const status = completed.length >= COMPLETED_RUNS_TO_WIN ? 'won' : 'playing';

  const state: SpiderState = {
    suitMode: params.suitMode,
    cards,
    faceUp,
    initialDeck,
    columns,
    stock,
    completed,
    moves: 0,
    status,
    undoStack: [],
    lastNotice: null,
  };

  if (!hasValid104CardPartition(state)) {
    throw new Error('Test helper produced invalid 104-card partition');
  }
  return state;
}

function findCardId(
  cards: readonly SpiderCard[],
  suit: Suit,
  rank: number,
  occurrence = 0,
): number {
  let seen = 0;
  for (const card of cards) {
    if (card.suit === suit && card.rank === rank) {
      if (seen === occurrence) {
        return card.id;
      }
      seen += 1;
    }
  }
  throw new Error(`Card not found: suit=${suit}, rank=${rank}, occurrence=${occurrence}`);
}

describe('Spider Solitaire pure logic core', () => {
  describe('Suit modes (1 / 2 / 4) and initial 54+50 layout', () => {
    it.each<SuitMode>([1, 2, 4])(
      'creates exact 104-card suit distribution and 54+50 layout for %i-suit mode',
      (suitMode) => {
        const rng = createSeededRng(1000 + suitMode);
        const state = createSpiderState(suitMode, rng);

        expect(state.suitMode).toBe(suitMode);
        expect(verifySuitDistribution(state.cards, suitMode)).toBe(true);
        assertBoardInvariants(state);

        // Verify exact suit counts
        const counts: Record<Suit, number> = { spades: 0, hearts: 0, clubs: 0, diamonds: 0 };
        for (const card of state.cards) {
          counts[card.suit] += 1;
        }
        expect(counts).toEqual(expectedSuitCounts(suitMode));

        // Verify 10 columns: first 4 have 6 cards, last 6 have 5 cards (total 54)
        let tableauTotal = 0;
        let faceUpCount = 0;
        state.columns.forEach((col, colIndex) => {
          const expectedLen =
            colIndex < LONG_COLUMN_COUNT ? LONG_COLUMN_INITIAL_CARDS : SHORT_COLUMN_INITIAL_CARDS;
          expect(col).toHaveLength(expectedLen);
          tableauTotal += col.length;

          col.forEach((cardId, idx) => {
            const isTop = idx === col.length - 1;
            expect(state.faceUp[cardId]).toBe(isTop);
            if (state.faceUp[cardId]) {
              faceUpCount += 1;
            }
          });
        });

        expect(tableauTotal).toBe(INITIAL_TABLEAU_CARDS);
        expect(faceUpCount).toBe(COLUMN_COUNT);
        expect(state.stock).toHaveLength(INITIAL_STOCK_CARDS);

        // All stock cards start face down
        for (const stockId of state.stock) {
          expect(state.faceUp[stockId]).toBe(false);
        }
      },
    );

    it('defaults to 1-suit mode when suitMode is omitted', () => {
      const state = createSpiderState(undefined, createSeededRng(42));
      expect(state.suitMode).toBe(1);
      expect(verifySuitDistribution(state.cards, 1)).toBe(true);
    });
  });

  describe('10,000+ step randomized invariant stress test', () => {
    it('maintains strict 104-card 0..103 partition across 10,500 random operations', () => {
      const rng = createSeededRng(20261218);
      const modes: SuitMode[] = [1, 2, 4];
      const totalSteps = 10_500;
      const stepsPerMode = totalSteps / modes.length;

      let executedSteps = 0;
      let moveCount = 0;
      let dealCount = 0;
      let undoCount = 0;
      let replayCount = 0;

      for (const mode of modes) {
        let state = createSpiderState(mode, rng);
        assertBoardInvariants(state);

        for (let step = 0; step < stepsPerMode; step += 1) {
          const roll = rng();

          if (roll < 0.02) {
            state = spiderReducer(state, { type: 'REPLAY' }, rng);
            replayCount += 1;
          } else if (roll < 0.14 && canUndo(state)) {
            state = spiderReducer(state, { type: 'UNDO' }, rng);
            undoCount += 1;
          } else if (roll < 0.24 && canDeal(state).ok) {
            const dealt = dealFromStock(state);
            expect(dealt.ok).toBe(true);
            state = dealt.state;
            dealCount += 1;
          } else {
            // Collect all legal moves
            const legalMoves: { fromCol: number; cardIndex: number; toCol: number }[] = [];
            for (let fromCol = 0; fromCol < COLUMN_COUNT; fromCol += 1) {
              const col = state.columns[fromCol];
              if (!col) continue;
              for (let cardIndex = 0; cardIndex < col.length; cardIndex += 1) {
                if (!canPickUp(state, fromCol, cardIndex)) continue;
                const targets = findLegalTargets(state, fromCol, cardIndex);
                for (const toCol of targets) {
                  legalMoves.push({ fromCol, cardIndex, toCol });
                }
              }
            }

            if (legalMoves.length > 0) {
              const chosen = legalMoves[Math.floor(rng() * legalMoves.length)];
              if (chosen) {
                const res = moveCards(state, chosen.fromCol, chosen.cardIndex, chosen.toCol);
                expect(res.ok).toBe(true);
                state = res.state;
                moveCount += 1;
              }
            } else if (canDeal(state).ok) {
              const dealt = dealFromStock(state);
              expect(dealt.ok).toBe(true);
              state = dealt.state;
              dealCount += 1;
            } else if (canUndo(state)) {
              state = undoSpiderState(state);
              undoCount += 1;
            } else {
              state = createSpiderState(mode, rng);
              replayCount += 1;
            }
          }

          // Check 104-card partition & invariants on EVERY SINGLE STEP
          const allIds = collectAllCardIds(state.columns, state.stock, state.completed);
          expect(allIds).toHaveLength(TOTAL_CARDS);
          expect(validateCardIds104(allIds)).toBe(true);
          expect(state.faceUp).toHaveLength(TOTAL_CARDS);
          expect(state.undoStack.length).toBeLessThanOrEqual(MAX_UNDO_STEPS);

          for (let colIdx = 0; colIdx < state.columns.length; colIdx += 1) {
            const col = state.columns[colIdx];
            if (!col || col.length === 0) continue;
            let seenFaceUp = false;
            for (let cardIdx = 0; cardIdx < col.length; cardIdx += 1) {
              const id = col[cardIdx];
              if (id === undefined || (seenFaceUp && state.faceUp[id] !== true)) {
                throw new Error(
                  `Face-down card above face-up card in col ${colIdx} at index ${cardIdx}`,
                );
              }
              if (state.faceUp[id] === true) {
                seenFaceUp = true;
              }
            }
            const topId = col[col.length - 1];
            if (topId === undefined || state.faceUp[topId] !== true) {
              throw new Error(`Top card of non-empty col ${colIdx} is not face up`);
            }
          }

          executedSteps += 1;
        }
      }

      expect(executedSteps).toBe(totalSteps);
      expect(moveCount).toBeGreaterThan(5000);
      expect(dealCount).toBeGreaterThan(50);
      expect(undoCount).toBeGreaterThan(200);
      expect(replayCount).toBeGreaterThan(50);
    });
  });

  describe('Undo cap (80 steps) and exact state restoration', () => {
    it('caps undo stack at 80 steps even after 100 actions', () => {
      const cards = createDeckCards(1);
      const c7 = findCardId(cards, 'spades', 7, 0);
      const c8a = findCardId(cards, 'spades', 8, 0);
      const c8b = findCardId(cards, 'spades', 8, 1);

      let state = buildCustomState({
        suitMode: 1,
        columns: [
          [{ cardId: c8a, faceUp: true }, { cardId: c7, faceUp: true }],
          [{ cardId: c8b, faceUp: true }],
        ],
        stockCount: 50,
      });

      for (let i = 0; i < 100; i += 1) {
        const fromCol = i % 2 === 0 ? 0 : 1;
        const toCol = i % 2 === 0 ? 1 : 0;
        const fromColumn = state.columns[fromCol];
        expect(fromColumn).toBeDefined();
        const cardIndex = (fromColumn?.length ?? 1) - 1;
        const res = moveCards(state, fromCol, cardIndex, toCol);
        expect(res.ok).toBe(true);
        state = res.state;
        expect(state.undoStack.length).toBeLessThanOrEqual(MAX_UNDO_STEPS);
      }

      expect(state.moves).toBe(100);
      expect(state.undoStack).toHaveLength(MAX_UNDO_STEPS);

      let undone = 0;
      while (canUndo(state)) {
        state = undoSpiderState(state);
        undone += 1;
      }
      expect(undone).toBe(MAX_UNDO_STEPS);
      expect(state.moves).toBe(20);
      expect(canUndo(state)).toBe(false);
    });

    it('restores exact initial state including every faceUp flag after <= 80 mixed operations (moves, flips, deals, auto-complete)', () => {
      const cards = createDeckCards(1);
      // Build a column with K..2 of spades on top of a face-down card, and an Ace of spades in col 1
      const hiddenUnderRun = findCardId(cards, 'spades', 5, 1);
      const hiddenUnderAce = findCardId(cards, 'spades', 9, 1);
      const col0: { cardId: number; faceUp: boolean }[] = [
        { cardId: hiddenUnderRun, faceUp: false },
      ];
      for (let rank = 13; rank >= 2; rank -= 1) {
        col0.push({ cardId: findCardId(cards, 'spades', rank, 0), faceUp: true });
      }
      const ace0 = findCardId(cards, 'spades', 1, 0);

      // Ensure all 10 columns are non-empty so dealing also works
      const fillerCols: { cardId: number; faceUp: boolean }[][] = [];
      for (let c = 2; c < COLUMN_COUNT; c += 1) {
        fillerCols.push([{ cardId: findCardId(cards, 'spades', ((c % 12) + 2), 2), faceUp: true }]);
      }

      const initialState = buildCustomState({
        suitMode: 1,
        columns: [
          col0,
          [{ cardId: hiddenUnderAce, faceUp: false }, { cardId: ace0, faceUp: true }],
          ...fillerCols,
        ],
        stockCount: 50,
      });

      // Step 1: Move Ace onto K..2 -> triggers auto-complete + flips hiddenUnderAce AND hiddenUnderRun
      const firstMove = moveCards(initialState, 1, 1, 0);
      expect(firstMove.ok).toBe(true);
      if (firstMove.ok) {
        expect(firstMove.flippedCardId).toBe(hiddenUnderAce);
        expect(firstMove.flippedCardIds).toEqual([hiddenUnderAce, hiddenUnderRun]);
      }
      let state = firstMove.state;
      expect(state.completed).toHaveLength(1);
      expect(state.faceUp[hiddenUnderAce]).toBe(true);
      expect(state.faceUp[hiddenUnderRun]).toBe(true);

      // Step 2: Deal a row of 10 cards from stock
      const dealRes = dealFromStock(state);
      expect(dealRes.ok).toBe(true);
      state = dealRes.state;
      expect(state.stock).toHaveLength(40);

      // Step 3..25: Perform additional legal moves (up to <= 80 total actions)
      for (let i = 0; i < 20; i += 1) {
        const hints = getHints(state);
        const moveHint = hints.find((h) => h.kind === 'move');
        if (moveHint && moveHint.kind === 'move') {
          const moved = moveCards(state, moveHint.fromCol, moveHint.cardIndex, moveHint.toCol);
          if (moved.ok) {
            state = moved.state;
          }
        }
      }

      expect(state.undoStack.length).toBeLessThanOrEqual(MAX_UNDO_STEPS);
      expect(state.moves).toBeGreaterThanOrEqual(2);

      // Undo everything back to the start
      while (canUndo(state)) {
        state = undoSpiderState(state);
      }

      expect(state.columns).toEqual(initialState.columns);
      expect(state.stock).toEqual(initialState.stock);
      expect(state.completed).toEqual(initialState.completed);
      expect(state.faceUp).toEqual(initialState.faceUp);
      expect(state.moves).toBe(initialState.moves);
      expect(state.status).toBe(initialState.status);
    });
  });

  describe('Dealing rules, auto-complete, victory, and replay', () => {
    it('forbids dealing when any column is empty and returns an explicit reason', () => {
      const cards = createDeckCards(1);
      const state = buildCustomState({
        suitMode: 1,
        columns: [
          [{ cardId: findCardId(cards, 'spades', 10, 0), faceUp: true }],
          [], // empty column!
          [{ cardId: findCardId(cards, 'spades', 9, 0), faceUp: true }],
        ],
        stockCount: 50,
      });

      const validation = canDeal(state);
      expect(validation.ok).toBe(false);
      if (!validation.ok) {
        expect(validation.code).toBe('EMPTY_COLUMN');
        expect(validation.reason).toBe(EMPTY_COLUMN_DEAL_REASON);
      }

      const dealRes = dealFromStock(state);
      expect(dealRes.ok).toBe(false);
      if (!dealRes.ok) {
        expect(dealRes.code).toBe('EMPTY_COLUMN');
        expect(dealRes.reason).toBe(EMPTY_COLUMN_DEAL_REASON);
        expect(dealRes.state.stock).toEqual(state.stock);
        expect(dealRes.state.columns).toEqual(state.columns);
        expect(dealRes.state.moves).toBe(0);
        expect(dealRes.state.lastNotice).toBe(EMPTY_COLUMN_DEAL_REASON);
      }

      const reduced = spiderReducer(state, { type: 'DEAL' });
      expect(reduced.lastNotice).toBe(EMPTY_COLUMN_DEAL_REASON);
      expect(reduced.stock).toEqual(state.stock);
    });

    it('auto-collects same-suit K-to-A run on deal and flips newly exposed face-down card', () => {
      const cards = createDeckCards(1);
      const hidden = findCardId(cards, 'spades', 4, 2);
      const col0: { cardId: number; faceUp: boolean }[] = [{ cardId: hidden, faceUp: false }];
      for (let rank = 13; rank >= 2; rank -= 1) {
        col0.push({ cardId: findCardId(cards, 'spades', rank, 0), faceUp: true });
      }
      const ace0 = findCardId(cards, 'spades', 1, 0);

      // Put 1 face-up card in columns 1..9 so dealing is allowed, and ensure ace0 is stock[0]
      const otherCols: { cardId: number; faceUp: boolean }[][] = [];
      for (let c = 1; c < COLUMN_COUNT; c += 1) {
        otherCols.push([{ cardId: findCardId(cards, 'spades', c + 1, 3), faceUp: true }]);
      }

      const base = buildCustomState({
        suitMode: 1,
        columns: [col0, ...otherCols],
        stockCount: 50,
      });

      // Ensure ace0 is at index 0 of stock (so it deals onto column 0)
      const aceIdx = base.stock.indexOf(ace0);
      expect(aceIdx).toBeGreaterThanOrEqual(0);
      const reorderedStock = [...base.stock];
      const firstStock = reorderedStock[0];
      if (firstStock !== undefined) {
        reorderedStock[0] = ace0;
        reorderedStock[aceIdx] = firstStock;
      }
      const readyState: SpiderState = { ...base, stock: reorderedStock };

      const dealRes = dealFromStock(readyState);
      expect(dealRes.ok).toBe(true);
      if (dealRes.ok) {
        expect(dealRes.completedRuns).toHaveLength(1);
        expect(dealRes.completedRuns[0]?.cardIds).toHaveLength(RUN_LENGTH);
        expect(dealRes.state.completed).toHaveLength(1);
        expect(dealRes.state.faceUp[hidden]).toBe(true);
        assertBoardInvariants(dealRes.state);
      }
    });

    it('detects victory when 8 runs are completed and allows undoing out of won state', () => {
      const cards = createDeckCards(1);
      const completed7: CompletedRun[] = [];
      for (let deckIdx = 0; deckIdx < 7; deckIdx += 1) {
        const runIds: number[] = [];
        for (let rank = 13; rank >= 1; rank -= 1) {
          runIds.push(findCardId(cards, 'spades', rank, deckIdx));
        }
        completed7.push({ suit: 'spades', cardIds: runIds });
      }

      // 8th run split across col 0 (K..2) and col 1 (A)
      const col0: { cardId: number; faceUp: boolean }[] = [];
      for (let rank = 13; rank >= 2; rank -= 1) {
        col0.push({ cardId: findCardId(cards, 'spades', rank, 7), faceUp: true });
      }
      const col1 = [{ cardId: findCardId(cards, 'spades', 1, 7), faceUp: true }];

      const preWinState = buildCustomState({
        suitMode: 1,
        columns: [col0, col1],
        completed: completed7,
        stockCount: 0,
      });

      expect(preWinState.status).toBe('playing');
      const winMove = moveCards(preWinState, 1, 0, 0);
      expect(winMove.ok).toBe(true);
      if (winMove.ok) {
        expect(winMove.completedRuns).toHaveLength(1);
        expect(winMove.state.completed).toHaveLength(COMPLETED_RUNS_TO_WIN);
        expect(winMove.state.status).toBe('won');
        assertBoardInvariants(winMove.state);

        // No further moves or hints once won
        expect(getHints(winMove.state)).toEqual([]);
        expect(canDeal(winMove.state).ok).toBe(false);

        // Undo restores playing status and 7 completed runs
        const undone = undoSpiderState(winMove.state);
        expect(undone.status).toBe('playing');
        expect(undone.completed).toHaveLength(7);
      }
    });

    it('replays the exact same initial deck on REPLAY and deals a new deck on NEW_GAME', () => {
      const initial = createSpiderState(2, createSeededRng(12345));
      const dealt = dealFromStock(initial).state;
      expect(dealt.moves).toBe(1);
      expect(dealt.stock).toHaveLength(40);

      const replayed = replaySpiderState(dealt);
      expect(replayed.initialDeck).toEqual(initial.initialDeck);
      expect(replayed.columns).toEqual(initial.columns);
      expect(replayed.stock).toEqual(initial.stock);
      expect(replayed.faceUp).toEqual(initial.faceUp);
      expect(replayed.moves).toBe(0);
      expect(replayed.undoStack).toHaveLength(0);

      const fresh = spiderReducer(dealt, { type: 'NEW_GAME', suitMode: 4 }, createSeededRng(99999));
      expect(fresh.suitMode).toBe(4);
      expect(fresh.initialDeck).not.toEqual(initial.initialDeck);
      expect(verifySuitDistribution(fresh.cards, 4)).toBe(true);
    });
  });

  describe('Smart tap (findLegalTargets / resolveSmartTap) and hints (getHints)', () => {
    it('moves immediately on single legal target and returns candidates on multiple legal targets', () => {
      const cards = createDeckCards(2);
      // Single target scenario: col 0 has 6S, col 1 has 7S, all other cols have non-matching cards (e.g. 2S..13S)
      const fillers: { cardId: number; faceUp: boolean }[][] = [
        [{ cardId: findCardId(cards, 'spades', 6, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 7, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 2, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 3, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 4, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 5, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 9, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 10, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 11, 0), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 12, 0), faceUp: true }],
      ];

      const singleTargetState = buildCustomState({
        suitMode: 2,
        columns: fillers,
        stockCount: 50,
      });

      expect(findLegalTargets(singleTargetState, 0, 0)).toEqual([1]);
      const singleTap = resolveSmartTap(singleTargetState, 0, 0);
      expect(singleTap.kind).toBe('move');
      if (singleTap.kind === 'move') {
        expect(singleTap.targetCol).toBe(1);
        expect(singleTap.nextState.columns[1]).toHaveLength(2);
        expect(singleTap.nextState.moves).toBe(1);
      }

      // Multiple targets scenario: col 2 also has 7H -> both col 1 (7S) and col 2 (7H) are legal
      const multiFillers = fillers.map((col, idx) =>
        idx === 2 ? [{ cardId: findCardId(cards, 'hearts', 7, 0), faceUp: true }] : col,
      );
      const multiTargetState = buildCustomState({
        suitMode: 2,
        columns: multiFillers,
        stockCount: 50,
      });

      expect(findLegalTargets(multiTargetState, 0, 0)).toEqual([1, 2]);
      const multiTap = resolveSmartTap(multiTargetState, 0, 0);
      expect(multiTap).toEqual({ kind: 'choose', targets: [1, 2] });
    });

    it('prioritizes revealing face-down cards and matching same suit over other moves, and filters meaningless lateral shuffles', () => {
      const cards = createDeckCards(2);
      // Col 0: face-down 2H + face-up 6S (moving 6S reveals face-down AND matches 7S on col 1)
      // Col 1: 7S
      // Col 2: 7H (different suit target)
      // Col 3: 8H + 7S (already on different-suit 8H -> moving 7S to 8H on col 4 is a meaningless lateral shuffle!)
      // Col 4: 8H
      // Col 5..9: non-interacting cards (K)
      const state = buildCustomState({
        suitMode: 2,
        columns: [
          [
            { cardId: findCardId(cards, 'hearts', 2, 0), faceUp: false },
            { cardId: findCardId(cards, 'spades', 6, 0), faceUp: true },
          ],
          [{ cardId: findCardId(cards, 'spades', 7, 0), faceUp: true }],
          [{ cardId: findCardId(cards, 'hearts', 7, 0), faceUp: true }],
          [
            { cardId: findCardId(cards, 'hearts', 8, 0), faceUp: true },
            { cardId: findCardId(cards, 'spades', 7, 1), faceUp: true },
          ],
          [{ cardId: findCardId(cards, 'hearts', 8, 1), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 13, 0), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 13, 1), faceUp: true }],
          [{ cardId: findCardId(cards, 'hearts', 13, 0), faceUp: true }],
          [{ cardId: findCardId(cards, 'hearts', 13, 1), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 13, 2), faceUp: true }],
        ],
        stockCount: 50,
      });

      const hints = getHints(state);
      expect(hints.length).toBeGreaterThan(0);

      // Top hint must be moving 6S from col 0 to 7S on col 1 (reveals face-down + same suit)
      const top = hints[0];
      expect(top?.kind).toBe('move');
      if (top && top.kind === 'move') {
        expect(top.fromCol).toBe(0);
        expect(top.cardIndex).toBe(1);
        expect(top.toCol).toBe(1);
        expect(top.revealsFaceDown).toBe(true);
        expect(top.matchesSameSuit).toBe(true);
      }

      // Meaningless lateral shuffle (col 3 index 1: 7S on 8H -> col 4: 8H) must NOT appear in hints
      const lateralShuffle = hints.find(
        (h) => h.kind === 'move' && h.fromCol === 3 && h.cardIndex === 1 && h.toCol === 4,
      );
      expect(lateralShuffle).toBeUndefined();
    });

    it('returns a deal hint when no productive move exists and dealing is allowed', () => {
      const cards = createDeckCards(1);
      // All 10 columns have a single face-up Ace or King (no pair has rank diff 1)
      const ranks = [1, 1, 1, 1, 13, 13, 13, 13, 5, 5];
      const cols = ranks.map((rank, i) => [
        { cardId: findCardId(cards, 'spades', rank, i % 4), faceUp: true },
      ]);
      const state = buildCustomState({
        suitMode: 1,
        columns: cols,
        stockCount: 50,
      });

      const hints = getHints(state);
      expect(hints).toHaveLength(1);
      expect(hints[0]?.kind).toBe('deal');
    });

    it('keeps run-completing move at highest priority even when splitting a same-suit run', () => {
      const cards = createDeckCards(1);
      // Col 0: spades K..9 (all face up)
      const col0: { cardId: number; faceUp: boolean }[] = [];
      for (let rank = 13; rank >= 9; rank -= 1) {
        col0.push({ cardId: findCardId(cards, 'spades', rank, 0), faceUp: true });
      }
      // Col 1: spades 9 (occurrence 1) + spades 8..A (occurrence 0), all face up
      // Moving spades 8..A onto col 0 splits the same-suit run 9..A on col 1,
      // but directly completes a full K..A run on col 0.
      const col1: { cardId: number; faceUp: boolean }[] = [
        { cardId: findCardId(cards, 'spades', 9, 1), faceUp: true },
      ];
      for (let rank = 8; rank >= 1; rank -= 1) {
        col1.push({ cardId: findCardId(cards, 'spades', rank, 0), faceUp: true });
      }
      // Col 2..9: non-interacting Aces/Kings so no other productive move exists and dealing is allowed
      const fillers: { cardId: number; faceUp: boolean }[][] = [
        [{ cardId: findCardId(cards, 'spades', 1, 1), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 1, 2), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 1, 3), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 1, 4), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 13, 1), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 13, 2), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 13, 3), faceUp: true }],
        [{ cardId: findCardId(cards, 'spades', 13, 4), faceUp: true }],
      ];

      const state = buildCustomState({
        suitMode: 1,
        columns: [col0, col1, ...fillers],
        stockCount: 50,
      });

      const hints = getHints(state);
      expect(hints.length).toBeGreaterThan(0);
      const top = hints[0];
      expect(top?.kind).toBe('move');
      if (top && top.kind === 'move') {
        expect(top.fromCol).toBe(1);
        expect(top.cardIndex).toBe(1);
        expect(top.toCol).toBe(0);
        expect(top.completesRun).toBe(true);
        expect(top.matchesSameSuit).toBe(true);

        const moveRes = moveCards(state, top.fromCol, top.cardIndex, top.toCol);
        expect(moveRes.ok).toBe(true);
        if (moveRes.ok) {
          expect(moveRes.completedRuns).toHaveLength(1);
          expect(moveRes.state.completed).toHaveLength(1);
        }
      }
    });
  });

  describe('Serialization round-trip and corrupted save rejection', () => {
    it('round-trips full state including undoStack and faceUp flags via JSON', () => {
      let state = createSpiderState(4, createSeededRng(314159));
      state = dealFromStock(state).state;
      const hints = getHints(state);
      const firstMove = hints.find((h) => h.kind === 'move');
      if (firstMove && firstMove.kind === 'move') {
        state = moveCards(state, firstMove.fromCol, firstMove.cardIndex, firstMove.toCol).state;
      }

      const serialized = serializeSpiderState(state);
      const parsed: unknown = JSON.parse(JSON.stringify(serialized));
      const restored = deserializeSpiderState(parsed);

      expect(restored).not.toBeNull();
      expect(restored).toEqual(state);
    });

    it('returns null for corrupted, tampered, or incomplete save payloads', () => {
      const valid = serializeSpiderState(createSpiderState(2, createSeededRng(42)));

      // 1. Non-object / null / wrong schema version
      expect(deserializeSpiderState(null)).toBeNull();
      expect(deserializeSpiderState('corrupted')).toBeNull();
      expect(deserializeSpiderState([])).toBeNull();
      expect(deserializeSpiderState({ ...valid, schemaVersion: 999 })).toBeNull();

      // 2. Invalid suitMode
      expect(deserializeSpiderState({ ...valid, suitMode: 3 })).toBeNull();

      // 3. Duplicate card ID (replace stock[0] with columns[0][0])
      const dupStock = [...valid.stock];
      const firstColCard = valid.columns[0]?.[0];
      if (firstColCard !== undefined) {
        dupStock[0] = firstColCard;
      }
      expect(deserializeSpiderState({ ...valid, stock: dupStock })).toBeNull();

      // 4. Missing card (103 cards total)
      const shortCol0 = (valid.columns[0] ?? []).slice(0, -1);
      const missingColumns = valid.columns.map((col, idx) => (idx === 0 ? shortCol0 : col));
      expect(deserializeSpiderState({ ...valid, columns: missingColumns })).toBeNull();

      // 5. Out-of-range card ID
      const badInitialDeck = [...valid.initialDeck];
      badInitialDeck[0] = 104;
      expect(deserializeSpiderState({ ...valid, initialDeck: badInitialDeck })).toBeNull();

      // 6. Corrupted faceUp array length
      expect(deserializeSpiderState({ ...valid, faceUp: valid.faceUp.slice(0, 100) })).toBeNull();

      // 7. Inconsistent status ('won' with 0 completed runs)
      expect(deserializeSpiderState({ ...valid, status: 'won' })).toBeNull();

      // 8. Corrupted undoStack entry
      const withMove = serializeSpiderState(dealFromStock(createSpiderState(1, createSeededRng(7))).state);
      const badUndoEntry = { ...withMove.undoStack[0], stock: [] };
      expect(deserializeSpiderState({ ...withMove, undoStack: [badUndoEntry] })).toBeNull();

      // 9. All faceUp flags set to false (deadlocked board)
      expect(
        deserializeSpiderState({
          ...valid,
          faceUp: new Array<boolean>(TOTAL_CARDS).fill(false),
        }),
      ).toBeNull();

      // 10. Top card of a non-empty column is face down
      const topFaceDown = [...valid.faceUp];
      const col0 = valid.columns[0] ?? [];
      const col0TopId = col0[col0.length - 1];
      if (col0TopId !== undefined) {
        topFaceDown[col0TopId] = false;
      }
      expect(deserializeSpiderState({ ...valid, faceUp: topFaceDown })).toBeNull();

      // 11. Face-down card placed above a face-up card inside a column
      // (col0 has 6 cards: indices 0..4 are face down, index 5 is face up;
      //  flipping index 3 to true leaves index 4 face down above index 3)
      const sandwichFaceUp = [...valid.faceUp];
      const col0Idx3 = col0[3];
      if (col0Idx3 !== undefined) {
        sandwichFaceUp[col0Idx3] = true;
      }
      expect(deserializeSpiderState({ ...valid, faceUp: sandwichFaceUp })).toBeNull();

      // 12. Stock contains a face-up card
      const stockFaceUp = [...valid.faceUp];
      const firstStockId = valid.stock[0];
      if (firstStockId !== undefined) {
        stockFaceUp[firstStockId] = true;
      }
      expect(deserializeSpiderState({ ...valid, faceUp: stockFaceUp })).toBeNull();

      // 13. Completed run contains a face-down card
      const cards1 = createDeckCards(1);
      const completedRunIds: number[] = [];
      for (let rank = 13; rank >= 1; rank -= 1) {
        completedRunIds.push(findCardId(cards1, 'spades', rank, 0));
      }
      const colsWithCompleted: { cardId: number; faceUp: boolean }[][] = Array.from(
        { length: COLUMN_COUNT },
        () => [],
      );
      colsWithCompleted[COLUMN_COUNT - 1] = [
        { cardId: findCardId(cards1, 'spades', 13, 1), faceUp: true },
      ];
      const stateWithCompleted = buildCustomState({
        suitMode: 1,
        columns: colsWithCompleted,
        completed: [{ suit: 'spades', cardIds: completedRunIds }],
        stockCount: 50,
      });
      const validWithCompleted = serializeSpiderState(stateWithCompleted);
      expect(deserializeSpiderState(validWithCompleted)).not.toBeNull();

      const completedFaceDown = [...validWithCompleted.faceUp];
      const firstCompletedCardId = completedRunIds[0];
      if (firstCompletedCardId !== undefined) {
        completedFaceDown[firstCompletedCardId] = false;
      }
      expect(
        deserializeSpiderState({ ...validWithCompleted, faceUp: completedFaceDown }),
      ).toBeNull();

      // 14. Corrupted faceUp topology inside undoStack snapshot
      const badUndoFaceUp = {
        ...withMove.undoStack[0],
        faceUp: new Array<boolean>(TOTAL_CARDS).fill(false),
      };
      expect(deserializeSpiderState({ ...withMove, undoStack: [badUndoFaceUp] })).toBeNull();
    });
  });

  describe('Refutation tests for illegal moves', () => {
    it('rejects dragging a mixed-suit consecutive stack', () => {
      const cards = createDeckCards(2);
      const state = buildCustomState({
        suitMode: 2,
        columns: [
          [
            { cardId: findCardId(cards, 'spades', 7, 0), faceUp: true },
            { cardId: findCardId(cards, 'hearts', 6, 0), faceUp: true },
          ],
          [{ cardId: findCardId(cards, 'spades', 8, 0), faceUp: true }],
        ],
        stockCount: 50,
      });

      expect(canPickUp(state, 0, 0)).toBe(false);
      expect(canDropOn(state, 0, 0, 1)).toBe(false);

      const res = moveCards(state, 0, 0, 1);
      expect(res.ok).toBe(false);
      expect(res.state).toBe(state);
    });

    it('rejects dragging a face-down card', () => {
      const cards = createDeckCards(1);
      const state = buildCustomState({
        suitMode: 1,
        columns: [
          [
            { cardId: findCardId(cards, 'spades', 7, 0), faceUp: false },
            { cardId: findCardId(cards, 'spades', 6, 0), faceUp: true },
          ],
          [{ cardId: findCardId(cards, 'spades', 8, 0), faceUp: true }],
        ],
        stockCount: 50,
      });

      expect(canPickUp(state, 0, 0)).toBe(false);
      expect(canDropOn(state, 0, 0, 1)).toBe(false);
      expect(moveCards(state, 0, 0, 1).ok).toBe(false);
    });

    it('rejects dropping onto a card whose rank is not exactly +1', () => {
      const cards = createDeckCards(1);
      const state = buildCustomState({
        suitMode: 1,
        columns: [
          [{ cardId: findCardId(cards, 'spades', 6, 0), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 8, 0), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 6, 1), faceUp: true }],
          [{ cardId: findCardId(cards, 'spades', 5, 0), faceUp: true }],
        ],
        stockCount: 50,
      });

      expect(canDropOn(state, 0, 0, 1)).toBe(false); // 6 onto 8
      expect(canDropOn(state, 0, 0, 2)).toBe(false); // 6 onto 6
      expect(canDropOn(state, 0, 0, 3)).toBe(false); // 6 onto 5
      expect(canDropOn(state, 0, 0, 0)).toBe(false); // same column

      expect(moveCards(state, 0, 0, 1).ok).toBe(false);
      expect(spiderReducer(state, { type: 'MOVE', fromCol: 0, cardIndex: 0, toCol: 1 })).toBe(state);
    });
  });
});
