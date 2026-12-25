using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class Req0802ReadingRoundUnitTests
{
    [Fact]
    public void ReadingRounds_At_counts_reading_phases_and_handles_missing_phase_ids()
    {
        var seed = SyntheticPackage.Create().Phases[0];
        string[] titles = ["开场说明", "上篇阅本", "自由讨论", "第二轮读本", "搜证", "读剧本下半场", "复盘"];
        var phases = titles.Select((title, index) => seed with { PhaseId = $"p{index}", Title = title }).ToArray();

        Assert.Equal([0, 1, 1, 2, 2, 3, 3], phases.Select(p => ReadingRounds.At(phases, p.PhaseId)));
        Assert.Equal(0, ReadingRounds.At(phases, null));
        Assert.Equal(0, ReadingRounds.At(phases, string.Empty));
        Assert.Equal(0, ReadingRounds.At(phases, "missing"));
        Assert.Equal(0, ReadingRounds.At([], "p0"));
    }

    [Fact]
    public async Task GetReadingProgress_uses_round_stop_point_and_clamps_overflow_rounds()
    {
        var state = new TabletSpikeState(new TestStagesContent());
        Assert.True(state.TryClaim("dev-1", "role-a"));
        await state.CommitStageUnsealAsync("dev-1", "role-a", null, _ => Task.FromResult(true), TestContext.Current.CancellationToken);

        Assert.Equal((3, 3, 6), state.GetReadingProgress("role-a"));
        Assert.Equal((3, 3, 6), state.GetReadingProgress("role-a", 0));
        Assert.Equal((3, 3, 6), state.GetReadingProgress("role-a", 1));
        Assert.Equal((3, 5, 6), state.GetReadingProgress("role-a", 2));
        Assert.Equal((3, 6, 6), state.GetReadingProgress("role-a", 3));
        Assert.Equal((3, 6, 6), state.GetReadingProgress("role-a", 10));
        Assert.Equal((0, 0, 0), state.GetReadingProgress("unknown-role", 2));
    }

    [Fact]
    public void GetReadingProgress_without_stop_points_requires_last_page()
    {
        var state = new TabletSpikeState(new TestStagesContent(noStages: true));
        Assert.True(state.TryClaim("dev-1", "role-a"));

        Assert.Equal((0, 6, 6), state.GetReadingProgress("role-a", 1));
        Assert.Equal((0, 6, 6), state.GetReadingProgress("role-a", 2));
        Assert.True(state.OpenPage("dev-1", 1));
        Assert.Equal((1, 6, 6), state.GetReadingProgress("role-a", 2));
    }

    private sealed class TestStagesContent(bool noStages = false) : ITabletContent
    {
        public string StoryTitle => "合成剧本";
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("role-a", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-a"] = new() { RoleId = "role-a", Chapters = [], SourcePageAssetIds = ["p1", "p2", "p3", "p4", "p5", "p6"] },
        };

        public IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) => noStages ? [] :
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
