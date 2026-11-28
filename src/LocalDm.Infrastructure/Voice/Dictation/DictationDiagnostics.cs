using System.Diagnostics;
using System.Text;

namespace LocalDm.Infrastructure.Voice.Dictation;

public readonly record struct AudioSignalStats(double DurationSeconds, double RmsDbfs, double PeakDbfs);

public static class DictationDiagnostics
{
    public const string DumpEnvVar = "LOCALDM_DICTATION_DUMP";

    public static bool IsDumpEnabled()
    {
        var value = Environment.GetEnvironmentVariable(DumpEnvVar);
        return string.Equals(value, "1", StringComparison.Ordinal)
            || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase);
    }

    public static AudioSignalStats Measure(ReadOnlySpan<float> samples, int sampleRate = 16000)
    {
        if (samples.Length == 0 || sampleRate <= 0)
        {
            return new AudioSignalStats(0, -120.0, -120.0);
        }

        double sumSq = 0;
        double peak = 0;
        for (int i = 0; i < samples.Length; i++)
        {
            double v = samples[i];
            sumSq += v * v;
            double abs = Math.Abs(v);
            if (abs > peak)
            {
                peak = abs;
            }
        }

        double rms = Math.Sqrt(sumSq / samples.Length);
        return new AudioSignalStats(
            (double)samples.Length / sampleRate,
            ToDbfs(rms),
            ToDbfs(peak));
    }

    private static double ToDbfs(double linear)
    {
        if (linear <= 1e-6)
        {
            return -120.0;
        }
        return Math.Max(-120.0, 20.0 * Math.Log10(linear));
    }

    public static string? TryDumpPcm16Wav(string dataRoot, byte[] pcm16Bytes, int sampleRate = 16000)
    {
        try
        {
            var dumpDir = Path.Combine(dataRoot, "dictation-dumps");
            Directory.CreateDirectory(dumpDir);
            var fileName = $"dictation-{DateTime.Now:yyyyMMdd-HHmmss-fff}-{Guid.NewGuid().ToString("N")[..6]}.wav";
            var path = Path.Combine(dumpDir, fileName);
            WritePcm16Wav(path, pcm16Bytes, sampleRate);
            return path;
        }
        catch
        {
            return null;
        }
    }

    public static void WritePcm16Wav(string path, byte[] pcm16Bytes, int sampleRate = 16000)
    {
        int channels = 1;
        short bitsPerSample = 16;
        int byteRate = sampleRate * channels * (bitsPerSample / 8);
        short blockAlign = (short)(channels * (bitsPerSample / 8));
        int dataSize = pcm16Bytes.Length - (pcm16Bytes.Length % 2);

        using var fs = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        using var bw = new BinaryWriter(fs, Encoding.ASCII);
        bw.Write("RIFF"u8);
        bw.Write(36 + dataSize);
        bw.Write("WAVE"u8);
        bw.Write("fmt "u8);
        bw.Write(16);
        bw.Write((short)1); // PCM
        bw.Write((short)channels);
        bw.Write(sampleRate);
        bw.Write(byteRate);
        bw.Write(blockAlign);
        bw.Write(bitsPerSample);
        bw.Write("data"u8);
        bw.Write(dataSize);
        bw.Write(pcm16Bytes, 0, dataSize);
    }

    public static void LogRecognition(AudioSignalStats stats, long elapsedMs, int charCount, string? detail = null)
    {
        var suffix = string.IsNullOrEmpty(detail) ? string.Empty : $" ({detail})";
        LocalDm.Core.Diagnostics.RunLog.Write(
            "Dictation",
            $"时长={stats.DurationSeconds:F2}s RMS={stats.RmsDbfs:F1}dBFS 峰值={stats.PeakDbfs:F1}dBFS 识别={elapsedMs}ms 字数={charCount}{suffix}");
    }
}
