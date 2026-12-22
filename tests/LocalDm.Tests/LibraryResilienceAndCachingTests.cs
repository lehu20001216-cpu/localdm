using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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

public sealed class LibraryResilienceAndCachingTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-resilience-cache-" + Guid.NewGuid().ToString("N"));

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

    private static string Sha256Hex(string seed) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(seed)));

    private static byte[] TinyPngBytes() =>
        Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwMhAAQAyBgMHq9f0VwAAAABJRU5ErkJggg==");

    private static ScriptPackage CreatePackage(
        string id,
        string title,
        PackageValidationState validation = PackageValidationState.Ready,
        bool withBrokenPhaseRef = false) => new()
    {
        SchemaVersion = 1,
        PackageId = id,
        Version = "1",
        Title = title,
        PlayerCount = 4,
        ManifestHash = Sha256Hex(id + "-manifest"),
        ContentHash = Sha256Hex(id + "-content"),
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
                Title = "开场",
                PublicSegmentIds = [],
                AllowedActions = [],
                Conditions = [],
                MaterialIds = withBrokenPhaseRef ? ["MISSING_MATERIAL"] : [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = [],
                SourceRef = withBrokenPhaseRef ? null : "src-1",
            },
        ],
        Truth = new TruthSection { PrivateText = "PRIVATE_TRUTH", RevealedSegmentIds = [], IsConfirmedByHuman = false },
        Validation = validation,
        PublicSynopsis = new PublicSynopsis { Text = "公开简介 " + id, Status = PublicIntroStatus.Confirmed },
        Tablet = TabletManifest.Empty with
        {
            PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
            {
                ["角色甲"] = new()
                {
                    ApprovedForSelection = true,
                    Status = PublicIntroStatus.Confirmed,
                    Description = "角色甲介绍 " + id,
                },
            },
        },
    };

    private static string WritePackageJson(string dir, string fileName, ScriptPackage package)
    {
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, fileName);
        File.WriteAllText(path, JsonSerializer.Serialize(package), Encoding.UTF8);
        return path;
    }

    [Fact]
    public async Task LoadAsync_EmptyAndMissingDirectory_LoadsZeroPackagesWithoutCrash()
    {
        var ct = TestContext.Current.CancellationToken;
        var missingDir = Path.Combine(_root, "does-not-exist");
        var missingVm = new LibraryViewModel(missingDir);
        await missingVm.LoadAsync(ct);
        Assert.Empty(missingVm.Packages);
        Assert.Empty(missingVm.QuarantinedPackages);
        Assert.False(missingVm.HasPackages);

        var emptyDir = Path.Combine(_root, "empty-packages");
        Directory.CreateDirectory(emptyDir);
        var emptyVm = new LibraryViewModel(emptyDir);
        await emptyVm.LoadAsync(ct);
        Assert.Empty(emptyVm.Packages);
        Assert.Empty(emptyVm.QuarantinedPackages);
        Assert.False(emptyVm.HasPackages);
    }

    [Fact]
    public async Task LoadAsync_QuarantinesLockedTruncatedAndNullFieldPackages_KeepsValidPackagesAndUntouchedFiles()
    {
        var ct = TestContext.Current.CancellationToken;
        var dir = Path.Combine(_root, "dirty-packages");
        Directory.CreateDirectory(dir);

        var validPkg = CreatePackage("pkg-valid", "正常剧本");
        WritePackageJson(dir, "01-valid.json", validPkg);

        // Truncated JSON
        var truncatedPath = Path.Combine(dir, "02-truncated.json");
        const string truncatedContent = "{\"SchemaVersion\":1,\"PackageId\":\"broken\"";
        File.WriteAllText(truncatedPath, truncatedContent, Encoding.UTF8);

        // Null Spans / Roles / Phases / Materials / Title / PackageId
        var nullSpansPath = Path.Combine(dir, "03-null-spans.json");
        var nullSpansContent = JsonSerializer.Serialize(validPkg with { PackageId = "pkg-null-spans", Title = "缺Spans" })
            .Replace("\"Spans\":[]", "\"Spans\":null", StringComparison.Ordinal);
        File.WriteAllText(nullSpansPath, nullSpansContent, Encoding.UTF8);

        var nullRolesPath = Path.Combine(dir, "04-null-roles.json");
        var nullRolesContent = JsonSerializer.Serialize(validPkg with { PackageId = "pkg-null-roles", Title = "缺Roles" })
            .Replace("\"Roles\":[{\"RoleId\":\"\\u89D2\\u8272\\u7532\",\"PrivateMaterialRef\":\"r1\",\"SourceSpanIds\":[]}]", "\"Roles\":null", StringComparison.Ordinal);
        File.WriteAllText(nullRolesPath, nullRolesContent, Encoding.UTF8);

        var nullTitlePath = Path.Combine(dir, "05-null-title.json");
        var nullTitleContent = "{\"SchemaVersion\":1,\"PackageId\":\"pkg-null-title\",\"Version\":\"1\",\"Title\":null,\"PlayerCount\":4,\"Spans\":[],\"Roles\":[],\"Phases\":[],\"Materials\":[]}";
        File.WriteAllText(nullTitlePath, nullTitleContent, Encoding.UTF8);

        var nullIdPath = Path.Combine(dir, "06-null-id.json");
        var nullIdContent = "{\"SchemaVersion\":1,\"PackageId\":null,\"Version\":\"1\",\"Title\":\"无ID\",\"PlayerCount\":4,\"Spans\":[],\"Roles\":[],\"Phases\":[],\"Materials\":[]}";
        File.WriteAllText(nullIdPath, nullIdContent, Encoding.UTF8);

        // Locked file (exclusive lock)
        var lockedPath = Path.Combine(dir, "07-locked.json");
        var lockedContent = JsonSerializer.Serialize(validPkg with { PackageId = "pkg-locked", Title = "被锁剧本" });
        File.WriteAllText(lockedPath, lockedContent, Encoding.UTF8);

        // Null Phases
        var nullPhasesPath = Path.Combine(dir, "08-null-phases.json");
        const string nullPhasesContent = "{\"SchemaVersion\":1,\"PackageId\":\"pkg-null-phases\",\"Version\":\"1\",\"Title\":\"缺阶段\",\"PlayerCount\":4,\"Spans\":[],\"Roles\":[],\"Phases\":null,\"Materials\":[]}";
        File.WriteAllText(nullPhasesPath, nullPhasesContent, Encoding.UTF8);

        var vm = new LibraryViewModel(dir);
        await using (new FileStream(lockedPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            await vm.LoadAsync(ct);
        }

        // Valid package loaded normally
        var loaded = Assert.Single(vm.Packages);
        Assert.Equal("pkg-valid", loaded.PackageId);
        Assert.True(vm.HasPackages);

        // All 7 dirty packages quarantined in memory with redacted reasons (no raw local paths)
        Assert.Equal(7, vm.QuarantinedCount);
        Assert.Contains("已隔离 7 个", vm.Status, StringComparison.Ordinal);
        Assert.DoesNotContain(_root, vm.Status, StringComparison.OrdinalIgnoreCase);
        Assert.All(vm.QuarantinedPackages, entry =>
        {
            Assert.DoesNotContain(Path.DirectorySeparatorChar, entry.FileName);
            Assert.DoesNotContain(_root, entry.PublicReason, StringComparison.OrdinalIgnoreCase);
            Assert.False(string.IsNullOrWhiteSpace(entry.ReasonCode));
            Assert.False(string.IsNullOrWhiteSpace(entry.PublicReason));
        });

        // Original dirty files remain untouched on disk
        Assert.True(File.Exists(truncatedPath));
        Assert.Equal(truncatedContent, File.ReadAllText(truncatedPath, Encoding.UTF8));
        Assert.True(File.Exists(nullSpansPath));
        Assert.Equal(nullSpansContent, File.ReadAllText(nullSpansPath, Encoding.UTF8));
        Assert.True(File.Exists(lockedPath));
        Assert.Equal(lockedContent, File.ReadAllText(lockedPath, Encoding.UTF8));
    }

    [Fact]
    public async Task LibraryList_OnlyReportsBrokenPackages_NotCompanionFilesOrOlderVersions()
    {
        var ct = TestContext.Current.CancellationToken;
        var dir = Path.Combine(_root, "companions");
        Directory.CreateDirectory(dir);
        WritePackageJson(dir, "pkg-a-1.json", CreatePackage("pkg-a", "同一本"));
        WritePackageJson(dir, "pkg-b-2.json", CreatePackage("pkg-b", "同一本") with { Version = "2" });
        foreach (var companion in new[] { "pkg-a-1.flow.json", "pkg-a.tablet.json", "pkg-a.tablet.private.json", "pkg-a-1.json.clue-groups.json", "pkg-a-1.json.stop-points.json" })
        {
            File.WriteAllText(Path.Combine(dir, companion), "{}", Encoding.UTF8);
        }
        File.WriteAllText(Path.Combine(dir, "broken.json"), "{", Encoding.UTF8);

        var vm = new LibraryViewModel(dir);
        await vm.LoadAsync(ct);
        var epoch = Guid.NewGuid();
        var endpoint = new PcLibraryEndpoint(epoch, () => vm.Packages.ToArray(), quarantinedLookup: () => vm.QuarantinedPackages);
        var reply = endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1, JsonSerializer.Serialize(new
        {
            version = 1, requestId = Guid.NewGuid(), epoch, revision = 1, command = "library.list", payload = new { },
        }));

        using var doc = JsonDocument.Parse(reply!);
        Assert.Equal(1, doc.RootElement.GetProperty("data").GetArrayLength());
        var broken = Assert.Single(doc.RootElement.GetProperty("quarantinedPackages").EnumerateArray());
        Assert.Equal("broken.json", broken.GetProperty("fileName").GetString());
        Assert.Equal(1, doc.RootElement.GetProperty("quarantinedCount").GetInt32());
    }

    [Fact]
    public async Task LoadAsync_FiftyPlusPackagesWithBrokenAssets_PrecomputesReadinessAndCachesTabletCatalog()
    {
        var ct = TestContext.Current.CancellationToken;
        var dir = Path.Combine(_root, "large-library");
        Directory.CreateDirectory(dir);

        // 55 packages: 45 ready + 10 needs-review with broken phase refs
        for (var i = 0; i < 55; i++)
        {
            var isNeedsReview = i < 10;
            var pkg = CreatePackage(
                $"pkg-{i:D3}",
                $"测试剧本-{i:D3}",
                validation: isNeedsReview ? PackageValidationState.NeedsReview : PackageValidationState.Ready,
                withBrokenPhaseRef: isNeedsReview);
            WritePackageJson(dir, $"pkg-{i:D3}.json", pkg);
        }

        // Also drop 2 dirty files alongside the 55 valid packages
        File.WriteAllText(Path.Combine(dir, "zz-corrupt.json"), "{not-valid-json", Encoding.UTF8);
        File.WriteAllText(Path.Combine(dir, "zz-null-materials.json"),
            "{\"SchemaVersion\":1,\"PackageId\":\"bad\",\"Version\":\"1\",\"Title\":\"缺材料\",\"PlayerCount\":4,\"Spans\":[],\"Roles\":[],\"Phases\":[],\"Materials\":null}",
            Encoding.UTF8);

        var vm = new LibraryViewModel(dir);
        await vm.LoadAsync(ct);

        Assert.Equal(55, vm.Packages.Count);
        Assert.Equal(2, vm.QuarantinedCount);
        Assert.All(vm.Packages, row => Assert.True(row.HasValidPrecomputedReadiness));

        // Repeated PcLibraryEndpoint library.list calls must execute ZERO PackageLinter.Lint calls
        var lintCount = 0;
        LibraryPreviewProjection.OnLintInvokedForTest.Value = () => Interlocked.Increment(ref lintCount);
        try
        {
            var epoch = Guid.NewGuid();
            var endpoint = new PcLibraryEndpoint(epoch, () => vm.Packages.ToArray());
            for (var call = 0; call < 3; call++)
            {
                var req = JsonSerializer.Serialize(new
                {
                    version = 1,
                    requestId = Guid.NewGuid(),
                    epoch,
                    revision = call + 1,
                    command = "library.list",
                    payload = new { },
                });
                var reply = endpoint.Handle(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, call + 1, req);
                Assert.NotNull(reply);
                using var doc = JsonDocument.Parse(reply!);
                Assert.Equal(55, doc.RootElement.GetProperty("data").GetArrayLength());
            }
            Assert.Equal(0, lintCount);
        }
        finally
        {
            LibraryPreviewProjection.OnLintInvokedForTest.Value = null;
        }

        // TabletAdministrationBridge caches all 45 ready projections across repeated calls and invalidates on reload
        using var sta = StaDispatcherHost.Start(ct);
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        var session = sta.Invoke(() => new SessionViewModel(new CommandDispatcher(store)));
        var projectCalls = 0;
        var bridge = new TabletAdministrationBridge(vm, session, sta.Dispatcher, _ => Task.CompletedTask, _ => Task.CompletedTask)
        {
            ProjectTabletOption = row =>
            {
                Interlocked.Increment(ref projectCalls);
                return LibraryPreviewProjection.CreateTabletOption(row);
            },
        };

        var first = await bridge.PackagesAsync(ct);
        Assert.Equal(45, first.Count);
        Assert.Equal(45, Volatile.Read(ref projectCalls));

        // Second call is a 100% cache hit -> zero additional ProjectTabletOption calls
        var second = await bridge.PackagesAsync(ct);
        Assert.Equal(45, second.Count);
        Assert.Equal(45, Volatile.Read(ref projectCalls));

        // Reloading LibraryViewModel invalidates the bridge cache automatically
        await await sta.Dispatcher.InvokeAsync(() => vm.LoadAsync(ct));
        Assert.Equal(0, bridge.CachedOptionCount);

        var third = await bridge.PackagesAsync(ct);
        Assert.Equal(45, third.Count);
        Assert.Equal(90, Volatile.Read(ref projectCalls));
    }

    [Fact]
    public void PcStaticAsset_ReadAsset_Returns200ForValid_404ForMissing_503ForLockedWithNoStore()
    {
        var assetsRoot = Path.Combine(_root, "pc-ui");
        Directory.CreateDirectory(assetsRoot);
        var indexPath = Path.Combine(assetsRoot, "index.html");
        File.WriteAllText(indexPath, "<html>ok</html>", Encoding.UTF8);

        var asset = PcStaticAsset.Resolve(assetsRoot, "/index.html");
        Assert.NotNull(asset);

        // 200 OK
        var ok = PcStaticAsset.ReadAsset(asset!);
        Assert.Equal(200, ok.StatusCode);
        Assert.NotNull(ok.Body);
        Assert.Contains("text/html", ok.Headers, StringComparison.Ordinal);

        // 404 Not Found with Cache-Control: no-store when deleted after Resolve
        File.Delete(indexPath);
        var missing = PcStaticAsset.ReadAsset(asset!);
        Assert.Equal(404, missing.StatusCode);
        Assert.Null(missing.Body);
        Assert.Contains("Cache-Control: no-store", missing.Headers, StringComparison.Ordinal);

        // 503 Service Unavailable with Cache-Control: no-store when locked / unreadable
        var locked = PcStaticAsset.ReadAsset(asset!, _ => throw new IOException("locked"));
        Assert.Equal(503, locked.StatusCode);
        Assert.Null(locked.Body);
        Assert.Contains("Cache-Control: no-store", locked.Headers, StringComparison.Ordinal);

        var denied = PcStaticAsset.ReadAsset(asset!, _ => throw new UnauthorizedAccessException("denied"));
        Assert.Equal(503, denied.StatusCode);
        Assert.Null(denied.Body);
        Assert.Contains("Cache-Control: no-store", denied.Headers, StringComparison.Ordinal);

        var security = PcStaticAsset.ReadAsset(asset!, _ => throw new SecurityException("restricted"));
        Assert.Equal(503, security.StatusCode);
        Assert.Null(security.Body);
        Assert.Contains("Cache-Control: no-store", security.Headers, StringComparison.Ordinal);
    }

    [Fact]
    public async Task LoadAsync_WhenCoverLoaderThrows_DegradesArtworkToNullWithoutQuarantiningValidPackage()
    {
        var ct = TestContext.Current.CancellationToken;
        var dir = Path.Combine(_root, "bad-cover-library");
        Directory.CreateDirectory(dir);

        WritePackageJson(dir, "01-io-cover.json", CreatePackage("pkg-io-cover", "坏封面剧本-IO"));
        WritePackageJson(dir, "02-corrupt-cover.json", CreatePackage("pkg-corrupt-cover", "坏封面剧本-格式"));
        WritePackageJson(dir, "03-denied-cover.json", CreatePackage("pkg-denied-cover", "坏封面剧本-权限"));

        var vm = new LibraryViewModel(dir)
        {
            CoverLoader = (_, pkg) => pkg.PackageId switch
            {
                "pkg-io-cover" => throw new IOException($"locked cover under {_root}"),
                "pkg-corrupt-cover" => throw new InvalidDataException("corrupt image header"),
                _ => throw new UnauthorizedAccessException($"denied cover under {_root}"),
            },
        };

        await vm.LoadAsync(ct);

        Assert.Equal(3, vm.Packages.Count);
        Assert.Equal(0, vm.QuarantinedCount);
        Assert.True(vm.HasPackages);
        Assert.DoesNotContain(_root, vm.Status, StringComparison.OrdinalIgnoreCase);
        Assert.All(vm.Packages, row =>
        {
            Assert.Null(row.Artwork);
            Assert.Null(row.ApprovedCover);
            Assert.True(row.HasValidPrecomputedReadiness);
        });
    }

    [Fact]
    public async Task TabletAdministrationBridge_InvalidatesCacheOnReplacePackageRowAndReplaceCover_AndBlocksStaleWriteBack()
    {
        var ct = TestContext.Current.CancellationToken;
        var dir = Path.Combine(_root, "replace-invalidate-library");
        Directory.CreateDirectory(dir);

        var pkg = CreatePackage("pkg-edit", "可编辑剧本");
        WritePackageJson(dir, "01-edit.json", pkg);

        var vm = new LibraryViewModel(dir);
        await vm.LoadAsync(ct);

        using var sta = StaDispatcherHost.Start(ct);
        using var store = new SessionStore(Path.Combine(_root, "sessions-replace.db"));
        var session = sta.Invoke(() => new SessionViewModel(new CommandDispatcher(store)));
        var projectCalls = 0;
        var enterFirstProjection = new ManualResetEventSlim(false);
        var releaseFirstProjection = new ManualResetEventSlim(false);
        var pauseNextProjection = 0;

        var bridge = new TabletAdministrationBridge(vm, session, sta.Dispatcher, _ => Task.CompletedTask, _ => Task.CompletedTask)
        {
            ProjectTabletOption = row =>
            {
                Interlocked.Increment(ref projectCalls);
                if (Interlocked.Exchange(ref pauseNextProjection, 0) == 1)
                {
                    enterFirstProjection.Set();
                    releaseFirstProjection.Wait(ct);
                }
                return LibraryPreviewProjection.CreateTabletOption(row);
            },
        };

        // Initial projection populates cache
        var initial = await bridge.PackagesAsync(ct);
        var initialOption = Assert.Single(initial);
        Assert.Equal(1, Volatile.Read(ref projectCalls));
        Assert.Equal(1, bridge.CachedOptionCount);
        Assert.Null(initialOption.PublicCoverBinding);

        // ReplacePackageRow invalidates cache and forces fresh projection
        var updatedPkg = pkg with
        {
            PublicSynopsis = new PublicSynopsis { Text = "更新后的公开简介", Status = PublicIntroStatus.Confirmed },
        };
        await sta.Dispatcher.InvokeAsync(() => vm.ReplacePackageRow(vm.Packages[0] with { Package = updatedPkg }));
        Assert.Equal(0, bridge.CachedOptionCount);

        var afterEdit = await bridge.PackagesAsync(ct);
        var editedOption = Assert.Single(afterEdit);
        Assert.Equal(2, Volatile.Read(ref projectCalls));
        Assert.Equal("更新后的公开简介", editedOption.Synopsis);
        Assert.Equal(1, bridge.CachedOptionCount);

        // ReplaceCover invalidates cache and produces updated PublicCoverBinding
        var cover = new PublicCover(
            updatedPkg.PackageId,
            updatedPkg.Version,
            updatedPkg.Identity,
            TinyPngBytes(),
            "/public-cover/test.png",
            palette: null,
            stillCurrent: () => true);
        await sta.Dispatcher.InvokeAsync(() => vm.ReplaceCover(vm.Packages[0] with { Artwork = cover }));
        Assert.Equal(0, bridge.CachedOptionCount);

        var afterCover = await bridge.PackagesAsync(ct);
        var coveredOption = Assert.Single(afterCover);
        Assert.Equal(3, Volatile.Read(ref projectCalls));
        Assert.Equal(TabletAdministrationBridge.CoverBinding(updatedPkg, cover.Hash), coveredOption.PublicCoverBinding);

        // Concurrent invalidation race: invalidate while PackagesAsync is mid-projection -> stale task must not write back
        await sta.Dispatcher.InvokeAsync(() => vm.ReplaceCover(vm.Packages[0] with { Artwork = null }));
        Assert.Equal(0, bridge.CachedOptionCount);

        Volatile.Write(ref pauseNextProjection, 1);
        var inFlight = bridge.PackagesAsync(ct);
        Assert.True(enterFirstProjection.Wait(TimeSpan.FromSeconds(5), ct));

        // While inFlight is paused, ReplaceCover bumps cache generation and clears cache
        await sta.Dispatcher.InvokeAsync(() => vm.ReplaceCover(vm.Packages[0] with { Artwork = cover }));
        releaseFirstProjection.Set();
        await inFlight;

        // Stale in-flight projection must NOT have polluted _optionCache
        Assert.Equal(0, bridge.CachedOptionCount);

        var afterRace = await bridge.PackagesAsync(ct);
        var freshOption = Assert.Single(afterRace);
        Assert.Equal(TabletAdministrationBridge.CoverBinding(updatedPkg, cover.Hash), freshOption.PublicCoverBinding);
        Assert.Equal(1, bridge.CachedOptionCount);
    }
}
