using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class PackageTabletContentAiPipelineTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-ai-pipeline-" + Guid.NewGuid().ToString("N"));

    public PackageTabletContentAiPipelineTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        if (Directory.Exists(_root))
        {
            Directory.Delete(_root, recursive: true);
        }
    }

    private sealed class RecordingAiGateway : IMagpieGateway
    {
        public int ClueGroupCalls { get; private set; }
        public int StopPointCalls { get; private set; }
        public int TotalCalls => ClueGroupCalls + StopPointCalls;

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>([]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            var prompt = string.Join('\n', request.Messages.Select(m => m.Content));
            if (prompt.Contains("clue", StringComparison.OrdinalIgnoreCase) ||
                prompt.Contains("线索分组", StringComparison.Ordinal))
            {
                ClueGroupCalls++;
                return Task.FromResult("""
                {
                  "groups": [
                    { "rawKey": "2.线索/上 15/人物线索", "displayName": "一轮人物", "sortOrder": 0 },
                    { "rawKey": "2.线索/下 41/人物线索", "displayName": "二轮人物", "sortOrder": 1 },
                    { "rawKey": "图", "displayName": "案发现场", "sortOrder": 2 }
                  ]
                }
                """);
            }

            StopPointCalls++;
            return Task.FromResult("""
            {
              "stages": [
                { "stageIndex": 1, "label": "第一幕", "startPage": 1, "endPage": 2, "stopEvidence": "第一幕结束请停读" },
                { "stageIndex": 2, "label": "第二幕", "startPage": 3, "endPage": 4, "stopEvidence": "第二幕结束请停读" },
                { "stageIndex": 3, "label": "终幕", "startPage": 5, "endPage": 5, "stopEvidence": null }
              ]
            }
            """);
        }
    }

    private sealed class LedgerFeedSource : IPublicFeedSource, IEpistemicLedgerWriter
    {
        public string SessionId => "sess-ai-pipeline";
        public Task<string?> GetLiveSessionIdAsync(CancellationToken cancellationToken) => Task.FromResult<string?>(SessionId);
        public Task<PublicFeedSnapshot> ReadAsync(long afterSequence, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = SessionId, Messages = [], NextSequence = afterSequence });
        public Task<bool> SetRoleBookPageProgressAsync(string sessionId, string roleId, int openedPages, CancellationToken cancellationToken) =>
            Task.FromResult(true);
        public Task<bool> AppendInspectedCardAsync(string sessionId, string roleId, string cardId, CancellationToken cancellationToken) =>
            Task.FromResult(true);
        public Task<bool> SetPublicCardOpenedAsync(string sessionId, string cardId, bool opened, long version, CancellationToken cancellationToken) =>
            Task.FromResult(true);
    }

    private static (ScriptPackage Package, string AssetRoot, string PackagePath, string RoleId, string FileId) CreatePackageWithPagesAndDirtyGroups(string dir)
    {
        var assetRoot = Path.Combine(dir, "assets");
        Directory.CreateDirectory(assetRoot);
        var packagePath = Path.Combine(dir, "story.package.json");

        var seed = SyntheticPackage.Create();
        var file = seed.SourceFiles[0];
        var role = seed.Roles[0];

        var assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal);
        var spans = new List<SourceSpan>();
        var spanIds = new List<string>();
        for (var page = 1; page <= 5; page++)
        {
            var assetId = $"{role.RoleId}-p{page}";
            var bytes = new byte[] { (byte)page };
            File.WriteAllBytes(Path.Combine(assetRoot, assetId), bytes);
            assets[assetId] = new TabletAsset
            {
                AssetId = assetId,
                RelativePath = assetId,
                Kind = TabletAssetKind.RolePage,
                SourceFileId = file.FileId,
                SourcePageNumber = page,
                SourceContentHash = file.ContentHash,
                ContentHash = Convert.ToHexStringLower(SHA256.HashData(bytes)),
            };
            var spanId = $"span-p{page}";
            spanIds.Add(spanId);
            var text = $"这是第 {page} 页正文内容。";
            spans.Add(new SourceSpan
            {
                SpanId = spanId,
                FileId = file.FileId,
                PageNumber = page,
                BlockNumber = 1,
                ToolLocator = $"p{page}:b1",
                OriginalText = text,
                TextHash = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text))),
            });
        }

        var manifest = TabletManifest.Empty with
        {
            Assets = assets,
            Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal)
            {
                ["c-pic"] = new TabletCard
                {
                    CardId = "c-pic",
                    DisplayName = "现场照片",
                    GroupName = "图",
                    SourceOrder = 1,
                    FrontAssetId = $"{role.RoleId}-p1",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["c-r2"] = new TabletCard
                {
                    CardId = "c-r2",
                    DisplayName = "现场照片",
                    GroupName = "2.线索/下 41/人物线索",
                    SourceOrder = 2,
                    FrontAssetId = $"{role.RoleId}-p2",
                    PreparationState = TabletCardPreparationState.Ready,
                },
                ["c-r1"] = new TabletCard
                {
                    CardId = "c-r1",
                    DisplayName = "门禁记录",
                    GroupName = "2.线索/上 15/人物线索",
                    SourceOrder = 1,
                    FrontAssetId = $"{role.RoleId}-p3",
                    PreparationState = TabletCardPreparationState.Ready,
                },
            },
            Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal)
            {
                ["图"] = new TabletGroupPreparationState { GroupName = "图", Readiness = TabletGroupReadiness.Ready },
                ["2.线索/下 41/人物线索"] = new TabletGroupPreparationState { GroupName = "2.线索/下 41/人物线索", Readiness = TabletGroupReadiness.Ready },
                ["2.线索/上 15/人物线索"] = new TabletGroupPreparationState { GroupName = "2.线索/上 15/人物线索", Readiness = TabletGroupReadiness.Ready },
            },
        };

        var package = seed with
        {
            Version = string.IsNullOrWhiteSpace(seed.Version) ? "1" : seed.Version,
            ContentHash = string.IsNullOrWhiteSpace(seed.ContentHash) ? new string('a', 64) : seed.ContentHash,
            Roles = [role with { SourceSpanIds = spanIds }],
            Spans = spans,
            Tablet = manifest,
        };

        return (package, assetRoot, packagePath, role.RoleId, file.FileId);
    }

    [Fact]
    public async Task PackageTabletContent_invokes_AI_analyzers_when_gateway_injected_and_hits_disk_cache_on_reload()
    {
        var ct = TestContext.Current.CancellationToken;
        var (package, assetRoot, packagePath, roleId, _) = CreatePackageWithPagesAndDirtyGroups(_root);
        var gateway = new RecordingAiGateway();

        // 首次加载：注入 IMagpieGateway，真实触发 AI 线索分组清洗与 AI 停读点识别并落盘缓存
        var first = await PackageTabletContent.CreateAsync(
            package,
            assetRoot,
            packagePath: packagePath,
            gateway: gateway,
            modelId: "test-model",
            modelProvider: "test-provider",
            cancellationToken: ct);

        Assert.Equal(1, gateway.ClueGroupCalls);
        Assert.Equal(1, gateway.StopPointCalls);
        Assert.True(File.Exists(Path.Combine(assetRoot, "clue-groups.json")));
        Assert.True(File.Exists(Path.Combine(assetRoot, "stop-points.json")));

        // 验证 AI 输出的清洗分组名与排序生效，且同名卡 Label 不泄露原始脏路径
        Assert.Equal(["一轮人物", "二轮人物", "案发现场"], first.ClueGroups.Select(g => g.DisplayName).ToArray());
        Assert.Equal(["c-r1", "c-r2", "c-pic"], first.Cards.Select(c => c.CardId).ToArray());
        var dupCard = Assert.Single(first.Cards, c => c.CardId == "c-r2");
        Assert.Equal("现场照片（二轮人物 · 2）", dupCard.Label);
        Assert.DoesNotContain("/", dupCard.Label);

        // 验证 AI 输出的停读阶段生效
        var stages = first.ReadingStagesFor(roleId);
        Assert.Equal(3, stages.Count);
        Assert.Equal(2, stages[0].EndPage);
        Assert.Equal(4, stages[1].EndPage);
        Assert.Equal(5, stages[2].EndPage);

        // 二次加载：命中本地指纹缓存，绝不重复调用 AI
        var second = await PackageTabletContent.CreateAsync(
            package,
            assetRoot,
            packagePath: packagePath,
            gateway: gateway,
            modelId: "test-model",
            modelProvider: "test-provider",
            cancellationToken: ct);

        Assert.Equal(1, gateway.ClueGroupCalls);
        Assert.Equal(1, gateway.StopPointCalls);
        Assert.Equal(2, gateway.TotalCalls);
        Assert.Equal(["一轮人物", "二轮人物", "案发现场"], second.ClueGroups.Select(g => g.DisplayName).ToArray());
        Assert.Equal(3, second.ReadingStagesFor(roleId).Count);
    }

    [Fact]
    public async Task Open_round_is_blocked_at_stop_point_boundary_until_admin_releases_next_stage()
    {
        var ct = TestContext.Current.CancellationToken;
        var (package, assetRoot, packagePath, roleId, fileId) = CreatePackageWithPagesAndDirtyGroups(_root);
        var gateway = new RecordingAiGateway();

        // 写入 .rounds 元数据：round-1 到第 2 页（第 1 阶段内），round-2 到第 4 页（第 2 阶段，未放行时越界）
        var roundsJson = JsonSerializer.Serialize(new[]
        {
            new
            {
                packageId = package.PackageId,
                version = package.Version,
                contentHash = package.ContentHash,
                roleId,
                roundId = "round-1",
                endFileId = fileId,
                endSourcePageNumber = 2,
                reviewed = true,
            },
            new
            {
                packageId = package.PackageId,
                version = package.Version,
                contentHash = package.ContentHash,
                roleId,
                roundId = "round-2",
                endFileId = fileId,
                endSourcePageNumber = 4,
                reviewed = true,
            },
        });
        await File.WriteAllTextAsync(packagePath + ".rounds", roundsJson, ct);

        var content = await PackageTabletContent.CreateAsync(
            package,
            assetRoot,
            packagePath: packagePath,
            gateway: gateway,
            modelId: "test-model",
            cancellationToken: ct);

        var hostRoot = Path.Combine(_root, "host");
        Directory.CreateDirectory(hostRoot);
        await using var app = TabletWebHost.Create(
            content,
            new LedgerFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            hostRoot);
        var state = app.Services.GetRequiredService<TabletSpikeState>();
        state.SyncSession("sess-ai-pipeline");
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var playerClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            playerClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "player0123456789abcd");

            using var claimRes = await playerClient.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roleId)}", null, ct);
            Assert.Equal(HttpStatusCode.OK, claimRes.StatusCode);

            // 读取 role/book 拿到 roundUnseal 的 identity 与 binding
            using var bookRes = await playerClient.GetAsync("/tablet/role/book", ct);
            Assert.Equal(HttpStatusCode.OK, bookRes.StatusCode);
            using var bookDoc = JsonDocument.Parse(await bookRes.Content.ReadAsStringAsync(ct));
            var roundUnseal = bookDoc.RootElement.GetProperty("roundUnseal");
            var identityJson = roundUnseal.GetProperty("identity").GetRawText();
            var binding = roundUnseal.GetProperty("binding").GetString()!;
            var roundPayload = $"{{\"identity\":{identityJson},\"binding\":{JsonSerializer.Serialize(binding)}}}";

            // 1. round-1（至第 2 页，在第 1 阶段边界内）允许拆封
            using var r1Res = await playerClient.PostAsync(
                "/tablet/role/open-round/round-1",
                new StringContent(roundPayload, Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, r1Res.StatusCode);
            using (var r1Doc = JsonDocument.Parse(await r1Res.Content.ReadAsStringAsync(ct)))
            {
                Assert.True(r1Doc.RootElement.GetProperty("opened").GetBoolean());
                Assert.Equal(2, r1Doc.RootElement.GetProperty("openedPages").GetInt32());
            }

            // 2. 未放行第 2 阶段时，round-2（至第 4 页）必须被 409 STOP_POINT_BOUNDARY_EXCEEDED 强拦，绝不污染 OpenedPages
            using var r2Blocked = await playerClient.PostAsync(
                "/tablet/role/open-round/round-2",
                new StringContent(roundPayload, Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.Conflict, r2Blocked.StatusCode);
            using (var errDoc = JsonDocument.Parse(await r2Blocked.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal("STOP_POINT_BOUNDARY_EXCEEDED", errDoc.RootElement.GetProperty("code").GetString());
                Assert.Equal(2, errDoc.RootElement.GetProperty("allowedMaxPage").GetInt32());
                Assert.Equal(2, errDoc.RootElement.GetProperty("openedPages").GetInt32());
            }

            // 3. 普通非管理员设备尝试调用放行接口 -> 403 NOT_ADMIN
            using var nonAdminRelease = await playerClient.PostAsync(
                "/tablet/admin/reading-stage/release",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.Forbidden, nonAdminRelease.StatusCode);

            // 4. 管理员设备放行下一阶段（第 2 阶段，允许至第 4 页）
            using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            adminClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "admin0123456789abcde");
            adminClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('m', 48));
            using var adminCatalog = await adminClient.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, adminCatalog.StatusCode);
            var adminDevice = Assert.Single(state.ConnectedDevices());
            Assert.True(state.SetDeviceAdmin(adminDevice.Id, true));

            using var adminRelease = await adminClient.PostAsync(
                "/tablet/admin/reading-stage/release",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, adminRelease.StatusCode);
            using (var relDoc = JsonDocument.Parse(await adminRelease.Content.ReadAsStringAsync(ct)))
            {
                Assert.True(relDoc.RootElement.GetProperty("ok").GetBoolean());
                Assert.Equal(2, relDoc.RootElement.GetProperty("allowedStageIndex").GetInt32());
            }

            // 5. 放行第 2 阶段后，round-2（至第 4 页）成功拆封，但第 5 页（第 3 阶段）依然被拦
            using var r2Allowed = await playerClient.PostAsync(
                "/tablet/role/open-round/round-2",
                new StringContent(roundPayload, Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, r2Allowed.StatusCode);
            using (var r2Doc = JsonDocument.Parse(await r2Allowed.Content.ReadAsStringAsync(ct)))
            {
                Assert.True(r2Doc.RootElement.GetProperty("opened").GetBoolean());
                Assert.Equal(4, r2Doc.RootElement.GetProperty("openedPages").GetInt32());
            }

            using var stage3Blocked = await playerClient.PostAsync("/tablet/role/open/5", null, ct);
            Assert.Equal(HttpStatusCode.Conflict, stage3Blocked.StatusCode);
            using (var err3Doc = JsonDocument.Parse(await stage3Blocked.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal("STOP_POINT_BOUNDARY_EXCEEDED", err3Doc.RootElement.GetProperty("code").GetString());
                Assert.Equal(4, err3Doc.RootElement.GetProperty("allowedMaxPage").GetInt32());
            }
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Offline_heuristic_prepared_package_upgrades_clue_groups_via_AI_on_async_load_and_hits_ai_cache_on_reload()
    {
        var ct = TestContext.Current.CancellationToken;
        var subDir = Path.Combine(_root, "heuristic-upgrade");
        Directory.CreateDirectory(subDir);
        var (rawPackage, assetRoot, packagePath, _, _) = CreatePackageWithPagesAndDirtyGroups(subDir);

        // 1. 模拟离线兜底准备（与 TabletPackagePreparer.Prepare() 落盘完全一致：写入 heuristic DisplayName / SortOrder / OrganizationSource）
        var manifest = rawPackage.Tablet!;
        var groupInputs = manifest.Groups.Keys
            .Select(key =>
            {
                var groupCards = manifest.Cards.Values.Where(c => c.GroupName == key).ToArray();
                var firstOrder = groupCards.Length > 0 ? groupCards.Min(c => c.SourceOrder) : int.MaxValue;
                var samples = groupCards.OrderBy(c => c.SourceOrder).Take(4).Select(c => c.DisplayName).ToArray();
                return new ClueGroupInput(key, firstOrder, samples);
            })
            .ToArray();

        var heuristicPlan = ClueGroupOrganizer.OrganizeFallback(groupInputs);
        Assert.Equal("heuristic", heuristicPlan.Source);
        var cachePath = Path.Combine(assetRoot, "clue-groups.json");
        ClueGroupOrganizer.SaveToCache(cachePath, heuristicPlan);

        var heuristicGroups = new Dictionary<string, TabletGroupPreparationState>(manifest.Groups, StringComparer.Ordinal);
        foreach (var item in heuristicPlan.Groups)
        {
            heuristicGroups[item.RawKey] = heuristicGroups[item.RawKey] with
            {
                DisplayName = item.DisplayName,
                SortOrder = item.SortOrder,
                OrganizationSource = heuristicPlan.Source,
            };
        }

        var heuristicPackage = rawPackage with
        {
            Tablet = manifest with { Groups = heuristicGroups },
        };

        // 离线同步加载：使用启发式兜底结果
        var offlineContent = new PackageTabletContent(heuristicPackage, assetRoot, packagePath: packagePath);
        Assert.Equal(["第一轮人物", "第二轮人物", "现场图片"], offlineContent.ClueGroups.Select(g => g.DisplayName).ToArray());

        // 2. 后续配好 AI 模型走异步链路 CreateAsync：绝不能因 heuristic DisplayName/SortOrder 被永久跳过，必须真实调用 AI 升级并落盘 ai 缓存
        var gateway = new RecordingAiGateway();
        var upgraded = await PackageTabletContent.CreateAsync(
            heuristicPackage,
            assetRoot,
            packagePath: packagePath,
            gateway: gateway,
            modelId: "test-model",
            modelProvider: "test-provider",
            cancellationToken: ct);

        Assert.Equal(1, gateway.ClueGroupCalls);
        Assert.Equal(["一轮人物", "二轮人物", "案发现场"], upgraded.ClueGroups.Select(g => g.DisplayName).ToArray());

        var persistedCache = ClueGroupOrganizer.TryLoadFromCache(cachePath, ClueGroupOrganizer.ComputeGroupsFingerprint(groupInputs));
        Assert.NotNull(persistedCache);
        Assert.Equal("ai", persistedCache!.Source);

        // 3. 再次以相同 heuristicPackage 异步加载：直接命中本地 ai 缓存，0 次新增 AI 调用
        var reloaded = await PackageTabletContent.CreateAsync(
            heuristicPackage,
            assetRoot,
            packagePath: packagePath,
            gateway: gateway,
            modelId: "test-model",
            modelProvider: "test-provider",
            cancellationToken: ct);

        Assert.Equal(1, gateway.ClueGroupCalls);
        Assert.Equal(1, gateway.StopPointCalls);
        Assert.Equal(["一轮人物", "二轮人物", "案发现场"], reloaded.ClueGroups.Select(g => g.DisplayName).ToArray());
    }
}
