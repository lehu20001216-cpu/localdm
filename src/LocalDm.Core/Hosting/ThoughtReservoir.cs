using LocalDm.Core.Ports;

namespace LocalDm.Core.Hosting;

/// <summary>后台预判的候场区；取消时清空草稿且不触碰主持对话记忆。</summary>
public sealed class ThoughtReservoir : IDisposable
{
    private readonly object _gate = new();
    private CancellationTokenSource? _active;
    private MagpieCompletion? _draft;
    private bool _disposed;

    public MagpieCompletion? Draft
    {
        get { lock (_gate) return _draft; }
    }

    public async Task<MagpieCompletion?> ForecastAsync(
        Func<CancellationToken, Task<MagpieCompletion>> forecast,
        CancellationToken cancellationToken = default)
    {
        CancellationTokenSource linked;
        lock (_gate)
        {
            if (_disposed || _active is not null)
            {
                return null;
            }

            linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            _active = linked;
            _draft = null;
        }

        try
        {
            var draft = await forecast(linked.Token).ConfigureAwait(false);
            lock (_gate)
            {
                if (_disposed || linked.IsCancellationRequested || !ReferenceEquals(_active, linked))
                {
                    return null;
                }

                _draft = draft;
                return draft;
            }
        }
        catch (OperationCanceledException) when (linked.IsCancellationRequested)
        {
            return null;
        }
        finally
        {
            var dispose = false;
            lock (_gate)
            {
                if (ReferenceEquals(_active, linked))
                {
                    _active = null;
                    dispose = true;
                }
            }

            if (dispose)
            {
                linked.Dispose();
            }
        }
    }

    public void ClearDraft()
    {
        lock (_gate) _draft = null;
    }

    public void ClearDraft(MagpieCompletion expectedDraft)
    {
        lock (_gate)
        {
            if (ReferenceEquals(_draft, expectedDraft))
            {
                _draft = null;
            }
        }
    }

    public void Cancel()
    {
        CancellationTokenSource? active;
        lock (_gate)
        {
            active = _active;
            _active = null;
            _draft = null;
        }

        if (active is not null)
        {
            _ = CancelAndDisposeAsync(active);
        }
    }

    public void Dispose()
    {
        lock (_gate) _disposed = true;
        Cancel();
    }

    private static async Task CancelAndDisposeAsync(CancellationTokenSource source)
    {
        try
        {
            await source.CancelAsync().ConfigureAwait(false);
        }
        finally
        {
            source.Dispose();
        }
    }
}
