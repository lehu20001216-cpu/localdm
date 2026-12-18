using System.IO;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Http;

namespace LocalDm.Tests;

public sealed class TabletShareCardWhisperTests
{
    [Fact]
    public async Task ShareCardAsync_delivers_to_target_role_and_records_sender_without_ai_reply_or_third_party_leak()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-share-card-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-share-1");
            Assert.True(state.TryClaim("dev-a", "role-a"));
            Assert.True(state.TryClaim("dev-b", "role-b"));
            Assert.True(state.TryClaim("dev-c", "role-c"));

            var feed = new EmptyFeed();
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource(),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));

            var whisperPort = new StoreBackedWhisper(store);
            var service = new TabletWhisperService(state, whisperPort, stream, feed);

            var senderIdentity = state.CaptureCurrentTaskIdentity("dev-a");
            var sessionId = senderIdentity.SessionId;
            var result = await service.ShareCardAsync("dev-a", senderIdentity, "role-b", "card-1", ct);

            Assert.True(result.Ok);
            Assert.Equal(200, result.HttpStatus);
            Assert.Equal("已通过私聊发给 陆先生", result.Message);
            Assert.Equal(0, whisperPort.ReplyCallCount);
            Assert.NotNull(result.TargetMessage);
            Assert.NotNull(result.SenderMessage);

            // Target role receives incoming whisper with card block, no AI reply.
            var targetHistory = await store.ReadPrivateMessagesAsync(sessionId, "role-b", ct);
            var received = Assert.Single(targetHistory);
            Assert.Equal(PrivateMessageRole.Assistant, received.Role);
            Assert.Contains("林小姐给你看了一条线索", received.Content, StringComparison.Ordinal);
            Assert.Contains("怀表", received.Content, StringComparison.Ordinal);
            var targetCardBlock = Assert.IsType<ClueCardChatBlock>(Assert.Single(received.Blocks!, b => b is ClueCardChatBlock));
            Assert.Equal("card-1", Assert.Single(targetCardBlock.Cards).CardId);

            // Sender role gets a single user-side record (for 「相关记录」), zero assistant reply.
            var senderHistory = await store.ReadPrivateMessagesAsync(sessionId, "role-a", ct);
            var sent = Assert.Single(senderHistory);
            Assert.Equal(PrivateMessageRole.User, sent.Role);
            Assert.Contains("陆先生", sent.Content, StringComparison.Ordinal);
            var senderCardBlock = Assert.IsType<ClueCardChatBlock>(Assert.Single(sent.Blocks!, b => b is ClueCardChatBlock));
            Assert.Equal("card-1", Assert.Single(senderCardBlock.Cards).CardId);

            // Unrelated role C receives nothing.
            var roleCHistory = await store.ReadPrivateMessagesAsync(sessionId, "role-c", ct);
            Assert.Empty(roleCHistory);

            // Target device SSE stream receives the whisper event; unrelated role C does not.
            var sseB = await CaptureSseReplayAsync(stream, "dev-b", ct);
            Assert.Contains("event: whisper", sseB, StringComparison.Ordinal);
            Assert.Contains("林小姐给你看了一条线索", sseB, StringComparison.Ordinal);
            Assert.Contains("card-1", sseB, StringComparison.Ordinal);

            var sseC = await CaptureSseReplayAsync(stream, "dev-c", ct);
            Assert.DoesNotContain("林小姐给你看了一条线索", sseC, StringComparison.Ordinal);
            Assert.DoesNotContain("card-1", sseC, StringComparison.Ordinal);
        }
        finally
        {
            TryDeleteFile(dbPath);
            TryDeleteFile(dbPath + "-wal");
            TryDeleteFile(dbPath + "-shm");
        }
    }

    [Fact]
    public async Task ShareCardAsync_rejects_self_target_unknown_target_recalled_card_and_stale_identity()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-share-card-err-{Guid.NewGuid():N}.db");
        try
        {
            var store = new SessionStore(dbPath);
            var content = NewContent();
            var state = new TabletSpikeState(content);
            state.SyncSession("session-share-2");
            Assert.True(state.TryClaim("dev-a", "role-a"));
            Assert.True(state.TryClaim("dev-b", "role-b"));

            var feed = new EmptyFeed();
            var speech = new TabletSpeechService(state, new NoopSpeech(), TimeProvider.System, feed);
            using var stream = new TabletEventStream(
                new StaticUiSource(),
                feed,
                speech,
                state,
                fallbackPollInterval: TimeSpan.FromMinutes(5));

            var whisperPort = new StoreBackedWhisper(store);
            var service = new TabletWhisperService(state, whisperPort, stream, feed);

            var noSession = await service.ShareCardAsync(null, null, "role-b", "card-1", ct);
            Assert.Equal(401, noSession.HttpStatus);
            Assert.Equal("NO_SESSION_KEY", noSession.Code);

            var unclaimed = await service.ShareCardAsync("dev-unclaimed", null, "role-b", "card-1", ct);
            Assert.Equal(403, unclaimed.HttpStatus);
            Assert.Equal("NO_ROLE", unclaimed.Code);

            var identityA = state.CaptureCurrentTaskIdentity("dev-a");

            var selfTarget = await service.ShareCardAsync("dev-a", identityA, "role-a", "card-1", ct);
            Assert.Equal(400, selfTarget.HttpStatus);
            Assert.Equal("SELF_TARGET", selfTarget.Code);

            var unknownTarget = await service.ShareCardAsync("dev-a", identityA, "role-nonexistent", "card-1", ct);
            Assert.Equal(400, unknownTarget.HttpStatus);
            Assert.Equal("INVALID_TARGET", unknownTarget.Code);

            var emptyCard = await service.ShareCardAsync("dev-a", identityA, "role-b", "   ", ct);
            Assert.Equal(400, emptyCard.HttpStatus);
            Assert.Equal("EMPTY_CARD", emptyCard.Code);

            var unknownCard = await service.ShareCardAsync("dev-a", identityA, "role-b", "card-missing", ct);
            Assert.False(unknownCard.Ok);

            // Stale identity after releasing role.
            state.Release("dev-a");
            var stale = await service.ShareCardAsync("dev-a", identityA, "role-b", "card-1", ct);
            Assert.Equal(409, stale.HttpStatus);
            Assert.Equal("STALE_SESSION", stale.Code);

            Assert.Empty(await store.ReadPrivateMessagesAsync(identityA.SessionId, "role-a", ct));
            Assert.Empty(await store.ReadPrivateMessagesAsync(identityA.SessionId, "role-b", ct));
        }
        finally
        {
            TryDeleteFile(dbPath);
            TryDeleteFile(dbPath + "-wal");
            TryDeleteFile(dbPath + "-shm");
        }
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
            new TabletRole("role-c", "周医生"),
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
            ["role-c"] = new() { RoleId = "role-c", Chapters = [] },
        },
    });

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // ignore cleanup races
        }
    }

    private sealed class StoreBackedWhisper(IPrivateMessageStore store) : ITabletWhisper
    {
        public int ReplyCallCount { get; private set; }

        public Task<IReadOnlyList<PrivateMessage>> ReadAsync(
            string sessionId,
            string roleId,
            CancellationToken cancellationToken) =>
            store.ReadPrivateMessagesAsync(sessionId, roleId, cancellationToken);

        public Task<PrivateMessage?> ReplyAsync(
            string sessionId,
            string roleId,
            string text,
            ConditionalWhisperCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            ReplyCallCount++;
            throw new InvalidOperationException("ShareCardAsync must never trigger ReplyAsync.");
        }

        public Task<TabletShareCardMessages?> ShareCardAsync(
            string sessionId,
            string senderRoleId,
            string senderRoleName,
            string targetRoleId,
            string targetRoleName,
            ClueCardRef card,
            ConditionalShareCardCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            var cardLabel = string.IsNullOrWhiteSpace(card.Label) ? card.CardId : card.Label.Trim();
            var targetText = $"{senderRoleName}给你看了一条线索「{cardLabel}」";
            var senderText = $"我给 {targetRoleName} 看了线索「{cardLabel}」";
            var targetBlocks = PlayerMessageBlocks.Build(targetText, [card]);
            var senderBlocks = PlayerMessageBlocks.Build(senderText, [card]);
            return commitIfCurrent((isCurrent, commit) => store.TryAppendPrivateCardShareAsync(
                sessionId,
                senderRoleId,
                senderText,
                senderBlocks,
                targetRoleId,
                targetText,
                targetBlocks,
                isCurrent,
                commit,
                cancellationToken));
        }
    }

    private sealed class StaticUiSource : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(new TabletUiProjection
            {
                SessionId = "session-share-1",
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

    private sealed class EmptyFeed : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "session-share-1", Messages = [], NextSequence = 0 });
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
