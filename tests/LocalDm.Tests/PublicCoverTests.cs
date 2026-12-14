using System.Buffers.Binary;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows.Media.Imaging;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class PublicCoverTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("dm-cover-test-");
    private readonly ScriptPackage _package = SyntheticPackage.Create();
    private string Packages => Path.Combine(_root.FullName, "packages");
    private string Slot => Path.Combine(_root.FullName, "public-covers", _package.Identity);
    private string Approval => Path.Combine(Slot, "cover.json");
    private string Image => Path.Combine(Slot, "cover.png");

    public void Dispose() => _root.Delete(true);

    private static byte[] Swatch(byte r, byte g, byte b)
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

    private string Metadata(byte[] bytes, bool publish = true) => JsonSerializer.Serialize(new
    {
        approvedForPublicDisplay = publish,
        packageId = _package.PackageId,
        version = _package.Version,
        identity = _package.Identity,
        imageSha256 = PngCodec.Sha256(bytes),
    });

    private LibraryViewModel Install(byte[] bytes)
    {
        Directory.CreateDirectory(Packages);
        Directory.CreateDirectory(Slot);
        File.WriteAllText(Path.Combine(Packages, "book.json"), JsonSerializer.Serialize(_package));
        File.WriteAllBytes(Image, bytes);
        File.WriteAllText(Approval, Metadata(bytes));
        return new LibraryViewModel(Packages);
    }

    private static JsonElement Catalog(LibraryViewModel library)
    {
        var epoch = Guid.NewGuid();
        var endpoint = new PcLibraryEndpoint(epoch, () => library.Packages);
        var request = JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch,
            revision = 0, command = "library.list", payload = new { } });
        var reply = endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 0, request);
        using var doc = JsonDocument.Parse(Assert.IsType<string>(reply));
        return Assert.Single(doc.RootElement.GetProperty("data").EnumerateArray()).Clone();
    }

    [Fact]
    public async Task Authorized_art_projects_both_modes()
    {
        var ct = TestContext.Current.CancellationToken;
        var bytes = Swatch(14, 108, 144);
        var library = Install(bytes);
        await library.LoadAsync(ct);
        var first = Assert.IsType<PublicCover>(library.PublicCoverFor(_package));
        var pair = Assert.IsType<TabletPalettePair>(first.Palette);
        Assert.NotEqual(AtmosphereTokens.Dark.Bg, pair.Dark.Bg);
        Assert.NotEqual(AtmosphereTokens.Light.Bg, pair.Light.Bg);
        Assert.Equal(PngCodec.Sha256(first.Jpeg), first.Hash);
        var row = Catalog(library);
        var url = Assert.IsType<string>(row.GetProperty("coverUrl").GetString());
        Assert.StartsWith("data:image/jpeg;base64,", url);
        Assert.Equal(pair.Dark.High, row.GetProperty("accentColor").GetString());
        Assert.DoesNotContain(_root.Name, row.GetRawText());
        Assert.DoesNotContain(PngCodec.Sha256(bytes), row.GetRawText());
        foreach (var encoded in new[] { first.Jpeg, Convert.FromBase64String(url.Split(',')[1]) })
        {
            using var stream = new MemoryStream(encoded);
            var image = Assert.Single(new JpegBitmapDecoder(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames);
            Assert.Equal(64, image.PixelWidth);
            Assert.NotEqual(bytes, encoded);
        }

        Install(Swatch(196, 60, 105));
        Assert.Null(library.PublicCoverFor(_package));
        await library.LoadAsync(ct);
        var second = Assert.IsType<TabletPalettePair>(library.PublicCoverFor(_package)?.Palette);
        Assert.NotEqual(pair.Dark.Bg, second.Dark.Bg);
        Assert.NotEqual(pair.Light.Bg, second.Light.Bg);
        Assert.NotEqual(second.ToString(), pair.ToString());
        File.WriteAllText(Approval, Metadata(bytes, false));
        Assert.Null(library.PublicCoverFor(_package));
        Assert.False(Catalog(library).TryGetProperty("coverUrl", out _));
    }

    [Fact]
    public async Task Tablet_gets_only_color_slots_for_its_current_session_and_explicit_preferences_win()
    {
        var ct = TestContext.Current.CancellationToken;
        var library = Install(Swatch(125, 64, 171));
        await library.LoadAsync(ct);
        using var store = new SessionStore(Path.Combine(_root.FullName, "sessions.db"));
        var session = new SessionViewModel(new CommandDispatcher(store));
        var current = SyntheticPackage.NewSession();
        session.Attach(_package, current);
        TabletPalettePair? userTheme = null;
        var source = new CurrentSessionTabletUiSource(new Feed(current.SessionId), session)
        {
            Palette = () => userTheme,
            PublicPalette = p => library.PublicCoverFor(p)?.Palette,
        };
        async Task<TabletPalettePair?> Read() => Assert.IsType<TabletUiProjection>(
            await source.ReadAsync(0, false, false, ct)).PaletteOverrides;
        var approved = Assert.IsType<TabletPalettePair>(await Read());
        var text = JsonSerializer.Serialize(approved, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        using var doc = JsonDocument.Parse(text);
        Assert.Equal(2, doc.RootElement.EnumerateObject().Count());
        foreach (var mode in doc.RootElement.EnumerateObject())
        {
            Assert.Equal(13, mode.Value.EnumerateObject().Count());
            Assert.All(mode.Value.EnumerateObject(), slot => Assert.Matches("^#[a-fA-F0-9]{6}$", slot.Value.GetString()!));
        }
        var preset = ExperiencePack.Presets[0].Themes;
        userTheme = new TabletPalettePair(preset.Dark, preset.Light);
        Assert.Equal(userTheme, await Read());
        userTheme = null;
        Assert.Equal(approved, await Read());
        session.Attach(_package with { ContentHash = new string('8', 64) }, current);
        Assert.Null(await Read());
        session.Attach(_package, current);
        File.Delete(Approval);
        Assert.Null(await Read());
    }

    [Fact]
    public async Task Missing_or_mismatched_metadata_is_not_public_even_with_a_usable_image()
    {
        var ct = TestContext.Current.CancellationToken;
        var data = Swatch(35, 185, 90);
        var library = Install(data);
        var valid = Metadata(data);
        foreach (var bad in new[] { "{", Metadata(data, false), Metadata([42]), valid.Replace(_package.Identity, new string('d', 64)),
            valid.Replace(_package.PackageId, "different"), valid.Replace("\"version\":\"1\"", "\"version\":\"2\""),
            "{\"approvedForPublicDisplay\":true," + valid[1..], "{\"path\":\"../private.png\"," + valid[1..], new string(' ', 4097) + valid })
        {
            File.WriteAllText(Approval, bad);
            await library.LoadAsync(ct);
            Assert.True(Assert.Single(library.Packages).CanStart);
            Assert.Null(library.PublicCoverFor(_package));
            Assert.False(Catalog(library).TryGetProperty("accentColor", out _));
        }
        File.WriteAllText(Approval, valid);
        await library.LoadAsync(ct);
        Assert.NotNull(library.PublicCoverFor(_package));
        foreach (var wrong in new ScriptPackage?[] { null, _package with { PackageId = "other" },
            _package with { ContentHash = new string('d', 64) }, _package with { Version = "2" },
            _package with { Validation = PackageValidationState.NeedsReview } })
            Assert.Null(library.PublicCoverFor(wrong));
        File.Delete(Approval);
        await library.LoadAsync(ct);
        Assert.Null(library.PublicCoverFor(_package));
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern bool CreateHardLink(string link, string target, IntPtr reserved);

    [Fact]
    public void Rejects_unsafe_locations_and_malformed_or_oversized_images()
    {
        var valid = Swatch(31, 25, 122);
        var wide = valid.ToArray();
        BinaryPrimitives.WriteInt32BigEndian(wide.AsSpan(16), 4100);
        var large = valid.ToArray();
        BinaryPrimitives.WriteInt32BigEndian(large.AsSpan(16), 3600);
        BinaryPrimitives.WriteInt32BigEndian(large.AsSpan(20), 3600);
        foreach (var bad in new[] { Array.Empty<byte>(), Encoding.UTF8.GetBytes("not-a-png"),
            valid[..^1], wide, large, PngCodec.Encode(new byte[3], 1, 1), new byte[8 * 1024 * 1024 + 1] })
        {
            Install(bad);
            Assert.Null(PublicCoverStore.Load(Packages, _package));
        }
        Install(valid);
        Assert.Null(PublicCoverStore.Load(Packages, _package with { ContentHash = "../private" }));
        Assert.NotNull(PublicCoverStore.Load(Packages, _package));
        Assert.True(CreateHardLink(Path.Combine(_root.FullName, "alias.png"), Image, IntPtr.Zero));
        Assert.Null(PublicCoverStore.Load(Packages, _package));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(128)]
    [InlineData(255)]
    public void No_chromatic_mass_preserves_both_default_themes(byte level)
    {
        Install(Swatch(level, level, level));
        var cover = Assert.IsType<PublicCover>(PublicCoverStore.Load(Packages, _package));
        Assert.Null(cover.Palette);
    }

    private sealed class Feed(string id) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken token) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = id, Messages = [], NextSequence = 0 });
    }
}
