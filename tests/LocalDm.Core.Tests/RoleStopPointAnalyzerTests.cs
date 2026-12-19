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
    public async Task AnalyzeAsync_returns_undetermined_without_guessing_when_AI_unavailable_or_malformed()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "undetermined.stop-points.json");
        var failingGateway = new StubMagpieGateway(_ => "not valid json at all");
        var analyzer = new RoleStopPointAnalyzer(failingGateway);

        var plan = await analyzer.AnalyzeAsync(
            roleId: "role-1",
            pages: SamplePages(),
            packageIdentity: "pkg-undetermined",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal(RoleStopPointAnalyzer.SourceUndetermined, plan.Source);
        Assert.Empty(plan.Stages);
        Assert.Equal(6, plan.TotalPages);
        Assert.False(File.Exists(cachePath));

        // 完全无网关 / 离线时同样标为阶段未定，绝不使用程序规则硬猜。
        var offlinePlan = await new RoleStopPointAnalyzer(gateway: null).AnalyzeAsync(
            roleId: "role-1",
            pages: SamplePages(),
            packageIdentity: "pkg-undetermined",
            modelId: null,
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal(RoleStopPointAnalyzer.SourceUndetermined, offlinePlan.Source);
        Assert.Empty(offlinePlan.Stages);
    }

    [Fact]
    public async Task AnalyzeAsync_preserves_admin_reviewed_pages_over_AI_and_persists_them()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "reviewed.stop-points.json");
        var pages = SamplePages();
        var fingerprint = RoleStopPointAnalyzer.ComputeContentFingerprint("pkg-review", "role-1", pages);

        var reviewed = RoleStopPointAnalyzer.BuildReviewedPlan(
            roleId: "role-1",
            totalPages: pages.Count,
            contentFingerprint: fingerprint,
            stageEndPages: [2, 4, 6]);
        RoleStopPointAnalyzer.SaveToCache(cachePath, reviewed);

        var aiGateway = new StubMagpieGateway(_ =>
            """
            {
              "stages": [
                { "label": "AI第一幕", "endPage": 3, "stopEvidence": "第一幕结束" },
                { "label": "AI第二幕", "endPage": 6, "stopEvidence": null }
              ]
            }
            """);

        // 即使传入可用 AI 且 forceReanalyze=true，管理员手动改过的页码仍然优先。
        var loaded = await new RoleStopPointAnalyzer(aiGateway).AnalyzeAsync(
            roleId: "role-1",
            pages: pages,
            packageIdentity: "pkg-review",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            forceReanalyze: true,
            cancellationToken: ct);

        Assert.Equal(RoleStopPointAnalyzer.SourceReviewed, loaded.Source);
        Assert.Equal(0, aiGateway.CompleteCallCount);
        Assert.Equal([2, 4, 6], loaded.Stages.Select(s => s.EndPage).ToArray());

        // 重新从磁盘读取仍保持管理员修改。
        var fromDisk = RoleStopPointAnalyzer.TryLoadFromCache(cachePath, "role-1", fingerprint);
        Assert.NotNull(fromDisk);
        Assert.Equal(RoleStopPointAnalyzer.SourceReviewed, fromDisk!.Source);
        Assert.Equal([2, 4, 6], fromDisk.Stages.Select(s => s.EndPage).ToArray());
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

        Assert.Equal(RoleStopPointAnalyzer.SourceAi, plan.Source);
        Assert.Equal(3, plan.Stages.Count);
        AssertStageRange(plan.Stages[0], 1, "stage-1", "第一幕", 1, 2);
        AssertStageRange(plan.Stages[1], 2, "stage-2", "第二幕", 3, 4);
        AssertStageRange(plan.Stages[2], 3, "stage-3", "第 3 阶段", 5, 6);

        // 非严格递增的 AI 输出会被拒绝并标为阶段未定，绝不硬猜。
        var nonMonotonicGateway = new StubMagpieGateway(_ =>
            """
            {
              "stages": [
                { "label": "第二幕", "endPage": 4 },
                { "label": "第一幕", "endPage": 2 }
              ]
            }
            """);
        var rejectedPlan = await new RoleStopPointAnalyzer(nonMonotonicGateway).AnalyzeAsync(
            roleId: "role-norm",
            pages: SamplePages(),
            packageIdentity: "pkg-norm",
            modelId: "qwen2.5-7b",
            cachePath: null,
            cancellationToken: ct);

        Assert.Equal(RoleStopPointAnalyzer.SourceUndetermined, rejectedPlan.Source);
        Assert.Empty(rejectedPlan.Stages);
    }

    [Fact]
    public async Task AnalyzeAsync_ignores_legacy_heuristic_cache_and_upgrades_to_AI_when_available()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "legacy-heuristic.stop-points.json");
        var pages = SamplePages();
        var fingerprint = RoleStopPointAnalyzer.ComputeContentFingerprint("pkg-upgrade", "role-upgrade", pages);

        // 模拟旧版写入的 heuristic 缓存。
        RoleStopPointAnalyzer.SaveToCache(cachePath, new RoleStopPointPlan
        {
            RoleId = "role-upgrade",
            TotalPages = pages.Count,
            ContentFingerprint = fingerprint,
            Source = "heuristic",
            Stages =
            [
                new RoleReadingStage { StageIndex = 1, StageId = "stage-1", Label = "第 1 阶段", StartPage = 1, EndPage = pages.Count },
            ],
        });

        // TryLoadFromCache 必须忽略旧版 heuristic 缓存。
        Assert.Null(RoleStopPointAnalyzer.TryLoadFromCache(cachePath, "role-upgrade", fingerprint));

        // 在线有可用模型后调用 AI 并覆盖缓存。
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

        Assert.Equal(RoleStopPointAnalyzer.SourceAi, upgraded.Source);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal("第一幕（AI）", upgraded.Stages[0].Label);

        // 再次调用相同指纹应直接命中已升级的 AI 缓存。
        var cachedAi = await onlineAnalyzer.AnalyzeAsync(
            roleId: "role-upgrade",
            pages: pages,
            packageIdentity: "pkg-upgrade",
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal(RoleStopPointAnalyzer.SourceAi, cachedAi.Source);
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
