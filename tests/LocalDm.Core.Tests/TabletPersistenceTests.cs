using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletPersistenceTests
{
    [Fact]
    public async Task Role_progress_endpoint_persists_to_sqlite_and_restores_across_host_reload()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-progress-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        var dbPath = Path.Combine(tempDir, "sessions.db");
        try
        {
            var content = NewRoleContent();
            var feed = new FixedSessionFeedSource("session-persist-1");

            // Host instance 1: claim role and POST /tablet/role/progress
            using (var store1 = new SessionStore(dbPath))
            {
                await store1.InitializeAsync(ct);
                var app1 = TabletWebHost.Create(
                    content,
                    feed,
                    ["--urls", "http://127.0.0.1:0"],
                    tempDir,
                    readingProgressStore: store1);
                await app1.StartAsync(ct);
                try
                {
                    var baseUrl = app1.Urls.Single();
                    using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                    client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-progress-1");

                    var claimResp = await client.PostAsync("/tablet/claim?roleId=role-a", null, ct);
                    Assert.Equal(HttpStatusCode.OK, claimResp.StatusCode);

                    var getInitial = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                    var identity = JsonSerializer.Deserialize<TabletTaskIdentity>(
                        getInitial.GetProperty("identity").GetRawText(),
                        new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

                    var postResp = await client.PostAsJsonAsync(
                        "/tablet/role/progress",
                        new ReadingProgressRequest(
                            CharacterOffset: 4280,
                            FontSize: 22,
                            LineSpacing: ReadingSettings.SpacingLoose,
                            FocusMode: true)
                        {
                            PreferText = true,
                            SourcePageNumber = 3,
                            Columns = 1,
                            Identity = identity,
                        },
                        ct);
                    Assert.Equal(HttpStatusCode.OK, postResp.StatusCode);
                }
                finally
                {
                    await app1.StopAsync(CancellationToken.None);
                    await app1.DisposeAsync();
                }
            }

            // Host instance 2 (simulated restart with fresh TabletSpikeState and fresh SessionStore):
            using (var store2 = new SessionStore(dbPath))
            {
                await store2.InitializeAsync(ct);
                var app2 = TabletWebHost.Create(
                    content,
                    feed,
                    ["--urls", "http://127.0.0.1:0"],
                    tempDir,
                    readingProgressStore: store2);
                await app2.StartAsync(ct);
                try
                {
                    var baseUrl = app2.Urls.Single();
                    using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                    client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-progress-2");

                    var claimResp = await client.PostAsync("/tablet/claim?roleId=role-a", null, ct);
                    Assert.Equal(HttpStatusCode.OK, claimResp.StatusCode);

                    var restored = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                    Assert.Equal(4280, restored.GetProperty("characterOffset").GetInt64());
                    var settings = restored.GetProperty("settings");
                    Assert.Equal(22, settings.GetProperty("fontSize").GetInt32());
                    Assert.Equal(ReadingSettings.SpacingLoose, settings.GetProperty("lineSpacing").GetString());
                    Assert.True(settings.GetProperty("focusMode").GetBoolean());
                    Assert.True(settings.GetProperty("preferText").GetBoolean());
                    Assert.Equal(3, settings.GetProperty("sourcePageNumber").GetInt32());
                    Assert.Equal(1, settings.GetProperty("columns").GetInt32());
                }
                finally
                {
                    await app2.StopAsync(CancellationToken.None);
                    await app2.DisposeAsync();
                }
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task Restart_and_replay_keeping_seats_clear_cached_reading_progress()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-restart-progress-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        var dbPath = Path.Combine(tempDir, "sessions.db");
        try
        {
            const string reusedSessionId = "session-reused-1";
            var content = NewRoleContent();
            var feed = new FixedSessionFeedSource(reusedSessionId);

            using var store = new SessionStore(dbPath);
            await store.InitializeAsync(ct);
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", "http://127.0.0.1:0"],
                tempDir,
                readingProgressStore: store);
            await app.StartAsync(ct);
            try
            {
                var baseUrl = app.Urls.Single();
                var spikeState = app.Services.GetRequiredService<TabletSpikeState>();
                using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-restart-1");

                // 1. Claim role and save reading progress at page 3, offset 4280
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
                var initial = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                var identity = JsonSerializer.Deserialize<TabletTaskIdentity>(
                    initial.GetProperty("identity").GetRawText(),
                    new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

                var postResp = await client.PostAsJsonAsync(
                    "/tablet/role/progress",
                    new ReadingProgressRequest(4280, 22, ReadingSettings.SpacingLoose, true)
                    {
                        PreferText = true,
                        SourcePageNumber = 3,
                        Columns = 1,
                        Identity = identity,
                    },
                    ct);
                Assert.Equal(HttpStatusCode.OK, postResp.StatusCode);

                // 2. Full restart: delete SQLite session + ResetAllAndRaiseChangedAsync
                await store.DeleteSessionAsync(reusedSessionId, ct);
                await spikeState.ResetAllAndRaiseChangedAsync();

                // Reclaim same role under same deterministic session ID -> must start at offset 0, page 1
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
                var afterRestart = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                Assert.Equal(0, afterRestart.GetProperty("characterOffset").GetInt64());
                Assert.Equal(1, afterRestart.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());

                // 3. Save progress again, then replay keeping seats
                var identity2 = JsonSerializer.Deserialize<TabletTaskIdentity>(
                    afterRestart.GetProperty("identity").GetRawText(),
                    new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(
                    "/tablet/role/progress",
                    new ReadingProgressRequest(3100, 20, ReadingSettings.SpacingRelaxed, false)
                    {
                        SourcePageNumber = 2,
                        Identity = identity2,
                    },
                    ct)).StatusCode);

                await store.DeleteSessionAsync(reusedSessionId, ct);
                await spikeState.ResetForReplayKeepingSeatsAsync();

                // Seated device starts at offset 0, page 1
                var afterReplaySeated = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                Assert.Equal(0, afterReplaySeated.GetProperty("characterOffset").GetInt64());
                Assert.Equal(1, afterReplaySeated.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());

                // Reclaiming role on another device also starts at offset 0, page 1 (cache cleared)
                using var client2 = new HttpClient { BaseAddress = new Uri(baseUrl) };
                client2.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-restart-2");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client2.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
                var afterReclaim = await client2.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                Assert.Equal(0, afterReclaim.GetProperty("characterOffset").GetInt64());
                Assert.Equal(1, afterReclaim.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());
            }
            finally
            {
                await app.StopAsync(CancellationToken.None);
                await app.DisposeAsync();
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task Concurrent_role_progress_write_during_session_transition_returns_409_and_inserts_no_row()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-progress-race-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        var dbPath = Path.Combine(tempDir, "sessions.db");
        try
        {
            const string sessionId = "session-race-1";
            var switchable = new SwitchableTabletContent();
            switchable.Set(NewRoleContent());
            var feed = new FixedSessionFeedSource(sessionId);

            using var store = new SessionStore(dbPath);
            await store.InitializeAsync(ct);

            var persistEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var allowPersistContinue = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var delayedStore = new DelayedReadingProgressStore(store, persistEntered, allowPersistContinue);

            var app = TabletWebHost.Create(
                switchable,
                feed,
                ["--urls", "http://127.0.0.1:0"],
                tempDir,
                readingProgressStore: delayedStore);
            await app.StartAsync(ct);
            try
            {
                var baseUrl = app.Urls.Single();
                using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-race-1");

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
                var initial = await client.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
                var identity = JsonSerializer.Deserialize<TabletTaskIdentity>(
                    initial.GetProperty("identity").GetRawText(),
                    new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

                // Start POST /tablet/role/progress which pauses before SQLite commit
                var postTask = client.PostAsJsonAsync(
                    "/tablet/role/progress",
                    new ReadingProgressRequest(5000, 22, ReadingSettings.SpacingLoose, true)
                    {
                        SourcePageNumber = 3,
                        Identity = identity,
                    },
                    ct);

                await persistEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

                // Begin session transition and delete session before the in-flight write resumes
                switchable.BeginSessionTransition();
                await store.DeleteSessionAsync(sessionId, ct);

                allowPersistContinue.TrySetResult();
                var response = await postTask;

                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                var body = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
                Assert.Equal("STALE_CONTEXT", body.GetProperty("code").GetString());

                // No row should have been inserted into role_reading_progress
                var saved = await store.LoadReadingProgressAsync(sessionId, "role-a", ct);
                Assert.Null(saved);
            }
            finally
            {
                await app.StopAsync(CancellationToken.None);
                await app.DisposeAsync();
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    private sealed class DelayedReadingProgressStore(
        IReadingProgressStore inner,
        TaskCompletionSource entered,
        TaskCompletionSource allowContinue) : IReadingProgressStore
    {
        public Task SaveReadingProgressAsync(
            string sessionId,
            string roleId,
            long characterOffset,
            ReadingSettings settings,
            CancellationToken cancellationToken) =>
            inner.SaveReadingProgressAsync(sessionId, roleId, characterOffset, settings, cancellationToken);

        public async Task<bool> SaveReadingProgressAsync(
            string sessionId,
            string roleId,
            long characterOffset,
            ReadingSettings settings,
            Func<bool> isCurrent,
            ConditionalReadingProgressCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            entered.TrySetResult();
            await allowContinue.Task.WaitAsync(cancellationToken);
            return await inner.SaveReadingProgressAsync(
                sessionId, roleId, characterOffset, settings, isCurrent, commitIfCurrent, cancellationToken);
        }

        public Task<RoleReadingProgressRecord?> LoadReadingProgressAsync(
            string sessionId, string roleId, CancellationToken cancellationToken) =>
            inner.LoadReadingProgressAsync(sessionId, roleId, cancellationToken);

        public Task<IReadOnlyDictionary<string, RoleReadingProgressRecord>> LoadSessionReadingProgressAsync(
            string sessionId, CancellationToken cancellationToken) =>
            inner.LoadSessionReadingProgressAsync(sessionId, cancellationToken);
    }

    [Fact]
    public async Task Private_audio_played_awaits_persistence_with_cue_phase_id_and_surfaces_storage_failure()
    {
        var ct = TestContext.Current.CancellationToken;
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-audio-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        var dbPath = Path.Combine(tempDir, "sessions.db");
        var audioFile = Path.Combine(tempDir, "cue-1.mp3");
        await File.WriteAllBytesAsync(audioFile, [0x49, 0x44, 0x33, 0x03], ct);

        try
        {
            var content = NewRoleContent();
            var feed = new FixedSessionFeedSource("session-audio-1");
            var cue = new TabletAudioCue(
                CueId: "cue-secret-1",
                FilePath: audioFile,
                ContentType: "audio/mpeg",
                TargetRoleId: "role-a",
                Label: "密语音频",
                PhaseId: "phase-cue-origin");
            var audioLibrary = new SingleCueAudioLibrary(cue);
            var whisper = new SingleDeliveryWhisper("cue-secret-1", "role-a", deliverySequence: 7);

            // 1. Success path: awaits SQLite write with the cue's PhaseId (not current phase)
            using (var store = new SessionStore(dbPath))
            {
                await store.InitializeAsync(ct);
                var recordedPhases = new List<string>();
                var app = TabletWebHost.Create(
                    content,
                    feed,
                    ["--urls", "http://127.0.0.1:0"],
                    tempDir,
                    whisper: whisper,
                    audioLibrary: audioLibrary,
                    persistPrivateAudioPlayed: async (sessionId, phaseId, cueId, roleId, token) =>
                    {
                        recordedPhases.Add(phaseId);
                        await store.MarkPrivateAudioPlayedAsync(
                            sessionId,
                            phaseId,
                            cueId,
                            roleId,
                            DateTimeOffset.UtcNow,
                            token);
                    });
                await app.StartAsync(ct);
                try
                {
                    var baseUrl = app.Urls.Single();
                    using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                    client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-audio-1");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);

                    var resp = await client.PostAsync("/tablet/audio/cue-secret-1/played?deliveryId=7", null, ct);
                    Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

                    Assert.Equal(["phase-cue-origin"], recordedPhases);
                    var persisted = await store.ReadPrivateAssetDispatchesAsync("session-audio-1", ct);
                    var row = Assert.Single(persisted);
                    Assert.Equal("phase-cue-origin", row.PhaseId);
                    Assert.Equal("cue-secret-1", row.AssetId);
                    Assert.Equal("role-a", row.RoleId);
                    Assert.NotNull(row.PlayedAt);
                }
                finally
                {
                    await app.StopAsync(CancellationToken.None);
                    await app.DisposeAsync();
                }
            }

            // 2. Failure path: storage throws -> endpoint returns 500 STORAGE_FAILED and does NOT mark in-memory receipt
            {
                var app = TabletWebHost.Create(
                    content,
                    feed,
                    ["--urls", "http://127.0.0.1:0"],
                    tempDir,
                    whisper: whisper,
                    audioLibrary: audioLibrary,
                    persistPrivateAudioPlayed: (_, _, _, _, _) =>
                        Task.FromException(new IOException("simulated sqlite disk full")));
                await app.StartAsync(ct);
                try
                {
                    var baseUrl = app.Urls.Single();
                    using var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
                    client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "dev-audio-2");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);

                    var resp = await client.PostAsync("/tablet/audio/cue-secret-1/played?deliveryId=7", null, ct);
                    Assert.Equal(HttpStatusCode.InternalServerError, resp.StatusCode);
                    var body = await resp.Content.ReadFromJsonAsync<JsonElement>(ct);
                    Assert.False(body.GetProperty("ok").GetBoolean());
                    Assert.Equal("STORAGE_FAILED", body.GetProperty("code").GetString());

                    var receipts = app.Services.GetRequiredService<TabletAudioReceipts>();
                    var state = app.Services.GetRequiredService<TabletSpikeState>();
                    Assert.Empty(receipts.PlayedRoles(state.ContentGeneration, "session-audio-1", "cue-secret-1"));
                }
                finally
                {
                    await app.StopAsync(CancellationToken.None);
                    await app.DisposeAsync();
                }
            }
        }
        finally
        {
            try { Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void SetCardGrant_creates_missing_parent_directory_and_persists_without_leaving_temp_files()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-grants-{Guid.NewGuid():N}");
        var nestedDir = Path.Combine(tempDir, "nested", "grants");
        var grantStorePath = Path.Combine(nestedDir, "tablet-card-grants.json");
        try
        {
            var content = NewPrivateCardContent();
            var state = new TabletSpikeState(content, grantStorePath);
            Assert.True(state.TryClaim("dev-grant-fresh-01", "role-a"));
            Assert.True(state.SetSessionStarted("session-grants-1", true, "session-grants-1"));

            Assert.True(state.SetCardGrant("private-card-1", "role-a", true));
            Assert.True(state.HasCardGrant("private-card-1", "role-a"));
            Assert.True(File.Exists(grantStorePath));
            Assert.Empty(Directory.GetFiles(nestedDir, "*.tmp"));

            // Reload into a fresh state instance and verify persistence.
            var reloaded = new TabletSpikeState(content, grantStorePath);
            Assert.True(reloaded.SetSessionStarted("session-grants-1", true, "session-grants-1"));
            Assert.True(reloaded.HasCardGrant("private-card-1", "role-a"));
        }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void SetCardGrant_cleans_up_temp_file_and_rolls_back_when_target_cannot_be_replaced()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-grants-fail-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        var grantStorePath = Path.Combine(tempDir, "tablet-card-grants.json");
        Directory.CreateDirectory(grantStorePath);
        try
        {
            var state = new TabletSpikeState(NewPrivateCardContent(), grantStorePath);
            Assert.True(state.TryClaim("dev-grant-fail-01", "role-a"));
            Assert.True(state.SetSessionStarted("session-grants-fail", true, "session-grants-fail"));

            Assert.False(state.SetCardGrant("private-card-1", "role-a", true));
            Assert.False(state.HasCardGrant("private-card-1", "role-a"));
            Assert.Empty(Directory.GetFiles(tempDir, "*.tmp"));
        }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void SaveAdmins_cleans_up_temp_file_when_write_fails_after_creating_temp_file()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-admins-fail-{Guid.NewGuid():N}");
        var grantStorePath = Path.Combine(tempDir, "tablet-card-grants.json");
        string? failedTempPath = null;
        var failWrite = false;
        try
        {
            var state = new TabletSpikeState(
                NewPrivateCardContent(),
                grantStorePath,
                (tempPath, json) =>
                {
                    if (failWrite)
                    {
                        failedTempPath = tempPath;
                        File.WriteAllText(tempPath, "{\"partial\":true");
                        throw new IOException("simulated admin write failure");
                    }
                    File.WriteAllText(tempPath, json);
                });

            const string deviceKey = "app-admin-cleanup-0123456789";
            const string secret = "abcdef0123456789abcdef0123456789";
            Assert.True(state.AuthenticateDevice(deviceKey, secret));
            state.TouchDevice(deviceKey);
            Assert.True(state.TryClaim(deviceKey, "role-a"));
            var self = Assert.Single(state.ConnectedDevices(deviceKey), d => d.IsSelf);

            Assert.True(state.SetDeviceAdmin(self.Id, true));
            Assert.True(state.IsAdmin(deviceKey));

            failWrite = true;
            Assert.False(state.ClearAdmins());
            Assert.True(state.IsAdmin(deviceKey));
            Assert.NotNull(failedTempPath);
            Assert.False(File.Exists(failedTempPath));
            Assert.Empty(Directory.GetFiles(tempDir, "*.tmp"));
        }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void TabletHostIdentity_creates_missing_parent_directory_and_leaves_no_temp_files()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-hostid-{Guid.NewGuid():N}");
        var nestedRoot = Path.Combine(tempDir, "fresh", "root");
        try
        {
            var first = TabletHostIdentity.LoadOrCreate(nestedRoot);
            var second = TabletHostIdentity.LoadOrCreate(nestedRoot);

            Assert.Equal(first, second);
            Assert.True(File.Exists(Path.Combine(nestedRoot, TabletHostIdentity.FileName)));
            Assert.Empty(Directory.GetFiles(nestedRoot, "*.tmp"));
        }
        finally
        {
            try { if (Directory.Exists(tempDir)) Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    private static ITabletContent NewPrivateCardContent() => new PrivateCardGrantContent();

    private sealed class PrivateCardGrantContent : ITabletContent
    {
        public string StoryTitle => "原子持久化测试本";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-a", "角色甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new()
            {
                CardId = "private-card-1",
                DisplayName = "密信",
                Label = "密信",
                GroupName = "个人材料",
                SourceOrder = 1,
                IsAvailable = true,
            },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-a"] = new() { RoleId = "role-a", Chapters = [] },
        };

        public bool RequiresCardGrant(string cardId) => string.Equals(cardId, "private-card-1", StringComparison.Ordinal);

        public string? GetCardRecipientRoleId(string cardId) =>
            string.Equals(cardId, "private-card-1", StringComparison.Ordinal) ? "role-a" : null;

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

    private static SpikeTabletContent NewRoleContent() => new(new TabletSpikeData
    {
        Roles = [new TabletRole("role-a", "角色甲")],
        Cards = [],
        AssetRoot = Path.GetTempPath(),
        StoryTitle = "持久化测试本",
        RoleBooks = new Dictionary<string, RoleBookText>
        {
            ["role-a"] = new()
            {
                RoleId = "role-a",
                Chapters = [],
                SourcePageAssetIds = ["p1", "p2", "p3", "p4"],
            },
        },
    });

    private sealed class FixedSessionFeedSource(string sessionId) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = sessionId, Messages = [], NextSequence = 0 });
    }

    private sealed class SingleCueAudioLibrary(TabletAudioCue cue) : ITabletAudioLibrary
    {
        public bool TryFind(string cueId, out TabletAudioCue found)
        {
            if (string.Equals(cueId, cue.CueId, StringComparison.Ordinal))
            {
                found = cue;
                return true;
            }

            found = null!;
            return false;
        }
    }

    private sealed class SingleDeliveryWhisper(string cueId, string roleId, long deliverySequence) : ITabletWhisper
    {
        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(string sessionId, string targetRoleId, CancellationToken cancellationToken)
        {
            if (!string.Equals(targetRoleId, roleId, StringComparison.Ordinal))
            {
                return Task.FromResult<IReadOnlyList<PrivateMessage>>([]);
            }

            IReadOnlyList<PrivateMessage> messages =
            [
                new PrivateMessage
                {
                    Sequence = deliverySequence,
                    Role = PrivateMessageRole.Assistant,
                    Content = "专属音频已送达",
                    CreatedAt = DateTimeOffset.UtcNow,
                    Blocks =
                    [
                        new AudioClipChatBlock
                        {
                            CueId = cueId,
                            Label = "密语音频",
                            Url = $"/tablet/audio/{cueId}",
                            TargetRoleId = roleId,
                        },
                    ],
                },
            ];
            return Task.FromResult(messages);
        }

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string targetRoleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            Task.FromResult<PrivateMessage?>(null);
    }
}
