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

        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken)
        {
            FlowCalls.Add((kind, context, actorLabel));
            return Task.FromResult(new TabletFlowActionResult(true, "COMMITTED", "已执行", 200));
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
            Assert.True(cat.GetProperty("hasAdmin").GetBoolean());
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
            await content.SetAsync(state, new FakeTabletContent());
            await content.SetNoneAsync(state);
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
            Assert.Equal(HttpStatusCode.Forbidden, grantResp.StatusCode);
            Assert.True(state.SetDeviceAdmin(target.GetProperty("id").GetString()!, true));
            using var firstCatalogAfterGrant = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            using var secondCatalogAfterGrant = JsonDocument.Parse(await next.GetStringAsync("/tablet/catalog", ct));
            Assert.True(firstCatalogAfterGrant.RootElement.GetProperty("isAdmin").GetBoolean());
            Assert.True(secondCatalogAfterGrant.RootElement.GetProperty("isAdmin").GetBoolean());
            Assert.DoesNotContain(firstCatalogAfterGrant.RootElement.GetProperty("devices").EnumerateArray(),
                d => !d.GetProperty("isSelf").GetBoolean() && d.GetProperty("isAdmin").GetBoolean());
            var revokeResp = await client.PostAsJsonAsync("/tablet/administration", new
            {
                action = "revoke-admin", targetDeviceId = target.GetProperty("id").GetString(), sessionId = "",
                contentGeneration = currentIdentity.GetProperty("generation").GetInt32(), phaseId = "", expectedRevision = 0,
                operationId = "revoke-lobby", roleId = currentIdentity.GetProperty("roleId").GetString(),
                claimEpoch = currentIdentity.GetProperty("claimEpoch").GetInt64(),
                transitionEpoch = currentIdentity.GetProperty("transitionEpoch").GetInt64(),
                instanceId = currentIdentity.GetProperty("instanceId").GetString()
            }, ct);
            Assert.Equal(HttpStatusCode.Forbidden, revokeResp.StatusCode);
            Assert.True(state.SetDeviceAdmin(target.GetProperty("id").GetString()!, false));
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
                await switchable.SetAsync(state1, new FakeTabletContent());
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
    public async Task Admin_flow_works_and_legacy_ballots_are_not_accepted()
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
                CanOverrideCheckpointGate = true,
                RemainingCheckpoints = 1,
                Controls =
                [
                    .. Enum.GetValues<TabletUiControlKind>().Select(kind => new TabletUiControl
                    {
                        Kind = kind, Label = kind.ToString(), Visible = true, Enabled = kind != TabletUiControlKind.Advance,
                    }),
                ],
                ControlsNote = "可在平板或电脑上操作",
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

                var seats = app.Services.GetRequiredService<TabletSpikeState>();
                Assert.False(seats.CanStartWithSeats);
                Assert.True(seats.SetRoleAdmin(roles[0].RoleId, true));
                Assert.True(seats.CanStartWithSeats);
                using var before = await clients[1].GetAsync("/tablet/ui", ct);
                using var initial = JsonDocument.Parse(await before.Content.ReadAsStringAsync(ct));
                Assert.Equal(roles[0].DisplayName, Assert.Single(initial.RootElement.GetProperty("adminRoleNames").EnumerateArray()).GetString());
                Assert.True(seats.SetRoleAdmin(roles[2].RoleId, true));
                using var update = new HttpRequestMessage(HttpMethod.Get, "/tablet/ui");
                update.Headers.IfNoneMatch.Add(before.Headers.ETag!);
                using var after = await clients[1].SendAsync(update, ct);
                Assert.Equal(HttpStatusCode.OK, after.StatusCode);
                using var changed = JsonDocument.Parse(await after.Content.ReadAsStringAsync(ct));
                Assert.Equal(2, changed.RootElement.GetProperty("adminRoleNames").GetArrayLength());
                Assert.True(seats.SetRoleAdmin(roles[2].RoleId, false));
                var forbidden = await clients[1].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance, operationId = "op-forbidden", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
                using var bypass = await clients[1].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance, operationId = "op-denied-override", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4, overrideCheckpointGate = true,
                }, ct);
                Assert.Equal(HttpStatusCode.Forbidden, bypass.StatusCode);
                using (var error = JsonDocument.Parse(await forbidden.Content.ReadAsStringAsync(ct)))
                    Assert.Equal("NOT_ADMIN", error.RootElement.GetProperty("code").GetString());
                using (var normalUi = JsonDocument.Parse(await clients[1].GetStringAsync("/tablet/ui", ct)))
                {
                    var controls = normalUi.RootElement.GetProperty("controls").EnumerateArray().ToArray();
                    Assert.Empty(controls);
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

                using var blocked = await clients[0].PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance, operationId = "op-no-override", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
                Assert.Single(flow.FlowCalls);
                foreach (var kind in Enum.GetValues<TabletUiControlKind>())
                {
                    var result = await clients[0].PostAsJsonAsync("/tablet/flow", new {
                        kind, operationId = "op-admin-" + kind, sessionId = "s-vote", contentGeneration = 0,
                        phaseId = "vote", expectedRevision = 4, overrideCheckpointGate = kind == TabletUiControlKind.Advance,
                    }, ct);
                    Assert.Equal(kind is TabletUiControlKind.SubmitVote or TabletUiControlKind.ReleaseMaterials or TabletUiControlKind.BackfillMaterials ? HttpStatusCode.BadRequest : HttpStatusCode.OK, result.StatusCode);
                }
                Assert.True(Assert.Single(flow.FlowCalls, call => call.Kind == TabletUiControlKind.Advance).Context.OverrideCheckpointGate);
                var normalSubmit = await clients[1].PostAsJsonAsync("/tablet/flow", new {
                    kind = TabletUiControlKind.SubmitVote, operationId = "op-normal-submit", sessionId = "s-vote",
                    contentGeneration = 0, phaseId = "vote", expectedRevision = 4,
                }, ct);
                Assert.Equal(HttpStatusCode.BadRequest, normalSubmit.StatusCode);
                using var obsolete = await clients[0].PostAsJsonAsync("/tablet/vote", new { }, ct);
                Assert.Equal(HttpStatusCode.NotFound, obsolete.StatusCode);
                Assert.DoesNotContain(flow.FlowCalls, call => call.Kind == TabletUiControlKind.SubmitVote);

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

    private sealed class FaultingFlow(Func<Task<TabletFlowActionResult>> handler) : ITabletFlow
    {
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken) => handler();
    }

    [Fact]
    public async Task Tablet_flow_returns_http_503_STORAGE_FAILED_without_publishing_state_event_when_storage_fails()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-flow-503-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var content = new FakeTabletContent();
            var projection = new TabletUiProjection
            {
                SessionId = "s-fault",
                Title = content.StoryTitle,
                State = "Playing",
                PhaseId = "phase-1",
                PhaseTitle = "讨论",
                PhaseIndex = 1,
                PhaseCount = 3,
                Phases = [],
                Revision = 2,
                Controls =
                [
                    new TabletUiControl
                    {
                        Kind = TabletUiControlKind.Advance,
                        Label = "进入下一阶段",
                        Visible = true,
                        Enabled = true,
                    },
                ],
                ControlsNote = "可在平板或电脑上操作",
                ReleasedMaterialCount = 0,
                Messages = [],
                NextSequence = 0,
                HostBusy = false,
                HostSpeaking = false,
            };

            Func<Task<TabletFlowActionResult>> currentBehavior = () =>
                throw new Microsoft.Data.Sqlite.SqliteException("SQLite Error 5: 'database is locked' at C:\\secret\\sessions.db", 5);
            var flow = new FaultingFlow(() => currentBehavior());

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
                using var admin = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                admin.DefaultRequestHeaders.Add("X-LocalDm-Device", "faultadmindevice1234");
                admin.DefaultRequestHeaders.Add("X-LocalDm-Secret", "faultadminsecret0123456789abcdef0123456789");
                Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

                var state = app.Services.GetRequiredService<TabletSpikeState>();
                Assert.True(state.SetRoleAdmin("r1", true));

                // Open SSE stream to confirm failed flow actions do NOT publish a "state" event.
                using var sseClient = new HttpClient { BaseAddress = admin.BaseAddress };
                sseClient.DefaultRequestHeaders.Add("X-LocalDm-Device", "faultadmindevice1234");
                sseClient.DefaultRequestHeaders.Add("X-LocalDm-Secret", "faultadminsecret0123456789abcdef0123456789");
                using var sseCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                using var sseResponse = await sseClient.GetAsync("/tablet/events", HttpCompletionOption.ResponseHeadersRead, sseCts.Token);
                sseResponse.EnsureSuccessStatusCode();
                await using var sseStream = await sseResponse.Content.ReadAsStreamAsync(sseCts.Token);
                using var sseReader = new StreamReader(sseStream);
                var sseLines = new System.Collections.Concurrent.ConcurrentQueue<string>();
                var sseReaderTask = Task.Run(async () =>
                {
                    try
                    {
                        while (!sseCts.IsCancellationRequested)
                        {
                            var line = await sseReader.ReadLineAsync(sseCts.Token);
                            if (line is null) break;
                            sseLines.Enqueue(line);
                        }
                    }
                    catch (OperationCanceledException)
                    {
                    }
                }, CancellationToken.None);

                // Allow initial SSE connection handshake to settle, then clear any initial lines.
                await Task.Delay(150, ct);
                while (sseLines.TryDequeue(out _)) { }

                // Case 1: Uncaught SqliteException thrown by flow.ExecuteAsync
                using (var resp = await admin.PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance,
                    operationId = "op-sqlite-fault",
                    sessionId = "s-fault",
                    contentGeneration = 0,
                    phaseId = "phase-1",
                    expectedRevision = 2,
                }, ct))
                {
                    Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
                    var body = await resp.Content.ReadAsStringAsync(ct);
                    using var doc = JsonDocument.Parse(body);
                    Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
                    Assert.Equal("STORAGE_FAILED", doc.RootElement.GetProperty("code").GetString());
                    var message = doc.RootElement.GetProperty("message").GetString();
                    Assert.False(string.IsNullOrWhiteSpace(message));
                    Assert.DoesNotContain("SQLite", message!, StringComparison.OrdinalIgnoreCase);
                    Assert.DoesNotContain("sessions.db", message!, StringComparison.OrdinalIgnoreCase);
                }

                // Case 2: Structured 503 STORAGE_FAILED result returned by flow.ExecuteAsync
                currentBehavior = () => Task.FromResult(
                    new TabletFlowActionResult(false, "STORAGE_FAILED", "存档写入失败，操作未生效。", 503));
                using (var resp = await admin.PostAsJsonAsync("/tablet/flow", new
                {
                    kind = TabletUiControlKind.Advance,
                    operationId = "op-storage-result",
                    sessionId = "s-fault",
                    contentGeneration = 0,
                    phaseId = "phase-1",
                    expectedRevision = 2,
                }, ct))
                {
                    Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
                    var body = await resp.Content.ReadAsStringAsync(ct);
                    using var doc = JsonDocument.Parse(body);
                    Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
                    Assert.Equal("STORAGE_FAILED", doc.RootElement.GetProperty("code").GetString());
                    Assert.Equal("存档写入失败，操作未生效。", doc.RootElement.GetProperty("message").GetString());
                }

                // Verify no "state" SSE event was emitted by either failure.
                await Task.Delay(250, ct);
                await sseCts.CancelAsync();
                await sseReaderTask;
                Assert.DoesNotContain(sseLines, line => line.Contains("event: state", StringComparison.Ordinal));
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
        Assert.True(state.CanStartWithSeats);
        var onlineFirst = Assert.Single(state.ConnectedDevices(key1), d => d.IsSelf);
        Assert.True(state.SetDeviceAdmin(onlineFirst.Id, true));
        Assert.True(state.TryClaim(key1, "r1"));
        Assert.True(state.CanStartWithSeats);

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

        // 离线设备不能被新授予管理员，但离线管理员可随时被撤销且不影响其他管理员；在线自己也可以被 PC 撤销到 0 管理员
        Assert.True(state.SetDeviceAdmin(offlinePeer.Id, false));
        Assert.False(state.IsAdmin(key2));
        Assert.True(state.IsAdmin(key1));
        Assert.False(state.SetDeviceAdmin(offlinePeer.Id, true));
        Assert.False(state.IsAdmin(key2));
        Assert.True(state.SetDeviceAdmin(onlineSelf.Id, false));
        Assert.False(state.IsAdmin(key1));
        Assert.Equal(0, state.AdminCount);
        Assert.False(state.CanStartWithSeats);
        Assert.True(state.SetRoleAdmin("r1", true));
        Assert.True(state.CanStartWithSeats);
    }

}
