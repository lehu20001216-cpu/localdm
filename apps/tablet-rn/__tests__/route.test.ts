import { publicCacheKey, roleCacheKey, routeFor, storyOpenKey, type RouteLocalInput, type RouteSnapshotInput } from '../src/data/route';
import { parsePublicReaderManifest } from '../src/data/readerManifest';

function snap(over: Partial<RouteSnapshotInput> = {}): RouteSnapshotInput {
  return {
    storyState: 'None',
    mine: null,
    storyTitle: '',
    sessionId: null,
    generation: 1,
    packageId: null,
    storyId: null,
    sessionStarted: false,
    ...over,
  };
}

function local(over: Partial<RouteLocalInput> = {}): RouteLocalInput {
  return {
    connected: true,
    isAdmin: false,
    openedKey: null,
    readerSnapshotRestored: false,
    downloadSkipped: false,
    downloadDisabled: false,
    readerCacheAvailable: false,
    cacheComplete: false,
    myRoleId: null,
    waitingForSeats: false,
    ...over,
  };
}

describe('routeFor — docs/tablet-entry-state-table.md 第 4 节表驱动覆盖', () => {
  const storyA = snap({
    storyState: 'Ready',
    storyTitle: '剧本A',
    packageId: 'pkg-a',
    sessionId: 'sess-1',
    generation: 1,
    sessionStarted: false,
  });
  const storyAOpenKey = storyOpenKey(storyA);

  const storyB = snap({
    storyState: 'Ready',
    storyTitle: '剧本B',
    packageId: 'pkg-b',
    sessionId: 'sess-2',
    generation: 2,
    sessionStarted: false,
  });

  test.each([
    [
      '第 1 行：连上，电脑无本，本机是管理员 -> lobby',
      snap({ storyState: 'None' }),
      local({ connected: true, isAdmin: true }),
      'lobby',
    ],
    [
      '第 2 行：连上，电脑无本，本机不是管理员 -> waitingStory',
      snap({ storyState: 'None' }),
      local({ connected: true, isAdmin: false }),
      'waitingStory',
    ],
    [
      '第 2b 行：电脑 Preparing，非管理员 -> waitingStory（并入）',
      snap({ storyState: 'Preparing', storyTitle: '剧本A', packageId: 'pkg-a' }),
      local({ connected: true, isAdmin: false }),
      'waitingStory',
    ],
    [
      '第 2c 行：电脑 Preparing，管理员 -> lobby（已选定等待）',
      snap({ storyState: 'Preparing', storyTitle: '剧本A', packageId: 'pkg-a' }),
      local({ connected: true, isAdmin: true }),
      'lobby',
    ],
    [
      '第 3 行：连上时电脑记得本机角色且已开局，角色本已下完 -> inGame（跳过「打开了」）',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, openedKey: null, readerCacheAvailable: true, cacheComplete: true }),
      'inGame',
    ],
    [
      '第 3b 行：连上时电脑记得本机角色且已开局，角色本未下完 -> downloading',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, openedKey: null, readerCacheAvailable: true, cacheComplete: false }),
      'downloading',
    ],
    [
      '第 4 行：管理员大厅按住选定后，快照仍为 None/Preparing -> 留在 lobby',
      snap({ storyState: 'None' }),
      local({ connected: true, isAdmin: true }),
      'lobby',
    ],
    [
      '第 5 行：电脑开本（本机未看过此开本标识且无角色） -> opened',
      storyA,
      local({ connected: true, isAdmin: false, openedKey: null }),
      'opened',
    ],
    [
      '第 6 行：在「打开了」页点「选角」，记下 openedKey -> pickRole',
      storyA,
      local({ connected: true, openedKey: storyAOpenKey }),
      'pickRole',
    ],
    [
      '第 7 行：认领成功但本局未开始（等人） -> pickRole',
      snap({ ...storyA, mine: 'r1', sessionStarted: false }),
      local({ connected: true, myRoleId: 'r1', waitingForSeats: true }),
      'pickRole',
    ],
    [
      '第 8 行：局中补位认领成功，角色本未下完 -> downloading',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', waitingForSeats: false, readerCacheAvailable: true, cacheComplete: false }),
      'downloading',
    ],
    [
      '第 8c 行：刚认领、下载清单还没查 -> downloading（不先闪角色本）',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', readerCacheAvailable: false, readerCachePending: true }),
      'downloading',
    ],
    [
      '第 8d 行：清单查过但电脑不给下载 -> inGame',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', readerCacheAvailable: false, readerCachePending: false }),
      'inGame',
    ],
    [
      '第 8b 行：局中补位认领成功，角色本已下完 -> inGame',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', waitingForSeats: false, readerCacheAvailable: true, cacheComplete: true }),
      'inGame',
    ],
    [
      '第 9 行：认领冲突 409 后无角色 -> 留在 pickRole',
      storyA,
      local({ connected: true, openedKey: storyAOpenKey, myRoleId: null }),
      'pickRole',
    ],
    [
      '第 10 行：座位齐，电脑开始本局 -> inGame 或 downloading',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', waitingForSeats: false, readerCacheAvailable: true, cacheComplete: false }),
      'downloading',
    ],
    [
      '第 11 行：下载页点「先进去」（downloadSkipped） -> inGame',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', readerCacheAvailable: true, cacheComplete: false, downloadSkipped: true }),
      'inGame',
    ],
    [
      '第 11b 行：偏好「不下载」（downloadDisabled） -> inGame',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', readerCacheAvailable: true, cacheComplete: false, downloadDisabled: true }),
      'inGame',
    ],
    [
      '第 12 行：电脑释放本机座位（mine=null，本机仍留旧角色 myRoleId，已看过开本） -> pickRole（退回提示由 AppState 产生）',
      snap({ ...storyA, mine: null, sessionStarted: true }),
      local({ connected: true, openedKey: storyAOpenKey, myRoleId: 'r1' }),
      'pickRole',
    ],
    [
      '第 13 行：本机座位被接管（mine=null，已清角色，已看过开本） -> pickRole（接管提示由 AppState 产生）',
      snap({ ...storyA, mine: null, sessionStarted: true }),
      local({ connected: true, openedKey: storyAOpenKey, myRoleId: null }),
      'pickRole',
    ],
    [
      '第 14 行：inGame 管理员点控场「切换剧本」（电脑快照尚未换本） -> 不直接改状态，留在 inGame',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, isAdmin: true, openedKey: storyAOpenKey, myRoleId: 'r1', readerCacheAvailable: true, cacheComplete: true }),
      'inGame',
    ],
    [
      '第 15 行：电脑换本（包标识或代次变化，openedKey 仍为旧本） -> opened',
      storyB,
      local({ connected: true, openedKey: storyAOpenKey, myRoleId: null }),
      'opened',
    ],
    [
      '第 16 行：电脑结束本局或重开（storyState=None，管理员保留身份） -> lobby',
      snap({ storyState: 'None' }),
      local({ connected: true, isAdmin: true, openedKey: null, myRoleId: null }),
      'lobby',
    ],
    [
      '第 16b 行：电脑结束本局或重开（非管理员） -> waitingStory',
      snap({ storyState: 'None' }),
      local({ connected: true, isAdmin: false, openedKey: null, myRoleId: null }),
      'waitingStory',
    ],
    [
      '第 17 行：临时断线（connected 仍为 true，保持连接对象） -> 保持原状态',
      snap({ ...storyA, mine: 'r1', sessionStarted: true }),
      local({ connected: true, myRoleId: 'r1', readerCacheAvailable: true, cacheComplete: true }),
      'inGame',
    ],
    [
      '第 18 行：电脑重启后返回无本快照 -> 由电脑快照重新判定为 lobby/waitingStory',
      snap({ storyState: 'None', sessionId: null, generation: 0 }),
      local({ connected: true, isAdmin: false, openedKey: storyAOpenKey, myRoleId: null }),
      'waitingStory',
    ],
    [
      '第 19 行：换电脑或断开（connected=false，无离线快照） -> connect',
      storyA,
      local({ connected: false, readerSnapshotRestored: false }),
      'connect',
    ],
    [
      '第 20 行：冷启动无网但有离线快照 -> inGame（只读）',
      snap({ storyState: 'None' }),
      local({ connected: false, readerSnapshotRestored: true }),
      'inGame',
    ],
  ])('%s', (_name, snapshot, loc, expected) => {
    expect(routeFor(snapshot, loc)).toBe(expected);
  });

  test('缓存键：公开层不含角色，角色层包含角色；换本或换代次都会变', () => {
    const a1 = publicCacheKey({ packageId: 'pkg-a', generation: 1, storyTitle: 'A' });
    const a2 = publicCacheKey({ packageId: 'pkg-a', generation: 2, storyTitle: 'A' });
    const b1 = publicCacheKey({ packageId: 'pkg-b', generation: 1, storyTitle: 'B' });
    expect(a1).not.toBe(a2);
    expect(a1).not.toBe(b1);
    expect(roleCacheKey({ packageId: 'pkg-a', generation: 1, storyTitle: 'A' }, 'r1')).toBe(`${a1}|r1`);
    expect(roleCacheKey({ packageId: 'pkg-a', generation: 1, storyTitle: 'A' }, 'r2')).toBe(`${a1}|r2`);
  });

  test('parsePublicReaderManifest 拒绝混入角色本或真相页', () => {
    expect(parsePublicReaderManifest({
      sessionId: 's1',
      generation: 1,
      storyTitle: '剧本A',
      publicHandbookPageCount: 1,
      items: [
        { path: '/tablet/handbook/source/1', version: 'v1', size: 100 },
        { path: '/tablet/cards/c1/front', version: 'v2', size: 200 },
      ],
    })?.items).toHaveLength(2);

    expect(parsePublicReaderManifest({
      sessionId: 's1',
      generation: 1,
      storyTitle: '剧本A',
      publicHandbookPageCount: 1,
      items: [{ path: '/tablet/role/source/1', version: 'v1', size: 100 }],
    })).toBeNull();

    expect(parsePublicReaderManifest({
      sessionId: 's1',
      generation: 1,
      storyTitle: '剧本A',
      publicHandbookPageCount: 1,
      items: [{ path: '/tablet/truth/source/1', version: 'v1', size: 100 }],
    })).toBeNull();
  });
});
