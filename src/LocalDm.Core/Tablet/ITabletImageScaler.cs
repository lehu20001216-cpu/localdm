namespace LocalDm.Core.Tablet;

/// <summary>平板端缩图的默认规格常量（验收后可统一调整）。</summary>
public static class TabletImageDefaults
{
    // 按 K16 与瑾园实测：长边 2048 · JPEG q80 下瑾园单玩家全量约 83.60 MB（<= 100 MB）。
    public const int MaxLongEdge = 2048;

    public const int JpegQuality = 80;
}

public readonly record struct TabletScaledImage(byte[] Bytes, string ContentType);

/// <summary>将原图按平板显示尺寸缩放并编码为 JPEG，带本地磁盘缓存。</summary>
public interface ITabletImageScaler
{
    TabletScaledImage ScaleToTabletJpeg(
        byte[] sourceBytes,
        string originalContentType,
        string? cacheDirectory = null,
        int maxLongEdge = TabletImageDefaults.MaxLongEdge,
        int quality = TabletImageDefaults.JpegQuality);
}
