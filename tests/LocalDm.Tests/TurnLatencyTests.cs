using System.Diagnostics;
using System.Text.Json;
using System.Threading.Channels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Hosting;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.Tests;

[Trait("Category", "Heavy")]
public sealed class TurnLatencyTests
{
    internal sealed class Trial
    {
        public readonly long Origin = Stopwatch.GetTimestamp();
        public readonly double[] First = [-1, -1, -1, -1, -1];
        public int Connections, Runs, Sends, Finishes, Disposals;
        public List<bool> Styled { get; } = [];
        public string? Model, Voice;
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public void Mark(int i)
        {
            Interlocked.CompareExchange(ref First[i], Stopwatch.GetElapsedTime(Origin).TotalMilliseconds, -1);
        }
    }

    internal sealed class Scripted(Trial trial) : IDashScopeTransport
    {
        private readonly Channel<DashScopeFrame> _events = Channel.CreateUnbounded<DashScopeFrame>();
        public async Task ConnectAsync(Uri endpoint, string key, CancellationToken token)
        {
            Interlocked.Increment(ref trial.Connections);
            trial.Started.TrySetResult();
            await Task.Delay(35, token);
            trial.Mark(2);
        }

        public async Task SendTextAsync(string message, CancellationToken token)
        {
            using var doc = JsonDocument.Parse(message);
            switch (doc.RootElement.GetProperty("header").GetProperty("action").GetString())
            {
                case "run-task":
                    Interlocked.Increment(ref trial.Runs);
                    var payload = doc.RootElement.GetProperty("payload");
                    trial.Model = payload.GetProperty("model").GetString();
                    trial.Voice = payload.GetProperty("parameters").GetProperty("voice").GetString();
                    trial.Styled.Add(doc.RootElement.GetProperty("payload").GetProperty("parameters")
                        .TryGetProperty("instruction", out _));
                    await Task.Delay(8, token);
                    _events.Writer.TryWrite(new(DashScopeFrameKind.Text, "{\"header\":{\"event\":\"task-started\"}}", null));
                    break;
                case "continue-task":
                    Interlocked.Increment(ref trial.Sends);
                    trial.Mark(3);
                    _events.Writer.TryWrite(new(DashScopeFrameKind.Binary, null, [1, 0, 0, 1]));
                    break;
                case "finish-task":
                    Interlocked.Increment(ref trial.Finishes);
                    _events.Writer.TryWrite(new(DashScopeFrameKind.Text, "{\"header\":{\"event\":\"task-finished\"}}", null));
                    break;
            }
        }

        public async Task<DashScopeFrame> ReceiveAsync(CancellationToken token)
        {
            var frame = await _events.Reader.ReadAsync(token);
            if (frame.Kind == DashScopeFrameKind.Binary)
            {
                await Task.Delay(15, token);
                trial.Mark(4);
            }
            return frame;
        }
        public ValueTask DisposeAsync()
        {
            Interlocked.Increment(ref trial.Disposals);
            return ValueTask.CompletedTask;
        }
    }

    private sealed class DeniedWire(string scenario) : IDashScopeTransport
    {
        public int Closed;
        public Task ConnectAsync(Uri endpoint, string key, CancellationToken token) => scenario switch
        {
            "offline" => Task.FromException(new System.IO.IOException()),
            "timeout" => Task.Delay(Timeout.Infinite, token),
            _ => Task.CompletedTask,
        };
        public Task SendTextAsync(string message, CancellationToken token) => Task.CompletedTask;
        public Task<DashScopeFrame> ReceiveAsync(CancellationToken token) =>
            Task.FromResult(new DashScopeFrame(DashScopeFrameKind.Text,
                "{\"header\":{\"event\":\"task-failed\",\"error_code\":\"InvalidApiKey\",\"error_message\":\"never-echo\"}}", null));
        public ValueTask DisposeAsync()
        {
            Interlocked.Increment(ref Closed);
            return ValueTask.CompletedTask;
        }
    }

    [Theory]
    [InlineData("offline")]
    [InlineData("timeout")]
    [InlineData("rejected")]
    public async Task Silent_fallback_releases_the_next_turn_and_does_not_retry_the_failed_provider(string scenario)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        limit.CancelAfter(TimeSpan.FromSeconds(8));
        using var mixer = new AudioMixerHost(false);
        await using var service = new TtsService(null, mixer);
        var wire = new DeniedWire(scenario);
        service.ConfigureCloudVoice(new(), "fake", () => wire);
        var voice = DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice);
        await using var current = service.BeginStream(voice);
        await using var next = service.BeginStream(voice);
        var transcripts = 0;
        await current.EnqueueSentenceAsync("本轮测试。", voice, limit.Token, () => transcripts++);
        await next.EnqueueSentenceAsync("第二轮测试。", voice, limit.Token, () => transcripts++);
        await current.CompleteAsync(limit.Token);
        await next.CompleteAsync(limit.Token);
        Assert.True(current.Silent && next.Silent);
        Assert.Equal(2, transcripts);
        Assert.Equal(1, wire.Closed);
        Assert.False(service.IsSpeaking);
        Assert.Contains("高亮字幕", service.CloudVoiceNote);
        Assert.DoesNotContain("never-echo", service.CloudVoiceNote);
    }

    [Fact]
    public void Missing_timestamps_are_not_invented_and_first_write_wins()
    {
        var clock = new TurnTimingRecorder();
        clock.MarkDelta("synthetic", isFallback: true);
        Assert.Equal(0, clock.LlmFirstToken);
        Assert.Contains("t_asr_end=na", clock.FormatLatency());
        Assert.Contains("t_pcm_first_frame=na", clock.FormatLatency());
        clock.MarkDelta();
        var first = clock.LlmFirstToken;
        clock.MarkDelta();
        Assert.Equal(first, clock.LlmFirstToken);
        Assert.NotEqual(0, first);
    }

    [Fact]
    public async Task Stop_during_prewarm_does_not_poison_next_turn()
    {
        using var mixer = new AudioMixerHost(false);
        await using var service = new TtsService(null, mixer);
        var ct = TestContext.Current.CancellationToken;
        var voice = DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice);
        var trial = new Trial();
        service.ConfigureCloudVoice(new(), "fake", () => new Scripted(trial));
        await using (var first = service.BeginStream(voice, new TurnTimingRecorder()))
        {
            await trial.Started.Task.WaitAsync(TimeSpan.FromSeconds(4), ct);
            service.Stop();
            await Assert.ThrowsAsync<DomainRuleException>(() => first.CompleteAsync(ct));
        }
        await using var second = service.BeginStream(voice, new TurnTimingRecorder());
        await second.EnqueueSentenceAsync("本轮继续。", ct);
        await second.CompleteAsync(ct);
        Assert.False(second.Silent);
        Assert.Equal(2, trial.Connections);
        Assert.Equal(1, trial.Runs);
        Assert.Equal(2, trial.Disposals);
    }

    [Fact]
    public async Task Delayed_feedback_uses_effect_bus_only_and_is_cut_by_stop()
    {
        using var mixer = new AudioMixerHost(false) { BgmVolume = 80 };
        await using var service = new TtsService(null, mixer, (_, _, _, onStart) =>
        {
            onStart?.Invoke();
            return Task.CompletedTask;
        }) { ListeningFeedback = true };
        var ct = TestContext.Current.CancellationToken;
        await using var turn = service.BeginStream(null, new TurnTimingRecorder());
        var audio = new float[4096];
        mixer.SfxBus.Read(audio);
        Assert.All(audio, x => Assert.Equal(0, x));
        bool heard = false;
        for (int i = 0; i < 80 && !heard; i++)
        {
            await Task.Delay(20, ct);
            mixer.SfxBus.Read(audio);
            heard = audio.Any(x => Math.Abs(x) > 0.001f);
        }
        Assert.True(heard);
        mixer.TtsBus.Read(audio);
        Assert.All(audio, x => Assert.Equal(0, x));
        service.Stop();
        mixer.SfxBus.Read(audio);
        Assert.All(audio, x => Assert.Equal(0, x));
    }

    [Fact]
    public async Task Reuse_identical_style_but_clear_it_before_neutral_speech()
    {
        using var mixer = new AudioMixerHost(false);
        await using var service = new TtsService(null, mixer);
        var ct = TestContext.Current.CancellationToken;
        var voice = DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice);
        var trial = new Trial();
        service.ConfigureCloudVoice(new(), "fake", () => new Scripted(trial));
        await using var turn = service.BeginStream(voice, new TurnTimingRecorder());
        await turn.EnqueueSentenceAsync("（低沉）语音测试。", ct);
        await turn.EnqueueSentenceAsync("（低沉）再次测试。", ct);
        await turn.EnqueueSentenceAsync("恢复默认。", ct);
        await turn.CompleteAsync(ct);
        Assert.False(turn.Silent);
        Assert.Equal(2, trial.Connections);
        Assert.Equal([true, false], trial.Styled);
        Assert.Equal(3, trial.Sends);
    }

    [Fact]
    public async Task Local_synthesis_waiting_for_audio_also_gets_the_delayed_hint_then_stops_it()
    {
        using var mixer = new AudioMixerHost(false);
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowSound = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var service = new TtsService(null, mixer, async (_, _, token, onStart) =>
        {
            started.TrySetResult();
            await allowSound.Task.WaitAsync(token);
            onStart?.Invoke();
        }) { ListeningFeedback = true };
        var ct = TestContext.Current.CancellationToken;
        await using var turn = service.BeginStream(null, new TurnTimingRecorder());
        await turn.EnqueueSentenceAsync("本轮测试。", ct);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(4), ct);
        var audio = new float[4096];
        var heard = false;
        for (var n = 0; n < 80 && !heard; n++)
        {
            await Task.Delay(20, ct);
            mixer.SfxBus.Read(audio);
            heard = audio.Any(s => Math.Abs(s) > .001f);
        }
        allowSound.SetResult();
        await turn.CompleteAsync(ct);
        Assert.True(heard);
        mixer.SfxBus.Read(audio);
        Assert.All(audio, s => Assert.Equal(0, s));
    }

    [Fact]
    public void Live_speech_releases_eight_visible_characters_once_without_changing_text_mode()
    {
        const string shortPart = "一二三四五六七，";
        var shortSpeech = new StreamingSentenceSplitter(liveSpeech: true);
        Assert.Empty(shortSpeech.Push("一二三〔状态〕四五六七，"));
        Assert.Equal([shortPart], shortSpeech.Flush());
        var live = new StreamingSentenceSplitter(liveSpeech: true);
        Assert.Empty(live.Push("一二三四 五六七〔状态〕"));
        Assert.Equal(["一二三四 五六七八，"], live.Push("八，"));
        Assert.Empty(live.Push("一二三四五六七八，"));
        Assert.Equal(["一二三四五六七八，"], live.Flush());
        Assert.Empty(new StreamingSentenceSplitter().Push("一二三四五六七八，"));
        Assert.Equal(["一二三四五六七八，", "后续。"], SpeechChunks.Split("一二三四五六七八，后续。"));
        Assert.Single(SpeechChunks.Split("一二三四 五六七，续"));
    }

    [Fact]
    public async Task Deterministic_Ten_Turn_Control()
    {
        using var mixer = new AudioMixerHost(false);
        await using var service = new TtsService(null, mixer);
        var ct = TestContext.Current.CancellationToken;
        var voice = DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice);
        List<Trial> observations = [];
        for (var i = 0; i < 10; i++)
        {
            var trial = new Trial();
            observations.Add(trial);
            service.ConfigureCloudVoice(new(), "fake", () => new Scripted(trial));
            var splitter = new StreamingSentenceSplitter(liveSpeech: true);
            var timing = new TurnTimingRecorder();
            trial.Mark(0);
            timing.MarkAsrEnd(trial.Origin);
            await using var turn = service.BeginStream(voice, timing);
            await Task.Delay(50, ct);
            trial.Mark(1);
            timing.MarkDelta("synthetic");
            foreach (var piece in splitter.Push("这是合成语音测试，"))
                await turn.EnqueueSentenceAsync(piece, ct);
            await Task.Delay(40, ct);
            foreach (var piece in splitter.Push("这是第二部分。结束。"))
                await turn.EnqueueSentenceAsync(piece, ct);
            await turn.CompleteAsync(ct);
            Assert.Equal(trial.Origin, timing.AsrEnd);
            Assert.True(timing.TtsWsReady >= trial.Origin);
            Assert.True(timing.LlmFirstToken > trial.Origin);
            Assert.True(timing.TtsFirstSentenceSent >= Math.Max(timing.LlmFirstToken, timing.TtsWsReady));
            Assert.True(timing.PcmFirstFrame >= timing.TtsFirstSentenceSent);
        }
        Assert.All(observations, t => Assert.All(t.First, ms => Assert.True(ms >= 0)));
        if (Environment.GetEnvironmentVariable("LOCALDM_TRACE_TEST_MS") == "1")
        {
            var file = System.IO.Path.Combine(AppContext.BaseDirectory, "TurnLatencyMetrics.csv");
            System.IO.File.WriteAllLines(file, observations.Select(t => string.Join(',',
                t.First.Select(v => (v - t.First[0]).ToString("F4", System.Globalization.CultureInfo.InvariantCulture))
                    .Append(t.Connections.ToString(System.Globalization.CultureInfo.InvariantCulture)))));
        }
        for (var i = 0; i < 5; i++)
        {
            var times = observations.Select(t => t.First[i] - t.First[0]).Order().ToArray();
            TestContext.Current.TestOutputHelper!.WriteLine($"{i}: {times[4]:F2} / {times[9]:F2} ms");
        }
        TestContext.Current.TestOutputHelper!.WriteLine($"sockets: {observations.Sum(t => t.Connections)}");
        Assert.All(observations, t =>
        {
            Assert.Equal(1, t.Connections);
            Assert.Equal(1, t.Runs);
            Assert.Equal(3, t.Sends);
            Assert.Equal(1, t.Finishes);
            Assert.Equal(1, t.Disposals);
        });
    }
}
