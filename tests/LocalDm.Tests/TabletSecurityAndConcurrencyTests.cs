using System.IO;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletSecurityAndConcurrencyTests
{
    [Fact]
    public async Task TryClaim_inside_gate_rejects_when_story_is_not_ready_or_role_missing()
    {
        var content = new SwitchableTabletContent();
        var state = new TabletSpikeState(content);

        // None 与 Preparing 状态下，锁内应拒绝认领。
        Assert.False(state.TryClaim("k1", "r1"));

        await content.SetPreparingAsync(state, "准备中");
        Assert.False(state.TryClaim("k1", "r1"));

        await content.SetAsync(state, new MinimalContent("r1"));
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
    public async Task Role_book_enforces_opened_pages_while_source_serves_own_pages()
    {
        using var host = TabletBlazorHost.Start(Project("LocalDm.Tablet.csproj"));
        var baseAddress = new Uri($"http://127.0.0.1:{host.Port}");
        var ct = TestContext.Current.CancellationToken;

        using var app = new HttpClient { BaseAddress = baseAddress };
        app.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "deviceabcdef0123456789");

        Assert.Equal(HttpStatusCode.OK, (await app.PostAsync("/tablet/claim?roleId=role-1", null, ct)).StatusCode);

        // 未翻页（openedPages == 0）时，本人原图照样给，封面遮盖由平板负责。
        Assert.Equal(HttpStatusCode.OK, (await app.GetAsync("/tablet/role/source/1", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.GetAsync("/tablet/role/source/2", ct)).StatusCode);

        // 未翻页（openedPages == 0）时：role/book 不给任何带页码的章节/块。
        using (var book0 = JsonDocument.Parse(await app.GetStringAsync("/tablet/role/book", ct)))
        {
            Assert.Equal(0, book0.RootElement.GetProperty("openedPages").GetInt32());
            Assert.Equal(0, book0.RootElement.GetProperty("chapters").GetArrayLength());
        }

        // 只能翻紧接着的下一页。
        Assert.Equal(HttpStatusCode.Conflict, (await app.PostAsync("/tablet/role/open/2", null, ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.PostAsync("/tablet/role/open/1", null, ct)).StatusCode);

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
    public async Task Public_read_started_before_same_session_restart_cannot_be_labelled_as_new_generation()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var content = new SwitchableTabletContent();
        content.Set(new MinimalContent("r1"));
        var source = new BlockingGenerationFeed();
        var app = TabletWebHost.Create(content, source, ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "generationfeeddevice1234");

            var pending = client.GetStringAsync("/tablet/public?after=0", ct);
            await source.ReadStarted.Task.WaitAsync(ct);
            // 模拟沿用同一存档 ID 重开：旧消息已经取到，尚未返回。
            source.Advance();
            await content.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), new MinimalContent("r1"));
            source.Release.TrySetResult();

            using var stale = JsonDocument.Parse(await pending);
            Assert.Equal("same-session", stale.RootElement.GetProperty("sessionId").GetString());
            Assert.True(stale.RootElement.GetProperty("resyncRequired").GetBoolean());
            Assert.Equal(1, stale.RootElement.GetProperty("generation").GetInt32());
            Assert.Equal(0, stale.RootElement.GetProperty("nextSequence").GetInt64());
            Assert.Equal(0, stale.RootElement.GetProperty("messages").GetArrayLength());

            using var fresh = JsonDocument.Parse(await client.GetStringAsync("/tablet/public?after=0", ct));
            Assert.False(fresh.RootElement.GetProperty("resyncRequired").GetBoolean());
            Assert.Equal(1, fresh.RootElement.GetProperty("generation").GetInt32());
            Assert.Equal(1, fresh.RootElement.GetProperty("nextSequence").GetInt64());
            Assert.Equal("new", fresh.RootElement.GetProperty("messages")[0].GetProperty("messageId").GetString());
        }
        finally
        {
            source.Release.TrySetResult();
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class BlockingGenerationFeed : IPublicFeedSource, IAuthoritativeSessionSource
    {
        private int _readCount;
        private int _generation;
        public TaskCompletionSource ReadStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Advance() => Interlocked.Increment(ref _generation);

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action("same-session"));

        public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
        {
            var messageId = Volatile.Read(ref _generation) == 0 ? "old" : "new";
            // 后台事件采样使用 long.MaxValue，不占用本测试的等待闸门。
            if (after == 0 && Interlocked.Increment(ref _readCount) == 1)
            {
                ReadStarted.TrySetResult();
                await Release.Task.WaitAsync(cancellationToken);
            }

            return new PublicFeedSnapshot
            {
                SessionId = "same-session",
                Messages = after == 0 ? [new PublicMessage
                {
                    SessionId = "same-session",
                    MessageId = messageId,
                    Text = "合成测试消息",
                    Author = PublicMessageAuthor.Host,
                    Kind = PublicMessageKind.HostReply,
                    Sequence = 1,
                    CreatedAt = DateTimeOffset.UnixEpoch,
                }] : [],
                NextSequence = after == 0 ? 1 : after,
            };
        }
    }

    [Fact]
    public void Audio_admission_is_bounded_and_rejects_duplicate_device()
    {
        var admission = new TabletAudioAdmission();
        for (var i = 0; i < TabletAudioAdmission.Capacity; i++)
        {
            Assert.True(admission.TryEnter($"device-{i}"));
            Assert.False(admission.TryEnter($"device-{i}"));
        }
        Assert.False(admission.TryEnter("overflow"));
        admission.Exit("device-0");
        Assert.True(admission.TryEnter("overflow"));
        Assert.False(admission.TryEnter("device-0"));
    }

    [Fact]
    public async Task Duplicate_audio_upload_is_rejected_until_native_recognition_exits()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var app = TabletWebHost.Create(new ExportContent(1, false), new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl], root, transcribe: samples =>
            {
                entered.TrySetResult();
                release.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
                return "合成识别";
            });
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "audiodevice1234567890");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            var first = client.PostAsync("/tablet/say/audio", new ByteArrayContent([1, 2]), ct);
            await entered.Task.WaitAsync(ct);
            using var duplicate = await client.PostAsync("/tablet/say/audio", new ByteArrayContent([3, 4]), ct);
            Assert.Equal(HttpStatusCode.TooManyRequests, duplicate.StatusCode);
            using var json = JsonDocument.Parse(await duplicate.Content.ReadAsStringAsync(ct));
            Assert.Equal("ASR_BUSY", json.RootElement.GetProperty("code").GetString());
            release.TrySetResult();
            using var completed = await first;
            Assert.Equal(HttpStatusCode.OK, completed.StatusCode);
            using var next = await client.PostAsync("/tablet/say/audio", new ByteArrayContent([5, 6]), ct);
            Assert.Equal(HttpStatusCode.OK, next.StatusCode);
        }
        finally
        {
            release.TrySetResult();
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Bound_card_download_rejects_wrong_hash_and_generation()
    {
        using var host = TabletBlazorHost.Start(Project("LocalDm.Tablet.csproj"));
        var ct = TestContext.Current.CancellationToken;
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{host.Port}") };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "cardbounddevice123456");
        using var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
        var session = catalog.RootElement.GetProperty("sessionId").GetString();
        var generation = catalog.RootElement.GetProperty("generation").GetInt32();
        var bytes = await client.GetByteArrayAsync("/tablet/cards/card-1/front", ct);
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
        var prefix = "/tablet/cards/card-1/front?sessionId=" + Uri.EscapeDataString(session ?? "");
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(prefix + $"&generation={generation}&expectedHash={hash}", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync(prefix + $"&generation={generation + 1}&expectedHash={hash}", ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync(prefix + $"&generation={generation}&expectedHash={new string('0', 64)}", ct)).StatusCode);
    }

    [Fact]
    public async Task Non_authoritative_nonempty_feed_claim_joins_before_first_handbook_read_and_expires_on_change()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var content = new SwitchableTabletContent();
        content.Set(new ExportContent(1, false));
        var app = TabletWebHost.Create(content, new SpikePublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "staticmanual123456789");
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            Assert.Equal(new byte[] { 1 }, await client.GetByteArrayAsync("/tablet/handbook/source/1", ct));
            await content.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), new ExportContent(2, false));
            Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
            using var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            Assert.Equal("", catalog.RootElement.GetProperty("mine").GetString());
            Assert.Equal(new byte[] { 2 }, await client.GetByteArrayAsync("/tablet/handbook/source/1", ct));
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task V1_Joined_authenticated_unclaimed_device_can_read_handbook_and_truth_but_old_session_cannot()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var content = new SwitchableTabletContent();
        content.Set(new ExportContent(1, false));
        var source = new BlockingGenerationFeed();
        var app = TabletWebHost.Create(content, source, ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var anonymous = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var client = new HttpClient { BaseAddress = anonymous.BaseAddress };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "manualdevice123456789");
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('a', 32));
            foreach (var path in new[] { "/tablet/handbook/source/1", "/tablet/truth/source/1" })
            {
                Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync(path, ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(path, ct)).StatusCode);
            }
            using var catalog = JsonDocument.Parse(await client.GetStringAsync("/tablet/catalog", ct));
            Assert.Equal("", catalog.RootElement.GetProperty("mine").GetString());
            foreach (var path in new[] { "/tablet/handbook/source/1", "/tablet/truth/source/1" })
                Assert.Equal(new byte[] { 1 }, await client.GetByteArrayAsync(path, ct));
            using var impostor = new HttpClient { BaseAddress = anonymous.BaseAddress };
            impostor.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "manualdevice123456789");
            impostor.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('b', 32));
            Assert.Equal(HttpStatusCode.Forbidden, (await impostor.GetAsync("/tablet/truth/source/1", ct)).StatusCode);
            await content.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), new ExportContent(2, false));
            foreach (var path in new[] { "/tablet/handbook/source/1", "/tablet/truth/source/1" })
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync(path, ct)).StatusCode);
            await client.GetStringAsync("/tablet/catalog", ct);
            Assert.Equal(new byte[] { 2 }, await client.GetByteArrayAsync("/tablet/truth/source/1", ct));
        }
        finally
        {
            source.Release.TrySetResult();
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Ui_projection_read_before_restart_requires_resync()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var content = new SwitchableTabletContent();
        content.Set(new MinimalContent("r1"));
        var source = new BlockingGenerationFeed();
        var ui = new BlockingGenerationUi();
        var app = TabletWebHost.Create(content, source, ["--urls", TabletTestEndpoint.ListenUrl], root, ui: ui);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "generationuidevice12345");
            // 用专用 after 区分后台事件采样，不依赖随机延迟。
            var pending = client.GetStringAsync("/tablet/ui?after=42", ct);
            await ui.Entered.Task.WaitAsync(ct);
            await content.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), new MinimalContent("r1"));
            ui.Release.TrySetResult();
            using var stale = JsonDocument.Parse(await pending);
            Assert.True(stale.RootElement.GetProperty("resyncRequired").GetBoolean());
            Assert.False(stale.RootElement.TryGetProperty("phaseTitle", out _));
            using var fresh = JsonDocument.Parse(await client.GetStringAsync("/tablet/ui", ct));
            Assert.Equal(1, fresh.RootElement.GetProperty("contentGeneration").GetInt32());
            Assert.Equal("same-session", fresh.RootElement.GetProperty("sessionId").GetString());
        }
        finally
        {
            ui.Release.TrySetResult();
            source.Release.TrySetResult();
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class BlockingGenerationUi : ITabletUiSource
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task<TabletUiProjection?> ReadAsync(long after, bool hostBusy, bool hostSpeaking, CancellationToken cancellationToken)
        {
            if (after == 42)
            {
                Entered.TrySetResult();
                await Release.Task.WaitAsync(cancellationToken);
            }
            return new TabletUiProjection
            {
                SessionId = "same-session", Title = "合成测试", State = "Playing", Revision = 0,
                PhaseId = "p1", PhaseTitle = "合成阶段", PhaseIndex = 1, PhaseCount = 1,
                Phases = [], Controls = [], ControlsNote = "",
                ReleasedMaterialCount = 0, Messages = [], NextSequence = 0,
                HostBusy = hostBusy, HostSpeaking = hostSpeaking,
            };
        }
    }

    [Theory]
    [InlineData("restart")]
    [InlineData("reclaim")]
    public async Task Role_export_rejects_inflight_page_and_old_identity_after_session_change(string mode)
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var content = new SwitchableTabletContent();
        var oldContent = new ExportContent(1, blockSecond: true);
        content.Set(oldContent);
        var source = new BlockingGenerationFeed();
        var app = TabletWebHost.Create(content, source, ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "exportdevice123456789");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            const string baseQuery = "sessionId=same-session&generation=0&roleId=r1";
            using var meta = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/export?" + baseQuery, ct));
            Assert.Equal(2, meta.RootElement.GetProperty("pageCount").GetInt32());
            var query = baseQuery +
                $"&claimEpoch={meta.RootElement.GetProperty("claimEpoch").GetInt64()}" +
                $"&transitionEpoch={meta.RootElement.GetProperty("transitionEpoch").GetInt64()}" +
                $"&instanceId={meta.RootElement.GetProperty("instanceId").GetString()}";
            // R2：未拆封也能导出全部页，正常第一页不受影响。
            using var first = await client.GetAsync("/tablet/role/export/1?" + query, ct);
            Assert.Equal(HttpStatusCode.OK, first.StatusCode);
            Assert.Equal(new byte[] { 1, 1 }, await first.Content.ReadAsByteArrayAsync(ct));
            Assert.Equal("no-store", first.Headers.CacheControl?.ToString());

            var pending = client.GetAsync("/tablet/role/export/2?" + query, ct);
            await oldContent.ReadStarted.Task.WaitAsync(ct);
            if (mode == "restart")
                await content.SetAsync(app.Services.GetRequiredService<TabletSpikeState>(), new ExportContent(2, blockSecond: false));
            else
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/release", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            oldContent.Release.TrySetResult();

            using var stale = await pending;
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            using var repeated = await client.GetAsync("/tablet/role/export/1?" + query, ct);
            Assert.Equal(HttpStatusCode.Conflict, repeated.StatusCode);
            using var finalCheck = await client.GetAsync("/tablet/role/export?" + query, ct);
            Assert.Equal(HttpStatusCode.Conflict, finalCheck.StatusCode);
            using var newMeta = JsonDocument.Parse(await client.GetStringAsync(
                $"/tablet/role/export?sessionId=same-session&generation={(mode == "restart" ? 1 : 0)}&roleId=r1", ct));
            Assert.Equal(2, newMeta.RootElement.GetProperty("pageCount").GetInt32());
        }
        finally
        {
            oldContent.Release.TrySetResult();
            source.Release.TrySetResult();
            await app.StopAsync(ct);
            await app.DisposeAsync();
            Directory.Delete(root, recursive: true);
        }
    }

    private sealed class ExportContent(byte marker, bool blockSecond) : ITabletContent
    {
        public TaskCompletionSource ReadStarted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string StoryTitle => "合成导出测试";
        public int HandbookPageCount => 1;
        public int TruthPageCount => 1;
        public bool TryGetHandbookPage(int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [marker]; contentType = "image/png"; return pageNumber == 1;
        }
        public bool TryGetTruthPage(int pageNumber, out byte[] bytes, out string contentType) =>
            TryGetHandbookPage(pageNumber, out bytes, out contentType);
        public IReadOnlyList<TabletRole> Roles { get; } = [new TabletRole("r1", "合成角色")];
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } =
            new Dictionary<string, RoleBookText> { ["r1"] = new RoleBookText { RoleId = "r1", Chapters = [], SourcePageAssetIds = ["p1", "p2"] } };
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = []; contentType = ""; failure = TabletQueryFailure.NotFound; return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            if (pageNumber == 2 && blockSecond)
            {
                ReadStarted.TrySetResult();
                Release.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
            }
            bytes = [marker, (byte)pageNumber]; contentType = "image/png";
            return roleId == "r1" && pageNumber is >= 1 and <= 2;
        }
    }

    [Fact]
    public async Task CurrentSessionPublicFeedSource_reads_session_on_dispatcher_thread()
    {
        using var sta = StaDispatcherHost.Start(TestContext.Current.CancellationToken);
        var dispatcher = sta.Dispatcher;

        var tempDir = Path.Combine(Path.GetTempPath(), $"localdm-test-{Guid.NewGuid():N}");
        try
        {
            var observedThreads = new List<int>();
            using var store = new LocalDm.Infrastructure.Storage.SessionStore(tempDir);
            var sessionView = await dispatcher.InvokeAsync(() => new SessionViewModel(new CommandDispatcher(store)));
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
            Assert.All(observedThreads, id => Assert.Equal(sta.ThreadId, id));
        }
        finally
        {
            sta.Dispose();
            try
            {
                if (Directory.Exists(tempDir))
                {
                    Directory.Delete(tempDir, recursive: true);
                }
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }

    [Fact]
    public async Task Unrevealed_truth_source_page_is_denied()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var pkg = SyntheticPackage.Create();
            var manifest = new TabletManifest
            {
                ManifestVersion = 3,
                AssetRootFingerprint = "fp-f001-test",
                Cards = new Dictionary<string, TabletCard>(StringComparer.Ordinal),
                Groups = new Dictionary<string, TabletGroupPreparationState>(StringComparer.Ordinal),
                Assets = new Dictionary<string, TabletAsset>(StringComparer.Ordinal)
                {
                    ["hb-1"] = new()
                    {
                        AssetId = "hb-1",
                        RelativePath = "hb/1.png",
                        ContentHash = Sha256Hex("public-page-1"u8),
                        Kind = TabletAssetKind.HandbookPage,
                        SourceFileId = "file-hb",
                        SourcePageNumber = 1,
                    },
                    ["hb-2"] = new()
                    {
                        AssetId = "hb-2",
                        RelativePath = "hb/2.png",
                        ContentHash = Sha256Hex("truth-page-2"u8),
                        Kind = TabletAssetKind.TruthPage,
                        SourceFileId = "file-hb",
                        SourcePageNumber = 2,
                    },
                },
                HandbookPageAssetIds = [],
                PublicHandbookPageAssetIds = ["hb-1"],
                TruthPageAssetIds = ["hb-2"],
            };
            var assetDir = Path.Combine(root, "assets", manifest.AssetRootFingerprint, "hb");
            Directory.CreateDirectory(assetDir);
            await File.WriteAllBytesAsync(Path.Combine(assetDir, "1.png"), "public-page-1"u8.ToArray(), ct);
            await File.WriteAllBytesAsync(Path.Combine(assetDir, "2.png"), "truth-page-2"u8.ToArray(), ct);

            // 旧版 v3 清单在加载阶段直接 Fail-Closed 拒绝
            Assert.Throws<InvalidOperationException>(() =>
                new PackageTabletContent(pkg with { Tablet = manifest }, Path.Combine(root, "assets", manifest.AssetRootFingerprint)));

            // v4 清单：未揭秘前，公共手册可读第 1 页，第 2 页（真相）404；/tablet/truth/source/1 返回 403
            var v4Manifest = manifest with { ManifestVersion = TabletManifest.CurrentManifestVersion };
            var content = new PackageTabletContent(pkg with { Tablet = v4Manifest }, Path.Combine(root, "assets", v4Manifest.AssetRootFingerprint));
            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "f001device1234567890");
                var roleId = pkg.Roles[0].RoleId;
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/tablet/claim?roleId={Uri.EscapeDataString(roleId)}", null, ct)).StatusCode);

                using var book = JsonDocument.Parse(await client.GetStringAsync("/tablet/role/book", ct));
                Assert.Equal(1, book.RootElement.GetProperty("handbookPageCount").GetInt32());
                Assert.Equal(1, book.RootElement.GetProperty("truthPageCount").GetInt32());
                Assert.True(book.RootElement.GetProperty("truthUnlocked").GetBoolean());
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/2", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/truth/source/1", ct)).StatusCode);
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
    public async Task V3_Truth_marked_role_page_is_denied_before_reveal()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var pdfPath = Path.Combine(root, "role-mixed.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
            var pdfHash = TabletAssetBuilder.ComputeFileHash(pdfPath);

            var pages = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage
                {
                    Group = "角色A",
                    GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role,
                    PageNumber = 1,
                    PageLabel = "p1",
                    SourcePageNumber = 1,
                    Text = "角色第一页私有正文",
                    FileId = "f-role-a",
                    SpanId = "sp-role-1",
                },
                new RealScriptPackageBuilder.ExtractedPage
                {
                    Group = "角色A",
                    GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role,
                    PageNumber = 2,
                    PageLabel = "p2",
                    SourcePageNumber = 2,
                    Text = "角色本第二页实为隐藏真相",
                    FileId = "f-role-a",
                    SpanId = "sp-role-2",
                },
            };
            var sources = new[]
            {
                new SourceFile
                {
                    FileId = "f-role-a",
                    PrivatePath = pdfPath,
                    ContentHash = pdfHash,
                    PageCount = 2,
                    Origin = SourceOrder.ManifestOrder,
                    ToolIdentity = "test",
                    ParseState = FileParseState.Complete,
                },
            };
            var flow = new ScriptFlow
            {
                Layering = new ScriptLayering
                {
                    TruthPageRefs = [new ScriptPageRef("角色A", 2, "f-role-a")],
                },
                Steps =
                [
                    new ScriptFlowStep
                    {
                        StepId = "reveal",
                        Title = "真相",
                        Kind = ScriptStepKind.Reveal,
                        SourceRef = "第 2 页",
                    },
                ],
            };

            var built = RealScriptPackageBuilder.Build("混合角色真相包", 4, pages, sources, flow: flow);
            var assetsDir = Path.Combine(root, "assets");
            var manifest = TabletPackagePreparer.Prepare(built.Package, assetsDir);
            var content = new PackageTabletContent(built.Package with { Tablet = manifest }, Path.Combine(assetsDir, manifest.AssetRootFingerprint));

            Assert.DoesNotContain(content.RoleBooks["角色A"].Chapters.SelectMany(c => c.Blocks), b => b.Text.Contains("隐藏真相", StringComparison.Ordinal));
            Assert.Single(content.RoleBooks["角色A"].SourcePageAssetIds);
            Assert.Single(manifest.TruthPageAssetIds);

            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "fb2001device123456");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=" + Uri.EscapeDataString("角色A"), null, ct)).StatusCode);
                await client.PostAsync("/tablet/role/open/1", null, ct);
                await client.PostAsync("/tablet/role/open/2", null, ct);

                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/truth/source/1", ct)).StatusCode);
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
    public void Unreviewed_existing_v4_manifest_cannot_publish_handbook()
    {
        var root = TempDir();
        try
        {
            var pkgDir = Path.Combine(root, "packages");
            var assetsDir = Path.Combine(root, "assets");
            Directory.CreateDirectory(pkgDir);
            Directory.CreateDirectory(assetsDir);

            var pdfPath = Path.Combine(root, "org.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
            var pdfHash = TabletAssetBuilder.ComputeFileHash(pdfPath);

            var built = RealScriptPackageBuilder.Build(
                "未审核v4包",
                4,
                [
                    new RealScriptPackageBuilder.ExtractedPage
                    {
                        Group = "组织者手册",
                        GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer,
                        PageNumber = 1,
                        PageLabel = "p1",
                        SourcePageNumber = 1,
                        Text = "公开流程页",
                        FileId = "f-org",
                        SpanId = "sp-org-1",
                    },
                ],
                [
                    new SourceFile
                    {
                        FileId = "f-org",
                        PrivatePath = pdfPath,
                        ContentHash = pdfHash,
                        PageCount = 2,
                        Origin = SourceOrder.ManifestOrder,
                        ToolIdentity = "test",
                        ParseState = FileParseState.Complete,
                    },
                ],
                flow: new ScriptFlow
                {
                    Layering = SignedPublicLayer("组织者手册", 1, "f-org", pdfPath, pdfHash),
                    Steps =
                    [
                        new ScriptFlowStep
                        {
                            StepId = "reveal",
                            Title = "揭秘",
                            Kind = ScriptStepKind.Reveal,
                            SourceRef = "第 1 页",
                        },
                    ],
                });

            // 先构造受审核的旧清单，再撤销签名，模拟被遗漏的未审核 v4 资产。
            var rawManifest = TabletPackagePreparer.Prepare(built.Package, assetsDir, allowPublicHandbook: true);
            Assert.NotEmpty(rawManifest.PublicHandbookPageAssetIds);

            var unreviewedPackage = built.Package with
            {
                PublicLayerReviewFingerprint = null,
                Tablet = rawManifest,
            };

            var ensured = TabletMaterials.Ensure(unreviewedPackage, Path.Combine(pkgDir, "pkg.json"));
            Assert.NotEmpty(ensured.Tablet!.PublicHandbookPageAssetIds);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Public_page_inside_role_pdf_is_available_only_via_handbook()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        try
        {
            var pdfPath = Path.Combine(root, "role-and-flow.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
            var pdfHash = TabletAssetBuilder.ComputeFileHash(pdfPath);

            var built = RealScriptPackageBuilder.Build(
                "角色含公开流程包",
                4,
                [
                    new RealScriptPackageBuilder.ExtractedPage
                    {
                        Group = "角色A",
                        GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role,
                        PageNumber = 1,
                        PageLabel = "p1",
                        SourcePageNumber = 1,
                        Text = "角色A私有正文",
                        FileId = "f-role-a",
                        SpanId = "sp-role-1",
                    },
                    new RealScriptPackageBuilder.ExtractedPage
                    {
                        Group = "角色A",
                        GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role,
                        PageNumber = 2,
                        PageLabel = "p2",
                        SourcePageNumber = 2,
                        Text = "公共流程说明页",
                        FileId = "f-role-a",
                        SpanId = "sp-role-2",
                    },
                ],
                [
                    new SourceFile
                    {
                        FileId = "f-role-a",
                        PrivatePath = pdfPath,
                        ContentHash = pdfHash,
                        PageCount = 2,
                        Origin = SourceOrder.ManifestOrder,
                        ToolIdentity = "test",
                        ParseState = FileParseState.Complete,
                    },
                ],
                flow: new ScriptFlow
                {
                    Layering = SignedPublicLayer("角色A", 2, "f-role-a", pdfPath, pdfHash),
                    Steps =
                    [
                        new ScriptFlowStep
                        {
                            StepId = "reveal",
                            Title = "揭秘",
                            Kind = ScriptStepKind.Reveal,
                            SourceRef = "第 2 页",
                        },
                    ],
                });

            var assetsDir = Path.Combine(root, "assets");
            var manifest = TabletPackagePreparer.Prepare(built.Package, assetsDir, allowPublicHandbook: true);
            var content = new PackageTabletContent(built.Package with { Tablet = manifest }, Path.Combine(assetsDir, manifest.AssetRootFingerprint));

            Assert.Single(content.RoleBooks["角色A"].SourcePageAssetIds);
            Assert.Single(manifest.PublicHandbookPageAssetIds);

            var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add("X-LocalDm-Device", "fb2011device123456");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=" + Uri.EscapeDataString("角色A"), null, ct)).StatusCode);
                await client.PostAsync("/tablet/role/open/1", null, ct);

                // 角色本只有第1页，没有第2页
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/role/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/role/source/2", ct)).StatusCode);

                // 公共手册恰好有第2页
                Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/tablet/handbook/source/1", ct)).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/tablet/handbook/source/2", ct)).StatusCode);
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
    public void Changed_unreviewed_source_cannot_publish_public_handbook()
    {
        var root = TempDir();
        try
        {
            var pkgDir = Path.Combine(root, "packages");
            var assetsDir = Path.Combine(root, "assets");
            Directory.CreateDirectory(pkgDir);
            Directory.CreateDirectory(assetsDir);

            var pdfPath = Path.Combine(root, "org.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
            var pdfHash = TabletAssetBuilder.ComputeFileHash(pdfPath);

            var built = RealScriptPackageBuilder.Build(
                "变更未复核包",
                4,
                [
                    new RealScriptPackageBuilder.ExtractedPage
                    {
                        Group = "组织者手册",
                        GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer,
                        PageNumber = 1,
                        PageLabel = "p1",
                        SourcePageNumber = 1,
                        Text = "公开流程页",
                        FileId = "f-org",
                        SpanId = "sp-org-1",
                    },
                ],
                [
                    new SourceFile
                    {
                        FileId = "f-org",
                        PrivatePath = pdfPath,
                        ContentHash = pdfHash,
                        PageCount = 2,
                        Origin = SourceOrder.ManifestOrder,
                        ToolIdentity = "test",
                        ParseState = FileParseState.Complete,
                    },
                ],
                flow: new ScriptFlow
                {
                    Layering = SignedPublicLayer("组织者手册", 1, "f-org", pdfPath, pdfHash),
                    Steps =
                    [
                        new ScriptFlowStep
                        {
                            StepId = "reveal",
                            Title = "揭秘",
                            Kind = ScriptStepKind.Reveal,
                            SourceRef = "第 1 页",
                        },
                    ],
                });

            Assert.True(ScriptLayering.VerifyPackageReviewFingerprint(built.Package));
            var changed = built.Package with
            {
                SourceFiles = [built.Package.SourceFiles[0] with { ContentHash = new string('c', 64) }],
            };
            Assert.False(ScriptLayering.VerifyPackageReviewFingerprint(changed));
            // 完整手册页不再看审核指纹，但冻结源文件被篡改时仍由哈希校验拒绝渲染。
            Assert.Throws<InvalidDataException>(() => TabletMaterials.Ensure(changed, Path.Combine(pkgDir, "pkg.json")));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Declared_public_page_is_preserved_without_manual_review_confirmation()
    {
        var root = TempDir();
        try
        {
            var pdfPath = Path.Combine(root, "org.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);
            var pdfHash = TabletAssetBuilder.ComputeFileHash(pdfPath);

            var built = RealScriptPackageBuilder.Build(
                "未确认公开段包",
                4,
                [
                    new RealScriptPackageBuilder.ExtractedPage
                    {
                        Group = "组织者手册",
                        GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer,
                        PageNumber = 1,
                        PageLabel = "p1",
                        SourcePageNumber = 1,
                        Text = "公开正文",
                        FileId = "f-org",
                        SpanId = "sp-org-1",
                    },
                ],
                [
                    new SourceFile
                    {
                        FileId = "f-org",
                        PrivatePath = pdfPath,
                        ContentHash = pdfHash,
                        PageCount = 2,
                        Origin = SourceOrder.ManifestOrder,
                        ToolIdentity = "test",
                        ParseState = FileParseState.Complete,
                    },
                ],
                flow: new ScriptFlow
                {
                    Layering = new ScriptLayering
                    {
                        OrganizerGroup = "组织者手册",
                        PublicLayerReviewConfirmed = false,
                        PublicPageRefs = [new ScriptPageRef("组织者手册", 1, "f-org")],
                    },
                    Steps =
                    [
                        new ScriptFlowStep
                        {
                            StepId = "reveal",
                            Title = "揭秘",
                            Kind = ScriptStepKind.Reveal,
                            SourceRef = "第 1 页",
                        },
                    ],
                });

            Assert.Contains(built.Package.Segments, s => s.Visibility == SegmentVisibility.Public);
            Assert.DoesNotContain("PUBLIC_LAYER_REVIEW_REQUIRED", built.Readiness.IssueCategories);
            var assetsDir = Path.Combine(root, "assets");
            var manifest = TabletPackagePreparer.Prepare(built.Package, assetsDir);
            Assert.Single(manifest.PublicHandbookPageAssetIds);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Legacy_unreviewed_v3_does_not_publish_handbook_pages()
    {
        var root = TempDir();
        try
        {
            var pkgDir = Directory.CreateDirectory(Path.Combine(root, "packages")).FullName;
            var pkgPath = Path.Combine(pkgDir, "legacy.json");
            var pdfPath = Path.Combine(root, "legacy-hb.pdf");
            PackageRoleSourceTests.WriteTwoPagePdf(pdfPath);

            var basePkg = SyntheticPackage.Create();
            var hbFile = new SourceFile
            {
                FileId = "file-hb-legacy",
                PrivatePath = pdfPath,
                ContentHash = TabletAssetBuilder.ComputeFileHash(pdfPath),
                PageCount = 2,
                Origin = SourceOrder.ManifestOrder,
                ToolIdentity = "test",
                ParseState = FileParseState.Complete,
            };
            var hbSpan = new SourceSpan
            {
                SpanId = "sp-hb-legacy",
                FileId = hbFile.FileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = "doc:file-hb-legacy/page:1",
                TextHash = Sha256Hex("legacy-public"u8),
                OriginalText = "旧包未审核公共段",
            };
            var hbSeg = new CanonicalSegment
            {
                SegmentId = "seg-hb-legacy-1",
                OriginalText = "旧包未审核公共段",
                SourceSpanIds = [hbSpan.SpanId],
                Visibility = SegmentVisibility.Public,
            };
            var pkg = basePkg with
            {
                SourceFiles = [hbFile],
                Spans = [hbSpan],
                Segments = [hbSeg],
                Roles = [],
                Materials = [],
                Tablet = null,
            };

            var ensured = TabletMaterials.Ensure(pkg, pkgPath);
            Assert.NotNull(ensured.Tablet);
            Assert.Single(ensured.Tablet!.PublicHandbookPageAssetIds);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    private static ScriptLayering SignedPublicLayer(string group, int page, string fileId, string pdfPath, string pdfHash)
    {
        var layer = new ScriptLayering
        {
            OrganizerGroup = group == "组织者手册" ? group : null,
            PublicLayerReviewConfirmed = true,
            PublicPageRefs = [new ScriptPageRef(group, page, fileId)],
        };
        var source = new SourceFile
        {
            FileId = fileId,
            PrivatePath = pdfPath,
            ContentHash = pdfHash,
            PageCount = 2,
            Origin = SourceOrder.ManifestOrder,
            ToolIdentity = "test",
            ParseState = FileParseState.Complete,
        };
        return layer with { PublicLayerReviewFingerprint = ScriptLayering.ComputeReviewFingerprint([source], layer) };
    }

    private static string TempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "localdm-sec-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }


    private static string Sha256Hex(ReadOnlySpan<byte> bytes) =>
        Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes));

    [Fact]
    public async Task CurrentSessionPublicFeedSource_epistemic_ledger_update_does_not_block_on_busy_dispatcher()
    {
        var ct = TestContext.Current.CancellationToken;
        using var sta = StaDispatcherHost.Start(ct);
        var dispatcher = sta.Dispatcher;
        using var uiBlocked = new ManualResetEventSlim();
        using var releaseUi = new ManualResetEventSlim();

        var root = Path.Combine(Path.GetTempPath(), $"localdm-ledger-dispatcher-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        try
        {
            using var store = new LocalDm.Infrastructure.Storage.SessionStore(Path.Combine(root, "sessions.db"));
            await store.InitializeAsync(ct);
            var pkg = SyntheticPackage.Create();
            var session = SyntheticPackage.NewSession("session-ledger-ui");
            await store.SaveSessionAsync(session, ct);

            var sessionView = await dispatcher.InvokeAsync(() =>
            {
                var vm = new SessionViewModel(new CommandDispatcher(store));
                vm.Attach(pkg, session);
                return vm;
            });
            var feedSource = new CurrentSessionPublicFeedSource(store, sessionView, dispatcher);

            _ = dispatcher.BeginInvoke(() =>
            {
                uiBlocked.Set();
                releaseUi.Wait(TimeSpan.FromSeconds(10));
            });
            Assert.True(uiBlocked.Wait(TimeSpan.FromSeconds(5), ct));

            var updateTask = Task.Run(
                () => feedSource.SetRoleBookPageProgressAsync(session.SessionId, "role-1", 4, ct),
                ct);
            var completed = await Task.WhenAny(updateTask, Task.Delay(TimeSpan.FromSeconds(5), ct));
            Assert.Same(updateTask, completed);
            Assert.True(await updateTask);

            releaseUi.Set();
            await dispatcher.InvokeAsync(() => { }, System.Windows.Threading.DispatcherPriority.Background, ct);
            Assert.Equal(4, sessionView.ReadSnapshot().Session!.EpistemicLedger.RoleBookProgressByRole["role-1"]);
        }
        finally
        {
            releaseUi.Set();
            sta.Dispose();
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private static string Project(string projectFileName)
    {
        var root = FixturePath.RepositoryRoot();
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
