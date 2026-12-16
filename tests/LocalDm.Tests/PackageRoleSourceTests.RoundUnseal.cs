using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed partial class PackageRoleSourceTests
{
    private sealed class RoundClock : TimeProvider
    {
        private DateTimeOffset _time = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => _time;
        public void Advance() => _time += TimeSpan.FromSeconds(46);
    }

    private sealed class RoundFeed : IPublicFeedSource, IEpistemicLedgerWriter
    {
        public ConcurrentQueue<(string Role, int Page)> Writes { get; } = new();
        public bool Accept { get; set; } = true;
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "round-session", Messages = [], NextSequence = after });
        public Task<bool> SetPublicCardOpenedAsync(string sessionId, string cardId, bool opened, long version,
            CancellationToken cancellationToken) => Task.FromResult(Accept);
        public Task<bool> SetRoleBookPageProgressAsync(string sessionId, string roleId, int openedPages,
            CancellationToken cancellationToken)
        {
            Assert.Equal("round-session", sessionId);
            Writes.Enqueue((roleId, openedPages));
            return Task.FromResult(Accept);
        }
    }

    private static ScriptPackage RoundPackage()
    {
        string[] ids = ["f1", "f2", "f3", "other", "secret"];
        var spans = ids.Select(id => Span(id, id, 1)).Append(Span("repeat", "f1", 1)).ToArray();
        var assets = ids.Select(id => CardAsset(id, id + ".png", [1], id) with { Kind = TabletAssetKind.RolePage }).ToArray();
        var package = CreatePackage([], spans, ["f1", "secret", "repeat", "f2", "f3"],
            [Segment("s", "synthetic", "secret") with { Visibility = SegmentVisibility.Truth }]);
        return package with
        {
            ContentHash = new string('b', 64), Tablet = Manifest(assets), PlayerCount = 2,
            Roles = [package.Roles[0], new RoleIndex { RoleId = "peer", PrivateMaterialRef = "other", SourceSpanIds = ["other"] }],
        };
    }

    private static object Mapping(string roundId, string file, bool reviewed = true, string roleId = "role",
        int page = 1, string version = "1", string? hash = null, string packageId = "package-role-test") =>
        new { packageId, version, contentHash = hash ?? new string('b', 64), roleId, roundId,
            endFileId = file, endSourcePageNumber = page, reviewed };

    private PackageTabletContent WithRoundMap(string? json)
    {
        var path = Path.Combine(_root, "book.json");
        if (json is not null) File.WriteAllText(path + ".rounds", json);
        return new PackageTabletContent(RoundPackage(), _root, packagePath: path);
    }

    private static HttpClient RoundClient(int port, char id)
    {
        var client = new HttpClient(new HttpClientHandler { UseCookies = false })
            { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
        client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(id, 48));
        return client;
    }

    [Fact]
    public async Task Round_authorization_resolves_distinct_source_files_and_commits_once_without_moving_the_reader()
    {
        var ct = TestContext.Current.CancellationToken;
        var clock = new RoundClock();
        var feed = new RoundFeed();
        var content = WithRoundMap(JsonSerializer.Serialize(new[] {
            Mapping("round-2", "f3"), Mapping("round-1", "f2"), Mapping("round-1", "other", roleId: "peer"),
        }));
        await using var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], _root, time: clock);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            using var owner = RoundClient(port, 'a');
            using var peer = RoundClient(port, 'b');
            using var replacement = RoundClient(port, 'c');
            const string claim = "/tablet/claim?roleId=role";
            const string open = "/tablet/role/open-round/";
            const string book = "/tablet/role/book";
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync(claim, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await peer.PostAsync("/tablet/claim?roleId=peer", null, ct)).StatusCode);
            _ = await owner.GetStringAsync("/tablet/catalog", ct);
            var response = await owner.GetFromJsonAsync<JsonElement>(book, ct);
            var entry = response.GetProperty("roundUnseal");
            var binding = entry.GetProperty("binding").GetString();
            Assert.Equal(3, response.GetProperty("sourcePageCount").GetInt32());
            var ends = entry.GetProperty("rounds").EnumerateArray().ToArray();
            Assert.Equal(["round-1", "round-2"], ends.Select(x => x.GetProperty("roundId").GetString()).ToArray());
            Assert.Equal([2, 3], ends.Select(x => x.GetProperty("endPage").GetInt32()).ToArray());
            var peerBook = await peer.GetFromJsonAsync<JsonElement>(book, ct);
            var peerRound = Assert.Single(peerBook.GetProperty("roundUnseal").GetProperty("rounds").EnumerateArray());
            Assert.Equal(1, peerRound.GetProperty("endPage").GetInt32());
            var identity = entry.GetProperty("identity").Deserialize<TabletTaskIdentity>(JsonSerializerOptions.Web)!;
            var key = "app-" + new string('a', 20);
            Assert.True(state.TryUpdateReadingProgress(key, identity, 177, 19, "1.5", false, false, 1, 1, out _));

            Task<HttpResponseMessage> Open(string id) => owner.PostAsJsonAsync(open + id, new { identity, binding, page = 3 }, ct);
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Open("unknown")).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await peer.PostAsJsonAsync(open + "round-1", new { identity, binding }, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync(open + "round-1",
                new { binding, identity = identity with { ClaimEpoch = identity.ClaimEpoch - 1 } }, ct)).StatusCode);
            Assert.Empty(feed.Writes);

            var both = await Task.WhenAll(Open("round-1"), Open("round-1"));
            Assert.All(both, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
            Assert.Equal(("role", 2), Assert.Single(feed.Writes));
            Assert.Equal(2, (await owner.GetFromJsonAsync<JsonElement>(book, ct)).GetProperty("openedPages").GetInt32());
            feed.Accept = false;
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Open("round-2")).StatusCode);
            Assert.Equal(2, (await owner.GetFromJsonAsync<JsonElement>(book, ct)).GetProperty("openedPages").GetInt32());
            feed.Accept = true;
            Assert.Equal(HttpStatusCode.OK, (await Open("round-2")).StatusCode);
            var retry = await (await Open("round-1")).Content.ReadFromJsonAsync<JsonElement>(ct);
            Assert.Equal(3, retry.GetProperty("openedPages").GetInt32());
            Assert.Equal([2, 3, 3], feed.Writes.Select(w => w.Page).ToArray());
            var progress = await owner.GetFromJsonAsync<JsonElement>("/tablet/role/progress", ct);
            Assert.Equal(177, progress.GetProperty("characterOffset").GetInt64());
            Assert.Equal(1, progress.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());

            clock.Advance();
            var catalog = await replacement.GetFromJsonAsync<JsonElement>("/tablet/catalog", ct);
            var token = catalog.GetProperty("devices").EnumerateArray().Single(d =>
                d.GetProperty("roleId").GetString() == "role").GetProperty("takeoverToken").GetString();
            Assert.Equal(HttpStatusCode.OK, (await replacement.PostAsync(claim + "&takeoverToken=" + token, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await Open("round-1")).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await replacement.PostAsJsonAsync(open + "round-1", new { identity, binding }, ct)).StatusCode);
            var newEntry = (await replacement.GetFromJsonAsync<JsonElement>(book, ct)).GetProperty("roundUnseal");
            Assert.NotEqual(binding, newEntry.GetProperty("binding").GetString());
            var recovered = await replacement.PostAsJsonAsync(open + "round-1", new
            {
                identity = newEntry.GetProperty("identity"), binding = newEntry.GetProperty("binding"),
            }, ct);
            Assert.Equal(HttpStatusCode.OK, recovered.StatusCode);
            Assert.Equal(3, feed.Writes.Count);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("malformed")]
    [InlineData("unreviewed")]
    [InlineData("version")]
    [InlineData("hash")]
    [InlineData("package")]
    [InlineData("owner")]
    [InlineData("truth")]
    [InlineData("page")]
    [InlineData("duplicate")]
    [InlineData("backward")]
    [InlineData("same")]
    [InlineData("gap")]
    public async Task Unsafe_round_maps_keep_only_sequential_opening(string cause)
    {
        var ct = TestContext.Current.CancellationToken;
        var first = Mapping("round-1", "f2");
        object[] rows = cause switch
        {
            "unreviewed" => [first, Mapping("round-2", "f3", false)],
            "version" => [Mapping("round-1", "f1", version: "2")],
            "hash" => [Mapping("round-1", "f1", hash: "different")],
            "package" => [Mapping("round-1", "f1", packageId: "different")],
            "owner" => [Mapping("round-1", "other")],
            "truth" => [Mapping("round-1", "secret")],
            "page" => [Mapping("round-1", "f1", page: 2)],
            "duplicate" => [first, first],
            "backward" => [first, Mapping("round-2", "f1")],
            "same" => [first, Mapping("round-2", "f2")],
            "gap" => [Mapping("round-2", "f3")],
            _ => [],
        };
        var content = WithRoundMap(cause switch { "missing" => null, "malformed" => "{", _ => JsonSerializer.Serialize(rows) });
        var feed = new RoundFeed();
        await using var app = TabletWebHost.Create(content, feed, ["--urls", TabletTestEndpoint.ListenUrl], _root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var owner = RoundClient(port, 'a');
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/claim?roleId=role", null, ct)).StatusCode);
            _ = await owner.GetStringAsync("/tablet/catalog", ct);
            var book = await owner.GetFromJsonAsync<JsonElement>("/tablet/role/book", ct);
            Assert.False(book.TryGetProperty("roundUnseal", out var map) && map.ValueKind != JsonValueKind.Null);
            var identity = app.Services.GetRequiredService<TabletSpikeState>().CaptureCurrentTaskIdentity("app-" + new string('a', 20));
            var request = await owner.PostAsJsonAsync("/tablet/role/open-round/round-1", new { identity }, ct);
            Assert.Equal(HttpStatusCode.Conflict, request.StatusCode);
            Assert.Empty(feed.Writes);
            Assert.Equal(HttpStatusCode.OK, (await owner.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
            Assert.Equal(("role", 1), Assert.Single(feed.Writes));
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
