import type { Stage } from './models';

export interface RouteSnapshotInput {
  storyState: string; // 'None' | 'Preparing' | 'Ready'
  mine: string | null;
  storyTitle: string;
  sessionId: string | null;
  generation: number;
  packageId?: string | null;
  storyId?: string | null;
  sessionStarted?: boolean;
}

export interface RouteLocalInput {
  /** 是否已连接电脑（api !== null；临时断线重连时仍为 true，以保持原状态）。 */
  connected: boolean;
  isAdmin: boolean;
  /** 本机已点击「选角」看过的开本标识。 */
  openedKey: string | null;
  /** 冷启动无网时恢复了本地离线快照。 */
  readerSnapshotRestored: boolean;
  /** 用户点过「先进去」或下载已完成自动跳过。 */
  downloadSkipped: boolean;
  /** 用户按授权身份勾选过「不下载」。 */
  downloadDisabled: boolean;
  /** 本机已具备离线下载清单能力。 */
  readerCacheAvailable: boolean;
  /** 刚认领角色、下载清单还没查过：先停在下载页，免得角色本闪一下。 */
  readerCachePending?: boolean;
  /** 角色本及公开层是否已全部下载完。 */
  cacheComplete: boolean;
  /** 当前本机已认领/已加载的角色。 */
  myRoleId: string | null;
  /** 已认领且本局尚未开始，停在选角页「等人」状态。 */
  waitingForSeats: boolean;
  /** 本角色已就绪进入阅读态，短暂重连或缓存标记抖动时不再踢回下载页。 */
  inGameLatched?: boolean;
}

/** 当前开本的唯一标识（用于区分「打开了」是否看过及换本）。 */
export function storyOpenKey(snapshot: Pick<
  RouteSnapshotInput,
  'packageId' | 'storyId' | 'storyTitle' | 'sessionId' | 'generation'
>): string {
  const pkg = snapshot.packageId || snapshot.storyId || snapshot.storyTitle || '';
  return `${pkg}|${snapshot.generation}|${snapshot.sessionId ?? ''}`;
}

/** 公开层缓存键：包标识 + 代次。 */
export function publicCacheKey(snapshot: Pick<
  RouteSnapshotInput,
  'packageId' | 'storyId' | 'storyTitle' | 'generation'
>): string {
  const pkg = snapshot.packageId || snapshot.storyId || snapshot.storyTitle || '';
  return `${pkg}|${snapshot.generation}`;
}

/** 角色层缓存键：包标识 + 代次 + 角色。 */
export function roleCacheKey(
  snapshot: Pick<RouteSnapshotInput, 'packageId' | 'storyId' | 'storyTitle' | 'generation'>,
  roleId: string,
): string {
  return `${publicCacheKey(snapshot)}|${roleId}`;
}

/**
 * 唯一路由判定函数（规格 docs/tablet-entry-state-table.md 第 3 节）。
 * 所有开局阶段页面跳转均由本函数从电脑快照与本机事实推导。
 */
export function routeFor(
  snapshot: RouteSnapshotInput,
  local: RouteLocalInput,
): Stage {
  if (!local.connected) {
    return local.readerSnapshotRestored ? 'inGame' : 'connect';
  }
  if (snapshot.storyState === 'None' || snapshot.storyState === 'Preparing') {
    return local.isAdmin ? 'lobby' : 'waitingStory';
  }
  if (!snapshot.mine) {
    const key = storyOpenKey(snapshot);
    return local.openedKey !== key ? 'opened' : 'pickRole';
  }
  if (local.waitingForSeats) {
    return 'pickRole';
  }
  if (
    !local.inGameLatched &&
    (local.readerCacheAvailable || local.readerCachePending) &&
    !local.cacheComplete &&
    !local.downloadSkipped &&
    !local.downloadDisabled
  ) {
    return 'downloading';
  }
  return 'inGame';
}
