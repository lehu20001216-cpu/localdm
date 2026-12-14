using NAudio.Wave;
using System.Security.Cryptography;

namespace LocalDm.Infrastructure.Voice;

public static class VoiceSample
{
    public const int SampleRate = 16000, Duration = 15, BytesPerSecond = SampleRate * 2;
    public const int Size = BytesPerSecond * Duration;
    private static double Power(ReadOnlySpan<short> samples)
    {
        double sum = 0;
        foreach (var s in samples) sum += (double)s * s;
        return sum / Math.Max(1, samples.Length);
    }

    public static double Db(ReadOnlySpan<short> samples) =>
        10 * Math.Log10(Math.Max(1e-10, Power(samples) / 1073741824d));

    public static void Verify(byte[] wav)
    {
        using var buffer = new MemoryStream(wav, false);
        using var reader = new WaveFileReader(buffer);
        if (reader.WaveFormat is not { Encoding: WaveFormatEncoding.Pcm, BitsPerSample: 16, Channels: 1, SampleRate: SampleRate }
            || reader.Length != Size || wav.Length != 44 + Size)
            throw new InvalidDataException("录音须为十五秒、十六千赫、单声道的十六位波形。");
        var data = System.Runtime.InteropServices.MemoryMarshal.Cast<byte, short>(wav.AsSpan(44));
        var noise = Db(data[..SampleRate]);
        if (noise > -35) throw new InvalidDataException("环境太吵，请先安静一秒，换个安静的位置重录。");
        int voiced = 0, clipped = 0;
        foreach (var s in data) if (s is < -32500 or > 32500) clipped++;
        if (clipped > data.Length / 1000) throw new InvalidDataException("音量过大，请稍离话筒再试。");
        // Energy windows are a local quality gate, not speech recognition.
        // Tolerate short gaps between syllables, never count silence as speech.
        var threshold = Math.Max(-38, noise + 14);
        var silence = 10; // The initial one-second room-tone sample is also in the uploaded WAV.
        int run = 0, longest = 0, longestPause = 0;
        for (var i = SampleRate; i < data.Length; i += 1600)
        {
            if (Db(data.Slice(i, 1600)) > threshold)
            {
                voiced++;
                silence = 0;
                longest = Math.Max(longest, ++run);
            }
            else
            {
                longestPause = Math.Max(longestPause, ++silence);
                if (silence >= 8) run = 0;
            }
        }
        if (voiced < 60 || longest < 50)
            throw new InvalidDataException("有效声音不足，请靠近话筒，至少连续朗读五秒。");
        if (longestPause > 20)
            throw new InvalidDataException("停顿超过两秒，请在第一秒结束时开始朗读，保持自然语速。");
    }

    public static byte[] AsWave(ReadOnlySpan<byte> pcm)
    {
        if (pcm.Length != Size) throw new InvalidDataException("录音长度不足。");
        var wav = new byte[44 + Size];
        using var buffer = new MemoryStream(wav);
        using var writer = new BinaryWriter(buffer);
        writer.Write("RIFF"u8); writer.Write(36 + Size); writer.Write("WAVEfmt "u8); writer.Write(16);
        writer.Write((short)1); writer.Write((short)1); writer.Write(SampleRate); writer.Write(BytesPerSecond);
        writer.Write((short)2); writer.Write((short)16); writer.Write("data"u8); writer.Write(Size); writer.Write(pcm);
        return wav;
    }

    public static async Task<byte[]> CaptureAsync(bool consent, AudioMixerHost mixer,
        IProgress<(int Seconds, double Level, double Floor)> progress, CancellationToken token)
    {
        if (!consent) throw new InvalidOperationException("须经本人授权。");
        token.ThrowIfCancellationRequested();
        using var lease = mixer.BeginCapture();
        using var input = new WaveIn { WaveFormat = new WaveFormat(SampleRate, 16, 1), BufferMilliseconds = 100 };
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var stopped = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var pcm = new byte[Size];
        var used = 0;
        double floor = -100;
        input.DataAvailable += (_, part) =>
        {
            if (used >= Size || token.IsCancellationRequested) return;
            var bytes = Math.Min(Size - used, part.BytesRecorded);
            part.Buffer.AsSpan(0, bytes).CopyTo(pcm.AsSpan(used));
            used += bytes;
            if (used <= BytesPerSecond)
                floor = Db(System.Runtime.InteropServices.MemoryMarshal.Cast<byte, short>(pcm.AsSpan(0, used)));
            var level = Db(System.Runtime.InteropServices.MemoryMarshal.Cast<byte, short>(part.Buffer.AsSpan(0, bytes)));
            progress.Report((used / BytesPerSecond, level, floor));
            if (used == Size) done.TrySetResult();
        };
        input.RecordingStopped += (_, _) =>
        {
            stopped.TrySetResult();
            if (used != Size) done.TrySetException(new InvalidDataException("录音已中断。"));
        };
        try
        {
            input.StartRecording();
            try { await done.Task.WaitAsync(TimeSpan.FromSeconds(20), token).ConfigureAwait(false); }
            finally
            {
                input.StopRecording();
                await stopped.Task.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
            }
            token.ThrowIfCancellationRequested();
            return AsWave(pcm);
        }
        finally { CryptographicOperations.ZeroMemory(pcm); }
    }
}
