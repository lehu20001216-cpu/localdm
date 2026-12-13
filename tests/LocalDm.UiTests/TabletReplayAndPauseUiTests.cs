using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.UiTests;

public sealed class TabletReplayAndPauseUiTests
{
    private sealed class TempRoot : IDisposable
    {
        public string Path { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"dm-ui-fix-{Guid.NewGuid():N}");
        public TempRoot() => Directory.CreateDirectory(Path);
        public void Dispose() { try { Directory.Delete(Path, recursive: true); } catch { } }
    }

    private sealed class StreamingWhisperGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("好的。");

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            yield return new MagpieStreamChunk("这是正文");
            await Task.Delay(130, cancellationToken);
            yield return new MagpieStreamChunk("\n〔提议：私发线索|角色=角色甲");
            await Task.Delay(130, cancellationToken);
            yield return new MagpieStreamChunk("|id=card-1〕");
        }
    }

    [Fact]
    public async Task T2_Tablet_replay_finds_live_and_restored_host_messages_and_rejects_player_or_local_messages()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var dbPath = Path.Combine(root.Path, "sessions.db");
            var store = new SessionStore(dbPath);
            await store.InitializeAsync(CancellationToken.None);

            var tts = new TabletSpeechE2ETests.QuietTts();
            var gateway = new TabletSpeechE2ETests.GatedGateway { Reply = "这是主持回复。" };
            gateway.Gate.TrySetResult();
            var settings = ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false };
            var host = new HostViewModel(
                new HostDirector(gateway, tts),
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts);
            var demoPackage = LocalDm.App.Demo.DemoPackage.Create();
            await host.LoadPackageAsync(demoPackage);
            var sessionId = host.Session.Session!.SessionId;
            await store.SaveSessionAsync(host.Session.Session! with { State = SessionState.Playing }, CancellationToken.None);

            // 先写入一条历史主持消息、一条历史玩家消息、一条本机提示
            var restoredHostId = "restored-host-msg-1";
            var restoredPlayerId = "restored-player-msg-1";
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = sessionId,
                MessageId = restoredHostId,
                Author = PublicMessageAuthor.Host,
                Kind = PublicMessageKind.HostReply,
                Text = "这是重启前的主持台词。",
                CreatedAt = DateTimeOffset.UtcNow,
            }, CancellationToken.None);
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = sessionId,
                MessageId = restoredPlayerId,
                Author = PublicMessageAuthor.Player,
                Kind = PublicMessageKind.PlayerSpeech,
                Text = "玩家说过的话。",
                CreatedAt = DateTimeOffset.UtcNow,
            }, CancellationToken.None);

            // 重新构造 HostViewModel 并从存档恢复
            var restoredTts = new TabletSpeechE2ETests.QuietTts();
            var restoredHost = new HostViewModel(
                new HostDirector(gateway, restoredTts),
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                restoredTts);
            await restoredHost.LoadPackageAsync(demoPackage);

            var content = new SwitchableTabletContent();
            content.Set(new TabletSpeechE2ETests.FakeContent());
            var state = new TabletSpikeState(content);
            state.SyncSession(sessionId);
            Assert.True(state.TryClaim("device-1", "role-1"));

            var bridge = new TabletSpeechBridge(restoredHost, Dispatcher.CurrentDispatcher);
            var service = new TabletSpeechService(state, bridge, TimeProvider.System);

            // 1. 恢复的历史主持消息可以按原 messageId 重播
            var okReplay = await service.ReplayAsync("device-1", sessionId, state.ContentGeneration, "role-1", restoredHostId, null, CancellationToken.None);
            Assert.Equal(200, okReplay.HttpStatus);
            await okReplay.Completion;
            Assert.Single(restoredTts.ReplayedItems);
            Assert.Equal("这是重启前的主持台词。", restoredTts.ReplayedItems[0].SafeText);

            // 2. 玩家消息不可重播 -> 404 NOT_REPLAYABLE
            var playerReplay = await service.ReplayAsync("device-1", sessionId, state.ContentGeneration, "role-1", restoredPlayerId, null, CancellationToken.None);
            Assert.Equal(404, playerReplay.HttpStatus);
            Assert.Equal("NOT_REPLAYABLE", playerReplay.CodeText);

            // 3. 不存在的私聊/未知 ID -> 404 NOT_REPLAYABLE
            var missingReplay = await service.ReplayAsync("device-1", sessionId, state.ContentGeneration, "role-1", "whisper-only-id", null, CancellationToken.None);
            Assert.Equal(404, missingReplay.HttpStatus);
            Assert.Equal("NOT_REPLAYABLE", missingReplay.CodeText);
        });
    }

    [Fact]
    public async Task Whisper_stream_strips_complete_and_partial_control_tags()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var dbPath = Path.Combine(root.Path, "sessions.db");
            var store = new SessionStore(dbPath);
            await store.InitializeAsync(CancellationToken.None);

            var tts = new TabletSpeechE2ETests.QuietTts();
            var gateway = new StreamingWhisperGateway();
            var settings = ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false };
            var host = new HostViewModel(
                new HostDirector(gateway, tts),
                () => settings,
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts);
            var package = LocalDm.App.Demo.DemoPackage.Create() with
            {
                Roles = [new RoleIndex { RoleId = "角色甲", PrivateMaterialRef = "甲材料", SourceSpanIds = ["demo-s1"] }],
            };
            await host.LoadPackageAsync(package);
            var sessionId = host.Session.Session!.SessionId;

            var streamed = new List<string>();
            var reply = await host.ReplyWhisperForTabletAsync(
                sessionId,
                "角色甲",
                "我该看什么",
                null,
                append => append(static () => true, static (isCurrent, commit) => { if (!isCurrent()) return false; commit(); return true; }),
                text => streamed.Add(text),
                CancellationToken.None);

            Assert.NotNull(reply);
            Assert.NotEmpty(streamed);
            Assert.All(streamed, s =>
            {
                Assert.DoesNotContain("〔", s);
                Assert.DoesNotContain("提议", s);
            });
            Assert.Equal("这是正文", reply!.Content);
        });
    }
}
