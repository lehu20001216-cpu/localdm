import {
  type FetchLike,
  TabletApi,
} from '../src/data/api';
import {
  parseTabletSubmissionsSnapshot,
  type TabletSubmissionsSnapshot,
} from '../src/data/models';

const snapshot = {
  ok: true,
  code: 'OK',
  message: '已同步私密提交状态。',
  sessionId: 'session-1',
  generation: 4,
  phaseId: 'phase-discuss',
  revision: 7,
  items: [
    {
      submissionId: 'door-code',
      title: '输入暗号',
      kind: 'Passcode',
      options: [],
      allowMultiple: false,
      mySubmission: null,
      submittedCount: 1,
      requiredCount: 6,
      allCollected: false,
      revealed: false,
      acceptedAnswers: ['server-only-answer'],
    },
  ],
};

test('parses only safe prompt fields and anonymous progress', () => {
  const parsed = parseTabletSubmissionsSnapshot(snapshot);
  expect(parsed).not.toBeNull();
  expect(parsed?.items[0]?.kind).toBe('Passcode');
  expect(parsed?.items[0]?.submittedCount).toBe(1);
  expect(Object.hasOwn(parsed?.items[0] ?? {}, 'acceptedAnswers')).toBe(false);
});

test('posts the player-scoped submission context and parses the private receipt', async () => {
  const requests: { input: string; body: string }[] = [];
  const fetcher: FetchLike = async (input, init) => {
    requests.push({ input, body: typeof init?.body === 'string' ? init.body : '' });
    return {
      status: 200,
      headers: { get: () => 'application/json' },
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => JSON.stringify({
        ok: true,
        code: 'SUBMITTED',
        message: '已私密提交。',
        sessionId: 'session-1',
        generation: 4,
        phaseId: 'phase-discuss',
        revision: 7,
        item: {
          submissionId: 'door-code',
          title: '输入暗号',
          kind: 'Passcode',
          options: [],
          allowMultiple: false,
          mySubmission: { values: ['private-answer'], submittedAt: '2026-12-02T00:00:00Z' },
          submittedCount: 1,
          requiredCount: 6,
          allCollected: false,
          revealed: false,
        },
      }),
    };
  };
  const api = new TabletApi('http://127.0.0.1:5188', 'device-secret-1234567890', fetcher);
  const context = {
    sessionId: 'session-1',
    generation: 4,
    phaseId: 'phase-discuss',
    revision: 7,
    roleId: 'role-a',
  };

  const result = await api.submitSubmission('door-code', context, ['private-answer']);

  expect(result.status).toBe(200);
  expect(result.body?.ok).toBe(true);
  expect(result.body?.item?.mySubmission?.values).toEqual(['private-answer']);
  expect(requests[0]?.input).toContain('/tablet/submissions/door-code');
  expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual({ values: ['private-answer'], ...context });
});

test('keeps the snapshot shape aligned with its validated response type', () => {
  const parsed: TabletSubmissionsSnapshot | null = parseTabletSubmissionsSnapshot(snapshot);
  expect(parsed?.phaseId).toBe('phase-discuss');
});
