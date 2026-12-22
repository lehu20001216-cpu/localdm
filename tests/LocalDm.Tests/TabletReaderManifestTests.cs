using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletReaderManifestTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task CatalogOnlyReportsExplicitEndAfterPackageReset(bool end)
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TempDir();
        using var store = new SessionStore(Path.Combine(root.Path, "test.db"));
        await store.InitializeAsync(ct);
        var silent = new SilentTts();
        using var host = new HostViewModel(new HostDirector(new TrajectoryGateway(""), silent),
            () => ToolSettings.Default with { AutoRead = false }, new HostIntentRouter(), new CommandDispatcher(store), store, silent);
        await host.LoadDemoAsync();
        var original = host.Session.Session!.SessionId;
        var feed = new CurrentSessionPublicFeedSource(store, host.Session);
        await using var tablet = new TabletJoinViewModel(feed, root.Path, grantStorePath: Path.Combine(root.Path, "grants.json"));
        var content = (SwitchableTabletContent)tablet.TabletContent;
        content.Set(new PackageTabletContent(Package(), root.Path));
        await using var web = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], root.Path);
        var port = await TabletTestEndpoint.StartAsync(web, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            await client.GetAsync("/", ct);
            async Task<JsonElement> Catalog()
            {
                using var doc = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
                return doc.RootElement.Clone();
            }
            Assert.Equal(original, (await Catalog()).GetProperty("sessionId").GetString());
            if (end) await tablet.SetPackageAsync(null, null, host.EndSessionAsync, endedSessionId: host.Session.Session?.SessionId);
            else host.Session.Detach();
            var after = await Catalog();
            Assert.Equal(end ? original : null, after.TryGetProperty("endedSessionId", out var marker) ? marker.GetString() : null);
        }
        finally
        {
            await web.StopAsync(ct);
        }
    }

    [Fact]
    public async Task ManifestRejectsUnclaimedAndContainsOnlyOwnNonSecretPagesWithStableVersions()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TempDir();
        async Task<string> Read()
        {
            var content = new PackageTabletContent(Package(), root.Path);
            await using var web = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root.Path,
            administration: new NoopAdministration());
            var port = await TabletTestEndpoint.StartAsync(web, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                await client.GetAsync("/", ct);
                Assert.False((await client.GetAsync("/tablet/reader/manifest", ct)).IsSuccessStatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=a", null, ct)).StatusCode);
                using (var sealedDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    Assert.Empty(sealedDoc.RootElement.GetProperty("items").EnumerateArray());
                }
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
                using var doc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct));
                var item = Assert.Single(doc.RootElement.GetProperty("items").EnumerateArray());
                Assert.Equal("/tablet/role/source/1", item.GetProperty("path").GetString());
                var actual = item.GetProperty("version").GetString()!;
                Assert.Equal(TabletReaderManifestVersions.Resolve(new string('a', 64), false), actual);
                return actual;
            }
            finally
            {
                await web.StopAsync(ct);
            }
        }
        Assert.Equal(await Read(), await Read());
    }

    [Fact]
    public async Task PublicManifestAllowsUnclaimedAndExcludesRoleTruthAndGrantedCards()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TempDir();
        var basePkg = Package();
        var assets = new Dictionary<string, TabletAsset>(basePkg.Tablet!.Assets)
        {
            ["hb1"] = new TabletAsset
            {
                AssetId = "hb1", ContentHash = new string('d', 64), RelativePath = "hb1.png",
                SourceFileId = "hb", SourceContentHash = new string('d', 64), SourcePageNumber = 1,
                Kind = TabletAssetKind.HandbookPage, PixelHeight = 1, PixelWidth = 1,
            },
            ["tr1"] = new TabletAsset
            {
                AssetId = "tr1", ContentHash = new string('e', 64), RelativePath = "tr1.png",
                SourceFileId = "tr", SourceContentHash = new string('e', 64), SourcePageNumber = 1,
                Kind = TabletAssetKind.TruthPage, PixelHeight = 1, PixelWidth = 1,
            },
            ["c1"] = new TabletAsset
            {
                AssetId = "c1", ContentHash = new string('1', 64), RelativePath = "c1.png",
                SourceFileId = "c1", SourceContentHash = new string('1', 64), SourcePageNumber = 1,
                Kind = TabletAssetKind.CardFront, PixelHeight = 1, PixelWidth = 1,
            },
            ["c2"] = new TabletAsset
            {
                AssetId = "c2", ContentHash = new string('2', 64), RelativePath = "c2.png",
                SourceFileId = "c2", SourceContentHash = new string('2', 64), SourcePageNumber = 1,
                Kind = TabletAssetKind.CardFront, PixelHeight = 1, PixelWidth = 1,
            },
        };
        var pkg = basePkg with
        {
            Tablet = basePkg.Tablet with
            {
                Assets = assets,
                PublicHandbookPageAssetIds = ["hb1"],
                TruthPageAssetIds = ["tr1"],
                Groups = new Dictionary<string, TabletGroupPreparationState>
                {
                    ["g1"] = new() { GroupName = "g1", DisplayName = "公开组", Readiness = TabletGroupReadiness.Ready },
                },
                Cards = new Dictionary<string, TabletCard>
                {
                    ["normal-card"] = new()
                    {
                        CardId = "normal-card", DisplayName = "普通卡", GroupName = "g1",
                        FrontAssetId = "c1", SourceOrder = 1, PreparationState = TabletCardPreparationState.Ready,
                    },
                    ["secret-card"] = new()
                    {
                        CardId = "secret-card", DisplayName = "专属卡", GroupName = "g1",
                        FrontAssetId = "c2", SourceOrder = 2, RequiresGrant = true, PreparationState = TabletCardPreparationState.Ready,
                    },
                },
            },
        };
        var content = new PackageTabletContent(pkg, root.Path);
        await using var web = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root.Path,
            administration: new NoopAdministration());
        var port = await TabletTestEndpoint.StartAsync(web, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            // 加入本局并拉取目录，未认领任何角色
            await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/join", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/catalog", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/reader/manifest", ct)).StatusCode);

            var resp = await client.GetAsync("/tablet/reader/public-manifest", ct);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var paths = doc.RootElement.GetProperty("items").EnumerateArray()
                .Select(i => i.GetProperty("path").GetString()!)
                .ToList();

            Assert.Contains("/tablet/handbook/source/1", paths);
            Assert.Contains("/tablet/cards/normal-card/front", paths);
            Assert.DoesNotContain(paths, p => p.StartsWith("/tablet/role/", StringComparison.Ordinal));
            Assert.DoesNotContain(paths, p => p.StartsWith("/tablet/truth/", StringComparison.Ordinal));
            Assert.DoesNotContain(paths, p => p.Contains("secret-card", StringComparison.Ordinal));
        }
        finally
        {
            await web.StopAsync(ct);
        }
    }

    [Fact]
    public void StoryIdentitySurvivesPageRevisionButNotOtherFolderWithSameTitle()
    {
        using var root = new TempDir();
        string? Id(string folder, string id, bool addPage = false)
        {
            var package = Package() with
            {
                PackageId = id,
                SourceFiles = [new SourceFile
                {
                    FileId = "file", PrivatePath = Path.Combine(root.Path, folder, "source.pdf"),
                    PageCount = 1, ContentHash = new string('a', 64), Origin = SourceOrder.PageOrder,
                    ToolIdentity = "synthetic", ParseState = FileParseState.Complete,
                }],
            };
            if (addPage)
            {
                var extra = package.SourceFiles[0] with
                {
                    FileId = "extra", PrivatePath = Path.Combine(root.Path, folder, "pages", "extra.png"),
                };
                package = package with { SourceFiles = [.. package.SourceFiles, extra] };
            }
            return new PackageTabletContent(package, root.Path).StoryId;
        }
        var original = Id("one", "pkg-v1");
        Assert.Matches("^[a-f0-9]{64}$", original);
        Assert.Equal(original, Id("one", "pkg-v2"));
        Assert.Equal(original, Id("one", "pkg-v3", addPage: true));
        Assert.Equal(Id("one", "pkg-v3", addPage: true), Id("one", "pkg-v4"));
        Assert.Null(PackageTabletContent.ReaderStoryId(Package() with { SourceFiles = [] }));
        Assert.NotEqual(Id("one", "pkg-v1"), Id("two", "pkg-v1"));
    }

    [Fact]
    public async Task ManifestIncludesCachedContentBoxForRoleAndHandbookOnlyWithoutChangingVersion()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TempDir();
        var basePkg = Package();

        var roleBytes = new byte[] { 1, 2, 3, 4 };
        var handbookBytes = new byte[] { 5, 6, 7, 8 };
        var truthBytes = new byte[] { 9, 10, 11, 12 };
        var roleHash = Convert.ToHexStringLower(SHA256.HashData(roleBytes));
        var handbookHash = Convert.ToHexStringLower(SHA256.HashData(handbookBytes));
        var truthHash = Convert.ToHexStringLower(SHA256.HashData(truthBytes));

        await File.WriteAllBytesAsync(Path.Combine(root.Path, "a.png"), roleBytes, ct);
        await File.WriteAllBytesAsync(Path.Combine(root.Path, "hb1.png"), handbookBytes, ct);
        await File.WriteAllBytesAsync(Path.Combine(root.Path, "tr1.png"), truthBytes, ct);

        var assets = new Dictionary<string, TabletAsset>(basePkg.Tablet!.Assets)
        {
            ["a"] = basePkg.Tablet.Assets["a"] with { ContentHash = roleHash, SourceContentHash = roleHash },
            ["hb1"] = new TabletAsset
            {
                AssetId = "hb1", ContentHash = handbookHash, RelativePath = "hb1.png",
                SourceFileId = "hb", SourceContentHash = handbookHash, SourcePageNumber = 1,
                Kind = TabletAssetKind.HandbookPage, PixelHeight = 600, PixelWidth = 400,
            },
            ["tr1"] = new TabletAsset
            {
                AssetId = "tr1", ContentHash = truthHash, RelativePath = "tr1.png",
                SourceFileId = "tr", SourceContentHash = truthHash, SourcePageNumber = 1,
                Kind = TabletAssetKind.TruthPage, PixelHeight = 600, PixelWidth = 400,
            },
        };
        var pkg = basePkg with
        {
            Tablet = basePkg.Tablet with
            {
                Assets = assets,
                PublicHandbookPageAssetIds = ["hb1"],
                TruthPageAssetIds = ["tr1"],
            },
        };

        var pixels = new byte[400 * 600];
        Array.Fill(pixels, (byte)255);
        for (var y = 90; y < 510; y++)
            for (var x = 80; x < 320; x++)
                if ((y - 90) % 16 < 9 && (x - 80) % 10 < 7)
                    pixels[y * 400 + x] = 30;
        var expectedBox = PageContentBox.Detect(pixels, 400, 600);

        var scaler = new FakeGrayscaleScaler(pixels, 400, 600);

        async Task VerifyHostAsync()
        {
            var content = new PackageTabletContent(pkg, root.Path);
            await using var web = TabletWebHost.Create(
                content,
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                root.Path,
                administration: new NoopAdministration(),
                imageScaler: scaler);
            var port = await TabletTestEndpoint.StartAsync(web, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                await client.GetAsync("/", ct);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/join", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=a", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

                using var publicDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/public-manifest", ct));
                var publicHandbook = publicDoc.RootElement.GetProperty("items").EnumerateArray()
                    .Single(e => e.GetProperty("path").GetString() == "/tablet/handbook/source/1");
                AssertBoxEqual(expectedBox, publicHandbook.GetProperty("contentBox"));
                Assert.Equal(TabletReaderManifestVersions.Resolve(handbookHash, scaled: true), publicHandbook.GetProperty("version").GetString());

                using var roleDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct));
                var items = roleDoc.RootElement.GetProperty("items").EnumerateArray().ToArray();
                var roleItem = items.Single(e => e.GetProperty("path").GetString() == "/tablet/role/source/1");
                var handbookItem = items.Single(e => e.GetProperty("path").GetString() == "/tablet/handbook/source/1");
                var truthItem = items.Single(e => e.GetProperty("path").GetString() == "/tablet/truth/source/1");

                AssertBoxEqual(expectedBox, roleItem.GetProperty("contentBox"));
                AssertBoxEqual(expectedBox, handbookItem.GetProperty("contentBox"));
                Assert.All(roleDoc.RootElement.GetProperty("roleBoxes").EnumerateArray(), box => AssertBoxEqual(expectedBox, box));
                Assert.NotEmpty(roleDoc.RootElement.GetProperty("roleBoxes").EnumerateArray());
                Assert.False(truthItem.TryGetProperty("contentBox", out _));
                Assert.Equal(TabletReaderManifestVersions.Resolve(roleHash, scaled: true), roleItem.GetProperty("version").GetString());
            }
            finally
            {
                await web.StopAsync(ct);
            }
        }

        await VerifyHostAsync();
        Assert.Equal(2, scaler.DecodeCount);

        // 重建宿主模拟重启：磁盘缓存命中，不再重复解码。
        await VerifyHostAsync();
        Assert.Equal(2, scaler.DecodeCount);

        static void AssertBoxEqual(PageContentBox expected, JsonElement actual)
        {
            Assert.Equal(expected.X, actual.GetProperty("x").GetDouble(), 4);
            Assert.Equal(expected.Y, actual.GetProperty("y").GetDouble(), 4);
            Assert.Equal(expected.Width, actual.GetProperty("width").GetDouble(), 4);
            Assert.Equal(expected.Height, actual.GetProperty("height").GetDouble(), 4);
        }
    }

    private sealed class FakeGrayscaleScaler(byte[] luminance, int width, int height) : ITabletImageScaler
    {
        private int _decodeCount;
        public int DecodeCount => Volatile.Read(ref _decodeCount);

        public TabletScaledImage ScaleToTabletJpeg(
            byte[] sourceBytes,
            string originalContentType,
            string? cacheDirectory = null,
            int maxLongEdge = TabletImageDefaults.MaxLongEdge,
            int quality = TabletImageDefaults.JpegQuality) =>
            new(sourceBytes, originalContentType);

        public bool TryDecodeGrayscale(
            byte[] sourceBytes,
            int maxLongEdge,
            out byte[] pixels,
            out int w,
            out int h)
        {
            Interlocked.Increment(ref _decodeCount);
            pixels = luminance;
            w = width;
            h = height;
            return true;
        }
    }

    private static ScriptPackage Package()
    {
        var package = LocalDm.App.Demo.DemoPackage.Create();
        var assets = new Dictionary<string, TabletAsset>();
        var spans = new List<SourceSpan>();
        foreach (var id in new[] { "a", "b", "c" })
        {
            assets[id] = new TabletAsset
            {
                AssetId = id, ContentHash = new string(id[0], 64), RelativePath = id + ".png",
                SourceFileId = id, SourceContentHash = new string(id[0], 64), SourcePageNumber = 1,
                Kind = TabletAssetKind.RolePage, PixelHeight = 1, PixelWidth = 1,
            };
            spans.Add(new SourceSpan { SpanId = id, FileId = id, PageNumber = 1, BlockNumber = 0,
                ToolLocator = id, OriginalText = id, TextHash = new string(id[0], 64) });
        }
        return package with
        {
            Spans = spans, Segments = [new CanonicalSegment { SegmentId = "c", Visibility = SegmentVisibility.Truth,
                SourceSpanIds = ["c"], OriginalText = "c" }],
            Roles = [new RoleIndex { RoleId = "a", PrivateMaterialRef = "a", SourceSpanIds = ["a", "c"] },
                     new RoleIndex { RoleId = "b", PrivateMaterialRef = "b", SourceSpanIds = ["b"] }],
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion, AssetRootFingerprint = new string('a', 64),
                Assets = assets, Cards = new Dictionary<string, TabletCard>(), Groups = new Dictionary<string, TabletGroupPreparationState>(),
                PublicHandbookPageAssetIds = [], TruthPageAssetIds = [],
            },
        };
    }

    private sealed class TempDir : IDisposable
    {
        public string Path { get; } = Directory.CreateTempSubdirectory("LocalDm-reader-").FullName;
        public void Dispose() => Directory.Delete(Path, true);
    }
    private sealed class TrajectoryGateway(string reply) : IMagpieGateway
    {
        public List<MagpieCompletionRequest> CapturedRequests { get; } = [];
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["eval-model"]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            CapturedRequests.Add(request);
            return Task.FromResult(reply);
        }
    }

    private sealed class NoopAdministration : ITabletAdministration
    {
        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<TabletPackageOption>>([]);
        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
            Func<bool> authorized, CancellationToken cancellationToken) =>
            Task.FromResult(new TabletFlowActionResult(false, "NOOP", "noop", 409));
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
