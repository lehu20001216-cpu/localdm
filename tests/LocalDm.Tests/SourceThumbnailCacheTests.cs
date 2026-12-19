using System.IO;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

public sealed class SourceThumbnailCacheTests : IDisposable
{
    private readonly string _root;

    public SourceThumbnailCacheTests()
    {
        _root = Path.Combine(Path.GetTempPath(), "localdm-thumb-cache-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_root);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
            {
                Directory.Delete(_root, recursive: true);
            }
        }
        catch (IOException)
        {
            // 临时目录清理失败不影响测试结论。
        }
    }

    [Fact]
    public void SameContent_GeneratesOnlyOnce_AndReusesCachedUrl()
    {
        var cacheDir = Path.Combine(_root, "thumbs");
        var contentHash = SourceThumbnailCache.ComputeContentHash(Encoding.UTF8.GetBytes("file-content-v1"));
        var renderCalls = 0;

        byte[] Render()
        {
            Interlocked.Increment(ref renderCalls);
            return [0xFF, 0xD8, 0xFF, 0xE0, 0x01, 0x02, 0xFF, 0xD9];
        }

        var firstUrl = SourceThumbnailCache.GetOrCreateUrl(contentHash, 1, 760, Render, cacheDir);
        var secondUrl = SourceThumbnailCache.GetOrCreateUrl(contentHash, 1, 760, Render, cacheDir);
        var existingUrl = SourceThumbnailCache.TryGetExistingUrl(contentHash, 1, 760, cacheDir);

        Assert.Equal(1, renderCalls);
        Assert.NotNull(firstUrl);
        Assert.Equal(firstUrl, secondUrl);
        Assert.Equal(firstUrl, existingUrl);
        Assert.StartsWith("https://thumbs.paletale.local/", firstUrl);
        Assert.EndsWith("-p1-s760.jpg", firstUrl);
    }

    [Fact]
    public void ChangedContent_ProducesDifferentHashAndCacheFile()
    {
        var cacheDir = Path.Combine(_root, "thumbs");
        var hashA = SourceThumbnailCache.ComputeContentHash(Encoding.UTF8.GetBytes("version-1"));
        var hashB = SourceThumbnailCache.ComputeContentHash(Encoding.UTF8.GetBytes("version-2"));
        var renderCalls = 0;

        var urlA = SourceThumbnailCache.GetOrCreateUrl(hashA, 1, 760, () => { renderCalls++; return [1, 2, 3]; }, cacheDir);
        var urlB = SourceThumbnailCache.GetOrCreateUrl(hashB, 1, 760, () => { renderCalls++; return [4, 5, 6]; }, cacheDir);

        Assert.NotEqual(hashA, hashB);
        Assert.NotEqual(urlA, urlB);
        Assert.Equal(2, renderCalls);
        Assert.Equal(2, Directory.GetFiles(cacheDir, "*.jpg").Length);
    }

    [Fact]
    public void DifferentPageOrSize_ProducesDifferentCacheKey()
    {
        var hash = SourceThumbnailCache.ComputeContentHash([0xAA, 0xBB, 0xCC]);
        var p1Small = SourceThumbnailCache.BuildFileName(hash, 1, 760);
        var p2Small = SourceThumbnailCache.BuildFileName(hash, 2, 760);
        var p1Large = SourceThumbnailCache.BuildFileName(hash, 1, 1200);

        Assert.NotEqual(p1Small, p2Small);
        Assert.NotEqual(p1Small, p1Large);
    }

    [Fact]
    public void ResolveCacheDirectory_UsesLocalDmStateRootWhenSet()
    {
        var previous = Environment.GetEnvironmentVariable("LOCALDM_STATE_ROOT");
        try
        {
            Environment.SetEnvironmentVariable("LOCALDM_STATE_ROOT", _root);
            var resolved = SourceThumbnailCache.ResolveCacheDirectory();
            Assert.Equal(Path.Combine(Path.GetFullPath(_root), "cache", "thumbnails"), resolved);
        }
        finally
        {
            Environment.SetEnvironmentVariable("LOCALDM_STATE_ROOT", previous);
        }
    }

    [Fact]
    public void PrewarmSourceThumbnails_SecondRunGeneratesZeroFiles()
    {
        var cacheDir = Path.Combine(_root, "thumbs");
        var srcDir = Path.Combine(_root, "sources");
        Directory.CreateDirectory(srcDir);

        var png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwMhAAQAyBgMHq9f0VwAAAABJRU5ErkJggg==");
        var pngPath = Path.Combine(srcDir, "manual.png");
        File.WriteAllBytes(pngPath, png);
        var hash = Convert.ToHexStringLower(SHA256.HashData(png));

        var package = new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = "pkg-prewarm-test",
            Title = "预热测试包",
            Version = "1.0",
            PlayerCount = 2,
            ManifestHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("manifest"))),
            ContentHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes("content"))),
            Validation = PackageValidationState.Ready,
            SourceFiles =
            [
                new SourceFile
                {
                    FileId = "org-1",
                    PrivatePath = pngPath,
                    ContentHash = hash,
                    PageCount = 1,
                    Origin = SourceOrder.ManifestOrder,
                    ToolIdentity = "synth 1",
                    ParseState = FileParseState.Complete,
                },
            ],
            Spans = [],
            Segments = [],
            Roles = [],
            Phases = [],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            PublicSynopsis = new PublicSynopsis
            {
                Text = "合成公开简介",
                Status = PublicIntroStatus.Confirmed,
                Sources = [new PublicSourceRef { FileId = "org-1", FileName = "手册.png", PageNumber = 1 }],
            },
            Tablet = TabletManifest.Empty,
        };

        var firstCount = PublicIntroService.PrewarmSourceThumbnails(package, 760, cacheDir);
        var secondCount = PublicIntroService.PrewarmSourceThumbnails(package, 760, cacheDir);

        Assert.Equal(1, firstCount);
        Assert.Equal(0, secondCount);
        Assert.NotNull(PublicIntroService.TryGetExistingSourceThumbnailUrl(package, "org-1", 1, 760, cacheDir));
    }
}
