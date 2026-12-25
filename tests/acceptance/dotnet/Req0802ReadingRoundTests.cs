using System.Reflection;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Acceptance.Tests;

// REQ-0802：第几次读本，就按第几段停读点判断读没读完。
// 接口约定（用反射找，修之前没有，所以失败）：
//   LocalDm.Core.Tablet.ReadingRounds.At(IReadOnlyList<ScriptPhase> phases, string? phaseId) -> int
//   TabletSpikeState.GetReadingProgress(string roleId, int readingRound) -> (OpenedPages, StopPage, TotalPages)
public sealed class Req0802ReadingRoundTests
{
    private static int Round(object phases, string? phaseId)
    {
        var type = typeof(RoleReadingStage).Assembly.GetType("LocalDm.Core.Tablet.ReadingRounds");
        var at = type?.GetMethod("At", BindingFlags.Public | BindingFlags.Static);
        Assert.True(at is not null, "缺少 LocalDm.Core.Tablet.ReadingRounds.At");
        return (int)at!.Invoke(null, [phases, phaseId])!;
    }

    private static (int OpenedPages, int StopPage, int TotalPages) Progress(TabletSpikeState state, int round)
    {
        var m = typeof(TabletSpikeState).GetMethod("GetReadingProgress", [typeof(string), typeof(int)]);
        Assert.True(m is not null, "缺少 TabletSpikeState.GetReadingProgress(string, int)");
        return ((int, int, int))m!.Invoke(state, ["role-a", round])!;
    }

    [Fact]
    public void REQ0802_数到当前环节为止有几次读本()
    {
        var seed = LocalDm.Tests.SyntheticPackage.Create().Phases[0];
        string[] titles = ["开场说明", "上篇阅本", "自由讨论", "选角与阅读下半场", "第一轮搜证", "第三阶段阅读", "复盘"];
        var phases = titles.Select((t, i) => seed with { PhaseId = $"p{i}", Title = t }).ToArray();
        Assert.Equal([0, 1, 1, 2, 2, 3, 3], phases.Select(p => Round(phases, p.PhaseId)));
        Assert.Equal(0, Round(phases, null));
        Assert.Equal(0, Round(phases, "不存在"));
    }

    [Fact]
    public async Task REQ0802_第二次读本不会拿第一段当读完()
    {
        var state = new TabletSpikeState(new ThreeStages());
        Assert.True(state.TryClaim("dev-1", "role-a"));
        await state.CommitStageUnsealAsync("dev-1", "role-a", null, _ => Task.FromResult(true), TestContext.Current.CancellationToken);

        Assert.Equal((3, 3, 6), Progress(state, 0));
        Assert.Equal((3, 3, 6), Progress(state, 1));
        Assert.Equal((3, 5, 6), Progress(state, 2));
        Assert.Equal((3, 6, 6), Progress(state, 3));
        Assert.Equal((3, 6, 6), Progress(state, 9));
    }

    [Fact]
    public void REQ0802_没有停读点的本要读到最后一页()
    {
        var state = new TabletSpikeState(new ThreeStages(noStages: true));
        Assert.True(state.TryClaim("dev-1", "role-a"));
        Assert.Equal((0, 6, 6), Progress(state, 1));
    }

    private sealed class ThreeStages(bool noStages = false) : ITabletContent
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
