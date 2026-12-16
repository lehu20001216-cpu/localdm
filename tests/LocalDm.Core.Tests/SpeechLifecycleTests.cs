using System.Collections.Concurrent;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;

namespace LocalDm.Tests;

/// <summary>
/// T016：串行播放、取消队列、重播不生成状态事件。
/// 使用可观察的假 TTS；真实扬声器验证属于 US1 实机证据。
/// </summary>
public sealed class SpeechLifecycleTests
{
    [Fact]
    public async Task Two_speak_calls_are_serialized_never_overlapping()
    {
        var tts = new RecordingTts();
        var gateway = new ImmediateGateway("合成主持文字");
        var director = new HostDirector(gateway, tts);

        var first = director.SpeakPublicAsync("m", "合成输入一", null, TestContext.Current.CancellationToken);
        var second = director.SpeakPublicAsync("m", "合成输入二", null, TestContext.Current.CancellationToken);
        await Task.WhenAll(first, second);

        Assert.Equal(1, tts.MaxConcurrent);
        Assert.Equal(2, tts.Played.Count);
    }

    [Fact]
    public async Task Stop_cancels_queue_without_committing_any_state()
    {
        var tts = new RecordingTts { BlockUntilCancelled = true };
        var gateway = new ImmediateGateway("合成主持文字");
        var director = new HostDirector(gateway, tts);

        var running = director.SpeakPublicAsync("m", "合成输入", null, TestContext.Current.CancellationToken);
        await tts.Started.Task.WaitAsync(TestContext.Current.CancellationToken);
        director.Stop();

        var result = await running;

        Assert.Equal(SpeechState.Cancelled, result.State);
        Assert.Null(result.Item);
        Assert.Equal(0, gateway.Commits);
        Assert.Equal(1, tts.StopCount);
    }

    [Fact]
    public async Task Late_reply_after_cancel_is_dropped_not_spoken()
    {
        var tts = new RecordingTts();
        var gate = new GatedGateway();
        var director = new HostDirector(gate, tts);

        var running = director.SpeakPublicAsync("m", "合成输入", null, TestContext.Current.CancellationToken);
        director.Stop();
        gate.Release("晚到的合成文字");

        var result = await running;

        Assert.True(result.Late);
        Assert.Empty(tts.Played);
        Assert.Equal(SpeechState.Cancelled, result.State);
    }

    [Fact]
    public async Task Replay_only_plays_saved_text_without_model_or_events()
    {
        var tts = new RecordingTts();
        var gateway = new ImmediateGateway("已保存的合成口播");
        var director = new HostDirector(gateway, tts);

        await director.SpeakPublicAsync("m", "合成输入", null, TestContext.Current.CancellationToken);
        var callsAfterSpeak = gateway.Calls;

        var replay = await director.ReplayAsync(null, TestContext.Current.CancellationToken);

        Assert.NotNull(replay.Item);
        Assert.Equal("已保存的合成口播", replay.Item!.SafeText);
        Assert.Equal(callsAfterSpeak, gateway.Calls);
        Assert.Equal(2, tts.Played.Count);
        Assert.Equal(0, gateway.Commits);
    }

    [Fact]
    public async Task Tts_unavailable_keeps_text_and_reports_error()
    {
        var tts = new RecordingTts { FailureCode = DomainErrorCode.TTS_UNAVAILABLE };
        var director = new HostDirector(new ImmediateGateway("合成主持文字"), tts);

        var result = await director.SpeakPublicAsync("m", "合成输入", null, TestContext.Current.CancellationToken);

        Assert.Equal(SpeechState.Error, result.State);
        Assert.Contains("文字已保留", result.PublicReason!, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GenerateOnly_new_request_after_stop_does_not_dispose_old_cts_or_let_late_catch_overwrite_state()
    {
        var tts = new RecordingTts();
        var gate = new SequentialGateGateway();
        var director = new HostDirector(gate, tts);

        var first = director.GenerateOnlyAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "第一句" }],
            TestContext.Current.CancellationToken);
        await gate.FirstStarted.Task.WaitAsync(TestContext.Current.CancellationToken);

        director.Stop();
        var second = director.GenerateOnlyAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "第二句" }],
            TestContext.Current.CancellationToken);
        await gate.SecondStarted.Task.WaitAsync(TestContext.Current.CancellationToken);

        // 旧请求在已停止且新请求已发起后抛出取消/错误：不应抛 ObjectDisposedException，也不应把 State 覆盖为 Cancelled/Error
        gate.FailFirst(new OperationCanceledException());
        var firstResult = await first;

        Assert.True(firstResult.Late);
        Assert.Equal(SpeechState.GeneratingText, director.State);

        gate.CompleteSecond("第二句回复");
        var secondResult = await second;
        Assert.False(secondResult.Late);
        Assert.Equal("第二句回复", secondResult.Text);
    }

    [Fact]
    public async Task SpeakApproved_uses_live_requests_and_stop_sets_cancelled_not_error()
    {
        var tts = new RecordingTts { BlockUntilCancelled = true };
        var director = new HostDirector(new ImmediateGateway("unused"), tts);

        var running = director.SpeakApprovedAsync("已核对的口播", null, TestContext.Current.CancellationToken);
        await tts.Started.Task.WaitAsync(TestContext.Current.CancellationToken);

        director.Stop();
        var result = await running;

        Assert.Equal(SpeechState.Cancelled, result.State);
        Assert.Equal(SpeechState.Cancelled, director.State);
        Assert.Null(result.Item);
    }

    [Fact]
    public async Task Stream_uses_low_reasoning_effort_while_generate_only_keeps_default()
    {
        var tts = new RecordingTts();
        var capture = new EffortCapturingGateway();
        var director = new HostDirector(capture, tts);

        await director.StreamGenerateAndSpeakAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "测试流式" }],
            autoRead: false,
            voiceId: null,
            onAccumulatedText: null,
            TestContext.Current.CancellationToken);
        Assert.Equal("low", capture.LastStreamEffort);

        await director.GenerateOnlyAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "测试整理" }],
            TestContext.Current.CancellationToken);
        Assert.Null(capture.LastCompleteEffort);
    }

    [Fact]
    public async Task StreamGenerateAndSpeak_tts_cancellation_resets_state_to_cancelled_without_clobbering_newer_request()
    {
        var ct = TestContext.Current.CancellationToken;

        // 1. OperationCanceledException during streaming TTS resets State from Speaking -> Cancelled
        var cancelStream = new ControllableTtsStream();
        var director = new HostDirector(new EffortCapturingGateway(), new StreamingControlTts(cancelStream));
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);

        var run = director.StreamGenerateAndSpeakAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "流式播音取消" }],
            autoRead: true,
            voiceId: null,
            onAccumulatedText: null,
            cancellationToken: cts.Token);
        await cancelStream.CompleteEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.Equal(SpeechState.Speaking, director.State);

        cts.Cancel();
        cancelStream.FailComplete(new OperationCanceledException(cts.Token));
        var result = await run;
        Assert.False(result.Spoken);
        Assert.Equal(SpeechState.Cancelled, director.State);

        // 2. DomainErrorCode.REQUEST_CANCELLED during streaming TTS resets State -> Cancelled
        var domainCancelStream = new ControllableTtsStream();
        var director2 = new HostDirector(new EffortCapturingGateway(), new StreamingControlTts(domainCancelStream));
        var run2 = director2.StreamGenerateAndSpeakAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "领域取消" }],
            autoRead: true,
            voiceId: null,
            onAccumulatedText: null,
            cancellationToken: ct);
        await domainCancelStream.CompleteEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        domainCancelStream.FailComplete(new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "已停止播音。"));
        var result2 = await run2;
        Assert.False(result2.Spoken);
        Assert.Equal(SpeechState.Cancelled, director2.State);

        // 3. Superseded streaming TTS cancellation must NOT clobber a newer active request's State
        var supersededStream = new ControllableTtsStream();
        var gate = new SequentialGateGateway();
        var director3 = new HostDirector(new StreamThenGateGateway(gate), new StreamingControlTts(supersededStream));
        var first = director3.StreamGenerateAndSpeakAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "旧流式请求" }],
            autoRead: true,
            voiceId: null,
            onAccumulatedText: null,
            cancellationToken: ct);
        await supersededStream.CompleteEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        var second = director3.GenerateOnlyAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "新请求" }],
            ct);
        await gate.FirstStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.Equal(SpeechState.GeneratingText, director3.State);

        supersededStream.FailComplete(new OperationCanceledException());
        await first;
        Assert.Equal(SpeechState.GeneratingText, director3.State);

        gate.CompleteFirst("新请求完成");
        var secondResult = await second;
        Assert.False(secondResult.Late);
        Assert.Equal("新请求完成", secondResult.Text);
    }

    [Fact]
    public async Task ReplayAsync_and_ReplayItemAsync_cancellation_reset_state_and_do_not_clobber_newer_request()
    {
        var ct = TestContext.Current.CancellationToken;
        var item = new SpeechItem
        {
            SpeechId = "sp-1",
            RequestId = "req-1",
            GenerationId = "gen-1",
            SafeText = "重播测试文本",
        };

        // 1. ReplayAsync OperationCanceledException -> Cancelled
        var tts1 = new RecordingTts { BlockUntilCancelled = true };
        var director1 = new HostDirector(new ImmediateGateway("保存的文本"), new RecordingTts());
        await director1.SpeakPublicAsync("m", "输入", null, ct);

        var replayTts = new ControllableReplayTts();
        var director = new HostDirector(new ImmediateGateway("保存的文本"), replayTts);
        await director.SpeakPublicAsync("m", "输入", null, ct);
        replayTts.BlockNextReplay();

        using var cts1 = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var replayTask = director.ReplayAsync(null, cts1.Token);
        await replayTts.ReplayEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.Equal(SpeechState.Speaking, director.State);
        cts1.Cancel();
        replayTts.FailReplay(new OperationCanceledException(cts1.Token));
        var replayResult = await replayTask;
        Assert.Null(replayResult.Item);
        Assert.Equal(SpeechState.Cancelled, replayResult.State);
        Assert.Equal(SpeechState.Cancelled, director.State);

        // 2. ReplayAsync DomainErrorCode.REQUEST_CANCELLED -> Cancelled (not Error)
        replayTts.BlockNextReplay();
        var replayDomainTask = director.ReplayAsync(null, ct);
        await replayTts.ReplayEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        replayTts.FailReplay(new DomainRuleException(DomainErrorCode.REQUEST_CANCELLED, "重播已取消。"));
        var replayDomainResult = await replayDomainTask;
        Assert.Null(replayDomainResult.Item);
        Assert.Equal(SpeechState.Cancelled, replayDomainResult.State);
        Assert.Equal(SpeechState.Cancelled, director.State);

        // 3. ReplayItemAsync OperationCanceledException & REQUEST_CANCELLED -> Cancelled
        replayTts.BlockNextReplay();
        using var cts2 = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var itemTask = director.ReplayItemAsync(item, null, cts2.Token);
        await replayTts.ReplayEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.Equal(SpeechState.Speaking, director.State);
        cts2.Cancel();
        replayTts.FailReplay(new OperationCanceledException(cts2.Token));
        var itemResult = await itemTask;
        Assert.Null(itemResult.Item);
        Assert.Equal(SpeechState.Cancelled, itemResult.State);
        Assert.Equal(SpeechState.Cancelled, director.State);

        // 4. Superseded ReplayItemAsync must not clobber a newer active request's State
        var gate = new SequentialGateGateway();
        var replayTts2 = new ControllableReplayTts();
        var directorSuperseded = new HostDirector(gate, replayTts2);
        replayTts2.BlockNextReplay();
        var oldReplay = directorSuperseded.ReplayItemAsync(item, null, ct);
        await replayTts2.ReplayEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        var newerGen = directorSuperseded.GenerateOnlyAsync(
            "m",
            [new MagpieMessage { Role = "user", Content = "新请求" }],
            ct);
        await gate.FirstStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        Assert.Equal(SpeechState.GeneratingText, directorSuperseded.State);

        replayTts2.FailReplay(new OperationCanceledException());
        var oldReplayResult = await oldReplay;
        Assert.True(oldReplayResult.Late);
        Assert.Equal(SpeechState.GeneratingText, directorSuperseded.State);

        gate.CompleteFirst("完成");
        var newerResult = await newerGen;
        Assert.False(newerResult.Late);
        Assert.Equal("完成", newerResult.Text);
    }

    private sealed class StreamThenGateGateway(SequentialGateGateway inner) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            inner.ListModelsAsync(cancellationToken);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            inner.CompleteAsync(request, cancellationToken);

        public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            inner.CompleteWithUsageAsync(request, cancellationToken);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            yield return new MagpieStreamChunk("测试流式播音。");
            await Task.CompletedTask;
        }
    }

    private sealed class ControllableTtsStream : ITtsStreamSession
    {
        private readonly TaskCompletionSource _completeTcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource CompleteEntered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool Silent => false;

        public Task EnqueueSentenceAsync(string rawText, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task EnqueueSentenceAsync(string text, string? voiceId, CancellationToken cancellationToken, Action? onPlaybackStarted = null, bool explicitVoiceCue = false) =>
            Task.CompletedTask;

        public Task CompleteAsync(CancellationToken cancellationToken)
        {
            CompleteEntered.TrySetResult();
            return _completeTcs.Task;
        }

        public void FailComplete(Exception ex) => _completeTcs.TrySetException(ex);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class StreamingControlTts(ITtsStreamSession stream) : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "合成音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public ITtsStreamSession BeginStream(string? defaultVoiceId, LocalDm.Core.Diagnostics.TurnTimingRecorder? timing = null) => stream;
        public void Stop() { }
    }

    private sealed class ControllableReplayTts : ITtsService
    {
        private TaskCompletionSource? _replayTcs;
        public TaskCompletionSource ReplayEntered { get; private set; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "合成音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;

        public void BlockNextReplay()
        {
            ReplayEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _replayTcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        }

        public void FailReplay(Exception ex) => _replayTcs?.TrySetException(ex);

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            if (_replayTcs is null)
            {
                return Task.CompletedTask;
            }

            ReplayEntered.TrySetResult();
            return _replayTcs.Task;
        }

        public void Stop() { }
    }

    private sealed class EffortCapturingGateway : IMagpieGateway
    {
        public string? LastStreamEffort { get; private set; }
        public string? LastCompleteEffort { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["m"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");

        public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            LastCompleteEffort = request.ReasoningEffort;
            return Task.FromResult(new MagpieCompletion("ok", null));
        }

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            LastStreamEffort = request.ReasoningEffort;
            yield return new MagpieStreamChunk("ok");
            await Task.CompletedTask;
        }
    }

    private sealed class SequentialGateGateway : IMagpieGateway
    {
        private int _calls;
        private readonly TaskCompletionSource<MagpieCompletion> _first = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource<MagpieCompletion> _second = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource FirstStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource SecondStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void FailFirst(Exception ex) => _first.TrySetException(ex);
        public void CompleteFirst(string text) => _first.TrySetResult(new MagpieCompletion(text, null));
        public void CompleteSecond(string text) => _second.TrySetResult(new MagpieCompletion(text, null));

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["m"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            var call = Interlocked.Increment(ref _calls);
            if (call == 1)
            {
                FirstStarted.TrySetResult();
                return _first.Task;
            }

            SecondStarted.TrySetResult();
            return _second.Task;
        }
    }

    private sealed class ImmediateGateway : IMagpieGateway
    {
        private readonly string _reply;

        public ImmediateGateway(string reply) => _reply = reply;

        public int Calls { get; private set; }

        /// <summary>模型永远没有状态写权限：这里能「提交」的次数必须保持 0。</summary>
        public int Commits { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["m"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Calls++;
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(_reply);
        }
    }

    private sealed class GatedGateway : IMagpieGateway
    {
        private readonly TaskCompletionSource<string> _gate =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Release(string text) => _gate.TrySetResult(text);

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["m"]);

        public async Task<string> CompleteAsync(
            MagpieCompletionRequest request,
            CancellationToken cancellationToken)
        {
            // 故意忽略 token：模拟上游在取消之后仍然返回结果
            return await _gate.Task;
        }
    }

    private sealed class RecordingTts : ITtsService
    {
        private readonly SemaphoreSlim _playLock = new(1, 1);
        private int _concurrent;

        public ConcurrentQueue<SpeechItem> PlayedItems { get; } = new();

        public IReadOnlyList<SpeechItem> Played => PlayedItems.ToArray();

        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public bool BlockUntilCancelled { get; init; }

        public DomainErrorCode? FailureCode { get; init; }

        public int StopCount { get; private set; }

        public int MaxConcurrent { get; private set; }

        public bool IsSpeaking { get; private set; }

        public IReadOnlyList<TtsVoice> GetChineseVoices() =>
            [new TtsVoice { Name = "合成音色", Culture = "zh-CN" }];

        public async Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            await PlayCoreAsync(item, cancellationToken);
        }

        public async Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            await PlayCoreAsync(item, cancellationToken);
        }

        private async Task PlayCoreAsync(SpeechItem item, CancellationToken cancellationToken)
        {
            await _playLock.WaitAsync(cancellationToken);
            try
            {
                var now = Interlocked.Increment(ref _concurrent);
                MaxConcurrent = Math.Max(MaxConcurrent, now);
                IsSpeaking = true;
                Started.TrySetResult();
                if (FailureCode is { } code)
                {
                    throw new DomainRuleException(code, "本机没有可用的中文声音，文字已保留。");
                }

                if (BlockUntilCancelled)
                {
                    await Task.Delay(Timeout.Infinite, cancellationToken);
                }

                PlayedItems.Enqueue(item);
            }
            finally
            {
                IsSpeaking = false;
                Interlocked.Decrement(ref _concurrent);
                _playLock.Release();
            }
        }

        public void Stop()
        {
            StopCount++;
        }
    }
}
