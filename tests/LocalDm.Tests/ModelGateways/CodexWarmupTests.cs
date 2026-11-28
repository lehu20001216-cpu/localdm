using System.Diagnostics;
using System.IO;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CodexWarmupTests
{
    private sealed class RecordingJobTracker : IProcessJobTracker
    {
        public int AttachCount { get; private set; }
        public bool Attach(Process process) { AttachCount++; return true; }
        public void Dispose() { }
    }

    [Fact]
    public async Task WarmUp_failure_never_throws_and_does_not_break_subsequent_requests()
    {
        using var client = new CodexAppServerClient(_ => null, new Dictionary<string, string?>());
        // 未找到可执行文件时静默返回、不抛异常
        await client.WarmUpAsync("codex/gpt-6.2-sol", TestContext.Current.CancellationToken);

        // 可执行文件启动失败时仅记录 RunLog，不抛异常
        using var badClient = new CodexAppServerClient(
            _ => Path.Combine(Path.GetTempPath(), "missing-codex-" + Guid.NewGuid().ToString("N") + ".exe"),
            new Dictionary<string, string?>(),
            new RecordingJobTracker());
        await badClient.WarmUpAsync("codex/gpt-6.2-sol", TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task WarmUp_sends_only_initialize_and_thread_start_and_serializes_with_first_request()
    {
        if (!OperatingSystem.IsWindows())
        {
            return;
        }

        // 若本机没有 python，跳过假 app-server 进程模拟（纯进程协议校验依赖脚本解释器）
        var pythonOk = false;
        try
        {
            using var p = Process.Start(new ProcessStartInfo
            {
                FileName = "python",
                ArgumentList = { "--version" },
                CreateNoWindow = true,
                UseShellExecute = false,
            });
            pythonOk = p is not null && p.WaitForExit(3000) && p.ExitCode == 0;
        }
        catch { pythonOk = false; }

        if (!pythonOk)
        {
            Assert.Skip("本机未检测到 python，跳过假 app-server 进程协议测试。");
        }

        var dir = Directory.CreateTempSubdirectory("localdm-warmup-test-");
        try
        {
            var logFile = Path.Combine(dir.FullName, "rpc.log");
            var pyFile = Path.Combine(dir.FullName, "fake_server.py");
            var cmdFile = Path.Combine(dir.FullName, "fake_codex.cmd");

            await File.WriteAllTextAsync(pyFile, """
                import json, sys, time
                log_path = sys.argv[1]
                with open(log_path, "a", encoding="utf-8") as log:
                    log.write("PROC_START\n")
                    log.flush()
                    while True:
                        line = sys.stdin.readline()
                        if not line:
                            break
                        req = json.loads(line)
                        m = req.get("method")
                        rid = req.get("id")
                        log.write(f"METHOD:{m}\n")
                        log.flush()
                        if m == "initialize":
                            time.sleep(0.15)
                            sys.stdout.write(json.dumps({"jsonrpc":"2.0","id":rid,"result":{}}) + "\n")
                            sys.stdout.flush()
                        elif m == "thread/start":
                            time.sleep(0.1)
                            sys.stdout.write(json.dumps({"jsonrpc":"2.0","id":rid,"result":{"thread":{"id":"th-warm-1"}}}) + "\n")
                            sys.stdout.flush()
                        elif m == "turn/start":
                            tid = req["params"]["threadId"]
                            log.write(f"TURN_THREAD:{tid}\n")
                            log.flush()
                            sys.stdout.write(json.dumps({"jsonrpc":"2.0","id":rid,"result":{"turn":{"id":"turn-1"}}}) + "\n")
                            sys.stdout.write(json.dumps({"method":"item/agentMessage/delta","params":{"delta":"你好"}}) + "\n")
                            sys.stdout.write(json.dumps({"method":"turn/completed","params":{"turn":{"id":"turn-1","status":"completed"}}}) + "\n")
                            sys.stdout.flush()
                """, new UTF8Encoding(false), TestContext.Current.CancellationToken);

            await File.WriteAllTextAsync(
                cmdFile,
                $"@echo off\r\npython -u \"{pyFile}\" \"{logFile}\"\r\n",
                Encoding.ASCII,
                TestContext.Current.CancellationToken);

            var tracker = new RecordingJobTracker();
            using var client = new CodexAppServerClient(_ => cmdFile, new Dictionary<string, string?>(), tracker);

            // 并发同时发起预热与首轮请求：必须串行且只初始化一次，预热不发 turn/start
            var warmupTask = client.WarmUpAsync("codex/gpt-6.2-sol", TestContext.Current.CancellationToken);
            await Task.Delay(30, TestContext.Current.CancellationToken);
            var chunks = new StringBuilder();
            var req = new MagpieCompletionRequest
            {
                ModelId = "codex/gpt-6.2-sol",
                Stream = true,
                ReasoningEffort = ModelReasoningEffort.Low,
                Messages = [new MagpieMessage { Role = "user", Content = "测试" }],
            };
            await foreach (var c in client.StreamAsync(req, TestContext.Current.CancellationToken))
            {
                chunks.Append(c.Delta);
            }
            await warmupTask;

            Assert.Equal("你好", chunks.ToString());
            Assert.Equal(1, tracker.AttachCount);
            client.Dispose();

            using var fs = new FileStream(logFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(fs, Encoding.UTF8);
            var lines = (await reader.ReadToEndAsync(TestContext.Current.CancellationToken))
                .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal(1, lines.Count(l => l == "PROC_START"));
            Assert.Equal(
                ["PROC_START", "METHOD:initialize", "METHOD:thread/start", "METHOD:turn/start", "TURN_THREAD:th-warm-1"],
                lines);
        }
        finally
        {
            try { dir.Delete(recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task CompositeModelGateway_skips_warmup_for_non_codex_providers()
    {
        var runner = new FakeCliRunner();
        using var gateway = new CompositeModelGateway(
            new FakeMagpie(),
            new ClaudeCliGateway(runner, CliFixtures.Resolver),
            new CodexCliGateway(runner, CliFixtures.Resolver));

        await gateway.WarmUpCodexAsync("claude/sonnet-5.5", nameof(ModelProvider.ClaudeNative), TestContext.Current.CancellationToken);
        await gateway.WarmUpCodexAsync("codex/gpt-6.2-sol", nameof(ModelProvider.Magpie), TestContext.Current.CancellationToken);
        await gateway.WarmUpCodexAsync(null, null, TestContext.Current.CancellationToken);

        Assert.Empty(runner.Requests);
    }
}
