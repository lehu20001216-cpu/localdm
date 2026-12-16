using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// 打真实探针应用（src/LocalDm.Tablet）的功能测试。
///
/// 这里全部走真实路由与会话实现，不是测试内另写的假服务：
/// - 用独立 Cookie 容器模拟多台设备，各自认领角色、访问相同页号；
/// - 断言返回的是真实可解码 PNG，且内容与尺寸对应本人角色与页码；
/// - 断言会话失效（无 Cookie）时取不到角色页。
/// </summary>
[Trait("Category", "Heavy")]
public sealed class TabletAppTests : IDisposable
{
    private readonly List<HttpClient> _clients = [];

    /// <summary>
    /// 平板二维码指向根路径：必须先把会话 Cookie 发下来，再跳到 App 页面，参数不能丢。
    /// </summary>
    [Fact]
    public async Task Root_issues_the_session_cookie_and_redirects_to_the_app_page()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{host.Port}");
        var ct = TestContext.Current.CancellationToken;

        using var handler = new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false };
        using var client = new HttpClient(handler) { BaseAddress = baseAddress };

        using var response = await client.GetAsync("/?stage=inGame", ct);
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal("/app/?stage=inGame", response.Headers.Location?.ToString());
        var cookie = response.Headers.GetValues("Set-Cookie")
            .Single(c => c.StartsWith(TabletSessions.CookieName + "=", StringComparison.Ordinal));
        Assert.False(cookie.EndsWith(TabletSessions.CookieName + "=;", StringComparison.Ordinal));

        // 两次无 Cookie 的访问不能拿到同一个空键：否则两台设备会共享一个会话。
        using var second = await client.GetAsync("/", ct);
        var secondCookie = second.Headers.GetValues("Set-Cookie")
            .Single(c => c.StartsWith(TabletSessions.CookieName + "=", StringComparison.Ordinal));
        Assert.NotEqual(cookie.Split(';')[0], secondCookie.Split(';')[0]);
    }

    public void Dispose()
    {
        foreach (var client in _clients)
        {
            client.Dispose();
        }
    }

    [Fact]
    public async Task Independent_sessions_claim_different_roles_and_get_their_own_source_pages()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;

        var clients = new HttpClient[6];
        for (var i = 0; i < 6; i++)
        {
            clients[i] = NewClient(baseAddress);
            var claim = await clients[i].PostAsync($"/tablet/claim?roleId=role-{i + 1}", null, ct);
            Assert.Equal(HttpStatusCode.OK, claim.StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await clients[i].PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        }

        // 每个会话取自己的原稿页：内容必须各不相同（串台就会相同）。
        var seen = new Dictionary<string, int>();
        for (var i = 0; i < 6; i++)
        {
            var bytes = await clients[i].GetByteArrayAsync("/tablet/role/source", ct);
            var image = SyntheticPng.Decode(bytes);
            Assert.Equal(400, image.Width);
            Assert.Equal(600, image.Height);

            var key = Convert.ToHexString(bytes);
            seen[key] = seen.GetValueOrDefault(key) + 1;
        }

        // 6 张图应当 6 个不同内容：任何人拿到别人的原稿页都算串台。
        Assert.Equal(6, seen.Count);

        // 6 个角色全被占用，第 7 个会话再认任何一个都应冲突。
        using var late = new HttpClient();
        var conflict = await late.PostAsync(
            new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/claim?roleId=role-1"), null, ct);
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);

        // 没有 Cookie 的会话取原稿页必须失败。
        using var anonymous = new HttpClient();
        var denied = await anonymous.GetAsync(
            new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/role/source"), ct);
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);

        // 有人退出后，空出的角色可以再被认领。
        var released = await clients[5].PostAsync("/tablet/release", null, ct);
        Assert.Equal(HttpStatusCode.OK, released.StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await late.PostAsync(
                new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/claim?roleId=role-6"), null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await late.PostAsync(
                new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/role/open/1"), null, ct)).StatusCode);
        var lateSource = await late.GetByteArrayAsync(
            new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/role/source"), ct);
        Assert.Equal(600, SyntheticPng.Decode(lateSource).Height);
    }

    [Fact]
    public async Task Claiming_a_taken_role_returns_conflict_and_keeps_the_first_owner()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;

        var first = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.OK,
            (await first.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await first.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

        var second = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.Conflict,
            (await second.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

        // 目录里的 mine 是「本设备自己持有的角色」：claimedRoles 是全体占用，分不出是不是自己的。
        using (var mineFirst = System.Text.Json.JsonDocument.Parse(await first.GetStringAsync("/tablet/catalog", ct)))
        using (var mineSecond = System.Text.Json.JsonDocument.Parse(await second.GetStringAsync("/tablet/catalog", ct)))
        {
            Assert.Equal("role-1", mineFirst.RootElement.GetProperty("mine").GetString());
            Assert.Equal(string.Empty, mineSecond.RootElement.GetProperty("mine").GetString());
        }

        // 先到者仍持有该角色，原稿页照常可取。
        var page = await first.GetByteArrayAsync("/tablet/role/source", ct);
        Assert.Equal(400, SyntheticPng.Decode(page).Width);

        // 没认领到角色的会话什么都取不到。
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await second.GetAsync("/tablet/role/source", ct)).StatusCode);

        // 完全不带 Cookie 的请求也拿不到：不能凭「没有会话」绕过认领。
        using var anonymous = new HttpClient();
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await anonymous.GetAsync(
                new Uri($"http://127.0.0.1:{PortOf(host)}/tablet/role/source"), ct)).StatusCode);

        // 先到者退出后角色空出，另一个会话可以认领并读到原稿页。
        Assert.Equal(
            HttpStatusCode.OK,
            (await first.PostAsync("/tablet/release", null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await second.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await second.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        var secondSource = await second.GetByteArrayAsync("/tablet/role/source", ct);
        Assert.Equal(600, SyntheticPng.Decode(secondSource).Height);
    }

    [Fact]
    public async Task Card_images_are_real_pngs_and_same_name_cards_differ()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;
        var client = NewClient(baseAddress);
        await client.GetAsync("/", ct);

        var first = await client.GetByteArrayAsync("/tablet/cards/card-1/front", ct);
        var second = await client.GetByteArrayAsync("/tablet/cards/card-2/front", ct);

        // 两张都叫「书房」：必须都能解码，且内容不同。
        Assert.Equal(300, SyntheticPng.Decode(first).Width);
        Assert.Equal(200, SyntheticPng.Decode(first).Height);
        Assert.Equal(300, SyntheticPng.Decode(second).Width);
        Assert.NotEqual(first, second);

        // 未知卡与路径穿越必须失败。
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await client.GetAsync("/tablet/cards/nope/front", ct)).StatusCode);
        Assert.True(
            (await client.GetAsync("/tablet/cards/..%2F..%2Fcard-1/front", ct)).StatusCode
                is HttpStatusCode.NotFound or HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Interactive_page_and_app_redirect_are_reachable()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;
        var client = NewClient(baseAddress);

        // 根路径只做带 Cookie 的跳转，真正的页面在 /app/。
        using var noRedirect = new HttpClient(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false })
        {
            BaseAddress = baseAddress,
        };
        using var root = await noRedirect.GetAsync("/", ct);
        Assert.Equal(HttpStatusCode.Redirect, root.StatusCode);
        Assert.Equal("/app/", root.Headers.Location?.ToString());

        // 旧网页外壳的脚本不再提供；/app/ 静态托管与 /tablet/* 接口照常。
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await client.GetAsync("/_framework/blazor.web.js", ct)).StatusCode);
    }

    [Fact]
    public async Task Flutter_web_backup_app_and_shader_assets_are_served()
    {
        var ct = TestContext.Current.CancellationToken;
        var emptyRoot = Path.Combine(Path.GetTempPath(), "localdm-flutter-repo-" + Guid.NewGuid().ToString("N"));
        var publishedRoot = Path.Combine(Path.GetTempPath(), "localdm-flutter-pub-" + Guid.NewGuid().ToString("N"));
        // New Git worktrees lack ignored Flutter build output; synthesize the static assets.
        var sourceFlutterRoot = Path.Combine(emptyRoot, "apps", "tablet", "build", "web");
        Directory.CreateDirectory(Path.Combine(sourceFlutterRoot, "assets", "shaders"));
        await File.WriteAllTextAsync(
            Path.Combine(sourceFlutterRoot, "index.html"),
            "<!doctype html><html><body><script src=\"flutter_bootstrap.js\"></script></body></html>",
            ct);
        await File.WriteAllTextAsync(
            Path.Combine(sourceFlutterRoot, "assets", "shaders", "ink_sparkle.frag"),
            "void main() {}", ct);
        Directory.CreateDirectory(Path.Combine(publishedRoot, "wwwroot", "app"));
        await File.WriteAllTextAsync(Path.Combine(publishedRoot, "wwwroot", "app", "index.html"), "<!-- published-app -->", ct);
        await File.WriteAllTextAsync(Path.Combine(publishedRoot, "wwwroot", "app", "test.frag"), "void main() {}", ct);

        try
        {
            var repoApp = TabletWebHost.Create(
                new SwitchableTabletContent(),
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                emptyRoot);
            var repoPort = await TabletTestEndpoint.StartAsync(repoApp, ct);
            try
            {
                using var handler = new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false };
                using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{repoPort}") };

                using var noSlash = await client.GetAsync("/app?stage=inGame", ct);
                Assert.Equal(HttpStatusCode.Redirect, noSlash.StatusCode);
                Assert.Equal("/app/?stage=inGame", noSlash.Headers.Location?.ToString());

                using var indexResponse = await client.GetAsync("/app/", ct);
                Assert.Equal(HttpStatusCode.OK, indexResponse.StatusCode);
                Assert.Contains("flutter_bootstrap.js", await indexResponse.Content.ReadAsStringAsync(ct), StringComparison.Ordinal);
                // 页面与脚本必须每次回源校验：平板上刷了新版却拿旧脚本会出怪行为。
                Assert.Equal("no-cache", indexResponse.Headers.CacheControl?.ToString());
                Assert.Contains(
                    indexResponse.Headers.GetValues("Set-Cookie"),
                    c => c.StartsWith(TabletSessions.CookieName + "=", StringComparison.Ordinal));

                using var fragResponse = await client.GetAsync("/app/assets/shaders/ink_sparkle.frag", ct);
                Assert.Equal(HttpStatusCode.OK, fragResponse.StatusCode);
            }
            finally
            {
                await repoApp.StopAsync(ct);
                await repoApp.DisposeAsync();
            }

            var pubApp = TabletWebHost.Create(
                new SwitchableTabletContent(),
                new EmptyPublicFeedSource(),
                ["--urls", TabletTestEndpoint.ListenUrl],
                publishedRoot);
            var pubPort = await TabletTestEndpoint.StartAsync(pubApp, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{pubPort}") };
                Assert.Equal("<!-- published-app -->", await client.GetStringAsync("/app/", ct));
                using var frag = await client.GetAsync("/app/test.frag", ct);
                Assert.Equal(HttpStatusCode.OK, frag.StatusCode);
                Assert.Equal("void main() {}", await frag.Content.ReadAsStringAsync(ct));
            }
            finally
            {
                await pubApp.StopAsync(ct);
                await pubApp.DisposeAsync();
            }
        }
        finally
        {
            foreach (var dir in new[] { emptyRoot, publishedRoot })
            {
                if (Directory.Exists(dir))
                {
                    Directory.Delete(dir, recursive: true);
                }
            }
        }
    }

    [Fact]
    public async Task Stopping_the_host_stops_answering()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var client = NewClient(baseAddress);
        await client.GetAsync("/", TestContext.Current.CancellationToken);
        Assert.Equal(
            HttpStatusCode.OK,
            (await client.GetAsync("/tablet/catalog", TestContext.Current.CancellationToken)).StatusCode);

        host.Dispose();

        using var stopped = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        await Assert.ThrowsAnyAsync<Exception>(() => stopped.GetStringAsync(
            new Uri(baseAddress, "/tablet/catalog"), TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Role_book_text_comes_only_for_the_claimed_role()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;

        var first = NewClient(baseAddress);
        var second = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.OK,
            (await first.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await second.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await first.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await second.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

        // 两边都拿到自己的角色本，且章节结构一致（合成样本相同，但 roleId 不同）。
        var bookA = await first.GetStringAsync("/tablet/role/book", ct);
        var bookB = await second.GetStringAsync("/tablet/role/book", ct);
        Assert.Contains("\"roleId\":\"role-1\"", bookA, StringComparison.Ordinal);
        Assert.Contains("\"roleId\":\"role-2\"", bookB, StringComparison.Ordinal);

        // 章题与正文块都要给：阅读器靠它们分页。
        foreach (var book in new[] { bookA, bookB })
        {
            Assert.Contains("ChapterTitle", book, StringComparison.Ordinal);
            Assert.Contains("Paragraph", book, StringComparison.Ordinal);
            Assert.Contains("雨停之前", book, StringComparison.Ordinal);
        }

        // 没有认领的会话什么都拿不到。
        using var anonymous = new HttpClient();
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await anonymous.GetAsync(new Uri(baseAddress, "/tablet/role/book"), ct)).StatusCode);
    }

    [Fact]
    public async Task Reading_progress_round_trips_and_position_zero_is_valid()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;
        var client = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.OK,
            (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

        // 起始进度是位置 0：第一页开头，不是「没有进度」。
        var initial = await client.GetStringAsync("/tablet/role/progress", ct);
        using var initialJson = JsonDocument.Parse(initial);
        var identity = initialJson.RootElement.GetProperty("identity").Clone();
        Assert.Contains("\"characterOffset\":0", initial, StringComparison.Ordinal);
        Assert.Contains("\"preferText\":false", initial, StringComparison.Ordinal);
        Assert.Contains("\"sourcePageNumber\":1", initial, StringComparison.Ordinal);
        Assert.Contains("\"columns\":2", initial, StringComparison.Ordinal);

        // 读了一段之后保存：偏移量与设置都要原样回来。
        var saved = await client.PostAsync(
            "/tablet/role/progress",
            JsonContent.Create(new { characterOffset = 480L, fontSize = 22, lineSpacing = "2.2", focusMode = true, preferText = true, sourcePageNumber = 2, columns = 1, identity }),
            ct);
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);

        var reloaded = await client.GetStringAsync("/tablet/role/progress", ct);
        Assert.Contains("\"preferText\":true", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"sourcePageNumber\":2", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"columns\":1", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"characterOffset\":480", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"fontSize\":22", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"lineSpacing\":\"2.2\"", reloaded, StringComparison.Ordinal);
        Assert.Contains("\"focusMode\":true", reloaded, StringComparison.Ordinal);

        // 越界设置被钳制：不信任客户端传来的任意值。
        await client.PostAsync(
            "/tablet/role/progress",
            JsonContent.Create(new { characterOffset = 10L, fontSize = 99, lineSpacing = "9", focusMode = false, identity }),
            ct);
        var clamped = await client.GetStringAsync("/tablet/role/progress", ct);
        Assert.Contains("\"fontSize\":26", clamped, StringComparison.Ordinal);
        Assert.Contains("\"lineSpacing\":\"1.95\"", clamped, StringComparison.Ordinal);

        // 会话之间互不影响：另一个会话仍是位置 0。
        var other = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.OK,
            (await other.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
        var otherProgress = await other.GetStringAsync("/tablet/role/progress", ct);
        Assert.Contains("\"characterOffset\":0", otherProgress, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Stale_reading_progress_identity_cannot_write_after_role_change()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var client = NewClient(new Uri($"http://127.0.0.1:{host.Port}"));
        var ct = TestContext.Current.CancellationToken;
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

        using var first = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/progress", ct));
        var oldIdentity = first.RootElement.GetProperty("identity").Clone();
        Assert.Equal("role-1", oldIdentity.GetProperty("roleId").GetString());

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
        using var stale = await client.PostAsync("/tablet/role/progress", JsonContent.Create(new
        {
            characterOffset = 777L,
            fontSize = 25,
            lineSpacing = "2.2",
            focusMode = true,
            identity = oldIdentity,
        }), ct);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        using var current = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/progress", ct));
        Assert.Equal("role-2", current.RootElement.GetProperty("roleId").GetString());
        Assert.Equal(0, current.RootElement.GetProperty("characterOffset").GetInt32());
        Assert.Equal(19, current.RootElement.GetProperty("settings").GetProperty("fontSize").GetInt32());
        Assert.Equal(1, current.RootElement.GetProperty("settings").GetProperty("sourcePageNumber").GetInt32());
    }

    [Fact]
    public async Task V3_Source_page_is_available_only_for_the_claimed_role()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;
        var client = NewClient(baseAddress);
        Assert.Equal(
            HttpStatusCode.OK,
            (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

        var source = await client.GetByteArrayAsync("/tablet/role/source", ct);
        var image = SyntheticPng.Decode(source);
        Assert.Equal(400, image.Width);
        Assert.Equal(600, image.Height);

        using var anonymous = new HttpClient();
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await anonymous.GetAsync(new Uri(baseAddress, "/tablet/role/source"), ct)).StatusCode);
    }

    [Fact]
    public async Task Handbook_pages_are_available_to_joined_devices_without_a_claim()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{PortOf(host)}");
        var ct = TestContext.Current.CancellationToken;

        using var anonymous = new HttpClient();
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await anonymous.GetAsync(new Uri(baseAddress, "/tablet/handbook/source/1"), ct)).StatusCode);

        var client = NewClient(baseAddress);
        await client.GetAsync("/", ct); // 拿到会话 Cookie，但还没加入当前局
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
        using var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
        Assert.Equal("", catalog.RootElement.GetProperty("mine").GetString());
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);

        Assert.Equal(
            HttpStatusCode.OK,
            (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        var first = await client.GetByteArrayAsync("/tablet/handbook/source/1", ct);
        var second = await client.GetByteArrayAsync("/tablet/handbook/source/2", ct);
        Assert.NotEqual(first, second);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/3", ct)).StatusCode);
    }

    private HttpClient NewClient(Uri baseAddress)
    {
        var client = new HttpClient(new HttpClientHandler { UseCookies = true })
        {
            BaseAddress = baseAddress,
            Timeout = TimeSpan.FromSeconds(30),
        };
        _clients.Add(client);
        return client;
    }

    [Fact]
    public async Task Changing_roles_clears_reading_position_and_source_pages_remain_scoped()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var client = NewClient(new Uri($"http://127.0.0.1:{host.Port}"));
        var ct = TestContext.Current.CancellationToken;
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
        using var initialProgress = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/progress", ct));
        await client.PostAsync("/tablet/role/progress", JsonContent.Create(new
        {
            characterOffset = 480, fontSize = 22, lineSpacing = "2.2", focusMode = false,
            identity = initialProgress.RootElement.GetProperty("identity").Clone(),
        }), ct);
        var firstSource = await client.GetByteArrayAsync("/tablet/role/source/1", ct);
        using var sourceResponse = await client.GetAsync("/tablet/role/source/1", ct);
        Assert.Equal(HttpStatusCode.OK, sourceResponse.StatusCode);
        Assert.True(sourceResponse.Headers.CacheControl?.Private);
        Assert.False(sourceResponse.Headers.CacheControl?.NoStore);
        Assert.Equal(TimeSpan.FromHours(1), sourceResponse.Headers.CacheControl?.MaxAge);
        Assert.NotNull(sourceResponse.Headers.ETag);
        var secondSource = await client.GetByteArrayAsync("/tablet/role/source/2", ct);
        Assert.NotEqual(firstSource, secondSource);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/role/source/4", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-2", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        var progress = await client.GetStringAsync("/tablet/role/progress", ct);
        Assert.Contains("\"roleId\":\"role-2\"", progress, StringComparison.Ordinal);
        Assert.Contains("\"characterOffset\":0", progress, StringComparison.Ordinal);
        Assert.NotEqual(firstSource, await client.GetByteArrayAsync("/tablet/role/source/1", ct));
        // 即使设备携带换角前的 ETag，服务器也必须先按当前角色授权读取图片，再决定是否返回 304。
        using (var conditional = new HttpRequestMessage(HttpMethod.Get, "/tablet/role/source/1"))
        {
            conditional.Headers.IfNoneMatch.Add(sourceResponse.Headers.ETag!);
            using var changedRoleResponse = await client.SendAsync(conditional, ct);
            Assert.Equal(HttpStatusCode.OK, changedRoleResponse.StatusCode);
            Assert.True(changedRoleResponse.Headers.CacheControl?.Private);
            Assert.NotNull(changedRoleResponse.Headers.ETag);
            Assert.NotEqual(sourceResponse.Headers.ETag!.ToString(), changedRoleResponse.Headers.ETag!.ToString());
            Assert.NotEqual(firstSource, await changedRoleResponse.Content.ReadAsByteArrayAsync(ct));
        }
        await client.PostAsync("/tablet/release", null, ct);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/role/book", ct)).StatusCode);
        using var anonymous = new HttpClient();
        Assert.Equal(HttpStatusCode.NotFound,
            (await anonymous.GetAsync(new Uri(client.BaseAddress!, "/tablet/role/source/2"), ct)).StatusCode);
    }

    /// <summary>
    /// 平板 App 的接口契约：App 不能像网页那样跟着改字段，字段名、类型、枚举写成字符串都钉在这里。
    /// 设备身份走 <c>X-LocalDm-Device</c> 请求头，不带 Cookie。
    /// </summary>
    [Fact]
    public async Task App_contract_fields_and_device_header_are_stable()
    {
        using var host = TabletBlazorHost.Start(RepoRoot("LocalDm.Tablet.csproj"));
        var ct = TestContext.Current.CancellationToken;
        HttpClient Device(string id)
        {
            var client = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{host.Port}"),
            };
            client.DefaultRequestHeaders.Add("X-LocalDm-Device", id);
            _clients.Add(client);
            return client;
        }

        var app = Device("device0123456789abcdef");
        using var catalog = System.Text.Json.JsonDocument.Parse(await app.GetStringAsync("/tablet/catalog", ct));
        var root = catalog.RootElement;
        Assert.Equal("Ready", root.GetProperty("storyState").GetString());
        Assert.Equal(0, root.GetProperty("generation").GetInt32());
        Assert.Equal(System.Text.Json.JsonValueKind.String, root.GetProperty("storyTitle").ValueKind);
        var card = root.GetProperty("cards")[0];
        foreach (var name in new[] { "cardId", "displayName", "label", "groupName" })
        {
            Assert.Equal(System.Text.Json.JsonValueKind.String, card.GetProperty(name).ValueKind);
        }

        Assert.Equal(System.Text.Json.JsonValueKind.Number, card.GetProperty("sourceOrder").ValueKind);
        Assert.True(card.GetProperty("isAvailable").GetBoolean());
        Assert.False(card.GetProperty("hasBack").GetBoolean());
        var roleId = root.GetProperty("roles")[0].GetProperty("roleId").GetString()!;

        Assert.Equal(HttpStatusCode.OK, (await app.PostAsync($"/tablet/claim?roleId={roleId}", null, ct)).StatusCode);
        // 同一个设备编号换一个连接（App 重启）还是同一台设备，角色本照样拿得到。
        var restarted = Device("device0123456789abcdef");
        using var book = System.Text.Json.JsonDocument.Parse(await restarted.GetStringAsync("/tablet/role/book", ct));
        var bookRoot = book.RootElement;
        Assert.Equal(roleId, bookRoot.GetProperty("roleId").GetString());
        Assert.Equal(3, bookRoot.GetProperty("sourcePageCount").GetInt32());
        Assert.Equal(2, bookRoot.GetProperty("handbookPageCount").GetInt32());
        Assert.Equal(0, bookRoot.GetProperty("openedPages").GetInt32());
        Assert.Equal(0, bookRoot.GetProperty("chapters").GetArrayLength());

        // 翻开只能翻下一页
        Assert.Equal(HttpStatusCode.Conflict, (await restarted.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await restarted.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        using var after = System.Text.Json.JsonDocument.Parse(await app.GetStringAsync("/tablet/role/book", ct));
        Assert.Equal(1, after.RootElement.GetProperty("openedPages").GetInt32());
        Assert.Equal("ChapterTitle", after.RootElement.GetProperty("chapters")[0].GetProperty("blocks")[0].GetProperty("kind").GetString());

        // 别的设备抢同一个角色：409 TAKEN；格式不对的编号当作没带
        Assert.Equal(HttpStatusCode.Conflict,
            (await Device("otherdevice0123456789").PostAsync($"/tablet/claim?roleId={roleId}", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Device("short").GetAsync("/tablet/role/book", ct)).StatusCode);
    }

    [Fact]
    public async Task CardImage_SupportsSlashInCardId()
    {
        var ct = TestContext.Current.CancellationToken;
        var cardId = "2.线索/上 15/人物线索-1";
        var content = new SlashCardTabletContent(cardId);
        var host = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], Path.GetTempPath());
        var port = await TabletTestEndpoint.StartAsync(host, ct);
        try
        {
            using var handler = new HttpClientHandler { UseCookies = true, AllowAutoRedirect = false };
            using var client = new HttpClient(handler) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var root = await client.GetAsync("/", ct);
            // This API-only host issues a session redirect, not a Flutter app build.
            Assert.Equal(HttpStatusCode.Redirect, root.StatusCode);
            Assert.Equal("/app/", root.Headers.Location?.ToString());
            Assert.Contains(root.Headers.GetValues("Set-Cookie"),
                value => value.StartsWith(TabletSessions.CookieName + "=", StringComparison.Ordinal));
            using var claim = await client.PostAsync("/tablet/claim?roleId=r1", null, ct);
            Assert.Equal(HttpStatusCode.OK, claim.StatusCode);

            var encoded = Uri.EscapeDataString(cardId);
            using var img = await client.GetAsync($"/tablet/cards/{encoded}/front", ct);
            Assert.Equal(HttpStatusCode.OK, img.StatusCode);
            Assert.Equal([1, 2, 3, 4], await img.Content.ReadAsByteArrayAsync(ct));
        }
        finally
        {
            await host.StopAsync(ct);
            await host.DisposeAsync();
        }
    }

    private sealed class SlashCardTabletContent(string cardId) : ITabletContent
    {
        private static readonly byte[] PngStub = [1, 2, 3, 4];
        public string StoryTitle => "含斜杠卡测试";
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("r1", "角色一")];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new TabletCatalogItem
            {
                CardId = cardId,
                DisplayName = "角色一",
                Label = "角色一",
                GroupName = "第一幕",
                SourceOrder = 1,
                IsAvailable = true,
                HasBack = false,
            },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new RoleBookText { RoleId = "r1", Chapters = [] },
        };
        public bool TryGetCardImage(string cId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            if (cId == cardId && side == TabletCardSide.Front)
            {
                bytes = PngStub;
                contentType = "image/png";
                failure = TabletQueryFailure.None;
                return true;
            }
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int page, out byte[] bytes, out string contentType) { bytes = []; contentType = ""; return false; }
    }

    private static int PortOf(TabletBlazorHost host) => host.Port;


    private static string RepoRoot(string projectFileName)
    {
        var root = FixturePath.RepositoryRoot();
        var project = Directory.GetFiles(Path.Combine(root, "src"), projectFileName, SearchOption.AllDirectories)
            .Single();
        return project;
    }
}
