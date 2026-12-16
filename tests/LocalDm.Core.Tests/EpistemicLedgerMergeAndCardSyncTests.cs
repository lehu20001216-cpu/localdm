using System.Collections.Immutable;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class EpistemicLedgerMergeAndCardSyncTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-epistemic-sync-" + Guid.NewGuid().ToString("N"));

    public EpistemicLedgerMergeAndCardSyncTests() => Directory.CreateDirectory(_root);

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
            // Cleanup failure does not invalidate test assertions.
        }
    }

    [Fact]
    public async Task UpdateEpistemicLedgerAsync_merges_role_progress_and_declared_facts_and_returns_merged_snapshot()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        var session = SyntheticPackage.NewSession("merge-ledger-session");
        await store.SaveSessionAsync(session, ct);

        Assert.Null(await store.UpdateEpistemicLedgerAsync("missing-session", EpistemicLedger.Empty, ct));

        var initial = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "card-1"),
            PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal).Add("card-1", 2),
            RoleBookProgressByRole = ImmutableDictionary.CreateRange(
                StringComparer.Ordinal,
                new[]
                {
                    new KeyValuePair<string, int>("role-1", 3),
                    new KeyValuePair<string, int>("role-2", 2),
                }),
            DeclaredFacts = ["Fact A", "", "   ", "Fact B", "Fact A"],
        };

        var firstMerged = await store.UpdateEpistemicLedgerAsync(session.SessionId, initial, ct);
        Assert.NotNull(firstMerged);
        Assert.Equal(3, firstMerged.RoleBookProgressByRole["role-1"]);
        Assert.Equal(2, firstMerged.RoleBookProgressByRole["role-2"]);
        Assert.Equal(["Fact A", "Fact B"], firstMerged.DeclaredFacts);

        // Partial update with lower progress for role-1, new role-3, duplicate Fact B, new Fact C, and a new card.
        var partial = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "card-2"),
            PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal).Add("card-2", 1),
            RoleBookProgressByRole = ImmutableDictionary.CreateRange(
                StringComparer.Ordinal,
                new[]
                {
                    new KeyValuePair<string, int>("role-1", 1),
                    new KeyValuePair<string, int>("role-3", 4),
                }),
            DeclaredFacts = ["Fact B", "Fact C", "Fact C"],
        };

        var secondMerged = await store.UpdateEpistemicLedgerAsync(session.SessionId, partial, ct);
        Assert.NotNull(secondMerged);
        Assert.Contains("card-1", secondMerged.PubliclyOpenedCardIds);
        Assert.Contains("card-2", secondMerged.PubliclyOpenedCardIds);
        Assert.Equal(2, secondMerged.PublicCardVersionsById["card-1"]);
        Assert.Equal(1, secondMerged.PublicCardVersionsById["card-2"]);
        Assert.Equal(3, secondMerged.RoleBookProgressByRole["role-1"]);
        Assert.Equal(2, secondMerged.RoleBookProgressByRole["role-2"]);
        Assert.Equal(4, secondMerged.RoleBookProgressByRole["role-3"]);
        Assert.Equal(["Fact A", "Fact B", "Fact C"], secondMerged.DeclaredFacts);

        // Partial update omitting RoleBookProgressByRole and DeclaredFacts completely must retain them.
        var cardOnly = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "card-3"),
            PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal).Add("card-3", 1),
        };

        var thirdMerged = await store.UpdateEpistemicLedgerAsync(session.SessionId, cardOnly, ct);
        Assert.NotNull(thirdMerged);
        Assert.Equal(3, thirdMerged.RoleBookProgressByRole["role-1"]);
        Assert.Equal(2, thirdMerged.RoleBookProgressByRole["role-2"]);
        Assert.Equal(4, thirdMerged.RoleBookProgressByRole["role-3"]);
        Assert.Equal(["Fact A", "Fact B", "Fact C"], thirdMerged.DeclaredFacts);
        Assert.Contains("card-3", thirdMerged.PubliclyOpenedCardIds);

        // No-op stale update still returns the authoritative merged snapshot.
        var noopMerged = await store.UpdateEpistemicLedgerAsync(session.SessionId, EpistemicLedger.Empty, ct);
        Assert.NotNull(noopMerged);
        Assert.Equal(thirdMerged.RoleBookProgressByRole, noopMerged.RoleBookProgressByRole);
        Assert.Equal(thirdMerged.DeclaredFacts, noopMerged.DeclaredFacts);
        Assert.Equal(thirdMerged.PubliclyOpenedCardIds, noopMerged.PubliclyOpenedCardIds);

        var loaded = await store.LoadSessionAsync(session.SessionId, ct);
        Assert.NotNull(loaded);
        Assert.Equal(3, loaded.EpistemicLedger.RoleBookProgressByRole["role-1"]);
        Assert.Equal(2, loaded.EpistemicLedger.RoleBookProgressByRole["role-2"]);
        Assert.Equal(4, loaded.EpistemicLedger.RoleBookProgressByRole["role-3"]);
        Assert.Equal(["Fact A", "Fact B", "Fact C"], loaded.EpistemicLedger.DeclaredFacts);
        Assert.Contains("card-1", loaded.EpistemicLedger.PubliclyOpenedCardIds);
        Assert.Contains("card-2", loaded.EpistemicLedger.PubliclyOpenedCardIds);
        Assert.Contains("card-3", loaded.EpistemicLedger.PubliclyOpenedCardIds);
    }

    [Fact]
    public async Task Card_view_does_not_mutate_state_or_broadcast_when_persistence_returns_false()
    {
        var ct = TestContext.Current.CancellationToken;
        var source = new ControllableCardFeedSource { NextPersistResult = false };
        var app = TabletWebHost.Create(
            new SingleCardTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var changedCount = 0;
            state.Changed += () => Interlocked.Increment(ref changedCount);

            using var client = CreateCookieClient(port);
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var changedBefore = Volatile.Read(ref changedCount);
            using var failedResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = ControllableCardFeedSource.SessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.ServiceUnavailable, failedResponse.StatusCode);
            Assert.Equal(1, source.CardWriteCalls);
            Assert.False(state.CardViewsSnapshot().ContainsKey("public-card"));
            Assert.Equal(changedBefore, Volatile.Read(ref changedCount));

            // Subsequent retry with expectedVersion=0 succeeds once persistence recovers.
            source.NextPersistResult = true;
            using var okResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = ControllableCardFeedSource.SessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.OK, okResponse.StatusCode);
            using var payload = JsonDocument.Parse(await okResponse.Content.ReadAsStringAsync(ct));
            Assert.True(payload.RootElement.GetProperty("seen").GetBoolean());
            Assert.Equal(1L, payload.RootElement.GetProperty("version").GetInt64());
            Assert.Equal(new TabletSpikeState.TabletCardViewState(true, 1), state.CardViewsSnapshot()["public-card"]);
            Assert.Equal(changedBefore + 1, Volatile.Read(ref changedCount));
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Card_view_does_not_mutate_state_or_broadcast_when_persistence_throws()
    {
        var ct = TestContext.Current.CancellationToken;
        var source = new ControllableCardFeedSource
        {
            ExceptionToThrow = new IOException("simulated sqlite failure"),
        };
        var app = TabletWebHost.Create(
            new SingleCardTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var changedCount = 0;
            state.Changed += () => Interlocked.Increment(ref changedCount);

            using var client = CreateCookieClient(port);
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var changedBefore = Volatile.Read(ref changedCount);
            using var failedResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = ControllableCardFeedSource.SessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.ServiceUnavailable, failedResponse.StatusCode);
            Assert.Equal(1, source.CardWriteCalls);
            Assert.False(state.CardViewsSnapshot().ContainsKey("public-card"));
            Assert.Equal(changedBefore, Volatile.Read(ref changedCount));
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Card_view_persists_before_mutating_state_and_broadcasting_and_preserves_version_conflict()
    {
        var ct = TestContext.Current.CancellationToken;
        var source = new ControllableCardFeedSource { NextPersistResult = true };
        var app = TabletWebHost.Create(
            new SingleCardTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var changedCount = 0;
            state.Changed += () => Interlocked.Increment(ref changedCount);

            using var client = CreateCookieClient(port);
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var changedBefore = Volatile.Read(ref changedCount);
            bool? stateHadCardDuringPersist = null;
            int? changedCountDuringPersist = null;
            source.OnCardWrite = () =>
            {
                stateHadCardDuringPersist = state.CardViewsSnapshot().ContainsKey("public-card");
                changedCountDuringPersist = Volatile.Read(ref changedCount);
            };

            using var okResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = ControllableCardFeedSource.SessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.OK, okResponse.StatusCode);
            Assert.False(stateHadCardDuringPersist);
            Assert.Equal(changedBefore, changedCountDuringPersist);
            Assert.Equal(new TabletSpikeState.TabletCardViewState(true, 1), state.CardViewsSnapshot()["public-card"]);
            Assert.Equal(changedBefore + 1, Volatile.Read(ref changedCount));

            // Stale expectedVersion returns 409 Conflict with current state and does not invoke writer again.
            using var conflictResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = false,
                    expectedVersion = 0L,
                    sessionId = ControllableCardFeedSource.SessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.Conflict, conflictResponse.StatusCode);
            using var conflictBody = JsonDocument.Parse(await conflictResponse.Content.ReadAsStringAsync(ct));
            Assert.Equal("VersionConflict", conflictBody.RootElement.GetProperty("reason").GetString());
            Assert.Equal(1L, conflictBody.RootElement.GetProperty("current").GetProperty("version").GetInt64());
            Assert.True(conflictBody.RootElement.GetProperty("current").GetProperty("seen").GetBoolean());
            Assert.Equal(1, source.CardWriteCalls);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Card_view_succeeds_and_broadcasts_when_restore_public_card_views_interleaves_after_persistence()
    {
        var ct = TestContext.Current.CancellationToken;
        var source = new ControllableCardFeedSource { NextPersistResult = true };
        var app = TabletWebHost.Create(
            new SingleCardTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var changedCount = 0;
            state.Changed += () => Interlocked.Increment(ref changedCount);

            using var client = CreateCookieClient(port);
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var changedBefore = Volatile.Read(ref changedCount);
            source.OnCardWrite = () =>
            {
                // Simulate a concurrent GET /tablet/catalog or another card's /view calling
                // RestorePublicCardViews after SQLite + Session.EpistemicLedger committed (true, 1)
                // and before CommitPreparedCardView acquires _claimGate.
                var persistedLedger = new EpistemicLedger
                {
                    PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "public-card"),
                    PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal)
                        .Add("public-card", 1L),
                };
                state.RestorePublicCardViews(source.CurrentSessionId, persistedLedger);
            };

            using var okResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = source.CurrentSessionId,
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.OK, okResponse.StatusCode);
            using var payload = JsonDocument.Parse(await okResponse.Content.ReadAsStringAsync(ct));
            Assert.True(payload.RootElement.GetProperty("seen").GetBoolean());
            Assert.Equal(1L, payload.RootElement.GetProperty("version").GetInt64());
            Assert.Equal(new TabletSpikeState.TabletCardViewState(true, 1), state.CardViewsSnapshot()["public-card"]);
            Assert.Equal(changedBefore + 1, Volatile.Read(ref changedCount));
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task Card_view_returns_stale_session_conflict_and_preserves_new_session_when_session_switches_in_flight()
    {
        var ct = TestContext.Current.CancellationToken;
        var source = new ControllableCardFeedSource
        {
            CurrentSessionId = "session-A",
            NextPersistResult = true,
        };
        var app = TabletWebHost.Create(
            new SingleCardTabletContent(),
            source,
            ["--urls", TabletTestEndpoint.ListenUrl],
            _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            var changedCount = 0;
            state.Changed += () => Interlocked.Increment(ref changedCount);

            using var client = CreateCookieClient(port);
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var changedAfterSwitch = 0;
            source.OnCardWrite = () =>
            {
                // Simulate host switching from session-A to session-B while SetPublicCardOpenedAsync is in flight,
                // and session-B already having its own persisted card view restored in TabletSpikeState.
                source.CurrentSessionId = "session-B";
                state.SyncSession("session-B");
                state.RestorePublicCardViews(
                    "session-B",
                    new EpistemicLedger
                    {
                        PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "session-b-card"),
                        PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal)
                            .Add("session-b-card", 5L),
                    });
                changedAfterSwitch = Volatile.Read(ref changedCount);
            };

            using var conflictResponse = await client.PostAsJsonAsync(
                "/tablet/cards/public-card/view",
                new
                {
                    seen = true,
                    expectedVersion = 0L,
                    sessionId = "session-A",
                    generation = state.ContentGeneration,
                },
                ct);

            Assert.Equal(HttpStatusCode.Conflict, conflictResponse.StatusCode);
            using var conflictBody = JsonDocument.Parse(await conflictResponse.Content.ReadAsStringAsync(ct));
            Assert.Equal("StaleSession", conflictBody.RootElement.GetProperty("reason").GetString());

            // Session-B state must remain completely intact (not rolled back or wiped by stale session-A).
            var views = state.CardViewsSnapshot();
            Assert.False(views.ContainsKey("public-card"));
            Assert.Equal(new TabletSpikeState.TabletCardViewState(true, 5L), views["session-b-card"]);
            Assert.Equal(changedAfterSwitch, Volatile.Read(ref changedCount));

            // Confirm the active session reported by the host is still session-B.
            using var catalogResponse = await client.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, catalogResponse.StatusCode);
            using var catalogBody = JsonDocument.Parse(await catalogResponse.Content.ReadAsStringAsync(ct));
            Assert.Equal("session-B", catalogBody.RootElement.GetProperty("sessionId").GetString());
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
        }
    }

    private static HttpClient CreateCookieClient(int port) =>
        new(new HttpClientHandler { CookieContainer = new CookieContainer() })
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}"),
        };

    private sealed class ControllableCardFeedSource
        : IPublicFeedSource, IAuthoritativeSessionSource, IEpistemicLedgerWriter
    {
        public const string SessionId = "card-sync-session";

        private int _cardWriteCalls;

        public string CurrentSessionId { get; set; } = SessionId;
        public int CardWriteCalls => Volatile.Read(ref _cardWriteCalls);
        public bool NextPersistResult { get; set; } = true;
        public Exception? ExceptionToThrow { get; set; }
        public Action? OnCardWrite { get; set; }

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = CurrentSessionId, Messages = [], NextSequence = after });

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(CurrentSessionId));

        public Task<bool> SetPublicCardOpenedAsync(
            string sessionId,
            string cardId,
            bool opened,
            long version,
            CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _cardWriteCalls);
            OnCardWrite?.Invoke();
            if (ExceptionToThrow is not null)
            {
                throw ExceptionToThrow;
            }

            return Task.FromResult(NextPersistResult);
        }

        public Task<bool> SetRoleBookPageProgressAsync(
            string sessionId,
            string roleId,
            int openedPages,
            CancellationToken cancellationToken) => Task.FromResult(true);
    }

    private sealed class SingleCardTabletContent : ITabletContent
    {
        public string StoryTitle => "同步测试";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "角色甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new()
            {
                CardId = "public-card",
                DisplayName = "公开卡",
                Label = "公开卡",
                GroupName = "线索",
                SourceOrder = 1,
                IsAvailable = true,
            },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } =
            new Dictionary<string, RoleBookText>(StringComparer.Ordinal)
            {
                ["role-1"] = new()
                {
                    RoleId = "role-1",
                    Chapters =
                    [
                        new RoleBookChapter
                        {
                            ChapterId = "role-1-ch1",
                            Title = "第一章",
                            Blocks =
                            [
                                new RoleBookBlock
                                {
                                    BlockId = "role-1-p1",
                                    Kind = RoleBookBlockKind.Paragraph,
                                    Text = "正文",
                                    SourcePageNumber = 1,
                                },
                            ],
                        },
                    ],
                    SourcePageAssetIds = ["role-1-p1"],
                },
            };

        public bool TryGetCardImage(
            string cardId,
            TabletCardSide side,
            out byte[] bytes,
            out string contentType,
            out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "image/png";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }
}
