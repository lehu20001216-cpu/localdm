using System.IO;
using System.Text.RegularExpressions;
using Xunit;

namespace LocalDm.Acceptance.Tests;

// REQ-0206（Stitch S4-13）：平板导出角色本与认领/释放座位接口不得同步阻塞 Kestrel 线程。
public sealed class Req0206TabletAsyncNonBlockingTests
{
    private static string FindRepoRoot([System.Runtime.CompilerServices.CallerFilePath] string sourceFile = "")
    {
        var start = string.IsNullOrEmpty(sourceFile) ? Directory.GetCurrentDirectory() : Path.GetDirectoryName(sourceFile)!;
        foreach (var seed in new[] { Directory.GetCurrentDirectory(), start, AppContext.BaseDirectory })
        {
            var dir = new DirectoryInfo(seed);
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "LocalDm.slnx"))) return dir.FullName;
                dir = dir.Parent;
            }
        }
        throw new DirectoryNotFoundException("未找到仓库根目录（LocalDm.slnx）");
    }

    private static string StripCSharpComments(string source)
    {
        var noBlock = Regex.Replace(source, @"/\*[\s\S]*?\*/", string.Empty);
        return Regex.Replace(noBlock, @"//.*$", string.Empty, RegexOptions.Multiline);
    }

    private static string ExtractSlice(string source, string startMarker, string endMarker)
    {
        var start = source.IndexOf(startMarker, StringComparison.Ordinal);
        Assert.True(start >= 0, $"未找到起始标记：{startMarker}");
        var end = source.IndexOf(endMarker, start + startMarker.Length, StringComparison.Ordinal);
        Assert.True(end > start, $"未找到结束标记：{endMarker}");
        return source.Substring(start, end - start);
    }

    [Fact]
    public void REQ0206_TabletSpikeState_NoSyncClaimMutationGateWait()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "TabletSpikeState.cs");
        var code = StripCSharpComments(File.ReadAllText(path));
        var syncWaits = Regex.Matches(code, @"_claimMutationGate\.Wait\s*\(").Count;
        Assert.True(
            syncWaits == 0,
            $"TabletSpikeState.cs 仍有 {syncWaits} 处同步 _claimMutationGate.Wait()，应改为 await _claimMutationGate.WaitAsync(...)");
    }

    [Fact]
    public void REQ0206_RoleExportEndpoint_DoesNotCallSyncTryGetRoleSourcePage()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "TabletWebHost.cs");
        var code = StripCSharpComments(File.ReadAllText(path));
        var handler = ExtractSlice(code, "app.MapGet(\"/tablet/role/export/{page:int}\"", "MapHandbookAndTruthEndpoints(");
        Assert.DoesNotMatch(@"\.TryGetRoleSourcePage\s*\(", handler);
    }

    [Fact]
    public void REQ0206_PackageTabletContent_DoesNotBlockWithSyncReadAllBytes()
    {
        var path = Path.Combine(FindRepoRoot(), "src", "LocalDm.Tablet", "PackageTabletContent.cs");
        var code = StripCSharpComments(File.ReadAllText(path));
        var syncReads = Regex.Matches(code, @"File\.ReadAllBytes\s*\(").Count;
        Assert.True(
            syncReads == 0,
            $"PackageTabletContent.cs 仍有 {syncReads} 处同步 File.ReadAllBytes(...) 调用");
    }
}
