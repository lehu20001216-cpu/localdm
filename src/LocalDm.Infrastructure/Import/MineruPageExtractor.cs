using System.Diagnostics;
using System.Runtime.Versioning;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Documents;

namespace LocalDm.Infrastructure.Import;

/// <summary>MinerU 与备用 OCR 的只读诊断报告。</summary>
public sealed record MineruDiagnosticReport(
    string Status,
    string ErrorCode,
    string Summary,
    string Detail,
    long ElapsedMs,
    string? Version,
    string AppOwnedHome,
    bool ServerRunning,
    bool TelemetryDisabled,
    string SetupCommand,
    bool OcrAvailable,
    string OcrSummary,
    string OcrDetail);

/// <summary>
/// 真实的识别实现：MinerU 轻量档 + 备用 OCR 兜底。
///
/// 隐私预检、数据授权与续读都在 <see cref="ImportPipeline"/> 里，这一层只负责
/// 「把哪个文件、按哪种文档类型、带哪份授权交给它」。
/// </summary>
public sealed class MineruPageExtractor : IPageExtractor, IDisposable
{
    public const string ExpectedMineruVersion = "4.0.1";
    private readonly MineruRunner _runner;
    private readonly ImportPipeline _pipeline;
    private ToolIdentity? _identity;

    public MineruPageExtractor(string? executable, string appOwnedHome, string? ocrPythonPath)
    {
        _runner = new MineruRunner(ResolveMineruExecutable(executable), appOwnedHome);
        var fallback = new RapidOcrFallback(ResolveOcrPython(ocrPythonPath), RapidOcrFallback.DefaultScriptPath());
        _pipeline = new ImportPipeline(_runner, new MineruPrivacyPreflight(appOwnedHome), fallback);
    }

    public static string ResolveMineruExecutable(string? configured, string? userProfile = null) =>
        !string.IsNullOrWhiteSpace(configured)
            ? configured.Trim()
            : Path.Combine(userProfile ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin", "mineru.exe");

    public static bool IsMineruExecutableAvailable(string? configured, string? userProfile = null) =>
        File.Exists(ResolveMineruExecutable(configured, userProfile));

    /// <summary>
    /// 只读诊断：在 5 秒内检查 MinerU 可执行文件、版本（4.0.1）、应用专属 MINERU_HOME、
    /// 服务状态、遥测显式关闭，以及备用 OCR 解释器路径；绝不执行输出中的命令字符串。
    /// </summary>
    public static async Task<MineruDiagnosticReport> CheckDiagnosticsAsync(
        string? configuredMineru,
        string appOwnedHome,
        string? configuredOcrPython,
        CancellationToken cancellationToken,
        bool prepare = true)
    {
        var sw = Stopwatch.StartNew();
        var mineruExe = ResolveMineruExecutable(configuredMineru);
        var escapedHome = appOwnedHome.Replace("'", "''", StringComparison.Ordinal);
        var escapedExe = mineruExe.Replace("'", "''", StringComparison.Ordinal);
        var setupCommand = $"$env:MINERU_HOME = '{escapedHome}'; & '{escapedExe}' telemetry disable; & '{escapedExe}' server start";
        var (ocrAvailable, ocrSummary, ocrDetail) = CheckOcrPython(configuredOcrPython);

        if (!File.Exists(mineruExe))
        {
            sw.Stop();
            return new MineruDiagnosticReport(
                Status: "error",
                ErrorCode: "MINERU_NOT_FOUND",
                Summary: "未找到 MinerU 可执行文件",
                Detail: $"未在 {mineruExe} 找到 MinerU 4.0.1，请在设置中指定路径或先安装。",
                ElapsedMs: sw.ElapsedMilliseconds,
                Version: null,
                AppOwnedHome: appOwnedHome,
                ServerRunning: false,
                TelemetryDisabled: false,
                SetupCommand: setupCommand,
                OcrAvailable: ocrAvailable,
                OcrSummary: ocrSummary,
                OcrDetail: ocrDetail);
        }

        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(5));
        using var runner = new MineruRunner(mineruExe, appOwnedHome, timeoutSeconds: 5);

        try
        {
            var identityTask = runner.GetIdentityAsync(timeoutCts.Token);
            var serverTask = runner.RunStatusAsync("server", timeoutCts.Token);
            var telemetryTask = runner.RunStatusAsync("telemetry", timeoutCts.Token);
            await Task.WhenAll(identityTask, serverTask, telemetryTask).ConfigureAwait(false);

            var identity = await identityTask.ConfigureAwait(false);
            var serverJson = await serverTask.ConfigureAwait(false);
            var telemetryJson = await telemetryTask.ConfigureAwait(false);
            var (home, telemetry) = MineruPrivacyPreflight.ReadStatusJson(serverJson, telemetryJson);
            var preflight = new MineruPrivacyPreflight(appOwnedHome).Evaluate(identity, home, telemetry);

            var versionMatch = string.Equals(identity.Version, ExpectedMineruVersion, StringComparison.Ordinal);
            var serverRunning = !string.Equals(telemetry, "server_not_running", StringComparison.OrdinalIgnoreCase);
            var telemetryDisabled = string.Equals(telemetry, "disabled", StringComparison.OrdinalIgnoreCase);
            sw.Stop();

            if (!versionMatch)
            {
                return new MineruDiagnosticReport(
                    Status: "warn",
                    ErrorCode: "MINERU_VERSION_MISMATCH",
                    Summary: $"MinerU 版本不匹配（当前 {identity.Version}，期望 {ExpectedMineruVersion}）",
                    Detail: "请安装 MinerU 4.0.1 以保证隐私预检与页码解析契约一致。",
                    ElapsedMs: sw.ElapsedMilliseconds,
                    Version: identity.Version,
                    AppOwnedHome: appOwnedHome,
                    ServerRunning: serverRunning,
                    TelemetryDisabled: telemetryDisabled,
                    SetupCommand: setupCommand,
                    OcrAvailable: ocrAvailable,
                    OcrSummary: ocrSummary,
                    OcrDetail: ocrDetail);
            }

            if (preflight.Allowed)
            {
                return new MineruDiagnosticReport(
                    Status: "ok",
                    ErrorCode: "OK",
                    Summary: $"MinerU {identity.Version} 就绪（专属目录，遥测已关闭）",
                    Detail: $"服务运行中，MINERU_HOME={appOwnedHome}",
                    ElapsedMs: sw.ElapsedMilliseconds,
                    Version: identity.Version,
                    AppOwnedHome: appOwnedHome,
                    ServerRunning: true,
                    TelemetryDisabled: true,
                    SetupCommand: setupCommand,
                    OcrAvailable: ocrAvailable,
                    OcrSummary: ocrSummary,
                    OcrDetail: ocrDetail);
            }

            if (prepare && !(serverRunning && telemetryDisabled))
            {
                using var starter = new MineruRunner(mineruExe, appOwnedHome, timeoutSeconds: 30);
                await starter.PrepareAsync(cancellationToken).ConfigureAwait(false);
                return await CheckDiagnosticsAsync(configuredMineru, appOwnedHome, configuredOcrPython, cancellationToken, prepare: false).ConfigureAwait(false);
            }

            var errorCode = !serverRunning
                ? "MINERU_SERVER_STOPPED"
                : !telemetryDisabled
                    ? "MINERU_TELEMETRY_NOT_DISABLED"
                    : "MINERU_HOME_MISMATCH";

            return new MineruDiagnosticReport(
                Status: "warn",
                ErrorCode: errorCode,
                Summary: preflight.PublicReason ?? "MinerU 隐私预检未通过",
                Detail: $"请以应用专属 MINERU_HOME 启动 MinerU 服务并显式关闭遥测。",
                ElapsedMs: sw.ElapsedMilliseconds,
                Version: identity.Version,
                AppOwnedHome: appOwnedHome,
                ServerRunning: serverRunning,
                TelemetryDisabled: telemetryDisabled,
                SetupCommand: setupCommand,
                OcrAvailable: ocrAvailable,
                OcrSummary: ocrSummary,
                OcrDetail: ocrDetail);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            sw.Stop();
            return new MineruDiagnosticReport(
                Status: "error",
                ErrorCode: "MINERU_TIMEOUT",
                Summary: "MinerU 状态检查超时（>5s）",
                Detail: "请检查 MinerU 进程是否卡死或重启本机 MinerU 服务后重试。",
                ElapsedMs: sw.ElapsedMilliseconds,
                Version: null,
                AppOwnedHome: appOwnedHome,
                ServerRunning: false,
                TelemetryDisabled: false,
                SetupCommand: setupCommand,
                OcrAvailable: ocrAvailable,
                OcrSummary: ocrSummary,
                OcrDetail: ocrDetail);
        }
        catch (DomainRuleException ex)
        {
            sw.Stop();
            return new MineruDiagnosticReport(
                Status: "error",
                ErrorCode: ex.Code.ToString(),
                Summary: ex.PublicReason,
                Detail: $"可执行文件：{mineruExe}",
                ElapsedMs: sw.ElapsedMilliseconds,
                Version: null,
                AppOwnedHome: appOwnedHome,
                ServerRunning: false,
                TelemetryDisabled: false,
                SetupCommand: setupCommand,
                OcrAvailable: ocrAvailable,
                OcrSummary: ocrSummary,
                OcrDetail: ocrDetail);
        }
        catch (Exception)
        {
            sw.Stop();
            return new MineruDiagnosticReport(
                Status: "error",
                ErrorCode: "MINERU_CHECK_FAILED",
                Summary: "MinerU 状态检查失败",
                Detail: "未能读取 MinerU 版本或状态，请确认可执行文件与权限后重试。",
                ElapsedMs: sw.ElapsedMilliseconds,
                Version: null,
                AppOwnedHome: appOwnedHome,
                ServerRunning: false,
                TelemetryDisabled: false,
                SetupCommand: setupCommand,
                OcrAvailable: ocrAvailable,
                OcrSummary: ocrSummary,
                OcrDetail: ocrDetail);
        }
    }

    private static (bool Available, string Summary, string Detail) CheckOcrPython(string? configured)
    {
        if (!string.IsNullOrWhiteSpace(configured))
        {
            if (File.Exists(configured.Trim()))
            {
                return (true, "备用 OCR 解释器已配置", configured.Trim());
            }
            return (false, "配置的备用 OCR 解释器不存在", configured.Trim());
        }

        var fromEnv = Environment.GetEnvironmentVariable("LOCALDM_OCR_PYTHON");
        if (!string.IsNullOrWhiteSpace(fromEnv) && File.Exists(fromEnv))
        {
            return (true, "备用 OCR 解释器来自环境变量", fromEnv);
        }

        return (false, "未单独指定 OCR 解释器（将尝试系统 python）", "可在设置中指定 python.exe 作为扫描页兜底识别");
    }

    public async Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
        _identity ??= await _runner.GetIdentityAsync(cancellationToken);

    public Task<ImportFileResult> ExtractAsync(
        string fileId,
        string absolutePath,
        DataConsent consent,
        CancellationToken cancellationToken)
    {
        var isPdf = string.Equals(Path.GetExtension(absolutePath), ".pdf", StringComparison.OrdinalIgnoreCase);
        int? pdfPageCount = null;
        if (isPdf)
        {
            var inspection = ScriptImportService.InspectPdf(absolutePath);
            if (inspection.IsEncrypted)
            {
                return Task.FromResult(ImportFileResult.Blocked(
                    fileId,
                    inspection.ErrorCode ?? PdfInspector.PasswordProtectedErrorCode,
                    inspection.ErrorMessage ?? PdfInspector.PasswordProtectedDefaultMessage));
            }

            pdfPageCount = inspection.PageCount;
        }

        return _pipeline.ImportFileAsync(
            fileId,
            Path.GetFullPath(absolutePath),
            isPdf ? DocumentKind.ScanPdf : DocumentKind.Image,
            pdfPageCount: pdfPageCount,
            consent,
            cancellationToken,
            manifestHash: consent.SourceManifestHash,
            tier: ParseTier.Flash);
    }

    public void Dispose() => _runner.Dispose();

    /// <summary>
    /// 备用 OCR 的解释器：设置里的路径 → <c>LOCALDM_OCR_PYTHON</c> → <c>python</c>。
    /// 前两者只在文件真的存在时采用，免得把一条已失效的旧路径一直带下去。
    /// </summary>
    private static string ResolveOcrPython(string? configured)
    {
        if (!string.IsNullOrWhiteSpace(configured) && File.Exists(configured))
        {
            return configured;
        }

        var fromEnvironment = Environment.GetEnvironmentVariable("LOCALDM_OCR_PYTHON");
        return !string.IsNullOrWhiteSpace(fromEnvironment) && File.Exists(fromEnvironment)
            ? fromEnvironment
            : "python";
    }
}
