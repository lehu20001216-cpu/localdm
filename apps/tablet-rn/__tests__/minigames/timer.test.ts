import { formatElapsedTime, MinigameTimer } from '../../src/features/minigames/host/timer';

describe('minigames timer', () => {
  it('accumulates elapsed time accurately across pause/resume segments', () => {
    const timer = new MinigameTimer(0);
    expect(timer.isRunning).toBe(false);
    expect(timer.getElapsedMs(1000)).toBe(0);

    timer.start(1000);
    expect(timer.isRunning).toBe(true);
    expect(timer.getElapsedMs(4500)).toBe(3500);

    // 切后台暂停，挂起 60 秒不得计入用时（免疫后台漂移）
    expect(timer.pause(4500)).toBe(3500);
    expect(timer.isRunning).toBe(false);
    expect(timer.getElapsedMs(64_500)).toBe(3500);

    timer.resume(64_500);
    expect(timer.getElapsedMs(69_500)).toBe(8500);
    expect(timer.pause(69_500)).toBe(8500);
  });

  it('clamps backward clock jumps safely and resets cleanly', () => {
    const timer = new MinigameTimer(5000);
    timer.start(10_000);
    // 系统时钟回拨不产生负数
    expect(timer.getElapsedMs(8000)).toBe(5000);
    expect(timer.pause(8000)).toBe(5000);

    timer.reset(0, true, 20_000);
    expect(timer.getElapsedMs(23_000)).toBe(3000);
  });

  it('formats elapsed time as mm:ss and h:mm:ss', () => {
    expect(formatElapsedTime(0)).toBe('00:00');
    expect(formatElapsedTime(65_000)).toBe('01:05');
    expect(formatElapsedTime(3_661_000)).toBe('1:01:01');
  });
});
