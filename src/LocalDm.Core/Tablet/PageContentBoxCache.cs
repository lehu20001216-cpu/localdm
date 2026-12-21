using System.Collections.Concurrent;
using System.Text.Json;

namespace LocalDm.Core.Tablet;

/// <summary>
/// 按原件内容哈希缓存书页正文框检测结果（内存 + 可选磁盘持久化，并发去重）。
/// 同一份原件在重启、换局、多台平板并发拉取清单时只计算一次。
/// </summary>
public sealed class PageContentBoxCache
{
    private const string CacheSubdirectory = "content-box";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly ConcurrentDictionary<string, PageContentBox> _memory = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Lazy<PageContentBox?>> _inFlight = new(StringComparer.Ordinal);

    /// <summary>仅查询内存或磁盘缓存，不触发计算。</summary>
    public bool TryGetCached(string contentHash, string? cacheDirectory, out PageContentBox box)
    {
        box = default;
        if (!TryNormalizeHash(contentHash, out var normalizedHash))
        {
            return false;
        }

        var key = BuildMemoryKey(cacheDirectory, normalizedHash);
        if (_memory.TryGetValue(key, out box))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(cacheDirectory)
            && TryReadDisk(BuildCachePath(cacheDirectory, normalizedHash), out box))
        {
            _memory.TryAdd(key, box);
            return true;
        }

        return false;
    }

    /// <summary>
    /// 按原件哈希获取正文框；未命中缓存时调用 <paramref name="compute"/> 并落盘。
    /// 计算失败或返回 null 时不写入错误缓存并优雅返回 null。
    /// </summary>
    public PageContentBox? GetOrCompute(
        string contentHash,
        string? cacheDirectory,
        Func<PageContentBox?> compute)
    {
        ArgumentNullException.ThrowIfNull(compute);
        if (!TryNormalizeHash(contentHash, out var normalizedHash))
        {
            return null;
        }

        var key = BuildMemoryKey(cacheDirectory, normalizedHash);
        if (_memory.TryGetValue(key, out var cached))
        {
            return cached;
        }

        var lazy = _inFlight.GetOrAdd(
            key,
            _ => new Lazy<PageContentBox?>(
                () => ResolveAndPersist(key, normalizedHash, cacheDirectory, compute),
                LazyThreadSafetyMode.ExecutionAndPublication));
        try
        {
            return lazy.Value;
        }
        finally
        {
            _inFlight.TryRemove(new KeyValuePair<string, Lazy<PageContentBox?>>(key, lazy));
        }
    }

    private PageContentBox? ResolveAndPersist(
        string key,
        string normalizedHash,
        string? cacheDirectory,
        Func<PageContentBox?> compute)
    {
        if (_memory.TryGetValue(key, out var cached))
        {
            return cached;
        }

        string? cachePath = null;
        if (!string.IsNullOrWhiteSpace(cacheDirectory))
        {
            cachePath = BuildCachePath(cacheDirectory, normalizedHash);
            if (TryReadDisk(cachePath, out var diskBox))
            {
                _memory.TryAdd(key, diskBox);
                return diskBox;
            }
        }

        PageContentBox? computed;
        try
        {
            computed = compute();
        }
        catch (Exception)
        {
            return null;
        }

        if (computed is not { IsValid: true } validBox)
        {
            return null;
        }

        _memory.TryAdd(key, validBox);
        if (cachePath is not null)
        {
            WriteDiskAtomic(cachePath, normalizedHash, validBox);
        }

        return validBox;
    }

    private static string BuildMemoryKey(string? cacheDirectory, string normalizedHash) =>
        $"{cacheDirectory ?? string.Empty}|{normalizedHash}";

    private static string BuildCachePath(string cacheDirectory, string normalizedHash) =>
        Path.Combine(cacheDirectory, CacheSubdirectory, $"{normalizedHash}.json");

    private static bool TryNormalizeHash(string? contentHash, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(contentHash))
        {
            return false;
        }

        var trimmed = contentHash.Trim().ToLowerInvariant();
        for (var i = 0; i < trimmed.Length; i++)
        {
            var c = trimmed[i];
            var isSafe = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || c == '-' || c == '_';
            if (!isSafe)
            {
                return false;
            }
        }

        normalized = trimmed;
        return true;
    }

    private static bool TryReadDisk(string cachePath, out PageContentBox box)
    {
        box = default;
        if (!File.Exists(cachePath))
        {
            return false;
        }

        try
        {
            var json = File.ReadAllText(cachePath);
            var parsed = JsonSerializer.Deserialize<CachedBoxDto>(json, JsonOptions);
            if (parsed is null)
            {
                return false;
            }

            var candidate = new PageContentBox(parsed.X, parsed.Y, parsed.Width, parsed.Height);
            if (!candidate.IsValid)
            {
                return false;
            }

            box = candidate;
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static void WriteDiskAtomic(string cachePath, string normalizedHash, PageContentBox box)
    {
        var dir = Path.GetDirectoryName(cachePath);
        if (string.IsNullOrWhiteSpace(dir))
        {
            return;
        }

        var tempPath = Path.Combine(dir, $"{normalizedHash}.{Guid.NewGuid():N}.tmp");
        try
        {
            Directory.CreateDirectory(dir);
            var json = JsonSerializer.Serialize(new CachedBoxDto(box.X, box.Y, box.Width, box.Height), JsonOptions);
            File.WriteAllText(tempPath, json);
            File.Move(tempPath, cachePath, overwrite: false);
        }
        catch (IOException) when (File.Exists(cachePath))
        {
            // 并发请求已完成同一哈希缓存，保留先落盘的文件。
        }
        catch (Exception)
        {
            // 缓存落盘失败不影响主流程。
        }
        finally
        {
            if (File.Exists(tempPath))
            {
                try
                {
                    File.Delete(tempPath);
                }
                catch (IOException)
                {
                    // ignore cleanup failure
                }
            }
        }
    }

    private sealed record CachedBoxDto(double X, double Y, double Width, double Height);
}
