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
