using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Documents;
using LocalDm.Infrastructure.Import;

namespace LocalDm.Tests;

/// <summary>T027 / T025：隐私预检与文档工具契约边界（不调用真实服务）。</summary>
public sealed class DocumentToolContractTests
{
    private const string AppHome = @"D:\2\dev\dm\.appdata\mineru-home";

    private static ToolIdentity Identity(string version = "4.0.1") => new()
    {
        Tool = "mineru",
        Version = version,
        AppOwnedHome = AppHome,
    };

    [Fact]
    public void Correct_version_app_owned_home_and_disabled_telemetry_allows_parsing()
    {
        var preflight = new MineruPrivacyPreflight(AppHome, @"C:\Users\x\.mineru");

        var result = preflight.Evaluate(Identity(), AppHome, "disabled");

        Assert.True(result.Allowed);
        Assert.Equal(PrivacyDecision.LocalOnly, result.Decision);
    }

    [Fact]
    public void Version_other_than_4_0_1_is_blocked()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);

        var result = preflight.Evaluate(Identity("4.1.0"), AppHome, "disabled");

        Assert.False(result.Allowed);
        Assert.Equal("TOOL_VERSION_UNSUPPORTED", result.ErrorCode);
    }

    [Fact]
    public void Home_pointing_to_global_profile_is_blocked()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);

        var result = preflight.Evaluate(Identity(), @"C:\Users\x\.mineru", "disabled");

        Assert.False(result.Allowed);
        Assert.Equal("TOOL_HOME_NOT_APP_OWNED", result.ErrorCode);
        Assert.Equal(PrivacyDecision.Blocked, result.Decision);
    }

    [Fact]
    public void Telemetry_unset_is_not_treated_as_disabled()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);

        var result = preflight.Evaluate(Identity(), AppHome, "unset");

        Assert.False(result.Allowed);
        Assert.Equal("TOOL_TELEMETRY_UNKNOWN", result.ErrorCode);
    }

    [Fact]
    public void Telemetry_service_not_running_has_a_specific_blocked_recovery_code()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);
        var (home, telemetry) = MineruPrivacyPreflight.ReadStatusJson(
            """{"running":false,"mineru_home":"D:\\2\\dev\\dm\\.appdata\\mineru-home"}""",
            """{"state":"server_not_running"}""");

        var result = preflight.Evaluate(Identity(), home, telemetry);

        Assert.False(result.Allowed);
        Assert.Equal("TOOL_STATUS_SERVICE_NOT_RUNNING", result.ErrorCode);
        Assert.Contains("遥测", result.PublicReason, StringComparison.Ordinal);
    }

    [Fact]
    public void Unset_mineru_path_resolves_to_the_existing_product_default()
    {
        var userProfile = Path.Combine(Path.GetTempPath(), "localdm-mineru-default-test");

        var resolved = MineruPageExtractor.ResolveMineruExecutable(null, userProfile);

        Assert.Equal(Path.Combine(userProfile, ".local", "bin", "mineru.exe"), resolved);
        Assert.Equal("C:\\custom\\mineru.exe", MineruPageExtractor.ResolveMineruExecutable("C:\\custom\\mineru.exe", userProfile));
    }

    [Fact]
    public void Default_mineru_detection_checks_the_effective_path_without_starting_the_tool()
    {
        var userProfile = Path.Combine(Path.GetTempPath(), "localdm-mineru-path-" + Guid.NewGuid().ToString("N"));
        var executable = MineruPageExtractor.ResolveMineruExecutable(null, userProfile);
        Directory.CreateDirectory(Path.GetDirectoryName(executable)!);
        File.WriteAllBytes(executable, [0x4D, 0x5A]);

        try
        {
            Assert.True(MineruPageExtractor.IsMineruExecutableAvailable(null, userProfile));
            Assert.False(MineruPageExtractor.IsMineruExecutableAvailable(Path.Combine(userProfile, "missing.exe"), userProfile));
        }
        finally
        {
            Directory.Delete(userProfile, recursive: true);
        }
    }

    [Fact]
    public void Unknown_home_or_missing_json_is_blocked_not_assumed()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);
        var (home, telemetry) = MineruPrivacyPreflight.ReadStatusJson("not json", string.Empty);

        Assert.Null(home);
        Assert.Null(telemetry);
        Assert.False(preflight.Evaluate(Identity(), home, telemetry).Allowed);
    }

    [Fact]
    public void Status_json_parsing_reads_only_known_fields()
    {
        var (home, telemetry) = MineruPrivacyPreflight.ReadStatusJson(
            """{"running":true,"mineru_home":"D:\\2\\dev\\dm\\.appdata\\mineru-home","version":"4.0.1"}""",
            """{"state":"disabled","pending_metrics":0}""");

        Assert.Equal(AppHome, home);
        Assert.Equal("disabled", telemetry);
    }

    [Fact]
    public async Task Blocked_privacy_decision_prevents_tool_invocation()
    {
        // 用一个不存在的可执行文件：若代码真的去调用进程，会得到 TOOL_NOT_READY 而不是 CONSENT_REQUIRED
        using var runner = new MineruRunner(Path.Combine(Path.GetTempPath(), "no-such-mineru.exe"), AppHome);

        var ex = await Assert.ThrowsAsync<DomainRuleException>(() => runner.ParseAsync(
            new Core.Ports.DocumentParseRequest
            {
                FileId = "f",
                AbsolutePath = "x.pdf",
                Kind = Core.Ports.DocumentKind.TextPdf,
                PrivacyDecision = PrivacyDecision.Blocked,
            },
            TestContext.Current.CancellationToken));

        Assert.Equal(DomainErrorCode.CONSENT_REQUIRED, ex.Code);
    }

    [Fact]
    public async Task Unknown_privacy_decision_also_prevents_invocation()
    {
        using var runner = new MineruRunner(Path.Combine(Path.GetTempPath(), "no-such-mineru.exe"), AppHome);

        var ex = await Assert.ThrowsAsync<DomainRuleException>(() => runner.ParseAsync(
            new Core.Ports.DocumentParseRequest
            {
                FileId = "f",
                AbsolutePath = "x.pdf",
                Kind = Core.Ports.DocumentKind.TextPdf,
                PrivacyDecision = PrivacyDecision.Unknown,
            },
            TestContext.Current.CancellationToken));

        Assert.Equal(DomainErrorCode.CONSENT_REQUIRED, ex.Code);
    }

    [Fact]
    public void Locator_whitelist_accepts_documented_shapes()
    {
        Assert.True(IsOk("doc:abc/tier:standard/page:12"));
        Assert.True(IsOk("doc:abc/tier:standard/page:12/block:3"));
        Assert.True(IsOk("doc:abc-1_2/tier:flash/page:1/block:0/char:42"));
        Assert.False(IsOk("doc:abc/page:12"));
        Assert.False(IsOk("doc:abc/tier:standard/page:x"));
        Assert.False(IsOk("page:12"));

        static bool IsOk(string locator)
        {
            try
            {
                _ = LocalDm.Infrastructure.Import.SourceIndex.ParseLocator(locator);
                return true;
            }
            catch (DomainRuleException)
            {
                return false;
            }
        }
    }

    [Fact]
    public async Task Real_material_without_consent_is_blocked_before_parse()
    {
        var preflight = new MineruPrivacyPreflight(AppHome);
        using var runner = new MineruRunner(Path.Combine(Path.GetTempPath(), "no-such-mineru.exe"), AppHome);
        var pipeline = new LocalDm.Infrastructure.Import.ImportPipeline(runner, preflight);

        // 反正在预检阶段就会失败（进程不存在），确认不会因为「未知外发边界」继续到解析
        var result = await pipeline.ImportFileAsync(
            "f",
            @"C:\real\script.pdf",
            Core.Ports.DocumentKind.TextPdf,
            3,
            consent: null,
            TestContext.Current.CancellationToken);

        Assert.Equal(LocalDm.Infrastructure.Import.ImportFileState.Blocked, result.State);
        Assert.NotNull(result.ErrorCode);
        Assert.Empty(result.Spans);
    }

    [Fact]
    public async Task CheckDiagnosticsAsync_runs_probes_concurrently_within_single_probe_duration()
    {
        var tempDir = CreateTempDir();
        try
        {
            var appHome = Path.Combine(tempDir, "mineru-home");
            // 3 probes × 2s = 6s sequentially (would trigger 5s MINERU_TIMEOUT),
            // but ~2s concurrently under Task.WhenAll.
            var stubExe = CreateMineruStub(
                tempDir,
                appHome,
                versionDelaySeconds: 2,
                serverDelaySeconds: 2,
                telemetryDelaySeconds: 2);

            var report = await MineruPageExtractor.CheckDiagnosticsAsync(
                stubExe,
                appHome,
                configuredOcrPython: null,
                TestContext.Current.CancellationToken);

            Assert.Equal("ok", report.Status);
            Assert.Equal("OK", report.ErrorCode);
            Assert.Equal(MineruPageExtractor.ExpectedMineruVersion, report.Version);
            Assert.True(report.ServerRunning);
            Assert.True(report.TelemetryDisabled);
            Assert.InRange(report.ElapsedMs, 1500, 4500);
        }
        finally
        {
            TryDeleteDir(tempDir);
        }
    }

    [Fact]
    public async Task ImportPipeline_runs_preflight_probes_concurrently()
    {
        var tempDir = CreateTempDir();
        try
        {
            var appHome = Path.Combine(tempDir, "mineru-home");
            var stubExe = CreateMineruStub(
                tempDir,
                appHome,
                versionDelaySeconds: 2,
                serverDelaySeconds: 2,
                telemetryDelaySeconds: 2);

            using var runner = new MineruRunner(stubExe, appHome, timeoutSeconds: 10);
            var pipeline = new ImportPipeline(runner, new MineruPrivacyPreflight(appHome));
            var fixturesDir = Path.Combine(tempDir, "fixtures");
            Directory.CreateDirectory(fixturesDir);
            var syntheticPath = Path.Combine(fixturesDir, "sample.pdf");
            await File.WriteAllTextAsync(syntheticPath, "stub", TestContext.Current.CancellationToken);

            var sw = Stopwatch.StartNew();
            var result = await pipeline.ImportFileAsync(
                "f-concurrent",
                syntheticPath,
                DocumentKind.TextPdf,
                1,
                consent: null,
                TestContext.Current.CancellationToken);
            sw.Stop();

            Assert.Equal(ImportFileState.Complete, result.State);
            Assert.True(result.ToolComplete);
            Assert.NotEmpty(result.Spans);
            Assert.InRange(sw.ElapsedMilliseconds, 1500, 4500);
        }
        finally
        {
            TryDeleteDir(tempDir);
        }
    }

    [Fact]
    public async Task CheckDiagnosticsAsync_preserves_mineru_timeout_when_single_probe_exceeds_five_seconds()
    {
        var tempDir = CreateTempDir();
        try
        {
            var appHome = Path.Combine(tempDir, "mineru-home");
            var stubExe = CreateMineruStub(
                tempDir,
                appHome,
                versionDelaySeconds: 0,
                serverDelaySeconds: 0,
                telemetryDelaySeconds: 8);

            var report = await MineruPageExtractor.CheckDiagnosticsAsync(
                stubExe,
                appHome,
                configuredOcrPython: null,
                TestContext.Current.CancellationToken);

            Assert.Equal("error", report.Status);
            Assert.Equal("MINERU_TIMEOUT", report.ErrorCode);
            Assert.Null(report.Version);
            Assert.True(report.ElapsedMs >= 4500, $"Expected timeout >= 4500ms, got {report.ElapsedMs}ms.");
        }
        finally
        {
            TryDeleteDir(tempDir);
        }
    }

    [Fact]
    public async Task CheckDiagnosticsAsync_preserves_domain_rule_exception_with_identity_precedence()
    {
        var tempDir = CreateTempDir();
        try
        {
            var appHome = Path.Combine(tempDir, "mineru-home");
            var stubExe = CreateMineruStub(
                tempDir,
                appHome,
                versionExitCode: 1);

            var report = await MineruPageExtractor.CheckDiagnosticsAsync(
                stubExe,
                appHome,
                configuredOcrPython: null,
                TestContext.Current.CancellationToken);

            Assert.Equal("error", report.Status);
            Assert.Equal(nameof(DomainErrorCode.TOOL_NOT_READY), report.ErrorCode);
            Assert.Contains("版本检查失败", report.Summary, StringComparison.Ordinal);
        }
        finally
        {
            TryDeleteDir(tempDir);
        }
    }

    [Fact]
    public async Task RunStatusAsync_and_ImportPipeline_throw_tool_not_ready_when_executable_missing()
    {
        var missingExe = Path.Combine(Path.GetTempPath(), "no-such-mineru-" + Guid.NewGuid().ToString("N") + ".exe");
        using var runner = new MineruRunner(missingExe, AppHome);

        var serverEx = await Assert.ThrowsAsync<DomainRuleException>(() =>
            runner.RunStatusAsync("server", TestContext.Current.CancellationToken));
        Assert.Equal(DomainErrorCode.TOOL_NOT_READY, serverEx.Code);

        var telemetryEx = await Assert.ThrowsAsync<DomainRuleException>(() =>
            runner.RunStatusAsync("telemetry", TestContext.Current.CancellationToken));
        Assert.Equal(DomainErrorCode.TOOL_NOT_READY, telemetryEx.Code);

        var pipeline = new ImportPipeline(runner, new MineruPrivacyPreflight(AppHome));
        var pipelineEx = await Assert.ThrowsAsync<DomainRuleException>(() =>
            pipeline.ImportFileAsync(
                "f-missing",
                Path.Combine(Path.GetTempPath(), "fixtures", "missing-tool.pdf"),
                DocumentKind.TextPdf,
                1,
                consent: null,
                TestContext.Current.CancellationToken));
        Assert.Equal(DomainErrorCode.TOOL_NOT_READY, pipelineEx.Code);
    }

    [Fact]
    public async Task ImportPipeline_honors_caller_cancellation_during_concurrent_probes()
    {
        var tempDir = CreateTempDir();
        try
        {
            var appHome = Path.Combine(tempDir, "mineru-home");
            var stubExe = CreateMineruStub(
                tempDir,
                appHome,
                versionDelaySeconds: 10,
                serverDelaySeconds: 10,
                telemetryDelaySeconds: 10);

            using var runner = new MineruRunner(stubExe, appHome, timeoutSeconds: 15);
            var pipeline = new ImportPipeline(runner, new MineruPrivacyPreflight(appHome));
            var syntheticPath = Path.Combine(tempDir, "fixtures", "cancel.pdf");

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
            cts.CancelAfter(TimeSpan.FromMilliseconds(300));

            var sw = Stopwatch.StartNew();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                pipeline.ImportFileAsync(
                    "f-cancel",
                    syntheticPath,
                    DocumentKind.TextPdf,
                    1,
                    consent: null,
                    cts.Token));
            sw.Stop();

            // 桩程序要睡 10 秒；在它睡醒前返回就说明取消生效，慢机器杀进程树可能要几秒
            Assert.True(sw.ElapsedMilliseconds < 8000, $"Expected cancellation before the 10s stub finishes, got {sw.ElapsedMilliseconds}ms.");
        }
        finally
        {
            TryDeleteDir(tempDir);
        }
    }

    private static string CreateTempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "localdm-mineru-probe-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static void TryDeleteDir(string dir)
    {
        try
        {
            if (Directory.Exists(dir))
            {
                Directory.Delete(dir, recursive: true);
            }
        }
        catch (IOException)
        {
        }
    }

    private static string CreateMineruStub(
        string directory,
        string appOwnedHome,
        int versionDelaySeconds = 0,
        int serverDelaySeconds = 0,
        int telemetryDelaySeconds = 0,
        int versionExitCode = 0,
        string versionText = "4.0.1")
    {
        Directory.CreateDirectory(directory);
        var escapedHome = JsonSerializer.Serialize(appOwnedHome);
        var serverJson = $"{{\"running\":true,\"mineru_home\":{escapedHome}}}";
        const string telemetryJson = """{"state":"disabled"}""";
        const string parseJson = """{"parse":{"status":"done"},"content":{"tier":"flash","pages":[{"page_idx":0,"blocks":[{"index":0,"type":"text","content":[{"type":"text","content":"stub page"}]}]}],"content_ranges":[]}}""";

        if (OperatingSystem.IsWindows())
        {
            var stubPath = Path.Combine(directory, "mineru-stub.cmd");
            var lines = new List<string>
            {
                "@echo off",
                "chcp 65001 >nul",
                "if \"%~1\"==\"version\" goto version",
                "if \"%~1\"==\"server\" goto server",
                "if \"%~1\"==\"telemetry\" goto telemetry",
                "if \"%~1\"==\"parse\" goto parse",
                "exit /b 1",
                ":version",
            };
            if (versionDelaySeconds > 0)
            {
                lines.Add($"ping -n {versionDelaySeconds + 1} 127.0.0.1 >nul");
            }

            if (versionExitCode != 0)
            {
                lines.Add("echo version failed 1>&2");
                lines.Add($"exit /b {versionExitCode}");
            }
            else
            {
                lines.Add($"echo 版本: {versionText}");
                lines.Add("exit /b 0");
            }

            lines.Add(":server");
            if (serverDelaySeconds > 0)
            {
                lines.Add($"ping -n {serverDelaySeconds + 1} 127.0.0.1 >nul");
            }

            lines.Add($"echo {serverJson}");
            lines.Add("exit /b 0");

            lines.Add(":telemetry");
            if (telemetryDelaySeconds > 0)
            {
                lines.Add($"ping -n {telemetryDelaySeconds + 1} 127.0.0.1 >nul");
            }

            lines.Add($"echo {telemetryJson}");
            lines.Add("exit /b 0");

            lines.Add(":parse");
            lines.Add($"echo {parseJson}");
            lines.Add("exit /b 0");

            File.WriteAllText(stubPath, string.Join("\r\n", lines) + "\r\n", new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            return stubPath;
        }
        else
        {
            var stubPath = Path.Combine(directory, "mineru-stub.sh");
            var versionBody = versionExitCode != 0
                ? $"echo 'version failed' >&2\n    exit {versionExitCode}"
                : $"printf '%s\\n' '版本: {versionText}'\n    exit 0";
            var script = $"""
                #!/bin/sh
                case "$1" in
                  version)
                    {(versionDelaySeconds > 0 ? $"sleep {versionDelaySeconds}" : ":")}
                    {versionBody}
                    ;;
                  server)
                    {(serverDelaySeconds > 0 ? $"sleep {serverDelaySeconds}" : ":")}
                    printf '%s\n' '{serverJson.Replace("'", "'\\''", StringComparison.Ordinal)}'
                    exit 0
                    ;;
                  telemetry)
                    {(telemetryDelaySeconds > 0 ? $"sleep {telemetryDelaySeconds}" : ":")}
                    printf '%s\n' '{telemetryJson}'
                    exit 0
                    ;;
                  parse)
                    printf '%s\n' '{parseJson}'
                    exit 0
                    ;;
                  *)
                    exit 1
                    ;;
                esac
                """;
            File.WriteAllText(stubPath, script.Replace("\r\n", "\n", StringComparison.Ordinal) + "\n", new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            File.SetUnixFileMode(
                stubPath,
                UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            return stubPath;
        }
    }
}
