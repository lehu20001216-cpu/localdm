using System.Runtime.Versioning;
using System.Speech.Synthesis;
using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Infrastructure.Voice;

/// <summary>
/// Windows System.Speech 实现：单队列、同一时刻最多一段播音。
/// Stop 取消当前与待播项；Replay 只复用已保存 safeText，不请求模型、不写状态。
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class TtsService : ITtsService, IDisposable, IAsyncDisposable
{
    private readonly SpeechSynthesizer _synth = new();
    private readonly SemaphoreSlim _queueLock = new(1, 1);
    private readonly object _stateLock = new();
    private readonly IEdgeTtsEngine _edge;
    private readonly IEdgeTtsSynthesizer _synthesizer;
    private readonly NaudioMp3Player _mp3Player = new();
    private CancellationTokenSource _currentCts = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken.None);
    private bool _isPlayingEdge;
    private CancellationTokenSource _speechEpoch = new();
    private readonly Lazy<KokoroPcmSynthesizer>? _kokoro;
    private StreamingPcmTurn? _pcmTurn;
    private const string KokoroVoice = "local-kokoro";
    private bool _disposed;
    private readonly CancellationTokenSource _shutdown = new();
    private readonly HashSet<TtsStreamSession> _streams = [];
    private readonly HashSet<Task> _plays = [];
    private Task? _disposeTask;

    public TtsService() : this(new SystemEdgeTtsEngine(), new EdgeTtsWorker())
    {
    }

    public TtsService(string dataRoot) : this()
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
            _kokoro = new(() => new KokoroPcmSynthesizer(model, voices, tokens, espeak, dictionary, lexicon, 0));
    }

    /// <summary>可注入 Edge 引擎：降级路径的测试不依赖宿主机是否装了 python。</summary>
    public TtsService(IEdgeTtsEngine edge) : this(edge, new EdgeTtsWorker())
    {
    }

    public TtsService(IEdgeTtsEngine edge, IEdgeTtsSynthesizer synthesizer)
    {
        _edge = edge;
        _synthesizer = synthesizer;
    }

    public IReadOnlyList<TtsVoice> GetChineseVoices()
    {
        lock (_stateLock)
        {
        ObjectDisposedException.ThrowIf(_disposed, this);
        var list = new List<TtsVoice>();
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
                return !_disposed && (_synth.State == SynthesizerState.Speaking || _isPlayingEdge || _pcmTurn is not null);
            }
        }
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
            if (voiceId != KokoroVoice || _kokoro is null)
            {
                await PlayAsync(item, voiceId, linked.Token).ConfigureAwait(false);
                return;
            }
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
            _speechEpoch.Cancel();
            _speechEpoch.Dispose();
            _speechEpoch = new CancellationTokenSource();
            _currentCts.Cancel();
            _pcmTurn?.Stop();
            _mp3Player.Stop();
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
        private readonly Channel<(string Text, string? VoiceId, Task<byte[]?> SynthTask, Action? OnPlaybackStarted)> _queue =
            Channel.CreateBounded<(string, string?, Task<byte[]?>, Action?)>(new BoundedChannelOptions(3)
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
            EnqueueSentenceAsync(rawText, _voiceId, cancellationToken);

        public async Task EnqueueSentenceAsync(
            string rawText,
            string? voiceId,
            CancellationToken cancellationToken,
            Action? onPlaybackStarted = null)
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
                    isFirstSentenceChunk = false;
                    try { await _queue.Writer.WriteAsync((chunk, voiceId, synthTask, sentenceStart), write.Token).ConfigureAwait(false); }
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
            var edgeAllowed = (voiceId is null || voiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase))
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
                    _owner._mp3Player.Stop();
                    _owner._edge.Stop();
                    _owner._synth.SpeakAsyncCancelAll();
                }

                void OnPlaybackStarted(Action? sentenceCallback)
                {
                    duckingLease ??= AudioMixerHost.Instance.BeginTtsPlayback();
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

                var edgeStickyFailed = false;
                await foreach (var (chunk, voiceId, synthTask, sentenceCallback) in _queue.Reader.ReadAllAsync(linked.Token).ConfigureAwait(false))
                {
                    linked.Token.ThrowIfCancellationRequested();
                    if (voiceId == KokoroVoice && _owner._kokoro is not null)
                    {
                        if (pcmTurn is null)
                        {
                            linked.Token.ThrowIfCancellationRequested();
                            var synth = _owner._kokoro.Value;
                            linked.Token.ThrowIfCancellationRequested();
                            pcmTurn = new StreamingPcmTurn(synth, new WaveOutPcmSink(synth.SampleRate));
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
                    byte[]? mp3 = null;
                    if (!edgeStickyFailed)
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

                    if (mp3 is { Length: > 0 } && !edgeStickyFailed)
                    {
                        try
                        {
                            lock (_owner._stateLock) { _owner._isPlayingEdge = true; }
                            await _owner._mp3Player.PlayAsync(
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
                            edgeStickyFailed = true;
                        }
                        finally
                        {
                            lock (_owner._stateLock) { _owner._isPlayingEdge = false; }
                        }
                    }
                    else
                    {
                        edgeStickyFailed = true;
                    }

                    linked.Token.ThrowIfCancellationRequested();
                    await _owner.SpeakLocalAsync(
                        chunk,
                        voiceId,
                        linked.Token,
                        () => OnPlaybackStarted(sentenceCallback)).ConfigureAwait(false);
                }

                await DrainPcmTurnAsync().ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                lock (_owner._stateLock)
                {
                    _owner._mp3Player.Stop();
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

    private async Task PlayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
    {
        // 入口已经登记在 _plays；等待队列时也受关闭令牌控制。
        await _queueLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        using var duckingLease = AudioMixerHost.Instance.BeginTtsPlayback();
        try
        {
            CancellationTokenSource linked;
            lock (_stateLock)
            {
                _currentCts.Dispose();
                _currentCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                linked = _currentCts;
                _isPlayingEdge = false;
                _edge.Stop();
                _synth.SpeakAsyncCancelAll();
            }

            try
            {
                // 如果未特别锁定本地声音，优先尝试 Edge-TTS 微软神经语音（默认 zh-CN-YunxiNeural 沉稳男声）
                var targetEdgeVoice = voiceId is not null && voiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase)
                    ? voiceId
                    : "zh-CN-YunxiNeural";
                var edgeAllowed = (voiceId is null || voiceId.StartsWith("zh-CN-", StringComparison.OrdinalIgnoreCase))
                    && _edge.IsAvailable();

                var spoken = TtsSpokenText.Normalize(item.SafeText);
                foreach (var chunk in SpeechChunks.Split(spoken))
                {
                    linked.Token.ThrowIfCancellationRequested();

                    var usedEdge = false;
                    if (edgeAllowed)
                    {
                        try
                        {
                            lock (_stateLock) { _isPlayingEdge = true; }
                            usedEdge = await _edge.TrySpeakAsync(chunk, targetEdgeVoice, linked.Token).ConfigureAwait(false);
                        }
                        catch (OperationCanceledException)
                        {
                            throw;
                        }
                        catch
                        {
                            // Edge 侧不可用（缺依赖、网络失败、进程起不来）：降级到本地 SAPI。
                            // 这里不把异常抛给界面：公共屏上不该出现 python 或路径细节。
                            LocalDm.Core.Diagnostics.RunLog.Write("Tts", "Edge-TTS 不可用，降级到 Windows 本地语音。");
                            usedEdge = false;
                        }
                        finally
                        {
                            lock (_stateLock) { _isPlayingEdge = false; }
                        }
                    }

                    if (!usedEdge)
                    {
                        // 一段失败后剩下的都用本地语音：来回换声更难听，也省得每段再等一次超时。
                        edgeAllowed = false;
                        // 降级前先确认没有被取消：Stop() 杀掉 Edge 进程后，TrySpeakAsync 可能以
                        // 非 0 退出码正常返回 false（没观察到取消），直接降级会把刚被主持人
                        // 停掉的文本又用本地语音念一遍。
                        linked.Token.ThrowIfCancellationRequested();
                        await SpeakLocalAsync(chunk, voiceId, linked.Token).ConfigureAwait(false);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                lock (_stateLock)
                {
                    _edge.Stop();
                    _synth.SpeakAsyncCancelAll();
                }
                // 取消不改变 session；调用方负责丢弃晚到结果
                throw new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "已停止播音。");
            }
        }
        finally
        {
            _queueLock.Release();
        }
    }

    private async Task SpeakLocalAsync(string text, string? voiceId, CancellationToken token, Action? onPlaybackStarted = null)
    {
        // 降级使用 Windows System.Speech (默认 Microsoft Kangkang 沉稳男声)
        ApplyVoice(voiceId);
        _synth.Rate = 0;
        _synth.Volume = 100;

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
            onPlaybackStarted?.Invoke();
            await tcs.Task.WaitAsync(token).ConfigureAwait(false);
        }
        finally
        {
            _synth.SpeakCompleted -= OnCompleted;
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
            _speechEpoch.Cancel();
            _currentCts.Cancel();
            _pcmTurn?.Stop();
            _mp3Player.Stop();
            _edge.Stop();
            _synth.SpeakAsyncCancelAll();
        }
        await Task.WhenAll(streams.Select(stream => stream.DisposeAsync().AsTask())).ConfigureAwait(false);
        await Task.WhenAll(plays).ConfigureAwait(false);
        // 所有消费者和预合成任务已退出，才释放原生资源及同步原语。
        lock (_stateLock)
        {
            _currentCts.Dispose();
            _speechEpoch.Dispose();
            _shutdown.Dispose();
            if (_kokoro?.IsValueCreated == true) _kokoro.Value.Dispose();
            (_synthesizer as IDisposable)?.Dispose();
            _mp3Player.Dispose();
            _synth.Dispose();
            _queueLock.Dispose();
        }
    }
}
