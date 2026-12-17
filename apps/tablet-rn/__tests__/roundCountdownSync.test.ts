import { parseTableUi } from '../src/data/models';

describe('Tablet round countdown projection parsing', () => {
  it('parses running, paused, and expired countdown snapshots along with phaseElapsedSeconds', () => {
    const running = parseTableUi({
      sessionId: 's1',
      contentGeneration: 1,
      phaseId: 'p1',
      revision: 3,
      phaseTitle: '搜证',
      phaseIndex: 1,
      phaseCount: 4,
      phaseElapsedSeconds: 95,
      countdown: {
        status: 'Running',
        totalSeconds: 600,
        remainingSeconds: 510,
        targetUtc: '2026-06-01T12:10:00.000Z',
        version: 2,
      },
    });

    expect(running.phaseElapsedSeconds).toBe(95);
    expect(running.countdown).toEqual({
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 510,
      targetUtc: '2026-06-01T12:10:00.000Z',
      version: 2,
    });

    const paused = parseTableUi({
      sessionId: 's1',
      phaseTitle: '搜证',
      countdown: {
        status: 'Paused',
        totalSeconds: 600,
        remainingSeconds: 225,
        targetUtc: null,
        version: 3,
      },
    });
    expect(paused.countdown).toEqual({
      status: 'Paused',
      totalSeconds: 600,
      remainingSeconds: 225,
      targetUtc: null,
      version: 3,
    });
  });

  it('returns null countdown for missing or invalid payloads', () => {
    const missing = parseTableUi({ sessionId: 's1', phaseTitle: '搜证' });
    expect(missing.countdown).toBeNull();
    expect(missing.phaseElapsedSeconds).toBeUndefined();

    const invalid = parseTableUi({
      sessionId: 's1',
      phaseTitle: '搜证',
      countdown: { status: 'Unknown', totalSeconds: 10 },
    });
    expect(invalid.countdown).toBeNull();
  });
});
