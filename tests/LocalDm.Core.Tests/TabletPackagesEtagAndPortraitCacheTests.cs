using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletPackagesEtagAndPortraitCacheTests
{
    private const string Device = "tabletpackagesetag123456";
    private const string Secret = "0123456789abcdef0123456789abcdef";

    [Fact]
    public async Task TabletPackages_ReturnsEtag_And304OnMatchingIfNoneMatch_And200OnChange()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TestDir();
        var content = new SwitchableTabletContent();
        var admin = new MutablePackagesAdministration();
        await using var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root.Path,
            administration: admin);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var client = CreateClient(new Uri($"http://127.0.0.1:{port}"));
            (await client.PostAsync("/tablet/join", null, ct)).EnsureSuccessStatusCode();

            using var first = await client.GetAsync("/tablet/packages", ct);
            Assert.Equal(HttpStatusCode.OK, first.StatusCode);
            var etag1 = first.Headers.ETag;
            Assert.NotNull(etag1);
            Assert.False(string.IsNullOrWhiteSpace(etag1.Tag));
            Assert.True(first.Headers.CacheControl?.NoStore);

            var firstJson = await first.Content.ReadAsStringAsync(ct);
            using (var doc = JsonDocument.Parse(firstJson))
            {
                Assert.True(doc.RootElement.GetProperty("ok").GetBoolean());
                var pkg = Assert.Single(doc.RootElement.GetProperty("packages").EnumerateArray());
                Assert.Equal("pkg-1", pkg.GetProperty("id").GetString());
                Assert.Equal("初始剧本", pkg.GetProperty("title").GetString());
                var role = Assert.Single(pkg.GetProperty("roles").EnumerateArray());
                Assert.Equal("角色甲", role.GetProperty("name").GetString());
                Assert.Equal("data:image/jpeg;base64,AAAA", role.GetProperty("imageUrl").GetString());
                Assert.Contains(admin.CoverBinding!, pkg.GetProperty("publicCoverUrl").GetString(), StringComparison.Ordinal);
            }

            // 相同状态携带 If-None-Match 应返回 304 Not Modified 且响应体为空
            using (var req = new HttpRequestMessage(HttpMethod.Get, "/tablet/packages"))
            {
                req.Headers.IfNoneMatch.Add(etag1);
                using var second = await client.SendAsync(req, ct);
                Assert.Equal(HttpStatusCode.NotModified, second.StatusCode);
                Assert.Equal(etag1.Tag, second.Headers.ETag?.Tag);
                Assert.Empty(await second.Content.ReadAsByteArrayAsync(ct));
            }

            // 更新封面绑定后 ETag 必须变化并返回 200 OK
            admin.CoverBinding = new string('b', 64);
            string etag2Tag;
            using (var req = new HttpRequestMessage(HttpMethod.Get, "/tablet/packages"))
            {
                req.Headers.IfNoneMatch.Add(etag1);
                using var third = await client.SendAsync(req, ct);
                Assert.Equal(HttpStatusCode.OK, third.StatusCode);
                Assert.NotNull(third.Headers.ETag);
                etag2Tag = third.Headers.ETag.Tag;
                Assert.NotEqual(etag1.Tag, etag2Tag);
                using var doc = JsonDocument.Parse(await third.Content.ReadAsStringAsync(ct));
                var pkg = Assert.Single(doc.RootElement.GetProperty("packages").EnumerateArray());
                Assert.Contains(admin.CoverBinding, pkg.GetProperty("publicCoverUrl").GetString(), StringComparison.Ordinal);
            }

            // 更新剧本标题或角色立绘后 ETag 也必须变化并返回 200 OK
            admin.Title = "更新后的剧本";
            admin.RoleImageUrl = "data:image/jpeg;base64,BBBB";
            using (var req = new HttpRequestMessage(HttpMethod.Get, "/tablet/packages"))
            {
                req.Headers.TryAddWithoutValidation("If-None-Match", etag2Tag);
                using var fourth = await client.SendAsync(req, ct);
                Assert.Equal(HttpStatusCode.OK, fourth.StatusCode);
                Assert.NotNull(fourth.Headers.ETag);
                Assert.NotEqual(etag2Tag, fourth.Headers.ETag.Tag);
                using var doc = JsonDocument.Parse(await fourth.Content.ReadAsStringAsync(ct));
                var pkg = Assert.Single(doc.RootElement.GetProperty("packages").EnumerateArray());
                Assert.Equal("更新后的剧本", pkg.GetProperty("title").GetString());
                var role = Assert.Single(pkg.GetProperty("roles").EnumerateArray());
                Assert.Equal("data:image/jpeg;base64,BBBB", role.GetProperty("imageUrl").GetString());
            }
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task TabletPackages_PreservesResyncRequired_EvenWhenIfNoneMatchIsPresent()
    {
        var ct = TestContext.Current.CancellationToken;
        using var root = new TestDir();
        var content = new SwitchableTabletContent();
        var admin = new MutablePackagesAdministration();
        await using var app = TabletWebHost.Create(
            content,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            root.Path,
            administration: admin);
        try
        {
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            using var client = CreateClient(new Uri($"http://127.0.0.1:{port}"));
            (await client.PostAsync("/tablet/join", null, ct)).EnsureSuccessStatusCode();

            using var first = await client.GetAsync("/tablet/packages", ct);
            Assert.Equal(HttpStatusCode.OK, first.StatusCode);
            var etag = first.Headers.ETag;
            Assert.NotNull(etag);

            // 模拟请求进行期间任务身份切换
            admin.BeforeReturn = () =>
            {
                content.BeginSessionTransition();
                content.SetPreparing("切换中", new TabletCoverPackageKey("pkg-1", "1", new string('c', 64)));
            };

            using var req = new HttpRequestMessage(HttpMethod.Get, "/tablet/packages");
            req.Headers.IfNoneMatch.Add(etag);
            using var response = await client.SendAsync(req, ct);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            Assert.True(doc.RootElement.GetProperty("resyncRequired").GetBoolean());
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task RolePortraitCache_DeduplicatesConcurrentTranscodes_AndHitsCache()
    {
        var ct = TestContext.Current.CancellationToken;
        var cache = new RolePortraitCache(maxEntries: 8);
        var key = new RolePortraitCacheKey("/tmp/assets/portrait.png", new string('a', 64), 360);
        var sourceBytes = new byte[] { 1, 2, 3, 4 };
        var encodeCalls = 0;
        using var started = new ManualResetEventSlim(false);
        using var release = new ManualResetEventSlim(false);

        byte[] SlowEncode(byte[] bytes, int maxDim)
        {
            Interlocked.Increment(ref encodeCalls);
            started.Set();
            release.Wait(ct);
            return [0xff, 0xd8, (byte)(maxDim & 0xff), 0xff, 0xd9];
        }

        var tasks = Enumerable.Range(0, 6)
            .Select(_ => Task.Run(() => cache.GetOrAdd(key, sourceBytes, SlowEncode), ct))
            .ToArray();

        Assert.True(started.Wait(TimeSpan.FromSeconds(5), ct));
        release.Set();
        var results = await Task.WhenAll(tasks);

        Assert.Equal(1, Volatile.Read(ref encodeCalls));
        Assert.All(results, url => Assert.Equal(results[0], url));
        Assert.StartsWith("data:image/jpeg;base64,", results[0]!, StringComparison.Ordinal);

        // 后续命中缓存不再调用编码器
        var cached = cache.GetOrAdd(key, sourceBytes, (_, _) =>
        {
            Interlocked.Increment(ref encodeCalls);
            return [0x00];
        });
        Assert.Equal(results[0], cached);
        Assert.Equal(1, Volatile.Read(ref encodeCalls));
    }

    [Fact]
    public void RolePortraitCache_BoundsCapacityWithLruEviction_AndSupportsInvalidation()
    {
        var cache = new RolePortraitCache(maxEntries: 2);
        var key1 = new RolePortraitCacheKey("/tmp/a.png", new string('1', 64), 360);
        var key2 = new RolePortraitCacheKey("/tmp/b.png", new string('2', 64), 360);
        var key3 = new RolePortraitCacheKey("/tmp/c.png", new string('3', 64), 360);
        var calls = 0;

        byte[] Encode(byte[] bytes, int _)
        {
            Interlocked.Increment(ref calls);
            return bytes;
        }

        var url1 = cache.GetOrAdd(key1, [1], Encode);
        _ = cache.GetOrAdd(key2, [2], Encode);
        // 访问 key1 使其变为最近使用，因此插入 key3 应淘汰 key2 而保留 key1
        Assert.Equal(url1, cache.GetOrAdd(key1, [1], Encode));
        _ = cache.GetOrAdd(key3, [3], Encode);
        Assert.Equal(2, cache.Count);
        Assert.Equal(3, calls);

        // key1 仍在缓存中（不增加编码次数）
        Assert.Equal(url1, cache.GetOrAdd(key1, [1], Encode));
        Assert.Equal(3, calls);

        // key2 已被淘汰，再次访问会重新编码
        _ = cache.GetOrAdd(key2, [2], Encode);
        Assert.Equal(4, calls);

        // Invalidate 后缓存被移除，再次访问需重新编码
        cache.Invalidate(key2);
        Assert.Equal(1, cache.Count);
        _ = cache.GetOrAdd(key2, [2], Encode);
        Assert.Equal(5, calls);
    }

    [Fact]
    public async Task RolePortraitCache_InvalidateDuringInFlight_DoesNotPopulateStaleEntry()
    {
        var ct = TestContext.Current.CancellationToken;
        var cache = new RolePortraitCache(maxEntries: 4);
        var key = new RolePortraitCacheKey("/tmp/in-flight.png", new string('d', 64), 360);
        using var entered = new ManualResetEventSlim(false);
        using var release = new ManualResetEventSlim(false);
        var calls = 0;

        var firstTask = Task.Run(() => cache.GetOrAdd(key, [10], (bytes, _) =>
        {
            Interlocked.Increment(ref calls);
            entered.Set();
            release.Wait(ct);
            return bytes;
        }), ct);

        Assert.True(entered.Wait(TimeSpan.FromSeconds(5), ct));
        cache.Invalidate(key);
        release.Set();
        await firstTask;

        Assert.Equal(0, cache.Count);
        _ = cache.GetOrAdd(key, [20], (bytes, _) =>
        {
            Interlocked.Increment(ref calls);
            return bytes;
        });
        Assert.Equal(2, calls);
    }

    private static HttpClient CreateClient(Uri baseAddress)
    {
        var client = new HttpClient { BaseAddress = baseAddress };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, Device);
        client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, Secret);
        return client;
    }

    private sealed class MutablePackagesAdministration : ITabletAdministration
    {
        public string Title { get; set; } = "初始剧本";
        public string RoleImageUrl { get; set; } = "data:image/jpeg;base64,AAAA";
        public string? CoverBinding { get; set; } = new('a', 64);
        public Action? BeforeReturn { get; set; }

        public Task<IReadOnlyList<TabletPackageOption>> PackagesAsync(CancellationToken cancellationToken)
        {
            BeforeReturn?.Invoke();
            IReadOnlyList<TabletPackageOption> list =
            [
                new("pkg-1", Title, 4, DurationMinutes: null, Synopsis: "公开简介",
                    Roles: [new TabletPublicPreviewRole("角色甲", "公开介绍", RoleImageUrl)])
                {
                    PublicCoverBinding = CoverBinding,
                },
            ];
            return Task.FromResult(list);
        }

        public Task<TabletFlowActionResult> ExecuteAsync(string action, string? packageId, TabletActionContext context,
            Func<bool> authorized, CancellationToken cancellationToken) =>
            throw new InvalidOperationException();
    }

    private sealed class TestDir : IDisposable
    {
        private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("tablet-pkg-etag-");
        public string Path => _root.FullName;
        public void Dispose() => _root.Delete(recursive: true);
    }
}
