using System.IO;
using System.Text.Json;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0107（C7）：共享黑板每笔写入不得从 seq=0 全量重读整局事件。
public sealed class Req0107SharedBoardIncrementalIndexTests
{
    private static JsonElement ToElement(object value) =>
        JsonDocument.Parse(JsonSerializer.Serialize(value)).RootElement.Clone();

    [Fact]
    public async Task REQ0107_AppendEvent_DoesNotReloadFromSeqZeroOnEveryWrite()
    {
        var ct = TestContext.Current.CancellationToken;
        var countingStore = new CountingSharedBoardStore(new InMemorySharedBoardStore());
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new TabletRole("role-a", "甲")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "增量索引合成测试",
            RoleBooks = new Dictionary<string, RoleBookText> { ["role-a"] = new() { RoleId = "role-a", Chapters = [] } },
        });
        var state = new TabletSpikeState(content);
        state.SyncSession("session-req0107");
        Assert.True(state.TryClaim("dev-a", "role-a"));

        var feed = new EmptyFeed("session-req0107");
        var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            new StaticUiSource("session-req0107"),
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMinutes(5));
        var service = new TabletSharedBoardService(state, countingStore, stream);
        var identity = state.CaptureCurrentTaskIdentity("dev-a");

        const int writeCount = 15;
        for (var i = 0; i < writeCount; i++)
        {
            var result = await service.AppendEventAsync(
                "dev-a",
                identity,
                $"op-{i}",
                SharedBoardEventKinds.AddElement,
                ToElement(new
                {
                    element = new
                    {
                        id = $"el-{i}",
                        kind = "note",
                        text = $"笔记 {i}",
                        x = i * 10,
                        y = i * 10,
                        width = 120,
                        height = 80,
                    },
                }),
                ct);
            Assert.True(result.Ok, $"第 {i} 笔写入失败：{result.Code} {result.Message}");
        }

        // 首次加载允许读一次 afterSeq == 0；后续写入应维护增量索引缓存，不得每笔都从 seq=0 全量重读。
        Assert.True(
            countingStore.FullReadCount <= 1,
            $"共写入 {writeCount} 笔，但从 seq=0 全量重读了 {countingStore.FullReadCount} 次（预期 <= 1）。");
    }

    private sealed class CountingSharedBoardStore(ISharedBoardStore inner) : ISharedBoardStore
    {
        private int _fullReadCount;
        public int FullReadCount => Volatile.Read(ref _fullReadCount);

        public Task<IReadOnlyList<SharedBoardEventRecord>> ReadSharedBoardEventsAsync(
            string sessionId,
            int generation,
            long afterSeq,
            CancellationToken cancellationToken)
        {
            if (afterSeq == 0)
            {
                Interlocked.Increment(ref _fullReadCount);
            }
            return inner.ReadSharedBoardEventsAsync(sessionId, generation, afterSeq, cancellationToken);
        }

        public Task<SharedBoardAppendResult> AppendSharedBoardEventAsync(
            SharedBoardEventWrite write,
            CancellationToken cancellationToken) =>
            inner.AppendSharedBoardEventAsync(write, cancellationToken);
    }

    private sealed class StaticUiSource(string sessionId) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(new TabletUiProjection
            {
                SessionId = sessionId,
                Title = "增量索引合成测试",
                State = "Playing",
                Revision = 1,
                PhaseId = "p1",
                PhaseTitle = "第一幕",
                PhaseIndex = 0,
                PhaseCount = 1,
                Phases = [],
                Controls = [],
                ControlsNote = "",
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            });
    }

    private sealed class EmptyFeed(string sessionId) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = sessionId, Messages = [], NextSequence = 0 });
    }

    private sealed class NoopSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public float SpeechSpeed { get; set; } = 1.0f;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));
        public bool StopSpeaking() => false;
    }
}
