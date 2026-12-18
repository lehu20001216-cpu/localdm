using System.IO;
using System.Text;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>
/// 海报封面候选（ReviewedArtwork.Eligible + LibraryCoverPicker 预览票据确认）与 PC 详情页导入清单投影测试。
/// </summary>
public sealed class ImportInventoryCoverTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("dm-inv-cover-");
    private readonly LibraryCoverPicker _picker = new();
    private string Packages => Path.Combine(_root.FullName, "packages");
    private string Frozen => Path.Combine(Packages, "book.json");

    public void Dispose() => _root.Delete(true);

    private static byte[] PosterPng()
    {
        var rgb = new byte[64 * 48 * 3];
        for (var i = 0; i < rgb.Length; i += 3)
        {
            rgb[i] = 48;
            rgb[i + 1] = 92;
            rgb[i + 2] = 140;
        }

        return PngCodec.Encode(rgb, 64, 48);
    }

    private ScriptPackage PackageWithPosterAndTruth(out TabletAsset posterAsset, out TabletAsset truthAsset)
    {
        var p = SyntheticPackage.Create();
        var file = p.SourceFiles.Single();
        var posterBytes = PosterPng();
        var posterHash = ReviewedArtwork.Digest(posterBytes);
        const string posterRelPath = "3.开本资料/背景.png";
        var posterKey = ReviewedArtwork.Digest(Encoding.UTF8.GetBytes(posterRelPath));

        posterAsset = new TabletAsset
        {
            AssetId = "cover-candidate-" + posterKey,
            RelativePath = "cover-candidates/" + posterKey + ".png",
            ContentHash = posterHash,
            SourceContentHash = posterHash,
            Kind = TabletAssetKind.CoverCandidate,
            SourceFileId = posterRelPath,
            SourcePageNumber = 1,
        };

        var truthKey = ReviewedArtwork.Digest(Encoding.UTF8.GetBytes(file.FileId)) + "-p7";
        truthAsset = new TabletAsset
        {
            AssetId = "truth-page-" + truthKey,
            RelativePath = "truth-pages/" + truthKey + ".png",
            ContentHash = posterHash,
            SourceContentHash = file.ContentHash,
            Kind = TabletAssetKind.TruthPage,
            SourceFileId = file.FileId,
            SourcePageNumber = 7,
        };

        return p with
        {
            PublicLayerReviewFingerprint = ScriptLayering.ComputePackageReviewFingerprint(p.SourceFiles, p.Spans, p.Segments),
            ImportInventory = new ImportInventory
            {
                FolderFileCount = 2,
                UniqueZipMemberCount = 0,
                Entries =
                [
                    new ImportInventoryEntry
                    {
                        RelativePath = posterRelPath,
                        Sha256 = posterHash,
                        Disposition = ImportFileDisposition.CoverCandidate,
                        Reason = "海报/宣传图，已加入书架封面候选（需经预览确认后才公开）",
                    },
                    new ImportInventoryEntry
                    {
                        RelativePath = "thumbs.db",
                        Sha256 = new string('f', 64),
                        Disposition = ImportFileDisposition.Excluded,
                        Reason = "系统杂项文件，已排除",
                    },
                ],
            },
            Tablet = TabletManifest.Empty with
            {
                PublicHandbookPageAssetIds = [],
                TruthPageAssetIds = [truthAsset.AssetId],
                CoverCandidateAssetIds = [posterAsset.AssetId],
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    [posterAsset.AssetId] = posterAsset,
                    [truthAsset.AssetId] = truthAsset,
                },
            },
        };
    }

    [Fact]
    public async Task Poster_is_eligible_before_truth_for_cover_picker_but_never_auto_published()
    {
        var ct = TestContext.Current.CancellationToken;
        var p = PackageWithPosterAndTruth(out var posterAsset, out var truthAsset);

        // 海报出现在封面候选里且排序优先于真相页
        var eligible = ReviewedArtwork.Eligible(p);
        Assert.Contains(eligible, a => a.AssetId == posterAsset.AssetId);
        Assert.Equal(posterAsset.AssetId, eligible[0].AssetId);
        var truthIndex = eligible.ToList().FindIndex(a => a.AssetId == truthAsset.AssetId);
        Assert.True(truthIndex > 0);

        Directory.CreateDirectory(Packages);
        File.WriteAllText(Frozen, JsonSerializer.Serialize(p));
        var posterPath = ReviewedArtwork.Resolve(_root.FullName, p, posterAsset);
        Directory.CreateDirectory(Path.GetDirectoryName(posterPath)!);
        File.WriteAllBytes(posterPath, PosterPng());

        var library = new LibraryViewModel(Packages);
        await library.LoadAsync(ct);

        // 未经预览票据确认时，海报不得自动公开
        Assert.Null(library.PublicCoverFor(p));
        Assert.Null(PublicCoverStore.Load(Packages, p));

        // 经 LibraryCoverPicker 预览 + 票据确认后才能公开
        var preview = Assert.IsType<PcCoverResult>(
            _picker.Run(library, new PcCoverInput(CoverSelectionStore.Key(p), "browse", 0, ""), () => null));
        Assert.NotNull(preview.Preview);
        var ticket = Assert.IsType<string>(preview.Ticket);
        Assert.Null(library.PublicCoverFor(p));

        var applied = Assert.IsType<PcCoverResult>(
            _picker.Run(library, new PcCoverInput(CoverSelectionStore.Key(p), "apply", 0, ticket), () => null));
        Assert.Equal(preview.Preview, applied.CoverUrl);
        Assert.NotNull(library.PublicCoverFor(p));
    }

    [Fact]
    public async Task Main_poster_is_auto_published_and_tampered_poster_is_not()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = PackageWithPosterAndTruth(out var posterAsset, out var truthAsset);
        var inventory = basePkg.ImportInventory!;
        var p = basePkg with
        {
            ImportInventory = inventory with
            {
                Entries = [inventory.Entries[0] with { IsMainPoster = true }, .. inventory.Entries.Skip(1)],
            },
        };

        Directory.CreateDirectory(Packages);
        File.WriteAllText(Frozen, JsonSerializer.Serialize(p));
        var posterPath = ReviewedArtwork.Resolve(_root.FullName, p, posterAsset);
        Directory.CreateDirectory(Path.GetDirectoryName(posterPath)!);
        File.WriteAllBytes(posterPath, PosterPng());

        Assert.Equal(posterAsset.AssetId, ReviewedArtwork.MainPoster(p)?.AssetId);
        Assert.NotNull(PublicCoverStore.Load(Packages, p));

        // 哈希对不上（被篡改）的主海报不自动公开，也不退到真相页
        var tampered = p with
        {
            Tablet = p.Tablet! with
            {
                Assets = new Dictionary<string, TabletAsset>(p.Tablet.Assets, StringComparer.Ordinal)
                {
                    [posterAsset.AssetId] = posterAsset with { ContentHash = new string('0', 64) },
                },
            },
        };
        Assert.Null(ReviewedArtwork.MainPoster(tampered));

        var library = new LibraryViewModel(Packages);
        await library.LoadAsync(ct);
        Assert.NotNull(library.PublicCoverFor(p));
        Assert.NotEqual(truthAsset.AssetId, ReviewedArtwork.MainPoster(p)!.AssetId);
    }

    [Fact]
    public void Library_preview_projection_exposes_inventory_and_handles_legacy_packages()
    {
        var legacy = SyntheticPackage.Create();
        var legacyRow = new LibraryPackageRow(legacy.PackageId, legacy.Title, legacy.PlayerCount, legacy.Version, "可开局", true, 1, "legacy.json", legacy);
        var legacyPreview = LibraryPreviewProjection.Create(legacyRow);
        Assert.Null(legacyPreview.ImportInventory);

        var withPoster = PackageWithPosterAndTruth(out _, out _);
        var posterRow = new LibraryPackageRow(withPoster.PackageId, withPoster.Title, withPoster.PlayerCount, withPoster.Version, "可开局", true, 1, "new.json", withPoster);
        var preview = LibraryPreviewProjection.Create(posterRow);
        Assert.NotNull(preview.ImportInventory);
        Assert.Equal(2, preview.ImportInventory!.Entries.Count);
        Assert.Contains(preview.ImportInventory.Entries, e => e.FileName == "背景.png" && e.DispositionLabel == "封面候选");
        Assert.Contains(preview.ImportInventory.Entries, e => e.FileName == "thumbs.db" && e.DispositionLabel == "被排除");
    }

    [Fact]
    public void Library_preview_projection_excludes_private_and_spoiler_bgm_cues()
    {
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            AudioCues =
            [
                new PhaseAudioCue("bgm-private", "bgm", "音频/1.mp3", TargetRoleId: basePkg.Roles[0].RoleId),
                new PhaseAudioCue("bgm-spoiler", "spoiler", "音频/2.mp3"),
                new PhaseAudioCue("bgm-public", "bgm", "音频/3.mp3"),
            ],
        };
        var pkg = basePkg with
        {
            Phases = [phase0, .. basePkg.Phases.Skip(1)],
            ImportInventory = new ImportInventory
            {
                FolderFileCount = 3,
                UniqueZipMemberCount = 0,
                Entries =
                [
                    new ImportInventoryEntry { RelativePath = "音频/1.mp3", Sha256 = new string('1', 64), Disposition = ImportFileDisposition.Audio, Reason = "音频" },
                    new ImportInventoryEntry { RelativePath = "音频/2.mp3", Sha256 = new string('2', 64), Disposition = ImportFileDisposition.Audio, Reason = "音频" },
                    new ImportInventoryEntry { RelativePath = "音频/3.mp3", Sha256 = new string('3', 64), Disposition = ImportFileDisposition.Audio, Reason = "音频" },
                ],
                Bgm = new BgmManifest
                {
                    Tracks =
                    [
                        new BgmTrackEntry { Index = 1, Title = "私有曲", MatchedAudioRelativePath = "音频/1.mp3" },
                        new BgmTrackEntry { Index = 2, Title = "剧透曲", MatchedAudioRelativePath = "音频/2.mp3" },
                        new BgmTrackEntry { Index = 3, Title = "公开曲", MatchedAudioRelativePath = "音频/3.mp3" },
                    ],
                },
            },
        };

        var row = new LibraryPackageRow(pkg.PackageId, pkg.Title, pkg.PlayerCount, pkg.Version, "可开局", true, 1, "bgm.json", pkg);
        var preview = LibraryPreviewProjection.Create(row);

        Assert.NotNull(preview.BgmSummary);
        var t1 = Assert.Single(preview.BgmSummary!.Tracks, t => t.Order == 1);
        var t2 = Assert.Single(preview.BgmSummary.Tracks, t => t.Order == 2);
        var t3 = Assert.Single(preview.BgmSummary.Tracks, t => t.Order == 3);

        Assert.Empty(t1.UsedInPhases);
        Assert.True(t1.IsUnused);
        Assert.Empty(t2.UsedInPhases);
        Assert.True(t2.IsUnused);
        Assert.Single(t3.UsedInPhases, phase0.Title);
        Assert.False(t3.IsUnused);
    }

    [Fact]
    public void Import_wizard_bgm_edits_and_audio_assignment_sync_into_built_flow()
    {
        var wizard = new ImportWizardViewModel(
            _root.FullName,
            Packages,
            () => new ScriptImportService(new ScriptImportOptions { DataRoot = _root.FullName }),
            new LocalDm.Core.Import.FlowDrafter(new StubModelGateway()),
            () => "stub-model");

        var sha1 = new string('a', 64);
        var sha2 = new string('b', 64);
        var inventory = new ImportInventory
        {
            FolderFileCount = 2,
            UniqueZipMemberCount = 0,
            Entries =
            [
                new ImportInventoryEntry { RelativePath = "音频/track1.mp3", Sha256 = sha1, Disposition = ImportFileDisposition.Audio, Reason = "音频" },
                new ImportInventoryEntry { RelativePath = "音频/track2.mp3", Sha256 = sha2, Disposition = ImportFileDisposition.Audio, Reason = "音频" },
            ],
            Bgm = new BgmManifest
            {
                TracklistOcr = new BgmOcrArtifact
                {
                    SourceRelativePath = "歌单.png",
                    Sha256 = new string('c', 64),
                    RawOcrText = "1. Track1\n2. Track2\n",
                },
                UsageOcr = new BgmOcrArtifact
                {
                    SourceRelativePath = "用法.png",
                    Sha256 = new string('d', 64),
                    RawOcrText = "开场：循环播放 1\n",
                },
                Tracks =
                [
                    new BgmTrackEntry { Index = 1, Title = "Track1", MatchedAudioRelativePath = "音频/track1.mp3", MatchedAudioSha256 = sha1 },
                    new BgmTrackEntry { Index = 2, Title = "Track2", MatchedAudioRelativePath = "音频/track2.mp3", MatchedAudioSha256 = sha2 },
                ],
            },
        };

        var extraction = new ScriptExtraction
        {
            StoryRoot = _root.FullName,
            Sources = [],
            Pages = [],
            FailedPages = [],
            Inventory = inventory,
        };
        var setExtraction = typeof(ImportWizardViewModel).GetMethod(
            "SetExtraction",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        Assert.NotNull(setExtraction);
        setExtraction!.Invoke(wizard, [extraction]);

        wizard.FlowSteps.Add(new ImportFlowStepRow
        {
            Source = new ScriptFlowStep
            {
                StepId = "s1",
                Title = "开场",
                Kind = ScriptStepKind.Intro,
                AudioCues = [new PhaseAudioCue("bgm-s1-1", "bgm", "音频/track1.mp3")],
            },
            Title = "开场",
            Kind = ScriptStepKind.Intro,
        });
        wizard.FlowSteps.Add(new ImportFlowStepRow
        {
            Source = new ScriptFlowStep
            {
                StepId = "s2",
                Title = "揭秘",
                Kind = ScriptStepKind.Reveal,
            },
            Title = "揭秘",
            Kind = ScriptStepKind.Reveal,
        });

        var changedProps = new List<string?>();
        wizard.PropertyChanged += (_, e) => changedProps.Add(e.PropertyName);

        // 1. 修改用法 OCR 文本，将开场改为播放第 2 首，BuildFlow 立即反映最新 AudioCues
        wizard.UpdateBgmOcrText(isTracklist: false, "开场：循环播放 2\n");
        var flowAfterOcr = wizard.BuildFlow();
        Assert.Equal(["音频/track2.mp3"], flowAfterOcr.Steps[0].AudioCues!.Select(c => c.RelativePath).ToArray());
        Assert.Contains(nameof(ImportWizardViewModel.CurrentBgmManifest), changedProps);

        // 2. 手动重新指派第 2 首为 track1.mp3，BuildFlow 同步反映新音频
        wizard.AssignBgmTrackAudio(2, "音频/track1.mp3");
        var flowAfterAssign = wizard.BuildFlow();
        Assert.Equal(["音频/track1.mp3"], flowAfterAssign.Steps[0].AudioCues!.Select(c => c.RelativePath).ToArray());

        // 3. 清空第 2 首音频指派：MatchedAudioRelativePath/Sha256 为空、IsManualMatch 为 false，且阶段 BGM 被清除
        wizard.AssignBgmTrackAudio(2, null);
        var clearedTrack = Assert.Single(wizard.CurrentBgmManifest!.Tracks, t => t.Index == 2);
        Assert.Null(clearedTrack.MatchedAudioRelativePath);
        Assert.Null(clearedTrack.MatchedAudioSha256);
        Assert.False(clearedTrack.IsManualMatch);
        var flowAfterClear = wizard.BuildFlow();
        Assert.Null(flowAfterClear.Steps[0].AudioCues);
    }

    [Fact]
    public void Tablet_package_preparer_fingerprint_changes_when_role_poster_content_or_assignment_changes()
    {
        var dataRoot = Directory.CreateDirectory(Path.Combine(_root.FullName, "fp-data")).FullName;
        var assetsDir = Path.Combine(dataRoot, "assets");
        var story = Directory.CreateDirectory(Path.Combine(_root.FullName, "fp-story")).FullName;

        var posterA = PosterPng();
        var rgbB = new byte[64 * 48 * 3];
        Array.Fill(rgbB, (byte)180);
        var posterB = PngCodec.Encode(rgbB, 64, 48);

        var posterPath = Path.Combine(story, "3.开本资料", "mmexport1001.png");
        Directory.CreateDirectory(Path.GetDirectoryName(posterPath)!);
        File.WriteAllBytes(posterPath, posterA);
        File.WriteAllBytes(Path.Combine(story, "3.开本资料", "背景.png"), posterA);

        var roleSourcePath = Path.Combine(_root.FullName, "synthetic-role.png");
        File.WriteAllBytes(roleSourcePath, posterA);

        var basePkg = SyntheticPackage.Create();
        var secondRole = basePkg.Roles[0] with { RoleId = "role-second" };
        basePkg = basePkg with
        {
            SourceFiles =
            [
                basePkg.SourceFiles[0] with
                {
                    PrivatePath = roleSourcePath,
                    ContentHash = TabletAssetBuilder.ComputeFileHash(roleSourcePath),
                    PageCount = 1,
                },
            ],
            Spans = [.. basePkg.Spans.Select(s => s with { PageNumber = 1 })],
            Roles = [basePkg.Roles[0], secondRole],
        };
        var role0 = basePkg.Roles[0].RoleId;
        var role1 = basePkg.Roles[1].RoleId;
        var validRoles = basePkg.Roles.Select(r => r.RoleId).ToHashSet(StringComparer.Ordinal);

        var inv1 = ImportInventoryBuilder.Build(story, dataRoot: dataRoot, roleNames: [role0, role1]);
        inv1 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv1,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role0,
            });

        var manifest1 = TabletPackagePreparer.Prepare(basePkg with { ImportInventory = inv1 }, assetsDir);

        var inv2 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv1,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role1,
            });
        var manifest2 = TabletPackagePreparer.Prepare(basePkg with { ImportInventory = inv2 }, assetsDir);
        Assert.NotEqual(manifest1.AssetRootFingerprint, manifest2.AssetRootFingerprint);

        File.WriteAllBytes(posterPath, posterB);
        var inv3 = ImportInventoryBuilder.Build(story, dataRoot: dataRoot, roleNames: [role0, role1]);
        inv3 = ImportInventoryBuilder.ApplyRolePosterAssignments(
            inv3,
            validRoles,
            new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
            {
                ["3.开本资料/mmexport1001.png"] = role0,
            });
        var manifest3 = TabletPackagePreparer.Prepare(basePkg with { ImportInventory = inv3 }, assetsDir);
        Assert.NotEqual(manifest1.AssetRootFingerprint, manifest3.AssetRootFingerprint);
    }

    private sealed class StubModelGateway : LocalDm.Core.Ports.IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["stub-model"]);

        public Task<string> CompleteAsync(
            LocalDm.Core.Ports.MagpieCompletionRequest request,
            CancellationToken cancellationToken) =>
            Task.FromResult(string.Empty);
    }
}
