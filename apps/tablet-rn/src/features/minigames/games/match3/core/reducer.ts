import { createInitialBoard, isAdjacent, isInBounds, isSameCell } from './board';
import { resolveSwap } from './resolve';
import type {
  CellPos,
  Match3Action,
  Match3State,
  Rng,
  SwapResolution,
} from './types';

export function createMatch3State(rng: Rng, bestScore: number = 0): Match3State {
  const safeBest =
    typeof bestScore === 'number' && Number.isFinite(bestScore) && bestScore >= 0
      ? Math.floor(bestScore)
      : 0;

  return {
    board: createInitialBoard(rng),
    score: 0,
    bestScore: safeBest,
    moves: 0,
    selected: null,
    lastResolution: null,
  };
}

function applySwap(
  state: Match3State,
  a: CellPos,
  b: CellPos,
  rng: Rng,
): Match3State {
  const result = resolveSwap(state.board, a, b, rng);
  const lastResolution: SwapResolution = {
    a,
    b,
    ...result,
  };

  if (!result.valid) {
    return {
      ...state,
      selected: null,
      lastResolution,
    };
  }

  const nextScore = state.score + result.scoreDelta;
  const nextBestScore = Math.max(state.bestScore, nextScore);

  return {
    board: result.finalBoard,
    score: nextScore,
    bestScore: nextBestScore,
    moves: state.moves + 1,
    selected: null,
    lastResolution,
  };
}

/**
 * Pure reducer for Match-3 infinite mode.
 * Immediately transitions `state.board` to `finalBoard` so persistence always captures
 * the settled steady state even if the player exits mid-animation.
 */
export function match3Reducer(
  state: Match3State,
  action: Match3Action,
  rng: Rng,
): Match3State {
  switch (action.type) {
    case 'SELECT_CELL': {
      if (!isInBounds(action.pos)) {
        return state;
      }

      if (state.selected === null) {
        return {
          ...state,
          selected: action.pos,
        };
      }

      if (isSameCell(state.selected, action.pos)) {
        return {
          ...state,
          selected: null,
        };
      }

      if (isAdjacent(state.selected, action.pos)) {
        return applySwap(state, state.selected, action.pos, rng);
      }

      return {
        ...state,
        selected: action.pos,
      };
    }

    case 'CLEAR_SELECTION': {
      if (state.selected === null) {
        return state;
      }
      return {
        ...state,
        selected: null,
      };
    }

    case 'SWAP': {
      return applySwap(state, action.a, action.b, rng);
    }

    case 'ACK_RESOLUTION': {
      if (state.lastResolution === null) {
        return state;
      }
      return {
        ...state,
        lastResolution: null,
      };
    }

    case 'RESTART': {
      return createMatch3State(rng, state.bestScore);
    }
  }
}
