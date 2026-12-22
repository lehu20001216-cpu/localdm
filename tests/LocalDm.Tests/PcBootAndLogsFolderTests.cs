using System.IO;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class PcBootAndLogsFolderTests
{
    private sealed class StubGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["test-model"]);
        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await Task.Yield();
            yield return new MagpieStreamChunk("ok");
        }
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("ok");
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    [Fact]
    public void PcIpcGuard_accepts_empty_open_logs_folder_and_rejects_any_payload_arguments()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        const long rev = 1;

        string Envelope(string command, object payload) => JsonSerializer.Serialize(new
        {
            version = 1,
            requestId = Guid.NewGuid(),
            epoch,
            revision = rev,
            command,
            payload,
        });

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.open-logs-folder", new { }), out var req, out var okErr));
        Assert.Equal("", okErr);
        Assert.NotNull(req);
        Assert.Equal(PcCommand.SettingsOpenLogsFolder, req!.Command);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.open-logs-folder", new { path = @"C:\Windows\System32" }), out _, out var pathErr));
        Assert.Equal("invalid-command", pathErr);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.open-logs-folder", new { folder = "logs" }), out _, out var folderErr));
        Assert.Equal("invalid-command", folderErr);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.open-logs-folder", new { extra = true }), out _, out var extraErr));
        Assert.Equal("invalid-command", extraErr);
    }

    [Fact]
    public async Task PcShellCommandRouter_opens_fixed_logs_folder_even_when_setup_is_not_active()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-open-logs-test-" + Guid.NewGuid().ToString("N"));
        var explicitLogsDir = Path.Combine(tempRoot, "custom-run-logs");
        Directory.CreateDirectory(tempRoot);
        var previousRunLogFolder = RunLog.Folder;
        try
        {
            var ct = TestContext.Current.CancellationToken;
            var context = await SessionContext.OpenAsync(tempRoot, ct);
            var store = (SessionStore)context.Store;
            var gateway = new StubGateway();
            var tts = new StubTts();
            var director = new HostDirector(gateway, tts);
            using var host = new HostViewModel(
                director,
                () => context.Settings.Load(),
                new HostIntentRouter(),
                new CommandDispatcher(store),
                store,
                tts);
            var library = new LibraryViewModel(Path.Combine(tempRoot, "packages"));
            var setup = new SetupViewModel(context.Settings, gateway, tts, director);
            var shell = new ShellViewModel(library, setup, host);
            Assert.False(shell.IsSetupActive);

            var launched = new List<string>();
            var router = new PcShellCommandRouter(shell)
            {
                OpenLogsFolderLauncherForTest = folder => launched.Add(folder),
            };

            // 1. 优先使用程序固定 RunLog.Folder，且自动创建不存在的目录
            RunLog.Folder = explicitLogsDir;
            var receipt = router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsOpenLogsFolder, null));
            Assert.NotNull(receipt);
            Assert.Single(launched);
            Assert.Equal(explicitLogsDir, launched[0]);
            Assert.True(Directory.Exists(explicitLogsDir));

            // 2. RunLog.Folder 为空时回退到程序数据目录下的 logs 子目录
            RunLog.Folder = null;
            launched.Clear();
            var fallbackExpected = Path.Combine(setup.DataRootPath, "logs");
            var fallbackReceipt = router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.SettingsOpenLogsFolder, null));
            Assert.NotNull(fallbackReceipt);
            Assert.Single(launched);
            Assert.Equal(fallbackExpected, launched[0]);
            Assert.True(Directory.Exists(fallbackExpected));
        }
        finally
        {
            RunLog.Folder = previousRunLogFolder;
            try { Directory.Delete(tempRoot, recursive: true); } catch (IOException) { }
        }
    }
}
