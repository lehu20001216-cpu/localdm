using System.Net;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

/// <summary>切换过渡期 resyncRequired + transitioning 语义与防混帧隔离回归测试。</summary>
public sealed class TabletTransitionResyncTests
{
    [Fact]
    public async Task Public_feed_during_session_transition_returns_resyncRequired_and_transitioning_without_leaking_messages()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-transition-pub-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent());
        var feed = new ControlledPublicFeedSource();
        var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "transdevice0123456789ab");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "transsecret0123456789abcdef0123456789abcdef0123");

            // 1. 正常状态返回消息，resyncRequired=false, transitioning=false。
            using (var normal = await client.GetAsync("/tablet/public?after=0", ct))
            {
                Assert.Equal(HttpStatusCode.OK, normal.StatusCode);
                using var doc = JsonDocument.Parse(await normal.Content.ReadAsStringAsync(ct));
                Assert.False(doc.RootElement.GetProperty("resyncRequired").GetBoolean());
                Assert.False(doc.RootElement.GetProperty("transitioning").GetBoolean());
                Assert.Single(doc.RootElement.GetProperty("messages").EnumerateArray());
            }

            // 2. 开启切换过渡期后，/tablet/public 必须返回 resyncRequired=true, transitioning=true 且清空旧消息。
            content.BeginSessionTransition();
            try
            {
                using var during = await client.GetAsync("/tablet/public?after=0", ct);
                Assert.Equal(HttpStatusCode.OK, during.StatusCode);
                using var doc = JsonDocument.Parse(await during.Content.ReadAsStringAsync(ct));
                Assert.True(doc.RootElement.GetProperty("resyncRequired").GetBoolean());
                Assert.True(doc.RootElement.GetProperty("transitioning").GetBoolean());
                Assert.Empty(doc.RootElement.GetProperty("messages").EnumerateArray());
                Assert.Equal(0, doc.RootElement.GetProperty("nextSequence").GetInt64());
            }
            finally
            {
                content.EndSessionTransition();
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public async Task Public_feed_generation_change_outside_transition_marks_transitioning_false_and_drops_stale_messages()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-nontrans-pub-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent());
        var readStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var feed = new ControlledPublicFeedSource(readStarted, releaseRead);
        var app = TabletWebHost.Create(
            content,
            feed,
            ["--urls", TabletTestEndpoint.ListenUrl],
            root);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "nontransdev0123456789ab");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "nontranssec0123456789abcdef0123456789abcdef0123");

            var requestTask = client.GetAsync("/tablet/public?after=0", ct);
            await readStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

            // 非过渡期内直接递增代次（模拟真实跨代分叉）。
            await content.SetAsync(state, new FakeContent());
            Assert.False(content.IsTransitioning);
            releaseRead.TrySetResult();

            using var res = await requestTask.WaitAsync(TimeSpan.FromSeconds(5), ct);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            Assert.True(doc.RootElement.GetProperty("resyncRequired").GetBoolean());
            Assert.False(doc.RootElement.GetProperty("transitioning").GetBoolean());
            Assert.Empty(doc.RootElement.GetProperty("messages").EnumerateArray());
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    [Fact]
    public async Task Packages_endpoint_returns_transitioning_true_when_identity_changes_mid_transition()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-trans-pkg-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var content = new SwitchableTabletContent();
        content.Set(new FakeContent());
        var packagesStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releasePackages = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var admin = new ControlledAdministration(packagesStarted, releasePackages);
        var app = TabletWebHost.Create(
            content,
            new ControlledPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root,
            administration: admin);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "pkgtransdev0123456789ab");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, "pkgtranssec0123456789abcdef0123456789abcdef0123");

            var requestTask = client.GetAsync("/tablet/packages", ct);
            await packagesStarted.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

            content.BeginSessionTransition();
            try
            {
                await content.SetAsync(state, new FakeContent());
                releasePackages.TrySetResult();

                using var res = await requestTask.WaitAsync(TimeSpan.FromSeconds(5), ct);
                Assert.Equal(HttpStatusCode.OK, res.StatusCode);
                using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
                Assert.True(doc.RootElement.GetProperty("resyncRequired").GetBoolean());
                Assert.True(doc.RootElement.GetProperty("transitioning").GetBoolean());
            }
            finally
            {
                content.EndSessionTransition();
            }
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    private sealed class ControlledPublicFeedSource(
        TaskCompletionSource? onReadStarted = null,
        TaskCompletionSource? waitBeforeReturn = null) : IPublicFeedSource
    {
        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            onReadStarted?.TrySetResult();
            if (waitBeforeReturn is not null)
            {
                await waitBeforeReturn.Task.WaitAsync(cancellationToken);
            }
            return new PublicFeedSnapshot
            {
                SessionId = "s-test",
                Messages =
                [
                    new PublicMessage
                    {
                        SessionId = "s-test",
                        Sequence = 1,
                        MessageId = "m1",
                        Author = PublicMessageAuthor.Host,
                        Kind = PublicMessageKind.HostReply,
                        Text = "合成公开消息",
                        CreatedAt = DateTimeOffset.UtcNow,
                    },
                ],
                NextSequence = 1,
            };
        }
    }

    private sealed class ControlledAdministration(
        TaskCompletionSource onStarted,
        TaskCompletionSource waitBeforeReturn) : ITabletAdministration
    {
        public async Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken)
        {
            onStarted.TrySetResult();
            await waitBeforeReturn.Task.WaitAsync(cancellationToken);
            return [];
        }

        public Task<TabletFlowActionResult> ExecuteAsync(
            string action,
            string? packageId,
            TabletActionContext context,
            Func<bool> authorized,
            CancellationToken cancellationToken) =>
            Task.FromResult(new TabletFlowActionResult(true, "OK", "ok", 200));
    }

    private sealed class FakeContent : ITabletContent
    {
        public string StoryTitle => "合成剧本";
        public IReadOnlyList<TabletRole> Roles => [new TabletRole("r1", "角色一")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks => new Dictionary<string, RoleBookText>();

        public bool TryGetCardImage(
            string cardId,
            TabletCardSide side,
            out byte[] bytes,
            out string contentType,
            out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "application/octet-stream";
            return false;
        }
    }
}
