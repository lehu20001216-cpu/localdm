import { AppState } from '../src/data/appState';
import type { FetchLike, HttpResponseLike } from '../src/data/api';
import type { LiveEventsConnector } from '../src/data/liveEvents';
import { parsePrivateMessage } from '../src/data/models';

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

const BASE_FETCH: FetchLike = async (input) => {
  const url = new URL(input);
  if (url.pathname === '/tablet/join') return jsonResponse({ ok: true });
  if (url.pathname === '/tablet/catalog') {
    return jsonResponse({
      storyTitle: '测试本',
      storyState: 'Ready',
      generation: 2,
      sessionId: 's-audio',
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
    return jsonResponse({ sessionId: 's-audio', generation: 2, messages: [], nextSequence: 0, host: { busy: false, speaking: false } });
  }
  if (url.pathname === '/tablet/ui') {
    return jsonResponse({ sessionId: 's-audio', contentGeneration: 2, phaseId: 'p1', revision: 1, phaseTitle: '第一幕', phases: [], controls: [] });
  }
  if (url.pathname === '/tablet/floor') return jsonResponse({ generation: 2, version: 1, queue: [] });
  if (url.pathname === '/tablet/whisper') {
    return jsonResponse({ sessionId: 's-audio', generation: 2, roleId: 'role-1', messages: [] });
  }
  return jsonResponse({}, 404);
};

describe('定向私发音频：解析与未读提醒', () => {
  test('audio_clip 块可解析，缺 url 的块被丢掉', () => {
    const message = parsePrivateMessage({
      sequence: 7,
      role: 'assistant',
      text: '给你一段只有你能听的录音',
      createdAt: '2026-12-02T10:00:00Z',
      blocks: [
        {
          kind: 'audio_clip',
          cueId: 'act1-private',
          label: '只给甲',
          url: '/tablet/audio/act1-private',
          durationSeconds: 42,
          targetRoleId: 'role-1',
        },
        { kind: 'audio_clip', cueId: 'broken', label: '坏块' },
      ],
    });

    expect(message?.blocks).toEqual([
      {
        kind: 'audio_clip',
        cueId: 'act1-private',
        label: '只给甲',
        url: '/tablet/audio/act1-private',
        durationSeconds: 42,
        targetRoleId: 'role-1',
      },
    ]);
  });

  test('不在私聊页时收到 DM 主动私发只加未读红点，进入私聊页清零', async () => {
    const sseBodyText =
      'id: 9\n' +
      'event: whisper\n' +
      'data: {"type":"whisper","message":{"sequence":5,"role":"assistant","text":"只有你能听","createdAt":"2026-12-02T10:03:00Z","blocks":[{"kind":"audio_clip","cueId":"act1-private","label":"只给甲","url":"/tablet/audio/act1-private"}]}}\n\n';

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

    const state = new AppState();
    state.setTestTransport({ fetchFn: BASE_FETCH, liveConnector: connector });
    await state.connect('pc:5188');

    for (let i = 0; i < 60 && state.whisperMessages.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    // 停在别的页面时只记一条未读，不强弹遮挡阅读。
    expect(state.section).not.toBe('whisper');
    expect(state.unreadWhisper).toBe(1);
    expect(state.whisperMessages).toHaveLength(1);

    state.select('whisper');
    expect(state.unreadWhisper).toBe(0);
    state.dispose();
  });
});
