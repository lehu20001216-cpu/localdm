using System.Collections.Concurrent;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class WhisperPrivateDispatchCommitTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-whisper-dispatch-" + Guid.NewGuid().ToString("N"));

    public WhisperPrivateDispatchCommitTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
            {
                Directory.Delete(_root, recursive: true);
            }
        }
        catch (IOException)
        {
            // 临时目录清理由系统回收即可。
        }
    }

    [Fact]
    public async Task Stale_whisper_with_private_clue_and_audio_writes_zero_dispatches_and_leaves_memory_clean()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;

        // 1. 过期私聊提议私发线索卡：commitIfCurrent 返回 null（模拟座位切换或代次过期）
        fixture.Gateway.NextReply = "给你这张线索卡。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var staleClue = await host.ReplyWhisperForTabletAsync(
            sessionId,
            "role-a",
            "把我的专属信件发给我",
            static append => append(
                static () => false,
                static (isCurrent, commit) =>
                {
                    if (!isCurrent()) return false;
                    commit();
                    return true;
                }),
            ct);

        Assert.Null(staleClue);
        Assert.Empty(host.PrivateClueReceipts);
        Assert.Empty(await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct));
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-a", ct));

        // 2. 过期私聊提议私发音频：commitIfCurrent 返回 null
        fixture.Gateway.NextReply = "请你听这段暗室录音。\n〔提议：私发音频|角色=role-a|id=cue-a〕";
        var staleAudio = await host.ReplyWhisperForTabletAsync(
            sessionId,
            "role-a",
            "我要听暗室录音",
            static append => append(
                static () => false,
                static (isCurrent, commit) =>
                {
                    if (!isCurrent()) return false;
                    commit();
                    return true;
                }),
            ct);

        Assert.Null(staleAudio);
        Assert.True(host.HasUndispatchedPrivateAudio);
        Assert.Empty(host.PrivateClueReceipts);
        Assert.Empty(await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct));
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-a", ct));

        // 3. 资产未被误标为已派发：后续有效私聊仍可正常送达并落盘
        fixture.Gateway.NextReply = "现在把线索卡发给你。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var committedClue = await host.ReplyWhisperAsync(sessionId, "role-a", "再发一次信件", ct);
        Assert.True(committedClue.Sequence > 0);
        Assert.Single(host.PrivateClueReceipts, r => r.RoleId == "role-a" && r.CardId == "card-priv-a");

        var sentAudio = await host.DispatchPhasePrivateAudioAsync(ct);
        Assert.Equal(2, sentAudio);
        Assert.False(host.HasUndispatchedPrivateAudio);
    }

    [Fact]
    public async Task Stale_whisper_from_restarted_session_writes_zero_private_dispatches()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;

        var requestStarted = fixture.Gateway.ArmNextRequestGate(gate);
        fixture.Gateway.NextReply = "给你这张线索卡。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var inflight = host.ReplyWhisperAsync(sessionId, "role-a", "旧局发出的私聊", ct);
        await requestStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        await host.RestartPackageAsync(pkg);
        gate.TrySetResult();

        var ex = await Assert.ThrowsAsync<DomainRuleException>(() => inflight);
        Assert.Equal(DomainErrorCode.PACKAGE_MISMATCH, ex.Code);
        Assert.Empty(host.PrivateClueReceipts);
        Assert.Empty(await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct));
        Assert.Empty(await fixture.Store.ReadPrivateMessagesAsync(sessionId, "role-a", ct));
    }

    [Fact]
    public async Task Committed_whisper_with_private_clue_records_committed_message_sequence()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "请查看你的专属信件。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var committed = await host.ReplyWhisperAsync(sessionId, "role-a", "给我专属信件", ct);

        Assert.True(committed.Sequence > 0);
        var dispatches = await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct);
        var clueDispatch = Assert.Single(dispatches);
        Assert.Equal(PrivateAssetDispatchKind.Clue, clueDispatch.AssetKind);
        Assert.Equal("card-priv-a", clueDispatch.AssetId);
        Assert.Equal("role-a", clueDispatch.RoleId);
        Assert.Equal(committed.Sequence, clueDispatch.DeliverySequence);

        var receipt = Assert.Single(host.PrivateClueReceipts);
        Assert.Equal("role-a", receipt.RoleId);
        Assert.Equal("card-priv-a", receipt.CardId);
    }

    [Fact]
    public async Task Committed_whisper_with_private_audio_records_committed_message_sequence()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "请你听这段暗室录音。\n〔提议：私发音频|角色=role-a|id=cue-a〕";
        var committed = await host.ReplyWhisperAsync(sessionId, "role-a", "给我暗室录音", ct);

        Assert.True(committed.Sequence > 0);
        var dispatches = await fixture.Store.ReadPrivateAssetDispatchesAsync(sessionId, ct);
        var audioDispatch = Assert.Single(dispatches);
        Assert.Equal(PrivateAssetDispatchKind.Audio, audioDispatch.AssetKind);
        Assert.Equal("cue-a", audioDispatch.AssetId);
        Assert.Equal("role-a", audioDispatch.RoleId);
        Assert.Equal(committed.Sequence, audioDispatch.DeliverySequence);
    }

    [Fact]
    public async Task Private_dispatch_notifications_marshal_onto_ui_dispatcher_when_called_from_background_thread()
    {
        var ct = TestContext.Current.CancellationToken;
        using var sta = StaDispatcherHost.Start(ct);
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        host.UiDispatcherOverride = sta.Dispatcher;
        var sessionId = host.Session.Session!.SessionId;

        var observed = new ConcurrentQueue<(string? PropertyName, int ThreadId)>();
        host.PropertyChanged += (_, args) =>
            observed.Enqueue((args.PropertyName, Environment.CurrentManagedThreadId));

        // 1. 从后台线程触发私发线索卡
        fixture.Gateway.NextReply = "请查看线索。\n〔提议：私发线索|角色=role-a|id=card-priv-a〕";
        var clueThreadId = await Task.Run(async () =>
        {
            var tid = Environment.CurrentManagedThreadId;
            var msg = await host.ReplyWhisperAsync(sessionId, "role-a", "后台发线索", ct);
            Assert.True(msg.Sequence > 0);
            return tid;
        }, ct);
        Assert.NotEqual(sta.ThreadId, clueThreadId);

        // 2. 从后台线程触发私发音频
        fixture.Gateway.NextReply = "请听录音。\n〔提议：私发音频|角色=role-a|id=cue-a〕";
        var audioThreadId = await Task.Run(async () =>
        {
            var tid = Environment.CurrentManagedThreadId;
            var msg = await host.ReplyWhisperAsync(sessionId, "role-a", "后台发音频", ct);
            Assert.True(msg.Sequence > 0);
            return tid;
        }, ct);
        Assert.NotEqual(sta.ThreadId, audioThreadId);

        sta.Flush();

        var events = observed.ToArray();
        var clueEvents = events.Where(e => e.PropertyName == nameof(HostViewModel.PrivateClueReceipts)).ToArray();
        var audioFlagEvents = events.Where(e => e.PropertyName == nameof(HostViewModel.HasUndispatchedPrivateAudio)).ToArray();
        var audioTextEvents = events.Where(e => e.PropertyName == nameof(HostViewModel.PrivateAudioProgressText)).ToArray();

        Assert.NotEmpty(clueEvents);
        Assert.NotEmpty(audioFlagEvents);
        Assert.NotEmpty(audioTextEvents);
        Assert.All(clueEvents, e => Assert.Equal(sta.ThreadId, e.ThreadId));
        Assert.All(audioFlagEvents, e => Assert.Equal(sta.ThreadId, e.ThreadId));
        Assert.All(audioTextEvents, e => Assert.Equal(sta.ThreadId, e.ThreadId));
    }

    [Fact]
    public async Task RequireWhisperSession_uses_atomic_ReadSnapshot_and_rejects_detached_or_mismatched_sessions()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = CreateMultiRolePackage();
        using var fixture = await CreateHostAsync(pkg, HostAutonomyMode.Assisted, ct);
        var host = fixture.Host;
        var sessionId = host.Session.Session!.SessionId;

        // 行为校验：正常会话可读，sessionId 不匹配或已 Detach 时抛出对应 DomainRuleException
        Assert.Empty(await host.ReadWhispersAsync(sessionId, "role-a", ct));

        var mismatch = await Assert.ThrowsAsync<DomainRuleException>(() =>
            host.ReadWhispersAsync("other-session-id", "role-a", ct));
        Assert.Equal(DomainErrorCode.PACKAGE_MISMATCH, mismatch.Code);

        var badRole = await Assert.ThrowsAsync<DomainRuleException>(() =>
            host.ReadWhispersAsync(sessionId, "unknown-role", ct));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, badRole.Code);

        host.Session.Detach();
        var detached = await Assert.ThrowsAsync<DomainRuleException>(() =>
            host.ReadWhispersAsync(sessionId, "role-a", ct));
        Assert.Equal(DomainErrorCode.NOT_READY, detached.Code);

        // 源码不变式校验：RequireWhisperSession 必须通过单次 _session.ReadSnapshot() 获取原子快照，禁止分读 _session.Package / _session.Session
        var hostViewModelPath = Path.Combine(
            FindRepoRoot(),
            "src", "LocalDm.App", "ViewModels", "HostViewModel.cs");
        var source = await File.ReadAllTextAsync(hostViewModelPath, ct);
        var match = Regex.Match(
            source,
            @"private\s+\(ScriptPackage\s+Package,\s*Session\s+Session\)\s+RequireWhisperSession\s*\([^)]*\)\s*\{(?<body>[\s\S]*?)\n\s*\}",
            RegexOptions.CultureInvariant);
        Assert.True(match.Success, "Could not locate RequireWhisperSession in HostViewModel.cs.");
        var body = match.Groups["body"].Value;
        Assert.Contains("_session.ReadSnapshot()", body, StringComparison.Ordinal);
        Assert.DoesNotContain("_session.Package", body, StringComparison.Ordinal);
        Assert.DoesNotContain("_session.Session", body, StringComparison.Ordinal);
    }

    private static string FindRepoRoot([CallerFilePath] string sourceFile = "")
    {
        string?[] candidates =
        [
            Path.GetDirectoryName(sourceFile),
            Directory.GetCurrentDirectory(),
            AppContext.BaseDirectory,
        ];
        foreach (var start in candidates)
        {
            if (string.IsNullOrWhiteSpace(start))
            {
                continue;
            }

            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
                {
                    return dir.FullName;
                }

                dir = dir.Parent;
            }
        }

        throw new InvalidOperationException("Could not locate repository root containing LocalDm.slnx.");
    }

    private async Task<TestFixture> CreateHostAsync(
        ScriptPackage pkg,
        HostAutonomyMode mode,
        CancellationToken ct)
    {
        var dbPath = Path.Combine(_root, Guid.NewGuid().ToString("N") + ".db");
        var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);
        var gateway = new ScriptedGateway();
        var tts = new SilentTts();
        var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, HostAutonomyMode = mode },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(pkg);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilIdleAsync(host, ct);
        return new TestFixture(store, gateway, host);
    }

    private static async Task WaitUntilIdleAsync(HostViewModel host, CancellationToken ct)
    {
        for (var i = 0; i < 150 && host.IsBusy; i++)
        {
            await Task.Delay(20, ct);
        }

        Assert.False(host.IsBusy);
    }

    private static ScriptPackage CreateMultiRolePackage()
    {
        var basePkg = SyntheticPackage.Create();
        var phase = new ScriptPhase
        {
            PhaseId = "phase-search",
            Title = "暗室搜证",
            PublicSegmentIds = ["seg-search"],
            AllowedActions = [PublicAction.Start, PublicAction.Advance, PublicAction.ReleaseMaterials, PublicAction.Pause],
            Conditions = ["完成单独听音"],
            MaterialIds = ["M1"],
            IsVotePhase = false,
            IsRevealPhase = false,
            SourceSpanIds = ["s2"],
            AudioCues =
            [
                new PhaseAudioCue("cue-a", "spoiler", "audio/a.mp3", "A 的暗室录音", "role-a"),
                new PhaseAudioCue("cue-b", "spoiler", "audio/b.mp3", "B 的暗室录音", "role-b"),
            ],
        };
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["card-priv-a"] = new()
                {
                    CardId = "card-priv-a",
                    DisplayName = "A 的专属信件",
                    GroupName = "M1",
                    SourceOrder = 1,
                    FrontAssetId = "a-priv-a",
                    RecipientRoleId = "role-a",
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["M1"] = new() { GroupName = "M1", Readiness = TabletGroupReadiness.Ready },
            },
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
            {
                ["a-priv-a"] = new()
                {
                    AssetId = "a-priv-a",
                    RelativePath = "a-priv-a.png",
                    ContentHash = new string('1', 64),
                    Kind = TabletAssetKind.CardFront,
                    SourceFileId = "synthetic-file",
                    SourcePageNumber = 1,
                },
            },
        };

        return basePkg with
        {
            Roles =
            [
                new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "A", SourceSpanIds = ["s6"] },
                new RoleIndex { RoleId = "role-b", PrivateMaterialRef = "B", SourceSpanIds = ["s6"] },
            ],
            Phases = [phase, .. basePkg.Phases.Skip(2)],
            Tablet = manifest,
        };
    }

    private sealed class TestFixture(SessionStore store, ScriptedGateway gateway, HostViewModel host) : IDisposable
    {
        public SessionStore Store { get; } = store;
        public ScriptedGateway Gateway { get; } = gateway;
        public HostViewModel Host { get; } = host;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
        }
    }

    private sealed class ScriptedGateway : IMagpieGateway
    {
        private (TaskCompletionSource Started, TaskCompletionSource Gate)? _armedGate;
        public string NextReply { get; set; } = "收到。";

        public TaskCompletionSource ArmNextRequestGate(TaskCompletionSource gate)
        {
            var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            lock (this)
            {
                _armedGate = (started, gate);
            }

            return started;
        }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["synthetic-model"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            (TaskCompletionSource Started, TaskCompletionSource Gate)? armed;
            lock (this)
            {
                armed = _armedGate;
                _armedGate = null;
            }

            if (armed is { } pair)
            {
                pair.Started.TrySetResult();
                await pair.Gate.Task.WaitAsync(cancellationToken);
            }

            return NextReply;
        }
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
