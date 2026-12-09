using System.Collections.Concurrent;

namespace LocalDm.Tablet;

/// <summary>
/// 通用并发请求合并组（Singleflight）：同一 Key 在途只执行一次工厂委托，
/// 所有并发调用方共享同一结果；完成后自动移除，异常时不缓存失败状态以免污染后续请求。
/// </summary>
public sealed class SingleflightGroup<TKey, TValue> where TKey : notnull
{
    private readonly ConcurrentDictionary<TKey, AsyncFlightEntry> _asyncInFlight;
    private readonly ConcurrentDictionary<TKey, SyncFlightEntry> _syncInFlight;

    public SingleflightGroup(IEqualityComparer<TKey>? comparer = null)
    {
        _asyncInFlight = new ConcurrentDictionary<TKey, AsyncFlightEntry>(comparer);
        _syncInFlight = new ConcurrentDictionary<TKey, SyncFlightEntry>(comparer);
    }

    public int InFlightCount => _asyncInFlight.Count + _syncInFlight.Count;

    /// <summary>异步合并：共享同一在途 Task；单个调用方的取消不会中断其他并发等待方。</summary>
    public async Task<TValue> DoAsync(
        TKey key,
        Func<Task<TValue>> factory,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(factory);
        cancellationToken.ThrowIfCancellationRequested();

        var entry = _asyncInFlight.GetOrAdd(
            key,
            k => new AsyncFlightEntry(_asyncInFlight, k, factory));

        return await entry.LazyTask.Value.WaitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>同步合并：供同步读盘路径使用，在途只执行一次，完成后立刻移除。</summary>
    public TValue Do(TKey key, Func<TValue> factory)
    {
        ArgumentNullException.ThrowIfNull(factory);

        var entry = _syncInFlight.GetOrAdd(
            key,
            k => new SyncFlightEntry(_syncInFlight, k, factory));

        return entry.LazyValue.Value;
    }

    private sealed class AsyncFlightEntry
    {
        public Lazy<Task<TValue>> LazyTask { get; }

        public AsyncFlightEntry(
            ConcurrentDictionary<TKey, AsyncFlightEntry> map,
            TKey key,
            Func<Task<TValue>> factory)
        {
            LazyTask = new Lazy<Task<TValue>>(async () =>
            {
                try
                {
                    return await factory().ConfigureAwait(false);
                }
                finally
                {
                    map.TryRemove(new KeyValuePair<TKey, AsyncFlightEntry>(key, this));
                }
            }, LazyThreadSafetyMode.ExecutionAndPublication);
        }
    }

    private sealed class SyncFlightEntry
    {
        public Lazy<TValue> LazyValue { get; }

        public SyncFlightEntry(
            ConcurrentDictionary<TKey, SyncFlightEntry> map,
            TKey key,
            Func<TValue> factory)
        {
            LazyValue = new Lazy<TValue>(() =>
            {
                try
                {
                    return factory();
                }
                finally
                {
                    map.TryRemove(new KeyValuePair<TKey, SyncFlightEntry>(key, this));
                }
            }, LazyThreadSafetyMode.ExecutionAndPublication);
        }
    }
}
