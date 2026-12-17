using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class PcRebuildLibraryPreviewTests
{
    private static ScriptPackage Package() => new()
    {
        SchemaVersion = 1, PackageId = "synthetic", Version = "1", Title = "合成项目", PlayerCount = 4,
        ManifestHash = "synthetic-hash", SourceFiles = [], Spans = [], Segments = [], Materials = [],
        Roles = [
            new RoleIndex { RoleId = "SYNTHETIC_ROLE_ID", PrivateMaterialRef = "SYNTHETIC_PRIVATE_PATH", SourceSpanIds = [] },
            new RoleIndex { RoleId = "r2", PrivateMaterialRef = "SYNTHETIC_PRIVATE_PATH", SourceSpanIds = [] }
        ],
        Phases = [new ScriptPhase { PhaseId = "p1", Title = "SYNTHETIC_UNAPPROVED_PHASE", PublicSegmentIds = [],
            AllowedActions = [], Conditions = [], MaterialIds = [], IsVotePhase = false, IsRevealPhase = false, SourceSpanIds = [] }],
        Truth = new TruthSection { PrivateText = "SYNTHETIC_PRIVATE_SENTINEL", RevealedSegmentIds = [], IsConfirmedByHuman = false },
        Validation = PackageValidationState.Ready,
        Tablet = TabletManifest.Empty with { PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>
        {
            ["SYNTHETIC_ROLE_ID"] = new() { ApprovedForSelection = true, Description = "合成公开介绍", ImageAssetId = "SYNTHETIC_UNVERIFIED_ASSET" },
            ["r2"] = new() { ApprovedForSelection = false, Description = "SYNTHETIC_UNAPPROVED_INTRO" },
            ["outside"] = new() { ApprovedForSelection = true, Description = "SYNTHETIC_FOREIGN_ROLE" }
        }}
    };

    [Fact]
    public void TabletPreviewHasOnlyWhitelistedPublicFields()
    {
        var package = Package() with { PublicSynopsis = new PublicSynopsis
            { Text = "合成公开简介", Status = PublicIntroStatus.Confirmed } };
        var row = new LibraryPackageRow(package.PackageId, package.Title, package.PlayerCount, package.Version,
            "可以开局", true, 0, "", package);
        using var doc = JsonDocument.Parse(AntiLeakJson.Serialize(LibraryPreviewProjection.CreateTabletOption(row),
            AntiLeakJson.WebOptions));
        var root = doc.RootElement;
        Assert.Equal(new[] { "durationMinutes", "id", "playerCount", "roles", "synopsis", "title" },
            root.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        var roles = root.GetProperty("roles").EnumerateArray().ToArray();
        Assert.Single(roles);
        var role = roles[0];
        Assert.Equal(new[] { "description", "imageUrl", "name" },
            role.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        Assert.Equal("合成公开介绍", role.GetProperty("description").GetString());
        Assert.Equal("合成公开简介", root.GetProperty("synopsis").GetString());
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", root.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_FOREIGN_", root.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_UNAPPROVED_INTRO", root.GetRawText(), StringComparison.Ordinal);
        var pending = LibraryPreviewProjection.CreateTabletOption(row with { CanStart = false });
        Assert.Null(pending.Synopsis);
        Assert.Empty(pending.Roles!);
    }

    [Fact]
    public void LibraryPreviewProjectionExcludesPrivateTruthAndUnapprovedAssets()
    {
        var package = Package();
        var row = new LibraryPackageRow(package.PackageId, package.Title, package.PlayerCount, package.Version,
            "可以开局", true, 0, "SYNTHETIC_PRIVATE_PATH", package);
        var preview = LibraryPreviewProjection.Create(row);
        var json = AntiLeakJson.Serialize(preview);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_FOREIGN_", json, StringComparison.Ordinal);
        Assert.Equal(2, preview.Roles.Count);
        Assert.Equal("合成公开介绍", preview.Roles[0].Description);
        Assert.Null(preview.Roles[1].Description);
        Assert.DoesNotContain("SYNTHETIC_UNAPPROVED_INTRO", json, StringComparison.Ordinal);
        Assert.Equal("SYNTHETIC_UNAPPROVED_PHASE", Assert.Single(preview.Phases).Title);
        Assert.Null(preview.Synopsis);
        Assert.True(preview.CanStart);
        var pending = LibraryPreviewProjection.Create(row with { CanStart = false });
        Assert.False(pending.CanStart);
        Assert.All(pending.Roles, role => Assert.Null(role.Description));
        Assert.Equal("synthetic-hash", package.Identity);
    }

    [Fact]
    public void ReadinessBlockersAndEndpointSummarySurfacePublicBlockersWithoutLeaks()
    {
        var epoch = Guid.NewGuid();
        var readyPkg = Package();
        var readyRow = new LibraryPackageRow(readyPkg.PackageId, readyPkg.Title, readyPkg.PlayerCount, readyPkg.Version,
            "可以开局", true, 0, "C:\\private\\ready.json", readyPkg);

        // Ready package omits readinessSummary and readinessBlockers
        var readyPreview = LibraryPreviewProjection.Create(readyRow);
        Assert.Null(readyPreview.ReadinessBlockers);
        Assert.DoesNotContain("readinessBlockers", AntiLeakJson.Serialize(readyPreview, AntiLeakJson.WebOptions), StringComparison.Ordinal);

        // Incomplete package with unconfirmed public layer, unverified phase, and lint error
        var incompletePkg = Package() with
        {
            PackageId = "pkg-incomplete",
            Validation = PackageValidationState.NeedsReview,
            PublicLayerReviewFingerprint = null,
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "p1",
                    Title = "SYNTHETIC_SECRET_PHASE",
                    PublicSegmentIds = [],
                    AllowedActions = [],
                    Conditions = [],
                    MaterialIds = ["MISSING_SECRET_MATERIAL"],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    SourceRef = null,
                    AudioCues =
                    [
                        new PhaseAudioCue(
                            CueId: "SPOILER_CUE_SECRET",
                            Kind: "spoiler",
                            RelativePath: "C:\\secret\\audio.mp3",
                            TriggerNote: "进暗室单独听",
                            TargetRoleId: null)
                    ]
                }
            ]
        };
        var incompleteRow = new LibraryPackageRow(incompletePkg.PackageId, incompletePkg.Title, incompletePkg.PlayerCount, incompletePkg.Version,
            "需要复核", false, 0, "C:\\private\\secret\\incomplete.json", incompletePkg);

        var (summary, blockers) = LibraryPreviewProjection.DescribeReadiness(incompleteRow);
        Assert.NotNull(summary);
        Assert.NotNull(blockers);
        Assert.Contains("待确认公开层", summary, StringComparison.Ordinal);
        Assert.Contains("共 4 项待完成", summary, StringComparison.Ordinal);
        Assert.Contains("公开层审核尚未确认", blockers);
        Assert.Contains("有 1 个流程环节待核实来源依据", blockers);
        Assert.Contains("存在专属音频尚未绑定对应角色", blockers);
        Assert.Contains("存在流程环节引用了未找到的线索材料", blockers);

        // Anti-leak check: no private paths, secret IDs, or truth text cross the boundary
        var previewJson = AntiLeakJson.Serialize(LibraryPreviewProjection.Create(incompleteRow), AntiLeakJson.WebOptions);
        Assert.DoesNotContain("C:\\private", previewJson, StringComparison.Ordinal);
        Assert.DoesNotContain("C:\\secret", previewJson, StringComparison.Ordinal);
        Assert.DoesNotContain("MISSING_SECRET_MATERIAL", previewJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SPOILER_CUE_SECRET", previewJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", previewJson, StringComparison.Ordinal);

        // PcLibraryEndpoint.Handle emits readinessSummary for incomplete row and omits it for ready row
        var endpoint = new PcLibraryEndpoint(epoch, () => [readyRow, incompleteRow]);
        var listReq = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 1, command = "library.list", payload = new { } });
        var reply = endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, listReq);
        Assert.NotNull(reply);
        using var doc = JsonDocument.Parse(reply!);
        var rows = doc.RootElement.GetProperty("data").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.False(rows[0].TryGetProperty("readinessSummary", out _));
        Assert.Equal(summary, rows[1].GetProperty("readinessSummary").GetString());

        // Undeclared phases case
        var noPhasePkg = incompletePkg with { Phases = [] };
        var noPhaseRow = incompleteRow with { Package = noPhasePkg };
        var (_, noPhaseBlockers) = LibraryPreviewProjection.DescribeReadiness(noPhaseRow);
        Assert.NotNull(noPhaseBlockers);
        Assert.Contains("尚未声明剧本流程环节", noPhaseBlockers);
    }
}
