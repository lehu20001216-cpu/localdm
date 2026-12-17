using System.IO;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class PcPassiveSyncRouterTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-passive-sync-router-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true); } catch { }
    }

    [Fact]
    public async Task Router_locks_library_open_and_projects_syncState_when_tablet_server_running()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        await context.Settings.SaveAsync(ToolSettings.Default with { ModelId = "test-model", AutoRead = false }, ct);

        var gateway = new StubGateway();
        var tts = new StubTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var setup = new SetupViewModel(context.Settings, gateway, tts, new HostDirector(gateway, tts));
        var library = new LibraryViewModel(Path.Combine(_root, "packages"));
        await using var tablet = new TabletJoinViewModel(new StubFeedSource(), contentRoot: _root);
        library.Tablet = tablet;
        setup.Tablet = tablet;

        var shell = new ShellViewModel(library, setup, host);
        var router = new PcShellCommandRouter(shell);

        // Before tablet server starts, PC is in pc-local mode.
        var beforeStart = router.Snapshot();
        Assert.NotNull(beforeStart.Tablet);
        Assert.Equal("pc-local", beforeStart.Tablet!.StoryControlMode);
        Assert.Null(beforeStart.Tablet.SyncState);

        // Once tablet server starts, PC enters tablet-primary passive mode and rejects library.open.
        await tablet.StartAsync();
        Assert.True(tablet.IsRunning);
        Assert.True(library.IsTabletPrimaryControlLocked);
        Assert.False(library.CanOpen);
        Assert.False(library.OpenCommand.CanExecute(null));

        var runningSnapshot = router.Snapshot();
        Assert.NotNull(runningSnapshot.Tablet);
        Assert.Equal("tablet-primary", runningSnapshot.Tablet!.StoryControlMode);
        Assert.Equal("waiting-tablet", runningSnapshot.Tablet.SyncState);

        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        var openAccepted = guard.TryAccept(
            PcIpcGuard.DocumentUri,
            PcIpcGuard.DocumentUri,
            runningSnapshot.Session.Revision,
            JsonSerializer.Serialize(new
            {
                version = 1,
                requestId = Guid.NewGuid(),
                epoch,
                revision = runningSnapshot.Session.Revision,
                command = "library.open",
                payload = new { packageId = "pkg-1", packageVersion = "1.0", identity = "id-1" },
            }),
            out var openCmd,
            out var openError);
        Assert.True(openAccepted, openError);
        Assert.Null(router.Dispatch(openCmd!));
    }

    [Fact]
    public async Task TabletAdministrationBridge_ReconcileAsync_restores_non_initial_phase_on_empty_and_same_package()
    {
        var ct = TestContext.Current.CancellationToken;
        Directory.CreateDirectory(_root);
        var context = await SessionContext.OpenAsync(_root, ct);
        var store = (SessionStore)context.Store;
        await context.Settings.SaveAsync(ToolSettings.Default with { ModelId = "test-model", AutoRead = false }, ct);

        var pkgDir = Path.Combine(_root, "packages");
        Directory.CreateDirectory(pkgDir);
        var pkg = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-phase-test",
            Version = "1.0.0",
            Title = "阶段对齐测试剧本",
            PlayerCount = 4,
            ManifestHash = new string('p', 64),
            Roles =
            [
                new RoleIndex { RoleId = "r1", PrivateMaterialRef = "r1", SourceSpanIds = [] },
                new RoleIndex { RoleId = "r2", PrivateMaterialRef = "r2", SourceSpanIds = [] },
            ],
            SourceFiles = [],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "phase-1",
                    Title = "第一幕",
                    PublicSegmentIds = [],
                    Conditions = [],
                    AllowedActions = [PublicAction.Advance],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                },
                new ScriptPhase
                {
                    PhaseId = "phase-2",
                    Title = "第二幕",
                    PublicSegmentIds = [],
                    Conditions = [],
                    AllowedActions = [PublicAction.Advance],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                },
                new ScriptPhase
                {
                    PhaseId = "phase-3",
                    Title = "第三幕",
                    PublicSegmentIds = [],
                    Conditions = [],
                    AllowedActions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                },
            ],
            Materials = [],
            Spans = [],
            Segments = [],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = string.Empty, IsConfirmedByHuman = true },
            Validation = PackageValidationState.Ready,
        };
        var pkgPath = Path.Combine(pkgDir, "pkg-phase-test.json");
        await File.WriteAllTextAsync(pkgPath, JsonSerializer.Serialize(pkg), ct);

        var library = new LibraryViewModel(pkgDir);
        await library.LoadAsync(ct);
        Assert.Single(library.Packages);

        var gateway = new StubGateway();
        var tts = new StubTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);

        var bridge = new TabletAdministrationBridge(
            library,
            host.Session,
            System.Windows.Threading.Dispatcher.CurrentDispatcher,
            package => host.LoadPackageAsync(package),
            package => host.RestartPackageAsync(package));

        // 1. PC is empty -> ReconcileAsync opens package AND advances session to non-initial phase-2.
        var fromEmpty = await bridge.ReconcileAsync(
            new LocalDm.Tablet.TabletReconcileRequest(pkg.PackageId, null, null, "phase-2", "Ready", "op-phase-1"),
            () => true,
            ct);
        Assert.True(fromEmpty.Ok);
        Assert.Equal("RECONCILED", fromEmpty.Code);
        Assert.Equal(pkg.PackageId, fromEmpty.PackageId);
        Assert.Equal("phase-2", fromEmpty.PhaseId);
        Assert.Equal("phase-2", host.Session.Projection?.CurrentPhase.PhaseId);

        // 2. Same package and same phase -> returns ALREADY_ALIGNED.
        var aligned = await bridge.ReconcileAsync(
            new LocalDm.Tablet.TabletReconcileRequest(pkg.PackageId, null, null, "phase-2", "Ready", "op-phase-2"),
            () => true,
            ct);
        Assert.True(aligned.Ok);
        Assert.Equal("ALREADY_ALIGNED", aligned.Code);
        Assert.Equal("phase-2", aligned.PhaseId);

        // 3. Same package but tablet is on phase-3 -> advances PC to phase-3 and returns RECONCILED.
        var forward = await bridge.ReconcileAsync(
            new LocalDm.Tablet.TabletReconcileRequest(pkg.PackageId, null, null, "phase-3", "Ready", "op-phase-3"),
            () => true,
            ct);
        Assert.True(forward.Ok);
        Assert.Equal("RECONCILED", forward.Code);
        Assert.Equal("phase-3", forward.PhaseId);
        Assert.Equal("phase-3", host.Session.Projection?.CurrentPhase.PhaseId);

        // 4. Same package but tablet is on phase-1 -> reverts PC to phase-1 and returns RECONCILED.
        var backward = await bridge.ReconcileAsync(
            new LocalDm.Tablet.TabletReconcileRequest(pkg.PackageId, null, null, "phase-1", "Ready", "op-phase-4"),
            () => true,
            ct);
        Assert.True(backward.Ok);
        Assert.Equal("RECONCILED", backward.Code);
        Assert.Equal("phase-1", backward.PhaseId);
        Assert.Equal("phase-1", host.Session.Projection?.CurrentPhase.PhaseId);
    }

    private sealed class StubFeedSource : IPublicFeedSource
    {
        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot { SessionId = "", Messages = [], NextSequence = 0 });
    }

    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            yield return new MagpieStreamChunk("ok");
            await Task.CompletedTask;
        }
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
