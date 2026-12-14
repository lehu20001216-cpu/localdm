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
    private static byte[] Swatch()
    {
        var rgb = new byte[64 * 32 * 3];
        for (var i = 0; i < rgb.Length; i += 3) rgb[i] = 170;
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
            PublicLayerReviewFingerprint = ScriptLayering.ComputePackageReviewFingerprint(p.SourceFiles, p.Spans, p.Segments),
            Tablet = TabletManifest.Empty with
            {
                PublicHandbookPageAssetIds = [asset.AssetId],
                Assets = new Dictionary<string, TabletAsset> { [asset.AssetId] = asset },
            },
        };
    }

    public void Dispose() => _root.Delete(true);

    private string AssetPath(ScriptPackage p) => ReviewedArtwork.Resolve(_root.FullName, p, p.Tablet!.Assets.Values.Single());

    private async Task<LibraryViewModel> Install(ScriptPackage p)
    {
        Directory.CreateDirectory(Packages);
        File.WriteAllText(Frozen, JsonSerializer.Serialize(p));
        var path = AssetPath(p);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, Swatch());
        var library = new LibraryViewModel(Packages);
        await library.LoadAsync(TestContext.Current.CancellationToken);
        return library;
    }

    private PcCoverResult? Act(LibraryViewModel library, ScriptPackage p, string action, string ticket = "", string? path = null) =>
        _picker.Run(library, new PcCoverInput(CoverSelectionStore.Key(p), action, 0, ticket), () => path);

    [Fact]
    public async Task Selection_requires_explicit_preview_then_persists_both_themes_and_P3_without_mutating_the_package()
    {
        var p = Package();
        var library = await Install(p);
        var original = File.ReadAllBytes(Frozen);
        var review = Assert.IsType<PcCoverResult>(Act(library, p, "browse"));
        Assert.NotNull(review.Preview);
        Assert.DoesNotContain(_root.FullName, JsonSerializer.Serialize(review));
        Assert.Null(library.PublicCoverFor(p));
        var ticket = Assert.IsType<string>(review.Ticket);
        Assert.Null(Act(library, p with { Version = "2" }, "apply", ticket));
        var chosen = Assert.IsType<PcCoverResult>(Act(library, p, "apply", ticket));
        Assert.Equal(review.Preview, chosen.CoverUrl);
        Assert.Null(Act(library, p, "apply", ticket));
        await library.LoadAsync(TestContext.Current.CancellationToken);
        var cover = Assert.IsType<PublicCover>(library.PublicCoverFor(p));
        var palette = Assert.IsType<TabletPalettePair>(cover.Palette);
        Assert.True(palette.Dark.Accessible());
        Assert.True(palette.Light.Accessible());
        Assert.Same(cover.Jpeg, PcShellCommandRouter.ResolveBackdrop("Playing", cover, cover.Hash));
        Assert.Null(PublicCoverStore.Load(Packages, p with { Version = "2" }));
        Assert.Null(PublicCoverStore.Load(Packages, p with { PublicLayerReviewFingerprint = null }));
        Assert.Null(Assert.IsType<PcCoverResult>(Act(library, p, "reset")).CoverUrl);
        Assert.Null(library.PublicCoverFor(p));
        Assert.False(cover.AppliesTo(p));
        Assert.Null(PublicCoverStore.Load(Packages, p));
        Assert.Equal(original, File.ReadAllBytes(Frozen));
    }

    [Fact]
    public void A_public_list_alone_cannot_publish_roles_cards_truth_gated_materials_or_repointed_assets()
    {
        var p = Package();
        Assert.Single(ReviewedArtwork.Eligible(p));
        foreach (var page in new[] { 2, 5, 6, 7, 8 }) Assert.Empty(ReviewedArtwork.Eligible(Package(page)));
        foreach (var kind in new[] { TabletAssetKind.RolePage, TabletAssetKind.CardFront, TabletAssetKind.TruthPage,
            TabletAssetKind.PublicRoleIntroduction }) Assert.Empty(ReviewedArtwork.Eligible(Package(kind: kind)));
        Assert.Empty(ReviewedArtwork.Eligible(p with { PublicLayerReviewFingerprint = null }));
        Assert.Empty(ReviewedArtwork.Eligible(p with { Segments = p.Segments.Select(s => s with { ReleasePhaseId = "later" }).ToArray() }));
        var t = p.Tablet!;
        var a = t.Assets.Values.Single();
        foreach (var invalid in new[] { a with { RelativePath = "../a.png" }, a with { SourceContentHash = new string('b', 64) } })
            Assert.Empty(ReviewedArtwork.Eligible(p with { Tablet = t with
            {
                Assets = new Dictionary<string, TabletAsset> { [a.AssetId] = invalid },
            } }));
    }

    [Fact]
    public async Task Tampered_source_after_preview_never_becomes_public()
    {
        var p = Package();
        var library = await Install(p);
        var ticket = Assert.IsType<string>(Act(library, p, "browse")?.Ticket);
        File.WriteAllBytes(AssetPath(p), [1, 2]);
        Assert.Throws<InvalidDataException>(() => Act(library, p, "apply", ticket));
        Assert.Null(library.PublicCoverFor(p));
        Assert.Null(PublicCoverStore.Load(Packages, p));
    }

    [Fact]
    public async Task A_local_poster_needs_a_fresh_ticket_and_cannot_override_admin_art()
    {
        var p = Package() with { PublicLayerReviewFingerprint = null };
        var library = await Install(p);
        Assert.Null(Act(library, p, "browse")?.Preview);
        Assert.Null(Act(library, p, "pick")?.Ticket);
        var path = Path.Combine(_root.FullName, "local.jpg");
        File.WriteAllBytes(path, PublicCoverImage.Create(Swatch()).Jpeg);
        var ticket = Assert.IsType<string>(Act(library, p, "pick", path: path)?.Ticket);
        Assert.Null(Act(library, p, "apply", Guid.NewGuid().ToString("N")));
        Assert.Null(Act(library, p, "apply", ticket));
        Assert.Null(library.PublicCoverFor(p));
        var valid = Assert.IsType<string>(Act(library, p, "pick", path: path)?.Ticket);
        Assert.NotNull(Act(library, p, "apply", valid)?.CoverUrl);
        Assert.NotNull(library.PublicCoverFor(p));
        var folder = Path.Combine(_root.FullName, "public-covers", p.Identity);
        Directory.CreateDirectory(folder);
        Assert.Null(library.PublicCoverFor(p));
        Assert.Null(PublicCoverStore.Load(Packages, p));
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
}
