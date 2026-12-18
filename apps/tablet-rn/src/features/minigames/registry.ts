import type { GameId, GameMeta, RegisteredGame } from './types';
import { DevDummyGame } from './games/_devDummy/DevDummyGame';
import { isValidDevDummyState, type DevDummyState } from './games/_devDummy/core/devDummyCore';
import { isValidMinesweeperState } from './games/minesweeper/core/minesweeperCore';
import type { MinesweeperState } from './games/minesweeper/core/types';
import { MinesweeperGame } from './games/minesweeper/ui/MinesweeperGame';

/**
 * 尚未接入的内置离线小游戏占位（在大厅展示「敬请期待」）。
 */
export const COMING_SOON_GAMES: readonly GameMeta[] = [
  {
    id: 'sudoku',
    title: '数独',
    subtitle: '离线自有唯一解题库，支持草稿联动、撤销与双填法。',
    available: false,
  },
  {
    id: 'match3',
    title: '消消乐',
    subtitle: '8×8 复古徽章棋盘，同步纯函数连锁结算。',
    available: false,
  },
  {
    id: 'spider',
    title: '蜘蛛纸牌',
    subtitle: '1 / 2 / 4 花色自绘牌面，支持智能点选与拖拽。',
    available: false,
  },
];

const MINESWEEPER_REGISTRATION: RegisteredGame<MinesweeperState> = {
  meta: {
    id: 'minesweeper',
    title: '扫雷',
    subtitle: '9×9 / 12×12 / 16×12 自适应横竖屏，首点安全、长按插旗与数字速开。',
    available: true,
  },
  Component: MinesweeperGame,
  validateState: isValidMinesweeperState,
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

function isDevRuntime(): boolean {
  return typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
}

export function getRegisteredGames(isDev = isDevRuntime()): readonly RegisteredGame<any>[] {
  if (isDev) {
    return [MINESWEEPER_REGISTRATION, DEV_DUMMY_REGISTRATION];
  }
  return [MINESWEEPER_REGISTRATION];
}

export function getGameById(id: GameId, isDev = isDevRuntime()): RegisteredGame<any> | null {
  return getRegisteredGames(isDev).find((g) => g.meta.id === id) ?? null;
}
