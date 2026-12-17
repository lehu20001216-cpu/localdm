using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class ZeroSpoilerVisibilityBoundaryTests
{
    private static string TempDir()
    {
        var path = Path.Combine(Path.GetTempPath(), "localdm-zero-spoiler-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path);
        return path;
    }

    private static string Sha256Hex(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    [Fact]
    public void PublicVisibilityPolicy_enforces_synopsis_and_role_intro_gates()
    {
        Assert.False(PublicVisibilityPolicy.IsSynopsisPublic(null));
        Assert.False(PublicVisibilityPolicy.IsSynopsisPublic(new PublicSynopsis { Text = "未确认简介", Status = PublicIntroStatus.PendingReview }));
        Assert.False(PublicVisibilityPolicy.IsSynopsisPublic(new PublicSynopsis { Text = "   ", Status = PublicIntroStatus.Confirmed }));
        Assert.True(PublicVisibilityPolicy.IsSynopsisPublic(new PublicSynopsis { Text = "  已确认简介  ", Status = PublicIntroStatus.Confirmed }));
        Assert.Equal("已确认简介", PublicVisibilityPolicy.PublicSynopsisText(new PublicSynopsis { Text = "  已确认简介  ", Status = PublicIntroStatus.Confirmed }));
        Assert.Null(PublicVisibilityPolicy.PublicSynopsisText(new PublicSynopsis { Text = "未确认简介", Status = PublicIntroStatus.PendingReview }));

        Assert.False(PublicVisibilityPolicy.IsRoleIntroPublic(null));
        Assert.False(PublicVisibilityPolicy.IsRoleIntroPublic(new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = false,
            Status = PublicIntroStatus.Confirmed,
            Description = "未批准介绍",
        }));
        Assert.False(PublicVisibilityPolicy.IsRoleIntroPublic(new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = PublicIntroStatus.PendingReview,
            Description = "待审核介绍",
        }));
        Assert.True(PublicVisibilityPolicy.IsRoleIntroPublic(new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = PublicIntroStatus.Confirmed,
            Description = "已确认介绍",
        }));
        // Legacy packages with ApprovedForSelection=true and null Status remain public
        Assert.True(PublicVisibilityPolicy.IsRoleIntroPublic(new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = null,
            Description = "旧包已批准介绍",
        }));
        Assert.Null(PublicVisibilityPolicy.PublicRoleDescription(new TabletPublicRoleIntroduction
        {
            ApprovedForSelection = true,
            Status = PublicIntroStatus.PendingReview,
            Description = "待审核介绍",
        }));
    }

    [Fact]
    public async Task PackageTabletContent_hides_unconfirmed_synopsis_and_unapproved_or_pending_role_intros_while_keeping_cards_open()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var imgBytes = "fake-png-role-portrait"u8.ToArray();
            var imgHash = Sha256Hex(imgBytes);
            var fingerprint = new string('a', 64);
            var assetRoot = Path.Combine(root, "assets", fingerprint);
            Directory.CreateDirectory(assetRoot);
            await File.WriteAllBytesAsync(Path.Combine(assetRoot, "portrait.png"), imgBytes, ct);

            var manifest = TabletManifest.Empty with
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = fingerprint,
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    ["img-1"] = new()
                    {
                        AssetId = "img-1",
                        Kind = TabletAssetKind.PublicRoleIntroduction,
                        SourceFileId = "src-1",
                        SourcePageNumber = 1,
                        RelativePath = "portrait.png",
                        ContentHash = imgHash,
                    },
                },
                PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
                {
                    ["r-unapproved"] = new()
                    {
                        ApprovedForSelection = false,
                        Status = PublicIntroStatus.Confirmed,
                        Description = "SECRET_UNAPPROVED_DESC",
                        ImageAssetId = "img-1",
                    },
                    ["r-pending"] = new()
                    {
                        ApprovedForSelection = true,
                        Status = PublicIntroStatus.PendingReview,
                        Description = "SECRET_PENDING_DESC",
                        ImageAssetId = "img-1",
                    },
                    ["r-approved"] = new()
                    {
                        ApprovedForSelection = true,
                        Status = PublicIntroStatus.Confirmed,
                        Description = "PUBLIC_APPROVED_DESC",
                        ImageAssetId = "img-1",
                    },
                },
            };

            var pkg = new ScriptPackage
            {
                SchemaVersion = 1,
                PackageId = "pkg-vis-1",
                Version = "1",
                Title = "可见性边界本",
                PlayerCount = 3,
                ManifestHash = "hash-vis-1",
                SourceFiles = [],
                Spans = [],
                Segments = [],
                Materials = [],
                Roles =
                [
                    new RoleIndex { RoleId = "r-unapproved", PrivateMaterialRef = "p1", SourceSpanIds = [] },
                    new RoleIndex { RoleId = "r-pending", PrivateMaterialRef = "p2", SourceSpanIds = [] },
                    new RoleIndex { RoleId = "r-approved", PrivateMaterialRef = "p3", SourceSpanIds = [] },
                ],
                Phases = [],
                Truth = new TruthSection { PrivateText = "", RevealedSegmentIds = [], IsConfirmedByHuman = false },
                Validation = PackageValidationState.Ready,
                PublicSynopsis = new PublicSynopsis { Text = "SECRET_UNCONFIRMED_SYNOPSIS", Status = PublicIntroStatus.PendingReview },
                Tablet = manifest,
            };

            var content = new PackageTabletContent(pkg, assetRoot);

            // Unconfirmed synopsis must be hidden
            Assert.Null(content.PublicSynopsis);
            // Unapproved & PendingReview roles must hide both description and image
            var unapproved = content.Roles.Single(r => r.RoleId == "r-unapproved");
            Assert.Null(unapproved.PublicDescription);
            Assert.Null(unapproved.PublicImageUrl);
            Assert.False(content.TryGetPublicRoleImage("r-unapproved", out _, out _));

            var pending = content.Roles.Single(r => r.RoleId == "r-pending");
            Assert.Null(pending.PublicDescription);
            Assert.Null(pending.PublicImageUrl);
            Assert.False(content.TryGetPublicRoleImage("r-pending", out _, out _));

            // Approved + Confirmed role must be visible
            var approved = content.Roles.Single(r => r.RoleId == "r-approved");
            Assert.Equal("PUBLIC_APPROVED_DESC", approved.PublicDescription);
            Assert.NotNull(approved.PublicImageUrl);
            Assert.True(content.TryGetPublicRoleImage("r-approved", out var loadedImg, out _));
            Assert.Equal(imgBytes, loadedImg);

            // Guardrail: RequiresCardGrant MUST remain false
            Assert.False(content.RequiresCardGrant("any-card"));

            // Confirmed synopsis appears normally
            var confirmedPkg = pkg with
            {
                PublicSynopsis = new PublicSynopsis { Text = "  CONFIRMED_SYNOPSIS  ", Status = PublicIntroStatus.Confirmed },
            };
            var confirmedContent = new PackageTabletContent(confirmedPkg, assetRoot);
            Assert.Equal("CONFIRMED_SYNOPSIS", confirmedContent.PublicSynopsis);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Truth_source_endpoint_denies_when_session_resets_during_async_image_load()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var truthBytes = "SECRET_TRUTH_PAGE_IMAGE_BYTES"u8.ToArray();
            var handbookBytes = "PUBLIC_HANDBOOK_PAGE_BYTES"u8.ToArray();
            var roleBytes = "ROLE_PAGE_1_BYTES"u8.ToArray();
            var fingerprint = new string('b', 64);
            var assetRoot = Path.Combine(root, "assets", fingerprint);
            Directory.CreateDirectory(assetRoot);
            await File.WriteAllBytesAsync(Path.Combine(assetRoot, "truth1.png"), truthBytes, ct);
            await File.WriteAllBytesAsync(Path.Combine(assetRoot, "hb1.png"), handbookBytes, ct);
            await File.WriteAllBytesAsync(Path.Combine(assetRoot, "r1p1.png"), roleBytes, ct);

            var manifest = TabletManifest.Empty with
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = fingerprint,
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    ["hb-1"] = new() { AssetId = "hb-1", Kind = TabletAssetKind.HandbookPage, SourceFileId = "src-hb", SourcePageNumber = 1, RelativePath = "hb1.png", ContentHash = Sha256Hex(handbookBytes) },
                    ["truth-1"] = new() { AssetId = "truth-1", Kind = TabletAssetKind.TruthPage, SourceFileId = "src-truth", SourcePageNumber = 1, RelativePath = "truth1.png", ContentHash = Sha256Hex(truthBytes) },
                },
                PublicHandbookPageAssetIds = ["hb-1"],
                TruthPageAssetIds = ["truth-1"],
            };

            var pkg = new ScriptPackage
            {
                SchemaVersion = 1,
                PackageId = "pkg-race-1",
                Version = "1",
                Title = "竞态边界本",
                PlayerCount = 2,
                ManifestHash = "hash-race-1",
                SourceFiles = [],
                Spans = [],
                Segments = [],
                Materials = [],
                Roles = [new RoleIndex { RoleId = "r1", PrivateMaterialRef = "r1.pdf", SourceSpanIds = [] }],
                Phases = [],
                Truth = new TruthSection { PrivateText = "", RevealedSegmentIds = [], IsConfirmedByHuman = false },
                Validation = PackageValidationState.Ready,
                Tablet = manifest,
            };

            var inner = new PackageTabletContent(pkg, assetRoot);
            var loadEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var releaseLoad = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var racingContent = new BlockingTruthPageContent(inner, loadEntered, releaseLoad);

            var feed = new RaceFeedSource(new Session
            {
                SessionId = "sess-race-1",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = "p1",
                ReleasedMaterialIds = [],
                State = SessionState.Revealed,
                Revision = 2,
            });

            var app = TabletWebHost.Create(racingContent, feed, ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "racedevice0123456789");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

                // Start GET /tablet/truth/source/1 while Revealed
                var requestTask = client.GetAsync("/tablet/truth/source/1", ct);
                await loadEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

                // While image bytes are being loaded, reset session back to Playing (un-revealed)
                feed.CurrentSession = feed.CurrentSession with { State = SessionState.Playing, Revision = 3 };
                releaseLoad.TrySetResult();

                var response = await requestTask.WaitAsync(TimeSpan.FromSeconds(5), ct);
                Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
                var body = await response.Content.ReadAsByteArrayAsync(ct);
                Assert.Empty(body);
            }
            finally
            {
                releaseLoad.TrySetResult();
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class RaceFeedSource(Session initial) : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public Session CurrentSession { get; set; } = initial;

        public Task<PublicFeedSnapshot> ReadAsync(long afterSequence, CancellationToken ct) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = CurrentSession.SessionId, Messages = [], NextSequence = 0 });

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken ct) =>
            Task.FromResult(action(CurrentSession.SessionId));

        public Task<T> InvokeWithLiveSessionAsync<T>(Func<string, bool, T> action, CancellationToken ct) =>
            Task.FromResult(action(CurrentSession.SessionId, TruthAccess.IsUnlocked(CurrentSession)));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (null, CurrentSession);
    }

    private sealed class BlockingTruthPageContent(
        ITabletContent inner,
        TaskCompletionSource loadEntered,
        TaskCompletionSource releaseLoad) : ITabletContent
    {
        public string StoryTitle => inner.StoryTitle;
        public string? StoryId => inner.StoryId;
        public string? GameId => inner.GameId;
        public string? PublicSynopsis => inner.PublicSynopsis;
        public IReadOnlyList<TabletRole> Roles => inner.Roles;
        public IReadOnlyList<TabletCatalogItem> Cards => inner.Cards;
        public bool RequiresCardGrant(string cardId) => inner.RequiresCardGrant(cardId);
        public string? GetCardRecipientRoleId(string cardId) => inner.GetCardRecipientRoleId(cardId);
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => inner.RoleBooks;
        public int HandbookPageCount => inner.HandbookPageCount;
        public int PublicHandbookPageCount => inner.PublicHandbookPageCount;
        public int TruthPageCount => inner.TruthPageCount;
        public string? TabletSizedCacheDirectory => inner.TabletSizedCacheDirectory;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure) =>
            inner.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
        public bool TryGetCardContentHash(string cardId, TabletCardSide side, out string contentHash) =>
            inner.TryGetCardContentHash(cardId, side, out contentHash);
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType) =>
            inner.TryGetRoleSourcePage(roleId, pageNumber, out bytes, out contentType);
        public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType) =>
            inner.TryGetHandbookPage(pageNumber, out bytes, out contentType);
        public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType)
        {
            loadEntered.TrySetResult();
            releaseLoad.Task.GetAwaiter().GetResult();
            return inner.TryGetTruthPage(pageNumber, out bytes, out contentType);
        }
        public bool TryGetVerifiedHandbookPageHash(int pageNumber, out string contentHash) =>
            inner.TryGetVerifiedHandbookPageHash(pageNumber, out contentHash);
        public bool TryGetVerifiedTruthPageHash(int pageNumber, out string contentHash) =>
            inner.TryGetVerifiedTruthPageHash(pageNumber, out contentHash);
        public IReadOnlyList<TabletReaderManifestItem> GetReaderManifestItems(string roleId, int? maxRoleSourcePage = null, bool includeRoleTruthPages = false) =>
            inner.GetReaderManifestItems(roleId, maxRoleSourcePage, includeRoleTruthPages);
    }
}
