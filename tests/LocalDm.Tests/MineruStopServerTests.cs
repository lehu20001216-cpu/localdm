using System.IO;
using LocalDm.Infrastructure.Documents;

namespace LocalDm.Tests;

public sealed class MineruStopServerTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-mineru-stop-" + Guid.NewGuid().ToString("N"));

    public MineruStopServerTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    [Fact]
    public void StopAppOwnedServerBestEffort_SkipsWhenHomeMissingOrEmpty()
    {
        var marker = Path.Combine(_root, "ran.txt");
        var fakeExe = Path.Combine(_root, "fake-mineru.cmd");
        File.WriteAllText(fakeExe, $"@echo ran>\"{marker}\"\r\n");

        var missingHome = Path.Combine(_root, "does-not-exist");
        MineruRunner.StopAppOwnedServerBestEffort(fakeExe, missingHome);
        Assert.False(File.Exists(marker));

        var emptyHome = Path.Combine(_root, "empty-home");
        Directory.CreateDirectory(emptyHome);
        MineruRunner.StopAppOwnedServerBestEffort(fakeExe, emptyHome);
        Assert.False(File.Exists(marker));
    }

    [Fact]
    public void StopAppOwnedServerBestEffort_RunsServerStopWithIsolatedMineruHome()
    {
        var output = Path.Combine(_root, "captured.txt");
        var fakeExe = Path.Combine(_root, "fake-mineru.cmd");
        File.WriteAllText(
            fakeExe,
            $"@echo ARGS=%* >\"{output}\"\r\n@echo HOME=%MINERU_HOME%>>\"{output}\"\r\n@echo EXTRA=%MINERU_CONFIG%>>\"{output}\"\r\n");

        var home = Path.Combine(_root, "mineru-home");
        Directory.CreateDirectory(home);
        File.WriteAllText(Path.Combine(home, "endpoint.json"), "{}");

        var previous = Environment.GetEnvironmentVariable("MINERU_CONFIG");
        try
        {
            Environment.SetEnvironmentVariable("MINERU_CONFIG", "should-not-leak");
            MineruRunner.StopAppOwnedServerBestEffort(fakeExe, home, timeoutMs: 4000);
        }
        finally
        {
            Environment.SetEnvironmentVariable("MINERU_CONFIG", previous);
        }

        Assert.True(File.Exists(output));
        var text = File.ReadAllText(output);
        Assert.Contains("ARGS=server stop", text, StringComparison.Ordinal);
        Assert.Contains($"HOME={home}", text, StringComparison.Ordinal);
        Assert.DoesNotContain("should-not-leak", text, StringComparison.Ordinal);
    }
}
