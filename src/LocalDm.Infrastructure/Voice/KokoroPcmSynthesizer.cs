using System.Runtime.InteropServices;
using SherpaOnnx;

namespace LocalDm.Infrastructure.Voice;

/// <summary>Local Kokoro synthesis, callback PCM copied before native memory is released.
/// This is sentence-level streaming, not a token-based remote streaming protocol.</summary>
public sealed class KokoroPcmSynthesizer : IPcmSpeechSynthesizer
{
    private readonly OfflineTts _tts;
    private readonly int _speaker;
    private readonly object _gate = new();
    private bool _disposed;
    public int SampleRate { get; }

    public KokoroPcmSynthesizer(string model, string voices, string tokens, string dataDir,
        string dictionaryDir, string lexicon, int speaker)
    {
        foreach (var file in new[] { model, voices, tokens })
            if (!File.Exists(file)) throw new FileNotFoundException("缺少已配置的本地朗读模型。");
        var config = new OfflineTtsConfig();
        config.Model.Kokoro.Model = model;
        config.Model.Kokoro.Voices = voices;
        config.Model.Kokoro.Tokens = tokens;
        config.Model.Kokoro.DataDir = dataDir;
        config.Model.Kokoro.DictDir = dictionaryDir;
        config.Model.Kokoro.Lexicon = lexicon;
        config.Model.Provider = "cpu";
        config.Model.NumThreads = 2;
        config.MaxNumSentences = 1;
        _tts = new OfflineTts(config);
        try
        {
            SampleRate = _tts.SampleRate;
            if (SampleRate <= 0 || speaker < 0 || speaker >= _tts.NumSpeakers)
                throw new ArgumentException("本地朗读音色不可用。");
            _speaker = speaker;
        }
        catch { _tts.Dispose(); throw; }
    }

    public Task SynthesizeAsync(string text, float speed, Action<float[]> output, CancellationToken token) =>
        Task.Run(() =>
        {
            lock (_gate)
            {
                ObjectDisposedException.ThrowIf(_disposed, this);
                token.ThrowIfCancellationRequested();
                Exception? callbackFailure = null;
                var count = 0;
                var config = new OfflineTtsGenerationConfig { Sid = _speaker, Speed = speed, SilenceScale = 0.2f };
                var audio = _tts.GenerateWithConfig(text, config, (samples, n, _, _) =>
                {
                    if (token.IsCancellationRequested) return 0;
                    try
                    {
                        if (n <= 0) return 1;
                        var copy = new float[n];
                        Marshal.Copy(samples, copy, 0, n);
                        output(copy);
                        count += n;
                        return token.IsCancellationRequested ? 0 : 1;
                    }
                    catch (Exception ex) { callbackFailure = ex; return 0; }
                });
                try
                {
                    token.ThrowIfCancellationRequested();
                    if (callbackFailure is not null) throw new InvalidOperationException("PCM 播放失败。", callbackFailure);
                    if (count == 0) throw new InvalidOperationException("本地朗读未生成音频。");
                }
                finally { audio.Dispose(); }
            }
        }, token);

    public void Dispose()
    {
        lock (_gate) { if (_disposed) return; _disposed = true; _tts.Dispose(); }
    }
}
