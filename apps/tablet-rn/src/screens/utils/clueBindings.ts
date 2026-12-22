import type { ImageSource } from 'expo-image';
import { useMemo } from 'react';
import type { useAppState } from '../../data/AppStateContext';
import type { ClueCard, ClueGroupMeta } from '../../data/models';
import { seatImageSource } from '../../data/pageImages';
import { clueGroupFlowRank } from '../../utils/clueIndex';
import type { Owner } from '../../v3/clueLayout';

export function orderCards(
  cards: readonly ClueCard[],
  clueGroups?: readonly ClueGroupMeta[],
): ClueCard[] {
  const groups = new Map<string, ClueCard[]>();
  const firstIndex = new Map<string, number>();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!;
    if (!firstIndex.has(c.groupName)) firstIndex.set(c.groupName, i);
    const list = groups.get(c.groupName) ?? [];
    list.push(c);
    groups.set(c.groupName, list);
  }
  const metaOrder = new Map<string, number>();
  if (clueGroups) {
    for (const g of clueGroups) {
      if (g.rawKey) metaOrder.set(g.rawKey, g.sortOrder);
    }
  }
  const groupKeys = [...groups.keys()];
  const hasExplicitOrder = groupKeys.some(k => {
    if (metaOrder.has(k)) return true;
    const firstCard = groups.get(k)?.[0];
    return typeof firstCard?.groupSortOrder === 'number';
  });
  const hasDirtyNames = groupKeys.some(k => /[\\/／]|^\d+[.\-_、]/u.test(k));
  if (hasExplicitOrder || hasDirtyNames) {
    groupKeys.sort((a, b) => {
      const aSort = metaOrder.get(a) ?? groups.get(a)?.[0]?.groupSortOrder ?? null;
      const bSort = metaOrder.get(b) ?? groups.get(b)?.[0]?.groupSortOrder ?? null;
      if (aSort !== null && bSort !== null && aSort !== bSort) return aSort - bSort;
      if (aSort !== null && bSort === null) return -1;
      if (aSort === null && bSort !== null) return 1;
      const aRank = clueGroupFlowRank(a);
      const bRank = clueGroupFlowRank(b);
      if (aRank !== bRank) return aRank - bRank;
      return (firstIndex.get(a) ?? 0) - (firstIndex.get(b) ?? 0);
    });
  }
  const ordered: ClueCard[] = [];
  const bySourceOrder = (a: ClueCard, b: ClueCard) => a.sourceOrder - b.sourceOrder;
  for (const key of groupKeys) {
    const list = groups.get(key)!;
    const normal = list.filter((c) => !c.displayName.includes('秘密')).sort(bySourceOrder);
    const secret = list.filter((c) => c.displayName.includes('秘密')).sort(bySourceOrder);
    ordered.push(...normal, ...secret);
  }
  return ordered;
}

/** 同桌的人和头像。私下发的线索按角色查归谁。 */
export function useRoleFaces(app: ReturnType<typeof useAppState>) {
  const mine = app.catalog.mine || app.myRoleId || null;
  return useMemo(() => {
    const roleById = new Map<string, Owner>();
    for (const r of app.catalog.roles ?? []) {
      const face: ImageSource | null = r.seatImage ? seatImageSource(app.api, r.seatImage) ?? null : null;
      roleById.set(r.roleId, { id: r.roleId, name: r.displayName, face, mine: r.roleId === mine });
    }
    return { roleById, people: [...roleById.values()].map(({ name, face }) => ({ name, face })) };
  }, [app.api, app.catalog.roles, mine]);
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
