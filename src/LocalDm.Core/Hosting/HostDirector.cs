using System.Collections.Concurrent;
using System.Text;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;

namespace LocalDm.Core.Hosting;

/// <summary>
/// 主持台统一入口：串联合成公开输入 → 模型文本 → TTS。
/// requestId 失效后丢弃晚到结果；同一时刻最多一段播音；Stop 同时取消 HTTP 与 TTS 队列。
/// </summary>
public sealed class HostDirector
{
    private readonly IMagpieGateway _gateway;
    private readonly ITtsService _tts;
    private readonly IShowControlBus? _showControlBus;
    private readonly ConcurrentDictionary<string, byte> _liveRequests = new(StringComparer.Ordinal);
    private readonly object _stateLock = new();
    private CancellationTokenSource? _requestCts;
    private SpeechState _state = SpeechState.Idle;

    public HostDirector(IMagpieGateway gateway, ITtsService tts, IShowControlBus? showControlBus = null)
    {
        _gateway = gateway;
        _tts = tts;
        _showControlBus = showControlBus;
    }

    public SpeechState State
    {
        get
        {
            lock (_stateLock)
            {
                return _state;
            }
        }
    }

    /// <summary>最近一次成功诵读的公开文字；重播只使用它。</summary>
    public SpeechItem? LastItem { get; private set; }

    /// <summary>
    /// 最近一次成功生成的 token 用量。失败或取消时保持上一次的值。
    /// 主持台据此判断上下文占用，不再靠猜字数。
    /// </summary>
    public MagpieUsage? LastUsage { get; private set; }

    /// <summary>一次请求的完整结果。Late 表示被取消后晚到、必须丢弃。</summary>
    public sealed record HostTurnResult(SpeechItem? Item, SpeechState State, string? PublicReason, bool Late);

    /// <summary>
    /// 只请求模型措辞，不播音。调用方先拿到文字，经公开政策核对后再决定播什么。
    /// </summary>
    public async Task<(string? Text, string? PublicReason, bool Late)> GenerateOnlyAsync(
        string modelId,
        IReadOnlyList<MagpieMessage> messages,
        CancellationToken cancellationToken = default,
        string? modelProvider = null, string? reasoningEffort = null)
    {
        var (context, linked) = StartRequest(cancellationToken, SpeechState.GeneratingText);

        try
        {
            var completion = await _gateway.CompleteWithUsageAsync(
                new MagpieCompletionRequest { ModelId = modelId, ModelProvider = modelProvider, ReasoningEffort = reasoningEffort, Messages = messages },
                linked.Token);

            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return (null, "已取消，晚到的回复不会显示。", true);
                }

                // 用量只在真的拿到文字时更新：失败或取消不改动上一次的读数。
                LastUsage = completion.Usage;
            }

        return (completion.Content, null, false);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return (null, wasLive ? ex.PublicReason : "已取消，晚到的回复不会显示。", !wasLive);
        }
        catch (DomainRuleException ex)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            return (null, wasLive ? ex.PublicReason : "已取消，晚到的回复不会显示。", !wasLive);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return (null, wasLive ? "已取消。" : "已取消，晚到的回复不会显示。", !wasLive);
        }
        finally
        {
            FinishRequest(context.RequestId, linked);
        }
    }

    /// <summary>生成平板私聊回复，不读取或改变公屏忙碌、朗读和播音状态。</summary>
    public Task<MagpieCompletion> GenerateWhisperOnlyAsync(
        string modelId,
        IReadOnlyList<MagpieMessage> messages,
        CancellationToken cancellationToken = default,
        string? modelProvider = null,
        string? reasoningEffort = null) =>
        _gateway.CompleteWithUsageAsync(
            new MagpieCompletionRequest
            {
                ModelId = modelId,
                ModelProvider = modelProvider,
                ReasoningEffort = reasoningEffort ?? "low",
                Messages = messages,
            },
            cancellationToken);

    /// <summary>流式生成平板私聊回复，按块回调累计原始文本；不读取或改变公屏忙碌、朗读和播音状态。</summary>
    public async Task<MagpieCompletion> StreamWhisperOnlyAsync(
        string modelId,
        IReadOnlyList<MagpieMessage> messages,
        Action<string>? onAccumulatedText,
        CancellationToken cancellationToken = default,
        string? modelProvider = null,
        string? reasoningEffort = null)
    {
        var full = new StringBuilder();
        MagpieUsage? usage = null;
        await foreach (var chunk in _gateway.StreamAsync(
            new MagpieCompletionRequest
            {
                ModelId = modelId,
                ModelProvider = modelProvider,
                ReasoningEffort = reasoningEffort ?? "low",
                Messages = messages,
                Stream = true,
            },
            cancellationToken).ConfigureAwait(false))
        {
            if (chunk.Usage is not null)
            {
                usage = chunk.Usage;
            }

            if (string.IsNullOrEmpty(chunk.Delta))
            {
                continue;
            }

            full.Append(chunk.Delta);
            onAccumulatedText?.Invoke(full.ToString());
        }

        return new MagpieCompletion(full.ToString(), usage);
    }

    /// <summary>
    /// 主动控场的后台预判：只调用模型并返回草稿，不占用常规请求状态、取消源或 token 用量。
    /// </summary>
    public Task<MagpieCompletion> GenerateProactiveAsync(
        string modelId,
        IReadOnlyList<MagpieMessage> messages,
        CancellationToken cancellationToken,
        string? modelProvider = null,
        string? reasoningEffort = null) =>
        _gateway.CompleteWithUsageAsync(
            new MagpieCompletionRequest
            {
                ModelId = modelId,
                ModelProvider = modelProvider,
                ReasoningEffort = reasoningEffort,
                Messages = messages,
            },
            cancellationToken);

    public sealed record HostStreamResult(
        string? FullText,
        string? PublicReason,
        bool Late,
        bool Spoken,
        string? SpeechFailureReason);

    /// <summary>
    /// 流式生成并可选边收句边在本轮语音流中顺序播音。
    /// 首行「〔提议：...〕」标签由 <see cref="StreamingSentenceSplitter"/> 扣留到换行后剥离，不进语音。
    /// </summary>
    public async Task<HostStreamResult> StreamGenerateAndSpeakAsync(
        string modelId,
        IReadOnlyList<MagpieMessage> messages,
        bool autoRead,
        string? voiceId,
        Action<string>? onAccumulatedText,
        CancellationToken cancellationToken = default,
        string? modelProvider = null, string? reasoningEffort = null,
        Action<SentencePlaybackProgress>? onSentencePlaybackStarted = null,
        Func<string, Task>? onTextCompleted = null, long asrEnd = 0)
    {
        var timing = new TurnTimingRecorder();
        timing.MarkAsrEnd(asrEnd);
        var status = "error";
        var (context, linked) = StartRequest(cancellationToken, SpeechState.GeneratingText);
        ITtsStreamSession? ttsStream = autoRead ? _tts.BeginStream(voiceId, timing) : null;
        var splitter = new StreamingSentenceSplitter(_showControlBus, voiceId, liveSpeech: autoRead);
        var sentenceIndex = 0;
        var full = new StringBuilder();
        MagpieUsage? usage = null;

        try
        {
            await foreach (var chunk in _gateway.StreamAsync(
                new MagpieCompletionRequest
                {
                    ModelId = modelId,
                    ModelProvider = modelProvider,
                    ReasoningEffort = reasoningEffort ?? "low",
                    Messages = messages,
                    Stream = true,
                    Timing = timing,
                },
                linked.Token))
            {
                if (!IsLive(context.RequestId, linked))
                {
                    status = "late";
                    return new HostStreamResult(null, "已取消，晚到的回复不会显示。", Late: true, Spoken: false, null);
                }

                if (chunk.Usage is not null)
                {
                    usage = chunk.Usage;
                }

                if (string.IsNullOrEmpty(chunk.Delta))
                {
                    continue;
                }

                if (timing.FirstDeltaMs < 0)
                {
                    timing.MarkDelta("director");
                }

                full.Append(chunk.Delta);
                onAccumulatedText?.Invoke(full.ToString());

                var sentences = splitter.PushSentences(chunk.Delta);
                if (ttsStream is not null)
                {
                    foreach (var sentence in sentences)
                    {
                        timing.MarkFirstSentence(sentence.Text.Length, duringStream: true);
                        var progress = new SentencePlaybackProgress(sentenceIndex++, sentence.Text, sentence.StartOffset);
                        await ttsStream.EnqueueSentenceAsync(
                            sentence.Text,
                            sentence.VoiceId,
                            linked.Token,
                            () => onSentencePlaybackStarted?.Invoke(progress),
                            sentence.IsExplicitVoiceCue);
                    }
                }
            }

            timing.MarkGenDone();
            var text = full.ToString().Trim();
            if (string.IsNullOrWhiteSpace(text))
            {
                TrySetStateIfLive(context.RequestId, SpeechState.Error);
                status = "empty";
                return new HostStreamResult(null, "模型返回了空内容。", Late: false, Spoken: false, null);
            }

            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    status = "late";
                    return new HostStreamResult(null, "已取消，晚到的回复不会显示。", Late: true, Spoken: false, null);
                }

                if (usage is not null)
                {
                    LastUsage = usage;
                }
            }

            var trailingSentences = splitter.FlushSentences();
            // Commit the completed reply before waiting for playback. A follow-up may
            // interrupt audio, but must not cancel or duplicate the completed text.
            if (onTextCompleted is not null)
            {
                await onTextCompleted(text);
                linked.Token.ThrowIfCancellationRequested();
            }
            if (ttsStream is null)
            {
                TrySetStateIfLive(context.RequestId, SpeechState.Idle);
                timing.MarkAllDone();
                status = "ok";
                return new HostStreamResult(text, null, Late: false, Spoken: false, null);
            }

            string? speechError = null;
            var spoken = false;
            try
            {
                TrySetStateIfLive(context.RequestId, SpeechState.Speaking);
                foreach (var tail in trailingSentences)
                {
                    timing.MarkFirstSentence(tail.Text.Length, duringStream: false);
                    var progress = new SentencePlaybackProgress(sentenceIndex++, tail.Text, tail.StartOffset);
                    await ttsStream.EnqueueSentenceAsync(
                        tail.Text,
                        tail.VoiceId,
                        linked.Token,
                        () => onSentencePlaybackStarted?.Invoke(progress),
                        tail.IsExplicitVoiceCue);
                }

                await ttsStream.CompleteAsync(linked.Token);
                timing.MarkAllDone();
                spoken = !ttsStream.Silent;
                if (!spoken) speechError = "语音暂不可用，已改为高亮字幕。";
                status = "ok";
                lock (_stateLock)
                {
                    if (IsLiveLocked(context.RequestId, linked))
                    {
                        LastItem = new SpeechItem
                        {
                            SpeechId = Guid.NewGuid().ToString("N"),
                            RequestId = context.RequestId,
                            SafeText = text,
                            GenerationId = context.GenerationId,
                        };
                        _state = SpeechState.Idle;
                    }
                }
            }
            catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
            {
                TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
                status = "tts_cancelled";
                return new HostStreamResult(text, ex.PublicReason, Late: false, Spoken: false, ex.PublicReason);
            }
            catch (OperationCanceledException)
            {
                TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
                status = "tts_cancelled";
                return new HostStreamResult(text, "已停止播音。", Late: false, Spoken: false, "已停止播音。");
            }
            catch (DomainRuleException ex)
            {
                speechError = ex.PublicReason;
                TrySetStateIfLive(context.RequestId, SpeechState.Error);
                status = "tts_error";
            }

            return new HostStreamResult(text, null, Late: false, Spoken: spoken, speechError);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            status = wasLive ? "cancelled" : "late";
            return new HostStreamResult(null, wasLive ? ex.PublicReason : "已取消，晚到的回复不会显示。", Late: !wasLive, Spoken: false, null);
        }
        catch (DomainRuleException ex)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            status = wasLive ? "error" : "late";
            return new HostStreamResult(null, wasLive ? ex.PublicReason : "已取消，晚到的回复不会显示。", Late: !wasLive, Spoken: false, null);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            status = wasLive ? "cancelled" : "late";
            return new HostStreamResult(null, wasLive ? "已取消。" : "已取消，晚到的回复不会显示。", Late: !wasLive, Spoken: false, null);
        }
        finally
        {
            if (ttsStream is not null)
            {
                await ttsStream.DisposeAsync();
            }

            RunLog.Write("TurnLatency", timing.FormatSummary(status, autoRead));
            FinishRequest(context.RequestId, linked);
        }
    }

    private bool IsLive(string requestId, CancellationTokenSource linked)
    {
        lock (_stateLock)
        {
            return IsLiveLocked(requestId, linked);
        }
    }

    /// <summary>只把已通过公开核对的文字排入播音，不再请求模型。</summary>
    public async Task<HostTurnResult> SpeakApprovedAsync(
        string safeText,
        string? voiceId,
        CancellationToken cancellationToken = default)
    {
        var (context, linked) = StartRequest(cancellationToken, SpeechState.Speaking);
        var item = new SpeechItem
        {
            SpeechId = Guid.NewGuid().ToString("N"),
            RequestId = context.RequestId,
            SafeText = safeText,
            GenerationId = context.GenerationId,
        };

        try
        {
            await _tts.SpeakAsync(item, voiceId, linked.Token);
            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return new HostTurnResult(null, SpeechState.Cancelled, "已取消播音。", Late: true);
                }

                LastItem = item;
                _state = SpeechState.Idle;
            }

            return new HostTurnResult(item, SpeechState.Idle, null, Late: false);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (DomainRuleException ex)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            return new HostTurnResult(null, wasLive ? SpeechState.Error : SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, "已取消。", Late: !wasLive);
        }
        finally
        {
            FinishRequest(context.RequestId, linked);
        }
    }

    /// <summary>
    /// 用合成公开输入发起一次主持请求。
    /// </summary>
    public async Task<HostTurnResult> SpeakPublicAsync(
        string modelId,
        string publicInput,
        string? voiceId,
        CancellationToken cancellationToken = default)
    {
        var (context, linked) = StartRequest(cancellationToken, SpeechState.GeneratingText);

        try
        {
            var text = await _gateway.CompleteAsync(
                new MagpieCompletionRequest
                {
                    ModelId = modelId,
                    ReasoningEffort = "low",
                    Messages =
                    [
                        new MagpieMessage
                        {
                            Role = "system",
                            Content = "你是桌面剧本杀的主持人。只依据给出的公开内容作答，用中文，两句话以内。",
                        },
                        new MagpieMessage { Role = "user", Content = publicInput },
                    ],
                },
                linked.Token);

            var item = new SpeechItem
            {
                SpeechId = Guid.NewGuid().ToString("N"),
                RequestId = context.RequestId,
                SafeText = text,
                GenerationId = context.GenerationId,
            };

            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return new HostTurnResult(null, SpeechState.Cancelled, "已取消，晚到的回复不会显示。", Late: true);
                }

                _state = SpeechState.Speaking;
            }

            var playing = _tts.SpeakAsync(item, voiceId, linked.Token);
            await playing;

            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return new HostTurnResult(null, SpeechState.Cancelled, "已取消播音。", Late: true);
                }

                LastItem = item;
                _state = SpeechState.Idle;
            }

            return new HostTurnResult(item, SpeechState.Idle, null, Late: false);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (DomainRuleException ex)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            return new HostTurnResult(null, wasLive ? SpeechState.Error : SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, "已取消。", Late: !wasLive);
        }
        finally
        {
            FinishRequest(context.RequestId, linked);
        }
    }

    /// <summary>
    /// 停止：取消当前 HTTP token、使 requestId 失效、取消 TTS 队列。
    /// 不承诺上游停止计费或计算。
    /// </summary>
    public void Stop()
    {
        CancellationTokenSource? toCancel;
        lock (_stateLock)
        {
            toCancel = _requestCts;
            _requestCts = null;
            _liveRequests.Clear();
            _tts.Stop();
            _state = SpeechState.Cancelled;
        }

        try
        {
            toCancel?.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>
    /// 重播：只播放已保存的公开口播，不请求模型、不写状态、不生成事件。
    /// </summary>
    public async Task<HostTurnResult> ReplayAsync(string? voiceId, CancellationToken cancellationToken = default)
    {
        var item = LastItem;
        if (item is null)
        {
            return new HostTurnResult(null, State, "还没有可重播的口播。", Late: false);
        }

        var (context, linked) = StartRequest(cancellationToken, SpeechState.Speaking);
        try
        {
            await _tts.ReplayAsync(item, voiceId, linked.Token);
            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return new HostTurnResult(null, SpeechState.Cancelled, "已取消播音。", Late: true);
                }

                _state = SpeechState.Idle;
            }

            return new HostTurnResult(item, SpeechState.Idle, null, Late: false);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (DomainRuleException ex)
        {
            // 没有真的念出来就不算成功：Item 归 null，调用方据此显示失败而不是「已重播」。
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            return new HostTurnResult(null, wasLive ? SpeechState.Error : SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, "已取消。", Late: !wasLive);
        }
        finally
        {
            FinishRequest(context.RequestId, linked);
        }
    }

    /// <summary>直接朗读已确认的固定原文；不请求模型，也不改写文字。</summary>
    public async Task<HostTurnResult> SpeakVerbatimAsync(
        string text,
        string? voiceId,
        CancellationToken cancellationToken = default)
    {
        var item = new SpeechItem
        {
            SpeechId = Guid.NewGuid().ToString("N"),
            RequestId = "verbatim-" + Guid.NewGuid().ToString("N"),
            GenerationId = "verbatim-" + Guid.NewGuid().ToString("N"),
            SafeText = text,
        };

        SetState(SpeechState.Speaking);
        try
        {
            await _tts.SpeakAsync(item, voiceId, cancellationToken);
            LastItem = item;
            SetState(SpeechState.Idle);
            return new HostTurnResult(item, SpeechState.Idle, null, Late: false);
        }
        catch (DomainRuleException ex)
        {
            var cancelled = ex.Code == DomainErrorCode.REQUEST_CANCELLED;
            SetState(cancelled ? SpeechState.Cancelled : SpeechState.Error);
            return new HostTurnResult(null, State, ex.PublicReason, Late: false);
        }
        catch (OperationCanceledException)
        {
            SetState(SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, "已取消。", Late: false);
        }
    }

    /// <summary>
    /// 重播某一条已生成的主持回复：只播放它保存下来的文字。
    /// 不再请求模型、不再提交任何状态，也不改动「最近一次口播」指针。
    ///
    /// 失败时返回 Item = null：调用方按「拿到 Item 才算念成功」判定，
    /// 否则界面会在没有声音的情况下报告「已重播」。
    /// </summary>
    public async Task<HostTurnResult> ReplayItemAsync(
        SpeechItem item,
        string? voiceId,
        CancellationToken cancellationToken = default)
    {
        item.Validate();
        var (context, linked) = StartRequest(cancellationToken, SpeechState.Speaking);
        try
        {
            await _tts.ReplayAsync(item, voiceId, linked.Token);
            lock (_stateLock)
            {
                if (!IsLiveLocked(context.RequestId, linked))
                {
                    return new HostTurnResult(null, SpeechState.Cancelled, "已取消播音。", Late: true);
                }

                _state = SpeechState.Idle;
            }

            return new HostTurnResult(item, SpeechState.Idle, null, Late: false);
        }
        catch (DomainRuleException ex) when (ex.Code == DomainErrorCode.REQUEST_CANCELLED)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (DomainRuleException ex)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Error);
            return new HostTurnResult(null, wasLive ? SpeechState.Error : SpeechState.Cancelled, ex.PublicReason, Late: !wasLive);
        }
        catch (OperationCanceledException)
        {
            var wasLive = TrySetStateIfLive(context.RequestId, SpeechState.Cancelled);
            return new HostTurnResult(null, SpeechState.Cancelled, "已取消。", Late: !wasLive);
        }
        finally
        {
            FinishRequest(context.RequestId, linked);
        }
    }

    /// <summary>恢复后播音状态一律为 Idle，不补做任何未确认操作。</summary>
    public void ResetToIdle()
    {
        lock (_stateLock)
        {
            _state = SpeechState.Idle;
        }
    }

    private (SpeechRequestContext Context, CancellationTokenSource Linked) StartRequest(
        CancellationToken cancellationToken,
        SpeechState initialState)
    {
        CancellationTokenSource? previous;
        CancellationTokenSource linked;
        SpeechRequestContext context;
        lock (_stateLock)
        {
            previous = _requestCts;
            _liveRequests.Clear();
            linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            _requestCts = linked;
            context = SpeechRequestContext.Create(sessionRevision: 0);
            _liveRequests[context.RequestId] = 0;
            _state = initialState;
        }

        try
        {
            previous?.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }

        return (context, linked);
    }

    private void FinishRequest(string requestId, CancellationTokenSource linked)
    {
        _liveRequests.TryRemove(requestId, out _);
        lock (_stateLock)
        {
            if (ReferenceEquals(_requestCts, linked))
            {
                _requestCts = null;
            }
        }

        linked.Dispose();
    }

    private bool IsLiveLocked(string requestId, CancellationTokenSource cts) =>
        !cts.IsCancellationRequested && _liveRequests.ContainsKey(requestId);

    private bool TrySetStateIfLive(string requestId, SpeechState state)
    {
        lock (_stateLock)
        {
            if (!_liveRequests.ContainsKey(requestId))
            {
                return false;
            }

            _state = state;
            return true;
        }
    }

    private void SetState(SpeechState state)
    {
        lock (_stateLock)
        {
            _state = state;
        }
    }
}
