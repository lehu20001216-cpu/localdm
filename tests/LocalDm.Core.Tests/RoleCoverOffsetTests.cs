using System.IO;
using System.Security.Cryptography;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class RoleCoverOffsetTests : IDisposable
{
    private const string Role = "role-1";
    private const string Key = "device";
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("role-offset-");

    private ScriptPackage Package(string variant = "")
    {
        var seed = SyntheticPackage.Create();
        var file = seed.SourceFiles[0];
        var assets = new Dictionary<string, TabletAsset>();
        for (var i = 1; i <= 3; i++)
        {
            var id = $"p{i}";
            var bytes = new byte[] { (byte)i };
            File.WriteAllBytes(Path.Combine(_root.FullName, id), bytes);
            assets[id] = new TabletAsset
            {
                AssetId = id,
                RelativePath = id,
                Kind = TabletAssetKind.RolePage,
                SourceFileId = file.FileId,
                SourcePageNumber = i,
                SourceContentHash = file.ContentHash,
                ContentHash = Convert.ToHexStringLower(SHA256.HashData(bytes)),
            };
        }
        var image = assets["p1"] with { AssetId = "cover", Kind = TabletAssetKind.PublicRoleIntroduction };
        assets["cover"] = variant switch
        {
            "file" => image with { SourceFileId = "other" },
            "page" => image with { SourcePageNumber = 3 },
            "source" => image with { SourceContentHash = new string('f', 64) },
            "bytes" => image with { ContentHash = assets["p2"].ContentHash, RelativePath = "p2" },
            "missing" => image with { RelativePath = "absent" },
            "tampered" => image with { RelativePath = "p3" },
            _ => image,
        };
        return seed with
        {
            Roles = [seed.Roles[0] with { SourceSpanIds = variant == "only" ? ["s1"] : ["s1", "s2", "s3"] }],
            Tablet = TabletManifest.Empty with
            {
                Assets = assets,
                PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>
                {
                    [variant == "role" ? "other" : Role] = new()
                    {
                        ApprovedForSelection = variant != "unapproved",
                        Status = variant == "pending" ? PublicIntroStatus.PendingReview : PublicIntroStatus.Confirmed,
                        ImageAssetId = "cover",
                    },
                },
            },
        };
    }

    [Fact]
    public async Task First_body_page_is_a_single_atomic_step_and_cannot_skip_a_body_page()
    {
        var content = new PackageTabletContent(Package(), _root.FullName);
        var state = new TabletSpikeState(content);
        Assert.True(state.TryClaim(Key, Role));
        Assert.Equal(1, content.RoleBooks[Role].CoverPageOffset);
        Assert.Equal(new[] { "p1", "p2", "p3" }, content.RoleBooks[Role].SourcePageAssetIds);
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Rejected, state.PrepareRoleBookPage(Key, Role, 3, out _));
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, state.PrepareRoleBookPage(Key, Role, 2, out var epoch));
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.PersistenceFailed,
            await state.CommitPreparedRoleBookPageAsync(Key, 2, Role, epoch, () => Task.FromResult(false), TestContext.Current.CancellationToken));
        Assert.Equal(0, state.Session(Key).OpenedPages);
        var writes = 0;
        Task<bool> Save() => Task.FromResult(++writes == 1);
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.Committed,
            await state.CommitPreparedRoleBookPageAsync(Key, 2, Role, epoch, Save, TestContext.Current.CancellationToken));
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.RoleChanged,
            await state.CommitPreparedRoleBookPageAsync(Key, 2, Role, epoch, Save, TestContext.Current.CancellationToken));
        Assert.Equal(1, writes);
        Assert.Equal(2, state.Session(Key).OpenedPages);
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, state.PrepareRoleBookPage(Key, Role, 3, out _));
        Assert.True(content.TryGetRoleSourcePage(Role, 2, out var source, out _));
        Assert.Equal(new byte[] { 2 }, source);
    }

    [Theory]
    [InlineData("role")]
    [InlineData("unapproved")]
    [InlineData("pending")]
    [InlineData("file")]
    [InlineData("page")]
    [InlineData("source")]
    [InlineData("bytes")]
    [InlineData("missing")]
    [InlineData("tampered")]
    [InlineData("only")]
    public void No_skip_if_cover_not_proven_or_no_body(string variant)
    {
        var content = new PackageTabletContent(Package(variant), _root.FullName);
        var state = new TabletSpikeState(content);
        Assert.True(state.TryClaim(Key, Role));
        Assert.Equal(0, content.RoleBooks[Role].CoverPageOffset);
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Rejected, state.PrepareRoleBookPage(Key, Role, 2, out _));
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, state.PrepareRoleBookPage(Key, Role, 1, out _));
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(1, 0)]
    [InlineData(2, 1)]
    [InlineData(3, 2)]
    public void Reload_is_idempotent_and_preserves_old_physical_page_keys(int physical, int body)
    {
        var package = Package();
        var save = Saved(physical);
        for (var i = 0; i < 2; i++)
        {
            var state = new TabletSpikeState(new PackageTabletContent(package, _root.FullName));
            Assert.Equal(TabletSpikeState.ClaimResult.Claimed,
                state.TryClaimDetailed(Key, Role, liveId: save.SessionId, savedSession: save));
            Assert.True(state.TryGetRoleBookSnapshot(Key, out _, out _, out var book, out var opened, out _, out _));
            Assert.Equal(physical, opened);
            Assert.Equal(body, Math.Max(0, opened - book.CoverPageOffset));
            Assert.Equal(physical, save.EpistemicLedger.RoleBookProgressByRole[Role]);
            var prompt = HostNarration.BuildAskMessages(package, save, "test", modelId: "test");
            Assert.Contains($"{Role}：{body} 页", prompt[^1].Content, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void Restore_rejects_foreign_or_invalid_save_and_keeps_old_client_sequence()
    {
        var content = new PackageTabletContent(Package(), _root.FullName);
        var save = Saved(2);
        foreach (var other in new[] { save with { SessionId = "old" }, save with { PackageId = "other" },
                     save with { PackageVersion = "2" }, save with { ManifestHash = "changed" }, Saved(4), Saved(-1) })
        {
            var state = new TabletSpikeState(content);
            Assert.Equal(TabletSpikeState.ClaimResult.Claimed,
                state.TryClaimDetailed(Key, Role, liveId: save.SessionId, savedSession: other));
            Assert.Equal(0, state.Session(Key).OpenedPages);
            Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, state.PrepareRoleBookPage(Key, Role, 1, out _));
            Assert.True(state.OpenPage(Key, 1));
            Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, state.PrepareRoleBookPage(Key, Role, 2, out _));
        }
    }

    private static Session Saved(int physical) => SyntheticPackage.NewSession() with
    {
        EpistemicLedger = EpistemicLedger.Empty with
        {
            RoleBookProgressByRole = EpistemicLedger.Empty.RoleBookProgressByRole.SetItem(Role, physical),
        },
    };

    public void Dispose() => _root.Delete(recursive: true);
}
