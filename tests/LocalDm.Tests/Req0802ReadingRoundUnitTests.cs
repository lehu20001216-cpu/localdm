using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class Req0802ReadingRoundUnitTests
{
    [Fact]
    public void ReadingRounds_At_CountsReadingPhasesUpToCurrentPhase()
    {
        var seed = SyntheticPackage.Create().Phases[0];
        string[] titles = ["开场说明", "第一轮读本", "线索讨论", "第二幕阅本", "搜证", "尾声阅读", "真相复盘"];
        var phases = titles.Select((t, i) => seed with { PhaseId = $"p{i}", Title = t }).ToArray();

        Assert.Equal([0, 1, 1, 2, 2, 3, 3], phases.Select(p => ReadingRounds.At(phases, p.PhaseId)));
        Assert.Equal(0, ReadingRounds.At(null, "p1"));
        Assert.Equal(0, ReadingRounds.At([], "p1"));
        Assert.Equal(0, ReadingRounds.At(phases, null));
        Assert.Equal(0, ReadingRounds.At(phases, "missing"));
    }

    [Fact]
    public async Task TabletSpikeState_GetReadingProgress_RespectsRoundAndManualReleaseMax()
    {
        var state = new TabletSpikeState(new TwoStageContent());
        Assert.True(state.TryClaim("dev-1", "role-a"));
        await state.CommitStageUnsealAsync("dev-1", "role-a", null, _ => Task.FromResult(true), TestContext.Current.CancellationToken);

        // 第一轮读本：已翻到第 3 页 = 第 1 段停读点 → 算读完
        Assert.Equal((3, 3, 6), state.GetReadingProgress("role-a", 1));
        // 第二轮读本：第 2 段停读点在第 5 页 → 未读完（opened 3 < stop 5）
        Assert.Equal((3, 5, 6), state.GetReadingProgress("role-a", 2));
        // 手动放行第 2 段后，即便 round 传 0 或 1 也不会倒退回第 1 段
        state.ReleaseReadingStageForAll(2);
        Assert.Equal((3, 5, 6), state.GetReadingProgress("role-a", 0));
        Assert.Equal((3, 5, 6), state.GetReadingProgress("role-a", 1));
    }

    private sealed class TwoStageContent : ITabletContent
    {
        public string StoryTitle => "合成剧本";
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("role-a", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-a"] = new() { RoleId = "role-a", Chapters = [], SourcePageAssetIds = ["p1", "p2", "p3", "p4", "p5", "p6"] },
        };

        public IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) =>
        [
            new() { StageIndex = 1, StageId = "s1", Label = "一", StartPage = 1, EndPage = 3 },
            new() { StageIndex = 2, StageId = "s2", Label = "二", StartPage = 4, EndPage = 5 },
            new() { StageIndex = 3, StageId = "s3", Label = "三", StartPage = 6, EndPage = 6 },
        ];

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        { bytes = []; contentType = ""; failure = TabletQueryFailure.AssetMissing; return false; }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        { bytes = []; contentType = ""; return false; }
    }
}
