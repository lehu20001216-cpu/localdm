using System.ComponentModel;
using System.IO;
using System.Text.Json;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class SyncConvergenceAndHostRaceTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-sync-race-" + Guid.NewGuid().ToString("N"));

    public SyncConvergenceAndHostRaceTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    [Fact]
    public void PcSnapshotCoalescer_RefreshRevision_returns_last_emitted_revision_while_dirty_and_PcIpcGuard_accepts_click()
    {
        var epoch = Guid.Parse("22222222-2222-4222-8222-222222222222");
        var connectedCount = 1;
        var emitted = new List<string>();
        var time = new ManualTimeProvider(new DateTimeOffset(2026, 12, 17, 10, 0, 0, TimeSpan.Zero));

        PcShellSnapshot Capture() => new(
            "host",
            new PcSessionState(
                HasSession: true,
                SessionId: "s-race",
                Revision: 1,
                State: nameof(SessionState.Playing),
                Label: "0:10",
                Title: "同步测试",
                PhaseTitle: "第一幕",
                Guidance: "",
                Status: $"joined={connectedCount}",
                StatusIsSuccess: true,
                Phases: [new PcPhaseRow(1, "第一幕", true, false, "")],
                Conditions: [],
                PendingMaterials: [],
                ReleasedMaterials: [],
                RevealedText: null,
                RestartWarning: null,
                Actions: [],
                PhaseElapsedSeconds: 0),
            new PcHostState(false, false, false, true, false, false, "", "", "", "0%", null, [], []),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 32768, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: Capture,
            epochProvider: () => epoch,
            canEmit: () => true,
            emitEnvelope: json => emitted.Add(json),
            dispatchToUi: action => action(),
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: false);

        // Emit initial snapshot (revision 1).
        coalescer.PublishNow(force: true);
        Assert.Single(emitted);
        Assert.Equal(1, coalescer.LastEmittedRevision);
        Assert.Equal(1, coalescer.SnapshotRevision);
        Assert.False(coalescer.IsDirty);

        // Throttled telemetry mutates state and marks coalescer dirty without emitting yet.
        connectedCount = 2;
        coalescer.NotifyChange("ConnectedDevices");
        Assert.True(coalescer.IsDirty);
        Assert.Single(emitted);

        // RefreshRevision before emission must return LastEmittedRevision without bumping SnapshotRevision or clearing dirty.
        var rev = coalescer.RefreshRevision();
        Assert.Equal(coalescer.LastEmittedRevision, rev);
        Assert.Equal(coalescer.LastEmittedRevision, coalescer.SnapshotRevision);
        Assert.True(coalescer.IsDirty);

        // Incoming WebView2 click carrying LastEmittedRevision must be accepted by PcIpcGuard.TryAccept.
        var guard = new PcIpcGuard(epoch);
        var envelope = JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = coalescer.LastEmittedRevision,
            command = "host.stop",
            payload = new { },
        });
        var accepted = guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev, envelope, out var request, out var error);
        Assert.True(accepted, $"Expected click carrying LastEmittedRevision to succeed, got error: {error}");
        Assert.NotNull(request);
        Assert.Equal(PcCommand.HostStop, request!.Command);
    }

    [Fact]
    public async Task RefreshIfActivePackageAsync_updates_synopsis_and_role_intros_without_wiping_live_tablet_state()
    {
        var pkgPath = Path.Combine(_root, "intro-test.localdm.json");
        var initial = PublicIntroService.ConfirmSynopsis(SyntheticPackage.Create(), "初始公开简介");
        var firstRoleId = initial.Roles[0].RoleId;
        var secondRoleId = initial.Roles.Count > 1 ? initial.Roles[1].RoleId : firstRoleId;
        initial = PublicIntroService.ConfirmRoleIntroduction(initial, firstRoleId, "初始角色介绍", clearImage: false);
        PublicIntroService.SavePackageAndSyncSidecar(initial, pkgPath);

        await using var tablet = new TabletJoinViewModel(
            new EmptyPublicFeedSource(),
            contentRoot: _root,
            grantStorePath: Path.Combine(_root, "grants.json"),
            dispatchToUi: action => action());

        await tablet.StartAsync();
        await tablet.SetPackageAsync(initial, pkgPath);

        var state = tablet.CurrentSeatState;
        Assert.NotNull(state);

        Assert.True(state!.AuthenticateDevice("dev-a", null));
        Assert.True(state.AuthenticateDevice("dev-b", null));
        state.JoinCurrentSession("dev-b", "s-intro");
        Assert.True(state.TryClaim("dev-a", firstRoleId));
        Assert.True(state.SetSessionStarted("s-intro", true, "s-intro"));
        Assert.True(state.OpenPage("dev-a", 1));
        state.Session("dev-a").ReadingOffset = 64;
        if (!string.Equals(secondRoleId, firstRoleId, StringComparison.Ordinal))
        {
            Assert.Equal(200, state.NotifySeatHold("dev-b", "s-intro", secondRoleId, active: true, "holdtok002"));
        }

        var updated = PublicIntroService.ConfirmSynopsis(initial, "确认后的公开简介");
        updated = PublicIntroService.ConfirmRoleIntroduction(updated, firstRoleId, "确认后的角色介绍", clearImage: false);
        PublicIntroService.SavePackageAndSyncSidecar(updated, pkgPath);

        await tablet.RefreshIfActivePackageAsync(updated, pkgPath);

        Assert.Equal("确认后的公开简介", tablet.TabletContent.PublicSynopsis);
        Assert.Equal("确认后的角色介绍", tablet.TabletContent.Roles.Single(r => r.RoleId == firstRoleId).PublicDescription);
        Assert.Contains(firstRoleId, state.ClaimedRoles);
        if (!string.Equals(secondRoleId, firstRoleId, StringComparison.Ordinal))
        {
            Assert.Contains(secondRoleId, state.HeldSeats);
        }
        Assert.Equal(1, state.Session("dev-a").OpenedPages);
        Assert.Equal(64, state.Session("dev-a").ReadingOffset);
    }

    [Fact]
    public async Task RefreshJoined_marshals_background_events_onto_ui_dispatcher_and_survives_concurrent_stop_and_dispose()
    {
        var ct = TestContext.Current.CancellationToken;
        var dispatched = new Queue<Action>();
        var dispatchGate = new object();
        var dispatchedCount = 0;

        void EnqueueUi(Action action)
        {
            lock (dispatchGate)
            {
                dispatched.Enqueue(action);
                dispatchedCount++;
            }
        }

        void DrainUi()
        {
            while (true)
            {
                Action? next;
                lock (dispatchGate)
                {
                    if (dispatched.Count == 0) return;
                    next = dispatched.Dequeue();
                }

                next();
            }
        }

        await using var tablet = new TabletJoinViewModel(
            new EmptyPublicFeedSource(),
            contentRoot: _root,
            grantStorePath: Path.Combine(_root, "marshal-grants.json"),
            dispatchToUi: EnqueueUi);

        await tablet.StartAsync();
        DrainUi();

        var clearAdminsCanExecuteEvents = 0;
        var connectedDevicesChangedThreads = new List<int>();
        var uiThreadId = Environment.CurrentManagedThreadId;
        tablet.ClearAdminsCommand.CanExecuteChanged += (_, _) =>
        {
            Assert.Equal(uiThreadId, Environment.CurrentManagedThreadId);
            clearAdminsCanExecuteEvents++;
        };
        tablet.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(TabletJoinViewModel.ConnectedDevices))
            {
                connectedDevicesChangedThreads.Add(Environment.CurrentManagedThreadId);
            }
        };

        var state = tablet.CurrentSeatState!;
        var bgThreadId = -1;
        await Task.Run(() =>
        {
            bgThreadId = Environment.CurrentManagedThreadId;
            state.AuthenticateDevice("dev-bg", "平板1");
            state.SetDeviceAdmin("dev-bg", true);
            TabletSessions.RaiseChanged();
        }, ct);

        Assert.NotEqual(uiThreadId, bgThreadId);
        // Before draining the UI dispatcher, no PropertyChanged or CanExecuteChanged should have fired on the background thread.
        Assert.Empty(connectedDevicesChangedThreads);
        Assert.Equal(0, clearAdminsCanExecuteEvents);
        Assert.True(dispatchedCount > 0);

        // Draining executes all mutations, ClearAdminsCommand.RaiseCanExecuteChanged, and PropertyChanged on the UI thread.
        DrainUi();
        Assert.NotEmpty(connectedDevicesChangedThreads);
        Assert.All(connectedDevicesChangedThreads, tid => Assert.Equal(uiThreadId, tid));
        Assert.True(clearAdminsCanExecuteEvents > 0);
        Assert.Equal(1, tablet.AdminCount);

        // Queue another background RefreshJoined, then StopAsync concurrently before draining — must not throw ObjectDisposedException.
        await Task.Run(() => TabletSessions.RaiseChanged(), ct);
        await tablet.StopAsync();
        var stopEx = Record.Exception(DrainUi);
        Assert.Null(stopEx);

        // Queue another RefreshJoined and DisposeAsync concurrently — must not throw.
        await tablet.StartAsync();
        DrainUi();
        await Task.Run(() => TabletSessions.RaiseChanged(), ct);
        await tablet.DisposeAsync();
        var disposeEx = Record.Exception(DrainUi);
        Assert.Null(disposeEx);
    }

    [Fact]
    public async Task HostViewModel_and_SetupViewModel_raise_notifications_for_CanReplay_SpeechSpeed_and_SettingsSaved()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "sse-notify.db"));
        await store.InitializeAsync(ct);
        var settingsStore = new SettingsStore(Path.Combine(_root, "sse-settings.json"), Path.Combine(_root, "sse-secrets"));
        await settingsStore.SaveAsync(ToolSettings.Default with { ModelId = "claude/sonnet" }, ct);

        var dispatcher = new CommandDispatcher(store);
        var director = new HostDirector(new StubGateway(), new SilentTts());
        using var host = new HostViewModel(director, () => settingsStore.Load(), new HostIntentRouter(), dispatcher, store, new SilentTts());
        var setup = new SetupViewModel(settingsStore, new StubGateway(), new SilentTts(), director);

        var hostNotified = new List<string?>();
        host.PropertyChanged += (_, e) => hostNotified.Add(e.PropertyName);

        var setupNotified = new List<string?>();
        var settingsSavedCount = 0;
        setup.PropertyChanged += (_, e) => setupNotified.Add(e.PropertyName);
        setup.SettingsSaved += (_, _) => settingsSavedCount++;

        // Adding a replayable host message transitions HostViewModel.CanReplay from false -> true and raises PropertyChanged.
        Assert.False(host.CanReplay);
        var msg = new ChatMessage(ChatAuthor.Host, "开场白")
        {
            ReplayCommand = new RelayCommand(() => Task.CompletedTask),
        };
        msg.SetSpeech(ChatSpeechState.Spoken, "已播报");
        host.Messages.Add(msg);

        Assert.True(host.CanReplay);
        Assert.Contains(nameof(HostViewModel.CanReplay), hostNotified);

        // Changing SpeechSpeed raises SettingsSaved and PropertyChanged(nameof(SetupViewModel.SpeechSpeed)).
        Assert.True(setup.SetSpeechSpeed(1.25f));
        Assert.Equal(1.25f, setup.SpeechSpeed);
        Assert.True(settingsSavedCount >= 1);
        Assert.Contains(nameof(SetupViewModel.SpeechSpeed), setupNotified);

        // TabletSpeechBridge reflects the live SpeechSpeed provider.
        var bridge = new TabletSpeechBridge(host, Dispatcher.CurrentDispatcher, () => setup.SpeechSpeed);
        Assert.Equal(1.25f, bridge.SpeechSpeed);
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>([]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new() { Name = "zh-CN-Test", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class ManualTimeProvider(DateTimeOffset start) : TimeProvider
    {
        private DateTimeOffset _now = start;
        public override DateTimeOffset GetUtcNow() => _now;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period) =>
            new NoopTimer();

        private sealed class NoopTimer : ITimer
        {
            public bool Change(TimeSpan dueTime, TimeSpan period) => true;
            public void Dispose() { }
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;
        }
    }
}
