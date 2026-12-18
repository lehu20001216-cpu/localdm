import type React from 'react';

export type MinigameThemeMode = 'light' | 'dark';

export type GameId =
  | 'minesweeper'
  | 'sudoku'
  | 'match3'
  | 'spider'
  | 'devDummy';

export type NavTarget =
  | { kind: 'shell' }
  | { kind: 'cards' }
  | { kind: 'whisper' }
  | { kind: 'talk' }
  | { kind: 'phase' }
  | { kind: 'ballot'; ballotId: string }
  | { kind: 'roleSelect' };

export type HostEventType =
  | 'gameStarted'
  | 'roleSelect'
  | 'ballotOpened'
  | 'ballotClosed'
  | 'newClue'
  | 'hostWhisper'
  | 'phaseChanged'
  | 'disconnected'
  | 'reconnected'
  | 'roomClosed'
  | 'kicked';

export interface HostEvent {
  /** 稳定去重键；同一 id 展示/处理/关闭后不再重复弹出。 */
  id: string;
  type: HostEventType;
  /** 可选：主机校准后的截止时间戳（毫秒）；无则不显示倒计时。 */
  deadlineAt?: number;
  /** 可选：点击「立即前往」的目标页面。 */
  target?: NavTarget;
  /** 本地接收时间戳（毫秒），由宿主填充。 */
  receivedAt?: number;
  /** 仅用于 ballotOpened / ballotClosed 关联同一密投 ID（不泄露题目内容）。 */
  ballotId?: string;
}

export interface GameMeta {
  id: GameId;
  title: string;
  subtitle: string;
  badge?: string;
  available: boolean;
  devOnly?: boolean;
}

export interface MinigameSaveEnvelope<TState = unknown> {
  schemaVersion: number;
  gameId: GameId;
  roomId: string;
  savedAt: number;
  elapsedMs: number;
  state: TState;
}

export interface GameProps<TState = unknown> {
  theme: MinigameThemeMode;
  roomId: string;
  paused: boolean;
  elapsedMs: number;
  initialState: TState | null;
  onSaveState: (state: TState) => void;
  onResetSavedState: () => Promise<void>;
  onResetTimer: () => void;
  /** 可选：游戏内部主动暂停/恢复宿主计时器（如手动暂停、首击前或终局后）。 */
  onSetTimerPaused?: (paused: boolean) => void;
  onExitToLobby: () => void;
  onReturnToMain: () => void;
  onReportFatalError: (error: Error) => void;
  /** 仅开发期假游戏用于演练提醒队列。 */
  onSimulateHostEvent?: (event: HostEvent) => void;
  /** 仅开发期假游戏用于写入原始坏存档演练恢复。 */
  onWriteRawCorruptedSave?: () => Promise<void>;
}

export interface RegisteredGame<TState = unknown> {
  meta: GameMeta;
  Component: React.ComponentType<GameProps<TState>>;
  validateState: (raw: unknown) => raw is TState;
}

export interface MinigameBridge {
  theme: MinigameThemeMode;
  roomId: string;
  unreadTalk: number;
  isInGame: boolean;
  online: boolean;
  serverNow: () => number;
  onNavigate: (target: NavTarget) => void;
}

export interface MiniGameHostProps {
  theme: MinigameThemeMode;
  roomId: string;
  events: readonly HostEvent[];
  unreadTalk: number;
  serverNow: () => number;
  onNavigate: (target: NavTarget) => void;
  onClose: () => void;
}
