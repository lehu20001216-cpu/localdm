namespace LocalDm.Core.Hosting;

/// <summary>主动控场门控阈值；冷却固定限制在 45–60 秒范围内。</summary>
public sealed record ProactiveOptions
{
    public static ProactiveOptions Default { get; } = new();

    public TimeSpan SilenceTimeout { get; init; } = TimeSpan.FromSeconds(20);
    public TimeSpan SelfCorrectionWindow { get; init; } = TimeSpan.FromSeconds(3);
    public TimeSpan Cooldown { get; init; } = TimeSpan.FromSeconds(50);
    public int MinimumHumanTurnsBetweenProactive { get; init; } = 4;
    public TimeSpan CheckInterval { get; init; } = TimeSpan.FromSeconds(1);
    public TimeSpan ForecastRetryDelay { get; init; } = TimeSpan.FromSeconds(15);

    internal TimeSpan BoundedCooldown => TimeSpan.FromSeconds(Math.Clamp(Cooldown.TotalSeconds, 45, 60));
}

public enum ProactiveBlockReason
{
    None,
    NoHumanTurn,
    SilenceTimeout,
    SelfCorrectionWindow,
    Cooldown,
    HumanTurnInterval,
    EmptyThought,
    TooLong,
}

public sealed record ProactiveRelease(bool Allowed, string? Text, ProactiveBlockReason BlockReason);

/// <summary>先做本地静默门控，再原子执行冷却、真人话轮和字数契约。</summary>
public sealed class ProactiveDirector(ProactiveOptions? options = null)
{
    public const int MaximumCharacters = 60;

    private readonly object _gate = new();
    private readonly ProactiveOptions _options = options ?? ProactiveOptions.Default;
    private DateTimeOffset? _lastHumanTurnAt;
    private DateTimeOffset? _lastProactiveAt;
    private int _humanTurnCount;
    private int _humanTurnsAtLastProactive;

    public int HumanTurnCount
    {
        get { lock (_gate) return _humanTurnCount; }
    }

    public void RecordHumanTurn(DateTimeOffset now)
    {
        lock (_gate)
        {
            _humanTurnCount++;
            _lastHumanTurnAt = now;
        }
    }

    public void RestoreHumanTurns(int count, DateTimeOffset now)
    {
        lock (_gate)
        {
            _humanTurnCount = Math.Max(0, count);
            _humanTurnsAtLastProactive = _humanTurnCount;
            _lastHumanTurnAt = count > 0 ? now : null;
            _lastProactiveAt = count > 0 ? now : null;
        }
    }

    public void Reset()
    {
        lock (_gate)
        {
            _humanTurnCount = 0;
            _humanTurnsAtLastProactive = 0;
            _lastHumanTurnAt = null;
            _lastProactiveAt = null;
        }
    }

    public bool CanForecast(DateTimeOffset now, bool urgent = false)
    {
        lock (_gate)
        {
            if (urgent)
            {
                return true;
            }

            return LocalGateOpen(now, out _)
                && (_lastProactiveAt is not { } lastProactive || now - lastProactive >= _options.BoundedCooldown)
                && _humanTurnCount - _humanTurnsAtLastProactive
                    >= Math.Max(4, _options.MinimumHumanTurnsBetweenProactive);
        }
    }

    public ProactiveRelease TryRelease(
        string? thought,
        DateTimeOffset now,
        bool urgent = false,
        string? prioritySpeaker = null)
    {
        lock (_gate)
        {
            if (string.IsNullOrWhiteSpace(thought))
            {
                return Block(ProactiveBlockReason.EmptyThought);
            }

            if (!urgent && !LocalGateOpen(now, out var localReason))
            {
                return Block(localReason);
            }

            if (!urgent && _lastProactiveAt is { } lastProactive
                && now - lastProactive < _options.BoundedCooldown)
            {
                return Block(ProactiveBlockReason.Cooldown);
            }

            if (!urgent && _humanTurnCount - _humanTurnsAtLastProactive
                < Math.Max(4, _options.MinimumHumanTurnsBetweenProactive))
            {
                return Block(ProactiveBlockReason.HumanTurnInterval);
            }

            var text = thought.Trim().Replace('\n', ' ');
            if (!string.IsNullOrWhiteSpace(prioritySpeaker)
                && !text.StartsWith(prioritySpeaker, StringComparison.Ordinal))
            {
                text = $"{prioritySpeaker}，{text}";
            }

            if (text.Length > MaximumCharacters && !string.IsNullOrWhiteSpace(prioritySpeaker))
            {
                text = $"{prioritySpeaker}，你举手了，请先发言。";
            }

            if (text.Length > MaximumCharacters)
            {
                return Block(ProactiveBlockReason.TooLong);
            }

            _lastProactiveAt = now;
            _humanTurnsAtLastProactive = _humanTurnCount;
            return new ProactiveRelease(true, text, ProactiveBlockReason.None);
        }
    }

    private bool LocalGateOpen(DateTimeOffset now, out ProactiveBlockReason reason)
    {
        if (_lastHumanTurnAt is not { } lastHumanTurn)
        {
            reason = ProactiveBlockReason.NoHumanTurn;
            return false;
        }

        var elapsed = now - lastHumanTurn;
        if (elapsed < _options.SilenceTimeout)
        {
            reason = ProactiveBlockReason.SilenceTimeout;
            return false;
        }

        if (elapsed < _options.SelfCorrectionWindow)
        {
            reason = ProactiveBlockReason.SelfCorrectionWindow;
            return false;
        }

        reason = ProactiveBlockReason.None;
        return true;
    }

    private static ProactiveRelease Block(ProactiveBlockReason reason) => new(false, null, reason);
}
