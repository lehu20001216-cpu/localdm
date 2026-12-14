using SherpaOnnx;

namespace LocalDm.Infrastructure.Voice.Dictation;

/// <summary>语音活动检测分段器：接收 16kHz float32 样本流，吐出完整句段。</summary>
public interface IVadSegmenter : IDisposable
{
    IReadOnlyList<float[]> AcceptSamples(ReadOnlySpan<float> samples);

    IReadOnlyList<float[]> Flush();

    void Reset();
}

/// <summary>基于 sherpa-onnx Silero VAD 的分段器。</summary>
public sealed class SileroVadSegmenter : IVadSegmenter
{
    private const int WindowSize = 512;
    private readonly VoiceActivityDetector _vad;
    private readonly float[] _pending = new float[WindowSize];
    private int _pendingCount;
    private bool _disposed;

    public SileroVadSegmenter(
        string vadModelPath,
        int minSilenceMs = LocalDm.Core.Domain.ToolSettings.DefaultDictationVadSilenceMs,
        float threshold = 0.25f,
        float minSpeechSeconds = 0.25f,
        float maxSpeechSeconds = 20.0f)
    {
        var config = new VadModelConfig();
        config.SileroVad.Model = vadModelPath;
        config.SileroVad.Threshold = threshold;
        config.SileroVad.MinSilenceDuration = Math.Clamp(minSilenceMs, 200, 5000) / 1000f;
        config.SileroVad.MinSpeechDuration = minSpeechSeconds;
        config.SileroVad.MaxSpeechDuration = maxSpeechSeconds;
        config.SileroVad.WindowSize = WindowSize;
        config.SampleRate = 16000;
        config.NumThreads = 1;
        config.Provider = "cpu";

        _vad = new VoiceActivityDetector(config, 60.0f);
    }

    public IReadOnlyList<float[]> AcceptSamples(ReadOnlySpan<float> samples)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (samples.IsEmpty)
        {
            return [];
        }

        List<float[]>? segments = null;
        int offset = 0;

        while (offset < samples.Length)
        {
            int copy = Math.Min(WindowSize - _pendingCount, samples.Length - offset);
            samples.Slice(offset, copy).CopyTo(_pending.AsSpan(_pendingCount));
            _pendingCount += copy;
            offset += copy;

            if (_pendingCount == WindowSize)
            {
                _vad.AcceptWaveform(_pending);
                _pendingCount = 0;
                DrainReady(ref segments);
            }
        }

        return (IReadOnlyList<float[]>?)segments ?? [];
    }

    public IReadOnlyList<float[]> Flush()
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        List<float[]>? segments = null;

        if (_pendingCount > 0)
        {
            Array.Clear(_pending, _pendingCount, WindowSize - _pendingCount);
            _vad.AcceptWaveform(_pending);
            _pendingCount = 0;
        }

        _vad.Flush();
        DrainReady(ref segments);
        return (IReadOnlyList<float[]>?)segments ?? [];
    }

    public void Reset()
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        _pendingCount = 0;
        _vad.Reset();
    }

    private void DrainReady(ref List<float[]>? segments)
    {
        while (!_vad.IsEmpty())
        {
            var seg = _vad.Front();
            _vad.Pop();
            if (seg.Samples is { Length: > 0 })
            {
                segments ??= [];
                segments.Add(seg.Samples);
            }
        }
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }

        _vad.Dispose();
        _disposed = true;
    }
}
