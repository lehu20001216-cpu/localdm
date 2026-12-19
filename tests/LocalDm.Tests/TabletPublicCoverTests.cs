using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.App;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletPublicCoverTests
{
    private static readonly TabletCoverPackageKey Waiting = new("chosen", "2", new string('b', 64));
    private const string Device = "tabletpubliccover123456";
    private const string Secret = "0123456789abcdef0123456789abcdef";
    private static readonly byte[] Jpeg = [0xff, 0xd8, 0xff, 0xd9];

    [Fact]
    public void Cover_binding_changes_with_version_content_or_reviewed_pixels()
    {
        var package = SyntheticPackage.Create();
        var binding = TabletAdministrationBridge.CoverBinding(package, "image1");
        Assert.Equal(64, binding.Length);
        Assert.NotEqual(binding, TabletAdministrationBridge.CoverBinding(package with { Version = "2" }, "image1"));
        Assert.NotEqual(binding, TabletAdministrationBridge.CoverBinding(package with { ContentHash = "changed" }, "image1"));
        Assert.NotEqual(binding, TabletAdministrationBridge.CoverBinding(package with { PackageId = "other" }, "image1"));
        Assert.NotEqual(binding, TabletAdministrationBridge.CoverBinding(package, "image2"));
    }

    [Fact]
    public async Task Joined_tablet_gets_only_selectable_or_waiting_cover_and_cache_cannot_extend_approval()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TestDir();
        var content = new SwitchableTabletContent();
        var admin = new CoverAdministration();
        await using var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], root.Path, administration: admin);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var anon = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var client = Client(anon.BaseAddress, Secret);
            using var wrong = Client(anon.BaseAddress!, "abcdef0123456789abcdef0123456789");
            var url = $"/tablet/public-cover/0?packageId=lobby&binding={admin.Binding}";
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(url, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(url, ct)).StatusCode);
            using (var pre = JsonDocument.Parse(await client.GetStringAsync("/tablet/packages", ct)))
                Assert.False(pre.RootElement.GetProperty("packages")[0].TryGetProperty("publicCoverUrl", out _));

            (await client.PostAsync("/tablet/join", null, ct)).EnsureSuccessStatusCode();
            Assert.Equal(HttpStatusCode.Forbidden, (await wrong.GetAsync(url, ct)).StatusCode);
            using (var list = JsonDocument.Parse(await client.GetStringAsync("/tablet/packages", ct)))
            {
                var rows = list.RootElement.GetProperty("packages");
                Assert.Equal(url, rows[0].GetProperty("publicCoverUrl").GetString());
                Assert.False(rows[0].TryGetProperty("publicCoverBinding", out _));
                Assert.False(rows[1].TryGetProperty("publicCoverUrl", out _));
            }

            using var response = await client.GetAsync(url, ct);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("image/jpeg", response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("public, max-age=31536000, immutable", response.Headers.CacheControl?.ToString());
            Assert.Equal(Jpeg, await response.Content.ReadAsByteArrayAsync(ct));
            client.DefaultRequestHeaders.IfNoneMatch.Add(response.Headers.ETag!);
            using var notModified = await client.GetAsync(url, ct);
            Assert.Equal(HttpStatusCode.NotModified, notModified.StatusCode);
            Assert.Equal("public, max-age=31536000, immutable", notModified.Headers.CacheControl?.ToString());
            admin.Approved = false;
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(url, ct)).StatusCode);
            admin.Approved = true;
            admin.Binding = new string('f', 64);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(url, ct)).StatusCode);

            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/tablet/public-cover/0?packageId=unlisted&binding={admin.Binding}", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/public-cover/0?file=private", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/public-cover/0", ct)).StatusCode);

            var state = app.Services.GetRequiredService<TabletSpikeState>();
            content.BeginSessionTransition();
            await content.SetPreparingAsync(state, "测试包", Waiting);
            var currentPath = $"/tablet/public-cover/{state.ContentGeneration}";
            var currentUrl = $"{currentPath}?h={admin.Binding}";
            using (var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct)))
                Assert.Equal(currentUrl, catalog.RootElement.GetProperty("publicCoverUrl").GetString());
            using (var waitingResp = await client.GetAsync(currentUrl, ct))
            {
                Assert.Equal(HttpStatusCode.OK, waitingResp.StatusCode);
                Assert.Equal("public, max-age=31536000, immutable", waitingResp.Headers.CacheControl?.ToString());
            }
            using (var legacyWaitingResp = await client.GetAsync(currentPath, ct))
            {
                Assert.Equal(HttpStatusCode.OK, legacyWaitingResp.StatusCode);
                Assert.True(legacyWaitingResp.Headers.CacheControl?.NoStore);
            }
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(url, ct)).StatusCode);
            var oldWaitingUrl = currentUrl;
            admin.Binding = new string('c', 64);
            var updatedWaitingUrl = $"{currentPath}?h={admin.Binding}";
            using (var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct)))
                Assert.Equal(updatedWaitingUrl, catalog.RootElement.GetProperty("publicCoverUrl").GetString());
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(oldWaitingUrl, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(updatedWaitingUrl, ct)).StatusCode);
            admin.WaitingApproved = false;
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(updatedWaitingUrl, ct)).StatusCode);
            using (var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct)))
                Assert.Equal(JsonValueKind.Null, catalog.RootElement.GetProperty("publicCoverUrl").ValueKind);

            admin.WaitingApproved = true;
            admin.BeforeReturn = () => content.SetPreparing("另一版本", Waiting with { Version = "3" });
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(updatedWaitingUrl, ct)).StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    private static HttpClient Client(Uri? baseAddress, string secret)
    {
        var client = new HttpClient { BaseAddress = baseAddress };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, Device);
        client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, secret);
        return client;
    }

    private sealed class CoverAdministration : ITabletAdministration
    {
        public bool Approved { get; set; } = true;
        public bool WaitingApproved { get; set; } = true;
        public string Binding { get; set; } = new('a', 64);
        public Action? BeforeReturn { get; set; }
        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<TabletPackageOption>>(
                [new("lobby", "测试包", 4) { PublicCoverBinding = Approved ? Binding : null }, new("bare", "无封面", 4)]);
        public bool HasWaitingPublicCover(TabletCoverPackageKey package) => WaitingApproved && package == Waiting;
        public string? WaitingPublicCoverBinding(TabletCoverPackageKey package) => WaitingApproved && package == Waiting ? Binding : null;
        public Task<TabletApprovedCover?> ReadPublicCoverAsync(TabletCoverPackageKey? waitingPackage,
            string? lobbyPackageId, string? lobbyBinding, CancellationToken cancellationToken)
        {
            TabletApprovedCover? cover = waitingPackage is null && lobbyPackageId == "lobby" && Approved && lobbyBinding == Binding
                ? new(Binding, Jpeg, () => Approved)
                : waitingPackage == Waiting && WaitingApproved ? new(Binding, Jpeg, () => WaitingApproved) : null;
            BeforeReturn?.Invoke();
            return Task.FromResult(cover);
        }
        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
            Func<bool> authorized, CancellationToken cancellationToken) => throw new InvalidOperationException();
    }

    private sealed class TestDir : IDisposable
    {
        private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("tablet-cover-");
        public string Path => _root.FullName;
        public void Dispose() => _root.Delete(recursive: true);
    }
}
