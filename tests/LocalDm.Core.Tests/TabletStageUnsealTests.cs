using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletStageUnsealTests
{
    private sealed class MultiStageTabletContent : ITabletContent
    {
        public string StoryTitle => "古堡谜案";

        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new TabletRole("role-a", "侦探"),
        ];

        public IReadOnlyList<TabletCatalogItem> Cards => [];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } =
            new Dictionary<string, RoleBookText>
            {
                ["role-a"] = new RoleBookText
                {
                    RoleId = "role-a",
                    Chapters = [],
                    SourcePageAssetIds = ["p1", "p2", "p3", "p4", "p5", "p6"],
                },
            };

        private readonly IReadOnlyList<RoleReadingStage> _stages =
        [
            new RoleReadingStage { StageIndex = 1, StageId = "stage-1", Label = "第一幕", StartPage = 1, EndPage = 3, StopEvidence = "第一幕结束，请停止阅读" },
            new RoleReadingStage { StageIndex = 2, StageId = "stage-2", Label = "第二幕", StartPage = 4, EndPage = 5, StopEvidence = "此处停读" },
            new RoleReadingStage { StageIndex = 3, StageId = "stage-3", Label = "尾声", StartPage = 6, EndPage = 6 },
        ];

        public IReadOnlyList<RoleReadingStage> ReadingStagesFor(string roleId) =>
            string.Equals(roleId, "role-a", StringComparison.Ordinal) ? _stages : [];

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

    [Fact]
    public async Task Stage_unseal_batch_opens_current_stage_and_strictly_blocks_crossing_stop_point()
    {
        var ct = TestContext.Current.CancellationToken;
        var state = new TabletSpikeState(new MultiStageTabletContent());
        Assert.True(state.TryClaim("dev-1", "role-a"));

        // 1. 一键拆封第 1 阶段（1..3 页）
        var batch1 = await state.CommitStageUnsealAsync("dev-1", "role-a", requestedTargetPage: null, _ => Task.FromResult(true), ct);
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.Committed, batch1.Result);
        Assert.Equal(3, batch1.OpenedPages);
        Assert.Equal(3, batch1.AllowedMaxPage);

        // 2. 幂等重试：当前阶段已全部拆封，再次调用不会跨入第 2 阶段
        var retry = await state.CommitStageUnsealAsync("dev-1", "role-a", requestedTargetPage: null, _ => Task.FromResult(true), ct);
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.Committed, retry.Result);
        Assert.Equal(3, retry.OpenedPages);
        Assert.Equal(3, retry.AllowedMaxPage);

        // 3. 反越界红线：单页拆封尝试翻到第 4 页必须被拒绝，且不污染 OpenedPages
        Assert.False(state.OpenPage("dev-1", 4));
        Assert.Equal(3, state.Session("dev-1").OpenedPages);

        var singlePrepare = state.PrepareRoleBookPage("dev-1", "role-a", 4, out _);
        Assert.Equal(TabletSpikeState.RoleBookPagePreparation.BoundaryExceeded, singlePrepare);

        // 4. 反越界红线：批量拆封请求 targetPage=4 必须返回 BoundaryExceeded
        var crossByPage = await state.CommitStageUnsealAsync("dev-1", "role-a", requestedTargetPage: 4, _ => Task.FromResult(true), ct);
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.BoundaryExceeded, crossByPage.Result);
        Assert.Equal(3, state.Session("dev-1").OpenedPages);

        // 5. 主持人放行第 2 阶段后，可以单页或批量拆封至第 5 页，但仍不可越界到第 6 页
        state.ReleaseReadingStage("role-a", 2);
        Assert.True(state.OpenPage("dev-1", 4));
        Assert.Equal(4, state.Session("dev-1").OpenedPages);

        var batch2 = await state.CommitStageUnsealAsync("dev-1", "role-a", requestedTargetPage: null, _ => Task.FromResult(true), ct);
        Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.Committed, batch2.Result);
        Assert.Equal(5, batch2.OpenedPages);
        Assert.Equal(5, batch2.AllowedMaxPage);

        Assert.False(state.OpenPage("dev-1", 6));
        Assert.Equal(5, state.Session("dev-1").OpenedPages);
    }

    [Fact]
    public async Task Http_endpoints_expose_readingStages_batch_unseal_and_reject_boundary_crossing_with_409()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-stage-http-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);

        await using var app = TabletWebHost.Create(
            new MultiStageTabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root);
        var state = app.Services.GetRequiredService<TabletSpikeState>();
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "stage0123456789abcde");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('s', 48));

            // 领取角色
            using var claimRes = await client.PostAsync(
                "/tablet/claim?roleId=role-a",
                content: null,
                ct);
            Assert.Equal(HttpStatusCode.OK, claimRes.StatusCode);

            // GET /tablet/role/book 返回 readingStages
            using var bookRes = await client.GetAsync("/tablet/role/book", ct);
            Assert.Equal(HttpStatusCode.OK, bookRes.StatusCode);
            using (var bookDoc = JsonDocument.Parse(await bookRes.Content.ReadAsStringAsync(ct)))
            {
                var rs = bookDoc.RootElement.GetProperty("readingStages");
                Assert.Equal(1, rs.GetProperty("allowedStageIndex").GetInt32());
                Assert.Equal(3, rs.GetProperty("allowedMaxPage").GetInt32());
                Assert.Equal(3, rs.GetProperty("stages").GetArrayLength());
            }

            // POST /tablet/role/open-stage 一键拆封本阶段
            using var stageRes = await client.PostAsync(
                "/tablet/role/open-stage",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, stageRes.StatusCode);
            using (var stageDoc = JsonDocument.Parse(await stageRes.Content.ReadAsStringAsync(ct)))
            {
                Assert.True(stageDoc.RootElement.GetProperty("opened").GetBoolean());
                Assert.Equal(3, stageDoc.RootElement.GetProperty("openedPages").GetInt32());
                Assert.Equal(3, stageDoc.RootElement.GetProperty("allowedMaxPage").GetInt32());
            }

            // 红线 1：POST /tablet/role/open/4 必须返回 409 STOP_POINT_BOUNDARY_EXCEEDED
            using var singleCrossRes = await client.PostAsync("/tablet/role/open/4", content: null, ct);
            Assert.Equal(HttpStatusCode.Conflict, singleCrossRes.StatusCode);
            using (var errDoc = JsonDocument.Parse(await singleCrossRes.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal("STOP_POINT_BOUNDARY_EXCEEDED", errDoc.RootElement.GetProperty("code").GetString());
                Assert.Equal(3, errDoc.RootElement.GetProperty("allowedMaxPage").GetInt32());
            }

            // 红线 2：POST /tablet/role/open-stage 指定越界 targetPage=4 必须返回 409 STOP_POINT_BOUNDARY_EXCEEDED
            using var batchCrossRes = await client.PostAsync(
                "/tablet/role/open-stage",
                new StringContent("""{"targetPage":4}""", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.Conflict, batchCrossRes.StatusCode);
            using (var errDoc = JsonDocument.Parse(await batchCrossRes.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal("STOP_POINT_BOUNDARY_EXCEEDED", errDoc.RootElement.GetProperty("code").GetString());
            }

            // 确认 OpenedPages 未被越界请求污染
            using var verifyBookRes = await client.GetAsync("/tablet/role/book", ct);
            Assert.Equal(HttpStatusCode.OK, verifyBookRes.StatusCode);
            using (var verifyDoc = JsonDocument.Parse(await verifyBookRes.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal(3, verifyDoc.RootElement.GetProperty("openedPages").GetInt32());
            }

            // 未授管理员权限时，调用放行接口必须返回 403
            using var forbiddenRelease = await client.PostAsync(
                "/tablet/admin/reading-stage/release",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenRelease.StatusCode);

            // 授予管理员权限后，放行下一阶段（第 2 阶段：允许至第 5 页）
            var deviceId = Assert.Single(state.ConnectedDevices()).Id;
            Assert.True(state.SetDeviceAdmin(deviceId, true));
            using var releaseRes = await client.PostAsync(
                "/tablet/admin/reading-stage/release",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, releaseRes.StatusCode);

            // 放行后一键拆封可合法推进至第 5 页，但第 6 页（第 3 阶段）依然被拦
            using var stage2Res = await client.PostAsync(
                "/tablet/role/open-stage",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, stage2Res.StatusCode);
            using (var stage2Doc = JsonDocument.Parse(await stage2Res.Content.ReadAsStringAsync(ct)))
            {
                Assert.True(stage2Doc.RootElement.GetProperty("opened").GetBoolean());
                Assert.Equal(5, stage2Doc.RootElement.GetProperty("openedPages").GetInt32());
                Assert.Equal(5, stage2Doc.RootElement.GetProperty("allowedMaxPage").GetInt32());
            }

            using var stage3CrossRes = await client.PostAsync("/tablet/role/open/6", content: null, ct);
            Assert.Equal(HttpStatusCode.Conflict, stage3CrossRes.StatusCode);
            using (var err3Doc = JsonDocument.Parse(await stage3CrossRes.Content.ReadAsStringAsync(ct)))
            {
                Assert.Equal("STOP_POINT_BOUNDARY_EXCEEDED", err3Doc.RootElement.GetProperty("code").GetString());
                Assert.Equal(5, err3Doc.RootElement.GetProperty("allowedMaxPage").GetInt32());
            }
        }
        finally
        {
            await app.StopAsync(ct);
            if (Directory.Exists(root))
                Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Catalog_exposes_readingStages_and_updates_etag_when_admin_releases_next_stage()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-catalog-stage-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);

        await using var app = TabletWebHost.Create(
            new MultiStageTabletContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root);
        var state = app.Services.GetRequiredService<TabletSpikeState>();
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var player = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            player.DefaultRequestHeaders.Add("X-LocalDm-Device", "player123456789abcde");
            player.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('p', 48));

            using var admin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            admin.DefaultRequestHeaders.Add("X-LocalDm-Device", "admin0123456789abcde");
            admin.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('a', 48));

            using var claimRes = await player.PostAsync("/tablet/claim?roleId=role-a", content: null, ct);
            Assert.Equal(HttpStatusCode.OK, claimRes.StatusCode);

            // 1. 玩家首次拉取 /tablet/catalog：透出第 1 阶段边界（allowedStageIndex=1, allowedMaxPage=3）
            using var cat1 = await player.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, cat1.StatusCode);
            var etag1 = cat1.Headers.ETag?.Tag;
            Assert.False(string.IsNullOrWhiteSpace(etag1));
            using (var doc1 = JsonDocument.Parse(await cat1.Content.ReadAsStringAsync(ct)))
            {
                var rs = doc1.RootElement.GetProperty("readingStages");
                Assert.Equal(1, rs.GetProperty("allowedStageIndex").GetInt32());
                Assert.Equal(3, rs.GetProperty("allowedMaxPage").GetInt32());
                Assert.Equal(3, rs.GetProperty("stages").GetArrayLength());
            }

            // 2. 状态未变化时带 If-None-Match 命中 304
            using (var condReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog"))
            {
                condReq.Headers.TryAddWithoutValidation("If-None-Match", etag1);
                using var condRes = await player.SendAsync(condReq, ct);
                Assert.Equal(HttpStatusCode.NotModified, condRes.StatusCode);
            }

            // 3. 管理员放行第 2 阶段
            using var adminInit = await admin.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, adminInit.StatusCode);
            var adminDevice = state.ConnectedDevices().Single(d => string.IsNullOrEmpty(d.RoleId));
            Assert.True(state.SetDeviceAdmin(adminDevice.Id, true));

            using var releaseRes = await admin.PostAsync(
                "/tablet/admin/reading-stage/release",
                new StringContent("{}", Encoding.UTF8, "application/json"),
                ct);
            Assert.Equal(HttpStatusCode.OK, releaseRes.StatusCode);

            // 4. 玩家携带旧 ETag 再次轮询 /tablet/catalog：必须返回 200 并透出最新的第 2 阶段边界（allowedStageIndex=2, allowedMaxPage=5）
            using (var afterReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog"))
            {
                afterReq.Headers.TryAddWithoutValidation("If-None-Match", etag1);
                using var afterRes = await player.SendAsync(afterReq, ct);
                Assert.Equal(HttpStatusCode.OK, afterRes.StatusCode);
                using var doc2 = JsonDocument.Parse(await afterRes.Content.ReadAsStringAsync(ct));
                var rs2 = doc2.RootElement.GetProperty("readingStages");
                Assert.Equal(2, rs2.GetProperty("allowedStageIndex").GetInt32());
                Assert.Equal(5, rs2.GetProperty("allowedMaxPage").GetInt32());
            }
        }
        finally
        {
            await app.StopAsync(ct);
            if (Directory.Exists(root))
                Directory.Delete(root, recursive: true);
        }
    }
}
