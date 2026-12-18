import { cloneBoard, isStableBoard } from './board';
import {
  MATCH3_SAVE_VERSION,
  type Match3PersistedState,
  type Match3State,
} from './types';

function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/**
 * Extracts only the settled steady-state payload (`finalBoard`, `score`, `bestScore`, `moves`),
 * omitting transient UI fields (`selected`, `lastResolution`).
 */
export function toPersistedMatch3State(state: Match3State): Match3PersistedState {
  return {
    version: MATCH3_SAVE_VERSION,
    board: cloneBoard(state.board),
    score: state.score,
    bestScore: state.bestScore,
    moves: state.moves,
  };
}

export function serializeMatch3State(state: Match3State): string {
  return JSON.stringify(toPersistedMatch3State(state));
}

/**
 * Strictly validates and restores a persisted Match-3 state from a JSON string or raw object.
 * Returns `null` if the payload is corrupted, has an invalid version, invalid numbers,
 * or an invalid/unstable board (wrong dimensions, illegal piece, existing match, or deadlock).
 */
export function deserializeMatch3State(raw: unknown): Match3State | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;

  if (record.version !== MATCH3_SAVE_VERSION) {
    return null;
  }

  if (
    !isNonNegativeSafeInteger(record.score) ||
    !isNonNegativeSafeInteger(record.bestScore) ||
    !isNonNegativeSafeInteger(record.moves)
  ) {
    return null;
  }

  if (record.bestScore < record.score) {
    return null;
  }

  if (!isStableBoard(record.board)) {
    return null;
  }

  return {
    board: cloneBoard(record.board),
    score: record.score,
    bestScore: record.bestScore,
    moves: record.moves,
    selected: null,
    lastResolution: null,
  };
}
