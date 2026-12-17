using System.Collections.Generic;

namespace LocalDm.Infrastructure.Import;

internal readonly struct RolePortraitCacheKey : IEquatable<RolePortraitCacheKey>
{
    private static readonly StringComparer PathComparer =
        OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;

    public RolePortraitCacheKey(string fullPath, string expectedContentHash, int maxDimension)
    {
        FullPath = fullPath;
        ExpectedContentHash = expectedContentHash.ToLowerInvariant();
        MaxDimension = maxDimension;
    }

    public string FullPath { get; }

    public string ExpectedContentHash { get; }

    public int MaxDimension { get; }

    public bool Equals(RolePortraitCacheKey other) =>
        MaxDimension == other.MaxDimension
        && string.Equals(ExpectedContentHash, other.ExpectedContentHash, StringComparison.Ordinal)
        && PathComparer.Equals(FullPath, other.FullPath);

    public override bool Equals(object? obj) => obj is RolePortraitCacheKey other && Equals(other);

    public override int GetHashCode() =>
        HashCode.Combine(PathComparer.GetHashCode(FullPath), StringComparer.Ordinal.GetHashCode(ExpectedContentHash), MaxDimension);
}

/// <summary>
/// 线程安全、有界容量的公开角色立绘缩略图内存缓存：
/// 按规范化路径 + 期望内容哈希 + 最大边长索引，并对同键并发转码执行 single-flight 去重。
/// </summary>
internal sealed class RolePortraitCache
{
    public const int DefaultMaxEntries = 128;

    private readonly int _maxEntries;
    private readonly Lock _gate = new();
    private readonly Dictionary<RolePortraitCacheKey, LinkedListNode<CacheEntry>> _entries = new();
    private readonly LinkedList<CacheEntry> _lru = new();
    private readonly Dictionary<RolePortraitCacheKey, Lazy<string?>> _inFlight = new();

    public RolePortraitCache(int maxEntries = DefaultMaxEntries)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(maxEntries, 1);
        _maxEntries = maxEntries;
    }

    public int Count
    {
        get
        {
            lock (_gate)
            {
                return _entries.Count;
            }
        }
    }

    public string? GetOrAdd(
        RolePortraitCacheKey key,
        byte[] verifiedBytes,
        Func<byte[], int, byte[]> encodeThumbnailJpeg)
    {
        ArgumentNullException.ThrowIfNull(verifiedBytes);
        ArgumentNullException.ThrowIfNull(encodeThumbnailJpeg);

        Lazy<string?> flight;
        lock (_gate)
        {
            if (_entries.TryGetValue(key, out var existing))
            {
                _lru.Remove(existing);
                _lru.AddFirst(existing);
                return existing.Value.DataUrl;
            }

            if (!_inFlight.TryGetValue(key, out flight!))
            {
                flight = new Lazy<string?>(
                    () => TryEncodeDataUrl(verifiedBytes, key.MaxDimension, encodeThumbnailJpeg),
                    LazyThreadSafetyMode.ExecutionAndPublication);
                _inFlight[key] = flight;
            }
        }

        var dataUrl = flight.Value;

        lock (_gate)
        {
            if (!_inFlight.TryGetValue(key, out var currentFlight) || !ReferenceEquals(currentFlight, flight))
            {
                // 编码期间已被外部 Invalidate / Clear，不回填可能过期的条目。
                return dataUrl;
            }

            _inFlight.Remove(key);
            if (dataUrl is null)
            {
                return null;
            }

            if (_entries.TryGetValue(key, out var existing))
            {
                existing.Value = new CacheEntry(key, dataUrl);
                _lru.Remove(existing);
                _lru.AddFirst(existing);
            }
            else
            {
                var node = new LinkedListNode<CacheEntry>(new CacheEntry(key, dataUrl));
                _lru.AddFirst(node);
                _entries[key] = node;
                while (_entries.Count > _maxEntries && _lru.Last is { } oldest)
                {
                    _lru.RemoveLast();
                    _entries.Remove(oldest.Value.Key);
                }
            }
        }

        return dataUrl;
    }

    public void Invalidate(RolePortraitCacheKey key)
    {
        lock (_gate)
        {
            if (_entries.Remove(key, out var node))
            {
                _lru.Remove(node);
            }

            _inFlight.Remove(key);
        }
    }

    public void Clear()
    {
        lock (_gate)
        {
            _entries.Clear();
            _lru.Clear();
            _inFlight.Clear();
        }
    }

    private static string? TryEncodeDataUrl(
        byte[] verifiedBytes,
        int maxDimension,
        Func<byte[], int, byte[]> encodeThumbnailJpeg)
    {
        try
        {
            var jpeg = encodeThumbnailJpeg(verifiedBytes, maxDimension);
            return "data:image/jpeg;base64," + Convert.ToBase64String(jpeg);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private readonly record struct CacheEntry(RolePortraitCacheKey Key, string DataUrl);
}
