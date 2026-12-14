using System.Buffers.Binary;
using System.IO;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Tablet;

namespace LocalDm.App.PcUi;

internal static class PublicCoverImage
{
    internal static (byte[] Jpeg, string Url, TabletPalettePair? Palette) Create(byte[] bytes)
    {
        var clean = DecodePng(bytes);
        var thumb = Resize(clean, 192);
        var palette = CoverAtmosphere.Sample(Pixels(thumb));
        return (Encode(Resize(clean, 1280), 88), "data:image/jpeg;base64," + Convert.ToBase64String(Encode(thumb, 78)), palette);
    }

    /// <summary>仅为用户显式预览的本机/包内图生成不含元数据的副本；外部授权契约仍为纯 PNG。</summary>
    internal static byte[] Normalize(byte[] bytes, string extension)
    {
        BitmapSource clean;
        if (extension is ".jpg" or ".jpeg")
        {
            if (bytes.Length < 4 || bytes[0] != 255 || bytes[1] != 216 || bytes[^2] != 255 || bytes[^1] != 217)
                throw new InvalidDataException();
            using var input = new MemoryStream(bytes, writable: false);
            var frame = new JpegBitmapDecoder(input, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnDemand).Frames.Single();
            var width = frame.PixelWidth;
            var height = frame.PixelHeight;
            if (width is < 32 or > 4096 || height is < 32 or > 4096 || width * height > 6_000_000)
                throw new InvalidDataException();
            clean = Flatten(frame);
        }
        else if (extension == ".png") clean = DecodePng(bytes);
        else throw new InvalidDataException();

        using var buffer = new MemoryStream();
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(new FormatConvertedBitmap(Resize(clean, 1280), PixelFormats.Bgr24, null, 0)));
        encoder.Save(buffer);
        return buffer.ToArray();
    }

    private static BitmapSource DecodePng(byte[] bytes)
    {
        // 仅支持单张 8-bit RGB/RGBA PNG。先限边长、总像素，剥离元数据，再由 WIC 解码同一份已核摘要的字节。
        ReadOnlySpan<byte> signature = [137, 80, 78, 71, 13, 10, 26, 10];
        if (bytes.Length < 57 || !bytes.AsSpan(0, 8).SequenceEqual(signature)
            || BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(8)) != 13
            || !bytes.AsSpan(12, 4).SequenceEqual("IHDR"u8)
            || bytes[24] != 8 || bytes[25] is not (2 or 6) || bytes[26] != 0 || bytes[27] != 0 || bytes[28] != 0)
            throw new InvalidDataException();
        var width = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16));
        var height = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20));
        if (width is < 32 or > 4096 || height is < 32 or > 4096 || width * height > 6_000_000)
            throw new InvalidDataException();

        using var safe = new MemoryStream();
        safe.Write(bytes, 0, 33);
        var ended = false;
        var hasPixels = false;
        for (var i = 33; i <= bytes.Length - 12;)
        {
            var size = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(i));
            if (size < 0 || size > bytes.Length - i - 12) throw new InvalidDataException();
            var name = bytes.AsSpan(i + 4, 4);
            var length = size + 12;
            if (name.SequenceEqual("IDAT"u8))
            {
                hasPixels = true;
                safe.Write(bytes, i, length);
            }
            else if (name.SequenceEqual("IEND"u8))
            {
                if (size != 0 || i + length != bytes.Length) throw new InvalidDataException();
                safe.Write(bytes, i, length);
                ended = true;
                break;
            }
            else if ((name[0] & 32) == 0 || name.SequenceEqual("acTL"u8) || name.SequenceEqual("tRNS"u8))
                throw new InvalidDataException();
            i += length;
        }
        if (!ended || !hasPixels) throw new InvalidDataException();
        safe.Position = 0;
        var frame = new PngBitmapDecoder(safe, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnLoad).Frames.Single();
        if (frame.PixelWidth != width || frame.PixelHeight != height) throw new InvalidDataException();

        return Flatten(frame);
    }

    private static BitmapSource Flatten(BitmapSource frame)
    {
        var width = frame.PixelWidth;
        var height = frame.PixelHeight;
        // 不导出透明区域中不可见的像素；有透明内容的原稿需先展平再审核。
        var rgb = new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0);
        var source = Pixels(rgb);
        for (var i = 3; i < source.Length; i += 4)
            if (source[i] != 255) throw new InvalidDataException();
        return BitmapSource.Create(width, height, 96, 96, PixelFormats.Bgra32, null, source, width * 4);
    }

    private static byte[] Pixels(BitmapSource image)
    {
        var pixels = new byte[image.PixelWidth * image.PixelHeight * 4];
        image.CopyPixels(pixels, image.PixelWidth * 4, 0);
        return pixels;
    }

    private static BitmapSource Resize(BitmapSource image, int edge)
    {
        var scale = (double)edge / Math.Max(image.PixelWidth, image.PixelHeight);
        if (scale >= 1) return image;
        var scaled = new TransformedBitmap(image, new ScaleTransform(scale, scale));
        return new FormatConvertedBitmap(scaled, PixelFormats.Bgra32, null, 0);
    }

    private static byte[] Encode(BitmapSource image, int quality)
    {
        var encoder = new JpegBitmapEncoder { QualityLevel = quality };
        encoder.Frames.Add(BitmapFrame.Create(new FormatConvertedBitmap(image, PixelFormats.Bgr24, null, 0)));
        using var buffer = new MemoryStream();
        encoder.Save(buffer);
        return buffer.ToArray();
    }
}
