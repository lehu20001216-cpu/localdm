using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletPackagesOffloadAndPortraitCacheTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-pkg-offload-" + Guid.NewGuid().ToString("N"));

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
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private static byte[] TinyPngBytes() =>
        Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwMhAAQAyBgMHq9f0VwAAAABJRU5ErkJggg==");

    private static string Sha256Hex(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    private (ScriptPackage Package, string PackagePath, string AssetsDir, string PortraitFullPath) CreatePackageWithPortrait(
        string packageId = "pkg-offload")
    {
        var packagesDir = Path.Combine(_root, "packages");
        Directory.CreateDirectory(packagesDir);
        var packagePath = Path.Combine(packagesDir, $"{packageId}.json");
        var assetsDir = TabletMaterials.AssetsDirectory(packagePath);
        var fingerprint = new string('a', 64);
        var assetRoot = Path.Combine(assetsDir, fingerprint);
        var portraitDir = Path.Combine(assetRoot, "public-role-intros");
        Directory.CreateDirectory(portraitDir);

        var png = TinyPngBytes();
        var portraitRelPath = "public-role-intros/role-a.png";
        var portraitFullPath = Path.Combine(assetRoot, portraitRelPath);
        File.WriteAllBytes(portraitFullPath, png);

        var asset = new TabletAsset
        {
            AssetId = "public-role-intro-a",
            RelativePath = portraitRelPath,
            ContentHash = Sha256Hex(png),
            Kind = TabletAssetKind.PublicRoleIntroduction,
            SourceFileId = "role-a-1",
            SourcePageNumber = 1,
            PixelWidth = 2,
            PixelHeight = 2,
        };

        var package = new ScriptPackage
        {
            SchemaVersion = 1,
            PackageId = packageId,
            Version = "1",
            Title = "异步投影测试剧本",
            PlayerCount = 4,
            ManifestHash = Sha256Hex(Encoding.UTF8.GetBytes(packageId + "-manifest")),
            ContentHash = Sha256Hex(Encoding.UTF8.GetBytes(packageId + "-content")),
            SourceFiles = [],
            Spans = [],
            Segments = [],
            Materials = [],
            Roles =
            [
                new RoleIndex { RoleId = "角色甲", PrivateMaterialRef = "r1", SourceSpanIds = [] },
            ],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "p1",
                    Title = "私密流程标题",
                    PublicSegmentIds = [],
                    AllowedActions = [],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                },
            ],
            Truth = new TruthSection { PrivateText = "SECRET_TRUTH", RevealedSegmentIds = [], IsConfirmedByHuman = false },
            Validation = PackageValidationState.Ready,
            PublicSynopsis = new PublicSynopsis { Text = "公开简介", Status = PublicIntroStatus.Confirmed },
            Tablet = TabletManifest.Empty with
            {
                AssetRootFingerprint = fingerprint,
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    [asset.AssetId] = asset,
                },
                PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
                {
                    ["角色甲"] = new()
                    {
                        ApprovedForSelection = true,
                        Status = PublicIntroStatus.Confirmed,
                        Description = "角色甲公开介绍",
                        ImageAssetId = asset.AssetId,
                    },
                },
            },
        };

        return (package, packagePath, assetsDir, portraitFullPath);
    }

    [Fact]
    public async Task PackagesAsync_SnapshotsOnUiDispatcher_AndProjectsOffUiThread()
    {
        var ct = TestContext.Current.CancellationToken;
        var (package, packagePath, _, _) = CreatePackageWithPortrait();

        using var sta = StaDispatcherHost.Start(ct);
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        var library = sta.Invoke(() =>
        {
            var vm = new LibraryViewModel(Path.GetDirectoryName(packagePath)!);
            vm.Packages.Add(new LibraryPackageRow(
                package.PackageId,
                package.Title,
                package.PlayerCount,
                package.Version,
                "可以开局",
                CanStart: true,
                PageCount: 1,
                packagePath,
                package));
            return vm;
        });
        var session = sta.Invoke(() => new SessionViewModel(new CommandDispatcher(store)));

        var projectionThreadIds = new ConcurrentBag<int>();
        var bridge = new TabletAdministrationBridge(
            library,
            session,
            sta.Dispatcher,
            _ => Task.CompletedTask,
            _ => Task.CompletedTask)
        {
            ProjectTabletOption = row =>
            {
                projectionThreadIds.Add(Environment.CurrentManagedThreadId);
                return LibraryPreviewProjection.CreateTabletOption(row);
            },
        };

        var first = await bridge.PackagesAsync(ct);
        var second = await bridge.PackagesAsync(ct);

        Assert.Single(first);
        Assert.Equal(package.PackageId, first[0].Id);
        Assert.NotNull(first[0].Roles);
        var role = Assert.Single(first[0].Roles!);
        Assert.StartsWith("data:image/jpeg;base64,", role.ImageUrl!, StringComparison.Ordinal);
        Assert.Equal(role.ImageUrl, Assert.Single(second[0].Roles!).ImageUrl);

        Assert.Equal(2, projectionThreadIds.Count);
        Assert.All(projectionThreadIds, tid => Assert.NotEqual(sta.ThreadId, tid));
    }

    [Fact]
    public async Task TryRenderRoleImageDataUrl_DeduplicatesConcurrentTranscodes_HitsCache_AndInvalidatesOnTamperOrDelete()
    {
        var ct = TestContext.Current.CancellationToken;
        var (package, _, assetsDir, portraitFullPath) = CreatePackageWithPortrait("pkg-cache-tamper");
        var cache = new RolePortraitCache(maxEntries: 8);
        var encodeCalls = 0;
        using var entered = new ManualResetEventSlim(false);
        using var release = new ManualResetEventSlim(false);

        byte[] CountingEncode(byte[] bytes, int maxDim)
        {
            Interlocked.Increment(ref encodeCalls);
            entered.Set();
            release.Wait(ct);
            return [0xff, 0xd8, 0xff, 0xe0, (byte)(maxDim & 0xff), 0xff, 0xd9];
        }

        // 并发调用只触发一次编码，并返回完全相同的 data URL
        var concurrentTasks = Enumerable.Range(0, 6)
            .Select(_ => Task.Run(
                () => PublicIntroService.TryRenderRoleImageDataUrl(package, "角色甲", assetsDir, 360, cache, CountingEncode),
                ct))
            .ToArray();

        Assert.True(entered.Wait(TimeSpan.FromSeconds(5), ct));
        release.Set();
        var results = await Task.WhenAll(concurrentTasks);

        Assert.Equal(1, Volatile.Read(ref encodeCalls));
        Assert.All(results, url =>
        {
            Assert.NotNull(url);
            Assert.Equal(results[0], url);
            Assert.StartsWith("data:image/jpeg;base64,", url!, StringComparison.Ordinal);
        });

        // 再次调用命中缓存，不再触发编码
        var cachedUrl = PublicIntroService.TryRenderRoleImageDataUrl(
            package, "角色甲", assetsDir, 360, cache,
            (_, _) =>
            {
                Interlocked.Increment(ref encodeCalls);
                return [0x00];
            });
        Assert.Equal(results[0], cachedUrl);
        Assert.Equal(1, Volatile.Read(ref encodeCalls));

        // 等长字节篡改必须失效缓存并返回 null
        var originalBytes = File.ReadAllBytes(portraitFullPath);
        var tamperedBytes = (byte[])originalBytes.Clone();
        tamperedBytes[^1] ^= 0xFF;
        File.WriteAllBytes(portraitFullPath, tamperedBytes);

        var afterTamper = PublicIntroService.TryRenderRoleImageDataUrl(
            package, "角色甲", assetsDir, 360, cache,
            (_, _) =>
            {
                Interlocked.Increment(ref encodeCalls);
                return [0x01];
            });
        Assert.Null(afterTamper);
        Assert.Equal(0, cache.Count);
        Assert.Equal(1, Volatile.Read(ref encodeCalls));

        // 恢复原文件后重新编码并重新入缓存
        File.WriteAllBytes(portraitFullPath, originalBytes);
        var restoredUrl = PublicIntroService.TryRenderRoleImageDataUrl(
            package, "角色甲", assetsDir, 360, cache, CountingEncode);
        Assert.Equal(results[0], restoredUrl);
        Assert.Equal(2, Volatile.Read(ref encodeCalls));
        Assert.Equal(1, cache.Count);

        // 删除文件必须失效缓存并返回 null
        File.Delete(portraitFullPath);
        var afterDelete = PublicIntroService.TryRenderRoleImageDataUrl(
            package, "角色甲", assetsDir, 360, cache, CountingEncode);
        Assert.Null(afterDelete);
        Assert.Equal(0, cache.Count);
        Assert.Equal(2, Volatile.Read(ref encodeCalls));
    }

    [Fact]
    public void TryRenderRoleImageDataUrl_PreservesContainmentCheck()
    {
        var (package, _, assetsDir, _) = CreatePackageWithPortrait("pkg-containment");
        var cache = new RolePortraitCache(maxEntries: 4);
        var traversalAsset = package.Tablet!.Assets["public-role-intro-a"] with
        {
            RelativePath = "../escape.png",
        };
        var tamperedPkg = package with
        {
            Tablet = package.Tablet with
            {
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    [traversalAsset.AssetId] = traversalAsset,
                },
            },
        };

        var result = PublicIntroService.TryRenderRoleImageDataUrl(
            tamperedPkg, "角色甲", assetsDir, 360, cache, (_, _) => [0xff, 0xd8, 0xff, 0xd9]);
        Assert.Null(result);
        Assert.Equal(0, cache.Count);
    }
}
