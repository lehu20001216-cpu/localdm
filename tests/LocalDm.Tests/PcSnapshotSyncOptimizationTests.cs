using System.Diagnostics;
using System.IO;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class PcSnapshotSyncOptimizationTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-snap-opt-" + Guid.NewGuid().ToString("N"));

    public PcSnapshotSyncOptimizationTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    [Fact]
    public void Idle_active_session_emits_zero_snapshots_over_60_second_window()
    {
        var time = new ManualTimeProvider(new DateTimeOffset(2026, 12, 16, 10, 0, 0, TimeSpan.Zero));
        var emitted = new List<string>();
        var activeSince = time.GetUtcNow().UtcDateTime.ToString("O");

        PcShellSnapshot MakeActiveSnapshot() => new(
            "host",
            new PcSessionState(
                HasSession: true,
                SessionId: "s-idle",
                Revision: 2,
                State: nameof(SessionState.Playing),
                Label: "1:00",
                Title: "静默局",
                PhaseTitle: "第一幕",
                Guidance: "",
                Status: "",
                StatusIsSuccess: true,
                Phases: [new PcPhaseRow(1, "第一幕", true, false, "")],
                Conditions: [],
                PendingMaterials: [],
                ReleasedMaterials: [],
                RevealedText: null,
                RestartWarning: null,
                Actions: [],
                PhaseElapsedSeconds: 0,
                SessionElapsedBaseSeconds: 60,
                SessionClockRunning: true,
                SessionActiveSinceUtc: activeSince,
                PhaseClockBaseElapsedSeconds: 60),
            new PcHostState(false, false, false, true, false, false, "", "", "", "0%", null, [], []),
            new PcSetupState("claude/sonnet", "v1", true, false, 1.0, 32768, false, false, "", [], []),
            null,
            null);

        using var coalescer = new PcSnapshotCoalescer(
            captureSnapshot: MakeActiveSnapshot,
            epochProvider: () => Guid.Parse("11111111-1111-4111-8111-111111111111"),
            canEmit: () => true,
            emitEnvelope: json => emitted.Add(json),
            dispatchToUi: action => action(),
            coalesceWindow: TimeSpan.FromMilliseconds(32),
            timeProvider: time,
            offloadSerialization: false);

        // Initial snapshot emitted once on navigation/session attach
        coalescer.PublishNow(force: true);
        Assert.Single(emitted);

        // Advance 60 seconds with zero user, speech, or tablet activity
        for (var i = 0; i < 120; i++)
        {
            time.Advance(TimeSpan.FromMilliseconds(500));
        }

        Assert.Single(emitted);
        Assert.Equal(1, coalescer.PublishedCount);
    }

    [Fact]
    public async Task Snapshot_produces_byte_identical_utf8_json_and_caches_mineru_tokens_and_presets()
    {
        var ct = TestContext.Current.CancellationToken;
        var pkg = SyntheticPackage.Create();
        using var store = new SessionStore(Path.Combine(_root, "snap-cache.db"));
        await store.InitializeAsync(ct);
        var settingsStore = new SettingsStore(Path.Combine(_root, "settings.json"), Path.Combine(_root, "secrets"));
        await settingsStore.SaveAsync(ToolSettings.Default with { ModelId = "claude/sonnet", MineruExecutable = @"C:\tools\mineru.exe" }, ct);

        var session = GameEngine.Apply(
            SyntheticPackage.NewSession() with
            {
                PackageId = pkg.PackageId,
                PackageVersion = pkg.Version,
                ManifestHash = pkg.ManifestHash,
                CurrentPhaseId = pkg.Phases[0].PhaseId,
            },
            pkg,
            SyntheticPackage.Command(GameCommandType.Start, 0, "op-start-cache"));
        await store.SaveSessionAsync(session, ct);

        var dispatcher = new CommandDispatcher(store);
        var director = new HostDirector(new StubGateway(), new SilentTts());
        using var host = new HostViewModel(
            director,
            () => settingsStore.Load(),
            new HostIntentRouter(),
            dispatcher,
            store,
            new SilentTts());
        host.Session.Attach(pkg, session);

        var setup = new SetupViewModel(settingsStore, new StubGateway(), new SilentTts(), director);
        var shell = new ShellViewModel(new LibraryViewModel(Path.Combine(_root, "pkgs")), setup, host);

        var probeCalls = 0;
        var router = new PcShellCommandRouter(shell, mineruAvailabilityProbe: _ =>
        {
            probeCalls++;
            return true;
        });

        var wireJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var first = router.Snapshot();
        var firstBytes = JsonSerializer.SerializeToUtf8Bytes(first, wireJson);
        Assert.Equal(1, probeCalls);
        Assert.Equal(true, first.Session.SessionClockRunning);
        Assert.NotNull(first.Session.SessionActiveSinceUtc);
        Assert.Equal(0, first.Session.SessionElapsedBaseSeconds);
        Assert.Equal(0, first.Session.PhaseClockBaseElapsedSeconds);

        var hashesAfterFirst = PcShellCommandRouter.CardTokenHashComputeCount;
        for (var i = 0; i < 5; i++)
        {
            var repeated = router.Snapshot();
            var repeatedBytes = JsonSerializer.SerializeToUtf8Bytes(repeated, wireJson);
            Assert.True(firstBytes.AsSpan().SequenceEqual(repeatedBytes), "Unchanged active session snapshot must be byte-identical.");
            Assert.Same(first.Setup.Presets, repeated.Setup.Presets);
        }

        Assert.Equal(1, probeCalls);
        Assert.Equal(hashesAfterFirst, PcShellCommandRouter.CardTokenHashComputeCount);

        // Changing configured MinerU executable invalidates availability cache
        setup.MineruExecutable = @"C:\tools\mineru-v2.exe";
        _ = router.Snapshot();
        Assert.Equal(2, probeCalls);

        // Explicit invalidation (as diagnostics does) forces re-probe even with same path
        router.InvalidateMineruAvailabilityCache();
        _ = router.Snapshot();
        Assert.Equal(3, probeCalls);
    }

    [Fact]
    public void PublishedMaterialImages_runs_in_linear_time_and_avoids_repeated_sha256_hashing()
    {
        const int count = 2000;
        var prefix = "bench-" + Guid.NewGuid().ToString("N") + "-";
        var cards = new List<PrivateClueOption>(count + 2)
        {
            new(prefix + "card-a", "卡 A", prefix + "shared-key", null),
            new(prefix + "shared-key", "卡 B", prefix + "other-group", null),
        };
        var released = new List<string>(count + 2) { prefix + "shared-key", " " };
        for (var i = 0; i < count; i++)
        {
            var id = $"{prefix}c-{i}";
            var group = $"{prefix}g-{i}";
            cards.Add(new PrivateClueOption(id, $"卡 {i}", group, null));
            released.Add(i % 2 == 0 ? group : id);
        }

        // First call populates CardToken cache and verifies GroupName precedence over CardId
        var first = PcShellCommandRouter.PublishedMaterialImages(released, cards);
        Assert.NotNull(first);
        Assert.Equal(count + 1, first!.Count);
        Assert.Equal("/public-card-image/" + PcShellCommandRouter.CardToken(prefix + "card-a"), first[0].ImageUrl);

        // Second call should perform 0 SHA-256 computations and complete in linear time
        var hashCountBefore = PcShellCommandRouter.CardTokenHashComputeCount;
        var sw = Stopwatch.StartNew();
        var second = PcShellCommandRouter.PublishedMaterialImages(released, cards);
        sw.Stop();

        Assert.NotNull(second);
        Assert.Equal(first.Count, second!.Count);
        Assert.Equal(hashCountBefore, PcShellCommandRouter.CardTokenHashComputeCount);
        Assert.True(sw.ElapsedMilliseconds < 500, $"Expected linear-time lookup (<500ms), took {sw.ElapsedMilliseconds}ms.");
    }

    [Fact]
    public async Task PcShellSubscription_forwards_message_streaming_collections_and_router_state_without_polling()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "sub.db"));
        await store.InitializeAsync(ct);
        var settingsStore = new SettingsStore(Path.Combine(_root, "sub-settings.json"), Path.Combine(_root, "sub-secrets"));
        await settingsStore.SaveAsync(ToolSettings.Default with { ModelId = "claude/sonnet" }, ct);

        var dispatcher = new CommandDispatcher(store);
        var director = new HostDirector(new StubGateway(), new SilentTts());
        using var host = new HostViewModel(director, () => settingsStore.Load(), new HostIntentRouter(), dispatcher, store, new SilentTts());
        var setup = new SetupViewModel(settingsStore, new StubGateway(), new SilentTts(), director);
        var shell = new ShellViewModel(new LibraryViewModel(Path.Combine(_root, "sub-pkgs")), setup, host);
        var router = new PcShellCommandRouter(shell);

        var notified = new List<string?>();
        using var subscription = new PcShellSubscription(shell, router, prop => notified.Add(prop));

        var message = new ChatMessage(ChatAuthor.Host, "初始");
        host.Messages.Add(message);
        message.UpdateStreamingText("流式追加");
        host.Session.ReleasedMaterials.Add("线索一");
        setup.AvailableMicrophones.Add("USB Mic");

        Assert.Contains("Messages", notified);
        Assert.Contains("MessageText", notified);
        Assert.Contains(nameof(SessionViewModel.ReleasedMaterials), notified);
        Assert.Contains(nameof(SetupViewModel.AvailableMicrophones), notified);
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
        private readonly List<ManualTimer> _timers = [];
        public override DateTimeOffset GetUtcNow() => _now;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new ManualTimer(this, callback, state);
            timer.Change(dueTime, period);
            lock (_timers) _timers.Add(timer);
            return timer;
        }
        public void Advance(TimeSpan delta)
        {
            _now += delta;
            List<ManualTimer> due;
            lock (_timers)
            {
                due = _timers.Where(t => t.DueAt is { } d && d <= _now).ToList();
            }
            foreach (var timer in due)
            {
                timer.Fire(_now);
            }
        }
        private sealed class ManualTimer(ManualTimeProvider owner, TimerCallback callback, object? state) : ITimer
        {
            public DateTimeOffset? DueAt { get; private set; }
            private TimeSpan _period = Timeout.InfiniteTimeSpan;
            private bool _disposed;
            public bool Change(TimeSpan dueTime, TimeSpan period)
            {
                if (_disposed) return false;
                DueAt = dueTime == Timeout.InfiniteTimeSpan ? null : owner._now + dueTime;
                _period = period;
                return true;
            }
            public void Fire(DateTimeOffset now)
            {
                if (_disposed) return;
                DueAt = _period == Timeout.InfiniteTimeSpan ? null : now + _period;
                callback(state);
            }
            public void Dispose() { _disposed = true; DueAt = null; }
            public ValueTask DisposeAsync() { Dispose(); return ValueTask.CompletedTask; }
        }
    }
}
