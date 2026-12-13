using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletActionsAndVoteTests
{
    private sealed class FakeTabletContent : ITabletContent
    {
        public string StoryTitle => "测试剧本";
        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new("r1", "角色一"),
            new("r2", "角色二"),
            new("r3", "角色三"),
        ];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new() { RoleId = "r1", Chapters = [] },
            ["r2"] = new() { RoleId = "r2", Chapters = [] },
            ["r3"] = new() { RoleId = "r3", Chapters = [] },
        };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = []; contentType = "application/octet-stream"; failure = TabletQueryFailure.NotFound; return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = []; contentType = "application/octet-stream"; return false;
        }
    }

    private sealed class RecordingSpeech : ITabletSpeech
    {
        public List<(string Role, string Text)> Calls { get; } = [];
        public bool IsBusy => false;
        public bool IsSpeaking => false;

        public Task<TabletSpeechAck> SubmitAsync(string roleName, string text)
        {
            Calls.Add((roleName, text));
            return Task.FromResult(new TabletSpeechAck(TabletSpeechOutcome.Accepted, Task.CompletedTask));
        }

        public bool StopSpeaking() => false;
    }

    private sealed class RecordingFlow : ITabletFlow
    {
        public List<(TabletUiControlKind Kind, TabletActionContext Context, string Actor)> FlowCalls { get; } = [];
        public List<(IReadOnlyDictionary<string, int> Counts, TabletActionContext Context)> VoteCalls { get; } = [];

        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            FlowCalls.Add((kind, context, actorLabel));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "已执行", 200));
        }

        public Task<TabletFlowActionResult> SubmitVoteAsync(
            IReadOnlyDictionary<string, int> counts,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            VoteCalls.Add((counts, context));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "投票已汇总", 200));
        }
    }

    private sealed class FakeUiSource(TabletUiProjection projection) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(projection with { HostBusy = hostBusy, HostSpeaking = hostSpeaking });
    }

    private sealed class RecordingAdministration : ITabletAdministration
    {
        public int Calls { get; private set; }
        public Task<TabletFlowActionResult> SetDeviceAdminAsync(TabletActionContext context, Func<AdminChangeFailure> apply, CancellationToken cancellationToken) =>
            Task.FromResult(apply() switch
            {
                AdminChangeFailure.None => new TabletFlowActionResult(true, "COMMITTED", "完成", 200),
                AdminChangeFailure.NotPersisted => new TabletFlowActionResult(false, "STORAGE_FAILED", "保存失败", 500),
                _ => new TabletFlowActionResult(false, "STALE_SESSION", "设备不在线或状态已变", 409),
            });
        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<TabletPackageOption>>([new("pkg", "测试剧本", 3)]);
        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
            Func<bool> authorized, CancellationToken cancellationToken)
        {
            if (!authorized()) return Task.FromResult(new TabletFlowActionResult(false, "STALE_CONTEXT", "状态已变", 409));
            Calls++;
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "完成", 200));
        }
    }

    [Fact]
    public async Task First_join_requires_PC_authorization_and_existing_admins_persist()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-first-admin-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var grantPath = Path.Combine(root, "grants.json");
        const string firstKey = "app-firstdevice123456";
        const string nextKey = "app-nextdevice1234567";
        const string firstSecret = "0123456789abcdef0123456789abcdef";
        const string nextSecret = "abcdef0123456789abcdef0123456789";
        var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], root, grantStorePath: grantPath,
            administration: new RecordingAdministration());
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var first = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var next = new HttpClient { BaseAddress = first.BaseAddress };
            first.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, firstKey[4..]);
            first.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, firstSecret);
            next.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, nextKey[4..]);
            next.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, nextSecret);
            using (var firstJoin = await first.PostAsync("/tablet/join", null, ct))
            {
                Assert.Equal(HttpStatusCode.OK, firstJoin.StatusCode);
                using var result = JsonDocument.Parse(await firstJoin.Content.ReadAsStringAsync(ct));
                Assert.False(result.RootElement.GetProperty("isAdmin").GetBoolean());
            }
            using (var nextJoin = await next.PostAsync("/tablet/join", null, ct))
            {
                Assert.Equal(HttpStatusCode.OK, nextJoin.StatusCode);
                using var result = JsonDocument.Parse(await nextJoin.Content.ReadAsStringAsync(ct));
                Assert.False(result.RootElement.GetProperty("isAdmin").GetBoolean());
            }
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            Assert.False(state.IsAdmin(firstKey));
            Assert.False(state.IsAdmin(nextKey));
            Assert.Equal(0, state.AdminCount);
            var firstDevice = Assert.Single(state.ConnectedDevices(), device => device.Label.EndsWith("firstd", StringComparison.Ordinal));
            Assert.True(state.SetDeviceAdmin(firstDevice.Id, true));
            Assert.True(state.IsAdmin(firstKey));
            Assert.Equal(1, state.AdminCount);
            // Existing dictionary format remains readable by a newly started host.
            var oldFormat = await File.ReadAllTextAsync(Path.Combine(root, "tablet-admins.json"), ct);
            var persisted = JsonSerializer.Deserialize<Dictionary<string, string>>(oldFormat);
            Assert.NotNull(persisted);
            Assert.Single(persisted);
            var restored = new TabletSpikeState(new FakeTabletContent(), grantPath);
            Assert.True(restored.AuthenticateDevice(firstKey, firstSecret));
            Assert.True(restored.IsAdmin(firstKey));
            Assert.True(restored.AuthenticateDevice(nextKey, nextSecret));
            var target = Assert.Single(state.ConnectedDevices(firstKey), d => !d.IsSelf);
            Assert.Equal("还没选角色", target.RoleName);
            Assert.True(target.Online);
            Assert.True(state.SetDeviceAdmin(target.Id, true, firstKey, state.CaptureCurrentTaskIdentity(firstKey)));
            Assert.True(state.IsAdmin(firstKey));
            Assert.True(state.IsAdmin(nextKey));
            var granted = new TabletSpikeState(new FakeTabletContent(), grantPath);
            Assert.True(granted.AuthenticateDevice(firstKey, firstSecret));
            Assert.True(granted.AuthenticateDevice(nextKey, nextSecret));
            Assert.True(granted.IsAdmin(firstKey));
            Assert.True(granted.IsAdmin(nextKey));
            Assert.True(state.SetDeviceAdmin(target.Id, false, firstKey, state.CaptureCurrentTaskIdentity(firstKey)));
            Assert.True(state.IsAdmin(firstKey));
            Assert.False(state.IsAdmin(nextKey));
            Assert.True(state.ClearAdmins());
            await first.GetAsync("/tablet/catalog", ct);
            Assert.Equal(0, state.AdminCount);
            using (var nextJoin = await next.PostAsync("/tablet/join", null, ct))
            {
                Assert.Equal(HttpStatusCode.OK, nextJoin.StatusCode);
                using var result = JsonDocument.Parse(await nextJoin.Content.ReadAsStringAsync(ct));
                Assert.False(result.RootElement.GetProperty("isAdmin").GetBoolean());
            }
            Assert.False(state.IsAdmin(nextKey));
            Assert.False(state.IsAdmin(firstKey));
            var nextDevice = Assert.Single(state.ConnectedDevices(), device => device.Label.EndsWith("nextde", StringComparison.Ordinal));
            Assert.True(state.SetDeviceAdmin(nextDevice.Id, true));
            Assert.True(state.IsAdmin(nextKey));
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Lobby_catalog_and_identification_expose_only_public_contracts()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-lobby-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new SwitchableTabletContent();
        var service = new RecordingAdministration();
        var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], root, administration: service);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var anonymous = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using (var marker = JsonDocument.Parse(await anonymous.GetStringAsync("/tablet/identify", ct)))
            {
                Assert.Equal(new[] { "app", "hostId", "version" }, marker.RootElement.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
                Assert.Equal("localdm", marker.RootElement.GetProperty("app").GetString());
                Assert.False(string.IsNullOrWhiteSpace(marker.RootElement.GetProperty("hostId").GetString()));
            }
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/tablet/packages", ct)).StatusCode);
            using var client = new HttpClient { BaseAddress = anonymous.BaseAddress };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "lobbyadmindevice12345");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "lobbyadminsecret0123456789abcdef0123456789abcdef");
            using (var join = await client.PostAsync("/tablet/join", null, ct))
            {
                join.EnsureSuccessStatusCode();
                using var joinResult = JsonDocument.Parse(await join.Content.ReadAsStringAsync(ct));
                Assert.False(joinResult.RootElement.GetProperty("isAdmin").GetBoolean());
            }
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            Assert.True(state.SetDeviceAdmin(Assert.Single(state.ConnectedDevices()).Id, true));
            using var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            var cat = catalog.RootElement;
            Assert.Equal("None", cat.GetProperty("storyState").GetString());
            Assert.Empty(cat.GetProperty("roles").EnumerateArray());
            Assert.Empty(cat.GetProperty("cards").EnumerateArray());
            using var list = JsonDocument.Parse(await client.GetStringAsync("/tablet/packages", ct));
            Assert.Equal(new[] { "ok", "packages" }, list.RootElement.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
            var item = Assert.Single(list.RootElement.GetProperty("packages").EnumerateArray().ToArray());
            Assert.Equal(new[] { "durationMinutes", "id", "playerCount", "roles", "synopsis", "title" },
                item.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
            var identity = cat.GetProperty("taskIdentity");
            var old = new
            {
                action = "open", packageId = "pkg", sessionId = "",
                contentGeneration = identity.GetProperty("generation").GetInt32(),
                phaseId = "", expectedRevision = 0, operationId = "old-lobby-operation",
                roleId = identity.GetProperty("roleId").GetString(),
                claimEpoch = identity.GetProperty("claimEpoch").GetInt64(),
                transitionEpoch = identity.GetProperty("transitionEpoch").GetInt64(),
                instanceId = identity.GetProperty("instanceId").GetString()
            };
            (await client.PostAsJsonAsync("/tablet/administration", old, ct)).EnsureSuccessStatusCode();
            content.Set(new FakeTabletContent());
            content.SetNone();
            var stale = await client.PostAsJsonAsync("/tablet/administration", old, ct);
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            using var error = JsonDocument.Parse(await stale.Content.ReadAsStringAsync(ct));
            Assert.Equal("STALE_SESSION", error.RootElement.GetProperty("code").GetString());
            Assert.Equal(1, service.Calls);
            using var next = new HttpClient { BaseAddress = anonymous.BaseAddress };
            next.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "lobbynextdevice12345");
            next.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "lobbynextsecret0123456789abcdef0123456789abcdef");
            (await next.PostAsync("/tablet/join", null, ct)).EnsureSuccessStatusCode();
            using var currentCatalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            var currentIdentity = currentCatalog.RootElement.GetProperty("taskIdentity");
            var target = Assert.Single(currentCatalog.RootElement.GetProperty("devices").EnumerateArray(), d => !d.GetProperty("isSelf").GetBoolean());
            Assert.Equal("还没选角色", target.GetProperty("roleName").GetString());
            Assert.True(target.GetProperty("online").GetBoolean());
            var grantResp = await client.PostAsJsonAsync("/tablet/administration", new
            {
                action = "grant-admin", targetDeviceId = target.GetProperty("id").GetString(), sessionId = "",
                contentGeneration = currentIdentity.GetProperty("generation").GetInt32(), phaseId = "", expectedRevision = 0,
                operationId = "grant-lobby", roleId = currentIdentity.GetProperty("roleId").GetString(),
                claimEpoch = currentIdentity.GetProperty("claimEpoch").GetInt64(),
                transitionEpoch = currentIdentity.GetProperty("transitionEpoch").GetInt64(),
                instanceId = currentIdentity.GetProperty("instanceId").GetString()
            }, ct);
            grantResp.EnsureSuccessStatusCode();
            using var firstCatalogAfterGrant = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            using var secondCatalogAfterGrant = JsonDocument.Parse(await next.GetStringAsync("/tablet/catalog", ct));
            Assert.True(firstCatalogAfterGrant.RootElement.GetProperty("isAdmin").GetBoolean());
            Assert.True(secondCatalogAfterGrant.RootElement.GetProperty("isAdmin").GetBoolean());
            var revokeResp = await client.PostAsJsonAsync("/tablet/administration", new
            {
                action = "revoke-admin", targetDeviceId = target.GetProperty("id").GetString(), sessionId = "",
                contentGeneration = currentIdentity.GetProperty("generation").GetInt32(), phaseId = "", expectedRevision = 0,
                operationId = "revoke-lobby", roleId = currentIdentity.GetProperty("roleId").GetString(),
                claimEpoch = currentIdentity.GetProperty("claimEpoch").GetInt64(),
                transitionEpoch = currentIdentity.GetProperty("transitionEpoch").GetInt64(),
                instanceId = currentIdentity.GetProperty("instanceId").GetString()
            }, ct);
            revokeResp.EnsureSuccessStatusCode();
            using var stillAdmin = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            using var revoked = JsonDocument.Parse(await next.GetStringAsync("/tablet/catalog", ct));
            Assert.True(stillAdmin.RootElement.GetProperty("isAdmin").GetBoolean());
            Assert.False(revoked.RootElement.GetProperty("isAdmin").GetBoolean());
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task A2_Administration_requires_admin_and_dispatches_confirmed_actions()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-admin-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var admin = new RecordingAdministration();
        var app = TabletWebHost.Create(new FakeTabletContent(), new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], root, administration: admin);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", "admintestdevice12345");
            client.DefaultRequestHeaders.Add("X-LocalDm-Secret", "admintestsecret0123456789abcdef0123456789abcdef");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            using (var publicList = JsonDocument.Parse(await client.GetStringAsync("/tablet/packages", ct)))
            {
                Assert.Equal(new[] { "ok", "packages" }, publicList.RootElement.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
                var option = Assert.Single(publicList.RootElement.GetProperty("packages").EnumerateArray().ToArray());
                Assert.Equal(new[] { "durationMinutes", "id", "playerCount", "roles", "synopsis", "title" },
                    option.EnumerateObject().Select(p => p.Name).OrderBy(p => p, StringComparer.Ordinal).ToArray());
            }
            var rejected = await client.PostAsJsonAsync("/tablet/administration", new {
                action = "open", packageId = "pkg", sessionId = "s", contentGeneration = 0,
                phaseId = "p", expectedRevision = 1, operationId = "unauthorized"
            }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, rejected.StatusCode);
            foreach (var action in new[] { "end", "opening", "ask-status", "ask-rules", "replay", "confirm-correction", "dismiss-correction", "grant-admin", "revoke-admin" })
            {
                var forbidden = await client.PostAsJsonAsync("/tablet/administration", new
                {
                    action, sessionId = "s", contentGeneration = 0, phaseId = "p",
                    expectedRevision = 1, operationId = Guid.NewGuid().ToString("N")
                }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
            }
            Assert.Equal(0, admin.Calls);
            Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin("r1", true));
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/packages", ct)).StatusCode);
            foreach (var action in new[] { "open", "restart" })
            {
                var response = await client.PostAsJsonAsync("/tablet/administration", new {
                    action, packageId = "pkg", sessionId = "s", contentGeneration = 0,
                    phaseId = "p", expectedRevision = 1, operationId = "op-" + action,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            }
            Assert.Equal(2, admin.Calls);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Admin_toggle_allows_all_speaker_and_forged_non_admin_is_rejected_403()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-act-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var speech = new RecordingSpeech();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, speech);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var state = app.Services.GetRequiredService<TabletSpikeState>();
                using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                adminClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "admindevice1234567890");
                adminClient.DefaultRequestHeaders.Add("X-LocalDm-Secret", "adminsecret0123456789abcdef0123456789abcdef");
                using var normalClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                normalClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "normaldevice1234567890");
                normalClient.DefaultRequestHeaders.Add("X-LocalDm-Secret", "normalsecret0123456789abcdef0123456789abcdef");

                Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await normalClient.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[1].RoleId)}", null, ct)).StatusCode);

                // 未授权前两者均不能使用 speakerMode=all
                var forgedBefore = await adminClient.PostAsJsonAsync("/tablet/say", new { text = "大家好", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forgedBefore.StatusCode);

                // 桌面端授予角色 0 管理员权限
                Assert.True(state.SetRoleAdmin(roles[0].RoleId, true));
                var okAll = await adminClient.PostAsJsonAsync("/tablet/say", new { text = "请推进下一环节", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Accepted, okAll.StatusCode);
                Assert.Contains(speech.Calls, c => c.Role == TabletSpeechIdentity.All && c.Text == "请推进下一环节");

                // 非管理员伪造 speakerMode=all 仍被 403 拒绝
                var forgedNormal = await normalClient.PostAsJsonAsync("/tablet/say", new { text = "冒充全体", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forgedNormal.StatusCode);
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
    public async Task Admin_switching_to_another_role_keeps_device_admin_until_revoked()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-act-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, new RecordingSpeech());
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var state = app.Services.GetRequiredService<TabletSpikeState>();
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "admindevice1234567890");
                client.DefaultRequestHeaders.Add("X-LocalDm-Secret", "adminsecret0123456789abcdef0123456789abcdef");

                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);
                Assert.True(state.SetRoleAdmin(roles[0].RoleId, true));
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[1].RoleId)}", null, ct)).StatusCode);

                // 管理员绑定到设备而非角色，切换角色仍保留管理员；撤销后立即失效
                Assert.Equal([roles[1].RoleId], state.AdminRoles);
                var okAll = await client.PostAsJsonAsync("/tablet/say", new { text = "换角色仍可全体发言", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Accepted, okAll.StatusCode);

                Assert.True(state.SetRoleAdmin(roles[1].RoleId, false));
                Assert.Empty(state.AdminRoles);
                var revoked = await client.PostAsJsonAsync("/tablet/say", new { text = "撤销后应被拒", speakerMode = "all" }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, revoked.StatusCode);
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
    public async Task Admin_credential_persists_across_restart_and_host_reboot_and_rejects_forged_or_missing_secret()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-admin-cred-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var grantStorePath = Path.Combine(root, "tablet-card-grants.json");
        var adminDevice = "adminDeviceCred0123456789";
        var adminSecret = "adminSecretCred0123456789abcdef0123456789abcdef";
        var normalDevice = "normalDeviceCred0123456789";
        var normalSecret = "normalSecretCred0123456789abcdef0123456789abcdef";

        try
        {
            var switchable = new SwitchableTabletContent();
            switchable.Set(new FakeTabletContent());
            var flowProjection = new TabletUiProjection
            {
                SessionId = "s-cred",
                Title = "凭据测试",
                ContentGeneration = 0,
                State = "Playing",
                PhaseId = "p1",
                PhaseTitle = "阶段1",
                PhaseIndex = 1,
                PhaseCount = 1,
                Revision = 1,
                Phases = [],
                Controls = [new TabletUiControl { Kind = TabletUiControlKind.Advance, Label = "下一环", Visible = true, Enabled = true }],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            async Task<Microsoft.AspNetCore.Builder.WebApplication> StartHostAsync(SwitchableTabletContent contentSource, RecordingAdministration adminService)
            {
                var app = TabletWebHost.Create(contentSource, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl],
                    root, ui: new FakeUiSource(flowProjection), flow: new RecordingFlow(), grantStorePath: grantStorePath, administration: adminService);
                await app.StartAsync(ct);
                return app;
            }

            var adminService = new RecordingAdministration();
            var app1 = await StartHostAsync(switchable, adminService);
            var port1 = new Uri(app1.Urls.First()).Port;
            try
            {
                var state1 = app1.Services.GetRequiredService<TabletSpikeState>();
                using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port1}") };
                adminClient.DefaultRequestHeaders.Add("X-LocalDm-Device", adminDevice);
                adminClient.DefaultRequestHeaders.Add("X-LocalDm-Secret", adminSecret);

                using var normalClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port1}") };
                normalClient.DefaultRequestHeaders.Add("X-LocalDm-Device", normalDevice);
                normalClient.DefaultRequestHeaders.Add("X-LocalDm-Secret", normalSecret);

                using var noSecretClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port1}") };
                noSecretClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "nosecretDevice0123456789");

                using var anonymousClient = new HttpClient(new HttpClientHandler { UseCookies = false })
                {
                    BaseAddress = new Uri($"http://127.0.0.1:{port1}"),
                };

                // 无设备头无 Cookie：被拒 401
                Assert.Equal(HttpStatusCode.Unauthorized, (await anonymousClient.GetAsync("/tablet/catalog", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Unauthorized, (await anonymousClient.GetAsync("/tablet/packages", ct)).StatusCode);

                // 无凭据的设备不能被提权为管理员
                Assert.Equal(HttpStatusCode.OK, (await noSecretClient.PostAsync("/tablet/claim?roleId=r3", null, ct)).StatusCode);
                Assert.False(state1.SetRoleAdmin("r3", true));
                Assert.Equal(HttpStatusCode.Forbidden, (await noSecretClient.GetAsync("/tablet/packages", ct)).StatusCode);

                // 正常设备与管理员设备认领角色并授管理员
                Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await normalClient.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);
                Assert.True(state1.SetRoleAdmin("r1", true));

                // 持久化文件仅保存摘要，不含明文设备编号或凭据
                var adminFile = Path.Combine(root, "tablet-admins.json");
                Assert.True(File.Exists(adminFile));
                var persistedText = await File.ReadAllTextAsync(adminFile, ct);
                Assert.DoesNotContain(adminDevice, persistedText, StringComparison.Ordinal);
                Assert.DoesNotContain(adminSecret, persistedText, StringComparison.Ordinal);

                // 模拟重新开始/换剧本：角色认领清空，但管理员保留
                switchable.Set(new FakeTabletContent());
                using (var catAfterReset = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.True(catAfterReset.RootElement.GetProperty("isAdmin").GetBoolean());
                    Assert.Equal(string.Empty, catAfterReset.RootElement.GetProperty("mine").GetString());
                }

                // 重新认领后管理员仍可执行，非管理员仍 403
                Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await normalClient.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await adminClient.GetAsync("/tablet/packages", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await normalClient.GetAsync("/tablet/packages", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await normalClient.PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance, operationId = "op-n1", sessionId = "s-cred",
                    contentGeneration = switchable.Snapshot.Inner is null ? 0 : 1, phaseId = "p1", expectedRevision = 1,
                }, ct)).StatusCode);
            }
            finally
            {
                await app1.StopAsync(ct);
                await app1.DisposeAsync();
            }

            // 模拟 PC 重启：新建服务实例从磁盘读回摘要
            var switchable2 = new SwitchableTabletContent();
            switchable2.Set(new FakeTabletContent());
            var app2 = await StartHostAsync(switchable2, new RecordingAdministration());
            var port2 = new Uri(app2.Urls.First()).Port;
            try
            {
                var state2 = app2.Services.GetRequiredService<TabletSpikeState>();
                Assert.Equal(1, state2.AdminCount);

                // 伪造凭据或无凭据冒充管理员设备编号：必须被拒 403 INVALID_DEVICE
                using var missingSecret = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port2}") };
                missingSecret.DefaultRequestHeaders.Add("X-LocalDm-Device", adminDevice);
                var missingResp = await missingSecret.GetAsync("/tablet/catalog", ct);
                Assert.Equal(HttpStatusCode.Forbidden, missingResp.StatusCode);

                using var forgedSecret = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port2}") };
                forgedSecret.DefaultRequestHeaders.Add("X-LocalDm-Device", adminDevice);
                forgedSecret.DefaultRequestHeaders.Add("X-LocalDm-Secret", "forgedSecretCred0123456789abcdef0123456789abcdef");
                var forgedResp = await forgedSecret.GetAsync("/tablet/packages", ct);
                Assert.Equal(HttpStatusCode.Forbidden, forgedResp.StatusCode);
                using (var errDoc = JsonDocument.Parse(await forgedResp.Content.ReadAsStringAsync(ct)))
                    Assert.Equal("INVALID_DEVICE", errDoc.RootElement.GetProperty("code").GetString());

                using var shortSecret = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port2}") };
                shortSecret.DefaultRequestHeaders.Add("X-LocalDm-Device", adminDevice);
                shortSecret.DefaultRequestHeaders.Add("X-LocalDm-Secret", "too-short");
                Assert.Equal(HttpStatusCode.Forbidden, (await shortSecret.GetAsync("/tablet/catalog", ct)).StatusCode);

                // 持真实凭据的管理员平板重连后仍是管理员
                using var realAdmin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port2}") };
                realAdmin.DefaultRequestHeaders.Add("X-LocalDm-Device", adminDevice);
                realAdmin.DefaultRequestHeaders.Add("X-LocalDm-Secret", adminSecret);
                using (var cat2 = JsonDocument.Parse(await realAdmin.GetStringAsync("/tablet/catalog", ct)))
                    Assert.True(cat2.RootElement.GetProperty("isAdmin").GetBoolean());
                Assert.Equal(HttpStatusCode.OK, (await realAdmin.GetAsync("/tablet/packages", ct)).StatusCode);

                // 未认领角色时在 PC 端通过 ClearAdmins() 撤销后立即失效
                Assert.True(state2.ClearAdmins());
                Assert.Equal(0, state2.AdminCount);
                using (var catRevoked = JsonDocument.Parse(await realAdmin.GetStringAsync("/tablet/catalog", ct)))
                    Assert.False(catRevoked.RootElement.GetProperty("isAdmin").GetBoolean());
                Assert.Equal(HttpStatusCode.OK, (await realAdmin.GetAsync("/tablet/packages", ct)).StatusCode);
            }
            finally
            {
                await app2.StopAsync(ct);
                await app2.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task A3_Flow_and_independent_vote_collect_one_ballot_per_role_and_auto_submit_when_all_voted()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote",
                Title = "测试剧本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls =
                [
                    .. Enum.GetValues<TabletUiControlKind>().Select(kind => new TabletUiControl { Kind = kind, Label = kind.ToString(), Visible = true, Enabled = true }),
                ],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                PreviousPhaseTitle = "讨论",
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            var app = TabletWebHost.Create(
                content,
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                root,
                ui: new FakeUiSource(projection),
                flow: flow);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var clients = new List<HttpClient>();
                for (var i = 0; i < roles.Count; i++)
                {
                    var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                    client.DefaultRequestHeaders.Add("X-LocalDm-Device", $"votedevice{i:D10}");
                    client.DefaultRequestHeaders.Add("X-LocalDm-Secret", $"votesecret{i:D24}0123456789");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[i].RoleId)}", null, ct)).StatusCode);
                    clients.Add(client);
                }

                Assert.True(app.Services.GetRequiredService<TabletSpikeState>().SetRoleAdmin(roles[0].RoleId, true));
                var forbidden = await clients[1].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance, operationId = "op-forbidden", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
                using (var error = JsonDocument.Parse(await forbidden.Content.ReadAsStringAsync(ct)))
                    Assert.Equal("NOT_ADMIN", error.RootElement.GetProperty("code").GetString());
                using (var normalUi = JsonDocument.Parse(await clients[1].GetStringAsync("/tablet/ui", ct)))
                {
                    var controls = normalUi.RootElement.GetProperty("controls").EnumerateArray().ToArray();
                    Assert.Single(controls);
                    Assert.Equal("SubmitVote", controls[0].GetProperty("kind").GetString());
                }

                // 管理员操作仍须携带权威上下文；过期上下文被 409 拒绝
                var staleResp = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.RevertPhase,
                    operationId = "op-rev-stale",
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 999,
                }, ct);
                Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);

                var revertResp = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.RevertPhase,
                    operationId = "op-rev-1",
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, revertResp.StatusCode);
                Assert.Single(flow.FlowCalls);
                Assert.Equal(TabletUiControlKind.RevertPhase, flow.FlowCalls[0].Kind);

                foreach (var kind in Enum.GetValues<TabletUiControlKind>())
                {
                    var result = await clients[0].PostAsJsonAsync("/tablet/flow", new {
                        kind, operationId = "op-admin-" + kind, sessionId = "s-vote", contentGeneration = 0,
                        phaseId = "vote", expectedRevision = 4,
                    }, ct);
                    Assert.Equal(HttpStatusCode.OK, result.StatusCode);
                }
                var normalSubmit = await clients[1].PostAsJsonAsync("/tablet/flow", new {
                    kind = TabletUiControlKind.SubmitVote, operationId = "op-normal-submit", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, normalSubmit.StatusCode);

                // 投第 1 票与幂等重试：不应提前汇总提交，也不得泄露阶段性得票分布；新 operationId 重复改票必须 409 拒绝
                var target = roles[0].RoleId;
                object VoteBody(string t, string op) => new
                {
                    targetRoleId = t,
                    operationId = op,
                    sessionId = "s-vote",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                };
                var firstVote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(target, "op-v1"), ct);
                Assert.Equal(HttpStatusCode.OK, firstVote.StatusCode);
                var dupVote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(target, "op-v1"), ct);
                Assert.Equal(HttpStatusCode.OK, dupVote.StatusCode);
                var revote = await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-v1-overwrite"), ct);
                Assert.Equal(HttpStatusCode.Conflict, revote.StatusCode);
                Assert.Empty(flow.VoteCalls);

                using var midUi = JsonDocument.Parse(await clients[1].GetStringAsync("/tablet/ui", ct));
                var progress = midUi.RootElement.GetProperty("voteProgress");
                Assert.Equal(1, progress.GetProperty("submittedCount").GetInt32());
                Assert.Equal(roles.Count, progress.GetProperty("requiredCount").GetInt32());

                // 其余角色陆续投票，最后一人投完自动触发 SubmitVoteAsync
                for (var i = 1; i < clients.Count; i++)
                {
                    var resp = await clients[i].PostAsJsonAsync("/tablet/vote", VoteBody(target, $"op-v-{i}"), ct);
                    Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                }

                Assert.Single(flow.VoteCalls);
                Assert.Equal(roles.Count, flow.VoteCalls[0].Counts[target]);

                foreach (var c in clients)
                {
                    c.Dispose();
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
    public async Task Confirmed_vote_ballots_restore_after_host_restart_and_retry_idempotently()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-restart-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var dbPath = Path.Combine(root, "sessions.db");
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote-restart",
                Title = "合成测试本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                VoteRoundId = "s-vote-restart:vote:7",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls = [new TabletUiControl { Kind = TabletUiControlKind.SubmitVote, Label = "投票", Visible = true, Enabled = true }],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };
            var session = SyntheticPackage.NewSession() with
            {
                SessionId = projection.SessionId,
                State = SessionState.Playing,
                CurrentPhaseId = projection.PhaseId,
                Revision = projection.Revision,
                VoteRoundSequence = 7,
            };

            using (var firstStore = new SessionStore(dbPath))
            {
                await firstStore.SaveSessionAsync(session, ct);
                var firstApp = TabletWebHost.Create(content, new EmptyPublicFeedSource(),
                    ["--urls", TabletTestEndpoint.ListenUrl], root,
                    ui: new FakeUiSource(projection), flow: new RecordingFlow(), voteStore: firstStore);
                var firstPort = await TabletTestEndpoint.StartAsync(firstApp, ct);
                try
                {
                    using var firstClient = NewVoteClient(firstPort, 0);
                    Assert.Equal(HttpStatusCode.OK, (await firstClient.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.OK, (await firstClient.PostAsJsonAsync("/tablet/vote", VoteBody("r1", "op-r1"), ct)).StatusCode);
                }
                finally
                {
                    await firstApp.StopAsync(ct);
                    await firstApp.DisposeAsync();
                }
            }

            using var reopenedStore = new SessionStore(dbPath);
            var flow = new RecordingFlow();
            var reopenedApp = TabletWebHost.Create(content, new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl], root,
                ui: new FakeUiSource(projection), flow: flow, voteStore: reopenedStore);
            var reopenedPort = await TabletTestEndpoint.StartAsync(reopenedApp, ct);
            try
            {
                var clients = Enumerable.Range(0, roles.Count).Select(i => NewVoteClient(reopenedPort, i)).ToArray();
                try
                {
                    for (var i = 0; i < clients.Length; i++)
                        Assert.Equal(HttpStatusCode.OK, (await clients[i].PostAsync($"/tablet/claim?roleId={roles[i].RoleId}", null, ct)).StatusCode);

                    using var restoredUi = JsonDocument.Parse(await clients[1].GetStringAsync("/tablet/ui", ct));
                    Assert.Equal(1, restoredUi.RootElement.GetProperty("voteProgress").GetProperty("submittedCount").GetInt32());

                    Assert.Equal(HttpStatusCode.OK, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody("r1", "op-r1"), ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody("r2", "op-r1"), ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.OK, (await clients[1].PostAsJsonAsync("/tablet/vote", VoteBody("r2", "op-r2"), ct)).StatusCode);
                    Assert.Equal(HttpStatusCode.OK, (await clients[2].PostAsJsonAsync("/tablet/vote", VoteBody("r3", "op-r3"), ct)).StatusCode);

                    Assert.Single(flow.VoteCalls);
                    var ballots = await reopenedStore.ReadTabletVoteBallotsAsync(projection.SessionId, projection.VoteRoundId!, ct);
                    Assert.Equal(roles.Count, ballots.Count);
                }
                finally
                {
                    foreach (var client in clients) client.Dispose();
                }
            }
            finally
            {
                await reopenedApp.StopAsync(ct);
                await reopenedApp.DisposeAsync();
            }
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            Directory.Delete(root, recursive: true);
        }

        HttpClient NewVoteClient(int port, int index)
        {
            var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, $"vote-restart-{index:D10}");
            return client;
        }

        object VoteBody(string target, string operationId) => new
        {
            targetRoleId = target,
            operationId,
            sessionId = "s-vote-restart",
            contentGeneration = 0,
            phaseId = "vote",
            expectedRevision = 4,
            voteRoundId = "s-vote-restart:vote:7",
        };
    }

    [Fact]
    public async Task Fully_persisted_ballots_resume_summary_once_after_host_restart()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-recovery-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var dbPath = Path.Combine(root, "sessions.db");
        try
        {
            var content = new FakeTabletContent();
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote-recovery",
                Title = "合成测试本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                VoteRoundId = "s-vote-recovery:vote:7",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls = [new TabletUiControl { Kind = TabletUiControlKind.SubmitVote, Label = "投票", Visible = true, Enabled = true }],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };
            var session = SyntheticPackage.NewSession() with
            {
                SessionId = projection.SessionId,
                State = SessionState.Playing,
                CurrentPhaseId = projection.PhaseId,
                Revision = projection.Revision,
                VoteRoundSequence = 7,
            };
            using (var original = new SessionStore(dbPath))
            {
                await original.SaveSessionAsync(session, ct);
                var store = Assert.IsAssignableFrom<ITabletVoteStore>(original);
                foreach (var role in content.Roles)
                {
                    var written = await store.RecordTabletVoteBallotAsync(
                        new TabletVoteBallot(session.SessionId, projection.VoteRoundId!, projection.PhaseId,
                            role.RoleId, "r1", "op-" + role.RoleId), ct);
                    Assert.Equal(TabletVoteBallotWriteStatus.Accepted, written.Status);
                }
            }

            using var reopened = new SessionStore(dbPath);
            var flow = new RecordingFlow();
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl], root,
                ui: new FakeUiSource(projection), flow: flow, voteStore: reopened);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "vote-recovery-device1");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

                using var firstUi = JsonDocument.Parse(await client.GetStringAsync("/tablet/ui", ct));
                Assert.Equal(3, firstUi.RootElement.GetProperty("voteProgress").GetProperty("submittedCount").GetInt32());
                Assert.Single(flow.VoteCalls);
                Assert.Equal(3, flow.VoteCalls[0].Counts.Values.Sum());

                await client.GetAsync("/tablet/ui", ct);
                Assert.Single(flow.VoteCalls);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Operation_id_reused_by_other_voter_and_concurrent_final_ballot_enforce_strict_idempotency()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-idem-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var projection = new TabletUiProjection
            {
                SessionId = "s-vote-idem",
                Title = "测试剧本",
                State = "Playing",
                Revision = 4,
                PhaseId = "vote",
                PhaseTitle = "投票",
                PhaseIndex = 4,
                PhaseCount = 5,
                Phases = [],
                Controls =
                [
                    new TabletUiControl { Kind = TabletUiControlKind.SubmitVote, Label = "投票", Visible = true, Enabled = true },
                ],
                ControlsNote = "可在平板或电脑上操作",
                PendingMaterialCount = 0,
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, ui: new FakeUiSource(projection), flow: flow);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                var clients = new List<HttpClient>();
                for (var i = 0; i < roles.Count; i++)
                {
                    var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                    client.DefaultRequestHeaders.Add("X-LocalDm-Device", $"idem-device-{i:D10}");
                    Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[i].RoleId)}", null, ct)).StatusCode);
                    clients.Add(client);
                }

                object VoteBody(string t, string op) => new
                {
                    targetRoleId = t,
                    operationId = op,
                    sessionId = "s-vote-idem",
                    contentGeneration = 0,
                    phaseId = "vote",
                    expectedRevision = 4,
                };
                // 角色 0 用 op-shared 投给 roles[0]
                Assert.Equal(HttpStatusCode.OK, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 1 复用相同 operationId 必须 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[1].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 0 用同一个 operationId 换成另一个 target 必须 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-shared"), ct)).StatusCode);
                // 角色 0 被拒绝的改票 op-rejected 重试仍必须保持 409
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-rejected"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.Conflict, (await clients[0].PostAsJsonAsync("/tablet/vote", VoteBody(roles[1].RoleId, "op-rejected"), ct)).StatusCode);

                // 其余角色投完，最后一人同 op-final 重试两次：汇总只允许提交一次
                Assert.Equal(HttpStatusCode.OK, (await clients[1].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-r1"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await clients[2].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-final"), ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await clients[2].PostAsJsonAsync("/tablet/vote", VoteBody(roles[0].RoleId, "op-final"), ct)).StatusCode);

                Assert.Single(flow.VoteCalls);

                foreach (var c in clients)
                {
                    c.Dispose();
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
    public async Task Pause_and_resume_during_vote_preserves_existing_ballots()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-vote-pause-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var basePkg = SyntheticPackage.Create();
            var votePhase = basePkg.Phases.First(p => p.IsVotePhase);
            var revealPhase = basePkg.Phases.First(p => p.IsRevealPhase);
            var pkg = basePkg with { Phases = [votePhase, revealPhase] };
            var session = new Session
            {
                SessionId = "s-vote-pause",
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                State = SessionState.Prepared,
                CurrentPhaseId = null,
                Revision = 0,
                ReleasedMaterialIds = [],
            };
            session = GameEngine.Apply(session, pkg, new GameCommand
            {
                SessionId = session.SessionId,
                OperationId = "op-start",
                Type = GameCommandType.Start,
                ExpectedRevision = 0,
            });

            var content = new FakeTabletContent();
            var roles = content.Roles;
            var flow = new RecordingFlow();
            var feed = new PublicFeedSnapshot { SessionId = session.SessionId, Messages = [], NextSequence = 0 };
            TabletUiProjection BuildProj() => TabletUiProjector.Project(pkg, session, feed, false, false);
            var dynamicUi = new DynamicUiSource(() => BuildProj());

            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root, ui: dynamicUi, flow: flow);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client0 = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client0.DefaultRequestHeaders.Add("X-LocalDm-Device", "pause-device-0001");
                Assert.Equal(HttpStatusCode.OK, (await client0.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roles[0].RoleId)}", null, ct)).StatusCode);

                var uiBefore = await client0.GetFromJsonAsync<JsonDocument>("/tablet/ui", ct);
                var roundBefore = uiBefore!.RootElement.GetProperty("voteRoundId").GetString();

                var voteResp = await client0.PostAsJsonAsync("/tablet/vote", new
                {
                    targetRoleId = roles[1].RoleId,
                    operationId = "op-before-pause",
                    sessionId = session.SessionId,
                    contentGeneration = 0,
                    phaseId = votePhase.PhaseId,
                    expectedRevision = session.Revision,
                    voteRoundId = roundBefore,
                }, ct);
                Assert.Equal(HttpStatusCode.OK, voteResp.StatusCode);

                // 暂停再恢复：Revision 增加了 2，但仍在同一轮投票中
                session = GameEngine.Apply(session, pkg, new GameCommand { SessionId = session.SessionId, OperationId = "op-pause", Type = GameCommandType.Pause, ExpectedRevision = session.Revision });
                session = GameEngine.Apply(session, pkg, new GameCommand { SessionId = session.SessionId, OperationId = "op-resume", Type = GameCommandType.Resume, ExpectedRevision = session.Revision });

                var uiAfter = await client0.GetFromJsonAsync<JsonDocument>("/tablet/ui", ct);
                var roundAfter = uiAfter!.RootElement.GetProperty("voteRoundId").GetString();
                var progressAfter = uiAfter.RootElement.GetProperty("voteProgress");

                Assert.Equal(roundBefore, roundAfter);
                Assert.Equal(1, progressAfter.GetProperty("submittedCount").GetInt32());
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

    private sealed class DynamicUiSource(Func<TabletUiProjection> factory) : ITabletUiSource
    {
        public Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken) =>
            Task.FromResult<TabletUiProjection?>(factory() with { HostBusy = hostBusy, HostSpeaking = hostSpeaking });
    }

    private sealed class ManualTimeProvider(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now += delta;
    }

    [Fact]
    public void Reclaims_only_expired_temporary_devices()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 11, 30, 10, 0, 0, TimeSpan.Zero));
        var state = new TabletSpikeState(new FakeTabletContent(), null, (_, _) => { }, clock);
        const string temporaryKey = "app-temporarydevice001";
        const string temporarySecret = "temporarysecret0123456789abcdef01234567";
        const string claimedKey = "app-claimeddevice0001";
        const string claimedSecret = "claimedsecret0123456789abcdef0123456789";
        const string adminKey = "app-admindevice000001";
        const string adminSecret = "adminsecret0123456789abcdef0123456789";

        Assert.True(state.AuthenticateDevice(temporaryKey, temporarySecret));
        Assert.True(state.AuthenticateDevice(claimedKey, claimedSecret));
        Assert.True(state.AuthenticateDevice(adminKey, adminSecret));
        state.TouchDevice(temporaryKey);
        state.TouchDevice(claimedKey);
        state.TouchDevice(adminKey);
        Assert.True(state.TryClaim(claimedKey, "r1"));
        var administrator = Assert.Single(state.ConnectedDevices(adminKey), device => device.IsSelf);
        Assert.True(state.SetDeviceAdmin(administrator.Id, true));

        clock.Advance(TimeSpan.FromMinutes(2));
        var devices = state.ConnectedDevices();

        Assert.Equal(2, devices.Count);
        Assert.Contains(devices, device => device.RoleName == "角色一");
        Assert.Contains(devices, device => device.IsAdmin);
        Assert.Contains("r1", state.ClaimedRoles);
        Assert.True(state.IsAdmin(adminKey));
    }

    [Fact]
    public void Multi_admin_allows_zero_admins_keeps_offline_flag_and_rejects_offline_toggle()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 11, 30, 10, 0, 0, TimeSpan.Zero));
        var state = new TabletSpikeState(new FakeTabletContent(), null, (_, _) => { }, clock);

        const string key1 = "app-devdevice0001";
        const string sec1 = "secretone0123456789abcdef0123456789abcdef";
        const string key2 = "app-devdevice0002";
        const string sec2 = "secrettwo0123456789abcdef0123456789abcdef";

        Assert.True(state.AuthenticateDevice(key1, sec1));
        Assert.True(state.AuthenticateDevice(key2, sec2));
        state.TouchDevice(key1);
        state.TouchDevice(key2);
        var onlineFirst = Assert.Single(state.ConnectedDevices(key1), d => d.IsSelf);
        Assert.True(state.SetDeviceAdmin(onlineFirst.Id, true));
        Assert.True(state.TryClaim(key1, "r1"));

        var dev2 = Assert.Single(state.ConnectedDevices(key1), d => !d.IsSelf);
        Assert.Equal("还没选角色", dev2.RoleName);
        Assert.True(dev2.Online);

        Assert.True(state.SetDeviceAdmin(dev2.Id, true));
        Assert.True(state.IsAdmin(key1));
        Assert.True(state.IsAdmin(key2));
        Assert.Equal(2, state.AdminCount);

        var dev1 = Assert.Single(state.ConnectedDevices(key2), d => !d.IsSelf);
        Assert.Equal("角色一", dev1.RoleName);

        clock.Advance(TimeSpan.FromSeconds(60));
        state.TouchDevice(key1);

        var devices = state.ConnectedDevices(key1);
        var onlineSelf = Assert.Single(devices, d => d.IsSelf);
        var offlinePeer = Assert.Single(devices, d => !d.IsSelf);
        Assert.True(onlineSelf.Online);
        Assert.False(offlinePeer.Online);
        Assert.True(offlinePeer.IsAdmin);

        // 离线设备不能设/撤管理员；在线自己可以被 PC 撤销到 0 管理员
        Assert.False(state.SetDeviceAdmin(offlinePeer.Id, false));
        Assert.True(offlinePeer.IsAdmin);
        Assert.True(state.SetDeviceAdmin(onlineSelf.Id, false));
        Assert.False(state.IsAdmin(key1));
        Assert.Equal(1, state.AdminCount);
    }

}
