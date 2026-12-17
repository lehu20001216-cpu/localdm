using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 电脑↔平板契约：平板 App 的 TypeScript 接口里所有非可选（无 <c>?</c>）且从接口 JSON 读取的字段，电脑的 /tablet/catalog 必须给。
/// 字段名直接从 apps/tablet-rn/src/data/models.ts 读，App 改了这里自动跟着变。
/// 只防「删字段让 App 解析崩溃」；可选字段的含义变化抓不到，见 LESSONS。
/// </summary>
public sealed class TabletAppContractTests
{
    [Fact]
    public async Task Catalog_carries_every_field_the_tablet_app_requires()
    {
        var ct = TestContext.Current.CancellationToken;
        var models = File.ReadAllText(Path.Combine(RepoRoot(), "apps", "tablet-rn", "src", "data", "models.ts"));
        var catalogKeys = RequiredKeys(models, "Catalog");
        var roleKeys = RequiredKeys(models, "Role");
        var cardKeys = RequiredKeys(models, "ClueCard");
        Assert.Contains("storyTitle", catalogKeys);
        Assert.Contains("roles", catalogKeys);
        Assert.Contains("cards", catalogKeys);
        Assert.Contains("cardViews", catalogKeys);
        Assert.DoesNotContain("publicCoverUrl", catalogKeys);
        Assert.DoesNotContain("id", catalogKeys);
        Assert.Contains("roleId", roleKeys);
        Assert.Contains("displayName", roleKeys);
        Assert.Contains("cardId", cardKeys);
        Assert.Contains("displayName", cardKeys);
        Assert.Contains("hasBack", cardKeys);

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

            AssertHas(catalog, catalogKeys, "Catalog");
            AssertHas(catalog.GetProperty("roles")[0], roleKeys, "Role");
            AssertHas(catalog.GetProperty("cards")[0], cardKeys, "ClueCard");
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
            try
            {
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
            }
            finally
            {
                await first.StopAsync(ct);
                await second.StopAsync(ct);
            }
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

    /// <summary>
    /// 取 <c>export interface Name { ... }</c> 顶层所有非可选字段（无 <c>?</c>），
    /// 并与 <c>parseName(j)</c> 实际读取的 <c>j.&lt;field&gt;</c> 对齐（排除仅客户端派生字段如 <c>hasCardViews</c>）。
    /// </summary>
    private static IReadOnlyList<string> RequiredKeys(string ts, string interfaceName)
    {
        var ifaceMatch = Regex.Match(ts, $@"\bexport\s+interface\s+{Regex.Escape(interfaceName)}\s*\{{");
        Assert.True(ifaceMatch.Success, $"models.ts 里找不到 export interface {interfaceName}");
        var topLevel = ExtractBraceBlock(ts, ifaceMatch.Index + ifaceMatch.Length - 1, topLevelOnly: true);

        var parserMatch = Regex.Match(ts, $@"\bexport\s+function\s+parse{Regex.Escape(interfaceName)}\s*\([^)]*\)[^{{]*\{{");
        Assert.True(parserMatch.Success, $"models.ts 里找不到 export function parse{interfaceName}");
        var parserBody = ExtractBraceBlock(ts, parserMatch.Index + parserMatch.Length - 1, topLevelOnly: false);

        var keys = new List<string>();
        foreach (var rawLine in topLevel.Split(['\r', '\n', ';'], StringSplitOptions.RemoveEmptyEntries))
        {
            var match = Regex.Match(rawLine, @"^\s*(?:readonly\s+)?(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*(?<opt>\?)?\s*:");
            if (!match.Success || match.Groups["opt"].Success) continue;
            var name = match.Groups["name"].Value;
            if (!Regex.IsMatch(parserBody, $@"\bj\.{Regex.Escape(name)}\b")) continue;
            if (!keys.Contains(name, StringComparer.Ordinal)) keys.Add(name);
        }

        Assert.NotEmpty(keys);
        return keys;
    }

    private static string ExtractBraceBlock(string source, int openBraceIndex, bool topLevelOnly)
    {
        var sb = new StringBuilder();
        var depth = 0;
        for (var i = openBraceIndex; i < source.Length; i++)
        {
            var ch = source[i];
            var next = i + 1 < source.Length ? source[i + 1] : '\0';

            if (ch == '/' && next == '/')
            {
                i += 2;
                while (i < source.Length && source[i] != '\n') i++;
                if (depth == 1 || !topLevelOnly) sb.Append('\n');
                continue;
            }

            if (ch == '/' && next == '*')
            {
                i += 2;
                while (i + 1 < source.Length && !(source[i] == '*' && source[i + 1] == '/')) i++;
                i++;
                continue;
            }

            if (ch == '\'' || ch == '"' || ch == '`')
            {
                var quote = ch;
                if (depth >= 1 && (!topLevelOnly || depth == 1)) sb.Append(ch);
                i++;
                while (i < source.Length)
                {
                    var sc = source[i];
                    if (depth >= 1 && (!topLevelOnly || depth == 1)) sb.Append(sc);
                    if (sc == '\\' && i + 1 < source.Length)
                    {
                        i++;
                        if (depth >= 1 && (!topLevelOnly || depth == 1)) sb.Append(source[i]);
                    }
                    else if (sc == quote)
                    {
                        break;
                    }
                    i++;
                }
                continue;
            }

            if (ch == '{')
            {
                depth++;
                if (depth > 1 && !topLevelOnly) sb.Append(ch);
                continue;
            }

            if (ch == '}')
            {
                depth--;
                if (depth == 0) return sb.ToString();
                if (!topLevelOnly) sb.Append(ch);
                continue;
            }

            if (depth == 1 || !topLevelOnly) sb.Append(ch);
        }

        throw new InvalidOperationException("Unclosed brace block in models.ts");
    }

    private static void AssertHas(JsonElement element, IReadOnlyList<string> keys, string model)
    {
        foreach (var key in keys)
        {
            Assert.True(
                element.TryGetProperty(key, out var value) && value.ValueKind != JsonValueKind.Null,
                $"平板 App 的 {model} 必须有 {key}，电脑返回里没有：平板端解析会出现字段缺失或断开。");
        }
    }

    private static string RepoRoot()
    {
        return FixturePath.RepositoryRoot();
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
