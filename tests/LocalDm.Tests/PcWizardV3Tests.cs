using System.IO;
using System.Text.Json;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class PcWizardV3Tests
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
    public void IpcGuardAcceptsFolderPathEditAndRejectsInvalidOperations()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string name, object payload, out PcRequest? request) =>
            guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 1,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 1, command = name, payload }),
                out request, out _);

        Assert.True(Check("wizard.edit", new { operation = "folder-path", row = 0, column = 0, cell = 0, value = @"D:\Scripts\Book1" }, out var folderEdit));
        Assert.Equal("folder-path", folderEdit!.Edit!.Operation);
        Assert.Equal(@"D:\Scripts\Book1", folderEdit.Edit.Value);

        Assert.True(Check("wizard.edit", new { operation = "blank-confirm", row = 0, column = 0, cell = 0, value = "true" }, out var blankEdit));
        Assert.Equal("blank-confirm", blankEdit!.Edit!.Operation);

        Assert.False(Check("wizard.edit", new { operation = "folder-path", row = 0, column = 0, cell = 0, value = new string('x', 8193) }, out _));
        Assert.False(Check("wizard.edit", new { operation = "exec-shell", row = 0, column = 0, cell = 0, value = "cmd" }, out _));
    }

    [Fact]
    public async Task RouterValidatesFolderPathAndRejectsMalformedWizardImageTokens()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-wizard-v3-" + Guid.NewGuid().ToString("N"));
        var validDir = Path.Combine(tempRoot, "real-script-folder");
        Directory.CreateDirectory(validDir);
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
            var packagesDir = Path.Combine(tempRoot, "packages");
            var library = new LibraryViewModel(packagesDir);
            var setup = new SetupViewModel(context.Settings, gateway, tts, director);
            var wizard = new ImportWizardViewModel(
                tempRoot,
                packagesDir,
                () => new ScriptImportService(new ScriptImportOptions { DataRoot = tempRoot }),
                new LocalDm.Core.Import.FlowDrafter(gateway),
                () => "test-model");
            var shell = new ShellViewModel(library, setup, host, wizard);
            var router = new PcShellCommandRouter(shell);

            // 1. Unknown / malformed / path-traversal tokens are always rejected
            Assert.Null(router.WizardImage(""));
            Assert.Null(router.WizardImage("../secret.png"));
            Assert.Null(router.WizardImage("not-a-64-hex-token"));
            Assert.Null(router.WizardImage(new string('a', 64)));

            var epoch = Guid.NewGuid();
            var openReceipt = Assert.IsType<PcCommandReceipt>(
                router.Dispatch(new PcRequest(Guid.NewGuid(), epoch, 1, PcCommand.WizardOpen, null)));
            Assert.True(openReceipt.Accepted);
            Assert.Same(wizard, shell.Current);

            // 2. Non-existent directory via folder-path is rejected
            var missingDir = Path.Combine(tempRoot, "does-not-exist-dir");
            Assert.Null(router.Dispatch(new PcRequest(
                Guid.NewGuid(), epoch, 1, PcCommand.WizardEdit, null,
                Edit: new PcWizardEdit("folder-path", 0, 0, 0, missingDir))));
            Assert.Equal(string.Empty, wizard.FolderPath);

            // 3. Existing directory via folder-path is accepted and sets FolderPath
            var okReceipt = Assert.IsType<PcCommandReceipt>(router.Dispatch(new PcRequest(
                Guid.NewGuid(), epoch, 1, PcCommand.WizardEdit, null,
                Edit: new PcWizardEdit("folder-path", 0, 0, 0, validDir))));
            Assert.True(okReceipt.Accepted);
            Assert.Equal(validDir, wizard.FolderPath);
        }
        finally
        {
            try { Directory.Delete(tempRoot, recursive: true); } catch (IOException) { }
        }
    }
}
