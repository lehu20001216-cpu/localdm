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

public sealed class PcRebuildShellCommandTests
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
    public void HostAndWindowCommandsHaveExactSchemasAndNoGenericDispatch()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string name, object payload, out PcRequest? request) =>
            guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 3, command = name, payload }),
                out request, out _);
        Assert.True(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low" }, out var send));
        Assert.Equal(PcCommand.HostSend, send!.Command);
        Assert.Equal("合成输入", send.Text);
        Assert.False(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low", shell = "synthetic" }, out _));
        Assert.False(Check("host.send", new { text = " ", modelId = "claude/sonnet-5.5", effort = "low" }, out _));
        Assert.False(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "low;synthetic" }, out _));
        Assert.True(Check("session.start", new { }, out var start));
        Assert.Equal(PcCommand.SessionStart, start!.Command);
        Assert.False(Check("session.start", new { revision = 99 }, out _));
        Assert.True(Check("session.reveal-submission", new { submissionId = "door-code" }, out var reveal));
        Assert.Equal(PcCommand.SessionRevealSubmission, reveal!.Command);
        Assert.Equal("door-code", reveal.SubmissionId);
        Assert.False(Check("session.reveal-submission", new { submissionId = " " }, out _));
        Assert.False(Check("session.reveal-submission", new { submissionId = "door-code", roleId = "role-a" }, out _));
        Assert.False(Check("file.read", new { path = "synthetic" }, out _));
        Assert.True(Check("window.zoom", new { zoom = 2.0 }, out var zoom));
        Assert.Equal(2.0, zoom!.Zoom);
        Assert.False(Check("window.zoom", new { zoom = 100 }, out _));
        Assert.True(Check("wizard.choose-folder", new { }, out _));
        Assert.False(Check("wizard.choose-folder", new { path = "synthetic" }, out _));
        Assert.True(Check("wizard.drop-folder", new { }, out var dropFolder));
        Assert.Equal(PcCommand.WizardDropFolder, dropFolder!.Command);
        Assert.False(Check("wizard.drop-folder", new { path = "synthetic" }, out _));
    }

    [Fact]
    public void ProductionEditsAreTypedBoundedAndCannotSupplyExecutablePaths()
    {
        var epoch = Guid.NewGuid();
        var guard = new PcIpcGuard(epoch);
        bool Check(string name, object payload, out PcRequest? request) =>
            guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, 3,
                JsonSerializer.Serialize(new { version = 1, requestId = Guid.NewGuid(), epoch, revision = 3, command = name, payload }),
                out request, out _);
        Assert.True(Check("wizard.edit", new { operation = "group-kind", row = 0, column = 0, cell = 0, value = "Role" }, out var edit));
        Assert.Equal("group-kind", edit!.Edit!.Operation);
        Assert.False(Check("wizard.edit", new { operation = "group-kind", row = -1, column = 0, cell = 0, value = "Role" }, out _));
        Assert.False(Check("wizard.edit", new { operation = "arbitrary-method", row = 0, column = 0, cell = 0, value = "" }, out _));
        Assert.False(Check("wizard.edit", new { operation = "flow-hint", row = 0, column = 0, cell = 0, value = new string('a', 8193) }, out _));
        Assert.True(Check("tablet.edit", new { operation = "grant", row = 0, column = 0, desired = true }, out var grant));
        Assert.True(grant!.TabletEdit!.Desired);
        Assert.True(Check("tablet.edit", new { operation = "clear-admins", row = 0, column = 0, desired = false }, out var clearAdmins));
        Assert.Equal("clear-admins", clearAdmins!.TabletEdit!.Operation);
        Assert.True(Check("tablet.edit", new { operation = "device-admin", row = 0, column = 0, desired = true }, out var deviceAdmin));
        Assert.Equal("device-admin", deviceAdmin!.TabletEdit!.Operation);
        Assert.False(Check("tablet.edit", new { operation = "grant", row = 0, column = 0, desired = "true" }, out _));
        Assert.False(Check("tablet.floor-next", new { }, out _));
        Assert.False(Check("tablet.floor-next", new { roleName = "二号位" }, out _));
        Assert.False(Check("tablet.floor-select", new { roleName = "用户" }, out _));
        Assert.False(Check("tablet.floor-select", new { roleName = " " }, out _));
        Assert.False(Check("tablet.floor-select", new { roleName = "二号位", row = 1 }, out _));
        Assert.False(Check("settings.pick-ocr", new { path = "synthetic.exe" }, out _));
        Assert.True(Check("settings.pick-ocr", new { }, out _));
        Assert.True(Check("settings.refresh-microphones", new { }, out var refreshMic));
        Assert.Equal(PcCommand.SettingsRefreshMicrophones, refreshMic!.Command);
        Assert.False(Check("settings.refresh-microphones", new { extra = true }, out _));
        Assert.True(Check("settings.toggle-mic-test", new { device = "USB Mic" }, out var micTest));
        Assert.Equal(PcCommand.SettingsToggleMicTest, micTest!.Command);
        Assert.Equal("USB Mic", micTest.Text);
        Assert.False(Check("settings.toggle-mic-test", new { device = " " }, out _));
        Assert.False(Check("settings.toggle-mic-test", new { }, out _));
        Assert.True(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            chatWidth = "Wide",
            dictationMode = "PushToTalk",
            dictationVadSilenceMs = 1200,
            dictationDevice = "USB Mic"
        }, out var saveDictation));
        Assert.Equal("PushToTalk", saveDictation!.Settings!.DictationMode);
        Assert.Equal(1200, saveDictation.Settings.DictationVadSilenceMs);
        Assert.Equal("USB Mic", saveDictation.Settings.DictationDevice);
        Assert.False(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            dictationMode = "Unknown"
        }, out _));
        Assert.False(Check("settings.save", new
        {
            modelId = "claude/sonnet-5.5",
            voiceId = "zh-CN-XiaoxiaoNeural",
            autoRead = true,
            lightTheme = false,
            zoom = 1.0,
            contextTokens = 32768,
            dictationVadSilenceMs = 200
        }, out _));
        Assert.True(Check("host.send", new { text = "合成输入", modelId = "claude/sonnet-5.5", effort = "default" }, out _));
        Assert.True(Check("session.revert", new { }, out var revertReq));
        Assert.Equal(PcCommand.SessionRevert, revertReq!.Command);
        Assert.False(Check("session.revert", new { extra = true }, out _));
        Assert.True(Check("settings.theme", new { lightTheme = true }, out var themeReq));
        Assert.Equal(PcCommand.SettingsTheme, themeReq!.Command);
        Assert.True(themeReq.LightTheme);
        Assert.False(Check("settings.theme", new { }, out _));
        Assert.True(Check("wizard.open", new { }, out var wizardOpenReq));
        Assert.Equal(PcCommand.WizardOpen, wizardOpenReq!.Command);
        Assert.False(Check("wizard.open", new { packageId = "pkg-1", packageVersion = "1", identity = "hash-1" }, out _));
        Assert.True(Check("library.resume", new { packageId = "pkg-1", packageVersion = "1", identity = "hash-1" }, out var resumeReq));
        Assert.Equal(PcCommand.LibraryResume, resumeReq!.Command);
        Assert.Equal(new PcPackageKey("pkg-1", "1", "hash-1"), resumeReq.Package);
        Assert.False(Check("library.resume", new { }, out _));
        Assert.False(Check("library.resume", new { packageId = "pkg-1", packageVersion = "1", identity = "hash-1", extra = true }, out _));
        Assert.False(Check("library.resume", new { packageId = "../bad", packageVersion = "1", identity = "hash-1" }, out _));
    }

    [Fact]
    public async Task LibraryResumeRoutesViaMatchSingleToRequestFlowRefine()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-resume-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempRoot);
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
            var router = new PcShellCommandRouter(shell);

            var pkg = new ScriptPackage
            {
                SchemaVersion = 1,
                PackageId = "pkg-incomplete",
                Version = "1",
                Title = "雾港回响",
                PlayerCount = 6,
                ManifestHash = "hash-incomplete",
                SourceFiles = [],
                Spans = [],
                Segments = [],
                Roles = [],
                Phases = [],
                Materials = [],
                Truth = new TruthSection { PrivateText = "", RevealedSegmentIds = [], IsConfirmedByHuman = false },
                Validation = PackageValidationState.NeedsReview,
            };
            var rowWithPath = new LibraryPackageRow(pkg.PackageId, pkg.Title, pkg.PlayerCount, pkg.Version,
                "需要复核", false, 0, Path.Combine(tempRoot, "packages", "pkg-incomplete.json"), pkg);
            var noPathPkg = pkg with { PackageId = "pkg-nopath", ManifestHash = "hash-nopath" };
            var rowWithoutPath = new LibraryPackageRow(noPathPkg.PackageId, noPathPkg.Title, noPathPkg.PlayerCount, noPathPkg.Version,
                "需要复核", false, 0, "", noPathPkg);
            library.Packages.Add(rowWithPath);
            library.Packages.Add(rowWithoutPath);

            LibraryPackageRow? refined = null;
            library.FlowRefineRequested += (_, row) => refined = row;

            var epoch = Guid.NewGuid();
            var validKey = new PcPackageKey(pkg.PackageId, pkg.Version, pkg.Identity);
            var receipt = router.Dispatch(new PcRequest(Guid.NewGuid(), epoch, 1, PcCommand.LibraryResume, validKey));
            Assert.NotNull(receipt);
            Assert.Same(rowWithPath, refined);
            Assert.Same(rowWithPath, library.Selected);

            // Unknown package key is rejected
            refined = null;
            var unknownReceipt = router.Dispatch(new PcRequest(Guid.NewGuid(), epoch, 1, PcCommand.LibraryResume,
                new PcPackageKey("missing", "1", "missing-hash")));
            Assert.Null(unknownReceipt);
            Assert.Null(refined);

            // Package without FilePath is rejected
            var noPathReceipt = router.Dispatch(new PcRequest(Guid.NewGuid(), epoch, 1, PcCommand.LibraryResume,
                new PcPackageKey(noPathPkg.PackageId, noPathPkg.Version, noPathPkg.Identity)));
            Assert.Null(noPathReceipt);
            Assert.Null(refined);
        }
        finally
        {
            try { Directory.Delete(tempRoot, recursive: true); } catch (IOException) { }
        }
    }

    [Fact]
    public async Task WizardDropFolderRequiresHostStagedDirectoryAndConsumesOnce()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), "localdm-drop-test-" + Guid.NewGuid().ToString("N"));
        var dropDir = Path.Combine(tempRoot, "script-folder");
        var dropFile = Path.Combine(tempRoot, "not-a-dir.txt");
        Directory.CreateDirectory(dropDir);
        await File.WriteAllTextAsync(dropFile, "x", TestContext.Current.CancellationToken);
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
            var epoch = Guid.NewGuid();
            PcRequest MakeDrop() => new(Guid.NewGuid(), epoch, 1, PcCommand.WizardDropFolder, null);

            // 1. No host-staged folder -> rejected
            Assert.Null(router.Dispatch(MakeDrop()));
            Assert.NotSame(wizard, shell.Current);
            Assert.Equal(string.Empty, wizard.FolderPath);

            // 2. Non-existent path or plain file -> rejected
            router.SetPendingHostDropFolder(Path.Combine(tempRoot, "missing-dir"));
            Assert.Null(router.Dispatch(MakeDrop()));
            Assert.NotSame(wizard, shell.Current);
            Assert.Equal(string.Empty, wizard.FolderPath);

            router.SetPendingHostDropFolder(dropFile);
            Assert.Null(router.Dispatch(MakeDrop()));
            Assert.NotSame(wizard, shell.Current);
            Assert.Equal(string.Empty, wizard.FolderPath);

            // 3. Real host-staged directory -> accepted, opens wizard, consumed once
            router.SetPendingHostDropFolder(dropDir);
            var receipt = Assert.IsType<PcCommandReceipt>(router.Dispatch(MakeDrop()));
            Assert.True(receipt.Accepted);
            Assert.Equal(nameof(PcCommand.WizardDropFolder), receipt.Command);
            Assert.Same(wizard, shell.Current);
            Assert.Equal(dropDir, wizard.FolderPath);

            // 4. Subsequent dispatch without re-staging -> rejected
            Assert.Null(router.Dispatch(MakeDrop()));
            Assert.Equal(dropDir, wizard.FolderPath);
        }
        finally
        {
            try { Directory.Delete(tempRoot, recursive: true); } catch (IOException) { }
        }
    }

}
