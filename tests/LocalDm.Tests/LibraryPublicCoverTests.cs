using System.IO;
using System.Text;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

public sealed class LibraryPublicCoverTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("dm-review-cover-");
    private readonly LibraryCoverPicker _picker = new();
    private string Packages => Path.Combine(_root.FullName, "packages");
    private string Frozen => Path.Combine(Packages, "book.json");
    private static byte[] Swatch(byte r = 170, byte g = 0, byte b = 0)
    {
        var rgb = new byte[64 * 32 * 3];
        for (var i = 0; i < rgb.Length; i += 3)
        {
            rgb[i] = r;
            rgb[i + 1] = g;
            rgb[i + 2] = b;
        }
        return PngCodec.Encode(rgb, 64, 32);
    }

    private ScriptPackage Package(int page = 1, TabletAssetKind kind = TabletAssetKind.HandbookPage)
    {
        var p = SyntheticPackage.Create();
        var file = p.SourceFiles.Single();
        var key = ReviewedArtwork.Digest(Encoding.UTF8.GetBytes(file.FileId)) + "-p" + page;
        var asset = new TabletAsset
        {
            Kind = kind, AssetId = "handbook-page-" + key, SourcePageNumber = page, SourceFileId = file.FileId,
            SourceContentHash = file.ContentHash, ContentHash = ReviewedArtwork.Digest(Swatch()),
            RelativePath = "handbook-pages/" + key + ".png",
        };
        return p with
        {
            PublicLayerReviewFingerprint = null,
            Tablet = TabletManifest.Empty with
            {
                PublicHandbookPageAssetIds = [asset.AssetId],
                Assets = new Dictionary<string, TabletAsset> { [asset.AssetId] = asset },
            },
        };
    }

    public void Dispose() => _root.Delete(true);

    private string AssetPath(ScriptPackage p) => ReviewedArtwork.Resolve(_root.FullName, p, p.Tablet!.Assets.Values.Single());

    private async Task<LibraryViewModel> Install(ScriptPackage p, bool writeAsset = true)
    {
        Directory.CreateDirectory(Packages);
        File.WriteAllText(Frozen, JsonSerializer.Serialize(p));
        if (writeAsset && p.Tablet is { Assets.Count: > 0 })
        {
            var path = AssetPath(p);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllBytes(path, Swatch());
        }
        var library = new LibraryViewModel(Packages);
        await library.LoadAsync(TestContext.Current.CancellationToken);
        return library;
    }

    private PcCoverResult? Act(LibraryViewModel library, ScriptPackage p, string action, string ticket = "", string? path = null) =>
        _picker.Run(library, new PcCoverInput(CoverSelectionStore.Key(p), action, 0, ticket), () => path);

    [Fact]
    public async Task Default_cover_loads_automatically_and_manual_selection_overrides_and_resets_without_mutating_package()
    {
        var p = Package();
        var library = await Install(p);
        var original = File.ReadAllBytes(Frozen);

        // 无需手动选图或审核指纹，导入后即自动展示包内真实封面
        var autoCover = Assert.IsType<PublicCover>(library.PublicCoverFor(p));
        var autoPalette = Assert.IsType<TabletPalettePair>(autoCover.Palette);
        Assert.True(autoPalette.Dark.Accessible());
        Assert.True(autoPalette.Light.Accessible());
        Assert.Same(autoCover.Jpeg, PcShellCommandRouter.ResolveBackdrop("Playing", autoCover, autoCover.Hash));

        // 保留“看详情 -> 换封面”流程作为可选覆盖
        var review = Assert.IsType<PcCoverResult>(Act(library, p, "browse"));
        Assert.NotNull(review.Preview);
        Assert.DoesNotContain(_root.FullName, AntiLeakJson.Serialize(review));
        Assert.NotNull(library.PublicCoverFor(p));
        var ticket = Assert.IsType<string>(review.Ticket);
        Assert.Null(Act(library, p with { Version = "2" }, "apply", ticket));
        var chosen = Assert.IsType<PcCoverResult>(Act(library, p, "apply", ticket));
        Assert.Equal(review.Preview, chosen.CoverUrl);
        Assert.Null(Act(library, p, "apply", ticket));

        await library.LoadAsync(TestContext.Current.CancellationToken);
        var cover = Assert.IsType<PublicCover>(library.PublicCoverFor(p));
        Assert.NotNull(cover.Palette);
        Assert.NotNull(PublicCoverStore.Load(Packages, p with { PublicLayerReviewFingerprint = null }));

        // 重置手动覆盖后应回退到剧本包默认封面
        var reset = Assert.IsType<PcCoverResult>(Act(library, p, "reset"));
        Assert.NotNull(reset.CoverUrl);
        Assert.NotNull(library.PublicCoverFor(p));
        Assert.NotNull(PublicCoverStore.Load(Packages, p));
        Assert.Equal(original, File.ReadAllBytes(Frozen));
    }

    [Fact]
    public async Task Package_without_any_usable_images_falls_back_to_text_only_card()
    {
        var bare = SyntheticPackage.Create() with { Tablet = null, PublicLayerReviewFingerprint = null };
        var library = await Install(bare, writeAsset: false);
        Assert.Null(library.PublicCoverFor(bare));
        Assert.Null(PublicCoverStore.Load(Packages, bare));
    }

    [Fact]
    public void Eligible_includes_all_safe_package_image_kinds_and_rejects_path_traversal()
    {
        var p = Package();
        Assert.Single(ReviewedArtwork.Eligible(p));
        foreach (var page in new[] { 2, 5, 6, 7, 8 }) Assert.Single(ReviewedArtwork.Eligible(Package(page)));
        foreach (var kind in new[] { TabletAssetKind.RolePage, TabletAssetKind.CardFront, TabletAssetKind.TruthPage,
            TabletAssetKind.PublicRoleIntroduction }) Assert.Single(ReviewedArtwork.Eligible(Package(kind: kind)));
        Assert.Single(ReviewedArtwork.Eligible(p with { PublicLayerReviewFingerprint = null }));
        Assert.Single(ReviewedArtwork.Eligible(p with { Segments = p.Segments.Select(s => s with { ReleasePhaseId = "later" }).ToArray() }));
        var t = p.Tablet!;
        var a = t.Assets.Values.Single();
        Assert.Empty(ReviewedArtwork.Eligible(p with { Tablet = t with
        {
            Assets = new Dictionary<string, TabletAsset> { [a.AssetId] = a with { RelativePath = "../a.png" } },
        } }));
    }

    [Fact]
    public async Task Tampered_source_after_preview_cannot_be_applied()
    {
        var p = Package();
        var library = await Install(p);
        var ticket = Assert.IsType<string>(Act(library, p, "browse")?.Ticket);
        File.WriteAllBytes(AssetPath(p), [1, 2]);
        Assert.Throws<InvalidDataException>(() => Act(library, p, "apply", ticket));
        Assert.Null(PublicCoverStore.Load(Packages, p));
    }

    [Fact]
    public async Task Manual_local_poster_and_external_cover_take_priority_over_default_cover()
    {
        var p = Package() with { PublicLayerReviewFingerprint = null };
        var library = await Install(p);
        var defaultCover = Assert.IsType<PublicCover>(library.PublicCoverFor(p));
        Assert.NotNull(Act(library, p, "browse")?.Preview);
        Assert.Null(Act(library, p, "pick")?.Ticket);

        var path = Path.Combine(_root.FullName, "local.jpg");
        File.WriteAllBytes(path, PublicCoverImage.Create(Swatch(20, 140, 180)).Jpeg);
        var ticket = Assert.IsType<string>(Act(library, p, "pick", path: path)?.Ticket);
        Assert.Null(Act(library, p, "apply", Guid.NewGuid().ToString("N")));
        Assert.Null(Act(library, p, "apply", ticket));

        var valid = Assert.IsType<string>(Act(library, p, "pick", path: path)?.Ticket);
        var applied = Assert.IsType<PcCoverResult>(Act(library, p, "apply", valid));
        Assert.NotNull(applied.CoverUrl);
        Assert.NotEqual(defaultCover.Url, applied.CoverUrl);
        var manualCover = Assert.IsType<PublicCover>(library.PublicCoverFor(p));

        // 空的 public-covers 目录不阻断已有封面
        var folder = Path.Combine(_root.FullName, "public-covers", p.Identity);
        Directory.CreateDirectory(folder);
        Assert.NotNull(library.PublicCoverFor(p));

        // 放入真实外部封面图片后，外部封面具有最高优先级（无需 cover.json）
        File.WriteAllBytes(Path.Combine(folder, "cover.png"), Swatch(40, 180, 70));
        Assert.Null(library.PublicCoverFor(p));
        var externalCover = Assert.IsType<PublicCover>(PublicCoverStore.Load(Packages, p));
        Assert.NotEqual(manualCover.Hash, externalCover.Hash);
        Assert.Null(Act(library, p, "pick", path: path));
    }

    [Fact]
    public void Webview_cannot_supply_a_path_or_request_an_unreviewed_asset_by_id()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Accept(object payload) => guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1,
            JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 1, command = "library.cover", payload }),
            out _, out _);
        var package = new { packageId = "book", packageVersion = "1", identity = new string('a', 64) };
        Assert.True(Accept(new { package, action = "browse", index = 0, ticket = "" }));
        Assert.True(Accept(new { package, action = "apply", index = 0, ticket = Guid.NewGuid().ToString("N") }));
        Assert.False(Accept(new { package, action = "apply", index = 0, ticket = "" }));
        Assert.False(Accept(new { package, action = "browse", index = -1, ticket = "" }));
        Assert.False(Accept(new { package, action = "pick", index = 0, ticket = "", path = "image.jpg" }));
        Assert.False(Accept(new { package, action = "pick", index = 0, ticket = "", assetId = "role" }));
    }

    [Fact]
    public async Task Ready_package_with_pure_image_public_cover_auto_loads_cover_without_manual_setup()
    {
        // 构造纯图公开封面页：该页在 PublicHandbookPageAssetIds 中，但没有任何 OCR 文本 span。
        var basePkg = SyntheticPackage.Create();
        var file = basePkg.SourceFiles.Single();
        var spansWithoutPage1 = basePkg.Spans.Where(s => s.PageNumber != 1).ToArray();
        var segmentsWithoutPage1 = basePkg.Segments.Where(s => !s.SourceSpanIds.Contains("s1")).ToArray();
        var key = ReviewedArtwork.Digest(Encoding.UTF8.GetBytes(file.FileId)) + "-p1";
        var asset = new TabletAsset
        {
            Kind = TabletAssetKind.HandbookPage,
            AssetId = "handbook-page-" + key,
            SourcePageNumber = 1,
            SourceFileId = file.FileId,
            SourceContentHash = file.ContentHash,
            ContentHash = ReviewedArtwork.Digest(Swatch()),
            RelativePath = "handbook-pages/" + key + ".png",
        };
        var p = basePkg with
        {
            Spans = spansWithoutPage1,
            Segments = segmentsWithoutPage1,
            PublicLayerReviewFingerprint = ScriptLayering.ComputePackageReviewFingerprint(basePkg.SourceFiles, spansWithoutPage1, segmentsWithoutPage1),
            Tablet = TabletManifest.Empty with
            {
                PublicHandbookPageAssetIds = [asset.AssetId],
                Assets = new Dictionary<string, TabletAsset> { [asset.AssetId] = asset },
            },
        };

        Assert.Single(ReviewedArtwork.Eligible(p));
        var library = await Install(p);
        Assert.False(Directory.Exists(Path.Combine(_root.FullName, "public-covers")));
        Assert.False(Directory.Exists(Path.Combine(_root.FullName, "cover-choices")));

        var loaded = Assert.IsType<PublicCover>(PublicCoverStore.Load(Packages, p));
        Assert.StartsWith("data:image/jpeg;base64,", loaded.Url);
        Assert.NotNull(library.PublicCoverFor(p));
        Assert.Equal(loaded.Url, library.PublicCoverFor(p)!.Url);
    }
}
