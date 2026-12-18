import { collectAllCardIds, createDeckCards, isSuit, isSuitMode, validateCardIds104 } from './deck';
import {
  COLUMN_COUNT,
  COMPLETED_RUNS_TO_WIN,
  DEAL_SIZE,
  INITIAL_STOCK_CARDS,
  MAX_UNDO_STEPS,
  RUN_LENGTH,
  SPIDER_SCHEMA_VERSION,
  TOTAL_CARDS,
  type CompletedRun,
  type SerializedSpiderState,
  type SpiderCard,
  type SpiderState,
  type SpiderStatus,
  type SpiderUndoEntry,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isCardIdArray(value: unknown): value is number[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const id = value[i];
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= TOTAL_CARDS) {
      return false;
    }
  }
  return true;
}

function isFaceUpArray(value: unknown): value is boolean[] {
  if (!Array.isArray(value) || value.length !== TOTAL_CARDS) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== 'boolean') {
      return false;
    }
  }
  return true;
}

function isSpiderStatus(value: unknown): value is SpiderStatus {
  return value === 'playing' || value === 'won';
}

function validateCompletedRuns(
  value: unknown,
  cards: readonly SpiderCard[],
): CompletedRun[] | null {
  if (!Array.isArray(value) || value.length > COMPLETED_RUNS_TO_WIN) {
    return null;
  }
  const result: CompletedRun[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (!isRecord(entry) || !isSuit(entry.suit) || !isCardIdArray(entry.cardIds)) {
      return null;
    }
    if (entry.cardIds.length !== RUN_LENGTH) {
      return null;
    }
    for (let offset = 0; offset < RUN_LENGTH; offset += 1) {
      const id = entry.cardIds[offset];
      if (id === undefined) {
        return null;
      }
      const card = cards[id];
      if (!card || card.suit !== entry.suit || card.rank !== RUN_LENGTH - offset) {
        return null;
      }
    }
    result.push({ suit: entry.suit, cardIds: [...entry.cardIds] });
  }
  return result;
}

function validateBoardSnapshot(
  raw: Record<string, unknown>,
  cards: readonly SpiderCard[],
): SpiderUndoEntry | null {
  if (!Array.isArray(raw.columns) || raw.columns.length !== COLUMN_COUNT) {
    return null;
  }
  const columns: number[][] = [];
  for (let i = 0; i < COLUMN_COUNT; i += 1) {
    const col = raw.columns[i];
    if (!isCardIdArray(col)) {
      return null;
    }
    columns.push([...col]);
  }

  if (!isCardIdArray(raw.stock)) {
    return null;
  }
  if (raw.stock.length > INITIAL_STOCK_CARDS || raw.stock.length % DEAL_SIZE !== 0) {
    return null;
  }

  if (!isFaceUpArray(raw.faceUp)) {
    return null;
  }

  const completed = validateCompletedRuns(raw.completed, cards);
  if (completed === null) {
    return null;
  }

  if (!isNonNegativeSafeInt(raw.moves) || !isSpiderStatus(raw.status)) {
    return null;
  }

  const expectedStatus: SpiderStatus =
    completed.length >= COMPLETED_RUNS_TO_WIN ? 'won' : 'playing';
  if (raw.status !== expectedStatus) {
    return null;
  }

  const allCardIds = collectAllCardIds(columns, raw.stock, completed);
  if (!validateCardIds104(allCardIds)) {
    return null;
  }

  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    if (!col || col.length === 0) {
      continue;
    }
    let seenFaceUp = false;
    for (let j = 0; j < col.length; j += 1) {
      const id = col[j];
      if (id === undefined) {
        return null;
      }
      if (raw.faceUp[id] === true) {
        seenFaceUp = true;
      } else if (seenFaceUp) {
        return null;
      }
    }
    const topId = col[col.length - 1];
    if (topId === undefined || raw.faceUp[topId] !== true) {
      return null;
    }
  }

  for (let i = 0; i < raw.stock.length; i += 1) {
    const id = raw.stock[i];
    if (id === undefined || raw.faceUp[id] !== false) {
      return null;
    }
  }

  for (let i = 0; i < completed.length; i += 1) {
    const run = completed[i];
    if (!run) {
      return null;
    }
    for (let j = 0; j < run.cardIds.length; j += 1) {
      const id = run.cardIds[j];
      if (id === undefined || raw.faceUp[id] !== true) {
        return null;
      }
    }
  }

  return {
    columns,
    stock: [...raw.stock],
    completed,
    faceUp: [...raw.faceUp],
    moves: raw.moves,
    status: raw.status,
  };
}

/**
 * Serializes a SpiderState into a JSON-safe snapshot object.
 */
export function serializeSpiderState(state: SpiderState): SerializedSpiderState {
  return {
    schemaVersion: SPIDER_SCHEMA_VERSION,
    suitMode: state.suitMode,
    initialDeck: [...state.initialDeck],
    faceUp: [...state.faceUp],
    columns: state.columns.map((col) => [...col]),
    stock: [...state.stock],
    completed: state.completed.map((run) => ({ suit: run.suit, cardIds: [...run.cardIds] })),
    moves: state.moves,
    status: state.status,
    undoStack: state.undoStack.map((entry) => ({
      columns: entry.columns.map((col) => [...col]),
      stock: [...entry.stock],
      completed: entry.completed.map((run) => ({ suit: run.suit, cardIds: [...run.cardIds] })),
      faceUp: [...entry.faceUp],
      moves: entry.moves,
      status: entry.status,
    })),
  };
}

/**
 * Strictly validates and deserializes a saved SpiderState payload.
 * Returns `null` if the payload is malformed, corrupted, or fails 104-card ID integrity checks.
 */
export function deserializeSpiderState(raw: unknown): SpiderState | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw.schemaVersion !== SPIDER_SCHEMA_VERSION) {
    return null;
  }
  if (!isSuitMode(raw.suitMode)) {
    return null;
  }
  if (!isCardIdArray(raw.initialDeck) || !validateCardIds104(raw.initialDeck)) {
    return null;
  }

  const cards = createDeckCards(raw.suitMode);
  const current = validateBoardSnapshot(raw, cards);
  if (current === null) {
    return null;
  }

  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_STEPS) {
    return null;
  }
  const undoStack: SpiderUndoEntry[] = [];
  for (let i = 0; i < raw.undoStack.length; i += 1) {
    const entryRaw = raw.undoStack[i];
    if (!isRecord(entryRaw)) {
      return null;
    }
    const entry = validateBoardSnapshot(entryRaw, cards);
    if (entry === null) {
      return null;
    }
    undoStack.push(entry);
  }

  return {
    suitMode: raw.suitMode,
    cards,
    faceUp: current.faceUp,
    initialDeck: [...raw.initialDeck],
    columns: current.columns,
    stock: current.stock,
    completed: current.completed,
    moves: current.moves,
    status: current.status,
    undoStack,
    lastNotice: null,
  };
}
