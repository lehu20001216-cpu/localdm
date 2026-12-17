using System.IO;
using System.Text.Encodings.Web;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice.Dictation;

namespace LocalDm.Tests;

public sealed class ZeroSpoilerAppBoundaryTests : IDisposable
{
    private readonly string _root;

    public ZeroSpoilerAppBoundaryTests()
    {
        _root = Path.Combine(Path.GetTempPath(), "localdm-app-boundary-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_root);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private static ScriptPackage MakePackage(PublicIntroStatus synopsisStatus, PublicIntroStatus? roleStatus, bool approvedForSelection) => new()
    {
        SchemaVersion = 1,
        PackageId = "pkg-app-boundary",
        Version = "1",
        Title = "边界测试本",
        PlayerCount = 2,
        ManifestHash = "hash-app-boundary",
        SourceFiles = [],
        Spans = [],
        Segments =
        [
            new CanonicalSegment
            {
                SegmentId = "seg-pub-1",
                Visibility = SegmentVisibility.Public,
                OriginalText = "公开开场白。",
                SourceSpanIds = [],
            },
            new CanonicalSegment
            {
                SegmentId = "seg-truth-1",
                Visibility = SegmentVisibility.Truth,
                OriginalText = "SECRET_TRUTH_REVEAL_SENTINEL",
                SourceSpanIds = [],
            },
        ],
        Materials = [],
        Roles =
        [
            new RoleIndex { RoleId = "role-a", PrivateMaterialRef = "r-a.pdf", SourceSpanIds = [] },
        ],
        Phases =
        [
            new ScriptPhase
            {
                PhaseId = "p1",
                Title = "阶段一",
                PublicSegmentIds = ["seg-pub-1"],
                AllowedActions = [PublicAction.Advance],
                Conditions = [],
                MaterialIds = [],
                IsVotePhase = false,
                IsRevealPhase = false,
                SourceSpanIds = [],
            },
            new ScriptPhase
            {
                PhaseId = "p2",
                Title = "揭秘阶段",
                PublicSegmentIds = [],
                AllowedActions = [PublicAction.Reveal],
                Conditions = [],
                MaterialIds = [],
                IsVotePhase = false,
                IsRevealPhase = true,
                SourceSpanIds = [],
            },
        ],
        Truth = new TruthSection
        {
            PrivateText = "SECRET_TRUTH_PRIVATE_TEXT",
            RevealedSegmentIds = ["seg-truth-1"],
            IsConfirmedByHuman = true,
        },
        Validation = PackageValidationState.Ready,
        PublicSynopsis = new PublicSynopsis
        {
            Text = "SYNOPSIS_SENTINEL_TEXT",
            Status = synopsisStatus,
        },
        Tablet = TabletManifest.Empty with
        {
            PublicRoleIntroductions = new Dictionary<string, TabletPublicRoleIntroduction>(StringComparer.Ordinal)
            {
                ["role-a"] = new()
                {
                    ApprovedForSelection = approvedForSelection,
                    Status = roleStatus,
                    Description = "ROLE_INTRO_SENTINEL_TEXT",
                },
            },
        },
    };

    [Fact]
    public void LibraryPreviewProjection_hides_pending_and_unapproved_while_CreateIntroReview_retains_host_review()
    {
        var pendingPkg = MakePackage(PublicIntroStatus.PendingReview, PublicIntroStatus.PendingReview, approvedForSelection: true);
        var pendingRow = new LibraryPackageRow(pendingPkg.PackageId, pendingPkg.Title, pendingPkg.PlayerCount, pendingPkg.Version, "可以开局", true, 0, "", pendingPkg);

        var preview = LibraryPreviewProjection.Create(pendingRow);
        Assert.Null(preview.Synopsis);
        Assert.Null(Assert.Single(preview.Roles).Description);

        var tabletOption = LibraryPreviewProjection.CreateTabletOption(pendingRow);
        Assert.Null(tabletOption.Synopsis);
        Assert.Empty(tabletOption.Roles!);

        // Host import review flow must still see pending entries
        var introReview = LibraryPreviewProjection.CreateIntroReview(pendingRow);
        Assert.Equal("pending", introReview.SynopsisStatus);
        Assert.Equal("SYNOPSIS_SENTINEL_TEXT", introReview.SynopsisText);
        var reviewRole = Assert.Single(introReview.Roles);
        Assert.Equal("pending", reviewRole.Status);
        Assert.Equal("ROLE_INTRO_SENTINEL_TEXT", reviewRole.Description);

        // Confirmed + approved entries appear normally
        var confirmedPkg = MakePackage(PublicIntroStatus.Confirmed, PublicIntroStatus.Confirmed, approvedForSelection: true);
        var confirmedRow = pendingRow with { Package = confirmedPkg };
        var confirmedPreview = LibraryPreviewProjection.Create(confirmedRow);
        Assert.Equal("SYNOPSIS_SENTINEL_TEXT", confirmedPreview.Synopsis);
        Assert.Equal("ROLE_INTRO_SENTINEL_TEXT", Assert.Single(confirmedPreview.Roles).Description);

        var confirmedTabletOption = LibraryPreviewProjection.CreateTabletOption(confirmedRow);
        Assert.Equal("SYNOPSIS_SENTINEL_TEXT", confirmedTabletOption.Synopsis);
        Assert.Equal("ROLE_INTRO_SENTINEL_TEXT", Assert.Single(confirmedTabletOption.Roles!).Description);
    }

    [Fact]
    public async Task SessionViewModel_RefreshTruthBlocks_stays_empty_pre_reveal_and_populates_post_reveal()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(ct);
        var pkg = MakePackage(PublicIntroStatus.Confirmed, PublicIntroStatus.Confirmed, approvedForSelection: true);
        var gateway = new NullGateway();
        var tts = new NullTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => ToolSettings.Default with { ModelId = "test-model", AutoRead = false },
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        await host.LoadPackageAsync(pkg);
        var vm = host.Session;

        Assert.False(vm.HasTruthBlocks);
        Assert.Empty(vm.TruthBlocks);

        await vm.ExecuteAsync(GameCommandType.Start);
        Assert.False(vm.HasTruthBlocks);
        Assert.Empty(vm.TruthBlocks);

        await vm.ExecuteAsync(GameCommandType.Advance);
        Assert.False(vm.HasTruthBlocks);
        Assert.Empty(vm.TruthBlocks);

        await vm.ExecuteAsync(GameCommandType.Reveal);
        Assert.True(vm.HasTruthBlocks);
        Assert.NotEmpty(vm.TruthBlocks);
        Assert.Contains(vm.TruthBlocks, b => b.Text.Contains("SECRET_TRUTH_REVEAL_SENTINEL", StringComparison.Ordinal));
    }

    [Fact]
    public async Task PcShellCommandRouter_Snapshot_and_Diagnostics_redact_DM_fields_and_raw_OS_paths_while_preserving_SetupViewModel_settings()
    {
        var ct = TestContext.Current.CancellationToken;
        var settingsPath = Path.Combine(_root, "settings.json");
        var settingsStore = new SettingsStore(settingsPath, _root);
        const string customMineru = @"C:\SecretUserDir\tools\mineru.exe";
        const string customOcr = @"C:\SecretUserDir\Python312\python.exe";
        await settingsStore.SaveAsync(ToolSettings.Default with
        {
            ModelId = "test-model",
            MineruExecutable = customMineru,
            OcrPythonPath = customOcr,
        }, ct);

        using var store = new SessionStore(Path.Combine(_root, "snap.db"));
        await store.InitializeAsync(ct);
        var gateway = new NullGateway();
        var tts = new NullTts();
        using var host = new HostViewModel(
            new HostDirector(gateway, tts),
            () => settingsStore.Load(),
            new HostIntentRouter(),
            new CommandDispatcher(store),
            store,
            tts);
        var setup = new SetupViewModel(settingsStore, gateway, tts, new HostDirector(gateway, tts));
        var shell = new ShellViewModel(new LibraryViewModel(Path.Combine(_root, "packages")), setup, host);
        var probedPath = string.Empty;
        var router = new PcShellCommandRouter(shell, mineruAvailabilityProbe: p =>
        {
            probedPath = p ?? "";
            return !string.IsNullOrWhiteSpace(p);
        });

        // Verify SetupViewModel & SettingsStore still retain and probe the real custom paths
        Assert.Equal(customMineru, setup.MineruExecutable);
        Assert.Equal(customOcr, setup.OcrPythonPath);

        var snapshot = router.Snapshot();
        Assert.Equal(customMineru, probedPath);
        Assert.True(snapshot.Setup.MineruConfigured);
        Assert.True(snapshot.Setup.OcrConfigured);
        Assert.True(snapshot.Setup.MineruAvailable);

        var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        };
        var snapshotJson = JsonSerializer.Serialize(snapshot, jsonOptions);

        // Zero DM-only fields in public snapshot JSON
        Assert.DoesNotContain("\"hintTopics\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"hintTopicStates\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"checkpointItems\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"privateClueCards\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"privateClueReceipts\"", snapshotJson, StringComparison.Ordinal);

        // Zero raw OS paths in public snapshot JSON
        Assert.DoesNotContain("\"mineruExecutable\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("\"ocrPythonPath\"", snapshotJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SecretUserDir", snapshotJson, StringComparison.Ordinal);

        // Diagnostics redaction boundary: zero raw paths in detail, setupCommand, or folderPath
        var rawMineruReport = new MineruDiagnosticReport(
            Status: "error",
            ErrorCode: "MINERU_NOT_FOUND",
            Summary: "未找到 MinerU 可执行文件",
            Detail: $@"未在 {customMineru} 找到 MinerU 4.0.1",
            ElapsedMs: 12,
            Version: null,
            AppOwnedHome: @"C:\SecretUserDir\mineru-home",
            ServerRunning: false,
            TelemetryDisabled: false,
            SetupCommand: $@"$env:MINERU_HOME = 'C:\SecretUserDir\mineru-home'; & '{customMineru}' server start",
            OcrAvailable: false,
            OcrSummary: "配置的备用 OCR 解释器不存在",
            OcrDetail: customOcr);
        var rawDictationReport = new DictationModelStore.DictationDiagnosticReport(
            Ready: false,
            Destination: @"C:\SecretUserDir\dictation-models",
            HasVadModel: false,
            HasAsrModel: false,
            MissingItems: ["model.onnx"],
            Summary: "缺少本机听写模型");

        var publicDiagnostics = PcShellCommandRouter.BuildPublicDiagnostics(
            rawMineruReport,
            rawDictationReport,
            dictationElapsedMs: 5,
            ocrConfigured: true,
            checkedAt: "12:00:00");
        var diagJson = JsonSerializer.Serialize(publicDiagnostics, jsonOptions);

        Assert.DoesNotContain("\"folderPath\"", diagJson, StringComparison.Ordinal);
        Assert.DoesNotContain("SecretUserDir", diagJson, StringComparison.Ordinal);
        Assert.DoesNotContain("mineru.exe", diagJson, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("python.exe", diagJson, StringComparison.OrdinalIgnoreCase);
        Assert.Null(publicDiagnostics.Mineru!.SetupCommand);
        Assert.Null(publicDiagnostics.Dictation!.FolderPath);
    }

    private sealed class NullGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>([]);
        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(string.Empty);
    }

    private sealed class NullTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
