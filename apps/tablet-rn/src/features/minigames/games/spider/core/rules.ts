import { createDeckCards, dealInitialLayout, shuffleDeck, validateCardIds104 } from './deck';
import {
  COLUMN_COUNT,
  COMPLETED_RUNS_TO_WIN,
  DEAL_SIZE,
  EMPTY_COLUMN_DEAL_REASON,
  EMPTY_STOCK_DEAL_REASON,
  GAME_WON_DEAL_REASON,
  MAX_UNDO_STEPS,
  RUN_LENGTH,
  type CompletedRun,
  type DealResult,
  type DealValidation,
  type MoveResult,
  type Rng,
  type SpiderAction,
  type SpiderCard,
  type SpiderState,
  type SpiderUndoEntry,
  type SuitMode,
} from './types';

function cloneColumns(columns: readonly (readonly number[])[]): number[][] {
  return columns.map((col) => [...col]);
}

function cloneCompleted(completed: readonly CompletedRun[]): CompletedRun[] {
  return completed.map((run) => ({ suit: run.suit, cardIds: [...run.cardIds] }));
}

function createUndoEntry(state: SpiderState): SpiderUndoEntry {
  return {
    columns: cloneColumns(state.columns),
    stock: [...state.stock],
    completed: cloneCompleted(state.completed),
    faceUp: [...state.faceUp],
    moves: state.moves,
    status: state.status,
  };
}

function pushUndoEntry(
  undoStack: readonly SpiderUndoEntry[],
  entry: SpiderUndoEntry,
): readonly SpiderUndoEntry[] {
  if (undoStack.length >= MAX_UNDO_STEPS) {
    return [...undoStack.slice(undoStack.length - (MAX_UNDO_STEPS - 1)), entry];
  }
  return [...undoStack, entry];
}

function buildStateFromDeck(suitMode: SuitMode, initialDeck: readonly number[]): SpiderState {
  if (!validateCardIds104(initialDeck)) {
    throw new Error('Invalid initial deck: expected a permutation of 0..103');
  }
  const cards = createDeckCards(suitMode);
  const layout = dealInitialLayout(initialDeck);
  return {
    suitMode,
    cards,
    faceUp: layout.faceUp,
    initialDeck: [...initialDeck],
    columns: layout.columns,
    stock: layout.stock,
    completed: [],
    moves: 0,
    status: 'playing',
    undoStack: [],
    lastNotice: null,
  };
}

/**
 * Creates a brand-new Spider Solitaire game state with the given suit mode (defaults to 1-suit)
 * and injected RNG.
 */
export function createSpiderState(suitMode: SuitMode = 1, rng: Rng = Math.random): SpiderState {
  const initialDeck = shuffleDeck(rng);
  return buildStateFromDeck(suitMode, initialDeck);
}

/**
 * Creates a Spider Solitaire state from an explicit 104-card deck permutation.
 */
export function createSpiderStateFromDeck(
  suitMode: SuitMode,
  initialDeck: readonly number[],
): SpiderState {
  return buildStateFromDeck(suitMode, initialDeck);
}

/**
 * Restarts the current deal with the exact same initialDeck and suitMode.
 */
export function replaySpiderState(state: SpiderState): SpiderState {
  return buildStateFromDeck(state.suitMode, state.initialDeck);
}

export function canUndo(state: SpiderState): boolean {
  return state.undoStack.length > 0;
}

/**
 * Checks whether the card stack starting at (colIndex, cardIndex) to the top of the column
 * can be picked up as a single unit: all face up, same suit, strictly descending by 1.
 */
export function canPickUp(state: SpiderState, colIndex: number, cardIndex: number): boolean {
  if (state.status === 'won') {
    return false;
  }
  if (!Number.isInteger(colIndex) || colIndex < 0 || colIndex >= COLUMN_COUNT) {
    return false;
  }
  const column = state.columns[colIndex];
  if (!column || !Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= column.length) {
    return false;
  }

  for (let i = cardIndex; i < column.length; i += 1) {
    const cardId = column[i];
    if (cardId === undefined || state.faceUp[cardId] !== true) {
      return false;
    }
    if (i > cardIndex) {
      const prevId = column[i - 1];
      if (prevId === undefined) {
        return false;
      }
      const prevCard = state.cards[prevId];
      const currCard = state.cards[cardId];
      if (!prevCard || !currCard) {
        return false;
      }
      if (prevCard.suit !== currCard.suit || prevCard.rank !== currCard.rank + 1) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Checks whether the movable stack starting at (fromCol, cardIndex) can be legally dropped on toCol.
 * Target column may be empty, or its top face-up card must have rank === movingHead.rank + 1 (any suit).
 */
export function canDropOn(
  state: SpiderState,
  fromCol: number,
  cardIndex: number,
  toCol: number,
): boolean {
  if (fromCol === toCol) {
    return false;
  }
  if (!Number.isInteger(toCol) || toCol < 0 || toCol >= COLUMN_COUNT) {
    return false;
  }
  if (!canPickUp(state, fromCol, cardIndex)) {
    return false;
  }

  const sourceColumn = state.columns[fromCol];
  const targetColumn = state.columns[toCol];
  if (!sourceColumn || !targetColumn) {
    return false;
  }

  if (targetColumn.length === 0) {
    return true;
  }

  const movingHeadId = sourceColumn[cardIndex];
  const targetTopId = targetColumn[targetColumn.length - 1];
  if (movingHeadId === undefined || targetTopId === undefined) {
    return false;
  }
  if (state.faceUp[targetTopId] !== true) {
    return false;
  }

  const movingHead = state.cards[movingHeadId];
  const targetTop = state.cards[targetTopId];
  if (!movingHead || !targetTop) {
    return false;
  }

  return targetTop.rank === movingHead.rank + 1;
}

/**
 * Checks if dealing a row of 10 cards from stock is currently allowed.
 */
export function canDeal(state: SpiderState): DealValidation {
  if (state.status === 'won') {
    return { ok: false, code: 'GAME_WON', reason: GAME_WON_DEAL_REASON };
  }
  if (state.stock.length < DEAL_SIZE) {
    return { ok: false, code: 'EMPTY_STOCK', reason: EMPTY_STOCK_DEAL_REASON };
  }
  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    const column = state.columns[col];
    if (!column || column.length === 0) {
      return { ok: false, code: 'EMPTY_COLUMN', reason: EMPTY_COLUMN_DEAL_REASON };
    }
  }
  return { ok: true };
}

function hasCompleteRunAtTail(
  column: readonly number[],
  cards: readonly SpiderCard[],
  faceUp: readonly boolean[],
): boolean {
  if (column.length < RUN_LENGTH) {
    return false;
  }
  const start = column.length - RUN_LENGTH;
  const kingId = column[start];
  if (kingId === undefined || faceUp[kingId] !== true) {
    return false;
  }
  const kingCard = cards[kingId];
  if (!kingCard || kingCard.rank !== RUN_LENGTH) {
    return false;
  }
  const suit = kingCard.suit;

  for (let offset = 1; offset < RUN_LENGTH; offset += 1) {
    const id = column[start + offset];
    if (id === undefined || faceUp[id] !== true) {
      return false;
    }
    const card = cards[id];
    if (!card || card.suit !== suit || card.rank !== RUN_LENGTH - offset) {
      return false;
    }
  }
  return true;
}

function flipTopIfFaceDown(column: readonly number[], faceUp: boolean[]): number | null {
  if (column.length === 0) {
    return null;
  }
  const topId = column[column.length - 1];
  if (topId !== undefined && faceUp[topId] === false) {
    faceUp[topId] = true;
    return topId;
  }
  return null;
}

/**
 * Collects any completed same-suit K-to-A runs from the tail of `column` and flips
 * any newly exposed face-down card.
 */
function collectCompletedFromColumn(
  column: number[],
  cards: readonly SpiderCard[],
  faceUp: boolean[],
  completed: CompletedRun[],
): { completedRuns: CompletedRun[]; flippedCardIds: number[] } {
  const newlyCompleted: CompletedRun[] = [];
  const flippedCardIds: number[] = [];

  while (hasCompleteRunAtTail(column, cards, faceUp)) {
    const runIds = column.splice(column.length - RUN_LENGTH, RUN_LENGTH);
    const kingId = runIds[0];
    const kingCard = kingId !== undefined ? cards[kingId] : undefined;
    if (kingCard) {
      const run: CompletedRun = { suit: kingCard.suit, cardIds: runIds };
      completed.push(run);
      newlyCompleted.push(run);
    }
    const flipped = flipTopIfFaceDown(column, faceUp);
    if (flipped !== null) {
      flippedCardIds.push(flipped);
    }
  }

  return { completedRuns: newlyCompleted, flippedCardIds };
}

/**
 * Moves a valid stack from (fromCol, cardIndex) onto toCol.
 * Automatically flips newly exposed face-down cards and collects complete K-to-A runs.
 */
export function moveCards(
  state: SpiderState,
  fromCol: number,
  cardIndex: number,
  toCol: number,
): MoveResult {
  if (!canDropOn(state, fromCol, cardIndex, toCol)) {
    return { ok: false, reason: '非法移动', state };
  }

  const nextColumns = cloneColumns(state.columns);
  const nextFaceUp = [...state.faceUp];
  const nextCompleted = cloneCompleted(state.completed);

  const sourceColumn = nextColumns[fromCol];
  const targetColumn = nextColumns[toCol];
  if (!sourceColumn || !targetColumn) {
    return { ok: false, reason: '非法移动', state };
  }

  const movingCards = sourceColumn.splice(cardIndex);
  targetColumn.push(...movingCards);

  const sourceFlipped = flipTopIfFaceDown(sourceColumn, nextFaceUp);
  const collected = collectCompletedFromColumn(
    targetColumn,
    state.cards,
    nextFaceUp,
    nextCompleted,
  );
  const flippedCardIds: number[] = [];
  if (sourceFlipped !== null) {
    flippedCardIds.push(sourceFlipped);
  }
  flippedCardIds.push(...collected.flippedCardIds);

  const nextStatus = nextCompleted.length >= COMPLETED_RUNS_TO_WIN ? 'won' : 'playing';
  const nextUndoStack = pushUndoEntry(state.undoStack, createUndoEntry(state));

  const nextState: SpiderState = {
    ...state,
    columns: nextColumns,
    faceUp: nextFaceUp,
    completed: nextCompleted,
    moves: state.moves + 1,
    status: nextStatus,
    undoStack: nextUndoStack,
    lastNotice: null,
  };

  return {
    ok: true,
    state: nextState,
    completedRuns: collected.completedRuns,
    flippedCardId: flippedCardIds[0] ?? null,
    flippedCardIds,
  };
}

/**
 * Deals 10 face-up cards (one per column) from the stock.
 * Rejects with an explicit reason if any column is empty or stock has fewer than 10 cards.
 */
export function dealFromStock(state: SpiderState): DealResult {
  const validation = canDeal(state);
  if (!validation.ok) {
    return {
      ok: false,
      code: validation.code,
      reason: validation.reason,
      state: {
        ...state,
        lastNotice: validation.reason,
      },
    };
  }

  const nextColumns = cloneColumns(state.columns);
  const nextFaceUp = [...state.faceUp];
  const nextCompleted = cloneCompleted(state.completed);

  const dealtCardIds = state.stock.slice(0, DEAL_SIZE);
  const nextStock = state.stock.slice(DEAL_SIZE);

  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    const cardId = dealtCardIds[col];
    const column = nextColumns[col];
    if (cardId !== undefined && column) {
      column.push(cardId);
      nextFaceUp[cardId] = true;
    }
  }

  const completedRuns: CompletedRun[] = [];
  const flippedCardIds: number[] = [];

  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    const column = nextColumns[col];
    if (!column) {
      continue;
    }
    const collected = collectCompletedFromColumn(column, state.cards, nextFaceUp, nextCompleted);
    completedRuns.push(...collected.completedRuns);
    flippedCardIds.push(...collected.flippedCardIds);
  }

  const nextStatus = nextCompleted.length >= COMPLETED_RUNS_TO_WIN ? 'won' : 'playing';
  const nextUndoStack = pushUndoEntry(state.undoStack, createUndoEntry(state));

  const nextState: SpiderState = {
    ...state,
    columns: nextColumns,
    stock: nextStock,
    faceUp: nextFaceUp,
    completed: nextCompleted,
    moves: state.moves + 1,
    status: nextStatus,
    undoStack: nextUndoStack,
    lastNotice: null,
  };

  return {
    ok: true,
    state: nextState,
    dealtCardIds,
    completedRuns,
    flippedCardIds,
  };
}

/**
 * Undoes the most recent move or deal, restoring exact columns, stock, completed runs,
 * faceUp flags, move count, and game status.
 */
export function undoSpiderState(state: SpiderState): SpiderState {
  if (state.undoStack.length === 0) {
    return state;
  }
  const previous = state.undoStack[state.undoStack.length - 1];
  if (!previous) {
    return state;
  }

  return {
    ...state,
    columns: cloneColumns(previous.columns),
    stock: [...previous.stock],
    completed: cloneCompleted(previous.completed),
    faceUp: [...previous.faceUp],
    moves: previous.moves,
    status: previous.status,
    undoStack: state.undoStack.slice(0, state.undoStack.length - 1),
    lastNotice: null,
  };
}

/**
 * Pure reducer `(state, action, rng) => state` for Spider Solitaire.
 */
export function spiderReducer(
  state: SpiderState,
  action: SpiderAction,
  rng: Rng = Math.random,
): SpiderState {
  switch (action.type) {
    case 'MOVE': {
      const result = moveCards(state, action.fromCol, action.cardIndex, action.toCol);
      return result.ok ? result.state : state;
    }
    case 'DEAL': {
      const result = dealFromStock(state);
      return result.state;
    }
    case 'UNDO':
      return undoSpiderState(state);
    case 'REPLAY':
      return replaySpiderState(state);
    case 'NEW_GAME':
      return createSpiderState(action.suitMode ?? state.suitMode, rng);
    case 'CLEAR_NOTICE':
      return state.lastNotice === null ? state : { ...state, lastNotice: null };
    default:
      return state;
  }
}
