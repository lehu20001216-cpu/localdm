using System.Collections.Concurrent;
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
                Assert.NotNull(await store.UpdateEpistemicLedgerAsync(session.SessionId, ledger, ct));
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
            await using (var connection = new SqliteConnection($"Data Source={dbPath};Pooling=False"))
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
            Assert.Empty(loaded.EpistemicLedger.CardInspectedByRole);
            Assert.Equal(0, loaded.EpistemicLedger.PhaseElapsedSeconds);
            Assert.Empty(loaded.EpistemicLedger.DeclaredFacts);

            await using var verify = new SqliteConnection($"Data Source={dbPath};Pooling=False");
            await verify.OpenAsync(ct);
            await using var table = verify.CreateCommand();
            table.CommandText = "SELECT ledger_json FROM epistemic_ledger WHERE session_id = 'legacy-session';";
            Assert.Equal("{}", await table.ExecuteScalarAsync(ct));
        }
        finally
        {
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

            Assert.True(await source.SetPublicCardOpenedAsync(session.SessionId, "public-card-id", true, 1, ct));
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

            Assert.NotNull(await store.UpdateEpistemicLedgerAsync(session.SessionId, latest, ct));
            Assert.NotNull(await store.UpdateEpistemicLedgerAsync(session.SessionId, stale, ct));

            var loaded = await store.LoadSessionAsync(session.SessionId, ct);

            Assert.NotNull(loaded);
            Assert.Contains(cardId, loaded.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Equal(2, loaded.EpistemicLedger.PublicCardVersionsById[cardId]);
        }
        finally
        {
            DeleteDatabaseFiles(dbPath);
        }
    }

    [Fact]
    public async Task Feed_source_caches_merged_ledger_returned_by_session_store_instead_of_unmerged_input()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession("feed-merged-cache-session") with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        try
        {
            using var store = new SessionStore(dbPath);
            await store.SaveSessionAsync(session, ct);

            // Persist role progress and declared facts directly in SQLite before the host's in-memory session sees them.
            var persistedElsewhere = new EpistemicLedger
            {
                RoleBookProgressByRole = ImmutableDictionary.CreateRange(
                    StringComparer.Ordinal,
                    new[] { new KeyValuePair<string, int>("role-2", 4) }),
                DeclaredFacts = ["桌上确认：书房暗门已被打开。"],
            };
            Assert.NotNull(await store.UpdateEpistemicLedgerAsync(session.SessionId, persistedElsewhere, ct));

            var view = new SessionViewModel(new CommandDispatcher(store));
            view.Attach(package, session);
            Assert.Empty(view.Session!.EpistemicLedger.RoleBookProgressByRole);
            Assert.Empty(view.Session.EpistemicLedger.DeclaredFacts);

            var source = new CurrentSessionPublicFeedSource(store, view);
            Assert.True(await source.SetPublicCardOpenedAsync(session.SessionId, "public-card-id", true, 1, ct));

            var cached = view.Session!.EpistemicLedger;
            Assert.Contains("public-card-id", cached.PubliclyOpenedCardIds);
            Assert.Equal(1L, cached.PublicCardVersionsById["public-card-id"]);
            Assert.Equal(4, cached.RoleBookProgressByRole["role-2"]);
            Assert.Equal(["桌上确认：书房暗门已被打开。"], cached.DeclaredFacts);
        }
        finally
        {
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

                await using (var connection = new SqliteConnection($"Data Source={dbPath};Pooling=False"))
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

                await using (var connection = new SqliteConnection($"Data Source={dbPath};Pooling=False"))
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
            DeleteDatabaseFiles(dbPath);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Rebuilt_tablet_state_continues_card_versions_from_the_persisted_ledger()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession("tablet-ledger-restart-session") with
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
            var cookies = new CookieContainer();

            var firstApp = TabletWebHost.Create(new LedgerTabletContent(), source,
                ["--urls", TabletTestEndpoint.ListenUrl], root);
            var firstPort = await TabletTestEndpoint.StartAsync(firstApp, ct);
            using var firstClient = new HttpClient(new HttpClientHandler { CookieContainer = cookies })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{firstPort}"),
            };
            try
            {
                _ = await firstClient.GetAsync("/", ct);
                Assert.Equal(HttpStatusCode.OK, (await firstClient.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await firstClient.PostAsJsonAsync(
                    "/tablet/cards/public-card/view",
                    new { seen = true, expectedVersion = 0L, sessionId = session.SessionId, generation = 0 }, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await firstClient.PostAsJsonAsync(
                    "/tablet/cards/public-card/view",
                    new { seen = false, expectedVersion = 1L, sessionId = session.SessionId, generation = 0 }, ct)).StatusCode);
            }
            finally
            {
                await firstApp.StopAsync(ct);
                await firstApp.DisposeAsync();
            }

            var restored = await store.LoadSessionAsync(session.SessionId, ct);
            Assert.NotNull(restored);
            Assert.Equal(2, restored.EpistemicLedger.PublicCardVersionsById["public-card"]);
            view.Detach();
            view.Attach(package, restored);

            var rebuiltApp = TabletWebHost.Create(new LedgerTabletContent(), source,
                ["--urls", TabletTestEndpoint.ListenUrl], root);
            var rebuiltPort = await TabletTestEndpoint.StartAsync(rebuiltApp, ct);
            using var rebuiltClient = new HttpClient(new HttpClientHandler { CookieContainer = cookies })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{rebuiltPort}"),
            };
            try
            {
                Assert.Equal(HttpStatusCode.OK, (await rebuiltClient.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                using (var catalog = JsonDocument.Parse(await rebuiltClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal(2, catalog.RootElement.GetProperty("cardViews").GetProperty("public-card")
                        .GetProperty("version").GetInt64());
                }

                using var updated = await rebuiltClient.PostAsJsonAsync(
                    "/tablet/cards/public-card/view",
                    new { seen = true, expectedVersion = 2L, sessionId = session.SessionId, generation = 0 }, ct);
                Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
                using var result = JsonDocument.Parse(await updated.Content.ReadAsStringAsync(ct));
                Assert.Equal(3, result.RootElement.GetProperty("version").GetInt64());

                var persisted = await store.LoadSessionAsync(session.SessionId, ct);
                Assert.NotNull(persisted);
                Assert.Equal(3, persisted.EpistemicLedger.PublicCardVersionsById["public-card"]);
            }
            finally
            {
                await rebuiltApp.StopAsync(ct);
                await rebuiltApp.DisposeAsync();
            }
        }
        finally
        {
            DeleteDatabaseFiles(dbPath);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Role_book_get_does_not_expose_a_page_before_ledger_write_completes()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        var app = TabletWebHost.Create(new LedgerTabletContent(), source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var opening = client.PostAsync("/tablet/role/open/1", null, ct);
            await source.WriteStarted.Task.WaitAsync(ct);

            using (var pendingBook = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct)))
            {
                var json = pendingBook.RootElement;
                Assert.Equal(0, json.GetProperty("openedPages").GetInt32());
                Assert.DoesNotContain("角色甲的第 1 页正文", json.GetRawText(), StringComparison.Ordinal);
            }

            source.CompleteWrite.TrySetResult(true);
            using var opened = await opening;
            Assert.Equal(HttpStatusCode.OK, opened.StatusCode);

            using var persistedBook = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct));
            Assert.Equal(1, persistedBook.RootElement.GetProperty("openedPages").GetInt32());
            Assert.Contains("角色甲的第 1 页正文", persistedBook.RootElement.GetRawText(), StringComparison.Ordinal);
        }
        finally
        {
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Role_book_get_keeps_role_and_opened_pages_from_one_claim_snapshot()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        source.CompleteWrite.TrySetResult(true);
        var roleBookReadStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var continueRoleBookRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var blockNextRoleBookRead = 1;
        var content = new LedgerTabletContent(() =>
        {
            if (Interlocked.Exchange(ref blockNextRoleBookRead, 0) != 1) return;
            roleBookReadStarted.TrySetResult();
            continueRoleBookRead.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
        });
        var app = TabletWebHost.Create(content, source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var reading = client.GetAsync("/tablet/role/book", ct);
            await roleBookReadStarted.Task.WaitAsync(ct);

            var switching = Task.Run(async () =>
            {
                using var released = await client.PostAsync("/tablet/release", null, ct);
                using var claimed = await client.PostAsync("/tablet/claim?roleId=role-2", null, ct);
                using var opened = await client.PostAsync("/tablet/role/open/1", null, ct);
                return (released.StatusCode, claimed.StatusCode, opened.StatusCode);
            }, ct);
            await Task.Delay(TimeSpan.FromMilliseconds(100), ct);
            var switchedBeforeSnapshotCompleted = switching.IsCompleted;

            continueRoleBookRead.TrySetResult();
            using var response = await reading;
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var book = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            Assert.False(switchedBeforeSnapshotCompleted);
            Assert.Equal("role-1", book.RootElement.GetProperty("roleId").GetString());
            Assert.Equal(0, book.RootElement.GetProperty("openedPages").GetInt32());
            Assert.DoesNotContain("角色甲的第 1 页正文", book.RootElement.GetRawText(), StringComparison.Ordinal);

            var switchStatus = await switching.WaitAsync(ct);
            Assert.Equal((HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.OK), switchStatus);
        }
        finally
        {
            continueRoleBookRead.TrySetResult();
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Role_book_open_rechecks_claim_after_preparation_before_persisting()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        var app = TabletWebHost.Create(new LedgerTabletContent(), source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            source.BlockNextInvokeAfterRoleBookPreparation();
            var opening = client.PostAsync("/tablet/role/open/1", null, ct);
            await source.InvokeActionCompleted.Task.WaitAsync(ct);

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
            source.ContinueAfterAction.TrySetResult();
            source.CompleteWrite.TrySetResult(true);

            using var response = await opening;
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Empty(source.Writes);
            Assert.Equal(0, source.PersistedOpenedPages);

            using var currentBook = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct));
            Assert.Equal("role-2", currentBook.RootElement.GetProperty("roleId").GetString());
            Assert.Equal(0, currentBook.RootElement.GetProperty("openedPages").GetInt32());
            Assert.DoesNotContain("角色乙的第 1 页正文", currentBook.RootElement.GetRawText(), StringComparison.Ordinal);
        }
        finally
        {
            source.ContinueAfterAction.TrySetResult();
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Role_change_before_dispatcher_reacquires_the_final_role_lock()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        var content = new LedgerTabletContent(() =>
        {
            if (source.WriteStarted.Task.IsCompleted) source.RetryReachedRole.TrySetResult();
        });
        var app = TabletWebHost.Create(content, source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            source.BlockNextInvoke();
            var openingRoleA = client.PostAsync("/tablet/role/open/1", null, ct);
            await source.InvokeBlocked.Task.WaitAsync(ct);

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
            source.ContinueInvoke.TrySetResult();
            await source.WriteStarted.Task.WaitAsync(ct);

            var openingRoleBPage2 = client.PostAsync("/tablet/role/open/2", null, ct);
            await source.RetryReachedRole.Task.WaitAsync(ct);
            Assert.False(source.SecondWriteStarted.Task.IsCompleted);
            var secondWriteStarted = await Task.WhenAny(source.SecondWriteStarted.Task, Task.Delay(100, ct))
                == source.SecondWriteStarted.Task;

            source.CompleteWrite.TrySetResult(true);
            using var firstResponse = await openingRoleA;
            Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
            await source.SecondWriteStarted.Task.WaitAsync(ct);
            using var secondResponse = await openingRoleBPage2;

            Assert.False(secondWriteStarted);
            Assert.Equal(HttpStatusCode.OK, secondResponse.StatusCode);
            Assert.Equal([("role-2", 1), ("role-2", 2)], source.Writes.ToArray());
        }
        finally
        {
            source.ContinueInvoke.TrySetResult();
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Concurrent_same_page_retry_never_reports_progress_before_ledger_write_completes()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-web-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        var content = new LedgerTabletContent(() =>
        {
            if (source.WriteStarted.Task.IsCompleted) source.RetryReachedRole.TrySetResult();
        });
        var app = TabletWebHost.Create(content, source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var handler = new HttpClientHandler { CookieContainer = new CookieContainer() };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            _ = await client.GetAsync("/", ct);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

            var first = client.PostAsync("/tablet/role/open/1", null, ct);
            await source.WriteStarted.Task.WaitAsync(ct);
            var retry = client.PostAsync("/tablet/role/open/1", null, ct);
            await source.RetryReachedRole.Task.WaitAsync(ct);

            var completedEarly = await Task.WhenAny(retry, Task.Delay(TimeSpan.FromMilliseconds(100), ct)) == retry;
            long openedPages = -1;
            var retryStatus = HttpStatusCode.RequestTimeout;
            if (completedEarly)
            {
                using var earlyResponse = await retry;
                using var earlyBody = JsonDocument.Parse(await earlyResponse.Content.ReadAsStringAsync(ct));
                retryStatus = earlyResponse.StatusCode;
                openedPages = earlyBody.RootElement.GetProperty("openedPages").GetInt64();
            }

            source.CompleteWrite.TrySetResult(true);
            using var firstResponse = await first;
            Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);

            if (!completedEarly)
            {
                using var retryResponse = await retry;
                retryStatus = retryResponse.StatusCode;
                using var body = JsonDocument.Parse(await retryResponse.Content.ReadAsStringAsync(ct));
                openedPages = body.RootElement.GetProperty("openedPages").GetInt64();
            }

            Assert.Equal(1, source.PersistedOpenedPages);
            Assert.Equal(HttpStatusCode.Conflict, retryStatus);
            Assert.Equal(completedEarly ? 0 : 1, openedPages);
        }
        finally
        {
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Inspect_receipt_persists_per_role_is_idempotent_without_extra_writes_and_recovers_with_legacy_compat()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = TempDatabasePath();
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-inspect-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var package = SyntheticPackage.Create() with
        {
            Roles =
            [
                new RoleIndex { RoleId = "role-1", PrivateMaterialRef = "1", SourceSpanIds = ["s6"] },
                new RoleIndex { RoleId = "role-2", PrivateMaterialRef = "2", SourceSpanIds = ["s6"] },
            ],
        };
        var session = SyntheticPackage.NewSession("inspect-persist-session") with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
        };

        try
        {
            using (var store = new SessionStore(dbPath))
            {
                await store.SaveSessionAsync(session, ct);
                await InstallLedgerWriteCounterAsync(dbPath, ct);
                var view = new SessionViewModel(new CommandDispatcher(store));
                view.Attach(package, session);
                var feed = new CurrentSessionPublicFeedSource(store, () => view);
                var writerSpy = new CountingInspectFeed(feed);

                var app = TabletWebHost.Create(new LedgerTabletContent(), writerSpy,
                    ["--urls", TabletTestEndpoint.ListenUrl], root);
                var port = await TabletTestEndpoint.StartAsync(app, ct);

                try
                {
                    using var clientA = new HttpClient(new HttpClientHandler { CookieContainer = new CookieContainer() })
                    {
                        BaseAddress = new Uri($"http://127.0.0.1:{port}"),
                    };
                    _ = await clientA.GetAsync("/", ct);
                    Assert.Equal(HttpStatusCode.OK, (await clientA.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                    // 首次点开（省略 body 默认 cards）
                    using var first = await clientA.PostAsync("/tablet/cards/public-card/inspect", null, ct);
                    Assert.Equal(HttpStatusCode.OK, first.StatusCode);
                    Assert.Equal(1, writerSpy.StoreInspectCalls);
                    Assert.Equal(1L, await ReadLedgerWriteCountAsync(dbPath, ct));

                    // 同一角色重复查看：幂等返回 200，不产生多余写盘
                    using var second = await clientA.PostAsJsonAsync(
                        "/tablet/cards/public-card/inspect",
                        new { source = "chat" },
                        ct);
                    Assert.Equal(HttpStatusCode.OK, second.StatusCode);
                    Assert.Equal(1L, await ReadLedgerWriteCountAsync(dbPath, ct));

                    // Delayed retries preserve the original observation time, not the upload time.
                    var firstSeenAt = DateTimeOffset.UtcNow.AddMinutes(-2);
                    using var retry = await clientA.PostAsJsonAsync("/tablet/cards/public-card/inspect",
                        new { source = "whisper", firstSeenAt }, ct);
                    Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
                    Assert.Equal(firstSeenAt, view.Session!.EpistemicLedger.CardFirstInspectedAtByRole["role-1"]["public-card"]);
                    var ownCatalog = await clientA.GetFromJsonAsync<JsonElement>("/tablet/catalog", ct);
                    var ownCard = ownCatalog.GetProperty("cards")[0];
                    Assert.True(ownCard.GetProperty("inspected").GetBoolean());
                    Assert.Equal(firstSeenAt, ownCard.GetProperty("inspectedAt").GetDateTimeOffset());

                    // 非法 source 拒绝
                    using var badSource = await clientA.PostAsJsonAsync(
                        "/tablet/cards/public-card/inspect",
                        new { source = "invalid_channel" },
                        ct);
                    Assert.Equal(HttpStatusCode.BadRequest, badSource.StatusCode);

                    // 单人看卡绝不污染 PubliclyOpenedCardIds，也不影响未查看的角色
                    Assert.Contains("public-card", view.Session!.EpistemicLedger.CardInspectedByRole["role-1"]);
                    Assert.False(view.Session.EpistemicLedger.CardInspectedByRole.ContainsKey("role-2"));
                    Assert.Empty(view.Session.EpistemicLedger.PubliclyOpenedCardIds);
                }
                finally
                {
                    await app.StopAsync(ct);
                    await app.DisposeAsync();
                }
            }

            // 模拟进程重启：SessionRecovery 完整恢复 CardInspectedByRole，且并发更新其他字段不会擦除看卡记录
            using var reopenedStore = new SessionStore(dbPath);
            var recovery = new SessionRecovery(reopenedStore);
            var recovered = await recovery.RecoverAsync(package, session.SessionId, ct);
            Assert.True(recovered.Recovered);
            Assert.NotNull(recovered.Session);
            Assert.Contains("public-card", recovered.Session.EpistemicLedger.CardInspectedByRole["role-1"]);
            Assert.Empty(recovered.Session.EpistemicLedger.PubliclyOpenedCardIds);

            Assert.NotNull(await reopenedStore.UpdateEpistemicLedgerAsync(
                session.SessionId,
                new EpistemicLedger
                {
                    PubliclyOpenedCardIds = ImmutableHashSet.Create(StringComparer.Ordinal, "other-public-card"),
                    PublicCardVersionsById = ImmutableDictionary<string, long>.Empty.Add("other-public-card", 1),
                },
                ct));
            var afterMerge = await reopenedStore.LoadSessionAsync(session.SessionId, ct);
            Assert.NotNull(afterMerge);
            Assert.Contains("public-card", afterMerge.EpistemicLedger.CardInspectedByRole["role-1"]);
            Assert.Contains("other-public-card", afterMerge.EpistemicLedger.PubliclyOpenedCardIds);
            var firstSeen = recovered.Session.EpistemicLedger.CardFirstInspectedAtByRole["role-1"]["public-card"];
            Assert.Equal(firstSeen, afterMerge.EpistemicLedger.CardFirstInspectedAtByRole["role-1"]["public-card"]);
            Assert.False(afterMerge.EpistemicLedger.CardFirstInspectedAtByRole.ContainsKey("role-2"));

            // 旧 JSON 存档（有其它字段、无 CardInspectedByRole）无缝加载
            await using (var conn = new SqliteConnection($"Data Source={dbPath};Pooling=False"))
            {
                await conn.OpenAsync(ct);
                await using var cmd = conn.CreateCommand();
                cmd.CommandText = """
                    UPDATE epistemic_ledger
                    SET ledger_json = '{"PubliclyOpenedCardIds":["legacy-card"],"RoleBookProgressByRole":{"role-1":2},"PhaseElapsedSeconds":15}'
                    WHERE session_id = $id
                    """;
                cmd.Parameters.AddWithValue("$id", session.SessionId);
                await cmd.ExecuteNonQueryAsync(ct);
            }

            var legacyLoaded = await reopenedStore.LoadSessionAsync(session.SessionId, ct);
            Assert.NotNull(legacyLoaded);
            Assert.Contains("legacy-card", legacyLoaded.EpistemicLedger.PubliclyOpenedCardIds);
            Assert.Equal(2, legacyLoaded.EpistemicLedger.RoleBookProgressByRole["role-1"]);
            Assert.Empty(legacyLoaded.EpistemicLedger.CardInspectedByRole);
        }
        finally
        {
            DeleteDatabaseFiles(dbPath);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Inspect_receipt_rejects_unclaimed_unauthorized_missing_and_stale_claim_epoch()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-epistemic-inspect-auth-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var source = new BlockingRoleProgressSource();
        source.CompleteWrite.TrySetResult(true);
        var app = TabletWebHost.Create(new LedgerTabletContentWithPrivate(), source,
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);

        try
        {
            using var client = new HttpClient(new HttpClientHandler { CookieContainer = new CookieContainer() })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            _ = await client.GetAsync("/", ct);

            // 1. 未认领设备被拒绝 (403)
            Assert.Equal(
                HttpStatusCode.Forbidden,
                (await client.PostAsJsonAsync("/tablet/cards/public-card/inspect", new { source = "cards" }, ct)).StatusCode);

            // 2. 认领 role-1 后：不存在或路径穿越卡返回 404，未授权专属卡返回 403
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
            Assert.Equal(
                HttpStatusCode.NotFound,
                (await client.PostAsJsonAsync("/tablet/cards/missing-card/inspect", new { source = "cards" }, ct)).StatusCode);
            Assert.Equal(
                HttpStatusCode.NotFound,
                (await client.PostAsJsonAsync("/tablet/cards/..%2Fpublic-card/inspect", new { source = "cards" }, ct)).StatusCode);
            Assert.Equal(
                HttpStatusCode.Forbidden,
                (await client.PostAsJsonAsync("/tablet/cards/exclusive-card/inspect", new { source = "whisper" }, ct)).StatusCode);

            // 3. 捕获当前 claimEpoch，释放并换人认领后，携带旧 claimEpoch 的请求被拒绝 (409)
            long initialEpoch;
            using (var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct)))
            {
                initialEpoch = catalog.RootElement.GetProperty("taskIdentity").GetProperty("claimEpoch").GetInt64();
            }

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
            Assert.Equal(
                HttpStatusCode.Conflict,
                (await client.PostAsJsonAsync("/tablet/cards/public-card/inspect", new { source = "chat", claimEpoch = initialEpoch }, ct)).StatusCode);
            Assert.Empty(source.InspectWrites);

            // 4. 在准备阶段与写入之间发生释放/换人认领：迟到回执在写入前复核 claimEpoch 被拒绝，不写入新认领者账本
            source.BlockNextInvokeAfterCardInspectPreparation();
            var lateInspect = client.PostAsJsonAsync("/tablet/cards/public-card/inspect", new { source = "chat" }, ct);
            await source.InvokeActionCompleted.Task.WaitAsync(ct);

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
            source.ContinueAfterAction.TrySetResult();

            using var lateResponse = await lateInspect;
            Assert.Equal(HttpStatusCode.Conflict, lateResponse.StatusCode);
            Assert.Empty(source.InspectWrites);
        }
        finally
        {
            source.ContinueAfterAction.TrySetResult();
            source.CompleteWrite.TrySetResult(true);
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    private sealed class BlockingRoleProgressSource : IPublicFeedSource, IAuthoritativeSessionSource, IEpistemicLedgerWriter
    {
        public const string SessionId = "tablet-blocking-session";
        public TaskCompletionSource WriteStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource RetryReachedRole { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource InvokeBlocked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ContinueInvoke { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource InvokeActionCompleted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource ContinueAfterAction { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource SecondWriteStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<bool> CompleteWrite { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public ConcurrentQueue<(string RoleId, int OpenedPages)> Writes { get; } = new();
        public ConcurrentQueue<(string RoleId, string CardId)> InspectWrites { get; } = new();
        public int PersistedOpenedPages { get; private set; }
        private int _blockNextInvoke;
        private int _blockNextInvokeAfterAction;
        private int _blockNextInspectAfterAction;
        private int _writeCount;

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) => Task.FromResult(
            new PublicFeedSnapshot { SessionId = SessionId, Messages = [], NextSequence = after });

        public async Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken)
        {
            if (Interlocked.Exchange(ref _blockNextInvoke, 0) == 1)
            {
                InvokeBlocked.TrySetResult();
                await ContinueInvoke.Task.WaitAsync(cancellationToken);
            }

            var result = action(SessionId);
            if ((typeof(T) == typeof((string, TabletSpikeState.RoleBookPagePreparation, long))
                    && Interlocked.Exchange(ref _blockNextInvokeAfterAction, 0) == 1)
                || (typeof(T) == typeof((string, TabletSpikeState.CardInspectStatus, string, long, int, string?))
                    && Interlocked.Exchange(ref _blockNextInspectAfterAction, 0) == 1))
            {
                InvokeActionCompleted.TrySetResult();
                await ContinueAfterAction.Task.WaitAsync(cancellationToken);
            }

            return result;
        }

        public void BlockNextInvoke() => Interlocked.Exchange(ref _blockNextInvoke, 1);

        public void BlockNextInvokeAfterRoleBookPreparation() => Interlocked.Exchange(ref _blockNextInvokeAfterAction, 1);

        public void BlockNextInvokeAfterCardInspectPreparation() => Interlocked.Exchange(ref _blockNextInspectAfterAction, 1);

        public Task<bool> SetPublicCardOpenedAsync(string sessionId, string cardId, bool opened, long version,
            CancellationToken cancellationToken) => Task.FromResult(true);

        public async Task<bool> SetRoleBookPageProgressAsync(string sessionId, string roleId, int openedPages,
            CancellationToken cancellationToken)
        {
            Writes.Enqueue((roleId, openedPages));
            WriteStarted.TrySetResult();
            if (Interlocked.Increment(ref _writeCount) == 2) SecondWriteStarted.TrySetResult();
            var persisted = await CompleteWrite.Task.WaitAsync(cancellationToken);
            if (persisted) PersistedOpenedPages = openedPages;
            return persisted;
        }

        public async Task<bool> RecordCardInspectedByRoleAsync(string sessionId, string roleId, string cardId,
            CancellationToken cancellationToken)
        {
            var persisted = await CompleteWrite.Task.WaitAsync(cancellationToken);
            if (persisted) InspectWrites.Enqueue((roleId, cardId));
            return persisted;
        }
    }

    private sealed class CountingInspectFeed(CurrentSessionPublicFeedSource inner)
        : IPublicFeedSource, IAuthoritativeSessionSource, IEpistemicLedgerReader, IEpistemicLedgerWriter
    {
        public int StoreInspectCalls { get; private set; }

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            inner.ReadAsync(after, cancellationToken);

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            inner.InvokeWithCurrentSessionAsync(action, cancellationToken);

        public EpistemicLedger? ReadCurrentEpistemicLedger(string sessionId) =>
            inner.ReadCurrentEpistemicLedger(sessionId);

        public Task<bool> SetPublicCardOpenedAsync(string sessionId, string cardId, bool opened, long version,
            CancellationToken cancellationToken) =>
            inner.SetPublicCardOpenedAsync(sessionId, cardId, opened, version, cancellationToken);

        public Task<bool> SetRoleBookPageProgressAsync(string sessionId, string roleId, int openedPages,
            CancellationToken cancellationToken) =>
            inner.SetRoleBookPageProgressAsync(sessionId, roleId, openedPages, cancellationToken);

        public Task<bool> RecordCardInspectedByRoleAsync(string sessionId, string roleId, string cardId,
            CancellationToken cancellationToken)
        {
            return RecordCardInspectedByRoleAsync(sessionId, roleId, cardId, null, cancellationToken);
        }

        public Task<bool> RecordCardInspectedByRoleAsync(string sessionId, string roleId, string cardId,
            DateTimeOffset? firstSeenAt, CancellationToken cancellationToken)
        {
            StoreInspectCalls++;
            return inner.RecordCardInspectedByRoleAsync(sessionId, roleId, cardId, firstSeenAt, cancellationToken);
        }
    }

    private sealed class LedgerTabletContentWithPrivate : ITabletContent
    {
        private readonly LedgerTabletContent _inner = new();

        public string StoryTitle => _inner.StoryTitle;
        public IReadOnlyList<TabletRole> Roles => _inner.Roles;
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
            new()
            {
                CardId = "exclusive-card",
                DisplayName = "专属卡",
                Label = "专属卡",
                GroupName = "线索",
                SourceOrder = 2,
                IsAvailable = true,
            },
        ];

        public bool RequiresCardGrant(string cardId) => string.Equals(cardId, "exclusive-card", StringComparison.Ordinal);
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => _inner.RoleBooks;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure) =>
            _inner.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType) =>
            _inner.TryGetRoleSourcePage(roleId, pageNumber, out bytes, out contentType);
    }

    private static async Task InstallLedgerWriteCounterAsync(string dbPath, CancellationToken ct)
    {
        await using var conn = new SqliteConnection($"Data Source={dbPath};Pooling=False");
        await conn.OpenAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE test_ledger_writes (n INTEGER NOT NULL);
            INSERT INTO test_ledger_writes (n) VALUES (0);
            CREATE TRIGGER trg_test_ledger_insert AFTER INSERT ON epistemic_ledger
            BEGIN
                UPDATE test_ledger_writes SET n = n + 1;
            END;
            CREATE TRIGGER trg_test_ledger_update AFTER UPDATE ON epistemic_ledger
            BEGIN
                UPDATE test_ledger_writes SET n = n + 1;
            END;
            """;
        await cmd.ExecuteNonQueryAsync(ct);
    }

    private static async Task<long> ReadLedgerWriteCountAsync(string dbPath, CancellationToken ct)
    {
        await using var conn = new SqliteConnection($"Data Source={dbPath};Pooling=False");
        await conn.OpenAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT n FROM test_ledger_writes LIMIT 1";
        return Convert.ToInt64(await cmd.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture);
    }

    private sealed class LedgerTabletContent : ITabletContent
    {
        private readonly Action? _onRoleBooksRead;

        public LedgerTabletContent(Action? onRoleBooksRead = null) => _onRoleBooksRead = onRoleBooksRead;

        public string StoryTitle => "合成账本测试";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "角色甲"), new("role-2", "角色乙")];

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

        private readonly IReadOnlyDictionary<string, RoleBookText> _roleBooks =
            new Dictionary<string, RoleBookText>(StringComparer.Ordinal)
            {
                ["role-1"] = CreateBook("role-1", "角色甲的第 1 页正文"),
                ["role-2"] = CreateBook("role-2", "角色乙的第 1 页正文", "角色乙的第 2 页正文"),
            };

        private static RoleBookText CreateBook(string roleId, params string[] pageTexts) => new()
        {
            RoleId = roleId,
            Chapters =
            [
                new RoleBookChapter
                {
                    ChapterId = $"{roleId}-chapter",
                    Title = "第一章",
                    Blocks = pageTexts.Select((text, index) => new RoleBookBlock
                    {
                        BlockId = $"{roleId}-page-{index + 1}",
                        Kind = RoleBookBlockKind.Paragraph,
                        Text = text,
                        SourcePageNumber = index + 1,
                    }).ToArray(),
                },
            ],
            SourcePageAssetIds = pageTexts.Select((_, index) => $"{roleId}-page-{index + 1}").ToArray(),
        };

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks
        {
            get
            {
                _onRoleBooksRead?.Invoke();
                return _roleBooks;
            }
        }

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
