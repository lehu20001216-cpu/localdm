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
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(LibraryPreviewProjection.CreateTabletOption(row),
            new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var root = doc.RootElement;
        Assert.Equal(new[] { "durationMinutes", "id", "playerCount", "roles", "synopsis", "title" },
            root.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        var roles = root.GetProperty("roles").EnumerateArray().ToArray();
        Assert.Equal(2, roles.Length);
        var role = roles[0];
        Assert.Equal(new[] { "description", "imageUrl", "name" },
            role.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        Assert.Equal("合成公开介绍", role.GetProperty("description").GetString());
        Assert.Equal("合成公开简介", root.GetProperty("synopsis").GetString());
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", root.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_FOREIGN_", root.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_UNAPPROVED_PHASE", root.GetRawText(), StringComparison.Ordinal);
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
        var json = JsonSerializer.Serialize(preview);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_FOREIGN_", json, StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_UNAPPROVED_PHASE", json, StringComparison.Ordinal);
        Assert.Equal(2, preview.Roles.Count);
        Assert.Equal("合成公开介绍", preview.Roles[0].Description);
        Assert.Equal("SYNTHETIC_UNAPPROVED_INTRO", preview.Roles[1].Description);
        Assert.Equal("流程环节 1", Assert.Single(preview.Phases).Title);
        Assert.Null(preview.Synopsis);
        Assert.True(preview.CanStart);
        var pending = LibraryPreviewProjection.Create(row with { CanStart = false });
        Assert.False(pending.CanStart);
        Assert.All(pending.Roles, role => Assert.Null(role.Description));
        Assert.Equal("synthetic-hash", package.Identity);
    }
}
