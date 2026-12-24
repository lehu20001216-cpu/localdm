using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class TopicHintHostViewModelTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-topichint-vm-" + Guid.NewGuid().ToString("N"));

    public TopicHintHostViewModelTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    [Fact]
    public async Task Phase_without_checkpoints_generates_guidance_without_future_content()
    {
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with { Checkpoints = null };
        var pkg = basePkg with { Phases = [phase0, .. basePkg.Phases.Skip(1)] };
        using var fixture = await CreateFixtureAsync(pkg);

        fixture.Gateway.NextReply = "这是普通问答的回复。";
        fixture.Host.InputText = "给个提示吧";
        await fixture.Host.SendAsync();

        Assert.Single(fixture.Gateway.Requests);
        Assert.Contains(fixture.Host.Messages, m => m.Author == ChatAuthor.Player && m.Text == "给个提示吧");
        Assert.Contains(fixture.Host.Messages, m => m.Author == ChatAuthor.Host && m.Text == "这是普通问答的回复。");
        Assert.DoesNotContain(fixture.Host.Messages, m => m.Text.Contains("没有更多提示", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Tablet_speech_with_attached_card_keeps_card_evidence_and_delivers_hint()
    {
        var basePkg = SyntheticPackage.Create();
        var card = new TabletCard
        {
            CardId = "card-m1",
            DisplayName = "码头账本",
            GroupName = "M1",
            SourceOrder = 1,
            FrontAssetId = "a-f",
            PreparationState = TabletCardPreparationState.Ready,
        };
        var manifest = new TabletManifest
        {
            ManifestVersion = 1,
            AssetRootFingerprint = "fp",
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["M1"] = new() { GroupName = "M1", Readiness = TabletGroupReadiness.Ready },
            },
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal) { ["card-m1"] = card },
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
            {
                ["a-f"] = new()
                {
                    AssetId = "a-f",
                    RelativePath = "a-f.png",
                    ContentHash = new string('a', 64),
                    Kind = TabletAssetKind.CardFront,
                    SourceFileId = "f1",
                    SourcePageNumber = 1,
                },
            },
        };
        var searchPhase = basePkg.Phases[1] with
        {
            MaterialIds = ["M1"],
            Checkpoints = [new PhaseCheckpoint("cp-1", "暗表目标", "轻提示", TopicLabel: "动机")],
        };
        var pkg = basePkg with
        {
            Tablet = manifest,
            Phases = [basePkg.Phases[0], searchPhase, .. basePkg.Phases.Skip(2)],
        };
        using var fixture = await CreateFixtureAsync(pkg, new TestTabletContent(pkg));
        await fixture.Host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        fixture.Gateway.Requests.Clear();

        var sessionId = fixture.Host.Session.Session!.SessionId;
        fixture.Host.TabletMentionOnly = false;
        fixture.Gateway.NextReply = "结合线索卡的普通回答。";
        var ack = fixture.Host.SubmitTabletSpeech(
            pkg.Roles[0].RoleId,
            "给个提示吧",
            [new ClueCardRef { CardId = "card-m1", Label = "码头账本", Side = "front" }],
            audio: null);
        Assert.Equal(TabletSpeechOutcome.Accepted, ack.Outcome);
        await ack.Completion;

        var request = Assert.Single(fixture.Gateway.Requests);
        Assert.Contains("card-m1", request.Messages[^1].Content);
        Assert.Equal(1, Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken)).HintLevelGiven);
    }

    [Fact]
    public async Task Named_topic_in_message_picks_longest_match_records_player_text_and_persists_level()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-short", "短目标", "短轻提示", TopicLabel: "作案"),
            new PhaseCheckpoint("cp-long", "长目标", "长轻提示", TopicLabel: "作案动机"));
        using var fixture = await CreateFixtureAsync(pkg);
        var sessionId = fixture.Host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "关于作案动机的提示。";
        fixture.Host.InputText = "给我们一点关于作案动机的提示";
        await fixture.Host.SendAsync();

        Assert.Single(fixture.Gateway.Requests);
        var prompt = fixture.Gateway.Requests[0].Messages[^1].Content;
        Assert.Contains("长轻提示", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("短轻提示", prompt, StringComparison.Ordinal);

        Assert.Contains(fixture.Host.Messages, m => m.Author == ChatAuthor.Player && m.Text == "给我们一点关于作案动机的提示");
        var progress = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken));
        Assert.Equal("cp-long", progress.CheckpointId);
        Assert.Equal(1, progress.HintLevelGiven);
    }

    [Fact]
    public async Task Multiple_topics_pick_recent_subject_without_local_only_menu_and_advance_on_followup()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-1", "目标一", "动机轻提示", TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "物品轻提示", "物品中提示", TopicLabel: "物品"));
        using var fixture = await CreateFixtureAsync(pkg);
        var sessionId = fixture.Host.Session.Session!.SessionId;
        var role = pkg.Roles[0].RoleId;
        var first = fixture.Host.SubmitTabletSpeech(role, "我还在核对物品");
        Assert.Equal(TabletSpeechOutcome.Accepted, first.Outcome);
        await first.Completion;
        var committed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Gateway.NextReply = "先将这两项记录的时间作比较。";
        fixture.Host.PublicMessageCommitted += (_, message) =>
        {
            if (message.Text == fixture.Gateway.NextReply) committed.TrySetResult();
        };
        await fixture.Host.SubmitTabletSpeech(role, "@主持人 给我多点提示").Completion;
        await committed.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);
        var publicLog = await fixture.Store.ReadPublicMessagesAsync(sessionId, 0, cancellationToken: TestContext.Current.CancellationToken);
        Assert.Contains(publicLog, message => message.Text == fixture.Gateway.NextReply);
        Assert.Contains("物品轻提示", fixture.Gateway.Requests[^1].Messages[^1].Content);
        Assert.DoesNotContain(fixture.Host.Messages, m => m.Text.Contains("想要哪一项"));
        await fixture.Host.SubmitTabletSpeech(role, "@主持人 说点实在的").Completion;
        Assert.Contains("物品中提示", fixture.Gateway.Requests[^1].Messages[^1].Content);
        var saved = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken));
        Assert.Equal("cp-2", saved.CheckpointId);
        Assert.Equal(2, saved.HintLevelGiven);
    }

    [Fact]
    public async Task Phase_advance_clears_pending_hint_topic_state()
    {
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            Checkpoints =
            [
                new PhaseCheckpoint("cp-1", "目标一", "动机轻提示", TopicLabel: "动机"),
                new PhaseCheckpoint("cp-2", "目标二", "凶器轻提示", TopicLabel: "凶器"),
            ],
        };
        var phase1 = basePkg.Phases[1] with { Checkpoints = null };
        var pkg = basePkg with { Phases = [phase0, phase1, .. basePkg.Phases.Skip(2)] };
        using var fixture = await CreateFixtureAsync(pkg);

        fixture.Host.InputText = "给个提示";
        await fixture.Host.SendAsync();
        Assert.Single(fixture.Gateway.Requests);

        await fixture.Host.Session.ExecuteAsync(GameCommandType.Advance);
        await WaitUntilAsync(() => !fixture.Host.IsBusy);
        fixture.Gateway.Requests.Clear();

        fixture.Gateway.NextReply = "新环节普通回答。";
        fixture.Host.InputText = "凶器";
        await fixture.Host.SendAsync();
        Assert.Single(fixture.Gateway.Requests);
        Assert.DoesNotContain("凶器轻提示", fixture.Gateway.Requests[0].Messages[^1].Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Tablet_public_speech_hint_request_with_single_topic_gives_hint_and_persists()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-1", "目标一", "单议题轻提示", TopicLabel: "动机"));
        using var fixture = await CreateFixtureAsync(pkg);
        var sessionId = fixture.Host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "平板公屏要提示的回复。";
        fixture.Host.TabletMentionOnly = false;
        var ack = fixture.Host.SubmitTabletSpeech(pkg.Roles[0].RoleId, "能不能给个提示");
        Assert.Equal(TabletSpeechOutcome.Accepted, ack.Outcome);
        await ack.Completion;

        Assert.Single(fixture.Gateway.Requests);
        Assert.Contains("单议题轻提示", fixture.Gateway.Requests[0].Messages[^1].Content, StringComparison.Ordinal);
        Assert.Contains(fixture.Host.Messages, m => m.Author == ChatAuthor.Player && m.Text == $"【{pkg.Roles[0].RoleId}】能不能给个提示");
        var saved = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken));
        Assert.Equal(1, saved.HintLevelGiven);
    }

    [Fact]
    public async Task Direct_hint_methods_accept_optional_topic_name()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-1", "目标一", "动机轻提示", RequiredToAdvance: true, TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "凶器轻提示", RequiredToAdvance: false, TopicLabel: "凶器"));
        using var fixture = await CreateFixtureAsync(pkg);
        var sessionId = fixture.Host.Session.Session!.SessionId;

        fixture.Gateway.NextReply = "指定凶器提示。";
        await fixture.Host.RequestProgressiveHintAsync("凶器");
        Assert.Contains("凶器轻提示", fixture.Gateway.Requests[0].Messages[^1].Content, StringComparison.Ordinal);

        fixture.Gateway.Requests.Clear();
        fixture.Gateway.NextReply = "平板指定动机提示。";
        var ack = fixture.Host.SubmitTabletHint(pkg.Roles[0].RoleId, "动机");
        Assert.Equal(TabletSpeechOutcome.Accepted, ack.Outcome);
        await ack.Completion;
        Assert.Contains("动机轻提示", fixture.Gateway.Requests[0].Messages[^1].Content, StringComparison.Ordinal);

        var rows = await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken);
        Assert.Equal(2, rows.Count);
    }

    [Fact]
    public async Task Two_requests_at_once_only_consume_one_tier()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-1", "目标一", "轻提示", "中提示", TopicLabel: "动机"));
        using var fixture = await CreateFixtureAsync(pkg);
        var sessionId = fixture.Host.Session.Session!.SessionId;

        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.Gateway.Gate = gate;
        fixture.Host.TabletMentionOnly = false;
        TabletSpeechAck first;
        TabletSpeechAck second;
        try
        {
            first = fixture.Host.SubmitTabletSpeech(pkg.Roles[0].RoleId, "给个提示");
            second = fixture.Host.SubmitTabletSpeech(pkg.Roles[0].RoleId, "给个提示");
        }
        finally
        {
            gate.TrySetResult(true);
        }
        await first.Completion;
        await second.Completion;

        Assert.Equal(TabletSpeechOutcome.Accepted, first.Outcome);
        Assert.NotEqual(TabletSpeechOutcome.Accepted, second.Outcome);
        Assert.Single(fixture.Gateway.Requests);
        var saved = Assert.Single(await fixture.Store.ReadCheckpointProgressAsync(sessionId, TestContext.Current.CancellationToken));
        Assert.Equal(1, saved.HintLevelGiven);
    }

    [Fact]
    public async Task Repeated_help_never_returns_a_local_only_menu()
    {
        var pkg = PackageWithCheckpoints(
            new PhaseCheckpoint("cp-1", "目标一", "第一轻", "第一中", TopicLabel: "动机"),
            new PhaseCheckpoint("cp-2", "目标二", "第二轻", TopicLabel: "物品"));
        using var fixture = await CreateFixtureAsync(pkg);
        foreach (var text in new[] { "没头绪", "所以呢" })
        {
            fixture.Host.InputText = text;
            await fixture.Host.SendAsync();
        }
        Assert.Equal(2, fixture.Gateway.Requests.Count);
        Assert.Contains("第一轻", fixture.Gateway.Requests[0].Messages[^1].Content);
        Assert.Contains("第一中", fixture.Gateway.Requests[1].Messages[^1].Content);
        Assert.False(fixture.Host.IsBusy);
    }

    private static ScriptPackage PackageWithCheckpoints(params PhaseCheckpoint[] checkpoints)
    {
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with { Checkpoints = checkpoints };
        return basePkg with { Phases = [phase0, .. basePkg.Phases.Skip(1)] };
    }

    private async Task<VmFixture> CreateFixtureAsync(ScriptPackage package, ITabletContent? tabletContent = null)
    {
        var dbRoot = Path.Combine(_root, "host-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dbRoot);
        var store = new SessionStore(Path.Combine(dbRoot, "sessions.db"));
        HostViewModel? host = null;
        try
        {
            var ct = TestContext.Current.CancellationToken;
            await store.InitializeAsync(ct);

            var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
            var gateway = new TestGateway();
            var tts = new SilentTts();
            var bus = new NoopBus();
            var director = new HostDirector(gateway, tts, bus);
            host = new HostViewModel(
                director,
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts,
                showControlBus: bus)
            {
                TabletContent = tabletContent,
            };

            await host.LoadPackageAsync(package);
            await host.Session.ExecuteAsync(GameCommandType.Start);
            await WaitUntilAsync(() => !host.IsBusy);
            gateway.Requests.Clear();

            return new VmFixture(dbRoot, host, store, gateway);
        }
        catch
        {
            host?.Dispose();
            store.Dispose();
            throw;
        }
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步状态变化超时。");
    }

    private sealed class VmFixture(string root, HostViewModel host, SessionStore store, TestGateway gateway) : IDisposable
    {
        public HostViewModel Host { get; } = host;
        public SessionStore Store { get; } = store;
        public TestGateway Gateway { get; } = gateway;

        public void Dispose()
        {
            Host.Dispose();
            Store.Dispose();
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private sealed class TestGateway : IMagpieGateway
    {
        public List<MagpieCompletionRequest> Requests { get; } = [];
        public string NextReply { get; set; } = "默认回复。";
        public TaskCompletionSource<bool>? Gate { get; set; }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Requests.Add(request);
            if (Gate is { } gate)
            {
                await gate.Task.WaitAsync(cancellationToken);
            }
            else
            {
                await Task.Yield();
            }

            yield return new MagpieStreamChunk(NextReply);
        }

        public async Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            if (Gate is { } gate)
            {
                await gate.Task.WaitAsync(cancellationToken);
            }

            return NextReply;
        }
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class NoopBus : IShowControlBus
    {
        public bool TryPublish(ShowControlCue cue) => true;
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Noop();
        private sealed class Noop : IDisposable { public void Dispose() { } }
    }

    private sealed class TestTabletContent(ScriptPackage package) : ITabletContent
    {
        public string StoryTitle => package.Title;
        public IReadOnlyList<TabletRole> Roles { get; } = package.Roles.Select(r => new TabletRole(r.RoleId, r.RoleId)).ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards { get; } = (package.Tablet?.Cards.Values ?? [])
            .Select(c => new TabletCatalogItem { CardId = c.CardId, DisplayName = c.DisplayName, Label = c.DisplayName, GroupName = c.GroupName, SourceOrder = c.SourceOrder, HasBack = c.BackAssetId is not null, IsAvailable = true })
            .ToArray();
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>(StringComparer.Ordinal);
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "image/png";
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }
}
