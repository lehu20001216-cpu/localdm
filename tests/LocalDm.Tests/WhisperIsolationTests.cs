using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

[Trait("Category", "Heavy")]
public sealed class WhisperIsolationTests : IDisposable
{
    private const string RoleABook = "合成角色A角色本专属内容";
    private const string RoleBBook = "合成角色B角色本绝密内容";
    private const string RoleAHistory = "合成角色A私聊历史内容";
    private const string RoleBHistory = "合成角色B私聊绝密历史";
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-whisper-" + Guid.NewGuid().ToString("N"));

    public WhisperIsolationTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 测试清理失败不影响断言结论。
        }
    }

    [Fact]
    public void Private_whisper_context_contains_public_context_and_only_its_own_role_data()
    {
        var history = new[]
        {
            new MagpieMessage { Role = "user", Content = RoleAHistory },
            new MagpieMessage { Role = "assistant", Content = "合成角色A私聊回复" },
        };
        var messages = BuildPrivateWhisperMessages(SyntheticPackageWithTwoRoles(), SyntheticPackage.StartedSession(), "role-a", history, "合成角色A当前问题");
        var bytes = JsonSerializer.SerializeToUtf8Bytes(messages, RelaxedJson);

        AssertContains(bytes, SyntheticPackage.PublicIntro);
        AssertContains(bytes, RoleABook);
        AssertContains(bytes, RoleAHistory);
        AssertContains(bytes, "合成角色A当前问题");
        AssertDoesNotContain(bytes, RoleBBook);
        AssertDoesNotContain(bytes, RoleBHistory);
        AssertDoesNotContain(bytes, SyntheticPackage.ClueCardText);
        AssertDoesNotContain(bytes, SyntheticPackage.PublicTruth);
    }

    [Fact]
    public void Card_inspected_ledger_is_visible_to_public_host_and_strictly_isolated_in_private_whisper()
    {
        var basePkg = SyntheticPackageWithTwoRoles();
        var package = basePkg with
        {
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = new string('a', 64),
                Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
                {
                    ["card-pub-1"] = new()
                    {
                        CardId = "card-pub-1",
                        DisplayName = "公开码头公告",
                        GroupName = "M1",
                        SourceOrder = 1,
                        FrontAssetId = "a-pub",
                        PreparationState = TabletCardPreparationState.Ready,
                    },
                    ["card-a1"] = new()
                    {
                        CardId = "card-a1",
                        DisplayName = "角色A秘密日记",
                        GroupName = "M1",
                        SourceOrder = 2,
                        FrontAssetId = "a-a1",
                        PreparationState = TabletCardPreparationState.Ready,
                    },
                    ["card-b1"] = new()
                    {
                        CardId = "card-b1",
                        DisplayName = "角色B绝密船票",
                        GroupName = "M1",
                        SourceOrder = 3,
                        FrontAssetId = "a-b1",
                        PreparationState = TabletCardPreparationState.Ready,
                    },
                },
                Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal),
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal),
            },
        };

        var session = SyntheticPackage.StartedSession() with
        {
            EpistemicLedger = new EpistemicLedger
            {
                PubliclyOpenedCardIds = System.Collections.Immutable.ImmutableHashSet.Create(StringComparer.Ordinal, "card-pub-1"),
                CardInspectedByRole = System.Collections.Immutable.ImmutableDictionary.CreateRange(
                    StringComparer.Ordinal,
                    [
                        new KeyValuePair<string, System.Collections.Immutable.ImmutableHashSet<string>>(
                            "role-a",
                            System.Collections.Immutable.ImmutableHashSet.Create(StringComparer.Ordinal, "card-a1")),
                        new KeyValuePair<string, System.Collections.Immutable.ImmutableHashSet<string>>(
                            "role-b",
                            System.Collections.Immutable.ImmutableHashSet.Create(StringComparer.Ordinal, "card-b1")),
                    ]),
            },
        };

        // 1. 公屏主持人上下文包含所有角色的看卡记录，且与已公开翻开线索区分表达
        var publicMessages = HostNarration.BuildAskMessages(package, session, "谁看过了什么？", modelId: "synthetic-model");
        var publicContext = publicMessages[^1].Content;
        Assert.Contains("手动标记（不能作为翻开依据）的公开线索卡 ID：card-pub-1", publicContext, StringComparison.Ordinal);
        Assert.Contains("各角色已点开查看的线索卡：", publicContext, StringComparison.Ordinal);
        Assert.Contains("role-a：角色A秘密日记（id=card-a1）", publicContext, StringComparison.Ordinal);
        Assert.Contains("role-b：角色B绝密船票（id=card-b1）", publicContext, StringComparison.Ordinal);

        // 2. 私聊 role-a 上下文只能看到 role-a 自己的看卡记录，绝不泄露 role-b 看过什么卡
        var whisperA = BuildPrivateWhisperMessages(package, session, "role-a", [], "我刚才看了什么？");
        var whisperABytes = JsonSerializer.SerializeToUtf8Bytes(whisperA, RelaxedJson);
        AssertContains(whisperABytes, "你已点开查看的线索卡：角色A秘密日记（id=card-a1）");
        AssertContains(whisperABytes, "card-pub-1");
        AssertDoesNotContain(whisperABytes, "card-b1");
        AssertDoesNotContain(whisperABytes, "角色B绝密船票");
        AssertDoesNotContain(whisperABytes, "各角色已点开查看的线索卡");

        // 3. 私聊 role-b 上下文只能看到 role-b 自己的看卡记录，绝不泄露 role-a 看过什么卡
        var whisperB = BuildPrivateWhisperMessages(package, session, "role-b", [], "我刚才看了什么？");
        var whisperBBytes = JsonSerializer.SerializeToUtf8Bytes(whisperB, RelaxedJson);
        AssertContains(whisperBBytes, "你已点开查看的线索卡：角色B绝密船票（id=card-b1）");
        AssertDoesNotContain(whisperBBytes, "card-a1");
        AssertDoesNotContain(whisperBBytes, "角色A秘密日记");
    }

    [Fact]
    public void Private_whisper_context_carries_current_phase_rules_and_errata_without_leaking_other_secrets()
    {
        // 当前环节带主持规则与勘误；另有一条真相段与别的角色本，都不该出现在私聊上下文里。
        var basePackage = SyntheticPackageWithTwoRoles();
        var truthSegment = new CanonicalSegment
        {
            SegmentId = "seg-truth-secret",
            OriginalText = "TRUTH-SECRET 真正的凶手是谁",
            SourceSpanIds = [basePackage.Spans[0].SpanId],
            Visibility = SegmentVisibility.Truth,
        };
        var currentPhase = basePackage.Phases[0] with
        {
            PhaseRules = ["WHISPER-RULE 这一环只答自己的事"],
            PhaseErrata = ["WHISPER-ERRATA 资料把年份印错了"],
        };
        var package = basePackage with
        {
            Segments = [.. basePackage.Segments, truthSegment],
            Phases = [currentPhase, .. basePackage.Phases.Skip(1)],
        };
        var session = SyntheticPackage.StartedSession() with { CurrentPhaseId = currentPhase.PhaseId };

        var whisper = BuildPrivateWhisperMessages(package, session, "role-a", [], "这一环我该干嘛？");
        var bytes = JsonSerializer.SerializeToUtf8Bytes(whisper, RelaxedJson);

        AssertContains(bytes, "WHISPER-RULE");
        AssertContains(bytes, "WHISPER-ERRATA");
        // 别的角色的角色本、真相段都不得进入这个角色的私聊上下文。
        AssertDoesNotContain(bytes, RoleBBook);
        AssertDoesNotContain(bytes, "TRUTH-SECRET");
    }

    [Fact]
    public async Task Legacy_sqlite_archive_gets_private_messages_table_without_losing_existing_tables()
    {
        var dbPath = Path.Combine(_root, "legacy.db");
        await using (var connection = new SqliteConnection($"Data Source={dbPath};Pooling=False"))
        {
            await connection.OpenAsync(TestContext.Current.CancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = """
                CREATE TABLE sessions (
                    session_id TEXT NOT NULL PRIMARY KEY,
                    package_id TEXT NOT NULL,
                    package_version TEXT NOT NULL,
                    manifest_hash TEXT NOT NULL,
                    state INTEGER NOT NULL,
                    current_phase_id TEXT,
                    revision INTEGER NOT NULL,
                    released_materials TEXT NOT NULL DEFAULT '[]',
                    vote_summary TEXT,
                    resume_state INTEGER,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE dm_conversations (
                    session_id TEXT NOT NULL PRIMARY KEY,
                    snapshot_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                INSERT INTO dm_conversations (session_id, snapshot_json, updated_at)
                VALUES ('legacy-session', '{}', '2026-01-01T00:00:00.0000000+00:00');
                """;
            await command.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
        }

        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        await using var verify = new SqliteConnection($"Data Source={dbPath};Pooling=False");
        await verify.OpenAsync(TestContext.Current.CancellationToken);
        Assert.Equal(1L, await ScalarLongAsync(verify, "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'private_messages'"));
        Assert.Equal(1L, await ScalarLongAsync(verify, "SELECT COUNT(*) FROM dm_conversations WHERE session_id = 'legacy-session'"));
        var columns = await ReadColumnNamesAsync(verify, "private_messages");
        Assert.Contains("session_id", columns);
        Assert.Contains("role_id", columns);
        Assert.Contains("sequence", columns);
        Assert.Contains("role", columns);
        Assert.Contains("content", columns);
    }

    [Fact]
    public async Task Whisper_persistence_stays_out_of_public_messages_and_memo_and_never_uses_pc_tts()
    {
        var package = SyntheticPackageWithTwoRoles();
        var dbPath = Path.Combine(_root, "sessions.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gateway = new SyntheticGateway();
        var tts = new CountingTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "synthetic-model" },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(package);

        var replyA = await ReplyWhisperAsync(host, "role-a", RoleAHistory);
        var replyB = await ReplyWhisperAsync(host, "role-b", RoleBHistory);
        var replyAAgain = await ReplyWhisperAsync(host, "role-a", "合成角色A第二条私聊");

        Assert.Equal(SyntheticGateway.Reply, replyA);
        Assert.Equal(SyntheticGateway.Reply, replyB);
        Assert.Equal(SyntheticGateway.Reply, replyAAgain);
        Assert.False(host.IsBusy);
        Assert.Equal(0, tts.SpeakCount);
        Assert.Equal(0, tts.ReplayCount);
        Assert.DoesNotContain(gateway.Requests[^1].Messages, message => message.Content.Contains(RoleBBook, StringComparison.Ordinal));
        Assert.DoesNotContain(gateway.Requests[^1].Messages, message => message.Content.Contains(RoleBHistory, StringComparison.Ordinal));
        Assert.Contains(gateway.Requests[^1].Messages, message => message.Content.Contains(RoleAHistory, StringComparison.Ordinal));

        var publicBytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            Messages = host.Messages.Select(message => message.Text).ToArray(),
            host.Conversation.Memo,
        }, RelaxedJson);
        AssertDoesNotContain(publicBytes, "private_messages");
        AssertDoesNotContain(publicBytes, RoleAHistory);
        AssertDoesNotContain(publicBytes, SyntheticGateway.Reply);
        AssertDoesNotContain(publicBytes, RoleBBook);
        AssertDoesNotContain(publicBytes, RoleBHistory);

        var sessionId = host.Session.Session!.SessionId;
        var privateRowsA = await ReadPrivateRowsAsync(dbPath, sessionId, "role-a");
        var privateRowsB = await ReadPrivateRowsAsync(dbPath, sessionId, "role-b");
        Assert.Contains(privateRowsA, row => row.Contains(RoleAHistory, StringComparison.Ordinal));
        Assert.DoesNotContain(privateRowsA, row => row.Contains("合成角色B", StringComparison.Ordinal) || row.Contains(RoleBBook, StringComparison.Ordinal));
        Assert.Contains(privateRowsB, row => row.Contains(RoleBHistory, StringComparison.Ordinal));

        await store.DeleteSessionAsync(sessionId, TestContext.Current.CancellationToken);
        Assert.Empty(await ReadPrivateRowsAsync(dbPath, sessionId, "role-a"));
    }

    [Fact]
    public async Task Private_whisper_does_not_hold_the_public_speech_busy_gate()
    {
        using var store = new SessionStore(Path.Combine(_root, "parallel.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gateway = new SyntheticGateway { FirstRequestGate = gate };
        var tts = new CountingTts();
        var settings = ToolSettings.Default with { ModelId = "synthetic-model", AutoRead = false, TabletMentionOnly = false };
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(SyntheticPackageWithTwoRoles());

        var sessionId = host.Session.Session!.SessionId;
        var privateReply = host.ReplyWhisperAsync(
            sessionId,
            "role-a",
            "合成角色A正在等待的私聊问题",
            TestContext.Current.CancellationToken);
        await gateway.FirstRequestStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.False(host.IsBusy);

        var publicAck = host.SubmitTabletSpeech("合成角色A", "公屏发言不等待私聊完成");
        Assert.Equal(TabletSpeechOutcome.Accepted, publicAck.Outcome);
        await publicAck.Completion.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        Assert.False(privateReply.IsCompleted);
        Assert.Contains(host.Messages, message => message.Text.Contains("公屏发言不等待私聊完成", StringComparison.Ordinal));
        Assert.Equal(0, tts.SpeakCount);

        gate.TrySetResult();
        await privateReply;
    }

    [Fact]
    public async Task Late_whisper_from_reopened_same_package_does_not_write_to_new_session()
    {
        var package = SyntheticPackageWithTwoRoles();
        var dbPath = Path.Combine(_root, "reopened-whisper.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gateway = new SyntheticGateway { FirstRequestGate = gate };
        var tts = new CountingTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "synthetic-model" },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(package);

        var sessionId = host.Session.Session!.SessionId;
        var oldReply = host.ReplyWhisperAsync(
            sessionId,
            "role-a",
            "旧局迟到的私聊问题",
            TestContext.Current.CancellationToken);
        await gateway.FirstRequestStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        await host.RestartPackageAsync(package);

        Assert.Equal(sessionId, host.Session.Session!.SessionId);
        Assert.Empty(await store.ReadPrivateMessagesAsync(sessionId, "role-a", TestContext.Current.CancellationToken));

        gate.TrySetResult();
        await Assert.ThrowsAsync<DomainRuleException>(() => oldReply);
        Assert.Empty(await store.ReadPrivateMessagesAsync(sessionId, "role-a", TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Whisper_reply_does_not_persist_after_device_claim_changes_during_generation()
    {
        var dbPath = Path.Combine(_root, "released-whisper.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var state = new TabletSpikeState(new SyntheticTabletContent());
        Assert.True(state.TryClaim("device-a", "role-a"));
        var identity = state.CaptureTaskIdentity("synthetic-session", "device-a");
        var whisper = new DelayedSqliteTabletWhisper(store);
        var speech = new TabletSpeechService(state, new NoTabletSpeech(), TimeProvider.System);
        var events = new TabletEventStream(
            new EmptyTabletUiSource(), new SyntheticPublicFeed(), speech, state);
        var service = new TabletWhisperService(state, whisper, events);

        var pending = service.ReplyAsync("device-a", identity, "旧认领发出的私聊", TestContext.Current.CancellationToken);
        await whisper.GenerationStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        state.Release("device-a");
        whisper.GenerationGate.TrySetResult();

        var result = await pending;
        Assert.Equal(409, result.HttpStatus);
        Assert.Equal("STALE_SESSION", result.Code);
        Assert.Empty(await store.ReadPrivateMessagesAsync("synthetic-session", "role-a", TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Whisper_reply_rolls_back_when_claim_changes_after_final_check_before_commit()
    {
        using var store = new SessionStore(Path.Combine(_root, "claim-swap-before-commit.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var state = new TabletSpikeState(new SyntheticTabletContent());
        Assert.True(state.TryClaim("device-a", "role-a"));
        var identity = state.CaptureTaskIdentity("synthetic-session", "device-a");
        store.FaultInjector = point =>
        {
            if (point != TransactionFaultPoint.BeforeCommit) return;
            state.Release("device-a");
            Assert.True(state.TryClaim("device-b", "role-a"));
        };
        var whisper = new DelayedSqliteTabletWhisper(store);
        var speech = new TabletSpeechService(state, new NoTabletSpeech(), TimeProvider.System);
        var events = new TabletEventStream(
            new EmptyTabletUiSource(), new SyntheticPublicFeed(), speech, state);
        var service = new TabletWhisperService(state, whisper, events);

        var pending = service.ReplyAsync("device-a", identity, "旧认领发出的私聊", TestContext.Current.CancellationToken);
        await whisper.GenerationStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        whisper.GenerationGate.TrySetResult();

        var result = await pending;

        Assert.Equal(409, result.HttpStatus);
        Assert.Equal("STALE_SESSION", result.Code);
        Assert.Empty(await store.ReadPrivateMessagesAsync("synthetic-session", "role-a", TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Slow_whisper_sqlite_commit_does_not_hold_the_public_snapshot_lock()
    {
        using var store = new SessionStore(Path.Combine(_root, "slow-whisper.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var state = new TabletSpikeState(new SyntheticTabletContent());
        Assert.True(state.TryClaim("device-a", "role-a"));
        var identity = state.CaptureTaskIdentity("synthetic-session", "device-a");
        var whisper = new DelayedSqliteTabletWhisper(store);
        var commitStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowCommit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        store.FaultInjector = point =>
        {
            if (point != TransactionFaultPoint.BeforePrivateMessageCommit) return;
            commitStarted.TrySetResult();
            allowCommit.Task.GetAwaiter().GetResult();
        };
        var speech = new TabletSpeechService(state, new NoTabletSpeech(), TimeProvider.System);
        var events = new TabletEventStream(
            new EmptyTabletUiSource(), new SyntheticPublicFeed(), speech, state);
        var service = new TabletWhisperService(state, whisper, events);

        var pending = Task.Factory.StartNew(
            () => service.ReplyAsync("device-a", identity, "正在延迟写盘的私聊", TestContext.Current.CancellationToken),
            CancellationToken.None,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default).Unwrap();
        await whisper.GenerationStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        whisper.GenerationGate.TrySetResult();
        await commitStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        var snapshot = Task.Factory.StartNew(
            () => state.CapturePublicTaskState("synthetic-session"),
            CancellationToken.None,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default);
        var stopwatch = System.Diagnostics.Stopwatch.StartNew();
        var returnedBeforeCommit = await Task.WhenAny(
            snapshot, Task.Delay(250, TestContext.Current.CancellationToken)) == snapshot;
        var elapsed = stopwatch.Elapsed;
        allowCommit.TrySetResult();

        await snapshot.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        var result = await pending.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Assert.True(returnedBeforeCommit, $"公屏快照等待了 {elapsed.TotalMilliseconds:F0} ms，私聊 Commit 尚未释放。");
        Assert.Equal(200, result.HttpStatus);
        Assert.Equal(2, (await store.ReadPrivateMessagesAsync("synthetic-session", "role-a", TestContext.Current.CancellationToken)).Count);
    }

    [Fact]
    public async Task V3_Whisper_endpoint_pushes_reply_only_to_the_sending_device_event_stream()
    {
        var contentRoot = Path.Combine(_root, "tablet-web");
        Directory.CreateDirectory(contentRoot);
        var whisper = new SyntheticTabletWhisper();
        await using var app = TabletWebHost.Create(
            new SyntheticTabletContent(),
            new SyntheticPublicFeed(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            whisper: whisper);
        var cancellationToken = TestContext.Current.CancellationToken;
        var port = await TabletTestEndpoint.StartAsync(app, cancellationToken);
        try
        {
            var baseAddress = new Uri($"http://127.0.0.1:{port}");
            using var clientA = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseAddress };
            using var clientB = new HttpClient(new HttpClientHandler { UseCookies = true }) { BaseAddress = baseAddress };

            Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-a", null, cancellationToken)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientB.PostAsync("/tablet/claim?roleId=role-b", null, cancellationToken)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientA.GetAsync("/tablet/catalog", cancellationToken)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clientB.GetAsync("/tablet/catalog", cancellationToken)).StatusCode);

            using var eventsA = await clientA.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            using var eventsB = await clientB.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            Assert.Equal(HttpStatusCode.OK, eventsA.StatusCode);
            Assert.Equal(HttpStatusCode.OK, eventsB.StatusCode);
            await using var streamA = await eventsA.Content.ReadAsStreamAsync(cancellationToken);
            await using var streamB = await eventsB.Content.ReadAsStreamAsync(cancellationToken);
            using var readerA = new StreamReader(streamA);
            using var readerB = new StreamReader(streamB);

            using var replyResponse = await clientA.PostAsJsonAsync("/tablet/whisper", new
            {
                text = "合成角色A的独立私聊问题",
                sessionId = "synthetic-session",
                generation = 0,
                roleId = "role-a",
            }, cancellationToken);
            Assert.Equal(HttpStatusCode.OK, replyResponse.StatusCode);
            Assert.Contains("synthetic-private-role-a-reply", await replyResponse.Content.ReadAsStringAsync(cancellationToken), StringComparison.Ordinal);

            var eventA = await ReadUntilAsync(readerA, "synthetic-private-role-a-reply", TimeSpan.FromSeconds(5), cancellationToken);
            var eventsBText = await ReadForAsync(readerB, TimeSpan.FromMilliseconds(500), cancellationToken);
            Assert.Contains("event: whisper", eventA, StringComparison.Ordinal);
            Assert.Contains("synthetic-private-role-a-reply", eventA, StringComparison.Ordinal);
            Assert.DoesNotContain("synthetic-private-role-a-reply", eventsBText, StringComparison.Ordinal);
            Assert.Equal("role-a", Assert.Single(whisper.Calls).RoleId);
        }
        finally
        {
            await app.StopAsync(cancellationToken);
        }
    }

    private static ScriptPackage SyntheticPackageWithTwoRoles()
    {
        var package = SyntheticPackage.Create();
        var roleBSpan = new SourceSpan
        {
            SpanId = "s9",
            FileId = "synthetic-file",
            PageNumber = 9,
            BlockNumber = 1,
            ToolLocator = "doc:synthetic/page:9/block:1",
            TextHash = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(RoleBBook))),
            OriginalText = RoleBBook,
        };
        var roleASpan = package.Spans.Single(span => span.SpanId == "s6") with { OriginalText = RoleABook };
        var roleASegment = package.Segments.Single(segment => segment.SegmentId == "seg-secret") with { OriginalText = RoleABook };
        var roleBSegment = new CanonicalSegment
        {
            SegmentId = "seg-role-b",
            OriginalText = RoleBBook,
            SourceSpanIds = [roleBSpan.SpanId],
            Visibility = SegmentVisibility.Private,
        };
        return package with
        {
            SourceFiles = [package.SourceFiles[0] with { PageCount = 9 }],
            Spans = package.Spans.Where(span => span.SpanId != roleASpan.SpanId).Append(roleASpan).Append(roleBSpan).ToArray(),
            Segments = package.Segments.Where(segment => segment.SegmentId != roleASegment.SegmentId).Append(roleASegment).Append(roleBSegment).ToArray(),
            Roles =
            [
                new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "合成角色A材料", SourceSpanIds = [roleASpan.SpanId] },
                new RoleIndex { RoleId = "role-b", PrivateMaterialRef = "合成角色B材料", SourceSpanIds = [roleBSpan.SpanId] },
            ],
        };
    }

    private static IReadOnlyList<MagpieMessage> BuildPrivateWhisperMessages(
        ScriptPackage package,
        Session session,
        string roleId,
        IReadOnlyList<MagpieMessage> history,
        string userText) =>
        HostNarration.BuildPrivateWhisperMessages(package, session, roleId, history, userText, "synthetic-model");

    private static async Task<string> ReplyWhisperAsync(HostViewModel host, string roleId, string text)
    {
        var sessionId = host.Session.Session!.SessionId;
        var message = await host.ReplyWhisperAsync(sessionId, roleId, text, TestContext.Current.CancellationToken);
        return message.Content;
    }

    private static async Task<long> ScalarLongAsync(SqliteConnection connection, string sql)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        return Convert.ToInt64(await command.ExecuteScalarAsync(TestContext.Current.CancellationToken), System.Globalization.CultureInfo.InvariantCulture);
    }

    private static async Task<IReadOnlyList<string>> ReadColumnNamesAsync(SqliteConnection connection, string table)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = $"PRAGMA table_info({table})";
        await using var reader = await command.ExecuteReaderAsync(TestContext.Current.CancellationToken);
        var columns = new List<string>();
        while (await reader.ReadAsync(TestContext.Current.CancellationToken))
        {
            columns.Add(reader.GetString(1));
        }

        return columns;
    }

    private static async Task<IReadOnlyList<string>> ReadPrivateRowsAsync(string dbPath, string sessionId, string roleId)
    {
        await using var connection = new SqliteConnection($"Data Source={dbPath};Pooling=False");
        await connection.OpenAsync(TestContext.Current.CancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT role || ':' || content FROM private_messages WHERE session_id = $session AND role_id = $role ORDER BY sequence";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$role", roleId);
        await using var reader = await command.ExecuteReaderAsync(TestContext.Current.CancellationToken);
        var rows = new List<string>();
        while (await reader.ReadAsync(TestContext.Current.CancellationToken))
        {
            rows.Add(reader.GetString(0));
        }

        return rows;
    }

    private static async Task<string> ReadUntilAsync(StreamReader reader, string marker, TimeSpan timeout, CancellationToken cancellationToken)
    {
        using var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        bounded.CancelAfter(timeout);
        var text = new StringBuilder();
        try
        {
            while (await reader.ReadLineAsync(bounded.Token) is { } line)
            {
                text.AppendLine(line);
                if (line.Contains(marker, StringComparison.Ordinal)) break;
            }
        }
        catch (OperationCanceledException)
        {
            // 超时后由调用方按已收内容判断。
        }

        return text.ToString();
    }

    private static async Task<string> ReadForAsync(StreamReader reader, TimeSpan duration, CancellationToken cancellationToken)
    {
        using var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        bounded.CancelAfter(duration);
        var text = new StringBuilder();
        try
        {
            while (await reader.ReadLineAsync(bounded.Token) is { } line)
            {
                text.AppendLine(line);
            }
        }
        catch (OperationCanceledException)
        {
            // 读完时间窗后再检查有没有收到其他设备的私聊内容。
        }

        return text.ToString();
    }

    private static void AssertContains(byte[] source, string value) => Assert.True(ContainsBytes(source, Encoding.UTF8.GetBytes(value)), $"JSON bytes did not contain '{value}'.");

    private static void AssertDoesNotContain(byte[] source, string value) => Assert.False(ContainsBytes(source, Encoding.UTF8.GetBytes(value)), $"JSON bytes unexpectedly contained '{value}'.");

    private static bool ContainsBytes(ReadOnlySpan<byte> source, ReadOnlySpan<byte> value) => source.IndexOf(value) >= 0;

    private static readonly JsonSerializerOptions RelaxedJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private sealed class SyntheticGateway : IMagpieGateway
    {
        public const string Reply = "合成主持私聊回复";
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public TaskCompletionSource? FirstRequestGate { get; init; }
        public TaskCompletionSource FirstRequestStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>(["synthetic-model"]);

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            if (Requests.Count == 1)
            {
                FirstRequestStarted.TrySetResult();
                if (FirstRequestGate is not null) await FirstRequestGate.Task.WaitAsync(cancellationToken);
            }

            return Reply;
        }
    }

    private sealed class CountingTts : ITtsService
    {
        public int SpeakCount { get; private set; }
        public int ReplayCount { get; private set; }
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "合成测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            SpeakCount++;
            return Task.CompletedTask;
        }

        public void Stop() { }

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken)
        {
            ReplayCount++;
            return Task.CompletedTask;
        }
    }

    private sealed class DelayedSqliteTabletWhisper(IPrivateMessageStore store) : ITabletWhisper
    {
        public TaskCompletionSource GenerationStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource GenerationGate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            store.ReadPrivateMessagesAsync(sessionId, roleId, cancellationToken);

        public async Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            GenerationStarted.TrySetResult();
            await GenerationGate.Task.WaitAsync(cancellationToken);
            return await commitIfCurrent((isCurrent, commit) => store.TryAppendPrivateTurnAsync(
                sessionId, roleId, text, "合成私聊回复", isCurrent, commit, cancellationToken));
        }
    }

    private sealed class NoTabletSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        public bool StopSpeaking() => false;
    }

    private sealed class SyntheticTabletContent : ITabletContent
    {
        public string StoryTitle => "合成私聊隔离测试本";
        public IReadOnlyList<TabletRole> Roles => [new("role-a", "合成角色A"), new("role-b", "合成角色B")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => new Dictionary<string, RoleBookText>(StringComparer.Ordinal);

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "application/octet-stream";
            return false;
        }
    }

    private sealed class SyntheticPublicFeed : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) => Task.FromResult(new PublicFeedSnapshot
        {
            SessionId = "synthetic-session",
            Messages = [],
            NextSequence = after,
        });
    }

    private sealed class SyntheticTabletWhisper : ITabletWhisper
    {
        public List<(string SessionId, string RoleId, string Text)> Calls { get; } = [];

        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string roleId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PrivateMessage>>([]);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            Calls.Add((sessionId, roleId, text));
            return commitIfCurrent((isCurrent, _) => Task.FromResult<PrivateMessage?>(isCurrent() ? new PrivateMessage
            {
                Sequence = 2,
                Role = PrivateMessageRole.Assistant,
                Content = "synthetic-private-role-a-reply",
                CreatedAt = DateTimeOffset.UtcNow,
            } : null));
        }
    }
}
