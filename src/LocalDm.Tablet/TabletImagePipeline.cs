using System.Collections.Concurrent;
using System.Security.Cryptography;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public enum ImageResourceKind
{
    Card = 0,
    RoleSourcePage = 1,
    RoleIntroduction = 2,
    HandbookPage = 3,
    TruthPage = 4,
}

public enum TabletImageVariant
{
    Scaled = 0,
    Full = 1,
    Thumb = 2,
}

public readonly record struct ImageFlightKey(
    ITabletContent Content,
    ImageResourceKind Kind,
    string ResourceId,
    int SubIndex,
    bool IsFull,
    TabletImageVariant Variant = TabletImageVariant.Scaled);

public sealed record ImagePipelineResult(
    bool Found,
    TabletQueryFailure Failure,
    byte[] Bytes,
    string ContentType,
    string OriginalHash,
    string ETag);

/// <summary>
/// 平板图片数据面管线：
/// 1) SingleflightGroup 合并同图同规格并发请求（读盘、哈希与缩放严格只执行 1 次）；
/// 2) Bulkhead（SemaphoreSlim 上限 + BelowNormal 独立工作线程）隔离图片 CPU/磁盘负载，绝不阻塞 Kestrel 控制面；
/// 3) 低优先级后台预热队列，发牌/开局后静默将缩图落盘到 tablet-sized 缓存。
/// </summary>
public sealed class TabletImagePipeline : IDisposable
{
    private readonly record struct PrewarmTarget(
        ITabletContent Content,
        int Generation,
        string CardId,
        TabletCardSide Side);

    private readonly record struct PrewarmDedupeKey(
        ITabletContent Content,
        int Generation,
        string CardId,
        TabletCardSide Side);

    private readonly record struct WorkItem(
        Func<ImagePipelineResult> Execute,
        TaskCompletionSource<ImagePipelineResult> Completion);

    private readonly ITabletImageScaler? _imageScaler;
    private readonly SingleflightGroup<ImageFlightKey, ImagePipelineResult> _singleflight = new();
    private readonly SemaphoreSlim _bulkhead;
    private readonly SemaphoreSlim _workAvailable = new(0);
    private readonly ConcurrentQueue<WorkItem> _liveQueue = new();
    private readonly ConcurrentQueue<WorkItem> _prewarmQueue = new();
    private readonly ConcurrentQueue<PrewarmTarget> _prewarmTargets = new();
    private readonly ConcurrentDictionary<PrewarmDedupeKey, byte> _prewarmed = new();
    private readonly Thread[] _workers;
    private int _prewarmPumpRunning;
    private volatile bool _disposed;

    public TabletImagePipeline(ITabletImageScaler? imageScaler = null, int? maxConcurrency = null)
    {
        _imageScaler = imageScaler;
        MaxConcurrency = maxConcurrency is > 0
            ? maxConcurrency.Value
            : Math.Clamp(Environment.ProcessorCount, 2, 4);
        _bulkhead = new SemaphoreSlim(MaxConcurrency, MaxConcurrency);
        _workers = new Thread[MaxConcurrency];
        for (var i = 0; i < MaxConcurrency; i++)
        {
            var worker = new Thread(WorkerLoop)
            {
                IsBackground = true,
                Priority = ThreadPriority.BelowNormal,
                Name = $"LocalDm-TabletImage-{i}",
            };
            worker.Start();
            _workers[i] = worker;
        }
    }

    public int MaxConcurrency { get; }

    public int InFlightCount => _singleflight.InFlightCount;

    public Task<ImagePipelineResult> GetOrLoadCardImageAsync(
        ITabletContent content,
        string cardId,
        TabletCardSide side,
        bool isFull,
        CancellationToken cancellationToken) =>
        GetOrLoadCardImageAsync(
            content,
            cardId,
            side,
            isFull ? TabletImageVariant.Full : TabletImageVariant.Scaled,
            cancellationToken);

    public Task<ImagePipelineResult> GetOrLoadCardImageAsync(
        ITabletContent content,
        string cardId,
        TabletCardSide side,
        TabletImageVariant variant,
        CancellationToken cancellationToken)
    {
        var isFull = variant == TabletImageVariant.Full;
        var key = new ImageFlightKey(content, ImageResourceKind.Card, cardId, (int)side, isFull, variant);
        return _singleflight.DoAsync(
            key,
            () => EnqueueWorkAsync(
                _liveQueue,
                () => LoadCardImage(content, cardId, side, variant)),
            cancellationToken);
    }

    public Task<ImagePipelineResult> GetOrLoadRoleSourcePageAsync(
        ITabletContent content,
        string roleId,
        int page,
        bool isFull,
        CancellationToken cancellationToken)
    {
        var key = new ImageFlightKey(content, ImageResourceKind.RoleSourcePage, roleId, page, isFull);
        return _singleflight.DoAsync(
            key,
            () => EnqueueWorkAsync(
                _liveQueue,
                () => LoadRoleSourcePage(content, roleId, page, isFull)),
            cancellationToken);
    }

    public Task<ImagePipelineResult> GetOrLoadPublicRoleImageAsync(
        PackageTabletContent content,
        string roleId,
        bool isFull,
        CancellationToken cancellationToken)
    {
        var key = new ImageFlightKey(content, ImageResourceKind.RoleIntroduction, roleId, 0, isFull);
        return _singleflight.DoAsync(
            key,
            () => EnqueueWorkAsync(
                _liveQueue,
                () => LoadPublicRoleImage(content, roleId, isFull)),
            cancellationToken);
    }

    public Task<ImagePipelineResult> GetOrLoadHandbookOrTruthPageAsync(
        ITabletContent content,
        bool truth,
        int page,
        bool isFull,
        CancellationToken cancellationToken)
    {
        var kind = truth ? ImageResourceKind.TruthPage : ImageResourceKind.HandbookPage;
        var key = new ImageFlightKey(content, kind, string.Empty, page, isFull);
        return _singleflight.DoAsync(
            key,
            () => EnqueueWorkAsync(
                _liveQueue,
                () => LoadHandbookOrTruthPage(content, truth, page, isFull)),
            cancellationToken);
    }

    /// <summary>
    /// 后台静默预热指定材料/卡片（或全部可用卡片）的平板缩图到磁盘缓存。
    /// 不阻塞调用方、不抢占在线点图优先级、异常静默记录日志。
    /// </summary>
    public void EnqueuePrewarm(
        ITabletContent? content,
        int generation,
        IEnumerable<string>? materialOrCardIds = null,
        bool includeAllAvailableWhenFilterEmpty = false)
    {
        if (_disposed || _imageScaler is null || content is null)
        {
            return;
        }

        if (content is SwitchableTabletContent sw)
        {
            var snap = sw.Snapshot;
            if (snap.State != TabletStoryState.Ready || snap.Inner is null)
            {
                return;
            }
            content = snap.Inner;
        }

        if (string.IsNullOrWhiteSpace(content.TabletSizedCacheDirectory))
        {
            return;
        }

        HashSet<string>? filter = null;
        if (materialOrCardIds is not null)
        {
            filter = new HashSet<string>(
                materialOrCardIds.Where(id => !string.IsNullOrWhiteSpace(id)),
                StringComparer.Ordinal);
        }

        var useFilter = filter is { Count: > 0 };
        if (!useFilter && !includeAllAvailableWhenFilterEmpty)
        {
            return;
        }

        if (_prewarmed.Count > 4096)
        {
            _prewarmed.Clear();
        }

        var enqueuedAny = false;
        foreach (var card in content.Cards)
        {
            if (!card.IsAvailable)
            {
                continue;
            }

            if (useFilter && !filter!.Contains(card.GroupName) && !filter.Contains(card.CardId))
            {
                continue;
            }

            if (_prewarmed.TryAdd(new PrewarmDedupeKey(content, generation, card.CardId, TabletCardSide.Front), 0))
            {
                _prewarmTargets.Enqueue(new PrewarmTarget(content, generation, card.CardId, TabletCardSide.Front));
                enqueuedAny = true;
            }

            if (card.HasBack
                && _prewarmed.TryAdd(new PrewarmDedupeKey(content, generation, card.CardId, TabletCardSide.Back), 0))
            {
                _prewarmTargets.Enqueue(new PrewarmTarget(content, generation, card.CardId, TabletCardSide.Back));
                enqueuedAny = true;
            }
        }

        if (enqueuedAny)
        {
            SchedulePrewarmPump();
        }
    }

    private void SchedulePrewarmPump()
    {
        if (_disposed)
        {
            return;
        }

        if (Interlocked.CompareExchange(ref _prewarmPumpRunning, 1, 0) == 0)
        {
            _ = Task.Run(DrainPrewarmTargetsAsync);
        }
    }

    private async Task DrainPrewarmTargetsAsync()
    {
        try
        {
            while (!_disposed)
            {
                var batch = new List<Task>(MaxConcurrency);
                while (batch.Count < MaxConcurrency && _prewarmTargets.TryDequeue(out var target))
                {
                    batch.Add(PrewarmSingleCardAsync(target));
                }

                if (batch.Count == 0)
                {
                    Volatile.Write(ref _prewarmPumpRunning, 0);
                    if (_prewarmTargets.IsEmpty || _disposed)
                    {
                        break;
                    }

                    if (Interlocked.CompareExchange(ref _prewarmPumpRunning, 1, 0) != 0)
                    {
                        break;
                    }

                    continue;
                }

                await Task.WhenAll(batch).ConfigureAwait(false);
            }
        }
        catch (Exception ex)
        {
            Volatile.Write(ref _prewarmPumpRunning, 0);
            RunLog.Write("Tablet", "后台预热调度异常：" + ex.GetType().Name);
        }
    }

    private async Task PrewarmSingleCardAsync(PrewarmTarget target)
    {
        if (_disposed || _imageScaler is null)
        {
            return;
        }

        try
        {
            var cacheDir = target.Content.TabletSizedCacheDirectory;
            if (string.IsNullOrWhiteSpace(cacheDir))
            {
                return;
            }

            var hasVerifiedHash = target.Content.TryGetVerifiedCardAssetHash(target.CardId, target.Side, out var verifiedHash);
            var needScaled = !hasVerifiedHash || !_imageScaler.TryGetCachedTabletJpegLength(verifiedHash, cacheDir, out _);
            var needThumb = !hasVerifiedHash || !_imageScaler.TryGetCachedTabletJpegLength(verifiedHash, cacheDir, out _, TabletImageDefaults.ThumbMaxLongEdge);
            if (!needScaled && !needThumb)
            {
                return;
            }

            if (needScaled && needThumb)
            {
                var key = new ImageFlightKey(target.Content, ImageResourceKind.Card, target.CardId, (int)target.Side, IsFull: false, TabletImageVariant.Scaled);
                await _singleflight.DoAsync(
                    key,
                    () => EnqueueWorkAsync(
                        _prewarmQueue,
                        () => PrewarmCardBothVariants(target.Content, target.CardId, target.Side, cacheDir)),
                    CancellationToken.None).ConfigureAwait(false);
                return;
            }

            if (needScaled)
            {
                var key = new ImageFlightKey(target.Content, ImageResourceKind.Card, target.CardId, (int)target.Side, IsFull: false, TabletImageVariant.Scaled);
                await _singleflight.DoAsync(
                    key,
                    () => EnqueueWorkAsync(
                        _prewarmQueue,
                        () => LoadCardImage(target.Content, target.CardId, target.Side, TabletImageVariant.Scaled)),
                    CancellationToken.None).ConfigureAwait(false);
            }

            if (needThumb)
            {
                var thumbKey = new ImageFlightKey(target.Content, ImageResourceKind.Card, target.CardId, (int)target.Side, IsFull: false, TabletImageVariant.Thumb);
                await _singleflight.DoAsync(
                    thumbKey,
                    () => EnqueueWorkAsync(
                        _prewarmQueue,
                        () => LoadCardImage(target.Content, target.CardId, target.Side, TabletImageVariant.Thumb)),
                    CancellationToken.None).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (_disposed)
        {
        }
        catch (Exception ex)
        {
            RunLog.Write("Tablet", $"后台缩图预热跳过（{target.CardId}）：{ex.GetType().Name}");
        }
    }

    private Task<ImagePipelineResult> EnqueueWorkAsync(
        ConcurrentQueue<WorkItem> queue,
        Func<ImagePipelineResult> work)
    {
        if (_disposed)
        {
            return Task.FromCanceled<ImagePipelineResult>(new CancellationToken(true));
        }

        var tcs = new TaskCompletionSource<ImagePipelineResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        queue.Enqueue(new WorkItem(work, tcs));
        try
        {
            _workAvailable.Release();
        }
        catch (ObjectDisposedException)
        {
            tcs.TrySetCanceled();
        }

        return tcs.Task;
    }

    private void WorkerLoop()
    {
        while (true)
        {
            try
            {
                _workAvailable.Wait();
            }
            catch (ObjectDisposedException)
            {
                break;
            }

            if (_disposed)
            {
                break;
            }

            if (!_liveQueue.TryDequeue(out var item) && !_prewarmQueue.TryDequeue(out item))
            {
                continue;
            }

            try
            {
                _bulkhead.Wait();
                try
                {
                    if (_disposed)
                    {
                        item.Completion.TrySetCanceled();
                        continue;
                    }

                    var result = item.Execute();
                    item.Completion.TrySetResult(result);
                }
                finally
                {
                    _bulkhead.Release();
                }
            }
            catch (Exception ex)
            {
                item.Completion.TrySetException(ex);
            }
        }
    }

    private ImagePipelineResult PrewarmCardBothVariants(
        ITabletContent content,
        string cardId,
        TabletCardSide side,
        string cacheDir)
    {
        if (!content.TryGetCardImage(cardId, side, out var bytes, out var contentType, out var failure))
        {
            return new ImagePipelineResult(false, failure, [], contentType, string.Empty, string.Empty);
        }

        var originalHash = content.TryGetVerifiedCardAssetHash(cardId, side, out var verifiedHash)
            ? verifiedHash.ToLowerInvariant()
            : Convert.ToHexStringLower(SHA256.HashData(bytes));

        var scaled = _imageScaler!.ScaleToTabletJpeg(
            bytes,
            contentType,
            cacheDir,
            originalHash,
            TabletImageDefaults.MaxLongEdge,
            TabletImageDefaults.JpegQuality);
        _imageScaler.ScaleToTabletJpeg(
            bytes,
            contentType,
            cacheDir,
            originalHash,
            TabletImageDefaults.ThumbMaxLongEdge,
            TabletImageDefaults.ThumbJpegQuality);

        var etag = BuildScaledETag(originalHash, allowPrivateCache: true, isThumb: false);
        return new ImagePipelineResult(true, TabletQueryFailure.None, scaled.Bytes, scaled.ContentType, originalHash, etag);
    }

    private ImagePipelineResult LoadCardImage(
        ITabletContent content,
        string cardId,
        TabletCardSide side,
        TabletImageVariant variant)
    {
        if (!content.TryGetCardImage(cardId, side, out var bytes, out var contentType, out var failure))
        {
            return new ImagePipelineResult(false, failure, [], contentType, string.Empty, string.Empty);
        }

        var knownHash = content.TryGetVerifiedCardAssetHash(cardId, side, out var verifiedHash)
            ? verifiedHash
            : null;
        return FinalizeImageResult(bytes, contentType, content, knownHash, variant == TabletImageVariant.Full, allowPrivateCache: true, pagePrefix: null, isThumb: variant == TabletImageVariant.Thumb);
    }

    private ImagePipelineResult LoadRoleSourcePage(
        ITabletContent content,
        string roleId,
        int page,
        bool isFull)
    {
        if (!content.TryGetRoleSourcePage(roleId, page, out var bytes, out var contentType))
        {
            return new ImagePipelineResult(false, TabletQueryFailure.NotFound, [], contentType, string.Empty, string.Empty);
        }

        var knownHash = content.TryGetVerifiedRoleSourcePageHash(roleId, page, out var verifiedHash)
            ? verifiedHash
            : null;
        return FinalizeImageResult(bytes, contentType, content, knownHash, isFull, allowPrivateCache: true, pagePrefix: null);
    }

    private ImagePipelineResult LoadPublicRoleImage(
        PackageTabletContent content,
        string roleId,
        bool isFull)
    {
        if (!content.TryGetPublicRoleImage(roleId, out var bytes, out var contentType))
        {
            return new ImagePipelineResult(false, TabletQueryFailure.NotFound, [], contentType, string.Empty, string.Empty);
        }

        var knownHash = content.TryGetVerifiedPublicRoleImageHash(roleId, out var verifiedHash)
            ? verifiedHash
            : null;
        return FinalizeImageResult(bytes, contentType, content, knownHash, isFull, allowPrivateCache: true, pagePrefix: null);
    }

    private ImagePipelineResult LoadHandbookOrTruthPage(
        ITabletContent content,
        bool truth,
        int page,
        bool isFull)
    {
        byte[] bytes;
        string contentType;
        var found = truth
            ? content.TryGetTruthPage(page, out bytes, out contentType)
            : content.TryGetHandbookPage(page, out bytes, out contentType);
        if (!found)
        {
            return new ImagePipelineResult(false, TabletQueryFailure.NotFound, [], contentType, string.Empty, string.Empty);
        }

        var knownHash = truth
            ? (content.TryGetVerifiedTruthPageHash(page, out var th) ? th : null)
            : (content.TryGetVerifiedHandbookPageHash(page, out var hh) ? hh : null);
        return FinalizeImageResult(
            bytes,
            contentType,
            content,
            knownHash,
            isFull,
            allowPrivateCache: false,
            pagePrefix: truth ? "truth" : "hand");
    }

    private ImagePipelineResult FinalizeImageResult(
        byte[] bytes,
        string contentType,
        ITabletContent content,
        string? knownSourceHash,
        bool isFull,
        bool allowPrivateCache,
        string? pagePrefix,
        bool isThumb = false)
    {
        var originalHash = !string.IsNullOrWhiteSpace(knownSourceHash)
            ? knownSourceHash.ToLowerInvariant()
            : Convert.ToHexStringLower(SHA256.HashData(bytes));

        var scaledApplied = false;
        if (!isFull && _imageScaler is not null)
        {
            var maxLongEdge = isThumb ? TabletImageDefaults.ThumbMaxLongEdge : TabletImageDefaults.MaxLongEdge;
            var quality = isThumb ? TabletImageDefaults.ThumbJpegQuality : TabletImageDefaults.JpegQuality;
            var scaled = _imageScaler.ScaleToTabletJpeg(
                bytes,
                contentType,
                content.TabletSizedCacheDirectory,
                originalHash,
                maxLongEdge,
                quality);
            bytes = scaled.Bytes;
            contentType = scaled.ContentType;
            scaledApplied = true;
        }

        string etag;
        if (scaledApplied)
        {
            etag = BuildScaledETag(originalHash, allowPrivateCache, isThumb);
        }
        else if (pagePrefix is not null)
        {
            var tagHex = isFull
                ? originalHash
                : Convert.ToHexString(SHA256.HashData(bytes), 0, 16);
            etag = $"\"{pagePrefix}:{(isFull ? "full" : "scaled")}:{tagHex}\"";
        }
        else
        {
            etag = $"\"priv:{(isFull ? "full" : "raw")}:{originalHash}\"";
        }

        return new ImagePipelineResult(true, TabletQueryFailure.None, bytes, contentType, originalHash, etag);
    }

    internal static string BuildScaledETag(string sourceHashLower, bool allowPrivateCache, bool isThumb = false) =>
        $"\"{(allowPrivateCache ? "priv" : "reval")}:{(isThumb ? "thumb" : "scaled")}:{sourceHashLower.ToLowerInvariant()}\"";

    internal static string BuildFullETag(string sourceHashLower, string? pagePrefix = null) =>
        pagePrefix is not null
            ? $"\"{pagePrefix}:full:{sourceHashLower.ToLowerInvariant()}\""
            : $"\"priv:full:{sourceHashLower.ToLowerInvariant()}\"";

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;
        try
        {
            _workAvailable.Release(_workers.Length);
        }
        catch (ObjectDisposedException)
        {
        }

        foreach (var worker in _workers)
        {
            if (worker.IsAlive)
            {
                worker.Join(TimeSpan.FromSeconds(1));
            }
        }

        while (_liveQueue.TryDequeue(out var live))
        {
            live.Completion.TrySetCanceled();
        }

        while (_prewarmQueue.TryDequeue(out var prewarm))
        {
            prewarm.Completion.TrySetCanceled();
        }

        _workAvailable.Dispose();
        _bulkhead.Dispose();
    }
}
