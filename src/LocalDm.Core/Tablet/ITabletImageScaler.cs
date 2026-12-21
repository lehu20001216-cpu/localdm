namespace LocalDm.Core.Tablet;

/// <summary>平板端缩图的默认规格常量（验收后可统一调整）。</summary>
public static class TabletImageDefaults
{
    // 按 K16 与瑾园实测：长边 2048 · JPEG q80 下瑾园单玩家全量约 83.60 MB（<= 100 MB）。
    public const int MaxLongEdge = 2048;

    public const int JpegQuality = 80;

    // 线索网格与模糊底图用的轻量缩略图档位，避免 90+ 卡同时解码 2048px 原图撑爆内存。
    public const int ThumbMaxLongEdge = 480;

    public const int ThumbJpegQuality = 78;
}

public readonly record struct TabletScaledImage(byte[] Bytes, string ContentType);

public enum TabletAvatarImageStatus
{
    Ok = 0,
    InvalidImage = 1,
    DimensionsTooLarge = 2,
}

public readonly record struct TabletAvatarEncodeResult(
    TabletAvatarImageStatus Status,
    byte[]? JpegBytes = null,
    string? Sha256 = null);

/// <summary>将原图按平板显示尺寸缩放并编码为 JPEG，带本地磁盘缓存。</summary>
public interface ITabletImageScaler
{
    TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory = null,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality);

    /// <summary>已知源文件 SHA-256（小写十六进制）时的缩放重载，避免重复计算哈希。</summary>
    TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory,
        string? knownSourceHash,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality) =>
        ScaleToTabletJpeg(sourceBytes, originalContentType, cacheDirectory, maxLongEdge, quality);

    /// <summary>热缓存直查：仅凭已核验的源文件哈希获取缩图字节长度（供 HEAD 快速返回）。</summary>
    bool TryGetCachedTabletJpegLength(
        string sourceContentHash,
        string? cacheDirectory,
        out long length,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge)
    {
        length = 0;
        return false;
    }

    /// <summary>热缓存直查：仅凭已核验的源文件哈希直接读取已落盘的缩图字节。</summary>
    bool TryReadCachedTabletJpeg(
        string sourceContentHash,
        string? cacheDirectory,
        out TabletScaledImage scaled,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge)
    {
        scaled = default;
        return false;
    }

    /// <summary>校验尺寸上限后中心裁正方形，重编码为指定边长 JPEG（不带 EXIF）。</summary>
    TabletAvatarEncodeResult EncodeAvatarSquareJpeg(
        byte[] sourceBytes,
        int targetSize = 256,
        int quality = 85,
        int maxDimension = 12_000,
        long maxTotalPixels = 50_000_000) =>
        new(TabletAvatarImageStatus.InvalidImage);

    /// <summary>将原图解码并等比缩放到指定长边上限的 8 位灰度像素（供正文框检测使用）。</summary>
    bool TryDecodeGrayscale(
        byte[] sourceBytes,
        int maxLongEdge,
        out byte[] luminance,
        out int width,
        out int height)
    {
        luminance = [];
        width = 0;
        height = 0;
        return false;
    }
}
