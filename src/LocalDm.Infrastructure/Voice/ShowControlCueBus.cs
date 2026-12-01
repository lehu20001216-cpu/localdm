using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.Voice;

/// <summary>按序异步分发 Cue；发布方只执行 Channel.TryWrite，不等待消费端。</summary>
public sealed class ShowControlCueBus : IShowControlBus, IDisposable
{
    private readonly Channel<ShowControlCue> _queue = Channel.CreateUnbounded<ShowControlCue>(
        new UnboundedChannelOptions { SingleReader = true, SingleWriter = false });
    private readonly object _gate = new();
    private readonly List<Action<ShowControlCue>> _subscribers = [];
    private readonly Task _dispatchTask;
    private bool _disposed;

    public ShowControlCueBus()
    {
        _dispatchTask = Task.Run(DispatchAsync);
    }

    public bool TryPublish(ShowControlCue cue) => _queue.Writer.TryWrite(cue);

    public IDisposable Subscribe(Action<ShowControlCue> subscriber)
    {
        ArgumentNullException.ThrowIfNull(subscriber);
        lock (_gate)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            _subscribers.Add(subscriber);
        }

        return new Subscription(this, subscriber);
    }

    private async Task DispatchAsync()
    {
        await foreach (var cue in _queue.Reader.ReadAllAsync().ConfigureAwait(false))
        {
            Action<ShowControlCue>[] subscribers;
            lock (_gate)
            {
                subscribers = _subscribers.ToArray();
            }

            foreach (var subscriber in subscribers)
            {
                try
                {
                    subscriber(cue);
                }
                catch (Exception ex)
                {
                    RunLog.Write("ShowControl", $"Cue 消费端失败：{ex.GetType().Name}");
                }
            }
        }
    }

    private void Unsubscribe(Action<ShowControlCue> subscriber)
    {
        lock (_gate)
        {
            _subscribers.Remove(subscriber);
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            _queue.Writer.TryComplete();
        }

        GC.KeepAlive(_dispatchTask);
    }

    private sealed class Subscription(ShowControlCueBus owner, Action<ShowControlCue> subscriber) : IDisposable
    {
        private ShowControlCueBus? _owner = owner;

        public void Dispose() => Interlocked.Exchange(ref _owner, null)?.Unsubscribe(subscriber);
    }
}
