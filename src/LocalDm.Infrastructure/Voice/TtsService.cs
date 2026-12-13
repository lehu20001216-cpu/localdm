using System.Runtime.Versioning;
using System.Speech.Synthesis;
using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using NAudio.Wave;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// Windows System.Speech 实现：单队列、同一时刻最多一段播音。
/// Stop 取消当前与待播项；Replay 只复用已保存 safeText，不请求模型、不写状态。
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class TtsService : ITtsService, IShowControlCueConsumer, IShowControlCuePlayer, IBackgroundMusicControl, IDisposable, IAsyncDisposable
{
    private readonly SpeechSynthesizer _synth = new();
    private readonly SemaphoreSlim _queueLock = new(1, 1);
    private readonly object _stateLock = new();
    private readonly IEdgeTtsEngine _edge;
    private readonly IEdgeTtsSynthesizer _synthesizer;
    private readonly AudioMixerHost _mixer;
    private readonly string? _dataRoot;
    private readonly Func<string, string?, CancellationToken, Action?, Task>? _localSpeechPlayer;
    private readonly object _cueGate = new();
    private readonly HashSet<CueAudioPlayback> _cuePlaybacks = [];
    private IDisposable? _bgmLease;
    private AudioFileReader? _bgmReader;
    private string? _currentBgmPath;
    private CancellationTokenSource _currentCts = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken.None);
    private bool _isPlayingEdge;
    private bool _isPlayingTts;
    private bool _isSpeechPaused;
    private TaskCompletionSource? _speechResumeSignal;
    private CancellationTokenSource _speechEpoch = new();
    private Lazy<KokoroPcmSynthesizer>? _kokoro;
    private StreamingPcmTurn? _pcmTurn;
    private const string KokoroVoice = "local-kokoro";
    private readonly object _cloudGate = new();
    private readonly Dictionary<string, DashScopeCosyVoiceSynthesizer> _cloudSynths = new(StringComparer.OrdinalIgnoreCase);
    private DashScopeCosyVoiceOptions? _cloudOptions;
    private string? _cloudApiKey;
    private Func<IDashScopeTransport>? _cloudTransportFactory;
    private string? _cloudFailure;
    private string _cloudDisabledNote = "未配置阿里云百炼密钥，正在使用微软神经/本机音色。";
    private volatile bool _disposed;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly HashSet<TtsStreamSession> _streams = [];
    private readonly HashSet<Task> _plays = [];
    private Task? _disposeTask;

    public TtsService() : this(new SystemEdgeTtsEngine(), new EdgeTtsWorker(), AudioMixerHost.Instance)
    {
    }

    public TtsService(string dataRoot) : this(new SystemEdgeTtsEngine(), new EdgeTtsWorker(), AudioMixerHost.Instance, dataRoot)
    {
        ConfigureKokoro(dataRoot);
    }

    public TtsService(string dataRoot, AudioMixerHost mixer)
        : this(new SystemEdgeTtsEngine(), new EdgeTtsWorker(), mixer, dataRoot)
    {
        ConfigureKokoro(dataRoot);
    }

    /// <summary>可注入 Edge 引擎：降级路径的测试不依赖宿主机是否装了 python。</summary>
    public TtsService(IEdgeTtsEngine edge) : this(edge, new EdgeTtsWorker(), AudioMixerHost.Instance)
    {
    }

    public TtsService(IEdgeTtsEngine edge, IEdgeTtsSynthesizer synthesizer)
        : this(edge, synthesizer, AudioMixerHost.Instance)
    {
    }

    public TtsService(IEdgeTtsEngine edge, IEdgeTtsSynthesizer synthesizer, AudioMixerHost mixer)
        : this(edge, synthesizer, mixer, dataRoot: null)
    {
    }

    public TtsService(
        IEdgeTtsEngine edge,
        IEdgeTtsSynthesizer synthesizer,
        AudioMixerHost mixer,
        Func<string, string?, CancellationToken, Action?, Task> localSpeechPlayer)
        : this(edge, synthesizer, mixer, dataRoot: null, localSpeechPlayer)
    {
    }

    private TtsService(
        IEdgeTtsEngine edge,
        IEdgeTtsSynthesizer synthesizer,
        AudioMixerHost mixer,
        string? dataRoot,
        Func<string, string?, CancellationToken, Action?, Task>? localSpeechPlayer = null)
    {
        _edge = edge;
        _synthesizer = synthesizer;
        _mixer = mixer;
        _dataRoot = dataRoot;
        _localSpeechPlayer = localSpeechPlayer;
    }

    private void ConfigureKokoro(string dataRoot)
    {
        var root = Path.Combine(dataRoot, "models", "kokoro");
        var model = Path.Combine(root, "model.onnx");
        var voices = Path.Combine(root, "voices.bin");
        var tokens = Path.Combine(root, "tokens.txt");
        var lexicon = Path.Combine(root, "lexicon.txt");
        var dictionary = Path.Combine(root, "dict");
        var espeak = Path.Combine(root, "espeak-ng-data");
        if (new[] { model, voices, tokens, lexicon }.All(p => File.Exists(p) && new FileInfo(p).Length > 0)
            && Directory.Exists(dictionary) && Directory.Exists(espeak))
        {
            _kokoro = new(() => new KokoroPcmSynthesizer(model, voices, tokens, espeak, dictionary, lexicon, 0));
        }
    }

    /// <summary>
    /// 配置阿里云百炼 CosyVoice 通道。密钥为空或配置不完整时直接不开云端通道：
    /// 下拉框里不出现云端音色，避免选了却发不出声。
    /// </summary>
    public void ConfigureCloudVoice(
        DashScopeCosyVoiceOptions options,
        string? apiKey,
        Func<IDashScopeTransport>? transportFactory = null)
    {
        lock (_cloudGate)
        {
            foreach (var synth in _cloudSynths.Values)
            {
                synth.Dispose();
            }

            _cloudSynths.Clear();
            _cloudFailure = null;
            var resolved = options.WithEndpointOverride();
            var usableKey = string.IsNullOrWhiteSpace(apiKey) ? null : apiKey.Trim();
            var invalid = resolved.DescribeInvalid();
            if (usableKey is null || invalid is not null)
            {
                _cloudOptions = null;
                _cloudApiKey = null;
                _cloudTransportFactory = null;
                _cloudDisabledNote = usableKey is null
                    ? "未配置阿里云百炼密钥，正在使用微软神经/本机音色。"
                    : $"云端音色配置不完整（{invalid}），正在使用微软神经/本机音色。";
                return;
            }

            _cloudOptions = resolved;
            _cloudApiKey = usableKey;
            _cloudTransportFactory = transportFactory;
            _cloudDisabledNote = string.Empty;
        }
    }

    /// <summary>云端音色的当前状态；为 null 表示云端通道可用且未降级。</summary>
    public string? CloudVoiceNote
    {
        get
        {
            lock (_cloudGate)
            {
                if (_cloudFailure is not null)
                {
                    return $"云端音色暂不可用（{_cloudFailure}），已自动改用微软神经/本机音色。";
                }

                return _cloudOptions is null ? _cloudDisabledNote : null;
            }
        }
    }

    private List<TtsVoice> CloudVoices()
    {
        var voices = new List<TtsVoice>();
        lock (_cloudGate)
        {
            if (_cloudOptions is null || _cloudApiKey is null || _cloudFailure is not null)
            {
                return voices;
            }

            if (DashScopeCosyVoiceOptions.RequiresCustomVoice(_cloudOptions.ResolvedModel))
            {
                // v3.5 只能用复刻音色；但内置的那几个也绑在 v3.5 上，照样可选。
                foreach (var builtIn in DashScopeCosyVoiceOptions.BuiltInVoices)
                {
                    voices.Add(CloudVoice(builtIn.Voice));
                }

                if (voices.All(voice => !string.Equals(voice.Name, DashScopeVoiceCatalog.ForVoice(_cloudOptions.Voice), StringComparison.OrdinalIgnoreCase)))
                {
                    voices.Add(CloudVoice(_cloudOptions.Voice));
                }

                return voices;
            }

            foreach (var builtIn in DashScopeCosyVoiceOptions.BuiltInVoices)
            {
                voices.Add(CloudVoice(builtIn.Voice));
            }

            if (voices.All(voice => !string.Equals(voice.Name, DashScopeVoiceCatalog.ForVoice(_cloudOptions.Voice), StringComparison.OrdinalIgnoreCase)))
            {
                voices.Add(CloudVoice(_cloudOptions.Voice));
            }
        }

        return voices;
    }

    private static TtsVoice CloudVoice(string voice) => new()
    {
        Name = DashScopeVoiceCatalog.ForVoice(voice),
        Culture = "zh-CN",
    };

    /// <summary>按音色复用合成器；失败后返回 null，调用方降级到 Edge/SAPI。</summary>
    internal DashScopeCosyVoiceSynthesizer? TryGetCloudSynthesizer(string voice)
    {
        lock (_cloudGate)
        {
            if (_cloudOptions is null || _cloudApiKey is null || _cloudFailure is not null)
            {
                return null;
            }

            if (!_cloudSynths.TryGetValue(voice, out var synth))
            {
                synth = new DashScopeCosyVoiceSynthesizer(
                    _cloudApiKey,
                    _cloudOptions with { Voice = voice },
                    _cloudTransportFactory);
                _cloudSynths[voice] = synth;
            }

            return synth;
        }
    }

    /// <summary>鉴权失败/断网/额度用尽：本次会话不再试云端，后续句子走本机通道。</summary>
    internal void MarkCloudVoiceFailed(Exception ex)
    {
        var reason = ex is DashScopeTtsException cloud ? cloud.PublicReason : "云端语音连接失败";
        lock (_cloudGate)
        {
            _cloudFailure = reason;
            foreach (var synth in _cloudSynths.Values)
            {
                synth.Dispose();
            }

            _cloudSynths.Clear();
        }
    }

    public IReadOnlyList<TtsVoice> GetChineseVoices()
    {
        lock (_stateLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            var list = new List<TtsVoice>();
            list.AddRange(CloudVoices());
            if (_edge.IsAvailable())
        {
            list.Add(new TtsVoice { Name = "zh-CN-YunxiNeural", Culture = "zh-CN" });
            list.Add(new TtsVoice { Name = "zh-CN-YunjianNeural", Culture = "zh-CN" });
            list.Add(new TtsVoice { Name = "zh-CN-XiaoxiaoNeural", Culture = "zh-CN" });
        }

        var local = _synth.GetInstalledVoices()
            .Where(v => v.Enabled)
            .Select(v => v.VoiceInfo)
            .Where(v => v.Culture.TwoLetterISOLanguageName.Equals("zh", StringComparison.OrdinalIgnoreCase)
                        || v.Culture.Name.StartsWith("zh-", StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(v => v.Name.Contains("Kangkang", StringComparison.OrdinalIgnoreCase))
            .ThenByDescending(v => v.Name.Contains("Yaoyao", StringComparison.OrdinalIgnoreCase))
            .Select(v => new TtsVoice { Name = v.Name, Culture = v.Culture.Name });

        if (_kokoro is not null) list.Add(new TtsVoice { Name = KokoroVoice, Culture = "zh-CN" });
        list.AddRange(local);
        return list;
        }
    }

    public bool IsSpeaking
    {
        get
        {
            lock (_stateLock)
            {
                return IsSpeakingLocked();
            }
        }
    }

    private bool IsSpeakingLocked() =>
        !_disposed && (_synth.State == SynthesizerState.Speaking || _isPlayingEdge || _isPlayingTts || _pcmTurn is not null);

    public bool IsSpeechPaused
    {
        get
        {
            lock (_stateLock)
            {
                return !_disposed && _isSpeechPaused;
            }
        }
    }

    public void PauseSpeech()
    {
        lock (_stateLock)
        {
            if (_disposed || _isSpeechPaused || !IsSpeakingLocked())
            {
                return;
            }

            _isSpeechPaused = true;
            _mixer.IsTtsPaused = true;
            _speechResumeSignal ??= new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        }
    }

    public void ResumeSpeech()
    {
        lock (_stateLock)
        {
            if (_disposed || !_isSpeechPaused)
            {
                return;
            }

            ClearSpeechPauseLocked();
        }
    }

    private void ClearSpeechPauseLocked()
    {
        _isSpeechPaused = false;
        _mixer.IsTtsPaused = false;
        Interlocked.Exchange(ref _speechResumeSignal, null)?.TrySetResult();
    }

    private async Task WaitIfSpeechPausedAsync(CancellationToken token)
    {
        Task? waitTask;
        lock (_stateLock)
        {
            if (_disposed || !_isSpeechPaused)
            {
                return;
            }

            waitTask = _speechResumeSignal?.Task;
        }

        if (waitTask is not null)
        {
            await waitTask.WaitAsync(token).ConfigureAwait(false);
        }
    }

    public bool IsMuted => _mixer.IsBgmMuted;

    public void SetMuted(bool muted) => _mixer.IsBgmMuted = muted;

    public bool IsPaused => _mixer.IsBgmPaused;

    public void SetPaused(bool paused) => _mixer.IsBgmPaused = paused;

    public int Volume => _mixer.BgmVolume;

    public void SetVolume(int volume) => _mixer.BgmVolume = volume;

    public async Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
    {
        item.Validate();
        await PlaySelectedAsync(item, voiceId, cancellationToken);
    }

    public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
    {
        // 重播不生成事件、不调用模型、不重新提交操作
        item.Validate();
        return PlaySelectedAsync(item, voiceId, cancellationToken);
    }

    private async Task PlaySelectedAsync(SpeechItem item, string? voiceId, CancellationToken token)
    {
        var finished = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        CancellationTokenSource linked;
        lock (_stateLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            linked = CancellationTokenSource.CreateLinkedTokenSource(token, _shutdown.Token);
            _plays.Add(finished.Task);
        }
        try
        {
            await using var stream = BeginStream(voiceId);
            await stream.EnqueueSentenceAsync(item.SafeText, linked.Token).ConfigureAwait(false);
            await stream.CompleteAsync(linked.Token).ConfigureAwait(false);
        }
        finally
        {
            linked.Dispose();
            lock (_stateLock)
            {
                _plays.Remove(finished.Task);
                finished.TrySetResult();
            }
        }
    }

    public void Stop()
    {
        lock (_stateLock)
        {
            if (_disposed) return;
            _isPlayingEdge = false;
            ClearSpeechPauseLocked();
            _speechEpoch.Cancel();
            _speechEpoch.Dispose();
            _speechEpoch = new CancellationTokenSource();
            _currentCts.Cancel();
            _pcmTurn?.Stop();
            _edge.Stop();
            _synth.SpeakAsyncCancelAll();
        }
    }

    public ITtsStreamSession BeginStream(string? voiceId) => BeginStream(voiceId, null);

    public ITtsStreamSession BeginStream(string? voiceId, TurnTimingRecorder? timing)
    {
        lock (_stateLock)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            var stream = new TtsStreamSession(this, voiceId, _speechEpoch.Token, timing);
            _streams.Add(stream);
            return stream;
        }
    }

    private sealed class TtsStreamSession : ITtsStreamSession
    {
        private readonly TtsService _owner;
        private readonly string? _voiceId;
        private readonly TurnTimingRecorder _timing;
        private readonly bool _ownsTiming;
        private readonly Channel<(string Text, string? VoiceId, Task<byte[]?> SynthTask, Action? OnPlaybackStarted, bool IsExplicitVoiceCue)> _queue =
            Channel.CreateBounded<(string, string?, Task<byte[]?>, Action?, bool)>(new BoundedChannelOptions(3)
            {
                SingleReader = true,
                SingleWriter = true,
                FullMode = BoundedChannelFullMode.Wait,
            });
        private readonly SemaphoreSlim _synthSem = new(3, 3);
        private readonly CancellationTokenSource _sessionCts;
        private readonly Task _consumerTask;
        private int _chunkIndex;
        private bool _completed;
        private readonly object _lifecycleGate = new();
        private readonly List<Task> _synthTasks = [];
        private int _activeUses;
        private TaskCompletionSource? _usesDrained;
        private Task? _disposeTask;

        private bool BeginUse()
        {
            lock (_lifecycleGate)
            {
                if (_disposeTask is not null) return false;
                if (_activeUses++ == 0) _usesDrained = new(TaskCreationOptions.RunContinuationsAsynchronously);
                return true;
            }
        }

        private void EndUse()
        {
            lock (_lifecycleGate)
            {
                if (--_activeUses == 0) _usesDrained!.TrySetResult();
            }
        }

        public TtsStreamSession(TtsService owner, string? voiceId, CancellationToken speechEpoch, TurnTimingRecorder? timing)
        {
            _owner = owner;
            _voiceId = voiceId;
            _sessionCts = CancellationTokenSource.CreateLinkedTokenSource(speechEpoch);
            _ownsTiming = timing is null;
            _timing = timing ?? new TurnTimingRecorder();
            _consumerTask = Task.Run(ConsumeAsync);
        }

        public Task EnqueueSentenceAsync(string rawText, CancellationToken cancellationToken) =>
            EnqueueSentenceAsync(rawText, _voiceId, cancellationToken, onPlaybackStarted: null, isExplicitVoiceCue: false);

        public Task EnqueueSentenceAsync(
            string rawText,
            string? voiceId,
            CancellationToken cancellationToken,
            Action? onPlaybackStarted = null) =>
            EnqueueSentenceAsync(rawText, voiceId, cancellationToken, onPlaybackStarted, isExplicitVoiceCue: false);

        public async Task EnqueueSentenceAsync(
            string rawText,
            string? voiceId,
            CancellationToken cancellationToken,
            Action? onPlaybackStarted,
            bool isExplicitVoiceCue)
        {
            if (!BeginUse()) return;
            try
            {
                var spoken = TtsSpokenText.Normalize(rawText);
                if (string.IsNullOrWhiteSpace(spoken))
                {
                    return;
                }

                var isFirstSentenceChunk = true;
                foreach (var chunk in SpeechChunks.Split(spoken))
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (_sessionCts.IsCancellationRequested || _consumerTask.IsCompleted) return;
                    using var write = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _sessionCts.Token);
                    var idx = Interlocked.Increment(ref _chunkIndex);
                    if (idx == 1)
                    {
                        _timing.MarkFirstTtsEnqueue();
                    }
                    else
                    {
                        _timing.IncrementTtsChunk();
                    }

                    var synthTask = StartSynthAsync(chunk, voiceId, idx == 1, _sessionCts.Token);
                    lock (_lifecycleGate) _synthTasks.Add(synthTask);
                    var sentenceStart = isFirstSentenceChunk ? onPlaybackStarted : null;
                    var voiceCueForChunk = isExplicitVoiceCue && isFirstSentenceChunk;
                    isFirstSentenceChunk = false;
                    try { await _queue.Writer.WriteAsync((chunk, voiceId, synthTask, sentenceStart, voiceCueForChunk), write.Token).ConfigureAwait(false); }
                    catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && _sessionCts.IsCancellationRequested) { return; }
                    catch (ChannelClosedException) { return; }
                }
            }
            finally { EndUse(); }
        }

        public async Task CompleteAsync(CancellationToken cancellationToken)
        {
            if (!BeginUse())
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "已停止播音。");
            try
            {
            lock (_lifecycleGate)
            {
                if (!_completed)
                {
                    _completed = true;
                    _queue.Writer.TryComplete();
                }
            }

            try
            {
                await _consumerTask.WaitAsync(cancellationToken).ConfigureAwait(false);
                if (_ownsTiming)
                {
                    _timing.MarkAllDone();
                }

                RunLog.Write("TtsTiming", _timing.FormatTtsSummary());
            }
            catch (OperationCanceledException)
            {
                await _sessionCts.CancelAsync();
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "已停止播音。");
            }
            }
            finally { EndUse(); }
        }

        private async Task<byte[]?> StartSynthAsync(string chunk, string? voiceId, bool isFirstChunk, CancellationToken ct)
        {
            if (voiceId == KokoroVoice) return null;
            var targetEdgeVoice = voiceId is not null && voiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)
                ? voiceId
                : "zh-CN-YunxiNeural";
            var edgeAllowed = (voiceId is null || voiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)
                    || DashScopeVoiceCatalog.IsCloudVoice(voiceId))
                && _owner._edge.IsAvailable();
            if (!edgeAllowed)
            {
                return null;
            }

            await _synthSem.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                var mp3 = await _owner._synthesizer.SynthesizeMp3Async(chunk, targetEdgeVoice, ct).ConfigureAwait(false);
                if (isFirstChunk && mp3 is { Length: > 0 })
                {
                    _timing.MarkFirstMp3Ready(mp3.Length);
                }

                return mp3;
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch
            {
                return null;
            }
            finally
            {
                _synthSem.Release();
            }
        }

        private async Task ConsumeAsync()
        {
            await _owner._queueLock.WaitAsync(_sessionCts.Token).ConfigureAwait(false);
            StreamingPcmTurn? pcmTurn = null;
            IDisposable? duckingLease = null;
            try
            {
                CancellationTokenSource linked;
                lock (_owner._stateLock)
                {
                    _owner._currentCts.Dispose();
                    _owner._currentCts = CancellationTokenSource.CreateLinkedTokenSource(_sessionCts.Token);
                    linked = _owner._currentCts;
                    _owner._isPlayingEdge = false;
                    _owner._edge.Stop();
                    _owner._synth.SpeakAsyncCancelAll();
                }

                void OnPlaybackStarted(Action? sentenceCallback)
                {
                    duckingLease ??= _owner._mixer.BeginTtsPlayback();
                    _timing.MarkFirstPlayStart();
                    sentenceCallback?.Invoke();
                }

                async Task DrainPcmTurnAsync()
                {
                    if (pcmTurn is null)
                    {
                        return;
                    }

                    var activeTurn = pcmTurn;
                    await activeTurn.DrainAsync(linked.Token).ConfigureAwait(false);
                    lock (_owner._stateLock)
                    {
                        if (ReferenceEquals(_owner._pcmTurn, activeTurn))
                        {
                            _owner._pcmTurn = null;
                        }
                    }
                    activeTurn.Dispose();
                    pcmTurn = null;
                }

                string? edgeStickyFailedVoice = null;
                DashScopeCosyVoiceSynthesizer? currentCloudSynth = null;
                await foreach (var (chunk, voiceId, synthTask, sentenceCallback, isExplicitVoiceCue) in _queue.Reader.ReadAllAsync(linked.Token).ConfigureAwait(false))
                {
                    linked.Token.ThrowIfCancellationRequested();
                    var fallbackVoiceId = voiceId;
                    if (DashScopeVoiceCatalog.TryGetVoiceName(voiceId, out var cloudVoice)
                        && _owner.TryGetCloudSynthesizer(cloudVoice) is { } cloudSynth)
                    {
                        try
                        {
                            if (!ReferenceEquals(cloudSynth, currentCloudSynth))
                            {
                                // 刚改过云端配置：旧那一句的合成器已被换掉，先收尾再切新的。
                                await DrainPcmTurnAsync().ConfigureAwait(false);
                                currentCloudSynth = cloudSynth;
                            }

                            if (pcmTurn is null)
                            {
                                linked.Token.ThrowIfCancellationRequested();
                                pcmTurn = new StreamingPcmTurn(cloudSynth, new MixerPcmSink(_owner._mixer, cloudSynth.SampleRate));
                                lock (_owner._stateLock)
                                {
                                    linked.Token.ThrowIfCancellationRequested();
                                    _owner._pcmTurn = pcmTurn;
                                }
                            }

                            await pcmTurn.PlaySentenceAsync(
                                chunk,
                                1f,
                                linked.Token,
                                () => OnPlaybackStarted(sentenceCallback)).ConfigureAwait(false);
                            continue;
                        }
                        catch (OperationCanceledException)
                        {
                            throw;
                        }
                        catch (Exception ex)
                        {
                            // 鉴权失败、断网、额度用尽：标记本次会话降级，这一句改走微软神经/本机音色。
                            _owner.MarkCloudVoiceFailed(ex);
                            await DrainPcmTurnAsync().ConfigureAwait(false);
                            fallbackVoiceId = null;
                        }
                    }

                    if (fallbackVoiceId == KokoroVoice && _owner._kokoro is not null)
                    {
                        if (pcmTurn is null)
                        {
                            linked.Token.ThrowIfCancellationRequested();
                            var synth = _owner._kokoro.Value;
                            linked.Token.ThrowIfCancellationRequested();
                            pcmTurn = new StreamingPcmTurn(synth, new MixerPcmSink(_owner._mixer, synth.SampleRate));
                            lock (_owner._stateLock)
                            {
                                linked.Token.ThrowIfCancellationRequested();
                                _owner._pcmTurn = pcmTurn;
                            }
                        }

                        await pcmTurn.PlaySentenceAsync(
                            chunk,
                            1f,
                            linked.Token,
                            () => OnPlaybackStarted(sentenceCallback)).ConfigureAwait(false);
                        continue;
                    }

                    await DrainPcmTurnAsync().ConfigureAwait(false);
                    var targetEdgeVoice = fallbackVoiceId is not null && fallbackVoiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)
                        ? fallbackVoiceId
                        : "zh-CN-YunxiNeural";
                    var edgeAllowed = (fallbackVoiceId is null || fallbackVoiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)
                            || DashScopeVoiceCatalog.IsCloudVoice(fallbackVoiceId))
                        && _owner._edge.IsAvailable();
                    if (isExplicitVoiceCue
                        && fallbackVoiceId is not null
                        && fallbackVoiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase))
                    {
                        edgeStickyFailedVoice = null;
                    }
                    else if (edgeStickyFailedVoice is not null
                        && !string.Equals(edgeStickyFailedVoice, targetEdgeVoice, StringComparison.OrdinalIgnoreCase))
                    {
                        edgeStickyFailedVoice = null;
                    }

                    byte[]? mp3 = null;
                    if (edgeAllowed && edgeStickyFailedVoice is null)
                    {
                        try
                        {
                            mp3 = await synthTask.WaitAsync(linked.Token).ConfigureAwait(false);
                        }
                        catch (OperationCanceledException)
                        {
                            throw;
                        }
                        catch
                        {
                            mp3 = null;
                        }
                    }

                    if (mp3 is { Length: > 0 } && edgeAllowed && edgeStickyFailedVoice is null)
                    {
                        try
                        {
                            lock (_owner._stateLock) { _owner._isPlayingEdge = true; }
                            await _owner.PlayMp3ThroughMixerAsync(
                                mp3,
                                linked.Token,
                                () => OnPlaybackStarted(sentenceCallback)).ConfigureAwait(false);
                            continue;
                        }
                        catch (OperationCanceledException)
                        {
                            throw;
                        }
                        catch
                        {
                            edgeStickyFailedVoice = targetEdgeVoice;
                        }
                        finally
                        {
                            lock (_owner._stateLock) { _owner._isPlayingEdge = false; }
                        }
                    }
                    else if (edgeAllowed && edgeStickyFailedVoice is null)
                    {
                        edgeStickyFailedVoice = targetEdgeVoice;
                    }

                    linked.Token.ThrowIfCancellationRequested();
                    await _owner.SpeakLocalAsync(
                        chunk,
                        fallbackVoiceId,
                        linked.Token,
                        () => OnPlaybackStarted(sentenceCallback)).ConfigureAwait(false);
                }

                await DrainPcmTurnAsync().ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                lock (_owner._stateLock)
                {
                    _owner._edge.Stop();
                    _owner._synth.SpeakAsyncCancelAll();
                }
                throw;
            }
            catch (Exception ex) when (ex is not DomainRuleException)
            {
                throw new DomainRuleException(DomainErrorCode.TTS_FAILED, "播音失败，文字已保留。");
            }
            finally
            {
                if (pcmTurn is not null)
                {
                    lock (_owner._stateLock)
                    {
                        if (ReferenceEquals(_owner._pcmTurn, pcmTurn))
                        {
                            _owner._pcmTurn = null;
                        }
                    }
                    pcmTurn.Dispose();
                }

                duckingLease?.Dispose();
                _queue.Writer.TryComplete();
                lock (_owner._stateLock)
                {
                    _owner._isPlayingEdge = false;
                    _owner.ClearSpeechPauseLocked();
                }
                _owner._queueLock.Release();
            }
        }

        public ValueTask DisposeAsync()
        {
            lock (_lifecycleGate)
            {
                if (_disposeTask is not null) return new ValueTask(_disposeTask);
                _completed = true;
                _queue.Writer.TryComplete();
                var uses = _usesDrained?.Task ?? Task.CompletedTask;
                _disposeTask = Task.Run(() => DisposeCoreAsync(uses));
                return new ValueTask(_disposeTask);
            }
        }

        private async Task DisposeCoreAsync(Task uses)
        {
            await _sessionCts.CancelAsync().ConfigureAwait(false);
            await uses.ConfigureAwait(false);
            try { await _consumerTask.ConfigureAwait(false); }
            catch { /* 取消及播放错误由正常调用路径报告。 */ }
            Task[] synthTasks;
            lock (_lifecycleGate) synthTasks = _synthTasks.ToArray();
            // 取消消费者不等于合成结束：等待所有预合成（包括未成功入队的任务）。
            try { await Task.WhenAll(synthTasks).ConfigureAwait(false); }
            catch { /* 已观察预合成的取消或异常。 */ }
            _sessionCts.Dispose();
            _synthSem.Dispose();
            lock (_owner._stateLock) _owner._streams.Remove(this);
        }
    }

    private async Task SpeakLocalAsync(string text, string? voiceId, CancellationToken token, Action? onPlaybackStarted = null)
    {
        if (_localSpeechPlayer is not null)
        {
            lock (_stateLock) { _isPlayingTts = true; }
            try
            {
                await WaitIfSpeechPausedAsync(token).ConfigureAwait(false);
                await _localSpeechPlayer(text, voiceId, token, onPlaybackStarted).ConfigureAwait(false);
                return;
            }
            finally
            {
                lock (_stateLock) { _isPlayingTts = false; }
            }
        }

        // 先合成本地 WAV，再由统一混音器输出，避免 SAPI 绕过 TtsBus。
        ApplyVoice(voiceId);
        _synth.Rate = 0;
        _synth.Volume = 100;

        using var audio = new MemoryStream();
        _synth.SetOutputToWaveStream(audio);
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        void OnCompleted(object? sender, SpeakCompletedEventArgs args)
        {
            if (args.Cancelled)
            {
                tcs.TrySetCanceled();
            }
            else if (args.Error is not null)
            {
                tcs.TrySetException(new DomainRuleException(
                    DomainErrorCode.TTS_FAILED,
                    "播音失败，文字已保留。"));
            }
            else
            {
                tcs.TrySetResult();
            }
        }

        _synth.SpeakCompleted += OnCompleted;
        try
        {
            _synth.SpeakAsync(text);
            await tcs.Task.WaitAsync(token).ConfigureAwait(false);
        }
        finally
        {
            _synth.SpeakCompleted -= OnCompleted;
            _synth.SetOutputToNull();
        }

        token.ThrowIfCancellationRequested();
        audio.Position = 0;
        using var reader = new WaveFileReader(audio);
        await PlaySampleProviderThroughMixerAsync(reader.ToSampleProvider(), token, onPlaybackStarted).ConfigureAwait(false);
    }

    private async Task PlayMp3ThroughMixerAsync(byte[] mp3, CancellationToken token, Action? onPlaybackStarted)
    {
        if (!_mixer.HardwareOutputEnabled)
        {
            onPlaybackStarted?.Invoke();
            return;
        }

        using var stream = new MemoryStream(mp3, writable: false);
        using var reader = new Mp3FileReader(stream);
        await PlaySampleProviderThroughMixerAsync(reader.ToSampleProvider(), token, onPlaybackStarted).ConfigureAwait(false);
    }

    private async Task PlaySampleProviderThroughMixerAsync(
        NAudio.Wave.ISampleProvider source,
        CancellationToken token,
        Action? onPlaybackStarted)
    {
        if (!_mixer.HardwareOutputEnabled)
        {
            onPlaybackStarted?.Invoke();
            return;
        }

        var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var tracked = new CompletionSampleProvider(source, () => ended.TrySetResult());
        if (!_mixer.TryAddTts(tracked, out var lease))
        {
            return;
        }

        using (lease)
        {
            lock (_stateLock) { _isPlayingTts = true; }
            try
            {
                onPlaybackStarted?.Invoke();
                await ended.Task.WaitAsync(token).ConfigureAwait(false);
            }
            finally
            {
                lock (_stateLock) { _isPlayingTts = false; }
            }
        }
    }

    private void ApplyVoice(string? voiceId)
    {
        var sapiVoices = _synth.GetInstalledVoices()
            .Where(v => v.Enabled)
            .Select(v => v.VoiceInfo)
            .ToList();

        // 只有中文音色才进入选择链：本机若一个中文音色都没有，绝不能退到英文音色
        // 去念中文剧本（那会变成另一种「念错」）。
        var chineseVoices = sapiVoices
            .Where(v => v.Culture.TwoLetterISOLanguageName.Equals("zh", StringComparison.OrdinalIgnoreCase)
                        || v.Culture.Name.StartsWith("zh-", StringComparison.OrdinalIgnoreCase))
            .ToList();

        // 只有传入的名字属于本地 SAPI 声音时才直接使用；Edge-TTS 神经音色降级时自动选本地最优音色。
        // 匹配范围限定在中文音色里：settings.json 可以被手改，
        // 传进来一个英文音色名就会用英文音色念中文剧本。
        var matched = voiceId is not null ? chineseVoices.FirstOrDefault(v => v.Name == voiceId) : null;
        var chosen = matched?.Name
            ?? chineseVoices.FirstOrDefault(v => v.Name.Contains("Kangkang", StringComparison.OrdinalIgnoreCase))?.Name
            ?? chineseVoices.FirstOrDefault(v => v.Name.Contains("Yaoyao", StringComparison.OrdinalIgnoreCase))?.Name
            ?? chineseVoices.FirstOrDefault()?.Name;

        if (chosen is null)
        {
            throw new DomainRuleException(
                DomainErrorCode.TTS_UNAVAILABLE,
                "本机没有可用的中文声音，文字已保留。");
        }

        try
        {
            _synth.SelectVoice(chosen);
        }
        catch (ArgumentException)
        {
            // 声音被系统移除：退回默认可枚举的中文音色
            var fallback = chineseVoices.FirstOrDefault(v => v.Name != chosen)?.Name;
            if (fallback is null)
            {
                throw new DomainRuleException(
                    DomainErrorCode.TTS_UNAVAILABLE,
                    "本机没有可用的中文声音，文字已保留。");
            }

            try
            {
                _synth.SelectVoice(fallback);
            }
            catch
            {
                // 保持系统当前默认音色
            }
        }
    }

    public void HandleShowControlCue(ShowControlCue cue)
    {
        if (string.IsNullOrWhiteSpace(_dataRoot) || string.IsNullOrWhiteSpace(cue.Target))
        {
            return;
        }

        var path = ResolveCueAudioPath(cue.Target);
        if (path is null)
        {
            return;
        }

        AudioFileReader? reader = null;
        try
        {
            lock (_stateLock)
            {
                if (_disposed)
                {
                    return;
                }
            }

            reader = new AudioFileReader(path);
            if (cue.Kind == ShowControlCueKind.Bgm)
            {
                lock (_cueGate)
                {
                    if (_disposed || string.Equals(_currentBgmPath, path, StringComparison.OrdinalIgnoreCase))
                    {
                        reader.Dispose();
                        return;
                    }
                }

                if (!_mixer.TryAddBgm(new LoopingSampleProvider(reader), out var lease))
                {
                    reader.Dispose();
                    return;
                }

                lock (_cueGate)
                {
                    if (_disposed)
                    {
                        lease.Dispose();
                        reader.Dispose();
                        reader = null;
                        return;
                    }

                    if (string.Equals(_currentBgmPath, path, StringComparison.OrdinalIgnoreCase))
                    {
                        lease.Dispose();
                        reader.Dispose();
                        reader = null;
                        return;
                    }

                    _bgmLease?.Dispose();
                    _bgmReader?.Dispose();
                    _bgmLease = lease;
                    _bgmReader = reader;
                    _currentBgmPath = path;
                    reader = null;
                }

                return;
            }

            var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            if (!_mixer.TryAddSfx(new CompletionSampleProvider(reader, () => ended.TrySetResult()), out var sfxLease))
            {
                reader.Dispose();
                return;
            }

            var playback = new CueAudioPlayback(reader, sfxLease);
            reader = null;
            lock (_cueGate)
            {
                if (_disposed)
                {
                    playback.Dispose();
                    return;
                }

                _cuePlaybacks.Add(playback);
            }

            _ = ReleaseCuePlaybackAsync(playback, ended.Task);
        }
        catch (Exception ex)
        {
            reader?.Dispose();
            RunLog.Write("ShowControl", $"Cue 音频加载失败：{ex.GetType().Name}");
        }
    }

    public async Task PlayCueAsync(PhaseAudioCue cue, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(_dataRoot))
        {
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
        }

        var path = ResolveCueAudioPath(cue.RelativePath);
        if (path is null)
        {
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
        }

        if (string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase))
        {
            HandleShowControlCue(new ShowControlCue(ShowControlCueKind.Bgm, cue.RelativePath));
            return;
        }

        cancellationToken.ThrowIfCancellationRequested();
        AudioFileReader? reader = null;
        CueAudioPlayback? playback = null;
        try
        {
            reader = new AudioFileReader(path);
            var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            if (!_mixer.TryAddSfx(new CompletionSampleProvider(reader, () => ended.TrySetResult()), out var lease))
            {
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
            }

            var activePlayback = new CueAudioPlayback(reader, lease);
            playback = activePlayback;
            reader = null;
            lock (_cueGate)
            {
                if (_disposed)
                {
                    activePlayback.Dispose();
                    playback = null;
                    throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
                }

                _cuePlaybacks.Add(activePlayback);
            }

            using var registration = cancellationToken.Register(() => RemoveCuePlayback(activePlayback));
            await ended.Task.WaitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (DomainRuleException)
        {
            throw;
        }
        catch (Exception ex)
        {
            RunLog.Write("ShowControl", $"Cue 音频加载失败：{ex.GetType().Name}");
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频未能播放。");
        }
        finally
        {
            reader?.Dispose();
            if (playback is not null)
            {
                RemoveCuePlayback(playback);
            }
        }
    }

    private string? ResolveCueAudioPath(string target)
    {
        try
        {
            var audioRoot = Path.GetFullPath(Path.Combine(_dataRoot!, "audio"));
            var candidate = Path.GetFullPath(Path.Combine(audioRoot, target));
            var rootPrefix = audioRoot.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
            if (!candidate.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            if (File.Exists(candidate) && IsSupportedAudioFile(candidate))
            {
                return candidate;
            }

            if (Path.HasExtension(candidate))
            {
                return null;
            }

            foreach (var extension in new[] { ".wav", ".mp3" })
            {
                var withExtension = candidate + extension;
                if (File.Exists(withExtension))
                {
                    return withExtension;
                }
            }
        }
        catch (Exception)
        {
            return null;
        }

        return null;
    }

    private static bool IsSupportedAudioFile(string path) =>
        Path.GetExtension(path).Equals(".wav", StringComparison.OrdinalIgnoreCase)
        || Path.GetExtension(path).Equals(".mp3", StringComparison.OrdinalIgnoreCase);

    private async Task ReleaseCuePlaybackAsync(CueAudioPlayback playback, Task ended)
    {
        await ended.ConfigureAwait(false);
        lock (_cueGate)
        {
            if (_cuePlaybacks.Remove(playback))
            {
                playback.Dispose();
            }
        }
    }

    private void RemoveCuePlayback(CueAudioPlayback playback)
    {
        lock (_cueGate)
        {
            if (_cuePlaybacks.Remove(playback))
            {
                playback.Dispose();
            }
        }
    }

    private void DisposeCueAudio()
    {
        lock (_cueGate)
        {
            _bgmLease?.Dispose();
            _bgmLease = null;
            _bgmReader?.Dispose();
            _bgmReader = null;
            _currentBgmPath = null;
            foreach (var playback in _cuePlaybacks)
            {
                playback.Dispose();
            }

            _cuePlaybacks.Clear();
        }
    }

    private sealed class CueAudioPlayback(AudioFileReader reader, IDisposable lease) : IDisposable
    {
        private AudioFileReader? _reader = reader;
        private IDisposable? _lease = lease;

        public void Dispose()
        {
            Interlocked.Exchange(ref _lease, null)?.Dispose();
            Interlocked.Exchange(ref _reader, null)?.Dispose();
        }
    }

    private sealed class CompletionSampleProvider(NAudio.Wave.ISampleProvider source, Action onEnded)
        : NAudio.Wave.ISampleProvider
    {
        private int _ended;

        public WaveFormat WaveFormat => source.WaveFormat;

        public int Read(Span<float> buffer)
        {
            var samplesRead = source.Read(buffer);
            if ((samplesRead == 0 || samplesRead < buffer.Length) && Interlocked.Exchange(ref _ended, 1) == 0)
            {
                onEnded();
            }

            return samplesRead;
        }
    }

    private sealed class LoopingSampleProvider(AudioFileReader source) : NAudio.Wave.ISampleProvider
    {
        public WaveFormat WaveFormat => source.WaveFormat;

        public int Read(Span<float> buffer)
        {
            var samplesRead = source.Read(buffer);
            if (samplesRead == buffer.Length || source.Length == 0)
            {
                return samplesRead;
            }

            var totalRead = samplesRead;
            while (totalRead < buffer.Length)
            {
                source.Position = 0;
                var additional = source.Read(buffer[totalRead..]);
                if (additional == 0)
                {
                    break;
                }

                totalRead += additional;
            }

            return totalRead;
        }
    }

    // 同步调用方可能在 WPF Dispatcher 上，播放结束回调也可能需要该线程。
    // 关闭入口并启动同一个异步取消、停止及清理任务，不在这里等待。
    // 需要完整收尾的调用方必须 await DisposeAsync（生产退出走 StopTtsAsync）。
    public void Dispose()
    {
        var shutdown = DisposeAsync().AsTask();
        _ = shutdown.ContinueWith(task =>
            RunLog.Write("TTS", "释放失败：" + task.Exception!.GetBaseException().GetType().Name),
            CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
    }

    public ValueTask DisposeAsync()
    {
        lock (_stateLock)
        {
            if (_disposeTask is not null) return new ValueTask(_disposeTask);
            _disposed = true; // 先关闭入口，再在后台等待所有已登记任务。
            var streams = _streams.ToArray();
            var plays = _plays.ToArray();
            _disposeTask = Task.Run(() => ShutdownAsync(streams, plays));
            return new ValueTask(_disposeTask);
        }
    }

    private async Task ShutdownAsync(TtsStreamSession[] streams, Task[] plays)
    {
        await _shutdown.CancelAsync().ConfigureAwait(false);
        lock (_stateLock)
        {
            _isPlayingEdge = false;
            _isPlayingTts = false;
            ClearSpeechPauseLocked();
            _speechEpoch.Cancel();
            _currentCts.Cancel();
            _pcmTurn?.Stop();
            _edge.Stop();
            _synth.SpeakAsyncCancelAll();
        }
        await Task.WhenAll(streams.Select(stream => stream.DisposeAsync().AsTask())).ConfigureAwait(false);
        await Task.WhenAll(plays).ConfigureAwait(false);
        DisposeCueAudio();
        // 所有消费者和预合成任务已退出，才释放原生资源及同步原语。
        lock (_stateLock)
        {
            _currentCts.Dispose();
            _speechEpoch.Dispose();
            _shutdown.Dispose();
            if (_kokoro?.IsValueCreated == true) _kokoro.Value.Dispose();
            lock (_cloudGate)
            {
                foreach (var synth in _cloudSynths.Values)
                {
                    synth.Dispose();
                }

                _cloudSynths.Clear();
            }
            (_synthesizer as IDisposable)?.Dispose();
            _synth.Dispose();
            _queueLock.Dispose();
        }
    }
}
