import type { useAppState } from '../../data/AppStateContext';
import type { ClueCard } from '../../data/models';

export function orderCards(cards: readonly ClueCard[]): ClueCard[] {
  const groups = new Map<string, ClueCard[]>();
  for (const c of cards) {
    const list = groups.get(c.groupName) ?? [];
    list.push(c);
    groups.set(c.groupName, list);
  }
  const ordered: ClueCard[] = [];
  for (const list of groups.values()) {
    const normal = list.filter((c) => !c.displayName.includes('秘密'));
    const secret = list.filter((c) => c.displayName.includes('秘密'));
    ordered.push(...normal, ...secret);
  }
  return ordered;
}

// 只保存编号，不保留跨局的卡片快照。释放后重领同角色也要清空。
export function comparisonScope(app: ReturnType<typeof useAppState>) {
  return JSON.stringify([app.taskIdentityEpoch, app.networkImageVersion,
    app.catalog.sessionId, app.catalog.generation, app.myRoleId]);
}

// 持久化线索收藏的稳定作用域：仅使用服务端稳定会话/座位标识，绝不包含内存态
// taskIdentityEpoch 或 networkImageVersion，避免局内重连或重启后丢失收藏。
export function clueBookmarkScope(app: Pick<ReturnType<typeof useAppState>, 'catalog' | 'myRoleId'>) {
  return JSON.stringify([
    app.catalog.sessionId ?? '',
    app.catalog.generation,
    app.myRoleId ?? '',
    app.catalog.taskIdentity?.claimEpoch ?? 0,
  ]);
}
