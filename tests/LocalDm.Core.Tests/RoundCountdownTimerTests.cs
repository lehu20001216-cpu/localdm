using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tests;
using Xunit;

namespace LocalDm.Core.Tests;

public sealed class RoundCountdownTimerTests
{
    [Fact]
    public void Start_validates_minute_bounds_and_increments_version()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);

        Assert.False(timer.Start(0, t0));
        Assert.False(timer.Start(121, t0));
        Assert.Null(timer.GetSnapshot(t0));

        Assert.True(timer.Start(10, t0));
        var snap = timer.GetSnapshot(t0);
        Assert.NotNull(snap);
        Assert.Equal(RoundCountdownStatus.Running, snap!.Status);
        Assert.Equal(600, snap.TotalSeconds);
        Assert.Equal(600, snap.RemainingSeconds);
        Assert.Equal(t0.AddSeconds(600).UtcDateTime.ToString("O"), snap.TargetUtc);
        Assert.Equal(1, snap.Version);
    }

    [Fact]
    public void Pause_and_resume_preserve_remaining_seconds_and_shift_target()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        Assert.True(timer.Start(5, t0));

        // 75 秒后暂停，应冻结在 225 秒
        var tPause = t0.AddSeconds(75);
        Assert.True(timer.Pause(tPause));
        var paused = timer.GetSnapshot(tPause.AddMinutes(3));
        Assert.NotNull(paused);
        Assert.Equal(RoundCountdownStatus.Paused, paused!.Status);
        Assert.Equal(225, paused.RemainingSeconds);
        Assert.Null(paused.TargetUtc);

        // 暂停 3 分钟后恢复，新的截止时间应从恢复点向后 225 秒
        var tResume = tPause.AddMinutes(3);
        Assert.True(timer.Resume(tResume));
        var resumed = timer.GetSnapshot(tResume);
        Assert.NotNull(resumed);
        Assert.Equal(RoundCountdownStatus.Running, resumed!.Status);
        Assert.Equal(225, resumed.RemainingSeconds);
        Assert.Equal(tResume.AddSeconds(225).UtcDateTime.ToString("O"), resumed.TargetUtc);
    }

    [Fact]
    public void Extend_works_for_running_paused_and_expired_timers()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        Assert.True(timer.Start(1, t0));

        // 运行中延长时间
        Assert.True(timer.Extend(2, t0.AddSeconds(20)));
        var running = timer.GetSnapshot(t0.AddSeconds(20));
        Assert.NotNull(running);
        Assert.Equal(RoundCountdownStatus.Running, running!.Status);
        Assert.Equal(160, running.RemainingSeconds);

        // 过期后延长时间会重新进入运行态
        var afterExpiry = t0.AddMinutes(10);
        Assert.Equal(RoundCountdownStatus.Expired, timer.GetSnapshot(afterExpiry)?.Status);
        Assert.True(timer.Extend(5, afterExpiry));
        var restarted = timer.GetSnapshot(afterExpiry);
        Assert.NotNull(restarted);
        Assert.Equal(RoundCountdownStatus.Running, restarted!.Status);
        Assert.Equal(300, restarted.RemainingSeconds);

        // 取消归零
        Assert.True(timer.Cancel());
        Assert.Null(timer.GetSnapshot(afterExpiry));
    }

    [Fact]
    public void Reduce_works_for_running_and_paused_and_rejects_under_minimum()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);

        // Idle state rejects Reduce
        Assert.False(timer.Reduce(5, t0));

        // Running with 10 min (600s) -> after 30s (570s left), reduce 5 min -> 270s left and still Running
        Assert.True(timer.Start(10, t0));
        var t1 = t0.AddSeconds(30);
        Assert.True(timer.Reduce(5, t1));
        var running = timer.GetSnapshot(t1);
        Assert.NotNull(running);
        Assert.Equal(RoundCountdownStatus.Running, running!.Status);
        Assert.Equal(270, running.RemainingSeconds);
        Assert.Equal(t1.AddSeconds(270).UtcDateTime.ToString("O"), running.TargetUtc);

        // Less than 5 min left (270s) -> Reduce(5) rejected
        Assert.False(timer.Reduce(5, t1));
        Assert.Equal(270, timer.GetSnapshot(t1)!.RemainingSeconds);

        // Exact 5 min left (300s) -> Reduce(5) would leave 0s (< 60s), rejected
        Assert.True(timer.Start(5, t0));
        Assert.False(timer.Reduce(5, t0));
        Assert.Equal(300, timer.GetSnapshot(t0)!.RemainingSeconds);

        // Paused with 10 min (600s) -> Reduce(5) leaves 300s and stays Paused (never auto-resumes)
        Assert.True(timer.Start(10, t0));
        Assert.True(timer.Pause(t0));
        var pausedBefore = timer.GetSnapshot(t0)!;
        Assert.True(timer.Reduce(5, t0.AddMinutes(2)));
        var pausedAfter = timer.GetSnapshot(t0.AddMinutes(4));
        Assert.NotNull(pausedAfter);
        Assert.Equal(RoundCountdownStatus.Paused, pausedAfter!.Status);
        Assert.Equal(300, pausedAfter.RemainingSeconds);
        Assert.Null(pausedAfter.TargetUtc);
        Assert.True(pausedAfter.Version > pausedBefore.Version);

        // Reducing paused 300s by 5 min again is rejected
        Assert.False(timer.Reduce(5, t0.AddMinutes(4)));

        // Invalid minute bounds rejected
        Assert.False(timer.Reduce(0, t0));
        Assert.False(timer.Reduce(-5, t0));
        Assert.False(timer.Reduce(121, t0));
    }

    [Fact]
    public void TransitionKey_stays_stable_across_running_ticks_and_changes_on_transitions()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        Assert.True(timer.Start(5, t0));

        var keyAt0 = timer.GetSnapshot(t0)!.TransitionKey();
        var keyAt10 = timer.GetSnapshot(t0.AddSeconds(10))!.TransitionKey();
        var keyAt45 = timer.GetSnapshot(t0.AddSeconds(45))!.TransitionKey();

        // 每秒递减不改变 TransitionKey（防止 ETag / SSE 抖动）
        Assert.Equal(keyAt0, keyAt10);
        Assert.Equal(keyAt0, keyAt45);

        Assert.True(timer.Pause(t0.AddSeconds(45)));
        var keyPaused = timer.GetSnapshot(t0.AddSeconds(45))!.TransitionKey();
        Assert.NotEqual(keyAt0, keyPaused);

        Assert.True(timer.Resume(t0.AddSeconds(50)));
        var keyResumed = timer.GetSnapshot(t0.AddSeconds(50))!.TransitionKey();
        Assert.NotEqual(keyPaused, keyResumed);

        // Pausing after the deadline has elapsed returns false and transitions to Expired with a new TransitionKey
        var afterExpiry = t0.AddMinutes(10);
        Assert.False(timer.Pause(afterExpiry));
        var expiredSnap = timer.GetSnapshot(afterExpiry);
        Assert.NotNull(expiredSnap);
        Assert.Equal(RoundCountdownStatus.Expired, expiredSnap!.Status);
        Assert.NotEqual(keyResumed, expiredSnap.TransitionKey());
    }

    [Fact]
    public void GetSnapshot_does_not_mutate_state_so_CheckExpiration_still_returns_true()
    {
        var timer = new RoundCountdownTimer();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        Assert.True(timer.Start(1, t0));

        var runningSnap = timer.GetSnapshot(t0)!;
        var expiredNow = t0.AddSeconds(60);

        // Polling GetSnapshot() before CheckExpiration() projects Expired at Version+1 without mutating internal state
        var projectedExpired = timer.GetSnapshot(expiredNow);
        Assert.NotNull(projectedExpired);
        Assert.Equal(RoundCountdownStatus.Expired, projectedExpired!.Status);
        Assert.Equal(0, projectedExpired.RemainingSeconds);
        Assert.Equal(runningSnap.Version + 1, projectedExpired.Version);

        // Host tick calling CheckExpiration() afterward must still observe the transition and return true
        Assert.True(timer.CheckExpiration(expiredNow));
        // Subsequent CheckExpiration() calls return false
        Assert.False(timer.CheckExpiration(expiredNow));

        // Snapshot after CheckExpiration() keeps the same Version and TransitionKey (no double version bump)
        var committedExpired = timer.GetSnapshot(expiredNow);
        Assert.NotNull(committedExpired);
        Assert.Equal(projectedExpired.Version, committedExpired!.Version);
        Assert.Equal(projectedExpired.TransitionKey(), committedExpired.TransitionKey());
    }

    [Fact]
    public void PhaseSubmissionProgress_projects_zero_spoiler_seat_statuses_before_reveal()
    {
        var prompt = new PhaseSubmissionPrompt
        {
            SubmissionId = "vote-1",
            Title = "第一轮指认",
            Kind = PhaseSubmissionKind.SecretText,
            RequiredCount = 3,
        };
        var roles = new[]
        {
            new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "a.pdf", SourceSpanIds = [] },
            new RoleIndex { RoleId = "role-b", PrivateMaterialRef = "b.pdf", SourceSpanIds = [] },
            new RoleIndex { RoleId = "role-c", PrivateMaterialRef = "c.pdf", SourceSpanIds = [] },
        };
        var records = new[]
        {
            new SecretSubmissionRecord
            {
                SessionId = "s1",
                PhaseId = "p1",
                SubmissionId = "vote-1",
                RoleId = "role-a",
                Values = ["秘密凶手是张三"],
                SubmittedAt = DateTimeOffset.UtcNow,
                Revealed = false,
            },
        };

        var unrevealed = PhaseSubmissionProgress.FromRecords(prompt, records, 3, roles);
        Assert.Equal(1, unrevealed.SubmittedCount);
        Assert.Equal(3, unrevealed.RequiredCount);
        Assert.False(unrevealed.AllCollected);
        Assert.NotNull(unrevealed.SeatStatuses);
        Assert.Collection(
            unrevealed.SeatStatuses!,
            s0 => { Assert.Equal(0, s0.RoleIndex); Assert.Equal("role-a", s0.RoleId); Assert.True(s0.Submitted); },
            s1 => { Assert.Equal(1, s1.RoleIndex); Assert.Equal("role-b", s1.RoleId); Assert.False(s1.Submitted); },
            s2 => { Assert.Equal(2, s2.RoleIndex); Assert.Equal("role-c", s2.RoleId); Assert.False(s2.Submitted); });

        // V3 零剧透边界：未揭晓前序列化结果绝不含作答内容
        var json = AntiLeakJson.Serialize(unrevealed, AntiLeakJson.WebOptions);
        Assert.DoesNotContain("秘密凶手", json, StringComparison.Ordinal);
        Assert.Null(unrevealed.TextAnswers);
        Assert.Null(unrevealed.ChoiceResults);
        Assert.Null(unrevealed.Passcodes);
    }

    [Fact]
    public void TabletUiProjection_carries_optional_countdown_and_phase_elapsed_seconds()
    {
        var timer = new RoundCountdownTimer();
        var now = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);
        timer.Start(10, now);
        var snap = timer.GetSnapshot(now);

        var ui = new TabletUiProjection
        {
            SessionId = "s1",
            Title = "测试剧本",
            State = "Playing",
            ContentGeneration = 1,
            PhaseId = "p1",
            Revision = 2,
            PhaseTitle = "搜证",
            PhaseIndex = 1,
            PhaseCount = 3,
            Hint = null,
            Phases = [],
            Controls = [],
            ControlsNote = "",
            ReleasedMaterialCount = 0,
            Messages = [],
            NextSequence = 1,
            HostBusy = false,
            HostSpeaking = false,
            Countdown = snap,
            PhaseElapsedSeconds = 42,
        };

        Assert.Equal(snap, ui.Countdown);
        Assert.Equal(42, ui.PhaseElapsedSeconds);
    }
}
