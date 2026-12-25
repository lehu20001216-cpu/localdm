using System.IO;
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
        Assert.Equal(2, roles.Length);
        var role = roles[0];
        Assert.Equal(new[] { "description", "imageUrl", "name" },
            role.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
        Assert.Equal("合成公开介绍", role.GetProperty("description").GetString());
        Assert.Equal("合成公开简介", root.GetProperty("synopsis").GetString());
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_", root.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain("SYNTHETIC_FOREIGN_", root.GetRawText(), StringComparison.Ordinal);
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
        Assert.Equal("SYNTHETIC_UNAPPROVED_INTRO", preview.Roles[1].Description);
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
        Assert.Contains("待核实流程", summary, StringComparison.Ordinal);
        Assert.Contains("共 3 项待完成", summary, StringComparison.Ordinal);
        Assert.DoesNotContain("公开层审核尚未确认", blockers);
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

    [Fact]
    public void IntroReviewListsHandbookTruthAndRoleBookPagesWithoutLeakingPrivatePaths()
    {
        var hash = new string('a', 64);
        var package = Package() with
        {
            SourceFiles =
            [
                new SourceFile
                {
                    FileId = "f-handbook",
                    PrivatePath = "C:\\secret-root\\handbook.pdf",
                    ContentHash = hash,
                    PageCount = 3,
                    Origin = SourceOrder.PageOrder,
                    ToolIdentity = "test",
                    ParseState = FileParseState.Complete,
                },
                new SourceFile
                {
                    FileId = "f-role",
                    PrivatePath = "C:\\secret-root\\role1.pdf",
                    ContentHash = hash,
                    PageCount = 2,
                    Origin = SourceOrder.PageOrder,
                    ToolIdentity = "test",
                    ParseState = FileParseState.Complete,
                },
            ],
            Spans =
            [
                new SourceSpan { SpanId = "sp-h1", FileId = "f-handbook", PageNumber = 1, BlockNumber = 0, ToolLocator = "p1", TextHash = hash, OriginalText = "h1" },
                new SourceSpan { SpanId = "sp-h2", FileId = "f-handbook", PageNumber = 2, BlockNumber = 0, ToolLocator = "p2", TextHash = hash, OriginalText = "h2" },
                new SourceSpan { SpanId = "sp-t3", FileId = "f-handbook", PageNumber = 3, BlockNumber = 0, ToolLocator = "p3", TextHash = hash, OriginalText = "t3" },
                new SourceSpan { SpanId = "sp-r1", FileId = "f-role", PageNumber = 1, BlockNumber = 0, ToolLocator = "p1", TextHash = hash, OriginalText = "r1" },
            ],
            Segments =
            [
                new CanonicalSegment { SegmentId = "seg-h1", OriginalText = "h1", SourceSpanIds = ["sp-h1"], Visibility = SegmentVisibility.Public },
                new CanonicalSegment { SegmentId = "seg-h2", OriginalText = "h2", SourceSpanIds = ["sp-h2"], Visibility = SegmentVisibility.Private },
                new CanonicalSegment { SegmentId = "seg-t3", OriginalText = "t3", SourceSpanIds = ["sp-t3"], Visibility = SegmentVisibility.Truth },
                new CanonicalSegment { SegmentId = "seg-r1", OriginalText = "r1", SourceSpanIds = ["sp-r1"], Visibility = SegmentVisibility.Private },
            ],
            Roles =
            [
                new RoleIndex { RoleId = "SYNTHETIC_ROLE_ID", PrivateMaterialRef = "SYNTHETIC_PRIVATE_PATH", SourceSpanIds = ["sp-r1"] },
            ],
        };

        var row = new LibraryPackageRow(package.PackageId, package.Title, package.PlayerCount, package.Version,
            "可以开局", true, 0, "", package);
        var review = LibraryPreviewProjection.CreateIntroReview(row);
        Assert.NotNull(review.HandbookSources);
        Assert.Equal([1, 2, 3], review.HandbookSources!.Select(s => s.PageNumber).ToArray());
        Assert.All(review.HandbookSources!, s => Assert.Equal("handbook.pdf", s.FileName));
        Assert.NotNull(review.TruthSources);
        Assert.Equal([3], review.TruthSources!.Select(s => s.PageNumber).ToArray());
        Assert.NotNull(review.RoleBookSources);
        Assert.Single(review.RoleBookSources!);
        Assert.Equal("SYNTHETIC_ROLE_ID", review.RoleBookSources![0].GroupName);

        var json = AntiLeakJson.Serialize(review, AntiLeakJson.WebOptions);
        Assert.DoesNotContain("C:\\secret-root", json, StringComparison.Ordinal);
    }

    [Fact]
    public void LibraryBgmPreviewUrlAndReadOnlyAudioResourceEnforceInventoryWhitelist()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-bgm-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var audioDir = Path.Combine(tempRoot, "preserved");
            Directory.CreateDirectory(audioDir);
            var mp3Bytes = new byte[] { 0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 };
            var audioPath = Path.Combine(audioDir, "track1.mp3");
            File.WriteAllBytes(audioPath, mp3Bytes);
            var sha = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(mp3Bytes));

            var package = Package() with
            {
                ImportInventory = new ImportInventory
                {
                    FolderFileCount = 1,
                    UniqueZipMemberCount = 0,
                    Entries =
                    [
                        new ImportInventoryEntry
                        {
                            RelativePath = "bgm/track1.mp3",
                            Sha256 = sha,
                            Disposition = ImportFileDisposition.Audio,
                            PreservedRelativePath = "preserved/track1.mp3",
                        },
                    ],
                    Bgm = new BgmManifest
                    {
                        Tracks =
                        [
                            new BgmTrackEntry
                            {
                                Index = 1,
                                Title = "开场曲",
                                Artist = "作曲",
                                MatchedAudioRelativePath = "bgm/track1.mp3",
                                MatchedAudioSha256 = sha,
                            },
                            new BgmTrackEntry
                            {
                                Index = 2,
                                Title = "缺音频曲目",
                                MatchedAudioRelativePath = null,
                            },
                        ],
                    },
                },
            };

            var row = new LibraryPackageRow(package.PackageId, package.Title, package.PlayerCount, package.Version,
                "可以开局", true, 0, Path.Combine(tempRoot, "packages", "pkg.json"), package);
            var preview = LibraryPreviewProjection.Create(row);
            Assert.NotNull(preview.BgmSummary);
            var track1 = preview.BgmSummary!.Tracks[0];
            var track2 = preview.BgmSummary!.Tracks[1];
            Assert.NotNull(track1.PreviewAudioUrl);
            Assert.StartsWith("/audio/library/", track1.PreviewAudioUrl, StringComparison.Ordinal);
            Assert.Null(track2.PreviewAudioUrl);

            var payload = PcAudioResource.ReadLibraryTrack([row], tempRoot, track1.PreviewAudioUrl!);
            Assert.NotNull(payload);
            Assert.Equal("audio/mpeg", payload!.ContentType);
            Assert.Equal(mp3Bytes, payload.Bytes);

            // 未匹配曲目、不存在包、路径穿越一律拒绝
            Assert.Null(PcAudioResource.ReadLibraryTrack([row], tempRoot, PcAudioResource.BuildLibraryTrackUrl(package.PackageId, package.Identity, 2)));
            Assert.Null(PcAudioResource.ReadLibraryTrack([row], tempRoot, "/audio/library/other/id/1"));
            Assert.Null(PcAudioResource.ReadLibraryTrack([row], tempRoot, "/audio/library/../etc/1"));

            // 歌单截图没认出来时，按流程里要放的歌列，照样能试听；剧透音频不列
            var noList = package with
            {
                Phases =
                [
                    package.Phases[0] with
                    {
                        AudioCues =
                        [
                            new PhaseAudioCue("c1", "spoiler", "bgm/ending.mp3"),
                            new PhaseAudioCue("c2", "bgm", "bgm/作曲 - 夜曲.mp3"),
                            new PhaseAudioCue("c3", "bgm", "bgm/作曲 - 夜曲.mp3"),
                        ],
                    },
                ],
                ImportInventory = package.ImportInventory! with
                {
                    Bgm = new BgmManifest(),
                    Entries = [package.ImportInventory.Entries[0] with { RelativePath = "bgm/作曲 - 夜曲.mp3" }],
                },
            };
            var noListRow = row with { Package = noList };
            var song = Assert.Single(LibraryPreviewProjection.Create(noListRow).BgmSummary!.Tracks);
            Assert.Equal(("夜曲", "作曲"), (song.Title, song.Artist));
            Assert.Equal([noList.Phases[0].Title], song.UsedInPhases);
            Assert.Equal(mp3Bytes, PcAudioResource.ReadLibraryTrack([noListRow], tempRoot, song.PreviewAudioUrl!)!.Bytes);
        }
        finally
        {
            if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true);
        }
    }
}
