using System.Buffers.Binary;
using System.IO.Compression;

namespace LocalDm.Core;

/// <summary>
/// 最小 RGB8 无交错 PNG 编码器：扫描线采用 filter type 0（None），IDAT 使用标准 RFC 1950 zlib 压缩。
/// 供导入切图、平板合成探针与自动化测试共用，不引入第三方图像库。
/// </summary>
public static class RgbPngEncoder
{
    private static readonly byte[] Signature = [0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A];
    private static readonly uint[] CrcTable = BuildCrcTable();

    public static byte[] Encode(byte[] rgb, int width, int height)
    {
        ArgumentNullException.ThrowIfNull(rgb);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(width);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(height);

        var rowBytes = checked(width * 3);
        var expectedLength = checked(rowBytes * height);
        if (rgb.Length < expectedLength)
        {
            throw new ArgumentException($"RGB 缓冲区长度不足：需要至少 {expectedLength} 字节，实际 {rgb.Length} 字节。", nameof(rgb));
        }

        var raw = new byte[checked(height * (1 + rowBytes))];
        for (var y = 0; y < height; y++)
        {
            var target = y * (1 + rowBytes);
            raw[target] = 0; // filter: none
            Buffer.BlockCopy(rgb, y * rowBytes, raw, target + 1, rowBytes);
        }

        using var buffer = new MemoryStream();
        buffer.Write(Signature);
        WriteChunk(buffer, "IHDR"u8, BuildIhdr(width, height));
        WriteChunk(buffer, "IDAT"u8, CompressZlib(raw));
        WriteChunk(buffer, "IEND"u8, []);
        return buffer.ToArray();
    }

    private static byte[] BuildIhdr(int width, int height)
    {
        var header = new byte[13];
        BinaryPrimitives.WriteUInt32BigEndian(header.AsSpan(0, 4), (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(header.AsSpan(4, 4), (uint)height);
        header[8] = 8;  // bit depth
        header[9] = 2;  // color type: truecolor (RGB8)
        header[10] = 0; // compression: deflate
        header[11] = 0; // filter: adaptive
        header[12] = 0; // interlace: none
        return header;
    }

    private static byte[] CompressZlib(byte[] raw)
    {
        using var output = new MemoryStream();
        using (var zlib = new ZLibStream(output, CompressionLevel.Optimal, leaveOpen: true))
        {
            zlib.Write(raw, 0, raw.Length);
        }

        return output.ToArray();
    }

    private static void WriteChunk(Stream stream, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> lengthBytes = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(lengthBytes, (uint)data.Length);
        stream.Write(lengthBytes);

        var typed = new byte[4 + data.Length];
        type.CopyTo(typed.AsSpan(0, 4));
        data.CopyTo(typed.AsSpan(4));
        stream.Write(typed);

        Span<byte> crcBytes = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(crcBytes, Crc32(typed));
        stream.Write(crcBytes);
    }

    private static uint[] BuildCrcTable()
    {
        var table = new uint[256];
        for (var n = 0; n < 256; n++)
        {
            var c = (uint)n;
            for (var k = 0; k < 8; k++)
            {
                c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            }

            table[n] = c;
        }

        return table;
    }

    private static uint Crc32(ReadOnlySpan<byte> data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in data)
        {
            crc = CrcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
        }

        return crc ^ 0xFFFFFFFFu;
    }
}
