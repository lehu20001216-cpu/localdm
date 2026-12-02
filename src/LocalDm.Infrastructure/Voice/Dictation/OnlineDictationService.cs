using LocalDm.Core.Ports;
using NAudio.Wave;

namespace LocalDm.Infrastructure.Voice.Dictation;

/// <summary>Push-to-talk capture with generation-owned native resources and bounded PCM input.</summary>
public sealed class OnlineDictationService(string dataRoot) : IDictationService
{
    /// <summary>单次推说最多存 60 秒原声，跟听写上限对齐。</summary>
    private const int MaxClipPcmBytes = LocalDm.Core.Domain.Pcm16Wav.SampleRate * 2 * 60;

    private readonly object _gate = new();
    private Capture? _current;
    private DictationOptions _options = new();
    private bool _disposed;
    private DictationState _state;
    private byte[]? _lastUtteranceWav;
    private sealed class Capture
    {
        public StreamingRecognitionSession? Session;
#pragma warning disable CS0618
        public WaveInEvent? Mic;
#pragma warning restore CS0618
        public RecognitionPartial Latest = new("", 0, false);

        /// <summary>本轮原声：送给识别的同时留一份，停下来后给人试听。</summary>
        public readonly MemoryStream Pcm = new();
    }
    private static string[] ModelFiles(string root)
    {
        var dir = Path.Combine(root, "models", "zipformer");
        return [Path.Combine(dir, "encoder.onnx"), Path.Combine(dir, "decoder.onnx"),
            Path.Combine(dir, "joiner.onnx"), Path.Combine(dir, "tokens.txt"), Path.Combine(dir, "silero_vad.onnx")];
    }
    public static bool IsProvisioned(string root) => ModelFiles(root).All(path => File.Exists(path) && new FileInfo(path).Length > 0);
    public DictationState State { get { lock (_gate) return _state; } }
    public RecognitionPartial Latest { get { lock (_gate) return _current is { } c ? Volatile.Read(ref c.Latest) : new("", 0, false); } }
    public event Action<DictationState>? StateChanged;
    public event Action<string>? Progress;
    event Action<string>? IDictationService.PartialResult { add { } remove { } }
    public event Action<double>? InputLevelChanged;

    /// <summary>刚结束这一轮的原声（WAV）；取消或没录到时为 null。</summary>
    public byte[]? LastUtteranceWav { get { lock (_gate) return _lastUtteranceWav; } }

    public void Configure(DictationOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        lock (_gate) _options = options;
    }

    public void SetHotwords(IReadOnlyList<string> hotwords) { }

    public IReadOnlyList<string> ListInputDevices() => WaveInDeviceCatalog.ListDevices();

    public IDisposable? StartInputMonitor(string? deviceName, Action<double> onLevel)
    {
        ArgumentNullException.ThrowIfNull(onLevel);
        try { return new WaveInLevelMonitor(deviceName, onLevel); }
        catch { return null; }
    }

    public async Task<string?> StartAsync(CancellationToken cancellationToken)
    {
        Capture capture;
        lock (_gate)
        {
            if (_disposed) return "语音服务已关闭。";
            if (_current is not null) return "正在处理上一段语音，请稍等。";
            _current = capture = new Capture();
            _state = DictationState.Preparing;
            // 新的一轮开始：上一段的试听件作废，不让人把两段声音弄混。
            _lastUtteranceWav = null;
        }
        StateChanged?.Invoke(DictationState.Preparing);
        Progress?.Invoke("正在准备流式语音模型…");
        try
        {
            if (!IsProvisioned(dataRoot)) throw new FileNotFoundException();
            var f = ModelFiles(dataRoot);
            var decoder = await Task.Run(() => new ZipformerSileroDecoder(f[0], f[1], f[2], f[3], f[4]), cancellationToken);
            var session = new StreamingRecognitionSession(decoder);
            session.Partial += partial =>
            {
                Volatile.Write(ref capture.Latest, partial);
                InputLevelChanged?.Invoke(partial.Level);
            };
            lock (_gate)
            {
                if (!ReferenceEquals(_current, capture) || cancellationToken.IsCancellationRequested)
                {
                    session.Dispose();
                    throw new OperationCanceledException();
                }
                capture.Session = session;
#pragma warning disable CS0618
                var mic = new WaveInEvent { WaveFormat = new WaveFormat(16000, 16, 1), BufferMilliseconds = 100 };
#pragma warning restore CS0618
                capture.Mic = mic;
                mic.DataAvailable += (_, e) =>
                {
                    if (e.BytesRecorded <= 0) return;
                    var chunk = e.Buffer.AsSpan(0, e.BytesRecorded).ToArray();
                    session.TryAccept(chunk);
                    lock (_gate)
                    {
                        try
                        {
                            if (capture.Pcm.Length < MaxClipPcmBytes) capture.Pcm.Write(chunk, 0, chunk.Length);
                        }
                        catch (ObjectDisposedException) { }
                    }
                };
                mic.StartRecording();
                _state = DictationState.Listening;
            }
            StateChanged?.Invoke(DictationState.Listening);
            return null;
        }
        catch (Exception ex)
        {
            Release(capture, cancel:true);
            return ex is OperationCanceledException ? null : "流式语音模型或麦克风不可用，请检查配置。";
        }
    }

    public async Task<DictationResult> StopAsync(CancellationToken cancellationToken)
    {
        Capture capture;
        lock (_gate)
        {
            if (_current is not { Session: not null } active || _state != DictationState.Listening) return new("", null);
            capture = active;
            _state = DictationState.Recognizing;
        }
        StateChanged?.Invoke(DictationState.Recognizing);
        StopMic(capture);
        try
        {
            var result = await capture.Session!.CompleteAsync().WaitAsync(cancellationToken);
            lock (_gate)
            {
                if (!ReferenceEquals(_current, capture)) return new("", null);
                _lastUtteranceWav = capture.Pcm.Length > 0
                    ? LocalDm.Core.Domain.Pcm16Wav.Build(capture.Pcm.GetBuffer().AsSpan(0, (int)capture.Pcm.Length))
                    : null;
                return result;
            }
        }
        finally { Release(capture, cancel:true); }
    }

    private static void StopMic(Capture capture)
    {
        var mic = Interlocked.Exchange(ref capture.Mic, null);
        if (mic is null) return;
        try { mic.StopRecording(); } catch { }
        mic.Dispose();
    }
    private void Release(Capture capture, bool cancel)
    {
        bool changed;
        lock (_gate)
        {
            changed = ReferenceEquals(_current, capture);
            if (changed) { _current = null; _state = DictationState.Idle; }
        }
        if (cancel) capture.Session?.Cancel();
        StopMic(capture);
        capture.Session?.Dispose();
        capture.Pcm.Dispose();
        if (changed) StateChanged?.Invoke(DictationState.Idle);
    }
    public void Cancel()
    {
        Capture? capture;
        lock (_gate) capture = _current;
        if (capture is not null) Release(capture, cancel:true);
    }
    public void Dispose()
    {
        lock (_gate) _disposed = true;
        Cancel();
    }
}
