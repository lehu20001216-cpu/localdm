using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>读卡图（读盘+校验哈希）期间，心跳要用的全局状态不能被挡住：否则多台平板一起拉图时心跳超时、平板显示断开。</summary>
public sealed class TabletCardReadLockTests
{
    [Fact]
    public async Task Slow_card_read_does_not_block_heartbeat_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new BlockingCardContent();
        var state = new TabletSpikeState(content);

        var read = Task.Run(() => state.TryGetCardImage("app-device0000000001", "card-1", TabletCardSide.Front, out _, out _, out _), ct);
        Assert.True(content.Entered.Wait(TimeSpan.FromSeconds(5), ct), "读卡没有开始");

        // 读卡还卡在磁盘上时，心跳路径照样能立刻拿到状态。
        var heartbeat = Task.Run(() => state.ClaimedRoles, ct);
        var finished = await Task.WhenAny(heartbeat, Task.Delay(TimeSpan.FromSeconds(2), ct));

        content.Release.Set();
        Assert.Same(heartbeat, finished);
        Assert.True(await read);
    }

    private sealed class BlockingCardContent : ITabletContent
    {
        public ManualResetEventSlim Entered { get; } = new();
        public ManualResetEventSlim Release { get; } = new();

        public string StoryTitle => "读卡锁测试";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "card-1", DisplayName = "卡", Label = "卡", GroupName = "组", SourceOrder = 1, IsAvailable = true },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>();

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            Entered.Set();
            Release.Wait(TimeSpan.FromSeconds(10));
            bytes = [1];
            contentType = "image/png";
            failure = default;
            return true;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }
}
