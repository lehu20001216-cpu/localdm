using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class SeatArtTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("LocalDm-seat-art-");
    private readonly Dictionary<string, TabletAsset> _assets = new(StringComparer.Ordinal);
    private readonly Dictionary<string, TabletPublicRoleIntroduction> _intros = new(StringComparer.Ordinal);
    private readonly ScriptPackage _legacy;
    private readonly SeatArtFrame _frame;

    public SeatArtTests()
    {
        const int width = 1280, height = 960;
        var pixels = new byte[width * height];
        Array.Fill(pixels, (byte)255);
        for (var y = 240; y < 720; y++) Array.Fill(pixels, (byte)80, y * width + 160, 960);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(BitmapSource.Create(width, height, 96, 96,
            PixelFormats.Gray8, null, pixels, width)));
        using var buffer = new MemoryStream();
        encoder.Save(buffer);
        var bytes = buffer.ToArray();
        var digest = Convert.ToHexStringLower(SHA256.HashData(bytes));
        foreach (var id in new[] { "a", "b" })
        {
            File.WriteAllBytes(Path.Combine(_root.FullName, id + ".png"), bytes);
            _assets[id] = new TabletAsset
            {
                AssetId = id, RelativePath = id + ".png", Kind = TabletAssetKind.PublicRoleIntroduction,
                SourceFileId = id, ContentHash = digest, SourcePageNumber = 1, PixelWidth = width, PixelHeight = height,
            };
            _intros[id] = new TabletPublicRoleIntroduction
            {
                ApprovedForSelection = true, ImageAssetId = id, SeatFrame = new SeatFrame(.125, .125, .75),
            };
        }
        _frame = new SeatArtFrame(.125, .25, .75, .5, "a", digest);
        _legacy = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion, PackageId = "test-a", Version = "1",
            Title = "入座", PlayerCount = 2, ManifestHash = new string('a',64),
            SourceFiles = [], Spans = [], Segments = [], Materials = [], Phases = [],
            Roles = _intros.Keys.Select(id => new RoleIndex { RoleId = id, PrivateMaterialRef = "x", SourceSpanIds = [] }).ToArray(),
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            Tablet = TabletManifest.Empty with { Assets = _assets, PublicRoleIntroductions = _intros },
        };
    }

    private PackageTabletContent Load(ScriptPackage book) =>
        new(book, _root.FullName, thumbnail: PublicIntroService.SeatThumbnail);

    private static (int Width, int Height) Pixels(PackageTabletContent content, string? key)
    {
        var bytes = content.GetSeatImage(Assert.IsType<string>(key));
        using var input = new MemoryStream(Assert.IsType<byte[]>(bytes));
        var jpeg = new JpegBitmapDecoder(input, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0];
        return (jpeg.PixelWidth, jpeg.PixelHeight);
    }

    [Fact]
    public void Old_package_keeps_avatars_and_new_art_is_independent_not_capped_at_512()
    {
        var old = JsonSerializer.Deserialize<ScriptPackage>(JsonSerializer.Serialize(_legacy))!;
        var before = Load(old);
        Assert.All(before.Roles, r => Assert.Null(r.SeatArtImageKey));
        Assert.DoesNotContain("SeatArtImageKey", JsonSerializer.Serialize(before.Roles), StringComparison.Ordinal);
        var book = PublicIntroService.SetSeatArtFrame(old, "a", _frame);
        Assert.Equal(old.Identity, book.Identity);
        var content = Load(book);
        Assert.Equal((960, 480), Pixels(content, content.Roles[0].SeatArtImageKey));
        Assert.Null(content.Roles[1].SeatArtImageKey);
        Assert.All(content.Roles, r => Assert.Equal((512, 512), Pixels(content, r.SeatImage)));
        Assert.Equal(before.Roles.Select(r => r.SeatImage), content.Roles.Select(r => r.SeatImage));
        var oldClient = JsonSerializer.Deserialize<LegacyRole>(JsonSerializer.Serialize(content.Roles[0]));
        Assert.Equal(before.Roles[0].SeatImage, oldClient!.SeatImage);
        _intros["b"] = _intros["b"] with { SeatFrame = null };
        content = Load(PublicIntroService.SetSeatArtFrame(_legacy, "a", _frame));
        Assert.All(content.Roles, r => Assert.Null(r.SeatImage));
        Assert.Equal((960, 480), Pixels(content, content.Roles[0].SeatArtImageKey));
    }

    private sealed record LegacyRole(string RoleId, string DisplayName, string? SeatImage);

    [Fact]
    public void Bad_or_unapproved_crop_fails_closed_even_when_package_metadata_is_edited()
    {
        var entry = _intros["a"] with { SeatArtFrame = _frame };
        var original = _assets["a"];
        foreach (var invalid in new[] { _frame with { X = .5 }, _frame with { Y = -.1 },
                     _frame with { Height = 0 }, _frame with { Width = double.NaN },
                     _frame with { X = 0, Y = 0, Width = 1, Height = 1 },
                     _frame with { ImageAssetId = "b" }, _frame with { ImageHash = new string('b', 64) } })
        {
            Assert.Throws<DomainRuleException>(() => PublicIntroService.SetSeatArtFrame(_legacy, "a", invalid));
            _intros["a"] = entry with { SeatArtFrame = invalid };
            Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
        }
        _intros["a"] = entry with { ApprovedForSelection = false };
        Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
        Assert.Throws<DomainRuleException>(() => PublicIntroService.SetSeatArtFrame(_legacy, "a", _frame));
        _intros["a"] = entry with { ImageAssetId = "b" };
        Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
        _intros["a"] = entry;
        _assets["a"] = original with { Kind = TabletAssetKind.RolePage };
        Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
        _assets["a"] = original with { ContentHash = new string('c', 64) };
        Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
        _assets["a"] = original;
        File.WriteAllBytes(Path.Combine(_root.FullName, "a.png"), [0]);
        Assert.Null(Load(_legacy).Roles[0].SeatArtImageKey);
    }

    [Fact]
    public void Isolated_panel_can_be_detected_adjusted_and_cleared_without_publishing_a_page()
    {
        var bytes = File.ReadAllBytes(Path.Combine(_root.FullName, "a.png"));
        var candidate = PublicIntroService.DetectSeatArtFrame(_assets["a"], bytes);
        Assert.NotNull(candidate);
        Assert.True(candidate.TryPixels(1280, 960, out var rectangle));
        Assert.True(rectangle.X > 160 && rectangle.Y > 240 && rectangle.Right < 1120 && rectangle.Bottom < 720);
        Assert.Null(PublicIntroService.DetectSeatArtFrame(_assets["a"] with { Kind = TabletAssetKind.RolePage }, bytes));
        var auto = PublicIntroService.SetSeatArtFrame(_legacy, "a", candidate);
        var manual = PublicIntroService.SetSeatArtFrame(auto, "a", _frame);
        var edited = PublicIntroService.ConfirmRoleIntroduction(manual, "a", "公开介绍");
        Assert.Equal(_frame, edited.Tablet!.PublicRoleIntroductions!["a"].SeatArtFrame);
        var reset = PublicIntroService.SetSeatArtFrame(edited, "a", null);
        Assert.Null(Load(reset).Roles[0].SeatArtImageKey);
        Assert.NotNull(Load(reset).Roles[0].SeatImage);
        var cleared = PublicIntroService.ConfirmRoleIntroduction(edited, "a", "公开介绍", clearImage: true);
        Assert.Null(cleared.Tablet!.PublicRoleIntroductions!["a"].SeatArtFrame);
        Assert.Null(Load(cleared).Roles[0].SeatArtImageKey);
    }

    [Fact]
    public async Task Artwork_requires_authenticated_device_and_new_book_rejects_old_key_even_for_same_pixels()
    {
        var ct = TestContext.Current.CancellationToken;
        var book = PublicIntroService.SetSeatArtFrame(_legacy, "a", _frame);
        var sw = new SwitchableTabletContent();
        sw.Set(Load(book));
        await using var app = TabletWebHost.Create(sw, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], _root.FullName);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = false })
                { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            var url = "/tablet/seat-image/" + sw.Roles[0].SeatArtImageKey;
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(url, ct)).StatusCode);
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string('a', 20));
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('a', 48));
            using var cat = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            Assert.Equal(sw.Roles[0].SeatArtImageKey, cat.RootElement.GetProperty("roles")[0].GetProperty("seatArtImageKey").GetString());
            var reply = await client.GetAsync(url, ct);
            Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
            Assert.Equal("image/jpeg", reply.Content.Headers.ContentType?.MediaType);
            Assert.True(reply.Headers.CacheControl?.NoStore);
            await sw.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), Load(book with { PackageId = "test-b" }));
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(url, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/seat-image/" + sw.Roles[0].SeatArtImageKey, ct)).StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    public void Dispose() => _root.Delete(recursive: true);
}
