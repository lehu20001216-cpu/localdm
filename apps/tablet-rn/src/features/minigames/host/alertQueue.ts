import type { HostEvent, HostEventType, NavTarget } from '../types';

export const BANNER_AUTO_DISMISS_MS = 4000;
export const BANNER_MERGE_WINDOW_MS = 3000;
export const BALLOT_URGENT_THRESHOLD_SECONDS = 15;

export type AlertTone = 'urgent' | 'info' | 'offline';

export interface PersistentAlertItem {
  id: string;
  type: 'ballotOpened' | 'gameStarted' | 'roleSelect' | 'disconnected';
  priority: number;
  tone: AlertTone;
  title: string;
  actionLabel?: string;
  target?: NavTarget;
  deadlineAt?: number;
  ballotId?: string;
  createdAt: number;
}

export interface TransientBannerItem {
  id: string;
  type: 'newClue' | 'hostWhisper' | 'phaseChanged' | 'merged';
  title: string;
  count: number;
  target: NavTarget;
  createdAt: number;
  expiresAt: number;
}

export interface AlertQueueState {
  openedAt: number;
  seenIds: ReadonlySet<string>;
  persistentQueue: readonly PersistentAlertItem[];
  banner: TransientBannerItem | null;
  shouldCloseHost: boolean;
  closeReason: 'gameStarted' | 'roomClosed' | 'kicked' | null;
}

const PERSISTENT_PRIORITY: Record<PersistentAlertItem['type'], number> = {
  ballotOpened: 40,
  gameStarted: 35,
  roleSelect: 30,
  disconnected: 20,
};

/**
 * 固定通用文案，绝不包含私聊正文、发送者、角色名或线索名（防泄密底线）。
 */
export function getSafeAlertCopy(type: HostEventType): { title: string; actionLabel?: string } {
  switch (type) {
    case 'ballotOpened':
      return { title: '主局发起密投，请前往参与', actionLabel: '立即前往' };
    case 'gameStarted':
      return { title: '正式开局，正在返回主局', actionLabel: '立即前往' };
    case 'roleSelect':
      return { title: '选角已开放，请前往选角', actionLabel: '立即前往' };
    case 'disconnected':
      return { title: '连接已断开，正在重连' };
    case 'reconnected':
      return { title: '已重新连上主持电脑' };
    case 'newClue':
      return { title: '有新线索', actionLabel: '立即前往' };
    case 'hostWhisper':
      return { title: '主持人发来私聊', actionLabel: '立即前往' };
    case 'phaseChanged':
      return { title: '阶段已更新', actionLabel: '立即前往' };
    case 'roomClosed':
      return { title: '当前房间已关闭' };
    case 'kicked':
      return { title: '座位状态已变更，已返回主局' };
    case 'ballotClosed':
      return { title: '密投已结束' };
  }
}

export function defaultTargetForEvent(event: HostEvent): NavTarget {
  if (event.target) return event.target;
  switch (event.type) {
    case 'ballotOpened':
      return event.ballotId ? { kind: 'ballot', ballotId: event.ballotId } : { kind: 'talk' };
    case 'roleSelect':
      return { kind: 'roleSelect' };
    case 'newClue':
      return { kind: 'cards' };
    case 'hostWhisper':
      return { kind: 'whisper' };
    case 'phaseChanged':
      return { kind: 'phase' };
    default:
      return { kind: 'shell' };
  }
}

export function createAlertQueueState(openedAt = Date.now()): AlertQueueState {
  return {
    openedAt,
    seenIds: new Set<string>(),
    persistentQueue: [],
    banner: null,
    shouldCloseHost: false,
    closeReason: null,
  };
}

function sortPersistent(items: readonly PersistentAlertItem[]): readonly PersistentAlertItem[] {
  return [...items].sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
}

export function getActivePersistentAlert(state: AlertQueueState): PersistentAlertItem | null {
  return state.persistentQueue[0] ?? null;
}

export interface CountdownCalibrationSource {
  status: string;
  remainingSeconds: number;
  targetUtc?: string | null;
  totalSeconds?: number;
  version?: number;
}

export function computeServerNowFromCountdown(
  countdown: CountdownCalibrationSource | null | undefined,
  anchorLocalMs: number | null,
  localNowMs = Date.now(),
): number {
  if (
    countdown &&
    countdown.status === 'Running' &&
    countdown.targetUtc &&
    anchorLocalMs !== null
  ) {
    const targetMs = Date.parse(countdown.targetUtc);
    if (Number.isFinite(targetMs)) {
      const serverAtAnchor = targetMs - countdown.remainingSeconds * 1000;
      const elapsed = Math.max(0, localNowMs - anchorLocalMs);
      return serverAtAnchor + elapsed;
    }
  }
  return localNowMs;
}

export function getCountdownRemainingSeconds(
  deadlineAt: number | undefined,
  serverNowMs: number,
): number | null {
  if (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt)) {
    return null;
  }
  return Math.max(0, Math.ceil((deadlineAt - serverNowMs) / 1000));
}

export function isBallotUrgent(
  deadlineAt: number | undefined,
  serverNowMs: number,
): boolean {
  const remaining = getCountdownRemainingSeconds(deadlineAt, serverNowMs);
  return remaining !== null && remaining <= BALLOT_URGENT_THRESHOLD_SECONDS;
}

export function formatBannerCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function enqueueHostEvent(
  state: AlertQueueState,
  event: HostEvent,
  now = Date.now(),
  options: { bannerTtlMs?: number; mergeWindowMs?: number } = {},
): AlertQueueState {
  const bannerTtlMs = options.bannerTtlMs ?? BANNER_AUTO_DISMISS_MS;
  const mergeWindowMs = options.mergeWindowMs ?? BANNER_MERGE_WINDOW_MS;

  // 已展示/已处理/已忽略的同一 id 不再出现
  if (state.seenIds.has(event.id)) {
    return state;
  }

  // 打开小游戏之前的旧事件不补弹；仍在进行的密投和选角除外
  const receivedAt = event.receivedAt ?? now;
  const isOngoingAllowed = event.type === 'ballotOpened' || event.type === 'roleSelect';
  if (receivedAt < state.openedAt && !isOngoingAllowed) {
    const nextSeen = new Set(state.seenIds);
    nextSeen.add(event.id);
    return { ...state, seenIds: nextSeen };
  }

  const nextSeen = new Set(state.seenIds);
  nextSeen.add(event.id);

  switch (event.type) {
    case 'roomClosed':
    case 'kicked': {
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: [],
        banner: null,
        shouldCloseHost: true,
        closeReason: event.type,
      };
    }

    case 'gameStarted': {
      const copy = getSafeAlertCopy('gameStarted');
      const item: PersistentAlertItem = {
        id: event.id,
        type: 'gameStarted',
        priority: PERSISTENT_PRIORITY.gameStarted,
        tone: 'urgent',
        title: copy.title,
        actionLabel: copy.actionLabel,
        target: defaultTargetForEvent(event),
        createdAt: now,
      };
      const filtered = state.persistentQueue.filter((x) => x.type !== 'gameStarted');
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: sortPersistent([...filtered, item]),
        shouldCloseHost: true,
        closeReason: 'gameStarted',
      };
    }

    case 'ballotOpened': {
      const copy = getSafeAlertCopy('ballotOpened');
      const ballotId = event.ballotId ?? (event.target?.kind === 'ballot' ? event.target.ballotId : undefined);
      const item: PersistentAlertItem = {
        id: event.id,
        type: 'ballotOpened',
        priority: PERSISTENT_PRIORITY.ballotOpened,
        tone: 'urgent',
        title: copy.title,
        actionLabel: copy.actionLabel,
        target: defaultTargetForEvent(event),
        deadlineAt: event.deadlineAt,
        ballotId,
        createdAt: now,
      };
      const filtered = state.persistentQueue.filter(
        (x) => !(x.type === 'ballotOpened' && ballotId && x.ballotId === ballotId),
      );
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: sortPersistent([...filtered, item]),
      };
    }

    case 'ballotClosed': {
      const ballotId = event.ballotId ?? (event.target?.kind === 'ballot' ? event.target.ballotId : undefined);
      const filtered = state.persistentQueue.filter((x) => {
        if (x.type !== 'ballotOpened') return true;
        if (!ballotId) return false;
        return x.ballotId !== ballotId;
      });
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: filtered,
      };
    }

    case 'roleSelect': {
      const copy = getSafeAlertCopy('roleSelect');
      const item: PersistentAlertItem = {
        id: event.id,
        type: 'roleSelect',
        priority: PERSISTENT_PRIORITY.roleSelect,
        tone: 'urgent',
        title: copy.title,
        actionLabel: copy.actionLabel,
        target: defaultTargetForEvent(event),
        createdAt: now,
      };
      const filtered = state.persistentQueue.filter((x) => x.type !== 'roleSelect');
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: sortPersistent([...filtered, item]),
      };
    }

    case 'disconnected': {
      const copy = getSafeAlertCopy('disconnected');
      const item: PersistentAlertItem = {
        id: event.id,
        type: 'disconnected',
        priority: PERSISTENT_PRIORITY.disconnected,
        tone: 'offline',
        title: copy.title,
        createdAt: now,
      };
      const filtered = state.persistentQueue.filter((x) => x.type !== 'disconnected');
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: sortPersistent([...filtered, item]),
      };
    }

    case 'reconnected': {
      // 移除断线细条，不另弹横幅
      const filtered = state.persistentQueue.filter((x) => x.type !== 'disconnected');
      return {
        ...state,
        seenIds: nextSeen,
        persistentQueue: filtered,
      };
    }

    case 'newClue':
    case 'hostWhisper':
    case 'phaseChanged': {
      const activeBanner = state.banner && state.banner.expiresAt > now ? state.banner : null;
      if (activeBanner && now - activeBanner.createdAt <= mergeWindowMs) {
        const nextCount = activeBanner.count + 1;
        return {
          ...state,
          seenIds: nextSeen,
          banner: {
            id: `${activeBanner.id}+${event.id}`,
            type: 'merged',
            title: `有 ${nextCount} 条新动态`,
            count: nextCount,
            target: { kind: 'shell' },
            createdAt: activeBanner.createdAt,
            expiresAt: now + bannerTtlMs,
          },
        };
      }
      const copy = getSafeAlertCopy(event.type);
      return {
        ...state,
        seenIds: nextSeen,
        banner: {
          id: event.id,
          type: event.type,
          title: copy.title,
          count: 1,
          target: defaultTargetForEvent(event),
          createdAt: now,
          expiresAt: now + bannerTtlMs,
        },
      };
    }
  }
}

export function dismissPersistentAlert(state: AlertQueueState, id: string): AlertQueueState {
  const nextSeen = new Set(state.seenIds);
  nextSeen.add(id);
  return {
    ...state,
    seenIds: nextSeen,
    persistentQueue: state.persistentQueue.filter((item) => item.id !== id),
  };
}

export function dismissBanner(state: AlertQueueState): AlertQueueState {
  if (!state.banner) return state;
  return {
    ...state,
    banner: null,
  };
}

export function tickAlertQueue(state: AlertQueueState, now = Date.now()): AlertQueueState {
  if (state.banner && state.banner.expiresAt <= now) {
    return {
      ...state,
      banner: null,
    };
  }
  return state;
}
