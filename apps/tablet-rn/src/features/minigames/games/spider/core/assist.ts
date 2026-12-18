import { canDeal, canDropOn, canPickUp, moveCards } from './rules';
import {
  COLUMN_COUNT,
  DEAL_SIZE,
  RUN_LENGTH,
  type SmartTapResult,
  type SpiderCard,
  type SpiderHint,
  type SpiderState,
} from './types';

/**
 * Returns all legal destination column indices for the movable card stack at (colIndex, cardIndex).
 */
export function findLegalTargets(
  state: SpiderState,
  colIndex: number,
  cardIndex: number,
): number[] {
  if (!canPickUp(state, colIndex, cardIndex)) {
    return [];
  }
  const targets: number[] = [];
  for (let toCol = 0; toCol < COLUMN_COUNT; toCol += 1) {
    if (toCol !== colIndex && canDropOn(state, colIndex, cardIndex, toCol)) {
      targets.push(toCol);
    }
  }
  return targets;
}

/**
 * Smart tap resolution:
 * - 0 legal targets (or unmovable card): `{ kind: 'invalid' }`
 * - 1 legal target: moves immediately and returns `{ kind: 'move', targetCol, nextState }`
 * - 2+ legal targets: returns `{ kind: 'choose', targets }` without deciding for the player
 */
export function resolveSmartTap(
  state: SpiderState,
  colIndex: number,
  cardIndex: number,
): SmartTapResult {
  const targets = findLegalTargets(state, colIndex, cardIndex);
  if (targets.length === 0) {
    return { kind: 'invalid' };
  }
  if (targets.length === 1) {
    const targetCol = targets[0];
    if (targetCol === undefined) {
      return { kind: 'invalid' };
    }
    const result = moveCards(state, colIndex, cardIndex, targetCol);
    if (!result.ok) {
      return { kind: 'invalid' };
    }
    return { kind: 'move', targetCol, nextState: result.state };
  }
  return { kind: 'choose', targets };
}

function getCard(cards: readonly SpiderCard[], id: number | undefined): SpiderCard | undefined {
  return id !== undefined ? cards[id] : undefined;
}

/**
 * Checks whether dropping `movingSlice` onto `targetCol` would complete a full 13-card
 * same-suit K-to-A run at the tail of `targetCol`.
 */
function wouldCompleteRun(
  state: SpiderState,
  fromCol: number,
  cardIndex: number,
  toCol: number,
): boolean {
  const source = state.columns[fromCol];
  const target = state.columns[toCol];
  if (!source || !target) {
    return false;
  }
  const movingSlice = source.slice(cardIndex);
  const tailId = movingSlice[movingSlice.length - 1];
  const tailCard = getCard(state.cards, tailId);
  // A complete K-to-A run must end with an Ace (rank 1).
  if (!tailCard || tailCard.rank !== 1) {
    return false;
  }

  const combinedLen = target.length + movingSlice.length;
  if (combinedLen < RUN_LENGTH) {
    return false;
  }

  const suit = tailCard.suit;
  for (let offset = 0; offset < RUN_LENGTH; offset += 1) {
    const idxFromEnd = combinedLen - 1 - offset;
    const cardId =
      idxFromEnd >= target.length
        ? movingSlice[idxFromEnd - target.length]
        : target[idxFromEnd];
    if (cardId === undefined || state.faceUp[cardId] !== true) {
      return false;
    }
    const card = state.cards[cardId];
    if (!card || card.suit !== suit || card.rank !== offset + 1) {
      return false;
    }
  }
  return true;
}

/**
 * Generates prioritized hints for cycling in the UI:
 * - Priority: completes K-to-A run > reveals face-down card / matches same suit > other productive moves.
 * - Filters out meaningless lateral shuffles (e.g. moving a whole column to an empty column,
 *   splitting an intact same-suit run, or shifting between two different-suit parents of the same rank).
 * - If no productive moves exist and dealing is allowed, returns a `{ kind: 'deal' }` hint.
 */
export function getHints(state: SpiderState): SpiderHint[] {
  if (state.status === 'won') {
    return [];
  }

  const hints: Extract<SpiderHint, { kind: 'move' }>[] = [];
  const fillEmptyFallbacks: Extract<SpiderHint, { kind: 'move' }>[] = [];

  for (let fromCol = 0; fromCol < COLUMN_COUNT; fromCol += 1) {
    const source = state.columns[fromCol];
    if (!source || source.length === 0) {
      continue;
    }

    for (let cardIndex = 0; cardIndex < source.length; cardIndex += 1) {
      if (!canPickUp(state, fromCol, cardIndex)) {
        continue;
      }

      const headCard = getCard(state.cards, source[cardIndex]);
      if (!headCard) {
        continue;
      }

      const aboveId = cardIndex > 0 ? source[cardIndex - 1] : undefined;
      const aboveCard = getCard(state.cards, aboveId);
      const aboveIsFaceUp = aboveId !== undefined && state.faceUp[aboveId] === true;
      const revealsFaceDown = aboveId !== undefined && !aboveIsFaceUp;
      const splitsSameSuitRun =
        aboveIsFaceUp &&
        aboveCard !== undefined &&
        aboveCard.suit === headCard.suit &&
        aboveCard.rank === headCard.rank + 1;
      const alreadyOnSameRankDifferentSuit =
        aboveIsFaceUp &&
        aboveCard !== undefined &&
        aboveCard.suit !== headCard.suit &&
        aboveCard.rank === headCard.rank + 1;

      const targets = findLegalTargets(state, fromCol, cardIndex);
      for (const toCol of targets) {
        const target = state.columns[toCol];
        if (!target) {
          continue;
        }
        const targetIsEmpty = target.length === 0;
        const targetTopCard = targetIsEmpty
          ? undefined
          : getCard(state.cards, target[target.length - 1]);
        const matchesSameSuit =
          !targetIsEmpty && targetTopCard !== undefined && targetTopCard.suit === headCard.suit;
        const completesRun = matchesSameSuit && wouldCompleteRun(state, fromCol, cardIndex, toCol);

        // Moving an entire column starting at index 0 into an empty column does nothing.
        if (targetIsEmpty && cardIndex === 0) {
          continue;
        }

        // Splitting an already-connected same-suit run is counterproductive unless it completes a K-to-A run
        // or is needed to fill an empty column to deal.
        if (splitsSameSuitRun && !completesRun) {
          if (targetIsEmpty && cardIndex > 0) {
            fillEmptyFallbacks.push({
              kind: 'move',
              fromCol,
              cardIndex,
              toCol,
              priority: 10,
              revealsFaceDown: false,
              matchesSameSuit: false,
              completesRun: false,
            });
          }
          continue;
        }

        // Avoid meaningless same-rank different-suit to different-suit lateral shuffling.
        if (alreadyOnSameRankDifferentSuit && !targetIsEmpty && !matchesSameSuit) {
          continue;
        }

        let priority = 100;
        if (completesRun) {
          priority = 400 + (revealsFaceDown ? 20 : 0);
        } else if (revealsFaceDown && matchesSameSuit) {
          priority = 300;
        } else if (revealsFaceDown) {
          priority = 220;
        } else if (matchesSameSuit) {
          priority = 200;
        } else if (cardIndex === 0 && !targetIsEmpty) {
          // Emptying a column onto a non-empty column opens a valuable empty column.
          priority = 140;
        } else if (!targetIsEmpty) {
          priority = 120;
        } else {
          // Moving a sub-stack to an empty column (detaching from a face-up mismatched card).
          priority = 100;
        }

        hints.push({
          kind: 'move',
          fromCol,
          cardIndex,
          toCol,
          priority,
          revealsFaceDown,
          matchesSameSuit,
          completesRun,
        });
      }
    }
  }

  if (hints.length > 0) {
    hints.sort((a, b) => {
      if (b.priority !== a.priority) {
        return b.priority - a.priority;
      }
      if (a.fromCol !== b.fromCol) {
        return a.fromCol - b.fromCol;
      }
      if (a.cardIndex !== b.cardIndex) {
        return a.cardIndex - b.cardIndex;
      }
      return a.toCol - b.toCol;
    });
    return hints;
  }

  if (canDeal(state).ok) {
    return [{ kind: 'deal', priority: 50 }];
  }

  // If stock still has cards but dealing is blocked by an empty column, allow a fallback move to fill it.
  if (state.stock.length >= DEAL_SIZE && fillEmptyFallbacks.length > 0) {
    fillEmptyFallbacks.sort((a, b) => {
      if (a.fromCol !== b.fromCol) {
        return a.fromCol - b.fromCol;
      }
      if (b.cardIndex !== a.cardIndex) {
        return b.cardIndex - a.cardIndex;
      }
      return a.toCol - b.toCol;
    });
    return fillEmptyFallbacks;
  }

  return [];
}
