using System;
using System.Diagnostics;
using System.IO;
using Xunit;

namespace LocalDm.UiTests;

public sealed class PcRebuildBaselineContractTests
{
    internal const string MainBaseline = "d2f6312964334307979de85b5aa6ae7daf497ec5";
    internal const string AcceptedBaseline = "e04fa8525bb6953369a5266e402cc73346d1724b";

    [Fact]
    public void I01_RebuildBranchInheritsMainAndAcceptedContinuationWithoutRegression()
    {
        Assert.Equal(MainBaseline, Git("merge-base", MainBaseline, AcceptedBaseline).Trim());
        Assert.Equal(AcceptedBaseline, Git("merge-base", AcceptedBaseline, "HEAD").Trim());
    }

    internal static string Git(params string[] args)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "LocalDm.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        var info = new ProcessStartInfo("git") { WorkingDirectory = root!.FullName, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        using var process = Process.Start(info) ?? throw new InvalidOperationException("无法启动 Git");
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEndAsync();
        Assert.True(process.WaitForExit(15000), "Git 范围检查超时");
        Assert.True(process.ExitCode == 0, error.GetAwaiter().GetResult());
        return output.GetAwaiter().GetResult();
    }
}
