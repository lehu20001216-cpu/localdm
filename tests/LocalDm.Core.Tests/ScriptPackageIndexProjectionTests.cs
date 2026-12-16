using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

public sealed class ScriptPackageIndexProjectionTests
{
    [Fact]
    public void Index_caches_projection_structures_and_isolates_with_clones()
    {
        var basePkg = CreatePackage(publicCount: 10, secretCount: 4);
        var revealedSession = new Session
        {
            SessionId = "s-rev",
            PackageId = basePkg.PackageId,
            PackageVersion = basePkg.Version,
            ManifestHash = basePkg.ManifestHash,
            State = SessionState.Revealed,
            CurrentPhaseId = "p2",
            Revision = 1,
            ReleasedMaterialIds = [],
        };

        var index1 = ScriptPackageIndex.For(basePkg);
        Assert.Same(index1, ScriptPackageIndex.For(basePkg));

        var cloned = basePkg with
        {
            Truth = basePkg.Truth with { RevealedSegmentIds = ["truth-0", "truth-1"] },
        };
        var index2 = ScriptPackageIndex.For(cloned);
        Assert.NotSame(index1, index2);
        Assert.Single(index1.RevealedTruthTexts);
        Assert.Equal(2, index2.RevealedTruthTexts.Count);
        Assert.Equal(["真相段落 0"], TruthAccess.RevealedTexts(basePkg, revealedSession));
        Assert.Equal(["真相段落 0", "真相段落 1"], TruthAccess.RevealedTexts(cloned, revealedSession));
    }

    [Fact]
    public void Public_projection_and_context_builder_match_expected_visibility_and_hide_secrets()
    {
        var pkg = CreatePackage(publicCount: 20, secretCount: 5);
        var session = new Session
        {
            SessionId = "s-proj",
            PackageId = pkg.PackageId,
            PackageVersion = pkg.Version,
            ManifestHash = pkg.ManifestHash,
            State = SessionState.Revealed,
            CurrentPhaseId = "p2",
            Revision = 3,
            ReleasedMaterialIds = ["m1"],
        };

        var view = PublicSessionProjector.Project(pkg, session);
        Assert.Equal("p2", view.CurrentPhase.PhaseId);
        Assert.Equal("第二幕", view.CurrentPhase.Title);
        Assert.Equal(2, view.PhaseTrack.Count);
        Assert.Equal(["真相段落 0"], view.RevealedTexts);
        Assert.Contains("pub-1", view.CurrentPhase.PublicSegmentIds);
        Assert.DoesNotContain("sec-0", view.CurrentPhase.PublicSegmentIds);

        var ctx = new PublicContextBuilder().Build(pkg, session, ["pub-1", "sec-0"]);
        Assert.DoesNotContain("绝密真相", ctx, StringComparison.Ordinal);
        Assert.DoesNotContain("机密段落", ctx, StringComparison.Ordinal);
        Assert.Contains("公开段落 1", ctx, StringComparison.Ordinal);
    }

    [Fact]
    public void Index_handles_large_packages_without_quadratic_work()
    {
        var pkg = CreatePackage(publicCount: 1800, secretCount: 200);
        var session = new Session
        {
            SessionId = "s-large",
            PackageId = pkg.PackageId,
            PackageVersion = pkg.Version,
            ManifestHash = pkg.ManifestHash,
            State = SessionState.Playing,
            CurrentPhaseId = "p2",
            Revision = 1,
            ReleasedMaterialIds = [],
        };

        // Warm index
        _ = PublicSessionProjector.Project(pkg, session);

        for (int i = 0; i < 200; i++)
        {
            var view = PublicSessionProjector.Project(pkg, session);
            Assert.Equal(900, view.CurrentPhase.PublicSegmentIds.Count);
        }
    }

    private static ScriptPackage CreatePackage(int publicCount, int secretCount)
    {
        var segments = new List<CanonicalSegment>(publicCount + secretCount);
        var p1PublicIds = new List<string>();
        var p2PublicIds = new List<string>();
        var p1Spans = new List<string>();
        var p2Spans = new List<string>();
        for (int i = 0; i < publicCount; i++)
        {
            var segId = $"pub-{i}";
            var spanId = $"sp-pub-{i}";
            if (i % 2 == 0)
            {
                p1PublicIds.Add(segId);
                p1Spans.Add(spanId);
            }
            else
            {
                p2PublicIds.Add(segId);
                p2Spans.Add(spanId);
            }
            segments.Add(new CanonicalSegment
            {
                SegmentId = segId,
                OriginalText = $"公开段落 {i}",
                Visibility = SegmentVisibility.Public,
                SourceSpanIds = [spanId],
            });
        }
        for (int i = 0; i < secretCount; i++)
        {
            var spanId = $"sp-sec-{i}";
            p2Spans.Add(spanId);
            segments.Add(new CanonicalSegment
            {
                SegmentId = $"sec-{i}",
                OriginalText = $"机密段落 {i}",
                Visibility = SegmentVisibility.Private,
                SourceSpanIds = [spanId],
            });
        }
        segments.Add(new CanonicalSegment { SegmentId = "truth-0", OriginalText = "真相段落 0", Visibility = SegmentVisibility.Truth, SourceSpanIds = ["sp-truth-0"] });
        segments.Add(new CanonicalSegment { SegmentId = "truth-1", OriginalText = "真相段落 1", Visibility = SegmentVisibility.Truth, SourceSpanIds = ["sp-truth-1"] });

        return new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-index-test",
            Version = "1",
            Title = "索引测试剧本",
            PlayerCount = 4,
            ManifestHash = new string('b', 64),
            SourceFiles = [],
            Spans = [],
            Segments = segments,
            Roles = [],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "p1",
                    Title = "第一幕",
                    PublicSegmentIds = p1PublicIds,
                    AllowedActions = [PublicAction.Start, PublicAction.Advance],
                    Conditions = [],
                    MaterialIds = ["m1"],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = p1Spans,
                },
                new ScriptPhase
                {
                    PhaseId = "p2",
                    Title = "第二幕",
                    PublicSegmentIds = p2PublicIds,
                    AllowedActions = [PublicAction.Reveal, PublicAction.Complete],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = true,
                    SourceSpanIds = p2Spans,
                },
            ],
            Materials = [new Material { MaterialId = "m1", Label = "线索一", SourceSpanIds = ["sp-pub-0"] }],
            Truth = new TruthSection { RevealedSegmentIds = ["truth-0"], PrivateText = "绝密真相内容", IsConfirmedByHuman = true },
            Validation = PackageValidationState.Ready,
        };
    }
}
