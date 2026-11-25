using SherpaOnnx;

namespace LocalDm.Infrastructure.Voice.Dictation;

/// <summary>Local 16kHz streaming recognition using an explicitly provisioned model set.
/// Paths are supplied by trusted native composition, never by an IPC caller.</summary>
public sealed class ZipformerSileroDecoder : IOnlineSpeechDecoder
{
    private readonly OnlineRecognizer _recognizer;
    private readonly OnlineStream _stream;
    private readonly VoiceActivityDetector _vad;
    private readonly float[] _vadFrame = new float[512];
    private int _vadLength;
    private bool _heardSpeech;
    private bool _finished;
    private bool _disposed;

    public ZipformerSileroDecoder(string encoder, string decoder, string joiner, string tokens, string silero)
    {
        foreach (var file in new[] { encoder, decoder, joiner, tokens, silero })
            if (!File.Exists(file)) throw new FileNotFoundException("缺少已配置的本地流式语音模型。");
        var config = new OnlineRecognizerConfig();
        config.FeatConfig.SampleRate = 16000;
        config.FeatConfig.FeatureDim = 80;
        config.ModelConfig.Transducer.Encoder = encoder;
        config.ModelConfig.Transducer.Decoder = decoder;
        config.ModelConfig.Transducer.Joiner = joiner;
        config.ModelConfig.Tokens = tokens;
        config.ModelConfig.NumThreads = 2;
        config.ModelConfig.Provider = "cpu";
        config.DecodingMethod = "greedy_search";
        config.EnableEndpoint = 0; // explicit push-to-talk completion; VAD does not autonomously submit
        var vad = new VadModelConfig();
        vad.SileroVad.Model = silero;
        vad.SileroVad.WindowSize = 512;
        vad.SileroVad.Threshold = 0.5f;
        vad.SileroVad.MinSpeechDuration = 0.25f;
        vad.SileroVad.MinSilenceDuration = 0.35f;
        vad.SileroVad.MaxSpeechDuration = 20;
        _recognizer = new OnlineRecognizer(config);
        try
        {
            _stream = _recognizer.CreateStream();
            try
            {
                if (_stream.Handle == IntPtr.Zero) throw new InvalidOperationException("无法创建在线语音流。");
                _vad = new VoiceActivityDetector(vad, 30);
            }
            catch { _stream.Dispose(); throw; }
        }
        catch { _recognizer.Dispose(); throw; }
    }

    public RecognitionPartial Accept(float[] samples)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (_finished) throw new InvalidOperationException("Recognition has ended.");
        _stream.AcceptWaveform(16000, samples);
        double square = 0;
        foreach (var sample in samples)
        {
            square += sample * sample;
            _vadFrame[_vadLength++] = sample;
            if (_vadLength == _vadFrame.Length)
            {
                _vad.AcceptWaveform(_vadFrame);
                _vadLength = 0;
                ObserveVad();
            }
        }
        Decode();
        return new RecognitionPartial(_heardSpeech ? _recognizer.GetResult(_stream).Text.Trim() : "",
            samples.Length == 0 ? 0 : Math.Min(1, Math.Sqrt(square / samples.Length)), _vad.IsSpeechDetected());
    }

    private void ObserveVad()
    {
        if (_vad.IsSpeechDetected()) _heardSpeech = true;
        while (!_vad.IsEmpty()) { _heardSpeech = true; _vad.Pop(); }
    }
    private void Decode() { while (_recognizer.IsReady(_stream)) _recognizer.Decode(_stream); }

    public string Finish()
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (_finished) throw new InvalidOperationException("Recognition has ended.");
        _finished = true;
        if (_vadLength > 0)
        {
            Array.Clear(_vadFrame, _vadLength, _vadFrame.Length - _vadLength);
            _vad.AcceptWaveform(_vadFrame);
        }
        _vad.Flush(); ObserveVad();
        if (!_heardSpeech) return "";
        _stream.AcceptWaveform(16000, new float[9600]);
        _stream.InputFinished(); Decode();
        return _recognizer.GetResult(_stream).Text.Trim();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _vad.Dispose(); _stream.Dispose(); _recognizer.Dispose();
    }
}
