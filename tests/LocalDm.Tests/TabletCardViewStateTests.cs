using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletCardViewStateTests : IDisposable
{
    private readonly List<HttpClient> _clients = [];

    public void Dispose()
    {
        foreach (var client in _clients)
        {
            client.Dispose();
        }
    }

    [Fact]
    public async Task Shared_card_seen_and_flip_state_syncs_across_devices_and_respects_boundaries()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var port = FreePort();
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", $"http://127.0.0.1:{port}"],
                root);
            await app.StartAsync(ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                using var anonymous = new HttpClient(new HttpClientHandler { UseCookies = false })
                {
                    BaseAddress = baseAddress,
                };
                Assert.Equal(
                    HttpStatusCode.Unauthorized,
                    (await anonymous.PostAsJsonAsync("/tablet/cards/card-back/view", new { seen = true, showBack = true }, ct)).StatusCode);

                var tabletA = Device(baseAddress, "deviceA0123456789abc");
                var tabletB = Device(baseAddress, "deviceB0123456789abc");
                Assert.Equal(HttpStatusCode.OK, (await tabletA.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await tabletB.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);

                // A 翻看有背面的卡，并翻到背面。
                using var updateBack = await tabletA.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true },
                    ct);
                Assert.Equal(HttpStatusCode.OK, updateBack.StatusCode);

                // A 打开只有正面的卡，客户端伪造 showBack=true 时服务端必须压回 false。
                using var updateSingle = await tabletA.PostAsJsonAsync(
                    "/tablet/cards/card-single/view",
                    new { seen = true, showBack = true },
                    ct);
                Assert.Equal(HttpStatusCode.OK, updateSingle.StatusCode);
                using var singleJson = JsonDocument.Parse(await updateSingle.Content.ReadAsStringAsync(ct));
                Assert.True(singleJson.RootElement.GetProperty("seen").GetBoolean());
                Assert.False(singleJson.RootElement.GetProperty("showBack").GetBoolean());

                // 暂停分发、未知卡、越界路径全部拒绝且不写入状态。
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tabletA.PostAsJsonAsync("/tablet/cards/card-paused/view", new { seen = true, showBack = false }, ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.NotFound,
                    (await tabletA.PostAsJsonAsync("/tablet/cards/nope/view", new { seen = true, showBack = false }, ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.NotFound,
                    (await tabletA.PostAsJsonAsync("/tablet/cards/..%2Fcard-back/view", new { seen = true, showBack = false }, ct)).StatusCode);

                // B 通过 /tablet/public 和 /tablet/catalog 都能同步看到共享状态。
                foreach (var endpoint in new[] { "/tablet/public?after=0", "/tablet/catalog" })
                {
                    using var doc = JsonDocument.Parse(await tabletB.GetStringAsync(endpoint, ct));
                    var views = doc.RootElement.GetProperty("cardViews");
                    Assert.True(views.GetProperty("card-back").GetProperty("seen").GetBoolean());
                    Assert.True(views.GetProperty("card-back").GetProperty("showBack").GetBoolean());
                    Assert.True(views.GetProperty("card-single").GetProperty("seen").GetBoolean());
                    Assert.False(views.GetProperty("card-single").GetProperty("showBack").GetBoolean());
                    Assert.False(views.TryGetProperty("card-paused", out _));
                }
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Shared_card_state_resets_when_content_generation_or_session_changes()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var port = FreePort();
            var switchable = new SwitchableTabletContent();
            switchable.Set(new TestCardContent());
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                switchable,
                feed,
                ["--urls", $"http://127.0.0.1:{port}"],
                root);
            await app.StartAsync(ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var tablet = Device(baseAddress, "deviceA0123456789abc");
                Assert.Equal(HttpStatusCode.OK, (await tablet.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                // 同步一下初始 session-1。
                using (var initialPub = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    Assert.Equal("session-1", initialPub.RootElement.GetProperty("sessionId").GetString());
                }

                Assert.Equal(
                    HttpStatusCode.OK,
                    (await tablet.PostAsJsonAsync("/tablet/cards/card-back/view", new { seen = true, showBack = true }, ct)).StatusCode);

                // 同剧本重开（仅 sessionId 变化）必须清空上一局卡片状态。
                feed.SessionId = "session-2";
                using (var nextSessionPub = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    Assert.Empty(nextSessionPub.RootElement.GetProperty("cardViews").EnumerateObject());
                }

                // 再次翻看，然后切换剧本（ContentGeneration 变化），同样清空。
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await tablet.PostAsJsonAsync("/tablet/cards/card-back/view", new { seen = true, showBack = true }, ct)).StatusCode);
                switchable.Set(new TestCardContent());

                using var catalogAfterSwitch = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/catalog", ct));
                Assert.Empty(catalogAfterSwitch.RootElement.GetProperty("cardViews").EnumerateObject());
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private HttpClient Device(Uri baseAddress, string id)
    {
        var client = new HttpClient(new HttpClientHandler { UseCookies = false })
        {
            BaseAddress = baseAddress,
        };
        client.DefaultRequestHeaders.Add("X-LocalDm-Device", id);
        _clients.Add(client);
        return client;
    }

    private static string TempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "localdm-cardstate-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    private sealed class SwitchableFeed(string sessionId) : IPublicFeedSource
    {
        public string SessionId { get; set; } = sessionId;

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = SessionId,
                Messages = [],
                NextSequence = after,
            });
    }

    private sealed class TestCardContent : ITabletContent
    {
        public string StoryTitle => "测试线索卡状态";

        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new("role-1", "甲"),
            new("role-2", "乙"),
        ];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new()
            {
                CardId = "card-back",
                DisplayName = "双面卡",
                Label = "双面卡",
                GroupName = "第一轮",
                SourceOrder = 1,
                IsAvailable = true,
                HasBack = true,
            },
            new()
            {
                CardId = "card-single",
                DisplayName = "单面卡",
                Label = "单面卡",
                GroupName = "第一轮",
                SourceOrder = 2,
                IsAvailable = true,
                HasBack = false,
            },
            new()
            {
                CardId = "card-paused",
                DisplayName = "未发放卡",
                Label = "未发放卡",
                GroupName = "第二轮",
                SourceOrder = 1,
                IsAvailable = false,
                HasBack = true,
            },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-1"] = new() { RoleId = "role-1", Chapters = [] },
            ["role-2"] = new() { RoleId = "role-2", Chapters = [] },
        };

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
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
}
