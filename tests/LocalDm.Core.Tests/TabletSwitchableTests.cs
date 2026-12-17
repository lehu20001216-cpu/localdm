using System.Net;
using System.Text.Json;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

/// <summary>平板内容热切换：换剧本时清空全部认领，没装好时不拿别的图顶替。</summary>
public sealed class TabletSwitchableTests
{
    [Fact]
    public async Task Switching_content_clears_every_claim_and_reports_state()
    {
        var content = new SwitchableTabletContent();
        var state = new TabletSpikeState(content);

        Assert.Equal(TabletStoryState.None, state.StoryState);
        Assert.Empty(state.Roles);

        await content.SetPreparingAsync(state, "甲");
        Assert.Equal(TabletStoryState.Preparing, state.StoryState);
        Assert.Equal("甲", content.StoryTitle);

        await content.SetAsync(state, new FakeContent());
        Assert.Equal(TabletStoryState.Ready, state.StoryState);
        Assert.True(state.TryClaim("k1", "r1"));
        Assert.Contains("r1", state.ClaimedRoles);

        await content.SetNoneAsync(state);
        Assert.Empty(state.ClaimedRoles);
        Assert.Null(state.Session("k1").RoleId);
        Assert.Equal(TabletStoryState.None, state.StoryState);
    }

    [Fact]
    public void Empty_content_never_serves_images()
    {
        var content = new SwitchableTabletContent();

        Assert.False(content.TryGetCardImage("x", TabletCardSide.Front, out _, out _, out var failure));
        Assert.Equal(TabletQueryFailure.NotFound, failure);
        Assert.False(content.TryGetRoleSourcePage("r1", 1, out _, out _));
    }

    [Fact]
    public async Task Transition_waits_for_claim_mutation_gate_before_ending_and_clears_stale_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent(withPrivateCard: true));
        var state = new TabletSpikeState(content);

        Assert.True(state.TryClaim("dev-1", "r1"));
        Assert.True(state.SetSessionStarted("s-1", true, "s-1"));
        Assert.True(state.SetCardGrant("card-1", "r1", true));
        var cardViewStatus = state.TryUpdateCardView(
            "dev-1",
            "card-1",
            seen: true,
            showBack: false,
            expectedVersion: 0,
            sessionId: "s-1",
            generation: state.ContentGeneration,
            authoritativeSessionId: "s-1",
            out _,
            out _,
            out _);
        Assert.Equal(TabletSpikeState.CardViewUpdateStatus.Updated, cardViewStatus);
        Assert.True(state.HasCardGrant("card-1", "r1"));

        var identity = state.CaptureTaskIdentity("s-1", "dev-1");
        var gateAcquired = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var transitionEnded = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // 通过私聊提交回调占住 _claimMutationGate，验证切换过渡期不会提前 EndSessionTransition。
        var inflightWrite = Task.Run(() => state.TryCommitWhisperAsync(
            identity,
            "dev-1",
            (isCurrent, commitGate) =>
            {
                commitGate(() => true, () =>
                {
                    gateAcquired.TrySetResult();
                    releaseGate.Task.GetAwaiter().GetResult();
                });
                return Task.FromResult<PrivateMessage?>(null);
            },
            ct), ct);

        await gateAcquired.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);
        var genBefore = state.ContentGeneration;

        var switchTask = Task.Run(async () =>
        {
            content.BeginSessionTransition();
            try
            {
                await content.SetNoneAsync(state);
                content.SetPreparing("下一本");
                state.RaiseChanged();
                content.Set(new FakeContent(withPrivateCard: true));
                state.SyncReadyContent();
            }
            finally
            {
                content.EndSessionTransition();
                transitionEnded.TrySetResult();
            }
        }, ct);

        // 等待短暂时间确认过渡期仍在进行、未提前结束。
        await Task.Delay(50, ct);
        Assert.True(content.IsTransitioning);
        Assert.False(transitionEnded.Task.IsCompleted);
        Assert.Equal(genBefore, state.ContentGeneration);

        releaseGate.TrySetResult();
        await Task.WhenAll(inflightWrite, switchTask).WaitAsync(TimeSpan.FromSeconds(5), ct);

        Assert.False(content.IsTransitioning);
        Assert.True(transitionEnded.Task.IsCompleted);
        Assert.Equal(genBefore + 1, state.ContentGeneration);
        Assert.Empty(state.ClaimedRoles);
        Assert.False(state.HasCardGrant("card-1", "r1"));
        Assert.Empty(state.CapturePublicTaskState("s-1").CardViews);
    }

    [Fact]
    public async Task Keep_seats_transition_clears_views_grants_and_opened_pages_before_ending_while_preserving_seats_and_admin()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent(withPrivateCard: true));
        var state = new TabletSpikeState(content);

        Assert.True(state.AuthenticateDevice("dev-1", null));
        Assert.True(state.TryClaim("dev-1", "r1"));
        Assert.True(state.SetRoleAdmin("r1", true));
        Assert.True(state.SetSessionStarted("s-1", true, "s-1"));
        Assert.True(state.OpenPage("dev-1", 1));
        Assert.True(state.SetCardGrant("card-1", "r1", true));
        var cardViewStatus = state.TryUpdateCardView(
            "dev-1",
            "card-1",
            seen: true,
            showBack: false,
            expectedVersion: 0,
            sessionId: "s-1",
            generation: state.ContentGeneration,
            authoritativeSessionId: "s-1",
            out _,
            out _,
            out _);
        Assert.Equal(TabletSpikeState.CardViewUpdateStatus.Updated, cardViewStatus);

        var genBefore = state.ContentGeneration;
        var prewarmCount = 0;
        var prewarmGeneration = -1;
        state.CardsPrewarmRequested += (_, gen, _) =>
        {
            prewarmCount++;
            prewarmGeneration = gen;
        };

        content.BeginSessionTransition();
        try
        {
            await content.SetKeepingSeatsAsync(state, new FakeContent(withPrivateCard: true));
            Assert.True(content.IsTransitioning);
            Assert.Equal(genBefore + 1, state.ContentGeneration);
            Assert.Empty(state.CapturePublicTaskState("s-1").CardViews);
            Assert.False(state.HasCardGrant("card-1", "r1"));
            var (seatedDuring, unsealedDuring) = state.GetRestartSummary();
            Assert.Equal(1, seatedDuring);
            Assert.Equal(0, unsealedDuring);
        }
        finally
        {
            content.EndSessionTransition();
        }

        Assert.False(content.IsTransitioning);
        Assert.Equal(genBefore + 1, state.ContentGeneration);
        Assert.Contains("r1", state.ClaimedRoles);
        Assert.True(state.IsAdmin("dev-1"));
        Assert.False(state.HasCardGrant("card-1", "r1"));
        Assert.Empty(state.CapturePublicTaskState("s-1").CardViews);
        Assert.Equal(1, prewarmCount);
        Assert.Equal(genBefore + 1, prewarmGeneration);
    }

    [Fact]
    public async Task Reset_exception_is_observed_and_logged_without_unobserved_task_exception()
    {
        var tempLogDir = Path.Combine(Path.GetTempPath(), "localdm-reset-log-" + Guid.NewGuid().ToString("N"));
        var unobserved = new List<Exception>();
        void OnUnobserved(object? sender, UnobservedTaskExceptionEventArgs e)
        {
            lock (unobserved) { unobserved.Add(e.Exception); }
        }

        TaskScheduler.UnobservedTaskException += OnUnobserved;
        try
        {
            var content = new SwitchableTabletContent();
            content.Set(new FakeContent());
            var state = new TabletSpikeState(
                content,
                logWriter: (tag, detail) => RunLog.WriteTo(tempLogDir, tag, detail));
            Assert.True(state.TryClaim("dev-1", "r1"));
            var genBefore = state.ContentGeneration;

            state.Changed += () => throw new InvalidOperationException("simulated-reset-fault");

            var ex = await Assert.ThrowsAsync<InvalidOperationException>(
                () => content.SetAsync(state, new FakeContent()));
            Assert.Equal("simulated-reset-fault", ex.Message);

            // 状态本身已完成重置，且 _claimMutationGate 已释放不会死锁。
            Assert.Equal(genBefore + 1, state.ContentGeneration);
            Assert.Empty(state.ClaimedRoles);

            var logFiles = Directory.GetFiles(tempLogDir, "run-*.log");
            Assert.NotEmpty(logFiles);
            var logText = await File.ReadAllTextAsync(logFiles[0], TestContext.Current.CancellationToken);
            Assert.Contains(nameof(InvalidOperationException), logText, StringComparison.Ordinal);

            GC.Collect();
            GC.WaitForPendingFinalizers();
            GC.Collect();
            Assert.Empty(unobserved);
        }
        finally
        {
            TaskScheduler.UnobservedTaskException -= OnUnobserved;
            if (Directory.Exists(tempLogDir))
            {
                Directory.Delete(tempLogDir, recursive: true);
            }
        }
    }

    [Fact]
    public void ReplaceContentInPlace_updates_synopsis_and_role_intros_while_preserving_all_active_tablet_state()
    {
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent(
            withPrivateCard: true,
            publicSynopsis: "旧公开简介",
            roleDescription: "旧角色介绍"));
        var state = new TabletSpikeState(content);

        Assert.True(state.AuthenticateDevice("dev-1", null));
        Assert.True(state.AuthenticateDevice("dev-2", null));
        state.JoinCurrentSession("dev-2", "s-1");
        Assert.True(state.TryClaim("dev-1", "r1"));
        Assert.True(state.SetSessionStarted("s-1", true, "s-1"));
        Assert.True(state.OpenPage("dev-1", 1));
        state.Session("dev-1").ReadingOffset = 128;
        Assert.Equal(200, state.NotifySeatHold("dev-2", "s-1", "r2", active: true, "holdtok001"));
        Assert.True(state.SetCardGrant("card-1", "r1", true));
        var cardViewStatus = state.TryUpdateCardView(
            "dev-1",
            "card-1",
            seen: true,
            showBack: true,
            expectedVersion: 0,
            sessionId: "s-1",
            generation: state.ContentGeneration,
            authoritativeSessionId: "s-1",
            out _,
            out _,
            out _);
        Assert.Equal(TabletSpikeState.CardViewUpdateStatus.Updated, cardViewStatus);

        var genBefore = state.ContentGeneration;
        var versionBefore = state.StateVersion;
        var changedCount = 0;
        state.Changed += () => Interlocked.Increment(ref changedCount);

        content.ReplaceContentInPlace(
            new FakeContent(
                withPrivateCard: true,
                publicSynopsis: "新确认公开简介",
                roleDescription: "新确认角色介绍"),
            state);

        Assert.Equal("新确认公开简介", content.PublicSynopsis);
        Assert.Equal("新确认角色介绍", content.Roles.Single(r => r.RoleId == "r1").PublicDescription);
        Assert.Equal(genBefore, state.ContentGeneration);
        Assert.True(state.StateVersion > versionBefore, "Expected ReplaceContentInPlace to increment StateVersion.");
        Assert.True(changedCount >= 1, "Expected ReplaceContentInPlace to broadcast via SyncReadyContent.");

        // All live session state must remain completely intact.
        Assert.Contains("r1", state.ClaimedRoles);
        Assert.Equal("r1", state.Session("dev-1").RoleId);
        Assert.Contains("r2", state.HeldSeats);
        Assert.Equal(1, state.Session("dev-1").OpenedPages);
        Assert.Equal(128, state.Session("dev-1").ReadingOffset);
        Assert.True(state.HasCardGrant("card-1", "r1"));
        var views = state.CapturePublicTaskState("s-1").CardViews;
        Assert.True(views.TryGetValue("card-1", out var cardView));
        Assert.True(cardView.Seen);
    }

    [Fact]
    public async Task ReplaceContentInPlace_invalidates_catalog_etag_and_returns_200_with_updated_intros()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-etag-replace-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent(
            withPrivateCard: true,
            publicSynopsis: "旧公开简介",
            roleDescription: "旧角色介绍"));
        var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "etagtestdevice1234567890");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "etagtestsecret0123456789abcdef0123456789abcdef01");

            string oldEtag;
            using (var first = await client.GetAsync("/tablet/catalog", ct))
            {
                Assert.Equal(HttpStatusCode.OK, first.StatusCode);
                oldEtag = first.Headers.ETag?.Tag ?? string.Empty;
                Assert.False(string.IsNullOrWhiteSpace(oldEtag));
                using var doc = JsonDocument.Parse(await first.Content.ReadAsStringAsync(ct));
                Assert.Equal("旧公开简介", doc.RootElement.GetProperty("publicSynopsis").GetString());
                var r1 = doc.RootElement.GetProperty("roles").EnumerateArray()
                    .Single(r => r.GetProperty("roleId").GetString() == "r1");
                Assert.Equal("旧角色介绍", r1.GetProperty("publicDescription").GetString());
            }

            using (var notModifiedReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog"))
            {
                notModifiedReq.Headers.TryAddWithoutValidation("If-None-Match", oldEtag);
                using var notModifiedRes = await client.SendAsync(notModifiedReq, ct);
                Assert.Equal(HttpStatusCode.NotModified, notModifiedRes.StatusCode);
            }

            var versionBefore = state.StateVersion;
            content.ReplaceContentInPlace(
                new FakeContent(
                    withPrivateCard: true,
                    publicSynopsis: "新确认公开简介",
                    roleDescription: "新确认角色介绍"),
                state);

            Assert.True(state.StateVersion > versionBefore, "Expected StateVersion to increment after ReplaceContentInPlace.");

            using (var afterReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog"))
            {
                afterReq.Headers.TryAddWithoutValidation("If-None-Match", oldEtag);
                using var afterRes = await client.SendAsync(afterReq, ct);
                Assert.Equal(HttpStatusCode.OK, afterRes.StatusCode);
                var newEtag = afterRes.Headers.ETag?.Tag ?? string.Empty;
                Assert.False(string.IsNullOrWhiteSpace(newEtag));
                Assert.NotEqual(oldEtag, newEtag);

                using var doc = JsonDocument.Parse(await afterRes.Content.ReadAsStringAsync(ct));
                Assert.Equal("新确认公开简介", doc.RootElement.GetProperty("publicSynopsis").GetString());
                var r1 = doc.RootElement.GetProperty("roles").EnumerateArray()
                    .Single(r => r.GetProperty("roleId").GetString() == "r1");
                Assert.Equal("新确认角色介绍", r1.GetProperty("publicDescription").GetString());
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    private sealed class EmptyPublicFeedSource : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "s-test", Messages = [], NextSequence = 0 });
    }

    private sealed class FakeContent(
        bool withPrivateCard = false,
        string? publicSynopsis = null,
        string? roleDescription = null) : ITabletContent
    {
        public string StoryTitle => "乙";
        public string? PublicSynopsis => publicSynopsis;

        public IReadOnlyList<TabletRole> Roles =>
        [
            new TabletRole("r1", "角色一", roleDescription),
            new TabletRole("r2", "角色二"),
        ];

        public IReadOnlyList<TabletCatalogItem> Cards => withPrivateCard
            ? [new TabletCatalogItem
            {
                CardId = "card-1",
                DisplayName = "线索一",
                Label = "线索一",
                GroupName = "clue",
                SourceOrder = 1,
                IsAvailable = true,
            }]
            : [];

        public bool RequiresCardGrant(string cardId) => withPrivateCard && cardId == "card-1";

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => new Dictionary<string, RoleBookText>
        {
            ["r1"] = new()
            {
                RoleId = "r1",
                Chapters =
                [
                    new RoleBookChapter
                    {
                        ChapterId = "c1",
                        Title = "第一章",
                        Blocks =
                        [
                            new RoleBookBlock
                            {
                                BlockId = "b1",
                                Kind = RoleBookBlockKind.Paragraph,
                                Text = "正文",
                                SourcePageNumber = 1,
                            },
                        ],
                    },
                ],
                SourcePageAssetIds = ["p1"],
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
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "application/octet-stream";
            return false;
        }
    }
}
