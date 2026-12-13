import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { AppState } from '../src/data/appState';
import type { LiveEventsConnector } from '../src/data/liveEvents';
import { parsePrivateMessage, parsePublicMessage } from '../src/data/models';

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    arrayBuffer: async () => bytes.buffer,
    text: async () => text,
  };
}

describe('Rich Chat Blocks 数据契约、SSE 与 AppState 状态', () => {
  test('parsePublicMessage 与 parsePrivateMessage 保留并校验 blocks', () => {
    const pub = parsePublicMessage({
      sequence: 10,
      author: 'Host',
      kind: 'HostReply',
      text: '请看线索卡',
      createdAt: '2026-12-01T10:00:00Z',
      blocks: [
        { kind: 'text', text: '请看 **线索卡**' },
        {
          kind: 'clue_card',
          cards: [
            { cardId: 'card-1', label: '书房记事', side: 'front', hasBack: true },
            { cardId: '', label: '无效卡' },
          ],
        },
        { kind: 'entity_link', targetType: 'manual_page', targetId: 'manual', label: '手册第2页', page: 2 },
        { kind: 'entity_link', targetType: 'unknown_type', targetId: 'x', label: '忽略' },
        { kind: 'action_card', proposalKind: 'AdvancePhase', label: '推进到下一环节' },
      ],
    });

    expect(pub.blocks).toEqual([
      { kind: 'text', text: '请看 **线索卡**' },
      { kind: 'clue_card', cards: [{ cardId: 'card-1', label: '书房记事', side: 'front', hasBack: true }] },
      { kind: 'entity_link', targetType: 'manual_page', targetId: 'manual', label: '手册第2页', page: 2 },
      { kind: 'action_card', proposalKind: 'AdvancePhase', label: '推进到下一环节' },
    ]);

    const priv = parsePrivateMessage({
      sequence: 3,
      role: 'assistant',
      text: '私聊回复',
      createdAt: '2026-12-01T10:01:00Z',
      blocks: [
        { kind: 'clue_card', cards: [{ cardId: 'card-5', label: '旧照片', side: 'back' }] },
        { kind: 'entity_link', targetType: 'role_page', targetId: 'role-1', label: '角色本第4页', page: 4 },
      ],
    });

    expect(priv?.blocks).toEqual([
      { kind: 'clue_card', cards: [{ cardId: 'card-5', label: '旧照片', side: 'back' }] },
      { kind: 'entity_link', targetType: 'role_page', targetId: 'role-1', label: '角色本第4页', page: 4 },
    ]);

    const plain = parsePublicMessage({
      sequence: 11,
      author: 'Player',
      kind: 'PlayerSpeech',
      text: '纯文本消息',
      createdAt: '2026-12-01T10:02:00Z',
    });
    expect(plain.blocks).toBeUndefined();
  });

  test('SSE 增量 whisper 事件直接保留 blocks', async () => {
    const sseBodyText =
      'id: 9\n' +
      'event: whisper\n' +
      'data: {"type":"whisper","message":{"sequence":5,"role":"assistant","text":"看这张卡","createdAt":"2026-12-01T10:03:00Z","blocks":[{"kind":"clue_card","cards":[{"cardId":"card-5","label":"旧照片"}]}]}}\n\n';

    const connector: LiveEventsConnector = async () => {
      const payload = new TextEncoder().encode(sseBodyText);
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(payload);
          } else {
            controller.close();
          }
        },
      });
      return { status: 200, body };
    };

    const fetchImpl: FetchLike = async (input) => {
      const url = new URL(input);
      if (url.pathname === '/tablet/join') return jsonResponse({ ok: true });
      if (url.pathname === '/tablet/catalog') {
        return jsonResponse({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 2,
          sessionId: 's-sse',
          roles: [{ roleId: 'role-1', displayName: '角色1' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
          isAdmin: false,
        });
      }
      if (url.pathname === '/tablet/role/book') {
        return jsonResponse({ roleId: 'role-1', storyTitle: '测试本', chapters: [], sourcePageCount: 2, openedPages: 2 });
      }
      if (url.pathname === '/tablet/role/progress') return jsonResponse({});
      if (url.pathname === '/tablet/public') {
        return jsonResponse({ sessionId: 's-sse', generation: 2, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (url.pathname === '/tablet/ui') {
        return jsonResponse({ sessionId: 's-sse', contentGeneration: 2, phaseId: 'p1', revision: 1, phaseTitle: '第一幕', phases: [], controls: [] });
      }
      if (url.pathname === '/tablet/floor') return jsonResponse({ generation: 2, version: 1, queue: [] });
      if (url.pathname === '/tablet/whisper') {
        return jsonResponse({ sessionId: 's-sse', generation: 2, roleId: 'role-1', messages: [] });
      }
      return jsonResponse({}, 404);
    };

    const state = new AppState();
    state.setTestTransport({ fetchFn: fetchImpl, liveConnector: connector });
    await state.connect('pc:5188');

    for (let i = 0; i < 60 && state.whisperMessages.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(state.whisperMessages).toHaveLength(1);
    expect(state.whisperMessages[0]?.blocks).toEqual([
      { kind: 'clue_card', cards: [{ cardId: 'card-5', label: '旧照片' }] },
    ]);
    state.dispose();
  });

  test('say 与 whisper 支持附带 attachedCardId 发送', async () => {
    const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (init?.method === 'POST') posted.push({ path: url.pathname, body });

      if (url.pathname === '/tablet/catalog') {
        return jsonResponse({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 1,
          sessionId: 's1',
          roles: [{ roleId: 'role-1', displayName: '角色1' }],
          cards: [{ cardId: 'card-2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: false }],
          claimedRoles: ['role-1'],
          mine: 'role-1',
          isAdmin: false,
        });
      }
      if (url.pathname === '/tablet/role/book') {
        return jsonResponse({ roleId: 'role-1', storyTitle: '测试本', chapters: [], sourcePageCount: 2, openedPages: 2 });
      }
      if (url.pathname === '/tablet/role/progress') return jsonResponse({});
      if (url.pathname === '/tablet/public') {
        return jsonResponse({ sessionId: 's1', generation: 1, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (url.pathname === '/tablet/ui') {
        return jsonResponse({ sessionId: 's1', contentGeneration: 1, phaseId: 'p1', revision: 1, phaseTitle: '第一幕', phases: [], controls: [] });
      }
      if (url.pathname === '/tablet/floor') return jsonResponse({ generation: 1, version: 1, queue: [] });
      if (url.pathname === '/tablet/whisper' && init?.method === 'GET') {
        return jsonResponse({ sessionId: 's1', generation: 1, roleId: 'role-1', messages: [] });
      }
      if (url.pathname === '/tablet/say') {
        return jsonResponse({ ok: true, message: '已发送' });
      }
      if (url.pathname === '/tablet/whisper' && init?.method === 'POST') {
        return jsonResponse({
          ok: true,
          reply: { sequence: 2, role: 'assistant', text: '收到引用', createdAt: '2026-12-01T10:05:00Z' },
        });
      }
      return jsonResponse({}, 404);
    };

    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'dev-1', fetchImpl, 'sec-1');
    state.stage = 'waitingStory';
    await state.poll();

    const sayRes = await state.say('看这张水迹', { attachedCardId: 'card-2' });
    expect(sayRes.ok).toBe(true);

    const whisperRes = await state.whisper('私聊问这张水迹', { attachedCardId: 'card-2' });
    expect(whisperRes.ok).toBe(true);
    expect(state.whisperMessages[0]?.blocks).toEqual([
      { kind: 'text', text: '私聊问这张水迹' },
      { kind: 'clue_card', cards: [{ cardId: 'card-2', label: '窗台水迹', hasBack: false }] },
    ]);

    expect(posted).toEqual([
      {
        path: '/tablet/say',
        body: { text: '看这张水迹', sessionId: 's1', generation: 1, roleId: 'role-1', attachedCardId: 'card-2' },
      },
      {
        path: '/tablet/whisper',
        body: { text: '私聊问这张水迹', sessionId: 's1', generation: 1, roleId: 'role-1', attachedCardId: 'card-2' },
      },
    ]);
    state.dispose();
  });

  test('inspectCard 失败保留首次时间、同局去重、demo 跳过与角色隔离', async () => {
    let failNext = false;
    const inspectCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/inspect')) {
        if (failNext) throw new Error('network down');
        const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        inspectCalls.push({ path: url.pathname, body });
        return jsonResponse({ ok: true, inspected: true, roleId: state.myRoleId,
          cardId: 'card-1', claimEpoch: 8 }, 200);
      }
      return jsonResponse({}, 404);
    };

    const state = new AppState();
    state.loadFixtures();
    state.myRoleId = 'role-3';
    state.api = new TabletApi('http://pc:5188/', 'dev-1', fetchImpl, 'sec-1');

    Object.assign(state, { _sessionId: 'receipt-test', _generation: 12 });
    state.catalog.taskIdentity = { sessionId: 'receipt-test', generation: 12, roleId: 'role-3',
      claimEpoch: 8, transitionEpoch: 1, instanceId: 'instance' };
    // Keep the original timestamp and source when reattempting after a failure.
    failNext = true;
    await expect(state.inspectCard('card-1', 'chat')).resolves.toBeUndefined();
    expect(inspectCalls).toHaveLength(0);

    // 成功后同角色同局去重
    failNext = false;
    await state.inspectCard('card-1', 'chat');
    await state.inspectCard('card-1', 'cards');
    expect(inspectCalls).toHaveLength(1);
    expect(inspectCalls[0]).toEqual({
      path: '/tablet/cards/card-1/inspect',
      body: { source: 'chat', claimEpoch: 8, generation: 12, sessionId: 'receipt-test', firstSeenAt: expect.any(String) },
    });

    // 切换角色后重新允许上报
    state.myRoleId = 'role-4';
    state.catalog.taskIdentity.roleId = 'role-4';
    await state.inspectCard('card-1', 'whisper');
    expect(inspectCalls).toHaveLength(2);
    expect(inspectCalls[1]).toEqual({
      path: '/tablet/cards/card-1/inspect',
      body: { source: 'whisper', claimEpoch: 8, generation: 12, sessionId: 'receipt-test', firstSeenAt: expect.any(String) },
    });

    // demo 模式下跳过真实网络请求
    state.showDemoMode = true;
    await state.inspectCard('card-2', 'chat');
    expect(inspectCalls).toHaveLength(2);
    state.dispose();
  });

  test('jumpToCard 与 jumpToPage 正确切换栏目和页码', () => {
    const state = new AppState();
    state.loadFixtures();
    state.myRoleId = 'role-3';
    state.viewingTruthInHandbook = true;

    state.jumpToCard('card-4');
    expect(state.section).toBe('cards');
    expect(state.pendingFocusCardId).toBe('card-4');

    state.clearPendingFocusCard();
    expect(state.pendingFocusCardId).toBeNull();

    state.jumpToPage('manual', 3);
    expect(state.section).toBe('manual');
    expect(state.viewingTruthInHandbook).toBe(false);
    expect(state.handbookPage).toBe(3);

    state.jumpToPage('role', 5);
    expect(state.section).toBe('book');
    expect(state.page).toBe(5);
    state.dispose();
  });

  test('requestHint 向 /tablet/hint 提交权威身份并在未认领或忙碌时拒绝', async () => {
    const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (init?.method === 'POST') posted.push({ path: url.pathname, body });

      if (url.pathname === '/tablet/catalog') {
        return jsonResponse({
          storyTitle: '测试本',
          storyState: 'Ready',
          generation: 2,
          sessionId: 's-hint',
          roles: [{ roleId: 'role-1', displayName: '角色1' }],
          cards: [],
          claimedRoles: ['role-1'],
          mine: 'role-1',
          isAdmin: false,
        });
      }
      if (url.pathname === '/tablet/role/book') {
        return jsonResponse({ roleId: 'role-1', storyTitle: '测试本', chapters: [], sourcePageCount: 1, openedPages: 1 });
      }
      if (url.pathname === '/tablet/role/progress') return jsonResponse({});
      if (url.pathname === '/tablet/public') {
        return jsonResponse({ sessionId: 's-hint', generation: 2, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (url.pathname === '/tablet/ui') {
        return jsonResponse({ sessionId: 's-hint', contentGeneration: 2, phaseId: 'p1', revision: 1, phaseTitle: '第一幕', phases: [], controls: [] });
      }
      if (url.pathname === '/tablet/floor') return jsonResponse({ generation: 2, version: 1, queue: [] });
      if (url.pathname === '/tablet/whisper') {
        return jsonResponse({ sessionId: 's-hint', generation: 2, roleId: 'role-1', messages: [] });
      }
      if (url.pathname === '/tablet/hint') {
        return jsonResponse({ ok: true, code: 'ACCEPTED', message: '已请求提示' }, 202);
      }
      return jsonResponse({}, 404);
    };

    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'dev-1', fetchImpl, 'sec-1');

    // 未认领角色时直接拦截
    const noRole = await state.requestHint();
    expect(noRole.ok).toBe(false);
    expect(posted).toHaveLength(0);

    state.stage = 'waitingStory';
    await state.poll();

    const okRes = await state.requestHint();
    expect(okRes).toEqual({ ok: true, message: '已请求提示' });
    expect(state.hostBusy).toBe(true);
    expect(posted).toEqual([
      {
        path: '/tablet/hint',
        body: { sessionId: 's-hint', generation: 2, roleId: 'role-1' },
      },
    ]);

    // 忙碌期间再次点击被拦截
    const busyRes = await state.requestHint();
    expect(busyRes.ok).toBe(false);
    expect(posted).toHaveLength(1);
    state.dispose();
  });
});
