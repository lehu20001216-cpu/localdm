using System.Collections.Immutable;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Encodings.Web;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed class EpistemicLedgerTests
{
    private static readonly JsonSerializerOptions LeakCheckJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    [Fact]
    public async Task Reopening_a_session_restores_ledger_in_dynamic_context_only()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };
        var package = SyntheticPackage.Create();
        var systemBefore = HostNarration.BuildSystemPrompt(package);
        var ledger = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "card-42"),
            RoleBookProgressByRole = ImmutableDictionary.CreateRange(
                StringComparer.Ordinal,
                new[] { new KeyValuePair<string, int>("role-1", 3) }),
            PhaseElapsedSeconds = 91,
            DeclaredFacts = ["桌上确认：灯塔第三层有人停留。"],
        };

        try
        {
            using (var store = new SessionStore(dbPath))
            {
                await store.SaveSessionAsync(session, ct);
                Assert.True(await store.UpdateEpistemicLedgerAsync(session.SessionId, ledger, ct));
            }

            using var reopened = new SessionStore(dbPath);
            var restored = await reopened.LoadSessionAsync(session.SessionId, ct);

            Assert.NotNull(restored);
            Assert.Equal(ledger.PubliclyOpenedCardIds, restored.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Equal(ledger.RoleBookProgressByRole, restored.EpistemicLedger.RoleBookProgressByRole);
            Assert.Equal(91, restored.EpistemicLedger.PhaseElapsedSeconds);
            Assert.Equal(ledger.DeclaredFacts, restored.EpistemicLedger.DeclaredFacts);

            var messages = HostNarration.BuildAskMessages(package, restored, "继续。", modelId: "test-model");
            var systemAfter = HostNarration.BuildSystemPrompt(package);

            Assert.Equal(systemBefore, systemAfter);
            Assert.Equal(systemBefore, messages[0].Content);
            Assert.Contains("【公开认知账本】", messages[^1].Content, StringComparison.Ordinal);
            Assert.Contains("card-42", messages[^1].Content, StringComparison.Ordinal);
            Assert.Contains("role-1：3 页", messages[^1].Content, StringComparison.Ordinal);
            Assert.Contains("91 秒", messages[^1].Content, StringComparison.Ordinal);
            Assert.Contains("灯塔第三层有人停留", messages[^1].Content, StringComparison.Ordinal);
            Assert.DoesNotContain(SyntheticPackage.RoleBookText, messages[^1].Content, StringComparison.Ordinal);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
        }
    }

    [Fact]
    public async Task Opening_an_old_sqlite_session_initializes_an_empty_ledger_without_losing_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();

        try
        {
            await using (var connection = new SqliteConnection($"Data Source={dbPath}"))
            {
                await connection.OpenAsync(ct);
                await using var command = connection.CreateCommand();
                command.CommandText = """
                    CREATE TABLE sessions (
                        session_id TEXT NOT NULL PRIMARY KEY,
                        package_id TEXT NOT NULL,
                        package_version TEXT NOT NULL,
                        manifest_hash TEXT NOT NULL,
                        state INTEGER NOT NULL,
                        current_phase_id TEXT,
                        revision INTEGER NOT NULL,
                        released_materials TEXT NOT NULL DEFAULT '[]',
                        vote_summary TEXT,
                        resume_state INTEGER,
                        updated_at INTEGER NOT NULL
                    );
                    INSERT INTO sessions (session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision, released_materials, updated_at)
                    VALUES ('legacy-session', 'pkg-synthetic', '1', 'legacy-hash', 1, 'phase-read', 7, '["M1"]', 12345);
                    """;
                await command.ExecuteNonQueryAsync(ct);
            }

            using var store = new SessionStore(dbPath);
            var loaded = await store.LoadSessionAsync("legacy-session", ct);

            Assert.NotNull(loaded);
            Assert.Equal(7, loaded.Revision);
            Assert.Equal("phase-read", loaded.CurrentPhaseId);
            Assert.Equal(["M1"], loaded.ReleasedMaterialIds);
            Assert.Empty(loaded.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Empty(loaded.EpistemicLedger.RoleBookProgressByRole);
            Assert.Equal(0, loaded.EpistemicLedger.PhaseElapsedSeconds);
            Assert.Empty(loaded.EpistemicLedger.DeclaredFacts);

            await using var verify = new SqliteConnection($"Data Source={dbPath}");
            await verify.OpenAsync(ct);
            await using var table = verify.CreateCommand();
            table.CommandText = "SELECT ledger_json FROM epistemic_ledger WHERE session_id = 'legacy-session';";
            Assert.Equal("{}", await table.ExecuteScalarAsync(ct));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
        }
    }

    [Fact]
    public void Public_ledger_serialization_contains_progress_and_ids_but_no_private_text()
    {
        var ledger = new EpistemicLedger
        {
            PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "public-card-id"),
            RoleBookProgressByRole = ImmutableDictionary.CreateRange(
                StringComparer.Ordinal,
                new[] { new KeyValuePair<string, int>("role-1", 2) }),
        };

        var json = JsonSerializer.Serialize(ledger, LeakCheckJson);

        Assert.Contains("public-card-id", json, StringComparison.Ordinal);
        Assert.Contains("role-1", json, StringComparison.Ordinal);
        Assert.Contains("2", json, StringComparison.Ordinal);
        AssertNoPrivateText(json);
    }

    [Fact]
    public async Task Tablet_progress_updates_persist_only_public_ids_and_page_counts()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        try
        {
            using var store = new SessionStore(dbPath);
            await store.SaveSessionAsync(session, ct);
            var view = new SessionViewModel(new CommandDispatcher(store));
            view.Attach(package, session);
            var source = new CurrentSessionPublicFeedSource(store, () => view);

            await source.SetPublicCardOpenedAsync(session.SessionId, "public-card-id", true, 1, ct);
            var afterCard = await store.LoadSessionAsync(session.SessionId, ct);
            Assert.NotNull(afterCard);
            Assert.Contains("public-card-id", afterCard.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.True(await source.SetRoleBookPageProgressAsync(session.SessionId, "role-1", 2, ct));

            var loaded = await store.LoadSessionAsync(session.SessionId, ct);
            Assert.NotNull(loaded);
            Assert.Equal(["public-card-id"], loaded.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Equal(2, loaded.EpistemicLedger.RoleBookProgressByRole["role-1"]);
            var json = JsonSerializer.Serialize(loaded.EpistemicLedger, LeakCheckJson);
            AssertNoPrivateText(json);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
        }
    }

    [Fact]
    public async Task Older_card_view_version_cannot_overwrite_newer_ledger_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var session = SyntheticPackage.NewSession();
        const string cardId = "public-card-id";

        try
        {
            using var store = new SessionStore(dbPath);
            await store.SaveSessionAsync(session, ct);

            var latest = new EpistemicLedger
            {
                PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, cardId),
                PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal).Add(cardId, 2),
            };
            var stale = new EpistemicLedger
            {
                PublicCardVersionsById = ImmutableDictionary.Create<string, long>(StringComparer.Ordinal).Add(cardId, 1),
            };

            Assert.True(await store.UpdateEpistemicLedgerAsync(session.SessionId, latest, ct));
            Assert.True(await store.UpdateEpistemicLedgerAsync(session.SessionId, stale, ct));

            var loaded = await store.LoadSessionAsync(session.SessionId, ct);

            Assert.NotNull(loaded);
            Assert.Contains(cardId, loaded.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Equal(2, loaded.EpistemicLedger.PublicCardVersionsById[cardId]);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
        }
    }

    [Fact]
    public async Task Failed_role_page_ledger_write_allows_retrying_the_same_page()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession("tablet-ledger-retry-session") with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        try
        {
            using var store = new SessionStore(dbPath);
            await store.SaveSessionAsync(session, ct);
            var view = new SessionViewModel(new CommandDispatcher(store));
            view.Attach(package, session);
            var source = new CurrentSessionPublicFeedSource(store, () => view);
            var app = TabletWebHost.Create(
                new LedgerTabletContent(),
                source,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);

            try
            {
                using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                _ = await client.GetAsync("/", ct);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                await using (var connection = new SqliteConnection($"Data Source={dbPath}"))
                {
                    await connection.OpenAsync(ct);
                    await using var command = connection.CreateCommand();
                    command.CommandText = """
                        CREATE TRIGGER fail_ledger_update
                        BEFORE UPDATE OF ledger_json ON epistemic_ledger
                        BEGIN
                            SELECT RAISE(FAIL, 'injected ledger write failure');
                        END;
                        """;
                    await command.ExecuteNonQueryAsync(ct);
                }

                Assert.Equal(HttpStatusCode.InternalServerError,
                    (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

                await using (var connection = new SqliteConnection($"Data Source={dbPath}"))
                {
                    await connection.OpenAsync(ct);
                    await using var command = connection.CreateCommand();
                    command.CommandText = "DROP TRIGGER fail_ledger_update";
                    await command.ExecuteNonQueryAsync(ct);
                }

                Assert.Equal(HttpStatusCode.OK,
                    (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

                var loaded = await store.LoadSessionAsync(session.SessionId, ct);
                Assert.NotNull(loaded);
                Assert.Equal(1, loaded.EpistemicLedger.RoleBookProgressByRole["role-1"]);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Tablet_endpoints_write_card_and_rolebook_progress_to_the_session_ledger()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession("tablet-ledger-session") with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        try
        {
            using var store = new SessionStore(dbPath);
            await store.SaveSessionAsync(session, ct);
            var view = new SessionViewModel(new CommandDispatcher(store));
            view.Attach(package, session);
            var source = new CurrentSessionPublicFeedSource(store, () => view);
            var app = TabletWebHost.Create(
                new LedgerTabletContent(),
                source,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);

            try
            {
                using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                _ = await client.GetAsync("/", ct);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(
                    "/tablet/cards/public-card/view",
                    new { seen = true, expectedVersion = 0L, sessionId = session.SessionId, generation = 0 },
                    ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

                var loaded = await store.LoadSessionAsync(session.SessionId, ct);
                Assert.NotNull(loaded);
                Assert.Contains("public-card", loaded.EpistemicLedger.PubliclyOpenedCardIds);
                Assert.Equal(1, loaded.EpistemicLedger.PublicCardVersionsById["public-card"]);
                Assert.Equal(1, loaded.EpistemicLedger.RoleBookProgressByRole["role-1"]);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            DeleteDatabaseFiles(dbPath);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    private sealed class LedgerTabletContent : ITabletContent
    {
        public string StoryTitle => "合成账本测试";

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
                ["role-1"] = new() { RoleId = "role-1", Chapters = [], SourcePageAssetIds = ["page-1"] },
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

    private static string TempDatabasePath() => Path.Combine(
        Path.GetTempPath(),
        "localdm-epistemic-ledger-" + Guid.NewGuid().ToString("N") + ".db");

    private static void AssertNoPrivateText(string json)
    {
        var positiveControl = JsonSerializer.Serialize(
            new { RoleBookText = SyntheticPackage.RoleBookText, ClueCardText = SyntheticPackage.ClueCardText },
            LeakCheckJson);
        Assert.Contains(SyntheticPackage.RoleBookText, positiveControl, StringComparison.Ordinal);
        Assert.Contains(SyntheticPackage.ClueCardText, positiveControl, StringComparison.Ordinal);
        Assert.DoesNotContain(SyntheticPackage.RoleBookText, json, StringComparison.Ordinal);
        Assert.DoesNotContain(SyntheticPackage.ClueCardText, json, StringComparison.Ordinal);
    }

    private static void DeleteDatabaseFiles(string path)
    {
        foreach (var suffix in new[] { "", "-shm", "-wal" })
        {
            var file = path + suffix;
            if (File.Exists(file)) File.Delete(file);
        }
    }
}
