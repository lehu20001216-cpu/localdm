export interface MinigameTimerSnapshot {
  accumulatedMs: number;
  segmentStartedAt: number | null;
}

/**
 * 累计用时计时器：通过 accumulatedMs + segmentStartedAt 结算，
 * 不依赖高频 setInterval 累加，切后台/挂起后无漂移。
 */
export class MinigameTimer {
  private accumulatedMs: number;
  private segmentStartedAt: number | null = null;

  constructor(initialAccumulatedMs = 0) {
    this.accumulatedMs = Number.isFinite(initialAccumulatedMs) && initialAccumulatedMs > 0
      ? Math.floor(initialAccumulatedMs)
      : 0;
  }

  get isRunning(): boolean {
    return this.segmentStartedAt !== null;
  }

  start(now = Date.now()): void {
    if (this.segmentStartedAt !== null) return;
    this.segmentStartedAt = now;
  }

  resume(now = Date.now()): void {
    this.start(now);
  }

  pause(now = Date.now()): number {
    if (this.segmentStartedAt !== null) {
      const delta = Math.max(0, now - this.segmentStartedAt);
      this.accumulatedMs += delta;
      this.segmentStartedAt = null;
    }
    return this.accumulatedMs;
  }

  reset(initialMs = 0, autoStart = false, now = Date.now()): void {
    this.accumulatedMs = Number.isFinite(initialMs) && initialMs > 0 ? Math.floor(initialMs) : 0;
    this.segmentStartedAt = autoStart ? now : null;
  }

  getElapsedMs(now = Date.now()): number {
    if (this.segmentStartedAt === null) {
      return this.accumulatedMs;
    }
    return this.accumulatedMs + Math.max(0, now - this.segmentStartedAt);
  }

  snapshot(): MinigameTimerSnapshot {
    return {
      accumulatedMs: this.accumulatedMs,
      segmentStartedAt: this.segmentStartedAt,
    };
  }
}

export function formatElapsedTime(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
