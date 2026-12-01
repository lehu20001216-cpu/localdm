import { AppState } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('WhisperChannel 平板私聊', () => {
  test('私聊请求使用 60 秒超时', async () => {
    const timerSpy = jest.spyOn(globalThis, 'setTimeout');
    try {
      const api = new TabletApi('http://pc:5188/', 'synthetic-device', async () => jsonResponse({ ok: true }));
      await api.post('/tablet/whisper', { text: '合成私聊问题' });
      expect(timerSpy).toHaveBeenLastCalledWith(expect.any(Function), 60000);
      api.close();
    } finally {
      timerSpy.mockRestore();
    }
  });

  test('恢复本角色私聊历史并从独立接口发送，公屏消息与忙碌状态不变', async () => {
    const calls: Array<{ path: string; method: string; body: string | null }> = [];
    const history: unknown[] = [
      { sequence: 1, role: 'user', text: '合成私聊问题一', createdAt: '2026-12-01T10:00:00Z' },
      { sequence: 2, role: 'assistant', text: '合成私聊回答一', createdAt: '2026-12-01T10:00:00Z' },
    ];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : null;
      calls.push({ path: url.pathname, method, body });
      if (url.pathname === '/tablet/catalog') {
        return jsonResponse({
          storyTitle: '合成私聊测试本',
          storyState: 'Ready',
          generation: 4,
          sessionId: 'synthetic-session',
          roles: [{ roleId: 'role-a', displayName: '合成角色A' }],
          cards: [],
          claimedRoles: ['role-a'],
          mine: 'role-a',
          isAdmin: false,
        });
      }
      if (url.pathname === '/tablet/role/book') {
        return jsonResponse({ roleId: 'role-a', storyTitle: '合成私聊测试本', chapters: [], sourcePageCount: 0, openedPages: 0 });
      }
      if (url.pathname === '/tablet/role/progress') return jsonResponse({});
      if (url.pathname === '/tablet/public') {
        return jsonResponse({ sessionId: 'synthetic-session', generation: 4, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
      }
      if (url.pathname === '/tablet/ui') {
        return jsonResponse({ sessionId: 'synthetic-session', contentGeneration: 4, phaseId: 'synthetic-phase', revision: 1, phaseTitle: '合成环节', phases: [], controls: [] });
      }
      if (url.pathname === '/tablet/floor') return jsonResponse({ generation: 4, version: 1, queue: [] });
      if (url.pathname === '/tablet/whisper' && method === 'GET') {
        return jsonResponse({ sessionId: 'synthetic-session', generation: 4, roleId: 'role-a', messages: history });
      }
      if (url.pathname === '/tablet/whisper' && method === 'POST') {
        const decoded: unknown = body === null ? null : JSON.parse(body);
        const requestBody = isRecord(decoded) ? decoded : null;
        expect(requestBody?.roleId).toBe('role-a');
        expect(requestBody?.sessionId).toBe('synthetic-session');
        expect(requestBody?.generation).toBe(4);
        const reply = { sequence: 4, role: 'assistant', text: '合成私聊回答二', createdAt: '2026-12-01T10:01:00Z' };
        history.push(
          { sequence: 3, role: 'user', text: '合成私聊问题二', createdAt: reply.createdAt },
          reply,
        );
        return jsonResponse({ ok: true, code: 'OK', message: '已发送私聊', reply });
      }
      return jsonResponse({ ok: false }, 404);
    };

    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'synthetic-device', fetchImpl, 'synthetic-secret');
    state.stage = 'waitingStory';
    await state.poll();
    for (let i = 0; i < 100 && state.whisperMessages.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));

    expect(state.stage).toBe('inGame');
    expect(state.whisperMessages.map((message) => message.text)).toEqual(['合成私聊问题一', '合成私聊回答一']);
    const result = await state.whisper('合成私聊问题二');

    expect(result).toEqual({ ok: true, message: '已发送私聊' });
    expect(state.whisperMessages.map((message) => message.text)).toEqual([
      '合成私聊问题一',
      '合成私聊回答一',
      '合成私聊问题二',
      '合成私聊回答二',
    ]);
    expect(state.messages).toEqual([]);
    expect(state.hostBusy).toBe(false);
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/tablet/whisper']);
    state.dispose();
  });

  test('未认领或失去角色时，私聊页面自动回落到对话页', async () => {
    const state = new AppState();
    state.select('whisper');
    expect(state.section).toBe('talk');

    state.myRoleId = 'role-a';
    state.select('whisper');
    expect(state.section).toBe('whisper');

    state.myRoleId = null;
    expect(state.section).toBe('talk');

    state.myRoleId = 'role-a';
    state.select('whisper');
    expect(state.section).toBe('whisper');
    await state.disconnect();
    expect(state.section).toBe('talk');
    state.dispose();
  });
});
