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
            long nextSequence = after;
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
                Controls = [],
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
    public async Task Tablet_ui_omits_200_messages_and_shrinks_payload_when_includeMessages_is_zero_while_keeping_default()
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

            // 1. Default behavior (no query param) preserves full backward compatibility with all 200 messages.
            var fullRaw = await client.GetStringAsync("/tablet/ui", ct);
            using (var fullDoc = JsonDocument.Parse(fullRaw))
            {
                Assert.Equal(200, fullDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(200, fullDoc.RootElement.GetProperty("nextSequence").GetInt64());
            }
            Assert.Equal(1, ui.MessageQueryCalls);

            // 2. includeMessages=0 skips querying messages, returns empty array, and drastically shrinks payload.
            var slimRaw = await client.GetStringAsync("/tablet/ui?includeMessages=0", ct);
            using (var slimDoc = JsonDocument.Parse(slimRaw))
            {
                Assert.Equal(0, slimDoc.RootElement.GetProperty("messages").GetArrayLength());
                Assert.Equal(0, slimDoc.RootElement.GetProperty("nextSequence").GetInt64());
                Assert.Equal("搜证", slimDoc.RootElement.GetProperty("phaseTitle").GetString());
            }
            Assert.Equal(1, ui.MessageQueryCalls);
            Assert.True(slimRaw.Length * 10 < fullRaw.Length, $"Expected slim payload ({slimRaw.Length}B) to be <10% of full payload ({fullRaw.Length}B).");

            // 3. includeMessages=false also omits messages; invalid value returns 400.
            var falseRaw = await client.GetStringAsync("/tablet/ui?includeMessages=false", ct);
            using (var falseDoc = JsonDocument.Parse(falseRaw))
            {
                Assert.Equal(0, falseDoc.RootElement.GetProperty("messages").GetArrayLength());
            }
            Assert.Equal(1, ui.MessageQueryCalls);

            using var badResp = await client.GetAsync("/tablet/ui?includeMessages=maybe", ct);
            Assert.Equal(HttpStatusCode.BadRequest, badResp.StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Tablet_ui_includeMessages_zero_returns_304_even_when_new_public_messages_arrive()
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

            using var firstSlim = await client.GetAsync("/tablet/ui?includeMessages=0", ct);
            Assert.Equal(HttpStatusCode.OK, firstSlim.StatusCode);
            var slimEtag = Assert.IsType<EntityTagHeaderValue>(firstSlim.Headers.ETag);

            using var firstFull = await client.GetAsync("/tablet/ui", ct);
            Assert.Equal(HttpStatusCode.OK, firstFull.StatusCode);
            var fullEtag = Assert.IsType<EntityTagHeaderValue>(firstFull.Headers.ETag);
            Assert.NotEqual(slimEtag.Tag, fullEtag.Tag);

            // Append a new public message: slim ETag stays 304, full ETag updates to 200 with 21 messages.
            feed.Append("新线索出现");

            using var slimReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui?includeMessages=0");
            slimReq.Headers.IfNoneMatch.Add(slimEtag);
            using var secondSlim = await client.SendAsync(slimReq, ct);
            Assert.Equal(HttpStatusCode.NotModified, secondSlim.StatusCode);

            using var fullReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui");
            fullReq.Headers.IfNoneMatch.Add(fullEtag);
            using var secondFull = await client.SendAsync(fullReq, ct);
            Assert.Equal(HttpStatusCode.OK, secondFull.StatusCode);
            using var secondFullDoc = JsonDocument.Parse(await secondFull.Content.ReadAsStringAsync(ct));
            Assert.Equal(21, secondFullDoc.RootElement.GetProperty("messages").GetArrayLength());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
