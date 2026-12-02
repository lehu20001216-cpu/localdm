namespace LocalDm.Infrastructure.Voice;

public interface IPcmSpeechSynthesizer : IDisposable
{
    int SampleRate { get; }
    Task SynthesizeAsync(string text, float speed, Action<float[]> output, CancellationToken token);
}
/// <summary>可选的富接口：合成器还能接收语气提示（例如云端 instruction 情感控制）。</summary>
public interface IStyledPcmSynthesizer
{
    Task SynthesizeAsync(string text, float speed, string? instruction, Action<float[]> output, CancellationToken token);
}

public interface IPcmPlaybackSink : IDisposable
{
    void Write(float[] samples, CancellationToken token);
    Task DrainAsync(CancellationToken token);
    void Stop();
}

/// <summary>One audio generation. Stop invalidates callbacks immediately, independently of text generation.
/// Callers must await the active operation before disposing the owned playback resources.</summary>
public sealed class StreamingPcmTurn : IDisposable
{
    private readonly IPcmSpeechSynthesizer _synth;
    private readonly IPcmPlaybackSink _sink;
    private readonly CancellationTokenSource _stop = new();
    private readonly SemaphoreSlim _sentences = new(1);
    private readonly object _gate = new();
    private bool _stopped;
    private bool _disposed;

    public StreamingPcmTurn(IPcmSpeechSynthesizer synth, IPcmPlaybackSink sink) { _synth = synth; _sink = sink; }

    public async Task PlaySentenceAsync(string text, float speed, CancellationToken token, Action? onPlaybackStarted = null)
    {
        if (!float.IsFinite(speed) || speed is < 0.8f or > 1.5f) throw new ArgumentOutOfRangeException(nameof(speed));
        ObjectDisposedException.ThrowIf(_disposed, this);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, _stop.Token);
        await _sentences.WaitAsync(linked.Token);
        try
        {
            linked.Token.ThrowIfCancellationRequested();
            var script = TtsSpokenText.Split(text);
            var safe = script.Spoken;
            if (string.IsNullOrWhiteSpace(safe)) return;
            var playbackStarted = 0;
            await SynthesizeAsync(safe, script.Instruction, speed, samples =>
            {
                lock (_gate) { if (_stopped || _disposed || linked.IsCancellationRequested) return; }
                if (Interlocked.Exchange(ref playbackStarted, 1) == 0)
                {
                    onPlaybackStarted?.Invoke();
                }
                _sink.Write(samples, linked.Token);
            }, linked.Token);
            linked.Token.ThrowIfCancellationRequested();
        }
        finally { _sentences.Release(); }
    }

    private Task SynthesizeAsync(string text, string? instruction, float speed, Action<float[]> output, CancellationToken token) =>
        _synth is IStyledPcmSynthesizer styled
            ? styled.SynthesizeAsync(text, speed, instruction, output, token)
            : _synth.SynthesizeAsync(text, speed, output, token);

    public Task DrainAsync(CancellationToken token) => _sink.DrainAsync(token);

    public void Stop()
    {
        lock (_gate)
        {
            if (_stopped) return;
            _stopped = true;
            _stop.Cancel();
            _sink.Stop();
        }
    }
    public void Dispose()
    {
        if (_disposed) return;
        Stop();
        _disposed = true;
        _sink.Dispose(); _stop.Dispose(); _sentences.Dispose();
        // The shared, preloaded synthesizer is owned by native composition, not this turn.
    }
}
