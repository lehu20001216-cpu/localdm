using System.IO;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0108（C8）：共享黑板权限边界。
// 1) 未入座设备不得读取共享黑板（409 STALE_SESSION）；
// 2) 别人可以移动你的元素（协作移动保留 200，按用户 12-20 批注）；
// 3) 别人不能越权修改你创建的元素内容（UpdateElement 应校验作者并返回 403 FORBIDDEN_NOT_AUTHOR）；
// 4) 别人不能删除你创建的元素（403 FORBIDDEN_NOT_AUTHOR）。
public sealed class Req0108SharedBoardPermissionsTests
{
    private static JsonElement ToElement(object value) =>
        JsonDocument.Parse(JsonSerializer.Serialize(value)).RootElement.Clone();

    [Fact]
    public async Task REQ0108_SharedBoard_EnforcesReadAndUpdateAuthorPermissions()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new TabletRole("role-a", "甲"), new TabletRole("role-b", "乙")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "权限边界合成测试",
            RoleBooks = new Dictionary<string, RoleBookText>
            {
                ["role-a"] = new() { RoleId = "role-a", Chapters = [] },
                ["role-b"] = new() { RoleId = "role-b", Chapters = [] },
            },
        });
        var state = new TabletSpikeState(content);
        state.SyncSession("session-req0108");
        Assert.True(state.TryClaim("dev-a", "role-a"));
        Assert.True(state.TryClaim("dev-b", "role-b"));

        var feed = new EmptyFeed("session-req0108");
        var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
        using var stream = new TabletEventStream(
            new StaticUiSource("session-req0108"),
            feed,
            speech,
            state,
            fallbackPollInterval: TimeSpan.FromMinutes(5));
        var service = new TabletSharedBoardService(state, new InMemorySharedBoardStore(), stream);

        // 1) 未认领设备读接口必须拒绝（409）
        var unclaimedRead = await service.ReadEventsAsync("dev-unclaimed", null, 0, ct);
        Assert.Equal(409, unclaimedRead.HttpStatus);

        // Role A 创建便签元素
        var idA = state.CaptureCurrentTaskIdentity("dev-a");
        var addA = await service.AppendEventAsync(
            "dev-a",
            idA,
            "op-a-add",
            SharedBoardEventKinds.AddElement,
            ToElement(new
            {
                element = new { id = "el-a1", kind = "note", text = "甲的笔记", x = 10, y = 20, width = 120, height = 80 },
            }),
            ct);
        Assert.True(addA.Ok);

        // 2) Role B 可以移动 Role A 的元素（保留协作移动）
        var idB = state.CaptureCurrentTaskIdentity("dev-b");
        var moveB = await service.AppendEventAsync(
            "dev-b",
            idB,
            "op-b-move",
            SharedBoardEventKinds.MoveElement,
            ToElement(new { elementId = "el-a1", x = 50, y = 60 }),
            ct);
        Assert.Equal(200, moveB.HttpStatus);

        // 3) Role B 不得删除 Role A 的元素
        var deleteB = await service.AppendEventAsync(
            "dev-b",
            idB,
            "op-b-del",
            SharedBoardEventKinds.DeleteElement,
            ToElement(new { elementId = "el-a1" }),
            ct);
        Assert.Equal(403, deleteB.HttpStatus);

        // 4) Role B 不得越权修改 Role A 的元素内容
        var updateB = await service.AppendEventAsync(
            "dev-b",
            idB,
            "op-b-upd",
            SharedBoardEventKinds.UpdateElement,
            ToElement(new { elementId = "el-a1", text = "越权篡改内容" }),
            ct);
        Assert.Equal(403, updateB.HttpStatus);
    }

    private sealed class StaticUiSource(string sessionId) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(new TabletUiProjection
            {
                SessionId = sessionId,
                Title = "权限边界合成测试",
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
