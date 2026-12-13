using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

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
    public void Card_grants_survive_a_restart_and_are_dropped_when_the_game_is_reset()
    {
        var root = TempDir();
        try
        {
            var store = Path.Combine(root, "tablet-card-grants.json");
            var first = new TabletSpikeState(new PrivateCardContent(), store);
            Assert.True(first.TryClaim("devicePersistA0123456", "role-1"));
            Assert.True(first.SetSessionStarted("session-private", true, "session-private"));
            Assert.True(first.SetCardGrant("private-card", "role-1", true));

            // 软件重启：新实例读回同一局的授权，平板重新认领后不必再授权一遍。
            var restarted = new TabletSpikeState(new PrivateCardContent(), store);
            Assert.True(restarted.SetSessionStarted("session-private", true, "session-private"));
            Assert.True(restarted.HasCardGrant("private-card", "role-1"));

            // 换了一局（另一个存档）不能读到这局的授权。
            var otherGame = new TabletSpikeState(new PrivateCardContent(), store);
            Assert.True(otherGame.SetSessionStarted("session-other", true, "session-other"));
            Assert.False(otherGame.HasCardGrant("private-card", "role-1"));

            // 同一存档重新开局（回到未开始）：旧授权作废，之后重启也不再带回来。
            Assert.True(restarted.SetSessionStarted("session-private", false, "session-private"));
            Assert.False(restarted.HasCardGrant("private-card", "role-1"));
            var afterReset = new TabletSpikeState(new PrivateCardContent(), store);
            Assert.True(afterReset.SetSessionStarted("session-private", true, "session-private"));
            Assert.False(afterReset.HasCardGrant("private-card", "role-1"));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Card_grant_reports_failure_and_keeps_the_previous_state_when_the_store_cannot_be_written()
    {
        var root = TempDir();
        try
        {
            // 父目录不存在：写盘必然失败（DirectoryNotFoundException 属于 IOException）。
            var store = Path.Combine(root, "无此目录", "tablet-card-grants.json");
            var state = new TabletSpikeState(new PrivateCardContent(), store);
            Assert.True(state.TryClaim("devicePersistA0123456", "role-1"));
            Assert.True(state.SetSessionStarted("session-private", true, "session-private"));

            Assert.False(state.SetCardGrant("private-card", "role-1", true));
            Assert.False(state.HasCardGrant("private-card", "role-1"));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Admin_changes_report_failure_and_roll_back_when_the_store_cannot_be_written()
    {
        var root = TempDir();
        try
        {
            var store = Path.Combine(root, "tablet-card-grants.json");
            var broken = false;
            var state = new TabletSpikeState(new PrivateCardContent(), store, (path, json) =>
            {
                if (broken) throw new IOException("磁盘满");
                File.WriteAllText(path, json);
            });
            const string firstKey = "app-admin-write-fail-0123456789";
            const string secondKey = "app-admin-write-fail-9876543210";
            const string secret = "abcdef0123456789abcdef0123456789";
            Assert.True(state.AuthenticateDevice(firstKey, secret));
            Assert.True(state.AuthenticateDevice(secondKey, secret));
            state.TouchDevice(firstKey);
            state.TouchDevice(secondKey);
            Assert.True(state.TryClaim(firstKey, "role-1"));
            Assert.True(state.TryClaim(secondKey, "role-2"));
            var firstDevice = Assert.Single(state.ConnectedDevices(firstKey), device => device.IsSelf);
            Assert.True(state.SetDeviceAdmin(firstDevice.Id, true));
            Assert.True(state.IsAdmin(firstKey));

            // 之后每一次写盘都失败：内存改动必须回退，对外报失败。
            broken = true;
            Assert.False(state.ClearAdmins());
            Assert.Equal(1, state.AdminCount);
            Assert.True(state.IsAdmin(firstKey));

            Assert.False(state.SetRoleAdmin("role-1", false));
            Assert.True(state.IsAdmin(firstKey));

            var target = Assert.Single(state.ConnectedDevices(firstKey), device => !device.IsSelf);
            state.TouchDevice(secondKey); // 离线设备会被拒绝（Rejected），这里要的是写盘失败那条路径
            Assert.False(state.SetDeviceAdmin(target.Id, true, null, null, out var failure));
            Assert.Equal(AdminChangeFailure.NotPersisted, failure);
            Assert.Equal(1, state.AdminCount);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Private_cards_require_a_role_grant_and_keep_flip_state_private()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new PrivateCardContent();
            var feed = new SwitchableFeed("session-private");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var roleOne = Device(baseAddress, "devicePrivateA0123456");
                var roleTwo = Device(baseAddress, "devicePrivateB0123456");
                var unclaimed = Device(baseAddress, "devicePrivateC0123456");
                var state = app.Services.GetRequiredService<TabletSpikeState>();

                Assert.Equal(HttpStatusCode.OK, (await roleOne.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await roleTwo.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
                await roleOne.GetStringAsync("/tablet/public?after=0", ct);
                Assert.True(state.SetSessionStarted("session-private", true, "session-private"));

                Assert.False(state.SetCardGrant("private-card", "role-missing", true));
                Assert.False(state.SetCardGrant("private-card", "role-2", true));
                Assert.False(state.SetCardGrant("public-card", "role-1", true));
                Assert.False(state.SetCardGrant("private-card", "role-1", false));
                Assert.False(state.HasCardGrant("private-card", "role-1"));

                using (var privateCatalog = JsonDocument.Parse(await roleOne.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.DoesNotContain(
                        privateCatalog.RootElement.GetProperty("cards").EnumerateArray(),
                        card => card.GetProperty("cardId").GetString() == "private-card");
                }

                Assert.Equal(HttpStatusCode.Forbidden, (await roleOne.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await unclaimed.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await roleOne.PostAsJsonAsync(
                    "/tablet/cards/private-card/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-private", generation = 0 },
                    ct)).StatusCode);

                Assert.True(state.SetCardGrant("private-card", "role-1", true));
                Assert.True(state.HasCardGrant("private-card", "role-1"));
                Assert.False(state.HasCardGrant("private-card", "role-2"));
                using (var authorizedCatalog = JsonDocument.Parse(await roleOne.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Contains(
                        authorizedCatalog.RootElement.GetProperty("cards").EnumerateArray(),
                        card => card.GetProperty("cardId").GetString() == "private-card");
                }
                using (var otherCatalog = JsonDocument.Parse(await roleTwo.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.DoesNotContain(
                        otherCatalog.RootElement.GetProperty("cards").EnumerateArray(),
                        card => card.GetProperty("cardId").GetString() == "private-card");
                }

                Assert.Equal(HttpStatusCode.OK, (await roleOne.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await roleOne.GetAsync("/tablet/cards/private-card/back", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await roleTwo.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await roleTwo.GetAsync("/tablet/cards/private-card/back", ct)).StatusCode);

                Assert.Equal(HttpStatusCode.OK, (await roleOne.PostAsJsonAsync(
                    "/tablet/cards/private-card/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-private", generation = 0 },
                    ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await roleTwo.PostAsJsonAsync(
                    "/tablet/cards/private-card/view",
                    new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-private", generation = 0 },
                    ct)).StatusCode);

                using (var authorizedPublic = JsonDocument.Parse(await roleOne.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    var view = authorizedPublic.RootElement.GetProperty("cardViews").GetProperty("private-card");
                    Assert.True(view.GetProperty("seen").GetBoolean());
                    Assert.False(view.TryGetProperty("showBack", out _));
                }
                using (var otherPublic = JsonDocument.Parse(await roleTwo.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    var sharedView = otherPublic.RootElement.GetProperty("cardViews").GetProperty("private-card");
                    Assert.True(sharedView.GetProperty("seen").GetBoolean());
                }

                Assert.Equal(HttpStatusCode.OK, (await roleOne.PostAsync("/tablet/release", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await roleOne.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.True(state.HasCardGrant("private-card", "role-1"));
                var replacementDevice = Device(baseAddress, "devicePrivateD0123456");
                Assert.Equal(HttpStatusCode.OK, (await replacementDevice.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await replacementDevice.GetAsync("/tablet/cards/private-card/front", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await roleTwo.GetAsync("/tablet/cards/public-card/front", ct)).StatusCode);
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
    public async Task C2_Shared_card_seen_syncs_across_devices_without_syncing_flip_direction()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                using var anonymous = new HttpClient(new HttpClientHandler { UseCookies = false })
                {
                    BaseAddress = baseAddress,
                };
                Assert.Equal(
                    HttpStatusCode.Unauthorized,
                    (await anonymous.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                var tabletA = Device(baseAddress, "deviceA0123456789abc");
                var tabletB = Device(baseAddress, "deviceB0123456789abc");
                Assert.Equal(HttpStatusCode.OK, (await tabletA.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await tabletB.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);

                // A 报告已看过；旧客户端即使发送 showBack，服务端也不得持久化该设备的翻面。
                using var updateBack = await tabletA.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.OK, updateBack.StatusCode);

                // 单面卡：旧客户端发送 showBack=true，也只更新 seen，不返回设备翻面。
                using var updateSingle = await tabletA.PostAsJsonAsync(
                    "/tablet/cards/card-single/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.OK, updateSingle.StatusCode);
                using var singleJson = JsonDocument.Parse(await updateSingle.Content.ReadAsStringAsync(ct));
                Assert.True(singleJson.RootElement.GetProperty("seen").GetBoolean());
                Assert.False(singleJson.RootElement.TryGetProperty("showBack", out _));

                // 暂停分发、未知卡、越界路径全部拒绝且不写入状态。
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tabletA.PostAsJsonAsync(
                        "/tablet/cards/card-paused/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.NotFound,
                    (await tabletA.PostAsJsonAsync(
                        "/tablet/cards/nope/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.NotFound,
                    (await tabletA.PostAsJsonAsync(
                        "/tablet/cards/..%2Fcard-back/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                // B 在 public 与 catalog 中只同步 seen/version；两台设备的朝向由各自本地维护。
                foreach (var endpoint in new[] { "/tablet/public?after=0", "/tablet/catalog" })
                {
                    using var doc = JsonDocument.Parse(await tabletB.GetStringAsync(endpoint, ct));
                    var views = doc.RootElement.GetProperty("cardViews");
                    Assert.True(views.GetProperty("card-back").GetProperty("seen").GetBoolean());
                    Assert.False(views.GetProperty("card-back").TryGetProperty("showBack", out _));
                    Assert.True(views.GetProperty("card-single").GetProperty("seen").GetBoolean());
                    Assert.False(views.GetProperty("card-single").TryGetProperty("showBack", out _));
                    Assert.False(views.TryGetProperty("card-paused", out _));
                }

                // 角色 B 可以取消已看过（seen=false），A 也能同步看到未看过状态，旧版本冲突返回当前值。
                using var unmark = await tabletB.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = false, showBack = true, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.OK, unmark.StatusCode);
                using (var unmarkJson = JsonDocument.Parse(await unmark.Content.ReadAsStringAsync(ct)))
                {
                    Assert.False(unmarkJson.RootElement.GetProperty("seen").GetBoolean());
                    Assert.Equal(2L, unmarkJson.RootElement.GetProperty("version").GetInt64());
                }

                using (var staleConflict = await tabletA.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                    ct))
                {
                    Assert.Equal(HttpStatusCode.Conflict, staleConflict.StatusCode);
                    using var conflictJson = JsonDocument.Parse(await staleConflict.Content.ReadAsStringAsync(ct));
                    Assert.False(conflictJson.RootElement.GetProperty("current").GetProperty("seen").GetBoolean());
                    Assert.Equal(2L, conflictJson.RootElement.GetProperty("current").GetProperty("version").GetInt64());
                    Assert.False(conflictJson.RootElement.GetProperty("current").TryGetProperty("showBack", out _));
                }

                using (var docA = JsonDocument.Parse(await tabletA.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    Assert.False(docA.RootElement.GetProperty("cardViews").GetProperty("card-back").GetProperty("seen").GetBoolean());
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
            var switchable = new SwitchableTabletContent();
            switchable.Set(new TestCardContent());
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                switchable,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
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
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                // 同剧本重开（仅 sessionId 变化）必须清空上一局卡片状态。
                feed.SessionId = "session-2";
                using (var nextSessionPub = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    Assert.Empty(nextSessionPub.RootElement.GetProperty("cardViews").EnumerateObject());
                }

                // 再次翻看，然后切换剧本（ContentGeneration 变化），同样清空。
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-2", generation = 0 },
                        ct)).StatusCode);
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

    [Fact]
    public async Task Unclaimed_device_cannot_mutate_shared_card_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var unclaimed = Device(baseAddress, "deviceU0123456789abc");
                var observer = Device(baseAddress, "deviceO0123456789abc");

                // 合法设备号但从未认领任何角色：必须拒绝写入并返回 403。
                Assert.Equal(
                    HttpStatusCode.Forbidden,
                    (await unclaimed.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                using (var doc = JsonDocument.Parse(await observer.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Empty(doc.RootElement.GetProperty("cardViews").EnumerateObject());
                }

                // 认领后允许更新；主动退出或被电脑释放角色后，立即恢复为 403。
                Assert.Equal(HttpStatusCode.OK, (await unclaimed.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await unclaimed.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                Assert.Equal(HttpStatusCode.OK, (await unclaimed.PostAsync("/tablet/release", null, ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.Forbidden,
                    (await unclaimed.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                Assert.Equal(HttpStatusCode.OK, (await unclaimed.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
                app.Services.GetRequiredService<TabletSpikeState>().ReleaseRole("role-2");
                Assert.Equal(
                    HttpStatusCode.Forbidden,
                    (await unclaimed.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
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
    public async Task Stale_session_generation_and_version_requests_are_rejected()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var tablet = Device(baseAddress, "deviceV0123456789abc");
                Assert.Equal(HttpStatusCode.OK, (await tablet.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                await tablet.GetStringAsync("/tablet/public?after=0", ct);

                using var first = await tablet.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.OK, first.StatusCode);
                using var firstDoc = JsonDocument.Parse(await first.Content.ReadAsStringAsync(ct));
                Assert.Equal(1L, firstDoc.RootElement.GetProperty("version").GetInt64());
                Assert.False(firstDoc.RootElement.TryGetProperty("showBack", out _));

                // 陈旧版本必须拒绝，不得覆盖当前 seen/version。
                using var staleVersion = await tablet.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.Conflict, staleVersion.StatusCode);

                // 陈旧 sessionId / generation 请求必须拒绝，不得写入当前局。
                using var staleSession = await tablet.PostAsJsonAsync(
                    "/tablet/cards/card-single/view",
                    new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-0", generation = 0 },
                    ct);
                Assert.Equal(HttpStatusCode.Conflict, staleSession.StatusCode);

                using var staleGen = await tablet.PostAsJsonAsync(
                    "/tablet/cards/card-single/view",
                    new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 99 },
                    ct);
                Assert.Equal(HttpStatusCode.Conflict, staleGen.StatusCode);

                using var snapshot = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct));
                var views = snapshot.RootElement.GetProperty("cardViews");
                Assert.False(views.GetProperty("card-back").TryGetProperty("showBack", out _));
                Assert.False(views.TryGetProperty("card-single", out _));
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
    public async Task Missing_card_view_version_and_session_cannot_bypass_guard()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var tabletA = Device(baseAddress, "deviceM123456789abcd");
                var tabletB = Device(baseAddress, "deviceM223456789abcd");
                Assert.Equal(HttpStatusCode.OK, (await tabletA.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await tabletB.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
                await tabletA.GetStringAsync("/tablet/public?after=0", ct);

                // A 合法翻到背面，建立 version = 1。
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await tabletA.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                // B 省略必要字段必须返回 400，且不能覆盖现有 seen/version。
                // 旧版客户端只发送 showBack 时也不能意外把 seen 写成 true。
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { showBack = true, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, expectedVersion = 1L, generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, expectedVersion = 1L, sessionId = " ", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, expectedVersion = 1L, sessionId = "session-1" },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.BadRequest,
                    (await tabletB.PostAsync("/tablet/cards/card-back/view", content: null, ct)).StatusCode);

                using var snapshot = JsonDocument.Parse(await tabletA.GetStringAsync("/tablet/public?after=0", ct));
                var cardBack = snapshot.RootElement.GetProperty("cardViews").GetProperty("card-back");
                Assert.False(cardBack.TryGetProperty("showBack", out _));
                Assert.Equal(1L, cardBack.GetProperty("version").GetInt64());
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
    public async Task Stale_card_view_rejected_before_first_new_session_poll()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var content = new TestCardContent();
            var feed = new SwitchableFeed("session-1");
            var app = TabletWebHost.Create(
                content,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var tablet = Device(baseAddress, "deviceS123456789abcd");
                Assert.Equal(HttpStatusCode.OK, (await tablet.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                // 服务刚启动尚未有人轮询 /tablet/public 时，旧局请求也绝不能被放行。
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-single/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-0", generation = 0 },
                        ct)).StatusCode);

                // 第 1 局先轮询并写入 card-back。
                await tablet.GetStringAsync("/tablet/public?after=0", ct);
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                // 服务端切换到第 2 局后，在任何客户端调用 /tablet/public 之前就发送第 1 局的延迟 POST：必须直接拒绝。
                feed.SessionId = "session-2";
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-single/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-back/view",
                        new { seen = true, showBack = false, expectedVersion = 1L, sessionId = "session-1", generation = 0 },
                        ct)).StatusCode);

                // 第 2 局里 cardViews 必须干净；且只有携带 session-2 才允许写入。
                using (var pub2 = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct)))
                {
                    Assert.Equal("session-2", pub2.RootElement.GetProperty("sessionId").GetString());
                    Assert.Empty(pub2.RootElement.GetProperty("cardViews").EnumerateObject());
                }

                // 当服务端当前无有效权威对局时，也不允许任意 sessionId 写入。
                feed.SessionId = string.Empty;
                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-single/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-2", generation = 0 },
                        ct)).StatusCode);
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
    public async Task InFlight_old_session_snapshot_cannot_commit_after_game_switch()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        Dispatcher? dispatcher = null;
        var ready = new ManualResetEventSlim();
        var uiThread = new Thread(() =>
        {
            dispatcher = Dispatcher.CurrentDispatcher;
            ready.Set();
            Dispatcher.Run();
        });
        uiThread.SetApartmentState(ApartmentState.STA);
        uiThread.IsBackground = true;
        uiThread.Start();
        ready.Wait(ct);

        try
        {
            var pkg = SyntheticPackage.Create();
            var sessionA = SyntheticPackage.NewSession("session-A");
            var sessionB = SyntheticPackage.NewSession("session-B");
            var sessionC = SyntheticPackage.NewSession("session-C");
            using var store = new SessionStore(Path.Combine(root, "sessions"));
            var sessionView = await dispatcher!.InvokeAsync(() =>
            {
                var vm = new SessionViewModel(new CommandDispatcher(store));
                vm.Attach(pkg, sessionA);
                return vm;
            });

            var enteredSessionARead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var releaseSessionARead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var blockingFeed = new BlockingSessionMessageFeed("session-A", enteredSessionARead, releaseSessionARead);
            var feedSource = new CurrentSessionPublicFeedSource(blockingFeed, () => sessionView, dispatcher);

            var content = new TestCardContent();
            var app = TabletWebHost.Create(
                content,
                feedSource,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var baseAddress = new Uri($"http://127.0.0.1:{port}");
                var tablet = Device(baseAddress, "deviceF013Race123456");
                Assert.Equal(HttpStatusCode.OK, (await tablet.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

                // 1) 在对局 A 下启动读取公开消息并在数据库查询处挂起；期间在 UI Dispatcher 上切换到对局 B。
                var inFlightPollA = tablet.GetAsync("/tablet/public?after=0", ct);
                await enteredSessionARead.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

                await dispatcher.InvokeAsync(() => sessionView.Attach(pkg, sessionB));

                // 在旧库查询仍挂起时，旧局 POST 也不能被阻塞或放行：必须立即在实时会话边界被判为 409。
                var postWhilePollPausedTask = tablet.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-A", generation = 0 },
                    ct);
                var completedInTime = await Task.WhenAny(postWhilePollPausedTask, Task.Delay(TimeSpan.FromSeconds(2), ct));
                Assert.Same(postWhilePollPausedTask, completedInTime);
                Assert.Equal(HttpStatusCode.Conflict, (await postWhilePollPausedTask).StatusCode);

                // 释放对局 A 的延迟数据库快照后，不得将权威会话回退为 A，且随后到达的 A 局 POST 仍必须返回 409。
                releaseSessionARead.SetResult();
                using var pollAResponse = await inFlightPollA;
                Assert.Equal(HttpStatusCode.OK, pollAResponse.StatusCode);
                using var pollADoc = JsonDocument.Parse(await pollAResponse.Content.ReadAsStringAsync(ct));
                Assert.Equal("session-B", pollADoc.RootElement.GetProperty("sessionId").GetString());
                Assert.Empty(pollADoc.RootElement.GetProperty("cardViews").EnumerateObject());

                Assert.Equal(
                    HttpStatusCode.Conflict,
                    (await tablet.PostAsJsonAsync(
                        "/tablet/cards/card-single/view",
                        new { seen = true, showBack = false, expectedVersion = 0L, sessionId = "session-A", generation = 0 },
                        ct)).StatusCode);

                // 2) 若 B 局 POST 在 Dispatcher 切到 C 局期间进入队列，切局完成后旧 B 请求也必须返回 409 且 C 局卡片为空。
                var holdingDispatcher = new ManualResetEventSlim();
                var releaseDispatcherSwitch = new ManualResetEventSlim();
                var switchOp = dispatcher.InvokeAsync(() =>
                {
                    holdingDispatcher.Set();
                    releaseDispatcherSwitch.Wait(ct);
                    sessionView.Attach(pkg, sessionC);
                });
                holdingDispatcher.Wait(ct);

                var postDuringSwitch = tablet.PostAsJsonAsync(
                    "/tablet/cards/card-back/view",
                    new { seen = true, showBack = true, expectedVersion = 0L, sessionId = "session-B", generation = 0 },
                    ct);
                await Task.Delay(80, ct);
                releaseDispatcherSwitch.Set();
                await switchOp;

                Assert.Equal(HttpStatusCode.Conflict, (await postDuringSwitch).StatusCode);
                using var pubC = JsonDocument.Parse(await tablet.GetStringAsync("/tablet/public?after=0", ct));
                Assert.Equal("session-C", pubC.RootElement.GetProperty("sessionId").GetString());
                Assert.Empty(pubC.RootElement.GetProperty("cardViews").EnumerateObject());
            }
            finally
            {
                releaseSessionARead.TrySetResult();
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            dispatcher?.InvokeShutdown();
            uiThread.Join(TimeSpan.FromSeconds(5));
            SqliteConnection.ClearAllPools();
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

    private sealed class PrivateCardContent : ITabletContent
    {
        public string StoryTitle => "私有卡授权测试";

        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new("role-1", "甲"),
            new("role-2", "乙"),
        ];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new()
            {
                CardId = "public-card",
                DisplayName = "普通卡",
                Label = "普通卡",
                GroupName = "公用材料",
                SourceOrder = 1,
                IsAvailable = true,
            },
            new()
            {
                CardId = "private-card",
                DisplayName = "专属卡",
                Label = "专属卡",
                GroupName = "个人材料",
                SourceOrder = 1,
                IsAvailable = true,
                HasBack = true,
            },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["role-1"] = new() { RoleId = "role-1", Chapters = [] },
            ["role-2"] = new() { RoleId = "role-2", Chapters = [] },
        };

        public bool RequiresCardGrant(string cardId) => string.Equals(cardId, "private-card", StringComparison.Ordinal);

        public string? GetCardRecipientRoleId(string cardId) =>
            string.Equals(cardId, "private-card", StringComparison.Ordinal) ? "role-1" : null;

        public bool TryGetCardImage(
            string cardId,
            TabletCardSide side,
            out byte[] bytes,
            out string contentType,
            out TabletQueryFailure failure)
        {
            var valid = cardId is "public-card" or "private-card"
                && side == TabletCardSide.Front || cardId == "private-card" && side == TabletCardSide.Back;
            bytes = valid ? [1, 2, 3] : [];
            contentType = "image/png";
            failure = valid ? TabletQueryFailure.None : TabletQueryFailure.NotFound;
            return valid;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }

    private sealed class BlockingSessionMessageFeed(
        string blockedSessionId,
        TaskCompletionSource entered,
        TaskCompletionSource release) : IPublicMessageFeed
    {
        public Task<PublicMessage> AppendPublicMessageAsync(PublicMessage message, CancellationToken cancellationToken) =>
            Task.FromResult(message);

        public async Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(
            string sessionId,
            long afterSequence,
            int limit,
            CancellationToken cancellationToken)
        {
            if (string.Equals(sessionId, blockedSessionId, StringComparison.Ordinal))
            {
                entered.TrySetResult();
                await release.Task.WaitAsync(cancellationToken);
            }

            return [];
        }
    }
}
