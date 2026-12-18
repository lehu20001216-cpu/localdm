using LocalDm.Core.Domain;
using LocalDm.Core.Import;

namespace LocalDm.Tests;

/// <summary>
/// 组织者手册的分层按流程声明来：目录名与页号不写死在代码里。
/// 换一份剧本照着声明写就行，不必改软件。
/// </summary>
public sealed class ScriptLayeringTests
{
    [Fact]
    public void Unknown_script_layering_fails_closed()
    {
        var fromNull = ScriptLayeringRule.FromFlow(null);
        var fromEmpty = ScriptLayeringRule.FromFlow(new ScriptFlow());

        Assert.Equal(SegmentVisibility.Private, fromNull.VisibilityFor("组织", 1));
        Assert.Equal(SegmentVisibility.Private, fromNull.VisibilityFor("组织", 8));
        Assert.False(fromNull.IsIgnored("组织", 12));
        Assert.Equal(SegmentVisibility.Private, fromEmpty.VisibilityFor("组织", 1));
    }

    [Fact]
    public void Declared_layering_produces_a_rule_from_the_declaration()
    {
        var flow = new ScriptFlow
        {
            Layering = new ScriptLayering
            {
                OrganizerGroup = "主持手册",
                PublicPages = [1, 2],
                TruthPages = [8, 9],
                IgnoredPages = [12],
            },
        };

        var rule = ScriptLayeringRule.FromFlow(flow);

        Assert.Equal("主持手册", rule.OrganizerGroupName);
        Assert.Equal([1, 2], rule.PublicOrganizerPages);
        Assert.Equal([8, 9], rule.TruthPages);
        Assert.Equal([12], rule.IgnoredPages);
    }

    [Fact]
    public void Declared_layering_divides_the_handbook_by_the_declared_pages()
    {
        var flow = Review(LayeringFlow("组织"), Sources());
        var result = RealScriptPackageBuilder.Build(
            "合成本",
            5,
            Pages(),
            Sources(),
            ScriptLayeringRule.FromFlow(flow),
            flow);

        var byId = result.Package.Segments.ToDictionary(s => s.SegmentId, s => s.Visibility);

        Assert.Equal(SegmentVisibility.Public, byId["seg-组织-1"]);
        Assert.Equal(SegmentVisibility.Public, byId["seg-组织-2"]);
        // 手册里没声明的页是主持人专用页
        Assert.Equal(SegmentVisibility.Private, byId["seg-组织-5"]);
        Assert.Equal(SegmentVisibility.Truth, byId["seg-组织-8"]);
        // 声明为忽略的页根本不进剧本包
        Assert.DoesNotContain(result.Package.Segments, s => s.SegmentId == "seg-组织-12");
    }

    [Fact]
    public void Organizer_group_that_does_not_exist_blocks_the_package()
    {
        var flow = Review(LayeringFlow("不存在的目录"), Sources());
        var result = RealScriptPackageBuilder.Build(
            "合成本",
            5,
            Pages(),
            Sources(),
            ScriptLayeringRule.FromFlow(flow),
            flow);

        Assert.Contains("LAYERING_ORGANIZER_GROUP_MISSING:不存在的目录", result.Readiness.IssueCategories);
        Assert.False(result.Readiness.CanStart);
        Assert.Equal(PackageValidationState.NeedsReview, result.Package.Validation);
    }

    [Fact]
    public void Same_page_number_in_different_files_cannot_share_public_grant()
    {
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", PageNumber = 1, PageLabel = "a-p1", SourcePageNumber = 1, Text = "A文件第1页公共流程", FileId = "file-a", SpanId = "sp-a1" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", PageNumber = 1, PageLabel = "b-p1", SourcePageNumber = 1, Text = "B文件第1页真相内容", FileId = "file-b", SpanId = "sp-b1" },
        };
        var sources = pages.Select(p => new SourceFile
        {
            FileId = p.FileId,
            PrivatePath = p.FileId + ".pdf",
            ContentHash = new string('a', 64),
            PageCount = 1,
            Origin = SourceOrder.ManifestOrder,
            ToolIdentity = "test",
            ParseState = FileParseState.Complete,
        }).ToArray();

        // 仅授权 file-a 的第 1 页为 Public，file-b 的第 1 页不得被误授权为 Public
        var flow = new ScriptFlow
        {
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织",
                PublicPageRefs = [new ScriptPageRef("组织", 1, "file-a")],
                TruthPageRefs = [new ScriptPageRef("组织", 1, "file-b")],
            },
            Steps =
            [
                new ScriptFlowStep { StepId = "reveal", Title = "真相", Kind = ScriptStepKind.Reveal, SourceRef = "第 1 页" },
            ],
        };

        var built = RealScriptPackageBuilder.Build("多文件同页号", 4, pages, sources, flow: Review(flow, sources));
        var bySpan = built.Package.Segments.ToDictionary(s => s.SourceSpanIds[0], s => s.Visibility);
        Assert.Equal(SegmentVisibility.Public, bySpan["sp-a1"]);
        Assert.Equal(SegmentVisibility.Truth, bySpan["sp-b1"]);

        // 缺 FileId 的模糊公共授权在存在同名多文件同页号时必须 Fail-Closed 降回 Private
        var ambiguousFlow = flow with
        {
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织",
                PublicPageRefs = [new ScriptPageRef("组织", 1, null)],
            },
        };
        var ambiguous = RealScriptPackageBuilder.Build("模糊多文件", 4, pages, sources, flow: ambiguousFlow);
        Assert.All(ambiguous.Package.Segments, s => Assert.Equal(SegmentVisibility.Private, s.Visibility));
    }

    [Fact]
    public void Review_fingerprint_covers_legacy_public_pages_and_all_source_hashes()
    {
        var sources = Sources();
        var layer = LayeringFlow("组织").Layering!;
        var baseline = ScriptLayering.ComputeReviewFingerprint(sources, layer);
        var publicChanged = ScriptLayering.ComputeReviewFingerprint(
            sources, layer with { PublicPages = [1, 3] });
        Assert.NotEqual(baseline, publicChanged);

        var changedSource = sources.Select((file, index) => index == 0
            ? file with { ContentHash = new string('b', 64) }
            : file).ToArray();
        Assert.NotEqual(baseline,
            ScriptLayering.ComputeReviewFingerprint(changedSource, layer));

        var changedTruth = ScriptLayering.ComputeReviewFingerprint(
            sources, layer with { TruthPages = [8, 9] });
        Assert.NotEqual(baseline, changedTruth);
    }

    [Fact]
    public void Declared_public_layering_succeeds_without_manual_review_confirmation_or_fingerprint()
    {
        var flow = LayeringFlow("组织");
        var result = RealScriptPackageBuilder.Build(
            "免审核分层本",
            5,
            Pages(),
            Sources(),
            ScriptLayeringRule.FromFlow(flow),
            flow);

        var byId = result.Package.Segments.ToDictionary(s => s.SegmentId, s => s.Visibility);
        Assert.Equal(SegmentVisibility.Public, byId["seg-组织-1"]);
        Assert.Equal(SegmentVisibility.Public, byId["seg-组织-2"]);
        Assert.Equal(SegmentVisibility.Private, byId["seg-组织-5"]);
        Assert.Equal(SegmentVisibility.Truth, byId["seg-组织-8"]);
        Assert.DoesNotContain(result.Package.Segments, s => s.SegmentId == "seg-组织-12");
        Assert.DoesNotContain("PUBLIC_LAYER_REVIEW_REQUIRED", result.Readiness.IssueCategories);
        Assert.True(ScriptLayering.VerifyPackageReviewFingerprint(result.Package));
    }

    private static ScriptFlow Review(ScriptFlow flow, IReadOnlyList<SourceFile> sources)
    {
        var layer = flow.Layering!;
        return flow with
        {
            Layering = layer with
            {
                PublicLayerReviewConfirmed = true,
                PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint(sources, layer),
            },
        };
    }

    private static ScriptFlow LayeringFlow(string organizerGroup) => new()
    {
        Layering = new ScriptLayering
        {
            OrganizerGroup = organizerGroup,
            PublicPages = [1, 2],
            TruthPages = [8],
            IgnoredPages = [12],
        },
        Steps =
        [
            new ScriptFlowStep
            {
                StepId = "read",
                Title = "阅本",
                Kind = ScriptStepKind.Read,
                SourceRef = "第 1 页",
            },
        ],
    };

    private static RealScriptPackageBuilder.ExtractedPage[] Pages() =>
    [
        new() { Group = "组织", PageNumber = 1, PageLabel = "1", Text = "开场信", FileId = "f0", SpanId = "sp0" },
        new() { Group = "组织", PageNumber = 2, PageLabel = "2", Text = "规则说明", FileId = "f1", SpanId = "sp1" },
        new() { Group = "组织", PageNumber = 5, PageLabel = "5", Text = "主持人专用说明", FileId = "f2", SpanId = "sp2" },
        new() { Group = "组织", PageNumber = 8, PageLabel = "8", Text = "案件真相", FileId = "f3", SpanId = "sp3" },
        new() { Group = "组织", PageNumber = 12, PageLabel = "12", Text = "封底", FileId = "f4", SpanId = "sp4" },
    ];

    private static SourceFile[] Sources() => Pages().Select(p => new SourceFile
    {
        FileId = p.FileId,
        PrivatePath = p.FileId,
        ContentHash = new string('a', 64),
        PageCount = 1,
        Origin = SourceOrder.ManifestOrder,
        ToolIdentity = "test",
        ParseState = FileParseState.Complete,
    }).ToArray();
}
