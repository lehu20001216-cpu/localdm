using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletImageScalingTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-tablet-scale-" + Guid.NewGuid().ToString("N"));
    private readonly StaDispatcherHost _sta = StaDispatcherHost.Start();

    public TabletImageScalingTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        _sta.Dispose();
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public void Wic_scaler_shrinks_long_edge_to_limit_encodes_jpeg_and_caches_by_source_hash()
    {
        var cacheDir = Path.Combine(_root, "tablet-sized");
        var largePng = EncodePng(3000, 1500, Colors.Crimson);
        var scaler = new WicTabletImageScaler();

        var first = scaler.ScaleToTabletJpeg(largePng, "image/png", cacheDir, maxLongEdge: 2048, quality: 80);
        Assert.Equal("image/jpeg", first.ContentType);
        var (w1, h1) = DecodeDimensions(first.Bytes);
        Assert.Equal(2048, w1);
        Assert.Equal(1024, h1);

        var hash1 = Convert.ToHexStringLower(SHA256.HashData(largePng));
        var cacheFile1 = Path.Combine(cacheDir, $"{hash1}-2048.jpg");
        Assert.True(File.Exists(cacheFile1));

        // 篡改缓存文件为可识别的 JPEG 字节，确认第二次命中磁盘缓存而非重新编码。
        var sentinel = EncodeJpeg(16, 16, Colors.Navy);
        File.WriteAllBytes(cacheFile1, sentinel);
        var second = scaler.ScaleToTabletJpeg(largePng, "image/png", cacheDir, maxLongEdge: 2048, quality: 80);
        Assert.Equal("image/jpeg", second.ContentType);
        Assert.Equal(sentinel, second.Bytes);

        // 源文件变化（哈希变化）时自动重做并生成新的缓存文件。
        var changedPng = EncodePng(2400, 1200, Colors.ForestGreen);
        var third = scaler.ScaleToTabletJpeg(changedPng, "image/png", cacheDir, maxLongEdge: 2048, quality: 80);
        Assert.Equal("image/jpeg", third.ContentType);
        var (w3, h3) = DecodeDimensions(third.Bytes);
        Assert.Equal(2048, w3);
        Assert.Equal(1024, h3);
        Assert.NotEqual(sentinel, third.Bytes);
        var hash2 = Convert.ToHexStringLower(SHA256.HashData(changedPng));
        Assert.True(File.Exists(Path.Combine(cacheDir, $"{hash2}-2048.jpg")));
    }

    [Fact]
    public async Task Wic_scaler_handles_concurrent_requests_without_corrupting_cache_file()
    {
        var ct = TestContext.Current.CancellationToken;
        var cacheDir = Path.Combine(_root, "concurrent-cache");
        var largePng = EncodePng(2400, 1800, Colors.Teal);
        var scaler = new WicTabletImageScaler();

        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ =>
            Task.Run(() => scaler.ScaleToTabletJpeg(largePng, "image/png", cacheDir, maxLongEdge: 2048, quality: 80), ct)));

        // single-flight 并发去重：8 个并发冷请求只执行 1 次 WIC 解码缩放编码。
        Assert.Equal(1, scaler.EncodeCount);

        Assert.All(results, res =>
        {
            Assert.Equal("image/jpeg", res.ContentType);
            var (w, h) = DecodeDimensions(res.Bytes);
            Assert.Equal(2048, w);
            Assert.Equal(1536, h);
        });

        var hash = Convert.ToHexStringLower(SHA256.HashData(largePng));
        var cacheFile = Path.Combine(cacheDir, $"{hash}-2048.jpg");
        Assert.True(File.Exists(cacheFile));
        var diskBytes = File.ReadAllBytes(cacheFile);
        var (dw, dh) = DecodeDimensions(diskBytes);
        Assert.Equal(2048, dw);
        Assert.Equal(1536, dh);
        Assert.Empty(Directory.GetFiles(cacheDir, "*.tmp"));
    }

    [Fact]
    public async Task Image_endpoints_return_tablet_jpeg_by_default_and_original_bytes_with_full_query()
    {
        var ct = TestContext.Current.CancellationToken;
        var assetRoot = Path.Combine(_root, "assets", new string('a', 64));
        Directory.CreateDirectory(Path.Combine(assetRoot, "role-pages"));
        Directory.CreateDirectory(Path.Combine(assetRoot, "handbook-pages"));
        Directory.CreateDirectory(Path.Combine(assetRoot, "truth-pages"));
        Directory.CreateDirectory(Path.Combine(assetRoot, "cards"));
        Directory.CreateDirectory(Path.Combine(assetRoot, "public-role-intros"));

        var roleBytes = EncodePng(2400, 3200, Colors.DarkRed);
        var handbookBytes = EncodePng(2500, 3000, Colors.DarkBlue);
        var truthBytes = EncodePng(2600, 3000, Colors.DarkGreen);
        var frontBytes = EncodePng(2200, 1600, Colors.Goldenrod);
        var backBytes = EncodePng(2200, 1600, Colors.SlateBlue);
        var introBytes = EncodePng(2200, 3000, Colors.Peru);

        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal);
        TabletAsset AddAsset(string id, string rel, TabletAssetKind kind, byte[] raw, int w, int h, string fileId = "f1", int page = 1)
        {
            var full = Path.Combine(assetRoot, rel.Replace('/', Path.DirectorySeparatorChar));
            File.WriteAllBytes(full, raw);
            var asset = new TabletAsset
            {
                AssetId = id,
                RelativePath = rel,
                ContentHash = Convert.ToHexStringLower(SHA256.HashData(raw)),
                Kind = kind,
                SourceFileId = fileId,
                SourceContentHash = new string('b', 64),
                SourcePageNumber = page,
                PixelWidth = w,
                PixelHeight = h,
            };
            assets[id] = asset;
            return asset;
        }

        AddAsset("role-p1", "role-pages/r1.png", TabletAssetKind.RolePage, roleBytes, 2400, 3200, "role-file", 1);
        AddAsset("hb-p1", "handbook-pages/h1.png", TabletAssetKind.HandbookPage, handbookBytes, 2500, 3000);
        AddAsset("tr-p1", "truth-pages/t1.png", TabletAssetKind.TruthPage, truthBytes, 2600, 3000);
        AddAsset("card-f1", "cards/f1.png", TabletAssetKind.CardFront, frontBytes, 2200, 1600);
        AddAsset("card-b1", "cards/b1.png", TabletAssetKind.CardBack, backBytes, 2200, 1600);
        AddAsset("intro-1", "public-role-intros/i1.png", TabletAssetKind.PublicRoleIntroduction, introBytes, 2200, 3000);

        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Assets = assets,
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["card-1"] = new()
                {
                    CardId = "card-1",
                    DisplayName = "测试卡",
                    GroupName = "地点",
                    SourceOrder = 1,
                    FrontAssetId = "card-f1",
                    BackAssetId = "card-b1",
                    PreparationState = TabletCardPreparationState.Ready,
                    SourceFileId = "card-1",
                    SourcePageNumber = 1,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["地点"] = new() { GroupName = "地点", Readiness = TabletGroupReadiness.Ready },
            },
            PublicHandbookPageAssetIds = ["hb-p1"],
            TruthPageAssetIds = ["tr-p1"],
            PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
            {
                ["role-1"] = new()
                {
                    ApprovedForSelection = true,
                    Status = PublicIntroStatus.Confirmed,
                    Description = "简介",
                    ImageAssetId = "intro-1",
                },
            },
        };

        var package = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-scale-test",
            Version = "1",
            Title = "缩图测试本",
            PlayerCount = 1,
            ManifestHash = new string('a', 64),
            SourceFiles =
            [
                new SourceFile
                {
                    FileId = "role-file",
                    PrivatePath = Path.Combine(_root, "role.pdf"),
                    PageCount = 1,
                    ContentHash = new string('b', 64),
                    Origin = SourceOrder.PageOrder,
                    ToolIdentity = "synthetic",
                    ParseState = FileParseState.Complete,
                },
            ],
            Spans =
            [
                new SourceSpan
                {
                    SpanId = "sp-1",
                    FileId = "role-file",
                    PageNumber = 1,
                    BlockNumber = 0,
                    ToolLocator = "synthetic/role-file/1/sp-1",
                    TextHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("正文"))),
                    OriginalText = "正文",
                },
            ],
            Segments =
            [
                new CanonicalSegment
                {
                    SegmentId = "seg-1",
                    Visibility = SegmentVisibility.Private,
                    OriginalText = "正文",
                    SourceSpanIds = ["sp-1"],
                },
            ],
            Roles = [new RoleIndex { RoleId = "role-1", PrivateMaterialRef = "synthetic", SourceSpanIds = ["sp-1"] }],
            Phases = [],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "合成内容", IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            Tablet = manifest,
        };

        var content = new PackageTabletContent(package, assetRoot);
        var hostRoot = Path.Combine(_root, "host");
        Directory.CreateDirectory(hostRoot);
        var scaler = new WicTabletImageScaler();
        await using var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            hostRoot,
            imageScaler: scaler);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "scaledevice0000000001");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

            var cases = new (string Path, byte[] Original, int ExpectedW, int ExpectedH)[]
            {
                ("/tablet/role/source/1", roleBytes, 1536, 2048),
                ("/tablet/handbook/source/1", handbookBytes, 1707, 2048),
                ("/tablet/truth/source/1", truthBytes, 1775, 2048),
                ("/tablet/cards/card-1/front", frontBytes, 2048, 1489),
                ("/tablet/cards/card-1/back", backBytes, 2048, 1489),
                ("/tablet/roles/role-1/introduction/image", introBytes, 1502, 2048),
            };

            foreach (var (path, original, expectedW, expectedH) in cases)
            {
                using var headReq = new HttpRequestMessage(HttpMethod.Head, path);
                using var headResp = await client.SendAsync(headReq, ct);
                Assert.Equal(HttpStatusCode.OK, headResp.StatusCode);
                var headLength = headResp.Content.Headers.ContentLength;
                Assert.True(headLength is > 0, $"{path} HEAD 缺少 Content-Length");
                Assert.Empty(await headResp.Content.ReadAsByteArrayAsync(ct));

                using var getResp = await client.GetAsync(path, ct);
                Assert.Equal(HttpStatusCode.OK, getResp.StatusCode);
                Assert.Equal("image/jpeg", getResp.Content.Headers.ContentType?.MediaType);
                var scaledBytes = await getResp.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(scaledBytes.Length, getResp.Content.Headers.ContentLength);
                Assert.Equal(headLength, getResp.Content.Headers.ContentLength);
                var (w, h) = DecodeDimensions(scaledBytes);
                Assert.Equal(expectedW, w);
                Assert.Equal(expectedH, h);

                // 二次 HEAD 与 GET 命中热缩图缓存直查，不增加 WIC 编码次数且长度一致。
                var encodesBeforeWarm = scaler.EncodeCount;
                using var warmHeadReq = new HttpRequestMessage(HttpMethod.Head, path);
                using var warmHeadResp = await client.SendAsync(warmHeadReq, ct);
                Assert.Equal(HttpStatusCode.OK, warmHeadResp.StatusCode);
                Assert.Equal(headLength, warmHeadResp.Content.Headers.ContentLength);
                using var warmGetResp = await client.GetAsync(path, ct);
                Assert.Equal(HttpStatusCode.OK, warmGetResp.StatusCode);
                Assert.Equal(scaledBytes, await warmGetResp.Content.ReadAsByteArrayAsync(ct));
                Assert.Equal(encodesBeforeWarm, scaler.EncodeCount);

                using var fullResp = await client.GetAsync($"{path}?full=1", ct);
                Assert.Equal(HttpStatusCode.OK, fullResp.StatusCode);
                Assert.Equal("image/png", fullResp.Content.Headers.ContentType?.MediaType);
                var fullBytes = await fullResp.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(original, fullBytes);
            }

            // 6 类资源各只编码 1 次。
            Assert.Equal(6, scaler.EncodeCount);

            // 确认缩图缓存写到了 assets/tablet-sized 下。
            var expectedCacheDir = Path.Combine(_root, "assets", "tablet-sized");
            Assert.True(Directory.Exists(expectedCacheDir));
            Assert.Equal(6, Directory.GetFiles(expectedCacheDir, "*-2048.jpg").Length);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public void ComputePdfRenderDimensions_ScalesSmallPagesToTabletLongEdgeAndClampsMaxScale()
    {
        // A5 / 小开本 PDF（400x560 pt）：旧 2x 仅 800x1120，现按 TabletImageDefaults.MaxLongEdge(2048) 放大到长边 >= 2048px
        var (smallW, smallH) = RoleSourceAssetBuilder.ComputePdfRenderDimensions(400, 560);
        Assert.Equal(2048u, smallH);
        Assert.True(smallW >= 1463u);

        // 标准 A4 PDF（595x842 pt）：长边 >= 2048px
        var (a4W, a4H) = RoleSourceAssetBuilder.ComputePdfRenderDimensions(595, 842);
        Assert.Equal(2048u, a4H);
        Assert.True(a4W >= 1447u);

        // 极小页面（100x200 pt）：倍率上限 4.0x
        var (tinyW, tinyH) = RoleSourceAssetBuilder.ComputePdfRenderDimensions(100, 200);
        Assert.Equal(400u, tinyW);
        Assert.Equal(800u, tinyH);

        // 超大页面（1200x1600 pt）：保持至少 2x
        var (largeW, largeH) = RoleSourceAssetBuilder.ComputePdfRenderDimensions(1200, 1600);
        Assert.Equal(2400u, largeW);
        Assert.Equal(3200u, largeH);
    }

    private byte[] EncodePng(int width, int height, Color color) =>
        _sta.Invoke(() =>
        {
            var bmp = CreateSolidBitmap(width, height, color);
            using var output = new MemoryStream();
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(bmp));
            encoder.Save(output);
            return output.ToArray();
        });

    private byte[] EncodeJpeg(int width, int height, Color color) =>
        _sta.Invoke(() =>
        {
            var bmp = CreateSolidBitmap(width, height, color);
            using var output = new MemoryStream();
            var encoder = new JpegBitmapEncoder { QualityLevel = 80 };
            encoder.Frames.Add(BitmapFrame.Create(bmp));
            encoder.Save(output);
            return output.ToArray();
        });

    private static WriteableBitmap CreateSolidBitmap(int width, int height, Color color)
    {
        var bmp = new WriteableBitmap(width, height, 96, 96, PixelFormats.Bgr24, null);
        var stride = width * 3;
        var row = new byte[stride];
        for (var x = 0; x < width; x++)
        {
            row[x * 3] = color.B;
            row[x * 3 + 1] = color.G;
            row[x * 3 + 2] = color.R;
        }

        var pixels = new byte[stride * height];
        for (var y = 0; y < height; y++)
        {
            Array.Copy(row, 0, pixels, y * stride, stride);
        }

        bmp.WritePixels(new Int32Rect(0, 0, width, height), pixels, stride, 0);
        bmp.Freeze();
        return bmp;
    }

    private (int Width, int Height) DecodeDimensions(byte[] bytes) =>
        _sta.Invoke(() =>
        {
            using var input = new MemoryStream(bytes, writable: false);
            var decoder = BitmapDecoder.Create(input, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            var frame = decoder.Frames[0];
            return (frame.PixelWidth, frame.PixelHeight);
        });
}
