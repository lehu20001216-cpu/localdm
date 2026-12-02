using System.Buffers.Binary;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 把远端二进制帧里的 16-bit signed little-endian 单声道 PCM 转成 NAudio 要的 float
/// （范围 [-1, 1]）。帧边界可能切断一个采样：多出的那个字节留到下一帧。
/// </summary>
public sealed class Pcm16MonoConverter
{
    private byte? _pendingLowByte;

    /// <summary>还有半个采样没凑齐时返回 true（正常收流结束时应当为 false）。</summary>
    public bool HasPendingByte => _pendingLowByte is not null;

    public float[] Convert(ReadOnlySpan<byte> chunk)
    {
        var carriedSample = 0;
        var offset = 0;
        float first = 0;
        if (_pendingLowByte is { } low)
        {
            if (chunk.Length == 0)
            {
                return [];
            }

            Span<byte> pair = stackalloc byte[2];
            pair[0] = low;
            pair[1] = chunk[0];
            _pendingLowByte = null;
            first = BinaryPrimitives.ReadInt16LittleEndian(pair) / 32768f;
            carriedSample = 1;
            offset = 1;
        }

        var remaining = chunk.Length - offset;
        if ((remaining & 1) == 1)
        {
            _pendingLowByte = chunk[^1];
            remaining--;
        }

        var sampleCount = remaining / 2;
        if (sampleCount == 0 && carriedSample == 0)
        {
            return [];
        }

        var result = new float[carriedSample + sampleCount];
        var index = 0;
        if (carriedSample == 1)
        {
            result[index++] = first;
        }

        for (var i = 0; i < sampleCount; i++)
        {
            var sample = BinaryPrimitives.ReadInt16LittleEndian(chunk.Slice(offset + i * 2, 2));
            result[index++] = sample / 32768f;
        }

        return result;
    }
}
