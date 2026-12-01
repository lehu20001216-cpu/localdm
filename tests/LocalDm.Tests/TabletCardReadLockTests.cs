using System.IO;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>读卡图（读盘+校验哈希）期间，心跳要用的全局状态不能被挡住：否则多台平板一起拉图时心跳超时、平板显示断开。</summary>
public sealed class TabletCardReadLockTests
{
    [Fact]
    public async Task Slow_admin_persistence_does_not_block_claims_and_newer_revocation_wins()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = Path.Combine(Path.GetTempPath(), "localdm-admin-io-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var writes = 0;
        var storePath = Path.Combine(root, "grants.json");
        var state = new TabletSpikeState(new BlockingCardContent(), storePath, (path, json) =>
        {
            if (Interlocked.Increment(ref writes) == 1)
            {
                entered.TrySetResult();
                release.Task.WaitAsync(TimeSpan.FromSeconds(10)).GetAwaiter().GetResult();
            }
            File.WriteAllText(path, json);
        });
        try
        {
            Assert.True(state.AuthenticateDevice("cookie", null));
            Assert.True(state.TryClaim("cookie", "role-1"));
            var granting = Task.Run(() => state.SetRoleAdmin("role-1", true), ct);
            await entered.Task.WaitAsync(ct);
            var heartbeat = Task.Run(() =>
            {
                Assert.True(state.IsAdmin("cookie"));
                state.Release("cookie");
                Assert.True(state.TryClaim("new-cookie", "role-1"));
                return state.ClaimedRoles;
            }, ct);
            var revoking = Task.Run(state.ClearAdmins, ct);
            try
            {
                Assert.Single(await heartbeat.WaitAsync(TimeSpan.FromSeconds(2), ct));
            }
            finally { release.TrySetResult(); }
            Assert.True(await granting);
            Assert.True(await revoking);
            var reopened = new TabletSpikeState(new BlockingCardContent(), storePath);
            Assert.Equal(0, reopened.AdminCount);
        }
        finally
        {
            release.TrySetResult();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Slow_card_read_does_not_block_heartbeat_state()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new BlockingCardContent();
        var state = new TabletSpikeState(content);

        var read = Task.Run(() => state.TryGetCardImage("app-device0000000001", "card-1", TabletCardSide.Front, out _, out _, out _), ct);
        Assert.True(content.Entered.Wait(TimeSpan.FromSeconds(5), ct), "读卡没有开始");

        // 读卡还卡在磁盘上时，心跳路径照样能立刻拿到状态。
        var heartbeat = Task.Run(() => state.ClaimedRoles, ct);
        var finished = await Task.WhenAny(heartbeat, Task.Delay(TimeSpan.FromSeconds(2), ct));

        content.Release.Set();
        Assert.Same(heartbeat, finished);
        Assert.True(await read);
    }

    [Fact]
    public async Task Direct_session_feed_and_ui_source_do_not_block_when_wpf_dispatcher_is_frozen()
    {
        var ct = TestContext.Current.CancellationToken;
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
        ready.Wait(ct);

        var root = Path.Combine(Path.GetTempPath(), "localdm-dispatcher-freeze-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var uiBlocked = new ManualResetEventSlim();
        var releaseUi = new ManualResetEventSlim();
        try
        {
            using var store = new SessionStore(Path.Combine(root, "sessions"));
            var pkg = SyntheticPackage.Create();
            var session = SyntheticPackage.NewSession("session-freeze");
            var sessionView = await dispatcher!.InvokeAsync(() =>
            {
                var vm = new SessionViewModel(new CommandDispatcher(store));
                vm.Attach(pkg, session);
                return vm;
            });

            var feedSource = new CurrentSessionPublicFeedSource(store, sessionView, dispatcher);
            var uiSource = new CurrentSessionTabletUiSource(feedSource, sessionView, dispatcher);

            // 把 WPF UI 线程彻底卡住，模拟桌面主窗口弹窗或同步重活。
            _ = dispatcher.BeginInvoke(() =>
            {
                uiBlocked.Set();
                releaseUi.Wait(TimeSpan.FromSeconds(10));
            });
            Assert.True(uiBlocked.Wait(TimeSpan.FromSeconds(5), ct));

            var reads = Task.Run(async () =>
            {
                var snap = await feedSource.ReadAsync(0, ct);
                var sid = await feedSource.InvokeWithCurrentSessionAsync(id => id, ct);
                var live = await feedSource.InvokeWithLiveSessionAsync((id, unlocked) => (id, unlocked), ct);
                var proj = await uiSource.ReadAsync(0, hostBusy: false, hostSpeaking: false, ct);
                return (snap, sid, live, proj);
            }, ct);

            var done = await Task.WhenAny(reads, Task.Delay(TimeSpan.FromSeconds(2), ct));
            Assert.Same(reads, done);
            var (snap, sid, live, proj) = await reads;
            Assert.Equal("session-freeze", snap.SessionId);
            Assert.Equal("session-freeze", sid);
            Assert.Equal("session-freeze", live.id);
            Assert.NotNull(proj);
            Assert.Equal("session-freeze", proj!.SessionId);
        }
        finally
        {
            releaseUi.Set();
            dispatcher!.InvokeShutdown();
            uiThread.Join(TimeSpan.FromSeconds(5));
            try { Directory.Delete(root, recursive: true); } catch (IOException) { }
        }
    }

    private sealed class BlockingCardContent : ITabletContent
    {
        public ManualResetEventSlim Entered { get; } = new();
        public ManualResetEventSlim Release { get; } = new();

        public string StoryTitle => "读卡锁测试";

        public IReadOnlyList<TabletRole> Roles { get; } = [new("role-1", "甲")];

        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new() { CardId = "card-1", DisplayName = "卡", Label = "卡", GroupName = "组", SourceOrder = 1, IsAvailable = true },
        ];

        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>();

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            Entered.Set();
            Release.Wait(TimeSpan.FromSeconds(10));
            bytes = [1];
            contentType = "image/png";
            failure = default;
            return true;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
    }
}
