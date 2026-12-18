import {
  COLUMN_COUNT,
  COMPLETED_RUNS_TO_WIN,
  INITIAL_STOCK_CARDS,
  INITIAL_TABLEAU_CARDS,
  LONG_COLUMN_COUNT,
  LONG_COLUMN_INITIAL_CARDS,
  RUN_LENGTH,
  SHORT_COLUMN_INITIAL_CARDS,
  TOTAL_CARDS,
  type Rank,
  type Rng,
  type SpiderCard,
  type SpiderState,
  type Suit,
  type SuitMode,
} from './types';

export const ALL_SUITS: readonly Suit[] = ['spades', 'hearts', 'clubs', 'diamonds'];

export function isSuitMode(value: unknown): value is SuitMode {
  return value === 1 || value === 2 || value === 4;
}

export function isSuit(value: unknown): value is Suit {
  return value === 'spades' || value === 'hearts' || value === 'clubs' || value === 'diamonds';
}

function getSuitForDeckIndex(suitMode: SuitMode, deckIndex: number): Suit {
  if (suitMode === 1) {
    return 'spades';
  }
  if (suitMode === 2) {
    return deckIndex < 4 ? 'spades' : 'hearts';
  }
  if (deckIndex < 2) {
    return 'spades';
  }
  if (deckIndex < 4) {
    return 'hearts';
  }
  if (deckIndex < 6) {
    return 'clubs';
  }
  return 'diamonds';
}

/**
 * Builds the 104 static card definitions for the chosen suit mode.
 * Card IDs are strictly 0..103 and deterministically mapped to (deckIndex, suit, rank).
 */
export function createDeckCards(suitMode: SuitMode): readonly SpiderCard[] {
  const cards: SpiderCard[] = [];
  for (let deckIndex = 0; deckIndex < COMPLETED_RUNS_TO_WIN; deckIndex += 1) {
    const suit = getSuitForDeckIndex(suitMode, deckIndex);
    for (let rankOffset = 0; rankOffset < RUN_LENGTH; rankOffset += 1) {
      const id = deckIndex * RUN_LENGTH + rankOffset;
      const rank = (rankOffset + 1) as Rank;
      cards.push({ id, suit, rank, deckIndex });
    }
  }
  return cards;
}

export function expectedSuitCounts(suitMode: SuitMode): Readonly<Record<Suit, number>> {
  if (suitMode === 1) {
    return { spades: 104, hearts: 0, clubs: 0, diamonds: 0 };
  }
  if (suitMode === 2) {
    return { spades: 52, hearts: 52, clubs: 0, diamonds: 0 };
  }
  return { spades: 26, hearts: 26, clubs: 26, diamonds: 26 };
}

export function verifySuitDistribution(cards: readonly SpiderCard[], suitMode: SuitMode): boolean {
  if (cards.length !== TOTAL_CARDS) {
    return false;
  }
  const counts: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };
  const rankCountsBySuit: Record<Suit, number[]> = {
    spades: new Array<number>(RUN_LENGTH).fill(0),
    hearts: new Array<number>(RUN_LENGTH).fill(0),
    clubs: new Array<number>(RUN_LENGTH).fill(0),
    diamonds: new Array<number>(RUN_LENGTH).fill(0),
  };

  for (let i = 0; i < TOTAL_CARDS; i += 1) {
    const card = cards[i];
    if (!card || card.id !== i || card.rank < 1 || card.rank > RUN_LENGTH) {
      return false;
    }
    counts[card.suit] += 1;
    const suitRankCounts = rankCountsBySuit[card.suit];
    const currentCount = suitRankCounts[card.rank - 1];
    if (currentCount === undefined) {
      return false;
    }
    suitRankCounts[card.rank - 1] = currentCount + 1;
  }

  const expected = expectedSuitCounts(suitMode);
  for (const suit of ALL_SUITS) {
    if (counts[suit] !== expected[suit]) {
      return false;
    }
    const expectedPerRank = expected[suit] / RUN_LENGTH;
    const rankCounts = rankCountsBySuit[suit];
    for (let r = 0; r < RUN_LENGTH; r += 1) {
      if (rankCounts[r] !== expectedPerRank) {
        return false;
      }
    }
  }
  return true;
}

function normalizeRngValue(rng: Rng): number {
  const raw = rng();
  if (!Number.isFinite(raw) || raw < 0) {
    return 0;
  }
  if (raw >= 1) {
    return 0.9999999999999999;
  }
  return raw;
}

/**
 * Fisher-Yates shuffle producing a permutation of 0..103 using the injected RNG.
 */
export function shuffleDeck(rng: Rng = Math.random): readonly number[] {
  const deck: number[] = [];
  for (let i = 0; i < TOTAL_CARDS; i += 1) {
    deck.push(i);
  }
  for (let i = TOTAL_CARDS - 1; i > 0; i -= 1) {
    const j = Math.floor(normalizeRngValue(rng) * (i + 1));
    const current = deck[i];
    const target = deck[j];
    if (current !== undefined && target !== undefined) {
      deck[i] = target;
      deck[j] = current;
    }
  }
  return deck;
}

/**
 * Validates that the given ID list contains every integer 0..103 exactly once.
 */
export function validateCardIds104(ids: readonly number[]): boolean {
  if (ids.length !== TOTAL_CARDS) {
    return false;
  }
  const seen = new Uint8Array(TOTAL_CARDS);
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (id === undefined || !Number.isInteger(id) || id < 0 || id >= TOTAL_CARDS) {
      return false;
    }
    if (seen[id] === 1) {
      return false;
    }
    seen[id] = 1;
  }
  return true;
}

export interface InitialLayout {
  readonly columns: readonly (readonly number[])[];
  readonly stock: readonly number[];
  readonly faceUp: readonly boolean[];
}

/**
 * Deals a 104-card deck into 10 tableau columns (first 4 get 6, last 6 get 5; total 54)
 * with only the top card of each column face up, plus 50 face-down cards in stock.
 */
export function dealInitialLayout(initialDeck: readonly number[]): InitialLayout {
  if (!validateCardIds104(initialDeck)) {
    throw new Error('Invalid initial deck: expected a permutation of 0..103');
  }

  const columns: number[][] = [];
  const faceUp = new Array<boolean>(TOTAL_CARDS).fill(false);

  let cursor = 0;
  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    const count = col < LONG_COLUMN_COUNT ? LONG_COLUMN_INITIAL_CARDS : SHORT_COLUMN_INITIAL_CARDS;
    const columnCards = initialDeck.slice(cursor, cursor + count);
    cursor += count;
    const topCardId = columnCards[columnCards.length - 1];
    if (topCardId !== undefined) {
      faceUp[topCardId] = true;
    }
    columns.push(columnCards);
  }

  if (cursor !== INITIAL_TABLEAU_CARDS) {
    throw new Error('Unexpected initial tableau card count');
  }

  const stock = initialDeck.slice(cursor);
  if (stock.length !== INITIAL_STOCK_CARDS) {
    throw new Error('Unexpected initial stock card count');
  }

  return { columns, stock, faceUp };
}

/**
 * Collects all card IDs across tableau columns, stock, and completed runs.
 */
export function collectAllCardIds(
  columns: readonly (readonly number[])[],
  stock: readonly number[],
  completed: readonly { readonly cardIds: readonly number[] }[],
): number[] {
  const all: number[] = [];
  for (const col of columns) {
    for (const id of col) {
      all.push(id);
    }
  }
  for (const id of stock) {
    all.push(id);
  }
  for (const run of completed) {
    for (const id of run.cardIds) {
      all.push(id);
    }
  }
  return all;
}

export function hasValid104CardPartition(state: Pick<SpiderState, 'columns' | 'stock' | 'completed'>): boolean {
  return validateCardIds104(collectAllCardIds(state.columns, state.stock, state.completed));
}
