using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class SeatTakeoverTests
{
    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) => _now += by;
    }

    private sealed class Feed : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "test-seat", Messages = [], NextSequence = after });
    }

    [Fact]
    public async Task Only_a_confirmed_offline_transfer_wins_and_rejects_stale_device_access()
    {
        var ct = TestContext.Current.CancellationToken;
        var clock = new Clock();
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲"), new("r2", "乙")],
            Cards = [new("clue", "C", "group", 1)], AssetRoot = Path.GetTempPath(), StoryTitle = "换设备",
            RoleBooks = new Dictionary<string, RoleBookText>
            {
                ["r1"] = new() { RoleId = "r1", Chapters = [], SourcePageAssetIds = ["1", "2", "3"] },
            },
        });
        await using var app = TabletWebHost.Create(content, new Feed(),
            ["--urls", TabletTestEndpoint.ListenUrl], Path.GetTempPath(), time: clock);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            HttpClient Device(char id, char? secret)
            {
                var client = new HttpClient(new HttpClientHandler { UseCookies = false })
                    { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
                if (secret.HasValue) client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(secret.Value, 48));
                return client;
            }
            async Task<JsonElement> Catalog(HttpClient client)
            {
                using var doc = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
                return doc.RootElement.Clone();
            }
            static string? Token(JsonElement catalog) =>
                catalog.GetProperty("devices").EnumerateArray().Single(d => d.GetProperty("roleId").GetString() == "r1")
                    .TryGetProperty("takeoverToken", out var prop) ? prop.GetString() : null;
            const string claim = "/tablet/claim?roleId=r1";
            Task<HttpResponseMessage> Confirm(HttpClient client, string token) =>
                client.PostAsync(claim + "&takeoverToken=" + token, null, ct);

            using var a = Device('a', 'a');
            using var b = Device('b', 'b');
            using var c = Device('c', 'c');
            using var noSecret = Device('d', null);
            var ownerKey = "app-" + new string('a', 20);
            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync(claim, null, ct)).StatusCode);
            _ = await Catalog(a);
            var identity = state.CaptureCurrentTaskIdentity(ownerKey);
            Assert.Equal(TabletSpikeState.CardViewUpdateStatus.Updated, state.TryUpdateCardView(
                ownerKey, "clue", true, null, 0, "test-seat", state.ContentGeneration, "test-seat", out _, out _, out _));
            Assert.True(state.OpenPage(ownerKey, 1));
            Assert.True(state.OpenPage(ownerKey, 2));
            Assert.True(state.TryUpdateReadingProgress(ownerKey, identity, 312, 18, "1.5", false, false, 2, 1, out _));

            // Only a new authenticated stream renews the lease, not an open response.
            clock.Advance(TimeSpan.FromSeconds(45) - TimeSpan.FromTicks(1));
            Assert.Null(Token(await Catalog(b)));
            using (var stream = await a.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, ct))
            {
                Assert.Equal(HttpStatusCode.OK, stream.StatusCode);
                clock.Advance(TimeSpan.FromSeconds(45));
                Assert.Null(Token(await Catalog(b)));
                clock.Advance(TimeSpan.FromTicks(1));
                Assert.NotNull(Token(await Catalog(b)));
            }
            _ = await Catalog(a);
            clock.Advance(TimeSpan.FromSeconds(45));
            using var rejected = Device('a', 'q');
            Assert.Equal(HttpStatusCode.Forbidden, (await rejected.GetAsync("/tablet/catalog", ct)).StatusCode);
            Assert.Null(Token(await Catalog(b)));
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(b, "unconfirmed")).StatusCode);
            clock.Advance(TimeSpan.FromMilliseconds(1));
            Assert.Null(Token(await Catalog(noSecret)));
            var firstOffer = Assert.IsType<string>(Token(await Catalog(b)));
            Assert.Equal(HttpStatusCode.Conflict, (await b.PostAsync(claim, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(c, firstOffer)).StatusCode);
            Assert.Equal("r1", (await Catalog(a)).GetProperty("mine").GetString());
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(b, firstOffer)).StatusCode);

            clock.Advance(TimeSpan.FromSeconds(46));
            var bToken = Assert.IsType<string>(Token(await Catalog(b)));
            var cToken = Assert.IsType<string>(Token(await Catalog(c)));
            Assert.NotEqual(firstOffer, bToken);
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(b, firstOffer)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(c, bToken)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(noSecret, bToken)).StatusCode);
            var results = await Task.WhenAll(Confirm(b, bToken), Confirm(c, cToken));
            Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
            Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
            var winner = results[0].IsSuccessStatusCode ? b : c;
            using var book = JsonDocument.Parse(await winner.GetStringAsync("/tablet/role/book", ct));
            Assert.Equal(2, book.RootElement.GetProperty("openedPages").GetInt32());
            using var progress = JsonDocument.Parse(await winner.GetStringAsync("/tablet/role/progress", ct));
            Assert.Equal(2, progress.RootElement.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());
            Assert.Equal(312, progress.RootElement.GetProperty("characterOffset").GetInt64());

            Assert.False(state.IsTaskIdentityCurrent(identity, ownerKey));
            Assert.False(state.TryUpdateReadingProgress(ownerKey, identity, 0, 18, "1.5", false, false, 1, 1, out _));
            Assert.False(state.OpenPage(ownerKey, 3));
            Assert.Equal(TabletSpikeState.CardViewUpdateStatus.UnauthorizedRole, state.TryUpdateCardView(
                ownerKey, "clue", false, null, 1, "test-seat", state.ContentGeneration, "test-seat", out _, out _, out _));
            var retained = (await Catalog(winner)).GetProperty("cardViews").GetProperty("clue");
            Assert.True(retained.GetProperty("seen").GetBoolean());
            Assert.Equal(1, retained.GetProperty("version").GetInt64());
            _ = state.ConnectedDevices();
            using var wrong = Device('a', 'z');
            Assert.Equal(HttpStatusCode.Forbidden, (await wrong.GetAsync("/tablet/catalog", ct)).StatusCode);
            var returning = await Catalog(a);
            Assert.Equal("", returning.GetProperty("mine").GetString());
            Assert.Equal("r1", returning.GetProperty("devices").EnumerateArray()
                .Single(d => d.GetProperty("isSelf").GetBoolean()).GetProperty("takenOverRoleId").GetString());
            Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync("/tablet/role/book", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync("/tablet/role/progress", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await a.PostAsync("/tablet/role/open/3", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await a.PostAsync(claim, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await winner.PostAsync("/tablet/role/open/3", null, ct)).StatusCode);

            clock.Advance(TimeSpan.FromSeconds(46));
            var stale = Assert.IsType<string>(Token(await Catalog(a)));
            state.ReleaseRole("r1");
            Assert.Equal(HttpStatusCode.Conflict, (await Confirm(a, stale)).StatusCode);
            Assert.Empty(state.ClaimedRoles);
            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync(claim, null, ct)).StatusCode);
            Assert.False(state.IsTaskIdentityCurrent(identity, ownerKey));
            Assert.Equal(0, state.Session(ownerKey).OpenedPages);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Factory_reset_release_frees_only_the_calling_devices_role()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲"), new("r2", "乙")],
            Cards = [], AssetRoot = Path.GetTempPath(), StoryTitle = "恢复默认",
            RoleBooks = new Dictionary<string, RoleBookText>(),
        });
        await using var app = TabletWebHost.Create(content, new Feed(),
            ["--urls", TabletTestEndpoint.ListenUrl], Path.GetTempPath());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            HttpClient Device(char id, char secret)
            {
                var client = new HttpClient(new HttpClientHandler { UseCookies = false })
                    { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
                client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(secret, 48));
                return client;
            }
            using var a = Device('a', 'a');
            using var b = Device('b', 'b');
            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);

            using var forged = Device('a', 'z');
            Assert.Equal(HttpStatusCode.Forbidden, (await forged.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(["r1", "r2"], state.ClaimedRoles.Order());

            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(["r2"], state.ClaimedRoles);
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Catalog_and_claim_conflict_expose_presence_and_takeover_countdown_metadata()
    {
        var ct = TestContext.Current.CancellationToken;
        var clock = new Clock();
        var content = new SpikeTabletContent(new TabletSpikeData
        {
            Roles = [new("r1", "甲"), new("r2", "乙")],
            Cards = [],
            RoleBooks = new Dictionary<string, RoleBookText>(),
            AssetRoot = Path.GetTempPath(),
            StoryTitle = "倒计时测试",
        });
        await using var app = TabletWebHost.Create(
            content,
            new Feed(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            time: clock);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            HttpClient Device(char id, char secret)
            {
                var client = new HttpClient(new HttpClientHandler { UseCookies = false })
                {
                    BaseAddress = new Uri($"http://127.0.0.1:{port}"),
                };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
                client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(secret, 48));
                return client;
            }

            async Task<JsonElement> Catalog(HttpClient client)
            {
                using var doc = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
                return doc.RootElement.Clone();
            }

            static JsonElement OwnerDevice(JsonElement catalog, string roleId) =>
                catalog.GetProperty("devices").EnumerateArray().Single(d => d.GetProperty("roleId").GetString() == roleId);

            using var a = Device('a', 'a');
            using var b = Device('b', 'b');
            using var c = Device('c', 'c');

            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            _ = await Catalog(a);
            Assert.Equal(HttpStatusCode.OK, (await c.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);

            // At t=0, unseated backup tablet B sees 0s ago and 45s remaining.
            var cat0 = OwnerDevice(await Catalog(b), "r1");
            Assert.True(cat0.GetProperty("online").GetBoolean());
            Assert.Equal(0, cat0.GetProperty("lastSeenSecondsAgo").GetInt32());
            Assert.Equal(45, cat0.GetProperty("takeoverAvailableInSeconds").GetInt32());

            // Seated tablet C caches catalog ETag and still receives 304 as seconds pass (no in-game ETag churn).
            using var cFirst = await c.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, cFirst.StatusCode);
            var cEtag = Assert.IsType<System.Net.Http.Headers.EntityTagHeaderValue>(cFirst.Headers.ETag);

            // Advance 12s: B sees 12s ago / 33s remaining in both /tablet/catalog and 409 /tablet/claim.
            clock.Advance(TimeSpan.FromSeconds(12));

            using var cSecondReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog");
            cSecondReq.Headers.IfNoneMatch.Add(cEtag);
            using var cSecond = await c.SendAsync(cSecondReq, ct);
            Assert.Equal(HttpStatusCode.NotModified, cSecond.StatusCode);

            var cat12 = OwnerDevice(await Catalog(b), "r1");
            Assert.True(cat12.GetProperty("online").GetBoolean());
            Assert.Equal(12, cat12.GetProperty("lastSeenSecondsAgo").GetInt32());
            Assert.Equal(33, cat12.GetProperty("takeoverAvailableInSeconds").GetInt32());

            using var conflictResp = await b.PostAsync("/tablet/claim?roleId=r1", null, ct);
            Assert.Equal(HttpStatusCode.Conflict, conflictResp.StatusCode);
            using var conflictDoc = JsonDocument.Parse(await conflictResp.Content.ReadAsStringAsync(ct));
            Assert.Equal("TAKEN", conflictDoc.RootElement.GetProperty("reason").GetString());
            Assert.Equal(12, conflictDoc.RootElement.GetProperty("lastSeenSecondsAgo").GetInt32());
            Assert.Equal(33, conflictDoc.RootElement.GetProperty("takeoverAvailableInSeconds").GetInt32());

            // Advance to 44s: still locked with 1s remaining.
            clock.Advance(TimeSpan.FromSeconds(32));
            var cat44 = OwnerDevice(await Catalog(b), "r1");
            Assert.True(cat44.GetProperty("online").GetBoolean());
            Assert.Equal(44, cat44.GetProperty("lastSeenSecondsAgo").GetInt32());
            Assert.Equal(1, cat44.GetProperty("takeoverAvailableInSeconds").GetInt32());

            // Advance past 45s (to 46s): offline, 0s remaining, takeover token issued.
            clock.Advance(TimeSpan.FromSeconds(2));
            var cat46 = OwnerDevice(await Catalog(b), "r1");
            Assert.False(cat46.GetProperty("online").GetBoolean());
            Assert.Equal(46, cat46.GetProperty("lastSeenSecondsAgo").GetInt32());
            Assert.Equal(0, cat46.GetProperty("takeoverAvailableInSeconds").GetInt32());
            Assert.False(string.IsNullOrEmpty(cat46.GetProperty("takeoverToken").GetString()));
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
