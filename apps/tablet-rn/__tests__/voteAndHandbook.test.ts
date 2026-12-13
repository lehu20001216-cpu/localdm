import { AppState } from '../src/data/appState';
import { TabletApi, type HttpResponseLike } from '../src/data/api';
import { parseTableUi } from '../src/data/models';

function res(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  return {
    status,
    headers: { get: () => 'application/json' },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text,
  };
}

describe('投票、手册与举手队列', () => {
  test('相同标题的两个投票环节通过 voteRoundId 区分且不串票', () => {
    const ui1 = parseTableUi({
      sessionId: 's1',
      contentGeneration: 1,
      phaseId: 'vote-1',
      revision: 5,
      voteRoundId: 's1:vote-1:5',
      phaseTitle: '投票',
      phaseIndex: 3,
      phaseCount: 5,
      phases: [],
      controlsNote: '',
      pendingMaterialCount: 0,
      releasedMaterialCount: 0,
    });
    const ui2 = parseTableUi({
      sessionId: 's1',
      contentGeneration: 1,
      phaseId: 'vote-2',
      revision: 9,
      voteRoundId: 's1:vote-2:9',
      phaseTitle: '投票',
      phaseIndex: 4,
      phaseCount: 5,
      phases: [],
      controlsNote: '',
      pendingMaterialCount: 0,
      releasedMaterialCount: 0,
    });
    expect(ui1.phaseTitle).toBe(ui2.phaseTitle);
    expect(ui1.voteRoundId).not.toBe(ui2.voteRoundId);
  });

  test('暂停/恢复保持已投票状态，新轮次 voteRoundId 变更后重置可投', async () => {
    let revision = 2;
    let voteRoundId = 's1:vote:1';
    const state = new AppState();
    state.loadFixtures();
    const catJson = {
      storyTitle: '测试剧本',
      storyState: 'Ready',
      generation: 1,
      sessionId: 's1',
      mine: 'r1',
      claimedRoles: ['r1'],
      roles: [{ roleId: 'r1', displayName: '角色1' }],
      cards: [],
    };
    state.api = new TabletApi('http://127.0.0.1:1/', 'dev-1', async (url) => {
      const path = new URL(url).pathname;
      if (path === '/tablet/catalog') return res(catJson);
      if (path === '/tablet/role/book') {
        return res({ roleId: 'r1', storyTitle: '测试剧本', chapters: [], sourcePageCount: 3, publicHandbookPageCount: 5, truthUnlocked: true, truthPageCount: 2, openedPages: 0 });
      }
      if (path === '/tablet/role/progress') return res({}, 404);
      if (path === '/tablet/vote') return res({ ok: true, submittedCount: 1, requiredCount: 4, completed: false });
      if (path === '/tablet/public') return res({ sessionId: 's1', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      if (path === '/tablet/ui') {
        return res({
          sessionId: 's1',
          contentGeneration: 1,
          phaseId: 'vote',
          revision,
          voteRoundId,
          phaseTitle: '投票',
          phaseIndex: 1,
          phaseCount: 2,
          phases: [],
          controls: [{ kind: 'SubmitVote', label: '投票', visible: true, enabled: true }],
          controlsNote: '',
          pendingMaterialCount: 0,
          releasedMaterialCount: 0,
        });
      }
      if (path === '/tablet/floor') return res({ generation: 1, version: 1, queue: [] });
      return res({});
    });
    state.stage = 'waitingStory';
    await state.poll();
    expect(state.stage).toBe('inGame');

    const voted = await state.submitVote('r2');
    expect(voted.ok).toBe(true);
    expect(state.hasVotedThisPhase).toBe(true);

    // 暂停恢复：revision 变但 voteRoundId 不变 -> 保持已投票
    revision = 4;
    await state.poll();
    expect(state.hasVotedThisPhase).toBe(true);

    // 新一轮投票 -> 重置为未投票
    voteRoundId = 's1:vote:2';
    await state.poll();
    expect(state.hasVotedThisPhase).toBe(false);
    state.dispose();
  });

  test('V1 手册与真相随时可切换、无锁', async () => {
    const state = new AppState();
    state.loadFixtures();
    expect(state.handbookPageCount).toBe(12);
    expect(state.truthUnlocked).toBe(true);
    expect(state.truthPageCount).toBe(6);

    state.setViewingTruthInHandbook(true);
    expect(state.viewingTruthInHandbook).toBe(true);
    state.setTruthPage(4);
    expect(state.truthPage).toBe(4);
    state.setViewingTruthInHandbook(false);
    expect(state.viewingTruthInHandbook).toBe(false);
    state.setHandbookPage(8);
    expect(state.handbookPage).toBe(8);
    state.dispose();
  });

  test('举手队列本地与服务端动作', async () => {
    const state = new AppState();
    state.loadFixtures();
    state.myRoleId = 'role-3';
    state.floorQueue = [];

    await state.changeFloor('raise');
    expect(state.floorQueue.map((r) => r.roleId)).toEqual(['role-3']);
    await state.changeFloor('lower');
    expect(state.floorQueue).toHaveLength(0);

    await state.changeFloor('raise');
    await state.changeFloor('skip');
    expect(state.floorQueue).toHaveLength(0);
    state.dispose();
  });
});
