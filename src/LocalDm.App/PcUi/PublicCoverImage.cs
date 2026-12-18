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
        var clean = IsJpeg(bytes) ? DecodeJpeg(bytes) : DecodePng(bytes);
        var thumb = Resize(clean, 192);
        var palette = CoverAtmosphere.Sample(Pixels(thumb));
        // 书架中间大卡约 370×560，2 倍屏要 1100 像素以上：直接用 1280 版，192 缩略图只用来取色
        var jpeg = Encode(Resize(clean, 1280), 88);
        return (jpeg, "data:image/jpeg;base64," + Convert.ToBase64String(jpeg), palette);
    }

    /// <summary>生成不含元数据的标准化 PNG 副本。</summary>
    internal static byte[] Normalize(byte[] bytes, string extension)
    {
        BitmapSource clean;
        if (extension is ".jpg" or ".jpeg") clean = DecodeJpeg(bytes);
        else if (extension == ".png") clean = DecodePng(bytes);
        else if (IsJpeg(bytes)) clean = DecodeJpeg(bytes);
        else clean = DecodePng(bytes);

        using var buffer = new MemoryStream();
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(new FormatConvertedBitmap(Resize(clean, 1280), PixelFormats.Bgr24, null, 0)));
        encoder.Save(buffer);
        return buffer.ToArray();
    }

    private static bool IsJpeg(byte[] bytes) =>
        bytes.Length >= 4 && bytes[0] == 255 && bytes[1] == 216 && bytes[^2] == 255 && bytes[^1] == 217;

    private static BitmapSource DecodeJpeg(byte[] bytes)
    {
        if (!IsJpeg(bytes)) throw new InvalidDataException();
        using var input = new MemoryStream(bytes, writable: false);
        var frame = new JpegBitmapDecoder(input, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnDemand).Frames.Single();
        var width = frame.PixelWidth;
        var height = frame.PixelHeight;
        if (width is < 32 or > 16384 || height is < 32 or > 16384 || (long)width * height > 40_000_000)
            throw new InvalidDataException();
        if (width <= 4096 && height <= 4096 && (long)width * height <= 6_000_000)
            return Flatten(frame);

        // 官方海报原图常有 5000×7000：按比例缩小解码，不整幅载入内存
        var scaled = new BitmapImage();
        scaled.BeginInit();
        scaled.CacheOption = BitmapCacheOption.OnLoad;
        scaled.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
        scaled.StreamSource = new MemoryStream(bytes, writable: false);
        if (width >= height) scaled.DecodePixelWidth = 2048; else scaled.DecodePixelHeight = 2048;
        scaled.EndInit();
        scaled.Freeze();
        return Flatten(scaled);
    }

    private static BitmapSource DecodePng(byte[] bytes)
    {
        // 先校验 PNG 头、尺寸上限与块完整性，再由 WIC 解码并剥离元数据。
        ReadOnlySpan<byte> signature = [137, 80, 78, 71, 13, 10, 26, 10];
        if (bytes.Length < 57 || !bytes.AsSpan(0, 8).SequenceEqual(signature)
            || BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(8)) != 13
            || !bytes.AsSpan(12, 4).SequenceEqual("IHDR"u8)
            || bytes[24] is not (1 or 2 or 4 or 8 or 16)
            || bytes[25] is not (0 or 2 or 3 or 4 or 6)
            || bytes[26] != 0 || bytes[27] != 0 || bytes[28] is not (0 or 1))
            throw new InvalidDataException();
        var width = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16));
        var height = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20));
        if (width is < 32 or > 4096 || height is < 32 or > 4096 || (long)width * height > 6_000_000)
            throw new InvalidDataException();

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
            }
            else if (name.SequenceEqual("IEND"u8))
            {
                if (size != 0 || i + length != bytes.Length) throw new InvalidDataException();
                ended = true;
                break;
            }
            i += length;
        }
        if (!ended || !hasPixels) throw new InvalidDataException();
        using var safe = new MemoryStream(bytes, writable: false);
        var frame = new PngBitmapDecoder(safe, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnLoad).Frames.Single();
        if (frame.PixelWidth != width || frame.PixelHeight != height) throw new InvalidDataException();

        return Flatten(frame);
    }

    private static BitmapSource Flatten(BitmapSource frame)
    {
        var width = frame.PixelWidth;
        var height = frame.PixelHeight;
        var rgb = new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0);
        var source = Pixels(rgb);
        const int bg = 24;
        for (var i = 0; i < source.Length; i += 4)
        {
            var alpha = source[i + 3];
            if (alpha == 255) continue;
            source[i] = (byte)((source[i] * alpha + bg * (255 - alpha)) / 255);
            source[i + 1] = (byte)((source[i + 1] * alpha + bg * (255 - alpha)) / 255);
            source[i + 2] = (byte)((source[i + 2] * alpha + bg * (255 - alpha)) / 255);
            source[i + 3] = 255;
        }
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
