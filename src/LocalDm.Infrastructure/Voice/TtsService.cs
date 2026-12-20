using System.Runtime.Versioning;
using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// 云端双向流与本地语音：单队列、同一时刻最多一段播音。
/// Stop 取消当前与待播项；Replay 只复用已保存 safeText，不请求模型、不写状态。
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class TtsService : ITtsService, IShowControlCueConsumer, IShowControlCuePlayer, IBackgroundMusicControl, IDisposable, IAsyncDisposable
{
    private readonly SemaphoreSlim _queueLock = new(1, 1);
    private readonly object _stateLock = new();
    private readonly AudioMixerHost _mixer;
    public AudioMixerHost Mixer => _mixer;
    private readonly string? _dataRoot;
    private readonly Func<string, string?, CancellationToken, Action?, Task>? _localSpeechPlayer;
    private readonly object _cueGate = new();
    private readonly HashSet<CueAudioPlayback> _cuePlaybacks = [];
    private readonly HashSet<BgmPlayback> _fadingBgms = [];
    private BgmPlayback? _activeBgm;
    private string? _currentBgmPath;
    private volatile bool _localFailure;
    private float _speed = 1f;
    public bool ListeningFeedback { get => _mixer.ListeningFeedback; set => _mixer.ListeningFeedback = value; }
    public float Speed
    {
        get => Volatile.Read(ref _speed);
        set
        {
            if (float.IsNaN(value) || float.IsInfinity(value)) return;
            Volatile.Write(ref _speed, Math.Clamp(value, 0.8f, 1.5f));
        }
    }
    public bool HasOfflineVoice => _kokoro is not null && !_localFailure;
    public bool SupportsCaptionFallback => !HasOfflineVoice && _localSpeechPlayer is null;
    private string Fallback => SupportsCaptionFallback ? "静音并高亮字幕" : "改用本地语音";
    private bool HasVoice(string? id) => HasOfflineVoice || _localSpeechPlayer is not null || CloudFor(id) is not null;
    private DashScopeCosyVoiceSynthesizer? CloudFor(string? id)
    {
        if (DashScopeVoiceCatalog.TryGetVoiceName(id, out var name)) return TryGetCloudSynthesizer(name);
        return null;
    }
    private bool _isPlayingTts;
    private bool _isSpeechPaused;
    private TaskCompletionSource? _speechResumeSignal;
    private CancellationTokenSource _speechEpoch = new();
    private Lazy<KokoroPcmSynthesizer>? _kokoro;
    private const string KokoroVoice = "local-kokoro";
    private readonly object _cloudGate = new();
    private readonly Dictionary<string, DashScopeCosyVoiceSynthesizer> _cloudSynths = new(StringComparer.OrdinalIgnoreCase);
    private DashScopeCosyVoiceOptions? _cloudOptions;
    private string? _cloudApiKey;
    private Func<IDashScopeTransport>? _cloudTransportFactory;
    private string? _cloudFailure;
    private string _cloudDisabledNote = "未配置阿里云百炼密钥";
    private volatile bool _disposed;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly HashSet<TtsStreamSession> _streams = [];
    private readonly HashSet<Task> _plays = [];
    private Task? _disposeTask;

    public TtsService() : this(null, AudioMixerHost.Instance) { }
    public TtsService(string dataRoot) : this(dataRoot, AudioMixerHost.Instance) { }
    public TtsService(string? dataRoot, AudioMixerHost mixer,
        Func<string, string?, CancellationToken, Action?, Task>? localSpeechPlayer = null)
    {
        _mixer = mixer;
        _dataRoot = dataRoot;
        _localSpeechPlayer = localSpeechPlayer;
        if (!string.IsNullOrWhiteSpace(dataRoot)) ConfigureKokoro(dataRoot);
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
                    ? "未配置阿里云百炼密钥"
                    : $"云端音色配置不完整（{invalid}）";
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
                    return $"云端音色暂不可用（{_cloudFailure}），{Fallback}。";
                }

                return _cloudOptions is null ? $"{_cloudDisabledNote}，{Fallback}。" : null;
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

    /// <summary>按音色复用合成器；失败后返回 null，调用方降级到本机。</summary>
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
    internal void MarkCloudVoiceFailed(Exception ex, DashScopeCosyVoiceSynthesizer? source = null)
    {
        var reason = ex is DashScopeTtsException cloud ? cloud.PublicReason : "云端语音连接失败";
        lock (_cloudGate)
        {
            if (source is not null && !_cloudSynths.ContainsValue(source)) return;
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
            if (HasOfflineVoice) list.Add(new TtsVoice { Name = KokoroVoice, Culture = "zh-CN" });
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
        !_disposed && (_isPlayingTts);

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

    void IBackgroundMusicControl.Stop()
    {
        BgmPlayback? fading;
        lock (_cueGate)
        {
            fading = DetachActiveBgmForFadeOutLocked();
            _currentBgmPath = null;
            _mixer.IsBgmPaused = false;
        }

        StartBgmFadeOut(fading);
    }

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
            if (stream.Silent) throw new DomainRuleException(DomainErrorCode.TTS_FAILED, "语音暂不可用，已改为高亮字幕。");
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
            ClearSpeechPauseLocked();
            _speechEpoch.Cancel();
            _speechEpoch.Dispose();
            _speechEpoch = new CancellationTokenSource();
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
        public bool Silent { get; private set; }
        private sealed record Part(string Text, string? Voice, string? Style, Action? Start);
        private readonly Channel<Part> _queue = Channel.CreateBounded<Part>(new BoundedChannelOptions(8)
        {
            SingleReader = true,
            FullMode = BoundedChannelFullMode.Wait,
        });
        private readonly CancellationTokenSource _sessionCts;
        private readonly Task _consumerTask;
        private int _chunkIndex;
        private bool _completed;
        private readonly object _lifecycleGate = new();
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
            // Acquire in BeginStream order. A later empty stream must never
            // overtake an earlier request just because a worker ran first.
            var slot = owner._queueLock.WaitAsync(_sessionCts.Token);
            _consumerTask = Task.Run(() => ConsumeAsync(slot));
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
                var (spoken, style) = TtsSpokenText.Split(rawText);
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

                    var part = new Part(chunk, voiceId, style,
                        isFirstSentenceChunk ? onPlaybackStarted : null);
                    isFirstSentenceChunk = false;
                    try { await _queue.Writer.WriteAsync(part, write.Token).ConfigureAwait(false); }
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

        private async Task ConsumeAsync(Task slot)
        {
            var token = _sessionCts.Token;
            await slot.ConfigureAwait(false);
            AudioMixerHost.ListeningCue? cue = null;
            IDisposable? ducking = null;
            DashScopeCosyVoiceSynthesizer.Duplex? wire = null;
            DashScopeCosyVoiceSynthesizer? engine = null;
            MixerPcmSink? sink = null;
            using var stopImmediately = token.Register(() => Volatile.Read(ref sink)?.Stop());
            var pending = new System.Collections.Concurrent.ConcurrentQueue<Part>();
            var firstOfSentence = true;
            void Starting(Action? callback)
            {
                token.ThrowIfCancellationRequested();
                cue?.Fade();
                ducking ??= _owner._mixer.BeginTtsPlayback();
                _timing.MarkFirstPlayStart();
                callback?.Invoke();
            }
            void Audio(float[] samples)
            {
                token.ThrowIfCancellationRequested();
                if (firstOfSentence && pending.TryPeek(out var part))
                {
                    firstOfSentence = false;
                    Starting(part.Start);
                }
                sink!.Write(samples, token);
            }
            void Boundary()
            {
                if (!firstOfSentence) pending.TryDequeue(out _);
                firstOfSentence = true;
            }
            async Task Local(Part part)
            {
                token.ThrowIfCancellationRequested();
                await _owner.WaitIfSpeechPausedAsync(token).ConfigureAwait(false);
                if (_owner._localSpeechPlayer is { } local)
                {
                    await local(part.Text, part.Voice, token, () => Starting(part.Start)).ConfigureAwait(false);
                    return;
                }
                if (!_owner._localFailure && _owner._kokoro is not null)
                {
                    try
                    {
                        var synth = _owner._kokoro.Value;
                        using var turn = new StreamingPcmTurn(synth, new MixerPcmSink(_owner._mixer, synth.SampleRate));
                        using var stopOffline = token.Register(turn.Stop);
                        await turn.PlaySentenceAsync(part.Text, _owner.Speed, token, () =>
                        {
                            _timing.MarkPcmFrame();
                            Starting(part.Start);
                        }).ConfigureAwait(false);
                        await turn.DrainAsync(token).ConfigureAwait(false);
                        return;
                    }
                    catch (Exception) when (!token.IsCancellationRequested) { _owner._localFailure = true; }
                }
                cue?.Fade();
                Silent = true;
                part.Start?.Invoke();
            }
            async Task CloseAsync(bool failed)
            {
                if (wire is null) return;
                var active = wire;
                wire = null;
                try
                {
                    if (!failed) await active.FinishAsync().ConfigureAwait(false);
                }
                catch (Exception) when (!token.IsCancellationRequested) { failed = true; }
                finally
                {
                    await active.DisposeAsync().ConfigureAwait(false);
                    if (sink is not null)
                    {
                        try { if (!token.IsCancellationRequested) await sink.DrainAsync(token).ConfigureAwait(false); }
                        finally { sink.Dispose(); sink = null; }
                    }
                }
                if (failed)
                {
                    token.ThrowIfCancellationRequested();
                    _owner.MarkCloudVoiceFailed(new DashScopeTtsException("本轮合成中断"), engine);
                    // Never replay delivered audio; when the current sentence was
                    // truncated, keep the full highlighted transcript instead.
                    if (!firstOfSentence) { pending.TryDequeue(out _); Silent = true; }
                    while (pending.TryDequeue(out var part)) await Local(part).ConfigureAwait(false);
                }
                pending.Clear();
                firstOfSentence = true;
                engine = null;
            }
            void Warm(DashScopeCosyVoiceSynthesizer? selected)
            {
                if (selected is null) return;
                try
                {
                    engine = selected;
                    wire = selected.OpenDuplex(_timing, token);
                }
                catch (Exception) when (!token.IsCancellationRequested)
                {
                    _owner.MarkCloudVoiceFailed(new DashScopeTtsException("云端连接失败"), selected);
                    engine = null;
                }
            }
            try
            {
                token.ThrowIfCancellationRequested();
                if (!_ownsTiming && _owner.HasVoice(_voiceId)) cue = _owner._mixer.AwaitFirstFrame(token);
                Warm(_owner.CloudFor(_voiceId));
                while (true)
                {
                    var next = _queue.Reader.WaitToReadAsync(token).AsTask();
                    if (wire?.Receive is { } read && await Task.WhenAny(next, read).ConfigureAwait(false) == read)
                        await CloseAsync(true).ConfigureAwait(false);
                    if (!await next.ConfigureAwait(false)) break;
                    if (!_queue.Reader.TryRead(out var part)) continue;
                    token.ThrowIfCancellationRequested();
                    lock (_owner._stateLock) _owner._isPlayingTts = true;
                    await _owner.WaitIfSpeechPausedAsync(token).ConfigureAwait(false);
                    var selected = _owner.CloudFor(part.Voice);
                    var currentSpeed = _owner.Speed;
                    if (wire is not null && (!ReferenceEquals(engine, selected) || !wire.AcceptsStyle(part.Style) || !wire.AcceptsSpeed(currentSpeed)))
                    {
                        await CloseAsync(false).ConfigureAwait(false);
                        selected = _owner.CloudFor(part.Voice);
                    }
                    if (wire is null) Warm(selected);
                    if (wire is null) { await Local(part).ConfigureAwait(false); continue; }
                    pending.Enqueue(part);
                    try
                    {
                        sink ??= new MixerPcmSink(_owner._mixer, selected!.SampleRate);
                        await wire.AppendAsync(part.Text, part.Style, currentSpeed, Audio, Boundary).ConfigureAwait(false);
                    }
                    catch (Exception) when (!token.IsCancellationRequested)
                    {
                        await CloseAsync(true).ConfigureAwait(false);
                    }
                }
                await CloseAsync(false).ConfigureAwait(false);
            }
            catch (Exception) when (token.IsCancellationRequested) { throw new OperationCanceledException(token); }
            catch (Exception ex) when (ex is not DomainRuleException)
            {
                throw new DomainRuleException(DomainErrorCode.TTS_FAILED, "播音失败，文字已保留。");
            }
            finally
            {
                try { if (wire is not null) await wire.DisposeAsync().ConfigureAwait(false); }
                finally
                {
                    cue?.Dispose();
                    sink?.Dispose();
                    ducking?.Dispose();
                    _queue.Writer.TryComplete();
                    lock (_owner._stateLock)
                    {
                        _owner._isPlayingTts = false;
                        _owner.ClearSpeechPauseLocked();
                    }
                    _owner._queueLock.Release();
                }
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
            _sessionCts.Dispose();
            lock (_owner._stateLock) _owner._streams.Remove(this);
        }
    }

    public void HandleShowControlCue(ShowControlCue cue)
    {
        if (string.IsNullOrWhiteSpace(_dataRoot))
        {
            return;
        }

        if (cue.Kind == ShowControlCueKind.Bgm)
        {
            HandleBgmCue(cue);
            return;
        }

        if (string.IsNullOrWhiteSpace(cue.Target))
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

    private void HandleBgmCue(ShowControlCue cue)
    {
        var rawTargets = cue.PlaylistTargets is { Count: > 0 } list
            ? list
            : !string.IsNullOrWhiteSpace(cue.Target) ? [cue.Target] : [];
        var resolvedPaths = new List<string>(rawTargets.Count);
        foreach (var target in rawTargets)
        {
            var resolved = ResolveCueAudioPath(target);
            if (resolved is not null)
            {
                resolvedPaths.Add(resolved);
            }
        }

        if (resolvedPaths.Count == 0)
        {
            return;
        }

        var playlistKey = string.Join("|", resolvedPaths);
        PlaylistLoopingSampleProvider? provider = null;
        try
        {
            lock (_stateLock)
            {
                if (_disposed)
                {
                    return;
                }
            }

            lock (_cueGate)
            {
                if (_disposed || string.Equals(_currentBgmPath, playlistKey, StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }
            }

            provider = new PlaylistLoopingSampleProvider(resolvedPaths);
            BgmPlayback? pendingPlayback = null;
            var fadeProvider = new LinearFadeSampleProvider(
                provider,
                fadeOutMilliseconds: LinearFadeSampleProvider.DefaultFadeOutMilliseconds,
                fadeInMilliseconds: LinearFadeSampleProvider.DefaultFadeInMilliseconds,
                onFadeOutCompleted: () =>
                {
                    if (pendingPlayback is { } finished)
                    {
                        ThreadPool.QueueUserWorkItem(static state =>
                        {
                            var (owner, playback) = ((TtsService, BgmPlayback))state!;
                            owner.CompleteFadingBgm(playback);
                        }, (this, finished));
                    }
                });
            if (!_mixer.TryAddBgm(fadeProvider, out var lease))
            {
                provider.Dispose();
                return;
            }

            var nextPlayback = new BgmPlayback(fadeProvider, lease, provider);
            pendingPlayback = nextPlayback;
            provider = null;

            BgmPlayback? previousPlayback = null;
            lock (_cueGate)
            {
                if (_disposed || string.Equals(_currentBgmPath, playlistKey, StringComparison.OrdinalIgnoreCase))
                {
                    nextPlayback.Dispose();
                    return;
                }

                previousPlayback = DetachActiveBgmForFadeOutLocked();
                _activeBgm = nextPlayback;
                _currentBgmPath = playlistKey;
            }

            StartBgmFadeOut(previousPlayback);
        }
        catch (Exception ex)
        {
            provider?.Dispose();
            RunLog.Write("ShowControl", $"BGM 音频加载失败：{ex.GetType().Name}");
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

    private BgmPlayback? DetachActiveBgmForFadeOutLocked()
    {
        var previous = _activeBgm;
        _activeBgm = null;
        if (previous is not null)
        {
            _fadingBgms.Add(previous);
        }

        return previous;
    }

    private void StartBgmFadeOut(BgmPlayback? playback)
    {
        if (playback is null)
        {
            return;
        }

        if (_disposed)
        {
            CompleteFadingBgm(playback);
            return;
        }

        playback.FadeProvider.BeginFadeOut();
        // 兜底释放：若混音器暂停、静音或无硬件输出拉取采样，确保淡出窗口后仍能回收旧句柄。
        _ = Task.Delay(LinearFadeSampleProvider.DefaultFadeOutMilliseconds + 200)
            .ContinueWith(
                static (_, state) =>
                {
                    var (owner, target) = ((TtsService, BgmPlayback))state!;
                    owner.CompleteFadingBgm(target);
                },
                (this, playback),
                CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
    }

    private void CompleteFadingBgm(BgmPlayback playback)
    {
        lock (_cueGate)
        {
            _fadingBgms.Remove(playback);
        }

        playback.Dispose();
    }

    private void DisposeCueAudio()
    {
        BgmPlayback? active;
        BgmPlayback[] fading;
        CueAudioPlayback[] cuePlaybacks;
        lock (_cueGate)
        {
            active = _activeBgm;
            _activeBgm = null;
            fading = [.. _fadingBgms];
            _fadingBgms.Clear();
            _currentBgmPath = null;
            cuePlaybacks = [.. _cuePlaybacks];
            _cuePlaybacks.Clear();
        }

        active?.Dispose();
        foreach (var item in fading)
        {
            item.Dispose();
        }

        foreach (var playback in cuePlaybacks)
        {
            playback.Dispose();
        }
    }

    private sealed class BgmPlayback(LinearFadeSampleProvider fadeProvider, IDisposable lease, IDisposable source) : IDisposable
    {
        private IDisposable? _lease = lease;
        private IDisposable? _source = source;

        public LinearFadeSampleProvider FadeProvider { get; } = fadeProvider;

        public void Dispose()
        {
            Interlocked.Exchange(ref _lease, null)?.Dispose();
            Interlocked.Exchange(ref _source, null)?.Dispose();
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

    private sealed class PlaylistLoopingSampleProvider : NAudio.Wave.ISampleProvider, IDisposable
    {
        private readonly IReadOnlyList<string> _paths;
        private readonly object _gate = new();
        private AudioFileReader? _currentReader;
        private NAudio.Wave.ISampleProvider? _current;
        private int _index;
        private bool _disposed;

        public PlaylistLoopingSampleProvider(IReadOnlyList<string> paths)
        {
            _paths = paths;
            _currentReader = new AudioFileReader(paths[0]);
            _current = _currentReader;
            WaveFormat = _currentReader.WaveFormat;
        }

        public WaveFormat WaveFormat { get; }

        public int Read(Span<float> buffer)
        {
            lock (_gate)
            {
                if (_disposed || _current is null || _currentReader is null)
                {
                    return 0;
                }

                var totalRead = 0;
                var attempts = 0;
                while (totalRead < buffer.Length && attempts <= _paths.Count)
                {
                    var read = _current.Read(buffer[totalRead..]);
                    totalRead += read;
                    if (totalRead >= buffer.Length)
                    {
                        break;
                    }

                    attempts++;
                    if (_paths.Count == 1)
                    {
                        if (_currentReader.Length == 0)
                        {
                            break;
                        }

                        _currentReader.Position = 0;
                        continue;
                    }

                    _index = (_index + 1) % _paths.Count;
                    AudioFileReader? nextReader = null;
                    try
                    {
                        nextReader = new AudioFileReader(_paths[_index]);
                        var adapted = AdaptToWaveFormat(nextReader, WaveFormat);
                        _currentReader.Dispose();
                        _currentReader = nextReader;
                        _current = adapted;
                    }
                    catch (Exception)
                    {
                        nextReader?.Dispose();
                        break;
                    }
                }

                return totalRead;
            }
        }

        private static NAudio.Wave.ISampleProvider AdaptToWaveFormat(
            NAudio.Wave.ISampleProvider source,
            WaveFormat targetFormat)
        {
            var provider = source;
            if (provider.WaveFormat.Channels != targetFormat.Channels)
            {
                if (provider.WaveFormat.Channels == 1 && targetFormat.Channels == 2)
                {
                    provider = new MonoToStereoSampleProvider(provider);
                }
                else if (provider.WaveFormat.Channels == 2 && targetFormat.Channels == 1)
                {
                    provider = new StereoToMonoSampleProvider(provider);
                }
                else
                {
                    provider = new MultiplexingSampleProvider([provider], targetFormat.Channels);
                }
            }

            if (provider.WaveFormat.SampleRate != targetFormat.SampleRate)
            {
                provider = new WdlResamplingSampleProvider(provider, targetFormat.SampleRate);
            }

            return provider;
        }

        public void Dispose()
        {
            lock (_gate)
            {
                if (_disposed)
                {
                    return;
                }

                _disposed = true;
                _currentReader?.Dispose();
                _currentReader = null;
                _current = null;
            }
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
            _isPlayingTts = false;
            ClearSpeechPauseLocked();
            _speechEpoch.Cancel();
        }
        await Task.WhenAll(streams.Select(stream => stream.DisposeAsync().AsTask())).ConfigureAwait(false);
        await Task.WhenAll(plays).ConfigureAwait(false);
        DisposeCueAudio();
        // 所有消费者和预合成任务已退出，才释放原生资源及同步原语。
        lock (_stateLock)
        {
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
            _queueLock.Dispose();
        }
    }
}
