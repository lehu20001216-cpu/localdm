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
        Assert.Equal("waiting-tablet", beforeStart.Tablet.SyncState);

        // Once tablet server starts, PC enters tablet-primary passive mode and rejects library.open.
        await tablet.StartAsync();
        Assert.True(tablet.IsRunning);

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
