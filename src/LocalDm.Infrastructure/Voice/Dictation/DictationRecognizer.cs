using SherpaOnnx;

namespace LocalDm.Infrastructure.Voice.Dictation;

public interface IDictationRecognizer : IDisposable
{
    string Transcribe(float[] samples, string? hotwords = null);
}

public sealed class DictationRecognizer : IDictationRecognizer
{
    private readonly OfflineRecognizer _recognizer;
    private bool _disposed;

    public DictationRecognizer(string modelDirectory, string? defaultHotwords = null)
    {
        var config = new OfflineRecognizerConfig();
        config.ModelConfig.Qwen3Asr.ConvFrontend = Path.Combine(modelDirectory, "conv_frontend.onnx");
        config.ModelConfig.Qwen3Asr.Encoder = Path.Combine(modelDirectory, "encoder.int8.onnx");
        config.ModelConfig.Qwen3Asr.Decoder = Path.Combine(modelDirectory, "decoder.int8.onnx");
        config.ModelConfig.Qwen3Asr.Tokenizer = Path.Combine(modelDirectory, "tokenizer");
        if (!string.IsNullOrWhiteSpace(defaultHotwords))
        {
            config.ModelConfig.Qwen3Asr.Hotwords = defaultHotwords;
        }
        config.ModelConfig.NumThreads = 4;
        config.ModelConfig.Provider = "cpu";

        _recognizer = new OfflineRecognizer(config);
    }

    public string Transcribe(float[] samples, string? hotwords = null)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        var prepared = NormalizeQuietSpeech(samples);
        using var stream = _recognizer.CreateStream();
        if (!string.IsNullOrWhiteSpace(hotwords))
        {
            // 已实测验证：Qwen3-ASR 在每次创建流时可通过 SetOption("hotwords", ...) 动态注入剧本热词，无需重载模型。
            stream.SetOption("hotwords", hotwords);
        }
        stream.AcceptWaveform(16000, prepared);
        _recognizer.Decode(stream);
        return stream.Result.Text.Trim();
    }

    /// <summary>
    /// 对过轻的远场语音做有界自动增益（最高 +18dB，峰值不超过 0.7），避免削波或放大纯底噪。
    /// </summary>
    public static float[] NormalizeQuietSpeech(float[] samples)
    {
        if (samples.Length == 0)
        {
            return samples;
        }

        float peak = 0f;
        for (int i = 0; i < samples.Length; i++)
        {
            float abs = MathF.Abs(samples[i]);
            if (abs > peak)
            {
                peak = abs;
            }
        }

        // 低于 0.002 (-54 dBFS) 多为极微弱底噪，不盲目放大；高于 0.25 (-12 dBFS) 已足够响亮。
        if (peak <= 0.002f || peak >= 0.25f)
        {
            return samples;
        }

        float gain = MathF.Min(8.0f, 0.5f / peak); // 最多 +18 dB，目标峰值 0.5 (-6 dBFS)
        var boosted = new float[samples.Length];
        for (int i = 0; i < samples.Length; i++)
        {
            boosted[i] = Math.Clamp(samples[i] * gain, -0.95f, 0.95f);
        }
        return boosted;
    }

    public static float[] Pcm16ToFloat(byte[] pcm)
    {
        int sampleCount = pcm.Length / 2;
        var samples = new float[sampleCount];
        for (int i = 0; i < sampleCount; i++)
        {
            short sample = BitConverter.ToInt16(pcm, i * 2);
            samples[i] = sample / 32768f;
        }
        return samples;
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }

        _recognizer.Dispose();
        _disposed = true;
    }
}
