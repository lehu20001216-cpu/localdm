using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class ClueGroupOrganizerTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-clue-groups-" + Guid.NewGuid().ToString("N"));

    public ClueGroupOrganizerTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
                Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    private sealed class StubMagpieGateway : IMagpieGateway
    {
        private readonly Func<MagpieCompletionRequest, string> _complete;

        public int CompleteCallCount { get; private set; }

        public StubMagpieGateway(Func<MagpieCompletionRequest, string> complete) => _complete = complete;

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["qwen2.5-7b"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            CompleteCallCount++;
            return Task.FromResult(_complete(request));
        }
    }

    [Fact]
    public async Task OrganizeAsync_uses_AI_json_and_persists_fingerprint_cache()
    {
        var ct = TestContext.Current.CancellationToken;
        var cachePath = Path.Combine(_root, "clue-groups.json");
        var gateway = new StubMagpieGateway(_ =>
            """
            {
              "groups": [
                { "rawKey": "2.线索/上 15/人物线索", "displayName": "第一轮人物", "sortOrder": 0 },
                { "rawKey": "2.线索/下 41/人物线索", "displayName": "第二轮人物", "sortOrder": 1 },
                { "rawKey": "3.解锁手机/聊天记录", "displayName": "解锁手机", "sortOrder": 2 },
                { "rawKey": "图", "displayName": "现场图片", "sortOrder": 3 }
              ]
            }
            """);

        var inputs = new List<ClueGroupInput>
        {
            new("图", 0),
            new("3.解锁手机/聊天记录", 1),
            new("2.线索/下 41/人物线索", 2),
            new("2.线索/上 15/人物线索", 3),
        };

        var organizer = new ClueGroupOrganizer(gateway);
        var plan1 = await organizer.OrganizeAsync(
            inputs,
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);

        Assert.Equal("ai", plan1.Source);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal(["第一轮人物", "第二轮人物", "解锁手机", "现场图片"], plan1.Groups.Select(g => g.DisplayName).ToArray());
        Assert.Equal([0, 1, 2, 3], plan1.Groups.Select(g => g.SortOrder).ToArray());

        // 二次调用命中缓存，不重复请求 AI
        var plan2 = await organizer.OrganizeAsync(
            inputs,
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal(1, gateway.CompleteCallCount);
        Assert.Equal(plan1.GroupsFingerprint, plan2.GroupsFingerprint);

        // 输入集合改变后指纹失效
        var expanded = inputs.Append(new ClueGroupInput("4.教授日记", 4)).ToList();
        var plan3 = await organizer.OrganizeAsync(
            expanded,
            modelId: "qwen2.5-7b",
            cachePath: cachePath,
            cancellationToken: ct);
        Assert.Equal(2, gateway.CompleteCallCount);
        Assert.NotEqual(plan1.GroupsFingerprint, plan3.GroupsFingerprint);
        Assert.Equal(5, plan3.Groups.Count);
    }

    [Fact]
    public void OrganizeFallback_cleans_messy_paths_and_orders_by_game_flow()
    {
        var inputs = new List<ClueGroupInput>
        {
            new("图", 0),
            new("4.实验日志/教授日记 (6张)", 1),
            new("3.手机/解锁手机", 2),
            new("2.线索/下 41/人物线索", 3),
            new("2.线索/上 15/人物线索", 4),
        };

        var plan = ClueGroupOrganizer.OrganizeFallback(inputs);

        Assert.Equal("heuristic", plan.Source);
        Assert.Equal(5, plan.Groups.Count);

        // 所有展示名称必须为干净的短中文标签：不含斜杠、反斜杠、原始数字前缀，且互不重复
        foreach (var g in plan.Groups)
        {
            Assert.DoesNotContain("/", g.DisplayName, StringComparison.Ordinal);
            Assert.DoesNotContain("\\", g.DisplayName, StringComparison.Ordinal);
            Assert.False(Regex.IsMatch(g.DisplayName, @"^\d+[\.\-_、]"), $"不应包含数字前缀: {g.DisplayName}");
            Assert.InRange(g.DisplayName.Length, 2, 8);
        }

        Assert.Equal(plan.Groups.Count, plan.Groups.Select(g => g.DisplayName).Distinct(StringComparer.Ordinal).Count());

        // 流程顺序验证：上(第一轮) < 下(第二轮) < 手机 < 日记/日志 < 图片
        var byKey = plan.Groups.ToDictionary(g => g.RawKey, g => g);
        Assert.Equal("现场图片", byKey["图"].DisplayName);
        Assert.True(byKey["2.线索/上 15/人物线索"].SortOrder < byKey["2.线索/下 41/人物线索"].SortOrder);
        Assert.True(byKey["2.线索/下 41/人物线索"].SortOrder < byKey["3.手机/解锁手机"].SortOrder);
        Assert.True(byKey["3.手机/解锁手机"].SortOrder < byKey["4.实验日志/教授日记 (6张)"].SortOrder);
        Assert.True(byKey["4.实验日志/教授日记 (6张)"].SortOrder < byKey["图"].SortOrder);
    }

    [Fact]
    public async Task Catalog_endpoint_returns_organized_clueGroups_and_card_groupDisplayName_in_flow_order()
    {
        var ct = TestContext.Current.CancellationToken;
        var manifest = new TabletManifest
        {
            ManifestVersion = TabletManifest.CurrentManifestVersion,
            AssetRootFingerprint = new string('a', 64),
            Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal),
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["c-pic"] = new TabletCard
                {
                    CardId = "c-pic",
                    DisplayName = "客厅合照",
                    GroupName = "图",
                    SourceOrder = 1,
                    FrontAssetId = "a1",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["c-r2"] = new TabletCard
                {
                    CardId = "c-r2",
                    DisplayName = "死者日记",
                    GroupName = "2.线索/下 41/人物线索",
                    SourceOrder = 1,
                    FrontAssetId = "a2",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["c-r1"] = new TabletCard
                {
                    CardId = "c-r1",
                    DisplayName = "门禁记录",
                    GroupName = "2.线索/上 15/人物线索",
                    SourceOrder = 1,
                    FrontAssetId = "a3",
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["图"] = new TabletGroupPreparationState
                {
                    GroupName = "图",
                    Readiness = TabletGroupReadiness.Ready,
                    DisplayName = "现场图片",
                    SortOrder = 2,
                },
                ["2.线索/下 41/人物线索"] = new TabletGroupPreparationState
                {
                    GroupName = "2.线索/下 41/人物线索",
                    Readiness = TabletGroupReadiness.Ready,
                    DisplayName = "第二轮人物",
                    SortOrder = 1,
                },
                ["2.线索/上 15/人物线索"] = new TabletGroupPreparationState
                {
                    GroupName = "2.线索/上 15/人物线索",
                    Readiness = TabletGroupReadiness.Ready,
                    DisplayName = "第一轮人物",
                    SortOrder = 0,
                },
            },
        };

        var catalog = TabletQueries.BuildCatalog(manifest);
        Assert.Equal(["c-r1", "c-r2", "c-pic"], catalog.Select(c => c.CardId).ToArray());
        Assert.Equal(["第一轮人物", "第二轮人物", "现场图片"], catalog.Select(c => c.GroupDisplayName).ToArray());
        // 原始分组键保留为内部 ID
        Assert.Equal(["2.线索/上 15/人物线索", "2.线索/下 41/人物线索", "图"], catalog.Select(c => c.GroupName).ToArray());

        // 重名线索卡 Label 拼接清洗后的分组展示名，严禁泄露原始脏路径
        var dupManifest = manifest with
        {
            Cards = new Dictionary<string, TabletCard>(manifest.Cards, StringComparer.Ordinal)
            {
                ["c-r2"] = manifest.Cards["c-r2"] with { DisplayName = "门禁记录" },
            },
        };
        var dupCatalog = TabletQueries.BuildCatalog(dupManifest);
        Assert.Equal("门禁记录（第一轮人物 · 1）", dupCatalog.Single(c => c.CardId == "c-r1").Label);
        Assert.Equal("门禁记录（第二轮人物 · 1）", dupCatalog.Single(c => c.CardId == "c-r2").Label);
        Assert.All(dupCatalog, item => Assert.DoesNotContain("/", item.Label));

        // 验证 HTTP /tablet/catalog 返回 clueGroups 与卡片清洗字段
        var content = new OrganizedCatalogContent(catalog);
        var hostRoot = Path.Combine(_root, "http-host");
        Directory.CreateDirectory(hostRoot);
        await using var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            hostRoot);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "clues0123456789abcde");
            using var res = await client.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);

            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            var groups = doc.RootElement.GetProperty("clueGroups");
            Assert.Equal(3, groups.GetArrayLength());
            Assert.Equal("第一轮人物", groups[0].GetProperty("displayName").GetString());
            Assert.Equal(0, groups[0].GetProperty("sortOrder").GetInt32());
            Assert.Equal("第二轮人物", groups[1].GetProperty("displayName").GetString());
            Assert.Equal("现场图片", groups[2].GetProperty("displayName").GetString());

            var cards = doc.RootElement.GetProperty("cards");
            Assert.Equal("第一轮人物", cards[0].GetProperty("groupDisplayName").GetString());
            Assert.Equal(0, cards[0].GetProperty("groupSortOrder").GetInt32());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private sealed class OrganizedCatalogContent(IReadOnlyList<TabletCatalogItem> cards) : ITabletContent
    {
        public string StoryTitle => "测试剧本";

        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("role-1", "角色甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } = cards;

        public IReadOnlyList<OrganizedClueGroup> ClueGroups { get; } =
        [
            new OrganizedClueGroup { RawKey = "2.线索/上 15/人物线索", DisplayName = "第一轮人物", SortOrder = 0 },
            new OrganizedClueGroup { RawKey = "2.线索/下 41/人物线索", DisplayName = "第二轮人物", SortOrder = 1 },
            new OrganizedClueGroup { RawKey = "图", DisplayName = "现场图片", SortOrder = 2 },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } =
            new Dictionary<string, RoleBookText>
            {
                ["role-1"] = new RoleBookText { RoleId = "role-1", Chapters = [], SourcePageAssetIds = ["p1"] },
            };

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.AssetMissing;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }
}
