using System.Globalization;

namespace LocalDm.Tablet;

/// <summary>Snapshot of the desktop host's Admin Takeover PIN display state.</summary>
public sealed record AdminTakeoverPinSnapshot(
    string ActivePin,
    string CountdownText,
    string StatusText,
    int RemainingAttempts,
    bool IsActive,
    bool IsLockedOut);

/// <summary>
/// Tracks the desktop host's currently generated 6-digit takeover PIN alongside
/// <see cref="TabletSpikeState.GetAdminTakeoverPinStatus"/> so countdown, expiration,
/// failed-attempt updates, consumption, and lockout transitions are deterministic and testable.
/// </summary>
public sealed class AdminTakeoverPinController
{
    private readonly TimeProvider _timeProvider;
    private string _activePin = string.Empty;
    private DateTimeOffset? _expiresAt;
    private bool _hadActivePin;

    public AdminTakeoverPinController(TimeProvider? timeProvider = null)
    {
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public static AdminTakeoverPinSnapshot IdleSnapshot { get; } = new(
        ActivePin: string.Empty,
        CountdownText: string.Empty,
        StatusText: "未生成接管码。原管理员平板断电或离线时，可在此生成 6 位接管码。",
        RemainingAttempts: TabletSpikeState.MaxAdminTakeoverPinFailures,
        IsActive: false,
        IsLockedOut: false);

    public AdminTakeoverPinSnapshot Generate(TabletSpikeState state, TimeSpan? lifetime = null)
    {
        ArgumentNullException.ThrowIfNull(state);
        var info = state.GenerateAdminTakeoverPin(lifetime);
        _activePin = info.Pin;
        _expiresAt = info.ExpiresAtUtc;
        _hadActivePin = true;
        return Refresh(state);
    }

    public AdminTakeoverPinSnapshot Revoke(TabletSpikeState state)
    {
        ArgumentNullException.ThrowIfNull(state);
        state.RevokeAdminTakeoverPin();
        _activePin = string.Empty;
        _expiresAt = null;
        _hadActivePin = false;
        return new AdminTakeoverPinSnapshot(
            ActivePin: string.Empty,
            CountdownText: string.Empty,
            StatusText: "接管码已撤销。",
            RemainingAttempts: TabletSpikeState.MaxAdminTakeoverPinFailures,
            IsActive: false,
            IsLockedOut: false);
    }

    public AdminTakeoverPinSnapshot Reset()
    {
        _activePin = string.Empty;
        _expiresAt = null;
        _hadActivePin = false;
        return IdleSnapshot;
    }

    public AdminTakeoverPinSnapshot Refresh(TabletSpikeState? state)
    {
        if (state is null)
        {
            return Reset();
        }

        var status = state.GetAdminTakeoverPinStatus();
        if (status.LockedOut)
        {
            _activePin = string.Empty;
            _expiresAt = null;
            _hadActivePin = false;
            return new AdminTakeoverPinSnapshot(
                ActivePin: string.Empty,
                CountdownText: string.Empty,
                StatusText: $"已连续输错 {TabletSpikeState.MaxAdminTakeoverPinFailures} 次，接管码已锁定，请重新生成。",
                RemainingAttempts: 0,
                IsActive: false,
                IsLockedOut: true);
        }

        if (!status.Active || status.ExpiresAtUtc is null)
        {
            var now = _timeProvider.GetUtcNow();
            var expired = _hadActivePin && _expiresAt is { } prevExpiry && now > prevExpiry;
            var consumedOrCleared = _hadActivePin && !expired;
            _activePin = string.Empty;
            _expiresAt = null;
            _hadActivePin = false;

            var text = expired
                ? "接管码已过期，请重新生成。"
                : consumedOrCleared
                    ? "接管码已使用或已失效。"
                    : IdleSnapshot.StatusText;

            return new AdminTakeoverPinSnapshot(
                ActivePin: string.Empty,
                CountdownText: string.Empty,
                StatusText: text,
                RemainingAttempts: status.RemainingAttempts,
                IsActive: false,
                IsLockedOut: false);
        }

        _expiresAt = status.ExpiresAtUtc;
        _hadActivePin = true;
        var remaining = status.ExpiresAtUtc.Value - _timeProvider.GetUtcNow();
        if (remaining < TimeSpan.Zero)
        {
            remaining = TimeSpan.Zero;
        }

        var totalSeconds = (int)Math.Ceiling(remaining.TotalSeconds);
        var mins = totalSeconds / 60;
        var secs = totalSeconds % 60;
        var countdown = string.Create(CultureInfo.InvariantCulture, $"{mins:D2}:{secs:D2}");
        var statusText = $"有效中 · 剩余 {status.RemainingAttempts} 次尝试机会";

        return new AdminTakeoverPinSnapshot(
            ActivePin: _activePin,
            CountdownText: countdown,
            StatusText: statusText,
            RemainingAttempts: status.RemainingAttempts,
            IsActive: true,
            IsLockedOut: false);
    }
}
