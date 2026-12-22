import type { GameId, RegisteredGame } from './types';
import { DevDummyGame } from './games/_devDummy/DevDummyGame';
import { isValidDevDummyState, type DevDummyState } from './games/_devDummy/core/devDummyCore';
import { isValidMinesweeperState } from './games/minesweeper/core/minesweeperCore';
import type { MinesweeperState } from './games/minesweeper/core/types';
import { MinesweeperGame } from './games/minesweeper/ui/MinesweeperGame';
import { deserializeSudokuState, type SudokuState } from './games/sudoku/core';
import { SudokuGame } from './games/sudoku/ui/SudokuGame';
import { deserializeMatch3State, type Match3PersistedState } from './games/match3/core';
import { Match3Game } from './games/match3/ui/Match3Game';
import { deserializeSpiderState, type SerializedSpiderState } from './games/spider/core';
import { SpiderGame } from './games/spider/ui/SpiderGame';

const MINESWEEPER_REGISTRATION: RegisteredGame<MinesweeperState> = {
  meta: {
    id: 'minesweeper',
    title: '扫雷',
    subtitle: '9×9 / 12×12 / 16×12 自适应横竖屏，首点安全、长按插旗与数字速开。',
    available: true,
  },
  Component: MinesweeperGame,
  validateState: isValidMinesweeperState,
  note: (s) => (s.status === 'playing' ? HALFWAY : null),
};

const SUDOKU_REGISTRATION: RegisteredGame<SudokuState> = {
  meta: {
    id: 'sudoku',
    title: '数独',
    subtitle: '1200 题离线唯一解题库，四档难度、草稿联动、百步撤销与双填写模式。',
    available: true,
  },
  Component: SudokuGame,
  validateState: (raw: unknown): raw is SudokuState => deserializeSudokuState(raw) !== null,
  note: (s) => (s.status === 'playing' && (s.undoStack.length > 0 || s.hintsUsed > 0) ? HALFWAY : null),
};

const MATCH3_REGISTRATION: RegisteredGame<Match3PersistedState> = {
  meta: {
    id: 'match3',
    title: '消消乐',
    subtitle: '8×8 复古徽章棋盘，支持滑动与点选交换、同步连锁结算与本房最高分。',
    available: true,
  },
  Component: Match3Game,
  validateState: (raw: unknown): raw is Match3PersistedState => deserializeMatch3State(raw) !== null,
  note: (s) => (s.bestScore > 0 ? `最高 ${s.bestScore.toLocaleString('en-US')}` : null),
};

const SPIDER_REGISTRATION: RegisteredGame<SerializedSpiderState> = {
  meta: {
    id: 'spider',
    title: '蜘蛛纸牌',
    subtitle: '1 / 2 / 4 花色自绘牌面，智能点选、提示轮换、长列压缩与 80 步撤销。',
    available: true,
  },
  Component: SpiderGame,
  validateState: (raw: unknown): raw is SerializedSpiderState => deserializeSpiderState(raw) !== null,
  note: (s) => (s.status === 'playing' && s.moves > 0 ? HALFWAY : null),
};

const DEV_DUMMY_REGISTRATION: RegisteredGame<DevDummyState> = {
  meta: {
    id: 'devDummy',
    title: '故障演练假游戏',
    subtitle: '仅开发期可见：演练渲染/回调/定时器异常、60 秒 2 次熔断、手势防串滚与坏存档恢复。',
    badge: 'DEV',
    available: true,
    devOnly: true,
  },
  Component: DevDummyGame,
  validateState: isValidDevDummyState,
};

const HALFWAY = '上次玩到一半';

function isDevRuntime(): boolean {
  return typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
}

export function getRegisteredGames(isDev = isDevRuntime()): readonly RegisteredGame<any>[] {
  const prodGames: readonly RegisteredGame<any>[] = [
    SUDOKU_REGISTRATION,
    MINESWEEPER_REGISTRATION,
    MATCH3_REGISTRATION,
    SPIDER_REGISTRATION,
  ];
  if (isDev) {
    return [...prodGames, DEV_DUMMY_REGISTRATION];
  }
  return prodGames;
}

export function getGameById(id: GameId, isDev = isDevRuntime()): RegisteredGame<any> | null {
  return getRegisteredGames(isDev).find((g) => g.meta.id === id) ?? null;
}
