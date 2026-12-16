using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

[Trait("Category", "Heavy")]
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
}
