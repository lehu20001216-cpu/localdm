using System.Security.Cryptography;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>基于 Windows WIC 的平板缩图实现：按长边等比缩放并编码为 JPEG，按源文件 SHA-256 落盘缓存。</summary>
public sealed class WicTabletImageScaler : ITabletImageScaler
{
    public TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory = null,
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
        var sourceHash = Convert.ToHexStringLower(SHA256.HashData(sourceBytes));
        string? cachePath = null;

        if (!string.IsNullOrWhiteSpace(cacheDirectory))
        {
            cachePath = Path.Combine(cacheDirectory, $"{sourceHash}-{clampedEdge}.jpg");
            if (TryReadCached(cachePath, out var cached))
            {
                return new TabletScaledImage(cached, "image/jpeg");
            }
        }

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
