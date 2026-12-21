using LocalDm.Core.Tablet;

namespace LocalDm.Core.Tests;

public sealed class PageContentBoxTests
{
    private const int W = 400;
    private const int H = 600;

    private static byte[] CreatePage(byte paper = 255)
    {
        var pixels = new byte[W * H];
        Array.Fill(pixels, paper);
        return pixels;
    }

    private static void DrawText(byte[] pixels, int x0, int y0, int x1, int y1, byte ink = 30)
    {
        for (var y = y0; y < y1; y++)
        {
            for (var x = x0; x < x1; x++)
            {
                if ((y - y0) % 16 < 9 && (x - x0) % 10 < 7)
                {
                    pixels[y * W + x] = ink;
                }
            }
        }
    }

    [Fact]
    public void Detect_InvalidInputs_ReturnsFullPage()
    {
        Assert.Equal(PageContentBox.Full, PageContentBox.Detect([], 0, 0));
        Assert.Equal(PageContentBox.Full, PageContentBox.Detect(new byte[10], 10, 10));
        Assert.Equal(PageContentBox.Full, PageContentBox.Detect(new byte[4], -1, 4));
    }

    [Fact]
    public void Detect_BlankAndFullBleed_ReturnsFullPage()
    {
        Assert.Equal(PageContentBox.Full, PageContentBox.Detect(CreatePage(255), W, H));
        Assert.Equal(PageContentBox.Full, PageContentBox.Detect(CreatePage(232), W, H));

        var art = CreatePage();
        for (var i = 0; i < art.Length; i++)
        {
            art[i] = (byte)(40 + i % 120);
        }

        Assert.Equal(PageContentBox.Full, PageContentBox.Detect(art, W, H));
    }

    [Theory]
    [InlineData(255)]
    [InlineData(232)]
    [InlineData(210)]
    public void Detect_TextPage_DropsMarginsAndKeepsAllText(byte paper)
    {
        var page = CreatePage(paper);
        DrawText(page, 80, 90, 320, 510);

        var box = PageContentBox.Detect(page, W, H);
        Assert.True(box.IsValid);
        Assert.InRange(box.X, 0.10, 0.20);
        Assert.InRange(box.Y, 0.08, 0.15);
        Assert.InRange(box.X + box.Width, 0.79, 0.90);
        Assert.InRange(box.Y + box.Height, 0.84, 0.92);
    }

    [Fact]
    public void Detect_ShortLastLineAndSpeck_KeepsLineAndIgnoresSpeck()
    {
        var page = CreatePage();
        DrawText(page, 80, 90, 320, 300);
        DrawText(page, 80, 500, 140, 509);
        var clean = PageContentBox.Detect(page, W, H);
        Assert.True(clean.Y + clean.Height >= 509.0 / H);

        page[5 * W + 5] = 0;
        page[5 * W + 6] = 0;
        Assert.Equal(clean, PageContentBox.Detect(page, W, H));
    }

    [Fact]
    public void Cache_PersistsByHashAcrossInstancesAndSkipsRecompute()
    {
        var dir = Directory.CreateTempSubdirectory("LocalDm-boxcache-");
        try
        {
            var hash = new string('a', 64);
            var expected = new PageContentBox(0.15, 0.10, 0.70, 0.80);
            var computeCount = 0;

            var cache1 = new PageContentBoxCache();
            var first = cache1.GetOrCompute(hash, dir.FullName, () =>
            {
                Interlocked.Increment(ref computeCount);
                return expected;
            });
            var second = cache1.GetOrCompute(hash, dir.FullName, () =>
            {
                Interlocked.Increment(ref computeCount);
                return PageContentBox.Full;
            });

            Assert.Equal(expected, first);
            Assert.Equal(expected, second);
            Assert.Equal(1, computeCount);

            // 新实例模拟电脑重启：应直接命中磁盘缓存，不再重算。
            var cache2 = new PageContentBoxCache();
            Assert.True(cache2.TryGetCached(hash, dir.FullName, out var diskCached));
            Assert.Equal(expected, diskCached);

            var third = cache2.GetOrCompute(hash, dir.FullName, () =>
            {
                Interlocked.Increment(ref computeCount);
                return PageContentBox.Full;
            });
            Assert.Equal(expected, third);
            Assert.Equal(1, computeCount);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    [Fact]
    public void Cache_FailureDoesNotPoisonSubsequentAttempt()
    {
        var dir = Directory.CreateTempSubdirectory("LocalDm-boxcache-err-");
        try
        {
            var hash = new string('b', 64);
            var cache = new PageContentBoxCache();
            var expected = new PageContentBox(0.1, 0.1, 0.8, 0.8);

            Assert.Null(cache.GetOrCompute(hash, dir.FullName, () => throw new InvalidOperationException("decode fail")));
            Assert.Null(cache.GetOrCompute(hash, dir.FullName, () => null));
            Assert.Equal(expected, cache.GetOrCompute(hash, dir.FullName, () => expected));
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    [Fact]
    public void ManifestVersion_IsUnchangedByContentBox()
    {
        var hash = new string('c', 64);
        var withoutBox = new TabletReaderManifestItem { Path = "/tablet/role/source/1", ContentHash = hash };
        var withBox = withoutBox with { ContentBox = new PageContentBox(0.1, 0.1, 0.8, 0.8) };

        Assert.Equal(
            TabletReaderManifestVersions.Resolve(withoutBox.ContentHash, scaled: true),
            TabletReaderManifestVersions.Resolve(withBox.ContentHash, scaled: true));
        Assert.Equal(
            TabletReaderManifestVersions.Resolve(withoutBox.ContentHash, scaled: false),
            TabletReaderManifestVersions.Resolve(withBox.ContentHash, scaled: false));
    }
}
