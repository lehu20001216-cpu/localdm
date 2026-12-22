using System.Text.Json.Serialization;

namespace LocalDm.Core.Domain;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum RoundCountdownStatus
{
    Idle = 0,
    Running = 1,
    Paused = 2,
    Expired = 3,
}

/// <summary>
/// 主持台与平板共享的倒计时快照；仅在启停/暂停/恢复/延长时间/取消/到点时递增 Version，
/// 运行中由客户端按 TargetUtc 本地递减，避免每秒触发 ETag 或 SSE 抖动。
/// </summary>
public sealed record RoundCountdownSnapshot(
    RoundCountdownStatus Status,
    int TotalSeconds,
    int RemainingSeconds,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? TargetUtc,
    long Version)
{
    /// <summary>用于 ETag 与 SSE 变更判定的稳定键：运行中只含 Version/Status/TotalSeconds/TargetUtc，不含每秒递减值。</summary>
    public string TransitionKey() => Status == RoundCountdownStatus.Running
        ? $"{Version}:{(int)Status}:{TotalSeconds}:{TargetUtc ?? string.Empty}"
        : $"{Version}:{(int)Status}:{TotalSeconds}:{RemainingSeconds}";
}

/// <summary>
/// 线程安全、支持暂停的环节倒计时状态机（遵循 SessionClock 暂停数学）。
/// </summary>
public sealed class RoundCountdownTimer
{
    public const int MinMinutes = 1;
    public const int MaxMinutes = 120;

    private readonly object _gate = new();
    private RoundCountdownStatus _status = RoundCountdownStatus.Idle;
    private int _totalSeconds;
    private int _remainingAtAnchorSeconds;
    private DateTimeOffset? _activeSinceUtc;
    private long _version;

    public bool Start(int minutes, DateTimeOffset now, bool startPaused = false)
    {
        if (minutes < MinMinutes || minutes > MaxMinutes)
        {
            return false;
        }

        var seconds = minutes * 60;
        lock (_gate)
        {
            _totalSeconds = seconds;
            _remainingAtAnchorSeconds = seconds;
            if (startPaused)
            {
                _status = RoundCountdownStatus.Paused;
                _activeSinceUtc = null;
            }
            else
            {
                _status = RoundCountdownStatus.Running;
                _activeSinceUtc = now;
            }

            _version++;
            return true;
        }
    }

    public bool Pause(DateTimeOffset now)
    {
        lock (_gate)
        {
            if (_status != RoundCountdownStatus.Running)
            {
                return false;
            }

            var remaining = ComputeRemainingLocked(now);
            if (remaining <= 0)
            {
                _remainingAtAnchorSeconds = 0;
                _activeSinceUtc = null;
                _status = RoundCountdownStatus.Expired;
                _version++;
                return false;
            }

            _remainingAtAnchorSeconds = remaining;
            _activeSinceUtc = null;
            _status = RoundCountdownStatus.Paused;
            _version++;
            return true;
        }
    }

    public bool Resume(DateTimeOffset now)
    {
        lock (_gate)
        {
            if (_status != RoundCountdownStatus.Paused || _remainingAtAnchorSeconds <= 0)
            {
                return false;
            }

            _status = RoundCountdownStatus.Running;
            _activeSinceUtc = now;
            _version++;
            return true;
        }
    }

    public bool Extend(int minutes, DateTimeOffset now, bool keepPausedIfSessionPaused = false)
    {
        if (minutes < MinMinutes || minutes > MaxMinutes)
        {
            return false;
        }

        var delta = minutes * 60;
        lock (_gate)
        {
            if (_status == RoundCountdownStatus.Idle)
            {
                return false;
            }

            var currentRemaining = _status == RoundCountdownStatus.Running
                ? ComputeRemainingLocked(now)
                : _remainingAtAnchorSeconds;
            var nextRemaining = Math.Min(MaxMinutes * 60 * 2, Math.Max(0, currentRemaining) + delta);
            _remainingAtAnchorSeconds = nextRemaining;
            if (nextRemaining > _totalSeconds)
            {
                _totalSeconds = nextRemaining;
            }

            if (_status == RoundCountdownStatus.Expired)
            {
                if (keepPausedIfSessionPaused)
                {
                    _status = RoundCountdownStatus.Paused;
                    _activeSinceUtc = null;
                }
                else
                {
                    _status = RoundCountdownStatus.Running;
                    _activeSinceUtc = now;
                }
            }
            else if (_status == RoundCountdownStatus.Running)
            {
                _activeSinceUtc = now;
            }

            _version++;
            return true;
        }
    }

    public bool Reduce(int minutes, DateTimeOffset now)
    {
        if (minutes < MinMinutes || minutes > MaxMinutes)
        {
            return false;
        }

        var delta = minutes * 60;
        lock (_gate)
        {
            if (_status is not (RoundCountdownStatus.Running or RoundCountdownStatus.Paused))
            {
                return false;
            }

            var currentRemaining = _status == RoundCountdownStatus.Running
                ? ComputeRemainingLocked(now)
                : _remainingAtAnchorSeconds;
            if (currentRemaining < delta)
            {
                return false;
            }

            var nextRemaining = currentRemaining - delta;
            if (nextRemaining < 60)
            {
                return false;
            }

            _remainingAtAnchorSeconds = nextRemaining;
            if (_status == RoundCountdownStatus.Running)
            {
                _activeSinceUtc = now;
            }

            _version++;
            return true;
        }
    }

    public bool Cancel()
    {
        lock (_gate)
        {
            if (_status == RoundCountdownStatus.Idle)
            {
                return false;
            }

            _status = RoundCountdownStatus.Idle;
            _totalSeconds = 0;
            _remainingAtAnchorSeconds = 0;
            _activeSinceUtc = null;
            _version++;
            return true;
        }
    }

    /// <summary>检查运行中的倒计时是否已到点；若刚转为 Expired 返回 true。</summary>
    public bool CheckExpiration(DateTimeOffset now)
    {
        lock (_gate)
        {
            if (_status != RoundCountdownStatus.Running)
            {
                return false;
            }

            if (ComputeRemainingLocked(now) > 0)
            {
                return false;
            }

            _remainingAtAnchorSeconds = 0;
            _activeSinceUtc = null;
            _status = RoundCountdownStatus.Expired;
            _version++;
            return true;
        }
    }

    public RoundCountdownSnapshot? GetSnapshot(DateTimeOffset now)
    {
        lock (_gate)
        {
            if (_status == RoundCountdownStatus.Idle)
            {
                return null;
            }

            if (_status == RoundCountdownStatus.Running)
            {
                var remaining = ComputeRemainingLocked(now);
                if (remaining <= 0)
                {
                    return new RoundCountdownSnapshot(RoundCountdownStatus.Expired, _totalSeconds, 0, null, _version + 1);
                }

                var targetUtc = _activeSinceUtc!.Value.AddSeconds(_remainingAtAnchorSeconds).UtcDateTime.ToString("O");
                return new RoundCountdownSnapshot(RoundCountdownStatus.Running, _totalSeconds, remaining, targetUtc, _version);
            }

            return new RoundCountdownSnapshot(_status, _totalSeconds, _remainingAtAnchorSeconds, null, _version);
        }
    }

    private int ComputeRemainingLocked(DateTimeOffset now)
    {
        if (_activeSinceUtc is not { } activeSince)
        {
            return Math.Max(0, _remainingAtAnchorSeconds);
        }

        var elapsed = Math.Max(0, (now - activeSince).TotalSeconds);
        var remaining = _remainingAtAnchorSeconds - elapsed;
        return remaining <= 0 ? 0 : (int)Math.Ceiling(remaining);
    }
}
