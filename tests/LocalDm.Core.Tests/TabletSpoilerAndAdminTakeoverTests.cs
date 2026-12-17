using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletSpoilerAndAdminTakeoverTests
{
    private sealed class MutableSessionFeedSource : IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader
    {
        public Session CurrentSession { get; set; }

        public MutableSessionFeedSource(Session initial) => CurrentSession = initial;

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = CurrentSession.SessionId,
                PhaseId = CurrentSession.CurrentPhaseId ?? string.Empty,
                PhaseTitle = "测试环节",
                Messages = [],
                NextSequence = 0,
            });

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(CurrentSession.SessionId));

        public Task<T> InvokeWithLiveSessionAsync<T>(Func<string, bool, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(CurrentSession.SessionId, TruthAccess.IsUnlocked(CurrentSession)));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (null, CurrentSession);
    }

    private sealed class MutableUiSource : ITabletUiSource
    {
        public Func<TabletUiProjection> Factory { get; set; }

        public MutableUiSource(Func<TabletUiProjection> factory) => Factory = factory;

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(Factory() with { HostBusy = hostBusy, HostSpeaking = hostSpeaking });
    }

    private sealed class RecordingFlow : ITabletFlow
    {
        public List<(TabletUiControlKind Kind, TabletActionContext Context, string Actor)> Calls { get; } = [];

        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            Calls.Add((kind, context, actorLabel));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "已执行", 200));
        }
    }

    private sealed class FakeTimeProvider(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now += delta;
    }

    private static (PackageTabletContent Content, string AssetRoot) CreatePackageContent(string root)
    {
        var assetRoot = Path.Combine(root, "assets");
        Directory.CreateDirectory(assetRoot);

        static (string Rel, string Hash) WriteAsset(string dir, string rel, byte[] bytes)
        {
            var full = Path.Combine(dir, rel);
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            File.WriteAllBytes(full, bytes);
            return (rel, Convert.ToHexStringLower(SHA256.HashData(bytes)));
        }

        var (roleP1Rel, roleP1Hash) = WriteAsset(assetRoot, "role/r1-p1.png", "role-page-1-bytes"u8.ToArray());
        var (roleP2Rel, roleP2Hash) = WriteAsset(assetRoot, "role/r1-p2.png", "role-page-2-bytes"u8.ToArray());
        var (hbRel, hbHash) = WriteAsset(assetRoot, "hb/1.png", "handbook-page-1-bytes"u8.ToArray());
        var (truthRel, truthHash) = WriteAsset(assetRoot, "truth/1.png", "truth-page-1-bytes"u8.ToArray());

        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('f', 64),
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
            {
                ["r1-p1"] = new()
                {
                    AssetId = "r1-p1",
                    Kind = TabletAssetKind.RolePage,
                    RelativePath = roleP1Rel,
                    ContentHash = roleP1Hash,
                    SourceFileId = "f-role",
                    SourceContentHash = roleP1Hash,
                    SourcePageNumber = 1,
                    PixelWidth = 10,
                    PixelHeight = 10,
                },
                ["r1-p2"] = new()
                {
                    AssetId = "r1-p2",
                    Kind = TabletAssetKind.RolePage,
                    RelativePath = roleP2Rel,
                    ContentHash = roleP2Hash,
                    SourceFileId = "f-role",
                    SourceContentHash = roleP1Hash,
                    SourcePageNumber = 2,
                    PixelWidth = 10,
                    PixelHeight = 10,
                },
                ["hb-1"] = new()
                {
                    AssetId = "hb-1",
                    Kind = TabletAssetKind.HandbookPage,
                    RelativePath = hbRel,
                    ContentHash = hbHash,
                    SourceFileId = "f-hb",
                    SourceContentHash = hbHash,
                    SourcePageNumber = 1,
                    PixelWidth = 10,
                    PixelHeight = 10,
                },
                ["truth-1"] = new()
                {
                    AssetId = "truth-1",
                    Kind = TabletAssetKind.TruthPage,
                    RelativePath = truthRel,
                    ContentHash = truthHash,
                    SourceFileId = "f-truth",
                    SourceContentHash = truthHash,
                    SourcePageNumber = 1,
                    PixelWidth = 10,
                    PixelHeight = 10,
                },
            },
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal),
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal),
            PublicHandbookPageAssetIds = ["hb-1"],
            TruthPageAssetIds = ["truth-1"],
        };

        var pkg = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-spoiler-test",
            Version = "1.0.0",
            Title = "防剧透测试本",
            PlayerCount = 4,
            ManifestHash = new string('m', 64),
            Roles = [new RoleIndex { RoleId = "r1", PrivateMaterialRef = "r1", SourceSpanIds = ["sp-1", "sp-2"] }],
            SourceFiles =
            [
                new SourceFile
                {
                    FileId = "f-role",
                    PrivatePath = Path.Combine(root, "source", "r1.pdf"),
                    PageCount = 2,
                    ContentHash = roleP1Hash,
                    Origin = SourceOrder.PageOrder,
                    ToolIdentity = "test",
                    ParseState = FileParseState.Complete,
                },
            ],
            Spans =
            [
                new SourceSpan
                {
                    SpanId = "sp-1",
                    FileId = "f-role",
                    PageNumber = 1,
                    BlockNumber = 0,
                    ToolLocator = "p1:b0",
                    OriginalText = "第一幕内容",
                    TextHash = roleP1Hash,
                },
                new SourceSpan
                {
                    SpanId = "sp-2",
                    FileId = "f-role",
                    PageNumber = 2,
                    BlockNumber = 0,
                    ToolLocator = "p2:b0",
                    OriginalText = "第二幕剧透内容",
                    TextHash = roleP2Hash,
                },
            ],
            Segments =
            [
                new CanonicalSegment
                {
                    SegmentId = "seg-1",
                    Visibility = SegmentVisibility.Private,
                    OriginalText = "第一幕内容",
                    SourceSpanIds = ["sp-1"],
                },
                new CanonicalSegment
                {
                    SegmentId = "seg-2",
                    Visibility = SegmentVisibility.Private,
                    OriginalText = "第二幕剧透内容",
                    SourceSpanIds = ["sp-2"],
                },
            ],
            Phases = [],
            Materials = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = string.Empty, IsConfirmedByHuman = true },
            Validation = PackageValidationState.Ready,
            Tablet = manifest,
        };

        return (new PackageTabletContent(pkg, assetRoot), assetRoot);
    }

    private static Session MakeSession(SessionState state, SessionState? resumeState = null) => new()
    {
        SessionId = "sess-spoiler-1",
        PackageId = "pkg-spoiler-test",
        PackageVersion = "1.0.0",
        ManifestHash = new string('m', 64),
        State = state,
        ResumeState = resumeState,
        CurrentPhaseId = "p1",
        Revision = 1,
        ReleasedMaterialIds = [],
    };

    private sealed class RoleBookOverrideContent(
        ITabletContent inner,
        IReadOnlyDictionary<string, RoleBookText> roleBooks) : ITabletContent
    {
        public string StoryTitle => inner.StoryTitle;
        public string? StoryId => inner.StoryId;
        public string? GameId => inner.GameId;
        public string? PublicSynopsis => inner.PublicSynopsis;
        public TabletStoryState StoryState => inner.StoryState;
        public IReadOnlyList<TabletRole> Roles => inner.Roles;
        public IReadOnlyList<TabletCatalogItem> Cards => inner.Cards;
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => roleBooks;
        public int HandbookPageCount => inner.HandbookPageCount;
        public int PublicHandbookPageCount => inner.PublicHandbookPageCount;
        public int TruthPageCount => inner.TruthPageCount;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure) =>
            inner.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType) =>
            inner.TryGetRoleSourcePage(roleId, pageNumber, out bytes, out contentType);
        public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType) =>
            inner.TryGetHandbookPage(pageNumber, out bytes, out contentType);
        public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType) =>
            inner.TryGetTruthPage(pageNumber, out bytes, out contentType);
        public IReadOnlyList<TabletReaderManifestItem> GetReaderManifestItems(
            string roleId,
            int? maxRoleSourcePage = null,
            bool includeRoleTruthPages = false)
        {
            var items = inner.GetReaderManifestItems(roleId, maxRoleSourcePage, includeRoleTruthPages);
            if (includeRoleTruthPages
                || !roleBooks.TryGetValue(roleId, out var book)
                || book.TruthSourcePages.Count == 0)
            {
                return items;
            }

            var hidden = book.TruthSourcePages.Select(p => $"/tablet/role/source/{p}").ToHashSet(StringComparer.Ordinal);
            return items.Where(i => !hidden.Contains(i.Path)).ToArray();
        }
    }

    [Fact]
    public async Task V1_standalone_truth_is_always_accessible_while_V3_rolebook_truth_pages_require_reveal()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-spoiler-truth-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (baseContent, _) = CreatePackageContent(root);
            var roleBookWithTruthPage = baseContent.RoleBooks["r1"] with { TruthSourcePages = [2] };
            var content = new RoleBookOverrideContent(
                baseContent,
                new Dictionary<string, RoleBookText>(StringComparer.Ordinal) { ["r1"] = roleBookWithTruthPage });
            var feed = new MutableSessionFeedSource(MakeSession(SessionState.Playing));
            var ui = new MutableUiSource(() => new TabletUiProjection
            {
                SessionId = feed.CurrentSession.SessionId,
                Title = "防剧透测试本",
                State = feed.CurrentSession.State.ToString(),
                PhaseId = "p1",
                PhaseIndex = 0,
                PhaseCount = 1,
                PhaseTitle = "讨论环节",
                Revision = 1,
                ControlsNote = "",
                ReleasedMaterialCount = 0,
                ReviewUnlocked = TruthAccess.IsUnlocked(feed.CurrentSession),
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
                Phases = [],
                Controls = [],
            });

            var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], root, ui: ui);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "spoilerdev0123456789");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);

                // V1/Zero-spoiler: Standalone handbook is accessible before reveal; standalone truth is fail-closed until reveal.
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/truth/source/1", ct)).StatusCode);

                using (var bookDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct)))
                {
                    Assert.False(bookDoc.RootElement.GetProperty("truthUnlocked").GetBoolean());
                    Assert.Equal(0, bookDoc.RootElement.GetProperty("truthPageCount").GetInt32());
                    // V3: Role-book page 2 marked as truth is hidden from role/book before reveal.
                    var chapterIds = bookDoc.RootElement.GetProperty("chapters").EnumerateArray()
                        .Select(c => c.GetProperty("chapterId").GetString()!)
                        .ToArray();
                    Assert.Contains("r1-chapter-1", chapterIds);
                    Assert.DoesNotContain("r1-chapter-2", chapterIds);
                }

                using (var uiDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/ui", ct)))
                {
                    Assert.False(uiDoc.RootElement.GetProperty("reviewUnlocked").GetBoolean());
                    Assert.Equal(0, uiDoc.RootElement.GetProperty("reviewPageCount").GetInt32());
                }

                // V3: Role-book page 2 marked as truth returns 403 before reveal even when openedPages == 2.
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var manifestDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = manifestDoc.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/handbook/source/1", paths);
                    Assert.DoesNotContain("/tablet/truth/source/1", paths);
                    Assert.Contains("/tablet/role/source/1", paths);
                    Assert.DoesNotContain("/tablet/role/source/2", paths);
                }

                // Transition to Revealed: standalone truth & V3 role-book truth page 2 are now allowed (200) and included in manifest, ui & book.
                feed.CurrentSession = MakeSession(SessionState.Revealed);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/truth/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var uiDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/ui", ct)))
                {
                    Assert.True(uiDoc.RootElement.GetProperty("reviewUnlocked").GetBoolean());
                    Assert.Equal(1, uiDoc.RootElement.GetProperty("reviewPageCount").GetInt32());
                }

                using (var bookDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct)))
                {
                    Assert.True(bookDoc.RootElement.GetProperty("truthUnlocked").GetBoolean());
                    Assert.Equal(1, bookDoc.RootElement.GetProperty("truthPageCount").GetInt32());
                    var chapterIds = bookDoc.RootElement.GetProperty("chapters").EnumerateArray()
                        .Select(c => c.GetProperty("chapterId").GetString()!)
                        .ToArray();
                    Assert.Contains("r1-chapter-2", chapterIds);
                }

                using (var manifestDoc = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = manifestDoc.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/role/source/2", paths);
                }

                // Completed state also allows V3 role-book truth page.
                feed.CurrentSession = MakeSession(SessionState.Completed);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                // Paused while Playing keeps V3 role-book truth page locked (403); Paused while Revealed stays unlocked (200).
                feed.CurrentSession = MakeSession(SessionState.Paused, resumeState: SessionState.Playing);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                feed.CurrentSession = MakeSession(SessionState.Paused, resumeState: SessionState.Revealed);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Unsealed_role_pages_return_403_on_source_and_omitted_from_manifest_while_R2_export_allows_all_pages()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-spoiler-role-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (content, _) = CreatePackageContent(root);
            var feed = new MutableSessionFeedSource(MakeSession(SessionState.Playing));
            var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "rolepage0123456789ab");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

                const string baseQuery = "sessionId=sess-spoiler-1&generation=0&roleId=r1";
                using var meta = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/export?" + baseQuery, ct));
                Assert.Equal(2, meta.RootElement.GetProperty("pageCount").GetInt32());
                Assert.Equal(2, meta.RootElement.GetProperty("roleVersions").GetArrayLength());
                var fullQuery = baseQuery +
                    $"&claimEpoch={meta.RootElement.GetProperty("claimEpoch").GetInt64()}" +
                    $"&transitionEpoch={meta.RootElement.GetProperty("transitionEpoch").GetInt64()}" +
                    $"&instanceId={meta.RootElement.GetProperty("instanceId").GetString()}";

                // OpenedPages == 0 -> /source returns 403 and /manifest omits role pages,
                // while R2 /export allows exporting ALL pages (including unsealed).
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/export/1?" + fullQuery, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/export/2?" + fullQuery, ct)).StatusCode);

                using (var m0 = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = m0.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.DoesNotContain(paths, p => p.StartsWith("/tablet/role/source/", StringComparison.Ordinal));
                    Assert.Contains("/tablet/handbook/source/1", paths);
                    Assert.DoesNotContain("/tablet/truth/source/1", paths);
                }

                // Open page 1 -> page 1 returns 200 and appears in manifest; page 2 still 403 and omitted.
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var m1 = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = m1.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/role/source/1", paths);
                    Assert.DoesNotContain("/tablet/role/source/2", paths);
                }

                // Open page 2 -> page 2 now returns 200 and appears in manifest.
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var m2 = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = m2.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/role/source/1", paths);
                    Assert.Contains("/tablet/role/source/2", paths);
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task R6_cover_page_is_accessible_and_in_manifest_when_openedPages_is_zero()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-r6-cover-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (baseContent, _) = CreatePackageContent(root);
            var coverBook = baseContent.RoleBooks["r1"] with { CoverPageOffset = 1 };
            var content = new RoleBookOverrideContent(
                baseContent,
                new Dictionary<string, RoleBookText>(StringComparer.Ordinal) { ["r1"] = coverBook });
            var feed = new MutableSessionFeedSource(MakeSession(SessionState.Playing));
            var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "coverdev0123456789ab");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

                // R6: CoverPageOffset == 1 and openedPages == 0 -> page 1 (cover) is 200 OK, page 2 (body) is 403.
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var m0 = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = m0.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/role/source/1", paths);
                    Assert.DoesNotContain("/tablet/role/source/2", paths);
                }

                // Unsealing body page 1 (physical page 2) unlocks page 2 on both source and manifest.
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                using (var m2 = JsonDocument.Parse(await client.GetStringAsync("/tablet/reader/manifest", ct)))
                {
                    var paths = m2.RootElement.GetProperty("items").EnumerateArray()
                        .Select(i => i.GetProperty("path").GetString()!)
                        .ToArray();
                    Assert.Contains("/tablet/role/source/1", paths);
                    Assert.Contains("/tablet/role/source/2", paths);
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Revoking_offline_admin_succeeds_without_clearing_other_admins_while_granting_offline_fails()
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 17, 10, 0, 0, TimeSpan.Zero));
        var root = Path.Combine(Path.GetTempPath(), "localdm-offline-admin-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (content, _) = CreatePackageContent(root);
            var state = new TabletSpikeState(content, null, (_, _) => { }, clock);

            const string deadAdminKey = "app-deadadmin0000001";
            const string deadAdminSecret = "deadsecret0123456789abcdef0123456789abcd";
            const string liveAdminKey = "app-liveadmin0000002";
            const string liveAdminSecret = "livesecret0123456789abcdef0123456789abcd";
            const string offlinePlayerKey = "app-offplayer0000003";
            const string offlinePlayerSecret = "playsecret0123456789abcdef0123456789abcd";

            Assert.True(state.AuthenticateDevice(deadAdminKey, deadAdminSecret));
            Assert.True(state.AuthenticateDevice(liveAdminKey, liveAdminSecret));
            Assert.True(state.AuthenticateDevice(offlinePlayerKey, offlinePlayerSecret));

            var devices = state.ConnectedDevices();
            var deadId = Assert.Single(state.ConnectedDevices(deadAdminKey), d => d.IsSelf).Id;
            var liveId = Assert.Single(state.ConnectedDevices(liveAdminKey), d => d.IsSelf).Id;
            var offlinePlayerId = Assert.Single(state.ConnectedDevices(offlinePlayerKey), d => d.IsSelf).Id;
            Assert.Equal(3, devices.Count);

            Assert.True(state.SetDeviceAdmin(deadId, true));
            Assert.True(state.SetDeviceAdmin(liveId, true));
            Assert.Equal(2, state.AdminCount);

            // Dead admin and offline player go offline beyond PresenceTimeout.
            clock.Advance(TimeSpan.FromMinutes(2));
            state.TouchDevice(liveAdminKey);

            // Granting admin to an offline device must still fail.
            Assert.False(state.SetDeviceAdmin(offlinePlayerId, true));
            Assert.False(state.IsAdmin(offlinePlayerKey));

            // Revoking the offline dead admin must succeed without clearing the live admin.
            Assert.True(state.SetDeviceAdmin(deadId, false));
            Assert.False(state.IsAdmin(deadAdminKey));
            Assert.True(state.IsAdmin(liveAdminKey));
            Assert.Equal(1, state.AdminCount);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Roleless_authenticated_admin_can_invoke_tablet_flow_with_fallback_actor_name()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-roleless-flow-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (content, _) = CreatePackageContent(root);
            var feed = new MutableSessionFeedSource(MakeSession(SessionState.Playing));
            var flow = new RecordingFlow();
            var ui = new MutableUiSource(() => new TabletUiProjection
            {
                SessionId = "sess-spoiler-1",
                Title = "防剧透测试本",
                State = "Playing",
                PhaseId = "p1",
                PhaseIndex = 0,
                PhaseCount = 1,
                PhaseTitle = "讨论环节",
                Revision = 1,
                ControlsNote = "",
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
                Phases = [],
                Controls = [new TabletUiControl { Kind = TabletUiControlKind.Advance, Label = "下一环节", Visible = true, Enabled = true }],
            });

            var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], root, ui: ui, flow: flow);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                const string adminDeviceId = "rolelessadmin00001";
                const string adminSecret = "adminsecret0123456789abcdef0123456789abc";
                const string playerDeviceId = "rolelessplayer0002";
                const string playerSecret = "playrsecret0123456789abcdef0123456789abc";

                using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                adminClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, adminDeviceId);
                adminClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, adminSecret);

                using var playerClient = new HttpClient { BaseAddress = adminClient.BaseAddress };
                playerClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, playerDeviceId);
                playerClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, playerSecret);

                // Register both devices without claiming any role.
                Assert.Equal(HttpStatusCode.OK, (await adminClient.GetAsync("/tablet/catalog", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await playerClient.GetAsync("/tablet/catalog", ct)).StatusCode);

                var state = app.Services.GetRequiredService<TabletSpikeState>();
                var adminId = Assert.Single(state.ConnectedDevices("app-" + adminDeviceId), d => d.IsSelf).Id;
                Assert.True(state.SetDeviceAdmin(adminId, true));

                var payload = new
                {
                    kind = "Advance",
                    operationId = "op-roleless-1",
                    sessionId = "sess-spoiler-1",
                    contentGeneration = state.ContentGeneration,
                    phaseId = "p1",
                    expectedRevision = 1,
                };

                // Non-admin without role still gets 403 NO_ROLE.
                using var playerResp = await playerClient.PostAsJsonAsync("/tablet/flow", payload, ct);
                Assert.Equal(HttpStatusCode.Forbidden, playerResp.StatusCode);
                using var playerJson = JsonDocument.Parse(await playerResp.Content.ReadAsStringAsync(ct));
                Assert.Equal("NO_ROLE", playerJson.RootElement.GetProperty("code").GetString());

                // Roleless authenticated admin succeeds and falls back actor display name to "管理员".
                using var adminResp = await adminClient.PostAsJsonAsync("/tablet/flow", payload, ct);
                Assert.Equal(HttpStatusCode.OK, adminResp.StatusCode);
                var call = Assert.Single(flow.Calls);
                Assert.Equal(TabletUiControlKind.Advance, call.Kind);
                Assert.Equal("管理员", call.Actor);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Dynamic_admin_takeover_pin_supports_atomic_takeover_expiry_and_five_failure_lockout()
    {
        var ct = TestContext.Current.CancellationToken;
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 17, 12, 0, 0, TimeSpan.Zero));
        var root = Path.Combine(Path.GetTempPath(), "localdm-takeover-pin-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var (content, _) = CreatePackageContent(root);
            var feed = new MutableSessionFeedSource(MakeSession(SessionState.Playing));
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root,
                time: clock,
                grantStorePath: Path.Combine(root, "grants.json"));
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                const string oldAdminDevice = "oldadmin0000000001";
                const string oldAdminSecret = "oldadminsecret0123456789abcdef0123456789";
                const string backupDevice = "backuppad000000002";
                const string backupSecret = "backupsecret0123456789abcdef0123456789ab";

                using var oldAdmin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                oldAdmin.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, oldAdminDevice);
                oldAdmin.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, oldAdminSecret);

                using var backup = new HttpClient { BaseAddress = oldAdmin.BaseAddress };
                backup.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, backupDevice);
                backup.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, backupSecret);

                Assert.Equal(HttpStatusCode.OK, (await oldAdmin.GetAsync("/tablet/catalog", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await backup.GetAsync("/tablet/catalog", ct)).StatusCode);

                var state = app.Services.GetRequiredService<TabletSpikeState>();
                var oldAdminId = Assert.Single(state.ConnectedDevices("app-" + oldAdminDevice), d => d.IsSelf).Id;
                Assert.True(state.SetDeviceAdmin(oldAdminId, true));
                Assert.True(state.IsAdmin("app-" + oldAdminDevice));
                Assert.False(state.IsAdmin("app-" + backupDevice));

                // 1) No active PIN -> 404 NO_ACTIVE_PIN.
                using (var noPinResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = "123456" }, ct))
                {
                    Assert.Equal(HttpStatusCode.NotFound, noPinResp.StatusCode);
                }

                // 2) Expiry check: generate 2-minute PIN, advance 3 minutes -> 410 PIN_EXPIRED.
                var expiringPin = state.GenerateAdminTakeoverPin(TimeSpan.FromMinutes(2));
                Assert.Matches("^[0-9]{6}$", expiringPin.Pin);
                clock.Advance(TimeSpan.FromMinutes(3));
                using (var expiredResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = expiringPin.Pin }, ct))
                {
                    Assert.Equal(HttpStatusCode.Gone, expiredResp.StatusCode);
                    using var doc = JsonDocument.Parse(await expiredResp.Content.ReadAsStringAsync(ct));
                    Assert.Equal("PIN_EXPIRED", doc.RootElement.GetProperty("code").GetString());
                }

                // 3) 5-failure lockout: 4 wrong attempts -> 403, 5th wrong attempt -> 429, subsequent correct PIN -> still 429.
                var lockedPin = state.GenerateAdminTakeoverPin(TimeSpan.FromMinutes(3));
                var wrongPin = lockedPin.Pin == "000000" ? "111111" : "000000";
                for (var attempt = 1; attempt <= 4; attempt++)
                {
                    using var wrongResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = wrongPin }, ct);
                    Assert.Equal(HttpStatusCode.Forbidden, wrongResp.StatusCode);
                    using var doc = JsonDocument.Parse(await wrongResp.Content.ReadAsStringAsync(ct));
                    Assert.Equal("INVALID_PIN", doc.RootElement.GetProperty("code").GetString());
                    Assert.Equal(5 - attempt, doc.RootElement.GetProperty("remainingAttempts").GetInt32());
                }

                using (var fifthResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = wrongPin }, ct))
                {
                    Assert.Equal(HttpStatusCode.TooManyRequests, fifthResp.StatusCode);
                    using var doc = JsonDocument.Parse(await fifthResp.Content.ReadAsStringAsync(ct));
                    Assert.Equal("LOCKED_OUT", doc.RootElement.GetProperty("code").GetString());
                }

                // Even the real PIN is rejected while locked out.
                using (var afterLockResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = lockedPin.Pin }, ct))
                {
                    Assert.Equal(HttpStatusCode.TooManyRequests, afterLockResp.StatusCode);
                }

                // 4) PC generates a fresh PIN -> backup succeeds atomically, old admin revoked, PIN consumed.
                var freshPin = state.GenerateAdminTakeoverPin(TimeSpan.FromMinutes(3));
                using (var okResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = freshPin.Pin }, ct))
                {
                    Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
                    using var doc = JsonDocument.Parse(await okResp.Content.ReadAsStringAsync(ct));
                    Assert.True(doc.RootElement.GetProperty("ok").GetBoolean());
                    Assert.True(doc.RootElement.GetProperty("isAdmin").GetBoolean());
                }

                Assert.True(state.IsAdmin("app-" + backupDevice));
                Assert.False(state.IsAdmin("app-" + oldAdminDevice));
                Assert.Equal(1, state.AdminCount);

                // Replaying the consumed PIN fails with 404.
                using (var replayResp = await backup.PostAsJsonAsync("/tablet/admin/takeover", new { pin = freshPin.Pin }, ct))
                {
                    Assert.Equal(HttpStatusCode.NotFound, replayResp.StatusCode);
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}
