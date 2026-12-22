import { AppState, hasPendingWhisperUserMessage, isPendingWhisperConfirmed } from '../src/data/appState';
import { TabletApi, type FetchLike, type HttpResponseLike } from '../src/data/api';
import { getPref, resetMemoryKeyValueStore, setPref } from '../src/data/storage';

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
    state.skipDownload();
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

  test('refreshWhispers clears pendingWhisper and streamingWhisper when polling confirms the turn, preventing 60s lock', async () => {
    let rejectStalledPost!: (err: Error) => void;
    const history: unknown[] = [
      { sequence: 1, role: 'user', text: '旧问题', createdAt: '2026-12-01T10:00:00Z' },
      { sequence: 2, role: 'assistant', text: '旧回复', createdAt: '2026-12-01T10:00:00Z' },
    ];
    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      const method = init?.method ?? 'GET';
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
      if (url.pathname === '/tablet/whisper' && method === 'GET') {
        return jsonResponse({ sessionId: 'synthetic-session', generation: 4, roleId: 'role-a', messages: history });
      }
      if (url.pathname === '/tablet/whisper' && method === 'POST') {
        // Simulate a stalled HTTP POST that hangs until timeout after SSE drops
        return new Promise((_resolve, reject) => {
          rejectStalledPost = reject;
        });
      }
      return jsonResponse({ ok: false }, 404);
    };

    const state = new AppState();
    state.api = new TabletApi('http://pc:5188/', 'synthetic-device', fetchImpl, 'synthetic-secret');
    state.stage = 'waitingStory';
    await state.poll();
    for (let i = 0; i < 100 && state.whisperMessages.length === 0; i++) await new Promise((r) => setTimeout(r, 5));

    // Start a whisper whose HTTP POST stalls
    const sendPromise = state.whisper('新私聊问题', { requestId: 'req-stalled-1' });
    expect(state.pendingWhisper?.requestId).toBe('req-stalled-1');
    expect(state.pendingWhisper?.baseSequence).toBe(2);
    state.streamingWhisper = { requestId: 'req-stalled-1', text: '正在流式回复...' };

    // Server has persisted both user message and assistant reply; polling fetches them
    history.push(
      { sequence: 3, role: 'user', text: '新私聊问题', createdAt: '2026-12-01T10:01:00Z' },
      { sequence: 4, role: 'assistant', text: '已落盘的私聊回复', createdAt: '2026-12-01T10:01:01Z' },
    );

    await (state as unknown as { refreshWhispers: (api: TabletApi) => Promise<void> }).refreshWhispers(state.api);

    expect(state.pendingWhisper).toBeNull();
    expect(state.streamingWhisper).toBeNull();
    expect(state.whisperMessages.map((m) => m.text)).toEqual(['旧问题', '旧回复', '新私聊问题', '已落盘的私聊回复']);

    // Even when the stalled POST later rejects (e.g., 60s timeout), it resolves ok without false error
    rejectStalledPost(new Error('timeout'));
    const sendResult = await sendPromise;
    expect(sendResult.ok).toBe(true);
    expect(state.pendingWhisper).toBeNull();
    state.dispose();
  });

  test('hasPendingWhisperUserMessage and isPendingWhisperConfirmed respect baseSequence', () => {
    const messages = [
      { sequence: 1, role: 'user' as const, text: '重复提问', createdAt: new Date() },
      { sequence: 2, role: 'assistant' as const, text: '旧回复', createdAt: new Date() },
    ];
    expect(hasPendingWhisperUserMessage(messages, { text: '重复提问', baseSequence: 2 })).toBe(false);
    expect(isPendingWhisperConfirmed(messages, { text: '重复提问', baseSequence: 2 })).toBe(false);

    const withNewUser = [
      ...messages,
      { sequence: 3, role: 'user' as const, text: '重复提问', createdAt: new Date() },
    ];
    expect(hasPendingWhisperUserMessage(withNewUser, { text: '重复提问', baseSequence: 2 })).toBe(true);
    expect(isPendingWhisperConfirmed(withNewUser, { text: '重复提问', baseSequence: 2 })).toBe(false);

    const withNewReply = [
      ...withNewUser,
      { sequence: 4, role: 'assistant' as const, text: '新回复', createdAt: new Date() },
    ];
    expect(isPendingWhisperConfirmed(withNewReply, { text: '重复提问', baseSequence: 2 })).toBe(true);
  });

  test('readingLayout, paperTone, and flipMode persist via setPref and hydrate via getPref', async () => {
    resetMemoryKeyValueStore();
    const state = new AppState();
    state.setReadingLayout('spread');
    state.setPaperTone('dark');
    state.setFlipMode('tap');
    await Promise.resolve();

    expect(await getPref('localdm.readingLayout')).toBe('spread');
    expect(await getPref('localdm.paperTone')).toBe('night');
    expect(await getPref('localdm.flipMode')).toBe('tap');

    // Demo mode must not overwrite persisted preferences
    state.showDemoMode = true;
    state.setReadingLayout('fit');
    state.setPaperTone('eye');
    state.setFlipMode('slide');
    await Promise.resolve();
    expect(await getPref('localdm.readingLayout')).toBe('spread');
    expect(await getPref('localdm.paperTone')).toBe('night');
    expect(await getPref('localdm.flipMode')).toBe('tap');

    // Hydrate into a fresh AppState instance
    const reloaded = new AppState();
    await reloaded.loadLocalPrefs();
    expect(reloaded.readingLayout).toBe('spread');
    expect(reloaded.paperTone).toBe('night');
    expect(reloaded.flipMode).toBe('tap');

    // Invalid stored values fall back to defaults (dark mode defaults to soft)
    await setPref('localdm.readingLayout', 'invalid');
    await setPref('localdm.paperTone', 'invalid');
    await setPref('localdm.flipMode', 'invalid');
    const fallback = new AppState();
    await fallback.loadLocalPrefs();
    expect(fallback.readingLayout).toBe('orig');
    expect(fallback.paperTone).toBe('soft');
    expect(fallback.flipMode).toBe('slide');

    state.dispose();
    reloaded.dispose();
    fallback.dispose();
  });
});
