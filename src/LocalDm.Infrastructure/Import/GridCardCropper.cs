using System.IO;
using System.Threading;
using System.Security.Cryptography;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 通用网格裁切：按行数、列数、有效区域与有效槽位，把一整版图切成若干张单卡。
///
/// 支持 JPEG/PNG/BMP/TIFF：Windows 自带的 WIC 解码，不引第三方图片库。
/// 每条边都按整图位置独立取整（见 <see cref="GridGeometry"/>）；镜像时用物理槽位的反向 canonical 槽位
/// 计算并反射边界，所以奇数宽度下不等宽的列也不会切进邻卡。返回的槽位仍是源图物理槽位，
/// 正背配对由 <see cref="GridSlotMapping"/> 完成。有效区域超出原图时直接报错，不猜。
/// </summary>
public static class GridCardCropper
{
    /// <summary>
    /// 把整版图切成每格一张。返回顺序与 <see cref="GridLayout.EffectiveSlots"/> 一致。
    /// </summary>
    public static IReadOnlyList<CroppedCard> Crop(string imagePath, GridLayout layout)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(imagePath);
        return Crop(RasterImage.Load(imagePath), layout);
    }

    /// <summary>同上，输入是已经解码的整版图。</summary>
    public static IReadOnlyList<CroppedCard> Crop(RasterImage sheet, GridLayout layout)
    {
        ArgumentNullException.ThrowIfNull(sheet);
        ArgumentNullException.ThrowIfNull(layout);

        var slots = layout.EffectiveSlots();
        var crops = new List<CroppedCard>(slots.Count);
        foreach (var physicalSlot in slots)
        {
            var canonicalSlot = layout.MirrorHorizontally
                ? physicalSlot with { Column = layout.Columns - 1 - physicalSlot.Column }
                : physicalSlot;
            var sourceRegion = layout.MirrorHorizontally
                ? GridGeometry.ReflectedSlotRect(layout, canonicalSlot)
                : GridGeometry.SlotRect(layout, canonicalSlot);
            if (sourceRegion is not { } region || !GridGeometry.Fits(region, sheet.Width, sheet.Height))
            {
                throw new DomainRuleException(
                    DomainErrorCode.INVALID_INPUT,
                    $"第 {physicalSlot.Row + 1} 行第 {physicalSlot.Column + 1} 列的格子超出了原图（{sheet.Width}×{sheet.Height}），请检查切片参数。");
            }

            var pixels = sheet.Crop(region);
            if (layout.MirrorHorizontally)
            {
                pixels = MirrorHorizontally(pixels);
            }

            crops.Add(new CroppedCard
            {
                Slot = physicalSlot,
                // Region records the actual source pixels; GridSlotMapping handles side pairing later.
                Region = region,
                Image = pixels,
                Png = PngCodec.Encode(pixels),
            });
        }

        return crops;
    }

    private static RasterImage MirrorHorizontally(RasterImage image)
    {
        var mirrored = new RasterImage(image.Width, image.Height);
        for (var y = 0; y < image.Height; y++)
        {
            for (var x = 0; x < image.Width; x++)
            {
                mirrored.Set(x, y, image.Get(image.Width - 1 - x, y));
            }
        }

        return mirrored;
    }
}

/// <summary>切出来的一张卡：源图物理槽位、实际源图矩形、像素与可直接落盘的 PNG。</summary>
public sealed record CroppedCard
{
    public required GridSlot Slot { get; init; }

    public required PixelRegion Region { get; init; }

    public required RasterImage Image { get; init; }

    /// <summary>PNG 字节：与 <see cref="Image"/> 是同一份像素，测试解码它来核对。</summary>
    public required byte[] Png { get; init; }

    public int Width => Image.Width;

    public int Height => Image.Height;

    public int X => Region.X;

    public int Y => Region.Y;
}

/// <summary>
/// 解码后或待写出的 RGB8 位图（行优先，每像素 3 字节）。
/// 只在导入层与测试里用，不进脚本包。
/// </summary>
public sealed class RasterImage
{
    public RasterImage(int width, int height)
    {
        if (width <= 0 || height <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(width), "图片尺寸必须大于 0。");
        }

        Width = width;
        Height = height;
        Pixels = new byte[width * height * 3];
    }

    public int Width { get; }

    public int Height { get; }

    public byte[] Pixels { get; }

    public (byte R, byte G, byte B) Get(int x, int y)
    {
        var index = (y * Width + x) * 3;
        return (Pixels[index], Pixels[index + 1], Pixels[index + 2]);
    }

    public void Set(int x, int y, (byte R, byte G, byte B) color)
    {
        var index = (y * Width + x) * 3;
        Pixels[index] = color.R;
        Pixels[index + 1] = color.G;
        Pixels[index + 2] = color.B;
    }

    public RasterImage Crop(PixelRegion region)
    {
        var target = new RasterImage(region.Width, region.Height);
        for (var y = 0; y < region.Height; y++)
        {
            for (var x = 0; x < region.Width; x++)
            {
                target.Set(x, y, Get(region.X + x, region.Y + y));
            }
        }

        return target;
    }

    /// <summary>用 WIC 解码图片文件。不依赖任何第三方图片库。</summary>
    public static RasterImage Load(string path)
    {
        if (!File.Exists(path))
        {
            throw new DomainRuleException(DomainErrorCode.MISSING_SOURCE, "找不到要切的图片文件。");
        }

        using var stream = File.OpenRead(path);
        return Load(stream);
    }

    /// <summary>用 WIC 解码内存里的图片（PDF 页渲染出来的 PNG 不落临时文件）。</summary>
    public static RasterImage Load(Stream stream)
    {
        var decoder = System.Windows.Media.Imaging.BitmapDecoder.Create(
            stream,
            System.Windows.Media.Imaging.BitmapCreateOptions.PreservePixelFormat,
            System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        var frame = decoder.Frames[0];
        var converted = new System.Windows.Media.Imaging.FormatConvertedBitmap(
            frame,
            System.Windows.Media.PixelFormats.Rgb24,
            null,
            0);
        var width = converted.PixelWidth;
        var height = converted.PixelHeight;
        var stride = width * 3;
        var buffer = new byte[stride * height];
        converted.CopyPixels(buffer, stride, 0);

        var image = new RasterImage(width, height);
        Buffer.BlockCopy(buffer, 0, image.Pixels, 0, buffer.Length);
        return image;
    }
}

/// <summary>最小 PNG 编码器：RGB8、无交错、zlib 压缩。合成与切图产物都用它。</summary>
public static class PngCodec
{
    public static byte[] Encode(RasterImage image) => Encode(image.Pixels, image.Width, image.Height);

    public static byte[] Encode(byte[] rgb, int width, int height) =>
        LocalDm.Core.RgbPngEncoder.Encode(rgb, width, height);

    /// <summary>
    /// 内容 hash：SHA-256 小写十六进制，与 <see cref="SourceFile.ContentHash"/> 同一算法。
    /// 算的是字节流，不是解码后的像素，换一次编码也会换 hash。
    /// </summary>
    public static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
}
