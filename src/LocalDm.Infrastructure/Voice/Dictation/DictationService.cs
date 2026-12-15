using System.Diagnostics;
using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.Voice.Dictation;

public sealed class DictationService : IDictationService
{
    private const int MaxBufferBytes = 16000 * 2 * 60 * 5; // 最多缓存 5 分钟原音用于诊断落盘
    private readonly DictationModelStore _store;
    private readonly Func<IDictationAudioSource> _audioSourceFactory;
    private readonly Func<string, IDictationRecognizer> _recognizerFactory;
    private readonly Func<string, int, IVadSegmenter>? _vadFactory;
    private readonly bool _skipModelEnsure;
    private readonly object _gate = new();

    private IDictationAudioSource? _audioSource;
    private MemoryStream? _pcm;
    private IDictationRecognizer? _recognizer;
    private IVadSegmenter? _activeVad;
    private Channel<byte[]>? _vadChannel;
    private Task? _vadWorkerTask;
    private readonly List<string> _vadSegments = [];
    private bool _sessionUseVad;
    private Timer? _idleTimer;
    private DictationState _state = DictationState.Idle;
    private DictationOptions _options = new();
    private string? _hotwords;
    private long _lastLevelTicks;
    private bool _disposed;
    private byte[]? _lastUtteranceWav;

    /// <summary>单次录入最多保留 60 秒原声给人试听。</summary>
    private const int MaxPreviewPcmBytes = LocalDm.Core.Domain.Pcm16Wav.SampleRate * 2 * 60;

    public DictationState State
    {
        get
        {
            lock (_gate)
            {
                return _state;
            }
        }
    }

    public event Action<DictationState>? StateChanged;
    public event Action<string>? Progress;
    public event Action<string>? PartialResult;
    public event Action<double>? InputLevelChanged;

    /// <summary>刚结束这一轮的原声（WAV）；取消或没录到时为 null。</summary>
    public byte[]? LastUtteranceWav { get { lock (_gate) return _lastUtteranceWav; } }

    public DictationService(DictationModelStore store)
        : this(
            store,
            audioSourceFactory: () => new WasapiAudioSource(),
            recognizerFactory: dir => new DictationRecognizer(dir),
            vadFactory: null,
            skipModelEnsure: false)
    {
    }

    /// <summary>供自动化测试注入 WAV 音频源、模拟识别器与分段器，不依赖真实麦克风。</summary>
    public DictationService(
        DictationModelStore store,
        Func<IDictationAudioSource> audioSourceFactory,
        Func<string, IDictationRecognizer> recognizerFactory,
        Func<string, int, IVadSegmenter>? vadFactory = null,
        bool skipModelEnsure = false)
    {
        _store = store;
        _audioSourceFactory = audioSourceFactory;
        _recognizerFactory = recognizerFactory;
        _vadFactory = vadFactory;
        _skipModelEnsure = skipModelEnsure;
        _idleTimer = new Timer(OnIdleTimeout, null, Timeout.Infinite, Timeout.Infinite);
    }

    public void Configure(DictationOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        lock (_gate)
        {
            _options = options;
        }
    }

    public void SetHotwords(IReadOnlyList<string> hotwords)
    {
        var joined = hotwords is { Count: > 0 }
            ? string.Join(",", hotwords.Where(h => !string.IsNullOrWhiteSpace(h)).Select(h => h.Trim()))
            : null;
        lock (_gate)
        {
            _hotwords = string.IsNullOrWhiteSpace(joined) ? null : joined;
        }
    }

    public IReadOnlyList<string> ListInputDevices() => WasapiDeviceCatalog.ListDevices();

    public IDisposable? StartInputMonitor(string? deviceName, Action<double> onLevel)
    {
        ArgumentNullException.ThrowIfNull(onLevel);
        try
        {
            return new DictationLevelMonitor(deviceName, onLevel);
        }
        catch (Exception ex)
        {
            RunLog.Write("Dictation", $"开启麦克风电平测试失败：{ex.GetType().Name}");
            return null;
        }
    }

    private void SetState(DictationState state)
    {
        Action<DictationState>? handler = null;
        lock (_gate)
        {
            if (_state != state)
            {
                _state = state;
                handler = StateChanged;
            }
        }
        handler?.Invoke(state);
    }

    public async Task<string?> StartAsync(CancellationToken cancellationToken)
    {
        DictationOptions options;
        lock (_gate)
        {
            if (_disposed)
            {
                return null;
            }

            if (_state != DictationState.Idle)
            {
                return "正在处理上一段语音，请稍等。";
            }

            options = _options;
        }

        SetState(DictationState.Preparing);

        if (!_skipModelEnsure)
        {
            string? prepareError;
            try
            {
                prepareError = await _store.EnsureAsync(
                    new Progress<string>(p => Progress?.Invoke(p)),
                    cancellationToken);
            }
            catch (OperationCanceledException)
            {
                SetState(DictationState.Idle);
                return null;
            }
            catch
            {
                // 枚举来源/目标目录被拒绝等：不能让状态卡在 Preparing
                SetState(DictationState.Idle);
                return DictationModelStore.PrepareFailedMessage;
            }

            if (prepareError != null)
            {
                SetState(DictationState.Idle);
                return prepareError;
            }
        }

        bool useVad = options.Mode == DictationMode.Vad;
        if (useVad && _vadFactory is null && !_skipModelEnsure)
        {
            var vadReady = await _store.EnsureVadAsync(cancellationToken);
            if (!vadReady)
            {
                RunLog.Write("Dictation", "Silero VAD 模型未就绪，本次退回手动模式。");
                useVad = false;
            }
        }

        lock (_gate)
        {
            if (_disposed)
            {
                SetState(DictationState.Idle);
                return null;
            }
        }

        IDictationAudioSource? source = null;
        IVadSegmenter? vad = null;
        try
        {
            cancellationToken.ThrowIfCancellationRequested();

            if (useVad)
            {
                vad = _vadFactory is not null
                    ? _vadFactory(_store.VadModelPath, options.VadSilenceMs)
                    : new SileroVadSegmenter(_store.VadModelPath, options.VadSilenceMs);
            }

            source = _audioSourceFactory();
            source.PcmDataAvailable += OnAudioData;

            lock (_gate)
            {
                if (_disposed)
                {
                    source.PcmDataAvailable -= OnAudioData;
                    source.Dispose();
                    vad?.Dispose();
                    SetState(DictationState.Idle);
                    return null;
                }

                _pcm = new MemoryStream();
                _lastUtteranceWav = null;
                _vadSegments.Clear();
                _sessionUseVad = useVad;
                _activeVad = vad;
                _audioSource = source;

                if (useVad)
                {
                    var vadChannel = Channel.CreateUnbounded<byte[]>(new UnboundedChannelOptions
                    {
                        SingleReader = true,
                        SingleWriter = false,
                    });
                    var sessionVad = vad!;
                    _vadChannel = vadChannel;
                    _vadWorkerTask = Task.Run(() => RunVadWorkerAsync(vadChannel, sessionVad));
                }

                source.Start(options.DeviceName);
            }

            SetState(DictationState.Listening);
            return null;
        }
        catch (OperationCanceledException)
        {
            CleanupActiveAudio(source, vad);
            SetState(DictationState.Idle);
            return null;
        }
        catch (InvalidOperationException ex) when (ex.Message.Contains("没有找到麦克风", StringComparison.Ordinal))
        {
            CleanupActiveAudio(source, vad);
            SetState(DictationState.Idle);
            return ex.Message;
        }
        catch (Exception ex)
        {
            RunLog.Write("Dictation", $"启动录音失败：{ex.GetType().Name}");
            CleanupActiveAudio(source, vad);
            SetState(DictationState.Idle);
            return "无法使用麦克风，请检查 Windows 设置 → 隐私 → 麦克风是否允许桌面应用使用。";
        }
    }

    private void OnAudioData(byte[] chunk)
    {
        if (chunk.Length == 0)
        {
            return;
        }

        ChannelWriter<byte[]>? writer;
        lock (_gate)
        {
            if (_disposed || _state != DictationState.Listening)
            {
                return;
            }

            if (_pcm is not null && _pcm.Length < MaxBufferBytes)
            {
                _pcm.Write(chunk, 0, chunk.Length);
            }

            writer = _sessionUseVad ? _vadChannel?.Writer : null;
        }

        writer?.TryWrite(chunk);
        EmitInputLevel(chunk);
    }

    private void EmitInputLevel(byte[] chunk)
    {
        var handler = InputLevelChanged;
        if (handler is null)
        {
            return;
        }

        var now = Environment.TickCount64;
        if (now - _lastLevelTicks < 60)
        {
            return;
        }
        _lastLevelTicks = now;

        var samples = DictationRecognizer.Pcm16ToFloat(chunk);
        var stats = DictationDiagnostics.Measure(samples);
        var level = Math.Clamp((stats.RmsDbfs + 60.0) / 60.0, 0.0, 1.0);
        handler.Invoke(level);
    }

    private async Task RunVadWorkerAsync(Channel<byte[]> channel, IVadSegmenter vad)
    {
        try
        {
            await foreach (var chunk in channel.Reader.ReadAllAsync())
            {
                var samples = DictationRecognizer.Pcm16ToFloat(chunk);
                var readySegments = vad.AcceptSamples(samples);
                foreach (var seg in readySegments)
                {
                    TranscribeVadSegment(seg, isFlush: false);
                }
            }

            var flushed = vad.Flush();
            foreach (var seg in flushed)
            {
                TranscribeVadSegment(seg, isFlush: true);
            }
        }
        catch (Exception ex)
        {
            RunLog.Write("Dictation", $"VAD 分段线程异常：{ex.GetType().Name}");
        }
    }

    private void TranscribeVadSegment(float[] segSamples, bool isFlush)
    {
        var stats = DictationDiagnostics.Measure(segSamples);
        var sw = Stopwatch.StartNew();
        var text = Recognize(segSamples);
        sw.Stop();

        var tag = isFlush ? "尾段" : "分段";
        DictationDiagnostics.LogRecognition(stats, sw.ElapsedMilliseconds, text.Trim().Length, tag);

        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        lock (_gate)
        {
            _vadSegments.Add(text);
        }

        PartialResult?.Invoke(text);
    }

    public async Task<DictationResult> StopAsync(CancellationToken cancellationToken)
    {
        byte[]? bytes = null;
        bool usedVad;
        Channel<byte[]>? vadChannel;
        Task? vadWorker;
        IVadSegmenter? vad;

        lock (_gate)
        {
            if (_disposed || _state != DictationState.Listening)
            {
                return new DictationResult("", null);
            }

            StopAndDisposeSource();

            usedVad = _sessionUseVad;
            vadChannel = _vadChannel;
            vadWorker = _vadWorkerTask;
            vad = _activeVad;
            _vadChannel = null;
            _vadWorkerTask = null;
            _activeVad = null;
            _sessionUseVad = false;

            if (_pcm != null)
            {
                bytes = _pcm.ToArray();
                _pcm.Dispose();
                _pcm = null;
            }

            // 整轮原声留一份给人试听；没有 speaker 的静音轮次不生片段。
            _lastUtteranceWav = bytes is { Length: > 0 }
                ? LocalDm.Core.Domain.Pcm16Wav.Build(bytes.AsSpan(0, Math.Min(bytes.Length, MaxPreviewPcmBytes)))
                : null;
        }

        SetState(DictationState.Recognizing);

        try
        {
            if (bytes is not null && bytes.Length > 0 && DictationDiagnostics.IsDumpEnabled())
            {
                DictationDiagnostics.TryDumpPcm16Wav(_store.DataRoot, bytes);
            }

            if (usedVad)
            {
                vadChannel?.Writer.TryComplete();
                if (vadWorker is not null)
                {
                    await vadWorker.WaitAsync(cancellationToken);
                }

                string[] segments;
                lock (_gate)
                {
                    segments = [.. _vadSegments];
                    _vadSegments.Clear();
                }

                var finalText = JoinSegments(segments);

                if (string.IsNullOrWhiteSpace(finalText) && bytes is { Length: >= 9600 })
                {
                    var fullSamples = DictationRecognizer.Pcm16ToFloat(bytes);
                    var fullStats = DictationDiagnostics.Measure(fullSamples);
                    if (fullStats.RmsDbfs > -60.0)
                    {
                        var sw = Stopwatch.StartNew();
                        finalText = await Task.Run(() =>
                        {
                            cancellationToken.ThrowIfCancellationRequested();
                            return Recognize(fullSamples);
                        }, cancellationToken);
                        sw.Stop();
                        DictationDiagnostics.LogRecognition(fullStats, sw.ElapsedMilliseconds, finalText.Trim().Length, "VAD兜底整段");
                    }
                    else
                    {
                        DictationDiagnostics.LogRecognition(fullStats, 0, 0, "VAD无触发且电平过低");
                    }
                }
                else if (bytes is { Length: > 0 })
                {
                    var fullSamples = DictationRecognizer.Pcm16ToFloat(bytes);
                    var fullStats = DictationDiagnostics.Measure(fullSamples);
                    DictationDiagnostics.LogRecognition(fullStats, 0, finalText.Length, $"VAD汇总 段={segments.Length}");
                }

                if (string.IsNullOrWhiteSpace(finalText))
                {
                    return new DictationResult("", "没听清，请再说一次。");
                }

                return new DictationResult(finalText, null);
            }

            if (bytes == null || bytes.Length == 0)
            {
                return new DictationResult("", "没听清，请再说一次。");
            }

            var samples = DictationRecognizer.Pcm16ToFloat(bytes);
            var stats = DictationDiagnostics.Measure(samples);

            if (bytes.Length < 9600)
            {
                DictationDiagnostics.LogRecognition(stats, 0, 0, "太短跳过");
                return new DictationResult("", "没听清，请再说一次。");
            }

            var totalSw = Stopwatch.StartNew();
            var text = await Task.Run(() =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                return Recognize(samples);
            }, cancellationToken);
            totalSw.Stop();

            DictationDiagnostics.LogRecognition(stats, totalSw.ElapsedMilliseconds, text.Trim().Length, "手动整段");

            if (string.IsNullOrWhiteSpace(text))
            {
                return new DictationResult("", "没听清，请再说一次。");
            }

            return new DictationResult(text, null);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            RunLog.Write("Dictation", $"识别出错：{ex.GetType().Name}");
            return new DictationResult("", "识别出错，请再试一次，或直接打字。");
        }
        finally
        {
            vad?.Dispose();
            SetState(DictationState.Idle);
        }
    }

    /// <summary>直接用 WAV 文件驱动完整听写流程（用于单测，不依赖真实麦克风）。</summary>
    public async Task<DictationResult> TranscribeWavAsync(string wavPath, CancellationToken cancellationToken = default)
    {
        var source = new WavFileAudioSource(wavPath);
        return await TranscribeWithAudioSourceAsync(source, () => source.FeedAll(), cancellationToken);
    }

    /// <summary>用指定音频源驱动听写流程。</summary>
    internal async Task<DictationResult> TranscribeWithAudioSourceAsync(
        IDictationAudioSource source,
        Action pumpAudio,
        CancellationToken cancellationToken)
    {
        var tempService = new DictationService(
            _store,
            audioSourceFactory: () => source,
            recognizerFactory: _recognizerFactory,
            vadFactory: _vadFactory,
            skipModelEnsure: _skipModelEnsure);
        tempService.Configure(_options);
        if (!string.IsNullOrWhiteSpace(_hotwords))
        {
            tempService.SetHotwords([_hotwords]);
        }
        tempService.PartialResult += p => PartialResult?.Invoke(p);

        try
        {
            var err = await tempService.StartAsync(cancellationToken);
            if (err is not null)
            {
                return new DictationResult("", err);
            }

            pumpAudio();
            return await tempService.StopAsync(cancellationToken);
        }
        finally
        {
            tempService.Dispose();
        }
    }

    public static string JoinSegments(IReadOnlyList<string> segments)
    {
        if (segments.Count == 0)
        {
            return "";
        }

        var result = new System.Text.StringBuilder();
        foreach (var raw in segments)
        {
            var part = raw.Trim();
            if (part.Length == 0)
            {
                continue;
            }

            if (result.Length > 0)
            {
                char prev = result[^1];
                if (prev is not ('。' or '！' or '？' or '，' or '、' or '；' or '：' or '.' or '!' or '?'))
                {
                    result.Append(' ');
                }
            }

            result.Append(part);
        }

        return result.ToString();
    }

    private string Recognize(float[] samples)
    {
        IDictationRecognizer recognizer;
        string? hotwords;
        lock (_gate)
        {
            if (_disposed)
            {
                return "";
            }

            _recognizer ??= _recognizerFactory(_store.Destination);
            recognizer = _recognizer;
            hotwords = _hotwords;
            _idleTimer?.Change(TimeSpan.FromMinutes(5), Timeout.InfiniteTimeSpan);
        }

        var text = recognizer.Transcribe(samples, hotwords);

        lock (_gate)
        {
            _idleTimer?.Change(TimeSpan.FromMinutes(5), Timeout.InfiniteTimeSpan);
        }

        return text;
    }

    private void OnIdleTimeout(object? state)
    {
        ReleaseIdle();
    }

    private void ReleaseIdle()
    {
        lock (_gate)
        {
            if (_state == DictationState.Idle)
            {
                _recognizer?.Dispose();
                _recognizer = null;
            }
            else
            {
                // 到点时正在录音或识别：稍后再看，否则模型会一直留在内存里
                _idleTimer?.Change(TimeSpan.FromMinutes(5), Timeout.InfiniteTimeSpan);
            }
        }
    }

    public void Cancel()
    {
        var wasListening = false;
        Channel<byte[]>? vadChannel = null;
        Task? vadWorker = null;
        IVadSegmenter? vad = null;

        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            if (_state == DictationState.Listening)
            {
                wasListening = true;
                StopAndDisposeSource();
                vadChannel = _vadChannel;
                vadWorker = _vadWorkerTask;
                vad = _activeVad;
                _vadChannel = null;
                _vadWorkerTask = null;
                _activeVad = null;
                _sessionUseVad = false;
                _vadSegments.Clear();

                if (_pcm != null)
                {
                    _pcm.Dispose();
                    _pcm = null;
                }

                // 取消的那一轮不算「刚录好的」，不给人试听。
                _lastUtteranceWav = null;
            }
        }

        vadChannel?.Writer.TryComplete();
        if (vadWorker is not null)
        {
            try
            {
#pragma warning disable VSTHRD002 // 最多等 1 秒的收尾，超时即放弃，不会无限卡住
                vadWorker.Wait(TimeSpan.FromSeconds(1));
#pragma warning restore VSTHRD002
            }
            catch
            {
            }
        }
        vad?.Dispose();

        // 识别进行中不能改状态，否则会放行新的录音并被旧识别的 finally 覆盖
        if (wasListening)
        {
            SetState(DictationState.Idle);
        }
    }

    private void CleanupActiveAudio(IDictationAudioSource? source, IVadSegmenter? vad)
    {
        lock (_gate)
        {
            StopAndDisposeSource();
            _vadChannel?.Writer.TryComplete();
            _vadChannel = null;
            _vadWorkerTask = null;
            _activeVad = null;
            _sessionUseVad = false;
            _vadSegments.Clear();

            if (_pcm != null)
            {
                _pcm.Dispose();
                _pcm = null;
            }
        }

        if (source is not null)
        {
            source.PcmDataAvailable -= OnAudioData;
            source.Dispose();
        }
        vad?.Dispose();
    }

    private void StopAndDisposeSource()
    {
        if (_audioSource != null)
        {
            _audioSource.PcmDataAvailable -= OnAudioData;
            try
            {
                _audioSource.Stop();
            }
            catch
            {
            }
            _audioSource.Dispose();
            _audioSource = null;
        }
    }

    public void Dispose()
    {
        // 先收麦克风：Cancel 在 _disposed 之后会直接返回
        Cancel();

        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            _idleTimer?.Dispose();
            _idleTimer = null;

            _recognizer?.Dispose();
            _recognizer = null;

            _disposed = true;
        }
    }
}
