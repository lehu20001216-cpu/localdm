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
using LocalDm.Tablet;
using LocalDm.App;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using System.Windows.Threading;

namespace LocalDm.Tests;

[CollectionDefinition("TimingSensitive", DisableParallelization = true)]
public sealed class TimingSensitiveCollectionDefinition;

[Collection("TimingSensitive")]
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

    private sealed class CountingProactiveTts : ITtsService
    {
        private int _proactiveSpeechCount;
        public TaskCompletionSource ProactiveSpeechStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int ProactiveSpeechCount => Volatile.Read(ref _proactiveSpeechCount);
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            if (item.RequestId.StartsWith("proactive-", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref _proactiveSpeechCount);
                ProactiveSpeechStarted.TrySetResult();
            }
            return Task.CompletedTask;
        }
        public void Stop() { }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public bool IsSpeaking => false;
    }

    private sealed class PassiveTabletSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        public bool StopSpeaking() => false;
    }

    private sealed class BlockingProactiveGateway : IMagpieGateway
    {
        public TaskCompletionSource ProactiveStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ProactiveCancelled { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public ConcurrentQueue<string> ProactivePrompts { get; } = new();
        public double CancellationMilliseconds { get; private set; }
        public long CancellationTimestamp { get; private set; }
        private int _proactiveCalls;

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            (await CompleteWithUsageAsync(request, cancellationToken)).Content;

        public async Task<MagpieCompletion> CompleteWithUsageAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            if (request.Messages[^1].Content.Contains("主动控场预判", StringComparison.Ordinal))
            {
                ProactivePrompts.Enqueue(request.Messages[^1].Content);
                if (Interlocked.Increment(ref _proactiveCalls) > 1)
                {
                    return new MagpieCompletion("请继续讨论目前的发现。", null);
                }

                var start = Stopwatch.GetTimestamp();
                using var registration = cancellationToken.Register(() =>
                {
                    CancellationMilliseconds = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                    CancellationTimestamp = Stopwatch.GetTimestamp();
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

    private sealed class TabletContent : ITabletContent
    {
        public string StoryTitle => "合成测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new("r1", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
        };

        public bool TryGetCardImage(string id, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string id, int page, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }

    private readonly string _root = Path.Combine(Path.GetTempPath(), "proactive-director-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void Urgent_hand_raise_respects_cooldown_and_human_turn_interval()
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
        var blockedByCooldown = director.TryRelease(
            "请说说你的发现。", start.AddSeconds(2), urgent: true, prioritySpeaker: "乙");
        Assert.False(director.CanForecast(start.AddSeconds(2), urgent: true));
        Assert.Equal(ProactiveBlockReason.Cooldown, blockedByCooldown.BlockReason);

        director.RecordHumanTurn(start.AddSeconds(3));
        director.RecordHumanTurn(start.AddSeconds(4));
        Assert.False(director.CanForecast(start.AddSeconds(52), urgent: true));
        var blockedByTurns = director.TryRelease(
            "请说说你的发现。", start.AddSeconds(52), urgent: true, prioritySpeaker: "乙");
        Assert.Equal(ProactiveBlockReason.HumanTurnInterval, blockedByTurns.BlockReason);

        director.RecordHumanTurn(start.AddSeconds(5));
        Assert.True(director.CanForecast(start.AddSeconds(52), urgent: true));
        var urgent = director.TryRelease(
            "请说说你的发现。", start.AddSeconds(52), urgent: true, prioritySpeaker: "乙");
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
        for (var turn = 0; turn < 4; turn++) director.RecordHumanTurn(start);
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
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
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
                CheckInterval = TimeSpan.FromSeconds(10),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }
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
    public async Task Tablet_recording_started_cancels_active_forecast_through_http_within_fifty_ms()
    {
        Directory.CreateDirectory(_root);
        var cancellationToken = TestContext.Current.CancellationToken;
        var gateway = new BlockingProactiveGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(cancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
        using var host = new HostViewModel(
            new HostDirector(gateway, new SilentTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts(),
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromSeconds(10),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }

        var tabletRoot = Path.Combine(_root, "tablet");
        Directory.CreateDirectory(tabletRoot);
        await using var app = TabletWebHost.Create(
            new TabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            tabletRoot,
            new TabletSpeechBridge(host, Dispatcher.CurrentDispatcher));
        var port = await TabletTestEndpoint.StartAsync(app, cancellationToken);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "speech-start-device-123456");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, cancellationToken)).StatusCode);

        using (var warmup = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = string.Empty, generation = 0, roleId = "r1" },
            cancellationToken))
        {
            Assert.Equal(HttpStatusCode.Accepted, warmup.StatusCode);
        }

        host.OnPrioritySpeakerChanged(new TabletRole("r1", "甲"));
        await gateway.ProactiveStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), cancellationToken);
        var requestStartedAt = Stopwatch.GetTimestamp();
        using var response = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = string.Empty, generation = 0, roleId = "r1" },
            cancellationToken);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        await gateway.ProactiveCancelled.Task.WaitAsync(TimeSpan.FromSeconds(1), cancellationToken);

        var cancellationDelay = Stopwatch.GetElapsedTime(requestStartedAt, gateway.CancellationTimestamp).TotalMilliseconds;
        Assert.True(cancellationDelay < 50, $"平板开口信号到后台取消耗时 {cancellationDelay:F1} ms");
    }

    [Fact]
    public async Task Tablet_recording_arriving_between_invite_check_and_publish_suppresses_screen_and_audio()
    {
        Directory.CreateDirectory(_root);
        var cancellationToken = TestContext.Current.CancellationToken;
        var gateway = new ProactiveReplyGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(cancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
        var tts = new CountingProactiveTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts,
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromSeconds(10),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }

        var tabletRoot = Path.Combine(_root, "tablet-race");
        Directory.CreateDirectory(tabletRoot);
        await using var app = TabletWebHost.Create(
            new TabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            tabletRoot,
            new PassiveTabletSpeech());
        var port = await TabletTestEndpoint.StartAsync(app, cancellationToken);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "speech-invite-race-device");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, cancellationToken)).StatusCode);

        var floor = app.Services.GetRequiredService<TabletFloorQueue>();
        var generation = app.Services.GetRequiredService<TabletSpikeState>().ContentGeneration;
        var recordingChecks = 0;
        HttpStatusCode? startedStatus = null;
        host.SetTabletRecordingSource(() =>
        {
            var wasRecording = floor.IsTabletRecording(generation);
            if (Interlocked.Increment(ref recordingChecks) == 3)
            {
                using var started = client.PostAsJsonAsync(
                    "/tablet/say/started",
                    new { sessionId = string.Empty, generation, roleId = "r1", recordingId = "race-recording" },
                    cancellationToken).GetAwaiter().GetResult();
                startedStatus = started.StatusCode;
            }
            return wasRecording;
        }, action => floor.TryRunIfNoTabletRecording(generation, action));

        settings = settings with { AutoRead = true };
        host.OnPrioritySpeakerChanged(new TabletRole("r1", "甲"));
        Assert.Equal(HttpStatusCode.Accepted, startedStatus);
        Assert.True(floor.IsTabletRecording(generation));

        await Task.WhenAny(tts.ProactiveSpeechStarted.Task, Task.Delay(TimeSpan.FromMilliseconds(250), cancellationToken));

        Assert.DoesNotContain(host.Messages, message => message.IsHost && message.Text.StartsWith("甲，", StringComparison.Ordinal));
        Assert.Equal(0, tts.ProactiveSpeechCount);
        await app.StopAsync(cancellationToken);
    }

    [Fact]
    public async Task Periodic_check_restores_invitation_from_the_current_floor_queue_head()
    {
        Directory.CreateDirectory(_root);
        var cancellationToken = TestContext.Current.CancellationToken;
        var gateway = new BlockingProactiveGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(cancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
        var floor = new TabletFloorQueue();
        var role = new TabletRole("r1", "甲");
        floor.Change(1, "raise", role);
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
                SilenceTimeout = TimeSpan.FromDays(1),
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        host.SetPrioritySpeakerSource(() => floor.Read(1).Roles.FirstOrDefault());
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }

        host.OnPrioritySpeakerChanged(floor.Read(1).Roles.FirstOrDefault());
        await gateway.ProactiveStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), cancellationToken);
        host.InputText = "我先补充一个问题";
        await host.SendAsync();
        await gateway.ProactiveCancelled.Task.WaitAsync(TimeSpan.FromSeconds(1), cancellationToken);
        await WaitUntilAsync(() => gateway.ProactivePrompts.Count >= 2, cancellationToken);

        var restoredPrompt = gateway.ProactivePrompts.Skip(1).First();
        Assert.Contains("举手队列当前队首是「甲」", restoredPrompt, StringComparison.Ordinal);
        await WaitUntilAsync(
            () => host.Conversation.Turns.Any(turn => turn.Content.StartsWith("甲，", StringComparison.Ordinal)),
            cancellationToken);
        await WaitUntilAsync(
            async () => (await store.LoadDmConversationAsync(DemoPackage.SessionId, cancellationToken))?.Turns
                .Any(turn => turn.Content.StartsWith("甲，", StringComparison.Ordinal)) == true,
            cancellationToken);
    }

    [Fact]
    public async Task Tablet_recording_suppresses_periodic_queue_invites_until_ended()
    {
        Directory.CreateDirectory(_root);
        var cancellationToken = TestContext.Current.CancellationToken;
        var gateway = new BlockingProactiveGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(cancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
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
                SilenceTimeout = TimeSpan.FromDays(1),
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }

        var tabletRoot = Path.Combine(_root, "tablet");
        Directory.CreateDirectory(tabletRoot);
        await using var app = TabletWebHost.Create(
            new TabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            tabletRoot,
            new TabletSpeechBridge(host, Dispatcher.CurrentDispatcher));
        var port = await TabletTestEndpoint.StartAsync(app, cancellationToken);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", "speech-recording-device-123456");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, cancellationToken)).StatusCode);

        var floor = app.Services.GetRequiredService<TabletFloorQueue>();
        var state = app.Services.GetRequiredService<TabletSpikeState>();
        var generation = state.ContentGeneration;
        host.SetPrioritySpeakerSource(() => floor.Read(generation).Roles.FirstOrDefault());
        host.SetTabletRecordingSource(
            () => floor.IsTabletRecording(generation),
            action => floor.TryRunIfNoTabletRecording(generation, action));

        using (var started = await client.PostAsJsonAsync(
            "/tablet/say/started",
            new { sessionId = "", generation, roleId = "r1" },
            cancellationToken))
        {
            Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        }
        Assert.True(floor.IsTabletRecording(generation));
        floor.Change(generation, "raise", new TabletRole("r1", "甲"));

        await Task.Delay(TimeSpan.FromMilliseconds(1200), cancellationToken);
        Assert.Empty(gateway.ProactivePrompts);

        using (var ended = await client.PostAsync("/tablet/say/ended", null, cancellationToken))
        {
            Assert.Equal(HttpStatusCode.Accepted, ended.StatusCode);
        }
        Assert.False(floor.IsTabletRecording(generation));
        await gateway.ProactiveStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), cancellationToken);
        Assert.Contains(gateway.ProactivePrompts, prompt => prompt.Contains("举手队列当前队首是「甲」", StringComparison.Ordinal));
        await app.StopAsync(cancellationToken);
    }

    [Fact]
    public async Task Accepted_background_thought_is_released_and_saved_to_the_conversation()
    {
        Directory.CreateDirectory(_root);
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
        using var host = new HostViewModel(
            new HostDirector(new ProactiveReplyGateway(), new SilentTts()),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            new SilentTts(),
            proactiveOptions: new ProactiveOptions { CheckInterval = TimeSpan.FromSeconds(10) });
        await host.LoadDemoAsync();
        for (var turn = 0; turn < 4; turn++)
        {
            host.InputText = $"合成玩家发言 {turn + 1}";
            await host.SendAsync();
        }
        var turnsBeforeForecast = host.Conversation.Turns.Count;

        host.OnPrioritySpeakerChanged(new TabletRole("r1", "甲"));
        await WaitUntilAsync(
            () => host.Conversation.Turns.Skip(turnsBeforeForecast).Any(turn => turn.Role == "assistant"),
            TestContext.Current.CancellationToken);

        var thought = Assert.Single(host.Conversation.Turns.Skip(turnsBeforeForecast));
        Assert.Equal("assistant", thought.Role);
        Assert.StartsWith("甲，", thought.Content, StringComparison.Ordinal);
        Assert.InRange(thought.Content.Length, 1, ProactiveDirector.MaximumCharacters);
        Assert.Contains(host.Messages, message => message.IsModelReply && message.Text == thought.Content);
        await WaitUntilAsync(
            async () => (await store.LoadDmConversationAsync(DemoPackage.SessionId, TestContext.Current.CancellationToken))?.Turns
                .Any(turn => turn.Content == thought.Content) == true,
            TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task No_prompt_forecast_is_throttled_instead_of_repeating_every_timer_tick()
    {
        Directory.CreateDirectory(_root);
        var gateway = new NoPromptGateway();
        var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, ProactiveSpeechEnabled = true };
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

    private static async Task WaitUntilAsync(Func<Task<bool>> condition, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (!await condition()) await Task.Delay(20, timeout.Token);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }
}
