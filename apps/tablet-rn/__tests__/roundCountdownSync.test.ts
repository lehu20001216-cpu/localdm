import {
  computeRoundCountdownRemainingSeconds,
  createRoundCountdownAnchor,
  createRoundCountdownWarningState,
  evaluateRoundCountdownWarning,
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

describe('Tablet round countdown warning threshold deduplication & re-arm', () => {
  it('does not re-fire 5m or 1m warnings across pause and resume when version increments', () => {
    let state = createRoundCountdownWarningState();
    const running5m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 295,
      targetUtc: '2026-06-01T12:04:55.000Z',
      version: 1,
    };

    // First crossing below 5m fires once.
    let res = evaluateRoundCountdownWarning(state, running5m, 295);
    state = res.nextState;
    expect(res.threshold).toBe('5m');
    expect(res.message).toBe('本环节剩余不足 5 分钟');

    // Pause increments version -> no warning.
    const paused5m: RoundCountdown = {
      status: 'Paused',
      totalSeconds: 600,
      remainingSeconds: 290,
      targetUtc: null,
      version: 2,
    };
    res = evaluateRoundCountdownWarning(state, paused5m, 290);
    state = res.nextState;
    expect(res.threshold).toBeNull();
    expect(res.message).toBeNull();

    // Resume increments version while still <= 300s -> must NOT re-fire 5m.
    const resumed5m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 290,
      targetUtc: '2026-06-01T12:05:10.000Z',
      version: 3,
    };
    res = evaluateRoundCountdownWarning(state, resumed5m, 290);
    state = res.nextState;
    expect(res.threshold).toBeNull();
    expect(res.message).toBeNull();

    // Crossing below 1m fires once.
    res = evaluateRoundCountdownWarning(state, resumed5m, 55);
    state = res.nextState;
    expect(res.threshold).toBe('1m');
    expect(res.message).toBe('本环节剩余不足 1 分钟');

    // Pause & resume while <= 60s -> must NOT re-fire 1m.
    const paused1m: RoundCountdown = {
      status: 'Paused',
      totalSeconds: 600,
      remainingSeconds: 50,
      targetUtc: null,
      version: 4,
    };
    res = evaluateRoundCountdownWarning(state, paused1m, 50);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    const resumed1m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 50,
      targetUtc: '2026-06-01T12:09:50.000Z',
      version: 5,
    };
    res = evaluateRoundCountdownWarning(state, resumed1m, 50);
    state = res.nextState;
    expect(res.threshold).toBeNull();
    expect(res.message).toBeNull();
  });

  it('does not re-fire 5m warning when extending stays within <= 300s (e.g. 120s -> 180s)', () => {
    let state = createRoundCountdownWarningState();
    const running: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 120,
      targetUtc: '2026-06-01T12:02:00.000Z',
      version: 1,
    };

    let res = evaluateRoundCountdownWarning(state, running, 120);
    state = res.nextState;
    expect(res.threshold).toBe('5m');

    const extendedWithin5m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 660,
      remainingSeconds: 180,
      targetUtc: '2026-06-01T12:03:00.000Z',
      version: 2,
    };
    res = evaluateRoundCountdownWarning(state, extendedWithin5m, 180);
    state = res.nextState;
    expect(res.threshold).toBeNull();
    expect(res.message).toBeNull();
  });

  it('re-arms and fires once again after extending back above 300s or 60s and dropping below', () => {
    let state = createRoundCountdownWarningState();
    const initial: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 299,
      targetUtc: '2026-06-01T12:04:59.000Z',
      version: 1,
    };

    // Fire 5m then 1m.
    let res = evaluateRoundCountdownWarning(state, initial, 299);
    state = res.nextState;
    expect(res.threshold).toBe('5m');

    res = evaluateRoundCountdownWarning(state, initial, 59);
    state = res.nextState;
    expect(res.threshold).toBe('1m');

    // Extend +1m to 119s (above 60s, still <= 300s): re-arms 1m, does NOT re-fire 5m.
    const extendedAbove1m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 660,
      remainingSeconds: 119,
      targetUtc: '2026-06-01T12:06:59.000Z',
      version: 2,
    };
    res = evaluateRoundCountdownWarning(state, extendedAbove1m, 119);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    // Dropping below 60s again fires 1m once.
    res = evaluateRoundCountdownWarning(state, extendedAbove1m, 60);
    state = res.nextState;
    expect(res.threshold).toBe('1m');
    res = evaluateRoundCountdownWarning(state, extendedAbove1m, 59);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    // Extend +5m to 359s (above 300s): re-arms both 5m and 1m.
    const extendedAbove5m: RoundCountdown = {
      status: 'Running',
      totalSeconds: 960,
      remainingSeconds: 359,
      targetUtc: '2026-06-01T12:11:59.000Z',
      version: 3,
    };
    res = evaluateRoundCountdownWarning(state, extendedAbove5m, 359);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    // Dropping below 300s again fires 5m once.
    res = evaluateRoundCountdownWarning(state, extendedAbove5m, 300);
    state = res.nextState;
    expect(res.threshold).toBe('5m');
    res = evaluateRoundCountdownWarning(state, extendedAbove5m, 299);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    // Expire fires 0m once; extending back above 0s re-arms 0m.
    const expired: RoundCountdown = {
      status: 'Expired',
      totalSeconds: 960,
      remainingSeconds: 0,
      targetUtc: null,
      version: 4,
    };
    res = evaluateRoundCountdownWarning(state, expired, 0);
    state = res.nextState;
    expect(res.threshold).toBe('0m');
    res = evaluateRoundCountdownWarning(state, expired, 0);
    state = res.nextState;
    expect(res.threshold).toBeNull();

    const extendedAfterExpire: RoundCountdown = {
      status: 'Running',
      totalSeconds: 1020,
      remainingSeconds: 60,
      targetUtc: '2026-06-01T12:13:00.000Z',
      version: 5,
    };
    res = evaluateRoundCountdownWarning(state, extendedAfterExpire, 60);
    state = res.nextState;
    expect(res.threshold).toBe('1m');

    res = evaluateRoundCountdownWarning(state, extendedAfterExpire, 0);
    state = res.nextState;
    expect(res.threshold).toBe('0m');
  });

  it('resets all fired warning flags cleanly on cancel and allows a new timer to fire', () => {
    let state = createRoundCountdownWarningState();
    const timer1: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 200,
      targetUtc: '2026-06-01T12:03:20.000Z',
      version: 1,
    };
    let res = evaluateRoundCountdownWarning(state, timer1, 200);
    state = res.nextState;
    expect(res.threshold).toBe('5m');

    // Cancel clears state and signals reset.
    res = evaluateRoundCountdownWarning(state, null, null);
    state = res.nextState;
    expect(res.reset).toBe(true);
    expect(res.threshold).toBeNull();
    expect(state).toEqual({ fired5m: false, fired1m: false, fired0m: false });

    // New timer fires 5m cleanly.
    const timer2: RoundCountdown = {
      status: 'Running',
      totalSeconds: 600,
      remainingSeconds: 250,
      targetUtc: '2026-06-01T12:10:00.000Z',
      version: 2,
    };
    res = evaluateRoundCountdownWarning(state, timer2, 250);
    state = res.nextState;
    expect(res.reset).toBe(false);
    expect(res.threshold).toBe('5m');
  });
});
