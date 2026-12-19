using System.Security.Cryptography;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// PC 端原件缩略图的持久化磁盘缓存。
/// 按「文件内容哈希 + 页码 + 尺寸」命名，落盘到源码树外的 LOCALDM_STATE_ROOT 下（回退 LOCALDM_DATA_ROOT），
/// 并通过 WebView2 虚拟主机域名直接伺服给前端 img 标签，不再走 bridge 传 base64。
/// </summary>
public static class SourceThumbnailCache
{
    public const string VirtualHostName = "thumbs.paletale.local";
    public const string VirtualOrigin = "https://" + VirtualHostName;

    private static readonly Lock Gate = new();
    private static readonly Dictionary<string, Lazy<string?>> InFlight = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// 缓存目录：优先 LOCALDM_STATE_ROOT\cache\thumbnails，
    /// 未设置环境变量（如双击启动的打包版本）时回落到数据根目录下的 cache\thumbnails。
    /// </summary>
    public static string ResolveCacheDirectory()
    {
        var stateRoot = Environment.GetEnvironmentVariable("LOCALDM_STATE_ROOT");
        if (!string.IsNullOrWhiteSpace(stateRoot))
        {
            return Path.Combine(Path.GetFullPath(stateRoot), "cache", "thumbnails");
        }

        return Path.Combine(Path.GetFullPath(SessionContext.ResolveDataRoot()), "cache", "thumbnails");
    }

    public static string BuildFileName(string contentHash, int pageNumber, int maxDimension)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(contentHash);
        ArgumentOutOfRangeException.ThrowIfLessThan(pageNumber, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(maxDimension, 1);

        var normalizedHash = NormalizeHash(contentHash);
        return $"{normalizedHash}-p{pageNumber}-s{maxDimension}.jpg";
    }

    public static string ToVirtualUrl(string fileName)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(fileName);
        if (fileName.Contains('/') || fileName.Contains('\\') || fileName.Contains("..", StringComparison.Ordinal))
        {
            throw new ArgumentException("缩略图文件名非法。", nameof(fileName));
        }

        return $"{VirtualOrigin}/{fileName}";
    }

    /// <summary>仅检查缓存文件是否已存在且非空，不触发任何渲染。</summary>
    public static string? TryGetExistingUrl(
        string contentHash,
        int pageNumber,
        int maxDimension,
        string? cacheDirectory = null)
    {
        if (string.IsNullOrWhiteSpace(contentHash) || pageNumber < 1 || maxDimension < 1)
        {
            return null;
        }

        string fileName;
        try
        {
            fileName = BuildFileName(contentHash, pageNumber, maxDimension);
        }
        catch (ArgumentException)
        {
            return null;
        }

        var dir = cacheDirectory ?? ResolveCacheDirectory();
        var path = Path.Combine(dir, fileName);
        try
        {
            var info = new FileInfo(path);
            return info.Exists && info.Length > 0 ? ToVirtualUrl(fileName) : null;
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>
    /// 命中磁盘缓存则直接返回文件绝对路径（不调用 renderJpeg）；
    /// 未命中则对同键执行 single-flight 去重并原子写入后返回。
    /// </summary>
    public static string? GetOrCreateFile(
        string contentHash,
        int pageNumber,
        int maxDimension,
        Func<byte[]?> renderJpeg,
        string? cacheDirectory = null)
    {
        ArgumentNullException.ThrowIfNull(renderJpeg);
        var fileName = BuildFileName(contentHash, pageNumber, maxDimension);
        var dir = cacheDirectory ?? ResolveCacheDirectory();
        var targetPath = Path.Combine(dir, fileName);

        if (IsNonEmptyFile(targetPath))
        {
            return targetPath;
        }

        Lazy<string?> flight;
        var isOwner = false;
        lock (Gate)
        {
            if (IsNonEmptyFile(targetPath))
            {
                return targetPath;
            }

            if (!InFlight.TryGetValue(targetPath, out flight!))
            {
                flight = new Lazy<string?>(
                    () => RenderAndPersist(dir, targetPath, renderJpeg),
                    LazyThreadSafetyMode.ExecutionAndPublication);
                InFlight[targetPath] = flight;
                isOwner = true;
            }
        }

        try
        {
            return flight.Value;
        }
        finally
        {
            if (isOwner)
            {
                lock (Gate)
                {
                    if (InFlight.TryGetValue(targetPath, out var current) && ReferenceEquals(current, flight))
                    {
                        InFlight.Remove(targetPath);
                    }
                }
            }
        }
    }

    /// <summary>命中或生成缩略图后返回不可变虚拟主机 URL。</summary>
    public static string? GetOrCreateUrl(
        string contentHash,
        int pageNumber,
        int maxDimension,
        Func<byte[]?> renderJpeg,
        string? cacheDirectory = null)
    {
        var fileName = BuildFileName(contentHash, pageNumber, maxDimension);
        var path = GetOrCreateFile(contentHash, pageNumber, maxDimension, renderJpeg, cacheDirectory);
        return path is null ? null : ToVirtualUrl(fileName);
    }

    /// <summary>计算字节内容的 SHA-256 小写十六进制哈希。</summary>
    public static string ComputeContentHash(ReadOnlySpan<byte> bytes) =>
        Convert.ToHexStringLower(SHA256.HashData(bytes));

    private static string? RenderAndPersist(string dir, string targetPath, Func<byte[]?> renderJpeg)
    {
        try
        {
            if (IsNonEmptyFile(targetPath))
            {
                return targetPath;
            }

            var jpeg = renderJpeg();
            if (jpeg is not { Length: > 0 })
            {
                return null;
            }

            Directory.CreateDirectory(dir);
            var tempPath = $"{targetPath}.{Guid.NewGuid():N}.tmp";
            try
            {
                File.WriteAllBytes(tempPath, jpeg);
                File.Move(tempPath, targetPath, overwrite: true);
                return targetPath;
            }
            catch
            {
                TryDelete(tempPath);
                throw;
            }
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static bool IsNonEmptyFile(string path)
    {
        try
        {
            var info = new FileInfo(path);
            return info.Exists && info.Length > 0;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch (Exception)
        {
            // 清理临时文件失败不影响主流程。
        }
    }

    private static string NormalizeHash(string contentHash)
    {
        var trimmed = contentHash.Trim().ToLowerInvariant();
        if (trimmed.Length == 0 || trimmed.Length > 128)
        {
            throw new ArgumentException("内容哈希长度非法。", nameof(contentHash));
        }

        foreach (var ch in trimmed)
        {
            var isHex = ch is (>= '0' and <= '9') or (>= 'a' and <= 'f');
            if (!isHex)
            {
                throw new ArgumentException("内容哈希只能包含十六进制字符。", nameof(contentHash));
            }
        }

        return trimmed;
    }
}
