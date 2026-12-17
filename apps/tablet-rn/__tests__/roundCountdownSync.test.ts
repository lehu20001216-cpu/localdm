import {
  computeRoundCountdownRemainingSeconds,
  createRoundCountdownAnchor,
  parseTableUi,
  roundCountdownTransitionKey,
  type RoundCountdown,
} from '../src/data/models';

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

  it('anchors local deadline to receivedAtMs + remainingSeconds when tablet clock is skewed from host', () => {
    // Host clock is 2026-06-01T12:00:00Z, started a 5-minute countdown targeting 12:05:00Z.
    const running: RoundCountdown = {
      status: 'Running',
      totalSeconds: 300,
      remainingSeconds: 300,
      targetUtc: '2026-06-01T12:05:00.000Z',
      version: 1,
    };

    // Tablet clock is 12 minutes AHEAD of host (Date.parse(targetUtc) - Date.now() would be -420s).
    const skewedAheadReceivedAtMs = Date.parse('2026-06-01T12:12:00.000Z');
    const aheadAnchor = createRoundCountdownAnchor(running, skewedAheadReceivedAtMs);
    expect(aheadAnchor).toEqual({
      transitionKey: roundCountdownTransitionKey(running),
      deadlineMs: skewedAheadReceivedAtMs + 300_000,
    });
    expect(computeRoundCountdownRemainingSeconds(running, skewedAheadReceivedAtMs, aheadAnchor)).toBe(300);
    expect(computeRoundCountdownRemainingSeconds(running, skewedAheadReceivedAtMs + 45_000, aheadAnchor)).toBe(255);
    expect(computeRoundCountdownRemainingSeconds(running, skewedAheadReceivedAtMs + 305_000, aheadAnchor)).toBe(0);

    // Tablet clock is 15 minutes BEHIND host (Date.parse(targetUtc) - Date.now() would be +1200s).
    const skewedBehindReceivedAtMs = Date.parse('2026-06-01T11:45:00.000Z');
    const behindAnchor = createRoundCountdownAnchor(running, skewedBehindReceivedAtMs);
    expect(computeRoundCountdownRemainingSeconds(running, skewedBehindReceivedAtMs, behindAnchor)).toBe(300);
    expect(computeRoundCountdownRemainingSeconds(running, skewedBehindReceivedAtMs + 120_000, behindAnchor)).toBe(180);

    // Extending produces a new transitionKey and re-anchors cleanly.
    const extended: RoundCountdown = {
      status: 'Running',
      totalSeconds: 360,
      remainingSeconds: 240,
      targetUtc: '2026-06-01T12:06:00.000Z',
      version: 2,
    };
    expect(roundCountdownTransitionKey(extended)).not.toBe(roundCountdownTransitionKey(running));
    // Before re-anchoring, stale anchor is ignored and snapshot remainingSeconds is used.
    expect(computeRoundCountdownRemainingSeconds(extended, skewedBehindReceivedAtMs + 120_000, behindAnchor)).toBe(240);
    const extendedAnchor = createRoundCountdownAnchor(extended, skewedBehindReceivedAtMs + 120_000);
    expect(computeRoundCountdownRemainingSeconds(extended, skewedBehindReceivedAtMs + 130_000, extendedAnchor)).toBe(230);

    // Paused and expired snapshots ignore local clock drift.
    const paused: RoundCountdown = { status: 'Paused', totalSeconds: 360, remainingSeconds: 230, targetUtc: null, version: 3 };
    expect(computeRoundCountdownRemainingSeconds(paused, skewedAheadReceivedAtMs + 999_000, extendedAnchor)).toBe(230);
    const expired: RoundCountdown = { status: 'Expired', totalSeconds: 360, remainingSeconds: 0, targetUtc: null, version: 4 };
    expect(computeRoundCountdownRemainingSeconds(expired, skewedBehindReceivedAtMs, extendedAnchor)).toBe(0);
  });
});
