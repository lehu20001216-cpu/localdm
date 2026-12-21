using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>基于 Windows WIC 的平板缩图实现：按长边等比缩放并编码为 JPEG，按源文件 SHA-256 落盘缓存并做并发去重。</summary>
public sealed class WicTabletImageScaler : ITabletImageScaler
{
    private readonly ConcurrentDictionary<string, Lazy<TabletScaledImage>> _inFlight = new(StringComparer.Ordinal);
    private int _encodeCount;

    /// <summary>本实例累计执行的 WIC 缩放编码次数（供并发去重测试断言）。</summary>
    public int EncodeCount => Volatile.Read(ref _encodeCount);

    public TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory = null,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality) =>
        ScaleToTabletJpeg(sourceBytes, originalContentType, cacheDirectory, knownSourceHash: null, maxLongEdge, quality);

    public TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory,
        string? knownSourceHash,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality)
    {
        ArgumentNullException.ThrowIfNull(sourceBytes);
        if (sourceBytes.Length == 0)
        {
            return new TabletScaledImage(sourceBytes, originalContentType);
        }

        var clampedEdge = Math.Max(1, maxLongEdge);
        var clampedQuality = Math.Clamp(quality, 1, 100);
        var sourceHash = string.IsNullOrWhiteSpace(knownSourceHash)
            ? Convert.ToHexStringLower(SHA256.HashData(sourceBytes))
            : knownSourceHash.ToLowerInvariant();
        string? cachePath = null;

        if (!string.IsNullOrWhiteSpace(cacheDirectory))
        {
            cachePath = BuildCachePath(cacheDirectory, sourceHash, clampedEdge);
            if (TryReadCached(cachePath, out var cached))
            {
                return new TabletScaledImage(cached, "image/jpeg");
            }
        }

        // 同图同规格并发请求只解码缩放一次（single-flight），避免 6 台平板同时开局把 CPU/内存打满。
        var flightKey = $"{cacheDirectory ?? string.Empty}|{sourceHash}|{clampedEdge}|{clampedQuality}";
        var lazy = _inFlight.GetOrAdd(
            flightKey,
            _ => new Lazy<TabletScaledImage>(
                () => EncodeAndCache(sourceBytes, cacheDirectory, cachePath, sourceHash, clampedEdge, clampedQuality),
                LazyThreadSafetyMode.ExecutionAndPublication));
        try
        {
            return lazy.Value;
        }
        finally
        {
            _inFlight.TryRemove(new KeyValuePair<string, Lazy<TabletScaledImage>>(flightKey, lazy));
        }
    }

    public bool TryGetCachedTabletJpegLength(
        string sourceContentHash,
        string? cacheDirectory,
        out long length,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge)
    {
        length = 0;
        if (string.IsNullOrWhiteSpace(sourceContentHash) || string.IsNullOrWhiteSpace(cacheDirectory))
        {
            return false;
        }

        var cachePath = BuildCachePath(cacheDirectory, sourceContentHash.ToLowerInvariant(), Math.Max(1, maxLongEdge));
        try
        {
            var info = new FileInfo(cachePath);
            if (!info.Exists || info.Length <= 0)
            {
                return false;
            }

            length = info.Length;
            return true;
        }
        catch (IOException)
        {
            return false;
        }
    }

    public bool TryReadCachedTabletJpeg(
        string sourceContentHash,
        string? cacheDirectory,
        out TabletScaledImage scaled,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge)
    {
        scaled = default;
        if (string.IsNullOrWhiteSpace(sourceContentHash) || string.IsNullOrWhiteSpace(cacheDirectory))
        {
            return false;
        }

        var cachePath = BuildCachePath(cacheDirectory, sourceContentHash.ToLowerInvariant(), Math.Max(1, maxLongEdge));
        if (!TryReadCached(cachePath, out var cached))
        {
            return false;
        }

        scaled = new TabletScaledImage(cached, "image/jpeg");
        return true;
    }

    public TabletAvatarEncodeResult EncodeAvatarSquareJpeg(
        byte[] sourceBytes,
        int targetSize = 256,
        int quality = 85,
        int maxDimension = 12_000,
        long maxTotalPixels = 50_000_000)
    {
        if (sourceBytes is null || sourceBytes.Length == 0 || targetSize <= 0)
        {
            return new TabletAvatarEncodeResult(TabletAvatarImageStatus.InvalidImage);
        }

        try
        {
            using var input = new MemoryStream(sourceBytes, writable: false);
            var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None);
            if (decoder.Frames.Count == 0)
            {
                return new TabletAvatarEncodeResult(TabletAvatarImageStatus.InvalidImage);
            }

            var frame = decoder.Frames[0];
            var width = frame.PixelWidth;
            var height = frame.PixelHeight;
            if (width <= 0 || height <= 0)
            {
                return new TabletAvatarEncodeResult(TabletAvatarImageStatus.InvalidImage);
            }

            if (width > maxDimension || height > maxDimension || (long)width * height > maxTotalPixels)
            {
                return new TabletAvatarEncodeResult(TabletAvatarImageStatus.DimensionsTooLarge);
            }

            var side = Math.Min(width, height);
            var cropX = (width - side) / 2;
            var cropY = (height - side) / 2;
            BitmapSource square = side == width && side == height
                ? frame
                : new CroppedBitmap(frame, new System.Windows.Int32Rect(cropX, cropY, side, side));

            BitmapSource resized = square;
            if (side != targetSize)
            {
                var scale = (double)targetSize / side;
                resized = new TransformedBitmap(square, new ScaleTransform(scale, scale));
                if (resized.PixelWidth != targetSize || resized.PixelHeight != targetSize)
                {
                    var cw = Math.Min(targetSize, resized.PixelWidth);
                    var ch = Math.Min(targetSize, resized.PixelHeight);
                    resized = new CroppedBitmap(resized, new System.Windows.Int32Rect(0, 0, cw, ch));
                }
            }

            using var output = new MemoryStream();
            var encoder = new JpegBitmapEncoder { QualityLevel = Math.Clamp(quality, 1, 100) };
            // 新建 BitmapFrame(resized) 不携带原图 Metadata，重编码后自动去除 EXIF。
            encoder.Frames.Add(BitmapFrame.Create(resized));
            encoder.Save(output);
            var jpegBytes = output.ToArray();
            var sha256 = Convert.ToHexStringLower(SHA256.HashData(jpegBytes));
            return new TabletAvatarEncodeResult(TabletAvatarImageStatus.Ok, jpegBytes, sha256);
        }
        catch (Exception)
        {
            return new TabletAvatarEncodeResult(TabletAvatarImageStatus.InvalidImage);
        }
    }

    public bool TryDecodeGrayscale(
        byte[] sourceBytes,
        int maxLongEdge,
        out byte[] luminance,
        out int width,
        out int height)
    {
        luminance = [];
        width = 0;
        height = 0;
        if (sourceBytes is null || sourceBytes.Length == 0 || maxLongEdge <= 0)
        {
            return false;
        }

        try
        {
            using var input = new MemoryStream(sourceBytes, writable: false);
            var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            if (decoder.Frames.Count == 0)
            {
                return false;
            }

            BitmapSource source = decoder.Frames[0];
            if (source.PixelWidth <= 0 || source.PixelHeight <= 0)
            {
                return false;
            }

            var maxSide = Math.Max(source.PixelWidth, source.PixelHeight);
            if (maxSide > maxLongEdge)
            {
                var scale = (double)maxLongEdge / maxSide;
                source = new TransformedBitmap(source, new ScaleTransform(scale, scale));
            }

            var gray = source.Format == PixelFormats.Gray8
                ? source
                : new FormatConvertedBitmap(source, PixelFormats.Gray8, null, 0);
            var w = gray.PixelWidth;
            var h = gray.PixelHeight;
            if (w <= 0 || h <= 0)
            {
                return false;
            }

            var buffer = new byte[w * h];
            gray.CopyPixels(buffer, w, 0);
            luminance = buffer;
            width = w;
            height = h;
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static string BuildCachePath(string cacheDirectory, string normalizedHash, int clampedEdge) =>
        Path.Combine(cacheDirectory, $"{normalizedHash}-{clampedEdge}.jpg");

    private TabletScaledImage EncodeAndCache(
        byte[] sourceBytes,
        string? cacheDirectory,
        string? cachePath,
        string sourceHash,
        int clampedEdge,
        int clampedQuality)
    {
        if (cachePath is not null && TryReadCached(cachePath, out var cached))
        {
            return new TabletScaledImage(cached, "image/jpeg");
        }

        Interlocked.Increment(ref _encodeCount);
        var jpegBytes = EncodeJpeg(sourceBytes, clampedEdge, clampedQuality);

        if (cachePath is not null && cacheDirectory is not null)
        {
            WriteCacheAtomic(cacheDirectory, cachePath, sourceHash, clampedEdge, jpegBytes);
        }

        return new TabletScaledImage(jpegBytes, "image/jpeg");
    }

    private static bool TryReadCached(string cachePath, out byte[] bytes)
    {
        bytes = [];
        if (!File.Exists(cachePath))
        {
            return false;
        }

        try
        {
            using var stream = new FileStream(cachePath, FileMode.Open, FileAccess.Read, FileShare.Read);
            var buffer = new byte[stream.Length];
            stream.ReadExactly(buffer);
            bytes = buffer;
            return bytes.Length > 0;
        }
        catch (IOException)
        {
            return false;
        }
    }

    private static byte[] EncodeJpeg(byte[] imageBytes, int maxLongEdge, int quality)
    {
        using var input = new MemoryStream(imageBytes, writable: false);
        var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
        var frame = decoder.Frames[0];
        BitmapSource source = frame;
        var maxSide = Math.Max(frame.PixelWidth, frame.PixelHeight);
        if (maxSide > maxLongEdge)
        {
            var scale = (double)maxLongEdge / maxSide;
            source = new TransformedBitmap(frame, new ScaleTransform(scale, scale));
        }

        using var output = new MemoryStream();
        var encoder = new JpegBitmapEncoder { QualityLevel = quality };
        encoder.Frames.Add(BitmapFrame.Create(source));
        encoder.Save(output);
        return output.ToArray();
    }

    private static void WriteCacheAtomic(
        string cacheDirectory,
        string cachePath,
        string sourceHash,
        int maxLongEdge,
        byte[] jpegBytes)
    {
        Directory.CreateDirectory(cacheDirectory);
        var tempPath = Path.Combine(cacheDirectory, $"{sourceHash}-{maxLongEdge}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(tempPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(jpegBytes);
                stream.Flush();
            }

            // 缓存文件按内容哈希命名且不可变：另一并发请求先落盘时直接保留先写好的文件。
            File.Move(tempPath, cachePath, overwrite: false);
        }
        catch (IOException) when (File.Exists(cachePath))
        {
            // 并发请求已完成同一哈希缓存，忽略。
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
}
