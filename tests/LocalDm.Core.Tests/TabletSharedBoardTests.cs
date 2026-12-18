using System.IO;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tests;

public sealed class TabletSharedBoardTests
{
    [Fact]
    public async Task Multi_role_collaboration_persists_to_sqlite_replays_incrementally_and_broadcasts_sse()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-shared-board-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-board-1");
            Assert.True(state.TryClaim("dev-a", "role-a"));
            Assert.True(state.TryClaim("dev-b", "role-b"));

            var feed = new EmptyFeed("session-board-1");
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource("session-board-1"),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));

            var service = new TabletSharedBoardService(state, store, stream);

            // Role A adds a sticker element and a point-array stroke.
            var idA = state.CaptureCurrentTaskIdentity("dev-a");
            var addEl = await service.AppendEventAsync(
                "dev-a",
                idA,
                "op-a-1",
                SharedBoardEventKinds.AddElement,
                JsonElementFrom(new
                {
                    element = new
                    {
                        id = "el-1",
                        kind = "card",
                        cardId = "card-1",
                        sourceLabel = "线索 · 怀表",
                        x = 120,
                        y = 200,
                        width = 180,
                        height = 240,
                    },
                }),
                ct);
            Assert.True(addEl.Ok);
            Assert.False(addEl.Deduplicated);
            Assert.Equal(1, addEl.Event!.Seq);
            Assert.Equal("role-a", addEl.Event.AuthorRoleId);

            // Idempotent replay of the same clientOpId returns seq=1 without duplicating.
            var dupEl = await service.AppendEventAsync(
                "dev-a",
                idA,
                "op-a-1",
                SharedBoardEventKinds.AddElement,
                JsonElementFrom(new
                {
                    element = new { id = "el-1", kind = "card", cardId = "card-1", x = 120, y = 200, width = 180, height = 240 },
                }),
                ct);
            Assert.True(dupEl.Ok);
            Assert.True(dupEl.Deduplicated);
            Assert.Equal(1, dupEl.Event!.Seq);

            // Role B adds a stroke (point-array JSON) and moves Role A's element (anyone can move).
            var idB = state.CaptureCurrentTaskIdentity("dev-b");
            var addStrokeB = await service.AppendEventAsync(
                "dev-b",
                idB,
                "op-b-1",
                SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new
                {
                    stroke = new
                    {
                        id = "stroke-b-1",
                        color = "#f5d76e",
                        width = 2.6,
                        points = new[]
                        {
                            new { x = 140, y = 240, width = 2.6, opacity = 1.0, timeOffset = 0.0 },
                            new { x = 210, y = 260, width = 2.6, opacity = 1.0, timeOffset = 0.02 },
                        },
                        boundElementId = "el-1",
                    },
                }),
                ct);
            Assert.True(addStrokeB.Ok);
            Assert.Equal(2, addStrokeB.Event!.Seq);
            Assert.Equal("role-b", addStrokeB.Event.AuthorRoleId);

            var moveByB = await service.AppendEventAsync(
                "dev-b",
                idB,
                "op-b-2",
                SharedBoardEventKinds.MoveElement,
                JsonElementFrom(new { elementId = "el-1", toX = 300, toY = 260, dx = 180, dy = 60 }),
                ct);
            Assert.True(moveByB.Ok);
            Assert.Equal(3, moveByB.Event!.Seq);

            // Presence update broadcasts active viewers.
            var presA = service.UpdatePresence("dev-a", idA, active: true, writing: true);
            Assert.True(presA.Ok);
            Assert.Single(presA.Viewers);
            Assert.Equal("role-a", presA.Viewers[0].RoleId);
            Assert.True(presA.Viewers[0].Writing);

            // Full replay from a fresh SessionStore instance backed by the same SQLite file.
            var reopenedStore = new SessionStore(dbPath);
            var reopenedService = new TabletSharedBoardService(state, reopenedStore, stream);
            var fullReplay = await reopenedService.ReadEventsAsync("dev-b", idB, afterSeq: 0, ct);
            Assert.True(fullReplay.Ok);
            Assert.Equal(3, fullReplay.Events.Count);
            Assert.Equal(3, fullReplay.LatestSeq);

            // Incremental afterSeq replay returns only newer events.
            var deltaReplay = await reopenedService.ReadEventsAsync("dev-b", idB, afterSeq: 1, ct);
            Assert.True(deltaReplay.Ok);
            Assert.Equal(2, deltaReplay.Events.Count);
            Assert.Equal(2, deltaReplay.Events[0].Seq);
            Assert.Equal(3, deltaReplay.Events[1].Seq);

            // SSE stream contains shared_board_event and shared_board_presence frames.
            var sse = await CaptureSseReplayAsync(stream, "dev-b", ct);
            Assert.Contains("event: shared_board_event", sse, StringComparison.Ordinal);
            Assert.Contains("stroke-b-1", sse, StringComparison.Ordinal);
            Assert.Contains("event: shared_board_presence", sse, StringComparison.Ordinal);
        }
        finally
        {
            CleanupSqlite(dbPath);
        }
    }

    [Fact]
    public async Task Takeover_rejects_old_device_and_new_device_inherits_role_authorship()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-shared-board-takeover-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-board-2");
            Assert.True(state.TryClaim("dev-old", "role-a"));

            var feed = new EmptyFeed("session-board-2");
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource("session-board-2"),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));
            var service = new TabletSharedBoardService(state, store, stream);

            var oldIdentity = state.CaptureCurrentTaskIdentity("dev-old");
            var created = await service.AppendEventAsync(
                "dev-old",
                oldIdentity,
                "op-old-1",
                SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new
                {
                    stroke = new
                    {
                        id = "stroke-a-1",
                        color = "#f4f1e6",
                        width = 2.5,
                        points = new[] { new { x = 50, y = 50 }, new { x = 100, y = 80 } },
                    },
                }),
                ct);
            Assert.True(created.Ok);

            // Release role-a (ReleaseRoleLocked) and let a new device claim role-a.
            state.ReleaseRole("role-a");
            Assert.True(state.TryClaim("dev-new", "role-a"));

            // Old device trying to write with captured identity is rejected with 409 STALE_SESSION.
            var staleWrite = await service.AppendEventAsync(
                "dev-old",
                oldIdentity,
                "op-old-stale",
                SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new
                {
                    stroke = new { id = "stroke-stale", color = "#fff", width = 2, points = new[] { new { x = 1, y = 1 } } },
                }),
                ct);
            Assert.False(staleWrite.Ok);
            Assert.Equal(409, staleWrite.HttpStatus);
            Assert.Equal("STALE_SESSION", staleWrite.Code);

            // Old device without stale identity snapshot has NO_ROLE and is rejected with 403 NO_ROLE.
            var unclaimedWrite = await service.AppendEventAsync(
                "dev-old",
                null,
                "op-old-unclaimed",
                SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new
                {
                    stroke = new { id = "stroke-stale-2", color = "#fff", width = 2, points = new[] { new { x = 1, y = 1 } } },
                }),
                ct);
            Assert.False(unclaimedWrite.Ok);
            Assert.Equal(403, unclaimedWrite.HttpStatus);
            Assert.Equal("NO_ROLE", unclaimedWrite.Code);

            // New device claiming role-a inherits authorship and CAN delete stroke-a-1.
            var newIdentity = state.CaptureCurrentTaskIdentity("dev-new");
            var deleteByNewDevice = await service.AppendEventAsync(
                "dev-new",
                newIdentity,
                "op-new-del-1",
                SharedBoardEventKinds.DeleteStroke,
                JsonElementFrom(new { strokeIds = new[] { "stroke-a-1" } }),
                ct);
            Assert.True(deleteByNewDevice.Ok);
            Assert.Equal("role-a", deleteByNewDevice.Event!.AuthorRoleId);
        }
        finally
        {
            CleanupSqlite(dbPath);
        }
    }

    [Fact]
    public async Task Cross_role_delete_is_rejected_and_deleting_sticker_only_removes_own_bound_strokes()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-shared-board-auth-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-board-3");
            Assert.True(state.TryClaim("dev-a", "role-a"));
            Assert.True(state.TryClaim("dev-b", "role-b"));

            var feed = new EmptyFeed("session-board-3");
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource("session-board-3"),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));
            var service = new TabletSharedBoardService(state, store, stream);

            var idA = state.CaptureCurrentTaskIdentity("dev-a");
            var idB = state.CaptureCurrentTaskIdentity("dev-b");

            // Role A posts a sticker + draws own bound stroke on it.
            Assert.True((await service.AppendEventAsync("dev-a", idA, "op-el", SharedBoardEventKinds.AddElement,
                JsonElementFrom(new { element = new { id = "sticker-1", kind = "sticker", x = 100, y = 100, width = 200, height = 160 } }), ct)).Ok);
            Assert.True((await service.AppendEventAsync("dev-a", idA, "op-sa", SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new { stroke = new { id = "stroke-a-bound", color = "#f4f1e6", width = 2.6, boundElementId = "sticker-1", points = new[] { new { x = 120, y = 120 }, new { x = 180, y = 140 } } } }), ct)).Ok);

            // Role B also draws a bound stroke on Role A's sticker.
            Assert.True((await service.AppendEventAsync("dev-b", idB, "op-sb", SharedBoardEventKinds.AddStroke,
                JsonElementFrom(new { stroke = new { id = "stroke-b-bound", color = "#f5d76e", width = 2.6, boundElementId = "sticker-1", points = new[] { new { x = 130, y = 150 }, new { x = 220, y = 160 } } } }), ct)).Ok);

            // Role B CANNOT delete Role A's sticker or stroke.
            var bDelEl = await service.AppendEventAsync("dev-b", idB, "op-b-del-el", SharedBoardEventKinds.DeleteElement,
                JsonElementFrom(new { elementId = "sticker-1" }), ct);
            Assert.False(bDelEl.Ok);
            Assert.Equal(403, bDelEl.HttpStatus);
            Assert.Equal("FORBIDDEN_NOT_AUTHOR", bDelEl.Code);

            var bDelStroke = await service.AppendEventAsync("dev-b", idB, "op-b-del-s", SharedBoardEventKinds.DeleteStroke,
                JsonElementFrom(new { strokeIds = new[] { "stroke-a-bound" } }), ct);
            Assert.False(bDelStroke.Ok);
            Assert.Equal(403, bDelStroke.HttpStatus);
            Assert.Equal("FORBIDDEN_NOT_AUTHOR", bDelStroke.Code);

            // Role A trying to explicitly include Role B's bound stroke in deletedStrokeIds is rejected.
            var aBadDel = await service.AppendEventAsync("dev-a", idA, "op-a-bad-del", SharedBoardEventKinds.DeleteElement,
                JsonElementFrom(new { elementId = "sticker-1", deletedStrokeIds = new[] { "stroke-a-bound", "stroke-b-bound" } }), ct);
            Assert.False(aBadDel.Ok);
            Assert.Equal(403, aBadDel.HttpStatus);
            Assert.Equal("FORBIDDEN_NOT_AUTHOR", aBadDel.Code);

            // Role A deletes own sticker: server includes ONLY stroke-a-bound, preserving stroke-b-bound.
            var aDel = await service.AppendEventAsync("dev-a", idA, "op-a-del", SharedBoardEventKinds.DeleteElement,
                JsonElementFrom(new { elementId = "sticker-1" }), ct);
            Assert.True(aDel.Ok);
            using var doc = JsonDocument.Parse(aDel.Event!.PayloadJson);
            var deletedStrokeIds = doc.RootElement.GetProperty("deletedStrokeIds").EnumerateArray().Select(e => e.GetString()).ToArray();
            Assert.Equal(["stroke-a-bound"], deletedStrokeIds);
        }
        finally
        {
            CleanupSqlite(dbPath);
        }
    }

    [Fact]
    public async Task Session_and_generation_changes_strictly_isolate_shared_board_events()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-shared-board-iso-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-iso-1");
            Assert.True(state.TryClaim("dev-a", "role-a"));

            var feed = new EmptyFeed("session-iso-1");
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource("session-iso-1"),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));
            var service = new TabletSharedBoardService(state, store, stream);

            var id1 = state.CaptureCurrentTaskIdentity("dev-a");
            var w1 = await service.AppendEventAsync("dev-a", id1, "op-1", SharedBoardEventKinds.AddElement,
                JsonElementFrom(new { element = new { id = "el-s1", kind = "text", text = "局1内容", x = 10, y = 10, width = 120, height = 60 } }), ct);
            Assert.True(w1.Ok);

            // Switch to a different session: board must be empty.
            state.SyncSession("session-iso-2");
            Assert.True(state.TryClaim("dev-a", "role-a"));
            var id2 = state.CaptureCurrentTaskIdentity("dev-a");
            var readS2 = await service.ReadEventsAsync("dev-a", id2, afterSeq: 0, ct);
            Assert.True(readS2.Ok);
            Assert.Empty(readS2.Events);

            // Same sessionId with bumped generation (store-level isolation check).
            var gen2Read = await store.ReadSharedBoardEventsAsync("session-iso-1", id1.Generation + 1, afterSeq: 0, ct);
            Assert.Empty(gen2Read);

            var gen1Read = await store.ReadSharedBoardEventsAsync("session-iso-1", id1.Generation, afterSeq: 0, ct);
            Assert.Single(gen1Read);
        }
        finally
        {
            CleanupSqlite(dbPath);
        }
    }

    private static JsonElement JsonElementFrom(object value)
    {
        var json = JsonSerializer.Serialize(value);
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }

    private static async Task<string> CaptureSseReplayAsync(
        TabletEventStream stream,
        string deviceKey,
        CancellationToken ct)
    {
        using var subCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var body = new MemoryStream();
        var httpContext = new DefaultHttpContext { RequestAborted = subCts.Token };
        httpContext.Items[TabletSessions.CookieName] = deviceKey;
        httpContext.Request.Headers["Last-Event-ID"] = "0";
        httpContext.Response.Body = body;

        var task = stream.StreamAsync(httpContext);
        await Task.Delay(80, ct);
        subCts.Cancel();
        try { await task; } catch (OperationCanceledException) { }
        return Encoding.UTF8.GetString(body.ToArray());
    }

    private static SpikeTabletContent NewContent() => new(new TabletSpikeData
    {
        Roles =
        [
            new TabletRole("role-a", "林小姐"),
            new TabletRole("role-b", "陆先生"),
        ],
        Cards =
        [
            new TabletSpikeCard("card-1", "怀表", "书房", 1),
        ],
        AssetRoot = Path.GetTempPath(),
        StoryTitle = "测试剧本",
        RoleBooks = new Dictionary<string, RoleBookText>
        {
            ["role-a"] = new() { RoleId = "role-a", Chapters = [] },
            ["role-b"] = new() { RoleId = "role-b", Chapters = [] },
        },
    });

    private static void CleanupSqlite(string path)
    {
        foreach (var candidate in new[] { path, path + "-wal", path + "-shm" })
        {
            try { if (File.Exists(candidate)) File.Delete(candidate); } catch { }
        }
    }

    private sealed class StaticUiSource(string sessionId) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(new TabletUiProjection
            {
                SessionId = sessionId,
                Title = "测试剧本",
                State = "Playing",
                Revision = 1,
                PhaseId = "p1",
                PhaseTitle = "第一幕",
                PhaseIndex = 0,
                PhaseCount = 2,
                Phases = [],
                Controls = [],
                ControlsNote = "",
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            });
    }

    private sealed class EmptyFeed(string sessionId) : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = sessionId, Messages = [], NextSequence = 0 });
    }

    private sealed class NoopSpeech : ITabletSpeech
    {
        public bool IsBusy => false;
        public bool IsSpeaking => false;
        public float SpeechSpeed { get; set; } = 1.0f;
        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text) =>
            Task.FromResult(TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession));
        public bool StopSpeaking() => false;
    }
}
