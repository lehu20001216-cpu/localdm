using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Xunit;

namespace LocalDm.UiTests;

public sealed class ExpandedRefactorScopeTests
{
    internal const string ApprovedVisualHead = "f0ea778c7fe4d91b1985cabc9ecd88901f3d4edd";

    [Fact]
    public void SecondarySurfaces_BranchInheritsApprovedVisualPolishHistoryAndTestBaseline()
    {
        var root = Root();
        Assert.Equal(ApprovedVisualHead, Git(root, "merge-base", ApprovedVisualHead, "HEAD").Trim());
    }

    [Fact]
    public void ExpandedRefactor_PreservesHistoricalScopeExistingTestsAndRetirementMappingsAndEnforcesSixGateContracts()
    {
        var root = Root();
        var paths = Git(root, "diff", "--name-status", "--no-renames", ApprovedVisualHead, PcRebuildBaselineContractTests.AcceptedBaseline);
        foreach (var line in paths.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var fields = line.TrimEnd('\r').Split('\t');
            Assert.Equal(2, fields.Length);
            var path = fields[1];
            Assert.True(path.StartsWith("src/LocalDm.App/", StringComparison.Ordinal) ||
                        path.StartsWith("src/LocalDm.Infrastructure/", StringComparison.Ordinal) ||
                        path.StartsWith("apps/tablet/", StringComparison.Ordinal) ||
                        path.StartsWith("tests/", StringComparison.Ordinal) ||
                        path.StartsWith("tools/LocalDm.Probe/", StringComparison.Ordinal) ||
                        path == "scripts/test-pc-ui-scope.ps1", "越界文件: " + path);
            if (path.StartsWith("tests/", StringComparison.Ordinal) ||
                path.StartsWith("apps/tablet/test/", StringComparison.Ordinal))
                Assert.NotEqual("D", fields[0]);
        }

        var diff = Git(root, "diff", "--unified=0", ApprovedVisualHead, PcRebuildBaselineContractTests.AcceptedBaseline, "--", "tests", "apps/tablet/test");
        Assert.DoesNotContain(diff.Split('\n').Where(l => l.StartsWith("+", StringComparison.Ordinal) && !l.StartsWith("+++", StringComparison.Ordinal)),
            l => System.Text.RegularExpressions.Regex.IsMatch(l, @"\[\s*(Fact|Theory)\s*\([^\]]*\bSkip\s*=|\bskip\s*:\s*(true|['""])"));
    }

    [Fact]
    public void ExpandedScopeScript_PreservesHistoryAndIncludesOnlyApprovedNewPaths()
    {
        var source = ModernSource.Read("scripts/test-pc-ui-scope.ps1");
        Assert.Contains(ApprovedVisualHead, source, StringComparison.Ordinal);
        Assert.Contains("tools/LocalDm", source, StringComparison.Ordinal);
        Assert.Contains("apps/tablet/", source, StringComparison.Ordinal);
        Assert.Contains("LocalDm.Infrastructure", source.Replace("\\.", "."), StringComparison.Ordinal);
        Assert.Contains("merge-base", source, StringComparison.Ordinal);
    }

    private static string Root()
    {
        DirectoryInfo? root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "LocalDm.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        return root!.FullName;
    }

    private static string Git(string root, params string[] args)
    {
        var info = new ProcessStartInfo("git") { WorkingDirectory = root, UseShellExecute = false,
            RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        using var process = Process.Start(info) ?? throw new InvalidOperationException("无法启动 Git");
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEndAsync();
        Assert.True(process.WaitForExit(15000), "Git 范围检查超时");
        Assert.True(process.ExitCode == 0, error.GetAwaiter().GetResult());
        return output.GetAwaiter().GetResult();
    }
}
