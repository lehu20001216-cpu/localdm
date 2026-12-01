using System.Diagnostics;
using System.IO;
using LocalDm.App.Demo;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class ProactiveDirectorTests : IDisposable
{
    private sealed class SilentTts : ITtsService
    {
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public bool IsSpeaking => false;
    }

    private sealed class BlockingProactiveGateway : IMagpieGateway
    {
        public TaskCompletionSource ProactiveStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ProactiveCancelled { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public double CancellationMilliseconds { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            (await CompleteWithUsageAsync(request, cancellationToken)).Content;

        public async Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            if (request.Messages[^1].Content.Contains("主动控场预判", StringComparison.Ordinal))
            {
                var start = Stopwatch.GetTimestamp();
                using var registration = cancellationToken.Register(() =>
                {
                    CancellationMilliseconds = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                    ProactiveCancelled.TrySetResult();
                });
                ProactiveStarted.TrySetResult();
                await Task.Delay(Timeout.Infinite, cancellationToken);
            }

            return new MagpieCompletion("这是玩家提问的正式答复。", null);
        }
    }

    private sealed class TestDictation : IDictationService
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public DictationState State => DictationState.Idle;
        public event Action<DictationState>? StateChanged { add { } remove { } }
        public event Action<string>? Progress { add { } remove { } }
        public event Action<string>? PartialResult { add { } remove { } }
        public event Action<double>? InputLevelChanged { add { } remove { } }
        public void Configure(DictationOptions options) { }
        public void SetHotwords(IReadOnlyList<string> hotwords) { }
        public IReadOnlyList<string> ListInputDevices() => [];
        public IDisposable? StartInputMonitor(string? deviceName, Action<double> onLevel) => null;
        public Task<string?> StartAsync(CancellationToken cancellationToken)
        {
            Started.TrySetResult();
            return Task.FromResult<string?>(null);
        }
        public Task<DictationResult> StopAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new DictationResult(string.Empty, null));
        public void Cancel() { }
        public void Dispose() { }
    }

    private sealed class ProactiveReplyGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("这是玩家提问的正式答复。");

        public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            var proactive = request.Messages[^1].Content.Contains("主动控场预判", StringComparison.Ordinal);
            var content = proactive ? "请继续讨论你们最在意的地方。" : "这是玩家提问的正式答复。";
            return Task.FromResult(new MagpieCompletion(content, null));
        }
    }

    private sealed class NoPromptGateway : IMagpieGateway
    {
        private int _proactiveCalls;
        public int ProactiveCalls => Volatile.Read(ref _proactiveCalls);

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            (await CompleteWithUsageAsync(request, cancellationToken)).Content;

        public Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            if (request.Messages[^1].Content.Contains("主动控场预判", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref _proactiveCalls);
                return Task.FromResult(new MagpieCompletion("无需提示", null));
            }

            return Task.FromResult(new MagpieCompletion("这是玩家提问的正式答复。", null));
        }
    }

    private readonly string _root = Path.Combine(Path.GetTempPath(), "proactive-director-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void Nonurgent_thought_is_blocked_by_cooldown_but_hand_raise_can_pass()
    {
        var start = DateTimeOffset.UtcNow;
        var director = new ProactiveDirector(new ProactiveOptions
        {
            SilenceTimeout = TimeSpan.Zero,
            SelfCorrectionWindow = TimeSpan.Zero,
            MinimumHumanTurnsBetweenProactive = 1,
        });
        for (var turn = 0; turn < 4; turn++) director.RecordHumanTurn(start);

        var first = director.TryRelease("我们继续讨论吧。", start.AddSeconds(1));
        Assert.True(first.Allowed);

        director.RecordHumanTurn(start.AddSeconds(2));
        var blocked = director.TryRelease("还有什么想法吗？", start.AddSeconds(2));
        var urgent = director.TryRelease("请说说你的发现。", start.AddSeconds(2), urgent: true, prioritySpeaker: "乙");

        Assert.False(blocked.Allowed);
        Assert.Equal(ProactiveBlockReason.Cooldown, blocked.BlockReason);
        Assert.True(urgent.Allowed);
        Assert.StartsWith("乙，", urgent.Text, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(1, 44, false)]
    [InlineData(1, 45, true)]
    [InlineData(120, 59, false)]
    [InlineData(120, 60, true)]
    public void Configured_cooldown_stays_within_forty_five_to_sixty_seconds(int configuredSeconds, int elapsedSeconds, bool allowed)
    {
        var start = DateTimeOffset.UtcNow;
        var director = new ProactiveDirector(new ProactiveOptions
        {
            SilenceTimeout = TimeSpan.Zero,
            SelfCorrectionWindow = TimeSpan.Zero,
            Cooldown = TimeSpan.FromSeconds(configuredSeconds),
        });
        for (var turn = 0; turn < 4; turn++) director.RecordHumanTurn(start);
        Assert.True(director.TryRelease("我们继续讨论吧。", start).Allowed);
        for (var turn = 0; turn < 4; turn++) director.RecordHumanTurn(start.AddSeconds(1));

        Assert.Equal(allowed, director.TryRelease("再补充一个方向。", start.AddSeconds(elapsedSeconds)).Allowed);
    }

    [Fact]
    public void Local_forecast_gate_waits_for_the_self_correction_window()
    {
        var start = DateTimeOffset.UtcNow;
        var director = new ProactiveDirector(new ProactiveOptions
        {
            SilenceTimeout = TimeSpan.FromSeconds(1),
            SelfCorrectionWindow = TimeSpan.FromSeconds(3),
        });
        for (var turn = 0; turn < 4; turn++) director.RecordHumanTurn(start);

        Assert.False(director.CanForecast(start.AddSeconds(2)));
        Assert.True(director.CanForecast(start.AddSeconds(3)));
    }

    [Fact]
    public void Nonurgent_release_requires_four_human_turns_after_each_proactive_turn()
    {
        var start = DateTimeOffset.UtcNow;
        var director = new ProactiveDirector(new ProactiveOptions
        {
            SilenceTimeout = TimeSpan.Zero,
            SelfCorrectionWindow = TimeSpan.Zero,
        });

        director.RecordHumanTurn(start);
        director.RecordHumanTurn(start.AddSeconds(1));
        director.RecordHumanTurn(start.AddSeconds(2));
        Assert.False(director.TryRelease("先聊聊目前的想法。", start.AddSeconds(3)).Allowed);

        director.RecordHumanTurn(start.AddSeconds(3));
        var first = director.TryRelease("先聊聊目前的想法。", start.AddSeconds(4));
        Assert.True(first.Allowed);

        director.RecordHumanTurn(start.AddSeconds(5));
        director.RecordHumanTurn(start.AddSeconds(6));
        director.RecordHumanTurn(start.AddSeconds(7));
        Assert.Equal(
            ProactiveBlockReason.HumanTurnInterval,
            director.TryRelease("再补充一个方向。", start.AddSeconds(60)).BlockReason);

        director.RecordHumanTurn(start.AddSeconds(8));
        Assert.True(director.TryRelease("再补充一个方向。", start.AddSeconds(60)).Allowed);
    }

    [Fact]
    public void Release_enforces_sixty_character_contract_and_names_priority_speaker_first()
    {
        var start = DateTimeOffset.UtcNow;
        var director = new ProactiveDirector(new ProactiveOptions
        {
            SilenceTimeout = TimeSpan.Zero,
            SelfCorrectionWindow = TimeSpan.Zero,
        });
        var tooLong = new string('字', 61);

        Assert.Equal(
            ProactiveBlockReason.TooLong,
            director.TryRelease(tooLong, start, urgent: true).BlockReason);

        var priority = director.TryRelease(
            "我们来聊聊目前的发现和接下来要核对的内容。",
            start,
            urgent: true,
            prioritySpeaker: "乙");

        Assert.True(priority.Allowed);
        Assert.StartsWith("乙，", priority.Text, StringComparison.Ordinal);
        Assert.InRange(priority.Text!.Length, 1, 60);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Explicit_player_question_or_microphone_cancels_background_forecast_within_fifty_ms(bool microphone)
    {
        Directory.CreateDirectory(_root);
        var gateway = new BlockingProactiveGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        var dictation = microphone ? new TestDictation() : null;
        using var host = new HostViewModel(
            new HostDirector(gateway, new SilentTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts(),
            dictation: dictation,
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromMilliseconds(20),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        await host.LoadDemoAsync();
        host.OnPrioritySpeakerChanged(new TabletRole("r1", "甲"));
        await gateway.ProactiveStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        var before = host.Conversation.Turns.Count;
        Task? sending = null;
        if (microphone)
        {
            host.ToggleDictationCommand.Execute(null);
        }
        else
        {
            host.InputText = "我想问一个问题";
            sending = host.SendAsync();
        }

        await gateway.ProactiveCancelled.Task.WaitAsync(TimeSpan.FromSeconds(1), TestContext.Current.CancellationToken);
        if (sending is not null)
        {
            await sending;
        }
        else
        {
            await dictation!.Started.Task.WaitAsync(TimeSpan.FromSeconds(1), TestContext.Current.CancellationToken);
            host.CancelDictation();
        }

        Assert.True(gateway.CancellationMilliseconds < 50, $"取消耗时 {gateway.CancellationMilliseconds:F1} ms");
        Assert.Equal(before + (microphone ? 0 : 2), host.Conversation.Turns.Count);
        Assert.DoesNotContain(host.Conversation.Turns, turn => turn.Content.Contains("后台草稿", StringComparison.Ordinal));
        if (!microphone)
        {
            Assert.Contains(host.Conversation.Turns, turn => turn.Content == "这是玩家提问的正式答复。");
        }
    }

    [Fact]
    public async Task Accepted_background_thought_is_released_and_saved_to_the_conversation()
    {
        Directory.CreateDirectory(_root);
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        using var host = new HostViewModel(
            new HostDirector(new ProactiveReplyGateway(), new SilentTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts(),
            proactiveOptions: new ProactiveOptions { CheckInterval = TimeSpan.FromMilliseconds(20) });
        await host.LoadDemoAsync();

        host.OnPrioritySpeakerChanged(new TabletRole("r1", "甲"));
        await WaitUntilAsync(
            () => host.Conversation.Turns.Any(turn => turn.Role == "assistant"),
            TestContext.Current.CancellationToken);

        var thought = Assert.Single(host.Conversation.Turns);
        Assert.Equal("assistant", thought.Role);
        Assert.StartsWith("甲，", thought.Content, StringComparison.Ordinal);
        Assert.InRange(thought.Content.Length, 1, ProactiveDirector.MaximumCharacters);
        Assert.Contains(host.Messages, message => message.IsModelReply && message.Text == thought.Content);
    }

    [Fact]
    public async Task No_prompt_forecast_is_throttled_instead_of_repeating_every_timer_tick()
    {
        Directory.CreateDirectory(_root);
        var gateway = new NoPromptGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        using var host = new HostViewModel(
            new HostDirector(gateway, new SilentTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts(),
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromMilliseconds(20),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
                ForecastRetryDelay = TimeSpan.FromMilliseconds(300),
            });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"第 {turn + 1} 轮问题";
            await host.SendAsync();
        }

        await WaitUntilAsync(() => gateway.ProactiveCalls == 1, TestContext.Current.CancellationToken);
        await Task.Delay(100, TestContext.Current.CancellationToken);

        Assert.Equal(1, gateway.ProactiveCalls);
    }

    private static async Task WaitUntilAsync(Func<bool> condition, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (!condition()) await Task.Delay(20, timeout.Token);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
