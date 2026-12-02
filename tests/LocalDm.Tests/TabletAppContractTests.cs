using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 电脑↔平板契约：平板 App 用非空强转读的字段（<c>j['x'] as String</c>），电脑的 /tablet/catalog 必须给。
/// 字段名直接从 apps/tablet/lib/data/models.dart 读，App 改了这里自动跟着变。
/// 只防「删字段让 App 解析崩溃」；可空字段的含义变化（如 11-22 去掉 showBack）抓不到，见 LESSONS。
/// </summary>
public sealed class TabletAppContractTests
{
    [Fact]
    public async Task Catalog_carries_every_field_the_tablet_app_requires()
    {
        var ct = TestContext.Current.CancellationToken;
        var models = File.ReadAllText(Path.Combine(RepoRoot(), "apps", "tablet", "lib", "data", "models.dart"));
        var root = Path.Combine(Path.GetTempPath(), "localdm-contract-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var app = TabletWebHost.Create(new ContractContent(), new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "contract0123456789ab");
            using var response = await client.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            var catalog = doc.RootElement;

            AssertHas(catalog, RequiredKeys(models, "Catalog"), "Catalog");
            AssertHas(catalog.GetProperty("roles")[0], RequiredKeys(models, "Role"), "Role");
            AssertHas(catalog.GetProperty("cards")[0], RequiredKeys(models, "ClueCard"), "ClueCard");
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Concurrent_tablet_hosts_bind_distinct_live_ports_without_reservation_race()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-port-isolation-" + Guid.NewGuid().ToString("N"));
        var firstRoot = Path.Combine(root, "first");
        var secondRoot = Path.Combine(root, "second");
        Directory.CreateDirectory(firstRoot);
        Directory.CreateDirectory(secondRoot);
        try
        {
            await using var first = TabletWebHost.Create(new ContractContent(), new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl], firstRoot);
            await using var second = TabletWebHost.Create(new ContractContent(), new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl], secondRoot);
            var ports = await Task.WhenAll(TabletTestEndpoint.StartAsync(first, ct),
                TabletTestEndpoint.StartAsync(second, ct));
            Assert.NotEqual(ports[0], ports[1]);
            Assert.All(ports, port => Assert.InRange(port, 1, 65535));
            using var firstClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{ports[0]}") };
            using var secondClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{ports[1]}") };
            // 端口隔离不能绕过设备身份契约：匿名请求仍须被拒绝。
            using var anonymousFirst = await firstClient.GetAsync("/tablet/catalog", ct);
            using var anonymousSecond = await secondClient.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.Unauthorized, anonymousFirst.StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, anonymousSecond.StatusCode);
            firstClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "portisolationfirst001");
            secondClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "portisolationsecond002");
            using var firstResponse = await firstClient.GetAsync("/tablet/catalog", ct);
            using var secondResponse = await secondClient.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
            Assert.Equal(HttpStatusCode.OK, secondResponse.StatusCode);
            await first.StopAsync(ct);
            using var stillRunning = await secondClient.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, stillRunning.StatusCode);
            await second.StopAsync(ct);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Handbook_and_cards_are_not_gated_by_openedPages_in_tablet_host()
    {
        var hostDir = Path.Combine(RepoRoot(), "src", "LocalDm.Tablet");
        var handbookEndpoints = File.ReadAllText(Path.Combine(hostDir, "TabletWebHost.HandbookTruthEndpoints.cs"));
        Assert.DoesNotContain("openedPages", handbookEndpoints, StringComparison.OrdinalIgnoreCase);

        var spikeState = File.ReadAllText(Path.Combine(hostDir, "TabletSpikeState.cs"));
        Assert.Contains(nameof(TabletSpikeState), spikeState, StringComparison.Ordinal);
        Assert.DoesNotContain("handbook_locked_by_openedPages", spikeState, StringComparison.Ordinal);
    }

    /// <summary>取 <c>Class.fromJson(...)</c> 初始化列表里所有非空强转的键。</summary>
    private static IReadOnlyList<string> RequiredKeys(string dart, string className)
    {
        var start = dart.IndexOf($"{className}.fromJson(Map", StringComparison.Ordinal);
        Assert.True(start >= 0, $"models.dart 里找不到 {className}.fromJson");
        var end = dart.IndexOf(";\n", start, StringComparison.Ordinal);
        if (end < 0) end = dart.IndexOf(";\r\n", start, StringComparison.Ordinal);
        var body = dart[start..end];
        var keys = Regex.Matches(body, @"j\['(\w+)'\] as (?:String|int|bool|num|List|Map)\b(?!\?)")
            .Select(m => m.Groups[1].Value)
            .Distinct()
            .ToArray();
        Assert.NotEmpty(keys);
        return keys;
    }

    private static void AssertHas(JsonElement element, IReadOnlyList<string> keys, string model)
    {
        foreach (var key in keys)
        {
            Assert.True(
                element.TryGetProperty(key, out var value) && value.ValueKind != JsonValueKind.Null,
                $"平板 App 的 {model} 必须有 {key}，电脑返回里没有：旧平板会解析失败、一直显示断开。");
        }
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("找不到仓库根目录");
    }


    private sealed class ContractContent : ITabletContent
    {
        public string StoryTitle => "契约测试";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "card-1", DisplayName = "卡", Label = "卡", GroupName = "组", SourceOrder = 1, IsAvailable = true },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>();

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
