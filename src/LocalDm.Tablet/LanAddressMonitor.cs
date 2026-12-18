using System.Net.NetworkInformation;

namespace LocalDm.Tablet;

/// <summary>Abstracts OS network address change notifications for deterministic testing.</summary>
public interface INetworkAddressChangeSource
{
    event NetworkAddressChangedEventHandler? NetworkAddressChanged;
}

/// <summary>Default OS implementation backed by <see cref="NetworkChange.NetworkAddressChanged"/>.</summary>
public sealed class SystemNetworkAddressChangeSource : INetworkAddressChangeSource
{
    public static SystemNetworkAddressChangeSource Instance { get; } = new();

    private SystemNetworkAddressChangeSource()
    {
    }

    public event NetworkAddressChangedEventHandler? NetworkAddressChanged
    {
        add => NetworkChange.NetworkAddressChanged += value;
        remove => NetworkChange.NetworkAddressChanged -= value;
    }
}

/// <summary>
/// Debounces <see cref="INetworkAddressChangeSource.NetworkAddressChanged"/> events so rapid
/// Wi-Fi/hotspot/Ethernet transitions coalesce into a single LAN address refresh, and cleanly
/// unsubscribes on <see cref="Dispose"/> to prevent event handler leaks.
/// </summary>
public sealed class LanAddressMonitor : IDisposable
{
    public static readonly TimeSpan DefaultDebounceDelay = TimeSpan.FromMilliseconds(350);

    private readonly INetworkAddressChangeSource _source;
    private readonly Action _onRefresh;
    private readonly TimeSpan _debounceDelay;
    private readonly TimeProvider _timeProvider;
    private readonly object _gate = new();
    private ITimer? _debounceTimer;
    private bool _started;
    private bool _disposed;

    public LanAddressMonitor(
        Action onRefresh,
        INetworkAddressChangeSource? source = null,
        TimeSpan? debounceDelay = null,
        TimeProvider? timeProvider = null)
    {
        _onRefresh = onRefresh ?? throw new ArgumentNullException(nameof(onRefresh));
        _source = source ?? SystemNetworkAddressChangeSource.Instance;
        _debounceDelay = debounceDelay is { Ticks: >= 0 } delay ? delay : DefaultDebounceDelay;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public void Start()
    {
        lock (_gate)
        {
            if (_disposed || _started)
            {
                return;
            }

            _started = true;
            _source.NetworkAddressChanged += OnNetworkAddressChanged;
        }
    }

    public void Stop()
    {
        ITimer? timerToDispose = null;
        lock (_gate)
        {
            if (!_started)
            {
                return;
            }

            _started = false;
            _source.NetworkAddressChanged -= OnNetworkAddressChanged;
            timerToDispose = _debounceTimer;
            _debounceTimer = null;
        }

        timerToDispose?.Dispose();
    }

    private void OnNetworkAddressChanged(object? sender, EventArgs e)
    {
        lock (_gate)
        {
            if (_disposed || !_started)
            {
                return;
            }

            if (_debounceDelay == TimeSpan.Zero)
            {
                // Fire immediately when zero debounce is requested (e.g. synchronous tests).
                _debounceTimer?.Dispose();
                _debounceTimer = null;
            }
            else if (_debounceTimer is null)
            {
                _debounceTimer = _timeProvider.CreateTimer(OnDebounceElapsed, null, _debounceDelay, Timeout.InfiniteTimeSpan);
                return;
            }
            else
            {
                _debounceTimer.Change(_debounceDelay, Timeout.InfiniteTimeSpan);
                return;
            }
        }

        InvokeSafely();
    }

    private void OnDebounceElapsed(object? state)
    {
        lock (_gate)
        {
            if (_disposed || !_started)
            {
                return;
            }
        }

        InvokeSafely();
    }

    private void InvokeSafely()
    {
        try
        {
            _onRefresh();
        }
        catch
        {
            // Never crash background network-change callbacks.
        }
    }

    public void Dispose()
    {
        ITimer? timerToDispose;
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            if (_started)
            {
                _started = false;
                _source.NetworkAddressChanged -= OnNetworkAddressChanged;
            }

            timerToDispose = _debounceTimer;
            _debounceTimer = null;
        }

        timerToDispose?.Dispose();
    }
}

/// <summary>Pure helper for reconciling refreshed LAN address candidates with the currently selected URL.</summary>
public static class LanAddressSelectionHelper
{
    public sealed record ReconcileResult(
        IReadOnlyList<LanAddressInfo> Candidates,
        string SelectedUrl,
        bool ListChanged,
        bool SelectionChanged);

    public static ReconcileResult Reconcile(
        IReadOnlyList<LanAddressInfo> previousCandidates,
        string? previousSelectedUrl,
        IReadOnlyList<LanAddressInfo> rawNextCandidates,
        string loopbackFallbackUrl)
    {
        var nextCandidates = rawNextCandidates.Count > 0
            ? rawNextCandidates
            : [LanAddressClassifier.CreateLoopbackFallback(loopbackFallbackUrl)];

        var listChanged = previousCandidates.Count != nextCandidates.Count
            || !previousCandidates.SequenceEqual(nextCandidates);

        var hasRealLanCandidate = nextCandidates.Any(c => !string.Equals(c.Url, loopbackFallbackUrl, StringComparison.Ordinal));
        var previousWasLoopback = string.Equals(previousSelectedUrl, loopbackFallbackUrl, StringComparison.Ordinal);

        string nextSelected;
        if (!string.IsNullOrEmpty(previousSelectedUrl)
            && !(previousWasLoopback && hasRealLanCandidate)
            && nextCandidates.Any(c => string.Equals(c.Url, previousSelectedUrl, StringComparison.Ordinal)))
        {
            nextSelected = previousSelectedUrl;
        }
        else
        {
            nextSelected = nextCandidates[0].Url;
        }

        var selectionChanged = !string.Equals(previousSelectedUrl, nextSelected, StringComparison.Ordinal);
        return new ReconcileResult(nextCandidates, nextSelected, listChanged, selectionChanged);
    }
}
