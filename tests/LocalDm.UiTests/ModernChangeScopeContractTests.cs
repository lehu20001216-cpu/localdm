using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Xunit;

namespace LocalDm.UiTests;

public sealed class ModernChangeScopeContractTests
{
    private const string Baseline = "d2f6312964334307979de85b5aa6ae7daf497ec5";

    [Fact]
    public void ModernUiChanges_StayWithinPresentationScope_AndPreserveExistingTestContracts()
    {
        DirectoryInfo? root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName,"LocalDm.slnx"))) root=root.Parent;
        Assert.NotNull(root);
        // 只读取 Git 路径和测试差异，不读取任何被保护的数据文件。
        var paths = Git(root!.FullName, "diff","--name-status","--no-renames",Baseline,ExpandedRefactorScopeTests.ApprovedVisualHead);
        foreach (var line in paths.Split('\n',StringSplitOptions.RemoveEmptyEntries))
        {
            var fields=line.TrimEnd('\r').Split('\t');
            Assert.Equal(2,fields.Length);
            var path=fields[1];
            Assert.True(path.StartsWith("src/LocalDm.App/",StringComparison.Ordinal) ||
                path.StartsWith("tests/LocalDm.UiTests/",StringComparison.Ordinal) ||
                path=="scripts/test-pc-ui-scope.ps1", "越界文件: "+path);
            if(path.StartsWith("tests/LocalDm.UiTests/",StringComparison.Ordinal))
                Assert.NotEqual("D",fields[0]);
        }
        var diff=Git(root.FullName,"diff","--unified=0",Baseline,ExpandedRefactorScopeTests.ApprovedVisualHead,"--","tests/LocalDm.UiTests");
        Assert.DoesNotContain(diff.Split('\n').Where(line=>line.StartsWith("+",StringComparison.Ordinal) && !line.StartsWith("+++",StringComparison.Ordinal)),
            line=>System.Text.RegularExpressions.Regex.IsMatch(line,@"\[\s*(Fact|Theory)\s*\([^\]]*\bSkip\s*="));
    }

    private const string ContinuationBaseline = "8f45166a6f17c2e3115f876cacdb241f5d6ddc45";

    [Fact]
    public void I01_InheritedBranchCommitMustBeAncestorAndMergeBaselineMustBePreserved()
    {
        DirectoryInfo? root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "LocalDm.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        Assert.Equal(ContinuationBaseline, Git(root!.FullName, "merge-base", ContinuationBaseline, "HEAD").Trim());
        Assert.Equal(Baseline, Git(root.FullName, "merge-base", Baseline, ContinuationBaseline).Trim());
    }

    [Fact]
    public void I02_ScopeGatePreservesHistoricalChecksAndRejectsUnauthorizedPathsAndTestSuppression()
    {
        DirectoryInfo? root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "LocalDm.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        var paths = Git(root!.FullName, "diff", "--name-only", "--no-renames", ContinuationBaseline, PcRebuildBaselineContractTests.AcceptedBaseline);
        foreach (var path in paths.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(p => p.TrimEnd('\r')))
        {
            Assert.DoesNotMatch(@"(?i)(^|/)(stories|\.appdata|\.local)(/|$)", path);
            Assert.Matches(@"^(src/LocalDm\.App/|src/LocalDm\.Infrastructure/|apps/tablet/|tests/|tools/LocalDm\.Probe/|scripts/test-pc-ui-scope\.ps1$)", path);
        }
        var script = File.ReadAllText(Path.Combine(root.FullName, "scripts", "test-pc-ui-scope.ps1"));
        Assert.Contains(ContinuationBaseline, script, StringComparison.Ordinal);
        Assert.Contains("Test-WorkingTreeScope", script, StringComparison.Ordinal);
    }

    private static string Git(string root, params string[] args)
    {
        var info=new ProcessStartInfo("git"){WorkingDirectory=root,UseShellExecute=false,RedirectStandardOutput=true,RedirectStandardError=true,CreateNoWindow=true};
        foreach(var arg in args) info.ArgumentList.Add(arg);
        using var process=Process.Start(info) ?? throw new InvalidOperationException("无法启动 Git");
        var output=process.StandardOutput.ReadToEndAsync();
        var error=process.StandardError.ReadToEndAsync();
        Assert.True(process.WaitForExit(15000),"Git 范围检查超时");
        Assert.True(process.ExitCode==0,error.GetAwaiter().GetResult());
        return output.GetAwaiter().GetResult();
    }
}
