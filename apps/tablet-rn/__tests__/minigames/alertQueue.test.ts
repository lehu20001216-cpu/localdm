import {
  BANNER_AUTO_DISMISS_MS,
  computeServerNowFromCountdown,
  createAlertQueueState,
  dismissBanner,
  dismissPersistentAlert,
  enqueueHostEvent,
  formatBannerCountdown,
  getActivePersistentAlert,
  getCountdownRemainingSeconds,
  isBallotUrgent,
  tickAlertQueue,
} from '../../src/features/minigames/host/alertQueue';

describe('minigames alertQueue', () => {
  it('deduplicates events by id and never re-shows dismissed alerts', () => {
    let state = createAlertQueueState(1000);
    state = enqueueHostEvent(state, { id: 'b1', type: 'ballotOpened', ballotId: 'b1', receivedAt: 1100 }, 1100);
    expect(getActivePersistentAlert(state)?.id).toBe('b1');

    state = dismissPersistentAlert(state, 'b1');
    expect(getActivePersistentAlert(state)).toBeNull();

    // 同一 id 再次到达不得重新弹出
    state = enqueueHostEvent(state, { id: 'b1', type: 'ballotOpened', ballotId: 'b1', receivedAt: 1200 }, 1200);
    expect(getActivePersistentAlert(state)).toBeNull();
  });

  it('does not replay historical events from before opening, except ongoing ballot/roleSelect', () => {
    let state = createAlertQueueState(5000);
    // 打开前的旧线索与旧私聊不补弹
    state = enqueueHostEvent(state, { id: 'old-clue', type: 'newClue', receivedAt: 4000 }, 5000);
    state = enqueueHostEvent(state, { id: 'old-whisper', type: 'hostWhisper', receivedAt: 4500 }, 5000);
    expect(state.banner).toBeNull();

    // 仍在进行的密投允许展示
    state = enqueueHostEvent(state, { id: 'live-ballot', type: 'ballotOpened', ballotId: 'b2', receivedAt: 4900 }, 5000);
    expect(getActivePersistentAlert(state)?.type).toBe('ballotOpened');
  });

  it('orders persistent alerts by priority: ballotOpened > roleSelect > disconnected', () => {
    let state = createAlertQueueState(1000);
    state = enqueueHostEvent(state, { id: 'd1', type: 'disconnected', receivedAt: 1100 }, 1100);
    expect(getActivePersistentAlert(state)?.type).toBe('disconnected');

    state = enqueueHostEvent(state, { id: 'r1', type: 'roleSelect', receivedAt: 1200 }, 1200);
    expect(getActivePersistentAlert(state)?.type).toBe('roleSelect');

    state = enqueueHostEvent(state, { id: 'b1', type: 'ballotOpened', ballotId: 'b1', receivedAt: 1300 }, 1300);
    expect(getActivePersistentAlert(state)?.type).toBe('ballotOpened');

    // 密投结束后自动回落到次高优先级 roleSelect
    state = enqueueHostEvent(state, { id: 'bc1', type: 'ballotClosed', ballotId: 'b1', receivedAt: 1400 }, 1400);
    expect(getActivePersistentAlert(state)?.type).toBe('roleSelect');

    // 重连移除 disconnected 且不另弹横幅
    state = dismissPersistentAlert(state, 'r1');
    expect(getActivePersistentAlert(state)?.type).toBe('disconnected');
    state = enqueueHostEvent(state, { id: 'rc1', type: 'reconnected', receivedAt: 1500 }, 1500);
    expect(getActivePersistentAlert(state)).toBeNull();
    expect(state.banner).toBeNull();
  });

  it('merges multiple banner events within 3 seconds and auto-fades after 4 seconds', () => {
    expect(BANNER_AUTO_DISMISS_MS).toBe(4000);
    let state = createAlertQueueState(1000);
    state = enqueueHostEvent(state, { id: 'c1', type: 'newClue', receivedAt: 2000 }, 2000);
    expect(state.banner?.title).toBe('有新线索');
    expect(state.banner?.count).toBe(1);

    state = enqueueHostEvent(state, { id: 'w1', type: 'hostWhisper', receivedAt: 3500 }, 3500);
    expect(state.banner?.type).toBe('merged');
    expect(state.banner?.title).toBe('有 2 条新动态');
    expect(state.banner?.count).toBe(2);

    state = enqueueHostEvent(state, { id: 'p1', type: 'phaseChanged', receivedAt: 4800 }, 4800);
    expect(state.banner?.title).toBe('有 3 条新动态');
    expect(state.banner?.count).toBe(3);

    // 4 秒前仍在
    state = tickAlertQueue(state, 4800 + BANNER_AUTO_DISMISS_MS - 1);
    expect(state.banner).not.toBeNull();

    // 满 4 秒自动淡出
    state = tickAlertQueue(state, 4800 + BANNER_AUTO_DISMISS_MS);
    expect(state.banner).toBeNull();

    // 手动忽略立即清除
    state = enqueueHostEvent(state, { id: 'c2', type: 'newClue', receivedAt: 20_000 }, 20_000);
    expect(state.banner).not.toBeNull();
    state = dismissBanner(state);
    expect(state.banner).toBeNull();
  });

  it('triggers host close on gameStarted, roomClosed, and kicked', () => {
    for (const type of ['gameStarted', 'roomClosed', 'kicked'] as const) {
      let state = createAlertQueueState(1000);
      state = enqueueHostEvent(state, { id: `e-${type}`, type, receivedAt: 1500 }, 1500);
      expect(state.shouldCloseHost).toBe(true);
      expect(state.closeReason).toBe(type);
    }
  });

  it('calibrates countdown using serverNow and flags <= 15s ballot urgency', () => {
    const targetUtc = '2026-12-18T10:00:30.000Z';
    const targetMs = Date.parse(targetUtc);
    // 锚定时刻本地时间滞后服务器 5000ms
    const anchorLocalMs = targetMs - 25_000;
    const serverNow = computeServerNowFromCountdown(
      { status: 'Running', totalSeconds: 60, remainingSeconds: 20, targetUtc, version: 1 },
      anchorLocalMs,
      anchorLocalMs + 6_000,
    );
    // serverAtAnchor = targetMs - 20_000; + 6_000 => targetMs - 14_000 (剩余 14 秒)
    const remaining = getCountdownRemainingSeconds(targetMs, serverNow);
    expect(remaining).toBe(14);
    expect(formatBannerCountdown(remaining!)).toBe('00:14');
    expect(isBallotUrgent(targetMs, serverNow)).toBe(true);
    expect(isBallotUrgent(targetMs, targetMs - 16_000)).toBe(false);
  });
});
