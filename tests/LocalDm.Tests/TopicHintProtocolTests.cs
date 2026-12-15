using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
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
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class TopicHintProtocolTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-topichint-proto-" + Guid.NewGuid().ToString("N"));

    public TopicHintProtocolTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    [Fact]
    public void Pc_ipc_guard_accepts_empty_or_valid_topic_and_rejects_invalid_topic()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);

        string Envelope(long rev, string payloadJson) =>
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid().ToString("D"),
                epoch = epoch.ToString("D"),
                revision = rev,
                command = "host.request-hint",
                payload = JsonDocument.Parse(payloadJson).RootElement,
            });

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, Envelope(1, "{}"), out var reqEmpty, out _));
        Assert.Equal(PcCommand.HostRequestHint, reqEmpty!.Command);
        Assert.Null(reqEmpty.Text);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 2, Envelope(2, """{"topic":"作案动机"}"""), out var reqTopic, out _));
        Assert.Equal(PcCommand.HostRequestHint, reqTopic!.Command);
        Assert.Equal("作案动机", reqTopic.Text);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3, Envelope(3, JsonSerializer.Serialize(new { topic = new string('甲', 60) })), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 4, Envelope(4, """{"topic":""}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 5, Envelope(5, """{"topic":"   "}"""), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 6, JsonSerializer.Serialize(new {
            version = 1,
            requestId = Guid.NewGuid().ToString("D"),
            epoch = epoch.ToString("D"),
            revision = 6,
            command = "host.request-hint",
            payload = new { topic = new string('甲', 61) }
        }), out _, out _));
        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 7, Envelope(7, """{"topic":123}"""), out _, out _));
    }

    [Fact]
    public async Task Pc_snapshot_and_tablet_ui_expose_only_topic_labels_never_ids_goals_or_hints()
    {
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            Checkpoints =
            [
                new PhaseCheckpoint(
                    "cp-secret-1",
                    "SECRET_GOAL_ONE",
                    "SECRET_LIGHT_1",
                    "SECRET_MEDIUM_1",
                    "SECRET_HEAVY_1",
                    RequiredToAdvance: true,
                    TopicLabel: "动机"),
                new PhaseCheckpoint(
                    "cp-secret-2",
                    "SECRET_GOAL_TWO",
                    "SECRET_LIGHT_2",
                    TopicLabel: "凶器"),
            ],
        };
        var pkg = basePkg with { Phases = [phase0, .. basePkg.Phases.Skip(1)] };

        var dbRoot = Path.Combine(_root, "proto-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dbRoot);
        var ct = TestContext.Current.CancellationToken;
        var context = await SessionContext.OpenAsync(dbRoot, ct);
        var store = (SessionStore)context.Store;
        var settings = ToolSettings.Default with { ModelId = "test-model", AutoRead = false };
        await context.Settings.SaveAsync(settings, ct);

        var gateway = new ProtoGateway();
        var tts = new ProtoTts();
        var director = new HostDirector(gateway, tts);
        var host = new HostViewModel(
            director,
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var library = new LibraryViewModel(Path.Combine(dbRoot, "packages"));
        var setup = new SetupViewModel(context.Settings, gateway, tts, director);
        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        await host.LoadPackageAsync(pkg);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        await WaitUntilAsync(() => !host.IsBusy && host.HintTopics.Count == 2);

        // 1. 验证 PC 快照 JSON
        var pcJson = JsonSerializer.Serialize(router.Snapshot(), PcJsonOptions);
        Assert.Contains("动机", pcJson, StringComparison.Ordinal);
        Assert.Contains("凶器", pcJson, StringComparison.Ordinal);
        AssertNoSecrets(pcJson);

        // 2. 验证平板 /tablet/ui 与 /tablet/hint
        var feedSource = new CurrentSessionPublicFeedSource(store, host.Session);
        var uiSource = new CurrentSessionTabletUiSource(feedSource, host.Session) { Host = host };
        var content = new ProtoTabletContent(pkg);
        var contentRoot = Path.Combine(dbRoot, "tablet-web");
        Directory.CreateDirectory(contentRoot);

        await using var web = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            contentRoot,
            speech: new ProtoSpeechBridge(host),
            ui: uiSource);
        var port = await TabletTestEndpoint.StartAsync(web, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = true })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "proto-tablet-device-123");

            var roleId = pkg.Roles[0].RoleId;
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roleId)}", null, ct)).StatusCode);

            var uiJson = await client.GetStringAsync("/tablet/ui?after=0", ct);
            Assert.Equal(["动机", "凶器"], JsonDocument.Parse(uiJson).RootElement.GetProperty("hintTopics").EnumerateArray().Select(e => e.GetString()).ToArray());
            AssertNoSecrets(uiJson);

            // 校验非法 topic 返回 400
            var badTopic = await client.PostAsJsonAsync("/tablet/hint", new { topic = "   " }, ct);
            Assert.Equal(HttpStatusCode.BadRequest, badTopic.StatusCode);

            var tooLongTopic = await client.PostAsJsonAsync("/tablet/hint", new { topic = new string('甲', 61) }, ct);
            Assert.Equal(HttpStatusCode.BadRequest, tooLongTopic.StatusCode);

            // 校验 STALE_SESSION 返回 409
            var staleResp = await client.PostAsJsonAsync("/tablet/hint", new { sessionId = "wrong-session", topic = "凶器" }, ct);
            Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);

            // 正常带 topic 请求「凶器」：只推进 cp-secret-2，且完成后 hintTopics 自动移除已耗尽的「凶器」
            gateway.NextReply = "平板指定凶器的提示。";
            var okResp = await client.PostAsJsonAsync("/tablet/hint", new { topic = "凶器" }, ct);
            Assert.Equal(HttpStatusCode.Accepted, okResp.StatusCode);
            await WaitUntilAsync(() => !host.IsBusy);
            await WaitUntilAsync(() => host.HintTopics.SequenceEqual(["动机"], StringComparer.Ordinal));

            var uiJsonAfter = await client.GetStringAsync("/tablet/ui?after=0", ct);
            Assert.Equal(["动机"], JsonDocument.Parse(uiJsonAfter).RootElement.GetProperty("hintTopics").EnumerateArray().Select(e => e.GetString()).ToArray());
        }
        finally
        {
            await web.StopAsync(ct);
            host.Dispose();
            store.Dispose();
        }
    }

    private static void AssertNoSecrets(string json)
    {
        Assert.DoesNotContain("cp-secret-1", json, StringComparison.Ordinal);
        Assert.DoesNotContain("cp-secret-2", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_GOAL_ONE", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_GOAL_TWO", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_LIGHT_1", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_MEDIUM_1", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_HEAVY_1", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SECRET_LIGHT_2", json, StringComparison.Ordinal);
    }

    private static readonly JsonSerializerOptions PcJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 150 && !condition(); i++)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }

        Assert.True(condition(), "等待异步状态变化超时。");
    }

    private sealed class ProtoGateway : IMagpieGateway
    {
        public string NextReply { get; set; } = "默认回复。";
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);
        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.Yield();
            yield return new MagpieStreamChunk(NextReply);
        }
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(NextReply);
    }

    private sealed class ProtoTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class ProtoTabletContent(ScriptPackage package) : ITabletContent
    {
        public string StoryTitle => package.Title;
        public IReadOnlyList<TabletRole> Roles { get; } = package.Roles.Select(r => new TabletRole(r.RoleId, r.RoleId)).ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = package.Roles.ToDictionary(
            r => r.RoleId,
            r => new RoleBookText
            {
                RoleId = r.RoleId,
                Chapters = [],
                SourcePageAssetIds = [],
                Confidence = new RoleBookTextConfidence { TotalBlocks = 0, EmptyOrSuspectBlocks = 0, HasSourcePages = false },
            },
            StringComparer.Ordinal);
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

    private sealed class ProtoSpeechBridge(HostViewModel host) : ITabletSpeech
    {
        public bool IsBusy => host.IsBusy;
        public bool IsSpeaking => host.IsSpeaking;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(host.SubmitTabletSpeech(roleName, text));
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text, Func<string?, bool> isCurrent) =>
            Task.FromResult(isCurrent(host.Session.Session?.SessionId)
                ? host.SubmitTabletSpeech(roleName, text)
                : TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));
        public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent) =>
            RequestHintAsync(roleName, isCurrent, null);
        public Task<TabletSpeechAck> RequestHintAsync(string roleName, Func<string?, bool> isCurrent, string? topicLabel) =>
            Task.FromResult(isCurrent(host.Session.Session?.SessionId)
                ? host.SubmitTabletHint(roleName, topicLabel)
                : TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession));
        public bool StopSpeaking() => host.StopSpeakingForTablet();
    }
}
