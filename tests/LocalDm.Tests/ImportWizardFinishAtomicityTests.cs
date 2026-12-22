using System.IO;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class ImportWizardFinishAtomicityTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-wizard-finish-" + Guid.NewGuid().ToString("N"));

    public ImportWizardFinishAtomicityTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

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
            Task.FromResult("""
            {
              "layering": { "truthPages": [] },
              "steps": [
                { "stepId": "read", "title": "读本", "kind": "Read", "hint": "把自己的角色本读完。", "conditions": [], "sourceRef": "组织者手册第 1 页" },
                { "stepId": "search", "title": "第一轮搜证", "kind": "Search", "hint": "查看线索卡。", "conditions": [], "sourceRef": "组织者手册第 1 页" },
                { "stepId": "reveal", "title": "复盘", "kind": "Reveal", "hint": "公布案件经过。", "conditions": [], "sourceRef": "组织者手册第 1 页" }
              ]
            }
            """);
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }

    private sealed class StubExtractor : IPageExtractor
    {
        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "fake-mineru", Version = "1.0", AppOwnedHome = "fake-home" });

        public Task<ImportFileResult> ExtractAsync(string fileId, string absolutePath, DataConsent consent, CancellationToken cancellationToken)
        {
            var text = $"合成文件 {fileId} 的识别文字，长度足够当卡面。";
            var source = SourceIndex.BuildSourceFile(fileId, absolutePath, DocumentKind.Image, pdfPageCount: null, SourceOrder.ManifestOrder, "fake-mineru 1.0");
            var span = new SourceSpan
            {
                SpanId = fileId + "-b0",
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = $"doc:{fileId}/page:1/block:0",
                TextHash = SourceIndex.ComputeTextHash(text),
                OriginalText = text,
            };
            return Task.FromResult(new ImportFileResult(fileId, ImportFileState.Complete, true, source, [span], [], null, null));
        }
    }

    private async Task<(ShellViewModel Shell, ImportWizardViewModel Wizard, PcShellCommandRouter Router, string DataRoot)> CreateDoneWizardWithCardsAsync(CancellationToken ct)
    {
        var dataRoot = Path.Combine(_root, "data-" + Guid.NewGuid().ToString("N"));
        var packagesDir = Path.Combine(dataRoot, "packages");
        var storyDir = Path.Combine(_root, "story-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dataRoot);
        Directory.CreateDirectory(packagesDir);

        var images = Path.Combine(FixturePath.Locate(), "card-sheets", "single");
        CopyFile(Path.Combine(images, "2.png"), Path.Combine(storyDir, "组织", "1.png"));
        CopyFile(Path.Combine(images, "2背.png"), Path.Combine(storyDir, "角色本", "张三", "1.png"));
        CopyFile(Path.Combine(images, "1.png"), Path.Combine(storyDir, "线索卡牌", "书房", "1.png"));

        var context = await SessionContext.OpenAsync(dataRoot, ct);
        var store = (SessionStore)context.Store;
        var gateway = new StubGateway();
        var tts = new StubTts();
        var director = new HostDirector(gateway, tts);
        var host = new HostViewModel(
            director,
            () => context.Settings.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var library = new LibraryViewModel(packagesDir);
        var setup = new SetupViewModel(context.Settings, gateway, tts, director);
        var wizard = new ImportWizardViewModel(
            dataRoot,
            packagesDir,
            () => new ScriptImportService(new ScriptImportOptions
            {
                DataRoot = dataRoot,
                Extractor = new StubExtractor(),
            }),
            new FlowDrafter(gateway),
            () => "test-model");
        var shell = new ShellViewModel(library, setup, host, wizard);
        var router = new PcShellCommandRouter(shell);

        var openReceipt = router.Dispatch(new PcRequest(Guid.NewGuid(), Guid.NewGuid(), 1, PcCommand.WizardOpen, Package: null));
        Assert.NotNull(openReceipt);
        wizard.FolderPath = storyDir;
        await wizard.ScanAsync();
        Assert.Equal(ImportWizardStep.Groups, wizard.Step);
        wizard.Title = "合成测试剧本";
        wizard.PlayerCount = 4;
        await wizard.ExtractAndDraftAsync();
        Assert.Equal(ImportWizardStep.Flow, wizard.Step);
        foreach (var row in wizard.FlowSteps)
        {
            foreach (var choice in row.MaterialChoices)
            {
                choice.IsChecked = row.Kind == ScriptStepKind.Search;
            }
        }

        await wizard.BuildAsync();
        Assert.Equal(ImportWizardStep.Done, wizard.Step);
        Assert.True(wizard.HasCardGroups);
        Assert.True(wizard.OpenBuiltCommand.CanExecute(null), wizard.ReadinessText);
        Assert.True(wizard.SaveCardsAndOpenBuiltCommand.CanExecute(null), wizard.ReadinessText);
        Assert.True(wizard.SaveCardsCommand.CanExecute(null));

        return (shell, wizard, router, dataRoot);
    }

    private static void CopyFile(string src, string dst)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
        File.Copy(src, dst, overwrite: true);
    }

    [Fact]
    public async Task WizardFinish_AtomicallySavesCardsBeforeRaisingPackageBuilt_AndCardEditsClearStaleStatus()
    {
        var ct = TestContext.Current.CancellationToken;
        var (_, wizard, router, dataRoot) = await CreateDoneWizardWithCardsAsync(ct);

        Assert.Equal("导入完成。", wizard.Status);

        var epoch = Guid.NewGuid();
        var editReceipt = router.Dispatch(new PcRequest(
            Guid.NewGuid(),
            epoch,
            1,
            PcCommand.WizardEdit,
            Package: null,
            Edit: new PcWizardEdit("card-grant", 0, 0, 0, "true")));
        Assert.NotNull(editReceipt);
        Assert.Equal(string.Empty, wizard.Status);

        var layoutsPath = Path.Combine(dataRoot, "assets", "card-layouts.json");
        Assert.False(File.Exists(layoutsPath));

        var layoutsExistedAtPackageBuilt = false;
        var packageBuiltCount = 0;
        var builtTcs = new TaskCompletionSource<ScriptPackage>(TaskCreationOptions.RunContinuationsAsynchronously);
        wizard.PackageBuilt += (_, pkg) =>
        {
            packageBuiltCount += 1;
            layoutsExistedAtPackageBuilt = File.Exists(layoutsPath);
            builtTcs.TrySetResult(pkg);
        };

        var finishReceipt = router.Dispatch(new PcRequest(
            Guid.NewGuid(),
            epoch,
            1,
            PcCommand.WizardFinish,
            Package: null));
        Assert.NotNull(finishReceipt);

        var built = await builtTcs.Task.WaitAsync(TimeSpan.FromSeconds(15), ct);
        Assert.NotNull(built);
        Assert.Equal(1, packageBuiltCount);
        Assert.True(layoutsExistedAtPackageBuilt);
        Assert.False(wizard.Busy);
        Assert.Equal("线索卡已确认，平板材料已重新准备。", wizard.Status);
    }

    [Fact]
    public async Task SaveCardsAndOpenBuilt_DoesNotOpenPackageOnSaveFailure_AndSucceedsOnRetry()
    {
        var ct = TestContext.Current.CancellationToken;
        var (_, wizard, _, dataRoot) = await CreateDoneWizardWithCardsAsync(ct);

        var layoutsPath = Path.Combine(dataRoot, "assets", "card-layouts.json");
        // Block writing card-layouts.json by placing a directory at its exact path.
        Directory.CreateDirectory(layoutsPath);

        var packageBuiltCount = 0;
        wizard.PackageBuilt += (_, _) => packageBuiltCount += 1;

        await wizard.SaveCardsAndOpenBuiltAsync();

        Assert.Equal(0, packageBuiltCount);
        Assert.False(wizard.Busy);
        Assert.StartsWith("保存线索卡失败：", wizard.Status, StringComparison.Ordinal);

        // Unblock and retry: must clear prior error status, save cleanly, and raise PackageBuilt.
        Directory.Delete(layoutsPath, recursive: true);

        await wizard.SaveCardsAndOpenBuiltAsync();

        Assert.Equal(1, packageBuiltCount);
        Assert.False(wizard.Busy);
        Assert.True(File.Exists(layoutsPath));
        Assert.Equal("线索卡已确认，平板材料已重新准备。", wizard.Status);
    }

    [Fact]
    public async Task SaveCards_PushesOneMoreChangeAfterItCanRunAgain_AndOpeningDoesNotSaveTwice()
    {
        var ct = TestContext.Current.CancellationToken;
        var (_, wizard, _, dataRoot) = await CreateDoneWizardWithCardsAsync(ct);
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        wizard.PropertyChanged += (_, _) =>
        {
            if (wizard.Status.Length > 0 && wizard.Status != "导入完成。" && wizard.SaveCardsCommand.CanExecute(null)) ready.TrySetResult();
        };

        wizard.SaveCardsCommand.Execute(null);
        await ready.Task.WaitAsync(TimeSpan.FromSeconds(15), ct);

        var layouts = Path.Combine(dataRoot, "assets", "card-layouts.json");
        File.Delete(layouts);
        var opened = 0;
        wizard.PackageBuilt += (_, _) => opened++;
        await wizard.SaveCardsAndOpenBuiltAsync();
        Assert.Equal(1, opened);
        Assert.False(File.Exists(layouts));
    }
}
