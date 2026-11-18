using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliAuthenticationTests
{
    [Fact]
    public async Task WindowsCmdProcessRunnerPassesArgumentsAndStdinWithoutEscapedQuotes()
    {
        // A real, synthetic .cmd shim in a path containing spaces catches cmd.exe /s /c quoting.
        var directory = Path.Combine(Path.GetTempPath(), "LocalDm CLI cmd test " + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var script = Path.Combine(directory, "synthetic cli.cmd");
            await File.WriteAllTextAsync(script,
                "@echo off\r\necho ARG1=[%~1]\r\necho ARG2=[%~2]\r\nset /p stdinLine=\r\necho STDIN=[%stdinLine%]\r\n",
                new System.Text.UTF8Encoding(false), TestContext.Current.CancellationToken);

            var stdout = new List<string>();
            int? exitCode = null;
            await foreach (var item in new CliProcessRunner().RunAsync(
                new CliProcessRequest(script, ["first", "second value"], directory, "stdin-sentinel\n"),
                TestContext.Current.CancellationToken))
            {
                if (item.StdoutLine is { } line) stdout.Add(line);
                if (item.ExitCode is { } code) exitCode = code;
            }

            Assert.Equal(0, exitCode);
            Assert.Contains("ARG1=[first]", stdout);
            Assert.Contains("ARG2=[second value]", stdout);
            Assert.Contains("STDIN=[stdin-sentinel]", stdout);
        }
        finally
        {
            Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task I003_LoginDetectionRequiresExactStatusAndResolvesWindowsExecutables()
    {
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit(1));
        r.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        r.Enqueue(CliFixtures.CodexAuth(), CliFixtures.Exit());
        var claude = new ClaudeCliGateway(r, CliFixtures.Resolver);
        var codex = new CodexCliGateway(r, CliFixtures.Resolver);
        Assert.False(await claude.IsLoggedInAsync(CancellationToken.None));
        Assert.True(await claude.IsLoggedInAsync(CancellationToken.None));
        Assert.True(await codex.IsLoggedInAsync(CancellationToken.None));
        Assert.Equal(["auth","status"], r.Requests[0].Arguments);
        Assert.Equal(["login","status"], r.Requests[2].Arguments);
    }
}
