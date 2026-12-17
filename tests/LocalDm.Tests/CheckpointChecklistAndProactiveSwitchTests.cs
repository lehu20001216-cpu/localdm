using System.IO;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class CheckpointChecklistAndProactiveSwitchTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-cp-proactive-" + Guid.NewGuid().ToString("N"));

    public CheckpointChecklistAndProactiveSwitchTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    private static readonly JsonSerializerOptions PcJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    [Fact]
    public void Pc_ipc_guard_validates_set_checkpoint_and_set_proactive_strictly()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        string Envelope(long rev, string command, string payloadJson) =>
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid().ToString("D"),
                epoch = epoch.ToString("D"),
                revision = rev,
                command,
                payload = JsonDocument.Parse(payloadJson).RootElement,
            });

        // host.set-checkpoint 正例
        Assert.True(guard.TryAccept(
            PcIpcGuard.DocumentUri,
            PcIpcGuard.DocumentUri,
            1,
            Envelope(1, "host.set-checkpoint", """{"index":0,"topic":"作案动机","solved":true}"""),
            out var cpOk,
            out _));
        Assert.Equal(PcCommand.HostSetCheckpoint, cpOk!.Command);
        Assert.Equal(new PcSetCheckpointInput(0, "作案动机", true), cpOk.CheckpointUpdate);

        // host.set-checkpoint 反例：缺键、多余键、类型错误、负数 index、空 topic
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 2,
            Envelope(2, "host.set-checkpoint", """{"index":0,"topic":"作案动机"}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
            Envelope(3, "host.set-checkpoint", """{"index":0,"topic":"作案动机","solved":true,"extra":1}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 4,
            Envelope(4, "host.set-checkpoint", """{"index":"0","topic":"作案动机","solved":true}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 5,
            Envelope(5, "host.set-checkpoint", """{"index":-1,"topic":"作案动机","solved":true}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 6,
            Envelope(6, "host.set-checkpoint", """{"index":0,"topic":"   ","solved":true}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 7,
            Envelope(7, "host.set-checkpoint", """{"index":0,"topic":"作案动机","solved":"true"}"""), out _, out _));

        // host.set-proactive 正例
        Assert.True(guard.TryAccept(
            PcIpcGuard.DocumentUri,
            PcIpcGuard.DocumentUri,
            8,
            Envelope(8, "host.set-proactive", """{"enabled":true}"""),
            out var proOn,
            out _));
        Assert.Equal(PcCommand.HostSetProactive, proOn!.Command);
        Assert.True(proOn.ProactiveEnabled);

        // host.set-proactive 反例：缺键、多余键、非严格布尔
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 9,
            Envelope(9, "host.set-proactive", """{}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 10,
            Envelope(10, "host.set-proactive", """{"enabled":true,"extra":false}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 11,
            Envelope(11, "host.set-proactive", """{"enabled":1}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 12,
            Envelope(12, "host.set-proactive", """{"enabled":"false"}"""), out _, out _));
    }

    [Fact]
    public async Task Checkpoint_items_hide_secrets_update_db_preserve_hint_level_and_follow_phase_changes()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            Checkpoints =
            [
                new PhaseCheckpoint("cp-secret-1", "SECRET_GOAL_1", "SECRET_LIGHT_1", HeavyHint: "SECRET_HEAVY_1", TopicLabel: " 动机 ", RequiredToAdvance: true),
                new PhaseCheckpoint("cp-secret-2", "SECRET_GOAL_2", "SECRET_LIGHT_2", TopicLabel: null),
            ],
        };
        var phase1 = basePkg.Phases[1] with
        {
            Checkpoints =
            [
                new PhaseCheckpoint("cp-secret-3", "SECRET_GOAL_3", "SECRET_LIGHT_3", TopicLabel: "作案时间"),
            ],
        };
        var pkg = basePkg with { Phases = [phase0, phase1, .. basePkg.Phases.Skip(2)] };

        var dbRoot = Path.Combine(_root, "cp-flow");
        Directory.CreateDirectory(dbRoot);
        var context = await SessionContext.OpenAsync(dbRoot, ct);
        var store = (SessionStore)context.Store;
        await context.Settings.SaveAsync(ToolSettings.Default with { ModelId = "test-model", AutoRead = false }, ct);

        var gateway = new TestGateway();
        var tts = new TestTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var setup = new SetupViewModel(context.Settings, gateway, tts, new HostDirector(gateway, tts));
        var shell = new ShellViewModel(new LibraryViewModel(Path.Combine(dbRoot, "packages")), setup, host);
        var router = new PcShellCommandRouter(shell);

        await host.LoadPackageAsync(pkg);

        // 未开始（Prepared）时拒绝 set-checkpoint
        Assert.False(host.CanSetCheckpoint(0, "动机"));

        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy && host.CheckpointItems.Count == 2, ct);
        Assert.False(host.Session.CanAdvance);
        // 验证公开 PC 快照不序列化 DM-only 的 checkpointItems/hintTopics，也不含任何 Goal / 提示 / CheckpointId
        var pcJson = JsonSerializer.Serialize(router.Snapshot(), PcJsonOptions);
        Assert.DoesNotContain("\"checkpointItems\"", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"hintTopics\"", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"hintTopicStates\"", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("cp-secret-", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_GOAL_", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_LIGHT_", pcJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_HEAVY_", pcJson, StringComparison.Ordinal);

        // 预先写入一条带 HintLevelGiven = 2 的进度，验证切换 Solved/Untouched 时保留 HintLevelGiven
        var sessionId = host.Session.Session!.SessionId;
        await store.UpsertCheckpointProgressAsync(
            sessionId,
            new CheckpointProgress(phase0.PhaseId, "cp-secret-1", CheckpointStatus.Untouched, 2, DateTimeOffset.UtcNow),
            ct);

        // index 与 topic 对不上时拒绝且不写库
        Assert.False(host.CanSetCheckpoint(0, "第 2 项"));
        Assert.False(host.CanSetCheckpoint(1, "动机"));
        Assert.False(host.CanSetCheckpoint(2, "动机"));
        await host.SetCheckpointSolvedAsync(0, "错的议题", true);
        var beforeRows = await store.ReadCheckpointProgressAsync(sessionId, ct);
        Assert.Equal(CheckpointStatus.Untouched, beforeRows.Single(r => r.CheckpointId == "cp-secret-1").Status);

        // 设为已解：落库 Solved，保留 HintLevelGiven=2，HintTopics 移除「动机」，不调模型/TTS/发消息
        gateway.Requests.Clear();
        var msgCountBefore = host.Messages.Count;
        await host.SetCheckpointSolvedAsync(0, "动机", true);
        await WaitUntilAsync(() => host.CheckpointItems[0].Solved && !host.HintTopics.Contains("动机"), ct);
        Assert.True(host.Session.CanAdvance);
        var afterSolved = await store.ReadCheckpointProgressAsync(sessionId, ct);
        var rowSolved = afterSolved.Single(r => r.CheckpointId == "cp-secret-1");
        Assert.Equal(CheckpointStatus.Solved, rowSolved.Status);
        Assert.Equal(2, rowSolved.HintLevelGiven);
        Assert.Empty(gateway.Requests);
        Assert.Equal(0, tts.SpeakCalls);
        Assert.Equal(msgCountBefore, host.Messages.Count);

        // 改回未解：落库 Untouched，保留 HintLevelGiven=2，HintTopics 重新出现「动机」
        await host.SetCheckpointSolvedAsync(0, "动机", false);
        await WaitUntilAsync(() => !host.CheckpointItems[0].Solved && host.HintTopics.Contains("动机"), ct);
        var afterUnsolved = await store.ReadCheckpointProgressAsync(sessionId, ct);
        var rowUnsolved = afterUnsolved.Single(r => r.CheckpointId == "cp-secret-1");
        Assert.Equal(CheckpointStatus.Untouched, rowUnsolved.Status);
        Assert.Equal(2, rowUnsolved.HintLevelGiven);

        // 换环节后 CheckpointItems 换成新环节的
        Assert.False(host.Session.CanAdvance);
        Assert.True(host.Session.CanOverrideCheckpointGate);
        await host.Session.AdvanceWithOverrideAsync();
        await WaitUntilAsync(() => host.CheckpointItems.Count == 1 && host.CheckpointItems[0].Label == "作案时间", ct);
        Assert.Equal(new HostCheckpointItem(0, "作案时间", false), host.CheckpointItems[0]);

        host.Dispose();
        store.Dispose();
    }

    [Fact]
    public async Task Set_checkpoint_failure_sets_status_and_keeps_old_items()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            Checkpoints = [new PhaseCheckpoint("cp-1", "目标", "轻提示", TopicLabel: "动机")],
        };
        var pkg = basePkg with { Phases = [phase0, .. basePkg.Phases.Skip(1)] };
        var failingStore = new FailingUpsertStore(Path.Combine(_root, "failing.db"));
        await failingStore.InitializeAsync(ct);
        var gateway = new TestGateway();
        var tts = new TestTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "test-model", AutoRead = false },
            new HostIntentRouter(),
            new CommandDispatcher(failingStore),
            failingStore,
            tts);

        await host.LoadPackageAsync(pkg);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => host.CheckpointItems.Count == 1, ct);

        await host.SetCheckpointSolvedAsync(0, "动机", true);
        Assert.Equal("进度没有保存成功。", host.Status);
        Assert.False(host.CheckpointItems[0].Solved);
        failingStore.Dispose();
    }

    [Fact]
    public async Task Proactive_speech_switch_defaults_to_off_persists_and_controls_forecast_independently_of_autonomy_mode()
    {
        var ct = TestContext.Current.CancellationToken;
        var settingsPath = Path.Combine(_root, "legacy-settings.json");
        await File.WriteAllTextAsync(settingsPath, """{"MagpieBaseUri":"http://127.0.0.1:4310/"}""", ct);
        var settingsStore = new SettingsStore(settingsPath, Path.Combine(_root, "secrets"));
        var loaded = await settingsStore.LoadAsync(ct);
        Assert.False(loaded.ProactiveSpeechEnabled);

        await settingsStore.SaveAsync(loaded with { ProactiveSpeechEnabled = true }, ct);
        Assert.True((await settingsStore.LoadAsync(ct)).ProactiveSpeechEnabled);

        // A disabled proactive switch must suppress all periodic prompts.
        var dbOff = Path.Combine(_root, "proactive-off.db");
        var storeOff = new SessionStore(dbOff);
        await storeOff.InitializeAsync(ct);
        var gwOff = new TestGateway { NextReply = "甲，请发言。" };
        var settingsOff = ToolSettings.Default with { ModelId = "test-model", AutoRead = false, HostAutonomyMode = HostAutonomyMode.Assisted };
        using var hostOff = new HostViewModel(
            new HostDirector(gwOff, new TestTts()),
            () => settingsOff,
            new HostIntentRouter(),
            new CommandDispatcher(storeOff),
            storeOff,
            new TestTts(),
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromMilliseconds(20),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        Assert.False(hostOff.ProactiveSpeechEnabled);
        await hostOff.LoadDemoAsync();
        for (var i = 0; i < 4; i++)
        {
            hostOff.InputText = $"发言 {i + 1}";
            await hostOff.SendAsync();
        }

        var normalCallsAfterTurns = gwOff.Requests.Count;
        await Task.Delay(120, ct);
        Assert.Equal(normalCallsAfterTurns, gwOff.Requests.Count);

        // 2. Manual 档 + 开关开：也会请求模型
        var dbOn = Path.Combine(_root, "proactive-on.db");
        var storeOn = new SessionStore(dbOn);
        await storeOn.InitializeAsync(ct);
        var gwOn = new TestGateway { NextReply = "请大家继续分析时间线。" };
        var settingsOn = ToolSettings.Default with
        {
            ModelId = "test-model",
            AutoRead = false,
            HostAutonomyMode = HostAutonomyMode.Manual,
            ProactiveSpeechEnabled = true,
        };
        using var hostOn = new HostViewModel(
            new HostDirector(gwOn, new TestTts()),
            () => settingsOn,
            new HostIntentRouter(),
            new CommandDispatcher(storeOn),
            storeOn,
            new TestTts(),
            proactiveOptions: new ProactiveOptions
            {
                CheckInterval = TimeSpan.FromMilliseconds(20),
                SilenceTimeout = TimeSpan.Zero,
                SelfCorrectionWindow = TimeSpan.Zero,
            });
        Assert.True(hostOn.ProactiveSpeechEnabled);
        await hostOn.LoadDemoAsync();
        for (var i = 0; i < 4; i++)
        {
            hostOn.InputText = $"发言 {i + 1}";
            await hostOn.SendAsync();
        }

        await WaitUntilAsync(() => gwOn.ProactiveCalls >= 1, ct);
        storeOff.Dispose();
        storeOn.Dispose();
    }

    private static async Task WaitUntilAsync(Func<bool> condition, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(5));
        while (!condition())
        {
            await Task.Delay(20, timeout.Token);
        }
    }

    private sealed class TestGateway : IMagpieGateway
    {
        public string NextReply { get; set; } = "收到。";
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public int ProactiveCalls { get; private set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            var isProactive = request.Messages.Count > 0
                && request.Messages[^1].Content.Contains("主动控场预判", StringComparison.Ordinal);
            if (isProactive)
            {
                ProactiveCalls++;
            }
            return Task.FromResult(NextReply);
        }

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            var reply = await CompleteAsync(request, cancellationToken);
            yield return new MagpieStreamChunk(reply);
        }
    }

    private sealed class TestTts : ITtsService
    {
        public int SpeakCalls { get; private set; }
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpeakCalls++;
            return Task.CompletedTask;
        }
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpeakCalls++;
            return Task.CompletedTask;
        }
        public void Stop() { }
    }

    private sealed class FailingUpsertStore(string dbPath) : ISessionStore, IDisposable
    {
        private readonly SessionStore _inner = new(dbPath);
        public Task InitializeAsync(CancellationToken cancellationToken) => _inner.InitializeAsync(cancellationToken);
        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string commandId, CancellationToken cancellationToken) =>
            _inner.FindReceiptAsync(sessionId, commandId, cancellationToken);
        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) =>
            _inner.LoadSessionAsync(sessionId, cancellationToken);
        public Task CommitAsync(Session current, Session next, GameCommand command, GameEvent gameEvent, OperationReceipt receipt, CancellationToken cancellationToken) =>
            _inner.CommitAsync(current, next, command, gameEvent, receipt, cancellationToken);
        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            _inner.ReadEventsAsync(sessionId, cancellationToken);
        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) =>
            _inner.ListSessionsAsync(cancellationToken);
        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) =>
            _inner.SaveSessionAsync(session, cancellationToken);
        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            _inner.LoadDmConversationAsync(sessionId, cancellationToken);
        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            _inner.SaveDmConversationAsync(sessionId, snapshot, cancellationToken);
        public Task<IReadOnlyList<CheckpointProgress>> ReadCheckpointProgressAsync(string sessionId, CancellationToken cancellationToken) =>
            _inner.ReadCheckpointProgressAsync(sessionId, cancellationToken);
        public Task UpsertCheckpointProgressAsync(string sessionId, CheckpointProgress progress, CancellationToken cancellationToken) =>
            throw new IOException("simulated disk failure");
        public void Dispose() => _inner.Dispose();
    }
}
