using System.IO;
using System.Text.Json;
using LocalDm.App.PcUi;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Documents;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Voice.Dictation;
using LocalDm.Tablet;

namespace LocalDm.Tests;

/// <summary>
/// Wave 2A 后端修复单元测试覆盖：
/// 1) MineruPageExtractor.CheckDiagnosticsAsync 与 MineruPrivacyPreflight 诊断分支；
/// 2) DictationModelStore.InspectDiagnostics（缺失目录、部分文件、就绪状态）；
/// 3) TabletSpikeState.GetRestartSummary 与 ResetForReplayKeepingSeatsAsync vs 全量重置；
/// 4) PcIpcGuard 对 Wave 2A 新增命令与参数边界的校验。
/// </summary>
public sealed class Wave2ABackendRemediationTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-wave2a-" + Guid.NewGuid().ToString("N"));

    public Wave2ABackendRemediationTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    // ---------- 1. MineruPageExtractor.CheckDiagnosticsAsync & Privacy Preflight ----------

    [Fact]
    public async Task Mineru_diagnostics_reports_not_found_and_ocr_unset_when_executable_missing()
    {
        var missingExe = Path.Combine(_root, "missing", "mineru.exe");
        var appHome = Path.Combine(_root, "mineru-home");
        var prevEnv = Environment.GetEnvironmentVariable("LOCALDM_OCR_PYTHON");
        Environment.SetEnvironmentVariable("LOCALDM_OCR_PYTHON", null);
        try
        {
            var report = await MineruPageExtractor.CheckDiagnosticsAsync(
                missingExe, appHome, configuredOcrPython: null, TestContext.Current.CancellationToken);

            Assert.Equal("error", report.Status);
            Assert.Equal("MINERU_NOT_FOUND", report.ErrorCode);
            Assert.Null(report.Version);
            Assert.False(report.ServerRunning);
            Assert.False(report.TelemetryDisabled);
            Assert.Contains(appHome, report.SetupCommand, StringComparison.Ordinal);
            Assert.Contains(missingExe, report.SetupCommand, StringComparison.Ordinal);
            Assert.False(report.OcrAvailable);
            Assert.Contains("未单独指定", report.OcrSummary, StringComparison.Ordinal);
        }
        finally
        {
            Environment.SetEnvironmentVariable("LOCALDM_OCR_PYTHON", prevEnv);
        }
    }

    [Fact]
    public async Task Mineru_diagnostics_escapes_single_quotes_in_powershell_setup_command()
    {
        var quotedExe = Path.Combine(_root, "O'Brien", "mineru.exe");
        var quotedHome = Path.Combine(_root, "dm's-home", "mineru");

        var report = await MineruPageExtractor.CheckDiagnosticsAsync(
            quotedExe, quotedHome, configuredOcrPython: null, TestContext.Current.CancellationToken);

        Assert.Contains(quotedHome.Replace("'", "''", StringComparison.Ordinal), report.SetupCommand, StringComparison.Ordinal);
        Assert.Contains(quotedExe.Replace("'", "''", StringComparison.Ordinal), report.SetupCommand, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Mineru_diagnostics_detects_configured_ocr_python_existing_and_missing()
    {
        var missingExe = Path.Combine(_root, "missing", "mineru.exe");
        var appHome = Path.Combine(_root, "mineru-home");
        var fakePython = Path.Combine(_root, "python.exe");
        await File.WriteAllTextAsync(fakePython, "stub", TestContext.Current.CancellationToken);

        var okReport = await MineruPageExtractor.CheckDiagnosticsAsync(
            missingExe, appHome, fakePython, TestContext.Current.CancellationToken);
        Assert.True(okReport.OcrAvailable);
        Assert.Contains("已配置", okReport.OcrSummary, StringComparison.Ordinal);
        Assert.Equal(fakePython, okReport.OcrDetail);

        var missingPython = Path.Combine(_root, "no-python.exe");
        var missingReport = await MineruPageExtractor.CheckDiagnosticsAsync(
            missingExe, appHome, missingPython, TestContext.Current.CancellationToken);
        Assert.False(missingReport.OcrAvailable);
        Assert.Contains("不存在", missingReport.OcrSummary, StringComparison.Ordinal);
    }

    [Fact]
    public void Mineru_privacy_preflight_evaluates_ready_stopped_telemetry_and_home_mismatch()
    {
        var appHome = Path.Combine(_root, "mineru-home");
        var preflight = new MineruPrivacyPreflight(appHome);
        var identity = new ToolIdentity { Tool = "mineru", Version = MineruPageExtractor.ExpectedMineruVersion, AppOwnedHome = appHome };

        var ready = preflight.Evaluate(identity, appHome, "disabled");
        Assert.True(ready.Allowed);

        var stopped = preflight.Evaluate(identity, appHome, "server_not_running");
        Assert.False(stopped.Allowed);
        Assert.False(string.IsNullOrWhiteSpace(stopped.PublicReason));

        var telemetryEnabled = preflight.Evaluate(identity, appHome, "enabled");
        Assert.False(telemetryEnabled.Allowed);

        var wrongHome = preflight.Evaluate(identity, Path.Combine(_root, "other-home"), "disabled");
        Assert.False(wrongHome.Allowed);

        var wrongVersion = preflight.Evaluate(
            new ToolIdentity { Tool = "mineru", Version = "3.9.0", AppOwnedHome = appHome }, appHome, "disabled");
        Assert.False(wrongVersion.Allowed);
    }

    // ---------- 2. DictationModelStore.InspectDiagnostics ----------

    [Fact]
    public void Dictation_diagnostics_reports_missing_folder_and_vad()
    {
        var dataRoot = Path.Combine(_root, "dict-empty");
        var store = new DictationModelStore(dataRoot);

        var report = store.InspectDiagnostics();

        Assert.False(report.Ready);
        Assert.False(report.HasVadModel);
        Assert.False(report.HasAsrModel);
        Assert.Contains(DictationModelStore.VadModelFileName, report.MissingItems);
        Assert.Contains($"{DictationModelStore.ModelName}/", report.MissingItems);
        Assert.Contains("缺少本机语音模型与 VAD", report.Summary, StringComparison.Ordinal);
    }

    [Fact]
    public void Dictation_diagnostics_reports_partial_files_and_missing_ready_marker()
    {
        var dataRoot = Path.Combine(_root, "dict-partial");
        var store = new DictationModelStore(dataRoot);
        Directory.CreateDirectory(Path.GetDirectoryName(store.VadModelPath)!);
        File.WriteAllBytes(store.VadModelPath, [1, 2, 3, 4]);

        var vadOnly = store.InspectDiagnostics();
        Assert.False(vadOnly.Ready);
        Assert.True(vadOnly.HasVadModel);
        Assert.False(vadOnly.HasAsrModel);
        Assert.Contains("Qwen3-ASR", vadOnly.Summary, StringComparison.Ordinal);

        // 创建 ASR 目录但只放部分文件且 tokenizer 为空
        Directory.CreateDirectory(store.Destination);
        File.WriteAllBytes(Path.Combine(store.Destination, "conv_frontend.onnx"), [1]);
        Directory.CreateDirectory(Path.Combine(store.Destination, "tokenizer"));

        var partialAsr = store.InspectDiagnostics();
        Assert.False(partialAsr.Ready);
        Assert.Contains("encoder.int8.onnx", partialAsr.MissingItems);
        Assert.Contains("decoder.int8.onnx", partialAsr.MissingItems);
        Assert.Contains("tokenizer/", partialAsr.MissingItems);

        // 补齐模型文件与 tokenizer，但缺少 ready.txt
        File.WriteAllBytes(Path.Combine(store.Destination, "encoder.int8.onnx"), [2]);
        File.WriteAllBytes(Path.Combine(store.Destination, "decoder.int8.onnx"), [3]);
        File.WriteAllText(Path.Combine(store.Destination, "tokenizer", "vocab.txt"), "ok");

        var noReadyMarker = store.InspectDiagnostics();
        Assert.False(noReadyMarker.Ready);
        Assert.False(noReadyMarker.HasAsrModel);
        Assert.Equal(["ready.txt"], noReadyMarker.MissingItems);
    }

    [Fact]
    public void Dictation_diagnostics_reports_ready_when_vad_and_asr_complete()
    {
        var dataRoot = Path.Combine(_root, "dict-ready");
        var store = new DictationModelStore(dataRoot);
        Directory.CreateDirectory(store.Destination);
        Directory.CreateDirectory(Path.Combine(store.Destination, "tokenizer"));

        File.WriteAllBytes(store.VadModelPath, [1, 2, 3]);
        File.WriteAllBytes(Path.Combine(store.Destination, "conv_frontend.onnx"), [1]);
        File.WriteAllBytes(Path.Combine(store.Destination, "encoder.int8.onnx"), [2]);
        File.WriteAllBytes(Path.Combine(store.Destination, "decoder.int8.onnx"), [3]);
        File.WriteAllText(Path.Combine(store.Destination, "tokenizer", "vocab.txt"), "ok");
        File.WriteAllText(Path.Combine(store.Destination, "ready.txt"), "ok");

        var report = store.InspectDiagnostics();

        Assert.True(report.Ready);
        Assert.True(report.HasVadModel);
        Assert.True(report.HasAsrModel);
        Assert.Empty(report.MissingItems);
        Assert.Contains("完整", report.Summary, StringComparison.Ordinal);
    }

    // ---------- 3. TabletSpikeState.GetRestartSummary & ResetForReplayKeepingSeatsAsync ----------

    [Fact]
    public async Task TabletSpikeState_GetRestartSummary_and_ResetForReplayKeepingSeats_preserves_seats_and_admin_while_clearing_progress()
    {
        var inner = new MinimalRestartTabletContent();
        var switchable = new SwitchableTabletContent();
        switchable.Set(inner);
        var state = new TabletSpikeState(switchable);

        Assert.True(state.AuthenticateDevice("dev-1", null));
        Assert.True(state.TryClaim("dev-1", "r1"));
        Assert.True(state.TryClaim("dev-2", "r2"));
        Assert.True(state.SetRoleAdmin("r1", true));
        Assert.True(state.SetSessionStarted("restart-session", true, "restart-session"));
        Assert.True(state.OpenPage("dev-1", 1));
        Assert.True(state.OpenPage("dev-1", 2));
        Assert.True(state.OpenPage("dev-1", 3));
        Assert.True(state.OpenPage("dev-2", 1));
        Assert.True(state.OpenPage("dev-2", 2));
        Assert.True(state.SetCardGrant("card-1", "r1", true));

        var (seatedBefore, unsealedBefore) = state.GetRestartSummary();
        Assert.Equal(2, seatedBefore);
        Assert.Equal(5, unsealedBefore);
        Assert.True(state.IsAdmin("dev-1"));

        var genBefore = state.ContentGeneration;
        await state.ResetForReplayKeepingSeatsAsync();

        // 座位与管理员身份保留，翻页进度、卡面授权与代次已重置
        var (seatedAfter, unsealedAfter) = state.GetRestartSummary();
        Assert.Equal(2, seatedAfter);
        Assert.Equal(0, unsealedAfter);
        Assert.Equal(2, state.ClaimedRoles.Count);
        Assert.Contains("r1", state.ClaimedRoles);
        Assert.Contains("r2", state.ClaimedRoles);
        Assert.True(state.IsAdmin("dev-1"));
        Assert.True(state.ContentGeneration > genBefore);

        // 对照：完全重置（SwitchableTabletContent.SetAsync）清空座位与进度
        await switchable.SetAsync(state, inner);
        var (seatedFullReset, unsealedFullReset) = state.GetRestartSummary();
        Assert.Equal(0, seatedFullReset);
        Assert.Equal(0, unsealedFullReset);
        Assert.Empty(state.ClaimedRoles);
    }

    // ---------- 4. PcIpcGuard Wave 2A Commands ----------

    [Fact]
    public void PcIpcGuard_accepts_wave2a_diagnostics_and_restart_commands_and_rejects_invalid_payloads()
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
            Envelope("settings.check-diagnostics", new { }), out var diagReq, out _));
        Assert.Equal(PcCommand.SettingsCheckDiagnostics, diagReq!.Command);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.check-diagnostics", new { extra = true }), out _, out var extraErr));
        Assert.Equal("invalid-command", extraErr);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("settings.open-dictation-folder", new { }), out var folderReq, out _));
        Assert.Equal(PcCommand.SettingsOpenDictationFolder, folderReq!.Command);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("session.confirm-restart", new { keepSeats = true }), out var keepReq, out _));
        Assert.Equal(PcCommand.SessionConfirmRestart, keepReq!.Command);
        Assert.True(keepReq.KeepSeats);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("session.confirm-restart", new { keepSeats = false }), out var fullReq, out _));
        Assert.Equal(PcCommand.SessionConfirmRestart, fullReq!.Command);
        Assert.False(fullReq.KeepSeats);

        Assert.True(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("session.confirm-restart", new { }), out var defaultReq, out _));
        Assert.False(defaultReq!.KeepSeats);

        Assert.False(guard.TryAccept(PcIpcGuard.DocumentUri, PcIpcGuard.DocumentUri, rev,
            Envelope("session.confirm-restart", new { keepSeats = "yes" }), out _, out var badTypeErr));
        Assert.Equal("invalid-command", badTypeErr);
    }

    private sealed class MinimalRestartTabletContent : ITabletContent
    {
        public string StoryTitle => "重开测试剧本";
        public string? StoryId => "restart-story";
        public string? GameId => "restart-game";
        public string? PublicSynopsis => "简介";
        public IReadOnlyList<TabletRole> Roles { get; } =
        [
            new TabletRole("r1", "一号位"),
            new TabletRole("r2", "二号位"),
        ];
        public IReadOnlyList<TabletCatalogItem> Cards { get; } =
        [
            new TabletCatalogItem
            {
                CardId = "card-1",
                DisplayName = "线索一",
                Label = "线索一",
                GroupName = "公共线索",
                SourceOrder = 1,
                IsAvailable = true,
            },
        ];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = new Dictionary<string, RoleBookText>
        {
            ["r1"] = new RoleBookText
            {
                RoleId = "r1",
                Chapters = [],
                SourcePageAssetIds = ["p1", "p2", "p3"],
            },
            ["r2"] = new RoleBookText
            {
                RoleId = "r2",
                Chapters = [],
                SourcePageAssetIds = ["p1", "p2"],
            },
        };
        public bool RequiresCardGrant(string cardId) => cardId == "card-1";
        public string? GetCardRecipientRoleId(string cardId) => null;
        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = "image/png";
            failure = TabletQueryFailure.NotFound;
            return false;
        }
        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = "image/png";
            return false;
        }
        public byte[]? GetSeatImage(string assetId) => null;
        public byte[]? GetPublicIntroImage(string assetId) => null;
    }
}
