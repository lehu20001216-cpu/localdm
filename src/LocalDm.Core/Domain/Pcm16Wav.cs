using System.Buffers.Binary;

namespace LocalDm.Core.Domain;

/// <summary>
/// 把 16 kHz 单声道 16 位 PCM 采样包成 WAV 容器。
///
/// 本机听写原声与平板玩家原声都只在这个格式上流转：播放器（浏览器 / expo-audio）
/// 直接认这个头，不必再装解码器；也只有这一种格式，不会因为采样率不一而变调。
/// </summary>
public static class Pcm16Wav
{
    public const int SampleRate = 16000;
    public const int BitsPerSample = 16;
    public const string ContentType = "audio/wav";

    /// <summary>按 raw PCM 字节数换算时长（秒）。</summary>
    public static double DurationSeconds(int pcm16ByteLength, int sampleRate = SampleRate)
    {
        var bytesPerSecond = sampleRate * (BitsPerSample / 8);
        return pcm16ByteLength > 0 && bytesPerSecond > 0 ? pcm16ByteLength / (double)bytesPerSecond : 0;
    }

    /// <summary>给 PCM 数据补上 44 字节的 RIFF/WAVE 头。字节数为奇数时丢掉最后半个采样。</summary>
    public static byte[] Build(ReadOnlySpan<byte> pcm16, int sampleRate = SampleRate)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(sampleRate);
        var dataSize = pcm16.Length - (pcm16.Length % 2);
        var wav = new byte[44 + dataSize];
        var span = wav.AsSpan();
        "RIFF"u8.CopyTo(span);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..], 36 + dataSize);
        "WAVE"u8.CopyTo(span[8..]);
        "fmt "u8.CopyTo(span[12..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..], 16);
        BinaryPrimitives.WriteInt16LittleEndian(span[20..], 1); // PCM
        BinaryPrimitives.WriteInt16LittleEndian(span[22..], 1); // 单声道
        BinaryPrimitives.WriteInt32LittleEndian(span[24..], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..], sampleRate * (BitsPerSample / 8));
        BinaryPrimitives.WriteInt16LittleEndian(span[32..], (short)(BitsPerSample / 8));
        BinaryPrimitives.WriteInt16LittleEndian(span[34..], BitsPerSample);
        "data"u8.CopyTo(span[36..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..], dataSize);
        pcm16[..dataSize].CopyTo(span[44..]);
        return wav;
    }
}
