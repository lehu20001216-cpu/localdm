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
    public async Task Poster_is_eligible_for_cover_picker_but_never_auto_published_and_truth_is_excluded()
    {
        var ct = TestContext.Current.CancellationToken;
        var p = PackageWithPosterAndTruth(out var posterAsset, out var truthAsset);

        // 海报出现在封面候选里，真相页绝不在封面候选里
        var eligible = ReviewedArtwork.Eligible(p);
        Assert.Contains(eligible, a => a.AssetId == posterAsset.AssetId);
        Assert.DoesNotContain(eligible, a => a.AssetId == truthAsset.AssetId);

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
}
