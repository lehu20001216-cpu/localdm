export const TOTAL_CARDS = 104;
export const COLUMN_COUNT = 10;
export const LONG_COLUMN_COUNT = 4;
export const LONG_COLUMN_INITIAL_CARDS = 6;
export const SHORT_COLUMN_INITIAL_CARDS = 5;
export const INITIAL_TABLEAU_CARDS = 54;
export const INITIAL_STOCK_CARDS = 50;
export const DEAL_SIZE = 10;
export const RUN_LENGTH = 13;
export const COMPLETED_RUNS_TO_WIN = 8;
export const MAX_UNDO_STEPS = 80;
export const SPIDER_SCHEMA_VERSION = 1;

export const EMPTY_COLUMN_DEAL_REASON = '存在空列时不能发牌，请先填满所有空列';
export const EMPTY_STOCK_DEAL_REASON = '发牌堆已空，无法继续发牌';
export const GAME_WON_DEAL_REASON = '本局已完成，无需继续发牌';

export type Suit = 'spades' | 'hearts' | 'clubs' | 'diamonds';

export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;

export type SuitMode = 1 | 2 | 4;

export type Rng = () => number;

export type SpiderStatus = 'playing' | 'won';

export interface SpiderCard {
  readonly id: number;
  readonly suit: Suit;
  readonly rank: Rank;
  readonly deckIndex: number;
}

export interface CompletedRun {
  readonly suit: Suit;
  readonly cardIds: readonly number[];
}

export interface SpiderUndoEntry {
  readonly columns: readonly (readonly number[])[];
  readonly stock: readonly number[];
  readonly completed: readonly CompletedRun[];
  readonly faceUp: readonly boolean[];
  readonly moves: number;
  readonly status: SpiderStatus;
}

export interface SpiderState {
  readonly suitMode: SuitMode;
  /** Static card definitions indexed by card ID (0..103). */
  readonly cards: readonly SpiderCard[];
  /** Face-up visibility stored separately from static card attributes, indexed by card ID (0..103). */
  readonly faceUp: readonly boolean[];
  /** Initial shuffled order of card IDs (0..103) for exact replay of the current deal. */
  readonly initialDeck: readonly number[];
  /** 10 tableau columns of card IDs (index 0 is bottom, last index is top). */
  readonly columns: readonly (readonly number[])[];
  /** Remaining undealt card IDs in stock (multiples of 10, max 50). */
  readonly stock: readonly number[];
  /** Completed same-suit K-to-A runs (8 wins the game). */
  readonly completed: readonly CompletedRun[];
  readonly moves: number;
  readonly status: SpiderStatus;
  readonly undoStack: readonly SpiderUndoEntry[];
  readonly lastNotice: string | null;
}

export type SpiderAction =
  | { readonly type: 'MOVE'; readonly fromCol: number; readonly cardIndex: number; readonly toCol: number }
  | { readonly type: 'DEAL' }
  | { readonly type: 'UNDO' }
  | { readonly type: 'REPLAY' }
  | { readonly type: 'NEW_GAME'; readonly suitMode?: SuitMode }
  | { readonly type: 'CLEAR_NOTICE' };

export type DealFailureCode = 'EMPTY_COLUMN' | 'EMPTY_STOCK' | 'GAME_WON';

export type DealValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: DealFailureCode; readonly reason: string };

export type MoveResult =
  | {
      readonly ok: true;
      readonly state: SpiderState;
      readonly completedRuns: readonly CompletedRun[];
      readonly flippedCardId: number | null;
      readonly flippedCardIds: readonly number[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly state: SpiderState;
    };

export type DealResult =
  | {
      readonly ok: true;
      readonly state: SpiderState;
      readonly dealtCardIds: readonly number[];
      readonly completedRuns: readonly CompletedRun[];
      readonly flippedCardIds: readonly number[];
    }
  | {
      readonly ok: false;
      readonly code: DealFailureCode;
      readonly reason: string;
      readonly state: SpiderState;
    };

export type SpiderHint =
  | {
      readonly kind: 'move';
      readonly fromCol: number;
      readonly cardIndex: number;
      readonly toCol: number;
      readonly priority: number;
      readonly revealsFaceDown: boolean;
      readonly matchesSameSuit: boolean;
      readonly completesRun: boolean;
    }
  | {
      readonly kind: 'deal';
      readonly priority: number;
    };

export type SmartTapResult =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'move'; readonly targetCol: number; readonly nextState: SpiderState }
  | { readonly kind: 'choose'; readonly targets: readonly number[] };

export interface SerializedSpiderState {
  readonly schemaVersion: typeof SPIDER_SCHEMA_VERSION;
  readonly suitMode: SuitMode;
  readonly initialDeck: readonly number[];
  readonly faceUp: readonly boolean[];
  readonly columns: readonly (readonly number[])[];
  readonly stock: readonly number[];
  readonly completed: readonly CompletedRun[];
  readonly moves: number;
  readonly status: SpiderStatus;
  readonly undoStack: readonly SpiderUndoEntry[];
}
