using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class RoleStopPointAnalyzerTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-stop-points-" + Guid.NewGuid().ToString("N"));

    public RoleStopPointAnalyzerTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
                Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    private sealed class StubMagpieGateway : IMagpieGateway
    {
        private readonly Func<MagpieCompletionRequest, string> _complete;
        private readonly IReadOnlyList<string> _models;

        public int CompleteCallCount { get; private set; }

        public StubMagpieGateway(
            Func<MagpieCompletionRequest, string> complete,
            IReadOnlyList<string>? models = null)
        {
            _complete = complete;
            _models = models ?? ["qwen2.5-7b"];
        }

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult(_models);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            CompleteCallCount++;
            return Task.FromResult(_complete(request));
        }
    }

    private static IReadOnlyList<RoleStopPointPageInput> SamplePages() =>
    [
        new(1, "序言：你在雨夜来到古堡，推开了沉重的木门。"),
        new(2, "你在大厅里遇到了其他五位客人，众人各自心怀鬼胎。"),
        new(3, "钟声敲响，第一幕结束，请停止阅读，等待主持人指令。"),
        new(4, "第二天清晨，管家在书房发现了奇怪的脚印。"),
        new(5, "你悄悄收起了桌上的怀表。此处停读，请勿继续翻页。"),
        new(6, "最终复盘：真相逐渐浮出水面。"),
    ];

    [Fact]
    public async Task AnalyzeAsync_uses_AI_structured_json_and_reuses_local_cache_by_fingerprint()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "role-1.stop-points.json");
        var gateway = new StubMagpieGateway(_ =>
            """
            {
              "stages": [
                { "label": "第一幕", "endPage": 3, "stopEvidence": "第一幕结束，请停止阅读" },
                { "label": "第二幕", "endPage": 5, "stopEvidence": "此处停读，请勿继续翻页" },
                { "label": "尾声", "endPage": 6, "stopEvidence": null }
              ]
            }
            """);

        var analyzer = new RoleStopPointAnalyzer(gateway);
        var pages = SamplePages();

        var first = await analyzer.AnalyzeAsync(
            roleId: "role-1",
            pages: pages,
            packageIdentity: "pkg-1",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal("ai", first.Source);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.True(File.Exists(cachePath));
        Assert.Equal(3, first.Stages.Count);
        AssertStageRange(first.Stages[0], 1, "stage-1", "第一幕", 1, 3);
        AssertStageRange(first.Stages[1], 2, "stage-2", "第二幕", 4, 5);
        AssertStageRange(first.Stages[2], 3, "stage-3", "尾声", 6, 6);

        // 第二次调用内容指纹相同：必须直接命中本地缓存，不再请求 AI。
        var second = await analyzer.AnalyzeAsync(
            roleId: "role-1",
            pages: pages,
            packageIdentity: "pkg-1",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal(first.ContentFingerprint, second.ContentFingerprint);
        Assert.Equal(first.Stages.Count, second.Stages.Count);

        // 内容变化后指纹失效：重新触发 AI。
        var modifiedPages = pages.ToList();
        modifiedPages[2] = new RoleStopPointPageInput(3, "第一幕尚未结束，继续往后翻页。");
        var third = await analyzer.AnalyzeAsync(
            roleId: "role-1",
            pages: modifiedPages,
            packageIdentity: "pkg-1",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal(2, gateway.CompleteCallCount);
        Assert.NotEqual(first.ContentFingerprint, third.ContentFingerprint);
    }

    [Fact]
    public async Task AnalyzeAsync_falls_back_to_deterministic_rules_when_AI_unavailable_or_malformed()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "fallback.stop-points.json");
        var failingGateway = new StubMagpieGateway(_ => "not valid json at all");
        var analyzer = new RoleStopPointAnalyzer(failingGateway);

        var plan = await analyzer.AnalyzeAsync(
            roleId: "role-1",
            pages: SamplePages(),
            packageIdentity: "pkg-fallback",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal("heuristic", plan.Source);
        Assert.Equal(3, plan.Stages.Count);
        AssertStageRange(plan.Stages[0], 1, "stage-1", "第一幕", 1, 3);
        AssertStageRange(plan.Stages[1], 2, "stage-2", "第 2 阶段", 4, 5);
        AssertStageRange(plan.Stages[2], 3, "stage-3", "第 3 阶段", 6, 6);
        Assert.False(string.IsNullOrWhiteSpace(plan.Stages[0].StopEvidence));
        Assert.False(string.IsNullOrWhiteSpace(plan.Stages[1].StopEvidence));
    }

    [Fact]
    public void AnalyzeFallback_produces_single_stage_when_no_stop_markers_exist()
    {
        var pages = new List<RoleStopPointPageInput>
        {
            new(1, "普通剧情第一页"),
            new(2, "普通剧情第二页"),
            new(3, "普通剧情第三页"),
        };

        var plan = RoleStopPointAnalyzer.AnalyzeFallback("role-plain", pages, "pkg-plain");

        Assert.Equal("heuristic", plan.Source);
        var stage = Assert.Single(plan.Stages);
        AssertStageRange(stage, 1, "stage-1", "第 1 阶段", 1, 3);
    }

    [Fact]
    public async Task AnalyzeAsync_completes_trailing_stage_and_rejects_non_monotonic_AI_output()
    {
        var ct = TestContext.Current.CancellationToken;
        var incompleteGateway = new StubMagpieGateway(_ =>
            """
            ```json
            {
              "stages": [
                { "label": "第一幕", "endPage": 2, "stopEvidence": "第一幕完" },
                { "label": "第二幕", "endPage": 4, "stopEvidence": "第二幕完" }
              ]
            }
            ```
            """);
        var analyzer = new RoleStopPointAnalyzer(incompleteGateway);

        var plan = await analyzer.AnalyzeAsync(
            roleId: "role-norm",
            pages: SamplePages(),
            packageIdentity: "pkg-norm",
            modelId: "qwen2.5-7b",
            cachePath: null,
            cancellationToken: ct);

        Assert.Equal("ai", plan.Source);
        Assert.Equal(3, plan.Stages.Count);
        // 区间必须连续、不重叠、严格递增并完整覆盖 1..6。
        AssertStageRange(plan.Stages[0], 1, "stage-1", "第一幕", 1, 2);
        AssertStageRange(plan.Stages[1], 2, "stage-2", "第二幕", 3, 4);
        AssertStageRange(plan.Stages[2], 3, "stage-3", "第 3 阶段", 5, 6);

        // 非严格递增的 AI 输出会被拒绝并安全退回规则兜底。
        var nonMonotonicGateway = new StubMagpieGateway(_ =>
            """
            {
              "stages": [
                { "label": "第二幕", "endPage": 4 },
                { "label": "第一幕", "endPage": 2 }
              ]
            }
            """);
        var fallbackPlan = await new RoleStopPointAnalyzer(nonMonotonicGateway).AnalyzeAsync(
            roleId: "role-norm",
            pages: SamplePages(),
            packageIdentity: "pkg-norm",
            modelId: "qwen2.5-7b",
            cachePath: null,
            cancellationToken: ct);

        Assert.Equal("heuristic", fallbackPlan.Source);
        Assert.True(RoleStopPointAnalyzer.ValidateContiguousStages(fallbackPlan.Stages, 6));
    }

    [Fact]
    public async Task AnalyzeAsync_upgrades_heuristic_cache_to_AI_when_gateway_becomes_available()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "upgrade.stop-points.json");
        var pages = SamplePages();

        // 1. 离线阶段先写入 heuristic 缓存。
        var offlineAnalyzer = new RoleStopPointAnalyzer(gateway: null);
        var offlinePlan = await offlineAnalyzer.AnalyzeAsync(
            roleId: "role-upgrade",
            pages: pages,
            packageIdentity: "pkg-upgrade",
            modelId: null,
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal("heuristic", offlinePlan.Source);
        Assert.True(File.Exists(cachePath));

        // 2. 在线有可用模型后，不直接返回离线 heuristic 缓存，而是调用 AI 升级并覆盖缓存。
        var gateway = new StubMagpieGateway(_ =>
            """
            {
              "stages": [
                { "label": "第一幕（AI）", "endPage": 3, "stopEvidence": "第一幕结束，请停止阅读" },
                { "label": "第二幕（AI）", "endPage": 5, "stopEvidence": "此处停读，请勿继续翻页" },
                { "label": "终章（AI）", "endPage": 6, "stopEvidence": null }
              ]
            }
            """);
        var onlineAnalyzer = new RoleStopPointAnalyzer(gateway);
        var upgraded = await onlineAnalyzer.AnalyzeAsync(
            roleId: "role-upgrade",
            pages: pages,
            packageIdentity: "pkg-upgrade",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal("ai", upgraded.Source);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal("第一幕（AI）", upgraded.Stages[0].Label);

        // 3. 再次调用相同指纹应直接命中已升级的 AI 缓存，不再重复请求 AI。
        var cachedAi = await onlineAnalyzer.AnalyzeAsync(
            roleId: "role-upgrade",
            pages: pages,
            packageIdentity: "pkg-upgrade",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal("ai", cachedAi.Source);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal("第一幕（AI）", cachedAi.Stages[0].Label);
    }

    private static void AssertStageRange(
        RoleReadingStage stage,
        int expectedIndex,
        string expectedId,
        string expectedLabel,
        int expectedStart,
        int expectedEnd)
    {
        Assert.Equal(expectedIndex, stage.StageIndex);
        Assert.Equal(expectedId, stage.StageId);
        Assert.Equal(expectedLabel, stage.Label);
        Assert.Equal(expectedStart, stage.StartPage);
        Assert.Equal(expectedEnd, stage.EndPage);
    }
}
