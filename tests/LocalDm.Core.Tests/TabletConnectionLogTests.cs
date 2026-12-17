using System.IO;
using System.Net;
using System.Net.Http;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

[Collection("RunLog folder")]
public sealed class TabletConnectionLogTests
{
    [Fact]
    public async Task Join_and_catalog_polling_logs_once_per_state_and_never_logs_secret()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-conn-log-" + Guid.NewGuid().ToString("N"));
        var logDir = Path.Combine(root, "logs");
        Directory.CreateDirectory(root);

        var content = new SwitchableTabletContent();
        var feedSource = new StubFeedSource("sess-1");
        await using var app = TabletWebHost.Create(
            content,
            feedSource,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            administration: new StubAdministration(),
            logWriter: (tag, detail) => RunLog.WriteTo(logDir, tag, detail));
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            const string deviceId = "deviceabcdef1234567890";
            const string deviceSecret = "SecretToken1234567890abcdefghijklm";

            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, deviceId);
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, deviceSecret);

            // 多次 /tablet/join 只记一次
            for (var i = 0; i < 3; i++)
            {
                using var joinResp = await client.PostAsync("/tablet/join", null, ct);
                Assert.Equal(HttpStatusCode.OK, joinResp.StatusCode);
            }

            // 同一状态下多次轮询 /tablet/catalog 只记一次
            for (var i = 0; i < 5; i++)
            {
                using var catResp = await client.GetAsync("/tablet/catalog", ct);
                Assert.Equal(HttpStatusCode.OK, catResp.StatusCode);
            }

            // 切换剧本状态为 Ready，应再记一条
            content.Set(new FakeTabletContent("请将我深埋"));
            using (var readyResp = await client.GetAsync("/tablet/catalog", ct))
            {
                Assert.Equal(HttpStatusCode.OK, readyResp.StatusCode);
            }

            // 再次轮询同一 Ready 状态，不再重复记
            using (var readyResp2 = await client.GetAsync("/tablet/catalog", ct))
            {
                Assert.Equal(HttpStatusCode.OK, readyResp2.StatusCode);
            }

            // 切换 session，应再记一条
            feedSource.SessionId = "sess-2";
            using (var sessResp = await client.GetAsync("/tablet/catalog", ct))
            {
                Assert.Equal(HttpStatusCode.OK, sessResp.StatusCode);
            }

            // 匿名请求 401，连续多次也应限频只记一次
            using var anonClient = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            anonClient.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, deviceSecret);
            for (var i = 0; i < 3; i++)
            {
                using var unauthResp = await anonClient.GetAsync("/tablet/catalog", ct);
                Assert.Equal(HttpStatusCode.Unauthorized, unauthResp.StatusCode);
            }

            // 同一设备编号换了密钥：403，也只记一次
            const string appId = "changed0123456789abcdef";
            var secrets = new[] { deviceSecret, new string('b', 40), new string('b', 40) };
            using var rawClient = new HttpClient();
            var statuses = new List<HttpStatusCode>();
            foreach (var secret in secrets)
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, $"http://127.0.0.1:{port}/tablet/catalog");
                request.Headers.Add(TabletSessions.DeviceHeader, appId);
                request.Headers.Add(TabletSessions.SecretHeader, secret);
                using var resp = await rawClient.SendAsync(request, ct);
                statuses.Add(resp.StatusCode);
            }
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Forbidden, HttpStatusCode.Forbidden], statuses);

            var logFile = Assert.Single(Directory.GetFiles(logDir, "run-*.log"));
            var rawLines = await File.ReadAllLinesAsync(logFile, ct);
            var fullLogText = string.Join("\n", rawLines);
            var allLines = rawLines
                .Where(l => l.Contains("Tablet:", StringComparison.Ordinal))
                .ToArray();
            var deviceLines = allLines
                .Where(l => l.Contains(deviceId[..6], StringComparison.Ordinal) || l.Contains(appId[..6], StringComparison.Ordinal))
                .ToArray();

            Assert.Equal(1, deviceLines.Count(l => l.Contains("首次加入", StringComparison.Ordinal)));
            Assert.Equal(4, deviceLines.Count(l => l.Contains("目录状态=", StringComparison.Ordinal)));
            Assert.Equal(1, deviceLines.Count(l => l.Contains("目录失败=403", StringComparison.Ordinal)));
            Assert.Equal(1, allLines.Count(l => l.Contains("目录失败=401", StringComparison.Ordinal)));

            Assert.DoesNotContain(deviceSecret, fullLogText, StringComparison.Ordinal);
            Assert.DoesNotContain(deviceId, fullLogText, StringComparison.Ordinal);

            var joinedText = string.Join("\n", deviceLines);
            Assert.Contains("device", joinedText, StringComparison.Ordinal);
            Assert.Contains("《请将我深埋》", joinedText, StringComparison.Ordinal);
            Assert.Contains("sess-2", joinedText, StringComparison.Ordinal);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Failure_logging_is_rate_limited_per_device_and_failure_kind()
    {
        var logDir = Path.Combine(Path.GetTempPath(), "localdm-conn-rate-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(logDir);
        try
        {
            var fakeTime = new ManualTimeProvider(new DateTimeOffset(2026, 12, 11, 10, 0, 0, TimeSpan.Zero));
            var state = new TabletSpikeState(
                new SwitchableTabletContent(),
                null,
                File.WriteAllText,
                fakeTime,
                logWriter: (tag, detail) => RunLog.WriteTo(logDir, tag, detail));

            state.RecordCatalogFailure("app-dev123456", "resyncRequired", "Ready", "请将我深埋", "s1");
            state.RecordCatalogFailure("app-dev123456", "resyncRequired", "Ready", "请将我深埋", "s1");
            fakeTime.Advance(TimeSpan.FromSeconds(10));
            state.RecordCatalogFailure("app-dev123456", "resyncRequired", "Ready", "请将我深埋", "s1");
            fakeTime.Advance(TimeSpan.FromSeconds(25));
            state.RecordCatalogFailure("app-dev123456", "resyncRequired", "Ready", "请将我深埋", "s1");

            var logFile = Assert.Single(Directory.GetFiles(logDir, "run-*.log"));
            var lines = File.ReadAllLines(logFile).Where(l => l.Contains("目录失败=resyncRequired", StringComparison.Ordinal)).ToArray();
            Assert.Equal(2, lines.Length);
        }
        finally
        {
            Directory.Delete(logDir, recursive: true);
        }
    }

    private sealed class ManualTimeProvider(DateTimeOffset start) : TimeProvider
    {
        private DateTimeOffset _now = start;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
    }

    private sealed class StubAdministration : ITabletAdministration
    {
        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken)
            => Task.FromResult<IReadOnlyList<TabletPackageOption>>([]);

        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
            Func<bool> authorized, CancellationToken cancellationToken)
            => Task.FromResult(new TabletFlowActionResult(false, "UNAVAILABLE", "stub", 409));
    }

    private sealed class StubFeedSource(string sessionId) : IPublicFeedSource
    {
        public string SessionId { get; set; } = sessionId;

        public Task<PublicFeedSnapshot> ReadAsync(long afterSequence, CancellationToken cancellationToken)
            => Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = SessionId,
                Messages = [],
                NextSequence = afterSequence,
            });
    }

    private sealed class FakeTabletContent(string title) : ITabletContent
    {
        public string StoryTitle => title;
        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "甲")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } = [];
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
