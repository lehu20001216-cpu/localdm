using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class TabletSecurityAndConcurrencyTests
{
    [Fact]
    public void TryClaim_inside_gate_rejects_when_story_is_not_ready_or_role_missing()
    {
        var content = new SwitchableTabletContent();
        var state = new TabletSpikeState(content);

        // None 与 Preparing 状态下，锁内应拒绝认领。
        Assert.False(state.TryClaim("k1", "r1"));

        content.SetPreparing("准备中");
        Assert.False(state.TryClaim("k1", "r1"));

        content.Set(new MinimalContent("r1"));
        Assert.False(state.TryClaim("k1", "missing-role"));
        Assert.True(state.TryClaim("k1", "r1"));
    }

    [Fact]
    public async Task Catalog_and_card_endpoints_require_valid_session()
    {
        using var host = TabletBlazorHost.Start(Project("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{host.Port}");
        var ct = TestContext.Current.CancellationToken;

        using var anonymous = new HttpClient { BaseAddress = baseAddress };
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/tablet/catalog", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/tablet/cards/card-1/front", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/tablet/cards/card-1/back", ct)).StatusCode);

        // 带有效设备头时正常放行。
        using var app = new HttpClient { BaseAddress = baseAddress };
        app.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "device0123456789abcdef");
        Assert.Equal(HttpStatusCode.OK, (await app.GetAsync("/tablet/catalog", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.GetAsync("/tablet/cards/card-1/front", ct)).StatusCode);
    }

    [Fact]
    public async Task Role_book_and_source_enforce_opened_pages()
    {
        using var host = TabletBlazorHost.Start(Project("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{host.Port}");
        var ct = TestContext.Current.CancellationToken;

        using var app = new HttpClient { BaseAddress = baseAddress };
        app.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "deviceabcdef0123456789");

        Assert.Equal(HttpStatusCode.OK, (await app.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

        // 未翻页（openedPages == 0）时：原稿页被拒绝，role/book 不泄露任何带页码的后续章节/块。
        Assert.Equal(HttpStatusCode.Forbidden, (await app.GetAsync("/tablet/role/source", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.GetAsync("/tablet/role/source/1", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.GetAsync("/tablet/role/source/2", ct)).StatusCode);

        using (var book0 = JsonDocument.Parse(await app.GetStringAsync("/tablet/role/book", ct)))
        {
            Assert.Equal(0, book0.RootElement.GetProperty("openedPages").GetInt32());
            Assert.Equal(0, book0.RootElement.GetProperty("chapters").GetArrayLength());
        }

        // 翻开第 1 页后，第 1 页可取，第 2 页仍被拒绝。
        Assert.Equal(HttpStatusCode.OK, (await app.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.GetAsync("/tablet/role/source/1", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.GetAsync("/tablet/role/source/2", ct)).StatusCode);

        using (var book1 = JsonDocument.Parse(await app.GetStringAsync("/tablet/role/book", ct)))
        {
            Assert.Equal(1, book1.RootElement.GetProperty("openedPages").GetInt32());
            var pages = book1.RootElement.GetProperty("chapters").EnumerateArray()
                .SelectMany(c => c.GetProperty("blocks").EnumerateArray())
                .Select(b => b.GetProperty("sourcePageNumber").ValueKind == JsonValueKind.Number
                    ? b.GetProperty("sourcePageNumber").GetInt32()
                    : (int?)null)
                .Where(p => p is not null)
                .ToArray();
            Assert.NotEmpty(pages);
            Assert.All(pages, p => Assert.True(p <= 1));
        }
    }

    [Fact]
    public async Task Public_endpoint_includes_content_generation()
    {
        using var host = TabletBlazorHost.Start(Project("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{host.Port}");
        var ct = TestContext.Current.CancellationToken;

        using var app = new HttpClient { BaseAddress = baseAddress };
        app.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "devicegen0123456789abc");

        using var doc = JsonDocument.Parse(await app.GetStringAsync("/tablet/public", ct));
        Assert.True(doc.RootElement.TryGetProperty("generation", out var gen));
        Assert.Equal(JsonValueKind.Number, gen.ValueKind);
        Assert.True(gen.GetInt32() >= 0);
    }

    [Fact]
    public async Task CurrentSessionPublicFeedSource_reads_session_on_dispatcher_thread()
    {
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
        ready.Wait(TestContext.Current.CancellationToken);

        try
        {
            var observedThreads = new List<int>();
            var store = new LocalDm.Infrastructure.Storage.SessionStore(
                Path.Combine(Path.GetTempPath(), $"localdm-test-{Guid.NewGuid():N}"));
            var sessionView = await dispatcher!.InvokeAsync(() => new SessionViewModel(new CommandDispatcher(store)));
            var feedSource = new CurrentSessionPublicFeedSource(
                new EmptyFeed(),
                () =>
                {
                    observedThreads.Add(Environment.CurrentManagedThreadId);
                    return sessionView;
                },
                dispatcher);

            await Task.Run(
                () => feedSource.ReadAsync(0, TestContext.Current.CancellationToken),
                TestContext.Current.CancellationToken);

            Assert.NotEmpty(observedThreads);
            Assert.All(observedThreads, id => Assert.Equal(uiThread.ManagedThreadId, id));
        }
        finally
        {
            dispatcher!.InvokeShutdown();
            uiThread.Join(TimeSpan.FromSeconds(5));
        }
    }

    [Fact]
    public void Cookieless_home_sessions_do_not_share_empty_key()
    {
        var first = LocalDm.Tablet.Pages.Home.ResolveSessionKey(null);
        var second = LocalDm.Tablet.Pages.Home.ResolveSessionKey(null);

        Assert.False(string.IsNullOrEmpty(first));
        Assert.False(string.IsNullOrEmpty(second));
        Assert.NotEqual(first, second);
    }

    [Fact]
    public async Task RoleReader_source_mode_toggle_focus_persists_across_poll_rerender()
    {
        ReadingSettings? persisted = null;
        var book = new RoleBookText
        {
            RoleId = "r1",
            Chapters = [],
            SourcePageAssetIds = ["p1"],
        };
        var initial = new ReadingSettings { PreferText = false, FocusMode = false, SourcePageNumber = 1 };
        var reader = new TestableRoleReader();
        reader.ApplyParameters(
            book,
            initial,
            Microsoft.AspNetCore.Components.EventCallback.Factory.Create<ReadingProgressUpdate>(
                this,
                update => persisted = update.Settings));

        await reader.ToggleFocusAsync();

        Assert.NotNull(persisted);
        Assert.True(persisted!.FocusMode);

        // 模拟 2 秒轮询重新传入已同步的 Settings，专注状态不应被覆盖回 false。
        reader.ApplyParameters(book, persisted, default);
        Assert.True(reader.CurrentFocusMode);
    }

    private sealed class TestableRoleReader : LocalDm.Tablet.Pages.RoleReader
    {
        public void ApplyParameters(
            RoleBookText book,
            ReadingSettings settings,
            Microsoft.AspNetCore.Components.EventCallback<ReadingProgressUpdate> onProgress)
        {
            Book = book;
            Settings = settings;
            if (onProgress.HasDelegate)
            {
                OnProgress = onProgress;
            }
            OnParametersSet();
        }

        public bool CurrentFocusMode => IsFocusMode;
    }

    private static string Project(string projectFileName)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx")))
        {
            dir = dir.Parent;
        }

        var root = dir?.FullName ?? throw new InvalidOperationException("找不到仓库根目录。");
        return Directory.GetFiles(Path.Combine(root, "src"), projectFileName, SearchOption.AllDirectories).Single();
    }

    private sealed class EmptyFeed : IPublicMessageFeed
    {
        public Task<PublicMessage> AppendPublicMessageAsync(PublicMessage message, CancellationToken cancellationToken) =>
            Task.FromResult(message);

        public Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(
            string sessionId,
            long afterSequence,
            int limit,
            CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PublicMessage>>([]);
    }

    private sealed class MinimalContent(string roleId) : ITabletContent
    {
        public string StoryTitle => "测试本";
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole(roleId, "角色")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            [roleId] = new RoleBookText { RoleId = roleId, Chapters = [] },
        };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }
}
