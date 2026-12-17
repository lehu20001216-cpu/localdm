using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletPrimaryPassiveSyncTests
{
    private sealed class StubFeedSource : IPublicFeedSource
    {
        public string CurrentSessionId { get; set; } = string.Empty;

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = CurrentSessionId, Messages = [], NextSequence = after });
    }

    private sealed class FakeTabletAdministration(
        SwitchableTabletContent switchable,
        StubFeedSource feed,
        IReadOnlyDictionary<string, PackageTabletContent> packages) : ITabletAdministration
    {
        public string? ActivePackageId { get; private set; }
        public List<string> OpenedPackages { get; } = [];
        public List<TabletReconcileRequest> ReconcileCalls { get; } = [];

        public void ResetToEmpty()
        {
            ActivePackageId = null;
            feed.CurrentSessionId = string.Empty;
            switchable.SetNone();
        }

        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken)
        {
            IReadOnlyList<TabletPackageOption> list = packages
                .Select(kv => new TabletPackageOption(kv.Key, kv.Value.StoryTitle, kv.Value.Roles.Count))
                .ToArray();
            return Task.FromResult(list);
        }

        public Task<TabletFlowActionResult> ExecuteAsync(
            string action,
            string? packageId,
            TabletActionContext context,
            Func<bool> authorized,
            CancellationToken cancellationToken)
        {
            if (!authorized())
            {
                return Task.FromResult(new TabletFlowActionResult(false, "NOT_ADMIN", "无管理员权限", 403));
            }

            if (string.Equals(action, "open", StringComparison.Ordinal))
            {
                if (string.IsNullOrWhiteSpace(packageId) || !packages.TryGetValue(packageId, out var content))
                {
                    return Task.FromResult(new TabletFlowActionResult(false, "NOT_FOUND", "剧本不存在", 404));
                }

                ActivePackageId = packageId;
                feed.CurrentSessionId = $"sess-{packageId}";
                OpenedPackages.Add(packageId);
                switchable.Set(content);
                return Task.FromResult(new TabletFlowActionResult(true, "OPENED", $"已开启 {content.StoryTitle}", 200));
            }

            return Task.FromResult(new TabletFlowActionResult(false, "UNKNOWN_ACTION", "未知操作", 400));
        }

        public Task<TabletReconcileResult> ReconcileAsync(
            TabletReconcileRequest request,
            Func<bool> authorized,
            CancellationToken cancellationToken)
        {
            if (!authorized())
            {
                return Task.FromResult(new TabletReconcileResult(false, "NOT_ADMIN", "无管理员权限", 403));
            }

            ReconcileCalls.Add(request);

            PackageTabletContent? target = null;
            if (!string.IsNullOrWhiteSpace(request.PackageId) && packages.TryGetValue(request.PackageId, out var byId))
            {
                target = byId;
            }
            else if (!string.IsNullOrWhiteSpace(request.StoryId))
            {
                target = packages.Values.FirstOrDefault(p => string.Equals(p.StoryId, request.StoryId, StringComparison.Ordinal));
            }

            if (target is null)
            {
                return Task.FromResult(new TabletReconcileResult(false, "NOT_FOUND", "未找到对应剧本", 404));
            }

            if (string.Equals(ActivePackageId, target.PackageId, StringComparison.Ordinal))
            {
                return Task.FromResult(new TabletReconcileResult(
                    true,
                    "ALREADY_ALIGNED",
                    "当前已与平板剧本一致",
                    200,
                    Aligned: true,
                    PackageId: target.PackageId,
                    StoryId: target.StoryId,
                    StoryState: ((ITabletContent)target).StoryState.ToString()));
            }

            ActivePackageId = target.PackageId;
            feed.CurrentSessionId = $"sess-{target.PackageId}";
            switchable.Set(target);
            return Task.FromResult(new TabletReconcileResult(
                true,
                "RECONCILED",
                "已按平板当前剧本重新对齐",
                200,
                Aligned: true,
                PackageId: target.PackageId,
                StoryId: target.StoryId,
                StoryState: ((ITabletContent)target).StoryState.ToString()));
        }
    }

    private static PackageTabletContent CreatePackage(string root, string packageId, string title)
    {
        var assetRoot = Path.Combine(root, packageId);
        Directory.CreateDirectory(assetRoot);
        var pkg = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = packageId,
            Version = "1.0.0",
            Title = title,
            PlayerCount = 2,
            ManifestHash = new string('m', 64),
            Roles =
            [
                new RoleIndex { RoleId = $"{packageId}-r1", PrivateMaterialRef = "r1", SourceSpanIds = [] },
                new RoleIndex { RoleId = $"{packageId}-r2", PrivateMaterialRef = "r2", SourceSpanIds = [] },
            ],
            SourceFiles = [],
            Phases = [],
            Materials = [],
            Spans = [],
            Segments = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = string.Empty, IsConfirmedByHuman = true },
            Validation = PackageValidationState.Ready,
            Tablet = new TabletManifest
            {
                ManifestVersion = TabletManifest.CurrentManifestVersion,
                AssetRootFingerprint = new string('a', 64),
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal),
                Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal),
                Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal),
            },
        };
        return new PackageTabletContent(pkg, assetRoot);
    }

    [Fact]
    public async Task Tablet_primary_open_switch_and_reconnect_reconcile_end_to_end()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-tablet-primary-sync-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var pkgA = CreatePackage(root, "pkg-story-a", "红庄园迷案");
            var pkgB = CreatePackage(root, "pkg-story-b", "午夜快车");
            var switchable = new SwitchableTabletContent();
            var feed = new StubFeedSource();
            var admin = new FakeTabletAdministration(
                switchable,
                feed,
                new Dictionary<string, PackageTabletContent>(StringComparer.Ordinal)
                {
                    [pkgA.PackageId] = pkgA,
                    [pkgB.PackageId] = pkgB,
                });

            var app = TabletWebHost.Create(
                switchable,
                feed,
                ["--urls", TabletTestEndpoint.ListenUrl],
                root,
                administration: admin);
            var spikeState = app.Services.GetRequiredService<TabletSpikeState>();

            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                const string adminDevice = "admindev000000000001";
                const string playerDevice = "playerdev00000000002";

                using var adminClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                adminClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, adminDevice);
                adminClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "adminsecret000000000000000000001");

                using var playerClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                playerClient.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, playerDevice);
                playerClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "playersecret00000000000000000002");

                // Join admin device first and grant admin using its hashed device ID; then join player device.
                Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync("/tablet/join", null, ct)).StatusCode);
                var adminTargetId = Assert.Single(spikeState.ConnectedDevices()).Id;
                Assert.True(spikeState.SetDeviceAdmin(adminTargetId, true));
                Assert.Equal(HttpStatusCode.OK, (await playerClient.PostAsync("/tablet/join", null, ct)).StatusCode);

                // 1. Initial catalog is empty (None).
                string instanceId;
                int generation;
                using (var doc = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal("None", doc.RootElement.GetProperty("storyState").GetString());
                    var ti = doc.RootElement.GetProperty("taskIdentity");
                    instanceId = ti.GetProperty("instanceId").GetString()!;
                    generation = ti.GetProperty("generation").GetInt32();
                }

                // 2. Tablet admin opens Story A from lobby -> catalog immediately exposes packageId and Story A.
                var openARes = await adminClient.PostAsJsonAsync(
                    "/tablet/administration",
                    new
                    {
                        action = "open",
                        packageId = pkgA.PackageId,
                        sessionId = "",
                        contentGeneration = generation,
                        phaseId = "",
                        expectedRevision = 0,
                        operationId = "op-open-a",
                        instanceId,
                        roleId = (string?)null,
                        claimEpoch = 0L,
                        transitionEpoch = 0L,
                    },
                    ct);
                Assert.Equal(HttpStatusCode.OK, openARes.StatusCode);

                using (var doc = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal("Ready", doc.RootElement.GetProperty("storyState").GetString());
                    Assert.Equal(pkgA.PackageId, doc.RootElement.GetProperty("packageId").GetString());
                    Assert.Equal(pkgA.StoryTitle, doc.RootElement.GetProperty("storyTitle").GetString());
                    generation = doc.RootElement.GetProperty("taskIdentity").GetProperty("generation").GetInt32();
                }

                // 3. Mid-session switch to Story B -> catalog switches to Story B.
                var openBRes = await adminClient.PostAsJsonAsync(
                    "/tablet/administration",
                    new
                    {
                        action = "open",
                        packageId = pkgB.PackageId,
                        sessionId = feed.CurrentSessionId,
                        contentGeneration = generation,
                        phaseId = "p1",
                        expectedRevision = 1,
                        operationId = "op-open-b",
                    },
                    ct);
                Assert.Equal(HttpStatusCode.OK, openBRes.StatusCode);

                using (var doc = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal(pkgB.PackageId, doc.RootElement.GetProperty("packageId").GetString());
                    Assert.Equal(pkgB.StoryTitle, doc.RootElement.GetProperty("storyTitle").GetString());
                }

                // 4. Non-admin cannot invoke /tablet/reconcile.
                var nonAdminReconcile = await playerClient.PostAsJsonAsync(
                    "/tablet/reconcile",
                    new { packageId = pkgB.PackageId, operationId = "op-non-admin" },
                    ct);
                Assert.Equal(HttpStatusCode.Forbidden, nonAdminReconcile.StatusCode);

                // 5. Simulate PC losing active story (e.g. restart/empty) while admin tablet reconnects with Story B.
                admin.ResetToEmpty();
                using (var doc = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal("None", doc.RootElement.GetProperty("storyState").GetString());
                }

                // Subscribe to SSE before reconcile to verify real-time "state" broadcast.
                using var sseCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                sseCts.CancelAfter(TimeSpan.FromSeconds(5));
                using var sseReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/events");
                using var sseRes = await playerClient.SendAsync(sseReq, HttpCompletionOption.ResponseHeadersRead, sseCts.Token);
                Assert.Equal(HttpStatusCode.OK, sseRes.StatusCode);
                await using var sseStream = await sseRes.Content.ReadAsStreamAsync(sseCts.Token);
                using var sseReader = new StreamReader(sseStream);

                var reconcileRes = await adminClient.PostAsJsonAsync(
                    "/tablet/reconcile",
                    new { packageId = pkgB.PackageId, storyId = pkgB.StoryId, operationId = "op-reconcile-b" },
                    ct);
                Assert.Equal(HttpStatusCode.OK, reconcileRes.StatusCode);
                using (var recDoc = JsonDocument.Parse(await reconcileRes.Content.ReadAsStringAsync(ct)))
                {
                    Assert.True(recDoc.RootElement.GetProperty("ok").GetBoolean());
                    Assert.Equal("RECONCILED", recDoc.RootElement.GetProperty("code").GetString());
                    Assert.Equal(pkgB.PackageId, recDoc.RootElement.GetProperty("packageId").GetString());
                }

                // Verify SSE delivered "event: state".
                var sawStateEvent = false;
                while (!sseCts.IsCancellationRequested)
                {
                    var line = await sseReader.ReadLineAsync(sseCts.Token);
                    if (line is null) break;
                    if (line.Contains("event: state", StringComparison.Ordinal))
                    {
                        sawStateEvent = true;
                        break;
                    }
                }
                Assert.True(sawStateEvent, "Expected SSE 'event: state' after /tablet/reconcile");

                // Catalog is now aligned back to Story B.
                using (var doc = JsonDocument.Parse(await adminClient.GetStringAsync("/tablet/catalog", ct)))
                {
                    Assert.Equal("Ready", doc.RootElement.GetProperty("storyState").GetString());
                    Assert.Equal(pkgB.PackageId, doc.RootElement.GetProperty("packageId").GetString());
                }

                // 6. Reconciling with the same OperationId is idempotent and does not re-invoke admin.ReconcileAsync.
                var callsBeforeDup = admin.ReconcileCalls.Count;
                var dupRes = await adminClient.PostAsJsonAsync(
                    "/tablet/reconcile",
                    new { packageId = pkgB.PackageId, storyId = pkgB.StoryId, operationId = "op-reconcile-b" },
                    ct);
                Assert.Equal(HttpStatusCode.OK, dupRes.StatusCode);
                Assert.Equal(callsBeforeDup, admin.ReconcileCalls.Count);
                using (var doc = JsonDocument.Parse(await dupRes.Content.ReadAsStringAsync(ct)))
                {
                    Assert.Equal("RECONCILED", doc.RootElement.GetProperty("code").GetString());
                    Assert.Equal(pkgB.PackageId, doc.RootElement.GetProperty("packageId").GetString());
                }

                // 7. Reconciling again with a new OperationId when already aligned returns ALREADY_ALIGNED.
                var alreadyRes = await adminClient.PostAsJsonAsync(
                    "/tablet/reconcile",
                    new { packageId = pkgB.PackageId, operationId = "op-reconcile-again" },
                    ct);
                Assert.Equal(HttpStatusCode.OK, alreadyRes.StatusCode);
                using (var doc = JsonDocument.Parse(await alreadyRes.Content.ReadAsStringAsync(ct)))
                {
                    Assert.Equal("ALREADY_ALIGNED", doc.RootElement.GetProperty("code").GetString());
                }

                // 8. Unknown packageId returns 404 NOT_FOUND.
                var missingRes = await adminClient.PostAsJsonAsync(
                    "/tablet/reconcile",
                    new { packageId = "pkg-does-not-exist", operationId = "op-reconcile-missing" },
                    ct);
                Assert.Equal(HttpStatusCode.NotFound, missingRes.StatusCode);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            try { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); } catch { }
        }
    }
}
