using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletUiIncludeMessagesTests
{
    private sealed class MutableFeed : IPublicFeedSource
    {
        private readonly List<PublicMessage> _messages = [];
        public int ReadCount { get; private set; }

        public MutableFeed(int initialCount)
        {
            var baseTime = new DateTimeOffset(2026, 1, 1, 20, 0, 0, TimeSpan.Zero);
            for (var i = 1; i <= initialCount; i++)
            {
                _messages.Add(new PublicMessage
                {
                    SessionId = "sess-ui-perf",
                    MessageId = $"msg-{i}",
                    Author = i % 2 == 0 ? PublicMessageAuthor.Host : PublicMessageAuthor.Player,
                    Kind = i % 2 == 0 ? PublicMessageKind.HostReply : PublicMessageKind.PlayerSpeech,
                    Text = $"第 {i} 条公开记录：" + new string('案', 160),
                    CreatedAt = baseTime.AddSeconds(i),
                    Sequence = i,
                });
            }
        }

        public void Append(string text)
        {
            var next = _messages.Count + 1;
            _messages.Add(new PublicMessage
            {
                SessionId = "sess-ui-perf",
                MessageId = $"msg-{next}",
                Author = PublicMessageAuthor.Host,
                Kind = PublicMessageKind.HostReply,
                Text = text,
                CreatedAt = new DateTimeOffset(2026, 1, 1, 20, 0, 0, TimeSpan.Zero).AddSeconds(next),
                Sequence = next,
            });
        }

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            ReadCount++;
            var items = _messages.Where(m => m.Sequence > after).ToArray();
            var next = items.Length > 0 ? items[^1].Sequence : after;
            return Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = "sess-ui-perf",
                PhaseId = "phase-1",
                PhaseTitle = "搜证",
                Messages = items,
                NextSequence = next,
            });
        }
    }

    private sealed class TrackingUiSource(MutableFeed feed) : ITabletUiSource
    {
        public int MessageQueryCalls { get; private set; }

        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            ReadAsync(after, hostBusy, hostSpeaking, includeMessages: true, cancellationToken);

        public async Task<TabletUiProjection?> ReadAsync(
            long after,
            bool hostBusy,
            bool hostSpeaking,
            bool includeMessages,
            CancellationToken cancellationToken)
        {
            IReadOnlyList<PublicMessage> messages = [];
            long nextSequence = 0;
            if (includeMessages)
            {
                MessageQueryCalls++;
                var snap = await feed.ReadAsync(after, cancellationToken);
                messages = snap.Messages;
                nextSequence = snap.NextSequence;
            }

            return new TabletUiProjection
            {
                SessionId = "sess-ui-perf",
                Title = "性能测试本",
                State = "Playing",
                Revision = 1,
                PhaseId = "phase-1",
                PhaseTitle = "搜证",
                PhaseIndex = 1,
                PhaseCount = 3,
                Hint = "检查书房",
                Phases = [new TabletUiPhaseItem { PhaseId = "phase-1", Title = "搜证", Status = TabletUiPhaseStatus.Current }],
                Controls =
                [
                    new TabletUiControl
                    {
                        Kind = TabletUiControlKind.Advance,
                        Label = "推进",
                        Visible = true,
                        Enabled = true,
                    },
                ],
                ControlsNote = "可在平板或电脑上操作",
                ReleasedMaterialCount = 0,
                Messages = messages,
                NextSequence = nextSequence,
                HostBusy = hostBusy,
                HostSpeaking = hostSpeaking,
            };
        }
    }

    [Fact]
    public async Task Tablet_ui_skips_200_messages_by_default_and_loads_them_on_explicit_opt_in()
    {
        var ct = TestContext.Current.CancellationToken;
        var feed = new MutableFeed(200);
        var ui = new TrackingUiSource(feed);
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲")],
            Cards = [],
            RoleBooks = new Dictionary<string, RoleBookText>(),
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "性能测试本",
        });

        await using var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            ui: ui);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string('p', 20));
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('s', 48));

            // 1. Default behavior (no query param) skips querying messages, returns empty array and nextSequence 0.
            var defaultRaw = await client.GetStringAsync("/tablet/ui", ct);
            using (var defaultDoc = JsonDocument.Parse(defaultRaw))
            {
                Assert.Equal(0, defaultDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(0, defaultDoc.RootElement.GetProperty("nextSequence").GetInt64());
                Assert.Equal("搜证", defaultDoc.RootElement.GetProperty("phaseTitle").GetString());
            }
            Assert.Equal(0, ui.MessageQueryCalls);

            // 2. Explicit includeMessages=0, includeMessages=false, and after=5&includeMessages=false also skip messages.
            foreach (var path in new[] { "/tablet/ui?includeMessages=0", "/tablet/ui?includeMessages=false", "/tablet/ui?after=5&includeMessages=false" })
            {
                var slimRaw = await client.GetStringAsync(path, ct);
                using var slimDoc = JsonDocument.Parse(slimRaw);
                Assert.Equal(0, slimDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(0, slimDoc.RootElement.GetProperty("nextSequence").GetInt64());
            }
            Assert.Equal(0, ui.MessageQueryCalls);

            // 3. Explicit includeMessages=true and explicit after=0 opt into loading messages.
            var fullRaw = await client.GetStringAsync("/tablet/ui?includeMessages=true", ct);
            using (var fullDoc = JsonDocument.Parse(fullRaw))
            {
                Assert.Equal(200, fullDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(200, fullDoc.RootElement.GetProperty("nextSequence").GetInt64());
            }
            Assert.Equal(1, ui.MessageQueryCalls);
            Assert.True(defaultRaw.Length * 10 < fullRaw.Length, $"Expected default payload ({defaultRaw.Length}B) to be <10% of full payload ({fullRaw.Length}B).");

            var afterRaw = await client.GetStringAsync("/tablet/ui?after=0", ct);
            using (var afterDoc = JsonDocument.Parse(afterRaw))
            {
                Assert.Equal(200, afterDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(200, afterDoc.RootElement.GetProperty("nextSequence").GetInt64());
            }
            Assert.Equal(2, ui.MessageQueryCalls);

            // 4. Invalid includeMessages or invalid after returns 400 Bad Request.
            using var badInclude1 = await client.GetAsync("/tablet/ui?includeMessages=maybe", ct);
            Assert.Equal(HttpStatusCode.BadRequest, badInclude1.StatusCode);
            using var badInclude2 = await client.GetAsync("/tablet/ui?includeMessages=invalid", ct);
            Assert.Equal(HttpStatusCode.BadRequest, badInclude2.StatusCode);
            using var badAfter = await client.GetAsync("/tablet/ui?after=-1", ct);
            Assert.Equal(HttpStatusCode.BadRequest, badAfter.StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Tablet_ui_default_returns_304_even_when_new_public_messages_arrive()
    {
        var ct = TestContext.Current.CancellationToken;
        var feed = new MutableFeed(20);
        var ui = new TrackingUiSource(feed);
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲")],
            Cards = [],
            RoleBooks = new Dictionary<string, RoleBookText>(),
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "缓存测试本",
        });

        await using var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            ui: ui);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string('q', 20));
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('t', 48));

            using var firstDefault = await client.GetAsync("/tablet/ui", ct);
            Assert.Equal(HttpStatusCode.OK, firstDefault.StatusCode);
            var defaultEtag = Assert.IsType<EntityTagHeaderValue>(firstDefault.Headers.ETag);

            // after=5&includeMessages=false must produce the exact same ETag because after is excluded when includeMessages is false.
            using var afterFalseReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?after=5&includeMessages=false");
            afterFalseReq.Headers.IfNoneMatch.Add(defaultEtag);
            using var afterFalseResp = await client.SendAsync(afterFalseReq, ct);
            Assert.Equal(HttpStatusCode.NotModified, afterFalseResp.StatusCode);
            Assert.Equal(0, ui.MessageQueryCalls);

            using var firstFull = await client.GetAsync("/tablet/ui?includeMessages=true", ct);
            Assert.Equal(HttpStatusCode.OK, firstFull.StatusCode);
            var fullEtag = Assert.IsType<EntityTagHeaderValue>(firstFull.Headers.ETag);
            Assert.NotEqual(defaultEtag.Tag, fullEtag.Tag);

            using var firstAfter = await client.GetAsync("/tablet/ui?after=0", ct);
            Assert.Equal(HttpStatusCode.OK, firstAfter.StatusCode);
            var afterEtag = Assert.IsType<EntityTagHeaderValue>(firstAfter.Headers.ETag);

            // Append a new public message: default ETag stays 304 (with 0 message queries), opt-in ETags update to 200 with 21 messages.
            feed.Append("新线索出现");
            var queriesBeforeDefault = ui.MessageQueryCalls;

            using var defaultReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui");
            defaultReq.Headers.IfNoneMatch.Add(defaultEtag);
            using var secondDefault = await client.SendAsync(defaultReq, ct);
            Assert.Equal(HttpStatusCode.NotModified, secondDefault.StatusCode);
            Assert.Equal(queriesBeforeDefault, ui.MessageQueryCalls);

            using var fullReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?includeMessages=true");
            fullReq.Headers.IfNoneMatch.Add(fullEtag);
            using var secondFull = await client.SendAsync(fullReq, ct);
            Assert.Equal(HttpStatusCode.OK, secondFull.StatusCode);
            using var secondFullDoc = JsonDocument.Parse(await secondFull.Content.ReadAsStringAsync(ct));
            Assert.Equal(21, secondFullDoc.RootElement.GetProperty("messages").GetArrayLength());

            using var afterReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?after=0");
            afterReq.Headers.IfNoneMatch.Add(afterEtag);
            using var secondAfter = await client.SendAsync(afterReq, ct);
            Assert.Equal(HttpStatusCode.OK, secondAfter.StatusCode);
            using var secondAfterDoc = JsonDocument.Parse(await secondAfter.Content.ReadAsStringAsync(ct));
            Assert.Equal(21, secondAfterDoc.RootElement.GetProperty("messages").GetArrayLength());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Tablet_flow_validates_actions_without_querying_public_messages()
    {
        var ct = TestContext.Current.CancellationToken;
        var feed = new MutableFeed(200);
        var ui = new TrackingUiSource(feed);
        var flow = new StubFlowActions();
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲")],
            Cards = [],
            RoleBooks = new Dictionary<string, RoleBookText>
            {
                ["r1"] = new() { RoleId = "r1", Chapters = [] },
            },
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "流程测试本",
        });

        await using var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            ui: ui,
            flow: flow);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string('f', 20));
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('z', 48));

            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            var state = (TabletSpikeState)app.Services.GetService(typeof(TabletSpikeState))!;
            Assert.True(state.SetRoleAdmin("r1", true));

            var payload = new StringContent(
                """{"kind":"Advance","operationId":"op-flow-1","sessionId":"sess-ui-perf","contentGeneration":0,"phaseId":"phase-1","expectedRevision":1}""",
                System.Text.Encoding.UTF8,
                "application/json");
            using var resp = await client.PostAsync("/tablet/flow", payload, ct);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.Equal(1, flow.ExecutedCount);
            Assert.Equal(0, ui.MessageQueryCalls);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private sealed class StubFlowActions : ITabletFlow
    {
        public int ExecutedCount { get; private set; }
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            ExecutedCount++;
            return Task.FromResult(new TabletFlowActionResult(true, "OK", "ok", 200));
        }
    }
}
