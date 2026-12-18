using LocalDm.Tablet;

namespace LocalDm.Tests;

internal sealed class ManualTimeProvider(DateTimeOffset startUtc) : TimeProvider
{
    private readonly Lock _gate = new();
    private DateTimeOffset _utcNow = startUtc;
    private readonly List<ManualTimer> _timers = [];

    public override DateTimeOffset GetUtcNow()
    {
        lock (_gate)
        {
            return _utcNow;
        }
    }

    public void Advance(TimeSpan delta)
    {
        List<ManualTimer> toFire = [];
        lock (_gate)
        {
            _utcNow += delta;
            foreach (var timer in _timers)
            {
                if (timer.IsDue(_utcNow))
                {
                    toFire.Add(timer);
                }
            }
        }

        foreach (var timer in toFire)
        {
            timer.Fire();
        }
    }

    public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
    {
        var timer = new ManualTimer(this, callback, state, dueTime, period);
        lock (_gate)
        {
            _timers.Add(timer);
        }
        return timer;
    }

    private void Remove(ManualTimer timer)
    {
        lock (_gate)
        {
            _timers.Remove(timer);
        }
    }

    private sealed class ManualTimer : ITimer
    {
        private readonly ManualTimeProvider _owner;
        private readonly TimerCallback _callback;
        private readonly object? _state;
        private DateTimeOffset? _dueAtUtc;
        private TimeSpan _period;
        private bool _disposed;

        public ManualTimer(ManualTimeProvider owner, TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            _owner = owner;
            _callback = callback;
            _state = state;
            Change(dueTime, period);
        }

        public bool Change(TimeSpan dueTime, TimeSpan period)
        {
            if (_disposed) return false;
            _period = period;
            _dueAtUtc = dueTime == Timeout.InfiniteTimeSpan ? null : _owner.GetUtcNow() + dueTime;
            return true;
        }

        public bool IsDue(DateTimeOffset nowUtc)
        {
            if (_disposed || _dueAtUtc is null || nowUtc < _dueAtUtc.Value) return false;
            _dueAtUtc = _period == Timeout.InfiniteTimeSpan || _period <= TimeSpan.Zero
                ? null
                : nowUtc + _period;
            return true;
        }

        public void Fire()
        {
            if (!_disposed)
            {
                _callback(_state);
            }
        }

        public void Dispose()
        {
            _disposed = true;
            _dueAtUtc = null;
            _owner.Remove(this);
        }

        public ValueTask DisposeAsync()
        {
            Dispose();
            return ValueTask.CompletedTask;
        }
    }
}

public sealed class AdminTakeoverPinControllerTests
{
    private static TabletSpikeState CreateState(ManualTimeProvider clock)
    {
        var content = new SwitchableTabletContent();
        return new TabletSpikeState(content, null, (_, _) => { }, timeProvider: clock);
    }

    [Fact]
    public void Tracks_countdown_failed_attempts_lockout_and_revoke()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 17, 12, 0, 0, TimeSpan.Zero));
        var state = CreateState(clock);
        Assert.True(state.AuthenticateDevice("app-backup-1", "SecretToken0123456789abcdef012345"));
        var controller = new AdminTakeoverPinController(clock);

        var generated = controller.Generate(state, TimeSpan.FromMinutes(3));
        Assert.True(generated.IsActive);
        Assert.False(generated.IsLockedOut);
        Assert.Matches("^[0-9]{6}$", generated.ActivePin);
        Assert.Equal("03:00", generated.CountdownText);
        Assert.Equal(5, generated.RemainingAttempts);

        // Advance 65 seconds -> countdown updates to 01:55.
        clock.Advance(TimeSpan.FromSeconds(65));
        var ticked = controller.Refresh(state);
        Assert.True(ticked.IsActive);
        Assert.Equal("01:55", ticked.CountdownText);
        Assert.Equal(generated.ActivePin, ticked.ActivePin);

        // Wrong PIN decrements remaining attempts.
        var wrongPin = generated.ActivePin == "000000" ? "111111" : "000000";
        state.TryTakeoverAdminWithPin("app-backup-1", wrongPin);
        var afterOneFail = controller.Refresh(state);
        Assert.True(afterOneFail.IsActive);
        Assert.Equal(4, afterOneFail.RemainingAttempts);
        Assert.Contains("4", afterOneFail.StatusText, StringComparison.Ordinal);

        // 4 more failures trigger 5-attempt lockout and clear plaintext PIN.
        for (var i = 0; i < 4; i++)
        {
            state.TryTakeoverAdminWithPin("app-backup-1", wrongPin);
        }

        var locked = controller.Refresh(state);
        Assert.False(locked.IsActive);
        Assert.True(locked.IsLockedOut);
        Assert.Equal(string.Empty, locked.ActivePin);
        Assert.Equal(0, locked.RemainingAttempts);

        // Revoke clears lockout.
        var revoked = controller.Revoke(state);
        Assert.False(revoked.IsActive);
        Assert.False(revoked.IsLockedOut);
        Assert.Equal(string.Empty, revoked.ActivePin);
    }

    [Fact]
    public void Marks_expired_and_consumed_pins_inactive_and_clears_plaintext()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 17, 12, 0, 0, TimeSpan.Zero));
        var state = CreateState(clock);
        Assert.True(state.AuthenticateDevice("app-backup-2", "SecretToken9876543210fedcba987654"));
        var controller = new AdminTakeoverPinController(clock);

        var pin1 = controller.Generate(state, TimeSpan.FromMinutes(3));
        clock.Advance(TimeSpan.FromMinutes(3) + TimeSpan.FromSeconds(1));
        var expired = controller.Refresh(state);
        Assert.False(expired.IsActive);
        Assert.Equal(string.Empty, expired.ActivePin);
        Assert.Contains("已过期", expired.StatusText, StringComparison.Ordinal);

        var pin2 = controller.Generate(state, TimeSpan.FromMinutes(3));
        var takeover = state.TryTakeoverAdminWithPin("app-backup-2", pin2.ActivePin);
        Assert.Equal(TabletSpikeState.AdminTakeoverStatus.Succeeded, takeover.Status);

        var consumed = controller.Refresh(state);
        Assert.False(consumed.IsActive);
        Assert.Equal(string.Empty, consumed.ActivePin);
        Assert.Contains("已使用", consumed.StatusText, StringComparison.Ordinal);
    }

    [Fact]
    public void Raises_changed_event_immediately_on_invalid_pin_and_lockout()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 17, 12, 0, 0, TimeSpan.Zero));
        var state = CreateState(clock);
        Assert.True(state.AuthenticateDevice("app-backup-3", "SecretTokenabcdef0123456789abcdef"));
        var pinInfo = state.GenerateAdminTakeoverPin(TimeSpan.FromMinutes(3));
        var wrongPin = pinInfo.Pin == "000000" ? "111111" : "000000";

        var changedCount = 0;
        void OnChanged() => Interlocked.Increment(ref changedCount);
        TabletSessions.Changed += OnChanged;
        try
        {
            for (var attempt = 1; attempt <= TabletSpikeState.MaxAdminTakeoverPinFailures; attempt++)
            {
                var before = Volatile.Read(ref changedCount);
                var result = state.TryTakeoverAdminWithPin("app-backup-3", wrongPin);
                var after = Volatile.Read(ref changedCount);
                Assert.True(after > before, $"Expected Changed to fire on failed attempt {attempt}");
                if (attempt < TabletSpikeState.MaxAdminTakeoverPinFailures)
                {
                    Assert.Equal(TabletSpikeState.AdminTakeoverStatus.InvalidPin, result.Status);
                    Assert.Equal(TabletSpikeState.MaxAdminTakeoverPinFailures - attempt, result.RemainingAttempts);
                }
                else
                {
                    Assert.Equal(TabletSpikeState.AdminTakeoverStatus.LockedOut, result.Status);
                    Assert.Equal(0, result.RemainingAttempts);
                }
            }
        }
        finally
        {
            TabletSessions.Changed -= OnChanged;
        }
    }
}
